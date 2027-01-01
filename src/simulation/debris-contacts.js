//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Pair contacts between loose rocks and the lander's detached components.
//-------------------------------------------------------------------------------------------------

import { STEP }                                   from '../game/constants.js';
import { wreckageParts }                          from '../game/lander.js';
import { clamp, lerp, normalizeAngle }            from '../game/math.js';
import { WRECKAGE_QUIET_SPEED, rockRestitution }  from './contacts.js';
import { debrisRadius, debrisShape }              from './debris-shape.js';
import { convexContact }                          from './formation.js';

// Keep references between bodies out of render snapshots and replay recordings.

const birthOverlaps = new WeakMap();
const cabinContacts = new WeakMap();
const chipContacts  = new WeakMap();
const supports      = new WeakMap();

const CABIN_CLEARANCE = .015; // Same 15 mm gap as a rock clearing the intact hull.

// A rapid chain of contacts transmits one impact through a pile. Applying the full
// energy loss at every link traps dense groups in repeated overlap corrections.

const ROCK_CHAIN_SECONDS = .050 + 1e-9;    // Include the sixth 120 Hz tick despite substep roundoff.

//-------------------------------------------------------------------------------------------------
function pairContact ( first, second, slop = 0 )
{
    const reach = debrisRadius ( first ) + debrisRadius ( second ) + slop;
    if ( Math.abs ( first.x - second.x ) > reach || Math.abs ( first.y - second.y ) > reach )
    {
        return null;
    }
    return convexContact ( debrisShape ( first ).outline, debrisShape ( second ).outline, slop );
}

//-------------------------------------------------------------------------------------------------
// Metal chips are visual particles. Scale the instrument cue by their area
// without adding mass to the wreckage or changing either trajectory.

const CHIP_MASS_FACTOR = 500; // Effective kg per square metre of nominal radius.

function recordChipContact ( world, chip, cabin, initial )
{
    let contact = pairContact ( chip, cabin, CABIN_CLEARANCE );
    if ( !contact )
    {
        chipContacts.delete ( chip );
        return;
    }
    const state = chipContacts.get ( chip );
    if ( state === "touching" || contact.depth <= 0 )
    {
        return;
    }

    // The blast starts just 10 cm below the cabin. Where the chip already
    // overlaps the hull, wait for its centre to cross inward or fly clear.

    if ( initial || state === "launch" )
    {
        contact = convexContact ( [ chip ], debrisShape ( cabin ).outline );
        if ( initial )
        {
            chipContacts.set ( chip, contact ? "touching" : "launch" );
            return;
        }
        if ( !contact )
        {
            return;
        }
    }
    chipContacts.set ( chip, "touching" );
    const { nx, ny, rx, ry } = contact;
    const chipArm  = ( rx - chip.x ) * ny - ( ry - chip.y ) * nx;
    const cabinArm = ( rx - cabin.x ) * ny - ( ry - cabin.y ) * nx;
    const approach = ( cabin.vx - chip.vx ) * nx + ( cabin.vy - chip.vy ) * ny +
        cabin.omega * cabinArm - ( chip.spin ?? 0 ) * chipArm;
    if ( approach >= WRECKAGE_QUIET_SPEED )
    {
        world.impactMomentum += CHIP_MASS_FACTOR * chip.size ** 2 * approach;
    }
}

//-------------------------------------------------------------------------------------------------
// Rigid bodies finish their tick before chips move. Sample the cabin at each
// chip substep, including its original pose when the explosion starts.

function trackChipImpacts ( world )
{
    const cabin = world.wreckage.find ( piece => !piece.lost && wreckageParts [ piece.part ].name === "crew cabin" );
    if ( !cabin )
    {
        return null;
    }
    const { x, y, angle, vx, vy, omega } = cabin;
    const pose = { part: cabin.part };
    return ( chip, fraction ) =>
    {
        if ( cabin.lost )
        {
            return;
        }
        pose.x     = lerp ( x, cabin.x, fraction );
        pose.y     = lerp ( y, cabin.y, fraction );
        pose.angle = angle + normalizeAngle ( cabin.angle - angle ) * fraction;
        pose.vx    = lerp ( vx, cabin.vx, fraction );
        pose.vy    = lerp ( vy, cabin.vy, fraction );
        pose.omega = lerp ( omega, cabin.omega, fraction );
        recordChipContact ( world, chip, pose, fraction === 0 );
    };
}

