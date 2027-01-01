//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-30
// Author:      Rohin Gosling
// Description: Check individual dust puffs and the opacity of the rendered clouds.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { DustLayer, plumeBounds, rockDustOpacity } from '../src/render/dust.js';
import { screenX, screenY }                        from '../src/render/projection.js';

//-------------------------------------------------------------------------------------------------
// Centre a puff on a sample to separate the fade from subpixel movement.

function renderPuff ( source, remaining )
{
    const spray  = source.kind === 'plumeDust';
    const step   = spray ? .25 : 2;
    const layer  = new DustLayer ( step );
    const max    = source.rockGroundDust || source.rockImpactDust ? 9 : 8;
    const puff   = { kind: 'dust', size: spray ? .2 : 8, ...source, life: max * remaining, max };
    const centre = 5.5 * step;
    layer.begin ( { x: 0, y: 0, w: 11 * step, h: 11 * step } );
    layer.add ( puff, centre, centre, [ 128, 128, 128 ] );
    return ( x, y ) =>
    {
        const index = ( 5 - layer.top + y ) * layer.width + 5 - layer.left + x;
        return layer.samples?.[ 4 * index + 3 ] ?? 0;
    };
}

const impacts = [
    [ { jetDust: 'main', peakOpacity: .20 }, .20 ],
    [ { jetDust: 'left', peakOpacity: .15 }, .15 ],
    [ { rockGroundDust: true, peakOpacity: .02 }, .02 ],
    [ { rockGroundDust: true, peakOpacity: .04 }, .04 ],
    [ { rockImpactDust: true, peakOpacity: .02 }, .02 ],
    [ { rockImpactDust: true, peakOpacity: .025 }, .025 ],
    [ { rockImpactDust: true, peakOpacity: .03 }, .03 ],
    [ { footContactDust: true }, .19 ],
    [ { hullContactDust: true }, .19 ],
    [ { wreckageDust: true, piece: 1 }, .30 ],
    [ { wreckageDust: true, piece: -1 }, .30 ]
];
const sprayAndExplosion = [
    [ {}, .19 ],
    [ { kind: 'plumeDust', fineDust: true }, .70 ],
    [ { kind: 'plumeDust', fineDust: false }, .83 ]
];
const sources = [ ...impacts, ...sprayAndExplosion ];

//-------------------------------------------------------------------------------------------------

test ( 'Each dust source has a soft circular profile and a transparent edge', () =>
{
    for ( const [ source, peak ] of sources )
    {
        const opacity = renderPuff ( source, 1 );
        for ( const [ distance, fraction ] of [ 1, .84375, .5, .15625, 0 ].entries() )
        {
            assert.ok ( Math.abs ( opacity ( distance, 0 ) - fraction * peak ) < 1e-7 );
            assert.equal ( opacity ( distance, 0 ), opacity ( 0, -distance ) );
        }
        assert.equal ( opacity ( 3, 3 ), 0 );
    }
} );

test ( 'Engine spray and initial explosion dust keep their original smoothstep fade', () =>
{
    for ( const [ source, peak ] of sprayAndExplosion )
    {
        for ( const [ remaining, fraction ] of [ [ 1, 1 ], [ .75, .84375 ], [ .5, .5 ], [ .25, .15625 ], [ 0, 0 ] ] )
        {
            const opacity = renderPuff ( source, remaining );
            assert.ok ( Math.abs ( opacity ( 0, 0 ) - peak * fraction ) < 1e-7 );
        }
    }
} );

test ( 'Impact dust fades exponentially from its original peak to zero at expiry', () =>
{
    for ( const [ source, peak ] of impacts )
    {
        const halfway = source.rockGroundDust ? ( Math.sqrt ( 3 ) - 1 ) / 2 : .25;
        const ratio   = source.rockGroundDust ? 3 ** .25 : Math.sqrt ( 3 );
        const samples = [ 1, .75, .5, .25, 0 ].map ( remaining => renderPuff ( source, remaining ) ( 0, 0 ) );
        assert.ok ( Math.abs ( samples [ 0 ] - peak ) < 1e-7 );
        assert.ok ( Math.abs ( samples [ 2 ] - peak * halfway ) < 1e-7 );
        assert.equal ( samples [ 4 ], 0 );

        // Each equal interval loses the same fraction of the preceding drop.
        for ( let i = 1; i < samples.length - 1; i++ )
        {
            const previous = samples [ i - 1 ] - samples [ i ];
            const next     = samples [ i ] - samples [ i + 1 ];
            assert.ok ( previous > next && next > 0 );
            assert.ok ( Math.abs ( previous / next - ratio ) < 1e-6 );
        }
    }
} );

