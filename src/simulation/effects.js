//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Contact sounds, foot dust, engine exhaust and impact ejecta.
//-------------------------------------------------------------------------------------------------

import { clamp } from '../game/math.js';
import { mainPlumeTerrainHit, plumeParticleOrigin } from './plume.js';
import { spawnFallingRock } from './rocks.js';

// Rate-limit repeated impulses from the same pad on the same surface,
// not impacts from different pads. Static support and solver chatter
// are silent; genuine successive bounces can overlap audibly.

//-------------------------------------------------------------------------------------------------
function emitFootContact ( world, surface, footSide, approach, impulse )
{
    if ( !footSide || approach <= .035 || impulse <= .006 )
    {
        return;
    }
    const key = surface + ":" + footSide;
    if ( world.age - ( world.footSoundAt [ key ] ?? -Infinity ) < .050 )
    {
        return;
    }
    world.footSoundAt [ key ] = world.age;
    // Normal approach speed times the mass-normalized normal impulse is
    // a contact-energy proxy. Its square root maps smoothly to sound level.
    // Do not add a loudness floor or boost for lateral scraping: gentle
    // contacts whisper, hard impacts rumble more strongly.
    const strength = clamp ( Math.sqrt ( approach * impulse ) / 2.2, 0, 1 );
    world.events.sound ( "foot", strength );
}

// Scale the actual dust cloud, not just its particle count, with the
// foot's incoming normal contact speed (m/s, including rotation). Give
// soft touches tiny puffs and harder hits a wider, denser ballistic fan.
// Per-foot/per-surface throttling prevents dust from static solver chatter.

//-------------------------------------------------------------------------------------------------
function emitFootDust ( world, contact, approach, impulse )
{
    if ( !contact.footSide || approach <= .035 || impulse <= .006 )
    {
        return;
    }
    const key             = contact.side + ":" + contact.footSide;
    const previousContact = world.footDustAt [ key ];
    // Allow a substantially stronger second impact during the short cooldown,
    // but never let repeated near-stationary impulses create a dust cloud.
    if ( previousContact && world.age - previousContact.age < .13 && approach <= previousContact.speed * 1.8 + .15 )
    {
        return;
    }
    world.footDustAt [ key ] = {
        age: world.age,
        speed: approach
    };
    const scale = clamp ( .40 + .48 * approach, .42, 3.2 );
    const count = Math.round ( 3 + 3 * scale );
    const tx    = -contact.ny;
    const ty    = contact.nx;
    for ( let i = 0; i < count; i++ )
    {
        const life   = ( .22 + world.random() * .35 ) * clamp ( .80 + .20 * scale, .85, 1.3 );
        const normal = ( .50 + world.random() * 1.3 ) * scale;
        const along  = ( world.random() - .5 ) * 3.2 * scale;
        const spread = ( world.random() - .5 ) * .18 * scale;
        const origin = plumeParticleOrigin ( world.terrain, contact, 0, spread );
        if ( !origin )
        {
            continue;
        }
        world.particles.push (
        {
            kind: "dust",
            footContactDust: true,
            footSide: contact.footSide,
            impactSide: contact.side,
            ...origin,
            vx: contact.nx * normal + tx * along,
            vy: contact.ny * normal + ty * along,
            life,
            max: life,
            gravity: 1,
            size: ( .7 + world.random() * 1.2 ) * scale,
            color: "#adb6ba"
        } );
    }
}

//-------------------------------------------------------------------------------------------------
function emitHullContact ( world, surface, approach, impulse )
{
    if ( approach <= .035 || impulse <= .006 )
    {
        return;
    }
    const key = surface + ":hull";
    if ( world.age - ( world.footSoundAt [ key ] ?? -Infinity ) < .050 )
    {
        return;
    }
    world.footSoundAt [ key ] = world.age;
    world.events.sound ( "hull", clamp ( Math.sqrt ( approach * impulse ) / 2.2, 0, 1 ) );
}

