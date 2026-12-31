//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Clip jets, shield rocks and locate exhaust impacts on exposed terrain.
//-------------------------------------------------------------------------------------------------

import { clamp } from '../game/math.js';
import { formationShapes, insideFormation } from './formation.js';
import { activeJets } from './jets.js';
import { surfaceSegments } from './surface.js';
import { groundAt, wallSegmentIndex, walls } from './terrain.js';

//-------------------------------------------------------------------------------------------------
// Find the nearest front face along a unit ray. A nozzle inside solid terrain is fully blocked.
// The original splash ignores grazing incidence, but even a glancing obstruction shields a rock.

function terrainHit ( terrain, startX, startY, dx, dy, reach, minimumIncidence = 0 )
{
    const { points } = terrain;
    const endX       = startX + dx * reach;
    const endY       = startY + dy * reach;
    const section    = walls ( terrain, startY );
    if ( insideFormation ( terrain, startX, startY ) || startY >= 0 &&
        ( startY >= groundAt ( terrain, startX ) || startX < section.l || startX > section.r ) )
    {
        return { x: startX, y: startY, distance: 0 };
    }
    const cross = ( ax, ay, bx, by ) => ax * by - ay * bx;
    let best    = null;

    function consider ( t, x, y, nx, ny, side, edgeStart, edgeEnd )
    {
        const incidence = -( dx * nx + dy * ny );
        // Coplanar metal and rock can differ by a rounding error along an oblique ray.
        // Keep the exposed metal face so braking cannot dislodge gravel through a deck.

        if ( t < -1e-7 || t > reach + 1e-7 || incidence <= minimumIncidence || best && t >= best.distance - 1e-7 )
        {
            return;
        }
        best = { x, y, nx, ny, dx, dy, side, incidence, distance: t, edgeStart, edgeEnd };
    }
    function intersect ( x, y, width, height, nx, ny, side )
    {
        const denominator = cross ( dx, dy, width, height );
        if ( Math.abs ( denominator ) < 1e-9 )
        {
            return;
        }
        const u = cross ( x - startX, y - startY, dx, dy ) / denominator;
        if ( u < -1e-7 || u > 1 + 1e-7 )
        {
            return;
        }
        const t = cross ( x - startX, y - startY, width, height ) / denominator;
        consider ( t, startX + dx * t, startY + dy * t, nx, ny, side, x, x + width );
    }

    // A ray may approach the underside of a suspended rock from below.
    // Test the full finite segment and keep the nearest face across all solids.

    for ( const shape of formationShapes ( terrain ) )
    {
        if ( shape.maxX < Math.min ( startX, endX ) || shape.minX > Math.max ( startX, endX ) ||
             shape.maxY < Math.min ( startY, endY ) || shape.minY > Math.max ( startY, endY ) )
        {
            continue;
        }
        for ( const edge of shape.edges )
        {
            const side = shape.metal ? "service" : edge.nx >= 0 ? "l" : "r";
            intersect ( edge.a.x, edge.a.y, edge.dx, edge.dy, edge.nx, edge.ny, side );
        }
    }

    // A tilted nozzle can hit the side of the raised pad or rising slate
    // even when the ray points horizontally or slightly upwards.

    for ( const { a, b, nx, ny, kind } of surfaceSegments ( terrain ) )
    {
        if ( Math.min ( a.y, b.y ) <= Math.max ( startY, endY ) + 1e-7 )
        {
            intersect ( a.x, a.y, b.x - a.x, b.y - a.y, nx, ny, kind );
        }
    }
    if ( dy > minimumIncidence )
    {
        const rimDistance = -startY / dy;
        const rimX        = startX + dx * rimDistance;
        if ( rimX < points [ 0 ].l || rimX > points [ 0 ].r )
        {
            consider ( rimDistance, rimX, 0, 0, -1, "rim" );
        }
    }
    const low  = Math.max ( 0, Math.min ( startY, endY ) );
    const high = Math.min ( terrain.depth, Math.max ( startY, endY ) );
    if ( low <= high )
    {
        for ( let i = wallSegmentIndex ( terrain, low ); i < points.length - 1 && points [ i ].y <= high + 1e-7; i++ )
        {
            const a  = points [ i ];
            const b  = points [ i + 1 ];
            const sy = b.y - a.y;
            for ( const side of [ "l", "r" ] )
            {
                const sx     = b [ side ] - a [ side ];
                const normal = ( side === "l" ? 1 : -1 ) / Math.hypot ( sx, sy );
                intersect ( a [ side ], a.y, sx, sy, sy * normal, -sx * normal, side );
            }
        }
    }
    return best;
}

