//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Solve wall and floor contacts, classify touchdown, settle or break up.
//-------------------------------------------------------------------------------------------------

import { LANDER_MASS, MAX_STRUCTURE, STEP, WORLD_TOP, WORLD_WIDTH } from '../game/constants.js';
import { touchdownViolation } from '../game/difficulty.js';
import { landerShape } from '../game/lander.js';
import { clamp, lerp, normalizeAngle } from '../game/math.js';
import {
    FLOOR_CONTACT_SLOP, FLOOR_FRICTION, FLOOR_RESTITUTION, INERTIA,
    REST_TIME, WALL_FRICTION, WALL_RESTITUTION, WALL_REST_ANGLE, WALL_REST_POS,
    WALL_REST_ROLL, WALL_REST_SPEED, WALL_REST_TIME, contactVelocity,
    damageStructure, flightActive
} from './contacts.js';
import { contactDustLifetime, contactEffects, emitFootContact, emitFootDust, emitHullContact } from './effects.js';
import { canThrust } from './flight.js';
import { formationContact, nearFormation } from './formation.js';
import { applyRockDamage, rockLanderContact, rockLandingSupport, rubbleSupportsLander } from './rocks.js';
import { SHELF_DEPTH, surfaceContact } from './surface.js';
import { wallAt, wallSegmentIndex, walls } from './terrain.js';
import { breakLander, createExplosion } from './wreckage.js';

// The largest cliff rock has a nominal radius of .81 m. Allow for its rotating corners.

const ROCK_SUPPORT_HEIGHT = 2;
const RUBBLE_TILT_LIMIT   = Math.PI / 3;    // 60 degrees from upright, in either direction.

//-------------------------------------------------------------------------------------------------
function worldLanderVertices ( world )
{
    const { ship } = world;

    return landerShape ( ship.a ).points.map ( point => (
    {
        x: ship.x + point.x,
        y: ship.y + point.y,
        isFoot: point.isFoot,
        footSide: point.footSide
    } ) );
}

