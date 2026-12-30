//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Exercise the complete descent, cutoff, contact and resting decisions in world units.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { AFTERMATH_SECONDS, STEP, WORLD_WIDTH }                             from '../src/game/constants.js';
import { DIFFICULTIES }                                                     from '../src/game/difficulty.js';
import { landerShape }                                                      from '../src/game/lander.js';
import { seeded }                                                           from '../src/game/math.js';
import { resolveCollision }                                                 from '../src/simulation/collision.js';
import { rockLanderContact, rockLandingSupport, spawnFallingRock }          from '../src/simulation/rocks.js';
import { groundAt }                                                         from '../src/simulation/terrain.js';
import { advanceWorld, createWorld, resultReadyForReplay, updateParticles } from '../src/simulation/world.js';

const PAD_CENTER = WORLD_WIDTH / 2;
const LEFT_FLAT  = PAD_CENTER - 32;
const THRUST     = { main: true, left: false, right: false };

//-------------------------------------------------------------------------------------------------

function approach ( { level = 1, rules = DIFFICULTIES.easy, x, surface, tilt = 0, descent = 1, clearance = .35, seed = 123 } = {} )
{
    const sounds = [];
    const events = {
        cutoff:   () => {},
        snapshot: () => {},
        sound:    name => sounds.push ( name )
    };
    const world     = createWorld ( level, rules, events, seeded ( seed ) );
    const { pad }   = world.terrain;
    const { ship }  = world;
    world.recording = true;
    world.mode      = 'flight';
    ship.x          = x ?? ( pad.left + pad.right ) / 2;
    ship.y          = ( surface ?? groundAt ( world.terrain, ship.x ) ) - landerShape ( tilt ).maxY - clearance;
    ship.a          = tilt;
    ship.vy         = descent;
    return { world, sounds };
}

//-------------------------------------------------------------------------------------------------

function advance ( world, seconds, actions )
{
    for ( let i = 0; i < seconds / STEP && !world.pendingResult && !world.pendingCrash; i++ )
    {
        advanceWorld ( world, STEP, () => actions );
    }
}

//-------------------------------------------------------------------------------------------------

function assertIntactMiss ( { world, sounds } )
{
    assert.equal ( world.pendingResult?.kind, 'miss' );
    assert.equal ( world.pendingCrash, null );
    assert.equal ( world.wreckage.length, 0 );
    assert.equal ( world.blasts.length, 0 );
    assert.ok ( !sounds.includes ( 'crash' ) && !sounds.includes ( 'land' ) );
}

//-------------------------------------------------------------------------------------------------

test ( 'Both feet on the deck advance even on later levels with an empty tank', () =>
{
    for ( const level of [ 1, 2, 7, 50 ] )
    {
        const { world, sounds } = approach ( { level, rules: DIFFICULTIES.hard } );
        world.ship.fuel = 0;
        advance ( world, 4 );
        assert.equal ( world.pendingResult?.kind, 'land' );
        assert.equal ( world.pendingResult.reason, '' );
        assert.ok ( sounds.includes ( 'land' ) );
        assert.ok ( Math.abs ( world.pendingResult.y - world.terrain.pad.y ) < .02 );
    }
} );

//-------------------------------------------------------------------------------------------------

// Let stones come to rest before starting the approach. A rock under one foot tilts the
// final stance beyond the Hard limit even though the first contact is upright.

function rockLanding ( x, sides, descent = 1, rockOffset = 2.1, structure = 100 )
{
    const flight = approach ( { x, clearance: 1.5, rules: DIFFICULTIES.hard, descent } );
    const world  = flight.world;
    const y      = groundAt ( world.terrain, x ) - .6;
    const rocks  = sides.map ( side => spawnFallingRock ( world,
    {
        x: x + side * rockOffset, y, vx: 0, vy: .2, size: .45, angle: 0, spin: 0
    } ) );
    for ( let i = 0; i < 5 / STEP; i++ )
    {
        updateParticles ( world, STEP );
    }
    assert.ok ( rocks.every ( rock => rock.resting ) );
    world.ship.structure = structure;
    advance ( world, 8 );
    return { ...flight, rocks };
}

