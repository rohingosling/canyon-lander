//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Exercise exhaust, loose rocks, metal debris and landing aftermath on the first canyon.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { STEP, WORLD_WIDTH }                     from '../src/game/constants.js';
import { DIFFICULTIES }                          from '../src/game/difficulty.js';
import { wreckageParts }                         from '../src/game/lander.js';
import { seeded }                                from '../src/game/math.js';
import { emitPlumeSplash }                       from '../src/simulation/effects.js';
import { mainPlumeTerrainHit }                   from '../src/simulation/plume.js';
import {
    ROCK_CONTACT_SLOP, rockCliffContact, rockGroundContact, spawnFallingRock, updateFallingRock
} from '../src/simulation/rocks.js';
import { groundAt }                              from '../src/simulation/terrain.js';
import { updateMetalChip, updateWreckage }        from '../src/simulation/wreckage.js';
import {
    createWorld, liveAftermathActive, resultReadyForReplay, updateParticles
} from '../src/simulation/world.js';

const PAD_CENTER_X = WORLD_WIDTH / 2;
const LEFT_SLOPE_X = PAD_CENTER_X - 26;
const LEFT_FLAT_X  = PAD_CENTER_X - 32;

const scenario = () => createWorld ( 1, DIFFICULTIES.easy, { sound: () => {} }, seeded ( 731 ) );
const rockAt   = ( x, y ) => ( { x, y, size: .25, vx: 0, vy: 5, angle: 0, spin: 0 } );
const thruster = ( x, y ) => (
{
    part: wreckageParts.findIndex ( component => component.name === 'thruster' ),
    x, y, vx: 0, vy: 5, omega: 0, angle: 0, still: 0
} );

//-------------------------------------------------------------------------------------------------