//-------------------------------------------------------------------------------------------------
// A single cliff impact can launch several stones from one point. The front and
// rear landing legs also overlap in projection at breakup. Only the intersecting
// pairs are exempt, and only until their actual polygons first separate.

function registerDebris ( world, body )
{
    function remember ( other )
    {
        if ( pairContact ( body, other )?.depth > 1e-9 )
        {
            if ( !birthOverlaps.has ( body ) )
            {
                birthOverlaps.set ( body, new Set() );
            }
            birthOverlaps.get ( body ).add ( other );
        }
    }
    for ( const other of world.particles )
    {
        if ( other.kind === "rock" )
        {
            remember ( other );
        }
    }
    for ( const other of world.wreckage ?? [] )
    {
        if ( !other.lost )
        {
            remember ( other );
        }
    }
}

//-------------------------------------------------------------------------------------------------
function refreshOverlaps ( body )
{
    // Wait for a real gap before this body can shake the cabin again.
    // The solver may correct the same pair several times within a substep.

    const cabin = cabinContacts.get ( body );
    if ( cabin && ( cabin.lost || body.lost || !pairContact ( body, cabin, CABIN_CLEARANCE ) ) )
    {
        cabinContacts.delete ( body );
    }

    const pending = birthOverlaps.get ( body );
    if ( !pending )
    {
        return;
    }
    for ( const other of pending )
    {
        if ( other.lost || !( pairContact ( body, other )?.depth > 1e-9 ) )
        {
            pending.delete ( other );
        }
    }
    if ( !pending.size )
    {
        birthOverlaps.delete ( body );
    }
}

//-------------------------------------------------------------------------------------------------
function sleeping ( body )
{
    return body.resting || body.asleep;
}

function wakeRock ( rock )
{
    // A hull impact can trigger a blast in the middle of a sweep. Reconsider
    // newly active neighbours even before their positions have changed.

    if ( rock.resting )
    {
        debrisShape ( rock ).lastChanged = Infinity;
    }
    rock.resting     = false;
    rock.restTime    = 0;
    rock.restSurface = null;
    supports.delete ( rock );
}

function wakeDebris ( body )
{
    if ( body.part === undefined )
    {
        wakeRock ( body );
    }
    else
    {
        body.asleep = false;
        body.still  = 0;
        supports.delete ( body );
    }
}

//-------------------------------------------------------------------------------------------------
function rememberSupport ( body, other )
{
    if ( supports.get ( body )?.other !== other )
    {
        supports.set ( body, { other, contact: null, loadRevision: 0, supportRevision: 0 } );
    }
}

//-------------------------------------------------------------------------------------------------
// A piece wedged in loose gravel can be stationary while the supporting
// stones still rock slightly. Check both the current gap and support motion
// so a real knock or loss of support still releases the load.

function debrisSupport ( body )
{
    const support = supports.get ( body );
    if ( !support )
    {
        return null;
    }
    const other = support.other;
    const quiet = sleeping ( other ) || ( body.part !== undefined && Math.hypot ( other.vx, other.vy ) < .17 &&
        Math.abs ( other.omega ?? other.spin ) * debrisRadius ( other ) < .17 );
    if ( !other.lost && quiet )
    {
        // Reuse an exact contact only while both poses match. A blast, moving
        // support or separation correction invalidates it before this check.

        const loadShape    = debrisShape ( body );
        const supportShape = debrisShape ( other );
        if ( support.loadRevision === loadShape.revision && support.supportRevision === supportShape.revision )
        {
            return support.contact;
        }
        const contact = pairContact ( body, other, body.part === undefined ? .002 : .015 );
        if ( contact && contact.ny < -.5 )
        {
            support.loadRevision    = loadShape.revision;
            support.supportRevision = supportShape.revision;
            support.contact         = contact;
            return contact;
        }
    }
    supports.delete ( body );
    if ( sleeping ( body ) )
    {
        wakeDebris ( body );
    }
    return null;
}

