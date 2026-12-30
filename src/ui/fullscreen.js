//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Fullscreen requests for the whole shell with a windowed fallback.
//-------------------------------------------------------------------------------------------------

import { element } from './elements.js';

function installFullscreen ( fitCanvas )
{

    // Enter on an explicit tap, as required by the Fullscreen API. Fullscreen
    // the entire game, not just the canvas, so the HUD and controls stay visible.

    let fullscreenChanging = false;

    function gameIsFullscreen ()
    {
        return ( document.fullscreenElement || document.webkitFullscreenElement ) === element ( "game" );
    }

    let noticeTimer;
    function updateFullscreenButton ()
    {
        const active = gameIsFullscreen();
        const button = element ( "fullscreen" );
        const label  = active ? "Exit full screen" : "Full screen";
        button.title = label + " (F)";
        button.setAttribute ( "aria-label", label );
        button.setAttribute ( "aria-pressed", String ( active ) );
    }

    function fullscreenNotice ( message = "" )
    {
        const status       = element ( "fullscreen-status" );
        status.textContent = message;
        status.hidden      = !message;
        clearTimeout ( noticeTimer );
        if ( message )
        {
            noticeTimer = setTimeout ( fullscreenNotice, 5000 );
        }
    }
    async function toggleFullscreen ()
    {
        if ( fullscreenChanging )
        {
            return;
        }
        fullscreenChanging = true;
        fullscreenNotice();
        const game   = element ( "game" );
        const active = gameIsFullscreen();
        try
        {
            if ( active )
            {
                const exit = document.exitFullscreen || document.webkitExitFullscreen;
                if ( !exit )
                {
                    throw new Error ( "Fullscreen exit unavailable" );
                }
                await exit.call ( document );
            }
            else
            {
                const enter = game.requestFullscreen || game.webkitRequestFullscreen;
                if ( !enter )
                {
                    throw new Error ( "Fullscreen unavailable" );
                }

                // Do not await other work before requesting: the tap supplies the
                // browser's transient user activation.

                await enter.call ( game );
            }
        }
        catch ( _ )
        {
            fullscreenNotice ( active ? "Use your browser to exit full screen." :
                "Full screen unavailable. Continue in this window." );
        }
        finally
        {
            fullscreenChanging = false;
            updateFullscreenButton();
        }
    }
    element ( "fullscreen" ).addEventListener ( "click", toggleFullscreen );
    for ( const event of [ "fullscreenchange", "webkitfullscreenchange" ] )
    {
        document.addEventListener ( event, () =>
        {
            // A delayed exit event can arrive after the next request has been denied.
            // Only a new request or the notice timer should clear that failure message.

            updateFullscreenButton();
            fitCanvas();
        } );
    }
}

export { installFullscreen };
