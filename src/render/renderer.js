//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Draw live and recorded scenes on the same projection, including the MP4 canvas.
//-------------------------------------------------------------------------------------------------

import { levelNumber } from '../game/constants.js';
import { descentLimit } from '../game/difficulty.js';
import { add, dot, eye, halfLight, multiply, strut, subtract, sun, surfaceMaterial, vector } from '../game/geometry.js';
import { ROLL_NOZZLE_RADIUS, landerMesh, wreckageParts } from '../game/lander.js';
import { clamp, lerp } from '../game/math.js';
import { clipOutsideFormations, drawLandscape } from './landscape.js';
import { drawFuelStops, drawLandingPad } from './pads.js';
import { drawLandingStrobe } from './strobe.js';
import { MAX_SURFACE_SIDE, PIXELS_PER_METRE, VIEW_WIDTH, createViewport, project, screenX, screenY, visibleBounds } from './projection.js';
import { REPLAY_ZOOM, buildReplayCameraTrack, replayCameraAt } from '../replay/camera.js';
import { sampleReplayAt } from '../replay/sample.js';
import { insideFormation } from '../simulation/formation.js';
import { activeJets } from '../simulation/jets.js';
import { mainPlumeTerrainHit } from '../simulation/plume.js';
import { ROCK_OUTLINE } from '../simulation/rocks.js';
import { surfaceSegments } from '../simulation/surface.js';
import { groundAt, walls } from '../simulation/terrain.js';
import { element } from '../ui/elements.js';
import { FUEL_BLOCK_COUNT, fuelBlockColor, fuelGauge } from '../ui/fuel-gauge.js';

const REPLAY_CACHE_PIXELS = 4000000;
const canvas              = element ( "screen" );
const screenContext       = canvas.getContext ( "2d",
{
    alpha: false
} );
const reducedMotion = window.matchMedia ( "(prefers-reduced-motion: reduce)" );
let context         = screenContext;
let viewport        = createViewport ( canvas.width, canvas.height );
let pixelRatio      = window.devicePixelRatio;
let backdrop;
let preparedReplay;
let terrain;
let level;
let rules;

//-------------------------------------------------------------------------------------------------
function setLevel ( world )
{
    if ( level !== world.level )
    {
        backdrop = null;
    }
    preparedReplay = null;
    terrain        = world.terrain;
    level          = world.level;
    rules          = world.rules;
}

//-------------------------------------------------------------------------------------------------
// Draw the same projected model once at menu scale, independently of the flight canvas.

export function drawMenuModel ( surface )
{
    const previous = context;
    const scale    = surface.width / ( 6 * PIXELS_PER_METRE );

    try
    {
        context = surface.getContext ( "2d" );
        context.translate ( surface.width / 2, surface.height / 2 );
        context.scale ( scale, scale );
        context.translate ( 0, -screenY ( 0 ) );
        drawMesh ( landerMesh );
    }
    finally
    {
        context = previous;
    }
}

//-------------------------------------------------------------------------------------------------
function fitCanvas ()
{
    const { width, height } = canvas.getBoundingClientRect();
    pixelRatio              = window.devicePixelRatio;
    if ( width < 2 || height < 2 )
    {
        return;
    }
    const next = createViewport ( width, height, pixelRatio );
    if ( canvas.width === next.pixelWidth && canvas.height === next.pixelHeight )
    {
        return;
    }

    viewport      = next;
    canvas.width  = viewport.pixelWidth;
    canvas.height = viewport.pixelHeight;
    backdrop      = null;
}

//-------------------------------------------------------------------------------------------------
// Moving between monitors can change the pixel ratio without changing the CSS viewport.

function screenViewport ()
{
    if ( pixelRatio !== window.devicePixelRatio )
    {
        fitCanvas();
    }
    return viewport;
}

const paletteColor = new Map();

//-------------------------------------------------------------------------------------------------
function rgb ( color )
{
    if ( !paletteColor.has ( color ) )
    {
        const value = parseInt ( color.slice ( 1 ), 16 );
        paletteColor.set ( color, [ ( value >> 16 ) & 255, ( value >> 8 ) & 255, value & 255 ] );
    }
    return paletteColor.get ( color );
}

