//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Check jet direction, reach, exposure, shielding and rigid-body response.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { STEP }             from '../src/game/constants.js';
import { MAIN_NOZZLE_Y }    from '../src/game/lander.js';
import { applyExhaust }     from '../src/simulation/exhaust.js';
import { activeJets }       from '../src/simulation/jets.js';
import { spawnFallingRock } from '../src/simulation/rocks.js';
import { generateTerrain }  from '../src/simulation/terrain.js';

// Place the main and upper right nozzles at (80, 30) m in separate upright test poses.

const CANYON    = generateTerrain ( 1 );
const MAIN_POSE = { x: 80, y: 28.1, a: 0, main: true };
const MAIN      = activeJets ( MAIN_POSE );
const ROLL      = activeJets ( { x: 77.9, y: 29.9, a: 0, left: true } );

function rockAt ( x, y, size = .25 )
{
    return spawnFallingRock ( { particles: [], nextRockId: 1 }, { x, y, size, vx: 0, vy: 0, angle: 0, spin: 0 } );
}

function close ( actual, expected )
{
    assert.ok ( Math.abs ( actual - expected ) < 1e-10, `Expected ${expected}, received ${actual}` );
}

//-------------------------------------------------------------------------------------------------

test ( 'An inactive engine gives no impulse and the main exhaust rotates with the craft', () =>
{
    const craft = { x: 80, y: 30, a: Math.PI / 2 };
    const rock  = rockAt ( 74, 30 );
    applyExhaust ( CANYON, rock, activeJets ( craft ), STEP );
    assert.deepEqual ( [ rock.vx, rock.vy, rock.spin ], [ 0, 0, 0 ] );

    applyExhaust ( CANYON, rock, activeJets ( { ...craft, main: true } ), STEP );
    assert.ok ( rock.vx < 0 );
    close ( rock.vy, 0 );
    close ( rock.spin, 0 );
} );

test ( 'Each roll command drives the corresponding pair of nozzles outwards after a quarter turn', () =>
{
    for ( const command of [ 'left', 'right' ] )
    {
        const jets = activeJets ( { x: 80, y: 30, a: Math.PI / 2, [ command ]: true } );
        const sign = command === 'left' ? 1 : -1;
        for ( const side of [ -1, 1 ] )
        {
            const x    = side === sign ? 79.9 : 79.1;
            const rock = rockAt ( x, 30 + side * 5 );
            applyExhaust ( CANYON, rock, jets, STEP );
            assert.ok ( rock.vy * side > 0 );
            close ( rock.vx, 0 );
            close ( rock.spin, 0 );
        }
    }
} );

test ( 'Main and roll pressure decrease along the axis up to their respective 12 m and 6 m cutoffs', () =>
{
    for ( const size of [ .14, .25, .8 ] )
    {
        for ( const [ jets, reach ] of [ [ MAIN, 12 ], [ ROLL, 6 ] ] )
        {
            let previous = Infinity;
            for ( let distance = -.5; distance <= reach + .5; distance += .125 )
            {
                const rock = jets === MAIN ? rockAt ( 80, 30 + distance, size ) : rockAt ( 80 + distance, 30, size );
                applyExhaust ( CANYON, rock, jets, STEP );
                const speed = Math.hypot ( rock.vx, rock.vy );
                if ( distance > 0 && distance < reach )
                {
                    assert.ok ( speed > 0 && speed < previous, `Distance ${distance}, radius ${size}` );
                    previous = speed;
                }
                else
                {
                    close ( speed, 0 );
                }
                close ( rock.spin, 0 );
            }
        }
    }
} );

