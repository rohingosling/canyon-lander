//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Connect controls, simulation, presentation clocks, menus and replays.
//-------------------------------------------------------------------------------------------------

import {
    audioClockMapping, audioInit, audioReady, audioUpdate, beginReplayAudio,
    playEffect, scheduleReplayAudio,
    soundEnabled, stopEngineAudio, stopGameAudio, toggleSound
} from './audio/sound.js';
import { REFUEL_RATE, REPAIR_RATE, STEP, levelNumber } from './game/constants.js';
import { DIFFICULTIES } from './game/difficulty.js';
import { clamp, seeded } from './game/math.js';
import { clearControls, readActions, setControlsEnabled } from './input/controls.js';
import { installShortcuts } from './input/shortcuts.js';
import { CAMPAIGN } from './levels/campaign.js';
import { PROGRESS_KEY, highestUnlockedLevel, unlockNextLevel } from './levels/progress.js';
import { drawFlightInstruments } from './render/instruments.js';
import {
    canvas, drawMenuModel, fitCanvas, prepareReplay,
    renderReplay, renderScene, setLevel
} from './render/renderer.js';
import { strobeEnabled, toggleStrobe } from './render/strobe.js';
import { clearReplayDownload, exportBusy, saveReplayVideo, saveScreenshot } from './replay/export.js';
import { captureScene, createRecording } from './replay/recording.js';
import { sampleReplayAt } from './replay/sample.js';
import { flightActive } from './simulation/contacts.js';
import { generateTerrain } from './simulation/terrain.js';
import { MAX_FRAME_STEPS, advanceWorld, aftermathComplete, createWorld, liveAftermathActive, resultReadyForReplay } from './simulation/world.js';
import { displayDialog, displayHUD, displayResumeLevel, displaySession } from './ui/dialog.js';
import { element } from './ui/elements.js';
import { installFullscreen } from './ui/fullscreen.js';
import { flightGauges } from './ui/gauges.js';
import { createInstrumentNeedles } from './ui/instrument-needles.js';
import { startFlightLog } from '../tools/flight-log.js';

let world;
let recorder;
let flightLog;
let replayDisplay;
let hudEnabled         = true;
let instrumentsFlipped = true;

let replay        = null;
let aftermathSkip = null;
let pausedFrom    = "flight";
let difficultyKey = "easy";
let lastFrameTime = 0;

const MISSION_TEXT = element ( "message" ).textContent;
const START_LABEL  = element ( "action" ).textContent;

//-------------------------------------------------------------------------------------------------
function controlsEnabled ( enabled )
{
    setControlsEnabled ( enabled );
    if ( !enabled && !liveAudioBatch )
    {
        audioUpdate ( false, false );
    }
}

//-------------------------------------------------------------------------------------------------
function showDialog ( ...content )
{
    controlsEnabled ( false );
    updateLiveSyncButton();
    displayDialog ( world.mode, replay, ...content );
    render();
}

//-------------------------------------------------------------------------------------------------
function recordSnapshot ( force = false )
{
    recorder.recordSnapshot ( world, force );
}

//-------------------------------------------------------------------------------------------------
function selectDifficulty ( key )
{
    if ( world.mode !== "ready" || !Object.prototype.hasOwnProperty.call ( DIFFICULTIES, key ) )
    {
        return;
    }
    difficultyKey = key;
    world.rules   = DIFFICULTIES [ key ];
    for ( const id of Object.keys ( DIFFICULTIES ) )
    {
        element ( "difficulty-" + id ).setAttribute ( "aria-pressed", String ( id === key ) );
    }
    const details = world.rules.detail + " " + world.rules.fuelCapacity + " fuel units.";
    element ( "difficulty-detail" ).textContent = details;
    element ( "limits" ).textContent            = world.rules.name + " · " + details;
    if ( world.ship )
    {
        world.ship.capacity = world.rules.fuelCapacity;
        world.ship.fuel     = world.ship.capacity;
    }
    displayHUD ( world, world.ship, flightGauges ( world.ship, world.recordClock ) );
}

let replayGestureUntil = -Infinity;
let lastAftermathPress = -Infinity;
// Live A/V synchronization is a presentation buffer only. Physics, collision
// detection and input are still processed immediately at their existing rate.
// Both engine changes and one-shots share each frame's audio output timestamp.
const LIVE_SYNC_CAP         = .35;
const DISPLAY_LEAD          = .008;
const AUDIO_SCHEDULING_LEAD = .008;
let liveSyncEnabled         = true;
let liveFrames              = [];
let liveDisplay             = null;
let liveDelay               = 0;
let liveFinishAt            = null;
let liveAudioBatch          = null;
let lastLiveDelay           = 0;

