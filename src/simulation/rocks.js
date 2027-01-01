//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Rock shapes, adaptive substeps, terrain response and momentum exchange with the lander.
//-------------------------------------------------------------------------------------------------

import { DUST_LIMIT, GRAVITY, STEP, WORLD_WIDTH } from '../game/constants.js';
import { landerShape, pointInLanderShape } from '../game/lander.js';
import { clamp, lerp, normalizeAngle, seeded } from '../game/math.js';
import {
    LANDER_MASS, LANDER_ROLL_INERTIA, ROCK_BOUNCE_SPEED, ROCK_DENSITY, ROCK_FRICTION,
    WALL_REST_ROLL, WALL_REST_SPEED, contactVelocity, damageStructure, flightActive, rockRestitution
} from './contacts.js';
import { debrisSupport, registerDebris, wakeRock } from './debris-contacts.js';
import { ROCK_BOUND_RADIUS, ROCK_OUTLINE, debrisShape as rockShape } from './debris-shape.js';
import { convexContact, formationContact, formationShapes } from './formation.js';
import { plumeParticleOrigin } from './plume.js';
import { SHELF_DEPTH, shelfContact, surfaceContact } from './surface.js';
import { wallSegmentIndex, walls } from './terrain.js';

const ROCK_DUST_COLOR = "#808080";

// Rocks are persistent rigid bodies with a rotating illustrated polygon
// and size-dependent nominal mass. They have no timer
// and cannot be discarded by the transient-particle budget.

//-------------------------------------------------------------------------------------------------
function spawnFallingRock ( world, data )
{
    // The nominal sphere sets mass and inertia in SI units. The five-sided
    // artwork still determines the actual contact points.
    const mass = ( 4 / 3 ) * Math.PI * ROCK_DENSITY * data.size ** 3;
    const rock = {
        ...data,
        mass,
        inertia: .4 * mass * data.size ** 2,
        kind: "rock",
        rockId: world.nextRockId++,
        life: 1,
        max: 1,
        gravity: 1,
        landerContact: false,
        resting: false,
        restTime: 0,
        restSurface: null
    };
    // Cliff impacts or exhaust may create debris inside the lander's hull.
    // An overlap at birth is NOT a physical impact. Ignore the spacecraft
    // until the entire rock has escaped, without disabling terrain physics.
    rock.awaitingLanderClearance = ( rockLanderContact ( world, rock )?.depth ?? 0 ) > 1e-7;
    registerDebris ( world, rock );
    world.particles.push ( rock );
    return rock;
}

//-------------------------------------------------------------------------------------------------
function rockDustLifetime ( sample )
{
    return lerp ( 6, 12, sample );
}

//-------------------------------------------------------------------------------------------------
function rockGroundPuff ( world, rock, contact, approach )
{
    const { nx, ny, side } = contact;
    const ground           = side === "slate" || side === "rim";
    const key              = ground ? "groundDustContact" : "cliffDustContact";
    const distinct         = rock [ key ] !== side;
    const gentle           = approach <= ROCK_BOUNCE_SPEED;
    if ( !distinct && gentle )
    {
        return;
    }
    rock [ key ] = side;

    // A gentle contact used to consume no random numbers. Give it its own
    // sample so the next physical rock still launches on the same trajectory.
    const random     = gentle ? seeded ( rock.rockId + Math.round ( world.recordClock / STEP ) ) : world.random;
    const count      = gentle ? 1 : 5 + Math.ceil ( rock.size * 15 );
    // Keep the usual spray below half capacity. From three quarters full
    // onwards, spend just one puff per impact, even within a single tick.
    const load       = world.dustCount / DUST_LIMIT;
    const fraction   = clamp ( ( .75 - load ) / .25, 0, 1 );
    const target     = distinct ? 1 + Math.round ( ( count - 1 ) * fraction ) : 0;
    let emitted      = 0;
    for ( let i = 0; i < count; i++ )
    {
        const life   = rockDustLifetime ( random() );
        const spread = ( random() - .5 ) * rock.size * 1.5;
        const origin = plumeParticleOrigin ( world.terrain, contact, 0, spread );
        // Sample fast hits even when thinning or suppressing the spray.
        // Later rock launches use the same random sequence.
        if ( !origin && ( emitted || i < count - 1 ) )
        {
            continue;
        }
        const drift = ( -ny * rock.vx + nx * rock.vy ) * .12;
        const along = origin ? ( random() - .5 ) * ( 2.4 + rock.size * 4 ) + drift : 0;
        const away  = origin ? .35 + random() * 1.6 : 1;
        const size  = origin ? .75 + random() * 1.5 + rock.size * .6 : 2;
        if ( emitted >= target )
        {
            continue;
        }
        // Always lift the first puff straight off the struck face, including
        // corners where every offset in the spray was obstructed.
        const leading  = emitted === 0;
        const compact  = leading && ( target === 1 || i === count - 1 );
        const speed    = compact ? 1.6 : .8;
        const position = leading ? plumeParticleOrigin ( world.terrain, contact, 0, 0 ) ??
            { x: contact.x + nx * .025, y: contact.y + ny * .025 } : origin;
        const puff =
        {
            kind: "dust",
            rockGroundDust: true,
            peakOpacity: ground ? .04 : .02,
            impactSide: leading ? side : undefined,
            ...position,
            vx: leading ? nx * speed : nx * away - ny * along,
            vy: leading ? ny * speed : ny * away + nx * along,
            life,
            max: life,
            gravity: .85,
            size: compact ? Math.max ( 2, size ) : size,
            color: ROCK_DUST_COLOR
        };
        if ( compact )
        {
            // Keep the small spray aligned with the face as gravity bends
            // its trajectory. All three puffs share a single particle slot.
            puff.spreadX = -ny;
            puff.spreadY = nx;
        }
        world.particles.push ( puff );
        emitted++;
        world.dustCount++;
    }
}

