//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Exercise convex obstacles, arch openings and exposed faces independently of level seeds.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { STEP }                                     from '../src/game/constants.js';
import { DIFFICULTIES }                             from '../src/game/difficulty.js';
import { landerShape, wreckageParts }               from '../src/game/lander.js';
import { seeded }                                   from '../src/game/math.js';
import { resolveCollision }                         from '../src/simulation/collision.js';
import { emitPlumeSplash }                          from '../src/simulation/effects.js';
import { RESERVE_FUEL }                             from '../src/simulation/flight.js';
import { formationContact, insideFormation }        from '../src/simulation/formation.js';
import { mainPlumeTerrainHit, plumeParticleOrigin } from '../src/simulation/plume.js';
import { spawnFallingRock, updateFallingRock }      from '../src/simulation/rocks.js';
import { createWorld, stepLander, updateParticles } from '../src/simulation/world.js';
import { updateMetalChip, updateWreckage }          from '../src/simulation/wreckage.js';

const upright = landerShape ( 0 );
const block   = ( left, top, right, bottom ) => [
    { x: left,  y: top    }, { x: right, y: top    },
    { x: right, y: bottom }, { x: left,  y: bottom }
];

//-------------------------------------------------------------------------------------------------

function scenario ( formations = [ block ( 72, 50, 88, 56 ) ] )
{
    const events  = { snapshot: () => {}, cutoff: () => {}, sound: () => {} };
    const world   = createWorld ( 1, DIFFICULTIES.easy, events, seeded ( 731 ) );
    world.terrain = { ...world.terrain, formations };
    world.mode    = 'flight';
    return world;
}

//-------------------------------------------------------------------------------------------------

