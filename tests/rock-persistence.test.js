//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Follow loose cliff rocks through hull strikes, surface impacts, rest and takeoff.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { DUST_LIMIT, EFFECT_LIMIT, FLOOR_DUST_CELLS, STEP }     from '../src/game/constants.js';
import { DIFFICULTIES }                                         from '../src/game/difficulty.js';
import { seeded }                                               from '../src/game/math.js';
import { DustLayer }                                            from '../src/render/dust.js';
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
            // Even the shortest-lived puff on the slate should still be visible after five seconds.
            if ( x === 54 && i === 5 / STEP )
            {
                assert.ok ( world.particles.some ( particle => particle.rockGroundDust ) );
            }
            if ( !bounced && rock.vy < 0 )
            {
                assert.ok ( world.particles.some ( particle => particle.kind === 'rockShard' ) );
                bounced = true;
            }
        }
        assert.ok ( bounced && rock.resting );
        assert.ok ( world.particles.every ( particle => particle === rock || particle.rockGroundDust && particle.settledDust ) );
        for ( let i = 0; i < 12 / STEP; i++ )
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
        const layer = new DustLayer();
        const puff  = { kind: 'dust', life: remaining, max: 1, size: 2, rockGroundDust: true, peakOpacity: .04 };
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
    assert.ok ( Math.abs ( peakOpacity ( .5, 1 ) - .014641016 ) < 1e-7 );
    assert.ok ( peakOpacity ( .05, 1 ) < 1 / 255 );
    assert.ok ( peakOpacity ( .05, 50 ) > 1 / 255 );
    let previous = peakOpacity ( .1, 50 );
    for ( let i = 9; i >= 0; i-- )
    {
        const remaining = i / 100;
        const single    = .04 * Math.expm1 ( remaining * Math.log ( 3 ) ) / 2;
        const expected  = 1 - ( 1 - single ) ** 50;
        const opacity   = peakOpacity ( remaining, 50 );
        assert.ok ( opacity < previous );
        assert.ok ( Math.abs ( opacity - expected ) < 1e-7 );
        previous = opacity;
    }
    assert.equal ( previous, 0 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Visible dust of every kind survives new bursts until its lifetime ends and frees a slot', () =>
{
    const world = flight();
    const puff  = { kind: 'dust', x: 80, y: 40, vx: 0, vy: 0, max: 8, life: 8 };
    const sources = [
        { kind: 'plumeDust', size: .1 }, { footContactDust: true }, { wreckageDust: true },
        { rockImpactDust: true, peakOpacity: .025 }, { rockGroundDust: true, settledDust: true }, {}
    ];
    const cloud = Array.from ( { length: DUST_LIMIT }, ( _, i ) => ( { ...puff, ...sources [ i % sources.length ] } ) );
    cloud [ 0 ].life = cloud [ 1 ].life = 3.5 * STEP;
    world.particles.push ( ...cloud );
    updateParticles ( world, STEP );

    world.particles.push ( { ...puff, rockGroundDust: true }, { ...puff, rockImpactDust: true } );
    updateParticles ( world, STEP );
    assert.equal ( world.particles.length, DUST_LIMIT );

    for ( let i = 0; i < 300; i++ )
    {
        world.particles.push ( { ...puff, kind: 'spark', life: .2 } );
    }
    updateParticles ( world, STEP );
    assert.equal ( world.particles.length, EFFECT_LIMIT );
    assert.ok ( cloud.every ( particle => world.particles.includes ( particle ) && particle.life > 0 ) );

    updateParticles ( world, STEP );
    assert.ok ( !world.particles.includes ( cloud [ 0 ] ) && !world.particles.includes ( cloud [ 1 ] ) );
    assert.equal ( cloud [ 0 ].life, 0 );
    assert.equal ( cloud [ 1 ].life, 0 );
    const fresh = [ { ...puff, rockGroundDust: true }, { ...puff, rockImpactDust: true } ];
    world.particles.push ( ...fresh );
    updateParticles ( world, STEP );
    assert.ok ( fresh.every ( particle => world.particles.includes ( particle ) ) );
    assert.equal ( world.particles.length, EFFECT_LIMIT );
} );

//-------------------------------------------------------------------------------------------------

// Start with the bottom corner just touching flat slate. A zero-duration
// contact pass tests the exact incoming velocity without a gravity step.

function strikeFloor ( world, speed, x = 48 )
{
    const y = groundAt ( world.terrain, x ) - .21;
    spawnFallingRock ( world, { x, y, size: .25, vx: 0, vy: speed, angle: 0, spin: 0 } );
    updateParticles ( world, 0 );
}

function fillDust ( world, count )
{
    for ( let i = 0; i < count; i++ )
    {
        world.particles.push ( { kind: 'dust', max: 6, life: 6, settledDust: true } );
    }
}

