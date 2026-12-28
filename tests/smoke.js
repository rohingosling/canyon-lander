//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Exercise a production build under a repository subpath in desktop browsers.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, relative, sep } from 'node:path';
import { chromium, firefox, webkit } from 'playwright-core';
import { checkDesktopFlight, installFlightClock } from './flight.cjs';
import { checkInstrumentPixels, checkLayout, DENSITIES } from './layout.js';

const DIST       = join ( import.meta.dirname, '../dist' );
const BASE       = '/canyon-lander/';
const MIME_TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.txt': 'text/plain' };
const BROWSERS   = new Map ( [
    [ 'chrome',  [ chromium, 'chrome' ] ],
    [ 'edge',    [ chromium, 'msedge' ] ],
    [ 'firefox', [ firefox, 'moz-firefox' ] ],
    [ 'webkit',  [ webkit, undefined ] ]
] );

//-------------------------------------------------------------------------------------------------
// Match exact output names even on case-insensitive filesystems. Never open a request-supplied path.
//-------------------------------------------------------------------------------------------------

function productionFiles ()
{
    const files = new Map();
    for ( const entry of readdirSync ( DIST, { recursive: true, withFileTypes: true } ) )
    {
        if ( entry.isDirectory() )
        {
            continue;
        }
        const file = join ( entry.parentPath, entry.name );
        const path = relative ( DIST, file ).split ( sep ).join ( '/' );
        assert.ok ( entry.isFile(), `Unexpected artifact: ${ path }` );
        assert.match ( path, /^(index\.html|LICENSE\.txt|assets\/[^/]+\.(js|css))$/ );
        files.set ( BASE + path, { mimeType: MIME_TYPES [ extname ( path ) ], bytes: readFileSync ( file ) } );
    }
    assert.ok ( files.has ( BASE + 'index.html' ), 'Missing production entry point' );
    assert.ok ( files.has ( BASE + 'LICENSE.txt' ), 'Missing production licence' );
    assert.deepEqual ( files.get ( BASE + 'LICENSE.txt' ).bytes, readFileSync ( join ( import.meta.dirname, '../LICENSE' ) ) );
    files.set ( BASE, files.get ( BASE + 'index.html' ) );
    assert.match ( files.get ( BASE ).bytes.toString(), /d00121058, CC0 1\.0/ );
    return files;
}

//-------------------------------------------------------------------------------------------------
// Use real key events with the browser clock. Simulate losing and regaining window focus.
//-------------------------------------------------------------------------------------------------

