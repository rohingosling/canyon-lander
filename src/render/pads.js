//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Draw landing and refuelling platforms at the current camera resolution.
//-------------------------------------------------------------------------------------------------

import { lerp } from '../game/math.js';
import { floorAt } from '../simulation/terrain.js';
import { PIXELS_PER_METRE, screenX, screenY } from './projection.js';

// Logical pixels below the contact plane. The narrower service deck uses
// fewer tiles so the bevels, tile widths and fittings match the goal deck.

const TILE_HEIGHT   = 1.75;
const STRIPE_HEIGHT = 2.4;
const LANDING_TILES = 13;
const FUEL_TILES    = 9;

const STEEL     = { face: "#858789", top: "#c5c9cc", left: "#e3e7eb", shadow: "#3c4249" };
const TURQUOISE = { face: "#429e99", top: "#95f3e7", left: "#cafff7", shadow: "#17444d" };
const SPENT     = { face: "#536574", top: "#8d9ca7", left: "#adbdc9", shadow: "#253441" };

const LANDING_LIGHT = { lens: "#bb101a", flash: "#ff5852", glow: "#ff151be6", halo: "#ff06104d", edge: "#ff000000" };
const FUEL_LIGHT    = { lens: "#24d9c8", flash: "#91fff0", glow: "#2fffe6d9", halo: "#00e7c942", edge: "#00c9bd00" };

//-------------------------------------------------------------------------------------------------
function rectangle ( context, x, y, width, height, color )
{
    context.fillStyle = color;
    context.fillRect ( x, y, width, height );
}

//-------------------------------------------------------------------------------------------------
// The dark outer rim and recessed lens share one outline. Let a little of
// the halo reflect in the steel as the lamp brightens.

function drawBeaconFitting ( context, x, y, lensRadius, pulse )
{
    const radius = lensRadius + .4;
    const steel  = context.createLinearGradient ( x - .6 * radius, y - .8 * radius, x + .6 * radius, y + .8 * radius );
    steel.addColorStop ( 0, "#f0f6fc" );
    steel.addColorStop ( .22, "#b4c4d4" );
    steel.addColorStop ( .52, "#647891" );
    steel.addColorStop ( .7, "#394d66" );
    steel.addColorStop ( .92, "#a4b4c6" );
    steel.addColorStop ( 1, "#7588a0" );

    context.beginPath();
    context.arc ( x, y, radius, 0, Math.PI * 2 );
    context.globalAlpha = 1 - .45 * pulse;
    context.lineWidth   = .8;
    context.strokeStyle = "#101927";
    context.stroke();
    context.globalAlpha = 1 - .22 * pulse;
    context.lineWidth   = .46;
    context.strokeStyle = steel;
    context.stroke();
}

//-------------------------------------------------------------------------------------------------
function drawBeacon ( context, x, light, pulse )
{
    const radius = STRIPE_HEIGHT / 2;
    const y      = TILE_HEIGHT + radius;

    if ( light )
    {
        const glow = context.createRadialGradient ( x, y, .4, x, y, 15 );
        glow.addColorStop ( 0, light.flash );
        glow.addColorStop ( .14, light.glow );
        glow.addColorStop ( .38, light.halo );
        glow.addColorStop ( 1, light.edge );
        context.globalAlpha = .28 + pulse * .72;
        rectangle ( context, x - 15, y - 15, 30, 30, glow );
    }

    drawBeaconFitting ( context, x, y, radius, pulse );
    context.beginPath();
    context.arc ( x, y, radius, 0, Math.PI * 2 );
    context.globalAlpha = 1;
    context.fillStyle   = light ? light.lens : "#425063";
    context.fill();
    if ( !light )
    {
        return;
    }
    context.globalAlpha = pulse;
    context.fillStyle   = light.flash;
    context.fill();

    // The white core fades faster than the coloured halo.

    const peak = pulse ** 3;
    if ( peak > .005 )
    {
        const glowRadius = radius * 3;
        const core       = context.createRadialGradient ( x, y, radius * .78, x, y, glowRadius );
        core.addColorStop ( 0, "#ffffff" );
        core.addColorStop ( .08, "#ffffff66" );
        core.addColorStop ( .32, "#ffffff24" );
        core.addColorStop ( 1, "#ffffff00" );
        context.globalAlpha = peak;
        rectangle ( context, x - glowRadius, y - glowRadius, 2 * glowRadius, 2 * glowRadius, core );
    }
}

