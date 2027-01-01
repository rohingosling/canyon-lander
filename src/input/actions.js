//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Sample timestamped changes to flight commands at simulation tick boundaries.
//-------------------------------------------------------------------------------------------------

import { STEP } from '../game/constants.js';

// Times are seconds on the same monotonic clock for input and sampling. Each press begins on
// the next tick boundary. A tap wholly between two samples still gives one tick of thrust.

function createActionQueue ()
{
    const changes = [];
    const held    = { main: false, left: false, right: false };

    function change ( command, active, time )
    {
        changes.push ( { command, active, time } );
    }

    function sample ( time )
    {
        const pressed = {};
        while ( changes.length && changes [ 0 ].time <= time + 1e-9 )
        {
            const { command, active, time: timestamp } = changes.shift();
            held [ command ] = active;
            if ( active && timestamp > time - STEP - 1e-9 )
            {
                pressed [ command ] = true;
            }
        }
        return { ...held, ...pressed };
    }

    function clear ()
    {
        changes.length = 0;
        held.main = held.left = held.right = false;
    }

    return { change, sample, clear };
}

export { createActionQueue };
