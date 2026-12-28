//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Initialize a safe entry and integrate one step of free flight in metres, radians and seconds.
//-------------------------------------------------------------------------------------------------

import { GRAVITY } from '../game/constants.js';
import { landerShape } from '../game/lander.js';
import { lerp, normalizeAngle } from '../game/math.js';
import { insideFormation } from './formation.js';
import { walls } from './terrain.js';

const THRUST = 4.65;
const TORQUE = 1.15;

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
        main: false,
        left: false,
        right: false
    };
}

//-------------------------------------------------------------------------------------------------
function integrateFlight ( ship, actions, dt, random = Math.random )
{
    const { main, left, right } = actions;

    // Scale the final burn by the remaining fuel fraction, including both opposing roll commands.
    const burn  = ( main ? 1.9 : 0 ) + ( left ? .26 : 0 ) + ( right ? .26 : 0 );
    const power = burn > 0 ? Math.min ( 1, ship.fuel / ( burn * dt ) ) : 0;
    ship.fuel   = Math.max ( 0, ship.fuel - burn * dt );
    ship.main   = main && power > 0;
    ship.left   = left && power > 0;
    ship.right  = right && power > 0;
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

export { createShip, integrateFlight };
