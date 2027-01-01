//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Projection axes shared by the meshes and collision hull, and 3D primitives.
//-------------------------------------------------------------------------------------------------

// The drawing camera is parallel-projected, not perspective-scrolled.
// x and y on the z=0 flight plane map exactly to the 2D physics coordinates.
// Additional vertices along z give the terrain and spacecraft genuine volume.
// Level side elevation: yaw is only a few degrees; pitch is zero.
// Thus every foot and ground vertex at a given y renders at exactly the
// same screen height regardless of depth.
const KX              = .14;
const KY              = 0;
const vector          = ( x, y, z ) => [ x, y, z ];
const subtract        = ( a, b ) => [ a [ 0 ] - b [ 0 ], a [ 1 ] - b [ 1 ], a [ 2 ] - b [ 2 ] ];
const add             = ( a, b ) => [ a [ 0 ] + b [ 0 ], a [ 1 ] + b [ 1 ], a [ 2 ] + b [ 2 ] ];
const multiply        = ( v, k ) => [ v [ 0 ] * k, v [ 1 ] * k, v [ 2 ] * k ];
const dot             = ( a, b ) => a [ 0 ] * b [ 0 ] + a [ 1 ] * b [ 1 ] + a [ 2 ] * b [ 2 ];
const cross           = ( a, b ) => [ a [ 1 ] * b [ 2 ] - a [ 2 ] * b [ 1 ], a [ 2 ] * b [ 0 ] - a [ 0 ] * b [ 2 ], a [ 0 ] * b [ 1 ] - a [ 1 ] * b [ 0 ] ];
const unit            = v => multiply ( v, 1 / ( Math.hypot ( ...v ) || 1 ) );
const eye             = unit ( [ -KX, -KY, 1 ] );
const sun             = unit ( [ -.58, -.82, .78 ] );
const halfLight       = unit ( add ( eye, sun ) );
const surfaceMaterial = ( color, metal = 0, glow = false ) => (
{
    color,
    metal,
    glow
} );

//-------------------------------------------------------------------------------------------------
function face ( mesh, vertices, material, center = null, twoSided = false, variation = 1 )
{

    // For closed primitives, make sure the normal points out of the solid.

    let n = cross ( subtract ( vertices [ 1 ], vertices [ 0 ] ), subtract ( vertices [ 2 ], vertices [ 0 ] ) );
    if ( center && dot ( n, subtract ( vertices [ 0 ], center ) ) < 0 )
    {
        vertices = vertices.slice().reverse();
        n        = multiply ( n, -1 );
    }
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for ( const v of vertices )
    {
        cx += v [ 0 ];
        cy += v [ 1 ];
        cz += v [ 2 ];
    }
    const centroid = vector ( cx / vertices.length, cy / vertices.length, cz / vertices.length );
    mesh.push (
    {
        verts: vertices,
        material,
        twoSided,
        variation,
        normal: unit ( n ),
        centroid
    } );
}

//-------------------------------------------------------------------------------------------------
function frustum ( mesh, y1, rx1, rz1, y2, rx2, rz2, material, n = 8, cx = 0, cz = 0, cap = true, phase = Math.PI / 8 )
{
    const rings = [
        [ y1, rx1, rz1 ],
        [ y2, rx2, rz2 ]
    ].map ( ( [ y, rx, rz ] ) => Array.from ( { length: n }, ( _, i ) =>
    {
        const a = phase + i * Math.PI * 2 / n;
        return vector ( cx + Math.cos ( a ) * rx, y, cz + Math.sin ( a ) * rz );
    } ) );
    const c = vector ( cx, ( y1 + y2 ) / 2, cz );
    for ( let i = 0; i < n; i++ )
    {
        const j = ( i + 1 ) % n;
        face ( mesh, [ rings [ 0 ] [ i ], rings [ 0 ] [ j ], rings [ 1 ] [ j ], rings [ 1 ] [ i ] ], material, c, false, .94 + .12 * ( i % 3 ) /
            2 );
    }
    if ( cap )
    {
        face ( mesh, rings [ 0 ], material, c );
        face ( mesh, rings [ 1 ], material, c );
    }
}

//-------------------------------------------------------------------------------------------------
function strut ( mesh, a, b, r1, r2, material, n = 6, cap = true )
{
    const d      = unit ( subtract ( b, a ) );
    const e      = unit ( cross ( d, Math.abs ( d [ 1 ] ) < .85 ? vector ( 0, 1, 0 ) : vector ( 1, 0, 0 ) ) );
    const f      = unit ( cross ( d, e ) );
    const circle = ( p, r ) => Array.from ( { length: n }, ( _, i ) =>
    {
        const t = i * 2 * Math.PI / n;
        return add ( p, add ( multiply ( e, r * Math.cos ( t ) ), multiply ( f, r * Math.sin ( t ) ) ) );
    } );
    const p = circle ( a, r1 );
    const q = circle ( b, r2 );
    const c = multiply ( add ( a, b ), .5 );
    for ( let i = 0; i < n; i++ )
    {
        let j = ( i + 1 ) % n;
        face ( mesh, [ p [ i ], p [ j ], q [ j ], q [ i ] ], material, c );
    }
    if ( cap )
    {
        face ( mesh, p, material, c );
        face ( mesh, q, material, c );
    }
}

export {
    KX, KY, add, dot, eye, face, frustum, halfLight, multiply, strut,
    subtract, sun, surfaceMaterial, vector
};
