//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-30
// Author:      Rohin Gosling
// Description: Blend soft dust clouds and fine plume spray before rounding to canvas colours.
//-------------------------------------------------------------------------------------------------

import { clamp } from '../game/math.js';
import { dustRadius, isImpactDust, isRockDust } from '../simulation/effects.js';
import { PIXELS_PER_METRE, screenX, screenY } from './projection.js';

const smoothstep = value => value * value * ( 3 - 2 * value );

// The gentler curve for rocks striking terrain nearly doubles the opacity
// of faint puffs. Both curves start at full strength and end at zero.

function impactFade ( particle, remaining )
{
    const base = particle.rockGroundDust ? 3 : 9;
    return ( base ** remaining - 1 ) / ( base - 1 );
}

// Index by squared distance so the inner loop needs no square roots.

const profile = Float32Array.from ( { length: 1025 }, ( _, index ) => smoothstep ( 1 - Math.sqrt ( index / 1024 ) ) );

//-------------------------------------------------------------------------------------------------
// The smallest plume grains have a radius of just .35 reference pixels. Limit
// the finer sample grid to the spray so it never needs a full-screen buffer.

function plumeBounds ( particles )
{
    let left   = Infinity;
    let top    = Infinity;
    let right  = -Infinity;
    let bottom = -Infinity;
    for ( const particle of particles )
    {
        if ( particle.kind !== "plumeDust" )
        {
            continue;
        }
        const radius = particle.size * PIXELS_PER_METRE;
        const x      = screenX ( particle.x );
        const y      = screenY ( particle.y );
        left   = Math.min ( left, x - radius );
        top    = Math.min ( top, y - radius );
        right  = Math.max ( right, x + radius );
        bottom = Math.max ( bottom, y + radius );
    }
    return left === Infinity ? null : { x: left, y: top, w: right - left, h: bottom - top };
}

//-------------------------------------------------------------------------------------------------

function peakOpacity ( particle )
{
    if ( particle.kind === "plumeDust" )
    {
        return particle.fineDust ? .70 : .83;
    }
    if ( isRockDust ( particle ) )
    {
        return particle.peakOpacity;
    }
    return particle.wreckageDust ? .30 : .19;
}

//-------------------------------------------------------------------------------------------------
// Apply once to the combined rock dust at each sample. Preserve faint wisps
// and ease dense clouds towards 35% with a continuous slope at the transition.

function rockDustOpacity ( alpha )
{
    const threshold = .10;
    const limit     = .35;
    const range     = limit - threshold;
    return alpha <= threshold ? alpha : threshold + range * ( 1 - Math.exp ( ( threshold - alpha ) / range ) );
}

//-------------------------------------------------------------------------------------------------
// A fading puff can fall below one opacity step on an 8-bit canvas. Blend
// overlapping puffs at full precision until the layer is ready to display.

class DustLayer
{
    constructor ( sampleStep = 2 )
    {
        this.sampleStep = sampleStep;
    }

    begin ( bounds, uniformColor = null )
    {
        // Overlapping puffs of one colour only need their opacity blended.
        // Mixed clouds still accumulate all four channels in emission order.
        this.uniformColor = uniformColor;

        // Anchor the samples to the landscape through camera motion and zoom.
        this.left   = Math.floor ( bounds.x / this.sampleStep ) - 1;
        this.top    = Math.floor ( bounds.y / this.sampleStep ) - 1;
        this.width  = Math.ceil ( bounds.w / this.sampleStep ) + 3;
        this.height = Math.ceil ( bounds.h / this.sampleStep ) + 3;
        this.minX   = this.width;
        this.minY   = this.height;
        this.maxX   = this.maxY = 0;
    }

    add ( particle, x, y, color )
    {
        // Opacity follows age even if motion has accelerated the puff's growth.
        const remaining = clamp ( particle.life / particle.max, 0, 1 );
        const fade      = isImpactDust ( particle ) ? impactFade ( particle, remaining ) : smoothstep ( remaining );
        const size      = ( particle.kind === "plumeDust" ? particle.size * PIXELS_PER_METRE :
            dustRadius ( particle, remaining ) ) / this.sampleStep;

        // Preserve the area of a new puff too small to span one sample.
        const radius    = Math.max ( 1, size );
        const opacity   = peakOpacity ( particle ) * fade * Math.min ( 1, size * size );
        const centreX   = x / this.sampleStep - this.left - .5;
        const centreY   = y / this.sampleStep - this.top - .5;
        this.blendPuff ( centreX, centreY, radius, opacity, color );
        if ( particle.spreadX !== undefined )
        {
            // A single slot can still show a small fan of soft puffs. Each
            // uses the same peak and fade as a puff in a full spray.
            const offsetX = radius * .3 * particle.spreadX;
            const offsetY = radius * .3 * particle.spreadY;
            this.blendPuff ( centreX - offsetX, centreY - offsetY, radius * .6, opacity, color );
            this.blendPuff ( centreX + offsetX, centreY + offsetY, radius * .6, opacity, color );
        }
    }

