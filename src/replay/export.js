//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Encode the recorded timeline, manage downloads and restore menu controls after export.
//-------------------------------------------------------------------------------------------------

import {
    audioContext, audioInit, audioReady, master,
    resetRecordedAudioCursor, scheduleRecordedAudio, soundEnabled,
    stopGameAudio
} from '../audio/sound.js';
import { levelNumber } from '../game/constants.js';
import { clamp } from '../game/math.js';
import { exportCanvas, renderVideoFrame } from '../render/renderer.js';
import { strobeEnabled } from '../render/strobe.js';
import { mp4FrameCount, muxReplayMp4 } from './mp4.js';
import { sampleReplayAt } from './sample.js';
import { element } from '../ui/elements.js';

let exportBusy = false;
let exportURL  = null;
// Replay video export. Render the exact recorded timeline and cached camera
// to a separate widescreen canvas, without changing the replay or game state.
const EXPORT_FPS = 30;

//-------------------------------------------------------------------------------------------------
// toBlob copies the current canvas immediately, even if replay continues during PNG encoding.

function saveScreenshot ( canvas, level )
{
    const error = element ( "screenshot-error" );
    error.hidden = true;
    canvas.toBlob ( image =>
    {
        if ( !image )
        {
            error.hidden = false;
            setTimeout ( () => error.hidden = true, 5000 );
            return;
        }
        const link    = document.createElement ( "a" );
        const address = URL.createObjectURL ( image );
        link.href     = address;
        link.download = "canyon-descent-level-" + levelNumber ( level ) + "-" + new Date().toISOString().replace ( /[:.]/g, "-" ) + ".png";
        link.click();

        // Give the browser time to start the download before releasing the temporary URL.

        setTimeout ( () => URL.revokeObjectURL ( address ), 10000 );
    }, "image/png" );
}

//-------------------------------------------------------------------------------------------------
function clearReplayDownload ()
{
    if ( exportURL )
    {
        URL.revokeObjectURL ( exportURL );
        element ( "export-download" ).removeAttribute ( "href" );
        exportURL = null;
    }
    element ( "export-status" ).hidden   = true;
    element ( "export-download" ).hidden = true;
}

//-------------------------------------------------------------------------------------------------
function exportStatus ( message )
{
    const status = element ( "export-status" );
    if ( status.textContent !== message )
    {
        status.textContent = message;
    }
    status.hidden = false;
}

//-------------------------------------------------------------------------------------------------
function exportProgress ( fraction )
{
    const percent = Math.round ( clamp ( fraction, 0, 1 ) * 100 );
    exportStatus ( "Creating MP4… " + percent + "% · Keep this screen open." );
}

//-------------------------------------------------------------------------------------------------
function exportSleep ( milliseconds = 0 )
{
    return new Promise ( resolve => setTimeout ( resolve, milliseconds ) );
}

//-------------------------------------------------------------------------------------------------
async function exportTimeout ( promise, milliseconds, message )
{
    let timer;
    try
    {
        return await Promise.race ( [ promise, new Promise ( ( _, reject ) =>
        {
            timer = setTimeout ( () => reject ( new Error ( message ) ), milliseconds );
        } ) ] );
    }
    finally
    {
        clearTimeout ( timer );
    }
}

//-------------------------------------------------------------------------------------------------
function checkExportVisible ()
{
    if ( document.hidden )
    {
        throw new Error ( "Keep this screen open while creating the video, then try again." );
    }
}

//-------------------------------------------------------------------------------------------------
async function isMp4 ( blob )
{
    if ( !blob || blob.size < 16 )
    {
        return false;
    }
    const header = new Uint8Array ( await blob.slice ( 0, 12 ).arrayBuffer() );
    return String.fromCharCode ( ...header.subarray ( 4, 8 ) ) === "ftyp";
}

//-------------------------------------------------------------------------------------------------
function nativeMP4Types ( withAudio )
{
    const recorderType = window.MediaRecorder;
    if ( !recorderType || typeof recorderType.isTypeSupported !== "function" )
    {
        return [];
    }
    const types = withAudio ? [ "video/mp4;codecs=avc1.420028,mp4a.40.2", "video/mp4;codecs=avc1,mp4a.40.2", "video/mp4" ] : [
        "video/mp4;codecs=avc1.420028", "video/mp4;codecs=avc1", "video/mp4"
    ];
    return types.filter ( type => recorderType.isTypeSupported ( type ) );
}

