//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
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
// Only a transfer changes the supply list. A deck absent from the next
// sample gives up its last fuel at that instant and stays solid throughout.

function interpolateFuelStops ( current, next, fraction )
{
    if ( current === next || fraction === 0 )
    {
        return current;
    }
    return current.map ( supply =>
    {
        const after = next.find ( stop => stop.x === supply.x && stop.y === supply.y );
        return after === supply ? supply : { ...supply, fuel: lerp ( supply.fuel, after?.fuel ?? 0, fraction ) };
    } );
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
        // Damage is instantaneous. Only interpolate HP restored between repair ticks.
        const rotation = normalizeAngle ( next.ship.a - ship.a );
        ship = {
            ...ship,
            x:         lerp ( ship.x, next.ship.x, fraction ),
            y:         lerp ( ship.y, next.ship.y, fraction ),
            a:         normalizeAngle ( ship.a + rotation * fraction ),
            vx:        lerp ( ship.vx, next.ship.vx, fraction ),
            vy:        lerp ( ship.vy, next.ship.vy, fraction ),
            fuel:      lerp ( ship.fuel, next.ship.fuel, fraction ),
            structure: next.ship.structure > ship.structure ? lerp ( ship.structure, next.ship.structure, fraction ) : ship.structure
        };
    }
    else if ( current.mode === 'crashed' && next.ship.fuel < ship.fuel )
    {
        // Keep the impact pose as fuel burns off. Cabin roll is recorded in the needles.

        ship = { ...ship, fuel: lerp ( ship.fuel, next.ship.fuel, fraction ) };
    }

    // Horizon and ADF angles are already continuous across the ±180° boundary.

    return {
        ...current,
        ship,
        fuelStops:    interpolateFuelStops ( current.fuelStops, next.fuelStops, fraction ),
        repairSupply: lerp ( current.repairSupply, next.repairSupply, fraction ),
        needles:
        {
            drift:        lerp ( current.needles.drift, next.needles.drift, fraction ),
            vertical:     lerp ( current.needles.vertical, next.needles.vertical, fraction ),
            altitude:     lerp ( current.needles.altitude, next.needles.altitude, fraction ),
            roll:         lerp ( current.needles.roll, next.needles.roll, fraction ),
            pitch:        lerp ( current.needles.pitch, next.needles.pitch, fraction ),
            fuelFraction: lerp ( current.needles.fuelFraction, next.needles.fuelFraction, fraction ),
            adfBearing:   lerp ( current.needles.adfBearing, next.needles.adfBearing, fraction ),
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