async function checkControls ( page, url )
{
    await page.goto ( url );
    assert.equal ( await page.evaluate ( () => document.querySelector ( 'link[rel="license"]' )?.href ), url + 'LICENSE.txt' );
    await page.keyboard.press ( 'h' );
    assert.ok ( await page.locator ( '#help-dialog #close-help:focus' ).isVisible() );
    await page.keyboard.press ( 'Escape' );
    assert.ok ( await page.locator ( '#action:focus' ).isVisible() );
    await page.locator ( '#difficulty-hard' ).click();
    assert.equal ( await page.locator ( '#difficulty-hard' ).getAttribute ( 'aria-pressed' ), 'true' );
    await page.locator ( '#action' ).press ( 'Enter' );
    assert.ok ( await page.locator ( '#screen' ).isVisible() );
    assert.ok ( await page.locator ( '#screen:focus' ).isVisible() );

    // Releasing one binding must leave the other key for the same command engaged.

    const active = page.locator ( '#controls .active' );
    for ( const [ primary, alternate, command ] of [
        [ 'a',     'ArrowLeft',  'left'   ],
        [ 'd',     'ArrowRight', 'right'  ],
        [ 'w',     'Space',      'thrust' ],
        [ 'Space', 'ArrowUp',    'thrust' ]
    ] )
    {
        await page.keyboard.down ( primary );
        assert.equal ( await active.getAttribute ( 'id' ), command );
        await page.keyboard.down ( alternate );
        await page.keyboard.up ( primary );
        assert.equal ( await active.getAttribute ( 'id' ), command );
        await page.keyboard.up ( alternate );
        assert.equal ( await active.count(), 0 );
    }

    await page.keyboard.down ( 'ArrowUp' );
    await page.keyboard.down ( 'ArrowRight' );
    assert.equal ( await page.locator ( '#thrust.active, #right.active' ).count(), 2 );
    await page.keyboard.down ( 'ArrowLeft' );
    assert.equal ( await active.count(), 3 );
    await page.keyboard.up ( 'ArrowLeft' );
    await page.keyboard.up ( 'ArrowRight' );
    await page.keyboard.up ( 'ArrowUp' );
    await page.keyboard.down ( 'Space' );
    await page.keyboard.down ( 'a' );
    assert.equal ( await page.locator ( '#thrust.active, #left.active' ).count(), 2 );

    await page.evaluate ( () => window.dispatchEvent ( new Event ( 'blur' ) ) );
    assert.equal ( await page.locator ( '#controls .active' ).count(), 0 );
    await page.keyboard.up ( 'a' );
    await page.keyboard.up ( 'Space' );
    await page.evaluate ( () => window.dispatchEvent ( new Event ( 'focus' ) ) );
    assert.equal ( await page.locator ( '#action' ).textContent(), 'RESUME' );
    assert.ok ( await page.locator ( '#thrust' ).isDisabled() );
    const sync = page.locator ( '#av-sync' );
    assert.equal ( await sync.getAttribute ( 'aria-pressed' ), 'true' );
    await sync.press ( 'Enter' );
    assert.equal ( await sync.getAttribute ( 'aria-pressed' ), 'false' );
    await page.locator ( '#action' ).press ( 'Enter' );
    assert.ok ( await page.locator ( '#thrust' ).isEnabled() );
    assert.ok ( await page.locator ( '#overlay' ).isHidden() );

    // A pointer hold shares the flight action with the keyboard and keeps focus on the canvas.

    await page.locator ( '#thrust' ).hover();
    await page.mouse.down();
    await page.keyboard.press ( 'w' );
    assert.equal ( await active.getAttribute ( 'id' ), 'thrust' );
    await page.mouse.move ( 0, 0 );
    await page.mouse.up();
    assert.equal ( await active.count(), 0 );
    assert.ok ( await page.locator ( '#screen:focus' ).isVisible() );

    await page.keyboard.down ( 'w' );
    await page.locator ( '#screen' ).evaluate ( screen => screen.blur() );
    await page.keyboard.up ( 'w' );
    assert.equal ( await active.count(), 0 );
    assert.ok ( await page.locator ( '#action:focus' ).isVisible() );
    await sync.press ( 'Enter' );
    assert.equal ( await sync.getAttribute ( 'aria-pressed' ), 'true' );
    await page.keyboard.press ( 'Escape' );
    assert.ok ( await page.locator ( '#screen:focus' ).isVisible() );

    await page.evaluate ( () =>
    {
        Object.defineProperty ( document, 'hidden', { configurable: true, value: true } );
        document.dispatchEvent ( new Event ( 'visibilitychange' ) );
        delete document.hidden;
        document.dispatchEvent ( new Event ( 'visibilitychange' ) );
    } );
    assert.ok ( await page.locator ( '#action:focus' ).isVisible() );
    await page.keyboard.press ( 'p' );
    assert.ok ( await page.locator ( '#screen:focus' ).isVisible() );
}

//-------------------------------------------------------------------------------------------------

// Send exactly the same twelve 2 ms taps through the production keyboard adapter. A held-state
// poll at render time would miss most or all of them. Each should power exactly one 120 Hz tick.

async function checkShortPulses ( page, url )
{
    await page.addInitScript ( () =>
    {
        let now       = 0;
        let callbacks = [];
        performance.now              = () => now;
        window.requestAnimationFrame = callback => callbacks.push ( callback );
        window.flyPulses = rate =>
        {
            const screen = document.getElementById ( 'screen' );
            const changes = [];
            for ( let time = 11; time < 600; time += 50 )
            {
                changes.push ( [ time, 'keydown' ], [ time + 2, 'keyup' ] );
            }
            for ( let frame = 1; frame <= rate; frame++ )
            {
                const end = frame * 1000 / rate;
                while ( changes.length && changes [ 0 ] [ 0 ] <= end )
                {
                    const [ time, type ] = changes.shift();
                    now = time;
                    screen.dispatchEvent ( new KeyboardEvent ( type, { code: 'Space', bubbles: true } ) );
                }
                now = end;
                const pending = callbacks;
                callbacks = [];
                for ( const callback of pending )
                {
                    callback ( now );
                }
            }
        };
    } );
    for ( const rate of [ 30, 60, 144 ] )
    {
        await page.goto ( url );
        await page.locator ( '#sound' ).click();
        await page.locator ( '#action' ).press ( 'Enter' );
        await page.evaluate ( rate => flyPulses ( rate ), rate );
        assert.equal ( await page.locator ( '#speed' ).textContent(), '+4.2 m/s' );
        const fuel = Number ( await page.locator ( '#fuel' ).getAttribute ( 'value' ) );
        assert.ok ( Math.abs ( fuel * 60 - 59.81 ) < .0001, `Unexpected burn at ${ rate } Hz` );
        await checkFuelBlocks ( page, 9 );
    }
}