//-------------------------------------------------------------------------------------------------
async function recordNativeMP4 ( playback, withAudio, instruments )
{
    const surface = exportCanvas();
    if ( typeof surface.captureStream !== "function" )
    {
        throw new Error ( "Canvas recording unavailable." );
    }
    const types = nativeMP4Types ( withAudio );
    if ( !types.length )
    {
        throw new Error ( "Native MP4 recording unavailable." );
    }
    const videoContext = surface.getContext ( "2d",
    {
        alpha: false
    } );
    renderVideoFrame ( playback, 0, videoContext, instruments );
    const stream    = surface.captureStream ( EXPORT_FPS );
    let destination = null;
    let muted       = false;
    let recorder    = null;
    let finish      = null;
    let parts       = [];
    let hasAudio    = false;
    try
    {
        stopGameAudio();
        if ( !stream.getVideoTracks().length )
        {
            throw new Error ( "Canvas video track unavailable." );
        }
        if ( withAudio && audioContext && master && typeof audioContext.createMediaStreamDestination === "function" )
        {
            if ( audioContext.state === "suspended" || audioContext.state === "interrupted" )
            {
                await exportTimeout ( audioContext.resume(), 2000, "Audio could not resume." );
            }
            if ( audioReady() )
            {
                destination = audioContext.createMediaStreamDestination();
                master.connect ( destination );

                // Capture just the game's synthesized effects, never the microphone.

                master.disconnect ( audioContext.destination );
                muted = true;
                for ( const track of destination.stream.getAudioTracks() )
                {
                    stream.addTrack ( track );
                }
                hasAudio = stream.getAudioTracks().length > 0;
            }
        }
        if ( withAudio && !hasAudio )
        {
            throw new Error ( "Replay audio recording unavailable." );
        }
        for ( const mimeType of types )
        {
            try
            {
                recorder = new window.MediaRecorder ( stream,
                {
                    mimeType,
                    videoBitsPerSecond: 3000000,
                    audioBitsPerSecond: 96000
                } );
                finish = new Promise ( resolve =>
                {
                    recorder.ondataavailable = event =>
                    {
                        if ( event.data?.size )
                        {
                            parts.push ( event.data );
                        }
                    };
                    recorder.onstop = () => resolve (
                    {
                        blob: new Blob ( parts,
                        {
                            type: "video/mp4"
                        } )
                    } );
                    recorder.onerror = event => resolve (
                    {
                        error: event.error || new Error ( "MP4 recording failed." )
                    } );
                } );
                recorder.start ( 500 );
                break;
            }
            catch ( _ )
            {
                recorder = null;
                finish   = null;
                parts    = [];
            }
        }
        if ( !recorder )
        {
            throw new Error ( "Could not start MP4 recorder." );
        }
        let previousFrame = -1;
        const cursor      = {};
        resetRecordedAudioCursor ( playback, cursor, 0 );

        // Use the same endpoint for silent and voiced replays, even if a
        // piece of wreckage makes a sound on the last tick.

        const started    = performance.now();
        const duration   = Math.max ( playback.duration, 1 / EXPORT_FPS );
        const audioStart = audioContext?.currentTime ?? 0;
        while ( true )
        {
            checkExportVisible();
            if ( recorder.state !== "recording" )
            {
                throw new Error ( "MP4 recording ended unexpectedly." );
            }
            const elapsed    = Math.min ( duration, ( performance.now() - started ) / 1000 );
            const frameIndex = Math.floor ( elapsed * EXPORT_FPS );
            if ( frameIndex !== previousFrame || elapsed >= duration )
            {
                previousFrame  = frameIndex;
                const snapshot = sampleReplayAt ( playback, Math.min ( playback.end, playback.start + elapsed ) );
                if ( hasAudio )
                {
                    scheduleRecordedAudio ( playback, cursor, elapsed, Math.min ( playback.end, playback.start + elapsed + .12 ), t =>
                        audioStart + t - playback.start, snapshot );
                }
                renderVideoFrame ( playback, elapsed, videoContext, instruments, snapshot );
                exportProgress ( elapsed / duration );
            }
            if ( elapsed >= duration )
            {
                break;
            }
            await exportSleep ( Math.max ( 1, ( frameIndex + 1 ) * 1000 / EXPORT_FPS - ( performance.now() - started ) ) );
        }
        if ( hasAudio )
        {
            stopGameAudio();
        }
        await exportSleep ( 100 );
        recorder.stop();
        const result = await exportTimeout ( finish, 15000, "MP4 recorder did not finish." );
        if ( result.error )
        {
            throw result.error;
        }
        if ( !await isMp4 ( result.blob ) )
        {
            throw new Error ( "Recorder did not produce an MP4 file." );
        }
        return {
            blob: result.blob,
            hasAudio
        };
    }
    finally
    {
        if ( recorder && recorder.state !== "inactive" )
        {
            try
            {
                recorder.stop();
            }
            catch ( _ )
            {}
        }
        if ( hasAudio )
        {
            stopGameAudio();
        }
        if ( destination )
        {
            try
            {
                master.disconnect ( destination );
            }
            catch ( _ )
            {}
        }
        // Audio setup can fail before the new track is added to the canvas stream.

        const tracks = new Set ( [ ...stream.getTracks(), ...( destination?.stream.getTracks() ?? [] ) ] );
        for ( const track of tracks )
        {
            track.stop();
        }
        if ( muted )
        {
            master.connect ( audioContext.destination );
        }
    }
}

