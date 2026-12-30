//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Mission menus, flight instruments and replay controls.
//-------------------------------------------------------------------------------------------------

import { AFTERMATH_SECONDS, levelNumber } from '../game/constants.js';
import { descentLimit } from '../game/difficulty.js';
import { element } from './elements.js';
import { BLOCK_COUNT, blockColor } from './gauges.js';
import { groundClearance } from './instrument-needles.js';

const STATUS = {
    ready: "READY", flight: "IN FLIGHT", settling: "SETTLING", paused: "PAUSED",
    crashed: "CRASHED", landed: "LANDED", missed: "OFF PAD", replay: "REPLAY"
};
const MISSION_TITLE    = element ( "title" ).cloneNode ( true );
const displayFuel      = createGaugeDisplay ( "fuel" );
const displayStructure = createGaugeDisplay ( "structure" );

//-------------------------------------------------------------------------------------------------
function displayResumeLevel ( level )
{
    const button       = element ( "resume" );
    button.disabled    = level <= 1;
    button.textContent = button.disabled ? "RESUME" : "RESUME · LEVEL " + levelNumber ( level );
    button.title       = button.disabled ? "Complete Level 01 to unlock Resume" : "Start the highest level you’ve unlocked";
}

//-------------------------------------------------------------------------------------------------
function displayDialog ( state, replay, eyebrow, title, message, action, stats, hint )
{
    const ready  = state === "ready";
    const result = [ "landed", "missed", "crashed" ].includes ( state );

    element ( "illustration" ).hidden = !ready;
    element ( "eyebrow" ).hidden      = ready;
    element ( "eyebrow" ).textContent = eyebrow;
    if ( ready )
    {
        element ( "title" ).replaceWith ( MISSION_TITLE.cloneNode ( true ) );
    }
    else
    {
        element ( "title" ).textContent = title;
    }
    element ( "message" ).textContent = message;
    element ( "action" ).textContent  = action;
    element ( "stats" ).hidden        = !stats;
    element ( "stats" ).replaceChildren();
    if ( stats )
    {
        for ( const [ label, value ] of stats )
        {
            const cell          = document.createElement ( "div" );
            cell.className      = "stat";
            cell.textContent    = label;
            const reading       = document.createElement ( "strong" );
            reading.textContent = value;
            cell.append ( reading );
            element ( "stats" ).append ( cell );
        }
    }
    element ( "hint" ).textContent         = hint || "";
    element ( "hint" ).hidden              = !hint;
    element ( "difficulty-picker" ).hidden = !ready;
    element ( "resume" ).hidden            = !ready;
    element ( "restart" ).hidden           = state !== "paused";
    element ( "menu" ).hidden              = ready;
    element ( "watch-replay" ).hidden      = !replay || !result;
    element ( "save-replay" ).hidden       = !replay || !result;
    element ( "save-screenshot" ).hidden   = state !== "paused" || !!replay;
    element ( "export-status" ).hidden     = true;
    element ( "export-download" ).hidden   = true;
    element ( "overlay" ).hidden           = false;
    element ( "action" ).focus();
}

//-------------------------------------------------------------------------------------------------
function setReading ( id, reading )
{
    const target = element ( id );
    if ( target.textContent !== reading )
    {
        target.textContent = reading;
    }
}

