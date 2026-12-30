//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Check whole blocks, warning levels and independent annunciator timing.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { DIFFICULTIES }                         from '../src/game/difficulty.js';
import { BLOCK_COUNT, blockColor, flightGauges } from '../src/ui/gauges.js';

//-------------------------------------------------------------------------------------------------

test ( 'Both bars use three red blocks followed by seven green blocks, lit or dim', () =>
{
    assert.equal ( BLOCK_COUNT, 10 );
    for ( const remaining of [ 100, 30, 10, 0 ] )
    {
        const gauges = flightGauges ( { fuel: remaining, capacity: 100, structure: remaining }, 0 );
        for ( const gauge of [ gauges.fuel, gauges.structure ] )
        {
            for ( let i = 0; i < BLOCK_COUNT; i++ )
            {
                const channels = i < 3 ? '255, 85, 89' : '80, 229, 137';
                const opacity  = i < remaining / 10 ? 1 : .2;
                assert.equal ( blockColor ( i, gauge ), `rgba(${ channels }, ${ opacity })` );
            }
        }
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Only complete tenths light steady blocks on every difficulty', () =>
{
    for ( const { fuelCapacity: capacity } of Object.values ( DIFFICULTIES ) )
    {
        for ( const [ percentage, blocks ] of [
            [ 100, 10 ], [ 99.99, 9 ], [ 95, 9 ], [ 90, 9 ], [ 55, 5 ], [ 50, 5 ],
            [ 49.99, 4 ], [ 30, 3 ], [ 29.99, 2 ], [ 20, 2 ], [ 19.99, 1 ], [ 10.01, 1 ], [ 0, 0 ]
        ] )
        {
            const ship = { fuel: capacity * percentage / 100, capacity };
            for ( const time of [ 0, .5, 1 ] )
            {
                const gauge = flightGauges ( { ...ship, structure: 100 }, time ).fuel;
                assert.equal ( gauge.litBlocks, blocks, `${ percentage }% of ${ capacity }` );
                assert.equal ( gauge.reading, Math.floor ( percentage ) + '%' );
            }
        }
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Positive fuel at or below 10% flashes once per scene second, including below 1%', () =>
{
    for ( const fuel of [ 10, 9.99, 5, .01 ] )
    {
        const ship = { fuel, capacity: 100, structure: 100 };
        assert.equal ( flightGauges ( ship, 7.25 ).fuel.litBlocks, 1 );
        assert.equal ( flightGauges ( ship, 7.75 ).fuel.litBlocks, 0 );
        assert.equal ( flightGauges ( ship, 8.25 ).fuel.litBlocks, 1 );
    }
    assert.equal ( flightGauges ( { fuel: .01, capacity: 100, structure: 100 }, 1 ).fuel.reading, '<1%' );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Structure rounds to the nearest percent but reserves 100% for all ten lit blocks', () =>
{
    for ( const [ remaining, reading ] of [
        [ 100, '100%' ], [ 99.99999999999999, '99%' ], [ 99.99, '99%' ], [ 99.5, '99%' ],
        [ 99.49, '99%' ], [ 98.5, '99%' ], [ 30.4, '30%' ], [ 30, '30%' ], [ 29.7, '30%' ],
        [ 10.01, '10%' ], [ 10, '10%' ], [ 9.9, '10%' ], [ .5, '1%' ], [ .49, '0%' ], [ 0, '0%' ]
    ] )
    {
        const { structure } = flightGauges ( { fuel: 40, capacity: 40, structure: remaining }, .75 );
        assert.equal ( structure.reading, reading );
        assert.equal ( structure.reading === '100%', structure.litBlocks === 10 );
        assert.equal ( structure.fraction, remaining / 100 );
        assert.equal ( structure.low, remaining <= 30 );
        assert.equal ( structure.illuminated, remaining > 10 );
        assert.equal ( structure.litBlocks, remaining > 10 ? Math.floor ( remaining / 10 ) : 0 );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'An empty tank keeps the fuel lamp on quarter-second phases with or without reserve', () =>
{
    const ship = { fuel: 0, capacity: 30, reserveTicks: 1, structure: 10 };
    for ( const time of [ 0, .249, .25, .499, .5, .749, .75, .999, 1 ] )
    {
        const { fuel, structure } = flightGauges ( ship, time, 'flight' );
        assert.equal ( fuel.illuminated, time % .5 < .25 );
        assert.equal ( fuel.litBlocks, 0 );
        assert.equal ( structure.illuminated, time % 1 < .5 );
        for ( const mode of [ 'flight', 'settling' ] )
        {
            const exhausted = { ...ship, reserveTicks: 0 };
            assert.equal ( flightGauges ( exhausted, time, mode ).fuel.illuminated, fuel.illuminated );
        }
        for ( const mode of [ 'landed', 'crashed' ] )
        {
            assert.equal ( flightGauges ( ship, time, mode ).fuel.illuminated, structure.illuminated );
        }
        assert.equal ( flightGauges ( { ...ship, fuel: .01 }, time ).fuel.illuminated, structure.illuminated );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Both lamps turn red at 30% and start flashing at 10% on every difficulty', () =>
{
    for ( const { fuelCapacity: capacity } of Object.values ( DIFFICULTIES ) )
    {
        for ( const percent of [ 100, 90.01, 90, 89.99, 70.01, 70, 69.99, 50, 30.01, 30, 29.99, 10.01, 10, 9.99, 0 ] )
        {
            for ( const time of [ 0, .499, .5, .999, 1, 1.5 ] )
            {
                const ship = { fuel: capacity * percent / 100, capacity, structure: 100 - percent };
                const { fuel, structure } = flightGauges ( ship, time );
                for ( const [ gauge, level ] of [ [ fuel, percent ], [ structure, 100 - percent ] ] )
                {
                    assert.equal ( gauge.band, level > 30 ? 'green' : 'red' );
                    assert.equal ( gauge.low, level <= 30 );
                    const phase = gauge === fuel && level === 0 ? .25 : .5;
                    assert.equal ( gauge.illuminated, level > 10 || time % ( 2 * phase ) < phase );
                    const flashingBlock = level > 0 && time % 1 < .5 ? 1 : 0;
                    assert.equal ( gauge.litBlocks, level <= 10 ? flashingBlock : Math.floor ( level / 10 ) );
                }
            }
        }
    }
} );
