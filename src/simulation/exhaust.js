//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Apply main and attitude jet pressure to exposed rocks and impact dust.
//-------------------------------------------------------------------------------------------------

import { PIXELS_PER_METRE }                              from '../game/constants.js';
import { clamp }                                         from '../game/math.js';
import { ROCK_DENSITY }                                  from './contacts.js';
import { dustRadius, dustVelocityScale }                 from './effects.js';
import { jetRadius }                                     from './jets.js';
import { jetTerrainHit, terrainHit, unobstructed }       from './plume.js';
import { rockCliffContact, rockGroundContact, wakeRock } from './rocks.js';

// Game tuning in pascals at the nozzle centre. Pressure drops with expanding
// jet area and tapers to zero at the end of the invisible pressure field.

const MAIN_PRESSURE  = 100000;
const ROLL_PRESSURE  = 140000;
const STRIP_COUNT    = 4;
const WASH_RADIUS    = 3.5;
const WASH_FRACTION  = .30;
const WASH_CLEARANCE = .012;

// Each puff follows a representative grain the size of the smallest plume
// grain. The expanding cloud changes exposure but leaves that ratio fixed.

const DUST_RADIUS        = .07;
const DUST_AREA_PER_MASS = 3 / ( 4 * ROCK_DENSITY * DUST_RADIUS );
const DUST_CLEARANCE     = .10; // Includes the 7 cm offset at a fresh impact.
const DUST_WASH_RADIUS   = 8;   // Metres either side of a head-on main jet strike.
const DUST_WASH_HEIGHT   = 1.5;
const DUST_WASH_SPEED    = 16;  // Maximum speed imparted along the flow in m/s.
const DUST_SURFACE_GAP   = .000005; // Metres, above ray tolerance but below one tick of fall.

//-------------------------------------------------------------------------------------------------
function axialPressure ( jet, distance, radius )
{
    const peak = jet.command === "main" ? MAIN_PRESSURE : ROLL_PRESSURE;
    return peak * ( jet.radius / radius ) ** 2 * ( 1 - distance / jet.reach );
}

//-------------------------------------------------------------------------------------------------
function pressureFraction ( lateral, radius, wash, splash )
{
    const direct = 1 - ( lateral / radius ) ** 2;
    const spread = wash > 0 ? WASH_FRACTION * ( 1 + splash ) * ( 1 - ( lateral / wash ) ** 2 ) : 0;
    return Math.max ( direct, spread, 0 );
}

//-------------------------------------------------------------------------------------------------
// The main jet spreads out under the landing feet when its centre hits the supporting
// face. Confine it to that finite edge and the remaining range in metres.

function surfaceWash ( terrain, jet, contact, body, velocityScale = 1 )
{
    if ( jet.command !== "main" || !contact || contact.ny >= -.55 )
    {
        return null;
    }
    const hit = jetTerrainHit ( terrain, jet );
    if ( !hit?.side || hit.incidence < .7 || hit.edgeStart === undefined ||
        contact.x < Math.min ( hit.edgeStart, hit.edgeEnd ) || contact.x > Math.max ( hit.edgeStart, hit.edgeEnd ) ||
        Math.abs ( ( contact.x - hit.x ) * hit.nx + ( contact.y - hit.y ) * hit.ny ) > WASH_CLEARANCE )
    {
        return null;
    }
    // The concentrated splash doubles the sideways pressure within 2 m of
    // the surface. Fade back to diffuse wash at 6 m or a speed of 3 m/s.
    const speed = Math.hypot ( body.vx, body.vy ) * Math.abs ( velocityScale );
    return {
        radius: Math.min ( WASH_RADIUS, jet.reach - hit.distance ) * hit.incidence,
        strength: clamp ( ( 6 - hit.distance ) / 4, 0, 1 ) * Math.max ( 0, 1 - speed / 3 )
    };
}

//-------------------------------------------------------------------------------------------------
// Gas hitting a solid face spreads along it. A purely axial impulse would pin a loose
// stone against its support. Redirect 80–95% of the incident normal component along the
// face, retaining a little downward load. Never increase the available impulse.

