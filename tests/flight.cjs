//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Replay seeded inputs and compare the flight with the recorded traces.
//-------------------------------------------------------------------------------------------------

'use strict';

const assert          = require ( 'node:assert/strict' );
const MOBILE_FLIGHTS  = require ( './baseline.json' );
const DESKTOP_FLIGHTS = require ( './desktop.json' );

//-------------------------------------------------------------------------------------------------
// Seeded flights. Install before the first setup() call, which consumes the first random draw.
//-------------------------------------------------------------------------------------------------

function installFlightClock ( { desktop, initialSeed } )
{
    let seed       = initialSeed;
    let frame      = 0;
    let callbacks  = [];
    const trace    = { samples: [] };
    const fillText = CanvasRenderingContext2D.prototype.fillText;

    Math.random = () =>
    {
        seed = ( Math.imul ( 1664525, seed ) + 1013904223 ) >>> 0;
        return seed / 4294967296;
    };

    performance.now              = () => frame * 1000 / 60;
    window.requestAnimationFrame = callback => callbacks.push ( callback );

    // The reference labels exist only on the canvas. Desktop exposes them in the HUD.

    CanvasRenderingContext2D.prototype.fillText = function ( text, ...argumentsList )
    {
        if ( !desktop && this.canvas.id === 'screen' )
        {
            if ( text.startsWith ( 'REPLAY ' ) )
            {
                trace.replayFrame ??= frame;
            }
            if ( text.startsWith ( 'LEVEL ' ) )
            {
                trace.level = text;
            }
        }
        return fillText.call ( this, text, ...argumentsList );
    };

    window.advanceFlight = ( frames, stopAtResult = false ) =>
    {
        const element = id => document.getElementById ( id );
        const limit   = frame + frames;
        while ( frame < limit )
        {
            frame++;
            const pending = callbacks;
            callbacks     = [];
            for ( const callback of pending )
            {
                callback ( performance.now() );
            }

            if ( desktop )
            {
                trace.level = element ( 'level' ).textContent;
                if ( !element ( 'replay-preparation' ).hidden )
                {
                    trace.preparationFrame ??= frame;
                }
                if ( element ( 'status' ).textContent === 'REPLAY' )
                {
                    trace.replayFrame  ??= frame;
                    trace.playbackTime ??= element ( 'playback-time' ).textContent;
                }
            }
            if ( element ( 'thrust' ).disabled && !trace.cutoffFrame )
            {
                trace.cutoffFrame = frame;
            }
            if ( !trace.cutoffFrame && [ 60, 428, 540, 660 ].includes ( frame ) )
            {
                trace.samples.push ( [ frame, element ( 'speed' ).textContent, element ( 'fuel' ).textContent ] );
            }
            if ( stopAtResult && !element ( 'overlay' ).hidden )
            {
                trace.resultFrame = frame;
                trace.action      = element ( 'action' ).textContent;
                trace.touchdown   = Array.from ( document.querySelectorAll ( '#stats strong' ), value => value.textContent );
                trace.fuel        = element ( 'fuel' ).textContent;
                break;
            }
        }
        return trace;
    };
}

//-------------------------------------------------------------------------------------------------

async function tabTo ( page, id, key = 'Tab' )
{
    for ( let i = 0; i < 16; i++ )
    {
        if ( await page.evaluate ( () => document.activeElement.id ) === id )
        {
            return;
        }
        await page.keyboard.press ( key );
    }
    assert.fail ( 'Cannot reach #' + id + ' via ' + key );
}

//-------------------------------------------------------------------------------------------------
// Only the goal lamps can light up green on level 1 outside the HUD. They
// straddle the centre in the seeded landing, even when replay zooms in.