//-------------------------------------------------------------------------------------------------

async function checkShortcuts ( page, url )
{
    const repeat = async key =>
    {
        await page.keyboard.down ( key );
        await page.keyboard.down ( key );
        await page.keyboard.up ( key );
    };
    await page.goto ( url );
    await page.keyboard.press ( 'Enter' );
    await page.keyboard.press ( 'f' );
    await page.waitForFunction ( () => document.fullscreenElement === document.getElementById ( 'game' ) );
    await page.locator ( '#fullscreen' ).click();
    await page.waitForFunction ( () => !document.fullscreenElement );
    assert.ok ( await page.locator ( '#screen:focus' ).isVisible() );
    await page.evaluate ( () =>
    {
        window.requests = 0;
        document.getElementById ( 'game' ).requestFullscreen = async () =>
        {
            window.requests++;
            throw new Error ( 'Simulated fullscreen denial' );
        };
    } );
    await repeat ( 'f' );
    assert.equal ( await page.evaluate ( () => window.requests ), 1 );
    await page.evaluate ( () => document.dispatchEvent ( new Event ( 'fullscreenchange' ) ) );
    assert.ok ( await page.locator ( '#fullscreen-status' ).isVisible() );
    assert.ok ( await page.locator ( '#screen:focus' ).isVisible() );

    await page.keyboard.down ( 'Space' );
    await page.waitForFunction ( () => document.getElementById ( 'fuel' ).textContent !== '100%' );
    await page.keyboard.press ( 'h' );
    await page.keyboard.up ( 'Space' );
    assert.ok ( await page.locator ( '#help-dialog #close-help:focus' ).isVisible() );
    await page.keyboard.press ( 'Escape' );
    assert.ok ( await page.locator ( '#overlay' ).isVisible() );
    await repeat ( 'p' );
    assert.ok ( await page.locator ( '#screen:focus' ).isVisible() );
    assert.equal ( await page.locator ( '#controls .active' ).count(), 0 );

    await repeat ( 'r' );
    assert.ok ( await page.locator ( '#restart-dialog #cancel-restart:focus' ).isVisible() );
    await page.keyboard.press ( 'Escape' );
    assert.ok ( await page.locator ( '#screen:focus' ).isVisible() );
    assert.notEqual ( await page.locator ( '#fuel' ).textContent(), '100%' );
    await page.keyboard.press ( 'r' );
    await page.evaluate ( () => window.dispatchEvent ( new Event ( 'blur' ) ) );
    await page.keyboard.press ( 'Escape' );
    assert.ok ( await page.locator ( '#action:focus' ).isVisible() );
    await page.keyboard.press ( 'p' );
    await repeat ( 'Escape' );
    assert.ok ( await page.locator ( '#action:focus' ).isVisible() );
    await page.locator ( '#restart' ).press ( 'Enter' );
    await page.keyboard.press ( 'Tab' );
    assert.ok ( await page.locator ( '#confirm-restart:focus' ).isVisible() );
    await page.keyboard.press ( 'Enter' );
    assert.ok ( await page.locator ( '#screen:focus' ).isVisible() );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '100%' );
    assert.equal ( await page.locator ( '#level' ).textContent(), 'LEVEL 01' );
}

//-------------------------------------------------------------------------------------------------
// Sample the centre of each level 1 lens and the halo one metre farther out.
// The roof strobe is disabled throughout this check.

