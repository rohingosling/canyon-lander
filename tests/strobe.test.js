//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Verify landing light proximity, flash timing and reduced motion.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { strobeIntensity, toggleStrobe } from '../src/render/strobe.js';
import { generateTerrain }               from '../src/simulation/terrain.js';

const terrain = generateTerrain ( 26 );

//-------------------------------------------------------------------------------------------------
test ( 'The strobe activates at or within 15 m of the nearest point on either kind of deck', () =>
{
    assert.ok ( terrain.fuelStops.length );
    for ( const deck of [ terrain.pad, ...terrain.fuelStops ] )
    {
        const intensity = ( x, height ) => strobeIntensity ( { x, y: deck.y - height }, terrain, 1, false );
        const centre    = ( deck.left + deck.right ) / 2;
        assert.equal ( intensity ( centre, 15 ), 1 );
        assert.equal ( intensity ( centre, 15.01 ), 0 );
        assert.equal ( intensity ( deck.left, 15 ), 1 );
        assert.equal ( intensity ( deck.right, 15 ), 1 );
        assert.equal ( intensity ( deck.left - 9, 12 ), 1 );
        assert.equal ( intensity ( deck.right + 9, 12 ), 1 );
        assert.equal ( intensity ( deck.left - 9.01, 12 ), 0 );
        assert.equal ( intensity ( deck.right + 9.01, 12 ), 0 );
    }
} );

//-------------------------------------------------------------------------------------------------
test ( 'A sharp white flash repeats every second and reduced motion gives steady light only nearby', () =>
{
    const craft     = { x: terrain.pad.left, y: terrain.pad.y - 5 };
    const intensity = time => strobeIntensity ( craft, terrain, time, false );
    assert.equal ( intensity ( 4 ), 1 );
    assert.ok ( intensity ( 4.05 ) > .5 && intensity ( 4.10 ) < .1 );
    assert.equal ( intensity ( 4.50 ), 0 );
    assert.equal ( intensity ( 5 ), 1 );

    const steady = strobeIntensity ( craft, terrain, 4, true );
    assert.ok ( steady > 0 );
    assert.equal ( strobeIntensity ( craft, terrain, 4.50, true ), steady );
    assert.equal ( strobeIntensity ( { x: 80, y: 7 }, terrain, 4, true ), 0 );
} );

//-------------------------------------------------------------------------------------------------
test ( 'Strobe off suppresses both the flash and reduced-motion light at either kind of pad', () =>
{
    toggleStrobe();
    try
    {
        for ( const deck of [ terrain.pad, ...terrain.fuelStops ] )
        {
            const craft = { x: deck.left, y: deck.y - 5 };
            assert.equal ( strobeIntensity ( craft, terrain, 1, false ), 0 );
            assert.equal ( strobeIntensity ( craft, terrain, 1, true ), 0 );
        }
    }
    finally
    {
        toggleStrobe();
    }
} );