//-------------------------------------------------------------------------------------------------
// Use approach speed at the contact in m/s, including rotation. Skimming a surface
// does not chip the stone. Cosmetic shards carry no mass or secondary impulses.

const ROCK_SHARD_SPEED      = 3;
const ROCK_SPARK_SPEED      = 5;    // m/s relative speed at the hull, including rotation and sliding.
const ROCK_HULL_RESTITUTION = .65;
const ROCK_CONTACT_SLOP     = .001; // Covers the 0.7 mm terrain correction without bridging an air gap.

function rockTerrainImpactEffects ( world, rock, contact, approach )
{
    if ( approach <= 0 )
    {
        return;
    }
    const { side, nx, ny } = contact;
    if ( side !== "pad" && side !== "side" && side !== "service" )
    {
        rockGroundPuff ( world, rock, contact, approach );
    }
    if ( approach < ROCK_SHARD_SPEED )
    {
        return;
    }
    const strength = Math.min ( 12, approach * Math.sqrt ( rock.size / .3 ) );
    const count    = Math.min ( 10, 4 + Math.floor ( strength * .65 ) );
    for ( let i = 0; i < count; i++ )
    {
        const size   = clamp ( rock.size * ( .16 + world.random() * .23 ), .035, .15 );
        const spread = ( world.random() - .5 ) * rock.size * .45;
        const origin = plumeParticleOrigin ( world.terrain, contact, size, spread );
        if ( !origin )
        {
            continue;
        }
        const life   = .26 + world.random() * .34;
        const normal = .60 + world.random() * ( 1.6 + strength * .42 );
        const along  = ( world.random() - .5 ) * ( 3.6 + strength * .95 );
        world.particles.push (
        {
            kind: "rockShard",
            ...origin,
            vx: nx * normal - ny * along,
            vy: ny * normal + nx * along,
            size,
            life,
            max: life,
            gravity: 1,
            angle: world.random() * Math.PI * 2,
            spin: ( world.random() - .5 ) * 19,
            color: rock.color || "#92969b"
        } );
    }
}

// Intersect a rock's polygon with a horizontal line, retaining the actual
// boundary-edge normal into the rock for wall-corner contacts.

//-------------------------------------------------------------------------------------------------
function rockSliceAt ( shape, y )
{
    if ( y < shape.minY - 1e-9 || y > shape.maxY + 1e-9 )
    {
        return null;
    }
    let left      = null;
    let right     = null;
    const outline = shape.outline;
    for ( let i = 0; i < outline.length; i++ )
    {
        const a  = outline [ i ];
        const b  = outline [ ( i + 1 ) % outline.length ];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        if ( Math.abs ( dy ) < 1e-12 || y < Math.min ( a.y, b.y ) - 1e-9 || y > Math.max ( a.y, b.y ) + 1e-9 )
        {
            continue;
        }
        const t            = clamp ( ( y - a.y ) / dy, 0, 1 );
        const L            = Math.hypot ( dx, dy );
        const intersection = {
            x: a.x + dx * t,
            y,
            nx: -dy / L,
            ny: dx / L,
            a,
            b
        };
        if ( !left || intersection.x < left.x - 1e-9 || Math.abs ( intersection.x - left.x ) < 1e-9 && intersection.nx > left.nx )
        {
            left = intersection;
        }
        if ( !right || intersection.x > right.x + 1e-9 || Math.abs ( intersection.x - right.x ) < 1e-9 && intersection.nx < right.nx )
        {
            right = intersection;
        }
    }
    return left && right ?
    {
        l: left,
        r: right
    } : null;
}

//-------------------------------------------------------------------------------------------------
// The rock's lever arm ends at the body point before positional correction.

function rockSurfaceContact ( contact )
{
    return {
        ...contact,
        rockX: contact.x - contact.nx * contact.depth,
        rockY: contact.y - contact.ny * contact.depth
    };
}

//-------------------------------------------------------------------------------------------------
// Certify open cells lazily against the static canyon. Pad each cell by a metre
// on every side to contain the entire rotating rock, including its corners.
// Cells near a cliff or formation always go through the exact contact tests.

const CELL_SIZE    = 4;
const CELL_COLUMNS = Math.ceil ( WORLD_WIDTH / CELL_SIZE );
const cliffCells   = new WeakMap();

function clearOfCliffs ( terrain, rock )
{
    if ( rock.size * ROCK_BOUND_RADIUS >= 1 || rock.x < 0 || rock.x >= WORLD_WIDTH || rock.y < 0 || rock.y >= terrain.depth )
    {
        return false;
    }
    const formations = formationShapes ( terrain );
    let cache        = cliffCells.get ( terrain );
    if ( !cache || cache.formations !== formations || cache.points !== terrain.points )
    {
        cache =
        {
            formations, points: terrain.points,
            cells: new Int8Array ( CELL_COLUMNS * Math.ceil ( terrain.depth / CELL_SIZE ) )
        };
        cliffCells.set ( terrain, cache );
    }
    const column = Math.floor ( rock.x / CELL_SIZE );
    const row    = Math.floor ( rock.y / CELL_SIZE );
    const index  = row * CELL_COLUMNS + column;
    if ( !cache.cells [ index ] )
    {
        const left   = column * CELL_SIZE - 1;
        const right  = ( column + 1 ) * CELL_SIZE + 1;
        const top    = row * CELL_SIZE - 1 - SHELF_DEPTH;
        const bottom = ( row + 1 ) * CELL_SIZE + 1;
        const points = terrain.points;

        // Include both endpoints of every overlapping wall segment. The extra
        // shelf depth above the cell covers a body that has crossed a thin lip.

        const blocked = points.some ( ( point, i ) => i > 0 && point.y >= top && points [ i - 1 ].y <= bottom &&
            ( left <= Math.max ( points [ i - 1 ].l, point.l ) || right >= Math.min ( points [ i - 1 ].r, point.r ) ) ) ||
            formations.some ( shape => shape.maxY >= top && shape.minY <= bottom && shape.maxX >= left && shape.minX <= right );
        cache.cells [ index ] = blocked ? -1 : 1;
    }
    return cache.cells [ index ] === 1;
}

