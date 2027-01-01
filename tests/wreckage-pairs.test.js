//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Check momentum exchange between detached lander components and loose rocks.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { GRAVITY, LANDER_MASS, STEP }   from '../src/game/constants.js';
import { DIFFICULTIES }                 from '../src/game/difficulty.js';
import { wreckageParts }                from '../src/game/lander.js';
import { seeded }                       from '../src/game/math.js';
import { spawnFallingRock }             from '../src/simulation/rocks.js';
import { createWorld, updateParticles } from '../src/simulation/world.js';
import { breakLander }                  from '../src/simulation/wreckage.js';

//-------------------------------------------------------------------------------------------------
// Start with the real breakup geometry and isolate the components under test.

function breakup ( name, count = 1 )
{
    const world = createWorld ( 1, DIFFICULTIES.easy, { sound: () => {} }, seeded ( 731 ) );
    world.mode  = 'crashed';
    Object.assign ( world.ship, { x: 80, y: 40, vy: 0 } );
    breakLander ( world );
    world.wreckage = world.wreckage.filter ( piece => wreckageParts [ piece.part ].name === name )
        .sort ( ( a, b ) => a.x - b.x ).slice ( 0, count );
    return world;
}

function advance ( world, ticks )
{
    for ( let i = 0; i < ticks; i++ )
    {
        updateParticles ( world, STEP );
    }
}

//-------------------------------------------------------------------------------------------------

test ( 'The detached components account for the full mass of the intact lander', () =>
{
    assert.ok ( wreckageParts.every ( part => part.mass > 0 && part.inertia > 0 ) );
    assert.equal ( wreckageParts.reduce ( ( total, part ) => total + part.mass, 0 ), LANDER_MASS );
} );

test ( 'Two free thrusters rebound off each other and retain their combined momentum', () =>
{
    const world           = breakup ( 'thruster', 2 );
    const [ left, right ] = world.wreckage;
    Object.assign ( left,  { x: 79, y: 40, vx: 4, vy: 0, omega: 0 } );
    Object.assign ( right, { x: 81, y: 40, vx: -4, vy: 0, omega: 0 } );
    advance ( world, 36 );
    assert.ok ( left.x < right.x && left.vx < 0 && right.vx > 0 );
    assert.equal ( world.impactMomentum, 0 );
    assert.ok ( Math.abs ( left.vx + right.vx ) < 1e-9 );
    assert.ok ( Math.abs ( left.vy + right.vy - 2 * GRAVITY * 36 * STEP ) < 1e-9 );
} );

//-------------------------------------------------------------------------------------------------
// The front and rear halves of the left descent stage overlap in the flight plane.