//-------------------------------------------------------------------------------------------------
function findWallContact ( world, slop = 0, supports = null )
{
    const { ship, terrain } = world;

    const shape  = landerShape ( ship.a );
    const top    = ship.y + shape.minY;
    const bottom = ship.y + shape.maxY;
    let best     = null;

    function record ( point, x, y, nx, ny, depth, side )
    {
        if ( depth <= 1e-7 - slop )
        {
            return;
        }
        const rx       = point.x - ship.x;
        const ry       = point.y - ship.y;
        const velocity = contactVelocity ( world, rx, ry );
        const approach = -( velocity.x * nx + velocity.y * ny );
        if ( supports )
        {
            supports.push ( { x, y, nx, ny, footSide: point.footSide, side } );
        }
        if ( !best || depth > best.depth + 1e-5 || ( Math.abs ( depth - best.depth ) <= 1e-5 && approach > best.approach ) )
        {
            best = {
                side, depth, nx, ny, x, y, rx, ry, approach,
                isFoot: !!point.isFoot,
                footSide: point.footSide || 0
            };
        }
    }

    // An arch can touch a ship whose bounding box clears both outer walls.
    // Keep each convex primitive separate so both feet register on a ledge.

    if ( nearFormation ( terrain, shape, ship.x, ship.y, slop ) )
    {
        for ( const polygon of shape.polys )
        {
            if ( !nearFormation ( terrain, polygon, ship.x, ship.y, slop ) )
            {
                continue;
            }
            const outline = polygon.outline.map ( point => ( { x: ship.x + point.x, y: ship.y + point.y } ) );
            const hit     = formationContact ( terrain, outline, slop );
            if ( hit )
            {
                const { x, y, nx, ny, depth, side } = hit;
                const { isFoot, footSide }           = polygon.outline [ 0 ];
                record ( { x: x - nx * depth, y: y - ny * depth, isFoot, footSide }, x, y, nx, ny, depth, side );
            }
        }
    }
    if ( bottom < -slop )
    {
        return best;
    }
    // Avoid constructing the union outline when its entire bounding box is
    // clear of the canyon. The breakpoints make this broad test conservative.
    const low         = Math.max ( 0, top - slop );
    const high        = Math.max ( 0, Math.min ( bottom + slop, terrain.depth ) );
    const topWalls    = walls ( terrain, low );
    const bottomWalls = walls ( terrain, high );
    let left          = Math.max ( topWalls.l, bottomWalls.l );
    let right         = Math.min ( topWalls.r, bottomWalls.r );
    let margin        = slop;
    const sections    = terrain.points;
    const first       = wallSegmentIndex ( terrain, low );
    const last        = wallSegmentIndex ( terrain, high );
    for ( let j = first; j <= last; j++ )
    {
        const a  = sections [ j ];
        const b  = sections [ j + 1 ];
        const dy = b.y - a.y;
        if ( j > first )
        {
            left  = Math.max ( left, a.l );
            right = Math.min ( right, a.r );
        }
        if ( slop > 0 )
        {
            margin = Math.max ( margin, slop * Math.hypot ( 1, ( b.l - a.l ) / dy ), slop * Math.hypot ( 1, ( b.r - a.r ) / dy ) );
        }
    }
    if ( ship.x + shape.minX > left + margin && ship.x + shape.maxX < right - margin )
    {
        return best;
    }
    const shelves = terrain.shelves.filter ( shelf => shelf.a.y <= high && shelf.b.y + SHELF_DEPTH >= low );

    function consider ( point )
    {
        if ( point.y < -slop )
        {
            return;
        }
        for ( const side of [ "l", "r" ] )
        {
            const wall = wallAt ( terrain, point.y, side );
            let depth  = -( point.x - wall.x ) * wall.nx;
            let nx     = wall.nx;
            let ny     = wall.ny;
            let wallX  = point.x + nx * depth;
            let wallY  = point.y + ny * depth;

            // A foot can step past the whole thickness of a nearly horizontal shelf in one tick.
            // Resolve against its upper face before the cliff below can push the foot sideways.

            for ( const shelf of shelves )
            {
                const fraction = ( point.x - shelf.a.x ) / ( shelf.b.x - shelf.a.x );
                if ( shelf.kind !== side || fraction < 0 || fraction > 1 )
                {
                    continue;
                }
                const gap = point.y - lerp ( shelf.a.y, shelf.b.y, fraction );
                if ( gap >= -slop && gap < SHELF_DEPTH && ( gap < depth || point.y < shelf.a.y ) )
                {
                    ny    = shelf.ny;
                    nx    = shelf.nx;
                    depth = -ny * gap;
                    wallX = point.x + nx * depth;
                    wallY = point.y + ny * depth;
                }
            }
            // At the mouth of the canyon, a spacecraft can hit the horizontal rim
            // rather than being forced sideways through the vertical cliff face.
            if ( point.y < depth && ( ( side === "l" && point.x <= terrain.points [ 0 ].l ) || ( side === "r" && point.x >= terrain.points [ 0 ].r ) ) )
            {
                depth = point.y;
                nx    = 0;
                ny    = -1;
                wallX = point.x;
                wallY = 0;
            }
            record ( point, wallX, wallY, nx, ny, depth, side );
        }
    }
    // Penetration along a polygon edge against a piecewise-linear canyon wall
    // is linear between wall breakpoints. Check both vertices and each crossed
    // breakpoint, which also catches a narrow wall corner entering the hull.
    // The deepest terrain penetration over a union is the maximum over
    // its constituent convex pieces. Scan those edges directly rather than
    // constructing the full union outline at every wall-contact step.
    for ( const polygon of shape.polys )
    {
        for ( let i = 0; i < polygon.outline.length; i++ )
        {
            const u        = polygon.outline [ i ];
            const v        = polygon.outline [ ( i + 1 ) % polygon.outline.length ];
            const isFoot   = !!u.isFoot;
            const footSide = u.footSide || 0;
            const a        = {
                x: ship.x + u.x,
                y: ship.y + u.y,
                isFoot,
                footSide
            };
            const b = {
                x: ship.x + v.x,
                y: ship.y + v.y,
                isFoot,
                footSide
            };
            consider ( a );
            const minY = Math.min ( a.y, b.y );
            const maxY = Math.max ( a.y, b.y );
            if ( maxY - minY > 1e-8 )
            {
                const sections = terrain.points;
                const first    = minY < 0 ? 0 : wallSegmentIndex ( terrain, minY ) + 1;
                for ( let j = first; j < sections.length && sections [ j ].y < Math.min ( maxY, terrain.depth ); j++ )
                {
                    const y = sections [ j ].y;
                    if ( y <= minY + 1e-7 )
                    {
                        continue;
                    }
                    const t = ( y - a.y ) / ( b.y - a.y );
                    consider (
                    {
                        x: lerp ( a.x, b.x, t ),
                        y,
                        isFoot,
                        footSide
                    } );
                }
            }
        }
    }
    return best;
}

