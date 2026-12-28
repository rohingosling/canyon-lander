//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-28
// Author:      Rohin Gosling
// Description: Transparent analog flight instruments for the two canyon walls.
//-------------------------------------------------------------------------------------------------

import { driftAngle, verticalAngle } from '../ui/instrument-needles.js';

const MARKING_COLOR   = "#ffffff";
const EDGE            = "#031405da";
const FACE_OPACITY    = .5;
const MARKING_OPACITY = .6;
const GROUND_OPACITY  = .2;
const TURN            = 2 * Math.PI;
const DEGREE          = Math.PI / 180;
const DIAL_RADIUS     = 100;
const INNER_RING      = 83;
const VOR_TRAVEL      = 54;
const FACES           = new Map();

const altitudeAngle = metres => metres * TURN / 10;
const fuelAngle     = fraction => ( fraction * 240 - 120 ) * DEGREE;

//-------------------------------------------------------------------------------------------------
// Draw a narrow dark edge under the markings to keep the rock texture visible between them.

function stroke ( context, width = 2 )
{
    context.strokeStyle = EDGE;
    context.lineWidth   = width + 2;
    context.stroke();
    context.strokeStyle = MARKING_COLOR;
    context.lineWidth   = width;
    context.stroke();
}

function fillSymbol ( context )
{
    context.closePath();
    context.strokeStyle = EDGE;
    context.lineWidth   = 2.5;
    context.stroke();
    context.fillStyle = MARKING_COLOR;
    context.fill();
}

function label ( context, text, x, y, size = 18 )
{
    context.font         = `bold ${ size }px Arial, sans-serif`;
    context.textAlign    = "center";
    context.textBaseline = "middle";
    context.strokeStyle  = EDGE;
    context.lineWidth    = 3;
    context.strokeText ( text, x, y );
    context.fillStyle = MARKING_COLOR;
    context.fillText ( text, x, y );
}

//-------------------------------------------------------------------------------------------------
// Angles run clockwise from twelve o'clock. Keep the numerals upright around the inner ring.

function tick ( context, angle, length )
{
    const x = Math.sin ( angle );
    const y = -Math.cos ( angle );
    context.moveTo ( x * INNER_RING, y * INNER_RING );
    context.lineTo ( x * ( INNER_RING + length ), y * ( INNER_RING + length ) );
}

function drawScale ( context, angleAt, { first, last, interval, subdivisions } )
{
    const steps = Math.round ( ( last - first ) * subdivisions / interval );
    for ( let i = 0; i <= steps; i++ )
    {
        const value    = first + interval * i / subdivisions;
        const angle    = angleAt ( value );
        const major    = i % subdivisions === 0;
        const midpoint = i % subdivisions === subdivisions / 2;
        tick ( context, angle, major ? 17 : midpoint ? 11 : 7 );
        if ( major )
        {
            label ( context, Math.abs ( value ), 67 * Math.sin ( angle ), -67 * Math.cos ( angle ) );
        }
    }
}

function fuelFace ( context )
{
    const marks = [ "E", "¼", "½", "¾", "F" ];
    for ( let i = 0; i <= 20; i++ )
    {
        const angle = fuelAngle ( i / 20 );
        const major = i % 5 === 0;
        tick ( context, angle, major ? 17 : 8 );
        if ( major )
        {
            label ( context, marks [ i / 5 ], 68 * Math.sin ( angle ), -68 * Math.cos ( angle ), 24 );
        }
    }
    label ( context, "FUEL", 0, 47, 23 );
}

function driftFace ( context )
{
    drawScale ( context, driftAngle, { first: -10, last: 10, interval: 2, subdivisions: 4 } );
    label ( context, "L", -37, 0, 16 );
    label ( context, "R",  37, 0, 16 );
    label ( context, "DRIFT", 0, 30, 16 );
    label ( context, "m/s", 0, 49, 15 );
}

// The centre ring marks alignment. Four dots on either side cover the eight
// metres from the centre of the landing pad to its edge.

function vorFace ( context )
{
    for ( let degrees = 0; degrees < 360; degrees += 10 )
    {
        tick ( context, degrees * DEGREE, degrees % 30 === 0 ? 17 : 8 );
    }
    context.moveTo ( 8, 0 );
    context.arc ( 0, 0, 8, 0, TURN );
    for ( const side of [ -1, 1 ] )
    {
        for ( let i = 1; i <= 4; i++ )
        {
            const x = side * VOR_TRAVEL * i / 4;
            context.moveTo ( x + 2, 0 );
            context.arc ( x, 0, 2, 0, TURN );
        }
    }
    label ( context, "L", -69, 0, 16 );
    label ( context, "R",  69, 0, 16 );
    label ( context, "VOR", 0, -57, 20 );
    label ( context, "2 m/DOT", 0, 56, 15 );
}

