//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Verify the slate, landing deck, cliff shelves and clearance through successive canyons.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { CANYON_DEPTH, WORLD_TOP, WORLD_WIDTH }                            from '../src/game/constants.js';
import { CAMPAIGN }                                                        from '../src/levels/campaign.js';
import { GUIDE_RADIUS }                                                    from '../src/levels/design.js';
import { convexContact, formationShapes, insideFormation }                  from '../src/simulation/formation.js';
import { surfaceContact }                                                  from '../src/simulation/surface.js';
import { floorAt, generateTerrain, groundAt, surfaceBelow, wallAt, walls } from '../src/simulation/terrain.js';

function assertClose ( actual, expected )
{
    assert.ok ( Math.abs ( actual - expected ) < 1e-8, `Expected ${ expected }, received ${ actual }` );
}

//-------------------------------------------------------------------------------------------------

test ( 'Level one has a wide entrance, three accessible shelves and a centered raised pad', () =>
{
    const terrain = generateTerrain ( 1 );
    assert.deepEqual ( walls ( terrain, 0 ), { l: 4, r: 156 } );
    assert.deepEqual ( terrain.pad, { left: 72, right: 88, y: 102.5 } );

    for ( const [ side, x, y ] of [ [ 'l', 25.5, 36 ], [ 'r', 132, 49 ], [ 'l', 35.5, 78 ] ] )
    {
        const shelf = wallAt ( terrain, y + .0025, side );
        assertClose ( shelf.x, x );
        assertClose ( Math.hypot ( shelf.nx, shelf.ny ), 1 );
        assert.ok ( shelf.ny < -.99999 && ( side === 'l' ? shelf.nx > 0 : shelf.nx < 0 ) );
        assertClose ( Math.abs ( walls ( terrain, y + .005 ) [ side ] - walls ( terrain, y ) [ side ] ), 8 );

        // Both landing legs and the cabin must fit above the shelf without hitting the back wall.

        for ( let height = 0; height <= 5.5; height += .25 )
        {
            const section = walls ( terrain, y - height );
            assert.ok ( section.l < x - 2.7 && section.r > x + 2.7 );
        }
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Ground queries distinguish sloped slate, flat patches, deck edges and the valley below', () =>
{
    const terrain = generateTerrain ( 1 );
    assert.equal ( floorAt ( terrain, -100 ), terrain.floor [ 0 ].y );
    assert.equal ( floorAt ( terrain, 200 ), terrain.floor.at ( -1 ).y );
    assert.equal ( floorAt ( terrain, 53 ), 103.75 );
    assert.equal ( groundAt ( terrain, 48 ), 104 );
    assert.equal ( floorAt ( terrain, 80 ), 106 );
    for ( const x of [ 72, 80, 88 ] )
    {
        assert.equal ( groundAt ( terrain, x ), 102.5 );
    }
    for ( const x of [ 71.999, 88.001 ] )
    {
        assert.equal ( groundAt ( terrain, x ), floorAt ( terrain, x ) );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Deck contacts keep the first tied vertex within tolerance and clip overhangs at the edge', () =>
{
    const terrain  = generateTerrain ( 1 );
    const parallel = [ { x: 83, y: 102.375 }, { x: 79, y: 102.375 }, { x: 81, y: 101.5 } ];
    assert.equal ( surfaceContact ( terrain, parallel, .124 ), null );
    assert.deepEqual ( surfaceContact ( terrain, parallel, .125 ),
        { x: 83, y: 102.5, nx: 0, ny: -1, depth: -.125, side: 'pad' } );

    // The lowest vertex lies outside the deck. The sloped edge crosses the lip at y = 102.75.

    const overhang = [ { x: 71, y: 103.25 }, { x: 73, y: 102.25 }, { x: 73, y: 101.25 } ];
    assert.deepEqual ( surfaceContact ( terrain, overhang ),
        { x: 72, y: 102.5, nx: 0, ny: -1, depth: .25, side: 'pad' } );
} );

//-------------------------------------------------------------------------------------------------

test ( 'The campaign has 100 distinct, deterministic courses within the playfield', () =>
{
    assert.equal ( CAMPAIGN.length, 100 );
    const routes = new Set();
    const names  = new Set();
    for ( let level = 1; level <= CAMPAIGN.length; level++ )
    {
        const terrain                = generateTerrain ( level );
        const { points, floor, pad } = terrain;
        assert.deepEqual ( generateTerrain ( level ), terrain, terrain.name );
        routes.add ( JSON.stringify ( terrain.route ) );
        names.add ( terrain.name );
        assert.equal ( points [ 0 ].y, 0 );
        assert.equal ( points.at ( -1 ).y, CANYON_DEPTH );
        assert.ok ( points.every ( ( point, i ) => !i || point.y > points [ i - 1 ].y ) );
        assert.ok ( points.every ( ( { l, r } ) => l >= 0 && r <= WORLD_WIDTH && l < r ) );
        assert.ok ( terrain.formations.flat().every ( ( { x, y } ) =>
            x >= 0 && x <= WORLD_WIDTH && y >= WORLD_TOP && y <= CANYON_DEPTH ) );

        // The merged rock face can be concave. Its individual contact polygons must
        // still turn clockwise at every vertex for the half-plane and impact tests.

        for ( const outline of terrain.formations )
        {
            for ( const [ i, a ] of outline.entries() )
            {
                const b = outline [ ( i + 1 ) % outline.length ];
                const c = outline [ ( i + 2 ) % outline.length ];
                assert.ok ( ( b.x - a.x ) * ( c.y - a.y ) > ( b.y - a.y ) * ( c.x - a.x ), terrain.name );
            }
        }
        assert.ok ( floor.every ( ( point, i ) => !i || point.x > floor [ i - 1 ].x ) );
        assert.equal ( floor.at ( -1 ).x - floor [ 0 ].x, 112 );
        for ( const y of [ 99, CANYON_DEPTH ] )
        {
            assert.equal ( walls ( terrain, y ).l, floor [ 0 ].x );
            assert.equal ( walls ( terrain, y ).r, floor.at ( -1 ).x );
        }
        assertClose ( pad.right - pad.left, 16 );
        for ( const x of [ pad.left, ...floor.map ( point => point.x ), pad.right ] )
        {
            if ( x >= pad.left && x <= pad.right )
            {
                assert.ok ( floorAt ( terrain, x ) >= pad.y + 2.5 - 1e-8 );
            }
        }
    }
    assert.equal ( routes.size, CAMPAIGN.length );
    assert.equal ( names.size, CAMPAIGN.length );
} );

//-------------------------------------------------------------------------------------------------

test ( 'The altimeter sees solid ridges above both banks and an open mouth between them', () =>
{
    const terrain = generateTerrain ( 25 );
    const { l, r } = terrain.points [ 0 ];
    for ( const x of [ l / 2, ( r + WORLD_WIDTH ) / 2 ] )
    {
        const crest = surfaceBelow ( terrain, x, WORLD_TOP );
        assert.ok ( crest > WORLD_TOP && crest < 0 );
        assert.ok ( insideFormation ( terrain, x, crest + .01 ) );
        assert.ok ( !insideFormation ( terrain, x, crest - .01 ) );
    }
    assert.ok ( surfaceBelow ( terrain, terrain.route [ 0 ].x, WORLD_TOP ) > 7 );
} );

//-------------------------------------------------------------------------------------------------
// The long middle shelf on Axial Tilt starts as a three-metre slab at y = 45.
// Probe it from the channel above to check both the flight instruments and the solid surface.

test ( 'A weathered shelf has crests and hollows with rock directly under the measured surface', () =>
{
    const terrain = generateTerrain ( 98 );
    const heights = [];
    for ( let x = 56; x <= 106; x++ )
    {
        const y = surfaceBelow ( terrain, x, 38 );
        heights.push ( y );
        assert.ok ( y <= 45 && insideFormation ( terrain, x, y + .01 ) );
        assert.ok ( !insideFormation ( terrain, x, y - .01 ) );
    }
    assert.ok ( Math.max ( ...heights ) - Math.min ( ...heights ) > 2 );
    const crests = heights.filter ( ( y, i ) => y < heights [ i - 1 ] && y < heights [ i + 1 ] );
    assert.ok ( crests.length >= 3 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Out-of-range levels, malformed designs and obstacles across a route are rejected', () =>
{
    for ( const level of [ -1, 0, 1.5, CAMPAIGN.length + 1, NaN, '1' ] )
    {
        assert.throws ( () => generateTerrain ( level ), RangeError );
    }
    for ( const change of [
        { name: '' }, { entry: 0 }, { pad: 140 }, { route: [ [ 80, -1 ] ] },
        { rocks: [ [ 70, 70, 72, 50 ] ] },
        { rocks: [ [ [ 12, 20 ], [ 21, 20 ], [ 16, 18 ] ] ] },
        { rocks: [ [ 68, 31, 88, 40 ] ] },
        { fuel: [ [ 40, 50 ] ] }
    ] )
    {
        assert.throws ( () => generateTerrain ( 1, { ...CAMPAIGN [ 0 ], ...change } ), RangeError );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Later levels vary the ridges and reach both sides of the cavern', () =>
{
    const targets  = [];
    const profiles = new Set();
    for ( let level = 2; level <= CAMPAIGN.length; level++ )
    {
        const { floor, pad } = generateTerrain ( level );
        const center         = ( pad.left + pad.right ) / 2;
        profiles.add ( JSON.stringify ( floor ) );
        targets.push ( center );
        assert.ok ( pad.left >= floor [ 0 ].x + 8 && pad.right <= floor.at ( -1 ).x - 8 );
        for ( let i = 1; i < floor.length; i++ )
        {
            const slope = ( floor [ i ].y - floor [ i - 1 ].y ) / ( floor [ i ].x - floor [ i - 1 ].x );
            assert.ok ( Math.abs ( slope ) <= .85 + 1e-8 );
            assert.ok ( floor [ i ].y >= 99.5 && floor [ i ].y <= 106 );
        }
    }
    assert.equal ( profiles.size, CAMPAIGN.length - 1 );
    assert.ok ( targets.slice ( 0, 3 ).every ( x => Math.abs ( x - 80 ) < 16 ) );
    assert.ok ( Math.min ( ...targets ) < 45 && Math.max ( ...targets ) > 115 );
} );

//-------------------------------------------------------------------------------------------------
// Project onto the finite cliff segments, including the nearly horizontal shelves.
// A horizontal clearance check at the centre would miss a ledge above or below it.

function openDisk ( terrain, x, y, radius )
{
    if ( y - radius <= WORLD_TOP || y + radius >= terrain.highest || insideFormation ( terrain, x, y, radius ) )
    {
        return false;
    }
    const section = walls ( terrain, y );
    if ( x <= section.l || x >= section.r )
    {
        return false;
    }
    const { points } = terrain;
    for ( let i = 1; i < points.length; i++ )
    {
        const a = points [ i - 1 ];
        const b = points [ i ];
        if ( a.y > y + radius )
        {
            break;
        }
        if ( b.y < y - radius )
        {
            continue;
        }
        for ( const side of [ 'l', 'r' ] )
        {
            const dx = b [ side ] - a [ side ];
            const dy = b.y - a.y;
            const u  = ( ( x - a [ side ] ) * dx + ( y - a.y ) * dy ) / ( dx * dx + dy * dy );
            const t  = Math.max ( 0, Math.min ( 1, u ) );
            if ( Math.hypot ( x - a [ side ] - dx * t, y - a.y - dy * t ) <= radius )
            {
                return false;
            }
        }
    }
    return true;
}

//-------------------------------------------------------------------------------------------------

test ( 'A 4.5 m radius clears every continuous route segment, including return climbs', () =>
{
    assert.equal ( GUIDE_RADIUS, 4.5 );
    for ( let level = 1; level <= CAMPAIGN.length; level++ )
    {
        const terrain        = generateTerrain ( level );
        const { route, pad } = terrain;
        assert.deepEqual ( route [ 0 ], { x: CAMPAIGN [ level - 1 ].entry, y: 7 } );
        assert.deepEqual ( route.at ( -1 ), { x: ( pad.left + pad.right ) / 2, y: pad.y - 7 } );
        let length = 0;
        for ( let i = 1; i < route.length; i++ )
        {
            const a     = route [ i - 1 ];
            const b     = route [ i ];
            const dx    = b.x - a.x;
            const dy    = b.y - a.y;
            const span  = Math.hypot ( dx, dy );
            const steps = Math.ceil ( span / .4 );
            assert.ok ( span > 0, terrain.name );
            length += span;

            // Every point between two samples is within half a step of one of them.
            // Increase the tested radius by that distance to cover the entire sweep.

            const radius = GUIDE_RADIUS + span / ( 2 * steps );
            for ( let j = 0; j <= steps; j++ )
            {
                const x = a.x + dx * j / steps;
                const y = a.y + dy * j / steps;
                assert.ok ( openDisk ( terrain, x, y, radius ), `Level ${ level }, near (${ x }, ${ y })` );
            }
        }
        assertClose ( terrain.routeLength, length );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Each level from 10 has a repair pad and levels 26 to 100 also have 177 fuel pads', () =>
{
    let total = 0;
    for ( let level = 1; level <= CAMPAIGN.length; level++ )
    {
        const terrain = generateTerrain ( level );
        const count   = terrain.fuelStops.length;
        assert.ok ( level < 26 ? count === 0 : count >= 1 && count <= 4, terrain.name );
        assert.equal ( !!terrain.repairStop, level >= 10, terrain.name );
        assert.equal ( terrain.serviceStops.length, count + Number ( level >= 10 ), terrain.name );
        if ( level >= 10 )
        {
            assert.equal ( terrain.serviceStops.at ( -1 ), terrain.repairStop );
            assert.ok ( !terrain.fuelStops.includes ( terrain.repairStop ) );
        }
        total += count;
        for ( const { x, y, left, right, bottom } of terrain.serviceStops )
        {
            assertClose ( right - left, 11 );
            assertClose ( ( left + right ) / 2, x );
            assertClose ( bottom - y, 2.75 );
            assert.ok ( insideFormation ( terrain, x, y + .1 ), terrain.name );
            assert.ok ( openDisk ( terrain, x, y - 5, GUIDE_RADIUS ), terrain.name );
            for ( let position = left; position <= right; position += .5 )
            {
                assertClose ( surfaceBelow ( terrain, position, y - 9 ), y );
            }
        }
    }
    assert.equal ( total, 177 );
} );

//-------------------------------------------------------------------------------------------------
// Strip only metal collision shapes. Any new shelf or change to a weathered face must remain
// visible when comparing with the same course generated without service pads.

function withoutServicePads ( terrain )
{
    const formations = formationShapes ( terrain ).filter ( shape => !shape.metal ).map ( shape => shape.outline );
    return { ...terrain, formations, serviceStops: [], fuelStops: [], repairStop: null };
}

//-------------------------------------------------------------------------------------------------

test ( 'Moving a service pad leaves the canyon intact and a site too high above the rock is rejected', () =>
{
    const design = { ...CAMPAIGN [ 25 ], repair: undefined };
    const rock   = generateTerrain ( 26, { ...design, fuel: [] } );
    const move   = y => generateTerrain ( 26, { ...design, fuel: [ [ 58, y ] ] } );
    for ( const y of [ 55, 56 ] )
    {
        const terrain = move ( y );
        assert.equal ( terrain.fuelStops [ 0 ].y, y );
        assert.deepEqual ( withoutServicePads ( terrain ), rock );
    }

    // In the same open bay the ground is more than 12 m below a housing at this height.

    assert.ok ( surfaceBelow ( rock, 58, 48 ) - ( 48 + 2.75 ) > 12 );
    assert.throws ( () => move ( 48 ), RangeError );

    // A pad wholly behind the bank never crosses its outline, but cannot stand on the slate.

    assert.throws ( () => generateTerrain ( 26, { ...design, fuel: [ [ 8, 96 ] ] } ), RangeError );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A girder cannot use the goal deck to bridge a gap to the slate', () =>
{
    // The rightmost post would land on the goal. All three other posts can reach the floor.

    const design = { ...CAMPAIGN [ 30 ], fuel: [ [ 101.5, 90.9 ] ] };
    assert.throws ( () => generateTerrain ( 31, design ), RangeError );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Every service pad stands on four metal columns reaching the original rock surface', () =>
{
    for ( let level = 10; level <= CAMPAIGN.length; level++ )
    {
        const terrain = generateTerrain ( level );
        const rock    = generateTerrain ( level, { ...CAMPAIGN [ level - 1 ], fuel: [], repair: undefined } );
        const metal   = new Set ( formationShapes ( terrain ).filter ( shape => shape.metal ).map ( shape => shape.outline ) );
        assert.deepEqual ( withoutServicePads ( terrain ), rock, terrain.name );
        assert.equal ( metal.size, terrain.serviceStops.length * 4, terrain.name );

        // The amber goal is also metal. A girder must reach a wall, formation or the slate itself.

        const geology = { ...rock, pad: { left: Infinity, right: Infinity } };
        for ( const { x, y, left, right, bottom, feet, outline, supports } of terrain.serviceStops )
        {
            const site = `Level ${ level }, service deck at (${ x }, ${ y })`;
            assert.equal ( feet.length, 4, site );
            assert.equal ( supports.length, 3, site );
            assert.ok ( metal.has ( outline ), site );
            assert.deepEqual ( outline, [
                { x: left, y }, { x: right, y }, { x: right, y: bottom }, { x: left, y: bottom }
            ], site );

            // Check the entire housing against the rocks and each bend in the cliffs.
            // A narrow outcrop can fall between adjacent half-metre probes.

            assert.ok ( rock.formations.every ( face => ( convexContact ( face, outline )?.depth ?? 0 ) < 1e-8 ), site );
            const bends = terrain.points.filter ( point => point.y > y && point.y < bottom );
            for ( const section of [ walls ( terrain, y ), ...bends, walls ( terrain, bottom ) ] )
            {
                assert.ok ( section.l <= left && section.r >= right, site );
            }
            for ( const foot of feet )
            {
                assert.ok ( foot.x >= left && foot.x <= right, site );
                assert.ok ( foot.y - bottom >= 1.25 && foot.y - bottom <= 10, site );
                assert.equal ( foot.y, surfaceBelow ( geology, foot.x, y ), site );

                // Also check contact against the actual geometry, independently of the altimeter.

                const bank  = walls ( rock, foot.y );
                const cliff = Math.min ( Math.abs ( bank.l - foot.x ), Math.abs ( bank.r - foot.x ) ) < 1e-7;
                const slate = Math.abs ( floorAt ( rock, foot.x ) - foot.y ) < 1e-7;
                assert.ok ( cliff || slate || insideFormation ( rock, foot.x, foot.y, 1e-7 ), site );
            }
            for ( const [ i, span ] of supports.entries() )
            {
                const start = feet [ i ];
                const end   = feet [ i + 1 ];
                assert.ok ( metal.has ( span ), site );
                assert.ok ( start.x < end.x, site );
                assert.deepEqual ( span, [ { x: start.x, y: bottom }, { x: end.x, y: bottom }, end, start ], site );
            }
        }
    }
} );

//-------------------------------------------------------------------------------------------------
// Give a point-sized craft extra freedom by ignoring both cliffs and blocking only half-metre
// cells entirely inside one convex rock. Even a diagonal crossing at a cell corner is allowed.

function canReachPad ( terrain, allowClimb )
{
    const solids  = terrain.formations.map ( outline => ( { formations: [ outline ] } ) );
    const start   = terrain.route [ 0 ];
    const width   = WORLD_WIDTH * 2;
    const height  = terrain.depth * 2;
    const visited = new Uint8Array ( width * height );
    const queue   = [];

    function visit ( column, row )
    {
        if ( column < 0 || column >= width || row < start.y * 2 || row >= height )
        {
            return;
        }
        const index = row * width + column;
        if ( visited [ index ] )
        {
            return;
        }
        visited [ index ] = 1;
        const x = column / 2;
        const y = row / 2;
        if ( !solids.some ( solid =>
            insideFormation ( solid, x, y ) && insideFormation ( solid, x + .5, y ) &&
            insideFormation ( solid, x, y + .5 ) && insideFormation ( solid, x + .5, y + .5 ) ) )
        {
            queue.push ( { column, row } );
        }
    }

    visit ( start.x * 2, start.y * 2 );
    for ( let i = 0; i < queue.length; i++ )
    {
        const { column, row } = queue [ i ];
        if ( row / 2 >= terrain.route.at ( -1 ).y && column / 2 >= terrain.pad.left && column / 2 <= terrain.pad.right )
        {
            return true;
        }
        visit ( column - 1, row );
        visit ( column + 1, row );
        for ( const offset of [ -1, 0, 1 ] )
        {
            visit ( column + offset, row + 1 );
            if ( allowClimb )
            {
                visit ( column + offset, row - 1 );
            }
        }
    }
    return false;
}

//-------------------------------------------------------------------------------------------------

test ( 'The last canyon requires climbing even when the pilot ignores the suggested route', () =>
{
    const terrain = generateTerrain ( 100 );
    assert.equal ( canReachPad ( terrain, false ), false );
    assert.equal ( canReachPad ( terrain, true ), true );
} );