//-------------------------------------------------------------------------------------------------
function resetLivePresentation ()
{
    liveFrames         = [];
    liveDisplay        = null;
    liveDelay          = 0;
    liveFinishAt       = null;
    liveAudioBatch     = null;
}

//-------------------------------------------------------------------------------------------------
function captureLiveScene ( due )
{
    const ledgeRest = world.ledgeRest && { ...world.ledgeRest };
    return { ...captureScene ( world, recorder.needles ), ledgeRest, due, t: world.recordClock };
}

//-------------------------------------------------------------------------------------------------
function seedLivePresentation ()
{
    resetLivePresentation();
    if ( liveSyncEnabled && audioReady() )
    {
        liveDisplay = captureLiveScene ( -Infinity );
    }
}

//-------------------------------------------------------------------------------------------------
function updateLiveSyncButton ()
{
    const button = element ( "av-sync" );
    button.setAttribute ( "aria-pressed", String ( liveSyncEnabled ) );
    button.title = "Align live visuals with sound" + ( liveSyncEnabled && lastLiveDelay > 0 ?
        " · " + Math.round ( lastLiveDelay * 1000 ) + " ms" : "" );
}

//-------------------------------------------------------------------------------------------------
// Capture events and the scene from the same simulation frame, then map their
// presentation time into the actual device audio clock. The W3C recommends
// getOutputTimestamp() to map graph time to performance time; baseLatency
// plus outputLatency serve as a fallback. A small display-pipeline allowance
// keeps the sound aligned with the next visible canvas presentation.
//-------------------------------------------------------------------------------------------------
function queueLivePresentation ( dt )
{
    const batch    = liveAudioBatch;
    liveAudioBatch = null;
    const flags    = flightActive ( world ) ?
    {
        main: world.ship.main,
        rcs: world.ship.left || world.ship.right
    } :
    {
        main: false,
        rcs: false
    };
    if ( !liveSyncEnabled || !audioReady() || !world.recording )
    {
        liveFrames  = [];
        liveDisplay = null;
        liveDelay   = 0;
        if ( batch )
        {
            for ( const cue of batch )
            {
                playEffect ( cue.type, cue.intensity );
            }
        }
        audioUpdate ( flags.main, flags.rcs );
        return null;
    }
    const clock = audioClockMapping();

    // React immediately to larger hardware latency (e.g. Bluetooth), but
    // ease reductions to avoid backwards motion or bursts of queued frames.

    const wanted   = clamp ( clock.delay + AUDIO_SCHEDULING_LEAD - DISPLAY_LEAD, 0, LIVE_SYNC_CAP );
    liveDelay      = Math.max ( wanted, liveDelay - Math.max ( 0, dt ) * .25 );
    lastLiveDelay  = liveDelay;
    const previous = liveFrames [ liveFrames.length - 1 ];
    const due      = Math.max ( clock.now + liveDelay * 1000, previous ? previous.due + .01 : -Infinity );
    const when     = Math.max ( clock.current, clock.current + ( due - clock.now ) / 1000 + DISPLAY_LEAD - clock.delay );
    if ( batch )
    {
        for ( const cue of batch )
        {
            playEffect ( cue.type, cue.intensity, when );
        }
    }
    audioUpdate ( flags.main, flags.rcs, when );
    const scene = captureLiveScene ( due );
    if ( !liveDisplay )
    {
        liveDisplay = scene;
    }
    liveFrames.push ( scene );
    return due;
}

//-------------------------------------------------------------------------------------------------
function advanceLivePresentation ( now = performance.now() )
{
    while ( liveFrames.length && liveFrames [ 0 ].due <= now + .1 )
    {
        liveDisplay = liveFrames.shift();
    }
}

//-------------------------------------------------------------------------------------------------
function resetRecording ()
{
    clearReplayDownload();
    stopGameAudio();
    resetLivePresentation();
    recorder           = createRecording();
    replay             = null;
    replayDisplay      = null;
    aftermathSkip      = null;
    replayGestureUntil = lastAftermathPress = -Infinity;
    resetReplayGesture();
}

