//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Seeded lunar cliffs and exposed slate for the cached landscape.
//-------------------------------------------------------------------------------------------------

import { WORLD_WIDTH } from '../game/constants.js';
import { clamp, lerp, seeded } from '../game/math.js';
import { PIXELS_PER_METRE, VIEW_HEIGHT, VIEW_WIDTH, screenX, screenY } from './projection.js';
import { formationShapes, insideFormation } from '../simulation/formation.js';
import { floorAt, walls } from '../simulation/terrain.js';

// Cartoon lunar cross-section, with hand-painted-looking slate plates,
// a continuous mottled matrix and cel-shaded embedded rocks and gravel.
// Generated once in memory. Flight and replay share the seeded art.

//-------------------------------------------------------------------------------------------------
function rockNoise ( size, random )
{
    const values = new Float32Array ( size * size );
    for ( let i = 0; i < values.length; i++ )
    {
        values [ i ] = random();
    }
    return ( u, v ) =>
    {
        const x         = ( u - Math.floor ( u ) ) * size;
        const y         = ( v - Math.floor ( v ) ) * size;
        const left      = Math.floor ( x );
        const top       = Math.floor ( y );
        const right     = ( left + 1 ) % size;
        const bottom    = ( top + 1 ) % size;
        const fractionX = x - left;
        const fractionY = y - top;
        const weightX   = fractionX * fractionX * ( 3 - 2 * fractionX );
        const weightY   = fractionY * fractionY * ( 3 - 2 * fractionY );
        const upper     = lerp ( values [ top * size + left ], values [ top * size + right ], weightX );
        const lower     = lerp ( values [ bottom * size + left ], values [ bottom * size + right ], weightX );
        return lerp ( upper, lower, weightY );
    };
}
let regolithTile = null;
let stoneAtlas   = null;

//-------------------------------------------------------------------------------------------------
function stoneTone ( tone )
{
    // Bold, cool slate-grey cel-shading with subtly blue-violet shadows.
    tone = Math.round ( clamp ( tone, 0, 241 ) );
    return "rgb(" + tone + "," + Math.min ( 255, tone + 9 ) + "," + Math.min ( 255, tone + 24 ) + ")";
}

//-------------------------------------------------------------------------------------------------
function makeRegolithTile ()
{
    const random  = seeded ( 731523 );
    const size    = 512;
    const tile    = document.createElement ( "canvas" );
    tile.width    = tile.height = size;
    const context = tile.getContext ( "2d" );
    const image   = context.createImageData ( size, size );
    const pixels  = image.data;
    const broad   = rockNoise ( 5, random );
    const clumps  = rockNoise ( 19, random );
    const grit    = rockNoise ( 56, random );
    // Clean painted patches, not photographic noise. A restrained three-tone
    // mottling separates the little fragments from the rock matrix.
    for ( let y = 0; y < size; y++ )
    {
        for ( let x = 0; x < size; x++ )
        {
            const u          = x / size;
            const v          = y / size;
            const baseNoise  = broad ( u, v );
            const clumpNoise = clumps ( u, v );
            const gritNoise  = grit ( u, v );
            const variation  = ( baseNoise - .5 ) * 24 + ( clumpNoise - .5 ) * 12 + ( gritNoise - .5 ) * 4;
            const paint      = 34 + Math.round ( variation / 6 ) * 6;
            const offset     = ( y * size + x ) * 4;
            pixels [ offset ] = paint;
            pixels [ offset + 1 ] = paint + 10;
            pixels [ offset + 2 ] = paint + 26;
            pixels [ offset + 3 ] = 255;
        }
    }
    context.putImageData ( image, 0, 0 );
    return tile;
}

