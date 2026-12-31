//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Check replay timing, snapshot isolation and interpolation across contact events.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { STEP, WORLD_WIDTH }           from '../src/game/constants.js';
import { DIFFICULTIES }                from '../src/game/difficulty.js';
import { mp4FrameCount, muxReplayMp4 } from '../src/replay/mp4.js';
import { createRecording }             from '../src/replay/recording.js';
import { sampleReplayAt }              from '../src/replay/sample.js';
import { createWorld }                 from '../src/simulation/world.js';

const CENTER_X = WORLD_WIDTH / 2;

//-------------------------------------------------------------------------------------------------
// Decoder metadata and the matching parameter sets from the Windows Firefox encoder.

test ( 'MP4 corrects duplicate parameter headers only when the keyframe confirms both sets', async () =>
{
    const sequence  = '6742c01f95b014016e84000003000400000300f03682211b80';
    const picture   = '68ca8f20';
    const prefix    = '00000002091000000019' + sequence + '00000004';
    const malformed = '0142c01f0301001a67' + sequence + '01000568' + picture;
    const valid     = '0142c01fffe10019' + sequence + '010004' + picture;
    const inspect   = async ( description, payload ) =>
    {
        const sample = { type: 'key', data: Buffer.from ( payload, 'hex' ) };
        const movie  = muxReplayMp4 ( [ sample ], Buffer.from ( description, 'hex' ), 1280, 720 );
        const bytes  = Buffer.from ( await movie.arrayBuffer() );
        const header = bytes.indexOf ( 'avcC' );
        const length = bytes.readUInt32BE ( header - 4 ) - 8;
        const offset = bytes.readUInt32BE ( bytes.indexOf ( 'stco' ) + 12 );
        assert.deepEqual ( bytes.subarray ( offset ), sample.data );
        return bytes.subarray ( header + 4, header + 4 + length ).toString ( 'hex' );
    };
    assert.equal ( await inspect ( malformed, prefix + picture ), valid );
    assert.equal ( await inspect ( valid, prefix + picture ), valid );
    assert.equal ( await inspect ( malformed, prefix + '68ca8f21' ), malformed );
    assert.equal ( await inspect ( malformed, prefix ), malformed );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Silent MP4 timing ends on the final replay tick even between video frames', async () =>
{
    const sample = { type: 'key', data: Buffer.of ( 1 ) };
    for ( const [ ticks, timing ] of [
        [ 4680, [ 1, 1170, 3000 ] ],
        [ 161524, [ 1, 40381, 3000 ] ], // Clock drift used to add a zero-length frame.
        [ 240000, [ 1, 60000, 3000 ] ], // More samples than fit on the call stack.
        [ 1901, [ 2, 475, 3000, 1, 750 ] ]
    ] )
    {
        let seconds = 0;
        for ( let i = 0; i < ticks; i++ )
        {
            seconds += STEP;
        }
        const samples = Array ( mp4FrameCount ( seconds, 30 ) ).fill ( sample );
        const movie   = muxReplayMp4 ( samples, Buffer.of ( 1 ), 1280, 720, 30, seconds );
        const bytes   = Buffer.from ( await movie.arrayBuffer() );
        const table   = bytes.indexOf ( 'stts' ) + 8;
        assert.equal ( bytes.readUInt32BE ( bytes.indexOf ( 'mvhd' ) + 20 ), ticks * 750 );
        assert.deepEqual ( timing.map ( ( value, i ) => bytes.readUInt32BE ( table + i * 4 ) ), timing );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'A long landing replays from launch through five seconds after cutoff even if settling takes longer', () =>
{
    const recorder  = createRecording();
    const world     = createWorld ( 1, DIFFICULTIES.easy, {}, () => 0.5 );
    world.recording = true;
    world.mode      = 'flight';

    for ( let i = 0; i <= 44; i++ )
    {
        world.recordClock = i;
        world.age         = i;
        world.ship.y      = 7 + 3 * i;
        if ( i === 34 )
        {
            world.mode             = 'settling';
            world.recordAnchorTime = i;
        }
        if ( i === 41 )
        {
            world.mode          = 'landed';
            world.pendingResult = { kind: 'land', x: CENTER_X, y: 102.5, settledAt: i };
        }
        if ( [ 0, 3, 34, 39, 40, 41, 44 ].includes ( i ) )
        {
            recorder.addSound ( i, 'foot', 0.5 );
        }
        recorder.recordSnapshot ( world );
    }

    const replay = recorder.finish ( world, world.pendingResult );
    assert.equal ( replay.anchorTime, 34 );
    assert.equal ( replay.start, 0 );
    assert.equal ( replay.end, 39 );
    assert.equal ( replay.duration, 39 );
    assert.deepEqual ( replay.events.map ( cue => cue.t ), [ 0, 3, 34, 39 ] );
    assert.equal ( sampleReplayAt ( replay, replay.start ).ship.y, 7 );
    assert.equal ( sampleReplayAt ( replay, 34 ).mode, 'settling' );
    assert.equal ( replay.frames.at ( -1 ).t, 39 );
    assert.equal ( sampleReplayAt ( replay, 39 ).mode, 'settling' );
    assert.equal ( replay.result.settledAt, 41 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A crash holds the last intact pose and moving rocks are matched by ID', () =>
{
    const recorder  = createRecording();
    const world     = createWorld ( 1, DIFFICULTIES.easy, {}, () => 0.5 );
    const rock      = { kind: 'rock', rockId: 2, angle: 0, x: 58, y: 32 };
    world.recording = true;
    world.mode      = 'flight';
    world.particles = [ { kind: 'rock', rockId: 1, x: 50 }, rock ];
    recorder.recordSnapshot ( world );

    world.recordClock = 0.01;
    world.mode        = 'crashed';
    world.ship.x      = CENTER_X + 4;
    rock.x            = 60;
    world.particles   = [ rock ];
    recorder.addSound ( world.recordClock, 'crash', 1 );
    recorder.recordSnapshot ( world );

    const replay   = recorder.finish ( world, { kind: 'crash', x: CENTER_X + 4, y: 7, impactTime: 0.01 } );
    const midpoint = sampleReplayAt ( replay, 0.005 );
    assert.equal ( midpoint.mode, 'flight' );
    assert.equal ( midpoint.ship.x, CENTER_X );
    assert.equal ( midpoint.particles [ 0 ].x, 50 );
    assert.equal ( midpoint.particles [ 1 ].x, 59 );
    assert.equal ( sampleReplayAt ( replay, 0.01 ).mode, 'crashed' );
} );