//-------------------------------------------------------------------------------------------------
async function encodeReplayMP4 ( playback, instruments )
{
    const Encoder = window.VideoEncoder;
    const Frame   = window.VideoFrame;
    if ( !Encoder || !Frame || typeof Encoder.isConfigSupported !== "function" )
    {
        throw new Error ( "H.264 encoding unavailable." );
    }
    const surface      = exportCanvas();
    const videoContext = surface.getContext ( "2d",
    {
        alpha: false
    } );
    let config = null;
    for ( const codec of [ "avc1.420028", "avc1.4d4028", "avc1.640028" ] )
    {
        try
        {
            const candidate = {
                codec,
                width: surface.width,
                height: surface.height,
                bitrate: 3000000,
                framerate: EXPORT_FPS,
                avc:
                {
                    format: "avc"
                },
                latencyMode: "realtime"
            };
            const support = await exportTimeout ( Encoder.isConfigSupported ( candidate ), 2000, "Encoder check timed out." );
            if ( support.supported )
            {
                config = candidate;
                break;
            }
        }
        catch ( _ )
        {}
    }
    if ( !config )
    {
        throw new Error ( "H.264 encoding unavailable at replay resolution." );
    }
    let failure   = null;
    let avcC      = null;
    const samples = [];
    const encoder = new Encoder (
    {
        output ( chunk, metadata )
        {
            const description = metadata?.decoderConfig?.description;
            if ( description )
            {
                const next = new Uint8Array ( description ).slice();
                if ( avcC && ( next.length !== avcC.length || next.some ( ( byte, i ) => byte !== avcC [ i ] ) ) )
                {
                    failure = new Error ( "H.264 configuration changed mid-video." );
                }
                avcC = next;
            }
            const data = new Uint8Array ( chunk.byteLength );
            chunk.copyTo ( data );
            samples.push (
            {
                data,
                type: chunk.type,
                timestamp: chunk.timestamp
            } );
        },
        error ( error )
        {
            failure = error;
        }
    } );
    // Each frame covers the interval starting at its timestamp.

    const total = mp4FrameCount ( playback.duration, EXPORT_FPS );
    try
    {
        encoder.configure ( config );
        for ( let i = 0; i < total; i++ )
        {
            if ( failure )
            {
                throw failure;
            }
            checkExportVisible();
            renderVideoFrame ( playback, i / EXPORT_FPS, videoContext, instruments );
            const timestamp = Math.round ( i * 1000000 / EXPORT_FPS );
            const frameEnd  = Math.min ( playback.duration, ( i + 1 ) / EXPORT_FPS );
            const duration  = Math.round ( frameEnd * 1000000 ) - timestamp;
            const frame     = new Frame ( surface,
            {
                timestamp,
                duration
            } );
            try
            {
                encoder.encode ( frame,
                {
                    keyFrame: i % 60 === 0
                } );
            }
            finally
            {
                frame.close();
            }
            if ( encoder.encodeQueueSize > 8 )
            {
                await exportTimeout ( encoder.flush(), 15000, "Video encoder stalled." );
            }
            if ( i % 6 === 0 )
            {
                exportProgress ( i / total );
                await exportSleep();
            }
        }
        await exportTimeout ( encoder.flush(), 15000, "Video encoder stalled." );
        if ( failure )
        {
            throw failure;
        }
        if ( samples.length !== total || samples.some ( ( sample, i ) => sample.timestamp !== Math.round ( i * 1000000 / EXPORT_FPS ) ) )
        {
            throw new Error ( "Encoder skipped or reordered video frames." );
        }
        return {
            blob: muxReplayMp4 ( samples, avcC, surface.width, surface.height, EXPORT_FPS, playback.duration ),
            hasAudio: false
        };
    }
    finally
    {
        if ( encoder.state !== "closed" )
        {
            encoder.close();
        }
    }
}