async function checkGoalBeacons ( page, landed )
{
    const peaks = await page.locator ( '#screen' ).evaluate ( canvas =>
    {
        const context = canvas.getContext ( '2d' );
        const width   = Math.floor ( canvas.width * .36 );
        const height  = Math.floor ( canvas.height * .4 );
        const centre  = Math.floor ( canvas.width / 2 );
        return [ centre - width, centre ].map ( x =>
        {
            const pixels = context.getImageData ( x, canvas.height - height, width, height ).data;
            let peak = 0;
            for ( let i = 0; i < pixels.length; i += 4 )
            {
                peak = Math.max ( peak, pixels [ i + 1 ] - Math.max ( pixels [ i ], pixels [ i + 2 ] ) );
            }
            return peak;
        } );
    } );
    assert.deepEqual ( peaks.map ( peak => peak > 60 ), [ landed, landed ], 'Only a successful landing should light both lamps green' );
    return peaks;
}

//-------------------------------------------------------------------------------------------------
// Scrub past engine cutoff and back to the initial coast in a single gesture. Both the
// replay clock and the recorded fuel reading must follow the pointer before release.

async function checkReplayDrag ( page, trace, paused )
{
    const slider   = page.locator ( '#progress' );
    const timer    = page.locator ( '#playback-time' );
    const fuel     = page.locator ( '#fuel' );
    const duration = Number.parseFloat ( trace.playbackTime.split ( '/' ) [ 1 ] );
    const elapsed  = async () => Number.parseFloat ( await timer.textContent() );
    const position = () => slider.evaluate ( input => input.valueAsNumber / input.max );

    assert.ok ( await slider.isVisible() );
    const { x, y, width, height } = await slider.boundingBox();
    const move                    = fraction => page.mouse.move ( x + width * fraction, y + height / 2 );

    await move ( await position() );
    await page.mouse.down();
    await move ( 1 );
    await page.evaluate ( () => advanceFlight ( 2 ) );
    assert.equal ( await elapsed(), duration, 'Reaching the end mid-drag should keep the replay open' );
    await checkGoalBeacons ( page, trace.action === 'NEXT LEVEL' );
    await move ( .85 );
    await page.evaluate ( () => advanceFlight ( 1 ) );
    assert.ok ( Math.abs ( await elapsed() / duration - .85 ) < .04, 'Dragging forward should preview the landing' );
    assert.equal ( await fuel.textContent(), trace.fuel );
    await move ( .25 );
    await page.evaluate ( () => advanceFlight ( 1 ) );
    const rewound = await elapsed();
    assert.ok ( Math.abs ( rewound / duration - .25 ) < .04, 'Dragging back should preview the initial coast' );
    await checkGoalBeacons ( page, false );
    assert.equal ( await fuel.textContent(), '100%' );
    await page.evaluate ( () => advanceFlight ( 30 ) );
    assert.equal ( await elapsed(), rewound, 'Holding the slider should freeze playback' );
    await page.mouse.up();
    await page.evaluate ( () => advanceFlight ( 30 ) );
    assert.equal ( await page.locator ( '#status' ).textContent(), paused ? 'PAUSED' : 'REPLAY' );
    if ( paused )
    {
        assert.equal ( await elapsed(), rewound );
    }
    else
    {
        assert.ok ( Math.abs ( await elapsed() - rewound - .5 ) < .11, 'Playback should resume at the selected time' );
    }

    await slider.focus();
    const beforeKey = await elapsed();
    await page.keyboard.down ( 'ArrowRight' );
    assert.equal ( await page.locator ( '#controls .active' ).count(), 0 );
    await page.keyboard.up ( 'ArrowRight' );
    assert.ok ( Math.abs ( await elapsed() - beforeKey - 1 ) < .01, 'Right should seek one second with slider focus' );
    await page.keyboard.press ( 'ArrowLeft' );
    assert.equal ( await elapsed(), beforeKey );
    const beforeFineStep = await position();
    await page.keyboard.press ( 'ArrowUp' );
    const step = await position() - beforeFineStep;
    assert.ok ( step > 0 && step < .05, 'Up should still take a small slider step' );
}

