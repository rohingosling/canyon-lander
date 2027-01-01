//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Rigid breakup, chip and explosion dynamics after a destructive impact.
//-------------------------------------------------------------------------------------------------

import { GRAVITY, STEP, WORLD_TOP, WORLD_WIDTH } from '../game/constants.js';
import { wreckageParts } from '../game/lander.js';
import { clamp, lerp, normalizeAngle } from '../game/math.js';
import { WRECKAGE_QUIET_SPEED } from './contacts.js';
import { debrisSupport, registerDebris, trackChipImpacts } from './debris-contacts.js';
import { debrisShape } from './debris-shape.js';
import { contactDustLifetime, isNaturalSurface } from './effects.js';
import { formationContact } from './formation.js';
import { plumeParticleOrigin, unobstructed } from './plume.js';
import {
    ROCK_CONTACT_SLOP, bounceRockOffTerrain, rockCliffContact, rockGroundContact, rockSteps, spawnFallingRock, wakeRock
} from './rocks.js';
import { shelfContact, surfaceContact } from './surface.js';
import { wallAt, wallSegmentIndex } from './terrain.js';

// Each major spacecraft component has its own planar rigid-body state.
// It inherits the lander's linear and rotational momentum, then receives
// an outward breakup impulse. The actual lander model supplies its shape.

//-------------------------------------------------------------------------------------------------
function breakLander ( world )
{
    const { ship } = world;

    const c = Math.cos ( ship.a );
    const s = Math.sin ( ship.a );
    world.wreckage = [];
    for ( const [ i, part ] of wreckageParts.entries() )
    {
        const [ ox, oy, oz ] = part.origin;
        const rx    = ox * c - oy * s;
        const ry    = ox * s + oy * c;
        const t     = Math.atan2 ( ry, rx ) + ( world.random() - .5 ) * .65;
        const speed = ( part.name === "thruster" ? 3.5 : 2.4 ) + world.random() * 3;
        const fragment = {
            part: i,
            x: ship.x + rx,
            y: ship.y + ry,
            z: oz,
            vx: ship.vx - ship.omega * ry + Math.cos ( t ) * speed,
            vy: ship.vy + ship.omega * rx + Math.sin ( t ) * speed,
            angle: ship.a,
            omega: ship.omega + ( world.random() - .5 ) * 5,
            still: 0,
            asleep: false,
            lost: false
        };
        registerDebris ( world, fragment );
        world.wreckage.push ( fragment );
    }
}

//-------------------------------------------------------------------------------------------------
function wreckageContact ( world, fragment, slop = 0 )
{
    const { terrain } = world;

    let best = null;

    function check ( rx, ry, nx, ny, depth, side, x, y )
    {
        if ( depth < -slop )
        {
            return;
        }
        if ( !best || depth > best.depth )
        {
            best = {
                rx,
                ry,
                nx,
                ny,
                depth,
                side,
                x,
                y
            };
        }
    }

    function consider ( vertex )
    {
        const { x, y } = vertex;

        const rx = x - fragment.x;
        const ry = y - fragment.y;
        if ( y >= -slop )
        {
            for ( const side of [ "l", "r" ] )
            {
                const wall  = wallAt ( terrain, y, side );
                const depth = -( x - wall.x ) * wall.nx;
                if ( depth < -slop )
                {
                    continue;
                }
                // Top rim is solid ground outside the canyon mouth.
                const lip = terrain.points [ 0 ];
                if ( y < depth && ( side === "l" ? x < lip.l : x > lip.r ) )
                {
                    check ( rx, ry, 0, -1, y, "rim", x, 0 );
                }
                else
                {
                    check ( rx, ry, wall.nx, wall.ny, depth, side, wall.x, clamp ( y, 0, terrain.depth ) );
                }
            }
        }
    }
    const shape    = debrisShape ( fragment );
    const vertices = shape.outline;
    const ground   = formationContact ( terrain, vertices, slop, shape ) ||
        surfaceContact ( terrain, vertices, slop, shape ) || shelfContact ( terrain, vertices, slop, shape.maxY );
    if ( ground )
    {
        const { x, y, nx, ny, depth, side } = ground;
        const rx = x - nx * depth - fragment.x;
        const ry = y - ny * depth - fragment.y;
        check ( rx, ry, nx, ny, depth, side, x, y );
        if ( side === "l" || side === "r" )
        {
            return best;
        }
    }
    // Check the hull's edges at each sharp wall breakpoint as well as the
    // vertices themselves. Narrow ledges can contact the side of a fragment.
    for ( let i = 0; i < vertices.length; i++ )
    {
        const a = vertices [ i ];
        const b = vertices [ ( i + 1 ) % vertices.length ];
        consider ( a );
        const minY = Math.min ( a.y, b.y );
        const maxY = Math.max ( a.y, b.y );
        if ( maxY - minY < 1e-8 )
        {
            continue;
        }
        const sections = terrain.points;
        const first    = minY < 0 ? 0 : wallSegmentIndex ( terrain, minY ) + 1;
        for ( let j = first; j < sections.length && sections [ j ].y < Math.min ( maxY, terrain.depth ); j++ )
        {
            const y = sections [ j ].y;
            if ( y <= minY + 1e-7 )
            {
                continue;
            }
            consider (
            {
                x: lerp ( a.x, b.x, ( y - a.y ) / ( b.y - a.y ) ),
                y
            } );
        }
    }
    return best;
}

