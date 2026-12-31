//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-29
// Author:      Rohin Gosling
// Description: Check structural repairs, independent supplies and wrench timing in flight and replay.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { STEP }                      from '../src/game/constants.js';
import { DIFFICULTIES }              from '../src/game/difficulty.js';
import { landerShape }               from '../src/game/lander.js';
import { seeded }                    from '../src/game/math.js';
import { CAMPAIGN }                  from '../src/levels/campaign.js';
import { strobeIntensity }           from '../src/render/strobe.js';
import { createRecording }           from '../src/replay/recording.js';
import { sampleReplayAt }            from '../src/replay/sample.js';
import { RESERVE_FUEL }              from '../src/simulation/flight.js';
import { generateTerrain }           from '../src/simulation/terrain.js';
import { advanceWorld, createWorld } from '../src/simulation/world.js';
import { adfBearing }                from '../src/ui/instrument-needles.js';

//-------------------------------------------------------------------------------------------------

function approach ( world, structure )
{
    const site = world.terrain.repairStop;
    const y    = site.y - landerShape ( 0 ).maxY - .1;
    Object.assign ( world.ship, { x: site.x, y, vx: 0, vy: .35, a: 0, omega: 0, structure } );
}

function flight ( level, structure, fuel = 15, rules = DIFFICULTIES.easy )
{
    const recording = createRecording();
    const events    =
    {
        sound:    ( type, intensity ) => recording.addSound ( world.recordClock, type, intensity ),
        cutoff:   () => {},
        snapshot: ( force = true ) => recording.recordSnapshot ( world, force )
    };
    const world = createWorld ( level, rules, events, seeded ( 731 ) );
    world.mode      = 'flight';
    world.recording = true;
    world.ship.fuel = fuel;
    approach ( world, structure );
    recording.recordSnapshot ( world, true );
    return { world, recording };
}

function settle ( world )
{
    for ( let i = 0; i < 4 / STEP && !world.ledgeRest?.asleep; i++ )
    {
        advanceWorld ( world, STEP );
    }
    assert.equal ( world.mode, 'flight', world.terrain.name );
    assert.ok ( world.ledgeRest?.asleep, world.terrain.name );
}

function advance ( world, seconds, main = false )
{
    for ( let i = 0; i < Math.round ( seconds / STEP ); i++ )
    {
        advanceWorld ( world, STEP, () => ( { main, left: false, right: false } ) );
    }
}

function close ( actual, expected )
{
    assert.ok ( Math.abs ( actual - expected ) < 1e-8, `${ actual } should be near ${ expected }` );
}

//-------------------------------------------------------------------------------------------------

test ( 'The designer rejects an early repair pad, multiple repair sites and a shared fuel bay', () =>
{
    const design = CAMPAIGN [ 25 ];
    const site   = design.fuel [ 0 ];
    assert.throws ( () => generateTerrain ( 9, { ...CAMPAIGN [ 8 ], repair: site } ), /level 10/ );
    assert.throws ( () => generateTerrain ( 26, { ...design, repair: [ site, design.repair ] } ), /one centre/ );
    assert.throws ( () => generateTerrain ( 26, { ...design, repair: site } ), /independent approach/ );
} );

test ( 'Every repair deck supports a two-foot landing and restores only structure', () =>
{
    for ( let level = 10; level <= CAMPAIGN.length; level++ )
    {
        const { world } = flight ( level, 41.5, DIFFICULTIES.hard.fuelCapacity, DIFFICULTIES.hard );
        const fuelStops = world.fuelStops;
        settle ( world );
        assert.equal ( world.repairSupply, 100 );
        assert.equal ( world.ship.structure, 41.5 );
        advance ( world, .1 );
        assert.equal ( world.repairSupply, 99 );
        assert.equal ( world.ship.structure, 42.5 );
        assert.equal ( world.ship.fuel, DIFFICULTIES.hard.fuelCapacity );
        assert.equal ( world.fuelStops, fuelStops );
        assert.equal ( world.recordAnchorTime, null );
    }
} );

test ( 'Repair strokes follow the simulation clock and stop at full HP, including a fractional last tick', () =>
{
    for ( const rules of Object.values ( DIFFICULTIES ) )
    {
        const { world, recording } = flight ( 26, 83.74, 13, rules );
        settle ( world );
        const start = world.recordClock;
        advance ( world, .5 );
        world.mode = 'paused';
        advance ( world, 1 );
        close ( world.ship.structure, 88.74 );
        close ( world.repairSupply, 95 );
        world.mode = 'flight';
        advance ( world, 2 );
        assert.equal ( world.ship.structure, 100 );
        assert.equal ( world.ledgeRest.repaired, true );
        close ( world.repairSupply, 83.74 );
        assert.equal ( world.ship.fuel, 13 );

        const replay  = recording.finish ( world, {} );
        const strokes = replay.events.filter ( event => event.type === 'repair' );
        assert.equal ( strokes.length, 4 );
        assert.ok ( !replay.events.some ( event => event.type.startsWith ( 'refuel' ) ) );
        strokes.forEach ( ( stroke, i ) => close ( stroke.t, start + STEP + .5 * i ) );
        const sample = sampleReplayAt ( replay, start + .754 );
        close ( sample.ship.structure, 91.28 );
        close ( sample.repairSupply, 92.46 );
        close ( sampleReplayAt ( replay, start + 195 * STEP ).ship.structure, 99.99 );
        close ( sampleReplayAt ( replay, start + 196 * STEP ).ship.structure, 100 );
        assert.equal ( sampleReplayAt ( replay, 0 ).repairSupply, 100 );
    }
} );

