//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Shared interpolation, angle normalization and seeded level randomness.
//-------------------------------------------------------------------------------------------------

const clamp          = ( v, a, b ) => Math.max ( a, Math.min ( b, v ) );
const lerp           = ( a, b, t ) => a + ( b - a ) * t;
const normalizeAngle = a => Math.atan2 ( Math.sin ( a ), Math.cos ( a ) );
const seeded         = ( seed ) => () =>
{
    seed |= 0;
    seed  = seed + 0x6D2B79F5 | 0;
    let t = Math.imul ( seed ^ seed >>> 15, 1 | seed );
    t     = t + Math.imul ( t ^ t >>> 7, 61 | t ) ^ t;
    return ( ( t ^ t >>> 14 ) >>> 0 ) / 4294967296;
};

export { clamp, lerp, normalizeAngle, seeded };
