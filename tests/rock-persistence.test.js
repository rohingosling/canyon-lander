//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Follow loose cliff rocks through hull strikes, surface impacts, rest and takeoff.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { STEP }                                                 from '../src/game/constants.js';
import { DIFFICULTIES }                                         from '../src/game/difficulty.js';
import { seeded }                                               from '../src/game/math.js';
import { RockDustLayer }                                        from '../src/render/rock-dust.js';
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
        // A late rebound can leave settled dust for up to 16 more seconds.
        assert.ok ( world.particles.every ( particle => particle === rock || particle.rockGroundDust && particle.settledDust ) );
        for ( let i = 0; i < 16 / STEP; i++ )
        {
            updateParticles ( world, STEP );
        }
        assert.ok ( rock.resting );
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

test ( 'Overlapping rock puffs fade together below one canvas opacity step', () =>
{
    function peakOpacity ( remaining, count )
    {
        const layer = new RockDustLayer();
        const puff  = { life: remaining, max: 1, size: 2, rockGroundDust: true };
        layer.begin ( { x: 0, y: 0, w: 20, h: 20 } );
        for ( let i = 0; i < count; i++ )
        {
            layer.add ( puff, 11, 11, [ 144, 153, 166 ] );
        }
        let peak = 0;
        for ( let i = 3; i < ( layer.samples?.length ?? 0 ); i += 4 )
        {
            peak = Math.max ( peak, layer.samples [ i ] );
        }
        return peak;
    }

    assert.ok ( Math.abs ( peakOpacity ( 1, 1 ) - .04 ) < 1e-7 );
    assert.ok ( Math.abs ( peakOpacity ( .5, 1 ) - .02 ) < 1e-7 );
    assert.ok ( peakOpacity ( .05, 1 ) < 1 / 255 );
    assert.ok ( peakOpacity ( .05, 50 ) > 1 / 255 );
    let previous = peakOpacity ( .1, 50 );
    for ( let i = 9; i >= 0; i-- )
    {
        const opacity = peakOpacity ( i / 100, 50 );
        assert.ok ( opacity < previous && previous - opacity < .011 );
        previous = opacity;
    }
    assert.equal ( previous, 0 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Visible rock dust survives new bursts until its lifetime ends and frees a slot', () =>
{
    const world = flight();
    const puff  = { kind: 'dust', x: 80, y: 40, vx: 0, vy: 0, max: 8, life: 8 };
    const cloud = Array.from ( { length: 480 }, ( _, i ) => i % 2
        ? { ...puff, rockImpactDust: true }
        : { ...puff, rockGroundDust: true, settledDust: true } );
    cloud [ 0 ].life = cloud [ 1 ].life = 3.5 * STEP;
    world.particles.push ( ...cloud );
    updateParticles ( world, STEP );

    world.particles.push ( { ...puff, rockGroundDust: true }, { ...puff, rockImpactDust: true } );
    updateParticles ( world, STEP );
    assert.equal ( world.particles.length, 480 );

    for ( let i = 0; i < 300; i++ )
    {
        world.particles.push ( { ...puff, kind: 'spark', life: .2 } );
    }
    updateParticles ( world, STEP );
    assert.equal ( world.particles.length, 650 );
    assert.ok ( cloud.every ( particle => world.particles.includes ( particle ) && particle.life > 0 ) );

    updateParticles ( world, STEP );
    assert.ok ( !world.particles.includes ( cloud [ 0 ] ) && !world.particles.includes ( cloud [ 1 ] ) );
    assert.equal ( cloud [ 0 ].life, 0 );
    assert.equal ( cloud [ 1 ].life, 0 );
    const fresh = [ { ...puff, rockGroundDust: true }, { ...puff, rockImpactDust: true } ];
    world.particles.push ( ...fresh );
    updateParticles ( world, STEP );
    assert.ok ( fresh.every ( particle => world.particles.includes ( particle ) ) );
    assert.equal ( world.particles.length, 650 );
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
