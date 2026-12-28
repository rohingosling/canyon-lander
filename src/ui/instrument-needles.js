//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-28
// Author:      Rohin Gosling
// Description: Calibrate and damp the analog flight instruments on the flight clock.
//-------------------------------------------------------------------------------------------------

import { landerShape }           from '../game/lander.js';
import { clamp, normalizeAngle } from '../game/math.js';
import { surfaceBelow }          from '../simulation/terrain.js';

const DEGREE        = Math.PI / 180;
const RESPONSE      = 16;    // Inverse seconds. A step reaches 95% in about 0.30 seconds.
const driftAngle    = speed => clamp ( speed, -10, 10 ) * 15 * DEGREE;
const verticalAngle = speed => ( -90 - clamp ( speed, -20, 20 ) * 7.2 ) * DEGREE;

//-------------------------------------------------------------------------------------------------
// The strip and altimeter measure the same clearance below the lowest point of the hull.

function groundClearance ( terrain, ship )
{
    const surface = surfaceBelow ( terrain, ship.x, ship.y );
    return Math.max ( 0, surface - ship.y - landerShape ( ship.a ).maxY );
}

// Exact critically damped spring response. Use unwrapped coordinates so speed needles
// travel between their stops and the altimeter can make multiple revolutions.

function advanceNeedle ( needle, target, dt, decay )
{
    if ( needle.position === undefined )
    {
        needle.position = target;
    }
    else if ( dt > 0 )
    {
        const offset    = needle.position - needle.target;
        const slope     = needle.rate + RESPONSE * offset;
        needle.position = needle.target + ( offset + slope * dt ) * decay;
        needle.rate     = ( needle.rate - RESPONSE * slope * dt ) * decay;
    }

    // A contact can replace a target several times on the same tick. Only the final
    // reading drives the next interval, and no time passes between those updates.

    needle.target = target;
    return needle.position;
}

function createInstrumentNeedles ()
{
    const drift    = { rate: 0 };
    const vertical = { rate: 0 };
    const altitude = { rate: 0 };
    const roll     = { rate: 0 };
    const fuel     = { rate: 0 };
    const vor      = { rate: 0 };
    let previousTime;

    return ( terrain, ship, time ) =>
    {
        const dt     = time - ( previousTime ?? time );
        const decay  = Math.exp ( -RESPONSE * dt );
        previousTime = time;

        // Follow the previous target across ±180°. The damped horizon can lag by
        // more than half a turn during a spin, so it cannot identify the next turn.

        const previousRoll = roll.target ?? ship.a;
        const unwrapped    = previousRoll + normalizeAngle ( ship.a - previousRoll );
        const fraction     = clamp ( ship.fuel / ship.capacity, 0, 1 );

        // The bar moves toward the goal pad, reaching its stop over either edge.
        // Use world coordinates so roll, replay zoom and fuel stops have no effect.

        const { left, right } = terrain.pad;
        const padCenter       = ( left + right ) / 2;
        const halfWidth       = ( right - left ) / 2;
        const deviation       = clamp ( ( padCenter - ship.x ) / halfWidth, -1, 1 );

        // Damping metres once keeps the two altitude hands geared together at 10:1.

        return {
            drift:        advanceNeedle ( drift, driftAngle ( ship.vx ), dt, decay ),
            vertical:     advanceNeedle ( vertical, verticalAngle ( ship.vy ), dt, decay ),
            altitude:     advanceNeedle ( altitude, groundClearance ( terrain, ship ), dt, decay ),
            roll:         advanceNeedle ( roll, unwrapped, dt, decay ),
            fuelFraction: advanceNeedle ( fuel, fraction, dt, decay ),
            padDeviation: advanceNeedle ( vor, deviation, dt, decay )
        };
    };
}

export { createInstrumentNeedles, driftAngle, groundClearance, verticalAngle };