//-------------------------------------------------------------------------------------------------
function tint ( color, factor, specular = 0 )
{
    const channels = rgb ( color ).map ( ( channel, i ) =>
    {
        const highlight = specular * [ 255, 241, 220 ] [ i ];
        return Math.round ( clamp ( channel * factor + highlight, 0, 255 ) );
    } );
    return "rgb(" + channels.join ( "," ) + ")";
}

//-------------------------------------------------------------------------------------------------
function rectangle ( x, y, width, height, color )
{
    context.fillStyle = color;
    context.fillRect ( x, y, width, height );
}

//-------------------------------------------------------------------------------------------------
function polygon ( points, color, seam = false )
{
    if ( points.length < 3 )
    {
        return;
    }
    context.beginPath();
    points.forEach ( ( point, i ) => i ? context.lineTo ( ...point ) : context.moveTo ( ...point ) );
    context.closePath();
    context.fillStyle = color;
    context.fill();
    if ( seam )
    {
        context.strokeStyle = color;
        context.lineWidth   = .42;
        context.lineJoin    = "round";
        context.stroke();
    }
}
// Surface decorations inherit their supporting face's depth and normal.

//-------------------------------------------------------------------------------------------------
function meshSurfaceColor ( material, normal, variation = 1 )
{
    const diffuse   = Math.max ( 0, dot ( normal, sun ) );
    const factor    = material.glow ? 1 : ( .51 + .79 * diffuse ) * variation;
    const highlight = material.glow ? 0 : material.metal * Math.pow ( Math.max ( 0, dot ( normal, halfLight ) ), 18 ) * .38;
    return tint ( material.color, factor, highlight );
}

//-------------------------------------------------------------------------------------------------
function drawMesh ( mesh, transform3D = null, spin = 0 )
{
    const visible = [];
    const c       = Math.cos ( spin );
    const s       = Math.sin ( spin );
    for ( const face of mesh )
    {
        const original = face.normal;
        let normal     = transform3D ? vector (
            original [ 0 ] * c - original [ 1 ] * s,
            original [ 0 ] * s + original [ 1 ] * c,
            original [ 2 ]
        ) : original;
        const facing   = dot ( normal, eye );
        if ( facing <= 0 )
        {
            if ( !face.twoSided )
            {
                continue;
            }
            normal = multiply ( normal, -1 );
        }
        const color         = meshSurfaceColor ( face.material, normal, face.variation );
        const depth         = dot ( transform3D ? transform3D ( face.centroid ) : face.centroid, eye );
        const projectVertex = vertex => project ( transform3D ? transform3D ( vertex ) : vertex );
        const item          = {
            points: face.verts.map ( projectVertex ),
            color,
            layer: face.layer ?? 0,
            depth
        };
        if ( face.decorations )
        {
            item.decorations = face.decorations.map ( decoration => (
            {
                points: decoration.verts.map ( projectVertex ),
                color: meshSurfaceColor ( decoration.material, normal )
            } ) );
        }
        visible.push ( item );
    }
    visible.sort ( ( a, b ) => a.layer - b.layer || a.depth - b.depth );
    for ( const face of visible )
    {
        polygon ( face.points, face.color, true );
        // Draw each cockpit window with its panel so another facet can occlude both together.
        if ( face.decorations )
        {
            for ( const decoration of face.decorations )
            {
                polygon ( decoration.points, decoration.color, true );
            }
        }
    }
}

//-------------------------------------------------------------------------------------------------
function drawBlasts ( blasts )
{
    for ( const blast of blasts )
    {
        const x      = screenX ( blast.x );
        const y      = screenY ( blast.y );
        const age    = blast.age;
        const radius = 9 + Math.sqrt ( age ) * 46;
        const fade   = clamp ( 1 - age / .85, 0, 1 );
        if ( fade > 0 )
        {
            context.save();
            context.globalCompositeOperation = "lighter";
            const gradient                   = context.createRadialGradient ( x, y, 0, x, y, radius );
            gradient.addColorStop ( 0, "rgba(255,250,216," + fade + ")" );
            gradient.addColorStop ( .19, "rgba(255,207,87," + fade * .99 + ")" );
            gradient.addColorStop ( .45, "rgba(255,106,35," + fade * .72 + ")" );
            gradient.addColorStop ( .77, "rgba(255,63,18," + fade * .25 + ")" );
            gradient.addColorStop ( 1, "rgba(255,75,12,0)" );
            context.fillStyle = gradient;
            context.fillRect ( x - radius, y - radius, radius * 2, radius * 2 );
            context.restore();
        }
        // A thin expanding shell of incandescent ejecta, not an atmospheric
        // pressure wave: visible even in a vacuum.
        if ( age < .68 )
        {
            context.globalAlpha = ( 1 - age / .68 ) * .55;
            context.beginPath();
            context.arc ( x, y, 6 + age * 83, 0, Math.PI * 2 );
            context.strokeStyle = "#ffb65d";
            context.lineWidth   = 1.3 - age;
            context.stroke();
            context.globalAlpha = 1;
        }
    }
}
// Cache four feathered dust sprites; no per-particle gradient work during
// gameplay or at 4x replay zoom.
const rockDustSprites = new Map();

