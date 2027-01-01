//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Stress fast rock contacts and compare seeded impacts and wreckage across frame rates.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { MAX_STRUCTURE, STEP }                                     from '../src/game/constants.js';
import { DIFFICULTIES }                                            from '../src/game/difficulty.js';
import { STROBE_Y }                                                from '../src/game/lander.js';
import { seeded }                                                  from '../src/game/math.js';
import { LANDER_MASS }                                             from '../src/simulation/contacts.js';
import { rockCliffContact, spawnFallingRock, updateFallingRock }   from '../src/simulation/rocks.js';
import { walls }                                                   from '../src/simulation/terrain.js';
import { advanceWorld, createWorld, resultReadyForReplay, updateParticles } from '../src/simulation/world.js';

const SPEEDS = [ 20, 40, 60, 120, 240, 360, 480 ];

//-------------------------------------------------------------------------------------------------

function scenario ( seed = 731 )
{
    const sounds = [];
    const events = { sound: name => sounds.push ( name ), cutoff: () => {}, snapshot: () => {} };
    const world  = createWorld ( 1, DIFFICULTIES.easy, events, seeded ( seed ) );
    world.mode      = 'flight';
    world.recording = true;
    return { world, sounds };
}

//-------------------------------------------------------------------------------------------------
// Include speeds high enough to cross the entire obstacle within a single 1/120 s tick.

function* approaches ( sizes )
{
    for ( const speed of SPEEDS )
    {
        for ( const direction of [ -1, 1 ] )
        {
            for ( const size of sizes )
            {
                for ( const spin of [ -30, 0, 30 ] )
                {
                    for ( let i = 0; i < 24; i++ )
                    {
                        yield { speed, direction, size, spin, angle: i * Math.PI / 12 };
                    }
                }
            }
        }
    }
}

//-------------------------------------------------------------------------------------------------