// The canyon's visible clipping path and physics share terrain.points.
// For the polygon against a piecewise-linear wall, horizontal overlap is
// linear between rock vertices and wall knots. Check both sets, including
// a protruding knot entering an edge with no rock vertex inside terrain.

//-------------------------------------------------------------------------------------------------
function rockCliffContact ( world, rock, slop = 0, shape = rockShape ( rock ) )
{
    const { terrain } = world;

    if ( !slop && clearOfCliffs ( terrain, rock ) )
    {
        return null;
    }
    const formation = formationContact ( terrain, shape.outline, slop, shape );
    if ( formation )
    {
        return rockSurfaceContact ( formation );
    }
    const sections = terrain.points;
    const low      = Math.max ( 0, shape.minY );
    const high     = Math.min ( terrain.depth, shape.maxY );
    if ( low > high + 1e-9 )
    {
        return null;
    }
    const shelf = shelfContact ( terrain, shape.outline, slop, shape.maxY );
    if ( shelf )
    {
        return rockSurfaceContact ( shelf );
    }
    const first = wallSegmentIndex ( terrain, low );
    const last  = high < sections [ first + 1 ].y ? first : wallSegmentIndex ( terrain, high );

    // The walls are linear between knots. Most free-falling rocks fit entirely
    // inside the narrowest span of one segment and need no interpolation.

    if ( !slop && first === last && shape.minX > Math.max ( sections [ first ].l, sections [ first + 1 ].l ) &&
         shape.maxX < Math.min ( sections [ first ].r, sections [ first + 1 ].r ) )
    {
        return null;
    }
    const topWalls    = walls ( terrain, low, first );
    const bottomWalls = walls ( terrain, high, last );
    let left          = Math.max ( topWalls.l, bottomWalls.l );
    let right         = Math.min ( topWalls.r, bottomWalls.r );
    let margin        = slop;
    for ( let i = first; i <= last; i++ )
    {
        const a  = sections [ i ];
        const b  = sections [ i + 1 ];
        const dy = b.y - a.y;
        if ( i > first )
        {
            left  = Math.max ( left, a.l );
            right = Math.min ( right, a.r );
        }
        if ( slop )
        {
            margin = Math.max ( margin, slop * Math.hypot ( 1, ( b.l - a.l ) / dy ), slop * Math.hypot ( 1, ( b.r - a.r ) / dy ) );
        }
    }
    if ( shape.minX > left + margin && shape.maxX < right - margin )
    {
        return null;
    }
    let best = null;

    function consider ( hit )
    {
        if ( hit.depth < -slop - 1e-9 )
        {
            return;
        }
        if ( !best || hit.depth > best.depth + 1e-9 )
        {
            best = hit;
        }
    }
    // Rock vertex entering the actual wall segment.
    for ( const vertex of shape.outline )
    {
        if ( vertex.y < 0 || vertex.y > terrain.depth )
        {
            continue;
        }
        const i  = wallSegmentIndex ( terrain, vertex.y );
        const a  = sections [ i ];
        const b  = sections [ i + 1 ];
        const dy = b.y - a.y;
        for ( const side of [ "l", "r" ] )
        {
            const dx        = b [ side ] - a [ side ];
            const L2        = dx * dx + dy * dy;
            const L         = Math.sqrt ( L2 );
            const signValue = side === "l" ? 1 : -1;
            const nx        = signValue * dy / L;
            const ny        = -signValue * dx / L;
            const depth     = -( ( vertex.x - a [ side ] ) * nx + ( vertex.y - a.y ) * ny );
            if ( depth < -slop - 1e-9 )
            {
                continue;
            }
            const t = clamp ( ( ( vertex.x - a [ side ] ) * dx + ( vertex.y - a.y ) * dy ) / L2, 0, 1 );
            consider (
            {
                nx,
                ny,
                depth,
                side,
                x: a [ side ] + dx * t,
                y: a.y + dy * t,
                rockX: vertex.x,
                rockY: vertex.y
            } );
        }
    }
    // A cliff corner entering the middle of a rotating rock edge. Use the
    // normal of that edge, not an extended line from the neighboring cliff.
    for ( let i = first; i <= last + 1 && i < sections.length; i++ )
    {
        const corner = sections [ i ];
        if ( corner.y < low - 1e-9 || corner.y > high + 1e-9 )
        {
            continue;
        }
        const slice = rockSliceAt ( shape, corner.y );
        if ( !slice )
        {
            continue;
        }
        for ( const side of [ "l", "r" ] )
        {
            const edge      = slice [ side ];
            const signValue = side === "l" ? 1 : -1;
            if ( edge.nx * signValue < 1e-8 )
            {
                continue;
            }
            const depth = ( corner [ side ] - edge.x ) * edge.nx;
            if ( depth < -slop - 1e-9 )
            {
                continue;
            }
            const dx = edge.b.x - edge.a.x;
            const dy = edge.b.y - edge.a.y;
            const t  = clamp ( ( ( corner [ side ] - edge.a.x ) * dx + ( corner.y - edge.a.y ) * dy ) / ( dx * dx + dy * dy ), 0, 1 );
            consider (
            {
                nx: edge.nx,
                ny: edge.ny,
                depth,
                side,
                x: corner [ side ],
                y: corner.y,
                rockX: edge.a.x + dx * t,
                rockY: edge.a.y + dy * t
            } );
        }
    }
    return best;
}