//-------------------------------------------------------------------------------------------------
function applyImpulse ( body, impulse, nx, ny, arm, mass, inertia )
{
    if ( sleeping ( body ) )
    {
        wakeDebris ( body );
    }
    body.vx += impulse * nx / mass;
    body.vy += impulse * ny / mass;
    if ( body.part === undefined )
    {
        body.spin += impulse * arm / inertia;
    }
    else
    {
        body.omega += impulse * arm / inertia;
    }
}

//-------------------------------------------------------------------------------------------------
// One strike per incoming body until the two outlines separate.

function registerCabinStrike ( cabin, striker, momentum, onCabinImpact )
{
    if ( cabinContacts.get ( striker ) !== cabin )
    {
        cabinContacts.set ( striker, cabin );
        onCabinImpact ( striker, momentum );
    }
}

//-------------------------------------------------------------------------------------------------
// The normal points from the second polygon into the first. Both angular impulses
// use the same contact point. Only collisions involving metal apply friction.

function resolvePair ( left, right, contact, onCabinImpact )
{
    const { nx, ny, rx, ry, depth } = contact;
    const first         = left.body;
    const second        = right.body;
    const firstPart     = wreckageParts [ first.part ];
    const secondPart    = wreckageParts [ second.part ];
    const firstMass     = firstPart?.mass ?? first.mass;
    const secondMass    = secondPart?.mass ?? second.mass;
    const firstInertia  = firstPart ? firstPart.inertia * firstMass : first.inertia;
    const secondInertia = secondPart ? secondPart.inertia * secondMass : second.inertia;
    const firstArm      = ( rx - first.x ) * ny - ( ry - first.y ) * nx;
    const secondArm     = ( rx - second.x ) * ny - ( ry - second.y ) * nx;
    const approach      = ( second.vx - first.vx ) * nx + ( second.vy - first.vy ) * ny +
        ( second.omega ?? second.spin ) * secondArm - ( first.omega ?? first.spin ) * firstArm;

    // Leave a sleeping support in place under a quiet load. Metal wedged
    // between neighbours can also receive small lateral contact impulses.

    const metal       = firstPart || secondPart;
    const fixedFirst  = sleeping ( first ) && ( metal ? approach < .32 : approach < .17 && ny > .5 );
    const fixedSecond = sleeping ( second ) && ( metal ? approach < .32 : approach < .17 && ny < -.5 );
    const inverseMass = ( fixedFirst ? 0 : 1 / firstMass ) + ( fixedSecond ? 0 : 1 / secondMass );
    if ( ny > .5 && ( fixedFirst || secondPart && !fixedSecond && Math.abs ( approach ) < .32 ) )
    {
        rememberSupport ( second, first );
    }
    if ( ny < -.5 && ( fixedSecond || firstPart && !fixedFirst && Math.abs ( approach ) < .32 ) )
    {
        rememberSupport ( first, second );
    }
    if ( approach > 0 )
    {
        // Use the incoming body's mass and the closing speed before rebound.
        // Either participant can be the cabin as the sweep order changes.

        if ( onCabinImpact && metal && approach >= WRECKAGE_QUIET_SPEED )
        {
            if ( firstPart?.name === "crew cabin" )
            {
                registerCabinStrike ( first, second, secondMass * approach, onCabinImpact );
            }
            else if ( secondPart?.name === "crew cabin" )
            {
                registerCabinStrike ( second, first, firstMass * approach, onCabinImpact );
            }
        }

        function impulseAlong ( dx, dy, firstLever, secondLever, change, limit = Infinity )
        {
            const effective = inverseMass + ( fixedFirst ? 0 : firstLever ** 2 / firstInertia ) +
                ( fixedSecond ? 0 : secondLever ** 2 / secondInertia );
            const impulse = clamp ( change / effective, -limit, limit );
            if ( !fixedFirst )
            {
                applyImpulse ( first, impulse, dx, dy, firstLever, firstMass, firstInertia );
            }
            if ( !fixedSecond )
            {
                applyImpulse ( second, -impulse, dx, dy, secondLever, secondMass, secondInertia );
            }
            return impulse;
        }
        const restitution = metal ? ( approach > .8 ? .24 : 0 ) :
            rockRestitution ( approach, left.chainTime > 0 || right.chainTime > 0 );
        const impulse     = impulseAlong ( nx, ny, firstArm, secondArm, ( 1 + restitution ) * approach );
        if ( metal )
        {
            // Match the friction limit of metal on terrain. Compute slip after
            // the normal impulse because an off-centre hit changes both spins.

            const firstTangent  = ( rx - first.x ) * nx + ( ry - first.y ) * ny;
            const secondTangent = ( rx - second.x ) * nx + ( ry - second.y ) * ny;
            const slip          = ( first.vx - second.vx ) * ny + ( second.vy - first.vy ) * nx +
                ( second.omega ?? second.spin ) * secondTangent - ( first.omega ?? first.spin ) * firstTangent;
            impulseAlong ( -ny, nx, firstTangent, secondTangent, slip, .62 * impulse );
        }
        else
        {
            left.chainTime = right.chainTime = ROCK_CHAIN_SECONDS;
        }
    }
    // Correct overlap without changing either velocity. Moving along the normal
    // leaves both normal lever arms unchanged.

    const correction = ( depth + .0001 ) / inverseMass;
    if ( !fixedFirst )
    {
        first.x += nx * correction / firstMass;
        first.y += ny * correction / firstMass;
    }
    if ( !fixedSecond )
    {
        second.x -= nx * correction / secondMass;
        second.y -= ny * correction / secondMass;
    }
}

