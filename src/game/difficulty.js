//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Fuel capacities, impact thresholds and first-contact landing limits.
//-------------------------------------------------------------------------------------------------

import { clamp, lerp, normalizeAngle } from './math.js';

// Hard uses a rounded Apollo LM-style touchdown envelope (NASA SP-2013-605
// and the 1968 LM news reference); collision survivability is game tuning.
const DEGREE       = Math.PI / 180;
const DIFFICULTIES = Object.freeze (
{
    easy: Object.freeze (
    {
        name: "Easy",
        fuelCapacity: 50,
        maxDescent: 4,
        maxDrift: Infinity,
        descentAtMaxDrift: 4,
        maxTilt: Infinity,
        maxRollRate: Infinity,
        floorFatal: 6,
        wallFatal: 6,
        detail: "Descend at 4 m/s or less. You can recover from tilt and sideways drift."
    } ),
    medium: Object.freeze (
    {
        name: "Medium",
        fuelCapacity: 40,
        maxDescent: 3.5,
        maxDrift: 2,
        descentAtMaxDrift: 2.8,
        maxTilt: 15 * DEGREE,
        maxRollRate: 8 * DEGREE,
        floorFatal: 4.5,
        wallFatal: 4,
        detail: "Max descent 3.5 m/s, falling to 2.8 m/s at 2 m/s drift. Tilt ≤15°, roll ≤8°/s."
    } ),
    hard: Object.freeze (
    {
        name: "Hard",
        fuelCapacity: 30,
        maxDescent: 3,
        maxDrift: 1.2,
        descentAtMaxDrift: 2.1,
        maxTilt: 6 * DEGREE,
        maxRollRate: 2 * DEGREE,
        floorFatal: 3.5,
        wallFatal: 2.5,
        detail: "Max descent 3 m/s, falling to 2.1 m/s at 1.2 m/s drift. Tilt ≤6°, roll ≤2°/s."
    } )
} );

//-------------------------------------------------------------------------------------------------
function descentLimit ( rules, velocityX )
{
    if ( !Number.isFinite ( rules.maxDrift ) )
    {
        return rules.maxDescent;
    }
    return lerp ( rules.maxDescent, rules.descentAtMaxDrift, clamp ( Math.abs ( velocityX ) / rules.maxDrift, 0, 1 ) );
}

//-------------------------------------------------------------------------------------------------
function touchdownViolation ( rules, ship )
{
    const drift = Math.abs ( ship.vx );
    const angle = Math.abs ( normalizeAngle ( ship.a ) );
    const roll  = Math.abs ( ship.omega );

    // Preserve gentle one-foot contacts; off-envelope contacts continue
    // settling before the result screen, rather than stopping the physics.

    if ( drift > rules.maxDrift + 1e-9 )
    {
        return "Touchdown sideways speed " + drift.toFixed ( 2 ) + " m/s exceeded " + rules.maxDrift + " m/s.";
    }
    const limit = descentLimit ( rules, ship.vx );
    if ( ship.vy > limit + 1e-9 )
    {
        return "Touchdown exceeded the combined descent and lateral-speed envelope (" + limit.toFixed ( 2 ) +
            " m/s descent limit at this drift).";
    }
    if ( angle > rules.maxTilt + 1e-9 )
    {
        return "Touchdown tilt " + ( angle / DEGREE ).toFixed ( 1 ) + "° exceeded " + ( rules.maxTilt / DEGREE ).toFixed ( 0 ) + "°.";
    }
    if ( roll > rules.maxRollRate + 1e-9 )
    {
        return "Touchdown roll rate " + ( roll / DEGREE ).toFixed ( 1 ) + "°/s exceeded " + ( rules.maxRollRate / DEGREE ).toFixed ( 0 ) +
            "°/s.";
    }
    return null;
}

export { DIFFICULTIES, descentLimit, touchdownViolation };