test ( 'The main plume hits the deck, vertical end and sloped slate at the exposed face', () =>
{
    const world       = scenario();
    const { terrain } = world;
    const { pad }     = terrain;
    const craft       = { x: ( pad.left + pad.right ) / 2, y: pad.y - 4, a: 0, main: true };
    const deck        = mainPlumeTerrainHit ( terrain, craft );
    assert.equal ( deck.side, 'pad' );
    assert.equal ( deck.distance, 4 );
    assert.equal ( deck.y, pad.y );
    assert.equal ( mainPlumeTerrainHit ( terrain, { ...craft, main: false } ), null );
    emitPlumeSplash ( world, craft, 1 / 30 );
    assert.ok ( world.particles.length > 0 );
    assert.ok ( world.particles.every ( grain => grain.kind === 'plumeDust' && grain.y + grain.size < pad.y ) );

    const side = mainPlumeTerrainHit ( terrain, { ...craft, x: pad.left - 3, y: pad.y + 1, a: -Math.PI / 2 } );
    assert.equal ( side.side, 'side' );
    assert.equal ( side.x, pad.left );
    assert.equal ( side.nx, -1 );

    const slope = mainPlumeTerrainHit ( terrain, { ...craft, x: LEFT_SLOPE_X, y: 99 } );
    assert.equal ( slope.side, 'slate' );
    assert.ok ( slope.nx < 0 && slope.ny < 0 );
    assert.ok ( Math.abs ( slope.y - groundAt ( terrain, slope.x ) ) < 1e-9 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Hard rock impacts chip both surfaces, but only natural ground releases dust', () =>
{
    const world = scenario();
    for ( const x of [ LEFT_SLOPE_X, LEFT_FLAT_X, PAD_CENTER_X ] )
    {
        for ( const speed of [ 1, 5 ] )
        {
            world.particles = [];
            const rock = spawnFallingRock ( world, { ...rockAt ( x, groundAt ( world.terrain, x ) - .3 ), vy: speed } );
            for ( let i = 0; i < 24 && rock.vy > 0 && world.particles.length === 1; i++ )
            {
                updateParticles ( world, STEP );
            }
            assert.ok ( world.particles.includes ( rock ) && rock.vy < speed );
            const effects = world.particles.filter ( particle => particle !== rock );
            const dust    = effects.filter ( grain => grain.rockGroundDust );
            assert.equal ( dust.length > 0, x !== PAD_CENTER_X );
            assert.ok ( dust.every ( puff => puff.max >= 8 && puff.max <= 16 ) );
            assert.equal ( effects.some ( grain => grain.kind === 'rockShard' ), speed === 5 );
            assert.ok ( effects.every ( grain => grain.y < groundAt ( world.terrain, grain.x ) ) );
        }
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'A fast rock chips against a metal girder end or fuel deck without raising dust', () =>
{
    for ( const level of [ 1, 26 ] )
    {
        const world = createWorld ( level, DIFFICULTIES.easy, { sound: () => {} }, seeded ( 731 ) );
        const deck  = level === 1 ? world.terrain.pad : world.fuelStops [ 0 ];
        const stone = level === 1
            ? { ...rockAt ( deck.left - .26, deck.y + 1 ), vx: 6, vy: 0 }
            : { ...rockAt ( deck.x, deck.y - .22 ), vy: 6 };
        const rock = spawnFallingRock ( world, stone );
        updateParticles ( world, STEP );
        const contact = rockGroundContact ( world, rock, ROCK_CONTACT_SLOP ) ??
                        rockCliffContact ( world, rock, ROCK_CONTACT_SLOP );
        assert.equal ( contact?.side, level === 1 ? 'side' : 'service' );
        assert.ok ( world.particles.includes ( rock ) );
        assert.ok ( world.particles.some ( particle => particle.kind === 'rockShard' ) );
        assert.ok ( !world.particles.some ( particle => particle.kind === 'dust' ) );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Rock dust settles outside the platform and slate and fades on its original timer', () =>
{
    const world   = scenario();
    const { pad } = world.terrain;
    const ground  = groundAt ( world.terrain, LEFT_FLAT_X );
    const side    = { kind: 'dust', x: pad.left - .01, y: pad.y + 1, vx: 4, vy: 0, life: 12, max: 12, rockGroundDust: true };
    const floor   = { kind: 'dust', x: LEFT_FLAT_X, y: ground - .01, vx: 0, vy: 4, life: 6, max: 6, rockImpactDust: true };
    world.particles = [ side, floor, { ...floor, rockImpactDust: false, footContactDust: true } ];

    function advanceSeconds ( seconds )
    {
        for ( let i = 0; i < seconds / STEP; i++ )
        {
            updateParticles ( world, STEP );
        }
    }

    advanceSeconds ( 2 );
    assert.deepEqual ( world.particles, [ side, floor ] );
    assert.equal ( side.x, pad.left - .01 );
    assert.equal ( floor.y, ground - .01 );
    for ( const puff of [ side, floor ] )
    {
        assert.equal ( puff.vx, 0 );
        assert.equal ( puff.vy, 0 );
        assert.ok ( Math.abs ( puff.life - ( puff.max - 2 ) ) < 1e-10 );
    }

    advanceSeconds ( 6 );
    assert.deepEqual ( world.particles, [ side ] );
    advanceSeconds ( 5 );
    assert.equal ( world.particles.length, 0 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A metal chip rebounds horizontally off the pad end without dislodging wall rocks', () =>
{
    const world   = scenario();
    const { pad } = world.terrain;
    const chip    = { ...rockAt ( pad.left - .26, pad.y + 1 ), vx: 6, vy: 0, life: 1 };
    updateMetalChip ( world, chip, STEP );
    assert.ok ( chip.x < pad.left && chip.vx < 0 );
    assert.ok ( Math.abs ( chip.y - pad.y - 1 ) < .01 );
    assert.ok ( world.particles.length > 0 && world.particles.every ( particle => particle.wreckageDust ) );
} );

//-------------------------------------------------------------------------------------------------

test ( 'The rotated hull of a detached thruster stays above both the deck and the sloping slate', () =>
{
    for ( const x of [ PAD_CENTER_X, LEFT_SLOPE_X ] )
    {
        const world     = scenario();
        const fragment  = thruster ( x, groundAt ( world.terrain, x ) - 1 );
        world.wreckage  = [ fragment ];
        for ( let i = 0; i < 120; i++ )
        {
            updateWreckage ( world, STEP );
            const cosine = Math.cos ( fragment.angle );
            const sine   = Math.sin ( fragment.angle );
            for ( const [ dx, dy ] of wreckageParts [ fragment.part ].hull )
            {
                const vertexX = fragment.x + dx * cosine - dy * sine;
                const vertexY = fragment.y + dx * sine + dy * cosine;
                assert.ok ( vertexY <= groundAt ( world.terrain, vertexX ) + .001 );
            }
        }
        assert.ok ( world.particles.some ( particle => particle.wreckageDust ) );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'A rock and a detached thruster crossing a narrow shelf top rebound without a lateral jump', () =>
{
    const world = scenario();
    for ( const [ x, y ] of [ [ 25.5, 35 ], [ WORLD_WIDTH - 28, 48 ], [ 35.5, 77 ] ] )
    {
        const rock     = spawnFallingRock ( world, rockAt ( x, y ) );
        const fragment = thruster ( x, y );
        world.wreckage = [ fragment ];
        for ( let i = 0; i < 50; i++ )
        {
            updateFallingRock ( world, rock, STEP );
            updateWreckage ( world, STEP );
        }
        for ( const body of [ rock, fragment ] )
        {
            assert.ok ( body.y < y + 1 && Math.abs ( body.x - x ) < 1 );
        }
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'A rock can disturb a landing without restarting the ten-second wait', () =>
{
    for ( const [ kind, x ] of [ [ 'land', PAD_CENTER_X ], [ 'miss', LEFT_FLAT_X ] ] )
    {
        const world            = scenario();
        world.recording        = true;
        world.mode             = 'landed';
        world.recordAnchorTime = 0;
        world.pendingResult    = { kind, stats: [], settledAt: 0 };
        world.ship.x           = x;
        world.ship.y           = groundAt ( world.terrain, x ) - 2.7;
        world.ship.vy          = 0;
        assert.ok ( liveAftermathActive ( world ) && !resultReadyForReplay ( world ) );
        const rock = spawnFallingRock ( world, { ...rockAt ( x, world.ship.y - 3.5 ), size: .5, vy: 6 } );
        assert.ok ( liveAftermathActive ( world ) && !resultReadyForReplay ( world ) );
        for ( let i = 0; i < 35 && world.mode === 'landed'; i++ )
        {
            updateFallingRock ( world, rock, STEP );
        }
        assert.equal ( world.mode, 'settling' );
        assert.equal ( world.pendingResult, null );
        assert.equal ( world.recordAnchorTime, 0 );
        assert.ok ( world.landing.afterRockImpact && world.ship.vy > 0 );
    }
} );
