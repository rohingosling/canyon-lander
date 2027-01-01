//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Verify the one-time impulse from crash ejecta on airborne and supported rocks.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { GRAVITY, STEP }                               from '../src/game/constants.js';
import { DIFFICULTIES }                                from '../src/game/difficulty.js';
import { landerShape }                                 from '../src/game/lander.js';
import { seeded }                                      from '../src/game/math.js';
import { rockCliffContact, spawnFallingRock }           from '../src/simulation/rocks.js';
import { groundAt }                                    from '../src/simulation/terrain.js';
import { advanceWorld, createWorld, updateParticles }   from '../src/simulation/world.js';
import { createExplosion }                             from '../src/simulation/wreckage.js';

//-------------------------------------------------------------------------------------------------

function flight ()
{
    const events    = { sound: () => {}, snapshot: () => {}, cutoff: () => {} };
    const world     = createWorld ( 1, DIFFICULTIES.easy, events, seeded ( 731 ) );
    world.mode      = 'flight';
    world.recording = true;
    return world;
}

function stone ( world, x, y, size = .25 )
{
    return spawnFallingRock ( world, { x, y, size, vx: 0, vy: 0, angle: 0, spin: 0 } );
}

//-------------------------------------------------------------------------------------------------

test ( 'A hard crash launches sleeping stones off the deck and slate only once', () =>
{
    for ( const [ x, surface ] of [ [ 80, 'pad' ], [ 48, 'slate' ] ] )
    {
        const world = flight();
        const rock  = stone ( world, x + 4, groundAt ( world.terrain, x + 4 ) - .6 );
        for ( let i = 0; i < 5 / STEP && !rock.resting; i++ )
        {
            updateParticles ( world, STEP );
        }
        assert.ok ( rock.resting && rock.restSurface === surface );
        const startX = rock.x;
        const startY = rock.y;
        const y      = groundAt ( world.terrain, x ) - landerShape ( 0 ).maxY - .01;
        Object.assign ( world.ship, { x, y, vy: 8 } );
        advanceWorld ( world, STEP );
        assert.equal ( world.mode, 'crashed' );
        assert.ok ( !rock.resting && rock.restTime === 0 && rock.restSurface === null );
        const { vx, vy } = rock;
        assert.ok ( vx > 2 && vy < -2 );

        // The visible shell is still expanding. Only gravity now changes the velocity.

        for ( let i = 0; i < 30; i++ )
        {
            advanceWorld ( world, STEP );
        }
        assert.ok ( world.particles.includes ( rock ) && world.blasts.length === 1 );
        assert.ok ( rock.x > startX + .5 && rock.y < startY - .5 );
        assert.equal ( rock.vx, vx );
        assert.ok ( Math.abs ( rock.vy - vy - GRAVITY * 30 * STEP ) < 1e-9 );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Ejecta add radial velocity with mass and distance falloff and preserve the seeded effects', () =>
{
    const world  = flight();
    const near   = stone ( world, 84, 40 );
    const heavy  = stone ( world, 76, 40, .5 );
    const far    = stone ( world, 89, 40 );
    const edge   = stone ( world, 92, 40 );
    const centre = stone ( world, 80, 40, .1 );
    near.vy      = 2;
    near.spin    = 3;
    createExplosion ( world, 80, 40, 0, 0 );
    assert.ok ( near.vx > -heavy.vx && heavy.vx < 0 );
    assert.ok ( near.vx > far.vx && far.vx > 0 );
    assert.deepEqual ( [ near.vy, near.spin ], [ 2, 3 ] );
    assert.deepEqual ( [ edge.vx, edge.vy ], [ 0, 0 ] );
    assert.deepEqual ( [ centre.vx, centre.vy ], [ 0, -14 ] );

    const empty = flight();
    createExplosion ( empty, 80, 40, 0, 0 );
    assert.deepEqual ( world.particles.filter ( particle => particle.kind !== 'rock' ), empty.particles );
    assert.equal ( world.random(), empty.random() );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A solid formation reflects the kick at its face and shields a rock behind it', () =>
{
    const world   = flight();
    const wall    = [ { x: 84, y: 36 }, { x: 86, y: 36 }, { x: 86, y: 44 }, { x: 84, y: 44 } ];
    world.terrain = { ...world.terrain, formations: [ wall ] };

    const exposed  = stone ( world, 83.75, 40 );
    const shielded = stone ( world, 87, 40 );
    assert.equal ( rockCliffContact ( world, exposed )?.nx, -1 );
    createExplosion ( world, 80, 40, 0, 0 );
    assert.ok ( exposed.vx < 0 && exposed.vy === 0 );
    assert.deepEqual ( [ shielded.vx, shielded.vy ], [ 0, 0 ] );
} );