test ( 'A rockfall thins the spray without changing rebound or later randomness', () =>
{
    let reference;
    for ( const [ count, expected ] of [ [ 0, 9 ], [ 480, 9 ], [ 600, 5 ], [ 720, 1 ], [ 960, 1 ] ] )
    {
        const world = flight();
        fillDust ( world, count );
        strikeFloor ( world, .321 );
        const dust = world.particles.filter ( particle => particle.rockGroundDust );
        assert.equal ( dust.length, expected );
        assert.ok ( dust [ 0 ].impactSide === 'slate' && dust [ 0 ].vy < 0 );
        const { vx, vy, spin } = world.particles [ 0 ];
        const result = { vx, vy, spin, next: world.random() };
        reference ??= result;
        assert.deepEqual ( result, reference );
    }
} );

// The final walls of Level 1 are vertical at x = 24 and 136. Test the rim,
// a shelf and the flat slate too, including hits that cannot bounce.

test ( 'Every incoming rock raises dust on natural faces, even below rebound speed or with a full pool', () =>
{
    for ( const count of [ 0, 720, DUST_LIMIT ] )
    {
        for ( const speed of [ .01, .32, 5 ] )
        {
            for ( const [ side, x, y, nx, ny ] of [
                [ 'l', 24.19, 100, 1, 0 ], [ 'r', 135.76, 100, -1, 0 ],
                [ 'rim', 3, -.21, 0, -1 ], [ 'l', 25, 35.79, 0, -1 ], [ 'slate', 48, 103.79, 0, -1 ]
            ] )
            {
                const world = flight();
                fillDust ( world, count );
                spawnFallingRock ( world, { x, y, size: .25, vx: -speed * nx, vy: -speed * ny, angle: 0, spin: 0 } );
                updateParticles ( world, 0 );
                const spray = world.particles.filter ( particle => particle.rockGroundDust );
                const puff  = spray.find ( particle => particle.impactSide === side );
                assert.ok ( puff && puff.vx * nx + puff.vy * ny > 0, `${ side } at ${ speed } m/s with ${ count } puffs` );
                // A rim strike can also touch the wall in the same tick.
                // Only the first particle in each spray marks the surface.
                let surface;
                for ( const particle of spray )
                {
                    surface = particle.impactSide ?? surface;
                    assert.equal ( particle.peakOpacity, surface === 'l' || surface === 'r' ? .02 : .04 );
                }
                assert.ok ( spray.every ( particle => particle.max >= 6 && particle.max <= 12 ) );
                assert.equal ( puff.terrainCell !== undefined, count === DUST_LIMIT );
                if ( count >= 720 || speed <= .32 )
                {
                    assert.ok ( Math.abs ( puff.spreadX * nx + puff.spreadY * ny ) < .001 );
                }
            }
        }
    }
} );

test ( 'Every landing leaves dust when a single rockfall fills the last four shared slots in one tick', () =>
{
    const world = flight();
    fillDust ( world, DUST_LIMIT - 4 );
    for ( let i = 0; i < 15; i++ )
    {
        const x = 44.4 + .5 * i;
        spawnFallingRock ( world, { x, y: 103.79, size: .25, vx: 0, vy: i % 2 ? .01 : 3, angle: 0, spin: 0 } );
    }
    updateParticles ( world, 0 );
    const dust = world.particles.filter ( particle => particle.impactSide === 'slate' );
    assert.equal ( dust.length, 15 );
    assert.equal ( new Set ( dust.map ( puff => Math.floor ( puff.x * 2 ) ) ).size, 15 );
    assert.equal ( dust.filter ( puff => puff.terrainCell !== undefined ).length, 11 );
} );

test ( 'A rock pinned between the lander and the wall raises one spray across repeated corrections', () =>
{
    // Level 1, just before the descending lander squeezes the rock against the right wall.
    const world = flight();
    Object.assign ( world.ship, { x: 151.97, y: 4.489, vx: -.031, vy: 2.056, a: 1.29, omega: .762 } );
    const rock = spawnFallingRock ( world,
    {
        x: 152.38, y: 6.856, vx: -.823, vy: -.153, size: .321, angle: -1.02, spin: -2.467
    } );
    for ( let i = 0; i < 4; i++ )
    {
        advanceWorld ( world, STEP );
        assert.ok ( rock.landerContact );
        assert.equal ( world.particles.filter ( particle => particle.impactSide === 'r' ).length, 1 );
    }
} );

test ( 'Repeated floor pressure preserves random draws and a genuine rebound raises a second spray', () =>
{
    const world     = flight();
    const reference = flight();
    strikeFloor ( world, 1 );
    const rock   = world.particles [ 0 ];
    const sprays = () => world.particles.filter ( particle => particle.impactSide === 'slate' ).length;

    // Press the same stone back into the floor before it has lifted clear.
    Object.assign ( rock, { x: 48, y: 103.79, vx: 0, vy: 1, angle: 0, spin: 0 } );
    updateParticles ( world, 0 );
    assert.equal ( sprays(), 1 );
    strikeFloor ( reference, 1 );
    strikeFloor ( reference, 1, 51 );
    assert.equal ( world.random(), reference.random() );

    for ( let i = 0; i < 1 / STEP && sprays() === 1; i++ )
    {
        updateParticles ( world, STEP );
    }
    assert.equal ( sprays(), 2 );
} );

