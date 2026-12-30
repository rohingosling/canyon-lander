//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Verify finite fuel supplies across landings, takeoff and replay.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { STEP }                          from '../src/game/constants.js';
import { DIFFICULTIES }                  from '../src/game/difficulty.js';
import { landerShape }                   from '../src/game/lander.js';
import { seeded }                        from '../src/game/math.js';
import { CAMPAIGN }                      from '../src/levels/campaign.js';
import { strobeIntensity }               from '../src/render/strobe.js';
import { createRecording }               from '../src/replay/recording.js';
import { sampleReplayAt }                from '../src/replay/sample.js';
import { RESERVE_TICKS }                 from '../src/simulation/flight.js';
import { mainPlumeTerrainHit }           from '../src/simulation/plume.js';
import { generateTerrain, surfaceBelow } from '../src/simulation/terrain.js';
import { advanceWorld, createWorld }     from '../src/simulation/world.js';

const referencePad = generateTerrain ( 26 ).fuelStops [ 0 ];

//-------------------------------------------------------------------------------------------------
// Place two copies of a campaign pad in the test chamber, including its collision geometry.

function stopAt ( x )
{
    const offset    = x - referencePad.x;
    const translate = point => ( { x: point.x + offset, y: point.y } );
    return {
        ...referencePad, x, left: referencePad.left + offset, right: referencePad.right + offset,
        outline: referencePad.outline.map ( translate ),
        feet: referencePad.feet.map ( translate ),
        supports: referencePad.supports.map ( span => span.map ( translate ) )
    };
}

//-------------------------------------------------------------------------------------------------

test ( 'Every service pad reads as metal above its rock foundation during a braking burn', () =>
{
    for ( let level = 1; level <= CAMPAIGN.length; level++ )
    {
        const terrain = generateTerrain ( level );
        for ( const { x, y } of terrain.serviceStops )
        {
            assert.equal ( surfaceBelow ( terrain, x, y - 5 ), y );
            assert.ok ( surfaceBelow ( terrain, x, y + 3 ) > y );
            for ( const a of [ -.058, -.05, 0, .05, .058 ] )
            {
                const hit = mainPlumeTerrainHit ( terrain, { x, y: y - 4.05, a, main: true } );
                assert.equal ( hit?.side, 'service', terrain.name );
            }
        }
    }
} );

//-------------------------------------------------------------------------------------------------

function approach ( { fuel = 5, structure = 100, x = 80, descent = .35, rules = DIFFICULTIES.easy, stops = [ stopAt ( 80 ), stopAt ( 60 ) ] } = {} )
{
    const recording = createRecording();
    const events    = {
        sound:    ( type, intensity ) => recording.addSound ( world.recordClock, type, intensity ),
        cutoff:   () => {},
        snapshot: ( force = true ) => recording.recordSnapshot ( world, force )
    };
    const world     = createWorld ( 1, rules, events, seeded ( 731 ) );
    const decks     = stops.flatMap ( stop => [ stop.outline, ...stop.supports ] );
    const y         = stops [ 0 ].y - landerShape ( 0 ).maxY - .1;
    world.terrain   = { ...world.terrain, formations: decks, fuelStops: stops, serviceStops: stops };
    world.fuelStops = stops.map ( site => ( { ...site, fuel: rules.fuelCapacity, capacity: rules.fuelCapacity } ) );
    world.mode      = 'flight';
    world.recording = true;
    Object.assign ( world.ship, { x, y, vx: 0, vy: descent, a: 0, omega: 0, fuel, structure } );
    recording.recordSnapshot ( world, true );
    return { world, recording };
}

//-------------------------------------------------------------------------------------------------

function advance ( world, seconds, main = false )
{
    const actions = { main, left: false, right: false };
    for ( let i = 0; i < Math.round ( seconds / STEP ) && world.mode === 'flight'; i++ )
    {
        advanceWorld ( world, STEP, () => actions );
    }
}

//-------------------------------------------------------------------------------------------------