//-------------------------------------------------------------------------------------------------
function finishRecording ()
{
    if ( !world.pendingResult )
    {
        return;
    }
    recordSnapshot ( true );
    resetLivePresentation();
    const result             = world.pendingResult;
    const protectReplayEntry = aftermathSkip !== null || performance.now() - lastAftermathPress < REPLAY_DOUBLE_TAP_MS;

    // Wait for the final outcome. Rocks can dislodge the lander after its first touchdown.

    if ( result.kind === "land" && !preview )
    {
        unlockNextLevel ( world.level );
    }
    world.pendingResult = null;
    aftermathSkip       = null;
    replay              = recorder.finish ( world, result );
    if ( !replay )
    {
        showResult ( result );
        return;
    }

    // Bake both backgrounds before playback, rather than pausing the motion
    // to render a new terrain cache when the camera reaches maximum zoom.

    prepareReplay ( replay );
    resetReplayGesture();
    world.recording = false;
    world.mode      = "replay";
    controlsEnabled ( false );
    element ( "overlay" ).hidden = true;
    canvas.focus();

    // A compatibility double-click from the exit gesture must not skip the
    // replay that this very gesture has just started.

    replayGestureUntil = protectReplayEntry ? performance.now() + RESULT_INPUT_GUARD_MS : -Infinity;
    lastFrameTime      = beginReplayAudio ( replay );
    updateReplayPresentation();
}

//-------------------------------------------------------------------------------------------------
function updateReplayPresentation ()
{
    if ( !replay )
    {
        return;
    }
    replayDisplay = sampleReplayAt ( replay, Math.min ( replay.end, replay.start + replay.elapsed ) );
    if ( replayAdvancing() )
    {
        scheduleReplayAudio ( replay, replayDisplay );
    }
}
// Native desktop double-click; phones use two completed, nearby taps.
const REPLAY_DOUBLE_TAP_MS = 450;
const REPLAY_TAP_RADIUS    = 36;
let replayTouchDown        = null;
let replayLastTap          = null;
let timelinePointer        = null;
let keyboardSeek           = null;
// A touch can dispatch a compatibility click after pointerup. A replay can
// also finish between the first and second taps. Neither gesture is allowed
// to activate a button on the newly displayed result menu.
const RESULT_INPUT_GUARD_MS = 550;
let resultInputUntil        = -Infinity;
let resultFreshPress        = false;

//-------------------------------------------------------------------------------------------------
function inReplay ()
{
    return world.mode === "replay" || ( world.mode === "paused" && pausedFrom === "replay" );
}

function inResultMenu ()
{
    return !resultOverlay.hidden && [ "landed", "missed", "crashed" ].includes ( world.mode );
}

// Suppress compatibility clicks only. Fresh keyboard actions are safe immediately after a skip.
const resultOverlay = element ( "overlay" );
resultOverlay.addEventListener ( "pointerdown", () =>
{
    if ( inResultMenu() )
    {
        resultFreshPress = performance.now() >= resultInputUntil;
    }
}, true );
resultOverlay.addEventListener ( "click", event =>
{
    if ( !inResultMenu() )
    {
        return;
    }
    const blocked    = exportBusy || ( event.detail > 0 && !resultFreshPress );
    resultFreshPress = false;
    if ( blocked )
    {
        event.preventDefault();
        event.stopImmediatePropagation();
    }
}, true );
resultOverlay.addEventListener ( "dblclick", event =>
{
    if ( inResultMenu() )
    {
        event.preventDefault();
        event.stopImmediatePropagation();
    }
}, true );

//-------------------------------------------------------------------------------------------------
function resetReplayGesture ()
{
    replayTouchDown = null;
    replayLastTap   = null;
    timelinePointer = null;
    keyboardSeek    = null;
}

//-------------------------------------------------------------------------------------------------
function finishReplay ( skipped = false )
{
    if ( world.mode !== "replay" || !replay )
    {
        return;
    }
    resetReplayGesture();
    replay.elapsed = replay.duration;

    // Do not play any audio events from the skipped portion. Keep the recording
    // intact so Watch Replay can restart it from frame zero.

    replay.nextAudio = replay.events.length;
    if ( skipped )
    {
        stopGameAudio();
        replayDisplay = sampleReplayAt ( replay, replay.end );
    }
    else
    {
        stopEngineAudio();
    }
    showResult ( replay.result );
}

//-------------------------------------------------------------------------------------------------
function canSkipAftermath ()
{
    return !aftermathSkip && ( liveAftermathActive ( world ) || liveFinishAt !== null );
}

