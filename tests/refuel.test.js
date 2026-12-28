//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Verify timed fuel transfers, one-use decks, takeoff and replay.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { STEP }                    from '../src/game/constants.js';
import { DIFFICULTIES }            from '../src/game/difficulty.js';
import { landerShape }             from '../src/game/lander.js';
import { seeded }                  from '../src/game/math.js';
import { createRecording }         from '../src/replay/recording.js';
import { sampleReplayAt }          from '../src/replay/sample.js';
import { CAMPAIGN }                from '../src/levels/campaign.js';
import { mainPlumeTerrainHit }     from '../src/simulation/plume.js';
import { generateTerrain, surfaceBelow } from '../src/simulation/terrain.js';
import { advanceWorld, createWorld } from '../src/simulation/world.js';

function stopAt ( x )
{
    // Use the same outline for collision and for the metal deck, as the course compiler does.

    const y       = 50;
    const left    = x - 5.5;
    const right   = x + 5.5;
    const bottom  = y + 2.75;
    const outline = [ { x: left, y }, { x: right, y }, { x: right, y: bottom }, { x: left, y: bottom } ];
    return { x, y, left, right, bottom, outline };
}

//-------------------------------------------------------------------------------------------------

test ( 'Every service pad reads as metal during a braking burn, including on flush rock', () =>
{
    for ( let level = 1; level <= CAMPAIGN.length; level++ )
    {
        const terrain = generateTerrain ( level );
        for ( const { x, y } of terrain.fuelStops )
        {
            assert.equal ( surfaceBelow ( terrain, x, y - 5 ), y );
            assert.ok ( surfaceBelow ( terrain, x, y + 3 ) > y );
            for ( const a of [ -.058, -.05, 0, .05, .058 ] )
            {
                const hit = mainPlumeTerrainHit ( terrain, { x, y: y - 4.05, a, main: true } );
                assert.equal ( hit?.side, 'fuel', terrain.name );
            }
        }
    }
} );

//-------------------------------------------------------------------------------------------------

function approach ( { fuel = 5, x = 80, descent = .35, rules = DIFFICULTIES.easy, stops = [ stopAt ( 80 ), stopAt ( 60 ) ] } = {} )
{
    const recording = createRecording();
    const events    = { sound: () => {}, cutoff: () => {}, snapshot: ( force = true ) => recording.recordSnapshot ( world, force ) };
    const world     = createWorld ( 1, rules, events, seeded ( 731 ) );
    const decks     = stops.map ( stop => stop.outline );
    world.terrain   = { ...world.terrain, formations: decks, fuelStops: stops };
    world.fuelStops = stops;
    world.mode      = 'flight';
    world.recording = true;
    Object.assign ( world.ship, { x, y: 50 - landerShape ( 0 ).maxY - .1, vx: 0, vy: descent, a: 0, omega: 0, fuel } );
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
    for ( let i = 0; i < 2 / STEP && !world.ledgeRest?.asleep; i++ )
    {
        advanceWorld ( world, STEP );
    }
    assert.ok ( world.ledgeRest?.asleep );
    assert.equal ( world.mode, 'flight' );
}

//-------------------------------------------------------------------------------------------------