test ( 'Overlapping stage sectors separate freely at breakup and collide on their return', () =>
{
    const world           = breakup ( 'descent stage', 2 );
    const [ left, right ] = world.wreckage;
    const spacing         = right.x - left.x;
    assert.ok ( spacing < .1 );
    Object.assign ( left,  { vx: -3, vy: 0, omega: 0 } );
    Object.assign ( right, { vx: 3, vy: 0, omega: 0 } );
    advance ( world, 48 );
    assert.ok ( Math.abs ( right.x - left.x - spacing - 6 * 48 * STEP ) < 1e-9 );
    left.vx  = 3;
    right.vx = -3;
    advance ( world, 30 );
    assert.ok ( left.vx < right.vx && right.x - left.x > 1.6 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'An off-centre rock strike spins a detached stage and transfers momentum in free fall', () =>
{
    const world     = breakup ( 'descent stage' );
    const [ stage ] = world.wreckage;
    const mass      = wreckageParts [ stage.part ].mass;
    Object.assign ( stage, { x: 80, y: 40, vx: 0, vy: 0, omega: 0 } );
    const rock = spawnFallingRock ( world, { x: 78, y: 39.7, size: .3, vx: 8, vy: 0, angle: 0, spin: 0 } );
    advance ( world, 24 );
    assert.ok ( rock.vx < 8 && stage.vx > 0 && stage.omega > 0 );
    assert.equal ( world.impactMomentum, 0 );
    assert.ok ( Math.abs ( rock.mass * ( rock.vx - 8 ) + mass * stage.vx ) < 1e-8 );
    const gravitySpeed = GRAVITY * 24 * STEP;
    assert.ok ( Math.abs ( rock.mass * ( rock.vy - gravitySpeed ) + mass * ( stage.vy - gravitySpeed ) ) < 1e-8 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A strike on the side of the cockpit uses both spins and ignores sliding speed and quiet taps', () =>
{
    for ( const [ speed, roll, spin ] of [ [ 2, 1, 4 ], [ .13, 0, 0 ], [ .14, 0, 0 ] ] )
    {
        const world     = breakup ( 'crew cabin' );
        const [ cabin ] = world.wreckage;
        const size      = .4;
        Object.assign ( cabin, { x: 80, y: 40, vx: 0, vy: 0, angle: -roll * STEP, omega: roll } );

        // Both bodies rotate to zero on contact. The rock tip is 0.5 m below
        // the cabin centre and the rock slides down the face at 5 m/s.

        const rock = spawnFallingRock ( world,
        {
            x: 80 - 1.4 - size - ( roll ? .012 : .001 ), y: 40.5 - .16 * size - 5 * STEP,
            vx: speed, vy: 5, size, angle: -spin * STEP, spin
        } );
        advance ( world, 1 );
        assert.ok ( rock.vx < speed );
        const approach = speed + .5 * roll - .16 * size * spin;
        const momentum = approach < .14 ? 0 : rock.mass * approach;
        assert.ok ( Math.abs ( world.rockImpactMomentum - momentum ) < 1e-8 );
        assert.equal ( world.impactMomentum, world.rockImpactMomentum );
    }
} );

test ( 'An overlapping rock must clear the cockpit and a sustained press counts only once', () =>
{
    const world     = breakup ( 'crew cabin' );
    const [ cabin ] = world.wreckage;
    Object.assign ( cabin, { x: 80, y: 40, vx: 0, vy: 0, angle: 0, omega: 0 } );
    const rock = spawnFallingRock ( world, { x: 80, y: 40, size: .4, vx: 2, vy: 0, angle: 0, spin: 0 } );
    advance ( world, 1 );
    assert.equal ( world.impactMomentum, 0 );

    function press ( gap )
    {
        Object.assign ( cabin, { x: 80, y: 40, vx: 0, vy: 0, angle: 0, omega: 0 } );
        Object.assign ( rock, { x: 78.2 - gap, y: 40, vx: 3, vy: 0, angle: 0, spin: 0 } );
        advance ( world, 1 );
        assert.ok ( rock.vx < 3 );
    }

    // updateParticles preserves the accumulated momentum between calls.
    press ( .02 );
    const momentum = world.impactMomentum;
    assert.ok ( Math.abs ( momentum - 3 * rock.mass ) < 1e-8 );
    for ( let tick = 0; tick < 30; tick++ )
    {
        press ( .01 );
        assert.equal ( world.impactMomentum, momentum );
    }
    press ( .02 );
    assert.equal ( world.impactMomentum, 2 * momentum );
    assert.equal ( world.rockImpactMomentum, 2 * momentum );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A free chip uses both spins and must clear the cabin before another hit can shake it', () =>
{
    const world     = breakup ( 'crew cabin' );
    const [ cabin ] = world.wreckage;
    const chip      = { kind: 'metal', size: .4, life: 1, max: 1 };
    world.particles.push ( chip );

    function approach ( gap )
    {
        // The cabin integrates gravity before translation, the chip after it.
        // Aim the chip tip 0.5 m below the cabin centre on the contact tick.

        const y = 40.5 + GRAVITY * STEP ** 2 - .16 * chip.size;
        Object.assign ( cabin, { x: 80, y: 40, vx: 0, vy: 0, angle: -STEP, omega: 1 } );
        Object.assign ( chip, { x: 78.2 - gap, y, vx: 2, vy: 0, angle: -4 * STEP, spin: 4 } );
        advance ( world, 1 );
        assert.equal ( chip.vx, 2 );
        assert.equal ( cabin.vx, 0 );
    }

    const momentum = 500 * chip.size ** 2 * ( 2 + .5 - 4 * .16 * chip.size );
    approach ( .012 );
    assert.ok ( Math.abs ( world.impactMomentum - momentum ) < 1e-8 );
    approach ( .012 );
    assert.ok ( Math.abs ( world.impactMomentum - momentum ) < 1e-8 );
    approach ( .05 );
    approach ( .012 );
    assert.ok ( Math.abs ( world.impactMomentum - 2 * momentum ) < 1e-8 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A rock knocks the bottom of a settled stack loose and wakes the piece above it', () =>
{
    const world           = breakup ( 'descent stage', 2 );
    const [ base, upper ] = world.wreckage;
    const deck            = world.terrain.pad.y;
    Object.assign ( base,  { x: 80, y: deck - .68, vx: 0, vy: 0, omega: 0 } );
    Object.assign ( upper, { x: 80, y: deck - 2.2, vx: 0, vy: 0, omega: 0 } );
    advance ( world, 3 / STEP );
    assert.ok ( base.asleep && upper.asleep && base.y - upper.y > 1.1 );
    const start = base.x;
    const rock  = spawnFallingRock ( world, { x: start - 2, y: base.y, size: .35, vx: 10, vy: 0, angle: 0, spin: 0 } );
    advance ( world, 24 );
    assert.ok ( !base.asleep && !upper.asleep && base.x > start && rock.vx < 10 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A moving stage sends a resting rock across the pad', () =>
{
    const world     = breakup ( 'descent stage' );
    const [ stage ] = world.wreckage;
    const deck      = world.terrain.pad.y;
    const rock      = spawnFallingRock ( world, { x: 80, y: deck - .4, size: .25, vx: 0, vy: 0, angle: 0, spin: 0 } );
    advance ( world, 3 / STEP );
    assert.ok ( rock.resting );
    const start = rock.x;
    Object.assign ( stage, { x: 77, y: deck - .8, vx: 9, vy: 0, angle: 0, omega: 0 } );
    advance ( world, 36 );
    assert.ok ( !rock.resting && rock.x > start && rock.vx > 0 && stage.vx < 9 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A lost component cannot block a moving rock', () =>
{
    const world    = breakup ( 'engine bell' );
    const [ bell ] = world.wreckage;
    Object.assign ( bell, { x: 80, y: 40, lost: true } );
    const rock = spawnFallingRock ( world, { x: 78, y: 40, size: .3, vx: 8, vy: 0, angle: 0, spin: 0 } );
    advance ( world, 48 );
    assert.ok ( rock.x > 81 && rock.vx === 8 && rock.spin === 0 );
} );
