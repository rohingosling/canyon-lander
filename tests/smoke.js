//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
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
import { PROGRESS_KEY } from '../src/levels/progress.js';
import { checkDesktopFlight, installFlightClock, openLevelPicker } from './flight.cjs';
import { checkInstrumentPixels, checkLayout, DENSITIES, readAnnunciators } from './layout.js';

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
    assert.match ( files.get ( BASE ).bytes.toString(), /Kodack, CC0 1\.0/ );
    assert.match ( files.get ( BASE ).bytes.toString(), /SamsterBirdies, CC0 1\.0/ );
    return files;
}

//-------------------------------------------------------------------------------------------------
async function moveFocus ( page, key, id )
{
    await page.keyboard.press ( key );
    assert.equal ( await page.evaluate ( () => document.activeElement.id ), id, key + ' should focus ' + id );
}

//-------------------------------------------------------------------------------------------------
// Navigate without activating anything until the player presses Enter or Space.

async function checkMenuNavigation ( page, url )
{
    await page.goto ( url );
    await moveFocus ( page, 'ArrowUp', 'difficulty-easy' );
    await moveFocus ( page, 'ArrowRight', 'difficulty-medium' );
    assert.equal ( await page.locator ( '#difficulty-easy' ).getAttribute ( 'aria-pressed' ), 'true' );
    await page.keyboard.press ( 'Space' );
    await moveFocus ( page, 'ArrowDown', 'action' );
    await moveFocus ( page, 'ArrowUp', 'difficulty-medium' );
    await moveFocus ( page, 'ArrowUp', 'help' );
    await moveFocus ( page, 'ArrowRight', 'fullscreen' );
    await moveFocus ( page, 'ArrowLeft', 'help' );
    await moveFocus ( page, 'Enter', 'close-help' );
    await moveFocus ( page, 'ArrowDown', 'close-help' );
    await moveFocus ( page, 'Escape', 'help' );
    await moveFocus ( page, 'ArrowDown', 'difficulty-medium' );
    await moveFocus ( page, 'ArrowDown', 'action' );
    await moveFocus ( page, 'ArrowDown', 'play-level' );
    await page.keyboard.press ( 'Enter' );
    await page.keyboard.press ( 'ArrowRight' );
    assert.ok ( await page.locator ( '#level-grid button[data-level="1"]:focus' ).isVisible() );
    await moveFocus ( page, 'ArrowDown', 'back-to-menu' );
    await page.keyboard.press ( 'ArrowUp' );
    assert.ok ( await page.locator ( '#level-grid button[data-level="1"]:focus' ).isVisible() );
    await moveFocus ( page, 'ArrowDown', 'back-to-menu' );
    await moveFocus ( page, 'Enter', 'play-level' );
    await moveFocus ( page, 'ArrowDown', 'sound' );
    await moveFocus ( page, 'ArrowRight', 'av-sync' );
    await moveFocus ( page, 'ArrowRight', 'hud-toggle' );
    await moveFocus ( page, 'ArrowRight', 'flip-instruments' );
    await moveFocus ( page, 'ArrowRight', 'strobe' );
    await moveFocus ( page, 'ArrowDown', 'strobe' );
    await moveFocus ( page, 'ArrowUp', 'play-level' );
    await moveFocus ( page, 'ArrowUp', 'action' );
    await moveFocus ( page, 'Enter', 'screen' );
    await page.keyboard.down ( 'ArrowRight' );
    await moveFocus ( page, 'p', 'action' );
    await page.keyboard.down ( 'ArrowRight' );
    await page.keyboard.up ( 'ArrowRight' );
    assert.ok ( await page.locator ( '#action:focus' ).isVisible() );
    await moveFocus ( page, 'ArrowDown', 'restart' );
    await moveFocus ( page, 'Enter', 'cancel-restart' );
    await moveFocus ( page, 'ArrowRight', 'confirm-restart' );
    await moveFocus ( page, 'ArrowDown', 'confirm-restart' );
    await moveFocus ( page, 'ArrowLeft', 'cancel-restart' );
    await moveFocus ( page, 'Enter', 'restart' );
    await moveFocus ( page, 'ArrowDown', 'sound' );
    await moveFocus ( page, 'ArrowDown', 'save-screenshot' );
    await moveFocus ( page, 'ArrowDown', 'menu' );
    await moveFocus ( page, 'Enter', 'action' );

    // Compact windows hide Full screen. A click outside the buttons can clear focus.
    await page.setViewportSize ( { width: 390, height: 740 } );
    await page.locator ( '#action' ).evaluate ( button => button.blur() );
    await moveFocus ( page, 'ArrowUp', 'action' );
    await moveFocus ( page, 'ArrowUp', 'difficulty-medium' );
    await moveFocus ( page, 'ArrowUp', 'help' );
    await moveFocus ( page, 'ArrowRight', 'help' );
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
        assert.ok ( Math.abs ( fuel * 50 - 49.81 ) < .0001, `Unexpected burn at ${ rate } Hz` );
        await checkGaugeBlocks ( page, 'fuel', 9 );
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
// The seeded descent crosses the 15 m boundary between the eight- and nine-second
// flashes. Toggle the light on each paused frame to isolate it from the pad beacons.

async function checkStrobe ( page, url )
{
    await page.emulateMedia ( { reducedMotion: 'no-preference' } );
    await page.addInitScript ( installFlightClock, { desktop: true, initialSeed: 2 } );
    await page.goto ( url );
    const strobe = page.locator ( '#strobe' );

    // The lens falls straight down at x = 78.4 m. Measure its height from the top
    // of the playfield and average the red channel to allow for antialiasing.

    const brightness = lensHeight => page.locator ( '#screen' ).evaluate ( ( canvas, height ) =>
    {
        const x      = Math.round ( canvas.width * 78.4 / 160 );
        const y      = Math.round ( canvas.height * height / 120 );
        const pixels = canvas.getContext ( '2d' ).getImageData ( x - 3, y - 3, 7, 7 ).data;
        return pixels.reduce ( ( sum, value, i ) => sum + ( i % 4 === 0 ? value : 0 ), 0 ) / 49;
    }, lensHeight );
    assert.equal ( await strobe.getAttribute ( 'aria-pressed' ), 'true' );
    await strobe.click();
    await page.locator ( '#sound' ).click();
    await page.locator ( '#action' ).press ( 'Enter' );
    await checkPadBeacons ( page );
    await page.evaluate ( () => advanceFlight ( 120 ) );
    await page.keyboard.press ( 'p' );
    assert.equal ( await strobe.getAttribute ( 'aria-pressed' ), 'false' );
    const outside = await brightness ( 88.4 );
    await strobe.press ( 'Space' );
    assert.equal ( await strobe.getAttribute ( 'aria-pressed' ), 'true' );
    assert.ok ( Math.abs ( await brightness ( 88.4 ) - outside ) < 2, 'The roof light should stay dark beyond 15 m' );
    await strobe.press ( 'Enter' );
    await page.keyboard.press ( 'p' );
    await page.evaluate ( () => advanceFlight ( 60 ) );
    await page.keyboard.press ( 'p' );
    const unlit = await brightness ( 105.17 );
    await strobe.press ( 'Space' );
    assert.equal ( await strobe.getAttribute ( 'aria-pressed' ), 'true' );
    assert.ok ( await brightness ( 105.17 ) > unlit + 50, 'The landing light should appear immediately within 15 m' );
    await strobe.press ( 'Enter' );
    assert.ok ( Math.abs ( await brightness ( 105.17 ) - unlit ) < 2, 'Turning off the light should restore the same unlit frame' );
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
// Seed 2 coasts 1.60 m left of the goal. That uses one fifth of the VOR
// bar's travel in either direction. Sample above the centre dots.

async function checkVORBar ( page, dial, flipped )
{
    const positions = await page.locator ( '#screen' ).evaluate ( ( canvas, { x, y, radius } ) =>
    {
        const context = canvas.getContext ( '2d' );
        const offset  = Math.round ( radius * .54 / 5 );
        const top     = Math.round ( y - .30 * radius );
        return [ -offset, 0, offset ].map ( shift =>
        {
            const pixels = context.getImageData ( Math.round ( x ) + shift - 1, top, 2, Math.round ( .16 * radius ) ).data;
            return pixels.every ( value => value > 135 );
        } );
    }, dial );
    assert.deepEqual ( positions, [ flipped, false, !flipped ], flipped ? 'Lander left of pad' : 'Pad right of lander' );
}

//-------------------------------------------------------------------------------------------------
// The flight clock is stopped. Decode the downloaded PNG and compare every pixel
// with the displayed frame, including any dials and their current orientation.

async function checkScreenshot ( page, selector, key = 'Enter' )
{
    const [ download ] = await Promise.all ( [
        page.waitForEvent ( 'download' ),
        page.locator ( selector ).press ( key )
    ] );
    assert.match ( download.suggestedFilename(), /^canyon-descent-level-01-.*\.png$/ );
    const file = readFileSync ( await download.path() );
    assert.deepEqual ( [ ...file.subarray ( 0, 8 ) ], [ 137, 80, 78, 71, 13, 10, 26, 10 ] );
    const matches = await page.locator ( '#screen' ).evaluate ( async ( screen, data ) =>
    {
        const image = new Image();
        image.src   = 'data:image/png;base64,' + data;
        await image.decode();
        const { width, height } = screen;
        if ( image.width !== width || image.height !== height )
        {
            return false;
        }
        const canvas  = document.createElement ( 'canvas' );
        canvas.width  = width;
        canvas.height = height;
        const context = canvas.getContext ( '2d' );
        context.drawImage ( image, 0, 0 );
        const expected = screen.getContext ( '2d' ).getImageData ( 0, 0, width, height ).data;
        const saved    = context.getImageData ( 0, 0, width, height ).data;
        return saved.every ( ( value, i ) => value === expected [ i ] );
    }, file.toString ( 'base64' ) );
    assert.ok ( matches, 'Saved PNG differs from the displayed game canvas' );
}

//-------------------------------------------------------------------------------------------------
// Let the home preview redraw, then flip twice without advancing the clock.
// Compare the full dials so a VOR bar near either end of its travel is visible.

async function checkHomeInstruments ( page, toggle, flip )
{
    const dials = await checkInstrumentPixels ( page, true, 'Home' );
    await page.evaluate ( () => advanceFlight ( 6 ) );
    const changes = await page.locator ( '#screen' ).evaluate ( ( canvas, dials ) =>
    {
        const context = canvas.getContext ( '2d' );
        const button  = document.getElementById ( 'flip-instruments' );
        const sample  = () => dials.map ( ( { x, y, radius } ) =>
            context.getImageData ( x - radius, y - radius, 2 * radius, 2 * radius ).data );
        const initial = sample();
        const changed = () => sample().map ( ( pixels, index ) =>
            pixels.some ( ( value, i ) => value !== initial [ index ] [ i ] ) );
        button.click();
        const cockpit = changed();
        button.click();
        return { cockpit, restored: changed() };
    }, dials );
    assert.deepEqual ( changes.cockpit, [ false, false, true, true, false, false, false ],
        'Only the attitude indicator and VOR should change immediately on the home screen' );
    assert.ok ( !changes.restored.some ( Boolean ), 'Flipping back should restore the home preview' );
    assert.equal ( await flip.getAttribute ( 'aria-pressed' ), 'true' );

    await toggle.press ( 'Space' );
    await checkInstrumentPixels ( page, false, 'Home with HUD off' );
    await toggle.press ( 'Space' );
    await checkInstrumentPixels ( page, true, 'Home with HUD restored' );
    assert.equal ( await page.locator ( '#status' ).textContent(), 'READY' );
    assert.ok ( await page.locator ( '#action' ).isVisible() );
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
        [ 'Sound', 'A/V sync', 'HUD', 'Flip Instruments', 'Landing Strobe' ] );
    assert.equal ( await toggle.getAttribute ( 'aria-pressed' ), 'true' );
    assert.equal ( await flip.getAttribute ( 'aria-pressed' ), 'true' );
    await checkHomeInstruments ( page, toggle, flip );
    await page.locator ( '#sound' ).press ( 'Enter' );
    await page.locator ( '#action' ).press ( 'Enter' );
    await page.evaluate ( () => advanceFlight ( 60 ) );
    const flightDials = await checkInstrumentPixels ( page, true, 'Flight' );
    await checkVORBar ( page, flightDials [ 3 ], true );
    await page.keyboard.press ( 'p' );
    const dials  = await checkInstrumentPixels ( page, true, 'Paused flight' );
    const screen = page.locator ( '#screen' );

    // The nearest beacon on this level is almost due south. Flipping the VOR
    // must leave the north-up compass card and its needle exactly as drawn.

    const compass = () => screen.evaluateHandle ( ( canvas, dial ) =>
    {
        const { x, y, radius } = dial;
        const context          = canvas.getContext ( '2d' );
        return context.getImageData ( x - radius, y - radius, radius * 2, radius * 2 ).data;
    }, dials [ 6 ] );
    const { head, tail } = await screen.evaluate ( ( canvas, dial ) =>
    {
        const context = canvas.getContext ( '2d' );
        const offset  = Math.round ( dial.radius * .4 );
        function whitePixels ( y )
        {
            const pixels = context.getImageData ( dial.x - 4, y - 2, 8, 4 ).data;
            return pixels.filter ( ( value, i ) => i % 4 === 0 && Math.min ( value, pixels [ i + 1 ], pixels [ i + 2 ] ) > 125 ).length;
        }
        return { head: whitePixels ( dial.y + offset ), tail: whitePixels ( dial.y - offset ) };
    }, dials [ 6 ] );
    assert.ok ( tail > 0 && head > tail, 'Expected a wide white arrowhead south of the hub and a narrow tail north of it' );
    const originalCompass = await compass();
    await checkScreenshot ( page, '#save-screenshot' );
    const frozen = await readings.allTextContents();
    assert.equal ( frozen.length, 6 );
    await flip.press ( 'Space' );
    assert.equal ( await flip.getAttribute ( 'aria-pressed' ), 'false' );
    await checkVORBar ( page, dials [ 3 ], false );
    const flippedCompass   = await compass();
    const compassUnchanged = await page.evaluate ( ( { before, after } ) => before.every ( ( value, i ) => value === after [ i ] ),
        { before: originalCompass, after: flippedCompass } );
    await originalCompass.dispose();
    await flippedCompass.dispose();
    assert.ok ( compassUnchanged, 'Flip Instruments should leave the ADF unchanged' );
    assert.deepEqual ( await readings.allTextContents(), frozen );

    // At a 37 px radius the drift needle is only 1.48 px wide. When it straddles
    // two columns, antialiasing can leave no fully covered white pixel. Measure
    // the same paused frame with enough resolution to sample inside the strokes.

    const viewport = page.viewportSize();
    const width    = await screen.evaluate ( canvas => canvas.width );
    await page.setViewportSize ( { width: 2560, height: 1440 } );
    await page.waitForFunction ( () => document.getElementById ( 'screen' ).width >= 1600, null, { polling: 25 } );
    const largeDials = await checkInstrumentPixels ( page, true, 'Paused dial opacity' );
    const visible    = await screen.evaluateHandle ( sampleDialCentres, largeDials );
    await toggle.press ( 'Space' );
    assert.equal ( await toggle.getAttribute ( 'aria-pressed' ), 'false' );
    assert.equal ( await status.textContent(), 'PAUSED' );
    assert.deepEqual ( await readings.allTextContents(), frozen );
    await checkInstrumentPixels ( page, false, 'Paused flight' );
    const hidden = await screen.evaluateHandle ( sampleDialCentres, largeDials );
    const layers = await page.evaluate ( measureDialLayers, { visible, hidden } );
    await visible.dispose();
    await hidden.dispose();
    assert.ok ( layers.every ( layer => layer.bareFraction > .1 && Math.abs ( layer.peak - .6 ) < .02 ),
        'Unexpected dial face or marking opacity ' + JSON.stringify ( layers ) );
    assert.ok ( layers [ 2 ].groundFraction > .1, 'Expected 20% white ground below the level horizon' );
    await page.setViewportSize ( viewport );
    await page.waitForFunction ( width => document.getElementById ( 'screen' ).width === width, width, { polling: 25 } );
    await page.keyboard.press ( 'Escape' );
    await checkInstrumentPixels ( page, false, 'Resumed flight' );

    // Coast into the pad and skip the aftermath to start the recorded flight.

    await page.evaluate ( () => advanceFlight ( 540 ) );
    await page.keyboard.press ( 'Enter' );
    await page.evaluate ( () => advanceFlight ( 30 ) );
    assert.equal ( await status.textContent(), 'REPLAY' );
    await checkInstrumentPixels ( page, false, 'Replay' );
    await checkScreenshot ( page, '#save-frame', 'Space' );
    assert.equal ( await status.textContent(), 'REPLAY' );
    await screen.focus();
    await page.keyboard.press ( 'Space' );
    await toggle.press ( 'Enter' );
    assert.equal ( await toggle.getAttribute ( 'aria-pressed' ), 'true' );
    assert.equal ( await status.textContent(), 'PAUSED' );

    // This flight used no thrust. Seek past the explosion and back to
    // launch to check the recorded fuel on both instruments.

    const timeline = page.locator ( '#progress' );
    await timeline.press ( 'End' );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '0%' );
    await checkStructure ( page, 0 );
    await checkFuelNeedle ( page, 0 );
    await checkScreenshot ( page, '#save-frame' );
    await timeline.press ( 'Home' );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '100%' );
    await checkStructure ( page, 100 );
    await checkFuelNeedle ( page, 100 );
    await checkVORBar ( page, dials [ 3 ], false );
    await checkScreenshot ( page, '#save-frame' );
    await flip.press ( 'Enter' );
    await checkVORBar ( page, dials [ 3 ], true );
    await flip.press ( 'Space' );
    assert.equal ( await status.textContent(), 'PAUSED' );
    await page.keyboard.press ( 'Escape' );
    await page.evaluate ( () => advanceFlight ( 60 ) );
    await checkInstrumentPixels ( page, true, 'Resumed replay' );
    await page.keyboard.press ( 'Enter' );
    assert.ok ( await page.locator ( '#playback' ).isHidden() );
    assert.ok ( await flip.isVisible() && await toggle.isVisible() );
    await checkFuelNeedle ( page, 0 );
    await checkVORBar ( page, dials [ 3 ], false );
    await flip.press ( 'Enter' );
    await checkVORBar ( page, dials [ 3 ], true );
    await flip.press ( 'Enter' );
    await toggle.press ( 'Space' );
    await checkInstrumentPixels ( page, false, 'Result' );
    // Advance past the 550 ms guard against a skip gesture clicking a result button.
    await page.evaluate ( () => advanceFlight ( 36 ) );
    await page.locator ( '#watch-replay' ).click();
    assert.equal ( await status.textContent(), 'REPLAY' );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '100%' );
    await checkInstrumentPixels ( page, false, 'Repeated replay' );
    await checkScreenshot ( page, '#save-frame' );
    await screen.focus();
    await page.keyboard.press ( 'Enter' );
    await page.locator ( '#action' ).press ( 'Enter' );
    assert.equal ( await status.textContent(), 'IN FLIGHT' );
    await checkInstrumentPixels ( page, false, 'Retry' );
    assert.equal ( await flip.getAttribute ( 'aria-pressed' ), 'false' );
    await page.reload();
    assert.equal ( await toggle.getAttribute ( 'aria-pressed' ), 'true' );
    assert.equal ( await flip.getAttribute ( 'aria-pressed' ), 'true' );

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
    const pointers = () => screen.evaluate ( ( canvas, dials ) =>
    {
        const context = canvas.getContext ( '2d' );
        function marked ( dial, horizontal, vertical )
        {
            const x      = Math.round ( dial.x + horizontal * dial.radius );
            const y      = Math.round ( dial.y + vertical * dial.radius );
            const pixels = context.getImageData ( x - 2, y - 2, 5, 5 ).data;
            return pixels.some ( ( value, i ) => i % 4 === 0 && Math.min ( value, pixels [ i + 1 ], pixels [ i + 2 ] ) > 100 );
        }

        // Probe both sides of the bank indicator with a smaller sample to
        // keep the horizon and outer ring clear of the moving triangle.

        const attitude = dials [ 2 ];
        const bank     = [ -1, 1 ].map ( side =>
        {
            const x      = Math.round ( attitude.x + side * .55 * attitude.radius );
            const y      = Math.round ( attitude.y - .49 * attitude.radius );
            const pixels = context.getImageData ( x - 1, y - 1, 3, 3 ).data;
            return pixels.some ( ( value, i ) => i % 4 === 0 && value > 135 );
        } );
        return {
            driftLeft: marked ( dials [ 1 ], -.20, -.43 ),
            bank,
            tens:      marked ( dials [ 4 ], -.24, -.20 ),
            metres:    marked ( dials [ 4 ], -.13,  .50 ),
            climbing:  marked ( dials [ 5 ], -.39, -.28 )
        };
    }, dials );
    const unchanged = { driftLeft: true, tens: true, metres: true, climbing: true };
    assert.deepEqual ( await pointers(), { ...unchanged, bank: [ true, false ] } );
    await flip.press ( 'Enter' );
    assert.deepEqual ( await pointers(), { ...unchanged, bank: [ false, true ] } );
}