function flowDirection ( contact, body, jet, offset, splash )
{
    const inward  = contact ? -( jet.dx * contact.nx + jet.dy * contact.ny ) : 0;
    if ( inward <= 0 )
    {
        return jet;
    }
    const { nx, ny } = contact;
    const along      = jet.dy * nx - jet.dx * ny;

    // Flow splits at the impact point. Oblique jets favour their downstream side.
    // For an exactly centred strike use the contact point to break the tie.
    // Rocks retain a downward load. Dust lifts away from the struck face.

    const dust    = body.kind === "dust";
    const size    = dust ? DUST_RADIUS : body.size;
    const side    = Math.sign ( offset + along * size ) ||
                    Math.sign ( ( body.y - contact.y ) * nx - ( body.x - contact.x ) * ny ) || 1;
    const tangent = along + side * ( .8 + .15 * splash ) * inward;
    const normal  = ( dust ? .25 : -.1 ) * inward;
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
        const surface = surfaceWash ( terrain, jet, contact, rock );
        const wash    = surface?.radius ?? 0;
        const splash  = surface?.strength ?? 0;
        const span    = Math.max ( radius, wash );
        const low     = Math.max ( -rock.size, -span - offset );
        const high    = Math.min (  rock.size,  span - offset );
        if ( low >= high )
        {
            continue;
        }

        // Equal-area strips sum to the smaller disk area at full overlap.
        // The caller supplies only the powered portion of the tick in seconds.

        const pressure  = axialPressure ( jet, distance, radius );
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
            const stripImpulse = pressure * pressureFraction ( lateral, radius, wash, splash ) * stripArea * dt;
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

//-------------------------------------------------------------------------------------------------
// Locate the main jet strike once per powered tick. Keep the dust wash
// effective throughout the jet's reach, tapering with pressure and incidence.

function dustWash ( terrain, jets, hit = jets [ 0 ] && jetTerrainHit ( terrain, jets [ 0 ] ) )
{
    const jet = jets [ 0 ];
    if ( jet?.command !== "main" )
    {
        return null;
    }
    if ( !hit?.side || hit.ny >= -.55 || hit.incidence < .55 || hit.edgeStart === undefined )
    {
        return null;
    }
    return {
        hit,
        radius: DUST_WASH_RADIUS * hit.incidence,
        pressure: 1.5 * hit.incidence * axialPressure ( jet, hit.distance, jetRadius ( jet, hit.distance ) )
    };
}

//-------------------------------------------------------------------------------------------------
// Project the puff centre onto the finite, widening jet. Even when the
// centre misses, the overlapping part of the cloud catches some pressure.
// Weight the soft edge less than the core, including at the two ends.

function dustPressure ( jet, distance, lateral, cloud )
{
    if ( distance <= -cloud || distance >= jet.reach + cloud || lateral >= jetRadius ( jet, jet.reach ) + cloud )
    {
        return 0;
    }
    const outside = Math.max ( 0, lateral - jetRadius ( jet, distance ) );
    const depth   = clamp ( distance + outside * jet.spread / ( 1 + jet.spread ** 2 ), 0, jet.reach );
    const gap     = Math.max ( 0, lateral - jetRadius ( jet, depth ) );
    const overlap = 1 - ( ( distance - depth ) ** 2 + gap ** 2 ) / ( cloud * cloud );
    if ( overlap <= 0 )
    {
        return 0;
    }

    // Sample inside the intercepted length. This lets the front of a
    // cloud catch the tip without applying full nozzle pressure to it.
    const start  = Math.max ( 0, distance - cloud );
    const end    = Math.min ( jet.reach, distance + cloud );
    const sample = ( start + end ) / 2;
    const edge   = .5 * overlap ** 2 * axialPressure ( jet, sample, jetRadius ( jet, sample ) );
    if ( distance <= 0 || distance >= jet.reach )
    {
        return edge;
    }
    const radius = jetRadius ( jet, distance );
    return Math.max ( edge, axialPressure ( jet, distance, radius ) * pressureFraction ( lateral, radius, 0, 0 ) );
}

//-------------------------------------------------------------------------------------------------
// Follow adjoining slate slopes. Keep wash on a ledge or metal deck
// confined to that face, and require a clear path from the nozzle.

function applyDustExhaust ( terrain, puff, jets, dt, wash = dustWash ( terrain, jets ) )
{
    const cloud = dustRadius ( puff ) / PIXELS_PER_METRE;
    if ( !( cloud > 0 && dt > 0 ) )
    {
        return;
    }
    for ( const jet of jets )
    {
        const x        = puff.x - jet.x;
        const y        = puff.y - jet.y;
        const distance = x * jet.dx + y * jet.dy;
        const offset   = x * jet.dy - y * jet.dx;
        const direct   = dustPressure ( jet, distance, Math.abs ( offset ), cloud );
        const surface  = jet.command === "main" && wash && Math.abs ( offset ) < wash.radius + cloud &&
            Math.abs ( distance - wash.hit.distance ) < DUST_WASH_HEIGHT + wash.radius;
        if ( !direct && !surface )
        {
            continue;
        }

        const length    = Math.hypot ( x, y );
        const clearance = surface ? DUST_WASH_HEIGHT : DUST_CLEARANCE;
        const contact   = terrainHit ( terrain, jet.x, jet.y, x / ( length || 1 ), y / ( length || 1 ), length + clearance );
        if ( contact && ( !contact.side || contact.distance < length - 1e-7 ) )
        {
            continue;
        }
        let spread = 0;
        if ( surface && contact?.side === wash.hit.side && contact.ny < -.55 &&
             ( contact.side === "slate" || contact.edgeStart === wash.hit.edgeStart && contact.edgeEnd === wash.hit.edgeEnd ) )
        {
            const height = ( contact.distance - length ) / DUST_WASH_HEIGHT;
            const width  = Math.abs ( offset ) / ( wash.radius + cloud );
            spread = wash.pressure * ( 1 - width ** 2 ) ** 2 * ( 1 - height ** 2 );
        }
        const pressure = Math.max ( direct, spread );
        if ( pressure <= 0 )
        {
            continue;
        }
        const face = spread > 0 || contact?.distance <= length + DUST_CLEARANCE ? contact : null;
        const flow = flowDirection ( face, puff, jet, offset, spread > 0 ? 1 : 0 );

        const rate    = dustVelocityScale ( puff );
        const current = ( puff.vx * flow.dx + puff.vy * flow.dy ) * rate;
        const speed   = Math.min ( pressure * DUST_AREA_PER_MASS * dt, DUST_WASH_SPEED - current );
        if ( speed <= 0 )
        {
            continue;
        }

        // A path starting exactly on the floor counts as inside solid
        // terrain. Start the swept motion just outside the exposed face.
        if ( face && face.distance <= length + 1e-7 )
        {
            puff.x = face.x + face.nx * DUST_SURFACE_GAP;
            puff.y = face.y + face.ny * DUST_SURFACE_GAP;
        }
        puff.liftTime    = undefined;
        puff.settledDust = false;
        puff.jetDriven   = true;
        puff.vx          = puff.vx * rate + flow.dx * speed;
        puff.vy          = puff.vy * rate + flow.dy * speed;
    }
}

export { DUST_SURFACE_GAP, applyDustExhaust, applyExhaust, dustWash };
