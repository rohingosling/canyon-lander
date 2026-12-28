//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Check production HUD and canvas geometry through live viewport and density changes.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';

//-------------------------------------------------------------------------------------------------
// Emulate the CSS viewport and device pixel ratio resulting from 125% and 150% browser zoom.
// Pinch zoom only scales the visual viewport and would not exercise the responsive layout.
//-------------------------------------------------------------------------------------------------

const VIEWPORTS = [
    [  911,  512, 1.5  ],
    [ 1093,  614, 1.25 ],
    [  800,  900, 1    ],
    [ 1024,  768, 1    ],
    [ 1024,  768, 3    ],
    [ 1366,  768, 1    ],
    [ 1440,  900, 1    ],
    [ 1920, 1080, 1    ],
    [ 2520, 1080, 1    ],
    [ 2560, 1080, 1    ],
    [ 2560, 1440, 1    ]
];

function clippedElements ( ids )
{
    return ids.filter ( id =>
    {
        const element = document.getElementById ( id );
        const bounds  = element.getBoundingClientRect();
        return !bounds.width || !bounds.height || bounds.left < 0 || bounds.top < 0 ||
            bounds.right > innerWidth + 1 || bounds.bottom > innerHeight + 1 ||
            element.scrollWidth > element.clientWidth + 1;
    } );
}

//-------------------------------------------------------------------------------------------------
// Compare the same frame with and without the white rims so highlights on
// the rocks cannot extend a dial's measured bounds during a replay zoom.

export async function checkInstrumentPixels ( page, enabled, description )
{
    const { width, dials, visible } = await page.locator ( '#screen' ).evaluate ( canvas =>
    {
        const context = canvas.getContext ( '2d' );
        const size    = Math.floor ( canvas.width * .15 );
        const upper   = canvas.height - Math.round ( canvas.width * .2485 );
        const lower   = canvas.height - Math.round ( canvas.width * .1275 );
        const right   = canvas.width - size;
        const regions = [
            [ 0,     upper - size, upper ], [ 0,     upper, lower ], [ 0,     lower, canvas.height ],
            [ right, upper - size, upper ], [ right, upper, lower ], [ right, lower, canvas.height ]
        ];
        const sample  = () => regions.map ( ( [ x, top, bottom ] ) => context.getImageData ( x, top, size, bottom - top ).data );
        const toggle  = document.getElementById ( 'hud-toggle' );
        const visible = toggle.getAttribute ( 'aria-pressed' ) === 'true';
        const initial = sample();
        toggle.click();
        const opposite = sample();
        toggle.click();

        const dials = regions.map ( ( [ x, top, bottom ], index ) =>
        {
            const pixels = visible ? initial [ index ] : opposite [ index ];
            const rock   = visible ? opposite [ index ] : initial [ index ];
            let left     = size;
            let right    = 0;
            let first    = bottom;
            let last     = top;
            let count    = 0;
            for ( let i = 0; i < pixels.length; i += 4 )
            {
                const red   = pixels [ i ];
                const green = pixels [ i + 1 ];
                const blue  = pixels [ i + 2 ];
                if ( red !== rock [ i ] && red > 80 && Math.max ( red, green, blue ) - Math.min ( red, green, blue ) <= 12 )
                {
                    const column = i / 4 % size;
                    const row    = top + Math.floor ( i / 4 / size );
                    left  = Math.min ( left, column );
                    right = Math.max ( right, column );
                    first = Math.min ( first, row );
                    last  = Math.max ( last, row );
                    count++;
                }
            }
            return { count, first, last, left: x + left, diameter: right - left + 1 };
        } );
        return { width: canvas.width, dials, visible };
    } );
    assert.equal ( visible, enabled, description + ' HUD state' );
    const counts = dials.map ( dial => dial.count );
    assert.ok ( counts.every ( count => count > 40 ),
        `${ description } expected six white dials, found ${ counts.join ( ', ' ) } white pixels` );
    if ( enabled )
    {
        const diameter                  = 2 * Math.round ( width * .054 );
        const [ fuel, drift, attitude ] = dials;
        const fuelGap                   = drift.first - fuel.last;
        const driftGap                  = attitude.first - drift.last;
        assert.ok ( dials.every ( dial => Math.abs ( dial.diameter - ( dial === fuel ? diameter * 2 / 3 : diameter ) ) <= 3 ),
            description + ' unexpected instrument diameters ' + JSON.stringify ( dials ) );
        assert.ok ( Math.abs ( fuel.diameter - drift.diameter * 2 / 3 ) <= 3 && Math.abs ( fuelGap - driftGap ) <= 3 &&
            Math.abs ( fuel.left - drift.left ) <= 2 && Math.abs ( fuel.left - attitude.left ) <= 2,
            description + ' unexpected fuel gauge layout ' + JSON.stringify ( dials ) );
        const [ vor, altimeter, verticalSpeed ] = dials.slice ( 3 );
        assert.ok ( Math.abs ( vor.diameter - altimeter.diameter ) <= 2 && Math.abs ( vor.left - altimeter.left ) <= 2 &&
            Math.abs ( altimeter.first - vor.last - ( verticalSpeed.first - altimeter.last ) ) <= 3,
            description + ' unexpected VOR layout ' + JSON.stringify ( dials ) );
        return dials.map ( dial => (
        {
            x:      dial.left + dial.diameter / 2,
            y:      ( dial.first + dial.last + 1 ) / 2,
            radius: dial.diameter / 2
        } ) );
    }
}