test ( 'The diffuse plume keeps pushing beyond the flame and ignores visual flicker', () =>
{
    // Regression values in m/s² for a 251.98 kg rock, isolated from gravity.

    for ( const flameLength of [ 4.8, 6.7 ] )
    {
        const jets = activeJets ( { ...MAIN_POSE, flameLength } );
        const rock = rockAt ( 80, 36 );
        applyExhaust ( CANYON, rock, jets, STEP );
        assert.ok ( Math.abs ( rock.vy / STEP - 7.91987 ) < .00001 );
    }
    const rock = rockAt ( 83, 30 );
    applyExhaust ( CANYON, rock, ROLL, STEP );
    assert.ok ( Math.abs ( rock.vx / STEP - 8.90928 ) < .00001 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Equal exposure delivers equal impulse and angular impulse across different mass and inertia', () =>
{
    const light = rockAt ( 80.6, 34 );
    const heavy = rockAt ( 80.6, 34 );
    heavy.mass    *= 2;
    heavy.inertia *= 3;
    applyExhaust ( CANYON, light, MAIN, STEP );
    applyExhaust ( CANYON, heavy, MAIN, STEP );
    assert.ok ( heavy.vy > 0 && heavy.spin < 0 );
    close ( light.vy, 2 * heavy.vy );
    close ( light.spin, 3 * heavy.spin );

    const small = rockAt ( 80, 34, .14 );
    const large = rockAt ( 80, 34, .45 );
    applyExhaust ( CANYON, small, MAIN, STEP );
    applyExhaust ( CANYON, large, MAIN, STEP );
    assert.ok ( small.vy > large.vy && large.vy > 0 );
} );

test ( 'A grazing plume still pushes the exposed edge and reverses spin across its axis', () =>
{
    // The main plume spans x = 79.1 to 80.9 at this depth. A rock centred
    // 1 m off axis overlaps by 15 cm, while one 1.2 m off axis is clear.

    const center = rockAt ( 80, 34 );
    const left   = rockAt ( 79, 34 );
    const right  = rockAt ( 81, 34 );
    const clear  = rockAt ( 81.2, 34 );
    for ( const rock of [ center, left, right, clear ] )
    {
        applyExhaust ( CANYON, rock, MAIN, STEP );
        close ( rock.vx, 0 );
    }
    assert.ok ( center.vy > left.vy && left.vy > 0 && left.spin > 0 );
    const arm = left.spin * left.inertia / ( left.vy * left.mass );
    assert.ok ( arm > .1 && arm < left.size );
    close ( left.vy, right.vy );
    close ( left.spin, -right.spin );
    close ( center.spin, 0 );
    close ( clear.vy, 0 );
    close ( clear.spin, 0 );
} );

test ( 'Sideways wash reaches only the supporting face struck by the main engine', () =>
{
    // The first shelf ends at x = 29.5 m. The same 2 m offset misses in open air,
    // when the nozzle points past the lip or when less than 1 m of jet reach remains.

    function push ( x, y, rockY = 35.79 )
    {
        const rock = rockAt ( 28.5, rockY );
        const jets = activeJets ( { x, y, a: 0, main: true } );
        applyExhaust ( CANYON, rock, jets, STEP );
        return Math.hypot ( rock.vx, rock.vy );
    }

    assert.ok ( push ( 26.5, 30 ) > 0 );
    close ( push ( 26.5, 30, 35.5 ), 0 );
    close ( push ( 30.5, 30 ), 0 );
    close ( push ( 26.5, 23 ), 0 );
    close ( push ( 24, 30 ), 0 );
} );

test ( 'Extra splash tapers off as the nozzle rises or the stone picks up speed', () =>
{
    function push ( height, speed )
    {
        const deck = CANYON.pad.y;
        const rock = rockAt ( 82.1, deck - .25 * .85 );
        const jets = activeJets ( { x: 80, y: deck - MAIN_NOZZLE_Y - height, a: 0, main: true } );
        rock.vx    = speed;
        applyExhaust ( CANYON, rock, jets, STEP );
        return rock.vx - speed;
    }

    assert.ok ( push ( 2, 0 ) > 2 * push ( 2, 3 ) );
    assert.ok ( push ( 2, 0 ) > push ( 2, 1.5 ) && push ( 2, 1.5 ) > push ( 2, 3 ) );
    assert.ok ( push ( 4, 0 ) > push ( 4, 3 ) );
    close ( push ( 6, 0 ), push ( 6, 3 ) );
    close ( push ( 2, 3 ), push ( 2, 6 ) );
} );

test ( 'A thin overhang shields each half independently and only an exposed rock wakes', () =>
{
    function blow ( rightEdge, y )
    {
        const ledge =
        [
            { x: 79, y }, { x: rightEdge, y },
            { x: rightEdge, y: y + .05 }, { x: 79, y: y + .05 }
        ];
        const rock = rockAt ( 80, 34 );
        rock.resting     = true;
        rock.restTime    = 1;
        rock.restSurface = 'wall';
        applyExhaust ( { ...CANYON, formations: [ ledge ] }, rock, MAIN, STEP );
        return rock;
    }

    const blocked = blow ( 81, 32 );
    const half    = blow ( 80, 32 );
    const exposed = blow ( 81, 35 );
    assert.deepEqual ( [ blocked.vy, blocked.spin, blocked.resting, blocked.restTime ], [ 0, 0, true, 1 ] );
    assert.ok ( exposed.vy > 0 && half.spin > 0 );
    close ( exposed.spin, 0 );
    close ( half.vy, exposed.vy / 2 );
    assert.deepEqual ( [ half.resting, half.restTime, half.restSurface ], [ false, 0, null ] );
} );