async function checkPadBeacons ( page )
{
    const sample = frames => page.evaluate ( count =>
    {
        advanceFlight ( count );
        const canvas  = document.getElementById ( 'screen' );
        const context = canvas.getContext ( '2d' );
        const y       = Math.floor ( canvas.height * 111.09 / 120 );
        return [ -1, 1 ].map ( side =>
        {
            const pixel = offset =>
            {
                const x = Math.floor ( canvas.width * ( 80 + side * offset ) / 160 );
                return Array.from ( context.getImageData ( x, y, 1, 1 ).data ).slice ( 0, 3 );
            };
            const [ red, green, blue ] = pixel ( 8.38 );
            return { core: pixel ( 7.38 ), halo: red - Math.max ( green, blue ) };
        } );
    }, frames );

    const first  = await sample ( 180 );
    const dim    = await sample ( 30 );
    const second = await sample ( 30 );
    assert.ok ( dim.every ( ( { core: [ red, green, blue ] } ) => red > 2 * Math.max ( green, blue ) ),
        'Both lenses should return to red between flashes' );
    for ( const peak of [ first, second ] )
    {
        assert.ok ( peak.every ( ( { core, halo }, i ) => Math.min ( ...core ) > 235 && halo > dim [ i ].halo + 25 ),
            'Both beacons should flash white with red halos at three and four seconds' );
    }

    // Firefox on Windows reads the native motion preference at launch. Exercise
    // the live preference switch in Chromium, where it applies between ticks.

    if ( page.context().browser().browserType() === chromium )
    {
        await page.emulateMedia ( { reducedMotion: 'reduce' } );
        const steady = await sample ( 30 );
        assert.deepEqual ( steady, second, 'Reduced motion should hold both lights at peak brightness' );
        assert.deepEqual ( await sample ( 90 ), steady, 'Reduced motion should keep the halos steady' );
        await page.emulateMedia ( { reducedMotion: 'no-preference' } );
    }
    else
    {
        await page.evaluate ( () => advanceFlight ( 120 ) );
    }
}

//-------------------------------------------------------------------------------------------------
// The unpowered lander enters the pad's light range just before the eight-second flash.
// Change the setting on that frozen frame and verify that it redraws without resuming.

async function checkStrobe ( page, url )
{
    await page.emulateMedia ( { reducedMotion: 'no-preference' } );
    await page.addInitScript ( installFlightClock, { desktop: true, initialSeed: 2 } );
    await page.goto ( url );
    const strobe = page.locator ( '#strobe' );

    // In this seeded descent the lens is 78.4 m from the left and 88.4 m from the top.
    // Sample the red channel around it, allowing for small differences in antialiasing.

    const brightness = () => page.locator ( '#screen' ).evaluate ( canvas =>
    {
        const x      = Math.round ( canvas.width * 78.4 / 160 );
        const y      = Math.round ( canvas.height * 88.4 / 120 );
        const pixels = canvas.getContext ( '2d' ).getImageData ( x - 3, y - 3, 7, 7 ).data;
        return pixels.reduce ( ( sum, value, i ) => sum + ( i % 4 === 0 ? value : 0 ), 0 ) / 49;
    } );
    assert.equal ( await strobe.getAttribute ( 'aria-pressed' ), 'true' );
    await strobe.click();
    await page.locator ( '#sound' ).click();
    await page.locator ( '#action' ).press ( 'Enter' );
    await checkPadBeacons ( page );
    await page.evaluate ( () => advanceFlight ( 120 ) );
    await page.keyboard.press ( 'p' );
    assert.equal ( await strobe.getAttribute ( 'aria-pressed' ), 'false' );
    const unlit = await brightness();
    await strobe.press ( 'Space' );
    assert.equal ( await strobe.getAttribute ( 'aria-pressed' ), 'true' );
    assert.ok ( await brightness() > unlit + 50, 'The landing light should appear immediately' );
    await strobe.press ( 'Enter' );
    assert.ok ( Math.abs ( await brightness() - unlit ) < 2, 'Turning off the light should restore the same unlit frame' );
    assert.equal ( await page.locator ( '#status' ).textContent(), 'PAUSED' );
    assert.equal ( await page.locator ( '#sound' ).getAttribute ( 'aria-pressed' ), 'false' );
    assert.equal ( await page.locator ( '#av-sync' ).getAttribute ( 'aria-pressed' ), 'true' );
}

//-------------------------------------------------------------------------------------------------
// Sample a square inside each rim on the same paused frame with the HUD on and off.
// Bare black faces retain 50% of each rock colour. The brightest white markings
// take all three channels 60% of the remaining distance to 255.

function sampleDialCentres ( canvas, dials )
{
    const context = canvas.getContext ( '2d' );
    return dials.map ( ( { x, y, radius } ) =>
        context.getImageData ( x - radius / 2, y - radius / 2, radius, radius ).data );
}

