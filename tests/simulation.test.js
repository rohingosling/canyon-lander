//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Check the desktop simulation against the original flight model and new canyon geometry.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { WORLD_WIDTH }                                    from '../src/game/constants.js';
import { DIFFICULTIES, descentLimit, touchdownViolation } from '../src/game/difficulty.js';
import { KX, KY }                                         from '../src/game/geometry.js';
import { landerMesh, landerShape, pointInLanderShape, wreckageParts } from '../src/game/lander.js';
import { seeded }                                         from '../src/game/math.js';
import { CAMPAIGN }                                       from '../src/levels/campaign.js';
import { RESERVE_TICKS, createShip, integrateFlight }     from '../src/simulation/flight.js';
import { insideFormation }                                from '../src/simulation/formation.js';
import { generateTerrain, walls }                         from '../src/simulation/terrain.js';

const STEP    = 1 / 120;
const DEGREE  = Math.PI / 180;
const halfway = () => 0.5;

function assertClose ( actual, expected )
{
    assert.ok ( Math.abs ( actual - expected ) <= 1e-10, `Expected ${expected}, received ${actual}` );
}

//-------------------------------------------------------------------------------------------------
// Seeded canyon and lander geometry
//-------------------------------------------------------------------------------------------------

test ( 'The projected hull and breakable parts match the rendered lander', () =>
{
    const shape = landerShape ( 0 );

    assert.equal ( wreckageParts.length, 14 );
    assertClose ( shape.minX, -2.60 );
    assertClose ( shape.maxX,  2.60 );
    assertClose ( shape.minY, -2.70 );
    assertClose ( shape.maxY,  2.70 );

    const windows = landerMesh.flatMap ( panel => panel.decorations ?? [] );
    assert.equal ( windows.length, 2 );
    for ( const pane of windows )
    {
        assert.equal ( pane.material.color, '#000000' );
        assert.equal ( pane.verts.length, 5 );
    }
    for ( let i = 0; i < 24; i++ )
    {
        const angle = i * Math.PI / 12;
        const hull  = landerShape ( angle );
        for ( const face of landerMesh )
        {
            for ( const [ x, y, z ] of face.verts )
            {
                const horizontal = x * Math.cos ( angle ) - y * Math.sin ( angle ) + KX * z;
                const vertical   = x * Math.sin ( angle ) + y * Math.cos ( angle ) + KY * z;
                assert.ok ( pointInLanderShape ( horizontal, vertical, hull ) );
            }
        }
    }
} );

test ( 'The cabin, strobe, bell and gear leave the open spaces in the reference elevation clear', () =>
{
    const shape = landerShape ( 0 );
    for ( const side of [ -1, 1 ] )
    {
        const inside = ( x, y ) => pointInLanderShape ( side * x, y, shape );

        // Half widths at the lens, roof, windows, collar, stage, engine throat and bell.

        for ( const [ y, width ] of [
            [ -2.50, .19 ], [ -2.00, 1 ], [ -1.2, 1.40 ], [ -.20, 1.20 ],
            [   .50, 1.60 ], [ 1.20, .20 ], [ 1.60, .30 ]
        ] )
        {
            assert.ok ( inside ( width - .01, y ) );
            assert.ok ( !inside ( width + .01, y ) );
        }
        assert.ok ( inside ( 1.75, 1.70 ) && !inside ( 1.50, 1.70 ) && !inside ( 2.00, 1.70 ) );
        assert.ok ( inside ( 2.30, 2.40 ) && !inside ( 2.10, 2.40 ) && !inside ( 2.50, 2.40 ) );
        assert.ok ( inside ( 2.01, 2.60 ) &&  inside ( 2.59, 2.60 ) && !inside ( 1.99, 2.60 ) );
    }
} );