test ( 'A safe Hard touchdown can rest on the pad through a rock under either or both feet', () =>
{
    for ( const sides of [ [ -1 ], [ 1 ], [ -1, 1 ] ] )
    {
        const { world, rocks, sounds } = rockLanding ( PAD_CENTER, sides );
        assert.equal ( world.pendingResult?.kind, 'land' );
        assert.ok ( sounds.includes ( 'rock' ) );
        assert.equal ( world.pendingResult.stats [ 2 ] [ 1 ], '0°' );
        assert.deepEqual ( rocks.map ( rock => rockLanderContact ( world, rock, .032 )?.legSide ), sides );
        if ( sides.length === 1 )
        {
            assert.ok ( Math.abs ( world.ship.a ) > world.rules.maxTilt );
        }
        else
        {
            assert.ok ( world.ship.y + landerShape ( world.ship.a ).maxY < world.terrain.pad.y - .5 );
        }
    }
} );

test ( 'A rock under a foot inflicts fractional damage and can use the last structure points', () =>
{
    const survivor = rockLanding ( PAD_CENTER, [ -1 ], 1, 2.1, .4 );
    assert.equal ( survivor.world.pendingResult?.kind, 'land' );
    assert.ok ( survivor.world.ship.structure > 0 && survivor.world.ship.structure < .4 );

    const { world, sounds } = rockLanding ( PAD_CENTER, [ -1 ], 1, 2.1, .1 );
    assert.equal ( world.ship.structure, 0 );
    assert.equal ( world.mode, 'crashed' );
    assert.match ( world.pendingCrash.reason, /rock.*structure/ );
    assert.equal ( world.pendingResult, null );
    assert.equal ( sounds.filter ( sound => sound === 'crash' ).length, 1 );
} );

test ( 'A large stone can brace a strut beside the engine while the other foot rests on the deck', () =>
{
    for ( const side of [ -1, 1 ] )
    {
        const { world } = approach ( { clearance: 2.1, rules: DIFFICULTIES.hard, descent: .4 } );
        const rock      = spawnFallingRock ( world,
        {
            x: PAD_CENTER + side * 1.71, y: world.terrain.pad.y - .9, vx: 0, vy: .2, size: .75, angle: 0, spin: 0
        } );
        for ( let i = 0; i < 5 / STEP; i++ )
        {
            updateParticles ( world, STEP );
        }
        advance ( world, 10 );
        assert.equal ( world.pendingResult?.kind, 'land' );
        const support = rockLanderContact ( world, rock, .032, { legSupport: true } );
        assert.equal ( support?.legSide, side );
        assert.ok ( support.ry > 1.10 && support.ry < 2.30 );
    }
} );

test ( 'Rocks preserve the deck boundary and the first-contact descent limit', () =>
{
    assertIntactMiss ( rockLanding ( LEFT_FLAT, [ -1 ] ) );
    for ( const side of [ -1, 1 ] )
    {
        const { world } = rockLanding ( PAD_CENTER + side * 5.5, [ -1, 1 ] );
        assert.equal ( world.pendingResult?.kind, 'land' );
    }

    // Both rocks rest on the deck, but the outer rock supports a foot entirely past the edge.

    const beyond = rockLanding ( PAD_CENTER + 6.1, [ -1, 1 ], 1, 1.85 );
    assertIntactMiss ( beyond );
    assert.ok ( beyond.rocks.every ( rock => rockLandingSupport ( beyond.world, rock, .032 )?.side === 'pad' ) );

    const { world } = rockLanding ( PAD_CENTER, [ 1 ], 4 );
    assert.match ( world.pendingCrash.reason, /descent speed/ );
} );

//-------------------------------------------------------------------------------------------------

// Reduced from a Level 18 rollover. Three rocks hold the hull above the bare slate.
// Neither landing leg touches them.

