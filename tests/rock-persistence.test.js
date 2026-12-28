//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Follow loose cliff rocks through hull strikes, surface impacts, rest and takeoff.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { STEP }                                                 from '../src/game/constants.js';
import { DIFFICULTIES }                                         from '../src/game/difficulty.js';
import { seeded }                                               from '../src/game/math.js';
import { emitPlumeSplash }                                      from '../src/simulation/effects.js';
import { rockGroundContact, spawnFallingRock }                  from '../src/simulation/rocks.js';
import { groundAt }                                             from '../src/simulation/terrain.js';
import { advanceWorld, createWorld, updateParticles }           from '../src/simulation/world.js';

//-------------------------------------------------------------------------------------------------

function flight ()
{
    const events = { sound: () => {}, snapshot: () => {}, cutoff: () => {} };
    const world  = createWorld ( 1, DIFFICULTIES.easy, events, seeded ( 731 ) );
    world.mode   = 'flight';
    return world;
}

//-------------------------------------------------------------------------------------------------
// Dislodge a stone from the left cliff, then put the ascending lander in its path.

test ( 'A cliff rock kicks the lander, stays intact and continues down to the slate', () =>
{
    const world = flight();
    emitPlumeSplash ( world, { x: 43, y: 84, a: Math.PI / 2, main: true }, STEP );
    const rock = world.particles.find ( particle => particle.kind === 'rock' );
    assert.ok ( rock && rock.vx > 0 );
    const { rockId, mass, size } = rock;
    Object.assign ( world.ship, { x: 43.9, y: 93, vy: -4 } );

    let struckHull = false;
    let hitSlate   = false;
    for ( let i = 0; i < 5 / STEP; i++ )
    {
        advanceWorld ( world, STEP );
        if ( !struckHull && world.particles.some ( particle => particle.rockImpactDust ) )
        {
            assert.ok ( world.ship.omega < 0 && rock.vx < 0 );
            assert.ok ( !world.particles.some ( particle => particle.kind === 'rockShard' ) );
            struckHull = true;
        }
        if ( !hitSlate && world.particles.some ( particle => particle.rockGroundDust ) )
        {
            assert.ok ( struckHull );
            assert.ok ( Math.abs ( groundAt ( world.terrain, rock.x ) - rock.y ) < 1.1 * size );
            assert.ok ( world.particles.some ( particle => particle.kind === 'rockShard' ) );
            hitSlate = true;
        }
    }
    assert.ok ( hitSlate );
    assert.deepEqual ( world.particles.filter ( particle => particle.kind === 'rock' ), [ rock ] );
    assert.deepEqual ( [ rock.rockId, rock.mass, rock.size ], [ rockId, mass, size ] );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A rock rebounds from sloped slate or the pad and remains at rest after the impact effects clear', () =>
{
    for ( const x of [ 54, 80 ] )
    {
        const world = flight();
        const y     = groundAt ( world.terrain, x ) - 1;
        const rock  = spawnFallingRock ( world, { x, y, size: .25, vx: 0, vy: 5, angle: 0, spin: 0 } );
        let bounced = false;
        for ( let i = 0; i < 10 / STEP; i++ )
        {
            updateParticles ( world, STEP );
            assert.ok ( ( rockGroundContact ( world, rock )?.depth ?? 0 ) < .001 );
            if ( !bounced && rock.vy < 0 )
            {
                assert.ok ( world.particles.some ( particle => particle.kind === 'rockShard' ) );
                bounced = true;
            }
        }
        assert.ok ( bounced && rock.resting );
        assert.deepEqual ( world.particles, [ rock ] );
        const clearance = groundAt ( world.terrain, rock.x ) - rock.y;
        assert.ok ( clearance > 0 && clearance < 1.1 * rock.size );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'The main jet moves a stone that has already settled on the landing pad', () =>
{
    const world = flight();
    const rock  = spawnFallingRock ( world,
    {
        x: 80, y: world.terrain.pad.y - .4, size: .25, vx: 0, vy: .1, angle: 0, spin: 0
    } );
    for ( let i = 0; i < 3 / STEP; i++ )
    {
        updateParticles ( world, STEP );
    }
    assert.ok ( rock.resting );
    const start = rock.x;
    Object.assign ( world.ship, { x: start - .4, y: rock.y - 5, vy: 0 } );
    for ( let i = 0; i < .5 / STEP; i++ )
    {
        advanceWorld ( world, STEP, () => ( { main: true, left: false, right: false } ) );
    }
    assert.ok ( world.particles.includes ( rock ) && !rock.resting && rock.x > start + .2 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'All 700 physical rocks survive the transient particle cap and the expiry of their dust', () =>
{
    const world = flight();
    const rocks = [];
    for ( let i = 0; i < 700; i++ )
    {
        const x = 55 + i % 50;
        const y = 30 + Math.floor ( i / 50 );
        rocks.push ( spawnFallingRock ( world, { x, y, size: .2, vx: 0, vy: 2, angle: 0, spin: 0 } ) );
        world.particles.push ( { kind: 'dust', x, y, vx: 0, vy: 0, life: 2 * STEP } );
    }
    updateParticles ( world, STEP );
    assert.equal ( world.particles.filter ( particle => particle.kind === 'dust' ).length, 650 );
    updateParticles ( world, STEP );
    assert.deepEqual ( world.particles.map ( rock => rock.rockId ), rocks.map ( rock => rock.rockId ) );
} );