//-------------------------------------------------------------------------------------------------
// The top of every tile is the collision plane. A continuous backing
// keeps the sky from showing through the bevels at fractional zoom.

function drawDeck ( context, width, count, metal, light, pulse )
{
    const tileWidth = width / count;
    const bevel     = .32;
    rectangle ( context, 0, 0, width, TILE_HEIGHT, metal.shadow );
    for ( let i = 0; i < count; i++ )
    {
        const x = i * tileWidth;
        rectangle ( context, x, 0, tileWidth - bevel, TILE_HEIGHT - bevel, metal.face );
        rectangle ( context, x, 0, tileWidth - bevel, bevel, metal.top );
        rectangle ( context, x, 0, bevel, TILE_HEIGHT - bevel, metal.left );
    }

    drawBeacon ( context, tileWidth / 2, light, pulse );
    drawBeacon ( context, width - tileWidth / 2, light, pulse );
}

//-------------------------------------------------------------------------------------------------
function drawBrace ( context, x1, y1, x2, y2 )
{
    context.beginPath();
    context.moveTo ( x1, y1 );
    context.lineTo ( x2, y2 );
    context.lineWidth   = 2;
    context.strokeStyle = "#131c2c";
    context.stroke();
    context.lineWidth   = .87;
    context.strokeStyle = "#8792a5";
    context.stroke();
}

//-------------------------------------------------------------------------------------------------
// Use the same projected coordinates as the lenses, including during camera
// motion. The outer columns sit directly under the first and last tile centres.

function drawLandingPad ( context, terrain, time, reducedMotion )
{
    const pad   = terrain.pad;
    const width = screenX ( pad.right - pad.left );
    const inset = width / ( 2 * LANDING_TILES );
    const rail  = TILE_HEIGHT + STRIPE_HEIGHT;
    const pulse = reducedMotion ? 1 : ( .5 + .5 * Math.cos ( time * 2 * Math.PI ) ) ** 4;
    const feet  = [];

    context.save();
    context.translate ( screenX ( pad.left ), screenY ( pad.y ) );
    for ( let i = 0; i < 5; i++ )
    {
        const x     = lerp ( inset, width - inset, i / 4 );
        const floor = floorAt ( terrain, pad.left + x / PIXELS_PER_METRE );
        feet.push ( [ x, ( floor - pad.y ) * PIXELS_PER_METRE ] );
    }
    for ( let i = 1; i < feet.length; i++ )
    {
        const [ x1, y1 ] = feet [ i - 1 ];
        const [ x2, y2 ] = feet [ i ];
        drawBrace ( context, x1, y1 - .75, x2, rail + .75 );
        drawBrace ( context, x2, y2 - .75, x1, rail + .75 );
    }
    for ( const [ x, foot ] of feet )
    {
        rectangle ( context, x - 1.6, rail, 3.2, foot - rail, "#172438" );
        rectangle ( context, x - 1, rail, 1.6, foot - rail, "#adb9ca" );
        rectangle ( context, x - .4, rail, .85, foot - rail, "#515e77" );
        rectangle ( context, x - 3, foot - 1.5, 6, 2, "#27364a" );
        rectangle ( context, x - 2.5, foot - 1.5, 5, .68, "#aeb7c4" );
    }

    rectangle ( context, 0, 0, width, rail, "#161f2b" );
    rectangle ( context, 0, rail, width, 1.95, "#263346" );
    rectangle ( context, 0, rail, width, .72, "#98a7b7" );
    context.fillStyle = "#fbb446";
    context.beginPath();
    for ( let i = 0; i < 12; i++ )
    {
        const x = i * ( width - 5 ) / 11;
        context.moveTo ( x, rail );
        context.lineTo ( x + 2.85, rail );
        context.lineTo ( x + 5, TILE_HEIGHT );
        context.lineTo ( x + 2.15, TILE_HEIGHT );
        context.closePath();
    }
    context.fill();
    drawDeck ( context, width, LANDING_TILES, STEEL, LANDING_LIGHT, pulse );
    context.restore();
}

