//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Compare timestamped flight, exhaust, collision and replay at different frame rates.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { GRAVITY, STEP }                                  from '../src/game/constants.js';
import { DIFFICULTIES }                                   from '../src/game/difficulty.js';
import { landerShape }                                    from '../src/game/lander.js';
import { createActionQueue }                              from '../src/input/actions.js';
import { createRecording }                                from '../src/replay/recording.js';
import { sampleReplayAt }                                 from '../src/replay/sample.js';
import { spawnFallingRock }                               from '../src/simulation/rocks.js';
import { advanceWorld, createWorld, liveAftermathActive, resultReadyForReplay } from '../src/simulation/world.js';

const close = ( actual, expected ) => assert.ok ( Math.abs ( actual - expected ) < 1e-9, `${ actual } vs ${ expected }` );

//-------------------------------------------------------------------------------------------------
// Match the browser trace generator, including the first draw for the menu preview.

function flight ( seed = 2 )
{
    const random    = () => ( seed = ( Math.imul ( 1664525, seed ) + 1013904223 ) >>> 0 ) / 4294967296;
    const recording = createRecording();
    const events    =
    {
        cutoff:   () => {},
        sound:    ( name, intensity ) => recording.addSound ( world.recordClock, name, intensity ),
        snapshot: ( force = true ) => recording.recordSnapshot ( world, force )
    };
    random();
    const world     = createWorld ( 1, DIFFICULTIES.easy, events, random );
    world.mode      = 'flight';
    world.recording = true;
    return { world, recording };
}

//-------------------------------------------------------------------------------------------------

function descent ( rate, coastFrames, skip = false )
{
    const { world, recording } = flight ( coastFrames === 411 ? 8 : 2 );
    const input                = createActionQueue();
    let cutoff;
    world.events.cutoff = () => cutoff ??= world.recordClock;
    recording.recordSnapshot ( world );
    if ( coastFrames )
    {
        input.change ( 'main', true, coastFrames / 60 );
    }
    for ( let frame = 1; frame <= 30 * rate && !resultReadyForReplay ( world ); frame++ )
    {
        if ( skip && liveAftermathActive ( world ) )
        {
            advanceWorld ( world, 8 * STEP );
        }
        else
        {
            const now = frame / rate;
            advanceWorld ( world, now - ( frame - 1 ) / rate, ( time, remaining ) => input.sample ( now - remaining ) );
        }
    }

    assert.ok ( resultReadyForReplay ( world ) );
    const replay = recording.finish ( world, world.pendingResult );
    return {
        ship:     world.ship,
        result:   replay.result,
        cutoff,
        anchor:   replay.anchorTime,
        liveEnd:  world.recordClock,
        end:      replay.end,
        sounds:   replay.events,
        poses:    replay.frames.map ( frame => [ frame.t, frame.ship, frame.needles ] ),
        wreckage: world.wreckage
    };
}

//-------------------------------------------------------------------------------------------------

test ( 'A ten-second live wait records five seconds after cutoff or explosion at every frame rate and on skip', () =>
{
    for ( const [ kind, coastFrames, cutoffTick, outcomeTick ] of [
        [ 'land',  418, 1301, 1548 ],
        [ 'miss',  411, 1328, 1524 ],
        [ 'crash',   0, 1081, 1081 ]
    ] )
    {
        const expected = descent ( 60, coastFrames );
        assert.equal ( expected.result.kind, kind );
        close ( expected.cutoff, cutoffTick * STEP );
        close ( expected.result.impactTime ?? expected.result.settledAt, outcomeTick * STEP );
        close ( expected.liveEnd, expected.cutoff + 10 );
        close ( expected.anchor, expected.cutoff );
        close ( expected.end, expected.cutoff + 5 );
        close ( expected.poses.at ( -1 ) [ 0 ], expected.end );
        for ( const rate of [ 30, 144 ] )
        {
            assert.deepEqual ( descent ( rate, coastFrames ), expected );
        }
        assert.deepEqual ( descent ( 60, coastFrames, true ), expected );
    }
} );

