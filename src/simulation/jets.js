//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: Exhaust nozzles, directions and usable plume dimensions in the flight plane.
//-------------------------------------------------------------------------------------------------

import { MAIN_NOZZLE_Y, ROLL_NOZZLE_BOTTOM, ROLL_NOZZLE_TOP, ROLL_NOZZLE_X } from '../game/lander.js';

// The invisible pressure field starts at each nozzle lip. Its radius and reach are in metres.
// The animated main flame tip is measured from the lander's centre.

const MAIN_JET = { reach: 12, radius: .50, spread: .10, localX: 0, localY: MAIN_NOZZLE_Y };
const ROLL_JET = { reach:  6, radius: .18, spread: .08, coreLength: 1.5 };

//-------------------------------------------------------------------------------------------------
function jetRadius ( jet, distance )
{
    return jet.radius + jet.spread * distance;
}

//-------------------------------------------------------------------------------------------------
// The burn calculation has already accounted for fuel and engine cutoff. A roll command fires
// two opposing jets at different heights. Holding both commands fires all four.

function activeJets ( craft )
{
    const jets = [];
    if ( !craft.main && !craft.left && !craft.right )
    {
        return jets;
    }
    const cosine = Math.cos ( craft.a );
    const sine   = Math.sin ( craft.a );
    if ( craft.main )
    {
        jets.push (
        {
            ...MAIN_JET,
            command:    "main",
            x:          craft.x - sine * MAIN_NOZZLE_Y,
            y:          craft.y + cosine * MAIN_NOZZLE_Y,
            dx:         -sine,
            dy:         cosine,
            coreLength: ( craft.flameLength ?? 5.5 ) - MAIN_NOZZLE_Y
        } );
    }

    function rollJet ( command, sign, height )
    {
        const localX = sign * ROLL_NOZZLE_X;
        jets.push (
        {
            ...ROLL_JET,
            command,
            localX,
            localY: height,
            x:  craft.x + localX * cosine - height * sine,
            y:  craft.y + localX * sine + height * cosine,
            dx: sign * cosine,
            dy: sign * sine
        } );
    }
    if ( craft.left )
    {
        rollJet ( "left",  1, ROLL_NOZZLE_TOP );
        rollJet ( "left", -1, ROLL_NOZZLE_BOTTOM );
    }
    if ( craft.right )
    {
        rollJet ( "right", -1, ROLL_NOZZLE_TOP );
        rollJet ( "right",  1, ROLL_NOZZLE_BOTTOM );
    }
    return jets;
}

export { activeJets, jetRadius };
