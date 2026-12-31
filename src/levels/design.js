//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Compile an editable course into a flight path, rock outlines and service sites.
//-------------------------------------------------------------------------------------------------

import { CANYON_DEPTH, WORLD_WIDTH } from '../game/constants.js';
import { lerp, seeded } from '../game/math.js';
import { convexContact, insideFormation } from '../simulation/formation.js';

const ENTRY_DEPTH       = 7;
const GUIDE_RADIUS      = 4.5;
const MAX_GIRDER_HEIGHT = 10;

//-------------------------------------------------------------------------------------------------

function check ( condition, message )
{
    if ( !condition )
    {
        throw new RangeError ( message );
    }
}

function between ( value, minimum, maximum )
{
    return Number.isFinite ( value ) && value >= minimum && value <= maximum;
}

//-------------------------------------------------------------------------------------------------
// Box stamps get asymmetrical broken corners. Keep their tops flat to support the landing legs.

function formation ( stamp, random )
{
    check ( Array.isArray ( stamp ) && stamp.length >= 3, 'A rock needs a box or at least three vertices.' );
    let vertices = stamp;
    if ( stamp.length === 4 && stamp.every ( Number.isFinite ) )
    {
        const [ left, top, right, bottom ] = stamp;
        const width  = right - left;
        const height = bottom - top;
        check ( width > 0 && height > 0, 'Rock boxes need positive width and height.' );

        const bevel = span => Math.min ( 9, span * .42 ) * ( .4 + .6 * random() );
        vertices = [
            [ left + bevel ( width ), top ], [ right - bevel ( width ), top ],
            [ right, top + bevel ( height ) ], [ right, bottom - bevel ( height ) ],
            [ right - bevel ( width ), bottom ], [ left + bevel ( width ), bottom ],
            [ left, bottom - bevel ( height ) ], [ left, top + bevel ( height ) ]
        ];
    }
    const points = vertices.map ( pair =>
    {
        check ( Array.isArray ( pair ) && pair.length === 2 && between ( pair [ 0 ], 0, WORLD_WIDTH ) &&
            between ( pair [ 1 ], 0, CANYON_DEPTH ), 'Rock vertices need x from 0 to 160 and y from 0 to ' + CANYON_DEPTH + '.' );
        return { x: pair [ 0 ], y: pair [ 1 ] };
    } );
    for ( const [ i, a ] of points.entries() )
    {
        const b = points [ ( i + 1 ) % points.length ];
        for ( const c of points )
        {
            if ( c !== a && c !== b )
            {
                check ( ( b.x - a.x ) * ( c.y - a.y ) > ( b.y - a.y ) * ( c.x - a.x ),
                    'Rock outlines must be strictly convex and clockwise on screen.' );
            }
        }
    }
    return points;
}

//-------------------------------------------------------------------------------------------------
// Walk the path in order. Arc length works for rising legs and repeated visits to the same depth.

function traceRoute ( route )
{
    let length = 0;
    const samples = [ route [ 0 ] ];
    for ( let i = 1; i < route.length; i++ )
    {
        const a     = route [ i - 1 ];
        const b     = route [ i ];
        const span  = Math.hypot ( b.x - a.x, b.y - a.y );
        const steps = Math.ceil ( span * 2 );
        length += span;
        for ( let j = 1; j <= steps; j++ )
        {
            samples.push ( { x: lerp ( a.x, b.x, j / steps ), y: lerp ( a.y, b.y, j / steps ) } );
        }
    }
    return { samples, length };
}

//-------------------------------------------------------------------------------------------------
// The channel describes the canyon. A separate flight guide can bend around the installed
// decks without moving a cliff or changing the seeded rock along it.

function compileDesign ( level, design, deckY )
{
    check ( typeof design?.name === "string" && design.name.trim(), 'Name the level.' );
    check ( between ( design.entry, 12, 148 ), 'Entry x must be between 12 and 148.' );
    check ( between ( design.pad, 40, 120 ), 'Pad x must be between 40 and 120.' );
    check ( Array.isArray ( design.rocks ?? [] ), 'Rocks must be an array of stamps.' );
    check ( Array.isArray ( design.bays ?? [] ), 'Bays must be an array of points.' );

    function path ( vertices )
    {
        check ( Array.isArray ( vertices ), 'Supply the intermediate route vertices.' );
        const route = [ { x: design.entry, y: ENTRY_DEPTH } ];
        for ( const pair of vertices )
        {
            check ( Array.isArray ( pair ) && pair.length === 2 && between ( pair [ 0 ], 8, 152 ) &&
                between ( pair [ 1 ], 7, 90 ), 'Route vertices need x from 8 to 152 and y from 7 to 90.' );
            route.push ( { x: pair [ 0 ], y: pair [ 1 ] } );
        }
        route.push ( { x: design.pad, y: deckY - 7 } );
        return route;
    }

    const random              = seeded ( 5443 + level * 3719 );
    const formations          = ( design.rocks ?? [] ).map ( stamp => formation ( stamp, random ) );
    const route               = path ( design.route );
    const { samples, length } = traceRoute ( route );
    const channel             = design.channel ? traceRoute ( path ( design.channel ) ).samples : samples.slice();
    const bays                = ( design.bays ?? [] ).map ( pair =>
    {
        check ( Array.isArray ( pair ) && pair.length === 2 && between ( pair [ 0 ], 8, 152 ) &&
            between ( pair [ 1 ], 15, 88 ), 'Bay centres need x from 8 to 152 and y from 15 to 88.' );
        const [ x, y ] = pair;
        channel.push ( { x, y: y - 6 }, { x, y } );
        return { x, y };
    } );
    return { route, length, samples, channel, bays, formations };
}

