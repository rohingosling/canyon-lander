//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-30
// Author:      Rohin Gosling
// Description: Check dust lifetimes at emission for lander contact, breakup and exhaust.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { DUST_LIMIT, EFFECT_LIMIT, STEP }                   from '../src/game/constants.js';
import { DIFFICULTIES }                                     from '../src/game/difficulty.js';
import { landerShape, wreckageParts }                       from '../src/game/lander.js';
import { seeded }                                           from '../src/game/math.js';
import { resolveCollision }                                 from '../src/simulation/collision.js';
import { emitPlumeSplash }                                  from '../src/simulation/effects.js';
import { groundAt, wallAt }                                 from '../src/simulation/terrain.js';
import { createWorld, updateParticles }                     from '../src/simulation/world.js';
import { createExplosion, updateMetalChip, updateWreckage } from '../src/simulation/wreckage.js';

const samples = [ 0, .5, 1 ];

//-------------------------------------------------------------------------------------------------

function scenario ( sample )
{
    const events  = { sound: () => {}, cutoff: () => {}, snapshot: () => {} };
    const world   = createWorld ( 1, DIFFICULTIES.easy, events, seeded ( 731 ) );
    const { pad } = world.terrain;
    world.random  = () => sample;
    world.mode    = 'flight';
    return { world, pad, x: ( pad.left + pad.right ) / 2 };
}

function assertLifetime ( puffs, seconds )
{
    assert.ok ( puffs.length > 0 );
    for ( const puff of puffs )
    {
        assert.equal ( puff.life, puff.max );
        assert.ok ( Math.abs ( puff.max - seconds ) < 1e-12 );
    }
}

//-------------------------------------------------------------------------------------------------

test ( 'Upright foot and inverted hull touchdowns release dust for 4–8 seconds', () =>
{
    for ( const sample of samples )
    {
        for ( const angle of [ 0, Math.PI ] )
        {
            const { world, pad, x } = scenario ( sample );
            const y                 = pad.y - landerShape ( angle ).maxY + .001;
            Object.assign ( world.ship, { x, y, a: angle, vy: 1 } );
            resolveCollision ( world );
            assert.equal ( world.mode, 'settling' );
            const dust = world.particles.filter ( particle => particle.kind === 'dust' );
            assertLifetime ( dust, 4 + 4 * sample );
            assert.ok ( dust.every ( puff => Boolean ( puff.footContactDust ) === ( angle === 0 ) ) );
            assert.ok ( dust.every ( puff => Boolean ( puff.hullContactDust ) === ( angle !== 0 ) ) );
        }
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Detached thrusters and metal chips both raise 4–8 second dust on impact', () =>
{
    const part = wreckageParts.findIndex ( component => component.name === 'thruster' );
    for ( const sample of samples )
    {
        const { world, pad, x } = scenario ( sample );
        world.wreckage.push ( { part, x, y: pad.y - 1, vx: 0, vy: 5, omega: 0, angle: 0, still: 0 } );
        for ( let i = 0; i < 120; i++ )
        {
            updateWreckage ( world, STEP );
        }
        const chip = { x: pad.left - .26, y: pad.y + 1, size: .25, vx: 6, vy: 0, angle: 0, spin: 0, life: 1 };
        updateMetalChip ( world, chip, STEP );
        const dust = world.particles.filter ( particle => particle.wreckageDust );
        assertLifetime ( dust.filter ( puff => puff.piece === part ), 4 + 4 * sample );
        assertLifetime ( dust.filter ( puff => puff.piece === -1 ), 4 + 4 * sample );
        assert.ok ( dust.every ( puff => !puff.wreckageCloud ) );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Wreckage and chips kick up a visible cloud from either wall and the canyon floor during a rockfall', () =>
{
    const part = wreckageParts.findIndex ( component => component.name === 'thruster' );
    for ( const side of [ 'l', 'r', 'slate' ] )
    {
        for ( const chip of [ false, true ] )
        {
            const { world }   = scenario ( .5 );
            const { terrain } = world;
            const floor       = side === 'slate';
            const direction   = side === 'l' ? 1 : -1;
            const x           = floor ? 48 : wallAt ( terrain, 84, side ).x + direction;
            const y           = floor ? groundAt ( terrain, x ) - 1 : 84;
            const body        = { x, y, vx: floor ? 0 : -direction * 6, vy: floor ? 6 : 0, angle: 0 };
            const previous    = Array.from ( { length: DUST_LIMIT }, () => (
            {
                kind: 'dust', rockGroundDust: true, settledDust: true, life: 9, max: 9
            } ) );
            world.particles.push ( ...previous );
            if ( chip )
            {
                world.particles.push ( { ...body, kind: 'metal', size: .25, spin: 0, life: 1 } );
            }
            else
            {
                world.wreckage.push ( { ...body, part, omega: 0, still: 0 } );
            }
            for ( let i = 0; i < 60 && !world.particles.some ( particle => particle.wreckageCloud ); i++ )
            {
                updateParticles ( world, STEP );
            }
            const clouds = world.particles.filter ( particle => particle.wreckageCloud );
            assert.equal ( clouds.length, 1 );
            const [ cloud ] = clouds;
            assert.equal ( cloud.piece, chip ? -1 : part );
            assert.equal ( cloud.impactSide, side );
            assert.ok ( floor ? cloud.vy < 0 : cloud.vx * direction > 0 );
            assert.ok ( cloud.size > ( chip ? 2 : 4 ) );
            assertLifetime ( clouds, 6 );
            assert.ok ( previous.every ( puff => world.particles.includes ( puff ) ) );
        }
    }
} );

test ( 'Only leading wreckage clouds can use the 80 extra slots within the transient limit', () =>
{
    const { world } = scenario ( .5 );
    const dust      = { kind: 'dust', life: 8, max: 8, settledDust: true };
    for ( let i = 0; i < DUST_LIMIT; i++ )
    {
        world.particles.push ( { ...dust, rockGroundDust: true, life: 9, max: 9 } );
    }
    for ( let i = 0; i < 100; i++ )
    {
        world.particles.push ( { ...dust, wreckageDust: true }, { ...dust, wreckageDust: true, wreckageCloud: true },
            { kind: 'spark', x: 80, y: 40, vx: 0, vy: 0, life: .2 } );
    }
    updateParticles ( world, STEP );
    assert.equal ( world.particles.length, EFFECT_LIMIT );
    assert.equal ( world.particles.filter ( particle => particle.rockGroundDust ).length, DUST_LIMIT );
    assert.equal ( world.particles.filter ( particle => particle.wreckageDust ).length, 80 );
    assert.equal ( world.particles.filter ( particle => particle.wreckageCloud ).length, 80 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'The main plume and initial explosion keep their short dust lifetimes', () =>
{
    for ( const sample of samples )
    {
        const { world, pad, x } = scenario ( sample );
        const slate             = { x: 48, y: groundAt ( world.terrain, 48 ) - 4, a: 0, main: true };
        emitPlumeSplash ( world, slate, 1 / 30 );
        createExplosion ( world, x, pad.y - 4, 0, 0 );
        assertLifetime ( world.particles.filter ( puff => puff.kind === 'plumeDust' ), .52 + .44 * sample );
        assertLifetime ( world.particles.filter ( puff => puff.kind === 'dust' ), .55 + 1.25 * sample );
    }
} );