function placeHullOnRubble ( world )
{
    const rocks = [
        [ 73.920, 101.98, .495,  2.42 ],
        [ 73.599, 102.56, .260, -2.15 ],
        [ 74.560, 101.55, .490,  -.72 ]
    ].map ( ( [ x, y, size, angle ] ) => spawnFallingRock ( world, { x, y, size, angle, vx: 0, vy: 0, spin: 0 } ) );
    rocks [ 1 ].resting     = true;
    rocks [ 1 ].restSurface = 'slate';
    Object.assign ( world.ship, { x: 73.855, y: 99.794, a: -2.2, vx: 0, vy: 0, omega: 0 } );
    return rocks;
}

function assertRolloverReplay ( world, sounds )
{
    assert.equal ( world.mode, 'crashed' );
    assert.match ( world.pendingCrash.reason, /both feet/ );
    assert.equal ( world.recordAnchorTime, world.pendingCrash.impactTime );

    for ( let i = 0; i < AFTERMATH_SECONDS / STEP; i++ )
    {
        advanceWorld ( world, STEP );
    }
    assert.ok ( resultReadyForReplay ( world ) );
    assert.equal ( world.pendingResult.kind, 'crash' );
    assert.equal ( sounds.filter ( sound => sound === 'crash' ).length, 1 );
}

test ( 'An overturned lander resting on rubble finishes settling and reaches replay', () =>
{
    const { world, sounds } = approach ( { level: 18, clearance: .001 } );
    advance ( world, STEP );
    assert.equal ( world.mode, 'settling' );
    const stats = world.landing.stats;
    const rocks = placeHullOnRubble ( world );

    advance ( world, 1 );
    assert.equal ( world.mode, 'settling' );
    assert.ok ( rocks.some ( rock => rockLanderContact ( world, rock, .032 )?.ny > .4 ) );
    assert.ok ( rocks.every ( rock => !rockLandingSupport ( world, rock, .032 ) ) );
    advance ( world, 2 );
    assertRolloverReplay ( world, sounds );
    assert.deepEqual ( world.pendingResult.stats, stats );
} );

test ( 'A stranded lander resting on rubble ends a flight without prior touchdown', () =>
{
    const { world, sounds } = approach ( { level: 18 } );
    placeHullOnRubble ( world );
    Object.assign ( world.ship, { fuel: 0, reserveTicks: 0 } );

    advance ( world, 1, THRUST );
    assert.equal ( world.mode, 'flight' );
    assert.equal ( world.recordAnchorTime, null );
    advance ( world, 2, THRUST );
    assert.equal ( world.landing, null );
    assertRolloverReplay ( world, sounds );
} );

test ( 'Fuel keeps a rubble stop playable and a bounce clears the stranded rest timer', () =>
{
    const { world } = approach ( { level: 18 } );
    placeHullOnRubble ( world );
    advance ( world, 3 );
    assert.equal ( world.mode, 'flight' );
    assert.equal ( world.ledgeRest, null );

    Object.assign ( world.ship, { fuel: 0, reserveTicks: 0 } );
    advance ( world, 1 );
    assert.ok ( world.ledgeRest?.wallRest?.time > 0 );
    world.ship.vy = -1;
    advance ( world, .5 );
    assert.equal ( world.ledgeRest, null );
    assert.equal ( world.mode, 'flight' );
    assert.equal ( world.recordAnchorTime, null );
} );

// Hold the pose fixed while the contact timer runs. The top of the pile supports the
// hull and one leg a few millimetres above the rocks, with neither rock on the slate.