//-------------------------------------------------------------------------------------------------
// Corrections usually move only a few neighbours past one another. Insertion
// sort restores their order on later passes and preserves ties from the last pass.

function restoreSweepOrder ( shapes )
{
    for ( let i = 1; i < shapes.length; i++ )
    {
        const shape = shapes [ i ];
        let j       = i;
        while ( j > 0 && shapes [ j - 1 ].sweepStart > shape.sweepStart )
        {
            shapes [ j ] = shapes [ j - 1 ];
            j--;
        }
        shapes [ j ] = shape;
    }
}

//-------------------------------------------------------------------------------------------------
// Each word holds 32 consecutive sweep entries for one metre of height. Distant
// bands can share a word because the exact bounds still decide each contact.
// The last word in each block marks entries that every row must visit.

const SWEEP_STRIDE       = 33;
const MIN_INDEXED_BODIES = 128;    // For short sweeps, visiting neighbours directly costs less.

function indexHeightBands ( shapes, bands )
{
    bands.fill ( 0 );
    for ( let i = 0; i < shapes.length; i++ )
    {
        const shape  = shapes [ i ];
        const start  = Math.floor ( shape.minY );
        const end    = Math.floor ( shape.maxY );
        const offset = ( i >>> 5 ) * SWEEP_STRIDE;
        const bit    = 1 << ( i & 31 );
        if ( end - start > 1 )
        {
            bands [ offset + 32 ] |= bit;
        }
        else
        {
            bands [ offset + ( start & 31 ) ] |= bit;
            bands [ offset + ( end & 31 ) ]   |= bit;
        }
    }
}

//-------------------------------------------------------------------------------------------------
function nextCandidate ( bands, index, left )
{
    const start = Math.floor ( left.minY );
    const end   = Math.floor ( left.maxY );
    if ( end - start > 1 )
    {
        return index;
    }
    const offset = ( index >>> 5 ) * SWEEP_STRIDE;
    const hits   = bands [ offset + ( start & 31 ) ] | bands [ offset + ( end & 31 ) ] | bands [ offset + 32 ];

    // Always test the last horizontal bound in a block before skipping to the next.
    // Clear earlier positions, then isolate the lowest set bit to preserve sweep order.

    const remaining = ( hits | 0x80000000 ) & ( -1 << ( index & 31 ) );
    return ( index & ~31 ) + 31 - Math.clz32 ( remaining & -remaining );
}

//-------------------------------------------------------------------------------------------------
// Sweep in the original radius order, but reject disjoint polygon bounds before
// looking up overlap exemptions or testing edges. Update both bounds immediately
// because a correction can push either participant into its next neighbour.

