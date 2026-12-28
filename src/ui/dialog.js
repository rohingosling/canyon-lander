//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Mission menus, flight instruments and replay controls.
//-------------------------------------------------------------------------------------------------

import { AFTERMATH_SECONDS, levelNumber } from '../game/constants.js';
import { descentLimit } from '../game/difficulty.js';
import { element } from './elements.js';
import { FUEL_BLOCK_COUNT, fuelBlockColor, fuelGauge } from './fuel-gauge.js';
import { groundClearance } from './instrument-needles.js';

const STATUS = {
    ready: "READY", flight: "IN FLIGHT", settling: "SETTLING", paused: "PAUSED",
    crashed: "CRASHED", landed: "LANDED", missed: "OFF PAD", replay: "REPLAY"
};
const MISSION_TITLE = element ( "title" ).cloneNode ( true );
const FUEL_BLOCKS   = Array.from ( { length: FUEL_BLOCK_COUNT }, () => document.createElement ( "span" ) );
let displayedBlocks = -1;

element ( "fuelbar" ).append ( ...FUEL_BLOCKS );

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
    element ( "restart" ).hidden           = state !== "paused";
    element ( "menu" ).hidden              = ready;
    element ( "watch-replay" ).hidden      = !replay || !result;
    element ( "save-replay" ).hidden       = !replay || !result;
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
    const servicing = world.mode === "flight" && ledgeRest?.refuelTicks > 0;
    const status    = servicing ? ( ledgeRest.refuelled ? "REFUELLED" : "REFUELLING" ) : STATUS [ world.mode ];
    setReading ( "status", status );
    element ( "pause" ).hidden              = !inSession;
    element ( "legend" ).hidden             = playback || showNotice;
    element ( "shortcuts" ).hidden          = playback || showNotice;
    element ( "playback" ).hidden           = !playback;
    element ( "replay-preparation" ).hidden = !showNotice;
    if ( playback )
    {
        const progress = element ( "progress" );
        progress.hidden                  = !timeline;
        element ( "zoom" ).hidden        = !timeline;
        element ( "skip" ).hidden        = !inSession;
        element ( "skip-prompt" ).hidden = !countdown;
        element ( "playback" ).classList.toggle ( "countdown", countdown );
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
function displayHUD ( world, ship, time )
{
    const rules        = world.rules;
    const altitude     = groundClearance ( world.terrain, ship );
    const descentSpeed = ship.vy;
    const limit        = descentLimit ( rules, ship.vx );
    const tooFast      = descentSpeed > limit && ( altitude < 20 || descentSpeed > 12 );
    const gauge        = fuelGauge ( ship, time );
    const tilt         = ship.a * 180 / Math.PI;

    setReading ( "altitude", altitude.toFixed ( 1 ) );
    setReading ( "descent-label", tooFast ? "Fast descent" : "Descent" );
    setReading ( "velocity", ( descentSpeed >= 0 ? "+" : "" ) + descentSpeed.toFixed ( 1 ) );
    setReading ( "drift", Math.abs ( ship.vx ) < .05 ? "0.0" : ship.vx.toFixed ( 1 ) );
    setReading ( "tilt", Math.abs ( tilt ) < .05 ? "0.0°" : tilt.toFixed ( 1 ) + "°" );
    setReading ( "fuel", gauge.reading );
    setReading ( "fuel-label", !ship.fuel ? "Empty" : gauge.lowFuel ? "Low fuel" : "Fuel" );

    element ( "speed" ).classList.toggle ( "warn", tooFast );
    element ( "speed" ).classList.toggle ( "good", Math.abs ( descentSpeed ) <= limit );
    element ( "fuelbox" ).classList.toggle ( "warn", gauge.lowFuel );
    element ( "fuel" ).value = gauge.fraction;
    if ( displayedBlocks !== gauge.litBlocks )
    {
        displayedBlocks = gauge.litBlocks;
        for ( const [ index, block ] of FUEL_BLOCKS.entries() )
        {
            block.style.backgroundColor = fuelBlockColor ( index, displayedBlocks );
        }
    }
}

export { displayDialog, displayHUD, displaySession };