//-------------------------------------------------------------------------------------------------
// Check the rendered colours, including the hue of blocks that are dimmed.

async function checkGaugeBlocks ( page, id, litBlocks )
{
    const colors = await page.locator ( '#' + id + 'bar > span' ).evaluateAll ( blocks =>
        blocks.map ( block => getComputedStyle ( block ).backgroundColor ) );
    assert.equal ( colors.length, 10 );
    for ( const [ index, color ] of colors.entries() )
    {
        const [ red, green, blue, opacity = 1 ] = color.match ( /[\d.]+/g ).map ( Number );
        assert.ok ( index < 3 ? red > 2 * Math.max ( green, blue ) : green > 2 * red && green > blue, color );
        assert.equal ( opacity, index < litBlocks ? 1 : .2 );
    }
}

//-------------------------------------------------------------------------------------------------
async function checkStructure ( page, percent )
{
    assert.equal ( await page.locator ( '#structure' ).textContent(), percent + '%' );
    await checkGaugeBlocks ( page, 'structure', Math.floor ( percent / 10 ) );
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
// Three burns keep the craft aloft beyond 30 seconds. The first burn makes a
// shortened recording immediately distinguishable from the full tank at launch.

async function checkFullFlightReplay ( page, url )
{
    await page.addInitScript ( installFlightClock, { desktop: true, initialSeed: 2 } );
    await page.goto ( url );
    await page.locator ( '#sound' ).press ( 'Enter' );
    await page.locator ( '#action' ).press ( 'Enter' );
    const readings = page.locator ( '#altitude, #velocity, #fuel' );
    const launch   = await readings.allTextContents();
    for ( const [ coast, burn ] of [ [ 210, 252 ], [ 360, 192 ], [ 360, 192 ] ] )
    {
        await page.evaluate ( frames => advanceFlight ( frames ), coast );
        await page.keyboard.down ( 'Space' );
        await page.evaluate ( frames => advanceFlight ( frames ), burn );
        await page.keyboard.up ( 'Space' );
    }

    const trace = await page.evaluate ( () =>
    {
        for ( let i = 0; i < 1600; i++ )
        {
            const trace = advanceFlight ( 1 );
            if ( trace.replayFrame )
            {
                return trace;
            }
        }
        throw new Error ( 'Full flight did not reach replay' );
    } );
    const duration = trace.cutoffFrame / 60 + 5;
    assert.ok ( duration > 35 );
    assert.equal ( trace.playbackTime, '0.0 / ' + duration.toFixed ( 1 ) + ' s' );
    assert.deepEqual ( await readings.allTextContents(), launch );
    await page.evaluate ( () => advanceFlight ( 470 ) );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '84%' );
    await page.keyboard.press ( 'Enter' );
    await page.locator ( '#watch-replay' ).press ( 'Enter' );
    assert.equal ( await page.locator ( '#playback-time' ).textContent(), trace.playbackTime );
    assert.deepEqual ( await readings.allTextContents(), launch );
}