//-------------------------------------------------------------------------------------------------
// Watch the same flight again. The paused replay must survive a viewport change and a second of
// suspended time, and skipping to the result must preserve the original touchdown readings.
//-------------------------------------------------------------------------------------------------

async function checkRepeatedReplay ( page, trace )
{
    await tabTo ( page, 'watch-replay' );
    await page.keyboard.press ( 'Tab' );
    assert.ok ( await page.locator ( '#save-replay:focus' ).isVisible() );
    await page.keyboard.press ( 'Shift+Tab' );
    assert.ok ( await page.locator ( '#watch-replay:focus' ).isVisible() );
    await page.keyboard.press ( 'Enter' );
    assert.equal ( await page.locator ( '#playback-time' ).textContent(), trace.playbackTime );
    await page.evaluate ( () => advanceFlight ( 60 ) );
    assert.equal ( await page.locator ( '#status' ).textContent(), 'REPLAY' );
    await checkReplayDrag ( page, trace, false );
    await page.keyboard.press ( 'p' );
    assert.ok ( await page.locator ( '#overlay' ).isVisible() );
    const speed = await page.locator ( '#speed' ).textContent();
    await page.setViewportSize ( { width: 1024, height: 768 } );
    await page.evaluate ( () => advanceFlight ( 60 ) );
    assert.equal ( await page.locator ( '#speed' ).textContent(), speed );
    await checkReplayDrag ( page, trace, true );
    const selectedSpeed = await page.locator ( '#speed' ).textContent();
    await page.keyboard.press ( 'Escape' );
    await page.evaluate ( () => advanceFlight ( 30 ) );
    assert.equal ( await page.locator ( '#status' ).textContent(), 'REPLAY' );
    assert.notEqual ( await page.locator ( '#speed' ).textContent(), selectedSpeed );
    const size = await page.locator ( '#screen' ).evaluate ( canvas => [ canvas.width, canvas.height ] );
    assert.ok ( size [ 0 ] <= 1024 && Math.abs ( size [ 0 ] - size [ 1 ] * 4 / 3 ) <= 1 );
    await page.locator ( '#progress' ).press ( 'Enter' );
    assert.deepEqual ( await page.locator ( '#stats strong' ).allTextContents(), trace.touchdown );
}

//-------------------------------------------------------------------------------------------------
// Drive the replay with the frame clock. A repeated keydown must not restart a seek or toggle
// pause twice. Seeking from the pause menu must preserve the selected frame on release.