function altitudeFace ( context )
{
    // The last fifth of a metre leads back to the zero mark shared by both hands.

    drawScale ( context, altitudeAngle, { first: 0, last: 9.8, interval: 1, subdivisions: 5 } );
    label ( context, "ALT", 0, -37, 17 );
    label ( context, "m", 0, -20, 16 );
    label ( context, "Ground", 0, 22, 13 );
    label ( context, "Radar", 0, 40, 13 );
}

function verticalSpeedFace ( context )
{
    drawScale ( context, verticalAngle, { first: -20, last: 20, interval: 5, subdivisions: 5 } );
    label ( context, "V/S", 42, -10, 16 );
    label ( context, "m/s", 42,  10, 16 );
    for ( const side of [ -1, 1 ] )
    {
        context.moveTo ( -29, 17 * side );
        context.lineTo ( -29, 36 * side );
        context.moveTo ( -35, 30 * side );
        context.lineTo ( -29, 36 * side );
        context.lineTo ( -23, 30 * side );
    }
}

function attitudeFace ( context )
{
    for ( const degrees of [ -60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60 ] )
    {
        tick ( context, degrees * DEGREE, degrees % 30 === 0 ? 17 : 8 );
    }
}

//-------------------------------------------------------------------------------------------------
// Round the backing surface up for the fractional fuel radius and leave room for the rim.

function dialSize ( radius )
{
    return 2 * Math.ceil ( radius ) + 8;
}

// Cache only the current resolution of each transparent dial. The hands and horizon move
// independently, so camera motion and replay seeking never rebuild the scales.

function drawFace ( context, face, radius )
{
    const size   = dialSize ( radius );
    const cached = FACES.get ( face );
    let image    = cached?.image;
    if ( cached?.radius !== radius )
    {
        image        = document.createElement ( "canvas" );
        image.width  = size;
        image.height = size;
        const dial   = image.getContext ( "2d" );
        dial.translate ( size / 2, size / 2 );
        dial.scale ( radius / DIAL_RADIUS, radius / DIAL_RADIUS );
        dial.lineJoin = "round";
        dial.beginPath();
        for ( const ring of [ INNER_RING, DIAL_RADIUS ] )
        {
            dial.moveTo ( ring, 0 );
            dial.arc ( 0, 0, ring, 0, TURN );
        }
        face ( dial );
        stroke ( dial );
        FACES.set ( face, { image, radius } );
    }
    const extent = size * DIAL_RADIUS / radius;
    context.drawImage ( image, -extent / 2, -extent / 2, extent, extent );
}

//-------------------------------------------------------------------------------------------------
function drawNeedle ( context, angle, short = false )
{
    const shaft = short ? 4 : 2;
    const head  = short ? 8 : 5;
    const tip   = short ? 43 : 59;
    context.save();
    context.rotate ( angle );
    context.beginPath();
    context.moveTo ( -shaft, -6 );
    context.lineTo ( -shaft, 15 - tip );
    context.lineTo ( -head, 15 - tip );
    context.lineTo ( 0, -tip );
    context.lineTo ( head, 15 - tip );
    context.lineTo ( shaft, 15 - tip );
    context.lineTo ( shaft, -6 );
    fillSymbol ( context );
    context.restore();
}

function drawHub ( context )
{
    context.beginPath();
    context.arc ( 0, 0, 7, 0, TURN );
    stroke ( context, 2.5 );
    context.beginPath();
    context.arc ( 0, 0, 2.5, 0, TURN );
    context.fillStyle = MARKING_COLOR;
    context.fill();
}

//-------------------------------------------------------------------------------------------------
function drawFuelGauge ( context, fraction, radius )
{
    drawFace ( context, fuelFace, radius );
    drawNeedle ( context, fuelAngle ( fraction ) );
    drawHub ( context );
}

function drawDriftIndicator ( context, angle, radius )
{
    drawFace ( context, driftFace, radius );
    drawNeedle ( context, angle );
    drawHub ( context );
}

function drawVerticalSpeedIndicator ( context, angle, radius )
{
    drawFace ( context, verticalSpeedFace, radius );
    drawNeedle ( context, angle );
    drawHub ( context );
}

function drawVORIndicator ( context, deviation, radius )
{
    drawFace ( context, vorFace, radius );
    const x = deviation * VOR_TRAVEL;
    context.beginPath();
    context.moveTo ( x, -38 );
    context.lineTo ( x, 38 );
    stroke ( context, 6 );
}

function drawAltimeter ( context, altitude, radius )
{
    drawFace ( context, altitudeFace, radius );
    if ( altitude >= 100 )
    {
        label ( context, "100+", -35, 0, 16 );
    }
    drawNeedle ( context, altitudeAngle ( altitude / 10 ), true );
    drawNeedle ( context, altitudeAngle ( altitude ) );
    drawHub ( context );
}

//-------------------------------------------------------------------------------------------------
// The lander symbol stays level. The horizon and ground rotate about the
// centre because the simulation has no pitch axis.

