//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Flash the white roof light near a landing, refuelling or repair deck.
//-------------------------------------------------------------------------------------------------

import { STROBE_RADIUS, STROBE_Y } from '../game/lander.js';
import { PIXELS_PER_METRE, project } from './projection.js';

const STROBE_RANGE = 15;
let strobeEnabled  = true;

//-------------------------------------------------------------------------------------------------
function toggleStrobe ()
{
    strobeEnabled = !strobeEnabled;
}

//-------------------------------------------------------------------------------------------------
// Use the closest point on the deck, including either end. Spent service pads remain physical
// landing sites. The scene clock keeps the flash in step with pauses, replays and exports.

function strobeIntensity ( craft, terrain, time, reducedMotion )
{
    function nearby ( deck )
    {
        const dx = Math.max ( deck.left - craft.x, 0, craft.x - deck.right );
        return dx ** 2 + ( deck.y - craft.y ) ** 2 <= STROBE_RANGE ** 2;
    }

    if ( !strobeEnabled || !( nearby ( terrain.pad ) || terrain.serviceStops.some ( nearby ) ) )
    {
        return 0;
    }
    return reducedMotion ? .65 : Math.max ( 0, Math.cos ( time * 2 * Math.PI ) ) ** 12;
}

//-------------------------------------------------------------------------------------------------
function drawLandingStrobe ( context, craft, terrain, time, reducedMotion, transform3D )
{
    const intensity = strobeIntensity ( craft, terrain, time, reducedMotion );
    if ( intensity < .01 )
    {
        return;
    }

    // Light spills beyond the dome onto the roof, with a white core still visible at live flight scale.

    const [ x, y ] = project ( transform3D ( [ 0, STROBE_Y, 0 ] ) );
    const core     = 1.65 * STROBE_RADIUS * PIXELS_PER_METRE;
    const radius   = 15;
    const glow     = context.createRadialGradient ( x, y, 0, x, y, radius );
    glow.addColorStop ( 0, "#ffffff" );
    glow.addColorStop ( core / radius, "#ffffff" );
    glow.addColorStop ( .18, "#ffffffc4" );
    glow.addColorStop ( .38, "#ffffff55" );
    glow.addColorStop ( 1, "#ffffff00" );
    context.save();
    context.globalAlpha              = intensity;
    context.globalCompositeOperation = "lighter";
    context.fillStyle                = glow;
    context.fillRect ( x - radius, y - radius, 2 * radius, 2 * radius );
    context.restore();
}

export { drawLandingStrobe, strobeEnabled, strobeIntensity, toggleStrobe };
