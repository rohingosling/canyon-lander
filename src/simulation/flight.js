//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Initialize a safe entry and integrate one step of free flight in metres, radians and seconds.
//-------------------------------------------------------------------------------------------------

import { GRAVITY, MAX_STRUCTURE, STEP } from '../game/constants.js';
import { landerShape } from '../game/lander.js';
import { lerp, normalizeAngle } from '../game/math.js';
import { flightActive } from './contacts.js';
import { insideFormation } from './formation.js';
import { walls } from './terrain.js';

const THRUST              = 4.65;
const TORQUE              = 1.15;
const RESERVE_TICKS       = Math.round ( 6 / STEP );
const MINIMUM_BURSTS      = 18;
const MAXIMUM_BURSTS      = 26;
const MINIMUM_PHASE_TICKS = 5;
const MAXIMUM_PHASE_TICKS = 39;

//-------------------------------------------------------------------------------------------------
function createShip ( terrain, rules, random = Math.random )
{
    // Randomize the map entry position at every start, retry, and next level.
    // Give the player a clear margin from both walls, including the full hull.
    const y        = terrain.route [ 0 ].y;
    const margin   = 7.5;
    const shape    = landerShape ( 0 );
    const top      = y + shape.minY;
    const bottom   = y + shape.maxY;
    const sections = [
        walls ( terrain, top ), walls ( terrain, bottom ),
        ...terrain.points.filter ( point => point.y >= top && point.y <= bottom )
    ];
    const center = terrain.route [ 0 ].x;
    let spread   = terrain.fuelStops.length ? 3 : 20;
    while ( spread > .5 && insideFormation ( terrain, center, y, spread + 4 ) )
    {
        spread *= .5;
    }
    const left   = Math.max ( ...sections.map ( point => point.l + margin ), center - spread );
    const right  = Math.min ( ...sections.map ( point => point.r - margin ), center + spread );
    return {
        x: lerp ( left, right, random() ),
        y,
        vx: 0,
        vy: 3,
        a: 0,
        omega: 0,
        fuel: rules.fuelCapacity,
        capacity: rules.fuelCapacity,
        reserveTicks: RESERVE_TICKS,
        reserveBursts: null,
        structure: MAX_STRUCTURE,
        main: false,
        left: false,
        right: false
    };
}

//-------------------------------------------------------------------------------------------------
function canThrust ( ship )
{
    return ship.fuel > 0 || ship.reserveTicks > 0;
}

//-------------------------------------------------------------------------------------------------
// The light and alarm share one period in seconds. An empty tank keeps
// both warnings at double speed even after the last reserve burst.

function fuelWarningPeriod ( ship, mode )
{
    return ship.fuel === 0 && flightActive ( { mode } ) ? .5 : 1;
}

//-------------------------------------------------------------------------------------------------
// Split half of the reserve into irregular intervals. Leave enough ticks for
// each remaining interval, then insert at a random position so the tightest
// constraints do not always fall at the end of the flight.

function reserveIntervals ( count, random )
{
    const intervals = [];
    let remaining   = RESERVE_TICKS / 2;
    for ( let left = count - 1; left >= 0; left-- )
    {
        const minimum  = Math.max ( MINIMUM_PHASE_TICKS, remaining - left * MAXIMUM_PHASE_TICKS );
        const maximum  = Math.min ( MAXIMUM_PHASE_TICKS, remaining - left * MINIMUM_PHASE_TICKS );
        const duration = minimum + Math.floor ( random() * ( maximum - minimum + 1 ) );
        const position = Math.floor ( random() * ( intervals.length + 1 ) );
        intervals.splice ( position, 0, duration );
        remaining -= duration;
    }
    return intervals;
}

//-------------------------------------------------------------------------------------------------
// Separate budgets let the rhythm drift freely while keeping exactly three
// powered seconds across six seconds of held input.

function createReserveBursts ( random )
{
    const count   = MINIMUM_BURSTS + Math.floor ( random() * ( MAXIMUM_BURSTS - MINIMUM_BURSTS + 1 ) );
    const cutouts = reserveIntervals ( count, random );
    const burns   = reserveIntervals ( count, random );
    const bursts  = [];
    let end       = 0;
    for ( let i = 0; i < count; i++ )
    {
        const start = end + cutouts [ i ];
        end         = start + burns [ i ];
        bursts.push ( { start, end } );
    }
    return bursts;
}

//-------------------------------------------------------------------------------------------------
// Generate the sequence once, on the first held tick after depletion. Releasing
// all controls freezes its position, including partway through a cutout.

function reservePower ( ship, random )
{
    if ( !ship.reserveTicks )
    {
        return 0;
    }
    ship.reserveBursts ??= createReserveBursts ( random );
    const elapsed = RESERVE_TICKS - ship.reserveTicks;
    ship.reserveTicks--;
    return ship.reserveBursts.some ( burst => elapsed >= burst.start && elapsed < burst.end ) ? 1 : 0;
}

//-------------------------------------------------------------------------------------------------
function integrateFlight ( ship, actions, dt, random = Math.random )
{
    const { main, left, right } = actions;
    const firingRequested       = main || left || right;

    // Scale the final burn by the remaining fuel fraction, including both opposing roll commands.
    // At empty, all requested jets share the same burst and spend just one reserve tick together.

    let power = 0;
    if ( firingRequested && ship.fuel === 0 )
    {
        power = reservePower ( ship, random );
    }
    else if ( firingRequested )
    {
        const burn = ( ( main ? 1.9 : 0 ) + ( left ? .26 : 0 ) + ( right ? .26 : 0 ) ) * dt;
        power      = Math.min ( 1, ship.fuel / burn );
        ship.fuel  = Math.max ( 0, ship.fuel - burn );
    }
    ship.main  = main && power > 0;
    ship.left  = left && power > 0;
    ship.right = right && power > 0;
    if ( ship.main )
    {
        ship.flameLength = 4.8 + random() * 1.9;
    }
    ship.omega += ( ( right ? 1 : 0 ) - ( left ? 1 : 0 ) ) * TORQUE * power * dt;
    ship.a             = normalizeAngle ( ship.a + ship.omega * dt );
    const acceleration = ship.main ? THRUST * power : 0;
    ship.vx += Math.sin ( ship.a ) * acceleration * dt;
    ship.vy += ( GRAVITY - Math.cos ( ship.a ) * acceleration ) * dt;
    ship.x += ship.vx * dt;
    ship.y += ship.vy * dt;
    return power;
}

export { RESERVE_TICKS, canThrust, createShip, fuelWarningPeriod, integrateFlight };
