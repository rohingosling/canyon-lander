//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Generate the canyon walls, slate floor and elevated deck used by physics and drawing.
//-------------------------------------------------------------------------------------------------

import { CANYON_DEPTH, WORLD_WIDTH } from '../game/constants.js';
import { clamp, lerp, seeded } from '../game/math.js';
import { CAMPAIGN } from '../levels/campaign.js';
import { checkRoute, compileDesign, servicePads } from '../levels/design.js';
import { weatherRock } from '../levels/geology.js';

const MIDPOINT   = WORLD_WIDTH / 2;
const BASE_INSET = Math.round ( WORLD_WIDTH * .15 );
const PAD_WIDTH  = 16;

// Depth and insets from the left and right edges, in metres. Each shelf falls five millimetres
// to keep the walls single-valued along y. At the base the walls meet the ends of the slate.

const FIRST_CANYON = [
    [  0,      4,    4   ], [  2,     4.4,  4.5  ], [  4,      4,    4   ],
    [  6,      5,    5   ], [  8,      9,   9.5  ], [ 11,     9.8,  11   ],
    [ 13,     9.5,  15   ], [ 15,     11,   20   ], [ 17,     15,   20.5 ],
    [ 18.5,   17.4, 21.5 ], [ 20,     16,   22   ], [ 22,     12.5, 22.5 ],
    [ 24,     12,   16   ], [ 27,     13,   13   ], [ 29,     16.5, 13.5 ],
    [ 30.5,   19,   16   ], [ 32,     18.5, 20   ], [ 34,     20,   21   ],
    [ 35.3,   20.5, 21.7 ], [ 36,     21.5, 21.5 ], [ 36.005, 29.5, 21.5 ],
    [ 37,     30,   21.9 ], [ 38.5,   31.5, 22   ], [ 40,     31,   21.5 ],
    [ 42,     29,   21   ], [ 46,     27,   23   ], [ 48,     21,   22.5 ],
    [ 49,     20,   24   ], [ 49.005, 20,   32   ], [ 49.8,   19.8, 34   ],
    [ 50.4,   19.3, 33   ], [ 51,     19,   29   ],
    [ 54,     18,   25   ], [ 56.5,   19.5, 24.5 ], [ 60,     20,   25   ],
    [ 63,     22,   27   ], [ 65,     24,   30   ], [ 66.5,   31,   30.2 ],
    [ 69,     28,   33.1 ], [ 72,     26,   35.4 ], [ 74,     26.5, 35.9 ],
    [ 76,     28,   35.9 ], [ 77.5,   30,   36.5 ], [ 78,     31.5, 36.8 ],
    [ 78.005, 39.5, 36.8 ], [ 78.8,   38.8, 37   ], [ 79.7,   38,   36.8 ],
    [ 81,     39.5, 37   ], [ 82.5,   40.5, 37.2 ], [ 84,     39,   36.8 ],
    [ 86,     37,   34   ], [ 89,     31,   29   ],
    [ 92,           BASE_INSET - 2, BASE_INSET - 1  ],
    [ 94,           BASE_INSET - 4, BASE_INSET - 3  ],
    [ 96,           BASE_INSET - 3, BASE_INSET - 2  ],
    [ 98,           BASE_INSET - 1, BASE_INSET - .5 ],
    [ 99,           BASE_INSET,     BASE_INSET      ],
    [ CANYON_DEPTH, BASE_INSET,     BASE_INSET      ]
];

//-------------------------------------------------------------------------------------------------
// Preserve a forgiving first approach with a level patch off the pad. The rest of the floor
// varies by level. A separate seed keeps rock textures and retry positions independent.

function makeFloor ( level )
{
    const random = seeded ( 4241 + level * 10177 );
    const depth  = () => 99.5 + random() * ( CANYON_DEPTH - 99.5 );
    const valley = level === 1 ? [
        [ -36, 104 ], [ -28, 104 ], [ -26, 103.5 ], [ -22, 100.8 ], [ -21, 100.5 ],
        [ -18, 101 ], [ -14, 103 ], [ -12, 104.4 ], [ -8, 105 ], [ -3, 106 ],
        [ 3, 106 ], [ 8, 105 ]
    ] : [ [ 0, depth() ] ];
    const floor = valley.map ( ( [ offset, y ] ) => ( { x: MIDPOINT + offset, y } ) );

    function extend ( start, end )
    {
        const points    = [];
        const direction = Math.sign ( end - start.x );
        let { x, y }    = start;
        while ( x !== end )
        {
            // Alternate long slopes and short broken steps. Keep every face shallow enough
            // to cross without a vertical spike or a gap at the cliff.

            const remaining = Math.abs ( end - x );
            const span      = 2 + random() ** 1.4 * 7;
            const next      = remaining <= span + 1.5 ? end : x + direction * span;
            const limit     = .85 * Math.abs ( next - x );
            const change    = clamp ( depth() - y, -limit, limit );
            y += change;
            x  = next;
            points.push ( { x, y } );
        }
        return points;
    }

    const left  = extend ( floor [ 0 ], BASE_INSET );
    const right = extend ( floor.at ( -1 ), WORLD_WIDTH - BASE_INSET );
    return [ ...left.reverse(), ...floor, ...right ];
}