test ( 'Finite formation edges stop at corners, including the radius of a moving grain', () =>
{
    const diamond = [ { x: 80, y: 48 }, { x: 85, y: 53 }, { x: 80, y: 58 }, { x: 75, y: 53 } ];
    const terrain = { formations: [ diamond ] };
    assert.ok ( !insideFormation ( {}, 80, 53 ) );
    assert.ok ( insideFormation ( terrain, 80, 53 ) );
    assert.ok ( insideFormation ( terrain, 82, 50 ) );
    assert.ok ( !insideFormation ( terrain, 82, 49.8, .12 ) );
    assert.ok ( insideFormation ( terrain, 82, 49.8, .15 ) );
    assert.ok ( !insideFormation ( terrain, 80, 47.8, .16 ) );
    assert.ok ( insideFormation ( terrain, 80, 47.8, .21 ) );
    assert.equal ( formationContact ( terrain, block ( 83, 48, 85, 50 ) ), null );
    const hit = formationContact ( terrain, block ( 81, 48, 82, 49.1 ) );
    assert.ok ( Math.abs ( hit.nx - Math.SQRT1_2 ) < 1e-8 );
    assert.ok ( Math.abs ( hit.ny + Math.SQRT1_2 ) < 1e-8 );
    assert.ok ( Math.abs ( hit.depth - .1 * Math.SQRT1_2 ) < 1e-8 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'An arch leaves its passage open and responds to side and ceiling impacts at the hull', () =>
{
    const world = scenario ( [ block ( 65, 50, 95, 56 ), block ( 65, 54, 72, 68 ), block ( 88, 54, 95, 68 ) ] );
    const ship  = world.ship;
    Object.assign ( ship, { x: 80, y: 62, a: 0, vx: 0, vy: -1, omega: 0 } );
    resolveCollision ( world );
    assert.equal ( ship.y, 62 );
    assert.equal ( ship.vy, -1 );
    for ( const direction of [ -1, 1 ] )
    {
        const edge = 80 + direction * 8;
        const span = direction < 0 ? -upright.minX : upright.maxX;
        Object.assign ( ship, { x: edge - direction * ( span - .02 ), y: 62, vx: direction, vy: 0, omega: 0 } );
        resolveCollision ( world );
        assert.ok ( direction * ( edge - ship.x ) >= span );
        assert.ok ( direction * ship.vx < 1 );
    }
    const ceiling = 56 - upright.minY;
    Object.assign ( ship, { x: 80, y: ceiling - .02, vx: 0, vy: -1, omega: 0 } );
    resolveCollision ( world );
    assert.ok ( ship.y >= ceiling && ship.vy > 0 );
    assert.equal ( world.mode, 'flight' );
    Object.assign ( ship, { y: ceiling - .02, vy: -world.rules.wallFatal - 1, omega: 0 } );
    resolveCollision ( world );
    assert.equal ( world.mode, 'crashed' );
    assert.ok ( world.wreckage.length );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A formation allows takeoff until both the tank and the reserve are exhausted', () =>
{
    for ( const [ fuel, reserveFuel ] of [ [ 10, RESERVE_FUEL ], [ 0, RESERVE_FUEL ], [ 0, 0 ] ] )
    {
        const world = scenario();
        const ship  = world.ship;
        Object.assign ( ship, { x: 80, y: 50 - upright.maxY - .1, vy: .25, fuel, reserveFuel } );
        for ( let i = 0; i < 2 / STEP; i++ )
        {
            stepLander ( world, STEP );
        }
        assert.ok ( Math.abs ( ship.y + upright.maxY - 50 ) < .01 );
        assert.equal ( world.landing, null );
        if ( fuel || reserveFuel )
        {
            assert.ok ( world.ledgeRest.asleep );
            assert.equal ( world.mode, 'flight' );
            let heldTicks = 0;
            while ( !ship.main && heldTicks < 40 )
            {
                stepLander ( world, STEP, { main: true, left: false, right: false } );
                heldTicks++;
            }
            assert.ok ( ship.main );
            assert.equal ( world.ledgeRest, null );
            assert.ok ( ship.vy < 0 );
            assert.ok ( fuel ? ship.fuel < fuel : ship.fuel === 0 );
            assert.equal ( ship.reserveFuel, fuel ? reserveFuel : reserveFuel - 1.9 * STEP );
        }
        else
        {
            assert.equal ( world.pendingResult.kind, 'miss' );
            assert.match ( world.pendingResult.reason, /fuel/ );
        }
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'A rock settles on top while chips and rotating wreckage rebound from the underside', () =>
{
    const world = scenario();
    const rock  = spawnFallingRock ( world, { x: 80, y: 49.78, size: .25, vx: 0, vy: 1, angle: 0, spin: 0 } );
    for ( let i = 0; i < 2 / STEP; i++ )
    {
        updateFallingRock ( world, rock, STEP );
    }
    assert.ok ( rock.resting && rock.restSurface === 'wall' && rock.y < 50 );

    // A flat thruster strikes symmetrically. Tip it so one end catches the ceiling first.

    const part       = wreckageParts.findIndex ( component => component.name === 'thruster' );
    const fragment   = { part, x: 80, y: 56.45, vx: 0, vy: -8, omega: 0, angle: .35, still: 0 };
    const chip       = { x: 80, y: 56.24, size: .25, vx: 0, vy: -8, angle: 0, spin: 0, life: 1 };
    const risingRock = spawnFallingRock ( world, { ...chip, x: 83 } );
    world.wreckage   = [ fragment ];
    for ( let i = 0; i < 12; i++ )
    {
        updateFallingRock ( world, risingRock, STEP );
        updateMetalChip ( world, chip, STEP );
        updateWreckage ( world, STEP );
        for ( const [ dx, dy ] of wreckageParts [ part ].hull )
        {
            assert.ok ( fragment.y + dx * Math.sin ( fragment.angle ) + dy * Math.cos ( fragment.angle ) >= 56 - 1e-8 );
        }
    }
    assert.ok ( risingRock.y > 56 && risingRock.vy > 0 );
    assert.ok ( chip.y > 56 && chip.vy > 0 );
    assert.ok ( fragment.vy > 0 && fragment.angle < 0 && fragment.omega < 0 );
    assert.ok ( world.particles.some ( particle => particle.wreckageRock ) );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A rock hitting a formation raises dust even if every random spray offset is obstructed', () =>
{
    const world  = scenario ( [ block ( 72, 50, 88, 56 ), block ( 80.252, 49.4, 81, 50.5 ) ] );
    world.random = () => 1 - Number.EPSILON;
    spawnFallingRock ( world, { x: 80, y: 49.79, size: .25, vx: 0, vy: 1, angle: 0, spin: 0 } );
    updateParticles ( world, 0 );
    const dust = world.particles.filter ( particle => particle.rockGroundDust );
    assert.equal ( dust.length, 1 );
    assert.ok ( dust [ 0 ].vy < 0 && !insideFormation ( world.terrain, dust [ 0 ].x, dust [ 0 ].y ) );
} );

test ( 'The plume strikes the first exposed face from either direction and emits into free space', () =>
{
    const world       = scenario ( [ block ( 72, 51, 88, 56 ), block ( 75, 50, 83, 52 ) ] );
    const { terrain } = world;
    const craft       = { x: 80, y: 46, a: 0, main: true };
    const top         = mainPlumeTerrainHit ( terrain, craft );
    const underside   = mainPlumeTerrainHit ( terrain, { ...craft, y: 60, a: Math.PI } );
    const side        = mainPlumeTerrainHit ( terrain, { ...craft, x: 68, y: 53, a: -Math.PI / 2 } );
    assert.equal ( top.y, 50 );
    assert.equal ( top.ny, -1 );
    assert.equal ( underside.y, 56 );
    assert.equal ( underside.ny, 1 );
    assert.equal ( side.x, 72 );
    assert.equal ( side.nx, -1 );
    assert.equal ( mainPlumeTerrainHit ( terrain, { ...craft, y: 49 } ), null );
    assert.equal ( mainPlumeTerrainHit ( terrain, { ...craft, flameLength: 3 } ), null );
    assert.equal ( plumeParticleOrigin ( terrain, { ...top, y: 51 }, .1, 0 ), null );
    emitPlumeSplash ( world, craft, 1 / 30 );
    assert.ok ( world.particles.some ( grain => grain.plumeRock ) );
    assert.ok ( world.particles.some ( grain => grain.kind === 'plumeDust' ) );
    assert.ok ( world.particles.every ( grain => !insideFormation ( terrain, grain.x, grain.y, grain.size ) ) );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Transient debris respects the underside using physical radii only for grains and shards', () =>
{
    const world = scenario();
    const grain = { x: 80, y: 56.15, vx: 0, vy: -12, life: 1, size: .1 };
    world.particles = [
        { ...grain, kind: 'plumeDust' },
        { ...grain, kind: 'rockShard' },
        { ...grain, kind: 'spark', size: 3 }
    ];
    updateParticles ( world, STEP );
    assert.deepEqual ( world.particles.map ( particle => particle.kind ), [ 'spark', 'plumeDust' ] );
    updateParticles ( world, STEP );
    assert.equal ( world.particles.length, 1 );
    const [ puff ] = world.particles;
    assert.ok ( puff.settledDust );
    assert.equal ( puff.y, grain.y );
    assert.equal ( puff.vy, 0 );
    assert.ok ( puff.life < grain.life );
    for ( let i = 0; i < 1 / STEP; i++ )
    {
        updateParticles ( world, STEP );
    }
    assert.equal ( world.particles.length, 0 );
} );
