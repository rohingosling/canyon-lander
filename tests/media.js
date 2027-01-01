//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Check saved MP4 instruments, crash timing, export recovery and resource cleanup.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import flights from './desktop.json' with { type: 'json' };

const IMPACT_SECONDS = flights.crash.cutoffFrame / 60;
const REPLAY_SECONDS = IMPACT_SECONDS + 5;

// FFmpeg can recover from a malformed decoder record, log an error and still exit successfully.

function inspectMedia ( program, parameters, encoding = 'utf8' )
{
    const result = spawnSync ( program, [ '-v', 'error', ...parameters ], { encoding } );
    if ( result.error )
    {
        throw result.error;
    }
    const errors = result.stderr.toString().trim();
    assert.equal ( result.status, 0, errors );
    assert.equal ( errors, '', program + ' reported a decoding error' );
    return result.stdout;
}

//-------------------------------------------------------------------------------------------------
// Sample the sides of all seven rims one second into the exported flight. Look for narrow
// bright strokes against the darker faces, allowing for H.264 blur and antialiasing.

function checkVideoInstruments ( file, instruments )
{
    const pixels = inspectMedia ( 'ffmpeg', [
        '-ss', '1', '-i', file, '-an', '-frames:v', '1', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'
    ], null );
    assert.equal ( pixels.length, 1280 * 720 );
    // At one second both bars are full even with the optional instruments hidden.

    for ( const start of [ 912, 1138 ] )
    {
        for ( let i = 0; i < 10; i++ )
        {
            assert.ok ( pixels [ 42 * 1280 + start + 12 * i + 5 ] > 85, 'Missing MP4 telemetry block' );
        }
    }
    const radius = 55;
    const dials  = [
        [ 'Fuel',   72, 394 ], [ 'Drift',      72, 521 ], [ 'Attitude',          72, 648 ],
        [ 'VOR',  1208, 394 ], [ 'Altitude', 1208, 521 ], [ 'Vertical speed', 1208, 648 ],
        [ 'ADF',  1208, 267 ]
    ];

    function rimAt ( index, inward )
    {
        const peak = Math.max ( pixels [ index - inward ], pixels [ index ], pixels [ index + inward ] );
        return peak > 90 && peak > pixels [ index + inward * 4 ] + 40;
    }

    for ( const [ name, x, y ] of dials )
    {
        let markings = 0;
        for ( let row = -32; row < 32; row++ )
        {
            const extent = Math.round ( Math.sqrt ( radius ** 2 - row ** 2 ) );
            for ( const side of [ -1, 1 ] )
            {
                if ( rimAt ( ( y + row ) * 1280 + x + side * extent, -side ) )
                {
                    markings++;
                }
            }
        }
        assert.ok ( instruments === 'hidden' ? markings < 20 : markings > 40,
            `MP4 ${ instruments } ${ name } at (${ x }, ${ y }) has ${ markings } of 128 rim samples` );

        // The top of the fourth dial sits at row 212, clear of the 72-pixel
        // telemetry strip. Check the decoded arc for clipping by the strip.

        if ( name === 'ADF' )
        {
            let arc = 0;
            for ( let column = -32; column < 32; column++ )
            {
                const extent = Math.round ( Math.sqrt ( radius ** 2 - column ** 2 ) );
                if ( rimAt ( ( y - extent ) * 1280 + x + column, 1280 ) )
                {
                    arc++;
                }
            }
            assert.ok ( instruments === 'hidden' ? arc < 10 : arc > 20,
                `MP4 ${ instruments } ADF has ${ arc } of 64 top rim samples` );
        }
    }

    // Sample the straight edges of both rounded bezels opposite the ADF.
    // The 14-pixel gap between them must stay clear of a centre divider.

    function borderSamples ( row, inward )
    {
        let markings = 0;
        for ( let x = 28; x < 116; x++ )
        {
            if ( rimAt ( row * 1280 + x, inward ) )
            {
                markings++;
            }
        }
        return markings;
    }

    for ( const [ row, inward ] of [ [ 212, 1280 ], [ 259, -1280 ], [ 274, 1280 ], [ 321, -1280 ] ] )
    {
        const markings = borderSamples ( row, inward );
        assert.ok ( instruments === 'hidden' ? markings < 20 : markings > 60,
            `MP4 ${ instruments } annunciators at row ${ row } have ${ markings } of 88 border samples` );
    }
    assert.ok ( borderSamples ( 267, 1280 ) < 20, `MP4 ${ instruments } has a divider between the annunciators` );

    // Seed 2 stays 1.60 m left of the pad. The VOR bar should be about 6 pixels
    // right of centre in cockpit view and the same distance left when flipped.

    if ( instruments !== 'hidden' )
    {
        let difference = 0;
        for ( let y = 378; y < 388; y++ )
        {
            difference += pixels [ y * 1280 + 1214 ] - pixels [ y * 1280 + 1201 ];
        }
        const contrast = difference / 10;
        assert.ok ( instruments === 'flipped' ? contrast < -60 : contrast > 60,
            `MP4 ${ instruments } VOR bar contrast was ${ contrast }` );

        // Four seconds after this upright crash the cabin has rolled about 90° left.
        // The dial's shaded ground is now on the right, or the left in cockpit view.
        const attitude = inspectMedia ( 'ffmpeg', [
            '-ss', String ( IMPACT_SECONDS + 4 ), '-i', file, '-an', '-frames:v', '1',
            '-vf', 'crop=80:40:32:628', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'
        ], null );
        assert.equal ( attitude.length, 80 * 40 );
        let groundContrast = 0;
        for ( let row = 0; row < 40; row++ )
        {
            for ( let column = 5; column < 15; column++ )
            {
                groundContrast += attitude [ row * 80 + 79 - column ] - attitude [ row * 80 + column ];
            }
        }
        groundContrast /= 400;
        assert.ok ( instruments === 'flipped' ? groundContrast > 20 : groundContrast < -20,
            `MP4 ${ instruments } cabin roll contrast was ${ groundContrast }` );
    }
}