//-------------------------------------------------------------------------------------------------
// Binary lookup for both nonuniform axes. Endpoints use their nearest segment.

function segmentIndex ( points, axis, coordinate )
{
    let lowerIndex = 0;
    let upperIndex = points.length - 1;
    while ( lowerIndex + 1 < upperIndex )
    {
        const middleIndex = Math.floor ( ( lowerIndex + upperIndex ) / 2 );
        if ( points [ middleIndex ] [ axis ] <= coordinate )
        {
            lowerIndex = middleIndex;
        }
        else
        {
            upperIndex = middleIndex;
        }
    }
    return lowerIndex;
}

//-------------------------------------------------------------------------------------------------
function floorAt ( terrain, x )
{
    const i     = segmentIndex ( terrain.floor, "x", x );
    const left  = terrain.floor [ i ];
    const right = terrain.floor [ i + 1 ];
    const t     = clamp ( ( x - left.x ) / ( right.x - left.x ), 0, 1 );
    return lerp ( left.y, right.y, t );
}

//-------------------------------------------------------------------------------------------------
function groundAt ( terrain, x )
{
    const pad = terrain.pad;
    return x >= pad.left && x <= pad.right ? pad.y : floorAt ( terrain, x );
}

//-------------------------------------------------------------------------------------------------
// The altimeter sees the first upward-facing surface below the craft. A deck or a ledge
// overhead must disappear from the reading once the pilot flies underneath it.

function surfaceBelow ( terrain, x, y )
{
    let nearest = groundAt ( terrain, x );

    function consider ( startX, startY, endX, endY )
    {
        if ( startX === endX || x < Math.min ( startX, endX ) || x > Math.max ( startX, endX ) )
        {
            return;
        }
        const height = lerp ( startY, endY, ( x - startX ) / ( endX - startX ) );
        if ( height >= y )
        {
            nearest = Math.min ( nearest, height );
        }
    }

    for ( const outline of terrain.formations )
    {
        let previous = outline.at ( -1 );
        for ( const point of outline )
        {
            if ( point.x > previous.x )
            {
                consider ( previous.x, previous.y, point.x, point.y );
            }
            previous = point;
        }
    }
    const points = terrain.points;
    for ( let i = wallSegmentIndex ( terrain, y ); i < points.length - 1 && points [ i ].y < nearest; i++ )
    {
        const a = points [ i ];
        const b = points [ i + 1 ];
        if ( b.l > a.l )
        {
            consider ( a.l, a.y, b.l, b.y );
        }
        if ( b.r < a.r )
        {
            consider ( a.r, a.y, b.r, b.y );
        }
    }
    return nearest;
}

//-------------------------------------------------------------------------------------------------
// In downward-positive world coordinates the minimum y under the entire deck is the highest rock.

function makePad ( floor, center )
{
    const left  = center - PAD_WIDTH / 2;
    const right = center + PAD_WIDTH / 2;
    let highest = Math.min ( floorAt ( { floor }, left ), floorAt ( { floor }, right ) );
    for ( const point of floor )
    {
        if ( point.x > left && point.x < right )
        {
            highest = Math.min ( highest, point.y );
        }
    }
    return { left, right, y: highest - 2.5 };
}

//-------------------------------------------------------------------------------------------------
// Carve the outer cliffs around the union of all branches at each depth. A long traverse,
// a return climb and the exit shaft can share a row. Solid formations divide those branches.

