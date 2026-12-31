//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-31
// Author:      Rohin Gosling
// Description: Check main plume spread across the three types of metal landing deck.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { padFlameSpread }      from '../src/render/pad-flame.js';
import { mainPlumeTerrainHit } from '../src/simulation/plume.js';
import { generateTerrain }     from '../src/simulation/terrain.js';

const terrain = generateTerrain ( 49 );
const decks   = [ terrain.pad, terrain.fuelStops [ 0 ], terrain.repairStop ];

//-------------------------------------------------------------------------------------------------
// Keep the centre ray aimed at the same point when rotating the lander.

function deckHit ( deck, angle = 0, distance = 4 )
{
    const x = ( deck.left + deck.right ) / 2 + distance * Math.sin ( angle );
    const y = deck.y - distance * Math.cos ( angle );
    return mainPlumeTerrainHit ( terrain, { x, y, a: angle, main: true, flameLength: 6 } );
}

//-------------------------------------------------------------------------------------------------

test ( 'A centred main plume spreads equally on landing, refuelling and repair decks and weakens with distance', () =>
{
    for ( const deck of decks )
    {
        const close = padFlameSpread ( terrain, deckHit ( deck ) );
        const far   = padFlameSpread ( terrain, deckHit ( deck, 0, 5.9 ) );
        assert.equal ( close.left, close.right );
        assert.equal ( close.left, ( deck.right - deck.left ) / 4 );
        assert.ok ( far.left > 0 && far.left < close.left );
        assert.equal ( padFlameSpread ( terrain, deckHit ( deck, 0, 7 ) ), null );
    }
} );

test ( 'The flame curls at most 0.75 m past either lip without shortening the other side', () =>
{
    for ( const deck of decks )
    {
        const reach = ( deck.right - deck.left ) / 4;
        for ( const side of [ 'left', 'right' ] )
        {
            const x      = side === 'left' ? deck.left + .25 : deck.right - .25;
            const hit    = mainPlumeTerrainHit ( terrain, { x, y: deck.y - 4, a: 0, main: true, flameLength: 6 } );
            const spread = padFlameSpread ( terrain, hit );
            assert.equal ( spread [ side ], .25 + .75 );
            assert.equal ( spread [ side === 'left' ? 'right' : 'left' ], reach );
        }
    }
} );

test ( 'Reversing the main exhaust vector mirrors the spread while keeping flame on both sides', () =>
{
    for ( const deck of decks )
    {
        const left  = padFlameSpread ( terrain, deckHit ( deck,  .4 ) );
        const right = padFlameSpread ( terrain, deckHit ( deck, -.4 ) );
        assert.ok ( left.left > left.right && left.right > 0 );
        assert.ok ( right.right > right.left && right.left > 0 );
        assert.ok ( Math.abs ( left.left - right.right ) < 1e-9 );
        assert.ok ( Math.abs ( left.right - right.left ) < 1e-9 );
    }
} );

test ( 'Pad ends, undersides, girders and natural rock keep their ordinary plume splash', () =>
{
    for ( const deck of decks )
    {
        const end = mainPlumeTerrainHit ( terrain, { x: deck.left - 3, y: deck.y + 1, a: -Math.PI / 2, main: true } );
        assert.equal ( end.nx, -1 );
        assert.equal ( padFlameSpread ( terrain, end ), null );
    }

    const site      = terrain.repairStop;
    const underside = mainPlumeTerrainHit ( terrain, { x: site.left + .25, y: site.bottom + 2.3, a: Math.PI, main: true } );
    assert.equal ( underside.ny, 1 );
    assert.equal ( padFlameSpread ( terrain, underside ), null );

    // A girder's top has the same normal and service material as a deck.
    const [ start, end ] = site.supports [ 1 ];
    const girder = { ...deckHit ( site ), y: start.y, edgeStart: start.x, edgeEnd: end.x };
    assert.equal ( padFlameSpread ( terrain, girder ), null );

    const canyon = generateTerrain ( 1 );
    const floor  = mainPlumeTerrainHit ( canyon, { x: 48, y: 100, a: 0, main: true } );
    assert.equal ( floor.side, 'slate' );
    assert.equal ( padFlameSpread ( canyon, floor ), null );
    assert.equal ( padFlameSpread ( canyon, null ), null );
} );
