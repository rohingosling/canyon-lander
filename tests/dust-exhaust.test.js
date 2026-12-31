//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-31
// Author:      Rohin Gosling
// Description: Check impact dust and loose rocks during powered ticks and reserve cutouts.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { GRAVITY, STEP }                              from '../src/game/constants.js';
import { DIFFICULTIES }                               from '../src/game/difficulty.js';
import { MAIN_NOZZLE_Y }                              from '../src/game/lander.js';
import { seeded }                                     from '../src/game/math.js';
import { DustLayer, rockDustOpacity }                 from '../src/render/dust.js';
import { screenX, screenY }                           from '../src/render/projection.js';
import { captureScene }                               from '../src/replay/recording.js';
import { dustRadius, isRockDust }                     from '../src/simulation/effects.js';
import { activeJets }                                 from '../src/simulation/jets.js';
import { spawnFallingRock }                           from '../src/simulation/rocks.js';
import { groundAt }                                   from '../src/simulation/terrain.js';
import { advanceWorld, createWorld, updateParticles } from '../src/simulation/world.js';

const IMPACT_SOURCES = [
    { jetDust: 'main' },
    { rockGroundDust: true },
    { rockImpactDust: true },
    { footContactDust: true },
    { hullContactDust: true },
    { wreckageDust: true, piece: 0, wreckageCloud: true },
    { wreckageDust: true, piece: -1 }
];

//-------------------------------------------------------------------------------------------------

function flight ()
{
    const events = { sound: () => {}, cutoff: () => {}, snapshot: () => {} };
    const world  = createWorld ( 1, DIFFICULTIES.easy, events, seeded ( 731 ) );
    world.mode   = 'flight';
    Object.assign ( world.ship, { x: 80, y: 40, vy: 0 } );
    return world;
}

// Place a half-aged puff two metres down the axis of each nozzle. Disable
// gravity on the puff to isolate the impulse from the engine.

function addPuff ( world, jet, source )
{
    const puff = {
        kind: 'dust', x: jet.x + 2 * jet.dx, y: jet.y + 2 * jet.dy,
        vx: 0, vy: 0, gravity: 0, size: 2, life: 3, max: 6, ...source
    };
    world.particles.push ( puff );
    return puff;
}

//-------------------------------------------------------------------------------------------------

for ( const command of [ 'main', 'left', 'right' ] )
{
    test ( `The ${command} command moves existing impact dust but leaves engine spray and explosion dust alone`, () =>
    {
        const world   = flight();
        const actions = { main: false, left: false, right: false, [ command ]: true };
        const jets    = activeJets ( { ...world.ship, ...actions } );
        assert.equal ( jets.length, command === 'main' ? 1 : 2 );

        const groups = jets.map ( jet => ( {
            jet,
            impacts: IMPACT_SOURCES.map ( source => addPuff ( world, jet, source ) ),
            spray:   addPuff ( world, jet, { kind: 'plumeDust', size: .1 } ),
            blast:   addPuff ( world, jet, { color: '#ef8a4e' } )
        } ) );
        advanceWorld ( world, STEP, () => actions );

        for ( const { jet, impacts, spray, blast } of groups )
        {
            for ( const puff of impacts )
            {
                assert.ok ( world.particles.includes ( puff ) );
                assert.ok ( puff.vx * jet.dx + puff.vy * jet.dy > 0, JSON.stringify ( puff ) );
                assert.ok ( ( puff.x - jet.x ) * jet.dx + ( puff.y - jet.y ) * jet.dy > 2 );
                assert.deepEqual ( [ puff.life, puff.max, puff.size ], [ 3 - STEP, 6, 2 ] );
            }
            assert.deepEqual ( [ spray.vx, spray.vy, blast.vx, blast.vy ], [ 0, 0, 0, 0 ] );
        }
    } );
}

//-------------------------------------------------------------------------------------------------

test ( 'Impact dust expands faster in motion, keeps its progress at rest and reaches the same final radius', () =>
{
    const world   = flight();
    const [ jet ] = activeJets ( { ...world.ship, main: true } );
    const puffs   = IMPACT_SOURCES.map ( source => addPuff ( world, jet, source ) );
    const limits  = puffs.map ( puff => dustRadius ( puff, 0 ) );

    function growthOverTick ( speed )
    {
        const before = puffs.map ( puff => dustRadius ( puff ) );
        for ( const puff of puffs )
        {
            puff.vx          = speed;
            puff.settledDust = speed === 0;
        }
        updateParticles ( world, STEP );
        return puffs.map ( ( puff, i ) => dustRadius ( puff ) - before [ i ] );
    }

    const moving  = growthOverTick ( 6 );
    const resting = growthOverTick ( 0 );
    const resumed = growthOverTick ( 6 );
    for ( const [ i, increment ] of resting.entries() )
    {
        assert.ok ( increment >= 0 && Math.min ( moving [ i ], resumed [ i ] ) > increment + 1e-9,
            JSON.stringify ( IMPACT_SOURCES [ i ] ) );
    }
    const remainingTicks = Math.round ( puffs [ 0 ].life / STEP );
    for ( let i = 1; i < remainingTicks; i++ )
    {
        updateParticles ( world, STEP );
        assert.ok ( puffs.every ( ( puff, index ) => dustRadius ( puff ) <= limits [ index ] ) );
    }
    assert.deepEqual ( puffs.map ( puff => dustRadius ( puff ) ), limits );
} );