async function checkReplayKeys ( page, trace )
{
    const timer    = page.locator ( '#playback-time' );
    const elapsed  = async () => Number.parseFloat ( await timer.textContent() );
    const duration = Number.parseFloat ( trace.playbackTime.split ( '/' ) [ 1 ] );
    const status   = page.locator ( '#status' );
    const toggle   = page.locator ( '#toggle-replay' );
    const restart  = page.locator ( '#restart-replay' );

    // A pointer press must not pause on blur and then immediately resume on click.

    assert.ok ( await page.locator ( '#screen:focus' ).isVisible() );
    await page.evaluate ( () => advanceFlight ( 59 ) );
    assert.equal ( await elapsed(), 1 );
    assert.equal ( await toggle.getAttribute ( 'aria-label' ), 'Pause replay' );
    await toggle.click();
    assert.equal ( await status.textContent(), 'PAUSED' );
    assert.equal ( await toggle.getAttribute ( 'aria-label' ), 'Play replay' );
    await page.evaluate ( () => advanceFlight ( 60 ) );
    assert.equal ( await elapsed(), 1 );
    await page.keyboard.press ( 'ArrowRight' );
    await toggle.click();
    await page.evaluate ( () => advanceFlight ( 30 ) );
    assert.equal ( await elapsed(), 2.5 );
    await restart.click();
    assert.equal ( await elapsed(), 0 );
    await page.evaluate ( () => advanceFlight ( 30 ) );
    assert.equal ( await elapsed(), .5 );
    await toggle.press ( 'Enter' );
    assert.equal ( await status.textContent(), 'PAUSED' );
    await restart.press ( 'Space' );
    assert.equal ( await status.textContent(), 'REPLAY' );
    assert.equal ( await elapsed(), 0 );
    assert.ok ( await page.locator ( '#screen:focus' ).isVisible() );
    await page.keyboard.down ( 'ArrowRight' );
    await page.evaluate ( () => advanceFlight ( 30 ) );
    assert.equal ( await elapsed(), 2 );
    await page.keyboard.down ( 'ArrowRight' );
    await page.evaluate ( () => advanceFlight ( 30 ) );
    await page.keyboard.up ( 'ArrowRight' );
    assert.equal ( await elapsed(), 4 );
    await page.evaluate ( () => advanceFlight ( 30 ) );
    assert.equal ( await elapsed(), 4.5 );

    await page.keyboard.down ( 'Space' );
    await page.keyboard.down ( 'Space' );
    await page.keyboard.up ( 'Space' );
    assert.equal ( await status.textContent(), 'PAUSED' );
    assert.equal ( await toggle.getAttribute ( 'aria-label' ), 'Play replay' );
    await page.keyboard.down ( 'ArrowLeft' );
    await page.evaluate ( () => advanceFlight ( 30 ) );
    assert.equal ( await elapsed(), 2.5 );
    await page.evaluate ( () => advanceFlight ( 60 ) );
    await page.keyboard.up ( 'ArrowLeft' );
    await page.evaluate ( () => advanceFlight ( 30 ) );
    assert.equal ( await elapsed(), 0 );

    await page.keyboard.down ( 'ArrowRight' );
    await page.evaluate ( () => advanceFlight ( 240 ) );
    assert.equal ( await elapsed(), duration );
    await page.keyboard.up ( 'ArrowRight' );
    assert.equal ( await status.textContent(), 'PAUSED' );
    await page.keyboard.press ( 'ArrowLeft' );
    assert.equal ( await elapsed(), duration - 1 );
    await page.keyboard.press ( 'Space' );
    await page.evaluate ( () => advanceFlight ( 30 ) );
    assert.equal ( await status.textContent(), 'REPLAY' );
    assert.equal ( await toggle.getAttribute ( 'aria-label' ), 'Pause replay' );
    assert.equal ( await elapsed(), duration - .5 );

    const slider = page.locator ( '#progress' );
    await slider.press ( 'Space' );
    assert.equal ( await status.textContent(), 'PAUSED' );
    await slider.press ( 'Space' );
    await page.evaluate ( () => advanceFlight ( 1 ) );
    assert.equal ( await status.textContent(), 'REPLAY' );
}

//-------------------------------------------------------------------------------------------------
// The grid replaces the menu without launching a flight. Check every label
// and the native disabled state, including the three-digit final level.

async function openLevelPicker ( page, highest )
{
    const playLevel = page.locator ( '#play-level' );
    const labels    = Array.from ( { length: 100 }, ( _, index ) => String ( index + 1 ).padStart ( 2, '0' ) );
    assert.equal ( await playLevel.textContent(), 'PLAY · LEVEL' );
    assert.ok ( await playLevel.isVisible() && await playLevel.isEnabled() );
    await playLevel.press ( 'Enter' );
    assert.ok ( await page.locator ( '#mission-panel' ).isHidden() );
    assert.ok ( await page.locator ( '#level-picker' ).isVisible() );
    assert.deepEqual ( await page.locator ( '#level-grid button:enabled' ).allTextContents(), labels.slice ( 0, highest ) );
    assert.deepEqual ( await page.locator ( '#level-grid button:disabled' ).allTextContents(), labels.slice ( highest ) );
    assert.ok ( await page.locator ( `#level-grid button[data-level="${ highest }"]:focus` ).isVisible() );
}