//-------------------------------------------------------------------------------------------------
// The goal on level 26 is at x = 109 m. The service pad is at x = 58 m.

test ( 'The VOR points toward the goal centre, with full deflection at the deck edges and beyond', () =>
{
    const world     = createWorld ( 26, DIFFICULTIES.easy, {}, () => .5 );
    world.recording = true;
    for ( const [ x, expected ] of [ [ 58, 1 ], [ 101, 1 ], [ 107, .25 ], [ 109, 0 ], [ 113, -.5 ], [ 117, -1 ], [ 133, -1 ] ] )
    {
        const recording = createRecording();
        Object.assign ( world.ship, { x, y: 50, a: .4, vx: -3 } );
        recording.recordSnapshot ( world, true );
        close ( recording.needles.padDeviation, expected );
    }
} );

test ( 'The VOR bar eases through centre and replays the recorded position in either seek direction', () =>
{
    const { world, recording } = flight();
    world.ship.x = 76;
    recording.recordSnapshot ( world, true );
    close ( recording.needles.padDeviation, .5 );
    world.ship.x = 84;
    for ( let tick = 1; tick <= 37; tick++ )
    {
        world.recordClock = tick * STEP;
        recording.recordSnapshot ( world, tick === 1 );
    }
    const final = recording.needles.padDeviation;
    assert.ok ( final < -.45 && final > -.46 );
    const replay = recording.finish ( world, {} );
    const sample = tick => sampleReplayAt ( replay, tick * STEP ).needles.padDeviation;
    close ( sample ( 37 ), final );
    close ( sample ( 1 ), .5 );
    close ( sample ( 3 ), ( .5 + sample ( 5 ) ) / 2 );
    assert.ok ( sample ( 13 ) > 0 && sample ( 17 ) < 0 );
    close ( sample ( 37 ), final );
} );

//-------------------------------------------------------------------------------------------------
// Reverse both speed needles across their scales and drop from 102 to 78 metres. The
// altitude hands must cross zero together at 100 m and continue through two more turns
// of the long hand. A second contact in one step replaces the target without moving.

test ( 'Speed and altitude hands share a 0.30 s response and replay independently of seek order', () =>
{
    const { world, recording } = flight();
    const degree               = Math.PI / 180;
    const deckHeight           = world.terrain.pad.y - landerShape ( 0 ).maxY;
    world.ship.x               = ( world.terrain.pad.left + world.terrain.pad.right ) / 2;
    world.ship.y               = deckHeight - 102;
    world.ship.vx              = -10;
    world.ship.vy              = -20;
    recording.recordSnapshot ( world, true );
    const initial = recording.needles;
    close ( initial.drift, -150 * degree );
    close ( initial.vertical, 54 * degree );
    close ( initial.altitude, 102 );

    world.recordClock = STEP;
    world.ship.y      = deckHeight - 100;
    world.ship.vx     = 0;
    world.ship.vy     = 0;
    recording.recordSnapshot ( world, true );
    world.ship.y  = deckHeight - 78;
    world.ship.vx = 15;
    world.ship.vy = 25;
    recording.recordSnapshot ( world, true );
    assert.deepEqual ( recording.needles, initial );

    const travel = [ 0 ];
    for ( let tick = 1; tick <= 96; tick++ )
    {
        world.recordClock = ( tick + 1 ) * STEP;
        recording.recordSnapshot ( world );
        const { drift, vertical, altitude } = recording.needles;
        const fraction                      = ( drift - initial.drift ) / ( 300 * degree );
        close ( ( vertical - initial.vertical ) / ( -288 * degree ), fraction );
        close ( ( initial.altitude - altitude ) / 24, fraction );
        assert.ok ( fraction > travel.at ( -1 ) && fraction <= 1 );
        travel.push ( fraction );
    }
    assert.ok ( travel [ 2 ] - travel [ 1 ] > travel [ 1 ] );
    assert.ok ( travel [ 18 ] - travel [ 17 ] < travel [ 17 ] - travel [ 16 ] );
    assert.ok ( travel [ 18 ] > .68 && travel [ 18 ] < .71 );
    assert.ok ( travel [ 36 ] > .95 && travel [ 36 ] < .96 );
    assert.ok ( travel.at ( -1 ) > .999 );

    const replay = recording.finish ( world, {} );
    const sample = time => sampleReplayAt ( replay, time ).needles;
    const middle = sample ( 3 * STEP );
    close ( middle.drift, initial.drift + 150 * degree * travel [ 4 ] );
    close ( middle.vertical, initial.vertical - 144 * degree * travel [ 4 ] );
    close ( middle.altitude, initial.altitude - 12 * travel [ 4 ] );
    assert.deepEqual ( sample ( replay.end ), recording.needles );
    assert.deepEqual ( sample ( STEP ), initial );
    assert.deepEqual ( sample ( 3 * STEP ), middle );
    assert.equal ( replay.frames [ 1 ].ship.y, deckHeight - 78 );
    assert.equal ( replay.frames [ 1 ].ship.vx, 15 );
    assert.equal ( replay.frames [ 1 ].ship.vy, 25 );
} );