//-------------------------------------------------------------------------------------------------
function rockDustSprite ( color )
{
    if ( rockDustSprites.has ( color ) )
    {
        return rockDustSprites.get ( color );
    }
    const surface       = document.createElement ( "canvas" );
    surface.width       = 64;
    surface.height      = 64;
    const spriteContext = surface.getContext ( "2d" );
    const gradient      = spriteContext.createRadialGradient ( 32, 32, 0, 32, 32, 32 );
    gradient.addColorStop ( 0, color );
    gradient.addColorStop ( .47, color + "b0" );
    gradient.addColorStop ( 1, color + "00" );
    spriteContext.fillStyle = gradient;
    spriteContext.fillRect ( 0, 0, 64, 64 );
    rockDustSprites.set ( color, surface );
    return surface;
}

//-------------------------------------------------------------------------------------------------
// Reuse unit paths for every stone and chip. The canvas transform supplies
// the individual pose and scale without allocating vertex arrays per frame.

function particlePath ( vertices )
{
    const path = new Path2D();
    path.moveTo ( ...vertices [ 0 ] );
    for ( let i = 1; i < vertices.length; i++ )
    {
        path.lineTo ( ...vertices [ i ] );
    }
    path.closePath();
    return path;
}

const SHARD_OUTLINE   = [ [ -.94, -.34 ], [ .23, -.83 ], [ .79, -.05 ], [ .32, .73 ], [ -.57, .45 ] ];
const SHARD_PATH      = particlePath ( SHARD_OUTLINE );
const SHARD_HIGHLIGHT = particlePath ( [ SHARD_OUTLINE [ 0 ], SHARD_OUTLINE [ 1 ], [ .17, .08 ] ] );
const ROCK_PATH       = particlePath ( ROCK_OUTLINE );
const ROCK_HIGHLIGHT  = particlePath ( [ ROCK_OUTLINE [ 0 ], ROCK_OUTLINE [ 1 ], [ .1, -.1 ] ] );