// Exact floor/rim contacts from the rotated silhouette, rather than a
// nominal radius. The horizontal top rim only exists outside the mouth.

//-------------------------------------------------------------------------------------------------
function rockGroundContact ( world, rock, slop = 0, shape = rockShape ( rock ) )
{
    const { terrain } = world;

    const outline = shape.outline;
    const ground  = shape.maxY < terrain.highest - slop ? null : surfaceContact ( terrain, outline, slop, shape );
    if ( ground )
    {
        return rockSurfaceContact ( ground );
    }
    if ( shape.minY > 1e-9 || shape.maxY < -slop - 1e-9 )
    {
        return null;
    }
    const slice = rockSliceAt ( shape, Math.min ( 0, shape.maxY ) );
    if ( !slice )
    {
        return null;
    }
    const lip = terrain.points [ 0 ];
    let best  = null;
    for ( const side of [ "l", "r" ] )
    {
        const sign = side === "l" ? -1 : 1;
        const x    = lip [ side ];
        if ( ( slice [ side ].x - x ) * sign < -1e-9 )
        {
            continue;
        }
        const candidates = outline.filter ( vertex => ( vertex.x - x ) * sign >= -1e-9 );
        for ( let i = 0; i < outline.length; i++ )
        {
            const a  = outline [ i ];
            const b  = outline [ ( i + 1 ) % outline.length ];
            const dx = b.x - a.x;
            if ( Math.abs ( dx ) > 1e-12 && x >= Math.min ( a.x, b.x ) && x <= Math.max ( a.x, b.x ) )
            {
                candidates.push (
                {
                    x,
                    y: lerp ( a.y, b.y, ( x - a.x ) / dx )
                } );
            }
        }
        for ( const vertex of candidates )
        {
            if ( vertex.y >= -slop - 1e-9 && ( !best || vertex.y > best.depth ) )
            {
                best = {
                    side: "rim",
                    x: vertex.x,
                    y: 0,
                    nx: 0,
                    ny: -1,
                    depth: vertex.y,
                    rockX: vertex.x,
                    rockY: vertex.y
                };
            }
        }
    }
    return best;
}

//-------------------------------------------------------------------------------------------------
function rockLanderContact ( world, rock, slop = 0, { legSupport = false } = {} )
{
    const { ship } = world;

    const radius = rock.size * ROCK_BOUND_RADIUS + slop;
    if ( world.mode === "crashed" || !ship || Math.abs ( rock.x - ship.x ) > 4.1 + radius || Math.abs ( rock.y - ship.y ) > 4.1 + radius )
    {
        return null;
    }
    const shape      = landerShape ( ship.a );
    const rockBounds = rockShape ( rock );
    const minX       = rockBounds.minX - ship.x;
    const maxX       = rockBounds.maxX - ship.x;
    const minY       = rockBounds.minY - ship.y;
    const maxY       = rockBounds.maxY - ship.y;
    if ( maxX < shape.minX - slop || minX > shape.maxX + slop || maxY < shape.minY - slop || minY > shape.maxY + slop )
    {
        return null;
    }
    const vertices = rockBounds.outline.map ( vertex => (
    {
        x: vertex.x - ship.x,
        y: vertex.y - ship.y
    } ) );
    let best     = null;
    let internal = null;
    for ( const polygon of shape.polys )
    {
        // A large stone can touch both a leg and the engine bell. A deeper hull
        // contact must not hide an upward load on the landing gear.
        if ( legSupport && !polygon.legSide )
        {
            continue;
        }
        if ( maxX < polygon.minX - slop || minX > polygon.maxX + slop || maxY < polygon.minY - slop || minY > polygon.maxY + slop )
        {
            continue;
        }
        const hit = convexContact ( vertices, polygon.outline, slop );
        if ( !hit || ( legSupport && hit.ny <= .4 ) )
        {
            continue;
        }
        hit.legSide = polygon.legSide;
        // Prefer exposed contacts over hidden seams between mesh primitives.
        if ( pointInLanderShape ( hit.rx + hit.nx * 1e-5, hit.ry + hit.ny * 1e-5, shape ) )
        {
            if ( !internal || hit.depth > internal.depth )
            {
                internal = hit;
            }
        }
        else if ( !best || hit.depth > best.depth )
        {
            best = hit;
        }
    }
    // A rock born entirely inside the lander still needs to be latched off.
    return best && ( !internal || best.depth >= 0 || internal.depth <= 0 ) ? best : internal;
}

// A birth overlap suppresses all contact until the rock clears the hull.
// After a real strike, continue solving contact but count damage only once
// until the same clearance opens up again.
const ROCK_LANDER_CLEARANCE = .015;

//-------------------------------------------------------------------------------------------------
function refreshRockLanderClearance ( world, rock )
{
    if ( ( rock.awaitingLanderClearance || rock.landerContact || rock.hullDustContact ) &&
         !rockLanderContact ( world, rock, ROCK_LANDER_CLEARANCE ) )
    {
        rock.awaitingLanderClearance = false;
        rock.landerContact           = false;
        rock.hullDustContact         = false;
    }
}

