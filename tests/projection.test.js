//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Verify live and recorded framing independently of canvas resolution and the DOM.
//-------------------------------------------------------------------------------------------------

import assert from 'node:assert/strict';
import test   from 'node:test';

import { DIFFICULTIES }                                    from '../src/game/difficulty.js';
import { createViewport, screenX, screenY, visibleBounds } from '../src/render/projection.js';
import { buildReplayCameraTrack, replayCameraAt }            from '../src/replay/camera.js';
import { createRecording }                                 from '../src/replay/recording.js';
import { sampleReplayAt }                                  from '../src/replay/sample.js';
import { generateTerrain }                                 from '../src/simulation/terrain.js';
import { createWorld }                                     from '../src/simulation/world.js';

function assertClose ( actual, expected )
{
    assert.ok ( Math.abs ( actual - expected ) < 1e-8, `Expected ${ expected }, received ${ actual }` );
}

//-------------------------------------------------------------------------------------------------

test ( 'The 4:3 playfield shows the full 160×120 m frame at a uniform scale', () =>
{
    for ( const [ width, height ] of [ [ 640, 480 ], [ 800, 600 ], [ 1024, 768 ], [ 1600, 1200 ] ] )
    {
        const viewport = createViewport ( width, height );
        const bounds   = visibleBounds ( viewport );
        const x        = metres => ( screenX ( metres ) - bounds.x ) * viewport.scale;
        const y        = metres => ( screenY ( metres ) - bounds.y ) * viewport.scale;

        assertClose ( x ( 80 ), width / 2 );
        assertClose ( x ( 0 ), 0 );
        assertClose ( x ( 160 ), width );
        assertClose ( y ( 0 ), 8 * height / 120 );
        assertClose ( y ( 106 ), 114 * height / 120 );
        assertClose ( x ( 1 ) - x ( 0 ), y ( 1 ) - y ( 0 ) );
    }
    const narrow = visibleBounds ( createViewport ( 320, 720 ) );
    assertClose ( narrow.w, 800 );
    assert.ok ( narrow.y < 0 && narrow.y + narrow.h > 600 );
} );

//-------------------------------------------------------------------------------------------------

