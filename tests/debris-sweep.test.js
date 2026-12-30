//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Check displaced neighbours and cached support contacts in the debris solver.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { STEP }                                 from '../src/game/constants.js';
import { DIFFICULTIES }                         from '../src/game/difficulty.js';
import { wreckageParts }                        from '../src/game/lander.js';
import { seeded }                               from '../src/game/math.js';
import { debrisSupport, resolveDebrisContacts } from '../src/simulation/debris-contacts.js';
import { spawnFallingRock }                     from '../src/simulation/rocks.js';
import { createWorld, updateParticles }         from '../src/simulation/world.js';
import { breakLander }                          from '../src/simulation/wreckage.js';

//-------------------------------------------------------------------------------------------------

function scene ()
{
    const world = createWorld ( 1, DIFFICULTIES.easy, { sound: () => {} }, seeded ( 731 ) );
    world.mode  = 'crashed';
    return world;
}

function settle ( world )
{
    for ( let i = 0; i < 3 / STEP; i++ )
    {
        updateParticles ( world, STEP );
    }
}

//-------------------------------------------------------------------------------------------------
// Only the incoming rock can close a gap by free motion. Each subsequent impact depends on
// a positional correction, with the leftward chain running against the sweep direction.
// The first collision absorbs energy. The next two transmit the remaining impulse.

test ( 'A single tick carries a strike across four rocks in either direction without disturbing other pairs', () =>
{
    for ( const direction of [ 1, -1 ] )
    {
        const world = scene();
        function stone ( x, y, vx = 0 )
        {
            return spawnFallingRock ( world, { x, y, vx, vy: 0, size: .25, angle: 0, spin: 0 } );
        }

        const sleeper = stone ( 80, world.terrain.pad.y - .6 );
        settle ( world );
        assert.ok ( sleeper.resting );
        const resting = { ...sleeper };
        const overlap = [ stone ( 80, 50 ), stone ( 80.1, 50 ) ];
        const chain   = [ 0, 1, 2, 3 ].map ( i => stone ( 80 + direction * i * .45, 40, i === 0 ? direction * 10 : 0 ) );

        updateParticles ( world, STEP );
        const endSpeed = chain [ 3 ].vx * direction;
        assert.ok ( endSpeed > 5 && endSpeed < 6 );
        assert.ok ( Math.abs ( chain.reduce ( ( sum, rock ) => sum + rock.vx, 0 ) - direction * 10 ) < 1e-9 );
        assert.deepEqual ( sleeper, resting );
        assert.deepEqual ( overlap.map ( rock => [ rock.x, rock.vx, rock.spin ] ), [ [ 80, 0, 0 ], [ 80.1, 0, 0 ] ] );
        assert.deepEqual ( world.particles, [ sleeper, ...overlap, ...chain ] );
    }
} );

//-------------------------------------------------------------------------------------------------
// Adding distant columns changes the sweep block boundaries without changing
// the neighbours of a single rock in the pile. Compare every correction in order.

test ( 'Height filtering preserves an uneven pile across sweep blocks and displaced neighbours', () =>
{
    function solve ( padding )
    {
        const world  = scene();
        const random = seeded ( 731 );
        const pile   = [];
        const hits   = [];
        for ( let i = 0; i < 96; i++ )
        {
            const size = i % 19 === 0 ? .81 : .25;
            const rock = spawnFallingRock ( world, { x: i * 2, y: 0, vx: random() - .5, vy: 1, size, angle: random(), spin: 0 } );

            // Move into contact after registration to avoid spawn exemptions.

            rock.x = 76 + ( i % 4 ) * .45;
            rock.y = 31.9 + Math.floor ( i / 4 ) * .45;
            pile.push ( rock );
        }
        const bodies = pile.slice();
        for ( let i = 0; i < padding; i++ )
        {
            bodies.push ( spawnFallingRock ( world, { x: 10, y: i * 2, vx: 0, vy: 0, size: .2, angle: 0, spin: 0 } ) );
        }
        resolveDebrisContacts ( bodies, body => hits.push ( body.rockId ) );
        assert.ok ( hits.length > pile.length );
        return { pile, hits };
    }

    const reference = solve ( 0 );
    for ( const padding of [ 32, 33, 63 ] )
    {
        assert.deepEqual ( solve ( padding ), reference );
    }
} );

//-------------------------------------------------------------------------------------------------
// A small movement of either component changes the gap within the 15 mm support tolerance.
// A fast or lost support must release the upper piece even before either pose changes again.

test ( 'A sleeping stack reuses only unchanged contacts and wakes when support moves or disappears', () =>
{
    for ( const change of [ { asleep: false, vx: 1 }, { lost: true } ] )
    {
        const world = scene();
        breakLander ( world );
        world.wreckage = world.wreckage.filter ( piece => wreckageParts [ piece.part ].name === 'descent stage' ).slice ( 0, 2 );
        const [ base, upper ] = world.wreckage;
        const deck            = world.terrain.pad.y;
        Object.assign ( base,  { x: 80, y: deck - .68, vx: 0, vy: 0, angle: 0, omega: 0 } );
        Object.assign ( upper, { x: 80, y: deck - 2.2, vx: 0, vy: 0, angle: 0, omega: 0 } );
        settle ( world );
        assert.ok ( base.asleep && upper.asleep );
        const initial = debrisSupport ( upper );
        assert.ok ( initial );
        assert.equal ( debrisSupport ( upper ), initial );

        upper.y -= .002;
        const lifted = debrisSupport ( upper );
        assert.ok ( lifted.depth < initial.depth - .0019 );
        base.y += .003;
        const lowered = debrisSupport ( upper );
        assert.ok ( lowered.depth < lifted.depth - .0029 );
        assert.equal ( debrisSupport ( upper ), lowered );
        Object.assign ( base, change );
        assert.equal ( debrisSupport ( upper ), null );
        assert.equal ( upper.asleep, false );
    }
} );
