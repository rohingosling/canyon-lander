//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Check whole fuel blocks and the final red warning across tank sizes.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { DIFFICULTIES } from '../src/game/difficulty.js';
import { fuelGauge }    from '../src/ui/fuel-gauge.js';

//-------------------------------------------------------------------------------------------------

test ( 'Only complete tenths light steady blocks on every difficulty', () =>
{
    for ( const { fuelCapacity: capacity } of Object.values ( DIFFICULTIES ) )
    {
        for ( const [ percentage, blocks ] of [
            [ 100, 10 ], [ 99.99, 9 ], [ 95, 9 ], [ 90, 9 ], [ 55, 5 ], [ 50, 5 ],
            [ 49.99, 4 ], [ 20, 2 ], [ 19.99, 1 ], [ 10, 1 ], [ 0, 0 ]
        ] )
        {
            const ship = { fuel: capacity * percentage / 100, capacity };
            for ( const time of [ 0, .5, 1 ] )
            {
                const gauge = fuelGauge ( ship, time );
                assert.equal ( gauge.litBlocks, blocks, `${ percentage }% of ${ capacity }` );
                assert.equal ( gauge.reading, Math.floor ( percentage ) + '%' );
            }
        }
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Positive fuel below 10% flashes once per scene second, including below 1%', () =>
{
    for ( const fuel of [ 9.99, 5, .01 ] )
    {
        const ship = { fuel, capacity: 100 };
        assert.equal ( fuelGauge ( ship, 7.25 ).litBlocks, 1 );
        assert.equal ( fuelGauge ( ship, 7.75 ).litBlocks, 0 );
        assert.equal ( fuelGauge ( ship, 8.25 ).litBlocks, 1 );
    }
    assert.equal ( fuelGauge ( { fuel: .01, capacity: 100 }, 1 ).reading, '<1%' );
} );