//-------------------------------------------------------------------------------------------------
function applyContactImpulse ( world, contact )
{
    const { ship } = world;

    const { nx, ny, rx, ry } = contact;

    const u              = contactVelocity ( world, rx, ry );
    const vn             = u.x * nx + u.y * ny;
    const tx             = -ny;
    const ty             = nx;
    const initialTangent = u.x * tx + u.y * ty;
    if ( vn >= 0 )
    {
        return {
            normal: 0,
            tangent: Math.abs ( initialTangent ),
            impulse: 0
        };
    }
    const speed       = -vn;
    const rn          = rx * ny - ry * nx;
    const restitution = speed < .75 ? 0 : WALL_RESTITUTION;
    const j           = ( 1 + restitution ) * speed / ( 1 + rn * rn / INERTIA );
    ship.vx += j * nx;
    ship.vy += j * ny;
    ship.omega += j * rn / INERTIA;
    const v  = contactVelocity ( world, rx, ry );
    const vt = v.x * tx + v.y * ty;
    const rt = rx * ty - ry * tx;
    const jt = clamp ( -vt / ( 1 + rt * rt / INERTIA ), -WALL_FRICTION * j, WALL_FRICTION * j );
    ship.vx += jt * tx;
    ship.vy += jt * ty;
    ship.omega += jt * rt / INERTIA;
    return {
        normal: speed,
        tangent: Math.abs ( initialTangent ),
        impulse: j
    };
}

// Ground contact has compliant landing feet and stronger friction than the
// rock wall. Impulses use the same rigid-body mass and moment of inertia.

//-------------------------------------------------------------------------------------------------
function touchdownStats ( world )
{
    const { ship } = world;

    return [
        [ "VERTICAL", Math.abs ( ship.vy ).toFixed ( 1 ) + " m/s" ],
        [ "LATERAL", Math.abs ( ship.vx ).toFixed ( 1 ) + " m/s" ],
        [ "TILT", Math.abs ( normalizeAngle ( ship.a ) * 180 / Math.PI ).toFixed ( 0 ) + "°" ]
    ];
}

//-------------------------------------------------------------------------------------------------
function floorContacts ( world, slop )
{
    const { ship, terrain } = world;
    const shape             = landerShape ( ship.a );
    const highest           = terrain.highest;
    const contacts          = [];

    function record ( contact, footSide )
    {
        const { x, y, nx, ny } = contact;
        const rx               = x - ship.x;
        const ry               = y - ship.y;
        const velocity         = contactVelocity ( world, rx, ry );
        const approach         = Math.max ( 0, -velocity.x * nx - velocity.y * ny );
        contacts.push ( { ...contact, rx, ry, approach, footSide } );
    }

    // A rock can raise either foot above the highest point of the bare deck.

    if ( world.nextRockId > 1 && ship.y + shape.maxY >= highest - slop - ROCK_SUPPORT_HEIGHT )
    {
        for ( const rock of world.particles )
        {
            const support = rock.kind === "rock" && rockLandingSupport ( world, rock, slop );
            if ( support )
            {
                contacts.push ( support );
            }
        }
    }

    if ( ship.y + shape.maxY < highest - slop )
    {
        return contacts;
    }
    for ( const polygon of shape.polys )
    {
        if ( ship.y + polygon.maxY < highest - slop )
        {
            continue;
        }
        const vertices = polygon.outline.map ( point => ( { x: ship.x + point.x, y: ship.y + point.y } ) );
        const contact  = surfaceContact ( terrain, vertices, slop );
        if ( contact )
        {
            record ( contact, polygon.outline [ 0 ].footSide );
        }
    }
    return contacts;
}

