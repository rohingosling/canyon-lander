//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Exposed slate, ledges and platform edges in metres, with normals facing open space.
//-------------------------------------------------------------------------------------------------

import { outlineBounds } from './formation.js';
import { floorAt }       from './terrain.js';

const surfaces    = new WeakMap();
const SHELF_DEPTH = .5;

//-------------------------------------------------------------------------------------------------
// Replace the buried part of the floor by a solid platform silhouette. A single ordered outline
// serves the rigid bodies, plume rays and exhaust clipping, including both vertical girder ends.

function surfaceSegments ( terrain )
{
    if ( surfaces.has ( terrain ) )
    {
        return surfaces.get ( terrain );
    }
    const { floor, pad } = terrain;
    const points         = [
        ...floor.filter ( point => point.x < pad.left ),
        { x: pad.left,  y: floorAt ( terrain, pad.left ) },
        { x: pad.left,  y: pad.y },
        { x: pad.right, y: pad.y },
        { x: pad.right, y: floorAt ( terrain, pad.right ) },
        ...floor.filter ( point => point.x > pad.right )
    ];
    const segments = [];
    for ( let i = 1; i < points.length; i++ )
    {
        const a      = points [ i - 1 ];
        const b      = points [ i ];
        const dx     = b.x - a.x;
        const dy     = b.y - a.y;
        const length = Math.hypot ( dx, dy );
        const kind   = dx === 0 ? "side" : a.x === pad.left && b.x === pad.right ? "pad" : "slate";
        segments.push ( { a, b, nx: dy / length, ny: -dx / length, kind } );
    }
    surfaces.set ( terrain, segments );
    return segments;
}

//-------------------------------------------------------------------------------------------------
// If the whole outline fits between the endpoints, no edge needs clipping.
// Keep the first vertex at maximum depth so ties give the same lever arm.

function vertexContact ( segment, polygon, slop )
{
    const { a, nx, ny, kind } = segment;
    let depth                 = -Infinity;
    let deepest;
    for ( const point of polygon )
    {
        const distance = ( a.x - point.x ) * nx + ( a.y - point.y ) * ny;
        if ( distance > depth )
        {
            depth   = distance;
            deepest = point;
        }
    }
    return depth >= -slop ? { x: deepest.x + nx * depth, y: deepest.y + ny * depth, nx, ny, depth, side: kind } : null;
}

//-------------------------------------------------------------------------------------------------
// A linear edge can reach its greatest penetration only at a vertex or where it crosses a segment
// endpoint. Clip against the finite face before projecting back onto its plane.

function faceContact ( segment, polygon, slop = 0 )
{
    const { a, b, nx, ny, kind } = segment;
    const axis = kind === "side" ? "y" : "x";
    const low  = Math.min ( a [ axis ], b [ axis ] );
    const high = Math.max ( a [ axis ], b [ axis ] );
    let best   = null;

    function consider ( x, y )
    {
        const depth = ( a.x - x ) * nx + ( a.y - y ) * ny;
        if ( depth >= -slop && ( !best || depth > best.depth ) )
        {
            best = { x: x + nx * depth, y: y + ny * depth, nx, ny, depth, side: kind };
        }
    }

    let previous = polygon.at ( -1 );
    for ( const point of polygon )
    {
        const start = previous [ axis ];
        const end   = point [ axis ];
        if ( end >= low && end <= high )
        {
            consider ( point.x, point.y );
        }
        for ( const edge of [ low, high ] )
        {
            if ( ( start < edge && end > edge ) || ( start > edge && end < edge ) )
            {
                const fraction = ( edge - start ) / ( end - start );
                consider ( previous.x + fraction * ( point.x - previous.x ), previous.y + fraction * ( point.y - previous.y ) );
            }
        }
        previous = point;
    }
    return best;
}

//-------------------------------------------------------------------------------------------------
// A deck corner has two possible directions of escape. Use the shorter correction so a low side
// impact cannot lift an entire body onto the platform. Test the exposed slate independently.

function surfaceContact ( terrain, polygon, slop = 0, bounds = outlineBounds ( polygon ) )
{
    const { minX: left, maxX: right, maxY: bottom } = bounds;
    const segments = surfaceSegments ( terrain );

    // Find the first possible face. Include both vertical ends of the deck
    // at exact equality and keep the original order for corner ties.

    let start = 0;
    let end   = segments.length;
    while ( start < end )
    {
        const middle = ( start + end ) >>> 1;
        if ( left > segments [ middle ].b.x + slop )
        {
            start = middle + 1;
        }
        else
        {
            end = middle;
        }
    }
    let slate    = null;
    let platform = null;
    for ( let i = start; i < segments.length; i++ )
    {
        const segment = segments [ i ];
        const { a, b, kind } = segment;
        if ( right < a.x - slop )
        {
            break;
        }
        const margin = kind === "side" ? slop : 0;
        if ( right < a.x - margin || left > b.x + margin || bottom < Math.min ( a.y, b.y ) - slop )
        {
            continue;
        }
        const contact = kind !== "side" && left >= a.x && right <= b.x
            ? vertexContact ( segment, polygon, slop )
            : faceContact ( segment, polygon, slop );
        if ( !contact )
        {
            continue;
        }
        if ( kind === "slate" )
        {
            if ( !slate || contact.depth > slate.depth )
            {
                slate = contact;
            }
        }
        else if ( !platform || contact.depth < platform.depth || ( kind === "pad" && contact.depth === platform.depth ) )
        {
            platform = contact;
        }
    }
    return !platform || ( slate && slate.depth > platform.depth ) ? slate : platform;
}

//-------------------------------------------------------------------------------------------------
// Check for an overshoot before resolving against the vertical wall below a thin shelf.

function shelfContact ( terrain, polygon, slop = 0, bottom = outlineBounds ( polygon ).maxY )
{
    for ( const shelf of terrain.shelves )
    {
        if ( bottom < shelf.a.y - slop || bottom > shelf.b.y + SHELF_DEPTH )
        {
            continue;
        }
        const hit = faceContact ( shelf, polygon, slop );
        if ( hit && hit.depth < SHELF_DEPTH )
        {
            return hit;
        }
    }
    return null;
}

export { SHELF_DEPTH, shelfContact, surfaceContact, surfaceSegments };