function settle ( world )
{
    for ( let i = 0; i < 4 / STEP && !world.ledgeRest?.asleep; i++ )
    {
        advanceWorld ( world, STEP );
    }
    assert.ok ( world.ledgeRest?.asleep );
    assert.equal ( world.mode, 'flight' );
}

//-------------------------------------------------------------------------------------------------

test ( 'Feet raise dust and sound without sparks on charged and spent fuel pads', () =>
{
    for ( const spent of [ false, true ] )
    {
        const { world } = approach ( { descent: 1.5 } );
        const sounds    = [];
        world.events.sound = name => sounds.push ( name );
        if ( spent )
        {
            world.fuelStops = [];
        }
        advance ( world, .1 );
        assert.ok ( sounds.includes ( 'foot' ) );
        assert.ok ( world.particles.some ( particle => particle.footContactDust && particle.impactSide === 'service' ) );
        assert.ok ( !world.particles.some ( particle => particle.kind === 'spark' ) );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Burning the last fuel does not overlap the previous double-beep', () =>
{
    for ( const [ command, rate ] of [ [ 'main', 1.9 ], [ 'left', .26 ], [ 'right', .26 ] ] )
    {
        const { world, recording } = approach ( { fuel: 2.5 * rate * STEP } );
        const pressed              = () => ( { [ command ]: true } );
        advanceWorld ( world, 2 * STEP, pressed );
        assert.ok ( world.ship.fuel > 0 );
        advanceWorld ( world, STEP, pressed );
        assert.equal ( world.ship.fuel, 0 );
        advanceWorld ( world, 5 * STEP, pressed );
        const { events } = recording.finish ( world, {} );
        assert.deepEqual ( events.filter ( event => event.type === 'fuelLow' ).map ( event => event.t ), [ STEP ], command );
        assert.ok ( !events.some ( event => event.type === 'fuelEmpty' ), command );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Starting a refill on reserve restores one fuel double-beep per second', () =>
{
    const { world, recording } = approach ( { fuel: 0 } );
    settle ( world );
    advance ( world, 2.5 );
    const { events } = recording.finish ( world, {} );
    const firstPump  = events.find ( event => event.type === 'refuel' ).t;
    const alarms     = events.filter ( event => event.type === 'fuelLow' );
    assert.ok ( alarms [ 1 ].t < firstPump && alarms.at ( -1 ).t > firstPump + 1 );
    for ( let i = 1; i < alarms.length; i++ )
    {
        const interval = alarms [ i ].t - alarms [ i - 1 ].t;
        assert.equal ( Math.round ( interval / STEP ), alarms [ i ].t < firstPump ? 60 : 120 );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Refuelling clears only the fuel alarm while the structure alarm continues', () =>
{
    const { world, recording } = approach ( { fuel: 0, structure: 10 } );
    const warningLevel         = world.ship.capacity * .30;
    const timeToWarning        = warningLevel / 4;

    // Delay service with both supplies exhausted so reaching 30% exactly coincides
    // with the scheduled warning at eight seconds plus one simulation step.

    world.ship.reserveTicks = 0;
    advance ( world, 8 + STEP - timeToWarning, true );
    assert.equal ( world.ship.fuel, 0 );
    advance ( world, timeToWarning );
    assert.equal ( world.ship.fuel, warningLevel );
    advance ( world, 2 );
    assert.equal ( world.ship.structure, 10 );
    const { events } = recording.finish ( world, {} );
    const ticks      = type => events.filter ( event => event.type === type ).map ( event => Math.round ( event.t / STEP ) );
    assert.deepEqual ( ticks ( 'structureLow' ), [ 1, 121, 241, 361, 481, 601, 721, 841, 961, 1081, 1201 ] );
    assert.deepEqual ( ticks ( 'fuelLow' ), [ 1, 61, 121, 181, 241, 301, 361, 421, 481, 601, 721, 841, 961 ] );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A partial refill above 30% restarts the fuel alarm immediately on the next low reading', () =>
{
    const warningLevel         = DIFFICULTIES.easy.fuelCapacity * .30;
    const { world, recording } = approach ( { fuel: warningLevel + .01 } );
    advance ( world, STEP, true );
    assert.ok ( world.ship.fuel < warningLevel );
    settle ( world );
    advance ( world, .25 );
    assert.ok ( world.ship.fuel > warningLevel );
    const takeoff = world.recordClock;
    advance ( world, .75, true );
    assert.ok ( world.ship.fuel < warningLevel );
    advance ( world, 2.5 );
    const { events } = recording.finish ( world, {} );
    const signals    = events.filter ( event => event.type === 'fuelLow' );
    assert.equal ( signals [ 0 ].t, STEP );
    assert.deepEqual ( signals.slice ( 1 ).map ( event => Math.round ( ( event.t - takeoff ) / STEP ) ), [ 63, 183, 303 ] );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A destructive collision and subsequent fuel burn-off do not start low-level alarms', () =>
{
    const { world, recording } = approach ( { fuel: 35 } );
    world.crash ( 'Test explosion' );
    assert.ok ( world.ship.fuel > 0 );
    for ( let i = 0; i < .8 / STEP; i++ )
    {
        advanceWorld ( world, STEP );
    }
    assert.equal ( world.ship.fuel, 0 );
    const { events } = recording.finish ( world, world.pendingCrash );
    assert.ok ( events.some ( event => event.type === 'crash' ) );
    assert.ok ( !events.some ( event => event.type === 'fuelLow' || event.type === 'structureLow' ) );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Damage persists during and after refuelling, and arriving full draws nothing', () =>
{
    const capacity = DIFFICULTIES.easy.fuelCapacity;
    for ( const fuel of [ capacity, capacity - 1 ] )
    {
        const { world, recording } = approach ( { fuel, structure: 15 } );
        settle ( world );
        const start = world.recordClock;
        advance ( world, 9 );
        assert.equal ( world.ship.structure, 15 );
        assert.equal ( world.ship.fuel, capacity );
        assert.equal ( world.fuelStops [ 0 ].fuel, fuel );
        assert.equal ( world.fuelStops [ 1 ].fuel, capacity );
        const replay      = recording.finish ( world, {} );
        const completions = replay.events.filter ( event => event.type === 'refuelComplete' );
        assert.equal ( completions.length, fuel < capacity ? 1 : 0 );
        assert.equal ( replay.events.filter ( event => event.type === 'refuel' ).length, capacity - fuel );
        assert.ok ( replay.frames.every ( frame => frame.ship.structure === 15 ) );
        assert.equal ( sampleReplayAt ( replay, start + .125 ).ship.structure, 15 );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Each attempt starts the lander and every fuel pad with a full tank for the chosen difficulty', () =>
{
    for ( const [ difficulty, capacity ] of Object.entries ( { easy: 50, medium: 40, hard: 30 } ) )
    {
        const world = createWorld ( 100, DIFFICULTIES [ difficulty ], {}, seeded ( 731 ) );
        assert.equal ( world.ship.capacity, capacity );
        assert.equal ( world.ship.fuel, capacity );
        assert.ok ( world.fuelStops.length > 1 );
        assert.equal ( world.fuelStops.length, world.terrain.fuelStops.length );
        for ( const supply of world.fuelStops )
        {
            assert.equal ( supply.capacity, capacity );
            assert.equal ( supply.fuel, capacity );
        }
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Empty tanks fill at four units per simulation second after both feet settle', () =>
{
    for ( const rules of Object.values ( DIFFICULTIES ) )
    {
        const { world } = approach ( { fuel: 0, rules } );
        const stops     = world.fuelStops;
        advance ( world, .3 );
        assert.equal ( world.ship.fuel, 0 );
        assert.equal ( world.fuelStops, stops );
        settle ( world );
        assert.equal ( world.ship.fuel, 0 );
        advance ( world, STEP );
        assert.equal ( world.ship.fuel, 4 * STEP );
        assert.equal ( world.fuelStops [ 0 ].fuel, rules.fuelCapacity - 4 * STEP );
        advance ( world, 1 - STEP );
        assert.equal ( world.ship.fuel, 4 );
        advance ( world, rules.fuelCapacity / 4 - 1 - STEP );
        assert.ok ( world.ship.fuel < rules.fuelCapacity );
        assert.ok ( Math.abs ( world.fuelStops [ 0 ].fuel - 4 * STEP ) < 1e-9 );
        assert.ok ( !world.ledgeRest.refuelled );
        advance ( world, STEP );
        assert.equal ( world.ship.fuel, rules.fuelCapacity );
        assert.ok ( world.ledgeRest.refuelled );
        assert.deepEqual ( world.fuelStops, [ stops [ 1 ] ] );
        assert.equal ( stops [ 0 ].fuel, rules.fuelCapacity );
        assert.equal ( world.terrain.fuelStops.length, 2 );
        assert.equal ( world.pendingResult, null );
        assert.equal ( world.recordAnchorTime, null );
        advance ( world, 1 );
        assert.equal ( world.ship.fuel, rules.fuelCapacity );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Liftoff on reserve leaves the fuel pad untouched until the first transfer after returning', () =>
{
    const { world } = approach ( { fuel: 0 } );
    settle ( world );
    const stops = world.fuelStops;
    assert.equal ( world.ship.reserveTicks, RESERVE_TICKS );

    // Hold through the first burst, then release before the next cutout.

    advance ( world, STEP, true );
    const { start, end } = world.ship.reserveBursts [ 0 ];
    advance ( world, ( start - 1 ) * STEP, true );
    assert.equal ( world.ship.main, false );
    advance ( world, ( end - start ) * STEP, true );
    assert.equal ( world.ship.main, true );
    assert.equal ( world.ledgeRest, null );
    assert.ok ( world.ship.vy < 0 );
    assert.equal ( world.ship.reserveTicks, RESERVE_TICKS - end );
    assert.equal ( world.ship.fuel, 0 );
    assert.equal ( world.fuelStops, stops );
    settle ( world );
    assert.equal ( world.ship.reserveTicks, RESERVE_TICKS - end );
    advance ( world, STEP );
    assert.equal ( world.ship.reserveTicks, RESERVE_TICKS );
    assert.equal ( world.ship.reserveBursts, null );
    assert.equal ( world.ship.fuel, 4 * STEP );
    assert.equal ( world.fuelStops [ 0 ].fuel, world.ship.capacity - 4 * STEP );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Roll alone draws on reserve and holds off the fuel pump until release', () =>
{
    for ( const command of [ 'left', 'right' ] )
    {
        const { world } = approach ( { fuel: 0 } );
        const roll      = () => ( { [ command ]: true } );
        settle ( world );
        const stops = world.fuelStops;
        advanceWorld ( world, STEP, roll );
        assert.equal ( world.ship.reserveTicks, RESERVE_TICKS - 1 );
        const cutoutTicks = world.ship.reserveBursts [ 0 ].start;
        for ( let i = 1; i <= cutoutTicks; i++ )
        {
            assert.equal ( world.ship [ command ], false );
            advanceWorld ( world, STEP, roll );
        }
        assert.ok ( world.ship [ command ] && !world.ship.main );
        assert.equal ( world.ship.reserveTicks, RESERVE_TICKS - cutoutTicks - 1 );
        assert.equal ( world.ship.fuel, 0 );
        assert.equal ( world.fuelStops, stops );
        settle ( world );
        advance ( world, STEP );
        assert.equal ( world.ship.fuel, 4 * STEP );
        assert.equal ( world.ship.reserveTicks, RESERVE_TICKS );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'The last drop on the deck rearms an exhausted reserve or an interrupted cutout', () =>
{
    for ( const exhausted of [ false, true ] )
    {
        const { world } = approach ( { fuel: 0 } );
        world.fuelStops [ 0 ].fuel = .01;
        if ( exhausted )
        {
            world.ship.reserveTicks = 0;
        }
        else
        {
            advance ( world, 3 * STEP, true );
            assert.equal ( world.ship.main, false );
            assert.ok ( world.ship.reserveBursts );
        }
        const previousBursts = world.ship.reserveBursts;
        settle ( world );
        assert.equal ( world.ship.reserveTicks, exhausted ? 0 : RESERVE_TICKS - 3 );
        assert.equal ( world.ship.fuel, 0 );
        advance ( world, STEP );
        assert.equal ( world.ship.reserveTicks, RESERVE_TICKS );
        assert.equal ( world.ship.reserveBursts, null );
        assert.equal ( world.ship.fuel, .01 );
        assert.equal ( world.fuelStops.length, 1 );

        // The last fraction of tank fuel powers one step, then a fresh cutout begins.

        advance ( world, STEP, true );
        assert.equal ( world.ship.fuel, 0 );
        assert.equal ( world.ship.main, true );
        assert.equal ( world.ship.reserveBursts, null );
        advance ( world, STEP, true );
        assert.ok ( world.ship.reserveBursts );
        assert.notEqual ( world.ship.reserveBursts, previousBursts );
        const cutoutTicks = world.ship.reserveBursts [ 0 ].start;
        advance ( world, ( cutoutTicks - 1 ) * STEP, true );
        assert.equal ( world.ship.main, false );
        assert.equal ( world.ship.reserveTicks, RESERVE_TICKS - cutoutTicks );
        advance ( world, STEP, true );
        assert.equal ( world.ship.main, true );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Pump ticks mark each unit and the completion signal marks the exact step that fills the tank', () =>
{
    for ( const [ missing, expected ] of [ [ 0, [] ], [ 1, [ 1 ] ], [ 4.01, [ 1, 31, 61, 91, 121 ] ] ] )
    {
        const { world, recording } = approach ( { fuel: DIFFICULTIES.easy.fuelCapacity - missing } );
        settle ( world );
        const start = world.recordClock;
        advance ( world, 2 );
        const { events }  = recording.finish ( world, {} );
        const ticks       = events.filter ( event => event.type === 'refuel' );
        const completions = events.filter ( event => event.type === 'refuelComplete' );
        assert.deepEqual ( ticks.map ( event => Math.round ( ( event.t - start ) / STEP ) ), expected );
        assert.deepEqual ( completions.map ( event => Math.round ( ( event.t - start ) / STEP ) ),
            missing ? [ Math.ceil ( missing / ( 4 * STEP ) ) ] : [] );
        assert.ok ( ticks.every ( event => event.intensity === 1 ) );
        assert.equal ( world.ship.fuel, world.ship.capacity );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'The pump waits for release and stops on the first thrust or roll command', () =>
{
    for ( const command of [ 'main', 'left', 'right' ] )
    {
        const { world, recording } = approach ( { fuel: 0 } );
        const pressed              = () => ( { [ command ]: true } );
        world.ship.reserveTicks = 0;
        settle ( world );
        advanceWorld ( world, STEP, pressed );
        assert.equal ( world.ship.fuel, 0 );
        const start = world.recordClock;
        advance ( world, .25 );
        assert.equal ( world.ship.fuel, 1 );

        // Interrupt the transfer on the exact step when the next tick would sound.

        advanceWorld ( world, STEP, pressed );
        advance ( world, .1 );
        const { events } = recording.finish ( world, {} );
        const ticks      = events.filter ( event => event.type === 'refuel' );
        assert.deepEqual ( ticks.map ( event => event.t ), [ start + STEP ] );
        assert.ok ( !events.some ( event => event.type === 'refuelComplete' ) );
        assert.equal ( world.fuelStops [ 0 ].fuel, world.ship.capacity - 1 );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'A spent deck still triggers the roof strobe within 15 m', () =>
{
    const stop      = stopAt ( 80 );
    const { world } = approach ( { fuel: 0, stops: [ stop ] } );
    settle ( world );
    advance ( world, world.ship.capacity / 4 );
    assert.equal ( world.ship.fuel, world.ship.capacity );
    assert.equal ( world.fuelStops.length, 0 );
    assert.equal ( strobeIntensity ( { x: stop.x, y: stop.y - 15 }, world.terrain, 1, false ), 1 );
    assert.equal ( strobeIntensity ( { x: stop.x, y: stop.y - 15.01 }, world.terrain, 1, false ), 0 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A partial final tick caps the tank and replay preserves the matching supply at every seek', () =>
{
    const capacity             = DIFFICULTIES.easy.fuelCapacity;
    const initialFuel          = capacity - 4.01;
    const { world, recording } = approach ( { fuel: initialFuel } );
    const stops                = world.fuelStops;
    settle ( world );
    const start = world.recordClock;
    advance ( world, 1 );
    assert.equal ( world.ship.fuel, world.ship.capacity - .01 );
    assert.equal ( world.fuelStops [ 0 ].fuel, capacity - 4 );
    advance ( world, STEP );
    assert.equal ( world.ship.fuel, world.ship.capacity );

    const replay = recording.finish ( world, {} );
    const before = sampleReplayAt ( replay, start - STEP / 2 );
    const middle = sampleReplayAt ( replay, start + .51 );
    const after  = sampleReplayAt ( replay, replay.end );
    assert.equal ( before.ship.fuel, initialFuel );
    assert.ok ( Math.abs ( middle.ship.fuel - ( initialFuel + 4 * .51 ) ) < 1e-9 );
    assert.equal ( before.fuelStops, stops );
    assert.ok ( Math.abs ( middle.fuelStops [ 0 ].fuel - ( capacity - 4 * .51 ) ) < 1e-9 );
    const lastTick = sampleReplayAt ( replay, replay.end - STEP / 2 );
    assert.ok ( Math.abs ( lastTick.fuelStops [ 0 ].fuel - ( capacity - 4.005 ) ) < 1e-9 );
    assert.equal ( after.ship.fuel, world.ship.capacity );
    assert.equal ( after.fuelStops, world.fuelStops );
    assert.equal ( after.fuelStops [ 0 ].fuel, initialFuel );
    assert.equal ( after.fuelStops [ 1 ], stops [ 1 ] );
    assert.equal ( sampleReplayAt ( replay, 0 ).fuelStops [ 0 ].fuel, capacity );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Pausing freezes the transfer and an empty tank waits for the controls to be released', () =>
{
    const { world } = approach ( { fuel: 0 } );
    world.ship.reserveTicks = 0;
    advance ( world, 2, true );
    assert.equal ( world.ship.fuel, 0 );
    assert.equal ( world.fuelStops [ 0 ].fuel, world.ship.capacity );
    advance ( world, .5 );
    assert.equal ( world.ship.fuel, 2 );
    world.mode = 'paused';
    assert.equal ( advanceWorld ( world, 10 ), 0 );
    assert.equal ( world.ship.fuel, 2 );
    assert.equal ( world.fuelStops [ 0 ].fuel, world.ship.capacity - 2 );
    world.mode = 'flight';
    advance ( world, .5 );
    assert.equal ( world.ship.fuel, 4 );
    assert.equal ( world.fuelStops [ 0 ].fuel, world.ship.capacity - 4 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Early takeoff preserves both balances and a second landing resumes the transfer', () =>
{
    const { world, recording } = approach ( { structure: 30 } );
    settle ( world );
    advance ( world, .5 );
    assert.equal ( world.ship.fuel, 7 );
    advance ( world, .35, true );
    const remaining = world.ship.fuel;
    assert.ok ( Math.abs ( remaining - ( 7 - 1.9 * .35 ) ) < 1e-9 );
    assert.equal ( world.ledgeRest, null );
    assert.equal ( world.fuelStops [ 0 ].fuel, world.ship.capacity - 2 );
    settle ( world );
    assert.equal ( world.ship.fuel, remaining );
    advance ( world, 1 );
    assert.equal ( world.ship.fuel, remaining + 4 );
    assert.equal ( world.fuelStops [ 0 ].fuel, world.ship.capacity - 6 );
    assert.equal ( world.fuelStops [ 1 ].fuel, world.ship.capacity );
    assert.equal ( world.ship.structure, 30 );
    assert.ok ( !recording.finish ( world, {} ).events.some ( event => event.type === 'refuelComplete' ) );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Repeated full top-ups leave fuel available until a final partial fill drains the deck', () =>
{
    const { world, recording } = approach ( { fuel: 1 } );
    settle ( world );
    advance ( world, ( world.ship.capacity - world.ship.fuel ) / 4 );
    assert.equal ( world.ship.fuel, world.ship.capacity );
    assert.equal ( world.fuelStops [ 0 ].fuel, 1 );
    advance ( world, .35, true );
    settle ( world );
    advance ( world, .5 );
    assert.equal ( world.ship.fuel, world.ship.capacity );
    const lastSupply = world.fuelStops [ 0 ].fuel;
    assert.ok ( Math.abs ( lastSupply - .335 ) < 1e-9 );

    advance ( world, .35, true );
    const remaining = world.ship.fuel;
    assert.ok ( remaining < world.ship.capacity && world.ship.vy < 0 );
    assert.equal ( world.ledgeRest, null );
    settle ( world );
    const start = world.recordClock;
    advance ( world, 10 * STEP );
    assert.ok ( world.fuelStops [ 0 ].fuel > 0 );
    advance ( world, STEP );
    assert.equal ( world.ship.fuel, remaining + lastSupply );
    assert.ok ( world.ship.fuel < world.ship.capacity );
    assert.equal ( world.fuelStops.length, 1 );
    assert.equal ( world.fuelStops [ 0 ].x, 60 );
    assert.equal ( world.fuelStops [ 0 ].fuel, world.ship.capacity );
    assert.ok ( world.ledgeRest.refuelled );
    advance ( world, 1 );
    assert.equal ( world.ship.fuel, remaining + lastSupply );
    const replay      = recording.finish ( world, {} );
    const completions = replay.events.filter ( event => event.type === 'refuelComplete' );
    assert.equal ( completions.length, 3 );
    assert.ok ( Math.abs ( completions.at ( -1 ).t - start - 11 * STEP ) < 1e-9 );
    assert.equal ( sampleReplayAt ( replay, start + 10 * STEP ).fuelStops.length, 2 );
    assert.equal ( sampleReplayAt ( replay, completions.at ( -1 ).t ).fuelStops.length, 1 );
    assert.equal ( sampleReplayAt ( replay, start ).fuelStops [ 0 ].fuel, lastSupply );

    // A spent deck cannot rescue a ship that has exhausted its reserve.

    advance ( world, .35, true );
    world.ship.fuel         = 0;
    world.ship.reserveTicks = 0;
    advance ( world, 4 );
    assert.equal ( world.pendingResult.kind, 'miss' );
    assert.match ( world.pendingResult.reason, /fuel/ );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A flyby, a brief impact and a destructive strike never use the fuel stop', () =>
{
    const { world: flyby } = approach();
    flyby.ship.y  = referencePad.y - 4;
    flyby.ship.vx = 8;
    advance ( flyby, .4 );
    assert.equal ( flyby.ship.fuel, 5 );
    assert.ok ( flyby.fuelStops.every ( stop => stop.fuel === stop.capacity ) );

    const { world: bounce } = approach ( { descent: 3 } );
    advance ( bounce, .1 );
    assert.ok ( bounce.ship.vy < 1 );
    assert.equal ( bounce.ship.fuel, 5 );
    assert.ok ( bounce.fuelStops.every ( stop => stop.fuel === stop.capacity ) );

    const { world: impact } = approach ( { descent: DIFFICULTIES.easy.wallFatal + 1 } );
    advance ( impact, .1 );
    assert.equal ( impact.mode, 'crashed' );
    assert.ok ( impact.particles.some ( particle => particle.wallSpark ) );
    assert.ok ( impact.fuelStops.every ( stop => stop.fuel === stop.capacity ) );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Both soles must fit completely on the same fuel deck', () =>
{
    for ( const { world } of [
        approach ( { x: 83.1 } ),
        approach ( { stops: [ stopAt ( 74.5 ), stopAt ( 85.5 ) ] } )
    ] )
    {
        advance ( world, 2 );
        assert.ok ( world.ledgeRest.asleep );
        assert.equal ( world.ship.fuel, 5 );
        assert.ok ( world.fuelStops.every ( stop => stop.fuel === stop.capacity ) );
    }
} );