//-------------------------------------------------------------------------------------------------
function makeStoneSprite ( random )
{
    // Hand-painted, cel-shaded stone shapes. Each has a chipped outline,
    // one broad lit face and an asymmetric shadow face rather than a radial
    // fan of triangles. Shadows are soft-edged but the color steps are crisp.
    const size     = 112;
    const sprite   = document.createElement ( "canvas" );
    sprite.width   = sprite.height = size;
    const context  = sprite.getContext ( "2d" );
    const count    = 7 + Math.floor ( random() * 4 );
    const phase    = random() * Math.PI * 2;
    const aspect   = .69 + random() * .27;
    const base     = 39 + random() * 53;
    const outline  = [];
    const rotation = ( random() - .5 ) * .8;
    const cosine   = Math.cos ( rotation );
    const sine     = Math.sin ( rotation );
    for ( let i = 0; i < count; i++ )
    {
        const angle  = phase + ( i + ( random() - .5 ) * .36 ) * Math.PI * 2 / count;
        const radius = 33 + random() * 12;
        const x      = Math.cos ( angle ) * radius;
        const y      = Math.sin ( angle ) * radius * aspect;
        outline.push ( [ 56 + x * cosine - y * sine, 56 + x * sine + y * cosine ] );
    }
    const fill = ( vertices, tone, stroke = null, width = 0 ) =>
    {
        context.beginPath();
        vertices.forEach ( ( [ x, y ], i ) => i ? context.lineTo ( x, y ) : context.moveTo ( x, y ) );
        context.closePath();
        context.fillStyle = stoneTone ( tone );
        context.fill();
        if ( stroke !== null )
        {
            context.lineJoin    = "round";
            context.lineWidth   = width;
            context.strokeStyle = stoneTone ( stroke );
            context.stroke();
        }
    };
    // Narrow contact shade adds definition in the cross-section.
    context.globalAlpha = .50;
    fill ( outline.map ( ( [ x, y ] ) => [ x + 3.5, y + 4.3 ] ), 0 );
    context.globalAlpha = 1;
    fill ( outline, base - 21, 7, 3.1 );
    // The main upper face stops before the lower/right silhouette. Its
    // rough bevel gives a cartoon stone weight without geometric repetition.
    const ridge = [ 52 + ( random() - .5 ) * 13, 49 + ( random() - .5 ) * 10 ];
    const inner = outline.map ( ( [ x, y ] ) =>
    {
        const topLeft = clamp ( ( y + x - 56 ) / 112, 0, 1 );
        const t       = .03 + topLeft * .23 + random() * .07;
        return [ lerp ( x, ridge [ 0 ], t ) - 1, lerp ( y, ridge [ 1 ], t ) - 1.6 ];
    } );
    fill ( inner, base + 17 );
    // Divide the broad face into one pale plane and a smaller uneven dark
    // plane along a displaced ridge. Use the perimeter arc on the shadow side.
    let leftIndex  = 0;
    let rightIndex = 0;
    for ( let i = 1; i < count; i++ )
    {
        if ( inner [ i ] [ 0 ] - inner [ i ] [ 1 ] < inner [ leftIndex ] [ 0 ] - inner [ leftIndex ] [ 1 ] )
        {
            leftIndex = i;
        }
        if ( inner [ i ] [ 0 ] - inner [ i ] [ 1 ] > inner [ rightIndex ] [ 0 ] - inner [ rightIndex ] [ 1 ] )
        {
            rightIndex = i;
        }
    }
    const arc = ( start, end ) =>
    {
        const points = [ inner [ start ] ];
        for ( let k = ( start + 1 ) % count; k !== end; k = ( k + 1 ) % count )
        {
            points.push ( inner [ k ] );
        }
        points.push ( inner [ end ] );
        return points;
    };
    const arc1            = arc ( leftIndex, rightIndex );
    const arc2            = arc ( rightIndex, leftIndex );
    const averagePosition = points => points.reduce ( ( sum, vertex ) => sum + vertex [ 0 ] + vertex [ 1 ], 0 ) / points.length;
    const shadow          = averagePosition ( arc1 ) > averagePosition ( arc2 ) ? arc1 : arc2;
    fill ( [ ...shadow, [ ridge [ 0 ] + 7, ridge [ 1 ] + 3 ] ], base - 6 );
    // Little incomplete highlight and two short mineral marks give the hand-
    // painted style readable detail even at four times the normal scale.
    const upperVertex    = outline.reduce ( ( best, point ) =>
        point [ 0 ] + point [ 1 ] < best [ 0 ] + best [ 1 ] ? point : best );
    const upperIndex     = outline.indexOf ( upperVertex );
    const nextVertex     = outline [ ( upperIndex + 1 ) % count ];
    const previousVertex = outline [ ( upperIndex + count - 1 ) % count ];
    const top            = inner [ upperIndex ];
    const next           = inner [ ( upperIndex + 1 ) % count ];
    const previous       = inner [ ( upperIndex + count - 1 ) % count ];
    const blend          = ( a, b, t ) => [ lerp ( a [ 0 ], b [ 0 ], t ), lerp ( a [ 1 ], b [ 1 ], t ) ];
    fill ( [ top, next, blend ( next, ridge, .24 ), blend ( top, ridge, .81 ), previous ], base + 36 );
    fill ( [ previous, blend ( top, ridge, .81 ), blend ( previous, ridge, .28 ) ], base + 20 );
    fill ( [ top, blend ( top, next, .69 ), blend ( top, ridge, .30 ), blend ( top, previous, .64 ) ], base + 54 );
    context.strokeStyle = stoneTone ( base + 62 );
    context.lineWidth   = 1.9;
    context.lineCap     = "round";
    context.lineJoin    = "round";
    context.beginPath();
    context.moveTo ( lerp ( upperVertex [ 0 ], previousVertex [ 0 ], .30 ) + 1,
                     lerp ( upperVertex [ 1 ], previousVertex [ 1 ], .30 ) + 1 );
    context.lineTo ( upperVertex [ 0 ] + 1.9, upperVertex [ 1 ] + 2 );
    context.lineTo ( lerp ( upperVertex [ 0 ], nextVertex [ 0 ], .35 ) + 1,
                     lerp ( upperVertex [ 1 ], nextVertex [ 1 ], .35 ) + 1 );
    context.stroke();
    for ( let i = 0; i < 2; i++ )
    {
        const x             = lerp ( ridge [ 0 ], inner [ ( upperIndex + 2 + i * 3 ) % count ] [ 0 ], .4 );
        const y             = lerp ( ridge [ 1 ], inner [ ( upperIndex + 2 + i * 3 ) % count ] [ 1 ], .4 );
        context.strokeStyle = stoneTone ( base - 36 );
        context.lineWidth   = 2.3;
        context.beginPath();
        context.moveTo ( x - 2, y );
        context.lineTo ( x + 2.2 + random() * 2, y - 1.5 );
        context.stroke();
    }
    return sprite;
}

