//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Compare powered and unpowered trajectories of loose rocks during real flight.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { STEP }                                       from '../src/game/constants.js';
import { DIFFICULTIES }                               from '../src/game/difficulty.js';
import { MAIN_NOZZLE_Y }                              from '../src/game/lander.js';
import { seeded }                                     from '../src/game/math.js';
import { createActionQueue }                          from '../src/input/actions.js';
import { rockLanderContact, spawnFallingRock }        from '../src/simulation/rocks.js';
import { groundAt }                                   from '../src/simulation/terrain.js';
import { advanceWorld, createWorld, updateParticles } from '../src/simulation/world.js';

//-------------------------------------------------------------------------------------------------

function flight ( seed = 731 )
{
    const events    = { sound: () => {}, snapshot: () => {}, cutoff: () => {} };
    const world     = createWorld ( 1, DIFFICULTIES.easy, events, seeded ( seed ) );
    world.mode      = 'flight';
    world.recording = true;
    return world;
}

function drop ( world, x, y, vy = 1 )
{
    return spawnFallingRock ( world, { x, y, vx: 0, vy, size: .25, angle: 0, spin: 0 } );
}

function run ( world, rate, seconds, input )
{
    for ( let i = 0; i < rate * seconds; i++ )
    {
        advanceWorld ( world, 1 / rate, input?.sample );
    }
    assert.equal ( world.mode, 'flight' );
}

//-------------------------------------------------------------------------------------------------
// A gentle landing chips stones from the cliff. Follow the ones touching the first foot
// at rest, so new gravel from the engine cannot count as a successful takeoff response.

test ( 'Taking off from a shelf blows the original loose rocks out from under the landing leg', () =>
{
    for ( const [ x, y, direction ] of [ [ 25.5, 33, -1 ], [ 132, 46, 1 ] ] )
    {
        const world = flight ( 1 );
        const input = createActionQueue();
        Object.assign ( world.ship, { x, y, vy: 1 } );
        run ( world, 60, 5 );
        assert.ok ( world.ledgeRest?.asleep );
        const height = world.ship.y;
        const rocks  = world.particles.filter ( rock => rock.kind === 'rock' && rock.resting &&
            ( rock.x - world.ship.x ) * direction > 0 && rockLanderContact ( world, rock ) );
        const start  = rocks.map ( rock => rock.x );
        assert.ok ( rocks.length >= 2 );

        input.change ( 'main', true, world.recordClock );
        run ( world, 60, 1, input );
        assert.equal ( world.ledgeRest, null );
        assert.ok ( world.ship.y < height - 1 && world.ship.vy < 0 );
        const movement = rocks.map ( ( rock, i ) => ( rock.x - start [ i ] ) * direction );
        assert.ok ( movement.filter ( distance => distance > .5 ).length >= 2, movement.join ( ', ' ) );
    }
} );

//-------------------------------------------------------------------------------------------------
// A half-second burn with the main nozzle 2 m over the slate or deck used
// to move these stones about 0.6 m. Track the stones under both feet.

test ( 'Close main-engine splash clears settled rocks on both sides of the nozzle', () =>
{
    for ( const x of [ 48, 80 ] )
    {
        const world   = flight();
        const surface = groundAt ( world.terrain, x );
        const stones  = [ -2.1, 2.1 ].map ( offset => drop ( world, x + offset, surface - .55, 0 ) );
        for ( let i = 0; i < 3 / STEP; i++ )
        {
            updateParticles ( world, STEP );
        }
        assert.ok ( stones.every ( stone => stone.resting ) );
        const start = stones.map ( stone => stone.x );
        Object.assign ( world.ship, { x, y: surface - MAIN_NOZZLE_Y - 2, vy: 0 } );
        const input = createActionQueue();
        input.change ( 'main', true, 0 );
        run ( world, 60, .5, input );
        assert.ok ( stones [ 0 ].x < start [ 0 ] - .9 && stones [ 1 ].x > start [ 1 ] + .9 );
    }
} );

//-------------------------------------------------------------------------------------------------
// The first shelf runs from x = 21.5 to 29.5 m. Let the rocks settle under gravity before
// positioning the nozzle 4 m above the middle one. Track only these three original rocks.

