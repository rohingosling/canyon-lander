//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Compare destructive impacts against terrain-backed rocks with free collisions in air.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { GRAVITY, STEP }                                                            from '../src/game/constants.js';
import { DIFFICULTIES }                                                             from '../src/game/difficulty.js';
import { landerShape }                                                              from '../src/game/lander.js';
import { seeded }                                                                   from '../src/game/math.js';
import { LANDER_MASS }                                                              from '../src/simulation/contacts.js';
import {
    ROCK_OUTLINE, rockCliffContact, rockGroundContact, rockLanderContact, spawnFallingRock
} from '../src/simulation/rocks.js';
import { groundAt }                                                                 from '../src/simulation/terrain.js';
import { advanceWorld, createWorld, updateParticles }                               from '../src/simulation/world.js';

const LATERAL_SPEED = 3.2;
const FALL_SPEED    = .4;

//-------------------------------------------------------------------------------------------------

function flight ( rules )
{
    const events    = { sound: () => {}, snapshot: () => {}, cutoff: () => {} };
    const world     = createWorld ( 1, rules, events, seeded ( 731 ) );
    world.mode      = 'flight';
    world.recording = true;
    return world;
}

function assertExplosion ( { world, rock } )
{
    assert.equal ( world.mode, 'crashed' );
    assert.equal ( world.pendingCrash?.kind, 'crash' );
    assert.ok ( world.blasts.length > 0 && world.wreckage.length > 0 );
    assert.ok ( world.particles.includes ( rock ) );
}

//-------------------------------------------------------------------------------------------------
// A stone slides along the vertical cliff at x = 24 m. Align the outside corner of the
// left foot with the stone's rightmost vertex, leaving 4 mm of air before the first tick.

function lateralStrike ( rules, speed, againstWall, clearance = 0 )
{
    const world = flight ( rules );
    const rock  = spawnFallingRock ( world,
    {
        x: againstWall ? 24.32 + clearance : 80, y: againstWall ? 100 : 40,
        vx: 0, vy: FALL_SPEED, size: .4, angle: 0, spin: 0
    } );
    const shape = landerShape ( 0 );
    Object.assign ( world.ship,
    {
        x: rock.x + rock.size - shape.minX + ( clearance ? .025 : .004 ),
        y: rock.y + .16 * rock.size - shape.maxY,
        vx: -speed, vy: FALL_SPEED
    } );
    assert.equal ( rockLanderContact ( world, rock ), null );
    assert.equal ( rockGroundContact ( world, rock, .012 ), null );
    assert.equal ( rockCliffContact ( world, rock )?.side, againstWall && !clearance ? 'l' : undefined );
    advanceWorld ( world, STEP );
    return { world, rock };
}