//-------------------------------------------------------------------------------------------------
function drawParticles ( particles, layer = "all" )
{
    for ( const particle of particles )
    {
        const foreground = particle.rockImpactDust || particle.rockImpactSpark || particle.kind === "rockShard";
        if ( layer === "behind" && foreground || layer === "rockDust" && !foreground )
        {
            continue;
        }
        const x    = screenX ( particle.x );
        const y    = screenY ( particle.y );
        const fade = particle.kind === "rock" ? 1 : clamp ( particle.life / particle.max, 0, 1 );
        if ( particle.kind === "rock" || particle.kind === "metal" || particle.kind === "rockShard" )
        {
            // Keep the pieces tiny but visible on a phone and at 4x replay zoom.

            const shard  = particle.kind === "rockShard";
            const radius = Math.max ( shard ? .65 : 0, particle.size * PIXELS_PER_METRE );
            const cosine = Math.cos ( particle.angle ) * radius;
            const sine   = Math.sin ( particle.angle ) * radius;
            context.save();
            context.transform ( cosine, sine, -sine, cosine, x, y );
            context.globalAlpha = Math.min ( 1, fade * ( shard ? 2.6 : 2 ) );
            context.fillStyle   = particle.color;
            context.fill ( shard ? SHARD_PATH : ROCK_PATH );
            context.fillStyle   = shard ? "#c2c4c7" : particle.kind === "rock" ? "#ac9eac" : "#e5dbbd";
            context.fill ( shard ? SHARD_HIGHLIGHT : ROCK_HIGHLIGHT );
            context.restore();
            continue;
        }
        if ( particle.kind === "spark" )
        {
            const impact = particle.wallSpark || particle.rockImpactSpark;
            const speed  = Math.hypot ( particle.vx, particle.vy ) || 1;
            const length = impact ? Math.min ( 20, speed * .68 ) : Math.min ( 11, speed * .46 );
            context.beginPath();
            context.moveTo ( x, y );
            context.lineTo ( x - particle.vx / speed * length, y - particle.vy / speed * length );
            if ( impact )
            {
                // A soft amber halo and a hot bright core give the shower legibility
                // at the normal mobile game scale without expensive blur filters.
                context.globalAlpha = fade * .24;
                context.lineWidth   = particle.size * 2.8;
                context.strokeStyle = "#ff932f";
                context.stroke();
            }
            context.globalAlpha = fade * .94;
            context.lineWidth   = particle.size;
            context.strokeStyle = particle.color;
            context.stroke();
            continue;
        }
        if ( terrain.formations?.length && ( particle.kind === "exhaust" || particle.kind === "plumeDust" ) &&
             insideFormation ( terrain, particle.x, particle.y ) )
        {
            continue;
        }
        if ( particle.kind === "exhaust" && particle.y >= 0 )
        {
            const limits = walls ( terrain, particle.y );
            if ( particle.y >= groundAt ( terrain, particle.x ) || particle.x < limits.l || particle.x > limits.r )
            {
                continue;
            }
        }
        if ( particle.kind === "plumeDust" )
        {
            // Keep the fan granular and ballistic in vacuum; elongate fast grains
            // along their actual trajectory (including vertical or oblique walls).
            const speed         = Math.hypot ( particle.vx, particle.vy );
            const stretch       = particle.fineDust ? 1.35 + Math.min ( .85, speed * .075 ) : 1.20;
            const radius        = particle.size * PIXELS_PER_METRE;
            const angle         = Math.atan2 ( particle.vy, particle.vx );
            context.globalAlpha = fade * ( particle.fineDust ? .70 : .83 );
            context.fillStyle   = particle.color;
            context.beginPath();
            context.ellipse ( x, y, radius * stretch, radius * ( particle.fineDust ? .60 : .80 ), angle, 0, Math.PI * 2 );
            context.fill();
            continue;
        }
        if ( particle.kind === "dust" )
        {
            const radius = particle.size * ( 1 + ( 1 - fade ) * ( particle.rockImpactDust ? 2.7 : 3 ) );
            if ( particle.rockImpactDust )
            {
                context.globalAlpha = fade * .27;
                context.drawImage ( rockDustSprite ( particle.color ), x - radius, y - radius, radius * 2, radius * 2 );
            }
            else
            {
                context.globalAlpha = fade * ( ( particle.rockGroundDust || particle.wreckageDust ) ? .30 : .19 );
                context.fillStyle   = particle.color;
                context.beginPath();
                context.arc ( x, y, radius, 0, Math.PI * 2 );
                context.fill();
            }
            continue;
        }
        context.globalAlpha = fade * .8;
        const burst         = particle.kind === "burst";
        const radius        = burst ? 1.45 : 1.0;
        context.fillStyle   = burst
            ? ( particle.hot ? ( particle.life > .8  ? "#ffce83" : "#e48c68" ) : "#b4c5c4" )
            : ( particle.hot ? ( particle.life > .26 ? "#ffe0a4" : "#b96f4c" ) : "#a2dfec" );
        context.beginPath();
        context.arc ( x, y, radius, 0, 2 * Math.PI );
        context.fill();
    }
    context.globalAlpha = 1;
}

//-------------------------------------------------------------------------------------------------
function drawWreckage ( wreckage )
{
    // Paint farther 3D components first; each component is shaded using the
    // same actual mesh and light direction as the intact spacecraft.
    for ( const piece of wreckage.filter ( piece => !piece.lost ).slice().sort ( ( a, b ) => a.z - b.z ) )
    {
        const part = wreckageParts [ piece.part ];
        const [ originX, originY, originZ ] = part.origin;
        const c = Math.cos ( piece.angle );
        const s = Math.sin ( piece.angle );
        drawMesh ( part.mesh, ( [ x, y, z ] ) => vector (
            piece.x + ( x - originX ) * c - ( y - originY ) * s,
            piece.y + ( x - originX ) * s + ( y - originY ) * c,
            piece.z + z - originZ
        ), piece.angle );
    }
}

