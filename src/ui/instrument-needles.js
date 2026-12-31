//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-28
// Author:      Rohin Gosling
// Description: Calibrate and damp the analog flight instruments on the flight clock.
//-------------------------------------------------------------------------------------------------

import { LANDER_MASS }                 from '../game/constants.js';
import { landerShape }                 from '../game/lander.js';
import { clamp, lerp, normalizeAngle } from '../game/math.js';
import { surfaceBelow }                from '../simulation/terrain.js';

const DEGREE               = Math.PI / 180;
const RESPONSE             = 16;    // Inverse seconds. A step reaches 95% in about 0.30 seconds.
const VERTICAL_SPEED_RANGE = 15;
const IMPACT_FREQUENCY     = 2 * Math.PI * 4;           // Four cycles per second.
const IMPACT_DECAY         = 4.6;                       // About 1% remains after one second.
const IMPACT_RESPONSE      = 18 * DEGREE / LANDER_MASS; // Radians per kg·m/s of incoming momentum.
const TOUCHDOWN_RESPONSE   = 4 * DEGREE;                // Radians per m/s absorbed by the feet.
const IMPACT_LIMIT         = 20 * DEGREE;
const ROCK_FREQUENCY       = 2 * Math.PI * 3;
const ROCK_RESPONSE        = 2 * IMPACT_RESPONSE;
const ROCK_LIMIT           = 30 * DEGREE;
const ENGINE_PITCH         = 10 * DEGREE;
const PITCH_PEAK_SECONDS   = .6;
const PITCH_RETURN_SECONDS = 1.2;
const ENGINE_PITCH_SECONDS = PITCH_PEAK_SECONDS + PITCH_RETURN_SECONDS;

// Zero vertical speed points left. Each half of the scale spans 144 degrees.

const driftAngle    = speed => clamp ( speed, -10, 10 ) * 15 * DEGREE;
const verticalAngle = speed => ( -90 - 144 * clamp ( speed / VERTICAL_SPEED_RANGE, -1, 1 ) ) * DEGREE;

//-------------------------------------------------------------------------------------------------
// The strip and altimeter measure the same clearance below the lowest point of the hull.

function groundClearance ( terrain, ship )
{
    const surface = surfaceBelow ( terrain, ship.x, ship.y );
    return Math.max ( 0, surface - ship.y - landerShape ( ship.a ).maxY );
}

//-------------------------------------------------------------------------------------------------
// Each deck has a non-directional beacon at its centre. Use the permanent deck list
// so a beacon stays on after service. Exact ties favour the goal, then level order.

function adfBearing ( terrain, ship )
{
    let east           = ( terrain.pad.left + terrain.pad.right ) / 2 - ship.x;
    let north          = ship.y - terrain.pad.y;
    let nearestSquared = east * east + north * north;
    for ( const deck of terrain.serviceStops )
    {
        const offsetEast      = ( deck.left + deck.right ) / 2 - ship.x;
        const offsetNorth     = ship.y - deck.y;
        const distanceSquared = offsetEast * offsetEast + offsetNorth * offsetNorth;
        if ( distanceSquared < nearestSquared )
        {
            east           = offsetEast;
            north          = offsetNorth;
            nearestSquared = distanceSquared;
        }
    }

    // Bearings run clockwise from north. World y increases down the screen.

    return Math.atan2 ( east, north );
}

//-------------------------------------------------------------------------------------------------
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

// Follow the previous target across ±180°. The visible hand can lag the target
// during a spin or a change of beacon. Preserve the short arc in replay samples.

function advanceAngle ( needle, angle, dt, decay )
{
    const previous  = needle.target ?? angle;
    const unwrapped = previous + normalizeAngle ( angle - previous );
    return advanceNeedle ( needle, unwrapped, dt, decay );
}

//-------------------------------------------------------------------------------------------------
// Advance the damped sine and cosine components together. A strike changes
// the rate without jumping either instrument. Limit the combined swing.

function advanceImpactSwing ( motion, amplitude, dt, frequency, maximum )
{
    if ( dt > 0 && ( motion.amplitude || motion.position || motion.swing ) )
    {
        const position = motion.position;
        const limit    = Math.sqrt ( Math.max ( 0, maximum ** 2 - position ** 2 ) );
        const swing    = Math.min ( limit, motion.swing + motion.amplitude );
        const decay    = Math.exp ( -IMPACT_DECAY * dt );
        const cosine   = Math.cos ( frequency * dt ) * decay;
        const sine     = Math.sin ( frequency * dt ) * decay;

        motion.position = position * cosine + swing * sine;
        motion.swing    = swing * cosine - position * sine;
        if ( Math.hypot ( motion.position, motion.swing ) < .01 * DEGREE )
        {
            motion.position = 0;
            motion.swing    = 0;
        }
    }

    // Several snapshots can share a tick. Only the final combined amplitude
    // drives the next interval, even when the recorder is forced mid-step.

    motion.amplitude = amplitude;
    return motion.position;
}