//-------------------------------------------------------------------------------------------------
// The menu canvas shows the upright model in a six-metre square. Sample the centre
// of each overlap, clear of the shaded side facets and antialiased outer edges.

function sampleLanderJoints ()
{
    const canvas  = document.getElementById ( 'model' );
    const context = canvas.getContext ( '2d' );
    function pair ( x, y )
    {
        return [ -1, 1 ].map ( side =>
        {
            const column = Math.floor ( canvas.width  * ( .5 + side * x / 6 ) );
            const row    = Math.floor ( canvas.height * ( .5 + y / 6 ) );
            return context.getImageData ( column, row, 1, 1 ).data [ 1 ];
        } );
    }
    return {
        upperMount: pair ( 1.80, .10 ),
        lowerMount: pair ( 1.80, .90 ),
        hip:        pair ( 1.20, 1.10 ),
        ankle:      pair ( 2.30, 2.30 )
    };
}

//-------------------------------------------------------------------------------------------------

function measureFlight ()
{
    const canvas   = document.getElementById ( 'screen' );
    const bounds   = canvas.getBoundingClientRect();
    const header   = document.getElementById ( 'hud' ).getBoundingClientRect();
    const controls = document.getElementById ( 'controls' ).getBoundingClientRect();
    const width    = Math.min ( innerWidth, ( controls.top - header.bottom ) * 4 / 3 );
    const row      = canvas.getContext ( '2d' ).getImageData ( 0, Math.floor ( canvas.height / 2 ), canvas.width, 1 );
    const colours  = new Uint32Array ( row.data.buffer );
    const edge     = Math.floor ( colours.length / 5 );

    // Level 1 has a centred deck at 102.5 m. The lenses fade from white to red
    // while the sky above the former posts stays clear of the white cores.

    const pixelsPerMetre = Math.min ( canvas.width / 160, canvas.height / 120 );
    const deckY          = canvas.height / 2 + ( 102.5 - 52 ) * pixelsPerMetre;
    const padLights      = [ -1, 1 ].every ( side =>
    {
        const context = canvas.getContext ( '2d' );
        const lensX   = Math.floor ( canvas.width / 2 + side * 7.38 * pixelsPerMetre );
        const edgeX   = Math.floor ( canvas.width / 2 + side * 8 * pixelsPerMetre );
        const lens    = context.getImageData ( lensX, Math.floor ( deckY + .59 * pixelsPerMetre ), 1, 1 ).data;
        const sky     = context.getImageData ( edgeX, Math.floor ( deckY - .7 * pixelsPerMetre ), 1, 1 ).data;
        return lens [ 0 ] > 150 && Math.abs ( lens [ 1 ] - lens [ 2 ] ) < 50 && sky [ 1 ] < 30 && sky [ 2 ] < 30;
    } );

    // Sample the opening at 99 m, just above the slate where both walls are vertical.

    const baseY          = Math.floor ( canvas.height / 2 + ( 99 - 52 ) * pixelsPerMetre );
    const base           = canvas.getContext ( '2d' ).getImageData ( 0, baseY, canvas.width, 1 ).data;
    const wallPixel      = direction =>
    {
        const start = Math.round ( canvas.width * ( .5 + .2 * direction ) );
        for ( let x = start; x >= 0 && x < canvas.width; x += direction )
        {
            if ( base [ 4 * x ] > 22 )
            {
                return x;
            }
        }
        return NaN;
    };

    return {
        focused:   canvas === document.activeElement,
        fits:      document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth,
        clear:     header.bottom <= bounds.top + 1 && controls.top >= bounds.bottom - 1,
        fills:     Math.abs ( bounds.width - width ) <= 1 && Math.abs ( bounds.height - width * .75 ) <= 1,
        centered:  Math.abs ( bounds.left + bounds.right - innerWidth ) <= 2 &&
                   Math.abs ( bounds.top + bounds.bottom - header.bottom - controls.top ) <= 2,
        aspect:    Math.abs ( bounds.width - bounds.height * 4 / 3 ) <= 1,
        left:      new Set ( colours.subarray ( 0, edge ) ).size,
        right:     new Set ( colours.subarray ( -edge ) ).size,
        padLights,
        floor:     ( wallPixel ( 1 ) - wallPixel ( -1 ) - 1 ) / canvas.width,
        pixels:    [ canvas.width, canvas.height ],
        css:       [ bounds.width, bounds.height ]
    };
}