function measureDialLayers ( { visible, hidden } )
{
    const backgroundFraction = .5;
    return visible.map ( ( pixels, index ) =>
    {
        const rock = hidden [ index ];
        let bare   = 0;
        let ground = 0;
        let peak   = 0;
        for ( let i = 0; i < pixels.length; i += 4 )
        {
            const red   = backgroundFraction * rock [ i ];
            const green = backgroundFraction * rock [ i + 1 ];
            const blue  = backgroundFraction * rock [ i + 2 ];
            if ( Math.abs ( pixels [ i ]     - red )   <= 2 &&
                 Math.abs ( pixels [ i + 1 ] - green ) <= 2 &&
                 Math.abs ( pixels [ i + 2 ] - blue )  <= 2 )
            {
                bare++;
            }
            const white = Math.min ( ( pixels [ i ]     - red )   / ( 255 - red ),
                                     ( pixels [ i + 1 ] - green ) / ( 255 - green ),
                                     ( pixels [ i + 2 ] - blue )  / ( 255 - blue ) );
            if ( i >= pixels.length / 2 && Math.abs ( white - .2 ) < .02 )
            {
                ground++;
            }
            peak = Math.max ( peak, white );
        }
        return { bareFraction: bare * 4 / pixels.length, groundFraction: ground * 4 / pixels.length, peak };
    } );
}

//-------------------------------------------------------------------------------------------------
// Seed 2 starts 1.60 m left of the goal and coasts straight down. The VOR
// shows the pad five pixels right of centre or the lander five pixels left.

async function checkVORBar ( page, flipped )
{
    const positions = await page.locator ( '#screen' ).evaluate ( canvas =>
    {
        const context = canvas.getContext ( '2d' );
        return [ 791, 796, 801 ].map ( x =>
        {
            const pixels = context.getImageData ( x - 1, 363, 2, 8 ).data;
            return pixels.every ( value => value > 135 );
        } );
    } );
    assert.deepEqual ( positions, [ flipped, false, !flipped ], flipped ? 'Lander left of pad' : 'Pad right of lander' );
}

//-------------------------------------------------------------------------------------------------
// Toggle the analog instruments on frozen frames. The numeric readings
// stay visible, and the setting follows the session into replay and retry.

