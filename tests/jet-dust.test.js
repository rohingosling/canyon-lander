//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-31
// Author:      Rohin Gosling
// Description: Exercise fresh dust raised by powered jets on exposed canyon surfaces.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { STEP }                      from '../src/game/constants.js';
import { DIFFICULTIES }              from '../src/game/difficulty.js';
import { seeded }                    from '../src/game/math.js';
import { advanceWorld, createWorld } from '../src/simulation/world.js';

// Straight walls and a flat floor keep the incidence and nozzle clearances
// comparable. Leave the raised goal deck in the middle of the floor.

function flight ()
{
    const world          = createWorld ( 1, DIFFICULTIES.easy, { sound: () => {} }, seeded ( 731 ) );
    world.mode           = 'flight';
    world.terrain.points = [ { y: 0, l: 24, r: 136 }, { y: 106, l: 24, r: 136 } ];
    world.terrain.floor  = [ { x: 24, y: 106 }, { x: 136, y: 106 } ];
    return world;
}

function fire ( world, pose, actions, ticks = 1 )
{
    // Hold the nozzle pose between ticks while the puffs move freely.
    for ( let i = 0; i < ticks; i++ )
    {
        Object.assign ( world.ship, { vx: 0, vy: 0, omega: 0, ...pose } );
        advanceWorld ( world, STEP, () => actions );
    }
    return world.particles.filter ( particle => particle.jetDust );
}

//-------------------------------------------------------------------------------------------------

test ( 'The main engine and rotated attitude jets raise fresh dust at the floor and both walls', () =>
{
    for ( const [ command, x, y, a, side ] of [
        [ 'main',  60, 99, 0,           'slate' ],
        [ 'left',  60, 99, Math.PI / 2, 'slate' ],
        [ 'main',  31, 40, Math.PI / 2, 'l' ],
        [ 'right', 31, 40, 0,           'l' ],
        [ 'left', 129, 40, 0,           'r' ]
    ] )
    {
        const puffs = fire ( flight(), { x, y, a }, { [ command ]: true } );
        assert.ok ( puffs.length > 0, `${ command } at ${ side }` );
        for ( const puff of puffs )
        {
            assert.deepEqual ( [ puff.kind, puff.jetDust, puff.impactSide ], [ 'dust', command, side ] );
            const clearance = side === 'slate' ? 106 - puff.y : side === 'l' ? puff.x - 24 : 136 - puff.x;
            const outward   = side === 'slate' ? -puff.vy : side === 'l' ? puff.vx : -puff.vx;
            assert.ok ( clearance > 0 && clearance < 1 && outward > 0 );
        }
    }
} );

test ( 'Main thrust raises more dust than attitude thrust without altering flight randomness', () =>
{
    // Seven metres from the centre is beyond the longest bright flame.
    // Only the extended pressure field can reach the slate.
    const near     = flight();
    const far      = flight();
    const main     = fire ( near, { x: 60, y: 99, a: 0 }, { main: true }, 60 );
    const attitude = fire ( flight(), { x: 60, y: 99, a: Math.PI / 2 }, { left: true }, 60 );
    assert.equal ( main.length, 12 );
    assert.equal ( attitude.length, 4 );
    assert.ok ( main.every ( puff => puff.peakOpacity > 0 && puff.peakOpacity <= .20 ) );
    assert.ok ( attitude.every ( puff => puff.peakOpacity > 0 && puff.peakOpacity <= .15 ) );
    assert.ok ( main [ 0 ].peakOpacity > attitude [ 0 ].peakOpacity );
    assert.ok ( [ ...main, ...attitude ].every ( puff => puff.max >= 2 && puff.max <= 4 ) );
    assert.equal ( fire ( far, { x: 60, y: 40, a: 0 }, { main: true }, 60 ).length, 0 );
    assert.equal ( near.random(), far.random() );
} );

test ( 'The two nozzles of one attitude command can raise dust on opposite walls at once', () =>
{
    const world          = flight();
    world.terrain.points = [ { y: 0, l: 53, r: 67 }, { y: 106, l: 53, r: 67 } ];
    const puffs          = fire ( world, { x: 60, y: 40, a: 0 }, { right: true } );
    assert.deepEqual ( puffs.map ( puff => puff.impactSide ).sort(), [ 'l', 'r' ] );
} );

test ( 'A surface beyond the nozzle reach or beside its path releases no dust', () =>
{
    // Both outlets sit just over six metres from the ground. Only the
    // main jet has enough reach, and only when it points down.
    const pose = { x: 60, y: 97.5, a: 0 };
    assert.ok ( fire ( flight(), pose, { main: true } ).length > 0 );
    assert.equal ( fire ( flight(), { ...pose, a: Math.PI / 2 }, { left: true, main: true } ).length, 0 );
    assert.equal ( fire ( flight(), { ...pose, y: 92 }, { main: true } ).length, 0 );
} );

test ( 'A metal deck shields the slate and reserve cutouts emit no fresh dust', () =>
{
    const aboveDeck = { x: 80, y: 98.25 };
    assert.equal ( fire ( flight(), { ...aboveDeck, a: 0 }, { main: true } ).length, 0 );
    assert.equal ( fire ( flight(), { ...aboveDeck, a: Math.PI / 2 }, { right: true } ).length, 0 );

    const world     = flight();
    world.ship.fuel = 0;
    assert.equal ( fire ( world, { x: 31, y: 99, a: 0 }, { main: true, left: true } ).length, 0 );
} );