//-------------------------------------------------------------------------------------------------
function sceneGestureAvailable ()
{
    return canSkipAftermath() || ( world.mode === "replay" && performance.now() >= replayGestureUntil );
}

//-------------------------------------------------------------------------------------------------
function advanceSkippedAftermath ()
{
    // Skip presentation only. Keep the same clock, contacts and recording as live play.

    const started = performance.now();
    for ( let i = 0; i < 90 && liveAftermathActive ( world ); i++ )
    {
        advanceWorld ( world, MAX_FRAME_STEPS * STEP );
        if ( aftermathSkip === "settling" && world.pendingCrash )
        {
            // An explosion during automatic preparation starts its own
            // countdown. An explicit Enter still skips the whole wait.

            aftermathSkip = null;
            seedLivePresentation();
            return;
        }
        if ( resultReadyForReplay ( world ) || performance.now() - started >= 24 )
        {
            break;
        }
    }
    if ( resultReadyForReplay ( world ) )
    {
        finishRecording();
    }
}

//-------------------------------------------------------------------------------------------------
function skipScene ()
{
    if ( world.mode === "replay" )
    {
        finishReplay ( true );
        return;
    }
    if ( !sceneGestureAvailable() )
    {
        return;
    }
    resetReplayGesture();
    stopGameAudio();
    resetLivePresentation();
    aftermathSkip = "queued";
    render();
}

canvas.addEventListener ( "dblclick", event =>
{
    if ( !sceneGestureAvailable() )
    {
        return;
    }
    event.preventDefault();
    skipScene();
} );
canvas.addEventListener ( "pointerdown", event =>
{
    if ( liveAftermathActive ( world ) )
    {
        lastAftermathPress = performance.now();
    }
    if ( !sceneGestureAvailable() || event.pointerType === "mouse" || !event.isPrimary )
    {
        return;
    }
    replayTouchDown = {
        id: event.pointerId,
        t: event.timeStamp,
        x: event.clientX,
        y: event.clientY,
        mode: world.mode
    };
} );
canvas.addEventListener ( "pointerup", event =>
{
    if ( !sceneGestureAvailable() || event.pointerType === "mouse" || !event.isPrimary )
    {
        return;
    }
    const down      = replayTouchDown;
    replayTouchDown = null;
    if ( !down || down.id !== event.pointerId || down.mode !== world.mode || event.timeStamp - down.t > REPLAY_DOUBLE_TAP_MS ||
        Math.hypot ( event.clientX - down.x, event.clientY - down.y ) > REPLAY_TAP_RADIUS )
    {
        replayLastTap = null;
        return;
    }
    const tap = {
        t: event.timeStamp,
        x: event.clientX,
        y: event.clientY,
        mode: world.mode
    };
    if ( replayLastTap && tap.mode === replayLastTap.mode && tap.t - replayLastTap.t <= REPLAY_DOUBLE_TAP_MS &&
        Math.hypot ( tap.x - replayLastTap.x, tap.y - replayLastTap.y ) <= REPLAY_TAP_RADIUS )
    {
        event.preventDefault();
        skipScene();
        return;
    }
    replayLastTap = tap;
} );
canvas.addEventListener ( "pointercancel", resetReplayGesture );

//-------------------------------------------------------------------------------------------------
// Dragging and arrow keys preview frames on the same timeline. Stop scheduled
// effects until playback resumes at the selected time.

const REPLAY_SEEK_STEP = 1;    // Seconds per tap.
const REPLAY_SEEK_RATE = 4;    // Recorded seconds per second held.
const timeline         = element ( "progress" );

timeline.addEventListener ( "pointerdown", event =>
{
    if ( !event.isPrimary || event.button !== 0 || timelinePointer !== null )
    {
        return;
    }
    resetReplayGesture();
    timelinePointer = event.pointerId;
    stopGameAudio();
} );

function replayAdvancing ()
{
    return world.mode === "replay" && timelinePointer === null && !keyboardSeek;
}

function refreshTimeline ()
{
    if ( replayAdvancing() )
    {
        lastFrameTime = beginReplayAudio ( replay, true );
    }
    updateReplayPresentation();
    render();
}

timeline.addEventListener ( "input", () =>
{
    replay.elapsed = timeline.valueAsNumber / 100 * replay.duration;
    refreshTimeline();
} );

// A drag can finish outside the track, including a press that never moved the thumb.

function releaseTimeline ( event )
{
    if ( event.pointerId === timelinePointer )
    {
        timelinePointer = null;
        timeline.focus ( { preventScroll: true } );
        refreshTimeline();
    }
}

