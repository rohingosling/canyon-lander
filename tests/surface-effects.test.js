//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Exercise exhaust, loose rocks, metal debris and landing aftermath.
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

test ( 'The main plume sprays both slate and canyon walls and dislodges rocks only from walls', () =>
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

    const side = mainPlumeTerrainHit ( terrain, { ...craft, x: pad.left - 3, y: pad.y + 1, a: -Math.PI / 2 } );
    assert.equal ( side.side, 'side' );
    assert.equal ( side.x, pad.left );
    assert.equal ( side.nx, -1 );

    const overSlate = { ...craft, x: LEFT_SLOPE_X, y: 99 };
    const slope     = mainPlumeTerrainHit ( terrain, overSlate );
    assert.equal ( slope.side, 'slate' );
    assert.ok ( slope.nx < 0 && slope.ny < 0 );
    assert.ok ( Math.abs ( slope.y - groundAt ( terrain, slope.x ) ) < 1e-9 );
    emitPlumeSplash ( world, overSlate, 1 / 30 );
    assert.ok ( world.particles.length > 0 );
    assert.ok ( world.particles.every ( grain => grain.kind === 'plumeDust' && grain.y + grain.size < groundAt ( terrain, grain.x ) ) );

    world.particles = [];
    emitPlumeSplash ( world, { ...craft, x: 28, y: 99, a: Math.PI / 2 }, 1 / 30 );
    assert.ok ( world.particles.some ( grain => grain.kind === 'plumeDust' ) );
    assert.ok ( world.particles.some ( grain => grain.kind === 'rock' && grain.plumeRock ) );
} );

