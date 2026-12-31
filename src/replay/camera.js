//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Keep the craft and landing pad together in replay and saved video.
//-------------------------------------------------------------------------------------------------

import { WORLD_TOP } from '../game/constants.js';
import { wreckageParts } from '../game/lander.js';
import { clamp } from '../game/math.js';
import { PIXELS_PER_METRE, screenX, screenY } from '../render/projection.js';
import { sampleReplayAt } from './sample.js';
import { floorAt, groundAt, walls } from '../simulation/terrain.js';

const REPLAY_ZOOM           = 3;
const REPLAY_FLOOR_POSITION = .86;
const REPLAY_WALL_MARGIN    = .22;

//-------------------------------------------------------------------------------------------------
function frameReplayCamera ( terrain, result, viewport, zoom = REPLAY_ZOOM )
{

    // Centre on the actual event by default, then compose the shot to
    // show the playable canyon rather than the solid rock below/alongside it.

    const eventX       = screenX ( result.x );
    const eventY       = screenY ( result.y );
    const floorY       = screenY ( groundAt ( terrain, result.x ) );
    const cameraWidth  = viewport.width / zoom;
    const cameraHeight = viewport.height / zoom;

    // Keep at most 14% of the shot below the landing surface. Higher crashes
    // remain vertically centred when the ground is already out of the way.

    const cy = Math.min ( eventY, floorY - ( REPLAY_FLOOR_POSITION - .5 ) * cameraHeight );
    let cx   = eventX;
    if ( result.y >= 0 )
    {

        // For a wall-side impact, give more screen space to the open canyon.
        // A bounded shift keeps the event itself comfortably inside the frame,
        // even for an impact against a narrow part of the canyon.

        const section = walls ( terrain, result.y );
        const bias    = ( .5 - REPLAY_WALL_MARGIN ) * cameraWidth;
        const left    = screenX ( section.l ) + bias;
        const right   = screenX ( section.r ) - bias;
        const inward  = left <= right ? clamp ( eventX, left, right ) : ( screenX ( section.l ) + screenX ( section.r ) ) / 2;
        cx            = clamp ( inward, eventX - .22 * cameraWidth, eventX + .22 * cameraWidth );
    }
    return {
        cx,
        cy,
        zoom,
        eventX,
        eventY
    };
}

// The instruments occupy about 10% of the canvas on either side. Keep the same clear
// corridor with the HUD off so toggling it never moves the scene.

const SIDE_INSET             = .14;
const VERTICAL_INSET         = 18;
const REPLAY_CAMERA_HZ       = 60;
const REPLAY_DAMPING_SECONDS = 1;

//-------------------------------------------------------------------------------------------------
// Keep both ends of the goal and its supports in view on every flight, even if
// the lander stops at a service pad or crashes far from the landing site.

function subjectBounds ( terrain, snapshot, result, eventCamera )
{
    const followWreckage = snapshot.mode === "crashed" &&
        snapshot.t - ( result.impactTime ?? snapshot.t ) >= 1.55 && snapshot.wreckage.some ( piece => !piece.lost );
    let x0               = screenX ( terrain.pad.left ) - 6;
    let x1               = screenX ( terrain.pad.right ) + 6;
    let y0               = screenY ( terrain.pad.y ) - 6;
    let y1               = screenY ( terrain.depth ) + 4;

    function include ( x, y, padding, bottom = Infinity )
    {
        x0 = Math.min ( x0, x - padding );
        x1 = Math.max ( x1, x + padding );
        y0 = Math.min ( y0, y - padding );
        y1 = Math.max ( y1, Math.min ( bottom, y + padding ) );
    }

    // Include a little physical context for the outcome itself. Otherwise a
    // tightly fitted wide shot can put the event point inside the screen but
    // crop the nearby ground or wall that gives the event meaning.

    if ( !followWreckage )
    {
        include ( eventCamera.eventX, eventCamera.eventY, 0 );
        if ( groundAt ( terrain, result.x ) - result.y <= 5 )
        {
            include ( eventCamera.eventX, screenY ( floorAt ( terrain, result.x ) ) + 9, 1 );
        }
    }
    if ( !followWreckage && result.y >= 0 && result.y <= terrain.depth )
    {
        const section = walls ( terrain, result.y );
        if ( result.x - section.l <= 5 )
        {
            include ( screenX ( section.l ) - 5, eventCamera.eventY, 1 );
        }
        if ( section.r - result.x <= 5 )
        {
            include ( screenX ( section.r ) + 5, eventCamera.eventY, 1 );
        }
    }
    if ( snapshot.mode !== "crashed" )
    {

        // Allow for a full 6.7 m jet in any direction. A fixed envelope keeps
        // flame flicker and changes of thrust from shaking the camera.
        // The renderer clips the plume at the floor, even during touchdown.

        include ( screenX ( snapshot.ship.x ), screenY ( snapshot.ship.y ), 6.7 * PIXELS_PER_METRE + 3, screenY ( terrain.depth ) );
    }
    else
    {
        for ( const piece of snapshot.wreckage )
        {
            if ( !piece.lost )
            {
                include ( screenX ( piece.x ), screenY ( piece.y ), wreckageParts [ piece.part ].radius * PIXELS_PER_METRE + 2 );
            }
        }
    }
    return {
        x0,
        x1,
        y0,
        y1,
        followWreckage
    };
}