//-------------------------------------------------------------------------------------------------
// Seed 2 coasts in silence to the pad. Its impact produces a full-screen flash and the first
// sound. Use decoded presentation times, since native recorders can drop or duplicate frames.
//-------------------------------------------------------------------------------------------------

function inspectDownload ( file, sound, instruments )
{
    const metadata = JSON.parse ( inspectMedia ( 'ffprobe', [
        '-show_entries', 'format=duration,size,format_name:stream=codec_type,codec_name,width,height,sample_rate',
        '-of', 'json', file
    ] ) );
    const video = metadata.streams.find ( stream => stream.codec_type === 'video' );
    const audio = metadata.streams.find ( stream => stream.codec_type === 'audio' );
    assert.match ( metadata.format.format_name, /\bmp4\b/ );
    assert.equal ( video.codec_name, 'h264' );
    assert.equal ( video.width, 1280 );
    assert.equal ( video.height, 720 );
    assert.equal ( Boolean ( audio ), sound );

    // Both audio modes use the same replay window. Allow a short native recorder drain.

    const extraSeconds = Number ( metadata.format.duration ) - REPLAY_SECONDS;
    assert.ok ( extraSeconds >= -.15 && extraSeconds <= .25, JSON.stringify ( metadata ) );

    checkVideoInstruments ( file, instruments );

    // Preserve variable frame timestamps. Rounding to the output's nominal frame rate can
    // collapse two distinct presentation times into one timestamp in FFmpeg's null muxer.

    const decode = ( stream, filter ) => inspectMedia ( 'ffmpeg', [
        '-xerror', '-i', file, '-map', '0:' + stream, '-' + stream + 'f', filter,
        ...( stream === 'v' ? [ '-fps_mode', 'passthrough', '-enc_time_base', 'demux' ] : [] ), '-f', 'null', '-'
    ] );

    // Average luma rises abruptly with the orange crash overlay. Use the largest increase so
    // camera movement and the lander's roof strobe cannot be mistaken for the impact.

    const levels = decode ( 'v', 'scale=32:18:flags=area,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-' );
    const frames = [ ...levels.matchAll ( /pts_time:([\d.]+)\s+lavfi\.signalstats\.YAVG=([\d.]+)/g ) ];
    assert.ok ( frames.length > 30, 'Expected decoded replay frames' );
    let rise  = 0;
    let flash = null;
    for ( let i = 1; i < frames.length; i++ )
    {
        assert.ok ( Number ( frames [ i ] [ 1 ] ) > Number ( frames [ i - 1 ] [ 1 ] ), 'Out-of-order video frame' );
        const change = Number ( frames [ i ] [ 2 ] ) - Number ( frames [ i - 1 ] [ 2 ] );
        if ( change > rise )
        {
            rise  = change;
            flash = Number ( frames [ i ] [ 1 ] );
        }
    }
    assert.ok ( rise > 12 && Math.abs ( flash - IMPACT_SECONDS ) < .15, JSON.stringify ( { rise, flash } ) );
    const timing = { flash };
    if ( sound )
    {
        const silence            = decode ( 'a', 'silencedetect=noise=-36dB:duration=1,ametadata=print:file=-' );
        timing.cue               = Number ( silence.match ( /lavfi\.silence_end=([\d.]+)/ )?.[ 1 ] );
        timing.audioMinusFlashMs = Math.round ( ( timing.cue - flash ) * 1000 );

        // Allow three target frames for capture scheduling, frame quantization and audio priming.

        assert.ok ( Math.abs ( timing.audioMinusFlashMs ) <= 100, JSON.stringify ( timing ) );
    }
    console.log ( JSON.stringify ( { ...metadata, instruments, frames: frames.length, ...timing } ) );
}