function makePassage ( level, samples, random )
{
    const blend  = clamp ( ( level - 1 ) / 14, 0, 1 );
    const radius = 8.3 + 9 * Math.exp ( -level / 32 );
    const entry  = samples [ 0 ].x;
    const points = [];
    const strata = seeded ( 47621 + level * 2309 );

    // Each bank erodes at different depths. Broad hollows span several face samples,
    // while smaller chips break up the slopes between them.

    function bank ()
    {
        const layers = Array.from ( { length: 15 }, () => 2 - 7 * strata() );
        const mouth  = 66 + 14 * strata();
        return ( y, edge, boundary ) =>
        {
            const depth   = y / 7;
            const index   = Math.floor ( depth );
            const hollow  = lerp ( layers [ index ], layers [ index + 1 ], depth - index );
            const opening = clamp ( ( y - mouth ) / ( 94 - mouth ), 0, 1 );
            const weight  = blend * ( 1 - opening * opening * ( 3 - 2 * opening ) );
            const relief  = hollow + ( random() - .5 ) * 3.2;
            const profile = lerp ( edge, boundary, weight ) + relief * Math.min ( 1, blend * 3 );
            return Math.max ( 1, Math.min ( boundary + 1.5, profile ) );
        };
    }
    const leftBank  = bank();
    const rightBank = bank();

    for ( const [ y, leftInset, rightInset ] of FIRST_CANYON )
    {
        const left  = leftInset;
        const right = WORLD_WIDTH - rightInset;
        if ( level === 1 || y >= 94 )
        {
            points.push ( { y, l: left, r: right } );
            continue;
        }
        if ( y > 77.5 && y < 81 )
        {
            continue;
        }

        // Use the entire adjacent depth interval, so interpolation between cliff samples
        // cannot slice through the bend at a sharp corner. Leave the mouth open above spawn.

        let low  = Infinity;
        let high = -Infinity;
        for ( const point of samples )
        {
            const distance = Math.max ( 0, Math.abs ( point.y - y ) - 2 );
            if ( distance < radius )
            {
                const span = Math.sqrt ( radius * radius - distance * distance );
                low  = Math.min ( low, point.x - span );
                high = Math.max ( high, point.x + span );
            }
        }
        if ( y <= 11 )
        {
            low  = Math.min ( low, entry - 12 );
            high = Math.max ( high, entry + 12 );
        }

        const l = leftBank ( y, leftInset, low );
        const r = WORLD_WIDTH - rightBank ( y, rightInset, WORLD_WIDTH - high );
        points.push ( { y, l, r } );
    }
    if ( level > 1 )
    {
        openShelves ( points );
    }
    return points;
}

//-------------------------------------------------------------------------------------------------
// Keep shelves on the side with the clearest approach. Skip a shelf where the shaft flares out
// so rapidly that it would leave only a thin spike of rock. Never narrow the swept passage.

function openShelves ( points )
{
    for ( let i = 1; i < points.length; i++ )
    {
        const outer = points [ i - 1 ];
        const lip   = points [ i ];
        if ( lip.y - outer.y > .01 )
        {
            continue;
        }
        const below     = points [ i + 1 ];
        const above     = points.filter ( point => point.y <= outer.y && outer.y - point.y <= 6 );
        const leftBack  = Math.min ( lip.l, below.l + .5 ) - 8;
        const rightBack = Math.max ( lip.r, below.r - .5 ) + 8;
        const leftCut   = leftBack < 4 ? Infinity : Math.max ( ...above.map ( point => point.l ) ) - leftBack;
        const rightCut  = rightBack > WORLD_WIDTH - 4 ? Infinity : rightBack - Math.min ( ...above.map ( point => point.r ) );

        if ( Math.min ( leftCut, rightCut ) > 12 )
        {
            outer.l = lip.l = Math.min ( outer.l, lip.l );
            outer.r = lip.r = Math.max ( outer.r, lip.r );
            continue;
        }

        const left     = leftCut < rightCut;
        const side     = left ? "l" : "r";
        const opposite = left ? "r" : "l";
        const back     = left ? leftBack : rightBack;
        outer [ opposite ] = lip [ opposite ] = left ? Math.max ( outer.r, lip.r ) : Math.min ( outer.l, lip.l );
        lip [ side ]       = back + ( left ? 8 : -8 );

        // A shallow recess gives the cabin room above the feet. Blend into the next outcrop.

        for ( let j = i - 1; j >= 0; j-- )
        {
            const point = points [ j ];
            const rise  = outer.y - point.y;
            if ( rise >= 10 )
            {
                break;
            }
            const recess = 1.5 * Math.sin ( Math.PI * Math.min ( rise / 6, 1 ) );
            const limit  = left ? Math.min ( point.l, back - recess ) : Math.max ( point.r, back + recess );
            point [ side ] = lerp ( point [ side ], limit, clamp ( ( 10 - rise ) / 4, 0, 1 ) );
        }
    }
}