//-------------------------------------------------------------------------------------------------
function drawMainPlumeSplash ( hit )
{
    if ( !hit )
    {
        return;
    }
    const x        = screenX ( hit.x );
    const y        = screenY ( hit.y );
    const strength = hit.strength;
    // A compact, shallow amber fan at the point of contact, with hotter
    // central streaks and small left/right asymmetry from the exhaust angle.
    // The caller clips this effect to the open canyon, just like the plume.
    context.save();
    context.translate ( x, y );
    // Local x follows the cliff or floor tangent; local -y points into the
    // canyon. Thus the same amber fan wraps around any sloping rock face.
    const tangentX = -hit.ny;
    const tangentY = hit.nx;
    const drift    = hit.dx * tangentX + hit.dy * tangentY;
    context.transform ( tangentX, tangentY, -hit.nx, -hit.ny, 0, 0 );
    const wall          = hit.side === "l" || hit.side === "r";
    const width         = PIXELS_PER_METRE * ( .52 + strength * 1.34 ) * ( wall ? 1.18 : 1 );
    const sideLength    = sign => width * ( 1 + sign * drift * .48 );
    const height        = PIXELS_PER_METRE * ( .12 + strength * .26 );
    context.globalAlpha = .24 + .28 * strength;
    context.fillStyle   = "#e88c3d";
    context.beginPath();
    context.moveTo ( -sideLength ( -1 ), -.05 * PIXELS_PER_METRE );
    context.quadraticCurveTo ( -sideLength ( -1 ) * .38, -height, -.14 * PIXELS_PER_METRE, -height * 1.42 );
    context.quadraticCurveTo ( 0, -height * 2, .14 * PIXELS_PER_METRE, -height * 1.42 );
    context.quadraticCurveTo ( sideLength ( 1 ) * .38, -height, sideLength ( 1 ), -.05 * PIXELS_PER_METRE );
    context.lineTo ( 0, -.012 * PIXELS_PER_METRE );
    context.closePath();
    context.fill();
    context.globalAlpha = .48 + .29 * strength;
    context.fillStyle   = "#ffc06b";
    context.beginPath();
    context.moveTo ( -sideLength ( -1 ) * .76, -.06 * PIXELS_PER_METRE );
    context.quadraticCurveTo ( -sideLength ( -1 ) * .29, -height * .79, 0, -height * 1.26 );
    context.quadraticCurveTo ( sideLength ( 1 ) * .29, -height * .79, sideLength ( 1 ) * .76, -.06 * PIXELS_PER_METRE );
    context.lineTo ( 0, -.018 * PIXELS_PER_METRE );
    context.closePath();
    context.fill();
    context.globalAlpha = .70 + .19 * strength;
    context.strokeStyle = "#ffe9ba";
    context.lineWidth   = .40 + strength * .42;
    context.lineCap     = "round";
    context.beginPath();
    context.moveTo ( -sideLength ( -1 ) * .43, -.1 * PIXELS_PER_METRE );
    context.quadraticCurveTo ( 0, -height * .91, sideLength ( 1 ) * .43, -.1 * PIXELS_PER_METRE );
    context.stroke();
    context.restore();
}