//-------------------------------------------------------------------------------------------------
// Count real canvas streams and URL revocations without substituting an encoder. The denial case
// simulates a browser advertising MP4 but refusing canvas capture, even on hosts without a recorder.
//-------------------------------------------------------------------------------------------------

function observeExport ()
{
    let seed = 2;
    Math.random = () =>
    {
        seed = ( Math.imul ( 1664525, seed ) + 1013904223 ) >>> 0;
        return seed / 4294967296;
    };

    const recorder      = window.MediaRecorder;
    const encoder       = window.VideoEncoder;
    const captureStream = HTMLCanvasElement.prototype.captureStream;
    const revoke        = URL.revokeObjectURL;
    const streams       = [];
    const revoked       = new Set();
    window.denials      = 0;

    URL.revokeObjectURL = address =>
    {
        revoked.add ( address );
        revoke.call ( URL, address );
    };
    window.exportReleased = address => revoked.has ( address );
    window.tracksStopped  = () => streams.every ( stream => stream.getTracks().every ( track => track.readyState === 'ended' ) );
    window.exportMode = mode =>
    {
        window.MediaRecorder = mode === 'unsupported' ? undefined : recorder;
        window.VideoEncoder  = mode === 'unsupported' || mode === 'native' ? undefined : encoder;
        if ( mode === 'denied' )
        {
            window.MediaRecorder = { isTypeSupported: () => true };
            HTMLCanvasElement.prototype.captureStream = () =>
            {
                window.denials++;
                throw new DOMException ( 'Canvas capture denied', 'NotAllowedError' );
            };
            return;
        }
        HTMLCanvasElement.prototype.captureStream = captureStream && function ( ...parameters )
        {
            const stream = captureStream.apply ( this, parameters );
            streams.push ( stream );
            return stream;
        };
    };
    window.exportMode ( 'normal' );
}

//-------------------------------------------------------------------------------------------------

async function saveReplay ( page, mode, expected, instruments = 'flipped' )
{
    await page.evaluate ( mode => window.exportMode ( mode ), mode );
    const previous  = await page.locator ( '#export-download' ).getAttribute ( 'href' );
    const downloads = [];
    const collect   = download => downloads.push ( download );
    page.on ( 'download', collect );
    try
    {
        await page.locator ( '#save-replay' ).press ( 'Enter' );
        await page.waitForFunction ( () => !document.getElementById ( 'save-replay' ).disabled &&
            !document.getElementById ( 'export-status' ).hidden, null, { timeout: 120000 } );
        const status = await page.locator ( '#export-status' ).textContent();
        const link   = page.locator ( '#export-download' );
        console.log ( mode, status );
        assert.ok ( await page.locator ( '#save-replay:focus' ).isVisible() );
        assert.equal ( await page.locator ( '#action:disabled, #replay-level:disabled, #watch-replay:disabled, #menu:disabled, #sound:disabled, ' +
            '#av-sync:disabled, #hud-toggle:disabled, #flip-instruments:disabled, #strobe:disabled, #fullscreen:disabled, #help:disabled' ).count(), 0 );
        assert.ok ( await page.evaluate ( () => window.tracksStopped() ), 'Recording track still active' );
        if ( previous )
        {
            assert.ok ( await page.evaluate ( address => window.exportReleased ( address ), previous ) );
        }
        if ( await link.isHidden() )
        {
            assert.match ( status, /MP4 export is not available/ );
            assert.equal ( downloads.length, 0 );
            assert.ok ( expected === 'unsupported' || expected === 'optional', status );
            return 'unsupported';
        }

        const output = status.includes ( 'with sound' ) ? 'sound' : 'silent';
        assert.match ( status, /with sound|video only/ );
        if ( expected !== 'optional' )
        {
            assert.equal ( output, expected );
        }
        const download = downloads [ 0 ] ?? await page.waitForEvent ( 'download', { timeout: 10000 } );
        assert.match ( download.suggestedFilename(), /^canyon-descent-level-01-crash-.*\.mp4$/ );
        inspectDownload ( await download.path(), output === 'sound', instruments );
        return output;
    }
    finally
    {
        page.off ( 'download', collect );
    }
}

//-------------------------------------------------------------------------------------------------

async function toggleExportSetting ( page, selector )
{
    const link     = page.locator ( '#export-download' );
    const previous = await link.getAttribute ( 'href' );
    await page.locator ( selector ).press ( 'Enter' );
    if ( previous )
    {
        assert.ok ( await page.evaluate ( address => window.exportReleased ( address ), previous ) );
        assert.ok ( await link.isHidden() );
        assert.equal ( await link.getAttribute ( 'href' ), null );
    }
}

