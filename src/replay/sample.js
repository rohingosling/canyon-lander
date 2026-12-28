//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Interpolate recorded poses without advancing the simulation.
//-------------------------------------------------------------------------------------------------

import { clamp, lerp, normalizeAngle } from '../game/math.js';

//-------------------------------------------------------------------------------------------------
function interpolateBody ( current, next, fraction )
{
    if ( !next || current.lost || next.lost )
    {
        return current;
    }
    const rotation = normalizeAngle ( next.angle - current.angle );
    return {
        ...current,
        x:     lerp ( current.x, next.x, fraction ),
        y:     lerp ( current.y, next.y, fraction ),
        angle: normalizeAngle ( current.angle + rotation * fraction )
    };
}

//-------------------------------------------------------------------------------------------------
function interpolateParticles ( current, next, fraction )
{
    const isRock = particle => particle.kind === 'rock';
    if ( !current.some ( isRock ) )
    {
        return current;
    }

    // Rock indices change as particles expire. Only persistent IDs identify the same body.

    const rocks = new Map ( next.filter ( isRock ).map ( rock => [ rock.rockId, rock ] ) );
    return current.map ( particle => isRock ( particle )
        ? interpolateBody ( particle, rocks.get ( particle.rockId ), fraction )
        : particle );
}

//-------------------------------------------------------------------------------------------------
export function sampleReplayAt ( playback, time )
{
    const frames   = playback.frames;
    let lowerIndex = 0;
    let upperIndex = frames.length - 1;
    while ( lowerIndex < upperIndex )
    {
        const middle = Math.ceil ( ( lowerIndex + upperIndex ) / 2 );
        if ( frames [ middle ].t <= time )
        {
            lowerIndex = middle;
        }
        else
        {
            upperIndex = middle - 1;
        }
    }
    const current  = frames [ lowerIndex ];
    const next     = frames [ Math.min ( lowerIndex + 1, frames.length - 1 ) ];
    const span     = next.t - current.t;
    const fraction = span > 0 ? clamp ( ( time - current.t ) / span, 0, 1 ) : 0;

    // Hold the last intact craft until the explosion replaces it.

    let ship = current.ship;
    if ( current.mode !== 'crashed' && next.mode !== 'crashed' )
    {
        const rotation = normalizeAngle ( next.ship.a - ship.a );
        ship = {
            ...ship,
            x:    lerp ( ship.x, next.ship.x, fraction ),
            y:    lerp ( ship.y, next.ship.y, fraction ),
            a:    normalizeAngle ( ship.a + rotation * fraction ),
            vx:   lerp ( ship.vx, next.ship.vx, fraction ),
            vy:   lerp ( ship.vy, next.ship.vy, fraction ),
            fuel: lerp ( ship.fuel, next.ship.fuel, fraction )
        };
    }
    else if ( current.mode === 'crashed' && next.ship.fuel < ship.fuel )
    {
        // Only the fuel reading continues to move after breakup.

        ship = { ...ship, fuel: lerp ( ship.fuel, next.ship.fuel, fraction ) };
    }

    // The recorded horizon already follows a continuous angle through complete turns.

    return {
        ...current,
        ship,
        needles:
        {
            drift:        lerp ( current.needles.drift, next.needles.drift, fraction ),
            vertical:     lerp ( current.needles.vertical, next.needles.vertical, fraction ),
            altitude:     lerp ( current.needles.altitude, next.needles.altitude, fraction ),
            roll:         lerp ( current.needles.roll, next.needles.roll, fraction ),
            fuelFraction: lerp ( current.needles.fuelFraction, next.needles.fuelFraction, fraction ),
            padDeviation: lerp ( current.needles.padDeviation, next.needles.padDeviation, fraction )
        },
        particles:  interpolateParticles ( current.particles, next.particles, fraction ),
        wreckage:   current.wreckage.map ( ( piece, i ) => interpolateBody ( piece, next.wreckage [ i ], fraction ) ),
        t:          time,
        age:        lerp ( current.age, next.age, fraction ),
        frameIndex: lowerIndex,
        frameMix:   fraction
    };
}
