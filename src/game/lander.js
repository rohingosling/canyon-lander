//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Construct the projected collision hull, lander mesh and detachable components together.
//-------------------------------------------------------------------------------------------------

import { LANDER_MASS } from './constants.js';
import { KX, KY, face, frustum, strut, surfaceMaterial, vector } from './geometry.js';

// The reference grid uses 20 cm squares. The soles remain 2.70 m below the flight origin.
// The exhaust solver and flame meshes share these outlet positions in metres.

export const MAIN_NOZZLE_Y      = 1.90;
export const ROLL_NOZZLE_X      = 2.10;
export const ROLL_NOZZLE_TOP    = .10;
export const ROLL_NOZZLE_BOTTOM = .90;
export const ROLL_NOZZLE_RADIUS = .10;
export const STROBE_RADIUS      = .20;
export const STROBE_Y           = -2.30 - STROBE_RADIUS;

// Model-derived 2D collision geometry. Each convex 3D mesh primitive is
// projected through the very same camera as the artwork, at the current roll.
// Their union preserves gaps between the legs, nozzles and cabin.
const landerCollisionSolids = [];
let landerShapeCache        = null;

//-------------------------------------------------------------------------------------------------
function registerLanderSolid ( mesh, { footSide = 0, legSide = footSide } = {} )
{
    const unique = new Map();
    for ( const meshFace of mesh )
    {
        for ( const v of meshFace.verts )
        {
            const key = v.map ( x => Math.round ( x * 1e9 ) ).join ( "," );
            if ( !unique.has ( key ) )
            {
                unique.set ( key, v );
            }
        }
    }
    landerCollisionSolids.push (
    {
        vertices: [ ...unique.values() ],
        footSide,
        legSide
    } );
}

//-------------------------------------------------------------------------------------------------
function convexOutline ( pointsList )
{
    const sorted = pointsList.slice().sort ( ( a, b ) => a.x - b.x || a.y - b.y );
    const unique = sorted.filter ( ( q, i ) => !i || Math.abs ( q.x - sorted [ i - 1 ].x ) > 1e-9 || Math.abs ( q.y - sorted [ i - 1 ].y ) >
        1e-9 );
    const turn = ( a, b, c ) => ( b.x - a.x ) * ( c.y - a.y ) - ( b.y - a.y ) * ( c.x - a.x );

    function half ( list )
    {
        const chain = [];
        for ( const q of list )
        {
            while ( chain.length > 1 && turn ( chain [ chain.length - 2 ], chain [ chain.length - 1 ], q ) <= 1e-10 )
            {
                chain.pop();
            }
            chain.push ( q );
        }
        return chain;
    }
    if ( unique.length < 3 )
    {
        return unique;
    }
    return half ( unique ).slice ( 0, -1 ).concat ( half ( unique.slice().reverse() ).slice ( 0, -1 ) );
}

//-------------------------------------------------------------------------------------------------
function landerShape ( angle = 0 )
{
    if ( landerShapeCache?.angle === angle )
    {
        return landerShapeCache;
    }
    const c     = Math.cos ( angle );
    const s     = Math.sin ( angle );
    const point = v => (
    {
        x: v [ 0 ] * c - v [ 1 ] * s + KX * v [ 2 ],
        y: v [ 0 ] * s + v [ 1 ] * c + KY * v [ 2 ]
    } );
    const polygons = [];
    const points   = [];
    const feet     = {
        l: [],
        r: []
    };
    const soles = [];
    let minX    = Infinity;
    let maxX    = -Infinity;
    let minY    = Infinity;
    let maxY    = -Infinity;
    for ( const solid of landerCollisionSolids )
    {
        const vertices = solid.vertices.map ( point );
        const outline  = convexOutline ( vertices );
        if ( outline.length < 3 )
        {
            continue;
        }
        const bounds = {
            minX: Infinity,
            maxX: -Infinity,
            minY: Infinity,
            maxY: -Infinity
        };
        for ( const q of outline )
        {
            q.isFoot   = solid.footSide !== 0;
            q.footSide = solid.footSide;
            points.push ( q );
            bounds.minX = Math.min ( bounds.minX, q.x );
            bounds.maxX = Math.max ( bounds.maxX, q.x );
            bounds.minY = Math.min ( bounds.minY, q.y );
            bounds.maxY = Math.max ( bounds.maxY, q.y );
        }
        minX = Math.min ( minX, bounds.minX );
        maxX = Math.max ( maxX, bounds.maxX );
        minY = Math.min ( minY, bounds.minY );
        maxY = Math.max ( maxY, bounds.maxY );
        polygons.push (
        {
            outline,
            legSide: solid.legSide,
            ...bounds
        } );
        if ( solid.footSide )
        {
            feet [ solid.footSide < 0 ? "l" : "r" ].push ( ...outline );
            const bottom = Math.max ( ...solid.vertices.map ( v => v [ 1 ] ) );
            solid.vertices.forEach ( ( v, i ) =>
            {
                if ( Math.abs ( v [ 1 ] - bottom ) < 1e-8 )
                {
                    vertices [ i ].footSide = solid.footSide;
                    soles.push ( vertices [ i ] );
                }
            } );
        }
    }
    return landerShapeCache = {
        angle,
        polys: polygons,
        points,
        feet,
        soles,
        minX,
        maxX,
        minY,
        maxY
    };
}