//-------------------------------------------------------------------------------------------------
// Mirror the arrows and end plates on the original 80 by 20 design grid.
// Only the body uses this transform. Tiles and lenses keep the same dimensions
// as the landing deck, even if the service pad's aspect ratio changes.

function drawFuelBody ( context, charged )
{
    const light = charged ? "#36efd3" : "#536875";
    const steel = context.createLinearGradient ( 0, 0, 0, 20 );
    steel.addColorStop ( 0, "#b8c6d3" );
    steel.addColorStop ( .27, "#647c92" );
    steel.addColorStop ( .38, "#a3b6c8" );
    steel.addColorStop ( .77, "#3b5167" );
    steel.addColorStop ( .86, "#8395a9" );
    steel.addColorStop ( 1, "#172339" );
    rectangle ( context, 0, 0, 80, 20, steel );
    rectangle ( context, 0, 0, 80, 5.5, "#142336" );
    rectangle ( context, 0, 18, 80, 2, "#162539" );

    for ( const side of [ 1, -1 ] )
    {
        context.save();
        if ( side < 0 )
        {
            context.translate ( 80, 0 );
            context.scale ( -1, 1 );
        }
        rectangle ( context, 8, 3.1, 24, 1.9, light );
        rectangle ( context, 8, 7, 25, 9.5, "#122332" );
        rectangle ( context, 8, 7, 25, 1.25, "#07121e" );
        rectangle ( context, 1, 1, 7, 15.5, "#243243" );
        rectangle ( context, 2, 8, 5, 7, steel );
        rectangle ( context, 3, 11, 3, 3, "#243243" );
        for ( const x of [ 10, 17, 24 ] )
        {
            context.beginPath();
            context.moveTo ( x, 9 );
            context.lineTo ( x + 3.5, 9 );
            context.lineTo ( x + 6.5, 12 );
            context.lineTo ( x + 3.5, 15 );
            context.lineTo ( x, 15 );
            context.lineTo ( x + 3, 12 );
            context.fillStyle = light;
            context.fill();
        }
        context.restore();
    }

    // A hollow, unlit droplet distinguishes a spent stop even without colour or animation.

    rectangle ( context, 32, 2, 16, 16.75, charged ? "#09373c" : "#1e2c3c" );
    context.beginPath();
    context.moveTo ( 40, 3.8 );
    context.bezierCurveTo ( 41, 5.5, 45, 9, 45, 11.5 );
    context.arc ( 40, 11.5, 5, 0, Math.PI );
    context.bezierCurveTo ( 35, 9, 39, 5.5, 40, 3.8 );
    context.closePath();
    if ( charged )
    {
        context.fillStyle = "#91fff0";
        context.fill();
        context.beginPath();
        context.arc ( 40, 11.5, 2.8, .63 * Math.PI, Math.PI );
    }
    context.lineWidth   = 1.55;
    context.lineJoin    = "round";
    context.strokeStyle = charged ? "#047165" : "#738698";
    context.stroke();
}

//-------------------------------------------------------------------------------------------------
function drawFuelStops ( context, sites, remaining, time, reducedMotion )
{
    const pulse = reducedMotion ? .85 : ( .5 + .5 * Math.cos ( time * 2 * Math.PI ) ) ** 2;
    for ( const site of sites )
    {
        const charged = remaining.some ( stop => stop.x === site.x && stop.y === site.y );
        const width   = ( site.right - site.left ) * PIXELS_PER_METRE;
        const height  = ( site.bottom - site.y ) * PIXELS_PER_METRE;
        context.save();
        context.translate ( screenX ( site.left ), screenY ( site.y ) );
        context.save();
        context.scale ( width / 80, height / 20 );
        drawFuelBody ( context, charged );
        context.restore();
        if ( charged )
        {
            drawDeck ( context, width, FUEL_TILES, TURQUOISE, FUEL_LIGHT, pulse );
        }
        else
        {
            drawDeck ( context, width, FUEL_TILES, SPENT, null, 0 );
        }
        context.restore();
    }
}

export { drawFuelStops, drawLandingPad };