async function checkFlightInstruments ( page, url )
{
    await page.addInitScript ( installFlightClock, { desktop: true, initialSeed: 2 } );
    await page.goto ( url );
    const toggle   = page.locator ( '#hud-toggle' );
    const flip     = page.locator ( '#flip-instruments' );
    const status   = page.locator ( '#status' );
    const readings = page.locator ( '#hud .number:visible' );
    assert.deepEqual ( await page.locator ( '.settings button' ).allTextContents(),
        [ 'Sound', 'A/V sync', 'HUD', 'Flip Instruments', 'Strobe' ] );
    assert.equal ( await toggle.getAttribute ( 'aria-pressed' ), 'true' );
    assert.equal ( await flip.getAttribute ( 'aria-pressed' ), 'false' );
    await page.locator ( '#sound' ).press ( 'Enter' );
    await page.locator ( '#action' ).press ( 'Enter' );
    await page.evaluate ( () => advanceFlight ( 60 ) );
    await checkInstrumentPixels ( page, true, 'Flight' );
    await checkVORBar ( page, false );
    await page.keyboard.press ( 'p' );
    const dials  = await checkInstrumentPixels ( page, true, 'Paused flight' );
    const frozen = await readings.allTextContents();
    assert.equal ( frozen.length, 5 );
    await flip.press ( 'Space' );
    assert.equal ( await flip.getAttribute ( 'aria-pressed' ), 'true' );
    await checkVORBar ( page, true );
    assert.deepEqual ( await readings.allTextContents(), frozen );

    const screen  = page.locator ( '#screen' );
    const visible = await screen.evaluateHandle ( sampleDialCentres, dials );
    await toggle.press ( 'Space' );
    assert.equal ( await toggle.getAttribute ( 'aria-pressed' ), 'false' );
    assert.equal ( await status.textContent(), 'PAUSED' );
    assert.deepEqual ( await readings.allTextContents(), frozen );
    await checkInstrumentPixels ( page, false, 'Paused flight' );
    const hidden = await screen.evaluateHandle ( sampleDialCentres, dials );
    const layers = await page.evaluate ( measureDialLayers, { visible, hidden } );
    await visible.dispose();
    await hidden.dispose();
    assert.ok ( layers.every ( layer => layer.bareFraction > .1 && Math.abs ( layer.peak - .6 ) < .02 ),
        'Unexpected dial face or marking opacity ' + JSON.stringify ( layers ) );
    assert.ok ( layers [ 2 ].groundFraction > .1, 'Expected 20% white ground below the level horizon' );
    await page.keyboard.press ( 'Escape' );
    await checkInstrumentPixels ( page, false, 'Resumed flight' );

    // Coast into the pad and skip the aftermath to start the recorded flight.

    await page.evaluate ( () => advanceFlight ( 540 ) );
    await page.keyboard.press ( 'Enter' );
    await page.evaluate ( () => advanceFlight ( 30 ) );
    assert.equal ( await status.textContent(), 'REPLAY' );
    await checkInstrumentPixels ( page, false, 'Replay' );
    await page.keyboard.press ( 'Space' );
    await toggle.press ( 'Enter' );
    assert.equal ( await toggle.getAttribute ( 'aria-pressed' ), 'true' );
    assert.equal ( await status.textContent(), 'PAUSED' );

    // This flight used no thrust. Seek past the explosion and back to
    // launch to check the recorded fuel on both instruments.

    const timeline = page.locator ( '#progress' );
    await timeline.press ( 'End' );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '0%' );
    await checkFuelNeedle ( page, 0 );
    await timeline.press ( 'Home' );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '100%' );
    await checkFuelNeedle ( page, 100 );
    await checkVORBar ( page, true );
    await flip.press ( 'Enter' );
    await checkVORBar ( page, false );
    await flip.press ( 'Space' );
    assert.equal ( await status.textContent(), 'PAUSED' );
    await page.keyboard.press ( 'Escape' );
    await page.evaluate ( () => advanceFlight ( 60 ) );
    await checkInstrumentPixels ( page, true, 'Resumed replay' );
    await page.keyboard.press ( 'Enter' );
    await toggle.press ( 'Space' );
    await page.locator ( '#action' ).press ( 'Enter' );
    assert.equal ( await status.textContent(), 'IN FLIGHT' );
    await checkInstrumentPixels ( page, false, 'Retry' );
    assert.equal ( await flip.getAttribute ( 'aria-pressed' ), 'true' );
    await page.reload();
    assert.equal ( await toggle.getAttribute ( 'aria-pressed' ), 'true' );
    assert.equal ( await flip.getAttribute ( 'aria-pressed' ), 'false' );

    // During this leftward climb the strip reads 86.0 m and -58.9°. The damped
    // altimeter and horizon pass 85.4 m and about -48° on the 853×640 canvas.

    await page.locator ( '#sound' ).press ( 'Enter' );
    await page.locator ( '#action' ).press ( 'Enter' );
    await page.evaluate ( () => advanceFlight ( 75 ) );
    await page.keyboard.down ( 'Space' );
    await page.evaluate ( () => advanceFlight ( 110 ) );
    await page.keyboard.down ( 'a' );
    await page.evaluate ( () => advanceFlight ( 80 ) );
    await page.keyboard.up ( 'a' );
    await page.keyboard.up ( 'Space' );
    assert.deepEqual ( await page.locator ( '#altitude, #velocity, #drift, #tilt' ).allTextContents(),
        [ '86.0', '-3.9', '-2.0', '-58.9°' ] );
    await page.keyboard.press ( 'p' );
    const pointers = () => screen.evaluate ( canvas =>
    {
        const context = canvas.getContext ( '2d' );
        function marked ( x, y )
        {
            const pixels = context.getImageData ( x - 2, y - 2, 5, 5 ).data;
            return pixels.some ( ( value, i ) => i % 4 === 0 && Math.min ( value, pixels [ i + 1 ], pixels [ i + 2 ] ) > 100 );
        }
        // Probe inside the bank triangle on either side of the centre at (57, 583).
        // A smaller sample here keeps the horizon and outer ring clear.

        const bank = [ 32, 82 ].map ( x =>
        {
            const pixels = context.getImageData ( x - 1, 560, 3, 3 ).data;
            return pixels.some ( ( value, i ) => i % 4 === 0 && value > 135 );
        } );
        return {
            driftLeft: marked ( 48, 460 ),
            bank,
            tens:      marked ( 785, 471 ),
            metres:    marked ( 790, 503 ),
            climbing:  marked ( 777, 573 )
        };
    } );
    const unchanged = { driftLeft: true, tens: true, metres: true, climbing: true };
    assert.deepEqual ( await pointers(), { ...unchanged, bank: [ false, true ] } );
    await flip.press ( 'Enter' );
    assert.deepEqual ( await pointers(), { ...unchanged, bank: [ true, false ] } );
}

//-------------------------------------------------------------------------------------------------
// Check the rendered colours, including the hue of blocks that are dimmed.

