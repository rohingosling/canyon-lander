//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Measure live 1080p frame intervals during a seeded hover and check session cleanup.
//-------------------------------------------------------------------------------------------------

import assert                             from 'node:assert/strict';
import { cpus, type, release }            from 'node:os';
import { build }                          from 'vite';
import { EFFECT_LIMIT, FLOOR_DUST_CELLS } from '../src/game/constants.js';

//-------------------------------------------------------------------------------------------------
// Build a probe in memory. Only this page receives the extra hooks. Keep the production frame
// loop, renderer, recording, audio and 120 Hz physics, driving the ship by tick instead of key.
//-------------------------------------------------------------------------------------------------

async function instrumentedBundle ()
{
    const probe =
    {
        name: 'flight-probe',
        transform ( source, id )
        {
            if ( id.endsWith ( '/src/main.js' ) )
            {
                return source + `
                    import { spawnFallingRock } from './simulation/rocks.js';
                    window.inspectFlight = () => ( { world, recorder, liveFrames, replay, audio: audioReady(), spawnFallingRock, seeded } );
                `;
            }
        },
        load ( id )
        {
            if ( id.endsWith ( '/src/input/controls.js' ) )
            {
                return `
                    import { readActions as manual } from './controls.js?manual';
                    export * from './controls.js?manual';
                    export const readActions = time => window.pilot?.() ?? manual ( time );
                `;
            }
        }
    };
    const { output } = await build ( { logLevel: 'error', build: { write: false }, plugins: [ probe ] } );
    const entries    = output.filter ( file => file.type === 'chunk' && file.isEntry );
    assert.equal ( entries.length, 1 );
    return entries [ 0 ].code;
}

//-------------------------------------------------------------------------------------------------
// On level one's left shelf, the main jet fires 54 of every 155 ticks (1.62 / 4.65). Initial
// descent speed balances the coast between burns. Both roll pairs fire without rotating the craft.

function prepareHover ( showerCount = 0 )
{
    document.getElementById ( 'action' ).addEventListener ( 'click', () =>
    {
        const { world, seeded, spawnFallingRock } = window.inspectFlight();
        // Keep the fixed burn schedule over the shelf while the loose rocks ricochet.
        world.random = seeded ( 812 );
        Object.assign ( world.ship, { x: 25.5, y: 31.5, vy: .68175 } );
        const random = seeded ( 731 );
        for ( let i = 0; i < ( showerCount || 16 ); i++ )
        {
            // The optional shower lands on the deck, clear of the pilot. Use
            // its own seed so the original hover keeps the same exhaust.

            const motion = showerCount ?
            {
                x: 69.15 + ( i % 32 ) * .70, y: 101.7 - Math.floor ( i / 32 ) * .70,
                vx: random() * 2 - 1, vy: 1.5 + random(), angle: random() * 6,
                spin: random() * 4 - 2, size: .27 + random() * .05
            } :
            {
                x: 22 + i * .45, y: 35, vx: 0, vy: 1, size: .2, angle: 0, spin: 1
            };
            spawnFallingRock ( world, { ...motion, color: world.terrain.palette [ 2 ] } );
        }
        let tick = 0;
        window.pilot = () => ( { main: tick++ % 155 < 54, left: true, right: true } );
    }, { once: true } );
}

//-------------------------------------------------------------------------------------------------

async function measureHover ( shower = false )
{
    const { world, recorder } = window.inspectFlight();
    const times               = [];
    const deadline            = performance.now() + 90000;
    let firstSample           = null;
    let peakRocks             = 0;
    let peakMoving            = 0;
    let peakEffects           = 0;
    do
    {
        const now = await new Promise ( requestAnimationFrame );
        if ( world.mode !== 'flight' || now > deadline || Math.abs ( world.ship.y - 31.5 ) > .25 )
        {
            throw new Error ( 'Stress flight interrupted or outside the hover envelope' );
        }
        if ( world.recordClock < ( shower ? .5 : 3 ) )
        {
            continue;
        }
        firstSample ??= world.recordClock;
        times.push ( now );
        const rocks = world.particles.filter ( particle => particle.kind === 'rock' );
        peakRocks   = Math.max ( peakRocks, rocks.length );
        peakMoving  = Math.max ( peakMoving, rocks.filter ( rock => !rock.resting ).length );
        peakEffects = Math.max ( peakEffects, world.particles.length - rocks.length );
    }
    while ( firstSample === null || world.recordClock < ( shower ? 4.5 : firstSample + 15 ) );

    delete window.pilot;
    const { frames } = recorder.finish ( world, {} );
    return {
        times, peakRocks, peakMoving, peakEffects, audio: window.inspectFlight().audio,
        recordedSeconds: frames.at ( -1 ).t - frames [ 0 ].t, snapshots: frames.length
    };
}

