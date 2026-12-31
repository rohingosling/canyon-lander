//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Initialize a safe entry and integrate one step of free flight in metres, radians and seconds.
//-------------------------------------------------------------------------------------------------

import { GRAVITY, MAX_STRUCTURE } from '../game/constants.js';
import { landerShape } from '../game/lander.js';
import { lerp, normalizeAngle } from '../game/math.js';
import { flightActive } from './contacts.js';
import { insideFormation } from './formation.js';
import { walls } from './terrain.js';

const THRUST              = 4.65;
const TORQUE              = 1.15;
const RESERVE_FUEL        = 5;    // Shared fuel units, separate from the normal tank.
const MAIN_BURN_RATE      = 1.9;  // Units per second of actual firing.
const ROLL_BURN_RATE      = .26;  // Per commanded pair of attitude thrusters.
const BURSTS_PER_GROUP    = 4;
const HALF_GROUP_TICKS    = 56;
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
        reserveFuel: RESERVE_FUEL,
        reservePulse: null,
        structure: MAX_STRUCTURE,
        main: false,
        left: false,
        right: false
    };
}

//-------------------------------------------------------------------------------------------------
function canThrust ( ship )
{
    return ship.fuel > 0 || ship.reserveFuel > 0;
}

//-------------------------------------------------------------------------------------------------
// The light and alarm share one period in seconds. An empty tank keeps
// both warnings at double speed even after the last reserve burst.

function fuelWarningPeriod ( ship, mode )
{
    return ship.fuel === 0 && flightActive ( { mode } ) ? .5 : 1;
}

//-------------------------------------------------------------------------------------------------
// Split the firing or cutout time into irregular intervals. Leave enough ticks for
// each remaining interval, then insert at a random position so the tightest
// constraints do not always fall at the end of the flight.

function reserveIntervals ( count, remaining, random )
{
    const intervals = [];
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
// Split equal amounts of firing and cutout time independently. Each
// complete group delivers 50% average thrust. The last group ends as
// soon as the jets burn the remaining fuel.

function reserveFiring ( ship, random )
{
    ship.reservePulse ??= { firing: false, remaining: 0, intervals: [], index: 0 };
    const pulse = ship.reservePulse;
    if ( !pulse.remaining )
    {
        if ( pulse.index === pulse.intervals.length )
        {
            const cutouts   = reserveIntervals ( BURSTS_PER_GROUP, HALF_GROUP_TICKS, random );
            const burns     = reserveIntervals ( BURSTS_PER_GROUP, HALF_GROUP_TICKS, random );
            pulse.intervals = cutouts.flatMap ( ( duration, i ) => [ duration, burns [ i ] ] );
            pulse.index     = 0;
        }
        pulse.firing    = pulse.index % 2 === 1;
        pulse.remaining = pulse.intervals [ pulse.index++ ];
    }
    pulse.remaining--;
    return pulse.firing;
}

//-------------------------------------------------------------------------------------------------
function integrateFlight ( ship, actions, dt, random = Math.random )
{
    const { main, left, right } = actions;
    const onReserve             = ship.fuel === 0;

    // The pulse gates all commanded jets together. Coasting freezes the
    // sequence. Neither coasting nor a cutout consumes any fuel.

    let power = 0;
    if ( ( main || left || right ) && canThrust ( ship ) && ( !onReserve || reserveFiring ( ship, random ) ) )
    {
        const supply = onReserve ? "reserveFuel" : "fuel";
        const rate   = ( main ? MAIN_BURN_RATE : 0 ) + ( left ? ROLL_BURN_RATE : 0 ) + ( right ? ROLL_BURN_RATE : 0 );
        const burn   = rate * dt;

        // Scale the final impulse and exhaust together on either supply.
        power           = Math.min ( 1, ship [ supply ] / burn );
        ship [ supply ] = Math.max ( 0, ship [ supply ] - burn );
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

export { RESERVE_FUEL, canThrust, createShip, fuelWarningPeriod, integrateFlight };
