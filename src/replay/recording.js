//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Keep up to 30 seconds before cutoff or explosion and five seconds afterward.
//-------------------------------------------------------------------------------------------------

import { createInstrumentNeedles } from '../ui/instrument-needles.js';

const APPROACH_SECONDS   = 30;
const POST_EVENT_SECONDS = 5;
const REPLAY_SAMPLE      = 1 / 30;

//-------------------------------------------------------------------------------------------------
// Both live A/V sync and replay need a detached copy before the next simulation step.

export function captureScene ( world, needles )
{
    return {
        needles,
        mode:       world.mode,
        ship:       { ...world.ship },
        fuelStops:  world.fuelStops,
        crashFlash: world.crashFlash,
        particles:  world.particles.map ( particle => ( { ...particle } ) ),
        blasts:     world.blasts.map ( blast => ( { ...blast } ) ),
        wreckage:   world.wreckage.map ( piece => ( { ...piece } ) )
    };
}

//-------------------------------------------------------------------------------------------------
function createRecording ()
{
    const history          = [];
    const audioHistory     = [];
    const trackNeedles     = createInstrumentNeedles();
    let audioSnapshotDirty = false;
    let cutoffClip         = null;
    let needles;

    function addSound ( time, type, intensity )
    {
        audioHistory.push (
        {
            t: time,
            type,
            intensity
        } );
        audioSnapshotDirty = true;
    }

    function recordSnapshot ( world, force = false )
    {
        if ( !world.recording )
        {
            return;
        }

        // Follow every flight tick, including ticks between replay samples and after
        // the end of the saved clip. Each retained scene gets its own needle positions.

        const time   = world.recordClock;
        const anchor = world.recordAnchorTime;
        needles      = trackNeedles ( world.terrain, world.ship, time );

        // The live countdown outlasts the clip. Keep rolling after cutoff
        // in case the lander explodes, but stop once the blast clip is complete.

        if ( world.mode === "crashed" )
        {
            cutoffClip = null;
        }
        if ( anchor !== null && !cutoffClip )
        {
            const remaining = anchor + POST_EVENT_SECONDS - time;
            if ( remaining < -1e-7 )
            {
                if ( world.mode === "crashed" )
                {
                    return;
                }
                cutoffClip = { frames: history.slice(), events: audioHistory.slice() };
            }
            else if ( remaining < 1e-7 )
            {
                // Include the exact final physics tick between 30 Hz samples.
                force = true;
            }
        }

        // Keep both edges of even a one-tick burn between routine 30 Hz snapshots.

        const previous = history [ history.length - 1 ];
        const ship     = world.ship;
        if ( !force && !audioSnapshotDirty && previous && time - previous.t < REPLAY_SAMPLE - .001 &&
             previous.ship.main === ship.main && previous.ship.left === ship.left && previous.ship.right === ship.right )
        {
            return;
        }
        audioSnapshotDirty = false;
        const snapshot     = { ...captureScene ( world, needles ), t: time, age: world.age };
        if ( previous && Math.abs ( previous.t - time ) < 1e-7 )
        {
            history [ history.length - 1 ] = snapshot;
        }
        else
        {
            history.push ( snapshot );
        }

        // Retain a sample before the window for interpolation at its exact start.

        const cutoff = ( cutoffClip ? time : anchor ?? time ) - APPROACH_SECONDS;
        while ( history.length > 1 && history [ 1 ].t < cutoff )
        {
            history.shift();
        }
        while ( audioHistory.length && audioHistory [ 0 ].t < cutoff - 1e-5 )
        {
            audioHistory.shift();
        }
    }

    function finish ( world, result )
    {
        const frames = cutoffClip?.frames ?? history.slice();
        if ( !frames.length )
        {
            return null;
        }
        const end        = frames [ frames.length - 1 ].t;
        const anchorTime = world.recordAnchorTime ?? result.impactTime ?? result.settledAt ?? end;
        const events     = cutoffClip?.events ?? audioHistory;
        const start      = Math.max ( frames [ 0 ].t, anchorTime - APPROACH_SECONDS );
        return {
            result,
            frames,
            events: events.filter ( cue => cue.t >= start - 1e-5 && cue.t <= end + 1e-5 ),
            nextAudio: 0,
            start,
            end,
            anchorTime,
            duration: Math.max ( .1, end - start ),
            elapsed: 0
        };
    }
    return {
        get needles ()
        {
            return needles;
        },
        addSound,
        recordSnapshot,
        finish
    };
}

export { createRecording };