// Each fragment and chip has its own contact sound. Only impacts on the
// crew cabin can shake the instruments after breakup.

//-------------------------------------------------------------------------------------------------
function emitWreckageContact ( world, fragment, contact, approach, chip )
{
    if ( chip )
    {
        // Use the incoming speed of the actual contact point, including spin,
        // just as the major-fragment contact solver already does.
        const rx   = ( contact.rockX ?? contact.x ) - fragment.x;
        const ry   = ( contact.rockY ?? contact.y ) - fragment.y;
        const spin = fragment.spin || 0;
        approach   = -( ( fragment.vx - spin * ry ) * contact.nx + ( fragment.vy + spin * rx ) * contact.ny );
    }
    if ( !( approach > .035 ) )
    {
        return;
    }
    const key         = "audio_" + contact.side;
    const clock       = fragment.fxClock ?? 0;
    const lastContact = fragment [ key ];
    const quiet       = approach < WRECKAGE_QUIET_SPEED;
    // Suppress repeated contact-solver chatter from this single piece and
    // surface. Independent pieces (and genuine later bounces) never block
    // each other. Sound and instrument motion can respond before the next dust spray.
    if ( lastContact !== undefined && ( clock - lastContact < .065 || ( quiet && clock - lastContact < .18 ) ) )
    {
        return;
    }
    fragment [ key ] = clock;

    // Canyon and platform impacts shake the cabin instruments alike.
    // Quiet settling taps can still be heard without restarting the swing.

    const part = chip ? null : wreckageParts [ fragment.part ];
    if ( !quiet && part?.name === "crew cabin" )
    {
        world.impactMomentum += part.mass * approach;
    }

    // Normal incoming speed in m/s mapped smoothly into [0,1]; higher
    // velocities always increase the level, with bounded mixing headroom.
    world.events.sound ( part?.name === "landing leg" ? "wreckageFoot" : "wreckage", 1 - Math.exp ( -approach / 3.5 ) );
}

