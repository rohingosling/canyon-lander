//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Advance flight, exhaust, contacts and aftermath on a shared 120 Hz clock.
//-------------------------------------------------------------------------------------------------

import { AFTERMATH_SECONDS, GRAVITY, REFUEL_RATE, STEP } from '../game/constants.js';
import { impact, resolveCollision } from './collision.js';
import { flightActive } from './contacts.js';
import { refreshOverlaps, resolveDebrisContacts } from './debris-contacts.js';
import { debrisRadius } from './debris-shape.js';
import { emitPlumeSplash, exhaust } from './effects.js';
import { applyExhaust } from './exhaust.js';
import { createShip, integrateFlight } from './flight.js';
import { insideFormation } from './formation.js';
import { activeJets } from './jets.js';
import { particleGroundY } from './plume.js';
import { resolveRockSurfaces, rockSteps, updateFallingRock } from './rocks.js';
import { generateTerrain, walls } from './terrain.js';
import { resolveWreckageSurfaces, updateMetalChip, updateWreckage } from './wreckage.js';

const MAX_FRAME_STEPS      = 8;
const EXPLOSION_BURN_TICKS = Math.round ( .4 / STEP );
const ENGINES_OFF          = Object.freeze (
{
    main: false,
    left: false,
    right: false
} );

//-------------------------------------------------------------------------------------------------
function createWorld ( level, rules, events, random = Math.random, design )
{
    const terrain = generateTerrain ( level, design );
    return {
        level,
        terrain,
        rules,
        events,
        random,
        crash ( reason )
        {
            impact ( this, reason );
        },
        ship: createShip ( terrain, rules, random ),
        fuelStops: terrain.fuelStops,
        mode: "ready",
        particles: [],
        age: 0,
        crashFlash: 0,
        contactFx:
        {
            l: -100,
            r: -100,
            fuel: -100
        },
        footSoundAt: Object.create ( null ),
        footDustAt: Object.create ( null ),
        blasts: [],
        wreckage: [],
        pendingCrash: null,
        landing: null,
        landingAnnounced: false,
        ledgeRest: null,
        // Both the live countdown and the replay use the first automatic
        // engine cutoff. Only a subsequent explosion moves this timestamp.
        recordAnchorTime: null,
        recordClock: 0,
        recording: false,
        pendingResult: null,
        accumulator: 0,
        plumeRockCooldown: 0,
        plumeDustCredit: 0,
        nextRockId: 1
    };
}

//-------------------------------------------------------------------------------------------------
// The pilot has no remaining controls after automatic engine cutoff. Include
// the first settling phase, but leave refuelling and ledge takeoffs playable.

function liveAftermathActive ( world )
{
    return world.recording && ( world.mode === "settling" ||
        ( world.mode === "crashed" && !!world.pendingCrash ) ||
        ( world.mode === "landed" && !!world.pendingResult && !resultReadyForReplay ( world ) ) );
}

//-------------------------------------------------------------------------------------------------
// Count ten seconds on the physics clock, independent of remaining debris,
// presentation rate, pause duration and the speed of a skipped aftermath.

function aftermathComplete ( world )
{
    const anchor = world.recordAnchorTime;
    return anchor !== null && world.recordClock + 1e-8 >= anchor + AFTERMATH_SECONDS;
}

//-------------------------------------------------------------------------------------------------
function resultReadyForReplay ( world )
{
    return !!world.pendingResult && aftermathComplete ( world );
}

//-------------------------------------------------------------------------------------------------
// Count ticks from the start of the stop so an empty tank fills in exactly 15, 10 or 5 seconds.
// Preserve the earlier frames' pad list when the tank fills or the pilot leaves partway through.

function updateFuelStop ( world, resting )
{
    const { ship, ledgeRest } = world;
    if ( resting )
    {
        ledgeRest.refuelTicks++;
        const supplied = ledgeRest.refuelTicks * STEP * REFUEL_RATE;
        ship.fuel = Math.min ( ship.capacity, ledgeRest.arrivalFuel + supplied );
        if ( ship.fuel < ship.capacity )
        {
            return;
        }
        ledgeRest.refuelled = true;
    }
    if ( ledgeRest.refuelTicks > 0 )
    {
        world.fuelStops    = world.fuelStops.filter ( stop => stop !== ledgeRest.fuelStop );
        ledgeRest.fuelStop = null;
        world.events.snapshot();
    }
}