//-------------------------------------------------------------------------------------------------
function pointInLanderShape ( x, y, shape )
{
    for ( const polygon of shape.polys )
    {
        if ( x < polygon.minX - 1e-9 || x > polygon.maxX + 1e-9 || y < polygon.minY - 1e-9 || y > polygon.maxY + 1e-9 )
        {
            continue;
        }
        let inside = true;
        for ( let i = 0; i < polygon.outline.length; i++ )
        {
            const a = polygon.outline [ i ];
            const b = polygon.outline [ ( i + 1 ) % polygon.outline.length ];
            if ( ( b.x - a.x ) * ( y - a.y ) - ( b.y - a.y ) * ( x - a.x ) < -1e-9 )
            {
                inside = false;
                break;
            }
        }
        if ( inside )
        {
            return true;
        }
    }
    return false;
}
// Reuse the intact model's original faces for the cabin, engine, landing
// legs and thrusters. The gold descent stage is fractured into four sectors.
const wreckageParts = [];

//-------------------------------------------------------------------------------------------------
// Allocate the spacecraft mass once across the 14 components. Inertia here
// is per kilogram, as used by the existing metal-on-terrain response.

function registerWreckagePart ( name, mesh, massFraction )
{
    const vertices   = mesh.flatMap ( meshFace => meshFace.verts );
    const min        = [ 0, 1, 2 ].map ( k => Math.min ( ...vertices.map ( v => v [ k ] ) ) );
    const max        = [ 0, 1, 2 ].map ( k => Math.max ( ...vertices.map ( v => v [ k ] ) ) );
    const origin     = min.map ( ( x, k ) => ( x + max [ k ] ) / 2 );
    const pointsList = vertices.map ( v => [ v [ 0 ] - origin [ 0 ], v [ 1 ] - origin [ 1 ] ] ).sort ( ( a, b ) => a [ 0 ] - b [ 0 ] || a [ 1 ] -
        b [ 1 ] );
    const unique = pointsList.filter ( ( p, i ) => !i || Math.abs ( p [ 0 ] - pointsList [ i - 1 ] [ 0 ] ) > 1e-8 || Math.abs ( p [ 1 ] -
        pointsList [ i - 1 ] [ 1 ] ) > 1e-8 );
    const turn = ( a, b, c ) => ( b [ 0 ] - a [ 0 ] ) * ( c [ 1 ] - a [ 1 ] ) - ( b [ 1 ] - a [ 1 ] ) * ( c [ 0 ] - a [ 0 ] );

    function half ( list )
    {
        const chain = [];
        for ( const p of list )
        {
            while ( chain.length >= 2 && turn ( chain [ chain.length - 2 ], chain [ chain.length - 1 ], p ) <= 0 )
            {
                chain.pop();
            }
            chain.push ( p );
        }
        return chain;
    }
    const lower  = half ( unique );
    const upper  = half ( unique.slice().reverse() );
    const hull   = lower.slice ( 0, -1 ).concat ( upper.slice ( 0, -1 ) );
    const radius = Math.max ( ...vertices.map ( v => Math.hypot ( v [ 0 ] - origin [ 0 ], v [ 1 ] - origin [ 1 ] ) + KX * Math.abs ( v [ 2 ] -
        origin [ 2 ] ) ) );
    const inertia = Math.max ( .025, ( ( max [ 0 ] - min [ 0 ] ) ** 2 + ( max [ 1 ] - min [ 1 ] ) ** 2 ) / 12 );
    wreckageParts.push (
    {
        name,
        mesh,
        origin,
        hull,
        radius,
        mass: LANDER_MASS * massFraction,
        inertia
    } );
}

//-------------------------------------------------------------------------------------------------
// Build each horizontal section in the reference elevation. Undo the camera's small yaw
// at zero roll so the panel seams, left and right feet and glass line up with the drawing.
// The vertices retain their depth when the entire craft rolls or breaks apart.