test ( 'Rubble stops are intact misses through 60 degrees on either side of upright', () =>
{
    for ( const settling of [ false, true ] )
    {
        for ( const degrees of [ -60.01, -60, -59.99, 59.99, 60, 60.01 ] )
        {
            const flight    = approach ( { clearance: .001 } );
            const { world } = flight;
            if ( settling )
            {
                advance ( world, STEP );
                assert.equal ( world.mode, 'settling' );
            }
            else
            {
                Object.assign ( world.ship, { fuel: 0, reserveTicks: 0 } );
            }
            const tilt = degrees * Math.PI / 180;
            Object.assign ( world.ship, { x: LEFT_FLAT, y: 99, a: tilt, vx: 0, vy: 0, omega: 0 } );
            for ( const [ x, y ] of [ [ LEFT_FLAT, 101.69 ], [ LEFT_FLAT - Math.sign ( degrees ) * 1.06, 103.015 ] ] )
            {
                const rock = spawnFallingRock ( world, { x, y, size: .5, angle: .254, vx: 0, vy: 0, spin: 0 } );
                assert.ok ( rockLanderContact ( world, rock, .032 )?.ny > .4 );
                assert.equal ( rockLandingSupport ( world, rock, .032 ), null );
            }
            for ( let i = 0; i < 2 / STEP && !world.pendingResult && !world.pendingCrash; i++ )
            {
                world.recordClock += STEP;
                resolveCollision ( world, STEP );
            }
            assert.ok ( world.recordClock >= 1.25 );
            if ( Math.abs ( degrees ) <= 60 )
            {
                assertIntactMiss ( flight );
                assert.match ( world.pendingResult.reason, /rocks/ );
                assert.equal ( world.ship.a, tilt );
                assert.equal ( world.recordAnchorTime, settling ? STEP : world.pendingResult.settledAt );
            }
            else
            {
                assert.equal ( world.mode, 'crashed' );
                assert.equal ( world.blasts.length, 1 );
                assert.equal ( world.recordAnchorTime, world.pendingCrash.impactTime );
            }
        }
    }
} );

function assertRubbleMissThroughReplay ( flight )
{
    const { world } = flight;
    assertIntactMiss ( flight );
    assert.match ( world.pendingResult.reason, /rocks/ );
    for ( let i = 0; i < AFTERMATH_SECONDS / STEP && !resultReadyForReplay ( world ); i++ )
    {
        advanceWorld ( world, STEP );
    }
    assert.ok ( resultReadyForReplay ( world ) );
    assertIntactMiss ( flight );
}

// Reduced from Level 1 at tick 7560. The right foot is on slate. Rock 45 sits
// on rocks 74 and 126, so the left leg has no single rock reaching the slate.

test ( 'A foot on slate and the opposite leg on stacked rocks give an intact miss through replay', () =>
{
    const flight    = approach ( { x: 106.86517, tilt: .088391, descent: 0 } );
    const { world } = flight;
    world.ship.y    = 99.46165;
    Object.assign ( world.ship, { fuel: 0, reserveTicks: 0 } );
    const [ top ]   = [
        [ 104.18298, 102.42312, .58259, -2.23161 ],
        [ 103.54085, 102.96184, .52376,   .93747 ],
        [ 104.82445, 103.06210, .49613,   .52094 ]
    ].map ( ( [ x, y, size, angle ] ) => spawnFallingRock ( world, { x, y, size, angle, vx: 0, vy: 0, spin: 0 } ) );
    assert.equal ( rockLanderContact ( world, top, .032, { legSupport: true } )?.legSide, -1 );
    assert.equal ( rockLandingSupport ( world, top, .032 ), null );

    advance ( world, 5 );
    assertRubbleMissThroughReplay ( flight );
} );

// Hold the mirrored pose at rest to isolate the contact under the raised right leg.

test ( 'Mixed support requires the opposite leg and preserves first-contact limits', () =>
{
    for ( const [ x, y, leg, drift, rockSpeed ] of [
        [ 50.23, 103.688,  1, 0,   0 ],
        [ 48.00, 103.090,  0, 0,   0 ],
        [ 46.30, 103.430, -1, 0,   0 ],
        [ 50.23, 103.688,  1, 1.3, 0 ],
        [ 50.23, 103.688,  1, 0,   1 ]
    ] )
    {
        const flight = approach ( {
            x: LEFT_FLAT, tilt: -5.048 * Math.PI / 180, descent: 0, clearance: 0, rules: DIFFICULTIES.hard
        } );
        const { world } = flight;
        Object.assign ( world.ship, { fuel: 0, reserveTicks: 0 } );
        world.ship.vx   = drift;
        const rock      = spawnFallingRock ( world, { x, y, size: .123, angle: .254, vx: rockSpeed, vy: 0, spin: 0 } );
        assert.equal ( rockLanderContact ( world, rock, .032 )?.legSide, leg );
        for ( let i = 0; i < 2 / STEP && !world.pendingResult && !world.pendingCrash; i++ )
        {
            world.recordClock += STEP;
            resolveCollision ( world, STEP );
            world.ship.vx = world.ship.vy = world.ship.omega = 0;
        }
        if ( leg === 1 && !drift && !rockSpeed )
        {
            assertIntactMiss ( flight );
        }
        else
        {
            assert.match ( world.pendingCrash.reason, drift ? /sideways speed/ : /both feet/ );
        }
    }
} );