//-------------------------------------------------------------------------------------------------
function ensureRockTextures ()
{
    if ( !regolithTile )
    {
        regolithTile = makeRegolithTile();
    }
    if ( !stoneAtlas )
    {
        const random = seeded ( 963571 );
        stoneAtlas   = Array.from (
        {
            length: 48
        }, () => makeStoneSprite ( random ) );
    }
}

// Overlap the world edges in metres. Two seeded patches on either side
// extend beyond the point where the bedrock fades to shadow.

const ART_MARGIN       = 22;
const ART_WIDTH        = WORLD_WIDTH + 2 * ART_MARGIN;
const SIDE_COLUMNS     = 2;
const STONE_OVERHANG   = 32;
const lunarArt         = new Map();
let lunarArtLevel;
let lunarArtFormations;

//-------------------------------------------------------------------------------------------------
// The solid mask uses the same clockwise winding for cliffs and formations. To
// subtract the union from the open air, cut one hole at a time. A single even-odd
// path for every hole would let exhaust shine through their overlaps.

function traceFormation ( context, outline )
{
    context.moveTo ( screenX ( outline [ 0 ].x ), screenY ( outline [ 0 ].y ) );
    for ( let i = 1; i < outline.length; i++ )
    {
        context.lineTo ( screenX ( outline [ i ].x ), screenY ( outline [ i ].y ) );
    }
    context.closePath();
}

function clipOutsideFormations ( context, terrain, bounds )
{
    for ( const shape of formationShapes ( terrain ) )
    {
        if ( screenX ( shape.minX ) > bounds.x + bounds.w || screenX ( shape.maxX ) < bounds.x ||
             screenY ( shape.minY ) > bounds.y + bounds.h || screenY ( shape.maxY ) < bounds.y )
        {
            continue;
        }
        context.beginPath();
        context.rect ( bounds.x - 1, bounds.y - 1, bounds.w + 2, bounds.h + 2 );
        traceFormation ( context, shape.outline );
        context.clip ( "evenodd" );
    }
}