test ( 'Faint wall and floor puffs retain nearly twice the opacity of the original fade', () =>
{
    for ( const [ impactSide, peakOpacity ] of [ [ 'l', .02 ], [ 'r', .02 ], [ 'slate', .04 ] ] )
    {
        const source   = { rockGroundDust: true, impactSide, peakOpacity };
        const original = peakOpacity * ( 9 ** .01 - 1 ) / 8;
        const faint    = renderPuff ( source, .01 ) ( 0, 0 );
        assert.ok ( faint > 1.98 * original && faint < 2 * original );
        assert.equal ( renderPuff ( source, 0 ) ( 0, 0 ), 0 );
    }
} );

test ( 'A leading terrain puff spans multiple samples even between grid points and retains its final size', () =>
{
    const layer = new DustLayer();
    const puff  = { kind: 'dust', rockGroundDust: true, impactSide: 'l', peakOpacity: .02, size: 2, life: 9, max: 9 };
    layer.begin ( { x: 0, y: 0, w: 20, h: 20 } );
    layer.add ( puff, 10, 10, [ 128, 128, 128 ] );
    const opacity = layer.samples.filter ( ( value, index ) => index % 4 === 3 && value > .015 );
    assert.ok ( opacity.length >= 4 );
    const final = renderPuff ( { ...puff, growth: 1 }, 1 );
    const plain = renderPuff ( { ...puff, growth: 1, impactSide: undefined }, 1 );
    assert.equal ( final ( 4, 0 ), plain ( 4, 0 ) );
} );

test ( 'Wall and floor dust expand to 64 times the nominal radius', () =>
{
    // Sample at full growth with a fresh fade timer. Four grid steps are
    // eight reference pixels, one eighth of the way to the edge.
    for ( const [ impactSide, peakOpacity ] of [ [ 'l', .02 ], [ 'r', .02 ], [ 'slate', .04 ], [ undefined, .02 ] ] )
    {
        const opacity = renderPuff ( { rockGroundDust: true, impactSide, peakOpacity, size: 1, growth: 1 }, 1 );
        assert.ok ( Math.abs ( opacity ( 0, 0 ) - peakOpacity ) < 1e-7 );
        assert.ok ( Math.abs ( opacity ( 4, 0 ) / opacity ( 0, 0 ) - .95703125 ) < 1e-7 );
    }
} );

test ( 'A single dust slot shows a soft fan parallel to the struck surface and fades completely', () =>
{
    const puff  = { rockGroundDust: true, impactSide: 'slate', peakOpacity: .04, spreadX: 1, spreadY: 0, size: 2 };
    const floor = renderPuff ( puff, 1 );
    const cliff = renderPuff ( { ...puff, spreadX: 0, spreadY: 1 }, 1 );
    assert.ok ( floor ( 2, 0 ) > floor ( 0, 2 ) );
    assert.equal ( floor ( 2, 0 ), cliff ( 0, 2 ) );
    assert.equal ( floor ( 0, 2 ), cliff ( 2, 0 ) );
    assert.equal ( floor ( 5, 0 ), 0 );
    assert.equal ( renderPuff ( puff, 0 ) ( 0, 0 ), 0 );
} );

test ( 'Renewing a terrain cloud restores opacity without shrinking its footprint', () =>
{
    const source = { rockGroundDust: true, impactSide: 'slate', peakOpacity: .04, size: 2, growth: .25 };
    const before = renderPuff ( source, .75 );
    const after  = renderPuff ( source, 1 );
    assert.ok ( after ( 0, 0 ) > before ( 0, 0 ) && after ( 4, 0 ) > 0 );
    assert.ok ( Math.abs ( before ( 4, 0 ) / before ( 0, 0 ) - after ( 4, 0 ) / after ( 0, 0 ) ) < 1e-7 );
} );

//-------------------------------------------------------------------------------------------------
// Inspect the exact RGBA bytes sent to the canvas without needing a browser.

function sampleLayer ( step = 2 )
{
    const layer = new DustLayer ( step );
    layer.surface =
    {
        canvas: { width: 0, height: 0 },
        createImageData: ( width, height ) => ( { data: new Uint8ClampedArray ( width * height * 4 ) } ),
        clearRect () {},
        putImageData () {}
    };
    return layer;
}

//-------------------------------------------------------------------------------------------------

