//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Advance flight, exhaust, contacts and aftermath on a shared 120 Hz clock.
//-------------------------------------------------------------------------------------------------

import { AFTERMATH_SECONDS, GRAVITY, LOW_FRACTION, MAX_STRUCTURE, REFUEL_RATE, REPAIR_RATE, STEP } from '../game/constants.js';
import { impact, resolveCollision } from './collision.js';
import { flightActive } from './contacts.js';
import { refreshOverlaps, resolveDebrisContacts } from './debris-contacts.js';
import { debrisRadius } from './debris-shape.js';
import { emitPlumeSplash, exhaust } from './effects.js';
import { applyExhaust } from './exhaust.js';
import { RESERVE_TICKS, canThrust, createShip, fuelWarningPeriod, integrateFlight } from './flight.js';
import { insideFormation } from './formation.js';
import { activeJets } from './jets.js';
import { particleGroundY } from './plume.js';
import { resolveRockSurfaces, rockSteps, updateFallingRock } from './rocks.js';
import { generateTerrain, walls } from './terrain.js';
import { resolveWreckageSurfaces, updateMetalChip, updateWreckage } from './wreckage.js';

const MAX_FRAME_STEPS      = 8;
const MAX_EFFECTS          = 650;
const MAX_ROCK_DUST        = 480; // Leave room for jets, sparks and debris during prolonged rockfalls.
const EXPLOSION_BURN_TICKS = Math.round ( .8 / STEP );
const TICKS_PER_FUEL_UNIT  = Math.round ( 1 / ( STEP * REFUEL_RATE ) );
const TICKS_PER_STROKE     = Math.round ( .5 / STEP );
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
        fuelStops:    terrain.fuelStops.map ( site => ( { ...site, fuel: rules.fuelCapacity, capacity: rules.fuelCapacity } ) ),
        repairSupply: terrain.repairStop ? MAX_STRUCTURE : 0,
        mode: "ready",
        particles: [],
        age: 0,
        crashFlash: 0,
        canyonContact: false,
        impactMomentum: 0,
        touchdownDeck: null,
        touchdownSpeed: 0,
        alarmTicks: { fuelLow: 0, structureLow: 0 },
        contactFx:
        {
            l:       -100,
            r:       -100,
            service: -100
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
// the first settling phase, but leave service stops and ledge takeoffs playable.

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
// Measure each transfer from the two arrival readings. The last tick can be
// shorter than a full step when either the tank fills or the pad runs dry.

function updateFuelStop ( world )
{
    const { ship, ledgeRest }                      = world;
    const { fuelStop, arrivalFuel, arrivalSupply } = ledgeRest;

    const needed       = ship.capacity - arrivalFuel;
    const elapsed      = ++ledgeRest.refuelTicks * STEP;
    const transferred  = Math.min ( needed, arrivalSupply, elapsed * REFUEL_RATE );
    const remaining    = arrivalSupply - transferred;
    ship.fuel          = transferred === needed ? ship.capacity : arrivalFuel + transferred;
    ship.reserveTicks  = RESERVE_TICKS;
    ship.reserveBursts = null;

    // Replace the supply so earlier live and replay frames retain their readings.
    // The deck itself remains in the terrain after its supply is exhausted.

    const supply = { ...fuelStop, fuel: remaining };
    world.fuelStops = remaining > 0
        ? world.fuelStops.map ( stop => stop === fuelStop ? supply : stop )
        : world.fuelStops.filter ( stop => stop !== fuelStop );
    if ( ( ledgeRest.refuelTicks - 1 ) % TICKS_PER_FUEL_UNIT === 0 )
    {
        world.events.sound ( "refuel", 1 );
    }
    if ( ship.fuel < ship.capacity && remaining > 0 )
    {
        ledgeRest.fuelStop = supply;
        // Keep the frame before a partial final tick so replay interpolation
        // follows the pump rate right up to that shorter transfer.

        if ( Math.min ( remaining, ship.capacity - ship.fuel ) < STEP * REFUEL_RATE )
        {
            world.events.snapshot();
        }
        return;
    }
    ledgeRest.fuelStop  = null;
    ledgeRest.refuelled = true;
    world.events.sound ( "refuelComplete", 1 );
    world.events.snapshot();
}

//-------------------------------------------------------------------------------------------------
function updateRepairStop ( world )
{
    const { ship, ledgeRest }                 = world;
    const { arrivalStructure, arrivalSupply } = ledgeRest;
    const needed      = MAX_STRUCTURE - arrivalStructure;
    const elapsed     = ++ledgeRest.repairTicks * STEP;
    const transferred = Math.min ( needed, arrivalSupply, elapsed * REPAIR_RATE );
    world.repairSupply = arrivalSupply - transferred;
    ship.structure     = transferred === needed ? MAX_STRUCTURE : arrivalStructure + transferred;

    if ( ( ledgeRest.repairTicks - 1 ) % TICKS_PER_STROKE === 0 )
    {
        world.events.sound ( "repair", 1 );
    }
    if ( ship.structure === MAX_STRUCTURE || world.repairSupply === 0 )
    {
        ledgeRest.repairComplete = true;
        ledgeRest.repaired       = ship.structure === MAX_STRUCTURE;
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
            // An empty tank can still lift off on reserve. Otherwise wait for
            // the pilot to release the controls before the pump starts.

            if ( stationary && !idle && !canThrust ( ship ) )
            {
                return;
            }
            if ( resting )
            {
                updateFuelStop ( world );
            }
        }
        if ( resting && world.ledgeRest.repairTicks !== undefined && !world.ledgeRest.repairComplete )
        {
            updateRepairStop ( world );
        }
        if ( resting && canThrust ( ship ) )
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
// Count ticks since the last pair so emptying or refilling the tank
// changes the rate without overlapping the previous double-beep.

function advanceAlarm ( world, type, reading, capacity, period = 1 )
{
    const { alarmTicks } = world;
    if ( !flightActive ( world ) || reading > capacity * LOW_FRACTION )
    {
        alarmTicks [ type ] = 0;
        return;
    }
    if ( alarmTicks [ type ] === 0 || alarmTicks [ type ] >= Math.round ( period / STEP ) )
    {
        world.events.sound ( type, 1 );
        alarmTicks [ type ] = 0;
    }
    alarmTicks [ type ]++;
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
// Keep previously visible puffs until they fade. Skip excess new dust only
// after emission so the simulation draws the same random numbers on every run.

function retainParticles ( particles, rocks, initialCount )
{
    const dust    = [];
    const effects = [];
    for ( let i = 0; i < particles.length; i++ )
    {
        const particle = particles [ i ];
        if ( particle.kind === "rock" )
        {
            if ( i >= initialCount )
            {
                rocks.push ( particle );
            }
            continue;
        }
        if ( particle.life <= 0 )
        {
            continue;
        }
        if ( particle.rockGroundDust || particle.rockImpactDust )
        {
            if ( dust.length < MAX_ROCK_DUST )
            {
                dust.push ( particle );
            }
        }
        else
        {
            effects.push ( particle );
        }
    }

    // Only short-lived effects compete for the remaining slots, newest first.
    const slots = MAX_EFFECTS - dust.length;
    return rocks.concat ( effects.length > slots ? effects.slice ( -slots ) : effects, dust );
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
        particle.life = Math.max ( 0, particle.life - dt );
        if ( particle.settledDust )
        {
            continue;
        }
        const x = particle.x + particle.vx * dt;
        const y = particle.y + particle.vy * dt;
        if ( y >= 0 )
        {
            // Plume grains and shards have a world-space radius. Smoke and
            // spark sizes are drawing units and must not change clearance.

            const radius  = particle.kind === "plumeDust" || particle.kind === "rockShard" ? particle.size : 0;
            const section = walls ( terrain, y );
            if ( y + radius >= particleGroundY ( terrain, x, radius ) ||
                insideFormation ( terrain, x, y, radius ) ||
                x - radius < section.l || x + radius > section.r )
            {
                // Keep rock dust at its last clear position as it expands and fades.
                if ( particle.rockGroundDust || particle.rockImpactDust )
                {
                    particle.settledDust = true;
                    particle.vx = particle.vy = 0;
                }
                else
                {
                    particle.life = 0;
                }
                continue;
            }
        }
        particle.x   = x;
        particle.y   = y;
        particle.vy += GRAVITY * ( particle.gravity ?? .15 ) * dt;
        if ( particle.spin !== undefined )
        {
            particle.angle += particle.spin * dt;
        }
    }

    world.particles = retainParticles ( particles, rocks, initialCount );
    for ( const blast of world.blasts )
    {
        blast.age += dt;
    }
    world.blasts = world.blasts.filter ( blast => blast.age < 1.40 );
    if ( world.pendingCrash && world.ship.fuel > 0 )
    {
        // Burn the fuel left at impact over the first 0.8 seconds of the blast. Count whole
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
        world.impactMomentum = 0;
        world.touchdownSpeed = 0;
        stepLander ( world, STEP, actions );
        updateParticles ( world, STEP );
        advanceAlarm ( world, "fuelLow", world.ship.fuel, world.ship.capacity, fuelWarningPeriod ( world.ship, world.mode ) );
        advanceAlarm ( world, "structureLow", world.ship.structure, MAX_STRUCTURE );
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
