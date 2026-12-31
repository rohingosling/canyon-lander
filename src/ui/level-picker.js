//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-30
// Author:      Rohin Gosling
// Description: Choose an unlocked canyon without leaving the home screen.
//-------------------------------------------------------------------------------------------------

import { levelNumber } from '../game/constants.js';
import { CAMPAIGN } from '../levels/campaign.js';
import { PROGRESS_KEY, PLAYED_LEVELS_KEY, campaignProgress } from '../levels/progress.js';
import { element } from './elements.js';

const COLUMNS = 10;
const MOVES   = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -COLUMNS, ArrowDown: COLUMNS };

//-------------------------------------------------------------------------------------------------
export function installLevelPicker ( difficultyName, start )
{
    const menu      = element ( "mission-panel" );
    const playLevel = element ( "play-level" );
    const picker    = element ( "level-picker" );
    const grid      = element ( "level-grid" );
    const detail    = element ( "level-detail" );

    function closePicker ()
    {
        picker.hidden = true;
        menu.hidden   = false;
    }

    const buttons = CAMPAIGN.map ( ( canyon, index ) =>
    {
        const level          = index + 1;
        const button         = document.createElement ( "button" );
        button.textContent   = levelNumber ( level );
        button.dataset.level = level;
        button.setAttribute ( "aria-label", "Level " + levelNumber ( level ) + " · " + canyon.name );
        button.addEventListener ( "click", () =>
        {
            closePicker();
            start ( level );
        } );
        return button;
    } );
    grid.append ( ...buttons );

    function refreshProgress ()
    {
        const { highestLevel, playedCount } = campaignProgress();
        element ( "level-count" ).textContent = playedCount + " / " + buttons.length + " flown";
        for ( const [ index, button ] of buttons.entries() )
        {
            button.disabled = index >= highestLevel;
        }
        return buttons [ highestLevel - 1 ];
    }

    playLevel.addEventListener ( "click", () =>
    {
        element ( "level-difficulty" ).textContent = difficultyName();
        menu.hidden   = true;
        picker.hidden = false;
        refreshProgress().focus();
    } );
    element ( "back-to-menu" ).addEventListener ( "click", () =>
    {
        closePicker();
        playLevel.focus();
    } );
    grid.addEventListener ( "focusin", event => detail.textContent = event.target.getAttribute ( "aria-label" ) );
    grid.addEventListener ( "pointerover", event =>
    {
        const button = event.target.matches ( "button:enabled" ) ? event.target : grid.querySelector ( ":focus" );
        if ( button )
        {
            detail.textContent = button.getAttribute ( "aria-label" );
        }
    } );
    grid.addEventListener ( "pointerleave", () =>
    {
        const focused = grid.querySelector ( ":focus" );
        if ( focused )
        {
            detail.textContent = focused.getAttribute ( "aria-label" );
        }
    } );
    grid.addEventListener ( "keydown", event =>
    {
        const move = MOVES [ event.key ];
        if ( !move || event.metaKey || event.ctrlKey || event.altKey )
        {
            return;
        }
        const next = buttons [ buttons.indexOf ( event.target ) + move ];
        // At the top or bottom, let the menu arrows reach the header or Back.
        if ( Math.abs ( move ) === COLUMNS && ( !next || next.disabled ) )
        {
            return;
        }
        event.preventDefault();
        if ( next && !next.disabled )
        {
            next.focus();
        }
    } );

    // Refresh in place when another tab advances, keeping the pilot's current focus.
    window.addEventListener ( "storage", event =>
    {
        if ( !picker.hidden && ( event.key === PROGRESS_KEY || event.key === PLAYED_LEVELS_KEY ) )
        {
            refreshProgress();
        }
    } );
}
