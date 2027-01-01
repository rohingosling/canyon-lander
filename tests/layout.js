//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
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
// Sample each lens above its lettering, in structure then fuel order.

export async function readAnnunciators ( page )
{
    return page.locator ( '#screen' ).evaluate ( canvas =>
    {
        const context = canvas.getContext ( '2d' );
        const radius  = Math.round ( canvas.width * .0432 );
        const margin  = Math.round ( canvas.width * .013 );
        const top     = canvas.height - 4 * ( 2 * radius + margin );
        const height  = Math.round ( 7 * radius / 8 );
        return [ top, top + 2 * radius - height ].map ( y =>
        {
            // The centre of the lens should contain solid black lettering
            // even during the dim half of a warning flash.

            const label = context.getImageData ( margin + Math.round ( radius / 2 ), y + Math.round ( height * .4 ),
                radius, Math.round ( height * .2 ) ).data;
            if ( !label.some ( ( value, i ) => i % 4 === 0 && value < 10 && label [ i + 1 ] < 10 && label [ i + 2 ] < 10 ) )
            {
                throw new Error ( 'Missing black annunciator label' );
            }
            const [ red, green ] = context.getImageData ( margin + radius, y + Math.floor ( height / 4 ), 1, 1 ).data;
            if ( green > red + 35 )
            {
                return 'green';
            }
            if ( red > green + 35 )
            {
                return 'red';
            }
            return red > green + 5 && red < 100 ? 'dark' : 'absent';
        } );
    } );
}

//-------------------------------------------------------------------------------------------------
// Compare the same frame with and without the white rims so highlights on
// the rocks cannot extend a dial's measured bounds during a replay zoom.

