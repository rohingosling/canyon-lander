//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Combine independently held keyboard and pointer commands and clear them at cutoff.
//-------------------------------------------------------------------------------------------------

import { element } from '../ui/elements.js';
import { createActionQueue } from './actions.js';

const KEY_MAP = Object.freeze (
{
    KeyA:       "left",
    ArrowLeft:  "left",
    KeyD:       "right",
    ArrowRight: "right",
    Space:      "main",
    KeyW:       "main",
    ArrowUp:    "main"
} );

const buttons = { left: element ( "left" ), right: element ( "right" ), main: element ( "thrust" ) };
const held    = { left: new Set(), right: new Set(), main: new Set() };
const actions = createActionQueue();
let enabled   = false;

const press = ( name, id ) =>
{
    if ( !enabled )
    {
        return;
    }
    if ( !held [ name ].size )
    {
        actions.change ( name, true, performance.now() / 1000 );
    }
    held [ name ].add ( id );
    buttons [ name ].classList.add ( "active" );
};
const release = ( name, id ) =>
{
    if ( held [ name ].delete ( id ) && !held [ name ].size )
    {
        actions.change ( name, false, performance.now() / 1000 );
    }
    buttons [ name ].classList.toggle ( "active", held [ name ].size > 0 );
};

//-------------------------------------------------------------------------------------------------
function clearControls ()
{
    actions.clear();
    for ( const command in held )
    {
        held [ command ].clear();
        buttons [ command ].classList.remove ( "active" );
    }
}

//-------------------------------------------------------------------------------------------------
function setControlsEnabled ( active )
{
    enabled = active;
    for ( const command in buttons )
    {
        buttons [ command ].disabled = !active;
    }
    if ( !active )
    {
        clearControls();
    }
}

for ( const name in buttons )
{
    const button = buttons [ name ];
    button.addEventListener ( "pointerdown", event =>
    {
        event.preventDefault();
        if ( enabled )
        {
            button.setPointerCapture ( event.pointerId );
            press ( name, event.pointerId );
        }
    } );
    for ( const eventType of [ "pointerup", "pointercancel", "lostpointercapture" ] )
    {
        button.addEventListener ( eventType, event => release ( name, event.pointerId ) );
    }
    button.addEventListener ( "contextmenu", event => event.preventDefault() );
}

element ( "screen" ).addEventListener ( "keydown", event =>
{
    if ( event.metaKey || event.ctrlKey || event.altKey || event.isComposing )
    {
        return;
    }
    if ( enabled && KEY_MAP [ event.code ] )
    {
        event.preventDefault();
        if ( !event.repeat )
        {
            press ( KEY_MAP [ event.code ], event.code );
        }
    }
} );
window.addEventListener ( "keyup", event =>
{
    if ( KEY_MAP [ event.code ] )
    {
        release ( KEY_MAP [ event.code ], event.code );
    }
} );

//-------------------------------------------------------------------------------------------------
const readActions = actions.sample;

export { clearControls, readActions, setControlsEnabled };