test ( 'The main plume releases no spray or rocks from the top or side of any metal pad', () =>
{
    const world   = createWorld ( 49, DIFFICULTIES.easy, { sound: () => {} }, seeded ( 731 ) );
    const terrain = world.terrain;
    for ( const deck of [ terrain.pad, terrain.fuelStops [ 0 ], terrain.repairStop ] )
    {
        const top  = { x: ( deck.left + deck.right ) / 2, y: deck.y - 4, a: 0, main: true };
        const side = { x: deck.left - 3, y: deck.y + 1, a: -Math.PI / 2, main: true };
        const goal = deck === terrain.pad;
        assert.equal ( mainPlumeTerrainHit ( terrain, top ).side, goal ? 'pad' : 'service' );
        assert.equal ( mainPlumeTerrainHit ( terrain, side ).side, goal ? 'side' : 'service' );
        for ( const craft of [ top, side ] )
        {
            emitPlumeSplash ( world, craft, 1 / 30 );
            assert.ok ( !world.particles.some ( grain => grain.kind === 'plumeDust' || grain.kind === 'rock' ) );
        }
    }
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
            assert.ok ( dust.every ( puff => puff.max >= 6 && puff.max <= 12 ) );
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

test ( 'All dust settles outside the platform and slate and fades on its original timer', () =>
{
    const world   = scenario();
    const { pad } = world.terrain;
    const ground  = groundAt ( world.terrain, LEFT_FLAT_X );
    const side    = { kind: 'dust', x: pad.left - .01, y: pad.y + 1, vx: 4, vy: 0, life: 12, max: 12, rockGroundDust: true };
    const floor   = { kind: 'dust', x: LEFT_FLAT_X, y: ground - .01, vx: 0, vy: 4, life: 6, max: 6 };
    const strike  = { ...floor, rockImpactDust: true };
    const puffs   = [
        side, floor, strike, { ...floor, footContactDust: true },
        { ...floor, wreckageDust: true }, { ...floor, color: '#ef8a4e', life: 1, max: 1 },
        { ...floor, kind: 'plumeDust', size: .1, y: ground - .11, life: .8, max: .8 }
    ];
    world.particles = puffs.slice();

    function advanceSeconds ( seconds )
    {
        for ( let i = 0; i < seconds / STEP; i++ )
        {
            updateParticles ( world, STEP );
        }
    }

    advanceSeconds ( .5 );
    assert.deepEqual ( world.particles, puffs );
    assert.equal ( side.x, pad.left - .01 );
    assert.equal ( floor.y, ground - .01 );
    for ( const puff of puffs )
    {
        assert.equal ( puff.settledDust, true );
        assert.equal ( puff.vx, 0 );
        assert.equal ( puff.vy, 0 );
        assert.ok ( Math.abs ( puff.life - ( puff.max - .5 ) ) < 1e-10 );
    }

    advanceSeconds ( 1.5 );
    assert.deepEqual ( world.particles, puffs.slice ( 0, 5 ) );
    advanceSeconds ( 5 );
    assert.deepEqual ( world.particles, [ side ] );
    advanceSeconds ( 5 + STEP );
    assert.equal ( world.particles.length, 0 );
} );

//-------------------------------------------------------------------------------------------------

function slidingPuff ( x, surfaceY, vx = 3 )
{
    return {
        kind: 'dust', rockGroundDust: true, jetDriven: true,
        x, y: surfaceY - .01, vx, vy: 4, gravity: .85, life: 6, max: 9, size: 2
    };
}

test ( 'Jet-driven impact dust glides on slate and both deck types before stopping on its original fade', () =>
{
    const canyon  = scenario();
    const service = createWorld ( 26, DIFFICULTIES.easy, { sound: () => {} }, seeded ( 731 ) );
    const deck    = service.fuelStops [ 0 ];
    for ( const [ world, x, surfaceY, direction ] of [
        [ canyon, LEFT_FLAT_X, groundAt ( canyon.terrain, LEFT_FLAT_X ), 1 ],
        [ canyon, PAD_CENTER_X, canyon.terrain.pad.y, -1 ],
        [ service, deck.x, deck.y, 1 ]
    ] )
    {
        const puff = slidingPuff ( x, surfaceY, 3 * direction );
        world.particles = [ puff ];
        for ( let tick = 1; tick <= 240; tick++ )
        {
            const speed = Math.abs ( puff.vx );
            updateParticles ( world, STEP );
            assert.ok ( puff.y < surfaceY && puff.y >= surfaceY - .01 );
            assert.ok ( puff.vx * direction >= 0 && Math.abs ( puff.vx ) <= speed );
            if ( tick === 120 )
            {
                assert.ok ( ( puff.x - x ) * direction > 1 && puff.vx * direction > 0 );
            }
        }
        assert.ok ( puff.settledDust && world.particles.includes ( puff ) );
        assert.deepEqual ( [ puff.vx, puff.vy, puff.max, puff.size ], [ 0, 0, 9, 2 ] );
        assert.ok ( Math.abs ( puff.life - 4 ) < 1e-10 );
    }
} );

test ( 'A jet-driven puff crosses a joint in rising slate while undisturbed dust, explosion dust and spray stop', () =>
{
    const world = scenario();
    const x     = LEFT_SLOPE_X - 1;
    const y     = groundAt ( world.terrain, x );
    const puff  = slidingPuff ( x, y, 5 );
    const rest  = [
        { ...puff, jetDriven: false },
        { ...puff, rockGroundDust: false, color: '#ef8a4e' },
        { ...puff, rockGroundDust: false, kind: 'plumeDust', size: .1, y: y - .11 }
    ];
    world.particles = [ puff, ...rest ];
    for ( let tick = 0; tick < 60; tick++ )
    {
        updateParticles ( world, STEP );
        const clearance = groundAt ( world.terrain, puff.x ) - puff.y;
        assert.ok ( clearance > 0 && clearance < .01 );
    }
    assert.ok ( puff.x > LEFT_SLOPE_X && puff.y < y && puff.vy < 0 );
    assert.ok ( rest.every ( particle => particle.settledDust && particle.x === x && particle.vx === 0 ) );
} );

test ( 'The slide after a floor strike cannot cross a thin post or a raised deck end', () =>
{
    const world = scenario();
    const x     = LEFT_FLAT_X;
    const y     = groundAt ( world.terrain, x );
    const pad   = world.terrain.pad;

    // At 30 m/s the puff hits slate 7.5 cm into a 25 cm step. A 1 cm
    // post lies between that first contact and the end of the slide.

    world.terrain.formations = [ ...world.terrain.formations, [
        { x: x + .15, y: y - 1 }, { x: x + .16, y: y - 1 },
        { x: x + .16, y: y + 1 }, { x: x + .15, y: y + 1 }
    ] ];
    const post = slidingPuff ( x, y, 30 );
    const side = slidingPuff ( pad.left - .01, pad.y + 1, 4 );
    world.particles = [ post, side ];
    updateParticles ( world, STEP );
    assert.ok ( post.settledDust && post.x < x + .15 && post.y < y );
    assert.ok ( side.settledDust && side.x < pad.left );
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
