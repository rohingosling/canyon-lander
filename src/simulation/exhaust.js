//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Integrate exhaust pressure and its moment over exposed loose rocks.
//-------------------------------------------------------------------------------------------------

import { clamp }                                         from '../game/math.js';
import { jetRadius }                                     from './jets.js';
import { terrainHit, unobstructed }                      from './plume.js';
import { rockCliffContact, rockGroundContact, wakeRock } from './rocks.js';

// Game tuning in pascals at the nozzle centre. Pressure drops with expanding
// jet area and tapers to zero at the end of the invisible pressure field.

const MAIN_PRESSURE  = 100000;
const ROLL_PRESSURE  = 140000;
const STRIP_COUNT    = 4;
const WASH_RADIUS    = 3.5;
const WASH_FRACTION  = .30;
const WASH_CLEARANCE = .012;

//-------------------------------------------------------------------------------------------------
// The main jet spreads out under the landing feet when its centre hits the supporting
// face. Confine it to that finite edge and the remaining range in metres.

function surfaceWash ( terrain, jet, contact )
{
    if ( jet.command !== "main" || !contact || contact.ny >= -.55 )
    {
        return null;
    }
    const hit = terrainHit ( terrain, jet.x, jet.y, jet.dx, jet.dy, jet.reach );
    if ( !hit?.side || hit.incidence < .7 || hit.edgeStart === undefined ||
        contact.x < Math.min ( hit.edgeStart, hit.edgeEnd ) || contact.x > Math.max ( hit.edgeStart, hit.edgeEnd ) ||
        Math.abs ( ( contact.x - hit.x ) * hit.nx + ( contact.y - hit.y ) * hit.ny ) > WASH_CLEARANCE )
    {
        return null;
    }
    // The concentrated splash doubles the sideways pressure within 2 m of
    // the surface. Fade back to diffuse wash at 6 m without extending its reach.
    return {
        radius: Math.min ( WASH_RADIUS, jet.reach - hit.distance ) * hit.incidence,
        strength: clamp ( ( 6 - hit.distance ) / 4, 0, 1 )
    };
}

//-------------------------------------------------------------------------------------------------
// Gas hitting a solid face spreads along it. A purely axial impulse would pin a loose
// stone against its support. Redirect 80–95% of the incident normal component along the
// face, retaining a little downward load. Never increase the available impulse.

function flowDirection ( contact, rock, jet, offset, splash )
{
    const inward  = contact ? -( jet.dx * contact.nx + jet.dy * contact.ny ) : 0;
    if ( inward <= 0 )
    {
        return jet;
    }
    const { nx, ny } = contact;
    const along      = jet.dy * nx - jet.dx * ny;

    // Flow splits at the impact point. Oblique jets favour their downstream side.
    // For an exactly centred strike use the rock's contact point to break the tie.

    const side    = Math.sign ( offset + along * rock.size ) ||
                    Math.sign ( ( rock.y - contact.y ) * nx - ( rock.x - contact.x ) * ny ) || 1;
    const tangent = along + side * ( .8 + .15 * splash ) * inward;
    const normal  = -.1 * inward;
    const scale   = 1 / Math.max ( 1, Math.hypot ( tangent, normal ) );
    return {
        dx: ( normal * nx - tangent * ny ) * scale,
        dy: ( normal * ny + tangent * nx ) * scale
    };
}

//-------------------------------------------------------------------------------------------------
// Use the same nominal sphere as the rock's mass and inertia. At its centre
// depth, clip its diameter to the plume and split the overlap into strips.
// Each strip can be shadowed independently. The signed arm along (dy, -dx)
// is also the cross product of that arm vector with the unit jet direction.

function applyExhaust ( terrain, rock, jets, dt, report )
{
    if ( dt <= 0 )
    {
        return;
    }
    for ( const jet of jets )
    {
        const x        = rock.x - jet.x;
        const y        = rock.y - jet.y;
        const distance = x * jet.dx + y * jet.dy;
        if ( distance <= 0 || distance >= jet.reach )
        {
            continue;
        }

        const radius = jetRadius ( jet, distance );
        const offset = x * jet.dy - y * jet.dx;
        if ( Math.abs ( offset ) >= rock.size + ( jet.command === "main" ? WASH_RADIUS : radius ) )
        {
            continue;
        }
        // Give settled stones the strongest initial push. Once a stone is
        // moving at 3 m/s it receives only the regular surface flow.
        const contact = rockGroundContact ( { terrain }, rock, WASH_CLEARANCE ) ??
                        rockCliffContact ( { terrain }, rock, WASH_CLEARANCE );
        const surface = surfaceWash ( terrain, jet, contact );
        const wash    = surface?.radius ?? 0;
        const splash  = surface ? surface.strength * Math.max ( 0, 1 - Math.hypot ( rock.vx, rock.vy ) / 3 ) : 0;
        const span    = Math.max ( radius, wash );
        const low     = Math.max ( -rock.size, -span - offset );
        const high    = Math.min (  rock.size,  span - offset );
        if ( low >= high )
        {
            continue;
        }

        // Equal-area strips sum to the smaller disk area at full overlap.
        // The caller supplies only the powered portion of the tick in seconds.

        const peak      = jet.command === "main" ? MAIN_PRESSURE : ROLL_PRESSURE;
        const pressure  = peak * ( jet.radius / radius ) ** 2 * ( 1 - distance / jet.reach );
        const width     = ( high - low ) / STRIP_COUNT;
        const stripArea = Math.PI * Math.min ( rock.size, radius ) * width / 2;
        let impulse     = 0;
        let moment      = 0;
        let exposed     = 0;
        for ( let i = 0; i < STRIP_COUNT; i++ )
        {
            const arm = low + ( i + .5 ) * width;
            if ( !unobstructed ( terrain, jet.x, jet.y, rock.x + jet.dy * arm, rock.y - jet.dx * arm ) )
            {
                continue;
            }
            const lateral      = offset + arm;
            const direct       = 1 - ( lateral / radius ) ** 2;
            const spread       = wash > 0 ? WASH_FRACTION * ( 1 + splash ) * ( 1 - ( lateral / wash ) ** 2 ) : 0;
            const stripImpulse = pressure * Math.max ( direct, spread, 0 ) * stripArea * dt;
            exposed++;
            impulse += stripImpulse;
            moment  += arm * stripImpulse;
        }
        const flow = impulse > 0 ? flowDirection ( contact, rock, jet, offset, splash ) : jet;

        // The strips lie across the jet, so only the axial part of the deflected
        // impulse contributes to their moment about the centre.

        moment *= flow.dx * jet.dx + flow.dy * jet.dy;
        report?. ( rock, jet, {
            distance, offset, radius, wash, exposed, strips: STRIP_COUNT, redirected: flow !== jet,
            impulseX: flow.dx * impulse, impulseY: flow.dy * impulse, moment, dt
        } );
        if ( impulse > 0 )
        {
            rock.vx   += flow.dx * impulse / rock.mass;
            rock.vy   += flow.dy * impulse / rock.mass;
            rock.spin += moment / rock.inertia;
            wakeRock ( rock );
        }
    }
}

export { applyExhaust };