//-------------------------------------------------------------------------------------------------
function frameCoverage ( viewport, envelope )
{
    return Math.max ( ( envelope.x1 - envelope.x0 ) / ( viewport.width * ( 1 - 2 * SIDE_INSET ) ),
        ( envelope.y1 - envelope.y0 ) / ( viewport.height - 2 * VERTICAL_INSET ) );
}

//-------------------------------------------------------------------------------------------------
// Clamp the preferred centre to the positions that keep the full envelope in view.

function fitCamera ( viewport, envelope, zoom, preferred )
{
    const halfWidth  = viewport.width * ( .5 - SIDE_INSET ) / zoom;
    const halfHeight = ( viewport.height / 2 - VERTICAL_INSET ) / zoom;
    const xMin       = envelope.x1 - halfWidth;
    const xMax       = envelope.x0 + halfWidth;
    const yMin       = envelope.y1 - halfHeight;
    const yMax       = envelope.y0 + halfHeight;
    const cx         = xMin <= xMax ? clamp ( preferred.cx, xMin, xMax ) : ( xMin + xMax ) / 2;
    const cy         = yMin <= yMax ? clamp ( preferred.cy, yMin, yMax ) : ( yMin + yMax ) / 2;
    return { cx, cy, zoom };
}

//-------------------------------------------------------------------------------------------------
function fitReplayCamera ( terrain, result, viewport, envelope, subject )
{
    const zoom   = Math.min ( REPLAY_ZOOM, 1 / frameCoverage ( viewport, envelope ) );
    const target = subject.followWreckage ?
    {
        x: ( subject.x0 + subject.x1 ) / ( 2 * PIXELS_PER_METRE ),
        y: ( subject.y0 + subject.y1 ) / ( 2 * PIXELS_PER_METRE ) + WORLD_TOP
    } : result;
    return fitCamera ( viewport, envelope, zoom, frameReplayCamera ( terrain, target, viewport, zoom ) );
}

