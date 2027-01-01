//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Exercise rock rebounds, settling and overlapping spawns through the particle update.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { GRAVITY, STEP }                       from '../src/game/constants.js';
import { DIFFICULTIES }                        from '../src/game/difficulty.js';
import { seeded }                              from '../src/game/math.js';
import { rockGroundContact, spawnFallingRock } from '../src/simulation/rocks.js';
import { createWorld, updateParticles }        from '../src/simulation/world.js';

//-------------------------------------------------------------------------------------------------

function flight ()
{
    const events = { sound: () => {}, snapshot: () => {}, cutoff: () => {} };
    const world  = createWorld ( 1, DIFFICULTIES.easy, events, seeded ( 731 ) );
    world.mode   = 'flight';
    return world;
}

function stone ( world, x, y, vx = 0, size = .25, angle = 0 )
{
    return spawnFallingRock ( world, { x, y, vx, vy: 0, size, angle, spin: 0 } );
}

function advance ( world, ticks )
{
    for ( let i = 0; i < ticks; i++ )
    {
        updateParticles ( world, STEP );
    }
}

//-------------------------------------------------------------------------------------------------
// The two outlines clear at a horizontal spacing below 0.45 m. Turn them back at
// 0.467 m, while their nominal circles still overlap.

test ( 'Overlapping rocks pass freely through each other until their first separation', () =>
{
    const world = flight();
    const first = stone ( world, 79.9, 40 );
    const other = stone ( world, 80.1, 40 );
    advance ( world, 1 / STEP );
    assert.deepEqual ( [ first.x, other.x ], [ 79.9, 80.1 ] );

    first.vx = 1;
    other.vx = -1;
    advance ( world, 40 );
    assert.ok ( Math.abs ( first.x - ( 79.9 + 40 * STEP ) ) < 1e-9 );
    assert.ok ( Math.abs ( other.x - ( 80.1 - 40 * STEP ) ) < 1e-9 );
    assert.deepEqual ( [ first.vx, other.vx, first.spin, other.spin ], [ 1, -1, 0, 0 ] );

    first.vx = -1;
    other.vx = 1;
    advance ( world, 5 );
    assert.ok ( first.vx > 0 && other.vx < 0 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A third rock can strike a member of an overlapping pair on its first tick', () =>
{
    const world    = flight();
    const first    = stone ( world, 80, 40 );
    const other    = stone ( world, 80.3, 40 );
    const incoming = stone ( world, 79.53, 40, 6 );
    advance ( world, 1 );
    assert.ok ( incoming.vx < 6 && first.vx > 0 );
    assert.deepEqual ( [ other.x, other.vx, other.spin ], [ 80.3, 0, 0 ] );
} );

//-------------------------------------------------------------------------------------------------
// Measure momentum and energy in a freely falling frame to remove the common acceleration.

test ( 'A glancing strike between unequal rocks conserves momentum and loses kinetic energy including spin', () =>
{
    const world = flight();
    const light = stone ( world, 79.4, 40, 6, .24 );
    const heavy = stone ( world, 80.6, 40.22, -2, .36 );
    const ticks = 20;

    function energy ( rock, fallSpeed )
    {
        return .5 * ( rock.mass * ( rock.vx ** 2 + ( rock.vy - fallSpeed ) ** 2 ) + rock.inertia * rock.spin ** 2 );
    }

    const initialEnergy   = energy ( light, 0 ) + energy ( heavy, 0 );
    const initialMomentum = light.mass * light.vx + heavy.mass * heavy.vx;
    advance ( world, ticks );
    const fallSpeed   = GRAVITY * ticks * STEP;
    const finalEnergy = energy ( light, fallSpeed ) + energy ( heavy, fallSpeed );
    const momentumX   = light.mass * light.vx + heavy.mass * heavy.vx;
    const momentumY   = light.mass * ( light.vy - fallSpeed ) + heavy.mass * ( heavy.vy - fallSpeed );
    assert.ok ( light.vx < 6 && heavy.vx > -2 && Math.abs ( light.spin ) + Math.abs ( heavy.spin ) > .1 );
    assert.ok ( Math.abs ( momentumX - initialMomentum ) < 1e-8 && Math.abs ( momentumY ) < 1e-8 );
    assert.ok ( finalEnergy < initialEnergy );
} );

//-------------------------------------------------------------------------------------------------
// Aim the rightmost corner through both centres against the other rock's upright left edge.
// The closing speed is twice the speed of each stone. The fastest pair would each travel
// a full metre in a single tick without the collision.

test ( 'Head-on rocks rebound at 30% of closing speed above 0.32 m/s and stop at the cutoff', () =>
{
    for ( const [ speed, offset, ticks, rebound ] of [
        [ .16, .13, 12,    0 ],
        [ .17, .13, 12, .051 ],
        [ 120, .50,  1,   36 ]
    ] )
    {
        const world = flight();
        const left  = stone ( world, 80 - offset, 40,  speed, .14, -Math.atan2 ( .16, 1 ) );
        const right = stone ( world, 80 + offset, 40, -speed, .14,  Math.atan2 ( .08, 1.11 ) );
        advance ( world, ticks );
        assert.ok ( left.x < right.x );
        assert.ok ( Math.abs ( left.vx + rebound ) < 1e-8 && Math.abs ( right.vx - rebound ) < 1e-8 );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'The rock impact chain expires after 50 ms of simulation time', () =>
{
    // Turn the pair back towards one another. At 120 Hz, six ticks keep the
    // impacts in the same chain and seven ticks start an independent one.

    for ( const [ ticks, rebound ] of [ [ 6, 2 ], [ 7, .6 ] ] )
    {
        const world = flight();
        const left  = stone ( world, 79.87, 40,  1, .14, -Math.atan2 ( .16, 1 ) );
        const right = stone ( world, 80.13, 40, -1, .14,  Math.atan2 ( .08, 1.11 ) );
        advance ( world, ticks );
        assert.ok ( Math.abs ( left.vx + .3 ) < 1e-8 );
        left.vx  = 2;
        right.vx = -2;
        advance ( world, 1 );
        assert.ok ( Math.abs ( left.vx + rebound ) < 1e-8 && Math.abs ( right.vx - rebound ) < 1e-8 );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'A dense shower of rocks settles on the deck without sustained bouncing', () =>
{
    const world = flight();
    const rocks = [];
    for ( let row = 0; row < 3; row++ )
    {
        for ( let column = 0; column < 12; column++ )
        {
            const x = 76.7 + column * .58 + .2 * ( row % 2 );
            const y = world.terrain.pad.y - .6 - row * .6;
            rocks.push ( stone ( world, x, y ) );
        }
    }
    advance ( world, 2 / STEP );
    const meanSquaredSpeed = rocks.reduce ( ( sum, rock ) => sum + rock.vx ** 2 + rock.vy ** 2, 0 ) / rocks.length;
    assert.ok ( Math.sqrt ( meanSquaredSpeed ) < .4 );
    advance ( world, 3 / STEP );
    assert.ok ( rocks.filter ( rock => rock.resting ).length >= 30 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'An incoming rock wakes a stone on the pad without pushing it through the deck', () =>
{
    const world   = flight();
    const sleeper = stone ( world, 80, world.terrain.pad.y - .6 );
    advance ( world, 5 / STEP );
    assert.ok ( sleeper.resting && sleeper.restSurface === 'pad' );
    const start = sleeper.x;
    stone ( world, start - .8, sleeper.y - .08, 4 );
    advance ( world, 20 );
    assert.ok ( !sleeper.resting && sleeper.x > start + .01 );
    assert.ok ( ( rockGroundContact ( world, sleeper )?.depth ?? 0 ) < .001 );
} );