//-------------------------------------------------------------------------------------------------
function wreckageImpactEffects ( world, fragment, contact, approach, chip = false )
{
    const { terrain } = world;

    emitWreckageContact ( world, fragment, contact, approach, chip );
    // First contact with a surface gets a puff even if gentle. Subsequent
    // contacts need a genuine rebound/impact, never a resting solver jitter.
    const key         = "fx_" + contact.side;
    const clock       = fragment.fxClock ?? 0;
    const lastContact = fragment [ key ];
    if ( approach <= .025 || lastContact !== undefined && ( clock - lastContact < .24 || approach < .36 ) )
    {
        return;
    }
    fragment [ key ] = clock;
    const radius     = chip ? fragment.size : wreckageParts [ fragment.part ].radius;
    const wall       = contact.side === "l" || contact.side === "r";
    const strength   = clamp ( .25 + approach * .23 + radius * .38, .30, 2.6 );
    const tx         = -contact.ny;
    const ty         = contact.nx;
    const count      = chip ? 3 + Math.floor ( strength ) : 5 + Math.floor ( strength * 3 );
    // Give each impact on rock one distinct cloud at the first clear point.
    // The other grains fan out around it. Reuse the existing samples so the
    // dust has no effect on the rocks dislodged by this or later impacts.
    let wreckageCloud = isNaturalSurface ( contact );
    for ( let j = 0; j < count; j++ )
    {
        const origin = plumeParticleOrigin ( terrain, contact, .035, ( world.random() - .5 ) * Math.min ( .32, radius * .5 ) );
        if ( !origin )
        {
            continue;
        }
        let away   = .35 + world.random() * ( .9 + strength * .55 );
        let along  = ( world.random() - .5 ) * ( 1.6 + strength * 1.2 );
        const life = contactDustLifetime ( world );
        let size   = .65 + world.random() * 1.25 + strength * .25;
        if ( wreckageCloud )
        {
            // Lift the cloud away from the face. Small metal chips disturb less soil.
            away   = Math.max ( away, .75 + strength * .5 );
            along *= .5;
            size  += ( chip ? .65 : 1.5 ) * ( 1 + strength );
        }
        world.particles.push (
        {
            kind: "dust",
            wreckageDust: true,
            wreckageCloud,
            impactSide: contact.side,
            piece: chip ? -1 : fragment.part,
            ...origin,
            vx: contact.nx * away + tx * along,
            vy: contact.ny * away + ty * along,
            life,
            max: life,
            gravity: .8,
            size,
            color: j % 3 === 0 ? "#c3cbd3" : "#939daa"
        } );
        wreckageCloud = false;
    }
    if ( !wall )
    {
        return;
    }
    // Every wall impact releases at least one rock, with larger and faster
    // pieces producing more. All use the persistent rockfall physics.
    const rockCount = chip ? 1 : Math.min ( 5, 1 + Math.floor ( strength + radius * .65 ) );
    for ( let j = 0; j < rockCount; j++ )
    {
        const size   = ( chip ? .10 : .14 ) + world.random() * ( .19 + Math.min ( .22, radius * .14 ) + strength * .03 );
        const origin = plumeParticleOrigin ( terrain, contact, size, ( world.random() - .5 ) * .38 );
        if ( !origin )
        {
            continue;
        }
        const away  = .65 + world.random() * ( 1.2 + strength * .55 );
        const along = ( world.random() - .5 ) * ( 1.4 + strength );
        spawnFallingRock ( world,
        {
            wreckageRock: true,
            piece: chip ? -1 : fragment.part,
            ...origin,
            vx: contact.nx * away + tx * along,
            vy: contact.ny * away + ty * along + .45 + world.random() * 1.5,
            size,
            angle: world.random() * 6.28,
            spin: ( world.random() - .5 ) * 9,
            color: terrain.palette [ j % 2 ? 2 : 3 ]
        } );
    }
}

//-------------------------------------------------------------------------------------------------
function resolveWreckageContact ( world, fragment, contact )
{
    const I = wreckageParts [ fragment.part ].inertia;
    const { rx, ry, nx, ny, depth } = contact;

    const vx = fragment.vx - fragment.omega * ry;
    const vy = fragment.vy + fragment.omega * rx;
    const vn = vx * nx + vy * ny;
    if ( vn < 0 )
    {
        wreckageImpactEffects ( world, fragment, contact, -vn );
        const rn          = rx * ny - ry * nx;
        const restitution = vn < -.8 ? .24 : 0;
        const j           = -( 1 + restitution ) * vn / ( 1 + rn * rn / I );
        fragment.vx += j * nx;
        fragment.vy += j * ny;
        fragment.omega += j * rn / I;
        const tx = -ny;
        const ty = nx;
        const rt = rx * ty - ry * tx;
        const vt = ( fragment.vx - fragment.omega * ry ) * tx + ( fragment.vy + fragment.omega * rx ) * ty;
        const jt = clamp ( -vt / ( 1 + rt * rt / I ), -.62 * j, .62 * j );
        fragment.vx += jt * tx;
        fragment.vy += jt * ty;
        fragment.omega += jt * rt / I;
    }
    if ( depth > 0 )
    {
        fragment.x += nx * ( depth + .0005 );
        fragment.y += ny * ( depth + .0005 );
    }
}

//-------------------------------------------------------------------------------------------------
function resolveWreckageSurfaces ( world, fragment )
{
    for ( let iteration = 0; iteration < 6; iteration++ )
    {
        const hit = wreckageContact ( world, fragment );
        if ( !hit )
        {
            break;
        }
        resolveWreckageContact ( world, fragment, hit );
    }
}

//-------------------------------------------------------------------------------------------------
// A light nozzle pinned under the cabin alternates between ground and cabin
// impulses. Check its supported pose as well as instantaneous velocity, so
// millimetre-scale rocking cannot keep the replay waiting indefinitely.

