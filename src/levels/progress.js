//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-29
// Author:      Rohin Gosling
// Description: Remember the highest unlocked canyon across flights and browser sessions.
//-------------------------------------------------------------------------------------------------

import { CAMPAIGN } from './campaign.js';

const PROGRESS_KEY = "canyon-lander.highest-level.v1";
let highestLevel   = 1;

//-------------------------------------------------------------------------------------------------
// Recheck on the main menu and before saving so another tab's progress takes precedence.

function highestUnlockedLevel ()
{
    try
    {
        const stored = window.localStorage.getItem ( PROGRESS_KEY );
        const saved  = Number ( stored );
        if ( String ( saved ) === stored && Number.isInteger ( saved ) && saved > highestLevel && saved <= CAMPAIGN.length )
        {
            highestLevel = saved;
        }
    }
    catch
    {
        // A browser can deny access to localStorage itself.
    }
    return highestLevel;
}

//-------------------------------------------------------------------------------------------------
function unlockNextLevel ( completedLevel )
{
    const next = Math.min ( completedLevel + 1, CAMPAIGN.length );
    if ( next <= highestUnlockedLevel() )
    {
        return;
    }
    highestLevel = next;
    try
    {
        window.localStorage.setItem ( PROGRESS_KEY, String ( highestLevel ) );
    }
    catch
    {
        // Keep Resume available for this session if the browser rejects writes.
    }
}

export { PROGRESS_KEY, highestUnlockedLevel, unlockNextLevel };
