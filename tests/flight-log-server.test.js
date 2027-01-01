//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Exercise the development endpoint without touching the pilot's latest flight.
//-------------------------------------------------------------------------------------------------

import assert           from 'node:assert/strict';
import { randomUUID }   from 'node:crypto';
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync } from 'node:fs';
import { request }      from 'node:http';
import { join }         from 'node:path';
import test             from 'node:test';
import { createServer } from 'vite';

import { flightLog } from '../tools/flight-log-server.js';

//-------------------------------------------------------------------------------------------------
// Configure Vite in a disposable root and bind a free port only after the plugin has loaded.

async function fixture ( context, port )
{
    const cache = join ( import.meta.dirname, '../.vite' );
    mkdirSync ( cache, { recursive: true } );
    const directory = mkdtempDisposableSync ( join ( cache, 'flight-test-' ) );
    const root      = directory.path;
    const file      = join ( root, 'logs', 'last-flight.jsonl' );
    const server    = await createServer (
    {
        root,
        configFile:   false,
        logLevel:     'silent',
        plugins:      [ flightLog() ],
        server:       { host: '127.0.0.1', port, hmr: false },
        optimizeDeps: { noDiscovery: true }
    } );
    context.after ( async () =>
    {
        await server.close();
        directory.remove();
    } );
    await server.listen ( 0 );
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port;

    function post ( data, headers = {} )
    {
        return new Promise ( ( resolve, reject ) =>
        {
            const message = request ( origin + '/__flight-log',
            {
                method: 'POST',
                headers: { origin, 'content-type': 'application/json', ...headers }
            }, response =>
            {
                response.resume();
                resolve ( response.statusCode );
            } );
            message.on ( 'error', reject );
            message.end ( typeof data === 'string' ? data : JSON.stringify ( data ) );
        } );
    }
    return { file, origin, post, server };
}

//-------------------------------------------------------------------------------------------------

test ( 'Only a new flight can replace the log, and only its next batch can append', async context =>
{
    const { file, post } = await fixture ( context );
    const first          = { flightId: randomUUID(), sequence: 0, records: [ { mode: 'flight' }, { tick: 1 } ] };
    const second         = { flightId: randomUUID(), sequence: 0, records: [ { level: 2 } ] };
    assert.equal ( await post ( first ), 204 );
    assert.equal ( await post ( first ), 409 );
    assert.equal ( await post ( { ...first, sequence: 2 } ), 409 );
    assert.equal ( await post ( { ...second, sequence: 1 } ), 409 );
    assert.equal ( await post ( { ...first, sequence: 1, records: [ { tick: 2 } ] } ), 204 );
    assert.equal ( readFileSync ( file, 'utf8' ), '{"mode":"flight"}\n{"tick":1}\n{"tick":2}\n' );
    assert.equal ( await post ( second ), 204 );
    assert.equal ( await post ( first ), 409 );
    assert.equal ( await post ( { ...first, sequence: 2 } ), 409 );
    assert.equal ( readFileSync ( file, 'utf8' ), '{"level":2}\n' );
} );

//-------------------------------------------------------------------------------------------------

test ( 'The logger rejects other origins, invalid bodies, oversized batches and non-file destinations', async context =>
{
    const { file, post, origin } = await fixture ( context );
    const batch                  = { flightId: randomUUID(), sequence: 0, records: [ { level: 1 } ] };
    assert.equal ( ( await fetch ( origin + '/__flight-log' ) ).status, 405 );
    assert.equal ( await post ( batch, { origin: 'null' } ), 403 );
    assert.equal ( await post ( batch, { origin: 'http://localhost:1234' } ), 403 );
    assert.equal ( await post ( batch, { host: 'example.test', origin: 'http://example.test' } ), 403 );
    assert.equal ( await post ( batch, { 'content-type': 'text/plain' } ), 415 );
    assert.equal ( await post ( '{' ), 400 );
    assert.equal ( await post ( { ...batch, flightId: '../other' } ), 400 );
    assert.equal ( await post ( { ...batch, sequence: .5 } ), 400 );
    for ( const records of [ [], [ null ], [ [] ], [ 1 ], Array ( 513 ).fill ( {} ) ] )
    {
        assert.equal ( await post ( { ...batch, records } ), 400 );
    }
    assert.equal ( await post ( { ...batch, records: [ { text: 'x'.repeat ( 256 * 1024 ) } ] } ), 413 );
    assert.ok ( !existsSync ( file ) );

    mkdirSync ( file, { recursive: true } );
    assert.equal ( await post ( batch ), 500 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Development logs stay outside static serving, raw imports and hot reload', async context =>
{
    const { server, file, post, origin } = await fixture ( context );
    assert.equal ( server.config.define [ 'import.meta.env.FLIGHT_LOG' ], true );
    assert.ok ( server.config.server.watch.ignored.includes ( '**/logs/**' ) );
    assert.equal ( await post ( { flightId: randomUUID(), sequence: 0, records: [ { level: 1 } ] } ), 204 );
    for ( const path of [ '/logs/last-flight.jsonl', '/logs/last-flight.jsonl?raw&import', '/@fs/' + file.replaceAll ( '\\', '/' ) ] )
    {
        const response = await fetch ( origin + path );
        assert.equal ( response.status, 403 );
        await response.body.cancel();
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'A configured test port of zero disables logging even on loopback', async context =>
{
    const { file, post, server } = await fixture ( context, 0 );
    assert.equal ( server.config.define [ 'import.meta.env.FLIGHT_LOG' ], false );
    assert.equal ( await post ( { flightId: randomUUID(), sequence: 0, records: [ {} ] } ), 404 );
    assert.ok ( !existsSync ( file ) );
} );