//-------------------------------------------------------------------------------------------------
// Use the same seeded approach as the desktop landing trace.

async function flyToTouchdown ( page )
{
    await page.locator ( '#sound' ).press ( 'Enter' );
    await page.locator ( '#action' ).press ( 'Enter' );
    await page.evaluate ( () => advanceFlight ( 418 ) );
    await page.keyboard.down ( 'Space' );
    await page.evaluate ( () => advanceFlight ( 3600, true ) );
    await page.keyboard.up ( 'Space' );
    assert.equal ( await page.locator ( '#title' ).textContent(), 'TOUCHDOWN' );
}

//-------------------------------------------------------------------------------------------------
// Replay Level starts a new flight. Watch replay still plays the recording.

async function checkReplayLevel ( page, url )
{
    await page.addInitScript ( installFlightClock, { desktop: true, initialSeed: 2 } );
    await page.goto ( url );
    const replayLevel = page.locator ( '#replay-level' );
    assert.ok ( await replayLevel.isHidden() );
    await page.locator ( '#difficulty-hard' ).press ( 'Enter' );
    await flyToTouchdown ( page );

    const next = page.locator ( '#action:focus' );
    assert.equal ( await next.textContent(), 'NEXT LEVEL' );
    assert.equal ( await replayLevel.textContent(), 'REPLAY LEVEL' );
    assert.ok ( await replayLevel.isVisible() && await replayLevel.isEnabled() );
    const first  = await next.boundingBox();
    const second = await replayLevel.boundingBox();
    assert.ok ( second.y >= first.y + first.height && Math.abs ( second.x - first.x ) < 1 );
    await page.keyboard.press ( 'Tab' );
    assert.ok ( await page.locator ( '#replay-level:focus' ).isVisible() );
    await moveFocus ( page, 'ArrowDown', 'sound' );
    await moveFocus ( page, 'ArrowDown', 'watch-replay' );
    await moveFocus ( page, 'ArrowRight', 'save-replay' );
    await moveFocus ( page, 'ArrowDown', 'menu' );
    await moveFocus ( page, 'ArrowUp', 'watch-replay' );
    await moveFocus ( page, 'Enter', 'screen' );
    assert.equal ( await page.locator ( '#status' ).textContent(), 'REPLAY' );
    await moveFocus ( page, 'ArrowDown', 'toggle-replay' );
    await moveFocus ( page, 'ArrowRight', 'restart-replay' );
    await moveFocus ( page, 'ArrowRight', 'save-frame' );
    await moveFocus ( page, 'ArrowRight', 'skip' );
    assert.equal ( await page.locator ( '#progress' ).inputValue(), '0' );
    await moveFocus ( page, 'ArrowUp', 'screen' );
    await moveFocus ( page, 'Enter', 'action' );
    await moveFocus ( page, 'ArrowDown', 'replay-level' );
    await page.keyboard.press ( 'Enter' );
    assert.ok ( await page.locator ( '#screen:focus' ).isVisible() );
    assert.equal ( await page.locator ( '#status' ).textContent(), 'IN FLIGHT' );
    assert.equal ( await page.locator ( '#level' ).textContent(), 'LEVEL 01' );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '100%' );
    assert.ok ( await page.locator ( '#thrust' ).isEnabled() );
    await page.keyboard.press ( 'p' );
    assert.ok ( await replayLevel.isHidden() );
    assert.match ( await page.locator ( '#eyebrow' ).textContent(), /LEVEL 01.*Hard/ );
    await page.reload();
    await openLevelPicker ( page, 2 );
    assert.equal ( await page.locator ( '#level-count' ).textContent(), '1 / 100 flown' );
}