//-------------------------------------------------------------------------------------------------
// Roll through the inverted position in either direction while the fuel
// target changes between empty and full. The ship readings change immediately.
// Both dials should ease at the same rate as the calibrated drift needle.

test ( 'The horizon crosses ±180° continuously and the fuel needle follows the same spring through replay seeks', () =>
{
    for ( const direction of [ -1, 1 ] )
    {
        const { world, recording } = flight();
        const degree               = Math.PI / 180;
        const initialRoll          = direction * 179 * degree;
        const initialFuel          = direction > 0 ? 0 : 1;
        world.ship.a               = initialRoll;
        world.ship.fuel            = initialFuel * world.ship.capacity;
        recording.recordSnapshot ( world, true );
        const initial = recording.needles;
        close ( initial.roll, initialRoll );
        close ( initial.fuelFraction, initialFuel );

        world.recordClock = STEP;
        world.ship.a      = -initialRoll;
        world.ship.fuel   = ( 1 - initialFuel ) * world.ship.capacity;
        world.ship.vx     = 4;
        recording.recordSnapshot ( world, true );
        assert.deepEqual ( recording.needles, initial );

        function checkResponse ( needles )
        {
            const fraction = needles.drift / ( 60 * degree );
            close ( needles.roll, initialRoll + direction * 2 * degree * fraction );
            close ( needles.fuelFraction, initialFuel + direction * fraction );
        }

        for ( let tick = 2; tick <= 49; tick++ )
        {
            world.recordClock = tick * STEP;
            recording.recordSnapshot ( world );
            checkResponse ( recording.needles );
        }
        const replay   = recording.finish ( world, {} );
        const sample   = tick => sampleReplayAt ( replay, tick * STEP );
        const crossing = sample ( 15 ).needles;
        assert.ok ( direction * sample ( 13 ).needles.roll < Math.PI );
        assert.ok ( direction * sample ( 17 ).needles.roll > Math.PI );
        checkResponse ( crossing );
        assert.deepEqual ( sample ( 49 ).needles, recording.needles );
        assert.deepEqual ( sample ( 1 ).needles, initial );
        assert.equal ( sample ( 1 ).ship.fuel, world.ship.fuel );
        close ( sample ( 1 ).ship.a, world.ship.a );
        assert.deepEqual ( sample ( 15 ).needles, crossing );
    }
} );

//-------------------------------------------------------------------------------------------------
// A partial tank and a full tank burn for the same time. Replay must preserve the fuel
// before impact, interpolate the rapid burn between samples and keep the tank empty.