//-------------------------------------------------------------------------------------------------
function emitPlumeSplash ( world, craft, dt, jet )
{
    const { terrain } = world;

    world.plumeRockCooldown = Math.max ( 0, world.plumeRockCooldown - dt );
    const hit               = mainPlumeTerrainHit ( terrain, craft, jet );
    if ( !hit )
    {
        world.plumeDustCredit = 0;
        return;
    }
    const wall  = hit.side === "l" || hit.side === "r";
    const tx    = -hit.ny;
    const ty    = hit.nx;
    const drift = hit.dx * tx + hit.dy * ty;
    // A dense two-sided ballistic dust fan, rather than a sparse trickle.
    // Accumulate a fractional emission rate independent of the frame rate:
    // approximately five times the old number of grains at the same strength.
    world.plumeDustCredit = Math.min ( 4, world.plumeDustCredit + dt * ( 72 + 78 * hit.strength ) );
    while ( world.plumeDustCredit >= 1 )
    {
        world.plumeDustCredit -= 1;
        for ( const sign of [ -1, 1 ] )
        {
            // Fine fast regolith skims along the surface while coarser, brighter
            // grains are deflected farther out into the canyon.
            const fine   = world.random() < .70;
            const radius = fine ? .07 + world.random() * .085 : .13 + world.random() * .13;
            const life   = .52 + world.random() * .44;
            const spread = sign * ( .08 + world.random() * .48 );
            // At sharp ledges retry at the contact itself instead of wasting the
            // whole emission pair if the wider source would be inside a cliff.
            const origin = plumeParticleOrigin ( terrain, hit, radius, spread ) || plumeParticleOrigin ( terrain, hit, radius, 0 );
            if ( !origin )
            {
                continue;
            }
            const along = sign * ( fine ? 4.4 + world.random() * 7.2 : 2.6 + world.random() * 4.9 ) * ( .68 + .32 * hit.strength ) +
                drift * 2.1;
            const away = ( fine ? .48 + world.random() * 1.25 : .82 + world.random() * 1.85 ) * ( .75 + .25 * hit.strength );
            world.particles.push (
            {
                kind: "plumeDust",
                fineDust: fine,
                ...origin,
                vx: tx * along + hit.nx * away,
                vy: ty * along + hit.ny * away,
                life,
                max: life,
                gravity: 1,
                size: radius,
                color: fine ? ( world.random() < .50 ? "#aeb2ba" : "#90959f" ) : ( world.random() < .55 ? "#d1d1d3" : "#a5a8ad" )
            } );
        }
    }
    // Initial wall contact immediately dislodges a small rock; a cooldown
    // limits continuing falls even if the animated plume flickers in and out.
    // Dislodged fragments are persistent bodies and can transfer momentum to the lander.
    if ( wall && world.plumeRockCooldown <= 0 )
    {
        world.plumeRockCooldown = .22 + world.random() * .24 + ( 1 - hit.strength ) * .20;
        const count             = hit.strength > .65 && world.random() < .5 ? 2 : 1;
        for ( let i = 0; i < count; i++ )
        {
            const size   = .14 + world.random() * ( .23 + hit.strength * .08 );
            const origin = plumeParticleOrigin ( terrain, hit, size, ( world.random() - .5 ) * .44 );
            if ( !origin )
            {
                continue;
            }
            const away  = 1.0 + world.random() * 2.1;
            const along = drift * ( .5 + world.random() * 1.4 ) + ( world.random() - .5 ) * .75;
            spawnFallingRock ( world,
            {
                plumeRock: true,
                ...origin,
                vx: hit.nx * away + tx * along,
                vy: hit.ny * away + ty * along + .85 + world.random() * 1.75,
                size,
                angle: world.random() * 6.28,
                spin: ( world.random() - .5 ) * 9,
                color: terrain.palette [ world.random() < .5 ? 2 : 3 ]
            } );
        }
    }
}

//-------------------------------------------------------------------------------------------------
function exhaust ( world, jet )
{
    // The angled camera can project the main bell up to 5.6 cm past its outlet at full roll.

    const { ship }  = world;
    const hot       = jet.command === "main";
    const speed     = ( hot ? 12 : 5 ) + world.random() * 5;
    const clearance = hot ? .06 : .05;
    world.particles.push (
    {
        x: jet.x + jet.dx * clearance,
        y: jet.y + jet.dy * clearance,
        vx: ship.vx + jet.dx * speed + ( world.random() - .5 ) * 2,
        vy: ship.vy + jet.dy * speed + ( world.random() - .5 ) * 2,
        life: hot ? .32 + world.random() * .35 : .18 + world.random() * .18,
        max: hot ? .67 : .36,
        hot,
        kind: "exhaust"
    } );
}

//-------------------------------------------------------------------------------------------------
function contactEffects ( world, contact, speed, tangent, fatal )
{
    // The spawn point is on the actual wall segment, not on the ship centre.
    const padLanding = !fatal && contact.side === "service" && contact.isFoot && contact.ny < -.9999;
    const strength   = clamp ( speed + tangent * .16, .4, 8 );
    const sparkCount = fatal ? 90 : Math.round ( 20 + strength * 10 );
    const tx         = -contact.ny;
    const ty         = contact.nx;
    for ( let i = 0; i < sparkCount; i++ )
    {
        const spread = ( world.random() - .5 ) * 2;
        const normal = 3 + world.random() * ( 6 + strength * 1.3 );
        const along  = spread * ( 7 + strength * 1.4 );
        const life   = .25 + world.random() * .5;
        const size   = .8 + world.random() * .85;

        // Keep the random stream aligned for later rockfalls, even when the feet emit no sparks.

        if ( padLanding )
        {
            continue;
        }
        world.particles.push (
        {
            kind: "spark",
            wallSpark: true,
            x: contact.x + contact.nx * .035,
            y: contact.y + contact.ny * .035,
            vx: contact.nx * normal + tx * along,
            vy: contact.ny * normal + ty * along,
            life,
            max: life,
            gravity: .6,
            color: i % 4 === 0 ? "#fff8dd" : i % 4 === 1 ? "#ffdf91" : i % 4 === 2 ? "#ffb654" : "#ff8e44",
            size
        } );
    }
    if ( contact.side === "pad" || contact.side === "side" || contact.side === "service" )
    {
        return;
    }
    for ( let i = 0; i < ( fatal ? 16 : Math.ceil ( 2 + strength ) ); i++ )
    {
        const size   = .22 + world.random() * ( .31 + strength * .035 );
        const away   = 1 + world.random() * ( 1.8 + strength * .35 );
        const origin = plumeParticleOrigin ( world.terrain, contact, size, 0 );
        if ( !origin )
        {
            continue;
        }
        spawnFallingRock ( world,
        {
            ...origin,
            vx: contact.nx * away + tx * ( world.random() - .5 ) * 2,
            vy: contact.ny * away + ty * ( world.random() - .5 ) * 2 + 1.5 + world.random() * 2.5,
            size,
            angle: world.random() * 6.28,
            spin: ( world.random() - .5 ) * 9,
            color: world.terrain.palette [ i % 2 ? 2 : 3 ]
        } );
    }
}

export { contactEffects, emitFootContact, emitFootDust, emitHullContact, emitPlumeSplash, exhaust };
