//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-30
// Author:      Rohin Gosling
// Description: Check campaign unlocks and flight history across browser sessions.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { PROGRESS_KEY, PLAYED_LEVELS_KEY } from '../src/levels/progress.js';

//-------------------------------------------------------------------------------------------------
// Each tab has its own module state but shares the site's storage.

function installStorage ()
{
    const values = new Map();
    globalThis.window =
    {
        localStorage:
        {
            getItem: key => values.get ( key ) ?? null,
            setItem: ( key, value ) => values.set ( key, value )
        }
    };
    return values;
}

test.afterEach ( () => delete globalThis.window );

//-------------------------------------------------------------------------------------------------

test ( 'Launching a level counts once and a landing makes the next flight available in other tabs', async () =>
{
    const values = installStorage();
    const first  = await import ( '../src/levels/progress.js?first' );
    const second = await import ( '../src/levels/progress.js?second' );
    assert.deepEqual ( second.campaignProgress(), { highestLevel: 1, playedCount: 0 } );
    assert.equal ( values.size, 0 );

    first.recordPlayedLevel ( 1 );
    first.recordPlayedLevel ( 1 );
    first.unlockNextLevel ( 1 );
    assert.deepEqual ( second.campaignProgress(), { highestLevel: 2, playedCount: 1 } );
    second.recordPlayedLevel ( 2 );
    first.recordPlayedLevel ( 1 );
    assert.deepEqual ( first.campaignProgress(), { highestLevel: 2, playedCount: 2 } );
    assert.deepEqual ( JSON.parse ( values.get ( PLAYED_LEVELS_KEY ) ), [ 1, 2 ] );
} );

test ( 'Older saves keep every unlock and corrupt flight history cannot unlock a canyon', async () =>
{
    const values   = installStorage();
    const progress = await import ( '../src/levels/progress.js?legacy' );
    values.set ( PROGRESS_KEY, '26' );
    assert.deepEqual ( progress.campaignProgress(), { highestLevel: 26, playedCount: 25 } );
    for ( const invalid of [ '{', 'true', '[0,1,1,"26",25.5,27,101]' ] )
    {
        values.set ( PLAYED_LEVELS_KEY, invalid );
        assert.deepEqual ( progress.campaignProgress(), { highestLevel: 26, playedCount: 25 } );
    }
    progress.recordPlayedLevel ( 26 );
    progress.unlockNextLevel ( 1 );
    assert.deepEqual ( progress.campaignProgress(), { highestLevel: 26, playedCount: 26 } );
    assert.equal ( values.get ( PROGRESS_KEY ), '26' );
} );

test ( 'Blocked browser storage preserves unlocks and flown levels for the current tab', async () =>
{
    const progress = await import ( '../src/levels/progress.js?blocked' );
    globalThis.window =
    {
        get localStorage ()
        {
            throw new DOMException ( 'Storage disabled', 'SecurityError' );
        }
    };
    progress.recordPlayedLevel ( 1 );
    progress.unlockNextLevel ( 1 );
    progress.recordPlayedLevel ( 2 );
    assert.deepEqual ( progress.campaignProgress(), { highestLevel: 2, playedCount: 2 } );
} );