//-------------------------------------------------------------------------------------------------
// Trace the rock connected to the walls or slate. A detached island cannot carry a girder.
// A Set iterator visits newly connected rocks as well as those touching the boundary directly.

function connectedRock ( { formations, points, floor } )
{
    const cliffs   = [ 'l', 'r' ].map ( side => points.map ( point => ( { x: point [ side ], y: point.y } ) ) );
    const boundary = [];
    for ( const face of [ floor, ...cliffs ] )
    {
        for ( let i = 1; i < face.length; i++ )
        {
            boundary.push ( [ face [ i - 1 ], face [ i ] ] );
        }
    }
    const grounded = new Set ( formations.filter ( outline => boundary.some ( edge => convexContact ( outline, edge ) ) ) );
    for ( const anchor of grounded )
    {
        for ( const outline of formations )
        {
            if ( !grounded.has ( outline ) && convexContact ( anchor, outline ) )
            {
                grounded.add ( outline );
            }
        }
    }
    return { boundary, grounded: [ ...grounded ] };
}

//-------------------------------------------------------------------------------------------------
// Measure each column against the finished canyon before adding any metal. The outer posts
// sit under the centres of the end tiles. The three braced spans follow the four foot heights.

function servicePads ( level, sites, terrain, { surfaceBelow, walls }, repair )
{
    check ( Array.isArray ( sites ), 'Supply an array of fuel pad centres.' );
    check ( level > 10 || !sites.length, 'The first ten canyons have no fuel pads.' );
    if ( repair !== undefined )
    {
        check ( level >= 10, 'Repair pads begin at level 10.' );
        sites = [ ...sites, repair ];
    }
    if ( !sites.length )
    {
        return [];
    }
    const { boundary, grounded } = connectedRock ( terrain );
    const foundation             = { ...terrain, formations: grounded };
    const stops                  = [];
    for ( const pair of sites )
    {
        check ( Array.isArray ( pair ) && pair.length === 2 && between ( pair [ 0 ], 8, 152 ) &&
            between ( pair [ 1 ], 15, 98 ), 'Each service pad needs one centre with x from 8 to 152 and y from 15 to 98.' );
        const [ x, y ] = pair;
        const left     = x - 5.5;
        const right    = x + 5.5;
        const bottom   = y + 2.75;
        const outline  = [ { x: left, y }, { x: right, y }, { x: right, y: bottom }, { x: left, y: bottom } ];
        const bay      = [ { x: left, y: y - 9 }, { x: right, y: y - 9 }, outline [ 2 ], outline [ 3 ] ];
        const clear    = vertices => !convexContact ( bay, vertices );
        const banks    = walls ( terrain, y );
        check ( left > banks.l && right < banks.r && terrain.formations.every ( clear ) && boundary.every ( clear ),
            'Obstruction at service pad (' + x + ', ' + y + ').' );
        check ( right < terrain.pad.left || left > terrain.pad.right || bottom + MAX_GIRDER_HEIGHT < terrain.pad.y,
            'Leave the goal deck clear.' );

        const inset = ( right - left ) / 18;
        const feet  = [];
        for ( let i = 0; i <= 3; i++ )
        {
            const column = lerp ( left + inset, right - inset, i / 3 );
            const foot   = surfaceBelow ( terrain, column, bottom );
            check ( between ( foot - bottom, 1.25, MAX_GIRDER_HEIGHT ) && surfaceBelow ( foundation, column, bottom ) === foot,
                'Service pad (' + x + ', ' + y + ') needs nearby rock under each girder.' );
            feet.push ( { x: column, y: foot } );
        }
        const supports = feet.slice ( 1 ).map ( ( foot, index ) =>
        {
            const previous = feet [ index ];
            return [ { x: previous.x, y: bottom }, { x: foot.x, y: bottom }, foot, previous ];
        } );
        const base = Math.max ( ...feet.map ( foot => foot.y ) );
        check ( stops.every ( stop => right <= stop.left || left >= stop.right || base <= stop.y - 9 ||
            stop.feet.every ( foot => foot.y <= y - 9 ) ), 'Service pads need independent approach space.' );
        stops.push ( { x, y, left, right, bottom, outline, feet, supports } );
    }
    return stops;
}

//-------------------------------------------------------------------------------------------------

function checkRoute ( terrain, samples, walls )
{
    // Each sample represents at most 25 cm on either side along its segment.

    const radius = GUIDE_RADIUS + .25;
    for ( const point of samples )
    {
        const banks = walls ( terrain, point.y );
        if ( point.x - radius <= banks.l || point.x + radius >= banks.r ||
            insideFormation ( terrain, point.x, point.y, radius ) )
        {
            throw new RangeError ( 'Obstacle blocks the flight path near (' + point.x.toFixed ( 1 ) + ', ' + point.y.toFixed ( 1 ) + ').' );
        }
    }
}

export { checkRoute, compileDesign, GUIDE_RADIUS, servicePads };
