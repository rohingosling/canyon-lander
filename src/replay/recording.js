//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Record from launch until five seconds after engine cutoff or explosion.
//-------------------------------------------------------------------------------------------------

import { wreckageParts }           from '../game/lander.js';
import { createInstrumentNeedles } from '../ui/instrument-needles.js';

const POST_EVENT_SECONDS = 5;
const REPLAY_SAMPLE      = 1 / 30;

//-------------------------------------------------------------------------------------------------
// Both live A/V sync and replay need a detached copy before the next simulation step.

export function captureScene ( world, needles )
{
    // The simulation replaces the result when a rock dislodges the lander.
    // Keep this frame's result because both a miss and a success use "landed".

    return {
        needles,
        mode:          world.mode,
        pendingResult: world.pendingResult,
        ship:          { ...world.ship, reservePulse: world.ship.reservePulse && { ...world.ship.reservePulse } },
        fuelStops:     world.fuelStops,
        repairSupply:  world.repairSupply,
        crashFlash:    world.crashFlash,
        particles:     world.particles.map ( particle => ( { ...particle } ) ),
        blasts:        world.blasts.map ( blast => ( { ...blast } ) ),
        wreckage:      world.wreckage.map ( piece => ( { ...piece } ) )
    };
}

//-------------------------------------------------------------------------------------------------
function createRecording ()
{
    const history          = [];
    const audioHistory     = [];
    const trackNeedles     = createInstrumentNeedles();
    let audioSnapshotDirty = false;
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
        const ship   = world.ship;

        // The attitude indicator stays with the crew cabin after breakup.
        // The other instruments still use the intact lander's last pose.
        const cabin = world.wreckage.find ( piece => wreckageParts [ piece.part ].name === "crew cabin" );

        // A held reserve burn is one command even when the jets stutter.
        const mainEngaged = ship.main || ( world.mode === "flight" && ship.fuel === 0 && world.mainRequested );
        needles = trackNeedles ( world.terrain, ship, time, world.impactMomentum, world.touchdownSpeed,
            world.rockImpactMomentum, mainEngaged, cabin?.angle );

        // A late explosion can move the endpoint beyond the original cutoff.
        // Only the explosion makes that endpoint final during the live countdown.

        if ( anchor !== null )
        {
            const remaining = anchor + POST_EVENT_SECONDS - time;
            if ( world.mode === "crashed" && remaining < -1e-7 )
            {
                return;
            }
            if ( Math.abs ( remaining ) < 1e-7 )
            {
                // Include the exact final physics tick between 30 Hz samples.
                force = true;
            }
        }

        // Keep impacts, touchdowns, fuel and reserve boundaries and both edges of each burn.

        const previous = history [ history.length - 1 ];
        if ( !force && !audioSnapshotDirty && !world.impactMomentum && !world.touchdownSpeed && previous &&
             previous.pendingResult === world.pendingResult && time - previous.t < REPLAY_SAMPLE - .001 )
        {
            const last = previous.ship;
            if ( last.main === ship.main && last.left === ship.left && last.right === ship.right &&
                 last.structure === ship.structure && !( last.fuel > 0 && ship.fuel === 0 ) &&
                 !( last.reserveFuel > 0 && ship.reserveFuel === 0 ) &&
                 !( last.fuel < ship.capacity && ship.fuel === ship.capacity ) )
            {
                return;
            }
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
    }

    function finish ( world, result )
    {
        // Keep the launch and every stop. Trim only the extra live countdown at the end.

        const deadline = ( world.recordAnchorTime ?? Infinity ) + POST_EVENT_SECONDS;
        const frames   = history.filter ( frame => frame.t <= deadline + 1e-7 );
        if ( !frames.length )
        {
            return null;
        }
        const start      = frames [ 0 ].t;
        const end        = frames [ frames.length - 1 ].t;
        const anchorTime = world.recordAnchorTime ?? result.impactTime ?? result.settledAt ?? end;
        return {
            result,
            frames,
            events: audioHistory.filter ( cue => cue.t >= start - 1e-5 && cue.t <= end + 1e-5 ),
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