//-------------------------------------------------------------------------------------------------
// Leave a successful landing directly from results. Level 2 is available before
// choosing Next Level and stays unlocked after starting another level 1 flight.

async function checkCampaignProgress ( page )
{
    const start = page.locator ( '#action' );
    const menu  = page.locator ( '#menu' );
    const level = page.locator ( '#level' );

    await menu.press ( 'Enter' );
    await openLevelPicker ( page, 2 );
    assert.equal ( await page.locator ( '#level-count' ).textContent(), '1 / 100 flown' );
    await page.keyboard.press ( 'ArrowRight' );
    assert.ok ( await page.locator ( '#level-grid button[data-level="2"]:focus' ).isVisible() );
    await page.keyboard.press ( 'ArrowLeft' );
    assert.ok ( await page.locator ( '#level-grid button[data-level="1"]:focus' ).isVisible() );
    await page.keyboard.press ( 'Escape' );
    assert.ok ( await page.locator ( '#play-level:focus' ).isVisible() );
    assert.ok ( await page.locator ( '#level-picker' ).isHidden() );
    await page.reload();
    await page.keyboard.press ( 'Tab' );
    assert.ok ( await page.locator ( '#play-level:focus' ).isVisible() );
    await openLevelPicker ( page, 2 );
    await page.keyboard.press ( 'Enter' );
    assert.ok ( await level.isVisible() && await page.locator ( '#level-picker' ).isHidden() );
    assert.equal ( await level.textContent(), 'LEVEL 02' );
    assert.equal ( await page.locator ( '#level-name' ).textContent(), 'West Rim' );

    await page.keyboard.press ( 'p' );
    await menu.press ( 'Enter' );
    await start.press ( 'Enter' );
    assert.equal ( await level.textContent(), 'LEVEL 01' );
    assert.equal ( await page.locator ( '#level-name' ).textContent(), 'First Light' );
    await page.keyboard.press ( 'p' );
    await menu.press ( 'Enter' );
    await page.reload();
    await openLevelPicker ( page, 2 );
    assert.equal ( await page.locator ( '#level-count' ).textContent(), '2 / 100 flown' );
    await page.keyboard.press ( 'Space' );
}

//-------------------------------------------------------------------------------------------------
// Enter after cutoff goes to the start of the full replay. Holding the key
// must leave it playing. A fresh press can skip to results immediately.