test ( 'Early liftoff stops the wrench and a later visit can exhaust exactly the remaining supply', () =>
{
    const { world, recording } = flight ( 10, 10 );
    settle ( world );
    advance ( world, 8.25 );
    assert.equal ( world.ship.structure, 92.5 );
    advance ( world, .5, true );
    assert.equal ( world.ledgeRest, null );
    assert.equal ( world.repairSupply, 17.5 );
    const lastFuel = world.ship.fuel;
    const strokes  = () => recording.finish ( world, {} ).events.filter ( event => event.type === 'repair' ).length;
    assert.equal ( strokes(), 17 );

    // Simulate further damage away from the deck and return for the outstanding balance.

    approach ( world, 45 );
    settle ( world );
    advance ( world, 3 );
    assert.equal ( world.repairSupply, 0 );
    assert.equal ( world.ship.structure, 62.5 );
    assert.equal ( world.ship.fuel, lastFuel );
    assert.ok ( world.ledgeRest.repairComplete && !world.ledgeRest.repaired );
    assert.equal ( strokes(), 21 );

    const site = world.terrain.repairStop;
    assert.equal ( strobeIntensity ( world.ship, world.terrain, 1, false ), 1 );
    close ( adfBearing ( world.terrain, { x: site.x - 2, y: site.y } ), Math.PI / 2 );
    advance ( world, .5, true );
    approach ( world, 40 );
    settle ( world );
    advance ( world, 1 );
    assert.equal ( world.ship.structure, 40 );
    assert.equal ( strokes(), 21 );
} );

test ( 'Repair beyond 30 HP silences only the structure warning and a full hull consumes no supply', () =>
{
    const { world, recording } = flight ( 10, 20, 15 );
    settle ( world );
    advance ( world, 1 );
    assert.equal ( world.ship.structure, 30 );
    assert.ok ( world.alarmTicks.structureLow > 0 );
    advance ( world, STEP );
    close ( world.ship.structure, 30 + 10 * STEP );
    assert.equal ( world.alarmTicks.structureLow, 0 );
    assert.ok ( world.alarmTicks.fuelLow > 0 );
    assert.ok ( recording.finish ( world, {} ).events.some ( event => event.type === 'structureLow' ) );

    const full = flight ( 10, 100 );
    settle ( full.world );
    advance ( full.world, 1 );
    assert.equal ( full.world.repairSupply, 100 );
    assert.ok ( !full.recording.finish ( full.world, {} ).events.some ( event => event.type === 'repair' ) );
} );

test ( 'A lander on reserve can repair and lift off without replenishing its fuel or reserve', () =>
{
    const { world }        = flight ( 10, 32, 0 );
    const remaining        = RESERVE_FUEL / 2;
    world.ship.reserveFuel = remaining;
    advanceWorld ( world, 3 * STEP, () => ( { left: true } ) );
    assert.equal ( world.ship.left, false );
    const pulse = structuredClone ( world.ship.reservePulse );
    settle ( world );
    const restingY = world.ship.y;
    advance ( world, 1 );
    assert.equal ( world.ship.structure, 42 );
    assert.equal ( world.repairSupply, 90 );
    assert.equal ( world.ship.fuel, 0 );
    assert.equal ( world.ship.reserveFuel, remaining );
    assert.deepEqual ( world.ship.reservePulse, pulse );

    // Main thrust resumes the initial cutout interrupted by touchdown.

    advance ( world, pulse.remaining * STEP, true );
    assert.equal ( world.ship.main, false );
    assert.equal ( world.ship.reserveFuel, remaining );
    advance ( world, 5 * STEP, true );
    assert.equal ( world.ship.main, true );
    assert.equal ( world.ledgeRest, null );
    assert.equal ( world.pendingResult, null );
    assert.ok ( world.ship.y < restingY && world.ship.vy < 0 );
    close ( world.ship.reserveFuel, remaining - 5 * 1.9 * STEP );
    assert.equal ( world.ship.fuel, 0 );
    assert.equal ( world.repairSupply, 90 );
} );

test ( 'A repair pad cannot refuel a stranded lander', () =>
{
    const { world } = flight ( 10, 32, 0 );
    world.ship.reserveFuel = 0;
    advance ( world, 5 );
    assert.equal ( world.pendingResult?.kind, 'miss' );
    assert.equal ( world.ship.fuel, 0 );
    assert.equal ( world.repairSupply, 100 );
} );