test ( 'Every entry range keeps the full lander clear of cliffs, formations and service pads', () =>
{
    const shape  = landerShape ( 0 );
    const radius = Math.max ( ...shape.points.map ( point => Math.hypot ( point.x, point.y ) ) );
    for ( let level = 1; level <= CAMPAIGN.length; level++ )
    {
        const terrain = generateTerrain ( level );
        const left    = createShip ( terrain, DIFFICULTIES.hard, () => 0 );
        const right   = createShip ( terrain, DIFFICULTIES.hard, () => 1 - Number.EPSILON );
        const center  = ( left.x + right.x ) / 2;
        const spread  = ( right.x - left.x ) / 2;
        assert.ok ( left.x < terrain.route [ 0 ].x && right.x > terrain.route [ 0 ].x, terrain.name );

        // This disk contains the entire hull at both endpoints and every spawn between them.

        assert.ok ( !insideFormation ( terrain, center, left.y, spread + radius ), terrain.name );
        for ( const ship of [ left, right ] )
        {
            assert.equal ( ship.y, 7 );
            assert.equal ( ship.a, 0 );
            assert.equal ( ship.vy, 3 );
            assert.equal ( ship.fuel, DIFFICULTIES.hard.fuelCapacity );
            assert.equal ( ship.capacity, DIFFICULTIES.hard.fuelCapacity );
            const top    = ship.y + shape.minY;
            const bottom = ship.y + shape.maxY;
            const breaks = terrain.points.filter ( point => point.y > top && point.y < bottom );
            for ( const section of [ walls ( terrain, top ), ...breaks, walls ( terrain, bottom ) ] )
            {
                assert.ok ( ship.x + shape.minX > section.l && ship.x + shape.maxX < section.r, terrain.name );
            }
        }
    }
} );

//-------------------------------------------------------------------------------------------------
// Touchdown envelope, before the contact and settling checks
//-------------------------------------------------------------------------------------------------

test ( 'Easy limits descent even when drift, tilt and roll rate are unrestricted', () =>
{
    const ship = { vx: -8, vy: 4, a: 1, omega: 2 };
    assert.equal ( touchdownViolation ( DIFFICULTIES.easy, ship ), null );
    ship.vy += 0.001;
    assert.ok ( touchdownViolation ( DIFFICULTIES.easy, ship ) );
} );

for ( const [ rules, drift, descent, halfwayLimit, tilt, roll ] of [
    [ DIFFICULTIES.medium, 2.0, 2.8, 3.15, 15, 8 ],
    [ DIFFICULTIES.hard,   1.2, 2.1, 2.55,  6, 2 ]
] )
{
    test ( `${rules.name} accepts the exact touchdown limits and rejects each excess`, () =>
    {
        const ship = { vx: -drift, vy: descent, a: -tilt * DEGREE, omega: -roll * DEGREE };
        assertClose ( descentLimit ( rules, -drift / 2 ), halfwayLimit );
        assert.equal ( touchdownViolation ( rules, ship ), null );
        for ( const field of [ 'vx', 'vy', 'a', 'omega' ] )
        {
            const outside = { ...ship, [ field ]: ship [ field ] * 1.001 };
            assert.ok ( touchdownViolation ( rules, outside ), field );
        }
    } );
}

//-------------------------------------------------------------------------------------------------
// Fixed-step flight
//-------------------------------------------------------------------------------------------------

test ( 'Flights start with 50 fuel units on Easy, 40 on Medium and 30 on Hard', () =>
{
    const terrain = generateTerrain ( 1 );
    for ( const [ rules, capacity ] of [ [ DIFFICULTIES.easy, 50 ], [ DIFFICULTIES.medium, 40 ], [ DIFFICULTIES.hard, 30 ] ] )
    {
        const ship = createShip ( terrain, rules, halfway );
        assert.equal ( ship.capacity, capacity, rules.name );
        assert.equal ( ship.fuel, capacity, rules.name );
        assert.equal ( ship.reserveTicks, 720, rules.name );
    }
} );