test ( 'Empty tanks fill at four units per simulation second after both feet settle', () =>
{
    for ( const rules of Object.values ( DIFFICULTIES ) )
    {
        const { world } = approach ( { fuel: 0, rules } );
        const stops     = world.terrain.fuelStops;
        advance ( world, .3 );
        assert.equal ( world.ship.fuel, 0 );
        assert.equal ( world.fuelStops, stops );
        settle ( world );
        assert.equal ( world.ship.fuel, 0 );
        advance ( world, STEP );
        assert.equal ( world.ship.fuel, 4 * STEP );
        advance ( world, 1 - STEP );
        assert.equal ( world.ship.fuel, 4 );
        advance ( world, rules.fuelCapacity / 4 - 1 - STEP );
        assert.ok ( world.ship.fuel < rules.fuelCapacity );
        assert.equal ( world.fuelStops, stops );
        assert.ok ( !world.ledgeRest.refuelled );
        advance ( world, STEP );
        assert.equal ( world.ship.fuel, rules.fuelCapacity );
        assert.ok ( world.ledgeRest.refuelled );
        assert.deepEqual ( world.fuelStops, [ stops [ 1 ] ] );
        assert.equal ( stops.length, 2 );
        assert.equal ( world.pendingResult, null );
        assert.equal ( world.recordAnchorTime, null );
        advance ( world, 1 );
        assert.equal ( world.ship.fuel, rules.fuelCapacity );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'A partial final tick caps the tank and replay interpolates the fill before the lights go out', () =>
{
    const { world, recording } = approach ( { fuel: 55.99 } );
    const stops                = world.terrain.fuelStops;
    settle ( world );
    const start = world.recordClock;
    advance ( world, 1 );
    assert.equal ( world.ship.fuel, 59.99 );
    assert.equal ( world.fuelStops, stops );
    advance ( world, STEP );
    assert.equal ( world.ship.fuel, world.ship.capacity );

    const replay = recording.finish ( world, {} );
    const before = sampleReplayAt ( replay, start - STEP / 2 );
    const middle = sampleReplayAt ( replay, start + .51 );
    const after  = sampleReplayAt ( replay, replay.end );
    assert.equal ( before.ship.fuel, 55.99 );
    assert.ok ( Math.abs ( middle.ship.fuel - ( 55.99 + 4 * .51 ) ) < 1e-9 );
    assert.equal ( middle.fuelStops, stops );
    assert.equal ( sampleReplayAt ( replay, replay.end - STEP / 2 ).fuelStops, stops );
    assert.equal ( after.ship.fuel, world.ship.capacity );
    assert.equal ( after.fuelStops, world.fuelStops );
    assert.deepEqual ( after.fuelStops, [ stops [ 1 ] ] );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Pausing freezes the transfer and an empty tank waits for the controls to be released', () =>
{
    const { world } = approach ( { fuel: 0 } );
    advance ( world, 2, true );
    assert.equal ( world.ship.fuel, 0 );
    assert.equal ( world.fuelStops, world.terrain.fuelStops );
    advance ( world, .5 );
    assert.equal ( world.ship.fuel, 2 );
    world.mode = 'paused';
    assert.equal ( advanceWorld ( world, 10 ), 0 );
    assert.equal ( world.ship.fuel, 2 );
    world.mode = 'flight';
    advance ( world, .5 );
    assert.equal ( world.ship.fuel, 4 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Early takeoff keeps the partial fill and spends only this stop', () =>
{
    const { world } = approach();
    settle ( world );
    advance ( world, .5 );
    assert.equal ( world.ship.fuel, 7 );
    advance ( world, .35, true );
    const remaining = world.ship.fuel;
    assert.ok ( Math.abs ( remaining - ( 7 - 1.9 * .35 ) ) < 1e-9 );
    assert.equal ( world.ledgeRest, null );
    assert.deepEqual ( world.fuelStops, world.terrain.fuelStops.slice ( 1 ) );
    advance ( world, 3 );
    assert.ok ( world.ledgeRest.asleep );
    assert.equal ( world.ship.fuel, remaining );
} );

//-------------------------------------------------------------------------------------------------

test ( 'The same deck stays solid after takeoff and cannot refill again during this attempt', () =>
{
    const { world } = approach ( { fuel: 58 } );
    advance ( world, 2 );
    assert.equal ( world.ship.fuel, world.ship.capacity );
    advance ( world, .35, true );
    const remaining = world.ship.fuel;
    assert.ok ( remaining < world.ship.capacity && world.ship.vy < 0 );
    assert.equal ( world.ledgeRest, null );
    advance ( world, 3 );
    assert.ok ( world.ledgeRest.asleep );
    assert.equal ( world.ship.fuel, remaining );
    advance ( world, .35, true );
    world.ship.fuel = 0;
    advance ( world, 4 );
    assert.equal ( world.pendingResult.kind, 'miss' );
    assert.match ( world.pendingResult.reason, /fuel/ );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A flyby, a brief impact and a destructive strike never use the fuel stop', () =>
{
    const { world: flyby } = approach();
    flyby.ship.y  = 46;
    flyby.ship.vx = 8;
    advance ( flyby, .4 );
    assert.equal ( flyby.ship.fuel, 5 );
    assert.equal ( flyby.fuelStops, flyby.terrain.fuelStops );

    const { world: bounce } = approach ( { descent: 3 } );
    advance ( bounce, .1 );
    assert.ok ( bounce.ship.vy < 1 );
    assert.equal ( bounce.ship.fuel, 5 );
    assert.equal ( bounce.fuelStops, bounce.terrain.fuelStops );

    const { world: impact } = approach ( { descent: DIFFICULTIES.easy.wallFatal + 1 } );
    advance ( impact, .1 );
    assert.equal ( impact.mode, 'crashed' );
    assert.equal ( impact.fuelStops, impact.terrain.fuelStops );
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
        assert.equal ( world.fuelStops, world.terrain.fuelStops );
    }
} );