const supportedPoses = new WeakMap();

function stablePose ( fragment )
{
    const pose = supportedPoses.get ( fragment );
    if ( !pose || Math.hypot ( fragment.x - pose.x, fragment.y - pose.y ) > .01 ||
         Math.abs ( normalizeAngle ( fragment.angle - pose.angle ) ) > .025 )
    {
        const { x, y, angle, fxClock } = fragment;
        supportedPoses.set ( fragment, { x, y, angle, fxClock } );
        return false;
    }
    return fragment.fxClock - pose.fxClock >= .6;
}

//-------------------------------------------------------------------------------------------------
function updateWreckage ( world, dt )
{
    const steps   = Math.max ( 1, Math.ceil ( dt / STEP ) );
    const substep = dt / steps;
    for ( let i = 0; i < steps; i++ )
    {
        for ( const fragment of world.wreckage )
        {
            const support = debrisSupport ( fragment );
            if ( fragment.asleep || fragment.lost )
            {
                continue;
            }
            fragment.fxClock = ( fragment.fxClock ?? 0 ) + substep;
            fragment.vy += GRAVITY * substep;
            fragment.x += fragment.vx * substep;
            fragment.y += fragment.vy * substep;
            fragment.angle = normalizeAngle ( fragment.angle + fragment.omega * substep );
            resolveWreckageSurfaces ( world, fragment );
            const contact = wreckageContact ( world, fragment, .015 ) ?? support;
            if ( contact )
            {
                // Contact damping represents the deformation and friction of bent
                // metal, not atmospheric drag; in free fall there is only gravity.
                fragment.omega *= Math.exp ( -2.8 * substep );
                if ( contact.ny < -.5 )
                {
                    fragment.vx *= Math.exp ( -.8 * substep );
                }
                // A short nozzle can rock back and forth on adjacent corners while barely
                // moving at the rim. Allow up to 8 cm/s of rim motion for these small pieces.

                const radius    = wreckageParts [ fragment.part ].radius;
                const quietSpin = Math.abs ( fragment.omega ) < Math.max ( .18, .08 / radius );
                if ( Math.abs ( fragment.vx ) < .13 && Math.abs ( fragment.vy ) < .15 && quietSpin )
                {
                    fragment.still += substep;
                }
                else
                {
                    fragment.still = 0;
                }
                if ( fragment.still >= .32 || stablePose ( fragment ) )
                {
                    supportedPoses.delete ( fragment );
                    fragment.vx     = fragment.vy = fragment.omega = 0;
                    fragment.asleep = true;
                }
            }
            else
            {
                supportedPoses.delete ( fragment );
                fragment.still = 0;
            }
            // Ejected fragments that have left the playable world cannot be seen
            // or hold up the result screen.
            if ( fragment.x < -7 || fragment.x > WORLD_WIDTH + 7 || fragment.y < WORLD_TOP - 35 )
            {
                fragment.lost = true;
            }
        }
    }
}

//-------------------------------------------------------------------------------------------------
// Model the ejecta as a single radial impulse on the exposed cross section of each
// loose rock. The shell fades over 12 m. Limit the velocity change of tiny stones.

const BLAST_RADIUS           = 12;    // m
const BLAST_IMPULSE_PER_AREA = 12000; // N s/m²
const BLAST_SPEED_LIMIT      = 14;    // m/s

function scatterRocks ( world, x, y )
{
    for ( const rock of world.particles )
    {
        if ( rock.kind !== "rock" )
        {
            continue;
        }
        const dx       = rock.x - x;
        const dy       = rock.y - y;
        const distance = Math.hypot ( dx, dy );
        if ( distance >= BLAST_RADIUS || !unobstructed ( world.terrain, x, y, rock.x, rock.y ) )
        {
            continue;
        }

        // A coincident centre launches straight up. Reflect the incoming component
        // off a supporting face so the blast lifts gravel clear of the surface.

        let directionX = distance ? dx / distance : 0;
        let directionY = distance ? dy / distance : -1;
        const contact  = rockGroundContact ( world, rock, ROCK_CONTACT_SLOP ) ??
                         rockCliffContact ( world, rock, ROCK_CONTACT_SLOP );
        if ( contact )
        {
            const { nx, ny } = contact;
            const inward     = Math.max ( 0, -( directionX * nx + directionY * ny ) );
            directionX += 2 * inward * nx;
            directionY += 2 * inward * ny;
        }
        const area    = Math.PI * rock.size ** 2;
        const impulse = BLAST_IMPULSE_PER_AREA * area * ( 1 - distance / BLAST_RADIUS );
        const speed   = Math.min ( BLAST_SPEED_LIMIT, impulse / rock.mass );
        rock.vx += directionX * speed;
        rock.vy += directionY * speed;
        wakeRock ( rock );
    }
}