//-------------------------------------------------------------------------------------------------
function buildReplayCameraTrack ( terrain, playback, viewport )
{
    const eventCamera    = frameReplayCamera ( terrain, playback.result, viewport );
    const span           = playback.end - playback.start;
    const count          = Math.max ( 1, Math.ceil ( span * REPLAY_CAMERA_HZ ) );
    const step           = span > 0 ? span / count : 1 / REPLAY_CAMERA_HZ;
    const radius         = Math.min ( count, Math.max ( 1, Math.ceil ( REPLAY_DAMPING_SECONDS / step ) ) );
    const envelopeRadius = radius + 2;
    const bounds         = Array.from ( { length: count + 1 }, ( _, i ) =>
    {
        const snapshot = sampleReplayAt ( playback, Math.min ( playback.end, playback.start + i * step ) );
        return subjectBounds ( terrain, snapshot, playback.result, eventCamera );
    } );
    const raw = [];
    for ( let i = 0; i <= count; i++ )
    {

        // Each candidate fits a whole neighbourhood of the flight. Extra
        // samples protect interpolated frames, not just the recorded keyframes.

        const envelope = {
            x0: Infinity,
            x1: -Infinity,
            y0: Infinity,
            y1: -Infinity
        };
        for ( let j = Math.max ( 0, i - envelopeRadius ); j <= Math.min ( count, i + envelopeRadius ); j++ )
        {
            const sampleBounds = bounds [ j ];
            envelope.x0        = Math.min ( envelope.x0, sampleBounds.x0 );
            envelope.x1        = Math.max ( envelope.x1, sampleBounds.x1 );
            envelope.y0        = Math.min ( envelope.y0, sampleBounds.y0 );
            envelope.y1        = Math.max ( envelope.y1, sampleBounds.y1 );
        }

        // One world-pixel of extra breathing room for interpolated flame tips.

        envelope.x0 -= 1;
        envelope.x1 += 1;
        envelope.y0 -= 1;
        envelope.y1 += 1;
        const camera = fitReplayCamera ( terrain, playback.result, viewport, envelope, bounds [ i ] );

        // Blend the affine screen transform, not the world-space camera centre.
        // Framing constraints are linear in these three parameters, so a
        // weighted average preserves visibility for both subjects.

        raw.push (
        {
            z: camera.zoom,
            tx: -camera.zoom * camera.cx,
            ty: -camera.zoom * camera.cy
        } );
    }

    // Weight the second before and after each frame by the derivative of a
    // quintic ease. A sudden change of target starts and ends at rest, with
    // zero acceleration at both ends. Look ahead equally far when framing
    // so a rapid climb has room to breathe before the camera pulls back.

    const weights = Array.from ( { length: radius + 1 }, ( _, k ) => ( 1 - ( k / radius ) ** 2 ) ** 2 );
    const track   = [];
    let x0        = Infinity;
    let x1        = -Infinity;
    let y0        = Infinity;
    let y1        = -Infinity;
    for ( let i = 0; i <= count; i++ )
    {
        let z     = 0;
        let tx    = 0;
        let ty    = 0;
        let total = 0;
        // Mirror the ends to bring the camera to rest at launch and at the
        // last frame without needing any state from the previous playback.

        for ( let j = i - radius; j <= i + radius; j++ )
        {
            const weight    = weights [ Math.abs ( i - j ) ];
            const transform = raw [ j > count ? 2 * count - j : Math.abs ( j ) ];
            z += transform.z * weight;
            tx += transform.tx * weight;
            ty += transform.ty * weight;
            total += weight;
        }
        z = Math.min ( REPLAY_ZOOM, z / total );
        tx /= total;
        ty /= total;

        // When the whole smoothing window has reached the final composition,
        // floating-point noise must not stop the camera from locking to it.

        const finalTranslationX = -REPLAY_ZOOM * eventCamera.cx;
        const finalTranslationY = -REPLAY_ZOOM * eventCamera.cy;
        if ( Math.abs ( z - REPLAY_ZOOM ) < 1e-8 && Math.abs ( tx - finalTranslationX ) < 1e-7 && Math.abs ( ty - finalTranslationY ) < 1e-7 )
        {
            z  = REPLAY_ZOOM;
            tx = finalTranslationX;
            ty = finalTranslationY;
        }
        track.push (
        {
            z,
            tx,
            ty
        } );
        x0 = Math.min ( x0, ( -viewport.width / 2 - tx ) / z );
        x1 = Math.max ( x1, ( viewport.width / 2 - tx ) / z );
        y0 = Math.min ( y0, ( -viewport.height / 2 - ty ) / z );
        y1 = Math.max ( y1, ( viewport.height / 2 - ty ) / z );
    }

    // Smooth translation and zoom together at a fixed sampling frequency;
    // interpolate between them at the display refresh rate. No per-frame
    // refitting or forced cut at the instant of detonation.

    const margin      = 16;
    const cacheBounds = {
        x: x0 - margin,
        y: y0 - margin,
        w: x1 - x0 + 2 * margin,
        h: y1 - y0 + 2 * margin
    };

    // Distant impacts may never reach 3×. Cache the actual final composition
    // at full resolution so the results screen also contains the landing pad.

    const path = { start: playback.start, step, track, cacheBounds };
    return { ...path, finalCamera: replayCameraAt ( path, { t: playback.end } ) };
}

//-------------------------------------------------------------------------------------------------
// A cubic B-spline keeps velocity and acceleration continuous between the
// 60 Hz samples. Its four nonnegative weights preserve the framing bounds.

function replayCameraAt ( { start, step, track }, snapshot )
{
    const last = track.length - 1;
    const k    = clamp ( ( snapshot.t - start ) / step, 0, last );
    const i    = Math.min ( Math.floor ( k ), last - 1 );
    const f    = k - i;
    const a    = track [ Math.abs ( i - 1 ) ];
    const b    = track [ i ];
    const c    = track [ i + 1 ];
    const d    = track [ i + 2 <= last ? i + 2 : last - 1 ];
    const w0   = ( 1 - f ) ** 3 / 6;
    const w1   = ( 4 - 6 * f ** 2 + 3 * f ** 3 ) / 6;
    const w2   = ( 1 + 3 * f + 3 * f ** 2 - 3 * f ** 3 ) / 6;
    const w3   = f ** 3 / 6;
    const zoom = Math.min ( REPLAY_ZOOM, w0 * a.z + w1 * b.z + w2 * c.z + w3 * d.z );
    const tx   = w0 * a.tx + w1 * b.tx + w2 * c.tx + w3 * d.tx;
    const ty   = w0 * a.ty + w1 * b.ty + w2 * c.ty + w3 * d.ty;
    return {
        cx: -tx / zoom,
        cy: -ty / zoom,
        zoom
    };
}

export { REPLAY_ZOOM, buildReplayCameraTrack, replayCameraAt };
