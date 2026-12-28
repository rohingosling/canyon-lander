//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Check replay scheduling against a controlled output clock and exercise audio failures.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import * as sound          from '../src/audio/sound.js';
import { DIFFICULTIES }    from '../src/game/difficulty.js';
import { createRecording } from '../src/replay/recording.js';
import { createWorld }     from '../src/simulation/world.js';

const connect = destination => destination;
const close   = ( actual, expected ) => assert.ok ( Math.abs ( actual - expected ) < 1e-9, `${ actual } vs ${ expected }` );

//-------------------------------------------------------------------------------------------------
// Retain the real effect buffers and scheduler. Observe gain changes and one-shot start times at
// the Web Audio boundary. The delivered sample is 130 ms behind the graph and was measured 10 ms ago.

class TestAudioContext
{
    state        = 'running';
    sampleRate   = 48000;
    currentTime  = 10;
    gains        = [];
    starts       = [];
    stopped      = 0;

    getOutputTimestamp ()
    {
        return { contextTime: this.currentTime - .130, performanceTime: performance.now() - 10 };
    }

    createBuffer ( channels, length, sampleRate )
    {
        const samples = new Float32Array ( length );
        return { length, sampleRate, duration: length / sampleRate, getChannelData: () => samples };
    }

    createBiquadFilter ()
    {
        return { connect, frequency: {}, Q: {} };
    }

    createGain ()
    {
        const gain = {
            cancelScheduledValues () {},
            setTargetAtTime: ( value, time ) => this.gains.push ( { value, time } )
        };
        return { connect, gain };
    }

    createBufferSource ()
    {
        return {
            connect,
            start: time =>
            {
                if ( time !== undefined )
                {
                    this.starts.push ( time );
                }
            },
            stop: () => this.stopped++
        };
    }
}

test.afterEach ( () =>
{
    if ( sound.audioContext )
    {
        sound.stopGameAudio();
        sound.audioContext.state = 'closed';
    }
    delete globalThis.window;
} );

//-------------------------------------------------------------------------------------------------