export async function checkInstrumentPixels ( page, enabled, description )
{
    const { diameter, instruments, visible } = await page.locator ( '#screen' ).evaluate ( canvas =>
    {
        const context = canvas.getContext ( '2d' );
        const radius  = Math.round ( canvas.width * .0432 );
        const margin  = Math.round ( canvas.width * .013 );
        const spacing = 2 * radius + margin;
        const left    = margin + radius;
        const right   = canvas.width - left;
        const bottom  = canvas.height - margin - radius;

        // Leave half the gap around each instrument. The two lamps together
        // should fill a square matching the ADF directly across from them.

        const regions = [
            [ left,  bottom - 2 * spacing ], [ left,  bottom - spacing ], [ left,  bottom ],
            [ right, bottom - 2 * spacing ], [ right, bottom - spacing ], [ right, bottom ],
            [ right, bottom - 3 * spacing ], [ left, bottom - 3 * spacing ]
        ];
        const offset  = Math.floor ( spacing / 2 );
        const sample  = () => regions.map ( ( [ x, y ] ) => context.getImageData ( x - offset, y - offset, spacing, spacing ).data );
        const toggle  = document.getElementById ( 'hud-toggle' );
        const visible = toggle.getAttribute ( 'aria-pressed' ) === 'true';
        const initial = sample();
        toggle.click();
        const opposite = sample();
        toggle.click();

        const instruments = regions.map ( ( [ x, y ], index ) =>
        {
            const pixels    = visible ? initial [ index ] : opposite [ index ];
            const rock      = visible ? opposite [ index ] : initial [ index ];
            // The canyon shows through the gap and the corners. Each black face
            // halves the background before the white rim and lens blend over it.

            if ( index === 7 )
            {
                const left   = offset - radius;
                const right  = offset + radius - 1;
                const height = Math.round ( 7 * radius / 8 );
                const top    = offset - radius;
                const lower  = offset + radius - height;

                function clear ( column, row )
                {
                    const start = ( row * spacing + column ) * 4;
                    return pixels [ start ] === rock [ start ] && pixels [ start + 1 ] === rock [ start + 1 ] &&
                        pixels [ start + 2 ] === rock [ start + 2 ];
                }

                function matches ( row, color, opacity )
                {
                    const start = ( row * spacing + offset ) * 4;
                    return color.every ( ( channel, i ) =>
                    {
                        const expected = channel * opacity + rock [ start + i ] * .5 * ( 1 - opacity );
                        return Math.abs ( pixels [ start + i ] - expected ) <= 3;
                    } );
                }
                for ( let row = top + height; row < lower; row++ )
                {
                    if ( !clear ( offset, row ) )
                    {
                        throw new Error ( 'The gap between annunciators must show the canyon' );
                    }
                }
                for ( const y of [ top, lower ] )
                {
                    for ( const edge of [ y, y + height - 1 ] )
                    {
                        if ( !clear ( left, edge ) || !clear ( right, edge ) || !matches ( edge, [ 255, 255, 255 ], .6 ) )
                        {
                            throw new Error ( 'Each annunciator needs a rounded 60% white outline' );
                        }
                    }
                    const row = y + Math.floor ( height / 4 );
                    if ( ![ [ 27, 164, 72 ], [ 243, 73, 73 ], [ 51, 19, 21 ] ].some ( color => matches ( row, color, .4 ) ) )
                    {
                        throw new Error ( 'Annunciator lens must use 40% opacity' );
                    }
                }
            }
            let firstColumn = spacing;
            let lastColumn  = 0;
            let firstRow    = spacing;
            let lastRow     = 0;
            let count       = 0;
            for ( let i = 0; i < pixels.length; i += 4 )
            {
                const red   = pixels [ i ];
                const green = pixels [ i + 1 ];
                const blue  = pixels [ i + 2 ];
                if ( red !== rock [ i ] && red > 80 && Math.max ( red, green, blue ) - Math.min ( red, green, blue ) <= 12 )
                {
                    const column = i / 4 % spacing;
                    const row    = Math.floor ( i / 4 / spacing );
                    firstColumn = Math.min ( firstColumn, column );
                    lastColumn  = Math.max ( lastColumn, column );
                    firstRow    = Math.min ( firstRow, row );
                    lastRow     = Math.max ( lastRow, row );
                    count++;
                }
            }
            return {
                count,
                width:     lastColumn - firstColumn + 1,
                height:    lastRow - firstRow + 1,
                x:         x - offset + ( firstColumn + lastColumn + 1 ) / 2,
                y:         y - offset + ( firstRow + lastRow + 1 ) / 2,
                expectedX: x,
                expectedY: y
            };
        } );
        return { diameter: 2 * radius, instruments, visible };
    } );
    assert.equal ( visible, enabled, description + ' HUD state' );
    const counts = instruments.map ( instrument => instrument.count );
    assert.ok ( counts.length === 8 && counts.every ( count => count > 40 ),
        `${ description } expected seven dials and the annunciator panel, found ${ counts.join ( ', ' ) } white pixels` );
    assert.ok ( instruments.every ( ( { width, height } ) => Math.abs ( width - diameter ) <= 3 && Math.abs ( height - diameter ) <= 3 ),
        description + ' unexpected instrument dimensions ' + JSON.stringify ( instruments ) );
    assert.ok ( instruments.every ( item => Math.abs ( item.x - item.expectedX ) <= 2 && Math.abs ( item.y - item.expectedY ) <= 2 ),
        description + ' unexpected instrument positions ' + JSON.stringify ( instruments ) );
    if ( enabled )
    {
        const lamps  = await readAnnunciators ( page );
        const levels = await page.evaluate ( () =>
            [ 'structure', 'fuel' ].map ( id => Number ( document.getElementById ( id ).value ) ) );
        for ( const [ i, level ] of levels.entries() )
        {
            const expected = level > .3 ? [ 'green' ] : level > .1 ? [ 'red' ] : [ 'red', 'dark' ];
            assert.ok ( expected.includes ( lamps [ i ] ), `${ description } lamp ${ i } at ${ level } was ${ lamps [ i ] }` );
        }
        return instruments.slice ( 0, 7 ).map ( dial => ( { x: dial.x, y: dial.y, radius: dial.width / 2 } ) );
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
            const menu = [ 'action', 'play-level', 'difficulty-easy', 'difficulty-medium', 'difficulty-hard',
                           'sound', 'av-sync', 'hud-toggle', 'flip-instruments', 'strobe' ];
            assert.deepEqual ( await page.evaluate ( clippedElements, menu ), [], size );
            await page.locator ( '#play-level' ).press ( 'Enter' );

            // Short windows can scroll vertically, but all ten columns and
            // each full level number must fit within the left panel.

            assert.ok ( await page.locator ( '#level-grid' ).evaluate ( grid =>
            {
                const panel   = document.getElementById ( 'overlay' );
                const buttons = Array.from ( grid.querySelectorAll ( 'button' ) );
                const rows    = new Set ( buttons.map ( button => button.offsetTop ) );
                const columns = new Set ( buttons.map ( button => button.offsetLeft ) );
                return rows.size === 10 && columns.size === 10 && panel.scrollWidth <= panel.clientWidth + 1 &&
                    buttons.every ( button => button.scrollWidth <= button.clientWidth + 1 );
            } ), size + ' level grid' );
            await page.keyboard.press ( 'Enter' );
        }
        await page.evaluate ( () => new Promise ( resolve => requestAnimationFrame ( () => requestAnimationFrame ( resolve ) ) ) );
        const visible = [ 'hud', 'level', 'status', 'speed', 'fuel', 'fuelbar', 'structure', 'structurebar',
                          'help', 'fullscreen', 'pause', 'controls' ];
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
