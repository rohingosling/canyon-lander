//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Shared mass, rest criteria and contact velocity for rigid bodies.
//-------------------------------------------------------------------------------------------------

import { LANDER_MASS, MAX_STRUCTURE } from '../game/constants.js';

// Normal impulse, Coulomb friction and angular impulse for a unit-mass
// rigid body against immovable terrain. I is the mass-normalized inertia.
const WALL_RESTITUTION = .28;
const WALL_FRICTION    = .42;
const INERTIA          = 3.5;
// Nominal SI mass for this fictional spacecraft; the terrain solver above
// uses the equivalent mass-normalized inertia. Fuel units are abstract.
const LANDER_ROLL_INERTIA = LANDER_MASS * INERTIA;
const ROCK_DENSITY        = 3850;    // Effective kg/m³ for loose cliff rock.
const ROCK_RESTITUTION    = .30;
const ROCK_BOUNCE_SPEED   = .32;     // Normal closing speed in m/s.
const ROCK_FRICTION       = .42;

const WRECKAGE_QUIET_SPEED = .14;    // m/s. Settling taps leave the cockpit instruments steady.

//-------------------------------------------------------------------------------------------------
// Rocks rebound off terrain and one another. Suppress small rebounds as a pile settles.

function rockRestitution ( approach, chained = false )
{
    if ( approach <= ROCK_BOUNCE_SPEED )
    {
        return 0;
    }
    return chained ? 1 : ROCK_RESTITUTION;
}

//-------------------------------------------------------------------------------------------------
function contactVelocity ( world, rx, ry )
{
    const { ship } = world;

    return {
        x: ship.vx - ship.omega * ry,
        y: ship.vy + ship.omega * rx
    };
}
const FLOOR_RESTITUTION  = .40;
const FLOOR_FRICTION     = .68;
const FLOOR_CONTACT_SLOP = .018;
const REST_TIME          = .55;
// Contact corrections can oscillate at ledges and surface junctions. Allow
// a separate rest check for a supported pose that stays nearly motionless.
const WALL_REST_TIME  = 1.25;
const WALL_REST_POS   = .03;
const WALL_REST_ANGLE = .012;
const WALL_REST_SPEED = .16;
const WALL_REST_ROLL  = .065;

//-------------------------------------------------------------------------------------------------
// Keep fractional damage from each strike. A final hit can leave a few
// floating-point bits above zero even when it consumes the last HP.

function damageStructure ( world, fraction, reason )
{
    const { ship }  = world;
    const remaining = ship.structure - MAX_STRUCTURE * fraction;
    ship.structure  = remaining > Number.EPSILON * MAX_STRUCTURE ? remaining : 0;
    if ( ship.structure === 0 )
    {
        world.crash ( reason );
    }
}

//-------------------------------------------------------------------------------------------------
function flightActive ( world )
{
    return world.mode === "flight" || world.mode === "settling";
}

export {
    FLOOR_CONTACT_SLOP, FLOOR_FRICTION, FLOOR_RESTITUTION, INERTIA,
    LANDER_MASS, LANDER_ROLL_INERTIA, REST_TIME, ROCK_BOUNCE_SPEED, ROCK_DENSITY, ROCK_FRICTION,
    ROCK_RESTITUTION, WALL_FRICTION, WALL_RESTITUTION, WALL_REST_ANGLE,
    WALL_REST_POS, WALL_REST_ROLL, WALL_REST_SPEED, WALL_REST_TIME, WRECKAGE_QUIET_SPEED,
    contactVelocity, damageStructure, flightActive, rockRestitution
};