test ( 'A moving rock against the cliff uses the wall impact limit for the selected difficulty', () =>
{
    assertExplosion ( lateralStrike ( DIFFICULTIES.hard, LATERAL_SPEED, true ) );

    for ( const [ rules, speed ] of [ [ DIFFICULTIES.easy, LATERAL_SPEED ], [ DIFFICULTIES.hard, 1 ] ] )
    {
        const strike = lateralStrike ( rules, speed, true );
        assert.equal ( strike.world.mode, 'flight' );
        assert.equal ( strike.world.pendingCrash, null );
        assert.ok ( strike.world.ship.vx > -speed );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'A stone passing within 8 mm of a cliff is still in free flight', () =>
{
    const { world, rock } = lateralStrike ( DIFFICULTIES.hard, LATERAL_SPEED, true, .008 );
    assert.equal ( world.mode, 'flight' );
    assert.ok ( rock.vx < 0 && world.ship.vx > -LATERAL_SPEED );
    assert.equal ( rockCliffContact ( world, rock ), null );
} );

test ( 'The same fast strike in open air transfers momentum without destroying the lander', () =>
{
    const { world, rock } = lateralStrike ( DIFFICULTIES.hard, LATERAL_SPEED, false );
    const { ship }        = world;
    assert.equal ( world.mode, 'flight' );
    assert.equal ( world.pendingCrash, null );
    assert.ok ( rock.vx < 0 && ship.vx > -LATERAL_SPEED );
    assert.ok ( Math.abs ( LANDER_MASS * ( ship.vx + LATERAL_SPEED ) + rock.mass * rock.vx ) < 1e-8 );

    const freeFall = FALL_SPEED + GRAVITY * STEP;
    assert.ok ( Math.abs ( LANDER_MASS * ( ship.vy - freeFall ) + rock.mass * ( rock.vy - freeFall ) ) < 1e-8 );
} );

//-------------------------------------------------------------------------------------------------
// The lander moves into the stone. A speed check on the rock alone would
// miss the fast hit. Keep the rock intact and place the sparks at the foot.

test ( 'A fast hull strike kicks the lander and throws sparks only from 5 m/s', () =>
{
    const slow = lateralStrike ( DIFFICULTIES.easy, 4.99, false );
    assert.ok ( slow.world.particles.some ( particle => particle.rockImpactDust ) );
    assert.ok ( !slow.world.particles.some ( particle => particle.kind === 'spark' ) );

    const { world, rock } = lateralStrike ( DIFFICULTIES.easy, 5, false );
    const sparks          = world.particles.filter ( particle => particle.kind === 'spark' );
    assert.ok ( world.ship.vx + 5 > .45 );
    assert.ok ( sparks.length > 1 && sparks.every ( spark => spark.rockImpactSpark &&
        Math.hypot ( spark.x - rock.x, spark.y - rock.y ) < rock.size + .06 ) );
    assert.ok ( world.particles.includes ( rock ) && !world.particles.some ( particle => particle.kind === 'rockShard' ) );
    for ( let i = 0; i < .5 / STEP; i++ )
    {
        advanceWorld ( world, STEP );
    }
    assert.ok ( !world.particles.some ( particle => particle.rockImpactSpark ) );
} );

//-------------------------------------------------------------------------------------------------
// Aim the inverted strobe at the highest corner of a settled stone. Its polygon
// can rotate as it settles, moving that corner away from the centre of mass.

function verticalStrike ( x, side, speed )
{
    const world   = flight ( DIFFICULTIES.hard );
    const surface = groundAt ( world.terrain, x );
    const rock    = spawnFallingRock ( world, { x, y: surface - .6, vx: 0, vy: .2, size: .45, angle: 0, spin: 0 } );
    for ( let i = 0; i < 5 / STEP && !rock.resting; i++ )
    {
        updateParticles ( world, STEP );
    }
    assert.ok ( rock.resting && rock.restSurface === side );

    const shape  = landerShape ( Math.PI );
    const cosine = Math.cos ( rock.angle ) * rock.size;
    const sine   = Math.sin ( rock.angle ) * rock.size;
    const peak   = ROCK_OUTLINE.map ( ( [ x, y ] ) => (
    {
        x: rock.x + cosine * x - sine * y,
        y: rock.y + sine * x + cosine * y
    } ) ).reduce ( ( highest, vertex ) => vertex.y < highest.y ? vertex : highest );
    Object.assign ( world.ship, { x: peak.x, y: peak.y - shape.maxY - .01, a: Math.PI, vy: speed } );
    const contact = rockLanderContact ( world, rock, .012 );
    assert.ok ( contact && !contact.legSide && Math.abs ( contact.depth + .01 ) < 1e-9 );
    assert.ok ( Math.abs ( contact.ry - shape.maxY ) < 1e-9 );
    advanceWorld ( world, STEP );
    assert.ok ( world.ship.y + shape.maxY < surface - .7 );
    return { world, rock };
}

test ( 'Hull strikes on rocks resting on slate or the pad use the floor impact limit', () =>
{
    for ( const [ x, side ] of [ [ 48, 'slate' ], [ 80, 'pad' ] ] )
    {
        assertExplosion ( verticalStrike ( x, side, 4 ) );

        // 2.8 m/s exceeds the Hard wall limit but is safe against the floor.

        const { world } = verticalStrike ( x, side, 2.8 );
        assert.equal ( world.mode, 'flight' );
        assert.ok ( world.ship.vy < 2.8 );
    }
} );
