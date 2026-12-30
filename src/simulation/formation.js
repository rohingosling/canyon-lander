//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Convex rock formations, their outward normals and shared polygon contact geometry.
//-------------------------------------------------------------------------------------------------

import { clamp } from '../game/math.js';

const cache         = new WeakMap();
const NO_FORMATIONS = Object.freeze ( [] );

//-------------------------------------------------------------------------------------------------

function outlineBounds ( outline )
{
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for ( const vertex of outline )
    {
        minX = Math.min ( minX, vertex.x );
        maxX = Math.max ( maxX, vertex.x );
        minY = Math.min ( minY, vertex.y );
        maxY = Math.max ( maxY, vertex.y );
    }
    return { minX, maxX, minY, maxY };
}

//-------------------------------------------------------------------------------------------------
// Each static polygon runs clockwise in the game's downward-positive coordinate system.

function formationShapes ( terrain )
{
    const { formations } = terrain;
    if ( !formations?.length )
    {
        return NO_FORMATIONS;
    }
    let shapes = cache.get ( formations );
    if ( shapes?.length !== formations.length )
    {
        shapes = formations.map ( outline =>
        {
            const edges = outline.map ( ( a, i ) =>
            {
                const b      = outline [ ( i + 1 ) % outline.length ];
                const dx     = b.x - a.x;
                const dy     = b.y - a.y;
                const length = Math.hypot ( dx, dy );
                return { a, dx, dy, length, nx: dy / length, ny: -dx / length };
            } );
            const metal = terrain.serviceStops?.some ( site => site.outline === outline || site.supports.includes ( outline ) );
            return { ...outlineBounds ( outline ), outline, edges, metal };
        } );
        cache.set ( formations, shapes );
    }
    return shapes;
}

//-------------------------------------------------------------------------------------------------

function boundsOverlap ( shape, bounds, slop, x = 0, y = 0 )
{
    return shape.maxX >= bounds.minX + x - slop && shape.minX <= bounds.maxX + x + slop &&
           shape.maxY >= bounds.minY + y - slop && shape.minY <= bounds.maxY + y + slop;
}

//-------------------------------------------------------------------------------------------------

function nearFormation ( terrain, bounds, x, y, slop )
{
    return formationShapes ( terrain ).some ( shape => boundsOverlap ( shape, bounds, slop, x, y ) );
}

//-------------------------------------------------------------------------------------------------
// A point is inside every half-plane of a convex formation. For a finite grain also test
// distance to the closest point on the actual segment, including its rounded end caps.

function insideFormation ( terrain, x, y, radius = 0 )
{
    for ( const shape of formationShapes ( terrain ) )
    {
        if ( x < shape.minX - radius || x > shape.maxX + radius || y < shape.minY - radius || y > shape.maxY + radius )
        {
            continue;
        }
        let inside = true;
        for ( const { a, nx, ny, length } of shape.edges )
        {
            const dx       = x - a.x;
            const dy       = y - a.y;
            const distance = dx * nx + dy * ny;
            if ( distance > radius + 1e-9 )
            {
                inside = false;
                break;
            }
            if ( distance > 1e-9 )
            {
                inside = false;
                const along = -dx * ny + dy * nx;
                const gap   = along - clamp ( along, 0, length );
                if ( distance * distance + gap * gap <= radius * radius + 1e-12 )
                {
                    return true;
                }
            }
        }
        if ( inside )
        {
            return true;
        }
    }
    return false;
}

//-------------------------------------------------------------------------------------------------
// Test the separating axes of both convex outlines, including containment. The normal
// points in the direction the body must move to clear the target.