test ( 'Successful landing plays a quarter-second 2475 Hz Quindar beep with quiet edges', () =>
{
    globalThis.window = { AudioContext: TestAudioContext };
    sound.audioInit();
    const { land } = sound.effectBuffers;
    const samples  = land.getChannelData ( 0 );
    close ( land.duration, .25 );
    assert.equal ( Math.abs ( samples [ 0 ] ), 0 );
    assert.equal ( Math.abs ( samples.at ( -1 ) ), 0 );

    // Measure the positive crossings over the central 200 ms of the beep.

    let crossings = 0;
    for ( let i = .025 * land.sampleRate; i < .225 * land.sampleRate; i++ )
    {
        if ( samples [ i - 1 ] <= 0 && samples [ i ] > 0 )
        {
            crossings++;
        }
    }
    assert.equal ( crossings / .2, 2475 );
    assert.ok ( samples.some ( sample => sample > .01 ) );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A rock strike raises the old gravel cue one semitone and brings its attack forward', () =>
{
    globalThis.window = { AudioContext: TestAudioContext };
    sound.audioInit();
    const { rock, hull, foot, wreckage, wreckageFoot } = sound.effectBuffers;
    const previous = hull.getChannelData ( 0 );
    const current  = rock.getChannelData ( 0 );
    assert.equal ( wreckage, hull );
    assert.equal ( wreckageFoot, foot );
    assert.equal ( rock.sampleRate, Math.round ( 2 * hull.sampleRate * 2 ** ( 1 / 12 ) ) );
    assert.equal ( current [ 0 ], 0 );
    assert.equal ( current.at ( -1 ), 0 );

    // The original rock cue played the hull samples at twice their recorded rate.
    // Compare the opening 40 ms and confirm the remaining texture is unchanged.

    const energy = ( samples, rate ) => samples.subarray ( 0, Math.round ( rate * .04 ) )
        .reduce ( ( sum, sample ) => sum + sample * sample, 0 ) / rate;
    assert.ok ( energy ( current, rock.sampleRate ) > 2 * energy ( previous, 2 * hull.sampleRate ) );
    const endOfAttack = Math.round ( hull.sampleRate * .190 );
    assert.deepEqual ( current.subarray ( endOfAttack ), previous.subarray ( endOfAttack ) );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Replay schedules ahead once, cancels on pause and resumes without repeating earlier cues', context =>
{
    context.mock.method ( performance, 'now', () => 5000 );
    globalThis.window = { AudioContext: TestAudioContext };
    sound.audioInit();
    const output = sound.audioContext;
    close ( sound.audioClockMapping().delay, .120 );

    const recorder  = createRecording();
    const world     = createWorld ( 1, DIFFICULTIES.easy, {}, () => .5 );
    world.recording = true;
    world.mode      = 'flight';
    for ( const time of [ 5, 5.04, 5.08, 5.1 ] )
    {
        world.recordClock = time;
        world.ship.main   = time < 5.04;
        if ( time > 5 )
        {
            recorder.addSound ( time, 'contact', 1 );
        }
        recorder.recordSnapshot ( world );
    }
    const replay = recorder.finish ( world, { kind: 'land' } );
    sound.beginReplayAudio ( replay );
    sound.scheduleReplayAudio ( replay );
    sound.scheduleReplayAudio ( replay );
    close ( replay.audioPreroll, .155 );

    // The first visual frame has 35 ms scheduling lead and 8 ms estimated display latency.

    const transitions = output.gains.filter ( change => change.time > output.currentTime );
    assert.equal ( transitions.length, 2 );
    assert.ok ( transitions [ 0 ].value > 0 );
    assert.equal ( transitions [ 1 ].value, 0 );
    close ( transitions [ 0 ].time, 10.043 );
    close ( transitions [ 1 ].time, 10.083 );
    assert.equal ( output.starts.length, 2 );
    close ( output.starts [ 0 ], 10.083 );
    close ( output.starts [ 1 ], 10.123 );
    sound.stopGameAudio();
    assert.equal ( output.stopped, 2 );

    output.currentTime = 20;
    replay.elapsed     = .04;
    sound.beginReplayAudio ( replay, true );
    sound.scheduleReplayAudio ( replay );
    assert.equal ( output.starts.length, 4 );
    close ( output.starts [ 2 ], 20.083 );
    close ( output.starts [ 3 ], 20.103 );

    replay.elapsed = 0;
    sound.beginReplayAudio ( replay );
    sound.scheduleReplayAudio ( replay );
    assert.equal ( output.stopped, 4 );
    assert.equal ( output.starts.length, 6 );
    close ( output.starts [ 4 ], 20.083 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A failed audio graph closes, the next gesture retries and a rejected effect does not stop play', () =>
{
    let closed = false;
    class UnavailableAudioContext extends TestAudioContext
    {
        createBufferSource ()
        {
            throw new Error ( 'Device unavailable' );
        }

        async close ()
        {
            closed = true;
        }
    }
    globalThis.window = { AudioContext: UnavailableAudioContext };
    sound.audioInit();
    assert.ok ( closed );
    assert.equal ( sound.audioReady(), false );
    window.AudioContext = TestAudioContext;
    sound.audioInit();
    assert.ok ( sound.audioReady() );
    sound.audioContext.createBufferSource = UnavailableAudioContext.prototype.createBufferSource;
    assert.equal ( sound.playEffect ( 'crash' ), false );
} );

//-------------------------------------------------------------------------------------------------

test ( 'An unreliable output timestamp falls back to device latency and keeps the replay delay bounded', () =>
{
    globalThis.window = { AudioContext: TestAudioContext };
    sound.audioInit();
    const output = sound.audioContext;

    output.getOutputTimestamp = () => ( { contextTime: 0, performanceTime: 0 } );
    output.baseLatency        = .01;
    output.outputLatency      = .14;
    close ( sound.audioClockMapping().delay, .15 );

    output.getOutputTimestamp = undefined;
    output.outputLatency      = 30;
    close ( sound.audioClockMapping().delay, 1.5 );
} );