test ( 'An explosion consumes the remaining fuel over 0.4 seconds of simulation and replay', () =>
{
    for ( const remaining of [ 60, 13.75, 0 ] )
    {
        const { world, recording } = flight();
        world.ship.fuel = remaining;
        recording.recordSnapshot ( world, true );
        advanceWorld ( world, 5 * STEP );
        world.crash ( 'Test explosion' );
        const impactTime = world.recordClock;
        assert.equal ( world.ship.fuel, remaining );
        for ( let tick = 1; tick <= 52; tick++ )
        {
            advanceWorld ( world, STEP );
            if ( tick === 24 )
            {
                close ( world.ship.fuel, remaining / 2 );
                world.mode = 'paused';
                assert.equal ( advanceWorld ( world, 1 ), 0 );
                close ( world.ship.fuel, remaining / 2 );
                world.mode = 'crashed';
            }
            if ( tick >= 48 )
            {
                assert.equal ( world.ship.fuel, 0 );
            }
        }
        const replay = recording.finish ( world, world.pendingCrash );
        const fuelAt = offset => sampleReplayAt ( replay, impactTime + offset ).ship.fuel;
        assert.equal ( fuelAt ( -.001 ), remaining );
        close ( fuelAt ( .15 ), remaining * .625 );
        assert.equal ( fuelAt ( .41 ), 0 );
        close ( fuelAt ( .05 ), remaining * .875 );
    }
} );

//-------------------------------------------------------------------------------------------------
// A powered shelf stop remains playable and keeps the recording window moving.
// Trigger an explosion above the floor so some wreckage is still airborne at the deadline.