test ( 'A gentle landing raises dust once until the rock lifts clear, without spending gameplay randomness', () =>
{
    const world = flight();
    strikeFloor ( world, .01 );
    const rock = world.particles [ 0 ];
    const dust = () => world.particles.filter ( particle => particle.rockGroundDust );
    for ( let i = 0; i < 2 / STEP; i++ )
    {
        updateParticles ( world, STEP );
    }
    assert.ok ( rock.resting );
    assert.equal ( dust().length, 1 );
    Object.assign ( rock, { resting: false, restTime: 0, vy: -.15 } );
    for ( let i = 0; i < 2 / STEP; i++ )
    {
        updateParticles ( world, STEP );
    }
    assert.equal ( dust().length, 2 );
    assert.equal ( world.random(), flight().random() );
    for ( const speed of [ 0, -.1 ] )
    {
        const departing = flight();
        strikeFloor ( departing, speed );
        assert.ok ( !departing.particles.some ( particle => particle.rockGroundDust ) );
    }
} );

test ( 'At capacity nearby wall hits share a cloud while separate ledges and heights keep their own', () =>
{
    const world = flight();
    fillDust ( world, DUST_LIMIT );
    const previous = world.particles.slice();
    for ( const [ x, y ] of [ [ 24.19, 99.5 ], [ 24.19, 100.5 ], [ 25, 35.8 ], [ 28, 35.8 ] ] )
    {
        const wall = y > 99;
        spawnFallingRock ( world, { x, y, size: .25, vx: wall ? -1 : 0, vy: wall ? 0 : 1, angle: 0, spin: 0 } );
    }
    updateParticles ( world, 0 );
    const clouds = () => world.particles.filter ( particle => particle.terrainCell !== undefined );
    assert.equal ( clouds().length, 4 );
    const first = clouds() [ 0 ];
    const { x, y } = first;
    world.particles = world.particles.filter ( particle => particle.kind !== 'rock' );
    updateParticles ( world, .5 );
    assert.ok ( first.x > x && first.y === y );
    updateParticles ( world, .5 );
    assert.ok ( first.settledDust && Math.abs ( first.x - x ) < 1e-9 );
    const growth = first.growth;
    spawnFallingRock ( world, { x: 24.19, y: 99.6, size: .25, vx: -.1, vy: 0, angle: 0, spin: 0 } );
    updateParticles ( world, 0 );
    assert.equal ( clouds().length, 4 );
    assert.ok ( !first.settledDust && first.life === first.max && first.growth === growth );
    assert.ok ( clouds().every ( puff => puff.peakOpacity === .02 ) );
    assert.ok ( first.max >= 6 && first.max <= 12 );
    assert.ok ( previous.every ( puff => world.particles.includes ( puff ) ) );
} );

test ( 'At capacity a second floor strike lifts settled dust without resetting its radius or displacing other clouds', () =>
{
    const world = flight();
    fillDust ( world, DUST_LIMIT );
    const previous = world.particles.slice();
    strikeFloor ( world, 5 );
    const first = world.particles.find ( particle => particle.terrainCell !== undefined );
    assert.ok ( first && first.vy < 0 );
    world.particles = world.particles.filter ( particle => particle.kind !== 'rock' );
    for ( let i = 0; i < 2 / STEP; i++ )
    {
        updateParticles ( world, STEP );
    }
    assert.ok ( first.settledDust && first.life < first.max && first.growth > 0 );
    const growth = first.growth;
    strikeFloor ( world, 5 );
    assert.equal ( first.life, first.max );
    assert.equal ( first.growth, growth );
    assert.ok ( !first.settledDust && first.vy < 0 );
    strikeFloor ( world, 5, 49 );
    const clouds = world.particles.filter ( particle => particle.terrainCell !== undefined );
    assert.equal ( clouds.length, 2 );
    assert.ok ( clouds.includes ( first ) );
    assert.ok ( previous.every ( particle => world.particles.includes ( particle ) ) );
    assert.ok ( clouds.every ( puff => puff.terrainCell >= 0 && puff.terrainCell < FLOOR_DUST_CELLS ) );
    assert.ok ( clouds.every ( puff => puff.peakOpacity === .04 ) );
    assert.ok ( first.max >= 6 && first.max <= 12 );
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
        for ( let j = 0; j < 2; j++ )
        {
            world.particles.push ( { kind: 'dust', x, y, vx: 0, vy: 0, life: 2 * STEP } );
        }
    }
    updateParticles ( world, STEP );
    assert.equal ( world.particles.filter ( particle => particle.kind === 'dust' ).length, DUST_LIMIT );
    updateParticles ( world, STEP );
    assert.deepEqual ( world.particles.map ( rock => rock.rockId ), rocks.map ( rock => rock.rockId ) );
} );