//-------------------------------------------------------------------------------------------------
// Sum the incoming normal momentum (kg·m/s) once per distinct strike.
// Instrument motion follows momentum even when damage is at its minimum.

function registerRockStrike ( world, rock, approach )
{
    if ( rock.landerContact || rock.awaitingLanderClearance )
    {
        return false;
    }
    const momentum            = rock.mass * approach;
    rock.landerContact        = true;
    world.impactMomentum     += momentum;
    world.rockImpactMomentum += momentum;
    return true;
}

//-------------------------------------------------------------------------------------------------
// Scale each hit from 0.5 to 2 HP using size and closing speed before rebound.
// Sliding can throw sparks but contributes no speed along the normal.

const MIN_ROCK_RADIUS = .14;
const MAX_ROCK_RADIUS = .81;

function rockImpactSpeedFactor ( approach )
{
    return clamp ( ( approach - ROCK_BOUNCE_SPEED ) / ( ROCK_SPARK_SPEED - ROCK_BOUNCE_SPEED ), 0, 1 );
}

function applyRockDamage ( world, rock, approach )
{
    if ( !registerRockStrike ( world, rock, approach ) )
    {
        return;
    }
    const sizeFactor     = clamp ( ( rock.size - MIN_ROCK_RADIUS ) / ( MAX_ROCK_RADIUS - MIN_ROCK_RADIUS ), 0, 1 );
    const speedFactor    = rockImpactSpeedFactor ( approach );
    const damageFraction = lerp ( .005, .02, sizeFactor * speedFactor );
    damageStructure ( world, damageFraction, "A rock impact destroyed the lander's structure." );
}

//-------------------------------------------------------------------------------------------------
function activeRockLanderContact ( world, rock, slop = 0 )
{
    refreshRockLanderClearance ( world, rock );
    return rock.awaitingLanderClearance ? null : rockLanderContact ( world, rock, slop );
}

//-------------------------------------------------------------------------------------------------
function bounceRockOffTerrain ( rock, contact )
{
    const { nx, ny, depth } = contact;

    const tx = -ny;
    const ty = nx;
    // At an irregular rock corner the contact is not generally radial.
    // Use its actual lever arm for the normal and friction impulses, keeping
    // the established rock restitution and friction coefficients.
    const qx   = ( contact.rockX ?? contact.x ?? rock.x ) - rock.x;
    const qy   = ( contact.rockY ?? contact.y ?? rock.y ) - rock.y;
    const spin = rock.spin || 0;
    const I    = rock.inertia && rock.mass ? rock.inertia / rock.mass : .4 * rock.size * rock.size;
    const vx   = rock.vx - spin * qy;
    const vy   = rock.vy + spin * qx;
    const vn   = vx * nx + vy * ny;
    const vt   = vx * tx + vy * ty;
    if ( vn < 0 )
    {
        const rn            = qx * ny - qy * nx;
        const rt            = qx * ty - qy * tx;
        const knn           = 1 + rn * rn / I;
        const ktt           = 1 + rt * rt / I;
        const knt           = rn * rt / I;
        const determinant   = knn * ktt - knt * knt;
        const normalChange  = -( 1 + rockRestitution ( -vn ) ) * vn;
        const tangentChange = -vt;
        let jn              = ( normalChange * ktt - tangentChange * knt ) / determinant;
        let jt              = ( tangentChange * knn - normalChange * knt ) / determinant;
        if ( jn < 0 || Math.abs ( jt ) > .34 * jn )
        {
            const ratio = Math.sign ( jt ) * .34;
            jn          = normalChange / ( knn + knt * ratio );
            jt          = ratio * jn;
        }
        rock.vx += jn * nx + jt * tx;
        rock.vy += jn * ny + jt * ty;
        rock.spin = clamp ( spin + ( jn * rn + jt * rt ) / I, -30, 30 );
    }
    if ( depth > 0 )
    {
        rock.x += nx * ( depth + .0007 );
        rock.y += ny * ( depth + .0007 );
    }
    return -vn;
}

// Real rock strikes release dust and a short gravel sound at the hull.
// Fast impacts also throw a shorter, brighter spray out from the same point.

