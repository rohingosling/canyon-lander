//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-30
// Author:      Rohin Gosling
// Description: Blend faint rock dust before rounding the cloud to canvas colours.
//-------------------------------------------------------------------------------------------------

import { clamp, lerp } from '../game/math.js';

const PEAK_OPACITY = .04;
const SAMPLE_STEP  = 2;

// The original feathered sprite reaches 176/255 opacity at 47% of the radius.
// Index by squared distance so the inner loop needs no square roots.

const profile = Float32Array.from ( { length: 1025 }, ( _, index ) =>
{
    const distance = Math.sqrt ( index / 1024 );
    return distance < .47 ? lerp ( 1, 176 / 255, distance / .47 ) : ( 1 - distance ) * ( 176 / 255 ) / .53;
} );

//-------------------------------------------------------------------------------------------------
// A 4% puff has only ten opacity steps in an 8-bit canvas. Overlapping puffs
// need fractional precision until the entire layer is ready to display.

class RockDustLayer
{
    begin ( bounds )
    {
        // Anchor the samples to the landscape through camera motion and zoom.
        this.left   = Math.floor ( bounds.x / SAMPLE_STEP ) - 1;
        this.top    = Math.floor ( bounds.y / SAMPLE_STEP ) - 1;
        this.width  = Math.ceil ( bounds.w / SAMPLE_STEP ) + 3;
        this.height = Math.ceil ( bounds.h / SAMPLE_STEP ) + 3;
        this.minX   = this.width;
        this.minY   = this.height;
        this.maxX   = this.maxY = 0;
    }

    add ( particle, x, y, [ red, green, blue ] )
    {
        // Ease the opacity to zero with zero final slope. Expansion stays linear.
        const remaining = clamp ( particle.life / particle.max, 0, 1 );
        const fade      = remaining * remaining * ( 3 - 2 * remaining );
        const maximum   = particle.rockImpactDust ? 29.6 : 32;
        const size      = particle.size * lerp ( 1, maximum, 1 - remaining ) / SAMPLE_STEP;

        // Preserve the area of a new puff too small to span one sample.
        const radius    = Math.max ( 1, size );
        const opacity   = PEAK_OPACITY * fade * Math.min ( 1, size * size );
        const centreX   = x / SAMPLE_STEP - this.left - .5;
        const centreY   = y / SAMPLE_STEP - this.top - .5;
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

        const samples = this.samples;
        const scale   = ( profile.length - 1 ) / ( radius * radius );
        for ( let row = y0; row < y1; row++ )
        {
            const vertical = ( row - centreY ) ** 2;
            let offset     = ( row * this.width + x0 ) * 4;
            for ( let column = x0; column < x1; column++, offset += 4 )
            {
                const index = Math.floor ( ( vertical + ( column - centreX ) ** 2 ) * scale );
                if ( index >= profile.length )
                {
                    continue;
                }

                // Source-over with premultiplied colour, in the original emission order.
                const alpha = profile [ index ] * opacity;
                samples [ offset ]     += alpha * ( red   - samples [ offset ] );
                samples [ offset + 1 ] += alpha * ( green - samples [ offset + 1 ] );
                samples [ offset + 2 ] += alpha * ( blue  - samples [ offset + 2 ] );
                samples [ offset + 3 ] += alpha * ( 1     - samples [ offset + 3 ] );
            }
        }
    }

    draw ( context )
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
                pixels [ output + 3 ] = alpha * 255;
                if ( alpha > 0 )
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
        context.drawImage ( canvas, 0, 0, width, height, ( this.left + this.minX ) * SAMPLE_STEP,
            ( this.top + this.minY ) * SAMPLE_STEP, width * SAMPLE_STEP, height * SAMPLE_STEP );
    }
}

export { RockDustLayer };
