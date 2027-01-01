//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Build the game and include its licence notice in the distribution.
//-------------------------------------------------------------------------------------------------

import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { flightLog }    from './tools/flight-log-server.js';

const LICENSE_FILE = 'LICENSE.txt';

//-------------------------------------------------------------------------------------------------
// Copy the project licence verbatim without enabling a public asset directory.

const licenseNotice =
{
    name:  'license-notice',
    apply: 'build',
    generateBundle ()
    {
        this.emitFile (
        {
            type:     'asset',
            fileName: LICENSE_FILE,
            source:   readFileSync ( new URL ( './LICENSE', import.meta.url ) )
        } );
    },
    transformIndexHtml ()
    {
        return [ { tag: 'link', attrs: { rel: 'license', href: './' + LICENSE_FILE } } ];
    }
};

//-------------------------------------------------------------------------------------------------

export default defineConfig (
{
    base:      './',
    publicDir: false,
    plugins:   [ flightLog(), licenseNotice ],
    server:    { host: '127.0.0.1' }
} );