//-------------------------------------------------------------------------------------------------
// Identify shallow upward-facing ledges once. Moving bodies can cross their entire vertical
// thickness in a single tick, so the collision solvers also need the finite top faces.

function shelfFaces ( points )
{
    const shelves = [];
    for ( let i = 1; i < points.length; i++ )
    {
        const start = points [ i - 1 ];
        const end   = points [ i ];
        const dy    = end.y - start.y;
        for ( const side of [ "l", "r" ] )
        {
            const dx = end [ side ] - start [ side ];
            if ( ( side === "l" ? dx : -dx ) > 4 * dy )
            {
                const ny = -1 / Math.hypot ( 1, dy / dx );
                shelves.push (
                {
                    a: { x: start [ side ], y: start.y },
                    b: { x: end [ side ], y: end.y },
                    nx: -ny * dy / dx,
                    ny,
                    kind: side
                } );
            }
        }
    }
    return shelves;
}

//-------------------------------------------------------------------------------------------------
function generateTerrain ( level, design = CAMPAIGN [ level - 1 ] )
{
    if ( !Number.isInteger ( level ) || level < 1 || level > CAMPAIGN.length || !design )
    {
        throw new RangeError ( "Invalid campaign level." );
    }
    const random = seeded ( 73141 + level * 8137 );
    const floor  = makeFloor ( level );
    const pad    = makePad ( floor, design.pad );
    const course = compileDesign ( level, design, pad.y );
    const points = makePassage ( level, course.channel, random );
    weatherRock ( level, course, points );

    // Finish the rock first. All posts measure the same surface, even on a multi-stop flight.

    const canyon       = { depth: CANYON_DEPTH, points, floor, pad, formations: course.formations };
    const serviceStops = servicePads ( level, design.fuel ?? [], canyon, { surfaceBelow, walls }, design.repair );
    const repairStop   = design.repair ? serviceStops.at ( -1 ) : null;
    const fuelStops    = repairStop ? serviceStops.slice ( 0, -1 ) : serviceStops;
    const formations   = [ ...serviceStops.flatMap ( stop => [ stop.outline, ...stop.supports ] ), ...course.formations ];
    const terrain      = { ...canyon, formations, serviceStops, fuelStops, repairStop };
    const shelves      = shelfFaces ( points );
    const highest      = Math.min ( pad.y, ...floor.map ( point => point.y ) );
    checkRoute ( terrain, course.samples, walls );

    // Keep the opening sky identical to the original first canyon.

    random();
    random();
    const palette = [ "#777777", "#252628", "#909192", "#b9baba", "#202123" ];
    const stars   = Array.from ( { length: Math.round ( WORLD_WIDTH * .74 ) }, () => (
    {
        x: random(),
        y: random(),
        c: random() > .94 ? "#bdc4d1" : random() > .6 ? "#59647e" : "#323d58",
        s: random() > .96 ? 2 : 1
    } ) );
    return {
        ...terrain, shelves, highest, palette, stars,
        name: design.name, route: course.route, routeLength: course.length
    };
}

//-------------------------------------------------------------------------------------------------
function wallSegmentIndex ( terrain, y )
{
    return segmentIndex ( terrain.points, "y", y );
}

//-------------------------------------------------------------------------------------------------
function walls ( terrain, y, segment )
{
    if ( y < 0 )
    {
        return { l: -100, r: WORLD_WIDTH + 100 };
    }
    const points = terrain.points;
    if ( y >= terrain.depth )
    {
        return points.at ( -1 );
    }
    const i = segment ?? wallSegmentIndex ( terrain, y );
    const a = points [ i ];
    const b = points [ i + 1 ];
    const t = ( y - a.y ) / ( b.y - a.y );
    return { l: lerp ( a.l, b.l, t ), r: lerp ( a.r, b.r, t ) };
}

//-------------------------------------------------------------------------------------------------
// Normalize the perpendicular to the segment directly, including the nearly horizontal ledges.

function wallAt ( terrain, y, side )
{
    const i       = wallSegmentIndex ( terrain, y );
    const a       = terrain.points [ i ];
    const b       = terrain.points [ i + 1 ];
    const dx      = b [ side ] - a [ side ];
    const dy      = b.y - a.y;
    const normal  = ( side === "l" ? 1 : -1 ) / Math.hypot ( dx, dy );
    const t       = clamp ( ( y - a.y ) / dy, 0, 1 );
    return { x: lerp ( a [ side ], b [ side ], t ), nx: dy * normal, ny: -dx * normal };
}

export { floorAt, generateTerrain, groundAt, surfaceBelow, wallAt, wallSegmentIndex, walls };
