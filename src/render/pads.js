//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Draw landing, refuelling and repair platforms at the current camera resolution.
//-------------------------------------------------------------------------------------------------

import { MAX_STRUCTURE } from '../game/constants.js';
import { lerp } from '../game/math.js';
import { floorAt } from '../simulation/terrain.js';
import { PIXELS_PER_METRE, screenX, screenY } from './projection.js';

// Logical pixels below the contact plane. The narrower service deck uses
// fewer tiles so the bevels, tile widths and fittings match the goal deck.

const TILE_HEIGHT   = 1.75;
const STRIPE_HEIGHT = 2.4;
const LANDING_TILES = 13;
const SERVICE_TILES = 9;

const STEEL = { face: "#858789", top: "#c5c9cc", left: "#e3e7eb", shadow: "#3c4249" };
const SPENT = { face: "#536574", top: "#8d9ca7", left: "#adbdc9", shadow: "#253441" };

const LANDING_LIGHT = { lens: "#bb101a", flash: "#ff5852", glow: "#ff151be6", halo: "#ff06104d", edge: "#ff000000" };
const LANDED_LIGHT  = { lens: "#12e65c", flash: "#50ff8a", glow: "#13ff6aee", halo: "#00ff6359", edge: "#00ff6300" };

const FUEL =
{
    metal:     { face: "#267bda", top: "#8dc7ff", left: "#d2ecff", shadow: "#113865" },
    beacon:    { lens: "#208eff", flash: "#add8ff", glow: "#268affee", halo: "#006eff59", edge: "#006eff00" },
    arrow:     "#369cff",
    panel:     "#0b2448",
    icon:      "#94ceff",
    traceIcon: traceDroplet
};

const REPAIR =
{
    metal:     { face: "#d03943", top: "#ff9e9c", left: "#ffdcda", shadow: "#591821" },
    beacon:    { lens: "#ff3946", flash: "#ffb2ac", glow: "#ff2436ed", halo: "#ff133454", edge: "#ff133400" },
    arrow:     "#ff4950",
    panel:     "#451121",
    icon:      "#ff9c95",
    traceIcon: traceSpanner
};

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
// Canvas and the level editor trace the same X braces. Subdivide tall service
// bays into tiers that follow the individual column lengths on a slope.

function traceGirderBraces ( feet, rail, inset, tierHeight, stroke )
{
    const top = rail + inset;
    for ( let i = 1; i < feet.length; i++ )
    {
        const [ x1, y1 ] = feet [ i - 1 ];
        const [ x2, y2 ] = feet [ i ];
        const height     = ( y1 + y2 ) / 2 - rail;
        const tiers      = Math.max ( 1, Math.round ( height / tierHeight ) );
        for ( let j = 0; j < tiers; j++ )
        {
            const upper = j / tiers;
            const lower = ( j + 1 ) / tiers;
            stroke ( x1, lerp ( top, y1 - inset, lower ), x2, lerp ( top, y2 - inset, upper ) );
            stroke ( x2, lerp ( top, y2 - inset, lower ), x1, lerp ( top, y1 - inset, upper ) );
        }
    }
}

//-------------------------------------------------------------------------------------------------
function drawGirders ( context, width, rail, feet, tierHeight = Infinity )
{
    traceGirderBraces ( feet, rail, .75, tierHeight, ( x1, y1, x2, y2 ) => drawBrace ( context, x1, y1, x2, y2 ) );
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
}