//-------------------------------------------------------------------------------------------------
// Quintic easing brings both velocity and acceleration to zero at the
// peak and again when the horizon reaches the fixed wings.

const smootherstep = phase => phase ** 3 * ( 10 + phase * ( 6 * phase - 15 ) );

// Each command edge moves the horizon through one smooth excursion. A quick
// reversal starts at the current pitch. Only the final command on a tick
// takes effect, even when a contact forces several snapshots at that time.

function advanceEnginePitch ( motion, engaged, dt )
{
    if ( dt > 0 )
    {
        if ( motion.engaged !== motion.requested )
        {
            motion.engaged = motion.requested;
            motion.origin  = motion.pitch;
            motion.elapsed = 0;
        }
        motion.elapsed += dt;
        const target = motion.engaged ? -ENGINE_PITCH : ENGINE_PITCH;
        if ( motion.elapsed < PITCH_PEAK_SECONDS )
        {
            const phase  = motion.elapsed / PITCH_PEAK_SECONDS;
            motion.pitch = lerp ( motion.origin, target, smootherstep ( phase ) );
        }
        else if ( motion.elapsed < ENGINE_PITCH_SECONDS - 1e-9 )
        {
            const remaining = ( ENGINE_PITCH_SECONDS - motion.elapsed ) / PITCH_RETURN_SECONDS;
            motion.pitch    = target * smootherstep ( remaining );
        }
        else
        {
            motion.pitch = 0;
        }
    }
    motion.requested = engaged;
    return motion.pitch;
}

//-------------------------------------------------------------------------------------------------

function createInstrumentNeedles ()
{
    const drift    = { rate: 0 };
    const vertical = { rate: 0 };
    const altitude = { rate: 0 };
    const roll     = { rate: 0 };
    const impact   = { position: 0, swing: 0, amplitude: 0 };
    const rock     = { position: 0, swing: 0, amplitude: 0 };
    const engine   = { engaged: false, requested: false, elapsed: ENGINE_PITCH_SECONDS, pitch: 0 };
    const fuel     = { rate: 0 };
    const adf      = { rate: 0 };
    const vor      = { rate: 0 };
    let previousTime;

    return ( terrain, ship, time, impactMomentum = 0, touchdownSpeed = 0, rockImpactMomentum = 0,
             mainEngaged = ship.main, rollAngle = ship.a ) =>
    {
        const dt     = time - ( previousTime ?? time );
        const decay  = Math.exp ( -RESPONSE * dt );
        previousTime = time;

        // Keep rock strikes independent of simultaneous touchdown or wall
        // impacts. Only the attitude indicator receives the engine motion.

        const amplitude    = ( impactMomentum - rockImpactMomentum ) * IMPACT_RESPONSE + touchdownSpeed * TOUCHDOWN_RESPONSE;
        const surfaceSwing = advanceImpactSwing ( impact, amplitude, dt, IMPACT_FREQUENCY, IMPACT_LIMIT );
        const rockSwing    = advanceImpactSwing ( rock, rockImpactMomentum * ROCK_RESPONSE, dt, ROCK_FREQUENCY, ROCK_LIMIT );
        const swing        = clamp ( surfaceSwing + rockSwing, -ROCK_LIMIT, ROCK_LIMIT );
        const enginePitch  = advanceEnginePitch ( engine, mainEngaged, dt );
        const bearing      = advanceAngle ( adf, adfBearing ( terrain, ship ), dt, decay );
        const fraction     = clamp ( ship.fuel / ship.capacity, 0, 1 );

        // Record the direction to the goal. The renderer reverses it for the external view.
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
            roll:         advanceAngle ( roll, rollAngle, dt, decay ),
            pitch:        swing + enginePitch,
            fuelFraction: advanceNeedle ( fuel, fraction, dt, decay ),
            adfBearing:   bearing + swing,
            padDeviation: advanceNeedle ( vor, deviation, dt, decay )
        };
    };
}

export { VERTICAL_SPEED_RANGE, adfBearing, createInstrumentNeedles, driftAngle, groundClearance, verticalAngle };