function drawAttitudeIndicator ( context, horizonAngle, radius )
{
    context.save();
    context.rotate ( horizonAngle );

    // The entire dial is composited at MARKING_OPACITY. Compensate here
    // so the ground contributes 20% white over the black face on screen.

    context.fillStyle   = MARKING_COLOR;
    context.globalAlpha = GROUND_OPACITY / MARKING_OPACITY;
    context.beginPath();
    context.arc ( 0, 0, DIAL_RADIUS - 1, 0, Math.PI );
    context.fill();
    context.globalAlpha = 1;

    context.beginPath();
    context.moveTo ( -99, 0 );
    context.lineTo ( 99, 0 );
    for ( const degrees of [ -60, -30, 30, 60 ] )
    {
        context.moveTo ( 0, 0 );
        context.lineTo ( INNER_RING * Math.sin ( degrees * DEGREE ), INNER_RING * Math.cos ( degrees * DEGREE ) );
    }
    for ( const step of [ -4, -3, -2, -1, 1, 2, 3, 4 ] )
    {
        const length = step % 2 === 0 ? 17 : 9;
        context.moveTo ( -length, step * 10 );
        context.lineTo (  length, step * 10 );
    }
    stroke ( context, 1.8 );
    if ( radius >= 70 )
    {
        for ( const side of [ -1, 1 ] )
        {
            for ( const step of [ -4, -2, 2, 4 ] )
            {
                label ( context, Math.abs ( step ) * 5, side * 27, step * 10, 10 );
            }
        }
    }
    context.beginPath();
    context.moveTo ( 0, -82 );
    context.lineTo ( 6, -71 );
    context.lineTo ( -6, -71 );
    fillSymbol ( context );
    context.restore();

    drawFace ( context, attitudeFace, radius );
    context.beginPath();
    context.moveTo ( -67, 0 );
    context.lineTo ( -25, 0 );
    context.arc ( 0, 0, 25, Math.PI, 0, true );
    context.lineTo ( 67, 0 );
    stroke ( context, 5 );
}

//-------------------------------------------------------------------------------------------------
// Compose each dial on a shared transparent surface so the needle, markings and horizon
// have a single opacity even where they overlap.

let dialLayer;

export function drawFlightInstruments ( context, needles, flipped = false )
{
    const { width, height } = context.canvas;
    const radius            = Math.max ( 1, Math.round ( width * .054 ) );
    const fuelRadius        = radius * 2 / 3;
    const margin            = Math.round ( width * .013 );
    const left              = margin + radius;
    const right             = width - left;
    const bottom            = height - margin - radius;
    const middle            = bottom - 2 * radius - margin;
    const top               = middle - 2 * radius - margin;
    const fuelX             = Math.round ( margin + fuelRadius );
    const fuelY             = Math.round ( middle - radius - margin - fuelRadius );
    const size              = dialSize ( radius );

    dialLayer ??= document.createElement ( "canvas" ).getContext ( "2d" );
    if ( dialLayer.canvas.width !== size || dialLayer.canvas.height !== size )
    {
        dialLayer.canvas.width  = size;
        dialLayer.canvas.height = size;
    }

    function instrument ( x, y, draw, reading, dialRadius = radius )
    {
        const scale = dialRadius / DIAL_RADIUS;
        dialLayer.clearRect ( 0, 0, size, size );
        dialLayer.save();
        dialLayer.translate ( size / 2, size / 2 );
        dialLayer.scale ( scale, scale );
        dialLayer.lineJoin = "round";
        draw ( dialLayer, reading, dialRadius );
        dialLayer.restore();

        // Draw the black face directly over the canyon, independently of the markings.

        context.globalAlpha = FACE_OPACITY;
        context.beginPath();
        context.arc ( x, y, dialRadius, 0, TURN );
        context.fill();
        context.globalAlpha = MARKING_OPACITY;
        context.drawImage ( dialLayer.canvas, x - size / 2, y - size / 2 );
    }

    // In the cockpit the horizon counter-rotates and the bar points to the pad.
    // In the external view both follow the lander. Keep recorded readings intact.

    const horizonAngle = flipped ? needles.roll : -needles.roll;
    const barOffset    = flipped ? -needles.padDeviation : needles.padDeviation;

    context.save();
    context.fillStyle = "#000";
    instrument ( fuelX, fuelY,  drawFuelGauge,              needles.fuelFraction, fuelRadius );
    instrument ( left,  middle, drawDriftIndicator,         needles.drift );
    instrument ( left,  bottom, drawAttitudeIndicator,      horizonAngle );
    instrument ( right, top,    drawVORIndicator,           barOffset );
    instrument ( right, middle, drawAltimeter,              needles.altitude );
    instrument ( right, bottom, drawVerticalSpeedIndicator, needles.vertical );
    context.restore();
}
