//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Fit and smooth the replay camera around the craft, debris and final contact point.
//-------------------------------------------------------------------------------------------------

import { WORLD_TOP } from '../game/constants.js';
import { wreckageParts } from '../game/lander.js';
import { clamp, lerp } from '../game/math.js';
import { PIXELS_PER_METRE, screenX, screenY } from '../render/projection.js';
import { sampleReplayAt } from './sample.js';
import { floorAt, groundAt, walls } from '../simulation/terrain.js';

const REPLAY_ZOOM           = 4;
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
// The camera fits the entire rotating spacecraft (plus its active flame)
// and the final landing/detonation point. All HUD text is outside this area.
const REPLAY_INSET_X        = 16;
const REPLAY_INSET_TOP      = 18;
const REPLAY_INSET_BOTTOM   = 18;
const REPLAY_CAMERA_HZ      = 60;
const REPLAY_SMOOTH_SECONDS = .65;

//-------------------------------------------------------------------------------------------------
function replaySubjectBounds ( terrain, result, finalCamera, snapshot )
{
    const followWreckage = snapshot.mode === "crashed" && snapshot.t - ( result.impactTime ?? snapshot.t ) >= 1.55 && snapshot.wreckage.some ( piece => !piece.lost );
    let x0               = followWreckage ? Infinity : finalCamera.eventX;
    let x1               = followWreckage ? -Infinity : finalCamera.eventX;
    let y0               = followWreckage ? Infinity : finalCamera.eventY;
    let y1               = followWreckage ? -Infinity : finalCamera.eventY;

    function include ( x, y, padding )
    {
        x0 = Math.min ( x0, x - padding );
        x1 = Math.max ( x1, x + padding );
        y0 = Math.min ( y0, y - padding );
        y1 = Math.max ( y1, y + padding );
    }

    // Include a little physical context for the outcome itself. Otherwise a
    // tightly fitted wide shot can put the event point inside the screen but
    // crop the nearby ground or wall that gives the event meaning.

    if ( !followWreckage && groundAt ( terrain, result.x ) - result.y <= 5 )
    {
        include ( finalCamera.eventX, screenY ( floorAt ( terrain, result.x ) ) + 9, 1 );
        if ( result.kind === "land" )
        {
            include ( screenX ( terrain.pad.left ), screenY ( terrain.pad.y ), 6 );
            include ( screenX ( terrain.pad.right ), screenY ( terrain.pad.y ), 6 );
        }
    }
    if ( !followWreckage && result.y >= 0 && result.y <= terrain.depth )
    {
        const section = walls ( terrain, result.y );
        if ( result.x - section.l <= 5 )
        {
            include ( screenX ( section.l ) - 5, finalCamera.eventY, 1 );
        }
        if ( section.r - result.x <= 5 )
        {
            include ( screenX ( section.r ) + 5, finalCamera.eventY, 1 );
        }
    }
    if ( snapshot.mode !== "crashed" )
    {
        const ship = snapshot.ship;
        const x    = screenX ( ship.x );
        const y    = screenY ( ship.y );

        // Conservative projected bound includes 3D depth, legs and roll thrusters.

        include ( x, y, ship.left || ship.right ? 21 : 20 );
        if ( ship.main )
        {
            const length = ( ship.flameLength ?? 5.5 ) * PIXELS_PER_METRE;
            include ( x - Math.sin ( ship.a ) * length, y + Math.cos ( ship.a ) * length, 3 );
        }
    }
    else if ( followWreckage )
    {

        // Once the blast has cleared, follow the wreckage rather than empty sky
        // at the old explosion point. Keep all visible pieces framed.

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
function fitReplayZoom ( viewport, envelope )
{
    return Math.min ( REPLAY_ZOOM, ( viewport.width - 2 * REPLAY_INSET_X ) / Math.max ( 1, envelope.x1 - envelope.x0 ),
        ( viewport.height - REPLAY_INSET_TOP - REPLAY_INSET_BOTTOM ) / Math.max ( 1, envelope.y1 - envelope.y0 ) );
}

//-------------------------------------------------------------------------------------------------
function fitReplayCamera ( terrain, result, viewport, envelope, subject )
{
    const zoom   = fitReplayZoom ( viewport, envelope );
    const target = subject.followWreckage ?
    {
        x: ( subject.x0 + subject.x1 ) / ( 2 * PIXELS_PER_METRE ),
        y: ( subject.y0 + subject.y1 ) / ( 2 * PIXELS_PER_METRE ) + WORLD_TOP
    } : result;
    const preferred = frameReplayCamera ( terrain, target, viewport, zoom );

    // Feasible camera-centre intervals: project all bounds inside the inset.

    const xMin = envelope.x1 - ( viewport.width / 2 - REPLAY_INSET_X ) / zoom;
    const xMax = envelope.x0 + ( viewport.width / 2 - REPLAY_INSET_X ) / zoom;
    const yMin = envelope.y1 - ( viewport.height / 2 - REPLAY_INSET_BOTTOM ) / zoom;
    const yMax = envelope.y0 + ( viewport.height / 2 - REPLAY_INSET_TOP ) / zoom;
    const cx   = xMin <= xMax ? clamp ( preferred.cx, xMin, xMax ) : ( xMin + xMax ) / 2;
    const cy   = yMin <= yMax ? clamp ( preferred.cy, yMin, yMax ) : ( yMin + yMax ) / 2;
    return {
        cx,
        cy,
        zoom
    };
}

//-------------------------------------------------------------------------------------------------
function buildReplayCameraTrack ( terrain, playback, viewport )
{
    const finalCamera    = frameReplayCamera ( terrain, playback.result, viewport );
    const span           = playback.end - playback.start;
    const count          = Math.max ( 1, Math.ceil ( span * REPLAY_CAMERA_HZ ) );
    const step           = span > 0 ? span / count : 1 / REPLAY_CAMERA_HZ;
    const radius         = Math.min ( count, Math.max ( 1, Math.ceil ( REPLAY_SMOOTH_SECONDS / step ) ) );
    const envelopeRadius = radius + 2;
    const bounds         = Array.from ( { length: count + 1 }, ( _, i ) =>
    {
        const snapshot = sampleReplayAt ( playback, Math.min ( playback.end, playback.start + i * step ) );
        return replaySubjectBounds ( terrain, playback.result, finalCamera, snapshot );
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
    const weights = Array.from ( { length: radius + 1 }, ( _, k ) => Math.pow ( .5 + .5 * Math.cos ( Math.PI * k / ( radius + 1 ) ), 2 ) );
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
        for ( let j = Math.max ( 0, i - radius ); j <= Math.min ( count, i + radius ); j++ )
        {
            const weight    = weights [ Math.abs ( i - j ) ];
            const transform = raw [ j ];
            z += transform.z * weight;
            tx += transform.tx * weight;
            ty += transform.ty * weight;
            total += weight;
        }
        z /= total;
        tx /= total;
        ty /= total;

        // When the whole smoothing window has reached the final composition,
        // floating-point noise must not stop the camera from locking to it.

        const finalTranslationX = -REPLAY_ZOOM * finalCamera.cx;
        const finalTranslationY = -REPLAY_ZOOM * finalCamera.cy;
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
    return { start: playback.start, step, track, finalCamera, cacheBounds };
}

//-------------------------------------------------------------------------------------------------
function replayCameraAt ( { start, step, track }, snapshot )
{
    const k    = clamp ( ( snapshot.t - start ) / step, 0, track.length - 1 );
    const i    = Math.floor ( k );
    const a    = track [ i ];
    const b    = track [ Math.min ( i + 1, track.length - 1 ) ];
    const f    = k - i;
    const zoom = lerp ( a.z, b.z, f );
    const tx   = lerp ( a.tx, b.tx, f );
    const ty   = lerp ( a.ty, b.ty, f );
    return {
        cx: -tx / zoom,
        cy: -ty / zoom,
        zoom
    };
}

export { REPLAY_ZOOM, buildReplayCameraTrack, replayCameraAt };
