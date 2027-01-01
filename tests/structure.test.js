//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-29
// Author:      Rohin Gosling
// Description: Check structural damage from distinct canyon impacts and safe deck contacts.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { LANDER_MASS, STEP }       from '../src/game/constants.js';
import { DIFFICULTIES }            from '../src/game/difficulty.js';
import { landerShape }             from '../src/game/lander.js';
import { seeded }                  from '../src/game/math.js';
import { resolveCollision }        from '../src/simulation/collision.js';
import { createWorld, stepLander } from '../src/simulation/world.js';

const upright = landerShape ( 0 );

//-------------------------------------------------------------------------------------------------
// The vertical wall gives an exact normal speed. The flat outcrop exercises both feet and
// repeated settling impulses independently of the campaign's changing cliff profiles.

function chamber ( rules = DIFFICULTIES.easy )
{
    const events  = { snapshot: () => {}, cutoff: () => {}, sound: () => {} };
    const world   = createWorld ( 1, rules, events, seeded ( 731 ) );
    world.mode    = 'flight';
    world.terrain = {
        ...world.terrain,
        points: [ { l: 50, r: 112, y: 0 }, { l: 50, r: 112, y: world.terrain.depth } ],
        shelves: [],
        formations: [ [ { x: 72, y: 50 }, { x: 88, y: 50 }, { x: 88, y: 56 }, { x: 72, y: 56 } ] ]
    };
    return world;
}

//-------------------------------------------------------------------------------------------------

function strikeWall ( world, speed, descent = 0, rollRate = 0 )
{
    Object.assign ( world.ship, { x: 112 - upright.maxX + .001, y: 50, vx: speed, vy: descent, a: 0, omega: rollRate } );
    resolveCollision ( world );
}

//-------------------------------------------------------------------------------------------------

test ( 'Every difficulty scales light, medium, hard and fatal hits to its wall limit', () =>
{
    for ( const rules of Object.values ( DIFFICULTIES ) )
    {
        const limit = rules.wallFatal;
        for ( const [ speed, remaining ] of [
            [ .02, 92 ], [ limit / 3 - .001, 92 ], [ limit / 3, 84 ],
            [ 2 * limit / 3 - .001, 84 ], [ 2 * limit / 3, 76 ], [ limit - .001, 76 ], [ limit, 0 ]
        ] )
        {
            const world = chamber ( rules );
            assert.equal ( world.ship.structure, 100 );
            strikeWall ( world, speed );
            assert.equal ( world.impactMomentum, LANDER_MASS * speed );
            assert.equal ( world.ship.structure, remaining, rules.name + ' at ' + speed );
            assert.equal ( world.mode, remaining ? 'flight' : 'crashed' );
        }
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Damage follows closing speed at the rotating foot and ignores tangent and separating motion', () =>
{
    for ( const [ speed, descent, rollRate, remaining ] of [
        [ -4, 0, 0, 100 ], [ 0, 8, 0, 100 ], [ .5, 8, 0, 92 ], [ 0, 0, -1, 84 ], [ 0, 0, -1.7, 76 ]
    ] )
    {
        const world = chamber();
        strikeWall ( world, speed, descent, rollRate );
        assert.equal ( world.ship.structure, remaining );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Two feet settling on an outcrop cost one hit, even through repeated contact impulses', () =>
{
    const world = chamber();
    Object.assign ( world.ship, { x: 80, y: 50 - upright.maxY + .001, vy: .25 } );
    resolveCollision ( world );
    assert.equal ( world.ship.structure, 92 );
    for ( let i = 0; i < 2 / STEP; i++ )
    {
        stepLander ( world, STEP );
    }
    assert.ok ( world.ledgeRest.asleep );
    assert.equal ( world.ship.structure, 92 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A solver correction keeps contact active, but a real gap allows another hit and destruction at zero', () =>
{
    const world = chamber();
    world.ship.structure = 40;
    strikeWall ( world, 2 );
    assert.equal ( world.ship.structure, 24 );
    assert.equal ( world.impactMomentum, LANDER_MASS * 2 );
    resolveCollision ( world );
    strikeWall ( world, 2 );
    assert.equal ( world.ship.structure, 24 );
    assert.equal ( world.impactMomentum, LANDER_MASS * 2 );
    world.ship.x -= .1;
    resolveCollision ( world );
    strikeWall ( world, 5 );
    assert.equal ( world.impactMomentum, LANDER_MASS * 7 );
    assert.equal ( world.ship.structure, 0 );
    assert.equal ( world.mode, 'crashed' );
    assert.match ( world.pendingCrash.reason, /structure/ );
    assert.ok ( world.wreckage.length );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Touchdown on the goal or a charged or spent refuelling deck preserves structure', () =>
{
    for ( const surface of [ 'goal', 'charged', 'spent' ] )
    {
        const events = { snapshot: () => {}, cutoff: () => {}, sound: () => {} };
        const world  = createWorld ( 26, DIFFICULTIES.easy, events, seeded ( 731 ) );
        const deck   = surface === 'goal' ? world.terrain.pad : world.terrain.fuelStops [ 0 ];

        world.mode          = 'flight';
        world.canyonContact = true;
        if ( surface === 'spent' )
        {
            world.fuelStops = [];
        }
        Object.assign ( world.ship, { x: ( deck.left + deck.right ) / 2, y: deck.y - upright.maxY + .001, vy: 1, structure: 63 } );
        resolveCollision ( world );
        assert.equal ( world.ship.structure, 63 );
        assert.equal ( world.impactMomentum, 0 );
        assert.equal ( world.touchdownSpeed, 1 );
        assert.equal ( world.canyonContact, false );
        assert.equal ( world.mode, surface === 'goal' ? 'settling' : 'flight' );
    }
} );