    blendPuff ( centreX, centreY, radius, opacity, [ red, green, blue ] )
    {
        const x0        = Math.max ( 0, Math.ceil ( centreX - radius ) );
        const y0        = Math.max ( 0, Math.ceil ( centreY - radius ) );
        const x1        = Math.min ( this.width, Math.floor ( centreX + radius ) + 1 );
        const y1        = Math.min ( this.height, Math.floor ( centreY + radius ) + 1 );
        if ( x0 >= x1 || y0 >= y1 || opacity <= 0 )
        {
            return;
        }

        // Include transparent neighbours for the canvas smoothing filter.
        this.minX = Math.min ( this.minX, Math.max ( 0, x0 - 1 ) );
        this.minY = Math.min ( this.minY, Math.max ( 0, y0 - 1 ) );
        this.maxX = Math.max ( this.maxX, Math.min ( this.width, x1 + 1 ) );
        this.maxY = Math.max ( this.maxY, Math.min ( this.height, y1 + 1 ) );
        const length = this.width * this.height * 4;
        if ( !this.samples || this.samples.length < length )
        {
            this.samples = new Float32Array ( Math.ceil ( length / 65536 ) * 65536 );
        }

        const samples      = this.samples;
        const blendColor   = !this.uniformColor;
        const profileScale = ( profile.length - 1 ) / ( radius * radius );
        for ( let row = y0; row < y1; row++ )
        {
            const vertical = ( row - centreY ) ** 2;
            let offset     = ( row * this.width + x0 ) * 4;
            for ( let column = x0; column < x1; column++, offset += 4 )
            {
                const index = Math.floor ( ( vertical + ( column - centreX ) ** 2 ) * profileScale );
                if ( index >= profile.length )
                {
                    continue;
                }

                // Source-over with premultiplied colour, in the original emission order.
                const alpha = profile [ index ] * opacity;
                if ( blendColor )
                {
                    samples [ offset ]     += alpha * ( red   - samples [ offset ] );
                    samples [ offset + 1 ] += alpha * ( green - samples [ offset + 1 ] );
                    samples [ offset + 2 ] += alpha * ( blue  - samples [ offset + 2 ] );
                }
                samples [ offset + 3 ] += alpha * ( 1     - samples [ offset + 3 ] );
            }
        }
    }

    draw ( context, opacityCurve = null )
    {
        const width  = this.maxX - this.minX;
        const height = this.maxY - this.minY;
        if ( width <= 0 || height <= 0 )
        {
            return;
        }

        // Reuse the surface across frames. Upload only the occupied rectangle.
        this.surface ??= document.createElement ( 'canvas' ).getContext ( '2d' );
        const canvas = this.surface.canvas;
        if ( !this.image || canvas.width < width || canvas.height < height )
        {
            canvas.width  = Math.max ( canvas.width, Math.ceil ( width / 64 ) * 64 );
            canvas.height = Math.max ( canvas.height, Math.ceil ( height / 64 ) * 64 );
            this.image    = this.surface.createImageData ( canvas.width, canvas.height );
        }
        const pixels  = this.image.data;
        const samples = this.samples;
        for ( let row = 0; row < height; row++ )
        {
            const start = ( ( row + this.minY ) * this.width + this.minX ) * 4;
            let output  = row * canvas.width * 4;
            for ( let i = start; i < start + 4 * width; i += 4, output += 4 )
            {
                const alpha = samples [ i + 3 ];
                pixels [ output + 3 ] = ( opacityCurve ? opacityCurve ( alpha ) : alpha ) * 255;
                if ( this.uniformColor )
                {
                    pixels [ output ]     = this.uniformColor [ 0 ];
                    pixels [ output + 1 ] = this.uniformColor [ 1 ];
                    pixels [ output + 2 ] = this.uniformColor [ 2 ];
                }
                else if ( alpha > 0 )
                {
                    pixels [ output ]     = samples [ i ] / alpha;
                    pixels [ output + 1 ] = samples [ i + 1 ] / alpha;
                    pixels [ output + 2 ] = samples [ i + 2 ] / alpha;
                }
            }
            samples.fill ( 0, start, start + width * 4 );
        }
        // Smoothing can read beyond the source rectangle when the next cloud is smaller.
        this.surface.clearRect ( 0, 0, canvas.width, canvas.height );
        this.surface.putImageData ( this.image, 0, 0, 0, 0, width, height );
        context.drawImage ( canvas, 0, 0, width, height, ( this.left + this.minX ) * this.sampleStep,
            ( this.top + this.minY ) * this.sampleStep, width * this.sampleStep, height * this.sampleStep );
    }
}

export { DustLayer, plumeBounds, rockDustOpacity };