//-------------------------------------------------------------------------------------------------
function drawLandscape ( context, level, terrain, bounds )
{
    const leftEdge   = Math.min ( 0, bounds.x - 1 );
    const rightEdge  = Math.max ( VIEW_WIDTH, bounds.x + bounds.w + 1 );
    const bottomEdge = Math.max ( VIEW_HEIGHT, bounds.y + bounds.h + 1 );
    const floorY     = screenY ( terrain.depth );
    const surfaceY   = screenY ( 0 );
    const formations = formationShapes ( terrain );

    function rectangle ( x, y, width, height, color )
    {
        context.fillStyle = color;
        context.fillRect ( x, y, width, height );
    }

    function polygon ( points, color )
    {
        if ( points.length < 3 )
        {
            return;
        }
        context.beginPath();
        points.forEach ( ( point, i ) => i ? context.lineTo ( ...point ) : context.moveTo ( ...point ) );
        context.closePath();
        context.fillStyle = color;
        context.fill();
    }

    function background ()
    {
        // A fixed, quiet starfield; both the sky and starlight fade to black
        // at the exact landing-surface elevation.
        const sky = context.createLinearGradient ( 0, 0, 0, floorY );
        sky.addColorStop ( 0, "#070e1b" );
        sky.addColorStop ( .45, "#040a15" );
        sky.addColorStop ( .78, "#020510" );
        sky.addColorStop ( 1, "#000106" );
        rectangle ( leftEdge, bounds.y - 1, rightEdge - leftEdge, bounds.h + 2, sky );

        // Keep the original stars over the shaft. Seed adjoining sky patches by
        // location so resizing and moving the replay camera never reshuffle them.

        for ( let row = Math.floor ( bounds.y / VIEW_HEIGHT ); row <= 0; row++ )
        {
            for ( let column = Math.floor ( bounds.x / VIEW_WIDTH ); column * VIEW_WIDTH < rightEdge; column++ )
            {
                const random = seeded ( level * 719 + column * 389 + row * 8017 );
                const origin = column === 0 && row === 0;
                for ( const star of terrain.stars )
                {
                    const x = Math.floor ( ( column + ( origin ? star.x : random() ) ) * VIEW_WIDTH );
                    const y = Math.floor ( ( row + ( origin ? star.y : random() ) ) * VIEW_HEIGHT );
                    if ( y >= floorY || ( column !== 0 && y >= surfaceY ) )
                    {
                        continue;
                    }
                    const fade          = Math.pow ( 1 - clamp ( y / floorY, 0, 1 ), .86 );
                    context.globalAlpha = ( star.s === 2 ? .87 : .72 ) * fade;
                    context.fillStyle   = star.c;
                    context.beginPath();
                    context.arc ( x, y, star.s * .57, 0, Math.PI * 2 );
                    context.fill();
                    if ( star.s === 2 )
                    {
                        rectangle ( x - 2, y - .19, 4, .38, "#cdd5ef" );
                        rectangle ( x - .19, y - 2, .38, 4, "#cdd5ef" );
                    }
                }
            }
        }
        context.globalAlpha = 1;
    }

    function getLunarArt ( column )
    {
        if ( lunarArtLevel !== level || lunarArtFormations !== terrain.formations )
        {
            lunarArt.clear();
            lunarArtLevel      = level;
            lunarArtFormations = terrain.formations;
        }
        if ( lunarArt.has ( column ) )
        {
            return lunarArt.get ( column );
        }
        const random       = seeded ( 47093 + level * 13789 + column * 11351 );
        const stones       = [];
        const fissures     = [];
        const left         = column * ART_WIDTH - ART_MARGIN;
        const right        = left + ART_WIDTH;
        const bottom       = terrain.depth + 33;
        const distribution = rockNoise ( 11, random );
        // Scatter clasts at four different scales. The coarse-scale density
        // varies in loosely mixed pockets, like regolith over fractured bedrock.
        // Draw the tiny aggregate first and the larger embedded rocks last.
        const inRock = ( x, y, radius ) =>
        {
            if ( column !== 0 || y >= floorAt ( terrain, x ) - radius || y <= radius )
            {
                return true;
            }
            const limits = walls ( terrain, y );
            return x < limits.l + radius || x > limits.r - radius ||
                ( formations.length > 0 && insideFormation ( terrain, x, y, radius ) );
        };

        // Keep the same stone sizes and density as the cross section widens.
        // Each attempt samples the full depth before discarding empty space.

        function scatter ( attemptsPerMetre, min, max, exponent )
        {
            const count = Math.round ( attemptsPerMetre * ART_WIDTH );
            for ( let i = 0; i < count; i++ )
            {
                const x      = lerp ( left, right, random() );
                const y      = random() * bottom;
                const pocket = distribution ( x / ( right - left ), y / bottom );
                if ( random() > .56 + pocket * .59 )
                {
                    continue;
                }
                const diameter = min + ( max - min ) * Math.pow ( random(), exponent );
                if ( !inRock ( x, y, diameter * .65 ) )
                {
                    continue;
                }
                stones.push (
                {
                    x,
                    y,
                    d: diameter,
                    h: diameter * ( .67 + random() * .63 ),
                    sprite: Math.floor ( random() * stoneAtlas.length ),
                    opacity: .94 + random() * .06
                } );
            }
        }
        // Finer gravel disappears into shadow beyond the mouth of the canyon.

        scatter ( column ? 6 : 55, .19, .92, 1.58 );
        scatter ( column ? 8.6 : 31, .41, 1.5, 1.25 );
        scatter ( 22, 1.25, 3.3, 1.53 );
        scatter ( 4.6, 2.5, 7.4, 1.85 );

        // Sparse tapered cracks in the bedrock, behind the embedded stones.

        const fissureCount = Math.round ( 2.45 * ART_WIDTH );
        for ( let i = 0; i < fissureCount; i++ )
        {
            const x      = lerp ( left, right, random() );
            const y      = random() * bottom;
            const length = .55 + random() * 2.8;
            if ( !inRock ( x, y, length ) )
            {
                continue;
            }
            const angle = random() * 6.28;
            const dx    = Math.cos ( angle );
            const dy    = Math.sin ( angle );
            const bend  = ( random() - .5 ) * .45;
            fissures.push ( [
                [ x, y ],
                [ x + dx * length * .47 - dy * bend, y + dy * length * .47 + dx * bend ],
                [ x + dx * length, y + dy * length ]
            ] );
        }
        const art = { stones, fissures };
        lunarArt.set ( column, art );
        return art;
    }

    function drawRockMatrix ()
    {
        // A repeating pattern avoids seams between independently scaled tiles.

        const scale   = 24 * PIXELS_PER_METRE / regolithTile.width;
        const pattern = context.createPattern ( regolithTile, "repeat" );
        pattern.setTransform ( new DOMMatrix ( [ scale, 0, 0, scale, 0, surfaceY ] ) );
        rectangle ( leftEdge, 0, rightEdge - leftEdge, bottomEdge, pattern );
    }

    function drawEmbeddedStones ( stones )
    {
        // Cull clasts outside the current raster cache. Only the visible part of
        // a close-up replay is composited; retrying the same level reuses its art.
        for ( const stone of stones )
        {
            const width  = stone.d * PIXELS_PER_METRE * 1.4;
            const height = stone.h * PIXELS_PER_METRE * 1.4;
            const x      = screenX ( stone.x ) - width * .5;
            const y      = screenY ( stone.y ) - height * .5;
            if ( x > bounds.x + bounds.w || x + width < bounds.x || y > bounds.y + bounds.h || y + height < bounds.y )
            {
                continue;
            }
            context.globalAlpha = stone.opacity;
            context.drawImage ( stoneAtlas [ stone.sprite ], x, y, width, height );
        }
        context.globalAlpha = 1;
    }

    function drawBedrockFissures ( fissures )
    {
        context.lineCap  = "round";
        context.lineJoin = "round";
        for ( const line of fissures )
        {
            context.beginPath();
            line.forEach ( ( [ x, y ], i ) => i
                ? context.lineTo ( screenX ( x ), screenY ( y ) )
                : context.moveTo ( screenX ( x ), screenY ( y ) ) );
            context.lineWidth   = .83;
            context.strokeStyle = "#29313f";
            context.stroke();
        }
    }

    function drawSlateSurface ()
    {
        // Follow the collision profile exactly. Taper the mineral layers into
        // the foot of each cliff so exposed slate ends at the actual wall.

        const random = seeded ( 69430 + level * 739 );
        const left   = terrain.floor [ 0 ].x;
        const right  = terrain.floor.at ( -1 ).x;
        const point  = ( x, z ) =>
        {
            x = clamp ( x, left, right );
            const taper = Math.min ( 1, ( x - left ) / 2, ( right - x ) / 2 );
            return [ screenX ( x ), screenY ( floorAt ( terrain, x ) + z * taper ) ];
        };
        const positions = [];
        for ( let x = left; x < right; )
        {
            positions.push ( x );
            x += .42 + random() * .65;
        }
        positions.push ( right );
        positions.push ( ...terrain.floor.slice ( 1, -1 ).map ( vertex => vertex.x ) );
        positions.sort ( ( a, b ) => a - b );
        const boundaries = [ positions.map ( () => 0 ) ];
        for ( let i = 1; i <= 4; i++ )
        {
            const previousRow = boundaries [ i - 1 ];
            const depth       = [ 0, .58, 1.11, 1.75, 2.62 ] [ i ];
            const phase       = random() * 6.28;
            boundaries.push ( positions.map ( ( x, j ) =>
            {
                const variation = depth + ( .12 + i * .038 ) * Math.sin ( x * .43 + phase )
                    + .10 * Math.sin ( x * 1.33 + phase ) + ( random() - .5 ) * .15;
                return Math.max ( previousRow [ j ] + .19, variation );
            } ) );
        }

        function height ( row, x )
        {
            const depths = boundaries [ row ];
            let j        = 0;
            while ( j < positions.length - 2 && positions [ j + 1 ] < x )
            {
                j++;
            }
            const fraction = ( x - positions [ j ] ) / ( positions [ j + 1 ] - positions [ j ] );
            return lerp ( depths [ j ], depths [ j + 1 ], clamp ( fraction, 0, 1 ) );
        }

        function edge ( row, start, end, offset = 0 )
        {
            const points = [ point ( start, height ( row, start ) + offset ) ];
            for ( let j = 0; j < positions.length; j++ )
            {
                if ( positions [ j ] > start && positions [ j ] < end )
                {
                    points.push ( point ( positions [ j ], boundaries [ row ] [ j ] + offset ) );
                }
            }
            points.push ( point ( end, height ( row, end ) + offset ) );
            return points;
        }
        // Broken, dark underside against the mixed-rock geological cross section.
        polygon ( [ ...edge ( 0, left, right ), ...edge ( 4, left, right, .16 ).reverse() ], "#111c30" );
        const shades = [ 155, 108, 78, 57 ];
        for ( let row = 0; row < 4; row++ )
        {
            polygon ( [ ...edge ( row, left, right ), ...edge ( row + 1, left, right ).reverse() ],
                stoneTone ( shades [ row ] ) );
            // Long thin sections, with wide varied splits rather than square tiles.
            for ( let x = left; x < right; )
            {
                const end         = Math.min ( right, x + 1.2 + Math.pow ( random(), .86 ) * 3.2 );
                const variation   = ( random() - .5 ) * 44;
                const skew        = ( random() - .5 ) * 1.5;
                const bottomStart = clamp ( x + skew, left, Math.max ( left, end - .02 ) );
                const bottomEnd   = clamp ( end + skew, bottomStart + .01, right );
                polygon ( [ ...edge ( row, x, end ), ...edge ( row + 1, bottomStart, bottomEnd ).reverse() ],
                    stoneTone ( shades [ row ] + variation ) );
                polygon ( [
                    point ( x, height ( row, x ) ),
                    point ( end, height ( row, end ) ),
                    point ( bottomStart, height ( row + 1, bottomStart ) )
                ], stoneTone ( shades [ row ] + variation + 11 ) );
                // Tapering oblique fracture rather than a rectangular dark mortar gap.
                if ( x > left )
                {
                    const startDepth = height ( row, x );
                    const endDepth   = height ( row + 1, bottomStart );
                    const middle     = ( startDepth + endDepth ) * .5;
                    polygon ( [
                        point ( x - .045, startDepth ),
                        point ( x + .07, startDepth ),
                        point ( x + .11 + ( bottomStart - x ) * .49, middle ),
                        point ( bottomStart, endDepth ),
                        point ( bottomStart - .06, endDepth - .08 ),
                        point ( x - .025 + ( bottomStart - x ) * .42, middle )
                    ], "#2b3240" );
                }
                if ( end - x > 1.3 && random() < .86 )
                {
                    const startX   = x + ( end - x ) * .21;
                    const endX     = x + ( end - x ) * ( .63 + random() * .24 );
                    const fraction = .33 + random() * .22;
                    const depthAt  = position => lerp ( height ( row, position ), height ( row + 1, position ), fraction );
                    polygon ( [
                        point ( startX, depthAt ( startX ) ),
                        point ( endX, depthAt ( endX ) - .10 ),
                        point ( endX - .24, depthAt ( endX ) + .015 ),
                        point ( startX + .22, depthAt ( startX ) + .06 )
                    ], stoneTone ( shades [ row ] + variation + 41 ) );
                }
                x = end;
            }
            // Dark, broken cleavage seam and a fine pale shelf directly above it.
            polygon ( [ ...edge ( row + 1, left, right, -.070 ), ...edge ( row + 1, left, right, .10 ).reverse() ], "#2d3544" );
            if ( row !== 3 )
            {
                polygon ( [ ...edge ( row + 1, left, right, -.17 ), ...edge ( row + 1, left, right, -.10 ).reverse() ],
                    stoneTone ( shades [ row ] + 27 ) );
            }
        }
        for ( let x = left; x < right; )
        {
            const width = .35 + random() * 2.0;
            const depth = height ( 4, x ) + .08 + random() * .44;
            polygon ( [
                point ( x, depth ),
                point ( x + width * .73, depth - .14 ),
                point ( x + width, depth + .08 ),
                point ( x + width * .55, depth + .21 )
            ], stoneTone ( 51 + random() * 24 ) );
            x += width + .25 + random() * 1.0;
        }
        polygon ( [ ...edge ( 0, left, right ), ...edge ( 0, left, right, .15 ).reverse() ], "#dce0e9" );
    }

    function cliffPoints ( side )
    {
        const foot   = terrain.floor.at ( side === "l" ? 0 : -1 );
        const points = terrain.points.filter ( point => point.y < foot.y )
            .map ( point => [ screenX ( point [ side ] ), screenY ( point.y ) ] );
        points.push ( [ screenX ( foot.x ), screenY ( foot.y ) ] );
        return points;
    }

    function terrainClip ( leftCliff, rightCliff )
    {
        context.beginPath();
        context.moveTo ( leftEdge, surfaceY );
        leftCliff.forEach ( point => context.lineTo ( ...point ) );
        terrain.floor.forEach ( point => context.lineTo ( screenX ( point.x ), screenY ( point.y ) ) );
        rightCliff.forEach ( point => context.lineTo ( ...point ) );
        context.lineTo ( rightEdge, surfaceY );
        context.lineTo ( rightEdge, bottomEdge );
        context.lineTo ( leftEdge, bottomEdge );
        context.closePath();
        for ( const shape of formations )
        {
            if ( !shape.metal )
            {
                traceFormation ( context, shape.outline );
            }
        }
        context.clip();
    }

    const blend = ( a, b, t ) => [ lerp ( a [ 0 ], b [ 0 ], t ), lerp ( a [ 1 ], b [ 1 ], t ) ];

    function facet ( random, a, b, c, d, tone )
    {
        const fraction = () => .08 + random() * .24;
        const upper    = blend ( a, b, fraction() );
        const lip      = blend ( b, a, fraction() );
        const right    = blend ( b, c, fraction() );
        const corner   = blend ( c, b, fraction() );
        const lower    = blend ( c, d, fraction() );
        const base     = blend ( d, c, fraction() );
        const left     = blend ( a, d, fraction() );
        const bottom   = blend ( d, a, fraction() );
        const ridge    = blend ( left, lower, .22 + random() * .46 );
        const light    = context.createLinearGradient ( a [ 0 ], a [ 1 ], c [ 0 ], c [ 1 ] );
        light.addColorStop ( 0, stoneTone ( tone + 19 ) );
        light.addColorStop ( 1, stoneTone ( tone - 12 ) );

        polygon ( [ upper, lip, right, corner, lower, base, bottom, left ], light );
        polygon ( [ left, upper, lip, blend ( ridge, lip, .65 ) ], stoneTone ( tone + 28 ) );
        polygon ( [ right, corner, lower, base, blend ( ridge, lower, .55 ) ], stoneTone ( tone - 17 ) );
        polygon ( [ bottom, left, ridge, blend ( base, bottom, .4 ) ], stoneTone ( tone - 7 ) );
        polygon ( [ upper, blend ( upper, lip, .72 ), blend ( upper, ridge, .15 ), left ], stoneTone ( tone + 64 ) );
        if ( Math.hypot ( a [ 0 ] - c [ 0 ], a [ 1 ] - c [ 1 ] ) > 12 )
        {
            const crack = blend ( lip, corner, random() * .87 );
            polygon ( [ crack, blend ( crack, bottom, .68 ), blend ( crack, lower, .12 ) ], "#0b162c45" );
            polygon ( [ bottom, ridge, blend ( ridge, bottom, .33 ), blend ( base, bottom, .78 ) ], "#b3bfd42b" );
            polygon ( [ left, upper, blend ( upper, lip, .17 ), blend ( left, bottom, .46 ) ], "#eff4ff2c" );
        }
    }

    // Split at crossings before testing visibility. A shelf may enter and leave
    // the same winding wall several times. All outlines run clockwise, with
    // rock on the right, so the same outward test works on both sides.

    function exposedFaces ( left, right )
    {
        const edges = [];
        function contour ( points, metal = false )
        {
            const previous = edges.length;
            for ( let i = 1; i < points.length; i++ )
            {
                const [ x, y ] = points [ i - 1 ];
                const dx       = points [ i ] [ 0 ] - x;
                const dy       = points [ i ] [ 1 ] - y;
                const length   = Math.hypot ( dx, dy );
                if ( length < .001 )
                {
                    continue;
                }
                const cuts = [ 0, 1 ];
                for ( let j = 0; j < previous; j++ )
                {
                    const other = edges [ j ];
                    const cross = dx * other.dy - dy * other.dx;
                    if ( Math.abs ( cross ) < 1e-9 )
                    {
                        continue;
                    }
                    const offsetX = other.x - x;
                    const offsetY = other.y - y;
                    const along   = ( offsetX * other.dy - offsetY * other.dx ) / cross;
                    const across  = ( offsetX * dy - offsetY * dx ) / cross;
                    if ( along >= 0 && along <= 1 && across >= 0 && across <= 1 )
                    {
                        cuts.push ( along );
                        other.cuts.push ( across );
                    }
                }
                edges.push ( { x, y, dx, dy, length, cuts, metal } );
            }
        }

        contour ( left );
        contour ( right );
        for ( const shape of formations )
        {
            const outline = shape.outline.map ( point => [ screenX ( point.x ), screenY ( point.y ) ] );
            outline.push ( outline [ 0 ] );
            contour ( outline, shape.metal );
        }

        const faces = [];
        for ( const { x, y, dx, dy, length, cuts, metal } of edges )
        {
            // Steel interrupts the face but has its own artwork. Horizontal
            // rock tops at y = 0 are already covered by the broken crest.
            if ( metal || ( y === surfaceY && dy === 0 ) )
            {
                continue;
            }
            cuts.sort ( ( a, b ) => a - b );
            const tangentX = dx / length;
            const tangentY = dy / length;
            for ( let i = 1; i < cuts.length; i++ )
            {
                const span = ( cuts [ i ] - cuts [ i - 1 ] ) * length;
                if ( span < .01 )
                {
                    continue;
                }
                const start = cuts [ i - 1 ] * length;
                const point = ( along, depth = 0 ) => [
                    x + tangentX * ( start + along ) - tangentY * depth,
                    y + tangentY * ( start + along ) + tangentX * depth
                ];
                const [ sampleX, sampleY ] = point ( span / 2, -.002 );
                // Leave room for the widest radial shadow in a zoomed replay.
                const marginX = Math.abs ( tangentX ) * span / 2 + 40;
                const marginY = Math.abs ( tangentY ) * span / 2 + 40;
                if ( sampleX + marginX < bounds.x || sampleX - marginX > bounds.x + bounds.w ||
                     sampleY + marginY < bounds.y || sampleY - marginY > bounds.y + bounds.h )
                {
                    continue;
                }
                const worldX  = sampleX / PIXELS_PER_METRE;
                const worldY  = ( sampleY - surfaceY ) / PIXELS_PER_METRE;
                const section = walls ( terrain, worldY );
                if ( worldX <= section.l || worldX >= section.r || insideFormation ( terrain, worldX, worldY ) )
                {
                    continue;
                }

                // A single high, slightly offset light for walls, shelves and islands.
                const light  = clamp ( tangentX * .94 + tangentY * .23, -1, 1 );
                const random = seeded ( level * 9811 + sampleX * 7907 + sampleY * 3191 );
                faces.push ( { span, point, light, random } );
            }
        }
        return faces;
    }

    // The lighting, broken plates and fine gravel are separate passes over
    // the same exterior. No interior edge of an overlapping rock casts a shadow.

    function drawRelief ( faces )
    {
        for ( const { point, span, light } of faces )
        {
            const shadow = light < -.1;
            const radius = shadow ? 36 : 22;
            const count  = Math.ceil ( span / 10 );
            for ( let i = 0; i < count; i++ )
            {
                const [ x, y ] = point ( span * ( i + .5 ) / count, 1 );
                const wash     = context.createRadialGradient ( x, y, 1, x, y, radius );
                wash.addColorStop ( 0, shadow ? "#010817" : "#bfd4ef" );
                wash.addColorStop ( 1, shadow ? "#01081700" : "#bfd4ef00" );
                context.globalAlpha = Math.min ( 1, span / count / 9 ) * ( shadow ? .17 - light * .39 : .034 + light * .15 );
                rectangle ( x - radius, y - radius, radius * 2, radius * 2, wash );
            }
        }
        context.globalAlpha = 1;

        for ( const { point, span, light, random } of faces )
        {
            for ( let start = 0; start < span; )
            {
                const end   = Math.min ( span, start + 10 + random() * 19 );
                const width = end - start;
                const depth = Math.min ( 18, width * .64 + 4 ) * ( .56 + random() * .61 );
                if ( width > 2.5 && random() < .8 )
                {
                    const a    = point ( start, 0 );
                    const b    = point ( end, 0 );
                    const c    = point ( end + ( random() - .55 ) * depth, depth * ( .57 + random() * .6 ) );
                    const d    = point ( start + ( random() - .45 ) * depth, depth );
                    const tone = clamp ( 44 + light * 49 + random() * 35, 9, 119 );
                    context.globalAlpha = .52 + random() * .34;
                    facet ( random, a, b, c, d, tone );
                }
                start = end;
            }
        }

        context.globalAlpha = 1;
        for ( const { point, span, light, random } of faces )
        {
            for ( let start = 0; start < span; )
            {
                const end   = Math.min ( span, start + 1.8 + random() * 5.4 );
                const a     = point ( start );
                const b     = point ( end );
                const c     = point ( end, .5 + random() * 3.1 );
                const d     = point ( start, .8 + random() * 2.7 );
                const shade = clamp ( 58 + light * 86 + random() * 49, 29, 179 );
                context.globalAlpha = light < -.2 ? .36 : .81;
                for ( let i = 0; i < 3; i++ )
                {
                    const size     = 1.1 + random() ** 2 * 7;
                    const [ x, y ] = point ( lerp ( start, end, random() ), random() ** 1.6 * 10 + size * .42 );
                    const sprite   = stoneAtlas [ Math.floor ( random() * stoneAtlas.length ) ];
                    context.drawImage ( sprite, x - size / 2, y - size / 2, size, size * .8 );
                }
                context.globalAlpha = 1;
                polygon ( [ a, b, c, d ], stoneTone ( shade - 34 ) );
                facet ( random, a, b, c, d, shade );
                polygon ( [ a, b, point ( start, .18 + random() * .82 ) ], stoneTone ( shade * 1.14 + 15 ) );
                start = end;
            }
        }
    }

    function shadeBedrock ()
    {
        // Let the cutaway recede into shadow away from the playable channel.
        // Keep the falloff fixed in the scene when the viewport changes.

        const reach = screenX ( SIDE_COLUMNS * ART_WIDTH + ART_MARGIN );
        const shade = context.createLinearGradient ( -reach, 0, VIEW_WIDTH + reach, 0 );
        const stop  = ( distance, opacity ) =>
        {
            const fraction = ( reach - distance ) / ( 2 * reach + VIEW_WIDTH );
            const color    = `rgba(6, 13, 26, ${ opacity })`;
            shade.addColorStop ( fraction, color );
            shade.addColorStop ( 1 - fraction, color );
        };
        stop ( -40, 0 );
        stop ( 0, .16 );
        stop ( 100, .58 );
        stop ( 300, .84 );
        stop ( 650, .95 );
        stop ( reach - STONE_OVERHANG, 1 );
        rectangle ( leftEdge, 0, rightEdge - leftEdge, bottomEdge, shade );

        const depth = context.createLinearGradient ( 0, floorY + 16, 0, floorY + 150 );
        depth.addColorStop ( 0, "rgba(6, 13, 26, 0)" );
        depth.addColorStop ( 1, "#060d1a" );
        rectangle ( leftEdge, floorY, rightEdge - leftEdge, bottomEdge - floorY, depth );
    }

    function drawTerrain ()
    {
        const left  = cliffPoints ( "l" );
        const right = cliffPoints ( "r" ).reverse();

        context.save();
        terrainClip ( left, right );
        ensureRockTextures();
        drawRockMatrix();

        // Include neighbouring columns when their largest boulders cross the
        // viewport boundary. Keep the draw order stable across camera changes.

        for ( let column = -SIDE_COLUMNS; column <= SIDE_COLUMNS; column++ )
        {
            const start = screenX ( column * ART_WIDTH - ART_MARGIN );
            if ( start - STONE_OVERHANG > rightEdge || start + screenX ( ART_WIDTH ) + STONE_OVERHANG < leftEdge )
            {
                continue;
            }
            const art = getLunarArt ( column );
            drawBedrockFissures ( art.fissures );
            drawEmbeddedStones ( art.stones );
        }
        drawRelief ( exposedFaces ( left, right ) );
        drawSlateSurface();
        shadeBedrock();
        context.restore();
    }

    background();
    drawTerrain();
}

export { clipOutsideFormations, drawLandscape };