//-------------------------------------------------------------------------------------------------
function createExplosion ( world, x, y, vx, vy )
{
    scatterRocks ( world, x, y );
    world.blasts.push (
    {
        x,
        y,
        age: 0
    } );
    const driftX = vx * .18;
    const driftY = vy * .18;
    // High-energy incandescent fragments, tumbling metal and expanding hot dust.
    for ( let i = 0; i < 87; i++ )
    {
        const direction = world.random() * Math.PI * 2;
        const speed     = 5 + world.random() * 23;
        const life      = .25 + world.random() * 1.05;
        const kind      = i < 55 ? "spark" : "metal";
        world.particles.push (
        {
            kind,
            x,
            y,
            vx: Math.cos ( direction ) * speed + driftX,
            vy: Math.sin ( direction ) * speed + driftY,
            life,
            max: life,
            gravity: kind === "metal" ? 1 : .45,
            size: kind === "metal" ? .14 + world.random() * .34 : .5 + world.random() * .8,
            angle: world.random() * 6.28,
            spin: ( world.random() - .5 ) * 13,
            color: i % 3 === 0 ? "#fff2b9" : i % 3 === 1 ? "#ffac62" : "#cf7854"
        } );
    }
    for ( let i = 0; i < 22; i++ )
    {
        const direction = world.random() * 6.28;
        const speed     = 2 + world.random() * 10;
        const life      = .55 + world.random() * 1.25;
        world.particles.push (
        {
            kind: "dust",
            x,
            y,
            vx: Math.cos ( direction ) * speed + driftX,
            vy: Math.sin ( direction ) * speed + driftY,
            life,
            max: life,
            gravity: .35,
            size: 2 + world.random() * 3,
            color: i % 2 ? "#ef8a4e" : "#b45b45"
        } );
    }
}

//-------------------------------------------------------------------------------------------------
function updateMetalChip ( world, chip, dt, checkChip = trackChipImpacts ( world ) )
{
    const steps   = rockSteps ( chip, dt );
    const substep = dt / steps;
    if ( !chip.fxClock && chip.life > 0 )
    {
        checkChip?. ( chip, 0 );
    }
    for ( let i = 0; i < steps && chip.life > 0; i++ )
    {
        chip.fxClock = ( chip.fxClock ?? 0 ) + substep;
        chip.x += chip.vx * substep;
        chip.y += chip.vy * substep;
        chip.vy += GRAVITY * ( chip.gravity ?? 1 ) * substep;
        chip.angle = normalizeAngle ( chip.angle + ( chip.spin || 0 ) * substep );
        chip.life -= substep;
        for ( let j = 0; j < 5; j++ )
        {
            const ground = rockGroundContact ( world, chip );
            if ( ground && ground.depth >= 0 )
            {
                // Apply the original floor damping and rebound in the local
                // tangent and normal directions, including vertical pad ends.

                const { nx, ny, depth } = ground;
                const approach          = -( chip.vx * nx + chip.vy * ny );
                chip.x += nx * ( depth + .0007 );
                chip.y += ny * ( depth + .0007 );
                if ( approach > 0 )
                {
                    wreckageImpactEffects ( world, chip, ground, approach, true );
                    const tangent = ( -chip.vx * ny + chip.vy * nx ) * .65;
                    const rebound = approach * .26;
                    chip.vx       = nx * rebound - ny * tangent;
                    chip.vy       = ny * rebound + nx * tangent;
                    if ( rebound < .6 )
                    {
                        chip.life = Math.min ( chip.life, .45 );
                    }
                }
            }
            const wall = rockCliffContact ( world, chip );
            if ( !wall || wall.depth <= 0 )
            {
                break;
            }
            wreckageImpactEffects ( world, chip, wall, -( chip.vx * wall.nx + chip.vy * wall.ny ), true );
            bounceRockOffTerrain ( chip, wall );
        }
        if ( chip.life > 0 )
        {
            checkChip?. ( chip, ( i + 1 ) / steps );
        }
    }
}

export { breakLander, createExplosion, resolveWreckageSurfaces, updateMetalChip, updateWreckage };
