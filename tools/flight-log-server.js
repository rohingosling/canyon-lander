//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Save ordered batches from the local development game to the latest flight log.
//-------------------------------------------------------------------------------------------------

import { lstatSync, mkdirSync, writeFileSync } from 'node:fs';
import { join }                               from 'node:path';

const MAX_BATCH_BYTES  = 256 * 1024;
const MAX_BATCH_ROWS   = 512;
const MAX_FLIGHT_BYTES = 512 * 1024 * 1024;
const UUID             = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOOPBACK         = [ '127.0.0.1', '::1', '::ffff:127.0.0.1' ];

//-------------------------------------------------------------------------------------------------
// Require the peer, Host and Origin to agree on a local connection to this server's actual port.

function localRequest ( request )
{
    const { remoteAddress, localPort, encrypted } = request.socket;
    const { host, origin }                        = request.headers;
    const protocol                                = encrypted ? 'https' : 'http';
    const suffix                                  = localPort === ( encrypted ? 443 : 80 ) ? '' : ':' + localPort;
    return LOOPBACK.includes ( remoteAddress ) && [ '127.0.0.1', 'localhost', '[::1]' ].some ( name => host === name + suffix )
        && origin === protocol + '://' + host;
}

//-------------------------------------------------------------------------------------------------

function flightReceiver ( root )
{
    const directory = join ( root, 'logs' );
    const file      = join ( directory, 'last-flight.jsonl' );
    const started   = new Set();
    let currentFlight;
    let nextSequence = 0;

    // Validate and write one bounded batch synchronously so an overlapping retry cannot race
    // the first batch of a new flight. Never accept a destination path from a request.

    function save ( batch )
    {
        const { flightId, sequence, records } = batch ?? {};
        if ( typeof flightId !== 'string' || !UUID.test ( flightId ) || !Number.isSafeInteger ( sequence ) || sequence < 0 ||
            !Array.isArray ( records ) || !records.length || records.length > MAX_BATCH_ROWS ||
            records.some ( record => !record || typeof record !== 'object' || Array.isArray ( record ) ) )
        {
            return 400;
        }
        const id = flightId.toLowerCase();
        if ( sequence === 0 ? started.has ( id ) : id !== currentFlight || sequence !== nextSequence )
        {
            return 409;
        }
        const lines = records.map ( record => JSON.stringify ( record ) ).join ( '\n' ) + '\n';
        mkdirSync ( directory, { recursive: true, mode: 0o700 } );
        if ( !lstatSync ( directory ).isDirectory() )
        {
            return 500;
        }
        const previous = lstatSync ( file, { throwIfNoEntry: false } );
        if ( previous && ( !previous.isFile() || previous.nlink !== 1 ) )
        {
            return 500;
        }
        if ( sequence && !previous )
        {
            return 409;
        }
        if ( sequence && previous.size + Buffer.byteLength ( lines ) > MAX_FLIGHT_BYTES )
        {
            return 413;
        }
        writeFileSync ( file, lines, { flag: sequence ? 'a' : 'w', mode: 0o600 } );
        started.add ( id );
        currentFlight = id;
        nextSequence  = sequence + 1;
        return 204;
    }

    async function receive ( request )
    {
        if ( request.method !== 'POST' )
        {
            return 405;
        }
        if ( !localRequest ( request ) )
        {
            return 403;
        }
        if ( request.headers [ 'content-type' ]?.split ( ';' ) [ 0 ].trim().toLowerCase() !== 'application/json' )
        {
            return 415;
        }
        if ( Number ( request.headers [ 'content-length' ] ) > MAX_BATCH_BYTES )
        {
            return 413;
        }

        const chunks = [];
        let bytes    = 0;
        for await ( const chunk of request )
        {
            bytes += chunk.length;
            if ( bytes > MAX_BATCH_BYTES )
            {
                return 413;
            }
            chunks.push ( chunk );
        }
        return save ( JSON.parse ( Buffer.concat ( chunks ).toString ( 'utf8' ) ) );
    }

    return async ( request, response, next ) =>
    {
        if ( request.url !== '/__flight-log' )
        {
            return next();
        }
        try
        {
            response.statusCode = await receive ( request );
        }
        catch ( error )
        {
            response.statusCode = error instanceof SyntaxError || error instanceof RangeError ? 400 : 500;
        }
        response.end();
    };
}

//-------------------------------------------------------------------------------------------------
// A configured port of zero denotes an isolated browser test. Keep log files out of static
// serving and hot reload even when the receiver is disabled. Vite replaces its entire deny
// list on override, so retain the pinned release's defaults alongside the local directory.

function flightLog ()
{
    let enabled;
    return {
        name:  'local-flight-log',
        apply: 'serve',
        config ( { server = {} } )
        {
            enabled = server.port !== 0 && [ '127.0.0.1', 'localhost', '::1' ].includes ( server.host ?? 'localhost' );
            return {
                define: { 'import.meta.env.FLIGHT_LOG': enabled },
                server:
                {
                    watch: { ignored: [ '**/logs/**' ] },
                    fs:
                    {
                        strict: true,
                        deny: [
                            '.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**',
                            '**/logs/**'
                        ]
                    }
                }
            };
        },
        configureServer ( server )
        {
            if ( enabled )
            {
                server.middlewares.use ( flightReceiver ( server.config.root ) );
            }
        }
    };
}

export { flightLog };