//-------------------------------------------------------------------------------------------------
function stepLander ( world, dt, actions = ENGINES_OFF )
{
    const { ship } = world;

    if ( !flightActive ( world ) )
    {
        return;
    }
    world.age += dt;
    // Sleeping on a shelf suppresses repeated low-speed bounces and gravel sounds. Any pilot
    // input or change in momentum from a falling rock wakes the lander on the next tick.

    if ( world.ledgeRest?.asleep )
    {
        const stationary = ship.vx === 0 && ship.vy === 0 && ship.omega === 0;
        const idle       = !actions.main && !actions.left && !actions.right;
        const resting    = stationary && idle;
        if ( world.ledgeRest.fuelStop )
        {
            // An empty tank cannot fire a jet. Wait for the pilot to release the controls.

            if ( stationary && !idle && ship.fuel === 0 )
            {
                return;
            }
            updateFuelStop ( world, resting );
        }
        if ( resting && ship.fuel > 0 )
        {
            return;
        }
        world.ledgeRest = null;
    }
    const power = integrateFlight ( ship, world.mode === "flight" ? actions : ENGINES_OFF, dt, world.random );
    const jets  = activeJets ( ship );

    // The last fraction of fuel powers both the craft and the gas for the same duration.
    // Stones dislodged below have their own launch impulse and enter the stream next tick.

    if ( power > 0 )
    {
        for ( const particle of world.particles )
        {
            if ( particle.kind === "rock" )
            {
                applyExhaust ( world.terrain, particle, jets, dt * power, world.events.exhaust );
            }
        }
    }
    const mainJet = ship.main ? jets [ 0 ] : null;
    if ( mainJet && world.random() < .85 )
    {
        exhaust ( world, mainJet );
    }
    emitPlumeSplash ( world, ship, dt, mainJet );

    // Roll nozzles emit in pairs. Use one random draw per command as in the source.

    for ( let i = ship.main ? 1 : 0; i < jets.length; i += 2 )
    {
        if ( world.random() < .48 )
        {
            exhaust ( world, jets [ i ] );
            exhaust ( world, jets [ i + 1 ] );
        }
    }
    resolveCollision ( world, dt );
}

//-------------------------------------------------------------------------------------------------
// Advance every physical body to the same instant before testing pairs. Keep
// a fast rock's adaptive steps and limit metal tip travel to half a nozzle width.

function updateDebris ( world, rocks, dt )
{
    const bodies = [ ...rocks, ...world.wreckage.filter ( fragment => !fragment.lost ) ];
    let steps    = 1;
    for ( const body of bodies )
    {
        refreshOverlaps ( body );
        if ( body.part === undefined )
        {
            steps = Math.max ( steps, rockSteps ( body, dt ) );
        }
        else
        {
            const speed = Math.hypot ( body.vx, body.vy ) + Math.abs ( body.omega ) * debrisRadius ( body );
            steps = Math.max ( steps, Math.min ( 64, Math.ceil ( speed * dt / .10 ) ) );
        }
    }
    const substep = dt / steps;
    for ( let i = 0; i < steps; i++ )
    {
        if ( world.wreckage.length )
        {
            updateWreckage ( world, substep );
        }
        for ( const rock of rocks )
        {
            updateFallingRock ( world, rock, substep );
        }
        if ( bodies.length > 1 )
        {
            resolveDebrisContacts ( bodies, body =>
            {
                if ( body.part === undefined )
                {
                    resolveRockSurfaces ( world, body );
                }
                else
                {
                    resolveWreckageSurfaces ( world, body );
                }
            }, substep );
        }
    }
}