test ( 'Blending only opacity preserves the rendered colour of overlapping grey puffs', () =>
{
    const layer = sampleLayer();
    const grey  = [ 128, 128, 128 ];
    const puff  = { kind: 'dust', rockGroundDust: true, peakOpacity: .04, size: 2, life: 4.5, max: 9 };

    function pixels ( uniformColor )
    {
        layer.begin ( { x: 0, y: 0, w: 40, h: 40 }, uniformColor );
        layer.add ( puff, 10, 15, grey );
        layer.add ( { ...puff, life: 2.25, spreadX: 1, spreadY: 0 }, 22, 8, grey );
        layer.draw ( { drawImage () {} } );
        return layer.image.data.slice();
    }

    const reference = pixels ( null );
    assert.ok ( reference.some ( ( value, index ) => index % 4 === 3 && value > 0 ) );
    assert.deepEqual ( pixels ( grey ), reference );
    assert.deepEqual ( pixels ( null ), reference );
} );

test ( 'Rock clouds keep faint opacity and ease towards 35% without a hard cutoff', () =>
{
    for ( const alpha of [ 0, .02, .04, .09, .10 ] )
    {
        assert.equal ( rockDustOpacity ( alpha ), alpha );
    }
    assert.ok ( Math.abs ( rockDustOpacity ( .10 + 1e-6 ) - .100001 ) < 1e-10 );
    assert.ok ( Math.abs ( rockDustOpacity ( .35 ) - ( .35 - .25 / Math.E ) ) < 1e-10 );
    for ( let i = 11; i <= 100; i++ )
    {
        const alpha = i / 100;
        const value = rockDustOpacity ( alpha );
        assert.ok ( value > rockDustOpacity ( alpha - .01 ) && value < Math.min ( alpha, .35 ) );
    }
} );

test ( 'Jet, floor, wall and lander puffs share a single opacity curve after blending', () =>
{
    const layer = sampleLayer();
    const grey  = [ 128, 128, 128 ];
    const puff  = { kind: 'dust', size: 8, life: 9, max: 9 };
    layer.begin ( { x: 0, y: 0, w: 20, h: 20 }, grey );
    for ( let i = 0; i < 5; i++ )
    {
        layer.add ( { ...puff, jetDust: 'left', peakOpacity: .08 }, 11, 11, grey );
        layer.add ( { ...puff, rockGroundDust: true, peakOpacity: .04 }, 11, 11, grey );
        layer.add ( { ...puff, rockGroundDust: true, peakOpacity: .02 }, 11, 11, grey );
        layer.add ( { ...puff, rockImpactDust: true, peakOpacity: .03 }, 11, 11, grey );
    }
    layer.draw ( { drawImage () {} }, rockDustOpacity );
    const combined = 1 - ( .92 * .96 * .98 * .97 ) ** 5;
    const expected = Math.round ( rockDustOpacity ( combined ) * 255 );
    const pixels   = layer.image.data;
    const centre   = 4 * ( ( 5 - layer.top - layer.minY ) * layer.surface.canvas.width + 5 - layer.left - layer.minX );
    assert.deepEqual ( Array.from ( pixels.slice ( centre, centre + 4 ) ), [ ...grey, expected ] );
    assert.ok ( pixels.every ( ( value, index ) => index % 4 !== 3 || value <= expected ) );
} );

test ( 'Explosion, landing, wreckage and plume layers retain their full blended opacity', () =>
{
    for ( const [ source, peak ] of sources.filter ( ( [ source ] ) => !source.rockGroundDust && !source.rockImpactDust ) )
    {
        const step   = source.kind === 'plumeDust' ? .25 : 2;
        const layer  = sampleLayer ( step );
        const centre = 5.5 * step;
        const puff   = { kind: 'dust', size: step, life: 1, max: 1, ...source };
        layer.begin ( { x: 0, y: 0, w: 11 * step, h: 11 * step } );
        for ( let i = 0; i < 4; i++ )
        {
            layer.add ( puff, centre, centre, [ 255, 160, 80 ] );
        }
        layer.draw ( { drawImage () {} } );
        const opacity = layer.image.data.filter ( ( _, index ) => index % 4 === 3 );
        assert.equal ( Math.max ( ...opacity ), Math.round ( ( 1 - ( 1 - peak ) ** 4 ) * 255 ) );
    }
} );

test ( 'The fine sampling grid covers only the spray, including the full radius of each grain', () =>
{
    const distant = { kind: 'dust', x: 100, y: 100, size: 3 };
    const fine    = { kind: 'plumeDust', x: 5, y: 6, size: .1 };
    const coarse  = { kind: 'plumeDust', x: 7, y: 9, size: .2 };
    assert.equal ( plumeBounds ( [ distant ] ), null );
    assert.deepEqual ( plumeBounds ( [ distant, fine, coarse ] ),
        { x: screenX ( 5 ) - .5, y: screenY ( 6 ) - .5, w: 11.5, h: 16.5 } );
} );
