//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Check flight diagnostics against real physics events without writing a pilot's log.
//-------------------------------------------------------------------------------------------------

import assert           from 'node:assert/strict';
import test             from 'node:test';
import { setImmediate } from 'node:timers/promises';

import { STEP }                      from '../src/game/constants.js';
import { DIFFICULTIES }              from '../src/game/difficulty.js';
import { seeded }                    from '../src/game/math.js';
import { spawnFallingRock }          from '../src/simulation/rocks.js';
import { advanceWorld, createWorld } from '../src/simulation/world.js';
import { startFlightLog }            from '../tools/flight-log.js';

//-------------------------------------------------------------------------------------------------

function recordedFlight ( context, count )
{
    const requests = [];
    const page     = new EventTarget();
    const events   = { sound: () => {}, cutoff: () => {}, snapshot: () => {} };
    const world    = createWorld ( 1, DIFFICULTIES.easy, events, seeded ( 42 ) );
    context.mock.method ( globalThis, 'fetch', async ( url, options ) =>
    {
        requests.push ( { url, keepalive: options.keepalive, ...JSON.parse ( options.body ) } );
        return { status: 204 };
    } );
    world.mode      = 'flight';
    world.recording = true;
    Object.assign ( world.ship, { x: 80, y: 30, vy: 0 } );
    for ( let i = 0; i < count; i++ )
    {
        spawnFallingRock ( world, { x: 80, y: 35 + i / 10, vx: 0, vy: 1, size: .25, angle: 0, spin: 0 } );
    }
    const log = startFlightLog ( world, 42, undefined, page );
    return { world, log, requests, page };
}

//-------------------------------------------------------------------------------------------------

test ( 'Dense rockfalls log every impulse in order without using the shared page exit quota', async context =>
{
    const { world, requests, log } = recordedFlight ( context, 20 );
    const controls                = { main: true, left: false, right: false };
    for ( let i = 0; i < 30; i++ )
    {
        advanceWorld ( world, STEP, () => controls );
    }
    controls.main = false;
    log.mark ( 'pause' );
    log.mark ( 'resume' );
    advanceWorld ( world, STEP, () => controls );
    log.close();
    await setImmediate();

    const rows = requests.flatMap ( request => request.records );
    const hits = rows.filter ( row => row.type === 'exhaust' );
    assert.ok ( requests.length > 5 );
    assert.ok ( requests.every ( ( request, i ) => request.url === '/__flight-log' && !request.keepalive &&
        request.sequence === i && request.flightId === rows [ 0 ].flightId ) );
    assert.equal ( rows [ 0 ].type, 'start' );
    assert.equal ( rows [ 0 ].seed, 42 );
    assert.equal ( rows [ 0 ].ship.y, 30 );
    assert.equal ( hits.length, 30 * 20 );
    assert.ok ( hits.every ( hit => hit.forceY > 0 && hit.exposed === 4 && hit.command === 'main' ) );
    const first = rows.find ( row => row.type === 'state' );
    assert.equal ( first.controls.main, true );
    assert.equal ( first.rocks.length, 20 );
    assert.equal ( first.rocks [ 0 ].rockId, hits [ 0 ].rockId );
    assert.ok ( first.rocks [ 0 ].y < rows.at ( -1 ).rocks [ 0 ].y );
    assert.deepEqual ( rows.slice ( -3 ).map ( row => row.type ), [ 'pause', 'resume', 'state' ] );
    assert.equal ( rows.at ( -1 ).controls.main, false );
} );

test ( 'Blocked hits, page exit and the final outcome are retained without recording replay', async context =>
{
    const { world, requests, log, page } = recordedFlight ( context, 1 );
    world.terrain.formations = [ [ { x: 79, y: 33 }, { x: 81, y: 33 }, { x: 81, y: 33.1 }, { x: 79, y: 33.1 } ] ];
    const controls = { main: true, left: false, right: false };
    advanceWorld ( world, STEP, () => controls );
    page.dispatchEvent ( new Event ( 'pagehide' ) );
    world.pendingResult = { kind: 'crash' };
    world.events.tick ( controls, true );
    log.mark ( 'pause' );
    await setImmediate();

    assert.deepEqual ( requests.map ( request => request.keepalive ), [ false, true, false ] );
    const rows = requests.flatMap ( request => request.records );
    const hit  = rows.find ( row => row.type === 'exhaust' );
    assert.equal ( hit.exposed, 0 );
    assert.equal ( Math.hypot ( hit.forceX, hit.forceY ), 0 );
    assert.equal ( rows.at ( -1 ).type, 'end' );
    assert.equal ( rows.at ( -1 ).result.kind, 'crash' );
    assert.equal ( world.events.tick, undefined );
} );