// One foot reaches a rock backed by slate. The other rests on the upper layer.
// Run the whole pile through the replay countdown to catch any subsequent breakup.

test ( 'An uneven pile with one braced rock holds the lander intact through replay preparation', () =>
{
    const flight    = approach ( { x: LEFT_FLAT, clearance: 6, descent: .1, seed: 5 } );
    const { world } = flight;
    const random    = seeded ( 5 );
    const floor     = groundAt ( world.terrain, LEFT_FLAT );
    for ( let layer = 0; layer < 2; layer++ )
    {
        for ( let column = 0; column < 12; column++ )
        {
            const x = LEFT_FLAT + ( column - 5.75 + .5 * layer ) * .83;
            const y = groundAt ( world.terrain, x ) - .6 - layer;
            spawnFallingRock ( world, { x, y, size: .38 + .08 * random(), angle: random() * 6, vx: 0, vy: 0, spin: 0 } );
        }
    }
    for ( let i = 0; i < 3 / STEP; i++ )
    {
        updateParticles ( world, STEP );
    }
    world.ship.y    = floor - landerShape ( 0 ).maxY - 1.8;
    Object.assign ( world.ship, { fuel: 0, reserveTicks: 0 } );
    advance ( world, 8 );
    assertRubbleMissThroughReplay ( flight );
    assert.ok ( world.landing );
    assert.ok ( world.pendingResult.y < floor - .5 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A Hard flight can navigate the three turns of level 25 and land using only pilot controls', () =>
{
    const events    = { cutoff: () => {}, snapshot: () => {}, sound: () => {} };
    const world     = createWorld ( 25, DIFFICULTIES.hard, events, () => .17 );
    world.random    = seeded ( 2 );
    world.recording = true;
    world.mode      = 'flight';

    // Half-open frame ranges at 60 Hz. Counter-roll after each turn, coast through the
    // gaps between outcrops and brake upright over the offset pad. No position corrections.

    const burns = [ [ 1, 57 ], [ 300, 420 ], [ 624, 756 ], [ 960, 1080 ], [ 1284, 1420 ] ];
    const left  = [ [ 210, 240 ], [ 474, 525 ], [ 855, 906 ], [ 1155, 1185 ] ];
    const right = [ [ 180, 210 ], [ 525, 576 ], [ 804, 855 ], [ 1185, 1215 ] ];
    for ( let frame = 0; frame < 1800 && !world.pendingResult && !world.pendingCrash; frame++ )
    {
        const held = ranges => ranges.some ( ( [ start, end ] ) => frame >= start && frame < end );
        advance ( world, 1 / 60, { main: held ( burns ), left: held ( left ), right: held ( right ) } );
    }
    assert.equal ( world.pendingResult?.kind, 'land' );
    const burned = world.ship.capacity - world.ship.fuel;
    assert.ok ( burned > 17 && burned < 20 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'The first foot on slate cuts all engines and a gentle off-pad landing stays intact', () =>
{
    const flight = approach ( { x: LEFT_FLAT, tilt: .12, clearance: .002 } );
    const { world } = flight;
    advance ( world, STEP, { main: true, left: true, right: true } );
    assert.equal ( world.mode, 'settling' );
    assert.equal ( world.recordAnchorTime, STEP );
    assert.ok ( !world.ship.main && !world.ship.left && !world.ship.right );
    assert.ok ( world.ship.a > .1 );
    const fuel = world.ship.fuel;
    advance ( world, 5, THRUST );
    assertIntactMiss ( flight );
    assert.equal ( world.recordAnchorTime, STEP );
    assert.ok ( world.pendingResult.settledAt > world.recordAnchorTime );
    assert.equal ( world.ship.fuel, fuel );
    assert.ok ( Math.abs ( world.ship.a ) < .01 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A goal touchdown cuts off an active reserve burst even with thrust held', () =>
{
    const { world } = approach ( { clearance: .002 } );
    // The final five ticks always fall within the last powered burst.
    Object.assign ( world.ship, { fuel: 0, reserveTicks: 5 } );
    advance ( world, STEP, THRUST );
    assert.equal ( world.mode, 'settling' );
    assert.equal ( world.ship.main, false );
    assert.equal ( world.ship.reserveTicks, 4 );
    advance ( world, 4, THRUST );
    assert.equal ( world.pendingResult.kind, 'land' );
    assert.equal ( world.ship.reserveTicks, 4 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Both legs can carry the lander with only part of one sole on either edge', () =>
{
    for ( const offset of [ -5.9, -5.7, 5.7, 5.9 ] )
    {
        const { world } = approach ( { x: PAD_CENTER + offset, surface: 102.5 } );
        advance ( world, 8 );
        assert.equal ( world.pendingResult?.kind, 'land' );
    }
} );

test ( 'A level 4 edge landing still counts after a rock nudges the lander outwards', () =>
{
    // Recorded six ticks before touchdown. The left sole settles 24 cm onto the deck.

    const { world, sounds } = approach ( { level: 4 } );
    function leftOverlap ()
    {
        const sole = landerShape ( world.ship.a ).soles.filter ( point => point.footSide === -1 );
        return world.ship.x + Math.max ( ...sole.map ( point => point.x ) ) - world.terrain.pad.left;
    }

    Object.assign ( world.ship,
    {
        x: 63.06072204559625, y: 95.14052951875297, a: .48197484434202015,
        vx: -1.4238306938921919, vy: 1.7758203331970672, omega: .01905099065442234
    } );
    advance ( world, 5, THRUST );
    assert.equal ( world.pendingResult?.kind, 'land' );
    assert.ok ( Math.abs ( leftOverlap() - .24 ) < .01 );

    // The rock arrives seven ticks after this sample and leaves just 13 cm of overlap.

    spawnFallingRock ( world,
    {
        x: 64.09885892573156, y: 98.03883872037076, vx: -2.8753938642426737, vy: 1.5853409841493462,
        angle: -2.7835464168523227, spin: -7.262226791604645, size: .45641520783039746
    } );
    for ( let i = 0; i < 7; i++ )
    {
        advanceWorld ( world, STEP, () => THRUST );
    }
    assert.equal ( world.mode, 'settling' );
    advance ( world, 3 );
    assert.equal ( world.pendingResult?.kind, 'land' );
    assert.ok ( Math.abs ( leftOverlap() - .13 ) < .01 );
    assert.equal ( sounds.filter ( name => name === 'land' ).length, 1 );
} );

test ( 'Resting on a slope or bridging the deck and slate misses the pad', () =>
{
    const slope = approach ( { x: PAD_CENTER - 20, surface: 100.5 } );
    advance ( slope.world, 8 );
    assertIntactMiss ( slope );
    assert.ok ( Math.abs ( slope.world.ship.a ) > .01 );

    // Start clear of the higher deck when bridging the deck and lower slate.

    for ( const x of [ PAD_CENTER - 10, PAD_CENTER + 10 ] )
    {
        const edge = approach ( { x, surface: 102.5 } );
        advance ( edge.world, 8 );
        assertIntactMiss ( edge );
    }
} );

test ( 'A sole touching only the corner of the deck tips off and rolls over', () =>
{
    for ( const x of [ PAD_CENTER - 6, PAD_CENTER + 6 ] )
    {
        const { world } = approach ( { x, surface: 102.5 } );
        advance ( world, 18 );
        assert.equal ( world.mode, 'crashed' );
        assert.match ( world.pendingCrash.reason, /both feet/ );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Ledges support a quiet stop and takeoff, or an intact miss when stranded', () =>
{
    for ( const [ x, surface ] of [ [ 25.5, 36.0025 ], [ WORLD_WIDTH - 28, 49.0025 ], [ 35.5, 78.0025 ] ] )
    {
        const { world, sounds } = approach ( { x, surface } );
        advance ( world, 4 );
        const resting = { ...world.ship };
        const count   = sounds.length;
        const rocks   = world.nextRockId;
        advance ( world, 12 );
        assert.equal ( world.mode, 'flight' );
        assert.equal ( world.recordAnchorTime, null );
        assert.deepEqual ( world.ship, resting );
        assert.equal ( sounds.length, count );
        assert.equal ( world.nextRockId, rocks );
        advance ( world, 1, THRUST );
        assert.ok ( world.ship.main && world.ship.y < resting.y - 1 );

        const stranded = approach ( { x, surface } );
        Object.assign ( stranded.world.ship, { fuel: 0, reserveTicks: 0 } );
        advance ( stranded.world, 4, THRUST );
        assertIntactMiss ( stranded );
        assert.match ( stranded.world.pendingResult.reason, /fuel/ );
        assert.ok ( Math.abs ( stranded.world.pendingResult.y - surface ) < .02 );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Rocks swept along a ledge during takeoff can still hit below or above the damage limit', () =>
{
    for ( const seed of [ 1, 2 ] )
    {
        const { world, sounds } = approach ( { x: 25.5, surface: 36.0025, seed } );
        advance ( world, 16 );
        assert.ok ( world.ledgeRest.asleep );
        sounds.length = 0;
        advance ( world, 1, THRUST );
        assert.ok ( world.ship.vy < 0 && Math.abs ( world.ship.vy ) < world.rules.wallFatal );
        assert.ok ( sounds.includes ( 'rock' ) );
        if ( seed === 1 )
        {
            assert.equal ( world.mode, 'flight' );
            assert.equal ( world.pendingCrash, null );
        }
        else
        {
            assert.match ( world.pendingCrash.reason, /rock.*10\.0 m\/s/ );
            assert.ok ( sounds.includes ( 'crash' ) );
        }
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Hard mode remembers an excessive first-contact tilt even if the lander rights itself', () =>
{
    const { world } = approach ( { tilt: .12, rules: DIFFICULTIES.hard } );
    advance ( world, 5 );
    assert.match ( world.pendingCrash.reason, /tilt/ );
    assert.ok ( world.impactMomentum > 0 );
    assert.ok ( Math.abs ( world.ship.a ) < .01 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'High speed destroys the lander immediately on either surface, while a rollover settles first', () =>
{
    for ( const x of [ LEFT_FLAT, PAD_CENTER ] )
    {
        const { world, sounds } = approach ( { x, descent: 9, clearance: .01 } );
        advance ( world, STEP );
        assert.equal ( world.mode, 'crashed' );
        assert.equal ( world.pendingCrash.impactTime, STEP );
        assert.ok ( world.impactMomentum > 0 );
        assert.ok ( sounds.includes ( 'crash' ) && world.wreckage.length > 0 );
    }

    const { world, sounds } = approach ( { x: LEFT_FLAT, tilt: 1.2 } );
    advance ( world, .5 );
    assert.equal ( world.mode, 'settling' );
    assert.ok ( !sounds.includes ( 'crash' ) );
    advance ( world, 20 );
    assert.equal ( world.mode, 'crashed' );
    assert.match ( world.pendingCrash.reason, /both feet/ );
    assert.ok ( world.impactMomentum > 0 );
    assert.ok ( sounds.includes ( 'crash' ) && Math.abs ( world.ship.a ) > Math.PI / 2 );
    const explosion = world.recordClock;
    assert.equal ( world.recordAnchorTime, explosion );
    for ( let i = 0; i < 10 / STEP; i++ )
    {
        assert.equal ( advanceWorld ( world, STEP ), 1 );
    }
    assert.equal ( world.pendingResult.kind, 'crash' );
    assert.equal ( advanceWorld ( world, STEP ), 0 );
    assert.ok ( Math.abs ( world.recordClock - explosion - 10 ) < 1e-9 );
} );