//-------------------------------------------------------------------------------------------------

export async function checkDesktopExport ( page, url, toggleSound )
{
    await page.emulateMedia ( { reducedMotion: 'no-preference' } );
    await page.addInitScript ( observeExport );
    await page.goto ( url );
    await page.locator ( '#action' ).press ( 'Enter' );
    await page.waitForFunction ( () => document.getElementById ( 'status' ).textContent === 'REPLAY', null, { timeout: 60000 } );
    if ( toggleSound )
    {
        await page.waitForFunction ( () => document.getElementById ( 'progress' ).valueAsNumber > 5 );
        await page.keyboard.press ( 'Space' );
        assert.equal ( await page.locator ( '#status' ).textContent(), 'PAUSED' );
        const frozen = await page.locator ( '#playback-time' ).textContent();
        await page.waitForTimeout ( 250 );
        assert.equal ( await page.locator ( '#playback-time' ).textContent(), frozen );

        // Resume halfway through the audible replay. The saved MP4 must still
        // start at launch and contain the crash at its original time.

        const timeline = page.locator ( '#progress' );
        await timeline.click();
        assert.ok ( Math.abs ( await timeline.evaluate ( input => input.valueAsNumber ) - 50 ) < 1 );
        await page.keyboard.press ( 'ArrowLeft' );
        assert.ok ( await timeline.evaluate ( input => input.valueAsNumber ) < 45 );
        await page.keyboard.press ( 'ArrowRight' );
        assert.ok ( Math.abs ( await timeline.evaluate ( input => input.valueAsNumber ) - 50 ) < 1 );
        assert.equal ( await page.locator ( '#status' ).textContent(), 'PAUSED' );
        await page.keyboard.press ( 'Space' );
    }
    else
    {
        await page.locator ( '#skip' ).click();
    }
    const watch = page.locator ( '#watch-replay' );
    await watch.waitFor ( { timeout: 60000 } );
    assert.equal ( await page.locator ( '#title' ).textContent(), 'LANDER LOST' );
    const readings = page.locator ( '#stats strong' );
    assert.deepEqual ( await readings.allTextContents(), flights.crash.touchdown );
    assert.ok ( await page.locator ( '#hud-toggle' ).isVisible() );
    assert.ok ( await page.locator ( '#flip-instruments' ).isVisible() );

    // Chrome and Edge must retain the known working encoders. Other engines may report MP4
    // unavailable, but must still restore every control, replay the result and allow a retry.

    const chromium = page.context().browser().browserType().name() === 'chromium';
    if ( !toggleSound )
    {
        await saveReplay ( page, 'unsupported', 'unsupported' );
        await watch.press ( 'Enter' );
        await page.locator ( '#screen' ).dblclick();
        await watch.waitFor();
        assert.deepEqual ( await readings.allTextContents(), flights.crash.touchdown );
        const fallback = await saveReplay ( page, 'denied', chromium ? 'silent' : 'optional' );
        assert.notEqual ( fallback, 'sound' );
        assert.ok ( await page.evaluate ( () => window.denials > 0 ) );
    }

    const result = await saveReplay ( page, 'normal', chromium ? 'sound' : 'optional' );
    if ( toggleSound )
    {
        const expected = result === 'unsupported' ? 'optional' : 'silent';
        await toggleExportSetting ( page, '#sound' );
        const muted = await saveReplay ( page, chromium ? 'native' : 'normal', expected );
        assert.notEqual ( muted, 'sound' );

        // Change one setting per save. The decoded frames will expose a stale cached
        // video even if the original download link was correctly revoked.

        await toggleExportSetting ( page, '#flip-instruments' );
        await saveReplay ( page, 'normal', expected, 'cockpit' );
        await toggleExportSetting ( page, '#hud-toggle' );
        await saveReplay ( page, 'normal', expected, 'hidden' );
    }
    else if ( result === 'sound' )
    {
        // With encoders unavailable, a stale video would still download if the cache
        // ignored a change to the strobe while Sound remained on.

        await toggleExportSetting ( page, '#strobe' );
        await saveReplay ( page, 'unsupported', 'unsupported' );
    }
    const address = await page.locator ( '#export-download' ).getAttribute ( 'href' );
    await page.locator ( '#action' ).press ( 'Enter' );
    assert.ok ( await page.locator ( '#thrust' ).isEnabled() );
    assert.equal ( await page.locator ( '#fuel' ).textContent(), '100%' );
    if ( address )
    {
        assert.ok ( await page.evaluate ( address => window.exportReleased ( address ), address ) );
    }
}