test ( 'An open cell still checks oversized rocks, contact tolerances and newly placed formations', () =>
{
    const { world } = scenario();
    const terrain   = world.terrain;
    const rock      = { x: 83.99, y: 50, size: .25, angle: 0 };
    terrain.formations = [ [
        { x: 85.01, y: 49 }, { x: 86, y: 49 }, { x: 86, y: 51 }, { x: 85.01, y: 51 }
    ] ];
    assert.equal ( rockCliffContact ( world, rock ), null );
    assert.ok ( rockCliffContact ( world, rock, .8 ) );
    rock.size = 1.1;
    assert.ok ( rockCliffContact ( world, rock )?.depth > 0 );

    rock.size = .25;
    terrain.formations.push ( [
        { x: 84, y: 49 }, { x: 85, y: 49 }, { x: 85, y: 51 }, { x: 84, y: 51 }
    ] );
    assert.ok ( rockCliffContact ( world, rock )?.depth > 0 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Fast rotating rocks cannot pass through a 1 cm formation from either side', () =>
{
    const { world } = scenario();
    const top       = 50;
    const bottom    = top + .01;
    const slab      = [
        { x: 70, y: top    }, { x: 90, y: top    },
        { x: 90, y: bottom }, { x: 70, y: bottom }
    ];
    world.terrain = { ...world.terrain, formations: [ slab ] };

    for ( const approach of approaches ( [ .10, .14, .22, .45, .80 ] ) )
    {
        const { speed, direction, size, spin, angle } = approach;
        world.particles = [];
        const details   = JSON.stringify ( approach );
        const surface   = direction === 1 ? top : bottom;
        const distance  = size * 1.1 + .05;
        const y         = surface - direction * distance;
        const rock      = spawnFallingRock ( world, { x: 80, y, vx: 0, vy: direction * speed, size, spin, angle } );
        const ticks     = Math.ceil ( 2 * distance / ( speed * STEP ) );
        for ( let i = 0; i < ticks; i++ )
        {
            updateFallingRock ( world, rock, STEP );
            assert.ok ( ( rock.y - surface ) * direction < 0, details );
            assert.ok ( ( rockCliffContact ( world, rock )?.depth ?? 0 ) < 1e-7, details );
        }
        assert.ok ( rock.vy * direction < speed * .9, details );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Fast stones strike the strobe lens and exchange horizontal momentum with the free lander', () =>
{
    const { world, sounds } = scenario();
    for ( const approach of approaches ( [ .10, .14 ] ) )
    {
        const { speed, direction, size, spin, angle } = approach;
        sounds.length   = 0;
        world.particles = [];
        Object.assign ( world.ship, { x: 80, y: 40, vx: 0, vy: 0, a: 0, omega: 0, structure: MAX_STRUCTURE } );

        // Aim 20 cm above the roof so even the widest rotating stone can only hit the lens.

        const x     = world.ship.x - direction * .5;
        const y     = world.ship.y + STROBE_Y;
        const vx    = direction * speed;
        const rock  = spawnFallingRock ( world, { x, y, vx, vy: 0, size, spin, angle } );
        const ticks = Math.ceil ( 1 / ( speed * STEP ) );
        for ( let i = 0; i < ticks; i++ )
        {
            updateFallingRock ( world, rock, STEP );
        }
        const details = JSON.stringify ( approach );
        assert.ok ( sounds.includes ( 'rock' ), details );
        // A spinning stone can clear the lens and strike it again. These
        // trajectories produce one to four hits at the minimum damage.
        const damage = MAX_STRUCTURE - world.ship.structure;
        assert.ok ( [ .5, 1, 1.5, 2 ].includes ( damage ), details );
        assert.ok ( world.ship.vx * direction > 0, details );
        assert.ok ( Math.abs ( rock.mass * ( rock.vx - vx ) + LANDER_MASS * world.ship.vx ) < 1e-9, details );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'A rock reopening a settled landing preserves the unused fraction of a tick', () =>
{
    const { world }        = scenario();
    world.mode             = 'landed';
    world.accumulator      = STEP / 2;
    world.recordAnchorTime = 0;
    world.pendingResult    = { kind: 'land', stats: [], settledAt: 0 };
    Object.assign ( world.ship, { x: 80, y: world.terrain.pad.y - 2.7, vy: 0 } );

    const rock = spawnFallingRock ( world, { x: 80, y: world.ship.y - 3.5, vx: 0, vy: 6, size: .5, spin: 0, angle: 0 } );
    for ( let i = 0; i < 35 && world.mode === 'landed'; i++ )
    {
        updateFallingRock ( world, rock, STEP );
    }
    assert.equal ( world.mode, 'settling' );
    assert.equal ( world.accumulator, STEP / 2 );
} );

//-------------------------------------------------------------------------------------------------
// The strobe deflects the 435.42 kg stone to the right. The strike adds
// 0.27488 m/s to free fall after one second and rolls the cabin to the left.

function hullStrike ( rate )
{
    const { world, sounds } = scenario();
    Object.assign ( world.ship, { x: 80, y: 40 } );
    const rock = spawnFallingRock ( world, { x: 80.4, y: 36.5, vx: 0, vy: 9, size: .3, spin: 1, angle: 0 } );
    for ( let i = 0; i < rate; i++ )
    {
        advanceWorld ( world, 1 / rate );
    }
    assert.deepEqual ( sounds, [ 'rock' ] );
    assert.ok ( Math.abs ( rock.mass - 435.424742 ) < 1e-6 );
    assert.ok ( Math.abs ( rock.x - 82.713923 ) < 1e-6 );
    assert.ok ( Math.abs ( world.ship.vy - 4.894880 ) < 1e-6 );
    assert.ok ( Math.abs ( world.ship.omega + .040478 ) < 1e-6 );
    return { ship: world.ship, rock, time: world.recordClock };
}

//-------------------------------------------------------------------------------------------------

function crashAftermath ( rate )
{
    // This seed keeps debris moving beyond the ten-second deadline.

    const { world } = scenario ( 735 );
    world.ship.x    = 80;
    for ( let i = 0; i < 30 * rate && !resultReadyForReplay ( world ); i++ )
    {
        advanceWorld ( world, 1 / rate );
    }
    assert.equal ( world.pendingResult?.kind, 'crash' );
    assert.equal ( world.wreckage.length, 14 );
    assert.ok ( world.wreckage.some ( piece => !piece.asleep && !piece.lost ) );
    assert.ok ( Math.abs ( world.recordClock - world.pendingResult.impactTime - 10 ) < 1e-9 );
    return { result: world.pendingResult, wreckage: world.wreckage, time: world.recordClock };
}

//-------------------------------------------------------------------------------------------------

test ( 'A hull strike and an unpowered crash match the 120 Hz trajectory at 30, 60 and 144 Hz', () =>
{
    const strike = hullStrike ( 120 );
    const crash  = crashAftermath ( 120 );
    for ( const rate of [ 30, 60, 144 ] )
    {
        assert.deepEqual ( hullStrike ( rate ), strike );
        assert.deepEqual ( crashAftermath ( rate ), crash );
    }
} );

//-------------------------------------------------------------------------------------------------
// Continue isolated debris updates after the live countdown to verify the
// sleep rules even for a nozzle pinned under the cabin or rocking on a slope.

function verifyEventualRest ( world, seconds )
{
    assert.ok ( Math.abs ( world.recordClock - world.pendingResult.impactTime - 10 ) < 1e-9 );
    for ( let i = 0; i < seconds / STEP && world.wreckage.some ( piece => !piece.asleep && !piece.lost ); i++ )
    {
        updateParticles ( world, STEP );
    }
    assert.ok ( world.wreckage.every ( piece => piece.asleep || piece.lost ) );
}

test ( 'A small detached nozzle on level 100 cannot delay the crash replay', () =>
{
    for ( const seed of [ 1, 4, 12 ] )
    {
        const events    = { sound: () => {}, cutoff: () => {}, snapshot: () => {} };
        const world     = createWorld ( 100, DIFFICULTIES.hard, events, seeded ( seed ) );
        const { pad }   = world.terrain;
        world.mode      = 'flight';
        world.recording = true;
        world.ship.x    = ( pad.left + pad.right ) / 2;
        world.ship.y    = pad.y - 2.70 - 1.50;
        for ( let i = 0; i < 20 / STEP && !resultReadyForReplay ( world ); i++ )
        {
            advanceWorld ( world, STEP );
        }
        assert.equal ( world.pendingResult?.kind, 'crash' );
        verifyEventualRest ( world, 15 );
        assert.ok ( world.wreckage.every ( piece => piece.asleep ) );
    }
} );

//-------------------------------------------------------------------------------------------------
// A stage section comes to rest against the cabin on a pile of loose stones.
// Waiting for every support to sleep first can prevent the crash from ending.

test ( 'Wreckage wedged in loose gravel after a wall crash can settle after the live countdown', () =>
{
    const events    = { sound: () => {}, cutoff: () => {}, snapshot: () => {} };
    const world     = createWorld ( 1, DIFFICULTIES.hard, events, seeded ( 1 ) );
    world.mode      = 'flight';
    world.recording = true;
    Object.assign ( world.ship, { x: walls ( world.terrain, 80 ).l + 4, y: 80, vx: -10, vy: 1 } );
    for ( let i = 0; i < 35 / STEP && !resultReadyForReplay ( world ); i++ )
    {
        advanceWorld ( world, STEP );
    }
    assert.equal ( world.pendingResult?.kind, 'crash' );
    verifyEventualRest ( world, 30 );
    assert.ok ( world.particles.some ( particle => particle.wreckageRock ) );
} );