//-------------------------------------------------------------------------------------------------
// Import saves that contain only the highest level. Starting over or playing
// an earlier canyon on a different difficulty must leave every unlock intact.

async function checkSavedLevel ( page, url )
{
    await page.addInitScript ( installFlightClock, { desktop: true, initialSeed: 2 } );
    await page.goto ( url );
    const playLevel = page.locator ( '#play-level' );
    for ( const [ value, highest ] of [ [ '1', 1 ], [ '2.5', 1 ], [ '101', 1 ], [ 'invalid', 1 ], [ '26', 26 ], [ '100', 100 ] ] )
    {
        await page.evaluate ( ( { key, value } ) => localStorage.setItem ( key, value ), { key: PROGRESS_KEY, value } );
        await page.reload();
        await openLevelPicker ( page, highest );
        await page.locator ( '#back-to-menu' ).click();
        assert.ok ( await page.locator ( '#play-level:focus' ).isVisible() );
    }
    await flyToTouchdown ( page );
    await page.reload();
    await page.locator ( '#difficulty-hard' ).press ( 'Enter' );
    await page.locator ( '#flip-instruments' ).press ( 'Enter' );
    await playLevel.click();
    assert.equal ( await page.locator ( '#level-count' ).textContent(), '99 / 100 flown' );
    await page.keyboard.press ( 'ArrowUp' );
    await page.keyboard.press ( 'ArrowLeft' );
    assert.ok ( await page.locator ( '#level-grid button[data-level="89"]:focus' ).isVisible() );
    await page.keyboard.press ( 'Enter' );
    assert.equal ( await page.locator ( '#level' ).textContent(), 'LEVEL 89' );
    await page.keyboard.press ( 'p' );
    assert.match ( await page.locator ( '#eyebrow' ).textContent(), /LEVEL 89.*Hard/ );
    assert.equal ( await page.locator ( '#flip-instruments' ).getAttribute ( 'aria-pressed' ), 'false' );
    await page.locator ( '#menu' ).press ( 'Enter' );
    await openLevelPicker ( page, 100 );
    await page.locator ( '#level-grid button[data-level="100"]' ).click();
    assert.equal ( await page.locator ( '#level' ).textContent(), 'LEVEL 100' );
    assert.ok ( await page.locator ( '#level-name' ).isVisible() );
    assert.ok ( await page.locator ( '#screen:focus' ).isVisible() );
    await page.keyboard.press ( 'p' );
    assert.match ( await page.locator ( '#eyebrow' ).textContent(), /LEVEL 100.*Hard/ );
    assert.ok ( await playLevel.isHidden() );
}

