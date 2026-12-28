//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Compile an editable course into a flight path, rock outlines and refuelling sites.
//-------------------------------------------------------------------------------------------------

import { WORLD_WIDTH } from '../game/constants.js';
import { lerp, seeded } from '../game/math.js';
import { insideFormation } from '../simulation/formation.js';

const ENTRY_DEPTH  = 7;
const GUIDE_RADIUS = 4.5;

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
            between ( pair [ 1 ], 0, 88 ), 'Rock vertices need x from 0 to 160 and y from 0 to 88.' );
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
// A fuel station is a solid ledge. Its location is part of the design, so moving a channel
// never silently moves a landing target. A spent station keeps the same collision polygon.

function servicePads ( level, sites, formations )
{
    check ( Array.isArray ( sites ), 'Supply an array of fuel pad centres.' );
    check ( level > 10 || !sites.length, 'The first ten canyons have no fuel pads.' );
    const stops   = [];
    const terrain = { formations, fuelStops: stops };
    for ( const pair of sites )
    {
        check ( Array.isArray ( pair ) && pair.length === 2 && between ( pair [ 0 ], 8, 152 ) &&
            between ( pair [ 1 ], 15, 88 ), 'Fuel pad centres need x from 8 to 152 and y from 15 to 88.' );
        const [ x, y ] = pair;
        const left     = x - 5.5;
        const right    = x + 5.5;
        const bottom   = y + 2.75;
        check ( stops.every ( stop => right <= stop.left || left >= stop.right ||
            bottom <= stop.y - 9 || y >= stop.bottom + 9 ), 'Fuel pads need independent approach space.' );
        for ( let height = 1; height <= 9; height++ )
        {
            for ( let offset = -5; offset <= 5; offset++ )
            {
                check ( !insideFormation ( terrain, x + offset, y - height, .7 ),
                    'Obstruction above fuel pad (' + x + ', ' + y + ').' );
            }
        }
        const outline = [
            { x: left, y }, { x: right, y }, { x: right, y: bottom }, { x: left, y: bottom }
        ];
        stops.push ( { x, y, left, right, bottom, outline } );
        // Test metal first where the deck lies flush with a rock face.

        formations.unshift ( outline );
    }
    return stops;
}

//-------------------------------------------------------------------------------------------------

function compileDesign ( level, design, deckY )
{
    check ( typeof design?.name === "string" && design.name.trim(), 'Name the level.' );
    check ( between ( design.entry, 12, 148 ), 'Entry x must be between 12 and 148.' );
    check ( between ( design.pad, 40, 120 ), 'Pad x must be between 40 and 120.' );
    check ( Array.isArray ( design.route ), 'Supply the intermediate route vertices.' );
    check ( Array.isArray ( design.rocks ?? [] ), 'Rocks must be an array of stamps.' );

    const route = [ { x: design.entry, y: ENTRY_DEPTH } ];
    for ( const pair of design.route )
    {
        check ( Array.isArray ( pair ) && pair.length === 2 && between ( pair [ 0 ], 8, 152 ) &&
            between ( pair [ 1 ], 7, 90 ), 'Route vertices need x from 8 to 152 and y from 7 to 90.' );
        route.push ( { x: pair [ 0 ], y: pair [ 1 ] } );
    }
    route.push ( { x: design.pad, y: deckY - 7 } );

    const random              = seeded ( 5443 + level * 3719 );
    const formations          = ( design.rocks ?? [] ).map ( stamp => formation ( stamp, random ) );
    const { samples, length } = traceRoute ( route );
    const fuelStops           = servicePads ( level, design.fuel ?? [], formations );
    const terrain             = { formations, fuelStops };
    for ( const point of samples )
    {
        // Each sample represents at most 25 cm on either side along its segment.

        if ( insideFormation ( terrain, point.x, point.y, GUIDE_RADIUS + .25 ) )
        {
            throw new RangeError ( 'Obstacle blocks the flight path near (' + point.x.toFixed ( 1 ) + ', ' + point.y.toFixed ( 1 ) + ').' );
        }
    }
    return { route, length, samples, formations, fuelStops };
}

export { compileDesign, GUIDE_RADIUS };