function resolveDebrisContacts ( bodies, resolveSurfaces, dt = STEP, onCabinImpact )
{
    let active = false;
    for ( const body of bodies )
    {
        refreshOverlaps ( body );
        active ||= !body.lost && !sleeping ( body );
    }
    if ( !active )
    {
        return;
    }
    const shapes = bodies.map ( body =>
    {
        const shape       = debrisShape ( body );
        shape.lastChanged = -1;
        if ( shape.chainTime > 0 )
        {
            shape.chainTime -= dt;
        }
        return shape;
    } );
    shapes.sort ( ( first, second ) => first.sweepStart - second.sweepStart );
    const bands = shapes.length >= MIN_INDEXED_BODIES ? new Int32Array ( Math.ceil ( shapes.length / 32 ) * SWEEP_STRIDE ) : null;
    for ( let pass = 0; pass < 8; pass++ )
    {
        let lastDisplaced = -1;
        let nextChanged   = 0;
        if ( pass )
        {
            restoreSweepOrder ( shapes );
        }
        if ( bands )
        {
            indexHeightBands ( shapes, bands );
        }
        for ( let i = 0; i < shapes.length; i++ )
        {
            const left = shapes [ i ];
            // Two unchanged shapes need no second test. Beyond the furthest
            // correction in this pass, the next changed index only moves forward.

            if ( pass && i > lastDisplaced )
            {
                nextChanged = Math.max ( nextChanged, i );
                while ( nextChanged < shapes.length && shapes [ nextChanged ].lastChanged < pass - 1 )
                {
                    nextChanged++;
                }
                if ( nextChanged === shapes.length )
                {
                    break;
                }
                if ( shapes [ nextChanged ].sweepStart > left.sweepEnd )
                {
                    continue;
                }
            }
            for ( let j = i + 1; j < shapes.length; j++ )
            {
                if ( bands )
                {
                    j = nextCandidate ( bands, j, left );
                    if ( j >= shapes.length )
                    {
                        break;
                    }
                }
                const right = shapes [ j ];
                if ( right.sweepStart > left.sweepEnd )
                {
                    // A displaced neighbour may temporarily hide another pair
                    // behind it. Revisit this row once order has been restored.

                    if ( right.lastChanged === pass )
                    {
                        left.lastChanged = pass;
                    }
                    break;
                }
                if ( ( left.lastChanged < pass - 1 && right.lastChanged < pass - 1 ) ||
                     left.maxY < right.minY || left.minY > right.maxY || left.maxX < right.minX || left.minX > right.maxX )
                {
                    continue;
                }
                const first  = left.body;
                const second = right.body;
                if ( first.lost || second.lost || ( sleeping ( first ) && sleeping ( second ) ) ||
                     birthOverlaps.get ( first )?.has ( second ) || birthOverlaps.get ( second )?.has ( first ) )
                {
                    continue;
                }
                const contact = convexContact ( left.outline, right.outline );
                if ( contact?.depth > 0 )
                {
                    resolvePair ( left, right, contact, onCabinImpact );
                    resolveSurfaces ( first );
                    resolveSurfaces ( second );
                    debrisShape ( first );
                    debrisShape ( second );
                    if ( bands )
                    {
                        // A correction can break horizontal ordering. Check the moved
                        // entry and the end of the sorted run immediately before it.

                        const bit = 1 << ( j & 31 );
                        bands [ ( j >>> 5 ) * SWEEP_STRIDE + 32 ] |= bit | ( bit >>> 1 );
                    }
                    left.lastChanged = right.lastChanged = pass;
                    lastDisplaced    = Math.max ( lastDisplaced, j );
                }
            }
        }
        if ( lastDisplaced < 0 )
        {
            break;
        }
    }
    // Only the temporary substep list changes order. Particle and replay order stay intact.

    for ( let i = 0; i < shapes.length; i++ )
    {
        bodies [ i ] = shapes [ i ].body;
    }
}

export { debrisSupport, refreshOverlaps, registerDebris, resolveDebrisContacts, trackChipImpacts, wakeRock };
