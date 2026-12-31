//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-31
// Author:      Rohin Gosling
// Description: Spread the visible main flame along the exposed top of a metal deck.
//-------------------------------------------------------------------------------------------------

import { clamp } from '../game/math.js';
import { PIXELS_PER_METRE } from './projection.js';

let flameLayer;

//-------------------------------------------------------------------------------------------------
// Service faces include the supports and the underside. Only the top edge
// of an actual deck can carry a flame along its length.

function padFlameSpread ( terrain, hit )
{
    if ( !hit || hit.ny > -.9999 || ( hit.side !== "pad" && hit.side !== "service" ) )
    {
        return null;
    }
    const deck = hit.side === "pad" ? terrain.pad : terrain.serviceStops.find ( site =>
        Math.abs ( site.y - hit.y ) < 1e-6 && Math.abs ( site.left - hit.edgeStart ) < 1e-6 &&
        Math.abs ( site.right - hit.edgeEnd ) < 1e-6 );
    if ( !deck )
    {
        return null;
    }

    // Split a half-deck span at the strike. Tilt diverts the flame towards
    // the exhaust vector while leaving a shorter tongue on the other side.
    const reach     = ( deck.right - deck.left ) * .25 * ( .35 + .65 * hit.strength );
    const bias      = clamp ( hit.dx * 1.15, -.85, .85 );
    const leftEdge  = Math.max ( 0, hit.x - deck.left );
    const rightEdge = Math.max ( 0, deck.right - hit.x );
    const overhang  = .75;
    return {
        left:  Math.min ( reach * ( 1 - bias ), leftEdge  + overhang ),
        right: Math.min ( reach * ( 1 + bias ), rightEdge + overhang ),
        leftEdge,
        rightEdge
    };
}

//-------------------------------------------------------------------------------------------------
// The origin is the contact point. Mirror each side into local metres with
// positive x pointing outwards. Use scene time so a paused frame stays still.

function paintPadFlame ( context, spread, strength, time )
{
    for ( const sign of [ -1, 1 ] )
    {
        const reach = sign < 0 ? spread.left : spread.right;
        const edge  = sign < 0 ? spread.leftEdge : spread.rightEdge;
        const span  = Math.min ( reach, edge );
        const curl  = reach - span;
        const pulse = Math.sin ( time * 34 + sign * 1.3 );
        const rise  = ( .23 + .49 * strength ) * ( 1 + .09 * pulse );
        context.save();
        context.scale ( sign * PIXELS_PER_METRE, PIXELS_PER_METRE );
        context.globalAlpha = .45 + .55 * strength;

        // Soft amber light above the hotter, flattened stream.
        context.save();
        context.scale ( reach, 2.1 * rise );
        const glow = context.createRadialGradient ( 0, 0, 0, 0, 0, 1 );
        glow.addColorStop ( 0, "#ffac3da8" );
        glow.addColorStop ( 1, "#f0581200" );
        context.fillStyle = glow;
        context.fillRect ( 0, -1, 1, 1 );
        context.restore();

        const flame = context.createLinearGradient ( 0, 0, reach, 0 );
        flame.addColorStop ( 0, "#fff4ae" );
        flame.addColorStop ( .32, "#ffb641" );
        flame.addColorStop ( .72, "#ff6b1ee6" );
        flame.addColorStop ( 1, "#ff501000" );
        context.fillStyle = flame;
        context.beginPath();
        context.moveTo ( 0, -rise );
        context.quadraticCurveTo ( .25 * span, -.4 * rise, .55 * span, -( .65 + .15 * pulse ) * rise );
        context.lineTo ( .47 * span, -.36 * rise );
        context.quadraticCurveTo ( .78 * span, -.52 * rise, span, curl ? -.25 * rise : -.04 );
        if ( curl )
        {
            // Only gas beyond the lip can turn downwards.
            context.quadraticCurveTo ( reach, -.18 * rise, reach, .85 * curl );
            context.quadraticCurveTo ( span + .45 * curl, 0, span, 0 );
        }
        context.lineTo ( 0, 0 );
        context.fill();

        context.fillStyle = "#fff9d9";
        context.beginPath();
        context.moveTo ( 0, -.68 * rise );
        context.quadraticCurveTo ( .15 * span, -.19 * rise, ( .72 + .08 * pulse ) * span, -.06 * rise );
        context.lineTo ( 0, -.04 * rise );
        context.fill();
        context.restore();
    }
}

//-------------------------------------------------------------------------------------------------
// Apply opacity to the combined glow, orange flame and white core so their
// overlap stays translucent next to the landing feet.

function drawPadFlame ( context, spread, strength, time )
{
    const { a: scale, e: x, f: y } = context.getTransform();
    const metre  = scale * PIXELS_PER_METRE;
    const left   = Math.floor ( x - spread.left * metre );
    const top    = Math.floor ( y - 2 * metre );
    const width  = Math.ceil ( x + spread.right * metre ) - left;
    const height = Math.ceil ( y + metre ) - top;

    // Match the scene's pixel grid through zoom. Leave two metres above the
    // deck for the glow and one below for the curl over the edge.
    flameLayer ??= document.createElement ( "canvas" ).getContext ( "2d" );
    const { canvas } = flameLayer;
    if ( canvas.width < width || canvas.height < height )
    {
        canvas.width  = Math.max ( canvas.width, Math.ceil ( width / 64 ) * 64 );
        canvas.height = Math.max ( canvas.height, Math.ceil ( height / 64 ) * 64 );
    }
    flameLayer.resetTransform();
    flameLayer.clearRect ( 0, 0, width, height );
    flameLayer.setTransform ( scale, 0, 0, scale, x - left, y - top );
    paintPadFlame ( flameLayer, spread, strength, time );

    context.save();
    context.resetTransform();
    context.globalAlpha *= .75;
    context.drawImage ( canvas, 0, 0, width, height, left, top, width, height );
    context.restore();
}

export { drawPadFlame, padFlameSpread };