//-------------------------------------------------------------------------------------------------
// Detect the first foot on the deck before the contact solver changes its speed.
// Service decks and their supports share a material, so check the top surface.

function registerPadTouchdown ( world, contact )
{
    if ( !contact.footSide || contact.approach <= 0 || contact.ny > -.9999 )
    {
        return;
    }
    const deck = contact.side === "pad" ? world.terrain.pad : world.terrain.serviceStops.find ( site =>
        Math.abs ( contact.y - site.y ) < .001 && contact.x >= site.left && contact.x <= site.right );
    if ( deck && deck !== world.touchdownDeck )
    {
        world.touchdownDeck  = deck;
        world.touchdownSpeed = contact.approach;
    }
}

//-------------------------------------------------------------------------------------------------
function beginTouchdown ( world )
{
    const { ship } = world;

    world.landing = {
        stats: touchdownStats ( world ),
        stable: 0,
        wallRest: null,
        lastFx: -100,
        damageReason: null,
        violationReason: touchdownViolation ( world.rules, ship )
    };
    world.mode             = "settling";
    world.ledgeRest        = null;
    world.recordAnchorTime ??= world.recordClock;
    ship.main = ship.left = ship.right = false;
    world.events.cutoff();
    world.events.snapshot();
}

//-------------------------------------------------------------------------------------------------
// Use the rock cue for a supported stone, keeping ordinary footfalls separate.

function emitLandingGearContact ( world, contact, impulse )
{
    const { side, footSide, approach, rockImpact } = contact;
    if ( rockImpact )
    {
        if ( contact.depth >= -1e-8 && approach > .035 && impulse > .006 )
        {
            rockImpact();
        }
        return;
    }
    emitFootContact ( world, side, footSide, approach, impulse );
    emitFootDust ( world, contact, approach, impulse );
}

//-------------------------------------------------------------------------------------------------
// Resolve simultaneous contacts in their own normal/tangent frames. Friction and rebound retain
// the flat-floor tuning. A foot on a slope or girder end now applies the corresponding torque.

function solveFloorContacts ( world, contacts )
{
    const { ship } = world;
    let shiftX     = 0;
    let shiftY     = 0;

    for ( const contact of contacts )
    {
        const { nx, ny, approach } = contact;
        const overlap = contact.depth - nx * shiftX - ny * shiftY;
        if ( overlap > 0 )
        {
            shiftX += overlap * nx;
            shiftY += overlap * ny;
        }
        const restitution     = contact.footSide ? FLOOR_RESTITUTION : .16;
        contact.target        = approach > .16 ? Math.min ( restitution * approach, .80 ) : 0;
        contact.normalImpulse = 0;
        contact.friction      = 0;
    }
    ship.x += shiftX;
    ship.y += shiftY;

    for ( let i = 0; i < 14; i++ )
    {
        for ( let j = 0; j < contacts.length; j++ )
        {
            const contact = contacts [ i % 2 ? contacts.length - 1 - j : j ];
            const { nx, ny, rx, ry } = contact;
            const normalArm     = rx * ny - ry * nx;
            const normalSpeed   = ship.vx * nx + ship.vy * ny + ship.omega * normalArm;
            const impulse       = Math.max ( 0, contact.normalImpulse +
                ( contact.target - normalSpeed ) / ( 1 + normalArm ** 2 / INERTIA ) );
            const change        = impulse - contact.normalImpulse;
            contact.normalImpulse = impulse;
            ship.vx    += change * nx;
            ship.vy    += change * ny;
            ship.omega += change * normalArm / INERTIA;

            const tangentArm   = rx * nx + ry * ny;
            const tangentSpeed = -ship.vx * ny + ship.vy * nx + ship.omega * tangentArm;
            const limit        = FLOOR_FRICTION * impulse;
            const friction     = clamp ( contact.friction - tangentSpeed / ( 1 + tangentArm ** 2 / INERTIA ), -limit, limit );
            const difference   = friction - contact.friction;
            contact.friction   = friction;
            ship.vx    -= difference * ny;
            ship.vy    += difference * nx;
            ship.omega += difference * tangentArm / INERTIA;
        }
    }
    for ( const contact of contacts )
    {
        const { side, footSide, approach, normalImpulse } = contact;
        if ( footSide )
        {
            emitLandingGearContact ( world, contact, normalImpulse );
            if ( contact.rock && contact.depth >= -1e-8 && approach > 0 && normalImpulse > 0 )
            {
                applyRockDamage ( world, contact.rock, approach );
                if ( world.mode === "crashed" )
                {
                    return;
                }
            }
        }
        else
        {
            emitHullContact ( world, side, approach, normalImpulse );
            if ( world.landing && approach > .22 && normalImpulse > .035 && world.age - world.landing.lastFx > .13 )
            {
                world.landing.lastFx = world.age;
                for ( let i = 0; i < 5; i++ )
                {
                    const life = contactDustLifetime ( world );
                    world.particles.push (
                    {
                        kind: "dust",
                        hullContactDust: true,
                        x: contact.x,
                        y: contact.y - .06,
                        vx: ( world.random() - .5 ) * 3.2,
                        vy: -.5 - world.random() * 1.3,
                        life,
                        max: life,
                        gravity: 1,
                        size: .7 + world.random() * 1.2,
                        color: "#adb6ba"
                    } );
                }
            }
        }
    }
}

