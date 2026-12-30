//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Reference framing and pixel coordinates for the live view, replay and export.
//-------------------------------------------------------------------------------------------------

import { WORLD_TOP, WORLD_WIDTH } from '../game/constants.js';
import { KX, KY } from '../game/geometry.js';

const PIXELS_PER_METRE = 5;
const VIEW_WIDTH       = WORLD_WIDTH * PIXELS_PER_METRE;
const VIEW_HEIGHT      = 600;
const MAX_PIXEL_RATIO  = 2;
const MAX_SURFACE_SIDE = 4096;
const MAX_PIXELS       = 3840 * 2160;
const project          = v => [ ( v [ 0 ] + KX * v [ 2 ] ) * PIXELS_PER_METRE, ( v [ 1 ] - WORLD_TOP + KY * v [ 2 ] ) * PIXELS_PER_METRE ];
const screenX          = x => x * PIXELS_PER_METRE;
const screenY          = y => ( y - WORLD_TOP ) * PIXELS_PER_METRE;

//-------------------------------------------------------------------------------------------------
// Fit the complete reference frame at one uniform scale. Extra pixels reveal scenery outside the
// original composition. Bound the backing buffer even on high-density and ultrawide displays.

function createViewport ( width, height, pixelRatio = 1 )
{
    const density     = Math.min ( pixelRatio, MAX_PIXEL_RATIO, MAX_SURFACE_SIDE / Math.max ( width, height ),
        Math.sqrt ( MAX_PIXELS / ( width * height ) ) );
    const pixelWidth  = Math.max ( 1, Math.round ( width * density ) );
    const pixelHeight = Math.max ( 1, Math.round ( height * density ) );
    const scale       = Math.min ( pixelWidth / VIEW_WIDTH, pixelHeight / VIEW_HEIGHT );

    return { pixelWidth, pixelHeight, scale, width: pixelWidth / scale, height: pixelHeight / scale };
}

//-------------------------------------------------------------------------------------------------
// All drawing and cache bounds are expressed in the same projected world coordinates as the mesh.

function visibleBounds ( viewport, camera = { cx: VIEW_WIDTH / 2, cy: VIEW_HEIGHT / 2, zoom: 1 } )
{
    const width  = viewport.width / camera.zoom;
    const height = viewport.height / camera.zoom;
    return { x: camera.cx - width / 2, y: camera.cy - height / 2, w: width, h: height };
}

export { MAX_SURFACE_SIDE, PIXELS_PER_METRE, VIEW_HEIGHT, VIEW_WIDTH, createViewport, project, screenX, screenY, visibleBounds };