//-------------------------------------------------------------------------------------------------
function shipModel ( craft, sceneMode, bounds, time )
{
    if ( sceneMode === "crashed" )
    {
        return;
    }
    const angle       = craft.a;
    const c           = Math.cos ( angle );
    const s           = Math.sin ( angle );
    const transform3D = ( [ x, y, z ] ) => vector ( craft.x + x * c - y * s, craft.y + x * s + y * c, z );
    const jets        = activeJets ( craft );

    // Draw only the original flame meshes. The longer pressure field is invisible.

    if ( jets.length )
    {
        // Clip exhaust to open space so a plume cannot appear below the floor
        // or through solid rock when thrusting close to the terrain.
        const points = terrain.points;
        const left   = Math.min ( 0, bounds.x );
        const right  = Math.max ( VIEW_WIDTH, bounds.x + bounds.w );
        const top    = Math.min ( 0, bounds.y );
        context.save();
        context.beginPath();
        context.moveTo ( left, top );
        context.lineTo ( right, top );
        context.lineTo ( right, screenY ( 0 ) );
        context.lineTo ( screenX ( points [ 0 ].r ), screenY ( 0 ) );
        const surfaces = surfaceSegments ( terrain );
        for ( const point of points )
        {
            if ( point.y > surfaces.at ( -1 ).b.y )
            {
                break;
            }
            context.lineTo ( screenX ( point.r ), screenY ( point.y ) );
        }
        context.lineTo ( screenX ( surfaces.at ( -1 ).b.x ), screenY ( surfaces.at ( -1 ).b.y ) );
        for ( let i = surfaces.length - 1; i >= 0; i-- )
        {
            const { a } = surfaces [ i ];
            context.lineTo ( screenX ( a.x ), screenY ( a.y ) );
        }
        for ( let i = points.length - 1; i >= 0; i-- )
        {
            if ( points [ i ].y > surfaces [ 0 ].a.y )
            {
                continue;
            }
            context.lineTo ( screenX ( points [ i ].l ), screenY ( points [ i ].y ) );
        }
        context.lineTo ( left, screenY ( 0 ) );
        context.closePath();
        context.clip();
        if ( terrain.formations?.length )
        {
            // Only nearby obstacles can mask these jets. Allow four metres
            // beyond the main plume for the fan of hot gas at impact.
            const reach = ( ( craft.flameLength ?? 5.5 ) + 4 ) * PIXELS_PER_METRE;
            const x     = screenX ( craft.x ) - reach;
            const y     = screenY ( craft.y ) - reach;
            clipOutsideFormations ( context, terrain, { x, y, w: 2 * reach, h: 2 * reach } );
        }
        const flames = [];
        const plume  = ( origin, tip, radius, coreColor, outerColor ) =>
        {
            strut ( flames, origin, tip, radius, 0.025, surfaceMaterial ( outerColor, 0, true ), 8 );
            const core = add ( origin, multiply ( subtract ( tip, origin ), .67 ) );
            strut ( flames, origin, core, radius * .56, .01, surfaceMaterial ( coreColor, 0, true ), 7 );
        };
        if ( craft.main )
        {
            // Clipping alone would let the far end of a long jet reappear
            // on the other side of a thin shelf. Stop at the first impact.
            const jet         = jets [ 0 ];
            const hit         = mainPlumeTerrainHit ( terrain, craft, jet );
            const blocked     = hit && terrain.formations?.length && insideFormation ( terrain, hit.x, hit.y, 1e-6 );
            const nozzle      = jet.localY;
            const length      = Math.max ( .5, blocked ? hit.distance - nozzle : jet.coreLength );
            const shell       = [];
            const shocks      = [];
            const radii       = [ .36, .56, .30, .48, .24, .37, .15, .22, .025 ];
            const shellColors = [ "#ec9847", "#de782e", "#ee9845", "#cf6a27", "#e18231", "#bc521f", "#c76929", "#9b431b" ];
            drawMainPlumeSplash ( hit );
            for ( let i = 0; i < radii.length - 1; i++ )
            {
                const y0       = nozzle + length * i / ( radii.length - 1 );
                const y1       = nozzle + length * ( i + 1 ) / ( radii.length - 1 );
                const material = surfaceMaterial ( shellColors [ i ], 0, true );
                strut ( shell, vector ( 0, y0, 0 ), vector ( 0, y1, 0 ), radii [ i ], radii [ i + 1 ], material, 8 );
            }
            drawMesh ( shell, transform3D, angle );
            // Repeated biconical, emissive 3D shock cells. A distinct sharp waist
            // and progressively smaller diamonds remain visible even in replay.
            const cells = [
                [ .025, .34, .36, "#fff9df" ],
                [ .34, .62, .29, "#fff0b8" ],
                [ .62, .87, .20, "#ffcc73" ],
                [ .87, .99, .10, "#ffad56" ]
            ];
            for ( const [ start, end, radius, color ] of cells )
            {
                const y0       = nozzle + length * start;
                const y1       = nozzle + length * end;
                const middleY  = lerp ( y0, y1, .47 );
                const material = surfaceMaterial ( color, 0, true );
                strut ( shocks, vector ( 0, y0, 0 ), vector ( 0, middleY, 0 ), .025, radius, material, 8 );
                strut ( shocks, vector ( 0, middleY, 0 ), vector ( 0, y1, 0 ), radius, .018, material, 8 );
            }
            drawMesh ( shocks, transform3D, angle );
        }
        for ( const jet of jets )
        {
            if ( jet.command === "main" )
            {
                continue;
            }
            const tipX = jet.localX + Math.sign ( jet.localX ) * jet.coreLength;
            plume ( vector ( jet.localX, jet.localY, 0 ), vector ( tipX, jet.localY, 0 ), ROLL_NOZZLE_RADIUS, "#e5ffff", "#82cfe8" );
        }
        drawMesh ( flames, transform3D, angle );
        context.restore();
    }
    drawMesh ( landerMesh, transform3D, angle );
    drawLandingStrobe ( context, craft, terrain, time, reducedMotion.matches, transform3D );
}