//-------------------------------------------------------------------------------------------------
// A stable sloping stance may be safe off target. Pad progression requires support
// under both legs from the deck, directly or through a rock.

function checkLandingRest ( world, dt )
{
    const { ship, terrain, landing } = world;
    const restSlop                   = .032;
    const supports                   = floorContacts ( world, restSlop );
    findWallContact ( world, .045, supports );

    const footing  = supports.filter ( point => point.ny < -.4 );
    const balanced = footing.length && ( supports.length > footing.length ||
        ( Math.min ( ...footing.map ( point => point.x ) ) <= ship.x + .05 &&
          Math.max ( ...footing.map ( point => point.x ) ) >= ship.x - .05 ) );
    const quiet    = Math.hypot ( ship.vx, ship.vy ) <= WALL_REST_SPEED && Math.abs ( ship.omega ) <= WALL_REST_ROLL;
    const still    = Math.abs ( ship.vx ) < .035 && Math.abs ( ship.vy ) < .045 && Math.abs ( ship.omega ) < .018;

    // Rubble can support the hull before either foot triggers touchdown. Keep the
    // normal leg and deck checks separate from the sustained contact timer.

    const hasSupport = footing.length > 0 ||
        ( quiet && ( landing || !canThrust ( ship ) ) && rubbleSupportsLander ( world, restSlop ) );
    if ( !landing && ( !hasSupport || ship.main || ship.left || ship.right ) )
    {
        world.ledgeRest = null;
        return;
    }
    const rest  = landing || ( world.ledgeRest ??= { stable: 0, wallRest: null } );
    rest.stable = balanced && still ? rest.stable + dt : 0;

    if ( !quiet || !hasSupport )
    {
        rest.wallRest = null;
        return;
    }
    const previous = rest.wallRest;
    if ( !previous || Math.hypot ( ship.x - previous.x, ship.y - previous.y ) > WALL_REST_POS ||
        Math.abs ( normalizeAngle ( ship.a - previous.a ) ) > WALL_REST_ANGLE )
    {
        rest.wallRest = { x: ship.x, y: ship.y, a: ship.a, time: 0 };
    }
    rest.wallRest.time += dt;
    if ( rest.stable < REST_TIME && rest.wallRest.time < WALL_REST_TIME )
    {
        return;
    }

    function bothLegsSupported ( matches = () => true )
    {
        return [ -1, 1 ].every ( side => footing.some ( point => point.footSide === side && matches ( point ) ) );
    }

    const onLegs = bothLegsSupported();
    const soles  = landerShape ( ship.a ).soles;

    // A fuel pad can rescue a ship that has also exhausted its reserve.
    // Both services require the entire contact patch of each foot on the deck.

    if ( !landing )
    {
        const supported = onLegs && balanced;
        const onDeck    = stop =>
            bothLegsSupported ( point => point.ny < -.9999 && Math.abs ( point.y - stop.y ) < .001 &&
                point.x >= stop.left - .001 && point.x <= stop.right + .001 ) &&
            soles.every ( point => ship.x + point.x >= stop.left - .001 && ship.x + point.x <= stop.right + .001 );
        const site = supported && world.fuelStops.find ( onDeck );
        if ( supported && ( site || canThrust ( ship ) ) )
        {
            ship.vx = ship.vy = ship.omega = 0;
            rest.asleep = true;
        }
        if ( site && ship.fuel < ship.capacity )
        {
            rest.fuelStop      = site;
            rest.arrivalFuel   = ship.fuel;
            rest.arrivalSupply = site.fuel;
            rest.refuelTicks   = 0;
            world.events.snapshot();
            return;
        }
        if ( canThrust ( ship ) )
        {
            if ( supported && world.repairSupply > 0 && ship.structure < MAX_STRUCTURE && onDeck ( world.terrain.repairStop ) )
            {
                rest.arrivalStructure = ship.structure;
                rest.arrivalSupply    = world.repairSupply;
                rest.repairTicks      = 0;
                world.events.snapshot();
            }
            return;
        }
    }

    // With one foot on solid ground, the pile must support the opposite leg.
    // This contact can save a stranded craft without granting deck or refuelling credit.

    const damage = landing?.damageReason || landing?.violationReason;
    if ( !onLegs && Math.abs ( normalizeAngle ( ship.a ) ) <= RUBBLE_TILT_LIMIT )
    {
        const groundedFoot = footing.find ( point => point.footSide && !point.rock );
        const onRubble     = groundedFoot
            ? !damage && rubbleSupportsLander ( world, restSlop, -groundedFoot.footSide )
            : footing.some ( point => point.rock ) || rubbleSupportsLander ( world, restSlop );
        if ( onRubble )
        {
            impact ( world, "miss", "The lander came to rest on loose rocks." );
            return;
        }
    }

    if ( onLegs && !damage )
    {
        // A sole can overhang the goal. Require some overlap even when a rock on
        // the deck braces a strut with its foot hanging entirely beyond the edge.

        const { pad } = terrain;
        const onDeck  = bothLegsSupported ( contact => contact.side === "pad" &&
            soles.some ( point => point.footSide === contact.footSide &&
                ship.x + point.x > pad.left && ship.x + point.x < pad.right ) );
        impact ( world, onDeck ? "land" : "miss" );
        return;
    }
    // A rollover or failed touchdown can be declared only after settling.
    // The strongest approach was measured before the feet absorbed the blow.

    if ( !landing?.damageReason )
    {
        world.impactMomentum += LANDER_MASS * ( landing?.groundImpactSpeed ?? 0 );
    }
    ship.vx = ship.vy = ship.omega = 0;
    impact ( world, damage || "The lander did not come to rest on both feet." );
}