function shelfMotion ( rate, powered )
{
    const world = flight();
    const input = createActionQueue();
    const rocks = [ 24.9, 25.5, 26.1 ].map ( x => drop ( world, x, 35.7, .1 ) );
    run ( world, rate, 2 );
    assert.ok ( rocks.every ( rock => rock.resting && rock.restSurface === 'wall' ) );

    const start  = rocks.map ( rock => rock.x );
    const height = rocks [ 1 ].y - 4 - 1.90;
    Object.assign ( world.ship, { x: start [ 1 ], y: height, vy: 0 } );
    if ( powered )
    {
        // A 35% duty cycle nearly balances lunar gravity. The craft remains free to move.

        for ( let i = 0; i < 6; i++ )
        {
            const time = world.recordClock + i * 20 * STEP;
            input.change ( 'main', true, time );
            input.change ( 'main', false, time + 7 * STEP );
        }
    }
    run ( world, rate, 1, input );
    if ( powered )
    {
        assert.ok ( Math.abs ( world.ship.y - height ) < .1 );
    }
    return rocks.map ( ( rock, i ) => rock.x - start [ i ] );
}

test ( 'A one-second hover moves settled rocks beneath and on both sides of the main nozzle', () =>
{
    const motion = shelfMotion ( 60, true );
    assert.ok ( motion [ 0 ] < -.5 && Math.abs ( motion [ 1 ] ) > .5 && motion [ 2 ] > .5, motion.join ( ', ' ) );
    for ( const rate of [ 30, 60, 144 ] )
    {
        assert.deepEqual ( shelfMotion ( rate, false ), [ 0, 0, 0 ] );
    }
    assert.deepEqual ( shelfMotion ( 30, true ), motion );
    assert.deepEqual ( shelfMotion ( 144, true ), motion );
} );

//-------------------------------------------------------------------------------------------------
// Drop one rock 4 m below the main nozzle and one 3 m out from each roll nozzle. The craft
// starts upright and stationary, then accelerates or rotates away during the half-second burn.

function fallingRocks ( rate, command )
{
    const world = flight();
    const input = createActionQueue();
    Object.assign ( world.ship, { x: 80, y: 30, vy: 0 } );
    const below      = drop ( world, 80,   35.9 );
    const upperRight = drop ( world, 85.1, 30.1 );
    const lowerLeft  = drop ( world, 74.9, 30.9 );
    const upperLeft  = drop ( world, 74.9, 30.1 );
    const lowerRight = drop ( world, 85.1, 30.9 );
    if ( command )
    {
        input.change ( command, true, 0 );
    }
    run ( world, rate, .5, input );
    return { below, upperRight, lowerLeft, upperLeft, lowerRight };
}

function deflections ( rate )
{
    const idle  = fallingRocks ( rate );
    const main  = fallingRocks ( rate, 'main' );
    const left  = fallingRocks ( rate, 'left' );
    const right = fallingRocks ( rate, 'right' );
    assert.ok ( idle.below.y > 36.60 && idle.below.y < 36.61 );
    assert.equal ( idle.upperRight.x, 85.1 );
    assert.equal ( idle.upperLeft.x, 74.9 );
    return {
        main:  main.below.y - idle.below.y,
        left:  [ left.upperRight.x - idle.upperRight.x, idle.lowerLeft.x - left.lowerLeft.x ],
        right: [ idle.upperLeft.x - right.upperLeft.x, right.lowerRight.x - idle.lowerRight.x ]
    };
}

test ( 'Main thrust and each roll command visibly deflect falling rocks at 30, 60 and 144 Hz', () =>
{
    const motion = deflections ( 60 );
    assert.ok ( Math.abs ( motion.main - 1.667 ) < .001, String ( motion.main ) );
    for ( const [ upper, lower ] of [ motion.left, motion.right ] )
    {
        assert.ok ( Math.abs ( upper - .657 ) < .001, String ( upper ) );
        assert.ok ( Math.abs ( lower - .974 ) < .001, String ( lower ) );
    }
    assert.deepEqual ( deflections ( 30 ), motion );
    assert.deepEqual ( deflections ( 144 ), motion );
} );