async function checkFuelBlocks ( page, litBlocks )
{
    const colors = await page.locator ( '#fuelbar > span' ).evaluateAll ( blocks =>
        blocks.map ( block => getComputedStyle ( block ).backgroundColor ) );
    assert.equal ( colors.length, 10 );
    for ( const [ index, color ] of colors.entries() )
    {
        const [ red, green, blue, opacity = 1 ] = color.match ( /[\d.]+/g ).map ( Number );
        assert.ok ( index < 2 ? red > Math.max ( green, blue ) : green > Math.max ( red, blue ), color );
        assert.ok ( index < litBlocks ? opacity === 1 : opacity > 0 && opacity < .5, `Block ${ index + 1 } is ${ color }` );
    }
}

//-------------------------------------------------------------------------------------------------
// Probe the three needle positions inside the fuel scale, clear of the
// central pivot, labels and tick marks. Exactly one should be illuminated.

async function checkFuelNeedle ( page, percent )
{
    const [ gauge ] = await checkInstrumentPixels ( page, true, percent + '% fuel' );
    const marks     = await page.locator ( '#screen' ).evaluate ( ( canvas, gauge ) =>
    {
        const context = canvas.getContext ( '2d' );
        return [ -120, 0, 120 ].map ( degrees =>
        {
            const angle  = degrees * Math.PI / 180;
            const x      = Math.round ( gauge.x + gauge.radius * .35 * Math.sin ( angle ) );
            const y      = Math.round ( gauge.y - gauge.radius * .35 * Math.cos ( angle ) );
            const pixels = context.getImageData ( x - 2, y - 2, 5, 5 ).data;
            return pixels.some ( ( value, i ) => i % 4 === 0 && Math.min ( value, pixels [ i + 1 ], pixels [ i + 2 ] ) > 100 );
        } );
    }, gauge );
    assert.deepEqual ( marks, [ percent === 0, percent === 50, percent === 100 ], percent + '% fuel needle' );
}

//-------------------------------------------------------------------------------------------------
// A Hard flight with opposing roll keys burns the tank without rotating. Brake high enough
// to coast for another second with all commands still held. A storage exception must not
// prevent this flight, its replay, or a fresh attempt.
//-------------------------------------------------------------------------------------------------

async function checkEmptyTank ( page, url )
{
    await page.addInitScript ( () =>
    {
        Object.defineProperty ( window, 'localStorage',
        {
            get ()
            {
                throw new DOMException ( 'Storage disabled', 'SecurityError' );
            }
        } );
    } );
    await page.addInitScript ( installFlightClock, { desktop: true, initialSeed: 2 } );
    await page.goto ( url );
    assert.equal ( await page.evaluate ( () =>
    {
        try
        {
            return window.localStorage === undefined;
        }
        catch ( error )
        {
            return error.name === 'SecurityError';
        }
    } ), true, 'Expected unavailable storage' );
    await page.locator ( '#sound' ).press ( 'Enter' );
    await page.locator ( '#difficulty-hard' ).press ( 'Enter' );
    await page.locator ( '#action' ).press ( 'Enter' );
    await checkFuelBlocks ( page, 10 );
    await checkFuelNeedle ( page, 100 );
    await page.keyboard.down ( 'a' );
    await page.keyboard.down ( 'd' );
    await page.evaluate ( () => advanceFlight ( 330 ) );
    await page.keyboard.down ( 'Space' );
    await page.evaluate ( () => advanceFlight ( 150 ) );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '55%' );
    await checkFuelBlocks ( page, 5 );
    await page.evaluate ( () => advanceFlight ( 27 ) );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '50%' );
    await checkFuelNeedle ( page, 50 );

    // Sample both halves of the warning cycle and the last fraction of a percent.

    await page.evaluate ( () => advanceFlight ( 203 ) );
    assert.equal ( await page.locator ( '#fuel-label' ).textContent(), 'Low fuel' );
    await checkFuelBlocks ( page, 0 );
    await page.evaluate ( () => advanceFlight ( 30 ) );
    await checkFuelBlocks ( page, 1 );
    await page.evaluate ( () => advanceFlight ( 12 ) );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '<1%' );
    await page.evaluate ( () => advanceFlight ( 8 ) );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '0%' );
    assert.equal ( await page.locator ( '#fuel-label' ).textContent(), 'Empty' );
    await checkFuelBlocks ( page, 0 );
    await checkFuelNeedle ( page, 0 );
    const speed = async () => Number ( await page.locator ( '#velocity' ).textContent() );
    const empty = await speed();
    await page.evaluate ( () => advanceFlight ( 60 ) );
    assert.ok ( Math.abs ( await speed() - empty - 1.62 ) < .11, 'Expected one second of free fall' );
    assert.equal ( await page.locator ( '#status' ).textContent(), 'IN FLIGHT' );
    for ( const key of [ 'Space', 'a', 'd' ] )
    {
        await page.keyboard.up ( key );
    }
    const trace = await page.evaluate ( () => advanceFlight ( 3600, true ) );
    assert.equal ( trace.action, 'RETRY LEVEL' );
    assert.equal ( trace.fuel, '0%' );
    await page.keyboard.press ( 'Enter' );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '100%' );
    await checkFuelBlocks ( page, 10 );
    assert.equal ( await page.locator ( '#controls .active' ).count(), 0 );
}

