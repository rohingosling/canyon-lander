//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Compare timestamped flight, exhaust, collision and replay at different frame rates.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { GRAVITY, LANDER_MASS, STEP }                     from '../src/game/constants.js';
import { DIFFICULTIES }                                   from '../src/game/difficulty.js';
import { landerShape, wreckageParts }                     from '../src/game/lander.js';
import { seeded }                                         from '../src/game/math.js';
import { createActionQueue }                              from '../src/input/actions.js';
import { createRecording }                                from '../src/replay/recording.js';
import { sampleReplayAt }                                 from '../src/replay/sample.js';
import { RESERVE_FUEL, integrateFlight }                  from '../src/simulation/flight.js';
import { activeJets }                                     from '../src/simulation/jets.js';
import { spawnFallingRock }                               from '../src/simulation/rocks.js';
import { groundAt }                                       from '../src/simulation/terrain.js';
import { advanceWorld, createWorld, liveAftermathActive, resultReadyForReplay } from '../src/simulation/world.js';
import { flightGauges }                                  from '../src/ui/gauges.js';
import { adfBearing, createInstrumentNeedles }            from '../src/ui/instrument-needles.js';

const close = ( actual, expected ) => assert.ok ( Math.abs ( actual - expected ) < 1e-9, `${ actual } vs ${ expected }` );

//-------------------------------------------------------------------------------------------------
// Match the browser trace generator, including the first draw for the menu preview.

function flight ( seed = 2, level = 1 )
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
    const world     = createWorld ( level, DIFFICULTIES.easy, events, random );
    world.mode      = 'flight';
    world.recording = true;
    return { world, recording };
}

//-------------------------------------------------------------------------------------------------