window.addEventListener ( "pointerup", releaseTimeline );
window.addEventListener ( "pointercancel", releaseTimeline );

//-------------------------------------------------------------------------------------------------
// A tap jumps immediately. The held key continues from that step once the
// elapsed time catches up, independent of the operating system's repeat rate.

function updateKeyboardSeek ( now )
{
    const { origin, direction, started } = keyboardSeek;
    const distance = Math.max ( REPLAY_SEEK_STEP, ( now - started ) / 1000 * REPLAY_SEEK_RATE );
    const elapsed  = clamp ( origin + direction * distance, 0, replay.duration );
    if ( elapsed !== replay.elapsed )
    {
        replay.elapsed = elapsed;
        refreshTimeline();
    }
}

function startKeyboardSeek ( direction )
{
    if ( timelinePointer !== null )
    {
        return;
    }
    stopGameAudio();
    keyboardSeek = { origin: replay.elapsed, direction, started: performance.now() };
    updateKeyboardSeek ( keyboardSeek.started );
}

function stopKeyboardSeek ( direction )
{
    if ( keyboardSeek && ( !direction || direction === keyboardSeek.direction ) )
    {
        keyboardSeek = null;
        refreshTimeline();
    }
}

//-------------------------------------------------------------------------------------------------
function advanceReplay ( dt )
{
    if ( !replay )
    {
        return;
    }
    const hold          = Math.min ( dt, replay.audioPreroll || 0 );
    replay.audioPreroll = Math.max ( 0, ( replay.audioPreroll || 0 ) - hold );
    replay.elapsed      = Math.min ( replay.duration, replay.elapsed + dt - hold );
    updateReplayPresentation();
    if ( replay.elapsed >= replay.duration )
    {

        // Keep the immutable recording and cached camera for repeat viewing.

        finishReplay();
    }
}

//-------------------------------------------------------------------------------------------------
function showResult ( result )
{
    resultInputUntil = performance.now() + RESULT_INPUT_GUARD_MS;
    resultFreshPress = false;
    world.recording  = false;
    audioUpdate ( false, false );
    world.mode = { land: "landed", miss: "missed", crash: "crashed" } [ result.kind ];
    const mission = "LEVEL " + levelNumber ( world.level ) + " · " + world.terrain.name + " · " + world.rules.name.toUpperCase();
    if ( result.kind === "land" && world.level === CAMPAIGN.length )
    {
        showDialog ( mission, "CAMPAIGN COMPLETE", "Both feet on the final pad. All 100 canyons cleared.",
            "PLAY AGAIN", result.stats );
    }
    else if ( result.kind === "land" )
    {
        const next = CAMPAIGN [ world.level ];
        let tip = "";
        if ( next.repair && !world.terrain.repairStop )
        {
            tip = ` Rest on the red spanner pad to restore ${ REPAIR_RATE } structure points per second.`;
        }
        else if ( next.fuel?.length && !world.terrain.fuelStops.length )
        {
            tip = ` Rest on a blue pad for ${ REFUEL_RATE } fuel units per second. Return while its arrows are lit.`;
        }
        showDialog ( mission + " · COMPLETE", "TOUCHDOWN", "Up next · " + next.name + "." + tip, "NEXT LEVEL", result.stats );
    }
    else if ( result.kind === "miss" )
    {
        showDialog ( mission + " · LANDED SAFELY", "PAD MISSED", result.reason + " Land both feet on the striped pad to advance.",
            "RETRY LEVEL", result.stats );
    }
    else
    {
        showDialog ( mission + " · MISSION FAILED", "LANDER LOST", result.reason, "RETRY LEVEL", result.stats, world.rules.detail );
    }
}

//-------------------------------------------------------------------------------------------------
function setup ( level, random = Math.random )
{
    flightLog?.close();
    flightLog = undefined;
    world = createWorld ( level, DIFFICULTIES [ difficultyKey ],
    {
        cutoff: () => controlsEnabled ( false ),
        snapshot: ( force = true ) => recordSnapshot ( force ),
        sound: audioEvent
    }, random, level === preview ? draft : undefined );
    setLevel ( world );
    resetRecording();
    pausedFrom = "flight";
}

//-------------------------------------------------------------------------------------------------
// Give the home screen a visible bank and a two-dot VOR offset. Starting a flight
// creates a fresh world and recorder, so this pose never enters the simulation.