test ( 'One second of simultaneous main thrust and roll reproduces the original trajectory', () =>
{
    for ( const direction of [ -1, 1 ] )
    {
        const ship    = createShip ( generateTerrain ( 1 ), DIFFICULTIES.easy, halfway );
        const actions = { main: true, left: direction < 0, right: direction > 0 };
        for ( let i = 0; i < 120; i++ )
        {
            integrateFlight ( ship, actions, STEP, halfway );
        }
        assertClose ( ship.x, WORLD_WIDTH / 2 + direction * 0.23124072040243 );
        assertClose ( ship.y, 8.499709478234932 );
        assertClose ( ship.vx, direction * 0.891593604883823 );
        assertClose ( ship.vy, 0.12772078088119915 );
        assertClose ( ship.omega, direction * 1.15 );
        assertClose ( ship.fuel, ship.capacity - 2.16 );
    }
} );

test ( 'Opposing jets consume fuel on both sides and cancel roll torque', () =>
{
    const ship    = createShip ( generateTerrain ( 1 ), DIFFICULTIES.medium, halfway );
    const actions = { main: false, left: true, right: true };
    integrateFlight ( ship, actions, STEP, halfway );

    assert.ok ( ship.left && ship.right && !ship.main );
    assert.equal ( ship.omega, 0 );
    assertClose ( ship.fuel, ship.capacity - 0.52 * STEP );
    assertClose ( ship.vy, 3.0135 );
} );

test ( 'Switching between roll, thrust and opposing jets spends one shared reserve tick per step', () =>
{
    const terrain = generateTerrain ( 1 );
    const roll    = { main: false, left: true, right: false };
    const allJets = { main: true, left: true, right: true };
    for ( let seed = 1; seed <= 16; seed++ )
    {
        const random = seeded ( seed );
        const ship   = createShip ( terrain, DIFFICULTIES.easy, random );
        ship.fuel = 0;
        integrateFlight ( ship, roll, STEP, random );
        const { start, end } = ship.reserveBursts [ 0 ];
        for ( let i = 1; i <= start; i++ )
        {
            assert.ok ( !ship.main && !ship.left && !ship.right );
            assert.equal ( ship.reserveTicks, RESERVE_TICKS - i );
            assert.equal ( ship.omega, 0 );
            integrateFlight ( ship, roll, STEP, random );
        }
        assert.ok ( ship.left && !ship.right && !ship.main );
        assertClose ( ship.omega, -1.15 * STEP );

        // Reverse the roll while thrusting, then fire all jets until the next cutout.

        integrateFlight ( ship, { main: true, left: false, right: true }, STEP, random );
        assert.ok ( !ship.left && ship.right && ship.main );
        assertClose ( ship.omega, 0 );
        for ( let i = start + 2; i < end; i++ )
        {
            integrateFlight ( ship, allJets, STEP, random );
            assert.ok ( ship.left && ship.right && ship.main );
        }
        assert.equal ( ship.reserveTicks, RESERVE_TICKS - end );
        assertClose ( ship.omega, 0 );
        integrateFlight ( ship, allJets, STEP, random );
        assert.ok ( !ship.main && !ship.left && !ship.right );
        assert.equal ( ship.reserveTicks, RESERVE_TICKS - end - 1 );
        assert.equal ( ship.fuel, 0 );
    }
} );

test ( 'A half-step of remaining fuel scales both engines before cutoff', () =>
{
    const ship    = createShip ( generateTerrain ( 1 ), DIFFICULTIES.easy, halfway );
    const actions = { main: true, left: false, right: true };
    ship.fuel = 0.009;
    integrateFlight ( ship, actions, STEP, halfway );

    assert.equal ( ship.fuel, 0 );
    assert.ok ( ship.main && ship.right );
    assertClose ( ship.omega, 1.15 / 240 );
    assertClose ( ship.vy, 2.9941250000154462 );

    const speed = ship.vy;
    integrateFlight ( ship, actions, STEP, halfway );
    assert.ok ( !ship.main && !ship.left && !ship.right );
    assert.equal ( ship.fuel, 0 );
    assertClose ( ship.omega, 1.15 / 240 );
    assertClose ( ship.vy, speed + 1.62 * STEP );
} );
