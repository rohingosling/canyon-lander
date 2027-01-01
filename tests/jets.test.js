//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Verify nozzle alignment, flame dimensions, particle origins and terrain sight lines.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { landerShape, pointInLanderShape }               from '../src/game/lander.js';
import { CAMPAIGN }                                      from '../src/levels/campaign.js';
import { exhaust }                                       from '../src/simulation/effects.js';
import { activeJets, jetRadius }                         from '../src/simulation/jets.js';
import { mainPlumeTerrainHit, terrainHit, unobstructed } from '../src/simulation/plume.js';
import { generateTerrain }                               from '../src/simulation/terrain.js';

const terrain = generateTerrain ( 1 );
const craft   = { x: 80, y: 40, a: 0, vx: 2, vy: 3 };
const close   = ( actual, expected ) => assert.ok ( Math.abs ( actual - expected ) < 1e-10, `${ actual } vs ${ expected }` );

//-------------------------------------------------------------------------------------------------

test ( 'A quarter turn rotates the main and both roll pairs together with the emitted gas', () =>
{
    assert.deepEqual ( activeJets ( craft ), [] );
    const ship     = { ...craft, a: Math.PI / 2, main: true, left: true, right: true };
    const world    = { ship, particles: [], random: () => .5 };
    const jets     = activeJets ( ship );
    const expected = [
        [ 'main',  78.1, 40,   -1,  0, 78.04, 40    ],
        [ 'left',  79.9, 42.1,  0,  1, 79.9,  42.15 ],
        [ 'left',  79.1, 37.9,  0, -1, 79.1,  37.85 ],
        [ 'right', 79.9, 37.9,  0, -1, 79.9,  37.85 ],
        [ 'right', 79.1, 42.1,  0,  1, 79.1,  42.15 ]
    ];
    assert.equal ( jets.length, expected.length );
    for ( const [ i, jet ] of jets.entries() )
    {
        const [ command, x, y, dx, dy, particleX, particleY ] = expected [ i ];
        assert.equal ( jet.command, command );
        close ( jet.x, x );
        close ( jet.y, y );
        exhaust ( world, jet );
        const particle = world.particles [ i ];
        const speed    = command === 'main' ? 14.5 : 7.5;
        close ( particle.x, particleX );
        close ( particle.y, particleY );
        close ( particle.vx, ship.vx + dx * speed );
        close ( particle.vy, ship.vy + dy * speed );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'All five jets emerge at their projected nozzle lips throughout a roll', () =>
{
    for ( let i = 0; i < 24; i++ )
    {
        const angle = i * Math.PI / 12;
        const shape = landerShape ( angle );
        const ship  = { ...craft, x: 0, y: 0, a: angle, main: true, left: true, right: true };
        const world = { ship, particles: [], random: () => .5 };
        for ( const jet of activeJets ( ship ) )
        {
            const { x, y, dx, dy } = jet;
            const detail           = `${jet.command} jet at (${x}, ${y}), roll ${i * 15}°`;
            assert.ok ( pointInLanderShape ( x - dx * .05, y - dy * .05, shape ), detail );
            exhaust ( world, jet );
            const spark = world.particles.at ( -1 );
            assert.ok ( !pointInLanderShape ( spark.x, spark.y, shape ), detail );
        }
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'The flame tips stay independent of the longer invisible pressure field', () =>
{
    for ( const flameLength of [ 4.8, 6.7 ] )
    {
        const jets = activeJets ( { ...craft, main: true, left: true, flameLength } );
        for ( const jet of jets )
        {
            const main = jet.command === 'main';
            const tip  = ( main ? jet.localY : Math.abs ( jet.localX ) ) + jet.coreLength;
            close ( tip, main ? flameLength : 3.6 );
            close ( jet.reach, main ? 12 : 6 );
            close ( jetRadius ( jet, jet.reach ), main ? 1.70 : .66 );
        }
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'A thin shelf blocks gas from both sides beyond the bright core without releasing gravel', () =>
{
    const shelf   = [ { x: 76, y: 48 }, { x: 84, y: 48 }, { x: 84, y: 48.02 }, { x: 76, y: 48.02 } ];
    const canyon  = { ...terrain, formations: [ shelf ] };
    const burning = { ...craft, main: true };
    const [ jet ] = activeJets ( burning );
    assert.equal ( mainPlumeTerrainHit ( canyon, burning ), null );
    assert.ok ( !unobstructed ( canyon, jet.x, jet.y, jet.x, jet.y + jet.reach ) );
    assert.ok ( !unobstructed ( canyon, 80, 44, 80, 51 ) );
    assert.ok ( !unobstructed ( canyon, 80, 51, 80, 44 ) );
    assert.ok ( !unobstructed ( canyon, 80, 48.01, 80, 44 ) );
    assert.ok ( !unobstructed ( canyon, 77, 47.99, 83, 48.03 ) );
    assert.ok ( unobstructed ( canyon, 84.01, 44, 84.01, 51 ) );
} );

//-------------------------------------------------------------------------------------------------

test ( 'The raised pad and cliff rim shield the space behind them', () =>
{
    const { left, right, y } = terrain.pad;
    assert.ok ( !unobstructed ( terrain, left - 1, y + 1, right + 1, y + 1 ) );
    assert.ok ( unobstructed ( terrain, left - 1, y - 1, right + 1, y - 1 ) );
    assert.ok ( !unobstructed ( terrain, 1, -4, 1, 4 ) );
} );

//-------------------------------------------------------------------------------------------------

test ( 'The service deck and the girders below its housing block jets as metal', () =>
{
    const canyon = generateTerrain ( 26 );
    const rock   = generateTerrain ( 26, { ...CAMPAIGN [ 25 ], fuel: [] } );
    const site   = canyon.fuelStops [ 0 ];
    const height = site.bottom + 1;
    const left   = site.left - .2;
    const right  = site.right + .2;
    assert.ok ( unobstructed ( rock, site.x, site.y - 1, site.x, height ) );
    assert.ok ( !unobstructed ( canyon, site.x, site.y - 1, site.x, height ) );

    // A horizontal jet below the housing would pass through open air without the truss.

    assert.ok ( unobstructed ( rock, left, height, right, height ) );
    for ( const direction of [ -1, 1 ] )
    {
        const start = direction > 0 ? left : right;
        const hit   = terrainHit ( canyon, start, height, direction, 0, right - left );
        assert.equal ( hit?.side, 'service' );
        close ( hit.x, direction > 0 ? site.feet [ 0 ].x : site.feet.at ( -1 ).x );
    }
} );