//-------------------------------------------------------------------------------------------------
// Cache only the area needed for this projection. The moving camera uses a bounded texture covering
// its whole track. Live play and the final locked shot use one backing pixel per output pixel.

function createBackdrop ( bounds, width, height )
{
    const surface     = document.createElement ( "canvas" );
    surface.width     = width;
    surface.height    = height;
    const background  = surface.getContext ( "2d", { alpha: false } );
    const scaleX      = width / bounds.w;
    const scaleY      = height / bounds.h;
    background.setTransform ( scaleX, 0, 0, scaleY, -bounds.x * scaleX, -bounds.y * scaleY );
    drawLandscape ( background, level, terrain, bounds );
    return surface;
}

//-------------------------------------------------------------------------------------------------
// Refit only when the output or recording changes. Export and browser resizes must never change
// the captured snapshots, playback time or audio cursor.

function prepareReplay ( playback, output = screenViewport() )
{
    if ( preparedReplay?.playback === playback && preparedReplay.output === output )
    {
        return preparedReplay;
    }

    const path        = buildReplayCameraTrack ( terrain, playback, output );
    const bounds      = path.cacheBounds;
    const scale       = Math.min ( output.scale * REPLAY_ZOOM, Math.sqrt ( REPLAY_CACHE_PIXELS / ( bounds.w * bounds.h ) ),
        MAX_SURFACE_SIDE / Math.max ( bounds.w, bounds.h ) );
    const movingImage = createBackdrop ( bounds, Math.ceil ( bounds.w * scale ), Math.ceil ( bounds.h * scale ) );
    const finalImage  = createBackdrop ( visibleBounds ( output, path.finalCamera ), output.pixelWidth, output.pixelHeight );

    preparedReplay = { playback, output, path, movingImage, finalImage };
    return preparedReplay;
}

//-------------------------------------------------------------------------------------------------
function drawScene ( scene, output, bounds, image, cacheBounds = null )
{
    context.save();
    if ( cacheBounds )
    {
        const scaleX = image.width / cacheBounds.w;
        const scaleY = image.height / cacheBounds.h;
        context.drawImage ( image, ( bounds.x - cacheBounds.x ) * scaleX, ( bounds.y - cacheBounds.y ) * scaleY,
            bounds.w * scaleX, bounds.h * scaleY, 0, 0, output.pixelWidth, output.pixelHeight );
    }
    else
    {
        context.drawImage ( image, 0, 0 );
    }

    const scale = output.pixelWidth / bounds.w;
    context.scale ( scale, scale );
    context.translate ( -bounds.x, -bounds.y );
    const time = scene.t ?? scene.recordClock;

    // Draw the complete platforms at output resolution, independent of the moving landscape cache.

    drawLandingPad ( context, terrain, time, reducedMotion.matches );
    drawFuelStops ( context, terrain.fuelStops, scene.fuelStops, time, reducedMotion.matches );
    drawBlasts ( scene.blasts );
    drawWreckage ( scene.wreckage );
    drawParticles ( scene.particles, "behind" );
    shipModel ( scene.ship, scene.mode, bounds, time );
    drawParticles ( scene.particles, "rockDust" );
    if ( scene.crashFlash > 0 && !reducedMotion.matches )
    {
        context.globalAlpha = scene.crashFlash * 1.22;
        rectangle ( bounds.x, bounds.y, bounds.w, bounds.h, "#ffbf7f" );
    }
    context.restore();
}

//-------------------------------------------------------------------------------------------------
function renderScene ( scene )
{
    const output = screenViewport();
    const bounds = visibleBounds ( output );
    backdrop   ??= createBackdrop ( bounds, output.pixelWidth, output.pixelHeight );
    drawScene ( scene, output, bounds, backdrop );
}