//-------------------------------------------------------------------------------------------------
function updateParticles ( world, dt )
{
    const { terrain } = world;

    world.crashFlash = Math.max ( 0, world.crashFlash - dt );
    // Contact effects append to the list. Advance only the particles present
    // at the start of the tick, without copying the entire list for this pass.

    const particles    = world.particles;
    const initialCount = particles.length;
    const rocks        = particles.filter ( particle => particle.kind === "rock" );
    updateDebris ( world, rocks, dt );
    for ( let i = 0; i < initialCount; i++ )
    {
        const particle = particles [ i ];
        if ( particle.kind === "rock" )
        {
            continue;
        }
        if ( particle.kind === "metal" )
        {
            updateMetalChip ( world, particle, dt );
            continue;
        }
        particle.x += particle.vx * dt;
        particle.y += particle.vy * dt;
        particle.vy += GRAVITY * ( particle.gravity ?? .15 ) * dt;
        particle.life -= dt;
        if ( particle.y >= 0 )
        {
            // Plume grains and shards have a world-space radius. Smoke and
            // spark sizes are drawing units and must not change clearance.

            const radius  = particle.kind === "plumeDust" || particle.kind === "rockShard" ? particle.size : 0;
            const section = walls ( terrain, particle.y );
            if ( particle.y + radius >= particleGroundY ( terrain, particle.x, radius ) ||
                insideFormation ( terrain, particle.x, particle.y, radius ) ||
                particle.x - radius < section.l || particle.x + radius > section.r )
            {
                particle.life = 0;
            }
        }
        if ( particle.spin !== undefined )
        {
            particle.angle += particle.spin * dt;
        }
    }

    // The cap applies exclusively to sparks, dust and other transient FX.
    // Keep any rocks spawned mid-tick in their original order as well.

    for ( let i = initialCount; i < particles.length; i++ )
    {
        if ( particles [ i ].kind === "rock" )
        {
            rocks.push ( particles [ i ] );
        }
    }
    const effects = particles.filter ( particle => particle.kind !== "rock" && particle.life > 0 );
    world.particles = rocks.concat ( effects.length > 650 ? effects.slice ( -650 ) : effects );
    for ( const blast of world.blasts )
    {
        blast.age += dt;
    }
    world.blasts = world.blasts.filter ( blast => blast.age < 1.40 );
    if ( world.pendingCrash && world.ship.fuel > 0 )
    {
        // Burn the fuel left at impact over the first 0.4 seconds of the blast. Count whole
        // simulation ticks so the tank reaches exactly zero even after a long flight.

        const { impactTime, fuelAtImpact } = world.pendingCrash;
        const elapsedTicks                 = Math.round ( ( world.recordClock - impactTime ) / STEP );
        world.ship.fuel                    = fuelAtImpact * Math.max ( 0, 1 - elapsedTicks / EXPLOSION_BURN_TICKS );
    }
    if ( world.pendingCrash && aftermathComplete ( world ) )
    {
        world.pendingResult = world.pendingCrash;
        world.pendingCrash  = null;
    }
}

//-------------------------------------------------------------------------------------------------
// Sample inputs at each tick's start. The second argument is the time back from the frame end
// in seconds, so browser input can use its own timestamps even after pause or a discarded stall.

function advanceWorld ( world, elapsedSeconds, readActions = () => ENGINES_OFF )
{
    if ( !( flightActive ( world ) || liveAftermathActive ( world ) ) || resultReadyForReplay ( world ) )
    {
        return 0;
    }
    world.accumulator += Math.min ( MAX_FRAME_STEPS * STEP, Math.max ( 0, elapsedSeconds ) );
    let steps = 0;
    while ( world.accumulator + 1e-10 >= STEP )
    {
        const actions = world.mode === "flight" ? readActions ( world.recordClock, world.accumulator ) : ENGINES_OFF;
        world.accumulator = Math.max ( 0, world.accumulator - STEP );
        world.recordClock += STEP;
        stepLander ( world, STEP, actions );
        updateParticles ( world, STEP );
        steps++;

        const finished = resultReadyForReplay ( world );
        world.events.tick?. ( actions, finished );
        if ( world.recording )
        {
            world.events.snapshot ( finished );
        }
        if ( finished )
        {
            world.accumulator = 0;
            break;
        }
    }
    return steps;
}

export { MAX_FRAME_STEPS, advanceWorld, aftermathComplete, createWorld, liveAftermathActive, resultReadyForReplay, stepLander, updateParticles };