test ( 'A long flight replays 30 seconds before the blast and five after while live play continues', () =>
{
    const { world, recording } = flight();
    Object.assign ( world.ship, { x: 25.5, y: 33, vy: 1 } );
    recording.recordSnapshot ( world, true );
    for ( let i = 0; i < 35 / STEP; i++ )
    {
        advanceWorld ( world, STEP );
    }
    assert.ok ( world.ledgeRest?.asleep );
    assert.equal ( world.recordAnchorTime, null );
    world.crash ( 'Test explosion' );
    const blastTime = world.recordClock;
    for ( let i = 0; i < 1199; i++ )
    {
        assert.equal ( advanceWorld ( world, STEP ), 1 );
    }
    assert.ok ( !resultReadyForReplay ( world ) );
    assert.equal ( advanceWorld ( world, 8 * STEP ), 1 );
    assert.ok ( resultReadyForReplay ( world ) );
    assert.equal ( advanceWorld ( world, STEP ), 0 );
    assert.ok ( world.wreckage.some ( piece => !piece.asleep && !piece.lost ) );
    const replay = recording.finish ( world, world.pendingResult );
    close ( world.recordClock, blastTime + 10 );
    close ( replay.start, blastTime - 30 );
    close ( replay.end, blastTime + 5 );
    close ( replay.duration, 35 );
    assert.ok ( replay.frames [ 0 ].t <= replay.start && replay.start - replay.frames [ 0 ].t < .04 );
    assert.ok ( replay.events.every ( cue => cue.t >= replay.start - 1e-5 && cue.t <= replay.end ) );
    close ( replay.events.find ( cue => cue.type === 'crash' ).t - replay.start, 30 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'An explosion one tick before automatic replay starts a new ten-second countdown', () =>
{
    const { world, recording } = flight();
    Object.assign ( world.ship, { x: 80, y: world.terrain.pad.y - 3.05, vy: 1 } );
    recording.recordSnapshot ( world );
    for ( let i = 0; i < 120 && world.mode === 'flight'; i++ )
    {
        advanceWorld ( world, STEP );
    }
    assert.equal ( world.mode, 'settling' );
    const cutoff = world.recordClock;
    for ( let i = 0; i < 1199; i++ )
    {
        assert.equal ( advanceWorld ( world, STEP ), 1 );
    }
    close ( world.recordClock, cutoff + 10 - STEP );
    assert.equal ( world.mode, 'landed' );
    const explosion = world.recordClock;
    world.crash ( 'Late impact' );
    for ( let i = 0; i < 1200; i++ )
    {
        advanceWorld ( world, STEP );
    }
    const replay = recording.finish ( world, world.pendingResult );
    close ( replay.anchorTime, explosion );
    close ( replay.start, 0 );
    close ( world.recordClock, explosion + 10 );
    close ( replay.end, explosion + 5 );
    assert.equal ( replay.frames.at ( -1 ).mode, 'crashed' );
    assert.ok ( replay.events.some ( cue => cue.type === 'crash' && cue.t === explosion ) );
} );

//-------------------------------------------------------------------------------------------------
// Two stones bounce off the roof after touchdown. Each hit lifts the craft
// out of its settled state and remains audible in the recording.

test ( 'A landing followed by two rock strikes records one landing beep and both impacts', () =>
{
    const { world, recording } = flight();
    Object.assign ( world.ship, { x: 80, y: world.terrain.pad.y - 3.05, vy: 1 } );
    for ( const [ x, height ] of [ [ 79.3, 15 ], [ 80.7, 29 ] ] )
    {
        spawnFallingRock ( world, { x, y: world.ship.y - height, vx: 0, vy: 3, angle: 0, spin: 0, size: .36 } );
    }

    let awakenings = 0;
    for ( let i = 0; i < 15 / STEP && !resultReadyForReplay ( world ); i++ )
    {
        const previous = world.mode;
        advanceWorld ( world, STEP );
        if ( previous === 'landed' && world.mode === 'settling' )
        {
            awakenings++;
        }
    }
    assert.equal ( awakenings, 2 );
    assert.equal ( world.pendingResult?.kind, 'land' );
    const replay = recording.finish ( world, world.pendingResult );
    close ( world.pendingResult.settledAt, 640 * STEP );
    close ( world.recordClock, 34 * STEP + 10 );
    close ( replay.anchorTime, 34 * STEP );
    close ( replay.end, replay.anchorTime + 5 );
    const cues   = replay.events.map ( event => event.type ).filter ( type => type === 'land' || type === 'rock' );
    assert.deepEqual ( cues, [ 'land', 'rock', 'rock' ] );
} );

//-------------------------------------------------------------------------------------------------

function looseRock ( world, x, y )
{
    return spawnFallingRock ( world, { x, y, vx: 0, vy: 0, angle: 0, spin: 0, size: .25 } );
}

function pulse ( rate )
{
    const { world, recording } = flight();
    const input                = createActionQueue();
    Object.assign ( world.ship, { x: 80, y: 30, vy: 0 } );
    const below = looseRock ( world, 80.5, 36 );
    const side  = looseRock ( world, 85, 30.10 );
    recording.recordSnapshot ( world );

    // Both edges fall between 120 Hz ticks and between normal 30 Hz snapshots.
    // Opposite roll commands cancel on the craft but each pair still emits gas.

    for ( const command of [ 'left', 'main', 'right' ] )
    {
        input.change ( command, true, .011 );
    }
    for ( const command of [ 'left', 'main', 'right' ] )
    {
        input.change ( command, false, .013 );
    }
    for ( let i = 0; i < rate; i++ )
    {
        advanceWorld ( world, 1 / rate, input.sample );
    }
    const { frames } = recording.finish ( world, {} );
    const burns      = frames.filter ( frame => frame.ship.main || frame.ship.left || frame.ship.right );
    assert.equal ( burns.length, 1 );
    close ( burns [ 0 ].t, 3 * STEP );
    close ( frames [ frames.indexOf ( burns [ 0 ] ) + 1 ].t, 4 * STEP );
    close ( world.ship.fuel, 60 - 2.42 * STEP );
    close ( world.ship.vy, GRAVITY - 4.65 * STEP );
    close ( world.ship.omega, 0 );
    assert.ok ( below.vy > GRAVITY && below.spin < 0 && side.vx > 0 );
    return { ship: world.ship, below, side };
}

test ( 'A 2 ms tap gives one powered tick, deflects both rocks and survives recording', () =>
{
    const expected = pulse ( 60 );
    assert.deepEqual ( pulse ( 30 ), expected );
    assert.deepEqual ( pulse ( 144 ), expected );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A fractional last burn scales the main and roll impulses, then held commands give no gas', () =>
{
    function burn ( fraction )
    {
        const { world } = flight();
        const commands  = () => ( { main: true, left: true, right: true } );

        // Arrange identical post-integration nozzle poses for the three pressure samples.

        Object.assign ( world.ship, { x: 80, y: 30, vy: ( 4.65 * fraction - GRAVITY ) * STEP, fuel: 2.42 * STEP * fraction } );
        const below = looseRock ( world, 80, 36 );
        const side  = looseRock ( world, 85, 30.10 );
        advanceWorld ( world, STEP, commands );
        close ( world.ship.vy, 0 );
        assert.equal ( world.ship.fuel, 0 );
        const main = below.vy - GRAVITY * STEP;
        const roll = side.vx;
        advanceWorld ( world, 4 * STEP, commands );
        assert.ok ( !world.ship.main && !world.ship.left && !world.ship.right );
        close ( world.ship.vy, GRAVITY * 4 * STEP );
        close ( below.vy, main + GRAVITY * 5 * STEP );
        close ( side.vx, roll );
        return { main, roll };
    }
    const full  = burn ( 1 );
    const half  = burn ( .5 );
    const empty = burn ( 0 );
    assert.ok ( full.main > 0 && full.roll > 0 );
    close ( half.main, full.main / 2 );
    close ( half.roll, full.roll / 2 );
    close ( empty.main, 0 );
    close ( empty.roll, 0 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Pause freezes the whole world, clears queued input and preserves the fractional tick', () =>
{
    const { world } = flight();
    const input     = createActionQueue();
    looseRock ( world, 80, 30 );
    input.change ( 'main', true, 0 );
    input.change ( 'right', true, .015 );
    advanceWorld ( world, STEP * 1.5, input.sample );
    assert.ok ( world.ship.main );

    world.mode = 'paused';
    input.clear();
    const before = JSON.stringify ( world );
    assert.equal ( advanceWorld ( world, 20, input.sample ), 0 );
    assert.equal ( JSON.stringify ( world ), before );
    world.mode = 'flight';
    assert.equal ( advanceWorld ( world, STEP / 2, input.sample ), 1 );
    assert.equal ( advanceWorld ( world, STEP, input.sample ), 1 );
    close ( world.ship.fuel, 60 - 1.9 * STEP );
    close ( world.ship.omega, 0 );
    close ( world.recordClock, 3 * STEP );
} );

test ( 'A stalled frame advances at most eight ticks and drops old input without a catch-up burst', () =>
{
    const { world } = flight();
    const input     = createActionQueue();
    input.change ( 'main', true, .20 );
    input.change ( 'main', false, .25 );
    input.change ( 'left', true, .985 );
    advanceWorld ( world, STEP / 2 );
    assert.equal ( advanceWorld ( world, 1, ( time, remaining ) => input.sample ( 1 - remaining ) ), 8 );
    close ( world.ship.fuel, 60 - .26 * STEP );
    close ( world.ship.omega, -1.15 * STEP );
    assert.equal ( advanceWorld ( world, 0 ), 0 );
    assert.equal ( advanceWorld ( world, STEP / 2 ), 1 );
    close ( world.recordClock, 9 * STEP );
} );