test ( 'Alarms use unrounded 30% thresholds and rearm on fractional recoveries', () =>
{
    for ( const rules of Object.values ( DIFFICULTIES ) )
    {
        const alarms = [];
        const world  = createWorld ( 1, rules, { sound: type => alarms.push ( type ) }, () => .5 );
        world.mode           = 'flight';
        world.ship.fuel      = .3025 * world.ship.capacity;
        world.ship.structure = 30.25;
        for ( let i = 0; i < 1 / STEP; i++ )
        {
            advanceWorld ( world, STEP );
        }
        const gauges = flightGauges ( world.ship, world.recordClock );
        for ( const gauge of [ gauges.fuel, gauges.structure ] )
        {
            assert.equal ( gauge.reading, '30%' );
            assert.equal ( gauge.band, 'green' );
        }
        assert.deepEqual ( alarms, [] );

        world.ship.fuel = world.ship.capacity * .30;
        advanceWorld ( world, STEP );
        assert.deepEqual ( alarms, [ 'fuelLow' ] );
        world.ship.structure = 30;
        advanceWorld ( world, STEP );
        assert.deepEqual ( alarms, [ 'fuelLow', 'structureLow' ] );

        // Recover briefly, then cross both thresholds in the same tick before either repeat is due.

        world.ship.fuel      = world.ship.capacity * .30 + .01;
        world.ship.structure = 30.01;
        advanceWorld ( world, STEP );
        assert.equal ( world.alarmTicks.fuelLow, 0 );
        assert.equal ( world.alarmTicks.structureLow, 0 );
        world.ship.fuel      = world.ship.capacity * .30 - .01;
        world.ship.structure = 29.99;
        advanceWorld ( world, STEP );
        assert.deepEqual ( alarms, [ 'fuelLow', 'structureLow', 'fuelLow', 'structureLow' ] );
        const low = flightGauges ( world.ship, world.recordClock );
        assert.equal ( low.fuel.band, 'red' );
        assert.equal ( low.structure.band, 'red' );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Both alarms repeat every flight second at exactly 30% and pause with the simulation', () =>
{
    const { world, recording } = flight();
    const shape = landerShape ( 0 );
    world.terrain = {
        ...world.terrain,
        points: [ { l: 50, r: 112, y: 0 }, { l: 50, r: 112, y: world.terrain.depth } ],
        shelves: [], formations: []
    };
    const threshold = world.ship.capacity * .30;
    Object.assign ( world.ship, { x: 112 - shape.maxX, y: 40, vx: 2.5, vy: 0, fuel: threshold + 1.9 * STEP, structure: 46 } );
    recording.recordSnapshot ( world, true );
    advanceWorld ( world, STEP, () => ( { main: true } ) );
    assert.equal ( world.ship.fuel, threshold );
    assert.equal ( world.ship.structure, 30 );
    world.mode = 'paused';
    assert.equal ( advanceWorld ( world, 1 ), 0 );
    world.mode = 'flight';
    for ( let i = 0; i < 3 / STEP; i++ )
    {
        advanceWorld ( world, STEP );
    }
    const replay = recording.finish ( world, {} );
    for ( const type of [ 'fuelLow', 'structureLow' ] )
    {
        const cues = replay.events.filter ( event => event.type === type );
        assert.deepEqual ( cues.map ( event => Math.round ( event.t / STEP ) ), [ 1, 121, 241, 361 ] );
    }
    assert.equal ( sampleReplayAt ( replay, STEP / 2 ).ship.structure, 46 );
    assert.equal ( sampleReplayAt ( replay, STEP ).ship.structure, 30 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'At exactly 10% both lamps flash on the replay clock without interrupting the alarms', () =>
{
    const { world, recording } = flight();
    world.ship.fuel      = world.ship.capacity * .10;
    world.ship.structure = 10;
    recording.recordSnapshot ( world, true );
    for ( let i = 0; i <= 1 / STEP; i++ )
    {
        advanceWorld ( world, STEP );
    }
    const replay = recording.finish ( world, {} );
    for ( const [ time, illuminated ] of [ [ 0, true ], [ .5, false ], [ 1, true ] ] )
    {
        const frame  = sampleReplayAt ( replay, time );
        const gauges = flightGauges ( frame.ship, frame.t );
        for ( const gauge of [ gauges.fuel, gauges.structure ] )
        {
            assert.equal ( gauge.illuminated, illuminated );
            assert.equal ( gauge.band, 'red' );
        }
    }
    for ( const type of [ 'fuelLow', 'structureLow' ] )
    {
        const cues = replay.events.filter ( event => event.type === type );
        assert.deepEqual ( cues.map ( event => Math.round ( event.t / STEP ) ), [ 1, 121 ] );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Staggered warnings keep separate rhythms through settling and stop at touchdown', () =>
{
    const { world, recording } = flight();
    world.ship.structure = 30;
    world.ship.fuel      = world.ship.capacity * .30 + 3;
    recording.recordSnapshot ( world, true );

    // Use the level 1 landing burn. Structure is low from launch and fuel
    // reaches its warning threshold partway through braking.

    const pilot = time => ( { main: time + 1e-8 >= 418 / 60 } );
    for ( let i = 0; i < 25 / STEP && !resultReadyForReplay ( world ); i++ )
    {
        advanceWorld ( world, STEP, pilot );
    }
    assert.equal ( world.pendingResult?.kind, 'land' );
    const { events } = recording.finish ( world, world.pendingResult );
    const settledAt  = world.pendingResult.settledAt;
    const fuel       = events.filter ( event => event.type === 'fuelLow' );
    const structure  = events.filter ( event => event.type === 'structureLow' );
    assert.ok ( fuel.length > 3 && structure.length > fuel.length );
    assert.ok ( Math.abs ( fuel.at ( -1 ).t - structure.at ( -1 ).t ) > STEP );
    for ( const cues of [ fuel, structure ] )
    {
        for ( let i = 1; i < cues.length; i++ )
        {
            close ( cues [ i ].t - cues [ i - 1 ].t, 1 );
        }
        assert.ok ( cues.at ( -1 ).t < settledAt && cues.at ( -1 ).t >= settledAt - 1 );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'A crash cancels subsequent pairs without sounding either alarm during burn-off', () =>
{
    const { world, recording } = flight();
    world.ship.fuel = world.ship.capacity * .30 + .001;
    advanceWorld ( world, STEP, () => ( { main: true } ) );
    world.crash ( 'Test explosion during a warning' );
    for ( let i = 0; i < 3 / STEP; i++ )
    {
        advanceWorld ( world, STEP );
    }
    const replay = recording.finish ( world, world.pendingCrash );
    const alarms = replay.events.filter ( event => event.type.endsWith ( 'Low' ) );
    assert.deepEqual ( alarms.map ( event => event.type ), [ 'fuelLow' ] );
} );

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
        ship:        world.ship,
        result:      replay.result,
        cutoff,
        anchor:      replay.anchorTime,
        liveEnd:     world.recordClock,
        liveNeedles: recording.needles,
        end:         replay.end,
        sounds:      replay.events,
        poses:       replay.frames.map ( frame => [ frame.t, frame.ship, frame.needles ] ),
        wreckage:    world.wreckage
    };
}

//-------------------------------------------------------------------------------------------------

// Isolate the engine cue from simultaneous touchdown and rock motion.
// The command tests below check the timing against dial readings.

function enginePitchAt ( seconds )
{
    const phase = Math.max ( 0, Math.min ( seconds / .6, ( 1.8 - seconds ) / 1.2 ) );
    return 10 * Math.PI / 180 * ( 10 * phase ** 3 - 15 * phase ** 4 + 6 * phase ** 5 );
}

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
        // Remove the simultaneous upward pitch from auto-cutoff to isolate the
        // touchdown response. The unpowered crash has no engine motion.

        const after = expected.poses.filter ( ( [ time ] ) => time > expected.cutoff ).map ( ( [ time, , needles ] ) =>
        {
            const elapsed = time - expected.cutoff;
            const release = coastFrames ? enginePitchAt ( elapsed ) : 0;
            return needles.pitch - release;
        } );
        if ( kind === 'crash' || kind === 'land' )
        {
            assert.ok ( after.some ( pitch => pitch > .1 ) );
            assert.ok ( after.some ( pitch => pitch < ( kind === 'crash' ? -.1 : -.05 ) ) );
            assert.equal ( expected.liveNeedles.pitch, 0 );
            if ( kind === 'crash' )
            {
                // In this flight the cabin hits the pad again 4.36 s after
                // breakup. The clip ends mid-swing, before the live wait ends.

                const last = expected.poses.at ( -1 ) [ 2 ];
                assert.notEqual ( last.pitch, 0 );
                close ( last.adfBearing - expected.liveNeedles.adfBearing, last.pitch );
            }
            else
            {
                assert.equal ( after.at ( -1 ), 0 );
            }
        }
        else
        {
            assert.ok ( after.every ( pitch => Math.abs ( pitch ) < 1e-9 ) );
        }
        for ( const rate of [ 30, 144 ] )
        {
            assert.deepEqual ( descent ( rate, coastFrames ), expected );
        }
        assert.deepEqual ( descent ( 60, coastFrames, true ), expected );
    }
} );

//-------------------------------------------------------------------------------------------------
// Hold through several reserve cutouts. Neither those cutouts nor a forced
// snapshot on the same tick should start a second pitch excursion.

test ( 'Main engine press and release move only pitch by 10° and return to centre on normal fuel or reserve', () =>
{
    for ( const fuel of [ 50, 0 ] )
    {
        const { world, recording } = flight();
        const reference            = createInstrumentNeedles();
        const degree               = Math.PI / 180;
        Object.assign ( world.ship, { x: 80, y: 45, vy: 0, fuel } );
        recording.recordSnapshot ( world );
        reference ( world.terrain, world.ship, 0 );
        const pitches = [ 0 ];
        for ( let tick = 1; tick <= 480; tick++ )
        {
            advanceWorld ( world, STEP, () => ( { main: tick <= 240, left: false, right: false } ) );
            const level = reference ( world.terrain, { ...world.ship, main: false }, world.recordClock );
            const { pitch, ...other } = recording.needles;
            assert.deepEqual ( { ...other, pitch: 0 }, level );
            pitches.push ( pitch );
            if ( tick === 37 )
            {
                recording.recordSnapshot ( world, true );
                world.mode = 'paused';
                advanceWorld ( world, 1 );
                close ( recording.needles.pitch, pitch );
                world.mode = 'flight';
            }
        }
        const playback = recording.finish ( world, {} );
        const sample   = tick => sampleReplayAt ( playback, tick * STEP ).needles.pitch;
        for ( const [ start, direction ] of [ [ 1, -1 ], [ 241, 1 ] ] )
        {
            close ( pitches [ start ], 0 );
            close ( pitches [ start + 36 ], direction * 5 * degree );
            close ( pitches [ start + 72 ], direction * 10 * degree );
            close ( pitches [ start + 144 ], direction * 5 * degree );
            // The return eases into level without crossing it or snapping on the final tick.
            for ( let tick = start + 73; tick <= start + 216; tick++ )
            {
                assert.ok ( direction * pitches [ tick ] >= 0 );
                assert.ok ( direction * pitches [ tick ] < direction * pitches [ tick - 1 ] );
            }
            assert.ok ( Math.abs ( pitches [ start + 215 ] ) < .0001 * degree );
            assert.ok ( pitches.slice ( start + 216, start + 240 ).every ( pitch => pitch === 0 ) );
            assert.ok ( Math.abs ( sample ( start + 72 ) - direction * 10 * degree ) < .03 * degree );
            assert.ok ( Math.abs ( sample ( start + 215 ) ) < .004 * degree );
        }
        for ( const frame of playback.frames.slice().reverse() )
        {
            close ( sampleReplayAt ( playback, frame.t ).needles.pitch, pitches [ Math.round ( frame.t / STEP ) ] );
        }
    }
} );

test ( 'A rapid main engine reversal starts smoothly at the current pitch and settles after release', () =>
{
    const { world, recording } = flight();
    recording.recordSnapshot ( world );
    const pitches = [];
    for ( let tick = 0; tick <= 252; tick++ )
    {
        advanceWorld ( world, STEP, () => ( { main: tick < 36, left: false, right: false } ) );
        pitches.push ( recording.needles.pitch * 180 / Math.PI );
    }
    close ( pitches [ 36 ], -5 );
    assert.ok ( pitches [ 37 ] > -5 && pitches [ 37 ] < -4.99 );
    close ( pitches [ 108 ], 10 );
    close ( pitches [ 180 ], 5 );
    close ( pitches [ 252 ], 0 );
} );

test ( 'Rock and wall swings retain separate frequencies on both dials during an engine pulse', () =>
{
    const { world, recording } = flight();
    const degree               = Math.PI / 180;
    recording.recordSnapshot ( world );
    const bearing = recording.needles.adfBearing;
    world.recordClock        = STEP;
    world.impactMomentum     = LANDER_MASS * .75;
    world.rockImpactMomentum = LANDER_MASS * .25;
    world.ship.main          = true;
    recording.recordSnapshot ( world, true );
    world.impactMomentum     = 0;
    world.rockImpactMomentum = 0;
    for ( let tick = 1; tick <= 216; tick++ )
    {
        const elapsed = tick * STEP;
        const surface = 9 * Math.sin ( 8 * Math.PI * elapsed );
        const rock    = 9 * Math.sin ( 6 * Math.PI * elapsed );
        // The impact motion settles below 0.01° before the longer pitch return finishes.
        const decay   = Math.exp ( -4.6 * elapsed );
        const swing   = 9 * decay < .01 ? 0 : ( surface + rock ) * degree * decay;
        const engine  = -enginePitchAt ( elapsed );
        world.recordClock = ( tick + 1 ) * STEP;
        recording.recordSnapshot ( world );
        close ( recording.needles.adfBearing, bearing + swing );
        close ( recording.needles.pitch, swing + engine );
    }
} );

//-------------------------------------------------------------------------------------------------
// Start just above a real deck. Gravity brings the foot to the requested speed
// on the first tick, before either foot can change the velocity of the other.

function padApproach ( type, speed )
{
    const flightData  = flight ( 731, 26 );
    const { world }   = flightData;
    const { terrain } = world;
    const decks       = { goal: terrain.pad, fuel: terrain.fuelStops [ 0 ], repair: terrain.repairStop };
    const deck        = decks [ type ];
    Object.assign ( world.ship,
    {
        x: ( deck.left + deck.right ) / 2, y: deck.y - landerShape ( 0 ).maxY - .001,
        vx: 0, vy: speed - GRAVITY * STEP, a: 0, omega: 0, fuel: 25, structure: 50
    } );
    flightData.recording.recordSnapshot ( world );
    return { ...flightData, deck };
}

test ( 'Goal, fuel and repair touchdowns swing pitch and ADF once in proportion to approach speed', () =>
{
    for ( const type of [ 'goal', 'fuel', 'repair' ] )
    {
        for ( const speed of [ .5, 1, 2, 4 ] )
        {
            const { world, recording } = padApproach ( type, speed );
            const undisturbed          = createInstrumentNeedles();
            undisturbed ( world.terrain, world.ship, 0 );
            for ( let tick = 1; tick <= 360; tick++ )
            {
                advanceWorld ( world, STEP );
                close ( world.touchdownSpeed, tick === 1 ? speed : 0 );
                const reference = undisturbed ( world.terrain, world.ship, world.recordClock );
                const needles   = recording.needles;
                close ( needles.adfBearing - reference.adfBearing, needles.pitch );
                if ( tick === 8 )
                {
                    const elapsed   = 7 * STEP;
                    const amplitude = speed * 4 * Math.PI / 180;
                    close ( needles.pitch, amplitude * Math.exp ( -4.6 * elapsed ) * Math.sin ( 8 * Math.PI * elapsed ) );
                }
            }

            const replay = recording.finish ( world, {} );
            const sample = tick => sampleReplayAt ( replay, tick * STEP ).needles;
            assert.equal ( sample ( 1 ).pitch, 0 );
            assert.ok ( sample ( 9 ).pitch > 0 && sample ( 23 ).pitch < 0 );
            assert.equal ( sample ( 360 ).pitch, 0 );
            assert.equal ( world.pendingCrash, null );
        }
    }
} );

test ( 'Taking off and returning to an empty service pad gives a second touchdown swing', () =>
{
    for ( const type of [ 'fuel', 'repair' ] )
    {
        const { world } = padApproach ( type, 1 );
        const arrivals  = [];
        world.fuelStops    = [];
        world.repairSupply = 0;
        for ( let tick = 1; tick <= 840; tick++ )
        {
            advanceWorld ( world, STEP, () => ( { main: tick > 360 && tick <= 400 } ) );
            if ( world.touchdownSpeed > 0 )
            {
                arrivals.push ( tick );
            }
        }
        assert.equal ( arrivals.length, 2 );
        assert.ok ( arrivals [ 0 ] === 1 && arrivals [ 1 ] > 400 );
        assert.ok ( world.ledgeRest?.asleep );
    }
} );

//-------------------------------------------------------------------------------------------------
// A second tracker follows the same moving lander without the impact signal.

test ( 'A canyon bump swings the ADF around the moving beacon bearing in time with pitch', () =>
{
    const { world, recording } = flight();
    const undisturbed          = createInstrumentNeedles();
    const { ship, terrain }    = world;
    terrain.points     = [ { l: 50, r: 112, y: 0 }, { l: 50, r: 112, y: terrain.depth } ];
    terrain.shelves    = [];
    terrain.formations = [];
    Object.assign ( ship, { x: 112 - landerShape ( 0 ).maxX, y: 40, vx: .6, vy: .6 } );
    recording.recordSnapshot ( world );
    undisturbed ( terrain, ship, 0 );

    const bearings = [];
    for ( let tick = 1; tick <= 240; tick++ )
    {
        advanceWorld ( world, STEP );
        const reference = undisturbed ( terrain, ship, world.recordClock );
        const needles   = recording.needles;
        close ( needles.adfBearing - reference.adfBearing, needles.pitch );
        close ( needles.roll, reference.roll );
        close ( needles.padDeviation, reference.padDeviation );
        bearings.push ( needles.adfBearing );
    }
    // The lander turns back into the wall after the first swing has settled.

    assert.equal ( ship.structure, 84 );
    const replay = recording.finish ( world, {} );
    const sample = tick => sampleReplayAt ( replay, tick * STEP ).needles;
    assert.ok ( sample ( 9 ).pitch > .1 );
    assert.ok ( sample ( 21 ).pitch < 0 );
    assert.equal ( sample ( 200 ).pitch, 0 );
    assert.ok ( sample ( 223 ).pitch > 0 );
    for ( const frame of replay.frames.slice ( 1 ) )
    {
        const tick = Math.round ( frame.t / STEP );
        close ( sample ( tick ).adfBearing, bearings [ tick - 1 ] );
    }
} );

//-------------------------------------------------------------------------------------------------
// The ADF uses world north regardless of the lander's roll. A bearing of zero is up.

test ( 'The ADF points to the only beacon in all four compass directions', () =>
{
    const { world } = flight();
    const { pad }   = world.terrain;
    const x         = ( pad.left + pad.right ) / 2;
    const y         = pad.y;
    for ( const [ east, north, bearing ] of [ [ 0, 1, 0 ], [ 1, 0, 90 ], [ 0, -1, 180 ], [ -1, 0, -90 ] ] )
    {
        const ship = { x: x - east, y: y + north, a: Math.PI / 3 };
        close ( adfBearing ( world.terrain, ship ), bearing * Math.PI / 180 );
    }
} );

test ( 'The ADF selects the closest deck centre in two dimensions and breaks ties consistently', () =>
{
    const terrain =
    {
        pad:          { left: 2, right: 18, y: 20 },
        serviceStops: [ { left: 15, right: 25, y: 10 }, { left: -5, right: 5, y: 10 } ]
    };
    close ( adfBearing ( terrain, { x: 10, y: 10 } ), Math.PI );
    close ( adfBearing ( terrain, { x: 10, y: 9 } ), Math.atan2 ( 10, -1 ) );
    close ( adfBearing ( terrain, { x: 9, y: 9 } ), Math.atan2 ( -9, -1 ) );
    close ( adfBearing ( terrain, { x: 18, y: 19 } ), Math.atan2 ( -8, -1 ) );
} );

test ( 'The ADF follows the nearest fuel beacon even when spent, while VOR tracks the goal', () =>
{
    const world     = createWorld ( 26, DIFFICULTIES.easy, {}, () => .5 );
    const recording = createRecording();
    world.recording = true;
    const stop      = world.terrain.fuelStops [ 0 ];
    Object.assign ( world.ship, { x: stop.x + 4, y: stop.y - 4, a: .5 } );
    recording.recordSnapshot ( world, true );
    close ( recording.needles.adfBearing, -3 * Math.PI / 4 );
    close ( recording.needles.padDeviation, 1 );
    world.fuelStops = [];
    world.ship.a    = -.8;
    world.recordClock = 1;
    recording.recordSnapshot ( world, true );
    world.recordClock = 2;
    recording.recordSnapshot ( world, true );
    close ( recording.needles.adfBearing, -3 * Math.PI / 4 );

    // Move directly above the goal and let the damped needle settle on south.

    world.ship.x = ( world.terrain.pad.left + world.terrain.pad.right ) / 2;
    world.ship.y = world.terrain.pad.y - 5;
    for ( let tick = 1; tick <= 240; tick++ )
    {
        world.recordClock = 2 + tick * STEP;
        recording.recordSnapshot ( world );
    }
    close ( recording.needles.adfBearing, -Math.PI );
    close ( recording.needles.padDeviation, 0 );
} );

test ( 'The ADF crosses south by the short arc and preserves that bearing on replay seeks', () =>
{
    const { world, recording } = flight();
    const { pad }              = world.terrain;
    const centre               = ( pad.left + pad.right ) / 2;
    world.ship.x = centre - 1;
    world.ship.y = pad.y - 10;
    recording.recordSnapshot ( world, true );
    world.ship.x = centre + 1;
    for ( let tick = 1; tick <= 120; tick++ )
    {
        world.recordClock = tick * STEP;
        recording.recordSnapshot ( world, tick === 1 || tick === 120 );
        assert.ok ( Math.abs ( recording.needles.adfBearing - Math.PI ) < .1 );
    }
    const replay = recording.finish ( world, {} );
    const sample = time => sampleReplayAt ( replay, time ).needles.adfBearing;
    const early  = sample ( 3 * STEP );
    close ( sample ( 1 ), recording.needles.adfBearing );
    close ( sample ( 0 ), Math.atan2 ( 1, -10 ) );
    assert.ok ( sample ( 1 ) > Math.PI );
    close ( early, ( sample ( STEP ) + sample ( 5 * STEP ) ) / 2 );
    close ( sample ( 3 * STEP ), early );
} );

//-------------------------------------------------------------------------------------------------
// The goal on level 26 is at x = 109 m. The service pad is at x = 58 m.

test ( 'The recorded VOR deviation points toward the goal centre and saturates at the deck edges', () =>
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
// Positive vertical velocity means descent. The needle moves 144 degrees either way
// from the zero mark at nine o'clock. The flight speed itself can exceed the scale.

test ( 'Vertical speed reads zero, half scale and full scale up to 15 m/s in either direction', () =>
{
    const degree = Math.PI / 180;
    for ( const [ speed, angle ] of [ [ -20, 54 ], [ -15, 54 ], [ -7.5, -18 ], [ 0, -90 ], [ 7.5, -162 ], [ 15, -234 ], [ 20, -234 ] ] )
    {
        const { world, recording } = flight();
        world.ship.vy = speed;
        recording.recordSnapshot ( world, true );
        close ( recording.needles.vertical, angle * degree );
        assert.equal ( world.ship.vy, speed );
    }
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
// Start just short of inverted. Follow the tumbling cabin with a second instrument
// driven by its measured angle, including ticks beyond the saved replay.

test ( 'The horizon follows the detached crew cabin through complete turns and replay seeks', () =>
{
    const { world, recording } = flight();
    const { terrain, ship }    = world;
    const reference            = createInstrumentNeedles();
    Object.assign ( ship, { x: 80, y: 28, a: Math.PI - .04, omega: 3 } );
    recording.recordSnapshot ( world, true );
    const initial = reference ( terrain, ship, 0 );
    world.crash ( 'Breakup in flight' );
    const cabin = world.wreckage.find ( piece => wreckageParts [ piece.part ].name === 'crew cabin' );
    close ( cabin.angle, ship.a );
    close ( recording.needles.roll, initial.roll );

    const rolls = [ initial.roll ];
    for ( let tick = 1; tick <= 6 / STEP; tick++ )
    {
        advanceWorld ( world, STEP );
        const expected = reference ( terrain, { ...ship, a: cabin.angle }, world.recordClock );
        close ( recording.needles.roll, expected.roll );
        close ( recording.needles.altitude, initial.altitude );
        close ( ship.a, initial.roll );
        rolls.push ( expected.roll );
    }
    assert.ok ( rolls.at ( -1 ) > initial.roll + 2 * Math.PI );

    const replay = recording.finish ( world, world.pendingCrash );
    close ( replay.end, 5 );
    for ( const frame of replay.frames )
    {
        close ( frame.needles.roll, rolls [ Math.round ( frame.t / STEP ) ] );
    }
    const sample = time => sampleReplayAt ( replay, time ).needles.roll;
    close ( sample ( replay.end ), rolls [ 5 / STEP ] );
    close ( sample ( 0 ), initial.roll );
    const next  = replay.frames.findIndex ( frame => frame.needles.roll > Math.PI );
    const first = replay.frames [ next - 1 ];
    const last  = replay.frames [ next ];
    close ( sample ( ( first.t + last.t ) / 2 ), ( first.needles.roll + last.needles.roll ) / 2 );
} );

//-------------------------------------------------------------------------------------------------
// Isolate one breakup component over a real deck or between vertical walls
// above the flat slate at x = 48. Keep the undisturbed ADF bearing constant.

function detachedPart ( name, motion, deckType )
{
    const { world, recording, deck } = deckType ? padApproach ( deckType, 0 ) : flight();
    if ( !deck )
    {
        world.terrain = {
            ...world.terrain,
            points: [ { l: 24, r: 136, y: 0 }, { l: 24, r: 136, y: world.terrain.depth } ],
            shelves: [], formations: []
        };
        Object.assign ( world.ship, { x: 80, y: 30, a: 0, omega: 0 } );
    }
    world.crash ( 'Breakup in flight' );
    const fragment = world.wreckage.find ( piece => wreckageParts [ piece.part ].name === name );
    world.wreckage  = [ fragment ];
    world.particles = [];
    Object.assign ( fragment, { x: world.ship.x, vx: 0, vy: 0, angle: 0, omega: 0, ...motion } );
    if ( motion.y === undefined )
    {
        const angle  = fragment.angle + fragment.omega * STEP;
        const hull   = wreckageParts [ fragment.part ].hull;
        const bottom = Math.max ( ...hull.map ( ( [ x, y ] ) => x * Math.sin ( angle ) + y * Math.cos ( angle ) ) );
        fragment.y = ( deck?.y ?? groundAt ( world.terrain, fragment.x ) ) - bottom - .001;
    }
    recording.recordSnapshot ( world, true );
    return { world, recording };
}

test ( 'Detached cockpit impacts on canyon surfaces and all three decks swing pitch and ADF together live and in replay', () =>
{
    for ( const [ motion, speed, deckType ] of [
        [ { x: 25.401, y: 40, vx: -1 }, 1 ],
        [ { x: 134.599, y: 40, vx: 4 }, 4 ],
        [ { x: 48, vy: 2 - GRAVITY * STEP }, 2 ],
        [ { vy: 2 - GRAVITY * STEP }, 2, 'goal' ],
        [ { vy: .75 - GRAVITY * STEP }, .75, 'fuel' ],
        [ { vy: .75 - GRAVITY * STEP }, .75, 'repair' ]
    ] )
    {
        const { world, recording } = detachedPart ( 'crew cabin', motion, deckType );
        const bearing              = recording.needles.adfBearing;
        const amplitude            = Math.min ( 20, 18 * .40 * speed ) * Math.PI / 180;
        const swings               = [ 0 ];
        for ( let tick = 1; tick <= 240; tick++ )
        {
            advanceWorld ( world, STEP );
            close ( world.impactMomentum, tick === 1 ? 4800 * speed : 0 );
            close ( world.rockImpactMomentum, 0 );
            close ( world.touchdownSpeed, 0 );
            const elapsed = ( tick - 1 ) * STEP;
            const decay   = amplitude * Math.exp ( -4.6 * elapsed );
            const swing   = decay < .01 * Math.PI / 180 ? 0 : decay * Math.sin ( 8 * Math.PI * elapsed );
            close ( recording.needles.pitch, swing );
            close ( recording.needles.adfBearing, bearing + swing );
            swings.push ( swing );
        }
        const replay = recording.finish ( world, world.pendingCrash );
        for ( const frame of replay.frames.slice().reverse() )
        {
            const swing   = swings [ Math.round ( frame.t / STEP ) ];
            const needles = sampleReplayAt ( replay, frame.t ).needles;
            close ( needles.pitch, swing );
            close ( needles.adfBearing, bearing + swing );
        }
    }
} );

test ( 'A cockpit bouncing on a depleted service deck adds a second swing when it hits the deck again', () =>
{
    for ( const type of [ 'fuel', 'repair' ] )
    {
        const { world, recording } = detachedPart ( 'crew cabin', { vy: 2 - GRAVITY * STEP }, type );
        const bearing              = recording.needles.adfBearing;
        const cabin                = world.wreckage [ 0 ];
        world.fuelStops    = [];
        world.repairSupply = 0;
        advanceWorld ( world, STEP );
        close ( world.impactMomentum, 4800 * 2 );
        assert.ok ( cabin.vy < 0 );
        const firstHit = world.recordClock;
        for ( let tick = 1; tick <= 120; tick++ )
        {
            const speed = cabin.vy + GRAVITY * STEP;
            advanceWorld ( world, STEP );
            if ( world.impactMomentum > 0 )
            {
                close ( world.impactMomentum, 4800 * speed );
                break;
            }
        }
        const secondSpeed = world.impactMomentum / 4800;
        assert.ok ( secondSpeed > 0 && secondSpeed < 2 );
        advanceWorld ( world, 4 * STEP );
        const swing  = ( speed, elapsed ) => 7.2 * Math.PI / 180 * speed * Math.exp ( -4.6 * elapsed ) * Math.sin ( 8 * Math.PI * elapsed );
        const total  = swing ( 2, world.recordClock - firstHit ) + swing ( secondSpeed, 4 * STEP );
        const replay = recording.finish ( world, world.pendingCrash );
        for ( const needles of [ recording.needles, sampleReplayAt ( replay, world.recordClock ).needles ] )
        {
            close ( needles.pitch, total );
            close ( needles.adfBearing, bearing + total );
        }
    }
} );

test ( 'A rotating cabin strikes the slate at its corner speed and a second bounce can shake the dials again', () =>
{
    const angle     = .2;
    const spin      = .5;
    const cornerX   = 1.2 * Math.cos ( angle ) - 1.3 * Math.sin ( angle );
    const { world } = detachedPart ( 'crew cabin', { x: 48, vy: 1, angle: angle - spin * STEP, omega: spin } );
    advanceWorld ( world, STEP );
    close ( world.impactMomentum, 4800 * ( 1 + GRAVITY * STEP + spin * cornerX ) );
    let rebounds = 0;
    for ( let tick = 1; tick < 30; tick++ )
    {
        advanceWorld ( world, STEP );
        if ( world.impactMomentum > 0 )
        {
            rebounds++;
        }
    }
    assert.equal ( rebounds, 1 );
} );

test ( 'Quiet cockpit settling and other wreckage leave both dials undisturbed on rock and metal', () =>
{
    for ( const [ name, speed, deckType ] of [
        [ 'crew cabin', .13 ], [ 'thruster', 2 ], [ 'crew cabin', .13, 'goal' ],
        [ 'thruster', 2, 'fuel' ], [ 'crew cabin', .13, 'repair' ]
    ] )
    {
        const motion               = deckType ? {} : { x: 48 };
        const { world, recording } = detachedPart ( name, { ...motion, vy: speed - GRAVITY * STEP }, deckType );
        const bearing              = recording.needles.adfBearing;
        advanceWorld ( world, 5 * STEP );
        assert.ok ( world.particles.some ( particle => particle.wreckageDust ) );
        close ( recording.needles.pitch, 0 );
        close ( recording.needles.adfBearing, bearing );
    }
} );

//-------------------------------------------------------------------------------------------------
// Aim a falling rock at the centre of the cabin roof and a detached thruster
// at the right side. Both encounters start with a 1 mm gap in free fall.

test ( 'Rocks and metal hitting the detached cabin drive the 3 Hz and 4 Hz swings in live play and replay', () =>
{
    for ( const strike of [ 'rock', 'thruster', 'both' ] )
    {
        const { world, recording } = flight();
        Object.assign ( world.ship, { x: 80, y: 35 } );
        world.crash ( 'Breakup in flight' );
        const findPart = name => world.wreckage.find ( piece => wreckageParts [ piece.part ].name === name );
        const cabin    = findPart ( 'crew cabin' );
        const thruster = findPart ( 'thruster' );
        world.wreckage  = [ cabin ];
        world.particles = [];
        Object.assign ( cabin, { x: 80, y: 40, vx: 0, vy: 0, angle: 0, omega: 0 } );
        let rockMomentum = 0;
        if ( strike !== 'thruster' )
        {
            const size = .4;
            const rock = spawnFallingRock ( world,
            {
                x: 80 - .28 * size, y: 40 - 1.3 - .85 * size - .001,
                vx: 0, vy: 4, size, angle: 0, spin: 0
            } );
            rockMomentum = rock.mass * 4;
        }
        if ( strike !== 'rock' )
        {
            Object.assign ( thruster, { x: 81.651, y: 40, vx: -4, vy: 0, angle: 0, omega: 0 } );
            world.wreckage.push ( thruster );
        }
        recording.recordSnapshot ( world, true );
        const bearing = recording.needles.adfBearing;
        advanceWorld ( world, STEP );
        close ( world.rockImpactMomentum, rockMomentum );
        const metalMomentum = world.impactMomentum - rockMomentum;
        if ( strike === 'both' )
        {
            // The first strike changes the contact velocity of the second.
            assert.ok ( metalMomentum > 0 );
        }
        else
        {
            close ( metalMomentum, strike === 'rock' ? 0 : wreckageParts [ thruster.part ].mass * 4 );
        }

        const swing = elapsed =>
        {
            const rock  = 36 * rockMomentum * Math.sin ( 6 * Math.PI * elapsed );
            const metal = 18 * metalMomentum * Math.sin ( 8 * Math.PI * elapsed );
            return ( rock + metal ) * Math.PI / 180 / LANDER_MASS * Math.exp ( -4.6 * elapsed );
        };
        for ( let tick = 1; tick <= 36; tick++ )
        {
            advanceWorld ( world, STEP );
            close ( world.impactMomentum, 0 );
            close ( recording.needles.pitch, swing ( tick * STEP ) );
            close ( recording.needles.adfBearing, bearing + swing ( tick * STEP ) );
        }
        const replay = recording.finish ( world, world.pendingCrash );
        for ( const tick of [ 25, 1, 5, 13 ] )
        {
            const needles = sampleReplayAt ( replay, tick * STEP ).needles;
            const offset  = swing ( ( tick - 1 ) * STEP );
            close ( needles.pitch, offset );
            close ( needles.adfBearing, bearing + offset );
        }
    }
} );

//-------------------------------------------------------------------------------------------------
// At release the chip outlines straddle the cabin floor, 10 cm above the
// blast centre. Only the inward chip should register as it crosses the floor.

test ( 'Metal chips shake pitch and ADF at 4 Hz in live play and replay without altering the breakup', () =>
{
    for ( const size of [ .14, .32, .48 ] )
    {
        const { world, recording } = detachedPart ( 'crew cabin', { x: 80, y: 40 } );
        const bearing              = recording.needles.adfBearing;
        const chip                 = { kind: 'metal', x: 80, y: 41.4, vx: 0, vy: -14, size, angle: 0, spin: 0, life: 1, max: 1 };
        world.particles.push ( chip, { ...chip, vy: 14 }, { ...chip, kind: 'spark' } );
        const momentum = 500 * size ** 2 * 14;
        const swing    = elapsed => 18 * Math.PI / 180 * momentum / LANDER_MASS *
            Math.exp ( -4.6 * elapsed ) * Math.sin ( 8 * Math.PI * elapsed );
        for ( let tick = 1; tick <= 36; tick++ )
        {
            advanceWorld ( world, STEP );
            close ( world.impactMomentum, tick === 1 ? momentum : 0 );
            close ( world.rockImpactMomentum, 0 );
            close ( recording.needles.pitch, swing ( ( tick - 1 ) * STEP ) );
            close ( recording.needles.adfBearing, bearing + recording.needles.pitch );
            close ( chip.vy, -14 + GRAVITY * tick * STEP );
            close ( world.wreckage [ 0 ].vy, GRAVITY * tick * STEP );
        }
        assert.equal ( world.particles.length, 3 );
        const replay = recording.finish ( world, world.pendingCrash );
        assert.deepEqual ( replay.events.map ( event => event.type ), [ 'crash' ] );
        for ( const tick of [ 25, 1, 5, 13 ] )
        {
            const needles = sampleReplayAt ( replay, tick * STEP ).needles;
            close ( needles.pitch, swing ( ( tick - 1 ) * STEP ) );
            close ( needles.adfBearing, bearing + needles.pitch );
        }
    }
} );

//-------------------------------------------------------------------------------------------------
// A partial tank and a full tank burn for the same time. Replay must preserve the fuel
// before impact, interpolate the rapid burn between samples and keep the tank empty.

test ( 'An explosion consumes the remaining fuel over 0.8 seconds of simulation and replay', () =>
{
    for ( const remaining of [ DIFFICULTIES.easy.fuelCapacity, 13.75, 0 ] )
    {
        const { world, recording } = flight();
        world.ship.fuel = remaining;
        recording.recordSnapshot ( world, true );
        advanceWorld ( world, 5 * STEP );
        world.crash ( 'Test explosion' );
        const impactTime = world.recordClock;
        assert.equal ( world.ship.fuel, remaining );
        assert.equal ( world.ship.structure, 0 );
        for ( let tick = 1; tick <= 100; tick++ )
        {
            advanceWorld ( world, STEP );
            if ( tick === 48 )
            {
                close ( world.ship.fuel, remaining / 2 );
                world.mode = 'paused';
                assert.equal ( advanceWorld ( world, 1 ), 0 );
                close ( world.ship.fuel, remaining / 2 );
                world.mode = 'crashed';
            }
            if ( tick >= 96 )
            {
                assert.equal ( world.ship.fuel, 0 );
            }
        }
        const replay = recording.finish ( world, world.pendingCrash );
        const fuelAt = offset => sampleReplayAt ( replay, impactTime + offset ).ship.fuel;
        assert.equal ( fuelAt ( -.001 ), remaining );
        close ( fuelAt ( .30 ), remaining * .625 );
        close ( fuelAt ( .40 ), remaining / 2 );
        close ( fuelAt ( .79 ), remaining / 80 );
        assert.equal ( fuelAt ( .81 ), 0 );
        close ( fuelAt ( .10 ), remaining * .875 );
    }
} );

//-------------------------------------------------------------------------------------------------
// A powered shelf stop keeps the flight open well beyond the initial descent.
// Trigger an explosion above the floor so some wreckage is still airborne at the deadline.

test ( 'A long flight replays from launch through five seconds after the blast while live play continues', () =>
{
    const { world, recording } = flight();
    Object.assign ( world.ship, { x: 25.5, y: 33, vy: 1 } );
    const launch = { ...world.ship };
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
    close ( replay.start, 0 );
    close ( replay.end, blastTime + 5 );
    close ( replay.duration, 40 );
    close ( replay.frames [ 0 ].t, 0 );
    assert.deepEqual ( sampleReplayAt ( replay, replay.start ).ship, launch );
    assert.ok ( replay.events.every ( cue => cue.t >= replay.start - 1e-5 && cue.t <= replay.end ) );
    close ( replay.events.find ( cue => cue.type === 'crash' ).t, blastTime );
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
        // This cue falls beyond the original five-second tail, before the late impact.

        if ( i === 7 / STEP )
        {
            world.events.sound ( 'rock', .5 );
        }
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
    assert.equal ( sampleReplayAt ( replay, explosion - STEP ).mode, 'landed' );
    assert.equal ( sampleReplayAt ( replay, explosion - STEP ).pendingResult?.kind, 'land' );
    assert.equal ( sampleReplayAt ( replay, explosion ).pendingResult, null );
    assert.equal ( replay.frames.at ( -1 ).mode, 'crashed' );
    assert.ok ( replay.events.some ( cue => cue.type === 'land' ) );
    assert.ok ( replay.events.some ( cue => cue.type === 'rock' && cue.t > cutoff + 5 && cue.t < explosion ) );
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
    const impacts = replay.events.filter ( event => event.type === 'rock' );
    const damage  = .5 + 1.5 * ( .36 - .14 ) / ( .81 - .14 );

    // The last landing is six ticks beyond the clip. The beacons should still
    // show the unsettled state there, even though the final result is a success.

    const firstLanding = replay.events.find ( event => event.type === 'land' ).t;
    assert.equal ( sampleReplayAt ( replay, firstLanding - STEP / 2 ).pendingResult, null );
    assert.equal ( sampleReplayAt ( replay, firstLanding ).pendingResult?.kind, 'land' );
    assert.equal ( sampleReplayAt ( replay, replay.end ).pendingResult, null );
    for ( const [ i, hit ] of impacts.entries() )
    {
        const before = sampleReplayAt ( replay, hit.t - STEP / 2 );
        const after  = sampleReplayAt ( replay, hit.t );
        assert.equal ( before.pendingResult?.kind, 'land' );
        assert.equal ( after.pendingResult, null );
        close ( before.ship.structure, 100 - damage * i );
        close ( after.ship.structure, 100 - damage * ( i + 1 ) );
        const gauge = flightGauges ( after.ship, after.t ).structure;
        assert.equal ( gauge.litBlocks, 9 );
        assert.equal ( gauge.reading, i === 0 ? '99%' : '98%' );
    }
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
    close ( world.ship.fuel, world.ship.capacity - 2.42 * STEP );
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

test ( 'A fractional last burn scales the main and roll impulses before the first reserve cutout', () =>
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

test ( 'Combined commands consume the five-unit reserve only while firing and replay every burst', () =>
{
    const { world, recording } = flight();
    const { ship }             = world;
    const thrust               = () => ( { main: true, left: false, right: false } );
    const allJets              = () => ( { main: true, left: true, right: true } );

    // Run the tank dry between regular replay samples, partway through the second burn tick.

    Object.assign ( ship, { x: 80, y: 35, vy: 0, fuel: 1.5 * 1.9 * STEP } );
    recording.recordSnapshot ( world );
    advanceWorld ( world, 2 * STEP, thrust );
    assert.equal ( ship.fuel, 0 );
    assert.equal ( ship.reserveFuel, RESERVE_FUEL );
    const emptyTime  = world.recordClock;
    const entrySpeed = ship.vy;
    const samples    = [];
    const rate       = 1.9 + 2 * .26;
    for ( let i = 0; ship.reserveFuel > 0 && i < 20 / STEP; i++ )
    {
        const before  = ship.vy;
        const balance = ship.reserveFuel;
        advanceWorld ( world, STEP, allJets );
        const firing = ship.main;
        const power  = firing ? Math.min ( 1, balance / ( rate * STEP ) ) : 0;
        close ( ship.vy - before, ( GRAVITY - 4.65 * power ) * STEP );
        close ( ship.reserveFuel, balance - rate * power * STEP );
        const expected = firing ? [ 'main', 'left', 'left', 'right', 'right' ] : [];
        assert.deepEqual ( activeJets ( ship ).map ( jet => jet.command ), expected );
        assert.equal ( ship.fuel, 0 );
        samples.push ( { time: world.recordClock, firing } );
    }
    close ( ship.vy, entrySpeed + ( world.recordClock - emptyTime ) * GRAVITY - 4.65 * RESERVE_FUEL / rate );
    close ( ship.omega, 0 );
    assert.equal ( ship.reserveFuel, 0 );
    // Each complete group delivers half thrust. The last burst can run out of fuel.
    for ( let start = 0; start + 112 <= samples.length; start += 112 )
    {
        const group = samples.slice ( start, start + 112 );
        assert.equal ( group.filter ( sample => sample.firing ).length, 56 );
    }
    advanceWorld ( world, STEP, allJets );
    assert.deepEqual ( activeJets ( ship ), [] );

    const replay = recording.finish ( world, {} );
    assert.equal ( sampleReplayAt ( replay, emptyTime ).ship.fuel, 0 );
    const alarms = replay.events.filter ( event => event.type === 'fuelLow' );
    const ticks  = Math.round ( world.recordClock / STEP );
    assert.deepEqual ( alarms.map ( event => Math.round ( event.t / STEP ) ),
        Array.from ( { length: Math.ceil ( ticks / 60 ) }, ( _, i ) => 1 + 60 * i ) );
    assert.equal ( sampleReplayAt ( replay, world.recordClock - STEP ).ship.reserveFuel, 0 );
    for ( const { time, firing } of samples )
    {
        const frame = sampleReplayAt ( replay, time );
        assert.equal ( frame.ship.main, firing );
        assert.equal ( frame.ship.left, firing );
        assert.equal ( frame.ship.right, firing );
        assert.equal ( frame.ship.fuel, 0 );
        assert.equal ( frame.ship.reservePulse.firing, firing );
    }
    assert.equal ( replay.frames.at ( -1 ).ship.main, false );
} );

//-------------------------------------------------------------------------------------------------

test ( 'The empty tank warning keeps double speed while coasting and after the last reserve burn', () =>
{
    const { world, recording } = flight();
    Object.assign ( world.ship, { fuel: 0, reserveFuel: .01, structure: 10 } );
    recording.recordSnapshot ( world );
    for ( let tick = 1; tick <= 245; tick++ )
    {
        advanceWorld ( world, STEP, () => ( { main: tick > 150 } ) );
    }
    const replay = recording.finish ( world, {} );
    const ticks  = type => replay.events.filter ( cue => cue.type === type ).map ( cue => Math.round ( cue.t / STEP ) );
    assert.equal ( world.ship.reserveFuel, 0 );
    assert.deepEqual ( ticks ( 'fuelLow' ), [ 1, 61, 121, 181, 241 ] );
    assert.deepEqual ( ticks ( 'structureLow' ), [ 1, 121, 241 ] );
    for ( const [ tick, lit ] of [ [ 30, false ], [ 60, true ], [ 153, false ], [ 154, false ], [ 180, true ], [ 210, false ] ] )
    {
        const frame = sampleReplayAt ( replay, tick * STEP );
        assert.equal ( flightGauges ( frame.ship, frame.t, frame.mode ).fuel.illuminated, lit );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Random reserve bursts deliver about half of normal thrust over time', () =>
{
    const { world }  = flight();
    const command    = { main: false, left: false, right: true };
    const durations  = new Set();
    let totalTicks   = 0;
    let poweredTicks = 0;
    for ( let i = 1; i <= 100; i++ )
    {
        const ship   = { ...world.ship, fuel: 0 };
        const random = seeded ( i );
        let ticks    = 0;
        while ( ship.reserveFuel > 0 && ticks < 180 / STEP )
        {
            const power = integrateFlight ( ship, command, STEP, random );
            assert.ok ( power === 0 || power === 1 || ship.reserveFuel === 0 );
            poweredTicks += power;
            ticks++;
        }
        assert.equal ( ship.reserveFuel, 0 );
        close ( ship.omega, 1.15 * RESERVE_FUEL / .26 );
        totalTicks += ticks;
        durations.add ( ticks );
    }
    assert.ok ( durations.size > 1 );
    assert.ok ( Math.abs ( poweredTicks / totalTicks - .5 ) < .01 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Roll alone draws full torque in random bursts that survive releases and pauses in either phase', () =>
{
    function sequence ( seed, interrupt )
    {
        const { world } = flight ( seed );
        const { ship }  = world;
        const press     = () => ( { main: false, left: false, right: true } );
        const phases    = [];
        Object.assign ( ship, { x: 80, y: 35, vy: 0, fuel: 0 } );
        for ( let i = 0; i < 4 / STEP; i++ )
        {
            const before  = ship.omega;
            const balance = ship.reserveFuel;
            advanceWorld ( world, STEP, press );
            assert.equal ( ship.main, false );
            assert.equal ( ship.left, false );
            close ( ship.omega - before, ship.right ? 1.15 * STEP : 0 );
            if ( phases.at ( -1 )?.firing !== ship.right )
            {
                phases.push ( { firing: ship.right, ticks: 0 } );
            }
            const phase = phases.at ( -1 );
            phase.ticks++;
            if ( interrupt && phases.length <= 2 && phase.ticks === 3 )
            {
                const pulse = structuredClone ( ship.reservePulse );
                advanceWorld ( world, 7 * STEP );
                assert.deepEqual ( activeJets ( ship ), [] );
                world.mode = 'paused';
                assert.equal ( advanceWorld ( world, 2, press ), 0 );
                world.mode = 'flight';
                assert.deepEqual ( ship.reservePulse, pulse );
            }
            close ( ship.reserveFuel, balance - ( phase.firing ? .26 * STEP : 0 ) );
        }
        close ( ship.omega, ( RESERVE_FUEL - ship.reserveFuel ) * 1.15 / .26 );
        return phases;
    }
    const phases = sequence ( 2, false );
    assert.equal ( phases [ 0 ].firing, false );
    for ( const firing of [ false, true ] )
    {
        const lengths = phases.filter ( phase => phase.firing === firing ).map ( phase => phase.ticks );
        assert.ok ( new Set ( lengths ).size > 1 );
    }
    assert.deepEqual ( sequence ( 2, true ), phases );
    assert.notDeepEqual ( sequence ( 3, false ), phases );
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
    close ( world.ship.fuel, world.ship.capacity - 1.9 * STEP );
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
    close ( world.ship.fuel, world.ship.capacity - .26 * STEP );
    close ( world.ship.omega, -1.15 * STEP );
    assert.equal ( advanceWorld ( world, 0 ), 0 );
    assert.equal ( advanceWorld ( world, STEP / 2 ), 1 );
    close ( world.recordClock, 9 * STEP );
} );