function convexContact ( bodyVertices, targetVertices, slop = 0 )
{
    let bestDepth   = Infinity;
    let bestX       = 0;
    let bestY       = 0;
    let bodyPlane   = 0;
    let targetPlane = 0;
    for ( let side = 0; side < 2; side++ )
    {
        const outline = side === 0 ? bodyVertices : targetVertices;
        for ( let i = 0; i < outline.length; i++ )
        {
            const q      = outline [ i ];
            const r      = outline [ i + 1 === outline.length ? 0 : i + 1 ];
            const dx     = r.x - q.x;
            const dy     = r.y - q.y;
            const length = Math.hypot ( dx, dy );
            if ( length < 1e-10 )
            {
                continue;
            }
            const nx      = dy / length;
            const ny      = -dx / length;
            let bodyMin   = Infinity;
            let bodyMax   = -Infinity;
            let targetMin = Infinity;
            let targetMax = -Infinity;
            for ( let j = 0; j < bodyVertices.length; j++ )
            {
                const point = bodyVertices [ j ];
                const d     = point.x * nx + point.y * ny;
                bodyMin     = Math.min ( bodyMin, d );
                bodyMax     = Math.max ( bodyMax, d );
            }
            for ( let j = 0; j < targetVertices.length; j++ )
            {
                const point = targetVertices [ j ];
                const d     = point.x * nx + point.y * ny;
                targetMin   = Math.min ( targetMin, d );
                targetMax   = Math.max ( targetMax, d );
            }
            const positiveDepth = targetMax - bodyMin;
            const negativeDepth = bodyMax - targetMin;
            if ( positiveDepth < -slop - 1e-9 || negativeDepth < -slop - 1e-9 )
            {
                return null;
            }
            const depth = Math.min ( positiveDepth, negativeDepth );
            if ( depth < bestDepth )
            {
                // The two support planes are already known on this axis.
                // Reversing the normal also reverses the projection extrema.

                const reverse = negativeDepth < positiveDepth;
                bestDepth     = depth;
                bestX         = reverse ? -nx : nx;
                bestY         = reverse ? -ny : ny;
                bodyPlane     = reverse ? -bodyMax : bodyMin;
                targetPlane   = reverse ? -targetMin : targetMax;
            }
        }
    }
    if ( bestDepth === Infinity )
    {
        return null;
    }
    const nx = bestX;
    const ny = bestY;
    const tx = -ny;
    const ty = nx;
    // Choose the common tangent coordinate of the colliding support features.
    // The contact point (rx, ry) lies on the target in the supplied coordinate frame.
    const supports = ( outline, plane ) =>
    {
        let lowerBound = Infinity;
        let upperBound = -Infinity;
        for ( const vertex of outline )
        {
            if ( Math.abs ( vertex.x * nx + vertex.y * ny - plane ) < 1e-7 )
            {
                const t    = vertex.x * tx + vertex.y * ty;
                lowerBound = Math.min ( lowerBound, t );
                upperBound = Math.max ( upperBound, t );
            }
        }
        return {
            lo: lowerBound,
            hi: upperBound
        };
    };
    const bodySupport   = supports ( bodyVertices, bodyPlane );
    const targetSupport = supports ( targetVertices, targetPlane );
    const lowerBound    = Math.max ( bodySupport.lo, targetSupport.lo );
    const upperBound    = Math.min ( bodySupport.hi, targetSupport.hi );
    const t             = lowerBound <= upperBound
        ? ( lowerBound + upperBound ) / 2
        : clamp ( ( bodySupport.lo + bodySupport.hi ) / 2, targetSupport.lo, targetSupport.hi );
    return {
        nx,
        ny,
        depth: bestDepth,
        rx: nx * targetPlane + tx * t,
        ry: ny * targetPlane + ty * t
    };
}

//-------------------------------------------------------------------------------------------------
// Prefer the exposed face at a join. A body born completely inside overlapping shapes
// still needs a correction if all its contacts are internal.

function formationContact ( terrain, outline, slop = 0, bounds = null )
{
    if ( !terrain.formations?.length )
    {
        return null;
    }
    bounds ??= outlineBounds ( outline );
    let best     = null;
    let internal = null;
    for ( const shape of formationShapes ( terrain ) )
    {
        if ( !boundsOverlap ( shape, bounds, slop ) )
        {
            continue;
        }
        const hit = convexContact ( outline, shape.outline, slop );
        if ( !hit )
        {
            continue;
        }
        const { rx: x, ry: y, nx, ny, depth } = hit;
        const contact = { x, y, nx, ny, depth, side: shape.metal ? "service" : nx >= 0 ? "l" : "r" };
        if ( insideFormation ( terrain, x + nx * 1e-5, y + ny * 1e-5 ) )
        {
            if ( !internal || depth > internal.depth )
            {
                internal = contact;
            }
        }
        else if ( !best || depth > best.depth )
        {
            best = contact;
        }
    }
    return best && ( !internal || best.depth >= 0 || internal.depth <= 0 ) ? best : internal;
}

export { convexContact, formationContact, formationShapes, insideFormation, nearFormation, outlineBounds };
