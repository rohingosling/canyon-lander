//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Handle discrete session commands separately from held flight keys.
//-------------------------------------------------------------------------------------------------

import { element } from '../ui/elements.js';
import { moveButtonFocus } from './navigation.js';

export function installShortcuts ( { pause, resume, restart, skip, mode, inReplay, startKeyboardSeek, stopKeyboardSeek } )
{
    const helpDialog    = element ( "help-dialog" );
    const restartDialog = element ( "restart-dialog" );
    const screen        = element ( "screen" );
    const timeline      = element ( "progress" );
    const toggleReplay  = element ( "toggle-replay" );
    const restartReplay = element ( "restart-replay" );
    const saveFrame     = element ( "save-frame" );
    const isPlaying     = () => element ( "overlay" ).hidden;
    let returnToFlight  = false;

    // A pointer command should take effect before moving focus away from the canvas.

    for ( const id of [ "help", "pause", "fullscreen", "toggle-replay", "restart-replay", "save-frame", "skip" ] )
    {
        element ( id ).addEventListener ( "pointerdown", event =>
        {
            if ( isPlaying() )
            {
                event.preventDefault();
            }
        } );
    }

    function interrupt ()
    {
        returnToFlight = false;
        if ( isPlaying() )
        {
            pause();
        }
        else
        {
            stopKeyboardSeek();
        }
    }

    // WebKit can blur the canvas without focusing the pressed range control.
    // Keep the session active for that press and for focus moves within playback.

    const replayControls = [ screen, timeline, toggleReplay, restartReplay, saveFrame, element ( "skip" ) ];
    for ( const control of replayControls )
    {
        control.addEventListener ( "blur", event =>
        {
            if ( mode() === "replay" && ( replayControls.includes ( event.relatedTarget ) || timeline.matches ( ":active" ) ) )
            {
                return;
            }
            interrupt();
        } );
    }
    window.addEventListener ( "blur", interrupt );
    document.addEventListener ( "visibilitychange", () =>
    {
        if ( document.hidden )
        {
            interrupt();
        }
    } );

    element ( "pause" ).addEventListener ( "click", pause );
    toggleReplay.addEventListener ( "click", () =>
    {
        if ( mode() === "replay" )
        {
            pause();
        }
        else if ( inReplay() )
        {
            resume();
        }
    } );
    element ( "skip" ).addEventListener ( "click", skip );
    element ( "help" ).addEventListener ( "click", () =>
    {
        interrupt();
        helpDialog.showModal();
    } );
    element ( "close-help" ).addEventListener ( "click", () => helpDialog.close() );

    // Cancelling from a flight returns straight to it unless focus was lost in the meantime.

    function requestRestart ()
    {
        const playing = isPlaying();
        interrupt();
        if ( [ "landed", "missed", "crashed" ].includes ( mode() ) )
        {
            restart();
        }
        else if ( mode() === "paused" )
        {
            returnToFlight = playing;
            restartDialog.showModal();
        }
    }

    function cancelRestart ()
    {
        restartDialog.close();
        if ( returnToFlight )
        {
            resume();
        }
        returnToFlight = false;
    }

    element ( "restart" ).addEventListener ( "click", requestRestart );
    element ( "replay-level" ).addEventListener ( "click", requestRestart );
    element ( "confirm-restart" ).addEventListener ( "click", () =>
    {
        returnToFlight = false;
        restartDialog.close();
        restart();
    } );
    element ( "cancel-restart" ).addEventListener ( "click", cancelRestart );
    restartDialog.addEventListener ( "cancel", event =>
    {
        event.preventDefault();
        cancelRestart();
    } );

    function seekDirection ( code )
    {
        return code === "ArrowLeft" ? -1 : code === "ArrowRight" ? 1 : 0;
    }

    window.addEventListener ( "keyup", event =>
    {
        const direction = seekDirection ( event.code );
        if ( direction )
        {
            stopKeyboardSeek ( direction );
        }
    } );

    window.addEventListener ( "keydown", event =>
    {
        if ( event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.isComposing ||
             ( event.target !== timeline && event.target.matches?. ( "input, textarea, select, [contenteditable]" ) ) )
        {
            return;
        }

        // Do not let a held command follow focus onto the next menu or close a second dialog.

        if ( event.repeat && [ "KeyP", "Escape", "KeyR", "KeyF", "KeyH", "Enter", "NumpadEnter", "Space" ].includes ( event.code ) )
        {
            event.preventDefault();
            return;
        }
        if ( helpDialog.open )
        {
            if ( event.code === "KeyH" )
            {
                helpDialog.close();
            }
            return;
        }
        // Seek on the replay canvas, slider or paused Resume button. Once a
        // player moves to the buttons, arrows move focus and Space activates.

        const replayFocus = !restartDialog.open && inReplay() && ( event.target === screen || event.target === timeline ||
            event.target === element ( "action" ) || event.target === document.body );
        const direction   = seekDirection ( event.code );
        if ( replayFocus && direction )
        {
            event.preventDefault();
            if ( !event.repeat )
            {
                startKeyboardSeek ( direction );
            }
            return;
        }
        if ( event.key.startsWith ( "Arrow" ) && event.target !== timeline && ( !isPlaying() || inReplay() ) )
        {
            event.preventDefault();
            if ( !event.repeat )
            {
                moveButtonFocus ( event.key, event.target );
            }
            return;
        }
        if ( restartDialog.open || ( event.code === "Space" && !replayFocus ) )
        {
            return;
        }
        if ( event.code === "Escape" && !element ( "level-picker" ).hidden )
        {
            event.preventDefault();
            element ( "back-to-menu" ).click();
            return;
        }
        switch ( event.code )
        {
            case "Space":
            case "KeyP":
            case "Escape":
                if ( isPlaying() )
                {
                    pause();
                }
                else if ( mode() === "paused" )
                {
                    resume();
                }
                else
                {
                    return;
                }
                break;
            case "KeyH":
                element ( "help" ).click();
                break;
            case "KeyF":
                element ( "fullscreen" ).click();
                break;
            case "KeyR":
                requestRestart();
                break;
            case "Enter":
            case "NumpadEnter":
                if ( event.target !== screen && event.target !== timeline )
                {
                    return;
                }
                skip();
                break;
            default:
                return;
        }
        event.preventDefault();
    } );
}