async function checkQuickSkip ( page, outcome, coast )
{
    await page.reload();
    await openLevelPicker ( page, outcome === 'landing' ? 2 : 1 );
    await page.keyboard.press ( 'Escape' );
    await page.locator ( '#sound' ).click();
    await page.locator ( '#action' ).press ( 'Enter' );
    await page.evaluate ( frames => advanceFlight ( frames ), coast );
    const expected = DESKTOP_FLIGHTS [ outcome ];
    if ( outcome !== 'crash' )
    {
        await page.keyboard.down ( 'Space' );
    }
    await page.evaluate ( frames => advanceFlight ( frames ), expected.cutoffFrame + 15 - coast );
    await page.keyboard.up ( 'Space' );
    const status = page.locator ( '#status' );
    const notice = page.locator ( '#replay-preparation' );
    assert.equal ( await status.textContent(), outcome === 'crash' ? 'CRASHED' : 'SETTLING' );
    await checkGoalBeacons ( page, false );
    const countdown = page.locator ( '#playback-time' );
    const prompt    = page.getByRole ( 'button', { name: 'Press Enter to replay now' } );
    assert.ok ( await prompt.isVisible() );
    assert.ok ( await page.locator ( '#toggle-replay' ).isHidden() );
    assert.ok ( await page.locator ( '#restart-replay' ).isHidden() );
    assert.equal ( await countdown.textContent(), 'Replay in 10s' );
    assert.ok ( await notice.isHidden() );
    if ( outcome === 'crash' )
    {
        await page.keyboard.press ( 'p' );
        await page.evaluate ( () => advanceFlight ( 90 ) );
        assert.ok ( await prompt.isHidden() && await countdown.isHidden() );
        await page.keyboard.press ( 'Escape' );
        assert.equal ( await countdown.textContent(), 'Replay in 10s' );
        for ( let seconds = 9; seconds > 0; seconds-- )
        {
            await page.evaluate ( () => advanceFlight ( 60 ) );
            assert.equal ( await countdown.textContent(), 'Replay in ' + seconds + 's' );
            assert.ok ( await prompt.isVisible() );
        }
    }
    await page.keyboard.down ( 'Enter' );
    assert.ok ( await notice.isVisible() );
    assert.ok ( await prompt.isHidden() && await countdown.isHidden() );
    await page.evaluate ( () => advanceFlight ( 1 ) );
    assert.equal ( await notice.textContent(), 'Preparing replay…' );
    assert.ok ( await page.locator ( '#screen:focus' ).isVisible() );
    assert.ok ( await notice.evaluate ( element =>
    {
        const box = element.getBoundingClientRect();
        return box.width > 0 && Math.abs ( box.left + box.width / 2 - innerWidth / 2 ) <= 1 &&
            Math.abs ( box.top + box.height / 2 - innerHeight / 3 ) <= 1;
    } ) );
    await page.evaluate ( () =>
    {
        for ( let i = 0; i < 30 && document.getElementById ( 'status' ).textContent !== 'REPLAY'; i++ )
        {
            advanceFlight ( 1 );
        }
    } );
    assert.equal ( await status.textContent(), 'REPLAY' );
    assert.ok ( await notice.isHidden() );
    assert.equal ( await page.locator ( '#skip-label' ).textContent(), 'Skip replay' );
    assert.ok ( await prompt.isHidden() );
    assert.equal ( await page.locator ( '#playback-time' ).textContent(), expected.playbackTime );
    await page.keyboard.down ( 'Enter' );
    await page.keyboard.up ( 'Enter' );
    assert.ok ( await page.locator ( '#screen:focus' ).isVisible() );
    assert.equal ( await status.textContent(), 'REPLAY' );
    await page.keyboard.press ( 'Enter' );
    assert.ok ( await page.locator ( '#action:focus' ).isVisible() );
    assert.equal ( await page.locator ( '#action' ).textContent(), expected.action );
    assert.deepEqual ( await page.locator ( '#stats strong' ).allTextContents(), expected.touchdown );
    assert.deepEqual ( await page.locator ( '.replay-options button:visible' ).allTextContents(),
        [ 'Watch replay', 'Save replay (MP4)' ] );
    assert.ok ( await page.locator ( '#save-screenshot' ).isHidden() );
    if ( outcome === 'crash' )
    {
        await page.locator ( '#watch-replay' ).press ( 'Enter' );
        await page.evaluate ( () => advanceFlight ( 1 ) );
        assert.equal ( await status.textContent(), 'REPLAY' );
        await checkReplayKeys ( page, expected );
        await page.keyboard.press ( 'Enter' );
        assert.ok ( await page.locator ( '#action:focus' ).isVisible() );
    }
    await page.keyboard.press ( 'Enter' );
    assert.equal ( await status.textContent(), 'IN FLIGHT' );
    assert.equal ( await page.locator ( '#level' ).textContent(), outcome === 'landing' ? 'LEVEL 02' : 'LEVEL 01' );
}

//-------------------------------------------------------------------------------------------------