//-------------------------------------------------------------------------------------------------
function renderReplay ( playback, frame, output = screenViewport() )
{
    const images = prepareReplay ( playback, output );
    const camera = replayCameraAt ( images.path, frame );
    const bounds = visibleBounds ( output, camera );
    const final  = images.path.finalCamera;
    if ( Math.abs ( camera.zoom - final.zoom ) < 1e-7 &&
         Math.abs ( camera.cx - final.cx ) < 1e-7 && Math.abs ( camera.cy - final.cy ) < 1e-7 )
    {
        drawScene ( frame, output, bounds, images.finalImage );
    }
    else
    {
        drawScene ( frame, output, bounds, images.movingImage, images.path.cacheBounds );
    }
    return camera.zoom;
}

//-------------------------------------------------------------------------------------------------
// The MP4 has its own fixed 16:9 composition. Keep telemetry and the progress bar above the shot.

const EXPORT_WIDTH  = 1280;
const EXPORT_HEIGHT = 720;
const EXPORT_HUD    = 72;
const EXPORT_VIEW   = createViewport ( EXPORT_WIDTH, EXPORT_HEIGHT - EXPORT_HUD );

function exportCanvas ()
{
    const surface  = document.createElement ( "canvas" );
    surface.width  = EXPORT_WIDTH;
    surface.height = EXPORT_HEIGHT;
    return surface;
}

//-------------------------------------------------------------------------------------------------
function renderVideoFrame ( playback, elapsed, surface, videoContext, snapshot = null )
{
    const previous = context;
    const frame    = snapshot || sampleReplayAt ( playback, Math.min ( playback.end, playback.start + elapsed ) );
    const craft    = frame.ship;
    try
    {
        context = videoContext;
        context.setTransform ( 1, 0, 0, 1, 0, EXPORT_HUD );
        const zoom = renderReplay ( playback, frame, EXPORT_VIEW );
        context.resetTransform();

        const progress     = clamp ( elapsed / playback.duration, 0, 1 );
        const velocity     = craft.vy;
        const speed        = ( velocity >= 0 ? "+" : "" ) + velocity.toFixed ( 1 ) + " m/s";
        const speedColor   = velocity > 12 ? "#ff987c"
            : Math.abs ( velocity ) <= descentLimit ( rules, craft.vx ) ? "#94e5b8" : "#e4ebf2";
        const gauge        = fuelGauge ( craft, frame.t );
        const fuelColor    = gauge.lowFuel ? "#ff987c" : "#f2c37c";
        const elapsedTime  = Math.min ( elapsed, playback.duration ).toFixed ( 1 );
        const duration     = playback.duration.toFixed ( 1 );

        rectangle ( 0, 0, surface.width, EXPORT_HUD, "#121d2b" );
        rectangle ( 0, EXPORT_HUD - 3, surface.width, 3, "#354354" );
        rectangle ( 0, EXPORT_HUD - 3, surface.width * progress, 3, "#f2c37c" );

        function instrument ( x, label, value, color = "#e4ebf2" )
        {
            context.font      = "bold 13px monospace";
            context.fillStyle = "#a6b7c9";
            context.fillText ( label, x, 22 );
            context.font      = "bold 23px monospace";
            context.fillStyle = color;
            context.fillText ( value, x, 51 );
        }

        instrument ( 24, "CANYON LANDER", "LEVEL " + levelNumber ( level ) + " · " + rules.name.toUpperCase(), "#f2c37c" );
        instrument ( 320, "REPLAY", elapsedTime + " / " + duration + " s" );
        instrument ( 586, "ZOOM", zoom.toFixed ( 2 ) + "×" );
        instrument ( 740, "DESCENT", speed, speedColor );
        instrument ( 982, "FUEL", gauge.reading, fuelColor );
        for ( let i = 0; i < FUEL_BLOCK_COUNT; i++ )
        {
            rectangle ( 1060 + 20 * i, 38, 16, 8, fuelBlockColor ( i, gauge.litBlocks ) );
        }
    }
    finally
    {
        context = previous;
    }
}

export { canvas, exportCanvas, fitCanvas, prepareReplay, renderReplay, renderScene, renderVideoFrame, setLevel };