//-------------------------------------------------------------------------------------------------
function rockLanderImpactEffects ( world, rock, contact, shipVelocity, approach, tangent )
{
    const { ship } = world;

    // A supported foot can raise dust without registering a damage strike.
    // Use hull clearance for dust and keep the sound and spark cooldown separate.
    const emitDust = !rock.hullDustContact;
    const playCue  = rock.rockImpactCooldown === undefined ||
        ( rock.rockImpactCooldown <= 0 && ( approach >= .16 || Math.abs ( tangent ) >= .35 ) );
    if ( !emitDust && !playCue )
    {
        return;
    }
    rock.hullDustContact = true;

    // Preserve the original random draws for every cue. A separate hit
    // during the cooldown gets its own samples without moving the next rock.
    const random            = playCue ? world.random : seeded ( rock.rockId + Math.round ( world.recordClock / STEP ) );
    const sparks            = playCue && Math.hypot ( approach, tangent ) >= ROCK_SPARK_SPEED;
    const peakOpacity       = lerp ( .02, .03, rockImpactSpeedFactor ( approach ) );
    const strength          = clamp ( ( approach + Math.abs ( tangent ) * .25 ) * Math.sqrt ( rock.size / .3 ), .15, 12 );
    const count             = Math.round ( 16 + strength * 4.5 );
    const tx                = -contact.ny;
    const ty                = contact.nx;
    const cx                = ship.x + contact.rx + contact.nx * .055;
    const cy                = ship.y + contact.ry + contact.ny * .055;
    for ( let i = 0; i < count; i++ )
    {
        const lifetimeSample = random();
        const normal         = .30 + random() * ( 2.5 + strength * .55 );
        const along          = ( random() - .5 ) * ( 5.0 + strength * 1.05 ) + tangent * .15;
        const spread         = ( random() - .5 ) * ( .22 + rock.size * 1.1 );
        const gravity        = lerp ( .60, .85, random() );
        const size           = .9 + random() * 3.0 + Math.min ( 1.8, strength * .15 );
        if ( emitDust )
        {
            const life = rockDustLifetime ( lifetimeSample );
            world.particles.push (
            {
                kind: "dust",
                rockImpactDust: true,
                peakOpacity,
                x: cx + tx * spread,
                y: cy + ty * spread,
                vx: shipVelocity.x * .65 + contact.nx * normal + tx * along,
                vy: shipVelocity.y * .65 + contact.ny * normal + ty * along,
                life,
                max: life,
                gravity,
                color: ROCK_DUST_COLOR,
                size
            } );
        }
        if ( sparks && i % 3 === 0 )
        {
            // Reuse the dust sample to preserve spark timing and the next rockfall.
            const duration = ( .38 + lifetimeSample * .56 ) * .48;
            world.particles.push (
            {
                kind: "spark",
                rockImpactSpark: true,
                x: cx,
                y: cy,
                vx: shipVelocity.x + contact.nx * normal * 2.4 + tx * along * 2.8,
                vy: shipVelocity.y + contact.ny * normal * 2.4 + ty * along * 2.8,
                life: duration,
                max: duration,
                gravity: .6,
                color: i % 2 ? "#fff8dd" : "#ffb654",
                size: 1 + Math.abs ( spread )
            } );
        }
    }
    if ( playCue )
    {
        rock.rockImpactCooldown = .13;
        world.events.sound ( "rock", 1 - Math.exp ( -strength / 3.5 ) );
        return strength;
    }
}

//-------------------------------------------------------------------------------------------------
// Include both bodies' rotation in the relative speed at the contact point.

function rockLanderMotion ( world, rock, contact, mobile )
{
    const { ship }           = world;
    const { nx, ny, rx, ry } = contact;

    const tx = -ny;
    const ty = nx;
    const qx = ship.x + rx - rock.x;
    const qy = ship.y + ry - rock.y; // rock's arm to same contact
    const u  = mobile ? contactVelocity ( world, rx, ry ) :
    {
        x: 0,
        y: 0
    };
    const vx = rock.vx - rock.spin * qy - u.x;
    const vy = rock.vy + rock.spin * qx - u.y;
    const vn = vx * nx + vy * ny;
    const vt = vx * tx + vy * ty;
    return { u, vn, vt, qx, qy };
}

//-------------------------------------------------------------------------------------------------
// Ignore rocks still inside their spawn overlap and those moving too fast to bear a load.

function canSupportLander ( rock )
{
    return !rock.awaitingLanderClearance && Math.hypot ( rock.vx, rock.vy ) <= WALL_REST_SPEED &&
        Math.abs ( rock.spin ) * rock.size <= WALL_REST_SPEED;
}

// A pile can hold the entire hull off the ground. The normal points from the lander
// into the rock, so a positive y component means the rock pushes up on the lander.

function rubbleSupportsLander ( world, slop, legSide = 0 )
{
    return world.particles.some ( rock =>
    {
        if ( rock.kind !== "rock" || !canSupportLander ( rock ) )
        {
            return false;
        }
        if ( legSide )
        {
            return rockLanderContact ( world, rock, slop, { legSupport: true } )?.legSide === legSide;
        }
        return rockLanderContact ( world, rock, slop )?.ny > .4;
    } );
}

// A slow rock braced against the deck or slate can carry the load of one leg.
// The floor solver needs the opposite normal, pointing from the stone into the leg.

function rockLandingSupport ( world, rock, slop )
{
    if ( !canSupportLander ( rock ) )
    {
        return null;
    }
    const hit = rockLanderContact ( world, rock, slop, { legSupport: true } );
    if ( !hit )
    {
        return null;
    }
    const ground = rockGroundContact ( world, rock, ROCK_CONTACT_SLOP );
    if ( ground?.side !== "pad" && ground?.side !== "slate" )
    {
        return null;
    }
    const { rx, ry, nx, ny, depth, legSide } = hit;
    const { u, vn, vt } = rockLanderMotion ( world, rock, hit, true );
    return {
        x: world.ship.x + rx, y: world.ship.y + ry, rx, ry, nx: -nx, ny: -ny, depth,
        side: ground.side, footSide: legSide, rock, approach: Math.max ( 0, -vn ),
        rockImpact: () => rockLanderImpactEffects ( world, rock, hit, u, -vn, vt )
    };
}

//-------------------------------------------------------------------------------------------------
// Newton-Euler two-body contact: a single impulse at the shared point
// gives equal and opposite changes in linear AND angular momentum.
// Solve coupled normal and tangential velocities, with Coulomb friction.
// Restitution is suppressed for slow supported contacts (no chatter).

