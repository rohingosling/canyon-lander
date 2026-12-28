//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Grow seeded, solid outcrops along exposed cliff and cavern faces.
//-------------------------------------------------------------------------------------------------

import { WORLD_WIDTH }                    from '../game/constants.js';
import { lerp, seeded }                   from '../game/math.js';
import { insideFormation, outlineBounds } from '../simulation/formation.js';

//-------------------------------------------------------------------------------------------------
// Draw each ridge in coordinates along and perpendicular to its parent face. The two shoulders
// sit above the straight slopes to the peak. This keeps the five vertices strictly convex, even
// when the peak leans far to one side. Neighbouring ridges overlap to make re-entrant notches.

function ridge ( start, end, random, summit = .18 + .64 * random() )
{
    function shoulder ( foot )
    {
        const fraction = .23 + .53 * random();
        return [ lerp ( foot, summit, fraction ), lerp ( fraction, 1, .08 + .72 * random() ) ];
    }
    return [ [ 0, 0 ], shoulder ( 0 ), [ summit, 1 ], shoulder ( 1 ), [ 1, 0 ] ].map (
        ( [ position, height ] ) => [ lerp ( start, end, position ), height ] );
}

//-------------------------------------------------------------------------------------------------
// There are eight metres of open sky above the banks. The pilot can fly over either rim,
// so the skyline needs the same solid faces as the rest of the cliff.

function rimCrests ( level, mouth, formations )
{
    const random = seeded ( 4021 * level + 199 );
    const tops   = [ [ 0, mouth.l ], [ mouth.r, WORLD_WIDTH ] ];
    for ( const outline of formations )
    {
        const top = outline.filter ( point => point.y === 0 ).map ( point => point.x );
        if ( top.length === 2 && Math.min ( ...top ) < mouth.r && Math.max ( ...top ) > mouth.l )
        {
            tops.push ( [ Math.min ( ...top ), Math.max ( ...top ) ] );
        }
    }
    for ( const [ left, right ] of tops )
    {
        let start = left;
        while ( start < right )
        {
            const end    = Math.min ( right, start + 6 + 12 * random() );
            const height = Math.min ( ( end - start ) * .31, .8 + 3.5 * random() ** 1.4 );
            const crest  = ridge ( start, end, random );
            formations.push ( crest.map ( ( [ x, relief ] ) => ( { x, y: -height * relief } ) ) );
            if ( end === right )
            {
                break;
            }
            start = lerp ( start, end, .28 + .32 * random() );
        }
    }
}

//-------------------------------------------------------------------------------------------------
// Leave the original course solids in place. A shoulder can recede into its parent rock in a
// tight passage, but erosion can never open a shortcut through a divider or move a landing deck.

function weatherRock ( level, course, walls )
{
    const { samples, formations, fuelStops } = course;
    const random   = seeded ( 2909 + level * 65537 );
    const roots    = seeded ( 5701 + level * 4409 );
    const outcrops = [];

    function clear ( outline )
    {
        if ( outline.some ( ( { x, y } ) => x < 0 || x > WORLD_WIDTH || y < 0 || y > 90 ) )
        {
            return false;
        }
        // A 7.5 m disk contains the full 11 by 9 m approach above a service pad.
        // The sampled guide gets an extra metre beyond its 4.5 m minimum clearance.

        const solid = { formations: [ outline ] };
        for ( const stop of fuelStops )
        {
            if ( insideFormation ( solid, stop.x, stop.y - 4.5, 7.5 ) )
            {
                return false;
            }
        }
        return !samples.some ( point => insideFormation ( solid, point.x, point.y, 5.5 ) );
    }

    function face ( a, b, spire )
    {
        const length = Math.hypot ( b.x - a.x, b.y - a.y );
        if ( length < 4 || a.y === 0 && b.y === 0 || a.x === b.x && ( a.x === 0 || a.x === WORLD_WIDTH ) )
        {
            return;
        }
        const dx = ( b.x - a.x ) / length;
        const dy = ( b.y - a.y ) / length;

        function deposit ( profile, height )
        {
            for ( let rise = height; rise > .35; rise *= .62 )
            {
                const outline = profile.map ( ( [ distance, relief ] ) => (
                {
                    x: a.x + dx * distance + dy * relief * rise,
                    y: a.y + dy * distance - dx * relief * rise
                } ) );
                if ( clear ( outline ) )
                {
                    outcrops.push ( outline );
                    break;
                }
            }
        }

        // Flare the root into the shelf or ceiling, beneath the smaller fractured faces.

        if ( spire && Math.abs ( b.y - a.y ) > 12 )
        {
            const root   = ( spire.base - a.y ) / dy;
            const summit = .05 + .19 * roots();
            const reach  = length * ( .5 + .32 * roots() );
            const apron  = root <= 0 ? ridge ( root, reach, roots, summit ) :
                ridge ( length - reach, root, roots, 1 - summit );
            deposit ( apron, 3 + 4 * roots() );
        }

        let start = 0;
        while ( start < length )
        {
            const remaining = length - start;
            const span      = 7 + 17 * random() ** 1.4;
            const end       = remaining < span + 3 ? length : start + span;
            const profile   = ridge ( start, end, random );
            const depth     = a.y + dy * profile [ 2 ] [ 0 ];
            const thickness = spire ? 1.66 - 1.5 * Math.abs ( depth - spire.base ) / spire.height : 1;
            const height    = Math.min ( 9, ( end - start ) * ( .18 + .48 * random() ** 1.5 ) );
            deposit ( profile, height * thickness );
            if ( end === length )
            {
                break;
            }
            start = lerp ( start, end, .38 + .34 * random() );
        }
    }

    for ( const outline of formations.slice ( fuelStops.length ) )
    {
        // A hanging tooth widens towards the roof, a rising spire towards its foot.
        // Leave thinner tips so the pilot has space to bank over and under them.

        const { minX, maxX, minY, maxY } = outlineBounds ( outline );
        const height  = maxY - minY;
        const hanging = minY < 15 || insideFormation ( course, ( minX + maxX ) / 2, minY - .1 );
        const base    = hanging ? minY : maxY;
        const spire   = height > Math.max ( 12, 1.5 * ( maxX - minX ) ) ? { height, base } : null;
        outline.forEach ( ( point, i ) => face ( point, outline [ ( i + 1 ) % outline.length ], spire ) );
    }

    // Long breaks in the depth profile often run almost horizontally under a vault.
    // Trace the left bank downwards and the right bank upwards so normals point into air.

    for ( let i = 1; i < walls.length; i++ )
    {
        const a = walls [ i - 1 ];
        const b = walls [ i ];
        if ( b.y - a.y < .01 )
        {
            continue;
        }
        if ( Math.abs ( b.l - a.l ) > 9 )
        {
            face ( { x: a.l, y: a.y }, { x: b.l, y: b.y } );
        }
        if ( Math.abs ( b.r - a.r ) > 9 )
        {
            face ( { x: b.r, y: b.y }, { x: a.r, y: a.y } );
        }
    }
    rimCrests ( level, walls [ 0 ], formations );
    formations.push ( ...outcrops );
}

export { weatherRock };
