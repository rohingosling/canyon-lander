//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Check rock damage, repeated contacts and destructive strikes against solid surfaces.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { GRAVITY, STEP }                                                            from '../src/game/constants.js';
import { DIFFICULTIES }                                                             from '../src/game/difficulty.js';
import { landerShape }                                                              from '../src/game/lander.js';
import { seeded }                                                                   from '../src/game/math.js';
import { createRecording }                                                          from '../src/replay/recording.js';
import { sampleReplayAt }                                                           from '../src/replay/sample.js';
import { LANDER_MASS }                                                              from '../src/simulation/contacts.js';
import {
    ROCK_OUTLINE, rockCliffContact, rockGroundContact, rockLanderContact, spawnFallingRock
} from '../src/simulation/rocks.js';
import { groundAt }                                                                 from '../src/simulation/terrain.js';
import { advanceWorld, createWorld, updateParticles }                               from '../src/simulation/world.js';

const LATERAL_SPEED = 3.2;
const FALL_SPEED    = .4;
const close         = ( actual, expected ) => assert.ok ( Math.abs ( actual - expected ) < 1e-10, `${ actual } vs ${ expected }` );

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
    assert.ok ( world.impactMomentum > 0 );
    assert.equal ( world.pendingCrash?.kind, 'crash' );
    assert.ok ( world.blasts.length > 0 && world.wreckage.length > 0 );
    assert.ok ( world.particles.includes ( rock ) );
}

//-------------------------------------------------------------------------------------------------
// Aim the pointed vertex at the middle of the foot's vertical edge from
// 1 mm away. Both bodies fall together so horizontal speed sets the approach.

function midair ( rules = DIFFICULTIES.easy )
{
    const world = flight ( rules );
    Object.assign ( world.ship, { x: 80, y: 40, vx: 0, vy: FALL_SPEED } );
    return world;
}

function incomingRock ( world, size, side = -1, speed = LATERAL_SPEED )
{
    const shape = landerShape ( 0 );
    return {
        x: world.ship.x + side * ( shape.maxX + size + .001 ),
        y: world.ship.y + shape.maxY - .1 + side * .16 * size,
        vx: -side * speed, vy: FALL_SPEED, size, angle: side < 0 ? 0 : Math.PI, spin: 0
    };
}

//-------------------------------------------------------------------------------------------------

function recordStrike ( size, speed )
{
    const world     = midair();
    const recording = createRecording();
    world.events.snapshot = force => recording.recordSnapshot ( world, force );
    const rock = spawnFallingRock ( world, incomingRock ( world, size, -1, speed ) );
    recording.recordSnapshot ( world );
    advanceWorld ( world, STEP );
    assert.equal ( recording.needles.pitch, 0 );
    close ( world.impactMomentum, rock.mass * speed );
    return { world, recording };
}

test ( 'Pitch oscillation scales with rock mass and closing speed even below the damage threshold', () =>
{
    function firstSwing ( size, speed )
    {
        const { world, recording } = recordStrike ( size, speed );
        advanceWorld ( world, 7 * STEP );
        return recording.needles.pitch;
    }

    const reference = firstSwing ( .2, 1 );
    assert.ok ( reference > 0 );
    close ( firstSwing ( .4, 1 ), 8 * reference );
    close ( firstSwing ( .2, 2 ), 2 * reference );
    close ( firstSwing ( .2, .2 ), .2 * reference );
} );