//-------------------------------------------------------------------------------------------------

export async function checkLayout ( page, url, fixedDensity )
{
    // Only Chromium can change density mid-flight through CDP. Other engines use a new
    // browser context per density and still resize the same active flight within it.

    const session   = fixedDensity ? null : await page.context().newCDPSession ( page );
    const viewports = VIEWPORTS.filter ( ( [ , , density ] ) => !fixedDensity || density === fixedDensity );
    await page.goto ( url );
    const joints = await page.evaluate ( sampleLanderJoints );
    for ( const [ name, [ left, right ] ] of Object.entries ( joints ) )
    {
        const mount = name.endsWith ( 'Mount' );
        assert.ok ( Math.abs ( left - right ) < 10 && ( mount ? left < 110 : left > 165 ),
            `Expected matching ${ mount ? 'dark mounts' : 'silver struts' } at ${ name }, got green channels ${ left } and ${ right }` );
    }
    for ( const [ width, height, deviceScaleFactor ] of viewports )
    {
        const size = `${ width }×${ height } at DPR ${ deviceScaleFactor }`;
        if ( session )
        {
            await session.send ( 'Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false } );
        }
        else
        {
            await page.setViewportSize ( { width, height } );
        }
        if ( await page.locator ( '#overlay' ).isVisible() )
        {
            assert.equal ( width, viewports [ 0 ] [ 0 ], 'Resize interrupted flight' );
            const menu = [ 'action', 'difficulty-easy', 'difficulty-medium', 'difficulty-hard',
                           'sound', 'av-sync', 'hud-toggle', 'flip-instruments', 'strobe' ];
            assert.deepEqual ( await page.evaluate ( clippedElements, menu ), [], size );
            await page.keyboard.press ( 'Enter' );
        }
        await page.evaluate ( () => new Promise ( resolve => requestAnimationFrame ( () => requestAnimationFrame ( resolve ) ) ) );
        const visible = [ 'hud', 'level', 'status', 'speed', 'fuel', 'fuelbar', 'help', 'fullscreen', 'pause', 'controls' ];
        const flight  = await page.evaluate ( measureFlight );
        assert.deepEqual ( await page.evaluate ( clippedElements, visible ), [], size );
        assert.ok ( flight.focused && flight.fits && flight.clear && flight.fills && flight.centered && flight.aspect,
            size + ' ' + JSON.stringify ( flight ) );
        assert.ok ( flight.left > 2 && flight.right > 2, size + ' lacks exterior scenery' );
        await checkInstrumentPixels ( page, true, size );
        assert.ok ( flight.padLights, size + ' should show beacons in the striped band and clear deck edges' );
        const share = ( flight.floor * 100 ).toFixed ( 2 ) + '%';
        assert.ok ( Math.abs ( flight.floor - .70 ) < .01, `${ size } floor spans ${ share }` );
        console.log ( size, 'canvas', flight.pixels.join ( '×' ), 'floor spans', share );
        const expected = flight.css.map ( length => Math.round ( length * Math.min ( 2, deviceScaleFactor ) ) );
        assert.deepEqual ( flight.pixels, expected, size );
    }
}

export const DENSITIES = [ ...new Set ( VIEWPORTS.map ( viewport => viewport [ 2 ] ) ) ];