function elevation ( x, y, z )
{
    return vector ( x - KX * z, y, z );
}

//-------------------------------------------------------------------------------------------------
// Start at the right edge and travel across the front, then around the back.

function section ( y, halfWidth, panel, depth, x = 0, z = 0 )
{
    return [
        elevation ( x + halfWidth, y, z ),
        elevation ( x + panel, y, z + depth ),
        elevation ( x - panel, y, z + depth ),
        elevation ( x - halfWidth, y, z ),
        elevation ( x - panel, y, z - depth ),
        elevation ( x + panel, y, z - depth )
    ];
}

//-------------------------------------------------------------------------------------------------
// Join corresponding edges. At the roof ridge two corners coincide, leaving a triangle.

function shell ( top, bottom, material )
{
    const faces    = [];
    const vertices = [ ...top, ...bottom ];
    const center   = [ 0, 1, 2 ].map ( axis => vertices.reduce ( ( sum, point ) => sum + point [ axis ], 0 ) / vertices.length );
    for ( let i = 0; i < top.length; i++ )
    {
        const next = ( i + 1 ) % top.length;
        const side = [ top [ i ], top [ next ], bottom [ next ], bottom [ i ] ];
        face ( faces, [ ...new Set ( side ) ], material, center );
    }
    const lid = [ ...new Set ( top ) ];
    if ( lid.length > 2 )
    {
        face ( faces, lid, material, center );
    }
    face ( faces, bottom, material, center );
    return faces;
}

//-------------------------------------------------------------------------------------------------
// Divide the gold stage along its longitudinal and transverse centre lines for breakup.
// The exterior corners come directly from the two intact hexagonal rings.

function fractureStage ( top, bottom, gold, interior )
{
    for ( const side of [ -1, 1 ] )
    {
        for ( const front of [ -1, 1 ] )
        {
            function quarter ( ring )
            {
                const corner = ring [ front > 0 ? ( side > 0 ? 1 : 2 ) : ( side > 0 ? 5 : 4 ) ];
                const edge   = ring [ side > 0 ? 0 : 3 ];
                return [ edge, corner, elevation ( 0, corner [ 1 ], corner [ 2 ] ), vector ( 0, edge [ 1 ], 0 ) ];
            }
            const sector          = shell ( quarter ( top ), quarter ( bottom ), gold );
            sector [ 2 ].material = sector [ 3 ].material = interior;
            registerWreckagePart ( "descent stage", sector, .10 );
        }
    }
}

//-------------------------------------------------------------------------------------------------
// Windows lie on the two sloping side panels. The outer lower corners are cut back
// by two grid squares, leaving one square of glass at the base of each window.

function addCabinWindows ( panels, depth )
{
    const glass = surfaceMaterial ( "#000000" );
    for ( const side of [ -1, 1 ] )
    {
        const pane  = ( x, y ) => elevation ( side * x, y, ( 1.40 - x ) * depth );
        const panel = panels [ side > 0 ? 0 : 2 ];
        panel.decorations = [
        {
            material: glass,
            verts: [
                pane ( .60, -1.50 ), pane ( 1.20, -1.50 ), pane ( 1.20, -1.30 ),
                pane ( .80,  -.90 ), pane (  .60,  -.90 )
            ]
        } ];
    }
}