test ( 'Speed does not change the expansion of engine spray or initial explosion dust', () =>
{
    const world   = flight();
    const [ jet ] = activeJets ( { ...world.ship, main: true } );
    for ( const source of [ { kind: 'plumeDust', size: .1 }, { color: '#ef8a4e' } ] )
    {
        const still  = addPuff ( world, jet, source );
        const moving = addPuff ( world, jet, { ...source, vx: 6 } );
        updateParticles ( world, STEP );
        assert.equal ( moving.size, still.size );
        assert.equal ( dustRadius ( moving ), dustRadius ( still ) );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'A main engine sweep clears the Level 1 slate even with fresh jet dust in the recording', () =>
{
    function meanOpacity ( powered )
    {
        const world = flight();
        const floor = groundAt ( world.terrain, 48 );
        for ( let i = 0; i < 32; i++ )
        {
            world.particles.push (
            {
                kind: 'dust', rockGroundDust: true, peakOpacity: .04, settledDust: true,
                x: 44 + ( i + .5 ) / 4, y: floor - .01, vx: 0, vy: 0, gravity: .85,
                size: 1.5, life: 7.5, max: 9
            } );
        }

        // Fly the nozzle eight metres above the slate and allow half a second of drift.
        for ( let tick = 0; tick < 1.5 / STEP; tick++ )
        {
            const main = powered && tick < 1 / STEP;
            Object.assign ( world.ship, { x: 44 + 8 * tick * STEP, y: floor - 8 - MAIN_NOZZLE_Y, vx: 0, vy: 0, a: 0 } );
            advanceWorld ( world, STEP, () => ( { main } ) );
        }
        const puffs    = captureScene ( world ).particles.filter ( isRockDust );
        const original = puffs.filter ( puff => puff.rockGroundDust );
        assert.equal ( original.length, 32 );
        assert.equal ( puffs.filter ( puff => puff.jetDust ).length, powered ? 24 : 0 );
        assert.ok ( original.every ( puff => puff.size === 1.5 && puff.max === 9 && Math.abs ( puff.life - 6 ) < 1e-9 ) );

        // Measure the combined, opacity-limited cloud in the four metres above the swept strip.
        const layer  = new DustLayer ( 1 );
        const left   = screenX ( 44 );
        const top    = screenY ( floor - 4 );
        const width  = screenX ( 52 ) - left;
        const height = screenY ( floor ) - top;
        layer.begin ( { x: left, y: top, w: width, h: height } );
        for ( const puff of puffs )
        {
            layer.add ( puff, screenX ( puff.x ), screenY ( puff.y ), [ 128, 128, 128 ] );
        }
        let total = 0;
        for ( let y = top; y < top + height; y++ )
        {
            for ( let x = left; x < left + width; x++ )
            {
                const index = ( y - layer.top ) * layer.width + x - layer.left;
                total += rockDustOpacity ( layer.samples?.[ 4 * index + 3 ] ?? 0 );
            }
        }
        return total / ( width * height );
    }

    const coasting = meanOpacity ( false );
    const powered  = meanOpacity ( true );
    assert.ok ( coasting > .05 );
    assert.ok ( powered <= .85 * coasting, `Expected at least 15% clearing, got ${ coasting } to ${ powered }` );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Coasting gives no impulse and the final half tick scales the impulse on rocks and dust together', () =>
{
    function speeds ( fraction )
    {
        const world   = flight();
        const actions = { main: true, left: false, right: false };
        const [ jet ] = activeJets ( { ...world.ship, ...actions } );
        const puff    = addPuff ( world, jet, { rockGroundDust: true } );
        const rock    = spawnFallingRock ( world, { x: puff.x, y: puff.y, size: .25, vx: 0, vy: 0, angle: 0, spin: 0 } );
        if ( fraction )
        {
            world.ship.fuel = 1.9 * STEP * fraction;
            advanceWorld ( world, STEP, () => actions );
            assert.equal ( world.ship.fuel, 0 );
        }
        else
        {
            advanceWorld ( world, STEP );
        }
        return { dust: puff.vy, rock: rock.vy - GRAVITY * STEP };
    }

    assert.deepEqual ( speeds ( 0 ), { dust: 0, rock: 0 } );
    const full = speeds ( 1 );
    const half = speeds ( .5 );
    for ( const kind of [ 'dust', 'rock' ] )
    {
        // The nozzle moves slightly less during the shorter burn.

        assert.ok ( full [ kind ] > 0 );
        assert.ok ( Math.abs ( half [ kind ] / full [ kind ] - .5 ) < .001 );
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'The first reserve burst moves dust at all commanded nozzles after a shared cutout', () =>
{
    const world   = flight();
    const actions = { main: true, left: true, right: false };
    const jets    = activeJets ( { ...world.ship, ...actions } );
    const puffs   = jets.map ( jet => addPuff ( world, jet, { rockImpactDust: true } ) );
    world.ship.fuel = 0;

    for ( let tick = 0; tick < 40; tick++ )
    {
        advanceWorld ( world, STEP, () => actions );
        assert.equal ( world.ship.main, world.ship.left );
        if ( world.ship.main )
        {
            assert.ok ( tick > 0 );
            assert.ok ( puffs.every ( ( puff, i ) => puff.vx * jets [ i ].dx + puff.vy * jets [ i ].dy > 0 ) );
            return;
        }
        assert.ok ( puffs.every ( puff => puff.vx === 0 && puff.vy === 0 ) );
    }
    assert.fail ( 'Expected a reserve burst after at most 39 cutout ticks' );
} );