test ( 'Different seeded floor profiles span the middle 70% of the same 4:3 view', () =>
{
    const first = generateTerrain ( 1 );
    for ( const level of [ 1, 5, 25, 100 ] )
    {
        const { floor } = generateTerrain ( level );
        const left      = screenX ( floor [ 0 ].x );
        const right     = screenX ( floor.at ( -1 ).x );
        assert.deepEqual ( floor, generateTerrain ( level ).floor );
        if ( level !== 1 )
        {
            assert.notDeepEqual ( floor, first.floor );
        }
        for ( const [ width, height ] of [ [ 640, 480 ], [ 1024, 768 ], [ 1600, 1200 ] ] )
        {
            const bounds = visibleBounds ( createViewport ( width, height ) );
            assertClose ( ( right - left ) / bounds.w, .70 );
            assertClose ( left - bounds.x, bounds.x + bounds.w - right );
        }
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Backing buffers track fractional zoom and cap monitor density, area and edge length', () =>
{
    const zoomed   = createViewport ( 911, 400, 1.5 );
    const dense    = createViewport ( 1024, 600, 3 );
    const large    = createViewport ( 7680, 4320, 2 );
    const panorama = createViewport ( 7680, 1080, 1 );

    assert.equal ( zoomed.pixelWidth, 1367 );
    assert.equal ( zoomed.pixelHeight, 600 );
    assert.equal ( dense.pixelWidth, 2048 );
    assert.equal ( dense.pixelHeight, 1200 );
    assert.equal ( large.pixelWidth, 3840 );
    assert.equal ( large.pixelHeight, 2160 );
    assert.equal ( panorama.pixelWidth, 4096 );
    assertClose ( panorama.width / panorama.height, 7680 / 1080 );
} );

//-------------------------------------------------------------------------------------------------

function assertFramed ( terrain, viewport, camera, ship = null )
{
    const bounds = visibleBounds ( viewport, camera );
    const left   = bounds.x + .13 * bounds.w;
    const right  = bounds.x + .87 * bounds.w;
    const bottom = bounds.y + bounds.h;

    assert.ok ( camera.zoom > 0 && camera.zoom <= 3 );
    assert.ok ( left < screenX ( terrain.pad.left ) && right > screenX ( terrain.pad.right ) );
    assert.ok ( bounds.y < screenY ( terrain.pad.y ) && bottom > screenY ( terrain.depth ) );
    if ( ship )
    {
        const x = screenX ( ship.x );
        const y = screenY ( ship.y );
        assert.ok ( x - 34 > left && x + 34 < right, 'The lander and plume must clear both instrument stacks' );
        assert.ok ( y - 34 > bounds.y && y + 34 < bottom );
    }
}

//-------------------------------------------------------------------------------------------------

test ( 'Replay zoom eases into and out of both a descent and a climb at any playback rate', () =>
{
    const world    = createWorld ( 1, DIFFICULTIES.easy, {}, () => .5 );
    const recorder = createRecording();
    world.recording = true;
    world.mode      = 'flight';
    for ( const [ time, y ] of [ [ 0, 7 ], [ 2, 7 ], [ 4, 94 ], [ 8, 94 ], [ 10, 7 ], [ 12, 7 ] ] )
    {
        world.recordClock = time;
        world.ship.y      = y;
        recorder.recordSnapshot ( world );
    }
    const replay = recorder.finish ( world, { kind: 'land', x: 80, y: world.terrain.pad.y } );
    for ( const viewport of [ createViewport ( 800, 600 ), createViewport ( 1280, 648 ) ] )
    {
        const path   = buildReplayCameraTrack ( world.terrain, replay, viewport );
        const zoomAt = t => replayCameraAt ( path, { t } ).zoom;
        assertClose ( zoomAt ( 0 ), zoomAt ( 2 ) );
        assertClose ( zoomAt ( 6 ), 3 );
        assertClose ( zoomAt ( 12 ), zoomAt ( 0 ) );

        // Seek backwards as well. At the same distance from the turn the
        // upward and downward legs must give the same framing without lag.

        for ( const rate of [ 30, 60, 144 ] )
        {
            let peakSpeed = 0;
            let previous  = 0;
            for ( let i = 1; i <= 6 * rate; i++ )
            {
                const t     = i / rate;
                const zoom  = zoomAt ( t );
                const speed = ( zoom - zoomAt ( t - 1 / rate ) ) * rate;
                assertClose ( zoom, zoomAt ( 12 - t ) );
                assert.ok ( speed >= -1e-9 && zoom <= 3 );
                assert.ok ( Math.abs ( speed - previous ) * rate < 3, 'No jump in zoom speed' );
                peakSpeed = Math.max ( speed, peakSpeed );
                previous  = speed;
            }
            assert.ok ( peakSpeed > .5 && peakSpeed < 1.8 );
            assertClose ( previous, 0 );
        }
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'The fixed live view and replay keep every campaign turn, climb and service stop in frame', () =>
{
    const viewport = createViewport ( 1366, 1024, 1.5 );
    const liveView = visibleBounds ( viewport );
    for ( let level = 1; level <= 100; level++ )
    {
        const world    = createWorld ( level, DIFFICULTIES.easy, {}, () => .5 );
        const terrain  = world.terrain;
        const stops    = terrain.serviceStops.map ( site => ( { x: site.x, y: site.y - 2.7 } ) );
        const recorder = createRecording();
        world.recording = true;
        world.mode      = 'flight';
        for ( const ship of [ ...terrain.route, ...stops ] )
        {
            assert.ok ( screenX ( ship.x ) > liveView.x && screenX ( ship.x ) < liveView.x + liveView.w );
            assert.ok ( screenY ( ship.y ) > liveView.y && screenY ( ship.y ) < liveView.y + liveView.h );
            Object.assign ( world.ship, ship );
            recorder.recordSnapshot ( world, true );
            world.recordClock += .5;
        }
        const replay = recorder.finish ( world, { kind: 'land', x: terrain.route.at ( -1 ).x, y: terrain.pad.y } );
        const path   = buildReplayCameraTrack ( terrain, replay, viewport );
        for ( const frame of replay.frames )
        {
            assertFramed ( terrain, viewport, replayCameraAt ( path, frame ), frame.ship );
        }
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'Replay refits keep the craft and floor visible within the cached landscape', () =>
{
    const world     = createWorld ( 1, DIFFICULTIES.easy, {}, () => .5 );
    const recorder  = createRecording();
    world.recording = true;
    world.mode      = 'flight';
    for ( const [ time, x, y ] of [ [ 0, 60, 7 ], [ 4, 80, 99.8 ], [ 6, 80, 99.8 ] ] )
    {
        world.recordClock = time;
        world.ship.x      = x;
        world.ship.y      = y;
        recorder.recordSnapshot ( world );
    }

    const replay   = recorder.finish ( world, { kind: 'land', x: 80, y: 102.5 } );
    replay.elapsed = 1.5;
    const original = structuredClone ( replay );
    const standard = buildReplayCameraTrack ( world.terrain, replay, createViewport ( 800, 600 ) );

    for ( const [ width, height ] of [ [ 640, 480 ], [ 1600, 1200 ], [ 360, 600 ], [ 2520, 960 ], [ 1280, 648 ] ] )
    {
        const viewport = createViewport ( width, height );
        const path     = buildReplayCameraTrack ( world.terrain, replay, viewport );
        const cache    = path.cacheBounds;
        if ( width * 3 === height * 4 )
        {
            assert.deepEqual ( path.track, standard.track, 'Resizing a 4:3 replay must preserve its zoom and framing' );
        }

        // Sample between camera keyframes as well as at the endpoints.

        for ( let i = 0; i <= 144 * replay.duration; i++ )
        {
            const frame  = sampleReplayAt ( replay, i / 144 );
            const camera = replayCameraAt ( path, frame );
            const bounds = visibleBounds ( viewport, camera );
            const x      = screenX ( frame.ship.x );
            const y      = screenY ( frame.ship.y );

            assert.ok ( camera.zoom <= 3, 'Replay zoom exceeded 3× between camera samples' );
            assert.ok ( bounds.x >= cache.x && bounds.x + bounds.w <= cache.x + cache.w );
            assert.ok ( bounds.y >= cache.y && bounds.y + bounds.h <= cache.y + cache.h );
            assert.ok ( x - 16 > bounds.x && x + 16 < bounds.x + bounds.w );
            assert.ok ( y - 16 > bounds.y && y + 16 < bounds.y + bounds.h );
            assert.ok ( screenX ( 72 ) > bounds.x && screenX ( 88 ) < bounds.x + bounds.w );
            assert.ok ( screenY ( 106 ) < bounds.y + bounds.h );
        }
        const final = replayCameraAt ( path, replay.frames.at ( -1 ) );
        assertClose ( final.zoom, 3 );
        assertClose ( final.cx, screenX ( 80 ) );
    }
    assert.deepEqual ( replay, original );
} );

//-------------------------------------------------------------------------------------------------

test ( 'A high crash still keeps the landing pad visible on replay and in the saved video', () =>
{
    const world     = createWorld ( 64, DIFFICULTIES.easy, {}, () => .5 );
    const recorder  = createRecording();
    world.recording = true;
    world.mode      = 'flight';
    for ( const position of world.terrain.route.slice ( 0, 7 ) )
    {
        Object.assign ( world.ship, position );
        recorder.recordSnapshot ( world );
        world.recordClock += 2;
    }
    const { x, y } = world.ship;
    const replay   = recorder.finish ( world, { kind: 'crash', x, y, impactTime: world.recordClock } );
    for ( const viewport of [ createViewport ( 800, 600 ), createViewport ( 1280, 648 ) ] )
    {
        const path = buildReplayCameraTrack ( world.terrain, replay, viewport );
        for ( let i = 0; i <= 144 * replay.duration; i++ )
        {
            const frame = sampleReplayAt ( replay, i / 144 );
            assertFramed ( world.terrain, viewport, replayCameraAt ( path, frame ), frame.ship );
        }
    }
} );

//-------------------------------------------------------------------------------------------------

test ( 'A wide replay can zoom closer while keeping separated wreckage and the landing pad visible', () =>
{
    const world     = createWorld ( 1, DIFFICULTIES.easy, {}, () => .5 );
    const recorder  = createRecording();
    world.recording = true;
    world.mode      = 'crashed';
    world.wreckage  = [ { part: 0, x: 36, y: 53, angle: 0 }, { part: 1, x: 124, y: 53, angle: 0 } ];
    recorder.recordSnapshot ( world );
    world.recordClock = 5;
    recorder.recordSnapshot ( world );

    const replay = recorder.finish ( world, { kind: 'crash', x: 80, y: 53, impactTime: 0 } );
    const zoomAtEnd = width =>
    {
        const viewport = createViewport ( width, 600 );
        const path     = buildReplayCameraTrack ( world.terrain, replay, viewport );
        const camera   = replayCameraAt ( path, replay.frames.at ( -1 ) );
        const bounds   = visibleBounds ( viewport, camera );

        assert.deepEqual ( path.finalCamera, camera );
        assertFramed ( world.terrain, viewport, camera );
        assertFramed ( world.terrain, viewport, replayCameraAt ( path, replay.frames [ 0 ] ) );
        assert.ok ( bounds.x < screenX ( 36 ) && bounds.x + bounds.w > screenX ( 124 ) );
        assert.ok ( bounds.y < screenY ( 53 ) );
        return camera.zoom;
    };
    assert.ok ( zoomAtEnd ( 2000 ) > zoomAtEnd ( 800 ) );
    assert.ok ( zoomAtEnd ( 800 ) < 2 );
} );
