//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Shared world-space outlines for loose rocks and detached spacecraft components.
//-------------------------------------------------------------------------------------------------

import { wreckageParts } from '../game/lander.js';

// Shared clockwise-on-screen convex silhouette. Drawing and all physical
// contacts use these same local vertices, scaled and rotated by the body.
const ROCK_OUTLINE = Object.freeze ( [
    [ -.8, -.55 ],
    [ .55, -.9 ],
    [ 1, .16 ],
    [ .28, .85 ],
    [ -.72, .56 ]
].map ( Object.freeze ) );
const ROCK_BOUND_RADIUS = Math.max ( ...ROCK_OUTLINE.map ( v => Math.hypot ( ...v ) ) );
const shapeCache        = new WeakMap();

//-------------------------------------------------------------------------------------------------
// Each body owns one mutable outline. A contact correction can move it several times
// in a tick, so refresh the vertices and sweep bounds together on every pose change.
// The cache is separate from the body to keep snapshots independent of the solver.

function debrisShape ( body )
{
    let shape = shapeCache.get ( body );
    if ( shape && shape.x === body.x && shape.y === body.y && shape.angle === body.angle &&
         shape.size === body.size && shape.part === body.part )
    {
        return shape;
    }
    if ( !shape || shape.part !== body.part )
    {
        const local = wreckageParts [ body.part ]?.hull ?? ROCK_OUTLINE;
        shape =
        {
            body, part: body.part, revision: shape?.revision ?? 0,
            outline: local.map ( ( [ localX, localY ] ) => ( { x: 0, y: 0, localX, localY } ) ),
            lastChanged: -1, chainTime: 0
        };
        shapeCache.set ( body, shape );
    }

    // Overlap corrections usually translate a rock without turning it. Retain
    // the scaled rotation but keep the original arithmetic order at each vertex.

    if ( shape.cosine === undefined || shape.angle !== body.angle || shape.size !== body.size )
    {
        const scale  = body.part === undefined ? body.size : 1;
        shape.cosine = Math.cos ( body.angle || 0 ) * scale;
        shape.sine   = Math.sin ( body.angle || 0 ) * scale;
    }
    const c      = shape.cosine;
    const s      = shape.sine;
    const radius = debrisRadius ( body );
    let minX     = Infinity;
    let maxX     = -Infinity;
    let minY     = Infinity;
    let maxY     = -Infinity;
    for ( let i = 0; i < shape.outline.length; i++ )
    {
        const point = shape.outline [ i ];
        point.x     = body.x + point.localX * c - point.localY * s;
        point.y     = body.y + point.localX * s + point.localY * c;
        minX        = Math.min ( minX, point.x );
        maxX        = Math.max ( maxX, point.x );
        minY        = Math.min ( minY, point.y );
        maxY        = Math.max ( maxY, point.y );
    }
    shape.x          = body.x;
    shape.y          = body.y;
    shape.angle      = body.angle;
    shape.size       = body.size;
    shape.minX       = minX;
    shape.maxX       = maxX;
    shape.minY       = minY;
    shape.maxY       = maxY;
    shape.sweepStart = body.x - radius;
    shape.sweepEnd   = body.x + radius;
    shape.revision++;
    return shape;
}

//-------------------------------------------------------------------------------------------------
function debrisRadius ( body )
{
    return body.part === undefined ? body.size * ROCK_BOUND_RADIUS : wreckageParts [ body.part ].radius;
}

export { ROCK_BOUND_RADIUS, ROCK_OUTLINE, debrisRadius, debrisShape };