async function runFlight ( page, url, outcome, desktop )
{
    // Seed 2 starts over the middle of the deck. Seed 8 starts above the left slate ridge.
    // Brake sooner for the new raised deck and earlier still for the top of the ridge.

    const brake = outcome !== 'crash';
    const coast = outcome === 'miss' ? 411 : desktop && brake ? 418 : 428;
    await page.addInitScript ( installFlightClock, { desktop, initialSeed: outcome === 'miss' ? 8 : 2 } );
    await page.goto ( url );
    if ( desktop )
    {
        assert.ok ( await page.locator ( '#action:focus' ).isVisible() );
        assert.equal ( await page.locator ( '#action' ).textContent(), 'START' );
        await openLevelPicker ( page, 1 );
        await page.keyboard.press ( 'Escape' );
        await tabTo ( page, 'sound' );
        await page.keyboard.press ( 'Space' );
        await tabTo ( page, 'action', 'Shift+Tab' );
        await page.keyboard.press ( 'Enter' );
        assert.ok ( await page.locator ( '#screen:focus' ).isVisible() );
    }
    else
    {
        await page.locator ( '#sound' ).click();
        await page.locator ( '#action' ).click();
    }
    await page.evaluate ( frames => advanceFlight ( frames ), coast );
    if ( brake )
    {
        await page.keyboard.down ( 'Space' );
    }
    if ( desktop )
    {
        // At 13.5 and 14 seconds the approach lights would be dim and then
        // at full brightness. The two green lamps should stay steady.

        await page.evaluate ( frames => advanceFlight ( frames ), 810 - coast );
        const peaks = await checkGoalBeacons ( page, outcome === 'landing' );
        if ( outcome === 'landing' )
        {
            await page.evaluate ( () => advanceFlight ( 30 ) );
            // Fading touchdown dust can change the green channel slightly over a steady lamp.
            const later = await checkGoalBeacons ( page, true );
            assert.ok ( later.every ( ( peak, i ) => Math.abs ( peak - peaks [ i ] ) <= 3 ), 'Green lamps should stay steady' );
        }
    }
    const trace = await page.evaluate ( () => advanceFlight ( 3600, true ) );
    await page.keyboard.up ( 'Space' );
    console.log ( JSON.stringify ( trace ) );
    assert.deepEqual ( trace, ( desktop ? DESKTOP_FLIGHTS : MOBILE_FLIGHTS ) [ outcome ] );
    if ( desktop )
    {
        assert.equal ( trace.preparationFrame - trace.cutoffFrame, 10 * 60 );
        const titles = { landing: 'TOUCHDOWN', miss: 'PAD MISSED', crash: 'LANDER LOST' };
        assert.equal ( await page.locator ( '#title' ).textContent(), titles [ outcome ] );
        assert.equal ( await page.locator ( '#replay-level' ).isVisible(), outcome === 'landing' );
    }

    // Allow the game's 550 ms result input guard to expire, then check the new flight.

    await page.evaluate ( () => advanceFlight ( 36 ) );
    if ( desktop )
    {
        if ( brake )
        {
            await checkRepeatedReplay ( page, trace );
        }
        assert.ok ( await page.locator ( '#action:focus' ).isVisible() );
        if ( outcome === 'landing' )
        {
            await checkCampaignProgress ( page );
        }
        else
        {
            await page.keyboard.press ( 'Enter' );
        }
        assert.ok ( await page.locator ( '#screen:focus' ).isVisible() );
    }
    else
    {
        await page.locator ( '#action' ).click();
    }
    const next = await page.evaluate ( () => advanceFlight ( 1 ) );
    assert.equal ( next.level, outcome === 'landing' ? 'LEVEL 02' : 'LEVEL 01' );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '100%' );
    assert.ok ( await page.locator ( '#thrust' ).isEnabled() );
    if ( desktop )
    {
        await checkQuickSkip ( page, outcome, coast );
    }
}

//-------------------------------------------------------------------------------------------------

function checkFlight ( page, url, brake )
{
    return runFlight ( page, url, brake ? 'landing' : 'crash', false );
}

function checkDesktopFlight ( page, url, outcome )
{
    return runFlight ( page, url, outcome, true );
}

module.exports = { checkFlight, checkDesktopFlight, installFlightClock, openLevelPicker };