//-------------------------------------------------------------------------------------------------
function impact ( world, reason, missReason )
{
    const { ship, landing } = world;

    const stats = landing && world.mode === "settling" ? landing.stats : touchdownStats ( world );
    ship.main = ship.left = ship.right = false;
    if ( reason === "land" || reason === "miss" )
    {
        missReason ??= landing ? "You landed safely outside the marked deck." : "You ran out of fuel on a ledge.";
        // Stranding on a ledge or in rubble can end the flight without beginTouchdown.

        world.mode             = "landed";
        world.recordAnchorTime ??= world.recordClock;
        // A rock can reopen settling and replace the result several times.
        // Play the landing beep only once in live audio and the recording.
        if ( reason === "land" && !world.landingAnnounced )
        {
            world.landingAnnounced = true;
            world.events.sound ( "land" );
        }
        // Keep the actual resting pose, including tilted slate and elevated ledges.

        ship.vx = ship.vy = ship.omega = 0;
        world.pendingResult = {
            kind: reason,
            reason: reason === "land" ? "" : missReason,
            stats,
            x: ship.x,
            y: ship.y + landerShape ( ship.a ).maxY,
            settledAt: world.recordClock
        };
        world.events.snapshot();
        world.events.cutoff();
    }
    else
    {
        world.pendingResult    = null;
        world.mode             = "crashed";
        ship.structure         = 0;
        world.recordAnchorTime = world.recordClock;
        world.events.cutoff();
        world.crashFlash = .24;
        // Leave the game unobscured while the blast and ejecta animate.

        world.pendingCrash = {
            kind: "crash",
            reason,
            stats,
            impactTime:   world.recordClock,
            fuelAtImpact: ship.fuel,
            x: ship.x,
            y: ship.y
        };
        createExplosion ( world, ship.x, ship.y, ship.vx, ship.vy );
        breakLander ( world );
        world.events.sound ( "crash" );
        world.events.snapshot();
    }
}