function setupHome ( level )
{
    setup ( level );
    const { terrain, ship } = world;
    if ( level === 1 && !draft )
    {
        ship.x  = ( terrain.pad.left + terrain.pad.right ) / 2 - 4;
        ship.a  = -20 * Math.PI / 180;
        ship.vx = 2;
    }
    const readInstruments = createInstrumentNeedles();
    world.needles         = readInstruments ( terrain, ship, 0 );
}

//-------------------------------------------------------------------------------------------------
function start ( level = world.level )
{
    if ( exportBusy )
    {
        return;
    }
    const logging = import.meta.env.DEV && import.meta.env.FLIGHT_LOG;
    const seed    = logging ? crypto.getRandomValues ( new Uint32Array ( 1 ) ) [ 0 ] : undefined;
    setup ( level, logging ? seeded ( seed ) : Math.random );
    world.mode                   = "flight";
    element ( "overlay" ).hidden = true;
    controlsEnabled ( true );
    canvas.focus();
    audioInit();
    world.recording = true;
    if ( logging )
    {
        flightLog = startFlightLog ( world, seed, world.level === preview ? draft : undefined );
    }
    recordSnapshot ( true );
    seedLivePresentation();
    fitCanvas();
    render();
    lastFrameTime = performance.now();
}

//-------------------------------------------------------------------------------------------------
function pause ()
{
    if ( !element ( "overlay" ).hidden )
    {
        return;
    }
    resetReplayGesture();
    stopGameAudio();
    resetLivePresentation();
    pausedFrom    = world.mode;
    world.mode    = "paused";
    flightLog?.mark ( "pause" );
    const mission = "LEVEL " + levelNumber ( world.level ) + " · " + world.terrain.name + " · " + world.rules.name;
    const pausedReplay = pausedFrom === "replay";
    showDialog ( mission, pausedReplay ? "Replay paused" : "Flight paused",
        pausedReplay ? "Press Space to play. Hold ← or → to rewind or fast-forward." : "Press P or Esc to resume.", "RESUME" );
}

//-------------------------------------------------------------------------------------------------
function resume ()
{
    resetReplayGesture();
    world.mode                   = pausedFrom;
    flightLog?.mark ( "resume" );
    element ( "overlay" ).hidden = true;
    controlsEnabled ( world.mode === "flight" );
    canvas.focus();
    audioInit();
    fitCanvas();
    if ( world.mode === "replay" && replay )
    {
        prepareReplay ( replay );
        lastFrameTime = beginReplayAudio ( replay, true );
        updateReplayPresentation();
        render();
    }
    else if ( resultReadyForReplay ( world ) )
    {
        // Pause may interrupt presentation after the final simulation tick.

        finishRecording();
    }
    else
    {
        seedLivePresentation();
        render();
        lastFrameTime = performance.now();
    }
}

for ( const key of Object.keys ( DIFFICULTIES ) )
{
    element ( "difficulty-" + key ).addEventListener ( "click", () => selectDifficulty ( key ) );
}

window.addEventListener ( "storage", event =>
{
    if ( event.key === PROGRESS_KEY && world.mode === "ready" )
    {
        displayResumeLevel ( highestUnlockedLevel() );
    }
} );
element ( "menu" ).addEventListener ( "click", () =>
{
    if ( exportBusy || !( inResultMenu() || world.mode === "paused" ) )
    {
        return;
    }
    clearControls();
    world.mode = "ready";
    setupHome ( 1 );
    displayResumeLevel ( highestUnlockedLevel() );
    showDialog ( "", "", MISSION_TEXT, START_LABEL );
    selectDifficulty ( difficultyKey );
} );
element ( "resume" ).addEventListener ( "click", () =>
{
    if ( world.mode === "ready" && !element ( "resume" ).disabled )
    {
        start ( highestUnlockedLevel() );
    }
} );
element ( "action" ).addEventListener ( "click", () =>
{
    if ( exportBusy )
    {
        return;
    }
    if ( world.mode === "paused" )
    {
        resume();
        return;
    }
    if ( world.mode === "ready" || inResultMenu() )
    {
        const next = world.level === CAMPAIGN.length ? 1 : world.level + 1;
        start ( world.mode === "landed" ? next : world.level );
    }
} );

