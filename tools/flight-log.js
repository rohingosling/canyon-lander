//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Capture controls, rock motion and jet interactions for the local development server.
//-------------------------------------------------------------------------------------------------

import { STEP }       from '../src/game/constants.js';
import { activeJets } from '../src/simulation/jets.js';

//-------------------------------------------------------------------------------------------------
// Serialize immediately, before the next physics step mutates the bodies. Only page exit
// uses keepalive. During dense rockfalls consecutive requests can exceed its shared quota.

function flightWriter ( flightId )
{
    let sequence = 0;
    let records  = [];
    let length   = 0;
    let pending  = Promise.resolve();
    let failed   = false;

    function flush ( leaving = false )
    {
        if ( !records.length || failed )
        {
            return;
        }
        const body = `{"flightId":"${flightId}","sequence":${sequence++},"records":[${records.join ( ',' )}]}`;
        records    = [];
        length     = 0;
        pending    = pending.then ( async () =>
        {
            if ( failed )
            {
                return;
            }
            const response = await fetch ( '/__flight-log',
            {
                method:    'POST',
                headers:   { 'Content-Type': 'application/json' },
                body,
                keepalive: leaving && body.length < 48000,
                signal:    AbortSignal.timeout ( 5000 )
            } );
            if ( response.status !== 204 )
            {
                throw new Error ( 'HTTP ' + response.status );
            }
        } ).catch ( error =>
        {
            failed = true;
            console.warn ( 'Local flight logging stopped.', error );
        } );
    }

    function write ( record )
    {
        if ( !failed )
        {
            const line = JSON.stringify ( record );
            if ( length + line.length > 48000 || records.length >= 512 )
            {
                flush();
            }
            records.push ( line );
            length += line.length + 1;
        }
    }
    return { write, flush };
}

//-------------------------------------------------------------------------------------------------

function rockState ( rock )
{
    const { rockId, x, y, vx, vy, angle, spin, size, mass, resting, restSurface } = rock;
    return { rockId, x, y, vx, vy, angle, spin, size, mass, resting, restSurface };
}

function startFlightLog ( world, seed, design, page = window )
{
    const flightId         = crypto.randomUUID();
    const { write, flush } = flightWriter ( flightId );
    const leaving          = () => flush ( true );
    let previous;
    let closed = false;

    function record ( type, data )
    {
        write ( { type, tick: Math.round ( world.recordClock / STEP ), time: world.recordClock, ...data } );
    }

    function mark ( type )
    {
        if ( !closed )
        {
            record ( type );
            flush();
        }
    }

    function close ()
    {
        closed = true;
        page.removeEventListener ( 'pagehide', leaving );
        delete world.events.exhaust;
        delete world.events.tick;
        flush();
    }

    record ( 'start', {
        flightId, started: new Date().toISOString(), level: world.level, canyon: world.terrain.name,
        difficulty: world.rules.name, seed, step: STEP, ship: world.ship, design
    } );
    flush();
    page.addEventListener ( 'pagehide', leaving );

    // Pressure is applied before the rock moves. Include occluded intersections with
    // zero impulse so a blocked jet can be distinguished from a missed rock.

    world.events.exhaust = ( rock, jet, hit ) =>
    {
        record ( 'exhaust', {
            rockId: rock.rockId, x: rock.x, y: rock.y, resting: rock.resting, command: jet.command,
            nozzleX: jet.x, nozzleY: jet.y, dx: jet.dx, dy: jet.dy, ...hit,
            forceX: hit.impulseX / hit.dt, forceY: hit.impulseY / hit.dt, torque: hit.moment / hit.dt
        } );
    };
    world.events.tick = ( controls, finished ) =>
    {
        const { ship, mode } = world;
        const tick           = Math.round ( world.recordClock / STEP );
        const status         = [ mode, controls.main, controls.left, controls.right, ship.main, ship.left, ship.right ].join();
        if ( tick % 10 === 0 || status !== previous || finished )
        {
            previous = status;
            record ( 'state', {
                mode, controls, ship, jets: activeJets ( ship ),
                rocks: world.particles.filter ( particle => particle.kind === 'rock' ).map ( rockState )
            } );
        }
        if ( finished )
        {
            record ( 'end', { result: world.pendingResult } );
            close();
        }
        else if ( tick % 30 === 0 )
        {
            flush();
        }
    };
    return { mark, close };
}

export { startFlightLog };