//-------------------------------------------------------------------------------------------------
// Count one bump across all hull points and solver ticks. A 5 mm gap exceeds the 3 mm
// position correction, so resting or sliding against a wall cannot drain structure.

function applyCanyonDamage ( world, speed )
{
    if ( world.canyonContact )
    {
        if ( speed === 0 )
        {
            const nearby        = findWallContact ( world, .005 );
            world.canyonContact = !!nearby && nearby.side !== "service";
        }
        return;
    }
    if ( speed === 0 )
    {
        return;
    }
    const tierWidth      = world.rules.wallFatal / 3;
    const damageFraction = speed < tierWidth ? .08 : speed < 2 * tierWidth ? .16 : .24;
    world.canyonContact  = true;
    world.impactMomentum += LANDER_MASS * speed;
    damageStructure ( world, damageFraction, "Repeated canyon impacts destroyed the lander's structure." );
}

//-------------------------------------------------------------------------------------------------
function resolveCollision ( world, dt = STEP )
{
    const { ship, rules } = world;

    if ( !flightActive ( world ) )
    {
        return;
    }
    // Keep both feet and passive rebounds in one landing. A powered liftoff
    // needs just 5 mm of clearance. Without thrust, allow 1 m for a bounce.

    const shape = landerShape ( ship.a );
    const deck  = world.touchdownDeck;
    if ( deck && world.mode === "flight" )
    {
        const clearance = deck.y - ( ship.y + shape.maxY );
        if ( ship.x + shape.maxX < deck.left || ship.x + shape.minX > deck.right ||
             clearance > ( ship.main ? .005 : 1 ) )
        {
            world.touchdownDeck = null;
        }
    }
    if ( ship.y + shape.minY < WORLD_TOP )
    {
        impact ( world, "The lander flew beyond the top of the playfield." );
        return;
    }
    if ( ship.y + shape.minY < 0 && ( ship.x + shape.minX < 0 || ship.x + shape.maxX > WORLD_WIDTH ) && worldLanderVertices ( world ).some (
            point => point.y < 0 && ( point.x < 0 || point.x > WORLD_WIDTH ) ) )
    {
        impact ( world, "The lander flew outside the playfield." );
        return;
    }
    // Sequentially resolve the deepest active contact, including simultaneous
    // contacts at different points on the hull. A small positional correction
    // prevents a resting or sliding hull from remaining embedded in the rock.
    const firstContactRock = world.nextRockId;
    let touchedLedge       = false;
    let canyonSpeed        = 0;
    for ( let i = 0; i < 7; i++ )
    {
        const contact = findWallContact ( world );
        if ( !contact )
        {
            break;
        }
        const impactSpeed = Math.max ( 0, contact.approach );
        touchedLedge ||= contact.ny < -.4;
        if ( impactSpeed >= rules.wallFatal )
        {
            if ( !world.landing?.damageReason )
            {
                world.impactMomentum += LANDER_MASS * impactSpeed;
            }
            if ( contact.isFoot )
            {
                emitFootContact ( world, contact.side, contact.footSide, impactSpeed, impactSpeed );
                emitFootDust ( world, contact, impactSpeed, impactSpeed );
            }
            else
            {
                emitHullContact ( world, contact.side, impactSpeed, impactSpeed );
            }
            contactEffects ( world, contact, impactSpeed, 0, true );
            if ( world.mode === "settling" )
            {
                world.landing.damageReason ??= "The lander struck the wall at a destructive speed after touchdown.";
            }
            else
            {
                impact ( world, "Canyon wall impact at " + impactSpeed.toFixed ( 1 ) + " m/s normal speed destroyed the lander." );
                return;
            }
        }
        else if ( contact.side === "service" )
        {
            registerPadTouchdown ( world, contact );
        }
        else
        {
            canyonSpeed = Math.max ( canyonSpeed, impactSpeed );
        }
        const result = applyContactImpulse ( world, contact );
        if ( contact.isFoot )
        {
            emitFootContact ( world, contact.side, contact.footSide, result.normal, result.impulse );
            emitFootDust ( world, contact, result.normal, result.impulse );
        }
        else
        {
            emitHullContact ( world, contact.side, result.normal, result.impulse );
        }
        // A millimetre-scale gap under a resting foot causes recurring drops, contact sounds
        // and rockfalls. Use only the numerical clearance on a near-horizontal ledge.

        const correction = contact.depth + ( contact.ny < -.995 ? .00001 : .003 );
        ship.x += contact.nx * correction;
        ship.y += contact.ny * correction;
        if ( ( result.normal > .15 || result.tangent > 1.6 ) && result.impulse > .006 && world.age - world.contactFx [ contact.side ] > .105 )
        {
            world.contactFx [ contact.side ] = world.age;
            contactEffects ( world, contact, result.normal, result.tangent, false );
            // Contact audio is independent of the sparks/rockfall throttle.
        }
    }
    applyCanyonDamage ( world, canyonSpeed );
    if ( world.mode === "crashed" )
    {
        return;
    }
    // A multi-point wall collision can place the mesh over a newly ejected
    // rock during a later positional correction in this very same solver step.
    // Treat that as a birth overlap too, not a second physical collision.
    if ( world.nextRockId !== firstContactRock )
    {
        for ( const particle of world.particles )
        {
            if ( particle.kind === "rock" && particle.rockId >= firstContactRock &&
                ( rockLanderContact ( world, particle )?.depth ?? 0 ) > 1e-7 )
            {
                particle.awaitingLanderClearance = true;
            }
        }
    }
    const contacts = floorContacts ( world, FLOOR_CONTACT_SLOP );
    const touching = contacts.filter ( point => point.depth >= -1e-8 );
    if ( touching.length )
    {
        const surface = touching.find ( point => point.side !== "side" );
        const hardest = touching.reduce ( ( first, next ) => next.approach > first.approach ? next : first );
        const tooFast = surface && world.mode === "flight" && ship.vy > rules.maxDescent;
        if ( tooFast || hardest.approach >= rules.floorFatal )
        {
            world.impactMomentum += LANDER_MASS * hardest.approach;
            for ( const contact of touching )
            {
                const { side, footSide, approach } = contact;
                if ( footSide )
                {
                    emitLandingGearContact ( world, contact, approach );
                }
                else
                {
                    emitHullContact ( world, side, approach, approach );
                }
            }
            impact ( world, tooFast ? "Touchdown descent speed " + ship.vy.toFixed ( 2 ) + " m/s exceeded the " +
                rules.maxDescent + " m/s limit." : "The impact destroyed the lander." );
            return;
        }
        for ( const contact of touching )
        {
            if ( contact.side === "pad" )
            {
                registerPadTouchdown ( world, contact );
            }
        }
        if ( world.mode === "flight" && surface )
        {
            beginTouchdown ( world );
        }
        if ( world.landing )
        {
            world.landing.groundImpactSpeed = Math.max ( world.landing.groundImpactSpeed ?? 0, hardest.approach );
        }
        solveFloorContacts ( world, contacts );
        if ( world.mode === "crashed" )
        {
            return;
        }
    }
    if ( world.mode === "settling" || touchedLedge || world.ledgeRest || !canThrust ( ship ) )
    {
        checkLandingRest ( world, dt );
    }
}

export { impact, resolveCollision };