//-------------------------------------------------------------------------------------------------
// Count frames in complete, consecutive wall-clock seconds. Treat adjacent seconds below
// 55 FPS as a sustained drop, separately from individual slow frames.

function frameStatistics ( times )
{
    const duration  = times.at ( -1 ) - times [ 0 ];
    const intervals = times.slice ( 1 ).map ( ( time, i ) => time - times [ i ] ).sort ( ( a, b ) => a - b );
    const quantile  = fraction => intervals [ Math.ceil ( intervals.length * fraction ) - 1 ];
    const seconds   = Array ( Math.floor ( duration / 1000 ) ).fill ( 0 );
    let consecutive = 0;
    let longest     = 0;
    for ( const time of times.slice ( 1 ) )
    {
        const second = Math.ceil ( ( time - times [ 0 ] ) / 1000 ) - 1;
        if ( second < seconds.length )
        {
            seconds [ second ]++;
        }
    }
    for ( const count of seconds )
    {
        consecutive = count < 55 ? consecutive + 1 : 0;
        longest     = Math.max ( longest, consecutive );
    }
    return {
        frames: intervals.length, durationMs: duration, fps: intervals.length * 1000 / duration,
        p50Ms: quantile ( .5 ), p95Ms: quantile ( .95 ), p99Ms: quantile ( .99 ), maxMs: quantile ( 1 ),
        over25Ms: intervals.filter ( value => value > 25 ).length,
        worstSecondFPS: Math.min ( ...seconds ), longestBelow55Seconds: longest
    };
}

//-------------------------------------------------------------------------------------------------
// Headless Chromium can select a software renderer even on machines with dedicated graphics.

async function reportPlatform ( browser )
{
    console.log ( type(), release(), cpus() [ 0 ]?.model, browser.browserType().name(), browser.version() );
    if ( browser.browserType().name() !== 'chromium' )
    {
        return;
    }
    const session = await browser.newBrowserCDPSession();
    try
    {
        const { gpu } = await session.send ( 'SystemInfo.getInfo' );
        console.log ( 'Chromium graphics', {
            renderer: gpu.auxAttributes?.glRenderer, canvas: gpu.featureStatus?.[ '2d_canvas' ],
            compositing: gpu.featureStatus?.gpu_compositing
        } );
    }
    finally
    {
        await session.detach();
    }
}

//-------------------------------------------------------------------------------------------------

export async function checkPerformance ( browser, url )
{
    const body   = await instrumentedBundle();
    const page   = await browser.newPage ( { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 } );
    const errors = [];
    page.on ( 'pageerror', error => errors.push ( error.message ) );
    try
    {
        await page.route ( url + 'assets/*.js', route => route.fulfill ( { contentType: 'text/javascript', body } ) );
        await page.goto ( url );
        await reportPlatform ( browser );
        await page.evaluate ( prepareHover );
        await page.keyboard.press ( 'Enter' );
        const { times, ...load } = await page.evaluate ( measureHover );
        console.log ( '1080p hover', { ...frameStatistics ( times ), ...load } );
        assert.ok ( load.peakMoving >= 16 && load.peakEffects > 100 && load.peakEffects <= EFFECT_LIMIT + FLOOR_DUST_CELLS );
        assert.ok ( load.recordedSeconds > 17.9 && load.recordedSeconds < 18.2 );

        for ( let i = 0; i < 5; i++ )
        {
            await page.keyboard.down ( 'Space' );
            await page.waitForFunction ( () => window.inspectFlight().world.particles.length > 0 );
            await page.keyboard.press ( 'r' );
            await page.keyboard.up ( 'Space' );
            await page.locator ( '#confirm-restart' ).press ( 'Enter' );
            const clean = await page.evaluate ( () =>
            {
                const { world, recorder, liveFrames, replay } = window.inspectFlight();
                const { frames, events } = recorder.finish ( world, {} );
                return world.mode === 'flight' && !replay && !world.particles.length && !world.wreckage.length &&
                    world.nextRockId === 1 && !events.length && frames [ 0 ].t === 0 &&
                    [ ...frames, ...liveFrames ].every ( frame => !frame.particles.length && !frame.wreckage.length );
            } );
            assert.ok ( clean, `Session state survived restart ${ i + 1 }` );
        }
        console.log ( 'Five restart cleanup checks passed' );
        for ( const count of [ 256, 1024, 1536 ] )
        {
            await page.reload();
            await page.evaluate ( prepareHover, count );
            await page.keyboard.press ( 'Enter' );
            const { times, ...load } = await page.evaluate ( measureHover, true );
            console.log ( '1080p shower', count, { ...frameStatistics ( times ), ...load } );
            assert.ok ( load.peakRocks >= count && load.peakMoving >= count && load.peakEffects <= EFFECT_LIMIT + FLOOR_DUST_CELLS );
        }
        assert.deepEqual ( errors, [] );
    }
    finally
    {
        await page.close();
    }
}