function rockLanderImpulse ( world, rock, contact, mobile )
{
    const { nx, ny, rx, ry }      = contact;
    const { u, vn, vt, qx, qy }   = rockLanderMotion ( world, rock, contact, mobile );
    const tx                      = -ny;
    const ty                      = nx;
    if ( vn >= 0 )
    {
        return null;
    }
    const inverseRockMass    = 1 / rock.mass;
    const inverseRockInertia = 1 / rock.inertia;
    const inverseShipMass    = mobile ? 1 / LANDER_MASS : 0;
    const inverseShipInertia = mobile ? 1 / LANDER_ROLL_INERTIA : 0;

    const qn  = qx * ny - qy * nx;
    const qt  = qx * ty - qy * tx;
    const rn  = rx * ny - ry * nx;
    const rt  = rx * ty - ry * tx;
    const knn = inverseRockMass + inverseShipMass + qn * qn * inverseRockInertia + rn * rn * inverseShipInertia;
    const ktt = inverseRockMass + inverseShipMass + qt * qt * inverseRockInertia + rt * rt * inverseShipInertia;
    const knt = qn * qt * inverseRockInertia + rn * rt * inverseShipInertia;

    // A stronger rebound from the hull transfers a larger equal-and-opposite
    // impulse. Keep the quieter terrain response and low-speed cutoff separate.
    const normalChange  = -( 1 + ( vn < -.28 ? ROCK_HULL_RESTITUTION : 0 ) ) * vn;
    const tangentChange = -vt;
    const determinant   = knn * ktt - knt * knt;
    let jn              = ( normalChange * ktt - tangentChange * knt ) / determinant;
    let jt              = ( tangentChange * knn - normalChange * knt ) / determinant;
    if ( jn < 0 || Math.abs ( jt ) > ROCK_FRICTION * jn )
    {
        // Sliding instead of sticking: satisfy the normal restitution target
        // while saturating tangential impulse at the Coulomb friction limit.
        const ratio = Math.sign ( jt ) * ROCK_FRICTION;
        jn          = normalChange / ( knn + knt * ratio );
        jt          = ratio * jn;
    }
    const jx = jn * nx + jt * tx;
    const jy = jn * ny + jt * ty;
    return {
        jx,
        jy,
        jn,
        jt,
        rockTorque: qx * jy - qy * jx,
        shipTorque: rx * jy - ry * jx,
        u,
        vn,
        vt
    };
}

//-------------------------------------------------------------------------------------------------
// Only solid terrain can back a destructive rock strike. Probe the current polygon
// before separation, including the small clearance left by the terrain solver.

function destructiveRockImpact ( world, rock, approach )
{
    const { wallFatal, floorFatal } = world.rules;
    if ( approach < Math.min ( wallFatal, floorFatal ) )
    {
        return false;
    }
    const ground = rockGroundContact ( world, rock, ROCK_CONTACT_SLOP );
    if ( ground && ground.side !== "rim" && approach >= floorFatal )
    {
        return true;
    }
    return approach >= wallFatal && ( ground?.side === "rim" || !!rockCliffContact ( world, rock, ROCK_CONTACT_SLOP ) );
}

//-------------------------------------------------------------------------------------------------
function bounceRockOffLander ( world, rock, contact )
{
    const { ship } = world;

    if ( rock.awaitingLanderClearance )
    {
        return;
    }
    const { nx, ny, depth } = contact;

    let mobile      = flightActive ( world );
    const supported = world.mode === "landed" && !!world.pendingResult && world.recording;
    let impulse     = rockLanderImpulse ( world, rock, contact, mobile || supported );
    if ( impulse && ( mobile || supported ) && destructiveRockImpact ( world, rock, -impulse.vn ) )
    {
        registerRockStrike ( world, rock, -impulse.vn );
        rockLanderImpactEffects ( world, rock, contact, impulse.u, -impulse.vn, impulse.vt );
        world.crash ( "Impact with a rock against the surface at " + ( -impulse.vn ).toFixed ( 1 ) + " m/s destroyed the lander." );
        return;
    }
    if ( impulse && supported )
    {
        // A substantial impact can knock a settled craft over before the replay
        // begins. Reopen settling and preserve the original touchdown/anchor.
        // Tiny supported contacts are absorbed by the ground, rather than
        // repeatedly waking the spacecraft as a pebble comes to rest on it.
        if ( Math.hypot ( impulse.jx, impulse.jy ) / LANDER_MASS > .035 || Math.abs ( impulse.shipTorque ) / LANDER_ROLL_INERTIA > .018 )
        {
            const stats = world.pendingResult.stats;
            if ( !world.landing )
            {
                world.landing = {
                    stats,
                    lastFx: -100,
                    damageReason: null,
                    violationReason: null
                };
            }
            world.landing.stable          = 0;
            world.landing.wallRest        = null;
            world.landing.afterRockImpact = true;
            world.mode                    = "settling";
            world.pendingResult           = null;
            mobile                        = true;
        }
        else
        {
            impulse = rockLanderImpulse ( world, rock, contact, false );
        }
    }
    if ( impulse )
    {
        const { jx, jy, rockTorque, shipTorque, u, vn, vt } = impulse;

        rockLanderImpactEffects ( world, rock, contact, u, -vn, vt );
        if ( mobile || supported )
        {
            applyRockDamage ( world, rock, -vn );
            if ( world.mode === "crashed" )
            {
                return;
            }
        }
        rock.vx += jx / rock.mass;
        rock.vy += jy / rock.mass;
        rock.spin += rockTorque / rock.inertia;
        if ( mobile )
        {
            ship.vx -= jx / LANDER_MASS;
            ship.vy -= jy / LANDER_MASS;
            ship.omega -= shipTorque / LANDER_ROLL_INERTIA;
            if ( world.landing )
            {
                // Match the existing rest criteria to the actual post-impact motion.
                // Tiny support impulses must not perpetually reset a quiet wall lean.
                if ( Math.abs ( ship.vx ) >= .035 || Math.abs ( ship.vy ) >= .045 || Math.abs ( ship.omega ) >= .018 )
                {
                    world.landing.stable = 0;
                }
                if ( Math.hypot ( ship.vx, ship.vy ) > WALL_REST_SPEED || Math.abs ( ship.omega ) > WALL_REST_ROLL )
                {
                    world.landing.wallRest = null;
                }
            }
        }
        rock.resting = false;
        if ( mobile || ny > -.55 || Math.hypot ( rock.vx, rock.vy ) >= .17 )
        {
            rock.restTime    = 0;
            rock.restSurface = null;
        }
    }
    if ( depth > 0 )
    {
        // Positional separation does not alter velocities; split by inverse mass
        // so a heavier rock can also nudge the craft out of an overlap.
        const shipShare  = mobile ? rock.mass / ( rock.mass + LANDER_MASS ) : 0;
        const separation = depth + .001;
        rock.x += nx * separation * ( 1 - shipShare );
        rock.y += ny * separation * ( 1 - shipShare );
        if ( shipShare )
        {
            ship.x -= nx * separation * shipShare;
            ship.y -= ny * separation * shipShare;
        }
    }
}