//-------------------------------------------------------------------------------------------------
function displaySession ( world, replay, aftermath, preparing, zoom, ledgeRest )
{
    const timeline   = zoom !== undefined;
    const inSession  = element ( "overlay" ).hidden;
    const showNotice = inSession && preparing;
    const countdown  = inSession && aftermath && !preparing;
    const playback   = timeline || countdown;

    setReading ( "level", "LEVEL " + levelNumber ( world.level ) );
    setReading ( "level-name", world.terrain.name );
    let status = STATUS [ world.mode ];
    if ( world.mode === "flight" && ledgeRest?.refuelTicks > 0 )
    {
        status = ledgeRest.refuelled ? "REFUELLED" : "REFUELLING";
    }
    if ( world.mode === "flight" && ledgeRest?.repairTicks > 0 )
    {
        status = !ledgeRest.repairComplete ? "REPAIRING" : ledgeRest.repaired ? "REPAIRED" : "PAD EMPTY";
    }
    setReading ( "status", status );
    element ( "pause" ).hidden              = !inSession;
    element ( "legend" ).hidden             = playback || showNotice;
    element ( "shortcuts" ).hidden          = playback || showNotice;
    element ( "playback" ).hidden           = !playback;
    element ( "replay-preparation" ).hidden = !showNotice;
    if ( playback )
    {
        const bar      = element ( "playback" );
        const progress = element ( "progress" );
        const toggle   = element ( "toggle-replay" );
        const paused   = world.mode === "paused";
        toggle.hidden                       = !timeline;
        element ( "restart-replay" ).hidden = !timeline;
        progress.hidden                     = !timeline;
        element ( "zoom" ).hidden           = !timeline;
        element ( "save-frame" ).hidden     = !timeline;
        element ( "skip-prompt" ).hidden    = !countdown;
        bar.classList.toggle ( "countdown", countdown );
        if ( bar.classList.contains ( "paused" ) !== paused )
        {
            const action = paused ? "Play" : "Pause";
            bar.classList.toggle ( "paused", paused );
            toggle.setAttribute ( "aria-label", action + " replay" );
            toggle.title = action + " replay (Space)";
            setReading ( "replay-action", action );
        }
        setReading ( "skip-label", timeline ? "Skip replay" : "to replay now" );
        if ( timeline )
        {
            const elapsed  = replay.elapsed.toFixed ( 1 );
            const duration = replay.duration.toFixed ( 1 );
            setReading ( "playback-time", elapsed + " / " + duration + " s" );
            setReading ( "zoom", zoom.toFixed ( 2 ) + "×" );
            progress.value = 100 * replay.elapsed / replay.duration;
            progress.setAttribute ( "aria-valuetext", elapsed + " of " + duration + " seconds" );
        }
        else
        {
            // Use the simulation clock so pause freezes the countdown. Allow
            // for accumulated tick roundoff at each whole-second boundary.

            const elapsed   = world.recordClock - world.recordAnchorTime;
            const remaining = AFTERMATH_SECONDS - Math.floor ( elapsed + 1e-8 );
            setReading ( "playback-time", "Replay in " + remaining + "s" );
        }
    }
}

//-------------------------------------------------------------------------------------------------
function createGaugeDisplay ( id )
{
    const blocks        = Array.from ( { length: BLOCK_COUNT }, () => document.createElement ( "span" ) );
    const box           = element ( id + "box" );
    const value         = element ( id );
    let displayedBlocks = -1;
    element ( id + "bar" ).append ( ...blocks );

    return gauge =>
    {
        setReading ( id, gauge.reading );
        box.classList.toggle ( "warn", gauge.low );
        value.value = gauge.fraction;
        if ( displayedBlocks !== gauge.litBlocks )
        {
            displayedBlocks = gauge.litBlocks;
            for ( const [ index, block ] of blocks.entries() )
            {
                block.style.backgroundColor = blockColor ( index, gauge );
            }
        }
    };
}

//-------------------------------------------------------------------------------------------------
function displayHUD ( world, ship, gauges )
{
    const rules        = world.rules;
    const altitude     = groundClearance ( world.terrain, ship );
    const descentSpeed = ship.vy;
    const limit        = descentLimit ( rules, ship.vx );
    const tooFast      = descentSpeed > limit && ( altitude < 20 || descentSpeed > 12 );
    const tilt         = ship.a * 180 / Math.PI;

    setReading ( "altitude", altitude.toFixed ( 1 ) );
    setReading ( "descent-label", tooFast ? "Fast descent" : "Descent" );
    setReading ( "velocity", ( descentSpeed >= 0 ? "+" : "" ) + descentSpeed.toFixed ( 1 ) );
    setReading ( "drift", Math.abs ( ship.vx ) < .05 ? "0.0" : ship.vx.toFixed ( 1 ) );
    setReading ( "tilt", Math.abs ( tilt ) < .05 ? "0.0°" : tilt.toFixed ( 1 ) + "°" );
    setReading ( "fuel-label", !ship.fuel ? "Empty" : gauges.fuel.low ? "Low fuel" : "Fuel" );

    element ( "speed" ).classList.toggle ( "warn", tooFast );
    element ( "speed" ).classList.toggle ( "good", Math.abs ( descentSpeed ) <= limit );
    displayFuel ( gauges.fuel );
    displayStructure ( gauges.structure );
}

export { displayDialog, displayHUD, displayResumeLevel, displaySession };