//-------------------------------------------------------------------------------------------------

const files  = productionFiles();
const server = createServer ( ( request, response ) =>
{
    const file = files.get ( request.url );
    if ( file )
    {
        response.writeHead ( 200, { 'Content-Type': file.mimeType + '; charset=utf-8' } ).end ( file.bytes );
    }
    else
    {
        response.writeHead ( request.url === '/favicon.ico' ? 204 : 404 ).end();
    }
} );

async function checkBrowser ( browser, url )
{
    const scenarios = [
        [ 'Landing and next level',     1366,  768, checkDesktopFlight, 'landing' ],
        [ 'Off-pad landing',            1366,  768, checkDesktopFlight, 'miss' ],
        [ 'Crash and retry',            2560, 1440, checkDesktopFlight, 'crash' ],
        [ 'Held input and focus',       1920, 1080, checkControls ],
        [ 'Short keyboard pulses',      1366,  768, checkShortPulses ],
        [ 'Shortcuts and restart',      1366,  768, checkShortcuts ],
        [ 'Pad beacons and strobe',     1366,  768, checkStrobe ],
        [ 'Analog flight instruments',  1366,  768, checkFlightInstruments ],
        [ 'Empty tank without storage', 1024,  768, checkEmptyTank ]
    ];
    for ( const density of browser.browserType() === chromium ? [ undefined ] : DENSITIES )
    {
        scenarios.push ( [ 'Viewports and zoom', 1366, 768, checkLayout, density ] );
    }
    if ( process.argv.includes ( '--media' ) )
    {
        const { checkDesktopExport } = await import ( './media.js' );
        scenarios.push ( [ 'MP4 and Sound toggle', 1366,  768, checkDesktopExport, true ] );
        scenarios.push ( [ 'MP4 and API denial',   2560, 1440, checkDesktopExport, false ] );
    }
    for ( const [ name, width, height, check, ...options ] of scenarios )
    {
        console.log ( name, width, height );
        const deviceScaleFactor = check === checkLayout ? options [ 0 ] : 1;
        const page              = await browser.newPage ( { viewport: { width, height }, deviceScaleFactor } );
        const errors            = [];
        page.on ( 'pageerror', error => errors.push ( error.message ) );
        page.on ( 'requestfailed', request => errors.push ( request.url() ) );
        page.on ( 'console', message =>
        {
            if ( message.type() === 'error' )
            {
                errors.push ( message.text() );
            }
        } );
        await page.route ( '**/*', route =>
        {
            const address = route.request().url();
            if ( address.startsWith ( url ) && files.has ( new URL ( address ).pathname ) )
            {
                return route.continue();
            }
            errors.push ( address );
            return route.abort();
        } );
        try
        {
            await check ( page, url, ...options );
        }
        catch ( error )
        {
            if ( errors.length )
            {
                console.error ( errors );
            }
            throw error;
        }
        finally
        {
            await page.close();
        }
        assert.deepEqual ( errors, [] );
    }
    if ( process.argv.includes ( '--performance' ) )
    {
        const { checkPerformance } = await import ( './performance.js' );
        await checkPerformance ( browser, url );
    }
}

//-------------------------------------------------------------------------------------------------

const selected = process.argv.find ( argument => argument.startsWith ( '--browser=' ) )?.slice ( 10 ) ?? 'chrome';
const matrix   = process.argv.includes ( '--matrix' ) ? BROWSERS.keys() : [ selected ];
try
{
    server.listen ( 0, '127.0.0.1' );
    await once ( server, 'listening' );
    const url = `http://127.0.0.1:${ server.address().port }${ BASE }`;
    for ( const name of matrix )
    {
        assert.ok ( BROWSERS.has ( name ), 'Unknown browser: ' + name );
        const [ type, channel ] = BROWSERS.get ( name );
        const browser           = await type.launch ( { channel } );
        try
        {
            console.log ( name, browser.version(), url );
            await checkBrowser ( browser, url );
        }
        finally
        {
            await browser.close();
        }
    }
    console.log ( 'Desktop smoke passed' );
}
finally
{
    server.close();
}
