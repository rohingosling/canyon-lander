//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-29
// Author:      Rohin Gosling
// Description: Remember unlocked canyons and which ones the pilot has flown.
//-------------------------------------------------------------------------------------------------

import { CAMPAIGN } from './campaign.js';

const PROGRESS_KEY      = "canyon-lander.highest-level.v1";
const PLAYED_LEVELS_KEY = "canyon-lander.played-levels.v1";
const playedLevels      = new Set();
let highestLevel        = 1;

//-------------------------------------------------------------------------------------------------
// Merge other tabs' progress before showing the grid or saving a flight. Earlier
// saves recorded only the highest unlock. All preceding canyons had to be flown.

function campaignProgress ()
{
    try
    {
        const stored = window.localStorage.getItem ( PROGRESS_KEY );
        const saved  = Number ( stored );
        if ( String ( saved ) === stored && Number.isInteger ( saved ) && saved > highestLevel && saved <= CAMPAIGN.length )
        {
            for ( let level = highestLevel; level < saved; level++ )
            {
                playedLevels.add ( level );
            }
            highestLevel = saved;
        }

        const played = JSON.parse ( window.localStorage.getItem ( PLAYED_LEVELS_KEY ) );
        if ( Array.isArray ( played ) )
        {
            for ( const level of played )
            {
                if ( Number.isInteger ( level ) && level >= 1 && level <= highestLevel )
                {
                    playedLevels.add ( level );
                }
            }
        }
    }
    catch
    {
        // Ignore unavailable storage and malformed play history.
    }
    return { highestLevel, playedCount: playedLevels.size };
}

//-------------------------------------------------------------------------------------------------
function saveProgress ( key, value )
{
    try
    {
        window.localStorage.setItem ( key, JSON.stringify ( value ) );
    }
    catch
    {
        // Keep progress in memory for this session if the browser rejects writes.
    }
}

//-------------------------------------------------------------------------------------------------
function recordPlayedLevel ( level )
{
    campaignProgress();
    if ( Number.isInteger ( level ) && level >= 1 && level <= highestLevel && !playedLevels.has ( level ) )
    {
        playedLevels.add ( level );
        saveProgress ( PLAYED_LEVELS_KEY, [ ...playedLevels ] );
    }
}

//-------------------------------------------------------------------------------------------------
function unlockNextLevel ( completedLevel )
{
    const next = Math.min ( completedLevel + 1, CAMPAIGN.length );
    if ( next > campaignProgress().highestLevel )
    {
        highestLevel = next;
        saveProgress ( PROGRESS_KEY, highestLevel );
    }
}

export { PROGRESS_KEY, PLAYED_LEVELS_KEY, campaignProgress, recordPlayedLevel, unlockNextLevel };