//-------------------------------------------------------------------------------------------------
function makeLander ()
{
    const meshFaces = [];
    const silver    = surfaceMaterial ( "#c1cbd0", .75 );
    const dark      = surfaceMaterial ( "#526572", .45 );
    const black     = surfaceMaterial ( "#27323e", .30 );
    const gold      = surfaceMaterial ( "#d2a75c", .45 );
    const goldDark  = surfaceMaterial ( "#9a7138", .4 );

    // The oblique camera gives opposite joints different centroid depths. Keep each
    // assembly in a fixed paint order, with the body in layer zero.

    function solid ( faces, { layer = 0, ...tags } = {} )
    {
        for ( const meshFace of faces )
        {
            meshFace.layer = layer;
        }
        meshFaces.push ( ...faces );
        registerLanderSolid ( faces, tags );
    }

    // Front and rear legs share one silhouette on each side in the upright view.
    // Only the rectangular foot pads can set the sole span for touchdown.

    for ( const side of [ -1, 1 ] )
    {
        for ( const depth of [ -.35, .35 ] )
        {
            const start  = meshFaces.length;
            const footX  = side * 2.30;
            const hip    = section ( 1.10, .20, .095, .12, side * 1.20, depth );
            const ankle  = section ( 2.30, .10, .045, .08, footX, depth );
            const socket = section ( 2.50, .10, .045, .08, footX, depth );
            const pad    = y => section ( y, .30, .23, .16, footX, depth );

            // The front strut overlaps the gold stage. Each strut and foot cover
            // the ends of their socket, with the rear assembly behind the body.

            const socketLayer = depth > 0 ? 1 : -2;
            solid ( shell ( hip, ankle, silver ), { legSide: side, layer: socketLayer + 1 } );
            solid ( shell ( ankle, socket, dark ), { legSide: side, layer: socketLayer } );
            solid ( shell ( pad ( 2.50 ), pad ( 2.70 ), silver ), { footSide: side, layer: socketLayer + 1 } );
            registerWreckagePart ( "landing leg", meshFaces.slice ( start ), .02 );
        }
    }

    const engineStart = meshFaces.length;
    const neck        = [];
    const bell        = [];
    frustum ( neck, 1.10, .20, .20, 1.30, .20, .20, dark, 12, 0, 0, true, 0 );
    frustum ( bell, 1.30, .20, .20, MAIN_NOZZLE_Y, .40, .40, silver, 12, 0, 0, true, 0 );
    bell.at ( -1 ).material = black;
    solid ( neck );
    solid ( bell );
    registerWreckagePart ( "engine bell", meshFaces.slice ( engineStart ), .08 );

    const stageTop    = section ( -.10, 1.60, .80, .76 );
    const stageBottom = section ( 1.10, 1.60, .80, .76 );
    solid ( shell ( stageTop, stageBottom, gold ) );
    fractureStage ( stageTop, stageBottom, gold, goldDark );

    // A right roll fires the upper left and lower right outlets, and vice versa.

    for ( const side of [ -1, 1 ] )
    {
        for ( const y of [ ROLL_NOZZLE_TOP, ROLL_NOZZLE_BOTTOM ] )
        {
            const start  = meshFaces.length;
            const axis   = x => vector ( side * x, y, 0 );
            const mount  = [];
            const nozzle = [];
            strut ( mount, axis ( 1.60 ), axis ( 1.80 ), .10, .10, dark, 8 );
            strut ( nozzle, axis ( 1.80 ), axis ( ROLL_NOZZLE_X ), .05, ROLL_NOZZLE_RADIUS, silver, 8 );
            nozzle.at ( -1 ).material = black;
            // Both mounts cover the narrow ends of their nozzles.

            solid ( mount, { layer: -1 } );
            solid ( nozzle, { layer: -2 } );
            registerWreckagePart ( "thruster", meshFaces.slice ( start ), .01 );
        }
    }

    const cabinStart = meshFaces.length;
    const depth      = .78;
    const left       = vector ( -.60, -2.30, 0 );
    const right      = vector (  .60, -2.30, 0 );
    const eaves      = section ( -1.70, 1.40, .40, depth );
    const sill       = section (  -.50, 1.40, .40, depth );
    const collar     = section (  -.30, 1.20, .40, depth * .80 );
    const panels     = shell ( eaves, sill, silver );
    addCabinWindows ( panels, depth );
    solid ( shell ( [ right, right, left, left, left, right ], eaves, silver ) );
    solid ( panels );
    solid ( shell ( sill, collar, silver ) );
    solid ( shell ( collar, section ( -.10, 1.20, .40, depth * .80 ), dark ) );

    // A single convex, domed lens sits on the ridge. The light halo has no collision area.

    const strobe  = [];
    const profile = [ [ -1, .30 ], [ -.70, .70 ], [ 0, .95 ], [ 1, 1 ] ].map ( ( [ height, radius ] ) =>
        [ STROBE_Y + height * STROBE_RADIUS, radius * STROBE_RADIUS ] );
    for ( let i = 1; i < profile.length; i++ )
    {
        const [ top, topRadius ]       = profile [ i - 1 ];
        const [ bottom, bottomRadius ] = profile [ i ];
        const ring                     = [];
        frustum ( ring, top, topRadius, topRadius, bottom, bottomRadius, bottomRadius, dark, 12, 0, 0, true, 0 );

        // Retain the outer caps only, leaving no internal faces between the bands.

        const base = ring.pop();
        const cap  = ring.pop();
        strobe.push ( ...ring );
        if ( i === 1 )
        {
            strobe.push ( cap );
        }
        if ( i === profile.length - 1 )
        {
            strobe.push ( base );
        }
    }
    solid ( strobe );
    registerWreckagePart ( "crew cabin", meshFaces.slice ( cabinStart ), .40 );
    return meshFaces;
}

const landerMesh = makeLander();

export { landerMesh, landerShape, pointInLanderShape, wreckageParts };