//-------------------------------------------------------------------------------------------------
// Two main burns and opposing roll keys drain the 30-unit Hard tank without
// rotating the lander. Leave enough room for the reserve and the following
// free fall. A storage exception must allow flight, replay and a fresh attempt.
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
    await openLevelPicker ( page, 1 );
    await page.keyboard.press ( 'Enter' );
    await checkGaugeBlocks ( page, 'fuel', 10 );
    await checkStructure ( page, 100 );
    await checkFuelNeedle ( page, 100 );
    await page.keyboard.down ( 'a' );
    await page.keyboard.down ( 'd' );
    await page.evaluate ( () => advanceFlight ( 330 ) );
    await page.keyboard.down ( 'Space' );
    await page.evaluate ( () => advanceFlight ( 260 ) );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '55%' );
    await checkGaugeBlocks ( page, 'fuel', 5 );
    await page.evaluate ( () => advanceFlight ( 38 ) );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '50%' );
    await checkFuelNeedle ( page, 50 );
    await page.evaluate ( () => advanceFlight ( 2 ) );
    await checkInstrumentPixels ( page, true, 'Half-full tank' );
    assert.deepEqual ( await readAnnunciators ( page ), [ 'green', 'green' ] );

    // One display frame takes the tank from just above 30% to just below.
    // The warning follows the actual amount even while the strip reads 30%.

    await page.keyboard.up ( 'Space' );
    await page.evaluate ( () => advanceFlight ( 384 ) );
    await page.keyboard.down ( 'Space' );
    await page.evaluate ( () => advanceFlight ( 67 ) );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '30%' );
    assert.equal ( await page.locator ( '#fuel-label' ).textContent(), 'Fuel' );
    await checkGaugeBlocks ( page, 'fuel', 3 );
    assert.deepEqual ( await readAnnunciators ( page ), [ 'green', 'green' ] );
    await page.evaluate ( () => advanceFlight ( 1 ) );
    assert.equal ( await page.locator ( '#fuel-label' ).textContent(), 'Low fuel' );
    await checkGaugeBlocks ( page, 'fuel', 2 );
    assert.deepEqual ( await readAnnunciators ( page ), [ 'green', 'red' ] );

    // At 20.5 s the tank reaches 3 of 30 units exactly, up to accumulated
    // tick roundoff. The last block and lamp should enter the dim phase together.

    await page.evaluate ( () => advanceFlight ( 147 ) );
    await checkGaugeBlocks ( page, 'fuel', 1 );
    assert.deepEqual ( await readAnnunciators ( page ), [ 'green', 'red' ] );
    await page.evaluate ( () => advanceFlight ( 1 ) );
    const fraction = Number ( await page.locator ( '#fuel' ).getAttribute ( 'value' ) );
    assert.ok ( Math.abs ( fraction - .1 ) < 1e-10, 'Expected the 10% flash boundary' );
    await checkGaugeBlocks ( page, 'fuel', 0 );
    assert.deepEqual ( await readAnnunciators ( page ), [ 'green', 'dark' ] );
    await page.evaluate ( () => advanceFlight ( 45 ) );
    await checkGaugeBlocks ( page, 'fuel', 1 );
    assert.deepEqual ( await readAnnunciators ( page ), [ 'green', 'red' ] );
    await page.evaluate ( () => advanceFlight ( 26 ) );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '<1%' );
    await page.evaluate ( () => advanceFlight ( 4 ) );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '0%' );
    assert.equal ( await page.locator ( '#fuel-label' ).textContent(), 'Empty' );
    await checkGaugeBlocks ( page, 'fuel', 0 );
    await checkFuelNeedle ( page, 0 );
    assert.deepEqual ( await readAnnunciators ( page ), [ 'green', 'dark' ] );

    // All three commands share the same reserve. The opposing roll jets must
    // stay balanced. Release every key to pause, then resume on main alone.

    const heldSeconds    = 9;  // Long enough to spend all five units for any burst pattern.
    const firstInterval  = 73;
    const speed          = async () => Number ( await page.locator ( '#velocity' ).textContent() );
    const empty          = await speed();

    // From 21.75 s, the empty tank light changes every 15 frames at 60 Hz.

    async function checkEmptyFuelFlashes ()
    {
        for ( const phase of [ 'red', 'dark', 'red', 'dark' ] )
        {
            await page.evaluate ( () => advanceFlight ( 15 ) );
            assert.deepEqual ( await readAnnunciators ( page ), [ 'green', phase ] );
        }
    }
    await checkEmptyFuelFlashes();
    await page.evaluate ( frames => advanceFlight ( frames ), firstInterval - 60 );
    await page.keyboard.up ( 'a' );
    await page.keyboard.up ( 'd' );
    await page.keyboard.up ( 'Space' );
    const released = await speed();
    await page.evaluate ( () => advanceFlight ( 15 ) );
    assert.deepEqual ( await readAnnunciators ( page ), [ 'green', 'red' ] );
    await page.evaluate ( () => advanceFlight ( 15 ) );
    assert.ok ( Math.abs ( await speed() - released - .81 ) < .11, 'Expected half a second of free fall with the reserve paused' );
    await checkGaugeBlocks ( page, 'fuel', 0 );
    assert.deepEqual ( await readAnnunciators ( page ), [ 'green', 'dark' ] );
    await page.keyboard.down ( 'Space' );
    await page.evaluate ( frames => advanceFlight ( frames ), 60 * heldSeconds - firstInterval );

    // Recover firing time from the change in speed during combined thrust.
    // Both pairs of attitude thrusters consumed fuel only on those bursts.

    const exhausted = await speed();
    assert.deepEqual ( await readAnnunciators ( page ), [ 'green', 'dark' ] );
    const combinedBurn = ( 1.62 * firstInterval / 60 - ( released - empty ) ) / 4.65;
    const mainBurn     = ( 5 - .52 * combinedBurn ) / 1.9;
    const expected     = 1.62 * ( heldSeconds + .5 ) - 4.65 * mainBurn;
    assert.ok ( Math.abs ( exhausted - empty - expected ) < .15, 'Expected five units shared by all firing jets' );
    await checkEmptyFuelFlashes();
    assert.ok ( Math.abs ( await speed() - exhausted - 1.62 ) < .11, 'Expected free fall after exhausting the reserve' );
    assert.equal ( await page.locator ( '#tilt' ).textContent(), '0.0°' );
    assert.equal ( await page.locator ( '#fuel-label' ).textContent(), 'Empty' );
    assert.equal ( await page.locator ( '#status' ).textContent(), 'IN FLIGHT' );
    await page.keyboard.up ( 'Space' );

    // Allow the coasting climb and full replay to finish.

    const trace = await page.evaluate ( () => advanceFlight ( 5400, true ) );
    assert.equal ( trace.action, 'RETRY LEVEL' );
    assert.equal ( trace.fuel, '0%' );
    await checkStructure ( page, 0 );
    await page.keyboard.press ( 'Enter' );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '100%' );
    await checkStructure ( page, 100 );
    await checkGaugeBlocks ( page, 'fuel', 10 );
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
        [ 'Replay level on Hard',       1366,  768, checkReplayLevel ],
        [ 'Full flight replay',         1024,  768, checkFullFlightReplay ],
        [ 'Arrow key navigation',       1366,  768, checkMenuNavigation ],
        [ 'Held input and focus',       1920, 1080, checkControls ],
        [ 'Short keyboard pulses',      1366,  768, checkShortPulses ],
        [ 'Shortcuts and restart',      1366,  768, checkShortcuts ],
        [ 'Pad beacons and strobe',     1366,  768, checkStrobe ],
        [ 'Analog flight instruments',  1366,  768, checkFlightInstruments ],
        [ 'Saved campaign progress',    1366,  768, checkSavedLevel ],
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