//-------------------------------------------------------------------------------------------------
function drawLandingPad ( context, terrain, time, reducedMotion, landedOnPad = false )
{
    const pad   = terrain.pad;
    const width = screenX ( pad.right - pad.left );
    const rail  = TILE_HEIGHT + STRIPE_HEIGHT;
    const inset = width / ( 2 * LANDING_TILES );
    const feet  = [];

    // Hold the green glow below the white flash peak, even with reduced motion.

    const light = landedOnPad ? LANDED_LIGHT : LANDING_LIGHT;
    const pulse = landedOnPad ? .5 : reducedMotion ? 1 : ( .5 + .5 * Math.cos ( time * 2 * Math.PI ) ) ** 4;

    for ( let i = 0; i <= 4; i++ )
    {
        const x     = lerp ( inset, width - inset, i / 4 );
        const floor = floorAt ( terrain, pad.left + x / PIXELS_PER_METRE );
        feet.push ( [ x, ( floor - pad.y ) * PIXELS_PER_METRE ] );
    }

    context.save();
    context.translate ( screenX ( pad.left ), screenY ( pad.y ) );
    drawGirders ( context, width, rail, feet );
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
    drawDeck ( context, width, LANDING_TILES, STEEL, light, pulse );
    context.restore();
}

//-------------------------------------------------------------------------------------------------
// One pair stays lit until the supply runs out. Allow for rounding when a
// transfer lands exactly on the two-thirds boundary.

function serviceArrowCount ( supply, capacity )
{
    if ( supply <= 0 )
    {
        return 0;
    }
    if ( supply >= capacity )
    {
        return 3;
    }
    return supply + 1e-9 >= capacity * 2 / 3 ? 2 : 1;
}

//-------------------------------------------------------------------------------------------------
function traceDroplet ( context, charged )
{
    context.moveTo ( 40, 3.8 );
    context.bezierCurveTo ( 41, 5.5, 45, 9, 45, 11.5 );
    context.arc ( 40, 11.5, 5, 0, Math.PI );
    context.bezierCurveTo ( 35, 9, 39, 5.5, 40, 3.8 );
    context.closePath();
    if ( charged )
    {
        context.moveTo ( 36.5, 11.5 );
        context.bezierCurveTo ( 36.5, 13.1, 37.4, 14.3, 38.6, 14.8 );
        context.lineTo ( 39.2, 13.3 );
        context.bezierCurveTo ( 38.5, 13, 38, 12.4, 38, 11.5 );
        context.closePath();
    }
}

//-------------------------------------------------------------------------------------------------
function traceSpanner ( context, charged )
{
    context.moveTo ( 43.8, 4.2 );
    context.lineTo ( 41, 7 );
    context.lineTo ( 43.5, 9.5 );
    context.lineTo ( 46.4, 6.6 );
    context.bezierCurveTo ( 47.6, 9.9, 44.7, 12.9, 41.5, 12 );
    context.lineTo ( 37.2, 16.3 );
    context.bezierCurveTo ( 35.2, 18.3, 32.3, 15.4, 34.3, 13.4 );
    context.lineTo ( 38.7, 9 );
    context.bezierCurveTo ( 37.8, 5.9, 40.6, 3.2, 43.8, 4.2 );
    context.closePath();
    if ( charged )
    {
        context.moveTo ( 36.8, 14.8 );
        context.arc ( 35.9, 14.8, .9, 0, Math.PI * 2 );
    }
}

//-------------------------------------------------------------------------------------------------
// A chamfered steel bezel sits between the tile row and the lower rail.
// Reverse the highlight on the inner rim to recess the coloured face.