//-------------------------------------------------------------------------------------------------
function playReplayFromStart ()
{
    if ( exportBusy || !replay || !( inResultMenu() || inReplay() ) )
    {
        return;
    }
    resetReplayGesture();
    replayGestureUntil = -Infinity;
    audioInit();
    replay.elapsed                    = 0;
    world.mode                        = "replay";
    element ( "overlay" ).hidden      = true;
    element ( "watch-replay" ).hidden = true;
    controlsEnabled ( false );
    canvas.focus();
    fitCanvas();
    prepareReplay ( replay );
    lastFrameTime = beginReplayAudio ( replay );
    updateReplayPresentation();
    render();
}

element ( "watch-replay" ).addEventListener ( "click", playReplayFromStart );
element ( "restart-replay" ).addEventListener ( "click", playReplayFromStart );
element ( "save-replay" ).addEventListener ( "click", () =>
{
    if ( !exportBusy && replay && inResultMenu() )
    {
        saveReplayVideo ( replay, world.level, { hudEnabled, instrumentsFlipped } );
    }
} );
for ( const id of [ "save-screenshot", "save-frame" ] )
{
    element ( id ).addEventListener ( "click", () =>
    {
        if ( !exportBusy && ( world.mode === "paused" || world.mode === "replay" ) )
        {
            saveScreenshot ( canvas, world.level );
        }
    } );
}
element ( "sound" ).addEventListener ( "click", () =>
{
    if ( exportBusy )
    {
        return;
    }
    toggleSound();
    clearReplayDownload();
    element ( "sound" ).setAttribute ( "aria-pressed", String ( soundEnabled ) );
    resetLivePresentation();
} );
element ( "av-sync" ).addEventListener ( "click", () =>
{
    if ( exportBusy )
    {
        return;
    }
    liveSyncEnabled = !liveSyncEnabled;
    resetLivePresentation();
    updateLiveSyncButton();
} );
element ( "hud-toggle" ).addEventListener ( "click", () =>
{
    if ( exportBusy )
    {
        return;
    }
    hudEnabled = !hudEnabled;
    element ( "hud-toggle" ).setAttribute ( "aria-pressed", String ( hudEnabled ) );
    clearReplayDownload();
    render();
} );
element ( "flip-instruments" ).addEventListener ( "click", event =>
{
    if ( exportBusy )
    {
        return;
    }
    instrumentsFlipped = !instrumentsFlipped;
    event.currentTarget.setAttribute ( "aria-pressed", String ( instrumentsFlipped ) );
    clearReplayDownload();
    render();
} );
element ( "strobe" ).addEventListener ( "click", () =>
{
    if ( exportBusy )
    {
        return;
    }
    toggleStrobe();
    element ( "strobe" ).setAttribute ( "aria-pressed", String ( strobeEnabled ) );
    clearReplayDownload();
    render();
} );

//-------------------------------------------------------------------------------------------------
function audioEvent ( type, intensity = 1 )
{
    if ( world.recording && world.mode !== "replay" )
    {
        recorder.addSound ( world.recordClock, type, intensity );
    }

    // Fast-forwarding is a silent simulation. Its events must be recorded
    // but not all emitted in a burst before the real-time replay starts.

    if ( !aftermathSkip || ( aftermathSkip === "settling" && world.mode === "crashed" ) )
    {
        if ( liveAudioBatch )
        {
            liveAudioBatch.push (
            {
                type,
                intensity
            } );
        }
        else
        {
            playEffect ( type, intensity );
        }
    }
}

//-------------------------------------------------------------------------------------------------
function drawInstruments ( needles, gauges )
{
    if ( hudEnabled && needles )
    {
        drawFlightInstruments ( canvas.getContext ( "2d" ), needles, instrumentsFlipped, gauges );
    }
}

//-------------------------------------------------------------------------------------------------
function render ()
{
    const paused    = world.mode === "paused";
    const aftermath = !paused && canSkipAftermath();
    const preparing = aftermathSkip !== null || liveFinishAt !== null;
    const mode      = paused ? pausedFrom : world.mode;
    const result    = inResultMenu();
    let scene;
    let zoom;
    if ( mode === "replay" || ( result && replay ) )
    {
        // Settling can outlast the clip. At results, show the final beacon colour
        // without changing the recorded state used by Watch Replay and MP4.

        scene = result ? { ...replayDisplay, pendingResult: replay.result } : replayDisplay;
        zoom  = renderReplay ( replay, scene );
    }
    else
    {
        const delayed = world.recording && !aftermathSkip && liveSyncEnabled && audioReady() && liveDisplay;
        scene = delayed || ( paused ? { ...world, mode } : world );
        renderScene ( scene );
    }

    // Both displays read the exact frame drawn above, including buffered flight and replay seeks.
    // Keep the last replay frame visible at results without showing the playback controls.

    displaySession ( world, replay, aftermath, preparing, result ? undefined : zoom, scene.ledgeRest );
    const gauges = flightGauges ( scene.ship, scene.t ?? world.recordClock, scene.mode );
    displayHUD ( world, scene.ship, gauges );
    drawInstruments ( scene.needles ?? recorder.needles, gauges );
}