//-------------------------------------------------------------------------------------------------
function jetTerrainHit ( terrain, jet )
{
    return terrainHit ( terrain, jet.x, jet.y, jet.dx, jet.dy, jet.reach );
}

//-------------------------------------------------------------------------------------------------
function unobstructed ( terrain, x, y, targetX, targetY )
{
    const dx     = targetX - x;
    const dy     = targetY - y;
    const length = Math.hypot ( dx, dy );
    return !terrainHit ( terrain, x, y, dx / ( length || 1 ), dy / ( length || 1 ), length );
}

//-------------------------------------------------------------------------------------------------
// The existing terrain splash and gravel release come from the bright core only. Keep the
// centre and two slightly inset peripheral rays, including their original grazing threshold.

function mainPlumeTerrainHit ( terrain, craft, jet )
{
    if ( !craft.main )
    {
        return null;
    }
    const { x, y, dx, dy, coreLength } = jet ?? activeJets ( craft ) [ 0 ];
    let best = null;
    for ( const offset of [ 0, -.24, .24 ] )
    {
        const hit = terrainHit ( terrain, x + dy * offset, y - dx * offset, dx, dy, coreLength - Math.abs ( offset ), .015 );
        if ( hit?.side && ( !best || hit.distance < best.distance - .12 ) )
        {
            best = hit;
        }
    }
    if ( best )
    {
        const wall    = best.side === "l" || best.side === "r";
        const falloff = clamp ( ( coreLength - best.distance ) / 1.6 + .13, .13, 1 );
        best.strength = falloff * ( wall ? .45 + .55 * best.incidence : 1 );

        // The splash API reports axial distance from the craft centre.

        best.distance = ( best.x - craft.x ) * dx + ( best.y - craft.y ) * dy;
    }
    return best;
}

//-------------------------------------------------------------------------------------------------
// Treat a grain that overlaps either vertical end of the plinth as touching
// the pad. Its centre may still be above the lower slate on the other side.

function particleGroundY ( terrain, x, radius )
{
    const { pad } = terrain;
    return x + radius >= pad.left && x - radius <= pad.right ? pad.y : groundAt ( terrain, x );
}

//-------------------------------------------------------------------------------------------------
function plumeParticleOrigin ( terrain, hit, radius, tangentOffset )
{
    const tx = -hit.ny;
    const ty = hit.nx;
    let x    = hit.x + hit.nx * ( radius + .07 ) + tx * tangentOffset;
    let y    = hit.y + hit.ny * ( radius + .07 ) + ty * tangentOffset;
    if ( y >= 0 )
    {
        const section   = walls ( terrain, y );
        const corrected = clamp ( x, section.l + radius + .035, section.r - radius - .035 );
        // The nudge handles a chipped corner without spawning through a ledge.
        if ( Math.abs ( corrected - x ) > .7 )
        {
            return null;
        }
        x = corrected;
        const lowestOrigin = particleGroundY ( terrain, x, radius ) - radius - .025;
        if ( y - lowestOrigin > .7 )
        {
            return null;
        }
        y = Math.min ( y, lowestOrigin );
    }
    else if ( hit.side === "rim" )
    {
        y = Math.min ( -radius - .025, y );
    }
    if ( insideFormation ( terrain, x, y, radius ) )
    {
        return null;
    }
    return {
        x,
        y
    };
}

export { jetTerrainHit, mainPlumeTerrainHit, particleGroundY, plumeParticleOrigin, terrainHit, unobstructed };