function drawServiceBadge ( context, style, charged )
{
    context.save();
    context.translate ( 40, 11 );
    const rim = context.createLinearGradient ( -5, -8, 5, 8 );
    rim.addColorStop ( 0, "#e0edf8" );
    rim.addColorStop ( .32, "#8da4ba" );
    rim.addColorStop ( .60, "#495f78" );
    rim.addColorStop ( .85, "#687c92" );
    rim.addColorStop ( 1, "#b1c3d3" );

    function plate ( radius, cut, color )
    {
        context.beginPath();
        for ( let i = 0; i < 4; i++ )
        {
            context.lineTo ( cut - radius, -radius );
            context.lineTo ( radius - cut, -radius );
            context.rotate ( Math.PI / 2 );
        }
        context.closePath();
        context.fillStyle = color;
        context.fill();
    }

    plate ( 9, 1.9, "#071221" );
    plate ( 8.35, 1.55, rim );
    plate ( 7.25, 1.25, "#101a28" );
    context.translate ( 0, .25 );
    plate ( 6.75, 1.1, charged ? style.panel : "#1e2c3c" );

    // A hollow, unlit icon distinguishes a spent stop even without colour or animation.

    context.scale ( .86, .86 );
    context.translate ( -40, -10.5 );
    context.beginPath();
    style.traceIcon ( context, charged );
    if ( charged )
    {
        context.fillStyle = style.icon;
        context.fill ( "evenodd" );
    }
    else
    {
        context.lineWidth   = 1.55;
        context.lineJoin    = "round";
        context.strokeStyle = "#738698";
        context.stroke();
    }
    context.restore();
}

//-------------------------------------------------------------------------------------------------
// Mirror the arrows and end plates on the original 80 by 20 design grid.
// Only the body uses this transform. Tiles and lenses keep the same dimensions
// as the landing deck, even if the service pad's aspect ratio changes.

function drawServiceBody ( context, style, arrowCount )
{
    const charged = arrowCount > 0;
    const unlit   = "#536875";
    const light   = charged ? style.arrow : unlit;
    const steel   = context.createLinearGradient ( 0, 0, 0, 20 );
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
        for ( let i = 0; i < 3; i++ )
        {
            const x = 24 - 7 * i;
            context.beginPath();
            context.moveTo ( x, 9 );
            context.lineTo ( x + 3.5, 9 );
            context.lineTo ( x + 6.5, 12 );
            context.lineTo ( x + 3.5, 15 );
            context.lineTo ( x, 15 );
            context.lineTo ( x + 3, 12 );
            context.fillStyle = i < arrowCount ? light : unlit;
            context.fill();
        }
        context.restore();
    }

    drawServiceBadge ( context, style, charged );
}

//-------------------------------------------------------------------------------------------------
function drawServicePad ( context, site, style, arrowCount, pulse )
{
    const width   = ( site.right - site.left ) * PIXELS_PER_METRE;
    const height  = ( site.bottom - site.y ) * PIXELS_PER_METRE;
    const feet    = site.feet.map ( ( { x, y } ) => [ screenX ( x - site.left ), ( y - site.y ) * PIXELS_PER_METRE ] );
    const span    = screenX ( site.feet [ 1 ].x - site.feet [ 0 ].x );
    const charged = arrowCount > 0;
    context.save();
    context.translate ( screenX ( site.left ), screenY ( site.y ) );
    drawGirders ( context, width, height, feet, span );
    context.save();
    context.scale ( width / 80, height / 20 );
    drawServiceBody ( context, style, arrowCount );
    context.restore();
    drawDeck ( context, width, SERVICE_TILES, charged ? style.metal : SPENT, charged ? style.beacon : null, charged ? pulse : 0 );
    context.restore();
}

//-------------------------------------------------------------------------------------------------
function drawServiceStops ( context, terrain, scene, time, reducedMotion )
{
    const pulse = reducedMotion ? .85 : ( .5 + .5 * Math.cos ( time * 2 * Math.PI ) ) ** 2;
    for ( const site of terrain.fuelStops )
    {
        const supply     = scene.fuelStops.find ( stop => stop.x === site.x && stop.y === site.y );
        const arrowCount = supply ? serviceArrowCount ( supply.fuel, supply.capacity ) : 0;
        drawServicePad ( context, site, FUEL, arrowCount, pulse );
    }
    if ( terrain.repairStop )
    {
        const arrowCount = serviceArrowCount ( scene.repairSupply, MAX_STRUCTURE );
        drawServicePad ( context, terrain.repairStop, REPAIR, arrowCount, pulse );
    }
}

export { drawServiceStops, drawLandingPad, traceGirderBraces };