//-------------------------------------------------------------------------------------------------
function offerReplayDownload ( playback, result )
{
    clearReplayDownload();
    exportURL     = URL.createObjectURL ( result.blob );
    const link    = element ( "export-download" );
    link.href     = exportURL;
    link.download = "canyon-descent-level-" + levelNumber ( playback.exportLevel ) + "-" + playback.result.kind + "-" + new Date().toISOString().replace ( /[:.]/g, "-" ) + ".mp4";
    link.hidden   = false;
    exportStatus ( "MP4 ready · " + ( result.blob.size / 1048576 ).toFixed ( 1 ) + " MB" + ( result.hasAudio ? " · with sound" :
        " · video only" ) + ". If the download does not start, tap below." );

    // The visible link also works when the browser blocks an automatic download.

    link.click();
}

//-------------------------------------------------------------------------------------------------
async function createReplayVideo ( playback, level, instruments )
{
    exportBusy    = true;
    const buttons = [ "action", "replay-level", "watch-replay", "save-replay", "menu", "sound", "av-sync",
                      "hud-toggle", "flip-instruments", "strobe", "fullscreen", "help" ].map ( element );
    buttons.forEach ( button => button.disabled = true );
    element ( "save-replay" ).textContent = "CREATING MP4…";
    clearReplayDownload();
    exportProgress ( 0 );
    playback.exportLevel = level;
    try
    {
        audioInit();
        let result = null;

        // Native recording can include the original sound effects. Otherwise
        // use WebCodecs with a deterministic, frame-by-frame video-only MP4.

        if ( soundEnabled )
        {
            try
            {
                result = await recordNativeMP4 ( playback, true, instruments );
            }
            catch ( error )
            {
                checkExportVisible();
            }
        }
        if ( !result )
        {
            try
            {
                result = await encodeReplayMP4 ( playback, instruments );
            }
            catch ( error )
            {
                checkExportVisible();
            }
        }
        if ( !result )
        {
            try
            {
                result = await recordNativeMP4 ( playback, false, instruments );
            }
            catch ( error )
            {
                checkExportVisible();
            }
        }
        if ( !result )
        {
            throw new Error ( document.hidden ? "Keep this screen open while exporting, then try again." :
                "MP4 export is not available in this browser. Try opening the file in an up-to-date Chrome or Edge browser." );
        }
        return { ...result, strobeEnabled, ...instruments };
    }
    catch ( error )
    {
        exportStatus ( error.message || "Could not save the MP4. Please try again." );
    }
    finally
    {
        exportBusy = false;
        buttons.forEach ( button => button.disabled = false );
        element ( "save-replay" ).textContent = "Save replay (MP4)";
        element ( "save-replay" ).focus();
    }
}

//-------------------------------------------------------------------------------------------------
async function saveReplayVideo ( playback, level, instruments )
{
    // A silent fallback must retry audio, and every visible setting must match the saved frames.

    const video = playback.exportVideo;
    if ( !video || video.hasAudio !== soundEnabled || video.strobeEnabled !== strobeEnabled ||
         video.hudEnabled !== instruments.hudEnabled || video.instrumentsFlipped !== instruments.instrumentsFlipped )
    {
        playback.exportVideo = await createReplayVideo ( playback, level, instruments );
    }
    if ( playback.exportVideo )
    {
        try
        {
            offerReplayDownload ( playback, playback.exportVideo );
        }
        catch ( error )
        {
            exportStatus ( "MP4 created, but the download could not start. Tap Save Replay again." );
        }
    }
}

export { clearReplayDownload, exportBusy, saveReplayVideo, saveScreenshot };