//-------------------------------------------------------------------------------------------------
function rockSteps ( rock, dt )
{
    return Math.min ( 64, Math.max ( 1, Math.ceil ( dt / STEP ),
        Math.ceil ( dt * Math.hypot ( rock.vx, rock.vy ) / Math.max ( .045, rock.size * .55 ) ),
        Math.ceil ( dt * Math.abs ( rock.spin || 0 ) / .22 ) ) );
}

//-------------------------------------------------------------------------------------------------
function resolveRockSurfaces ( world, rock )
{
    // A hull or wall correction can press a rock back into the deck.
    for ( let j = 0; j < 8; j++ )
    {
        const shape   = rockShape ( rock );
        const ground  = rockGroundContact ( world, rock, 0, shape );
        const surface = ground?.depth > 0 ? ground : rockCliffContact ( world, rock, 0, shape );
        if ( surface?.depth > 0 )
        {
            const approach = bounceRockOffTerrain ( rock, surface );
            rockTerrainImpactEffects ( world, rock, surface, approach );
        }
        const craft = activeRockLanderContact ( world, rock );
        if ( craft?.depth > 0 )
        {
            bounceRockOffLander ( world, rock, craft );
        }
        if ( !( surface?.depth > 0 || craft?.depth > 0 ) )
        {
            break;
        }
    }
}

//-------------------------------------------------------------------------------------------------
function updateFallingRock ( world, rock, dt )
{
    const steps   = rockSteps ( rock, dt );
    const substep = dt / steps;
    for ( let i = 0; i < steps; i++ )
    {
        // Check before motion too: a moving/rolling lander may already have
        // cleared the stone, including one currently resting on a cliff ledge.
        refreshRockLanderClearance ( world, rock );
        const support = debrisSupport ( rock );
        if ( rock.rockImpactCooldown !== undefined )
        {
            rock.rockImpactCooldown = Math.max ( 0, rock.rockImpactCooldown - substep );
        }
        if ( rock.resting )
        {
            // A rock balanced on a ledge remains visible, not deleted. A moving
            // lander can knock it loose; a rock atop a vanished ship wakes up.
            if ( rock.restSurface === "lander" && world.mode !== "landed" )
            {
                rock.resting  = false;
                rock.restTime = 0;
            }
            else
            {
                const hit = activeRockLanderContact ( world, rock );
                if ( hit && hit.depth > 1e-5 && flightActive ( world ) )
                {
                    wakeRock ( rock );
                    bounceRockOffLander ( world, rock, hit );
                }
                else
                {
                    continue;
                }
            }
        }
        // Only the resolved position from the last substep proves separation.
        // Hull and pile corrections can briefly open a gap during a single hit.
        if ( rock.groundDustContact && !rockGroundContact ( world, rock, ROCK_CONTACT_SLOP ) )
        {
            rock.groundDustContact = null;
        }
        if ( rock.cliffDustContact && !rockCliffContact ( world, rock, ROCK_CONTACT_SLOP ) )
        {
            rock.cliffDustContact = null;
        }

        rock.vy += GRAVITY * substep;
        rock.x += rock.vx * substep;
        rock.y += rock.vy * substep;
        rock.angle = normalizeAngle ( rock.angle + rock.spin * substep );

        resolveRockSurfaces ( world, rock );

        // Only slow rocks need a support probe. Include the tiny gap left by separation.

        let restSurface = null;
        if ( Math.hypot ( rock.vx, rock.vy ) < .17 )
        {
            const ground = rockGroundContact ( world, rock, ROCK_CONTACT_SLOP );
            if ( ground?.ny < -.55 )
            {
                restSurface = ground.side;
            }
            else if ( rockCliffContact ( world, rock, ROCK_CONTACT_SLOP )?.ny < -.55 )
            {
                restSurface = "wall";
            }
            else if ( world.mode === "landed" && activeRockLanderContact ( world, rock, ROCK_CONTACT_SLOP )?.ny < -.55 )
            {
                restSurface = "lander";
            }
            else if ( support )
            {
                restSurface = "debris";
            }
        }
        if ( restSurface )
        {
            rock.restTime += substep;
            rock.spin *= Math.exp ( -8 * substep );
            if ( rock.restTime > .60 )
            {
                rock.resting     = true;
                rock.restSurface = restSurface;
                rock.vx          = rock.vy = rock.spin = 0;
            }
        }
        else
        {
            rock.restTime = 0;
        }
    }
}

export {
    ROCK_CONTACT_SLOP, ROCK_DUST_COLOR, ROCK_OUTLINE, applyRockDamage, bounceRockOffTerrain, rockCliffContact,
    rockGroundContact, rockLanderContact, rockLandingSupport, rockSteps, spawnFallingRock,
    resolveRockSurfaces, rubbleSupportsLander, updateFallingRock, wakeRock
};
