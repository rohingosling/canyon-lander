//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-31
// Author:      Rohin Gosling
// Description: Move keyboard focus between the visible rows of game buttons.
//-------------------------------------------------------------------------------------------------

import { element } from '../ui/elements.js';

// Each panel child is a single button, a group of choices or non-interactive content.
// Check the rendered controls so hidden ancestors and compact layouts are respected.

function buttonRow ( container )
{
    const selector = "button:enabled, a[href]";
    const controls = container.matches ( selector ) ? [ container ] : Array.from ( container.querySelectorAll ( selector ) );
    return controls.filter ( control => control.getClientRects().length && getComputedStyle ( control ).visibility === "visible" );
}

//-------------------------------------------------------------------------------------------------
function navigationRows ()
{
    const restart = element ( "restart-dialog" );
    if ( restart.open )
    {
        return [ buttonRow ( restart ) ];
    }
    const playback = buttonRow ( element ( "playback" ) );
    if ( element ( "overlay" ).hidden )
    {
        return [ [ element ( "screen" ) ], playback ];
    }
    const panel = document.querySelector ( "#overlay .panel:not([hidden])" );
    const rows  = [ document.querySelector ( ".tools" ), ...panel.children ].map ( buttonRow );
    return [ ...rows, playback ].filter ( row => row.length );
}

//-------------------------------------------------------------------------------------------------
export function moveButtonFocus ( key, current )
{
    const rows      = navigationRows();
    const index     = rows.findIndex ( row => row.includes ( current ) );
    const direction = key === "ArrowUp" || key === "ArrowLeft" ? -1 : 1;
    if ( index < 0 )
    {
        // A click on empty space can leave the document body focused.
        const controls = rows.flat();
        const initial  = controls.findLast ( control => control.id === "action" || control.dataset.level );
        ( initial ?? controls [ 0 ] )?.focus();
        return;
    }

    const row    = rows [ index ];
    const column = row.indexOf ( current );
    if ( key === "ArrowLeft" || key === "ArrowRight" )
    {
        row [ column + direction ]?.focus();
        return;
    }

    const next = rows [ index + direction ];
    if ( !next )
    {
        return;
    }

    // Enter the grid from above at Level 01 and from Back at the highest unlock.
    if ( next [ 0 ].dataset.level )
    {
        next.at ( direction > 0 ? 0 : -1 ).focus();
        return;
    }

    // Prefer the chosen difficulty. Keep the same side between settings and replay choices.
    const selected = next.find ( button => button.matches ( "#difficulty-picker [aria-pressed=true]" ) );
    const position = row.length === 1 || next [ 0 ].id === "help" ? 0 : column / ( row.length - 1 );
    const target   = selected ?? next [ Math.round ( position * ( next.length - 1 ) ) ];
    target.focus();
}