//-------------------------------------------------------------------------------------------------
let lastPreviewTime = -Infinity;

function frame ( now )
{
    const elapsedSeconds = Math.max ( 0, ( now - lastFrameTime ) / 1000 || 0 );
    lastFrameTime        = now;
    if ( keyboardSeek )
    {
        // Keep previewing while the pause menu is open.
        updateKeyboardSeek ( now );
        requestAnimationFrame ( frame );
        return;
    }
    if ( exportBusy || !element ( "overlay" ).hidden )
    {
        if ( world.mode === "ready" && now - lastPreviewTime >= 50 )
        {
            lastPreviewTime = now;
            renderScene ( { ...world, t: now / 1000 } );
            drawInstruments ( world.needles, flightGauges ( world.ship, 0 ) );
        }
        requestAnimationFrame ( frame );
        return;
    }
    if ( world.mode === "replay" )
    {
        if ( timelinePointer === null )
        {
            advanceReplay ( elapsedSeconds );
            render();
        }
        requestAnimationFrame ( frame );
        return;
    }
    if ( aftermathSkip )
    {
        // Let the browser paint the notice before even a short skip can finish.

        if ( aftermathSkip === "queued" )
        {
            aftermathSkip = "running";
        }
        else
        {
            advanceSkippedAftermath();
            render();
        }
        requestAnimationFrame ( frame );
        return;
    }

    // Drain the last visible live frame and its sound before replay takes
    // over. This wait is wall time only: the recording never grows here.

    if ( liveFinishAt !== null && world.recording && world.pendingResult )
    {
        advanceLivePresentation();
        if ( performance.now() >= liveFinishAt )
        {
            finishRecording();
        }
        render();
        requestAnimationFrame ( frame );
        return;
    }
    if ( liveSyncEnabled && audioReady() )
    {
        liveAudioBatch = [];
    }
    const steps = advanceWorld ( world, elapsedSeconds, ( time, remaining ) => readActions ( now / 1000 - remaining ) );
    const due   = queueLivePresentation ( steps * STEP );
    advanceLivePresentation();
    if ( resultReadyForReplay ( world ) )
    {
        // Paint the notice and present the last synced frame. A late gravel
        // sound must not extend the ten-second aftermath.

        liveFinishAt = due === null ? performance.now() : due + 18;
    }
    else if ( world.mode === "settling" && aftermathComplete ( world ) )
    {
        // Begin preparation on time even if the craft is still moving.
        // Resolve the landing in batches before deciding the result.

        stopGameAudio();
        resetLivePresentation();
        aftermathSkip = "settling";
    }
    render();
    requestAnimationFrame ( frame );
}

installFullscreen ( fitCanvas );
installShortcuts (
{
    pause,
    resume,
    inReplay,
    startKeyboardSeek,
    stopKeyboardSeek,
    restart:  start,
    skip:     skipScene,
    mode:     () => world.mode
} );
new ResizeObserver ( () =>
{
    fitCanvas();
    render();
} ).observe ( element ( "view" ) );
// The local course editor can start a playtest at any level. Published builds always start at 1.

const preview = import.meta.env.DEV ? Number ( new URLSearchParams ( location.search ).get ( "preview" ) ) : 0;
let draft;
if ( import.meta.env.DEV && preview && location.hash.startsWith ( "#design=" ) )
{
    try
    {
        const candidate = JSON.parse ( decodeURIComponent ( location.hash.slice ( 8 ) ) );
        generateTerrain ( preview, candidate );
        draft = candidate;
    }
    catch ( error )
    {
        console.warn ( "Invalid preview, using the campaign design.", error );
    }
}
setupHome ( Number.isInteger ( preview ) && preview >= 1 && preview <= CAMPAIGN.length ? preview : 1 );
displayResumeLevel ( highestUnlockedLevel() );
selectDifficulty ( "easy" );
drawMenuModel ( element ( "model" ) );
fitCanvas();
render();
controlsEnabled ( false );
element ( "action" ).focus();
lastFrameTime = performance.now();
requestAnimationFrame ( frame );