test ( 'Pitch stays bounded, reverses, damps to zero and survives pause and replay seeks', () =>
{
    const { world, recording } = recordStrike ( .81, 8 );
    recording.recordSnapshot ( world, true );
    const samples = [];
    for ( let tick = 0; tick <= 240; tick++ )
    {
        if ( tick === 7 )
        {
            const before = recording.needles.pitch;
            world.mode = 'paused';
            advanceWorld ( world, 1 );
            assert.equal ( recording.needles.pitch, before );
            world.mode = 'flight';
        }
        samples.push ( recording.needles.pitch );
        assert.ok ( Math.abs ( recording.needles.pitch ) <= 20 * Math.PI / 180 );
        advanceWorld ( world, STEP );
    }
    assert.ok ( samples [ 7 ] > 10 * Math.PI / 180 );
    assert.ok ( samples [ 22 ] < 0 );
    close ( samples [ 37 ] / samples [ 7 ], Math.exp ( -4.6 / 4 ) );
    assert.equal ( samples [ 240 ], 0 );

    const replay = recording.finish ( world, {} );
    const pitch  = tick => sampleReplayAt ( replay, ( tick + 1 ) * STEP ).needles.pitch;
    close ( pitch ( 8 ), samples [ 8 ] );
    close ( pitch ( -.5 ), 0 );
    close ( pitch ( 20 ), samples [ 20 ] );
    close ( pitch ( 6 ), ( samples [ 4 ] + samples [ 8 ] ) / 2 );
    close ( pitch ( 8 ), samples [ 8 ] );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Rock damage multiplies continuous size and closing speed factors on every difficulty', () =>
{
    for ( const rules of Object.values ( DIFFICULTIES ) )
    {
        for ( const [ size, sizeFactor ] of [
            [ .1, 0 ], [ .14, 0 ], [ .207, .1 ], [ .3075, .25 ], [ .475, .5 ],
            [ .6425, .75 ], [ .743, .9 ], [ .81, 1 ], [ .95, 1 ]
        ] )
        {
            for ( const [ speed, speedFactor ] of [
                [ .15, 0 ], [ .32, 0 ], [ 1.49, .25 ], [ 2.66, .5 ], [ 3.83, .75 ], [ 5, 1 ], [ 7, 1 ]
            ] )
            {
                const world = midair ( rules );
                spawnFallingRock ( world, incomingRock ( world, size, -1, speed ) );
                advanceWorld ( world, STEP );
                assert.ok ( world.ship.vx > 0, `Expected recoil at ${ speed } m/s and ${ size } m radius` );
                close ( world.ship.structure, 100 - sizeFactor * speedFactor );
                assert.equal ( world.mode, 'flight' );
            }
        }
    }
} );

test ( 'Rotation contributes to closing speed while sliding can cause sparks without extra damage', () =>
{
    const world = midair();
    const size  = .475;
    const spin  = 4;
    const speed = 1;
    // Both bodies rotate to the upright test geometry on the impact tick.
    // The foot moves left with the roll, and the rock tip moves left with spin.

    world.ship.omega = 1;
    world.ship.a     = -STEP;
    const rock = spawnFallingRock ( world, { ...incomingRock ( world, size, -1, speed ), spin, angle: -spin * STEP } );
    advanceWorld ( world, STEP );
    const approach = speed + 2.6 - spin * .16 * size;
    close ( world.impactMomentum, rock.mass * approach );
    close ( world.ship.structure, 100 - .5 * ( approach - .32 ) / ( 5 - .32 ) );
    assert.ok ( world.particles.some ( particle => particle.rockImpactSpark ) );
} );

test ( 'Different rocks striking both feet in the same tick each damage the lander', () =>
{
    const world = midair();
    spawnFallingRock ( world, incomingRock ( world, .3075, -1, 5 ) );
    spawnFallingRock ( world, incomingRock ( world, .475, 1, 5 ) );
    advanceWorld ( world, STEP );
    close ( world.ship.structure, 99.25 );
} );

test ( 'A rock born inside the foot causes no damage while it overlaps', () =>
{
    const world  = midair();
    const origin = incomingRock ( world, .4 );
    const rock   = spawnFallingRock ( world, { ...origin, x: origin.x + .02 } );
    assert.ok ( rock.awaitingLanderClearance );
    advanceWorld ( world, STEP );
    assert.ok ( rockLanderContact ( world, rock ) );
    assert.equal ( world.impactMomentum, 0 );
    assert.equal ( world.ship.structure, 100 );
} );

test ( 'Contact pressure costs one hit until the rock clears the hull and strikes again', () =>
{
    const world = midair();
    const rock  = spawnFallingRock ( world, incomingRock ( world, .4 ) );
    const cost  = 26 / 67 * ( LATERAL_SPEED - .32 ) / ( 5 - .32 );
    const press = () =>
    {
        // Reapply closing pressure for longer than the sound cooldown. Keep
        // the gap within the contact tolerance between consecutive impulses.

        Object.assign ( world.ship, { vx: 0, vy: FALL_SPEED, a: 0, omega: 0 } );
        Object.assign ( rock, incomingRock ( world, .4 ) );
        advanceWorld ( world, STEP );
        assert.ok ( rock.vx < 0 && rockLanderContact ( world, rock, .015 ) );
    };
    for ( let i = 0; i < 24; i++ )
    {
        press();
        close ( world.impactMomentum, i === 0 ? rock.mass * LATERAL_SPEED : 0 );
        close ( world.ship.structure, 100 - cost );
    }
    rock.x -= .1;
    advanceWorld ( world, STEP );
    assert.equal ( rockLanderContact ( world, rock, .015 ), null );
    press();
    close ( world.impactMomentum, rock.mass * LATERAL_SPEED );
    close ( world.ship.structure, 100 - 2 * cost );
} );

test ( 'A free rock can destroy the lander by exhausting the last structure points', () =>
{
    for ( const [ size, structure ] of [ [ .81, 1 ], [ .81, .2 ], [ .475, .5 ] ] )
    {
        const world = midair();
        const rock  = spawnFallingRock ( world, incomingRock ( world, size, -1, 5 ) );
        world.ship.structure = structure;
        advanceWorld ( world, STEP );
        assert.equal ( world.ship.structure, 0 );
        assertExplosion ( { world, rock } );
    }
} );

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
        // The corner hits the sloping edge between the second and third vertices.
        const approach = speed * 1.06 / Math.hypot ( 1.06, .45 );
        close ( strike.world.ship.structure, 100 - 26 / 67 * ( approach - .32 ) / ( 5 - .32 ) );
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

test ( 'Ground and hull dust share a medium grey colour and retain distinct lifetimes', () =>
{
    const limits = [ [ 0, 8, 4, .38 * .48 ], [ 1 - Number.EPSILON, 16, 8, .94 * .48 ] ];
    for ( const [ sample, groundLifetime, hullLifetime, sparkLifetime ] of limits )
    {
        const world  = midair();
        world.random = () => sample;
        spawnFallingRock ( world, incomingRock ( world, .4, -1, 5 ) );
        spawnFallingRock ( world, { x: 48, y: groundAt ( world.terrain, 48 ) - .25, size: .25, vx: 0, vy: 5, angle: 0, spin: 0 } );
        advanceWorld ( world, STEP );
        close ( world.particles.find ( particle => particle.rockGroundDust ).max, groundLifetime );
        close ( world.particles.find ( particle => particle.rockImpactDust ).max, hullLifetime );
        close ( world.particles.find ( particle => particle.rockImpactSpark ).max, sparkLifetime );
        const dust = world.particles.filter ( particle => particle.rockGroundDust || particle.rockImpactDust );
        assert.ok ( dust.every ( puff => puff.color === '#808080' ) );
    }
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
    const dust            = world.particles.filter ( particle => particle.rockImpactDust );
    const sparks          = world.particles.filter ( particle => particle.kind === 'spark' );
    assert.ok ( dust.length && dust.every ( puff => puff.max >= 4 && puff.max <= 8 ) );
    assert.ok ( sparks.every ( spark => spark.max >= .38 * .48 && spark.max <= .94 * .48 ) );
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
        const approach = 2.8 + GRAVITY * STEP;
        close ( world.ship.structure, 100 - 31 / 67 * ( approach - .32 ) / ( 5 - .32 ) );
        assert.ok ( world.ship.vy < 2.8 );
    }
} );
