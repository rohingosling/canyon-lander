//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.0.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Fuel and structure readings for the top strip, annunciators and video.
//-------------------------------------------------------------------------------------------------

import { LOW_FRACTION, MAX_STRUCTURE } from '../game/constants.js';
import { clamp } from '../game/math.js';
import { fuelWarningPeriod } from '../simulation/flight.js';

const BLOCK_COUNT      = 10;
const RED_BLOCK_COUNT  = Math.round ( BLOCK_COUNT * LOW_FRACTION );
const BLOCK_COLORS     = { red: "255, 85, 89", green: "80, 229, 137" };
const fuelReading      = percent => percent > 0 && percent < 1 ? "<1%" : Math.floor ( percent ) + "%";
const structureReading = percent => percent === 100 ? "100%" : Math.min ( 99, Math.round ( percent ) ) + "%";

//-------------------------------------------------------------------------------------------------
function gaugeReading ( amount, capacity, time, formatReading, period = 1 )
{
    const remaining  = clamp ( amount, 0, capacity );
    const fraction   = remaining / capacity;
    const low        = fraction <= LOW_FRACTION;
    const percentage = remaining * 100 / capacity;
    const fullBlocks = Math.floor ( percentage / 10 );

    // Use the displayed scene clock, allowing for accumulated tick roundoff.
    // At zero the light still blinks, but the empty bar stays dark.

    const illuminated = fraction > 1 / BLOCK_COUNT || ( time + 1e-8 ) % period < period / 2;
    return {
        fraction,
        illuminated,
        low,
        band:      low ? "red" : "green",
        reading:   formatReading ( percentage ),
        litBlocks: fraction > 0 && illuminated ? Math.max ( 1, fullBlocks ) : 0
    };
}

//-------------------------------------------------------------------------------------------------
function flightGauges ( ship, time, mode = "flight" )
{
    return {
        fuel:      gaugeReading ( ship.fuel, ship.capacity, time, fuelReading, fuelWarningPeriod ( ship, mode ) ),
        structure: gaugeReading ( ship.structure, MAX_STRUCTURE, time, structureReading )
    };
}

//-------------------------------------------------------------------------------------------------
function blockColor ( index, { litBlocks } )
{
    const channels = index < RED_BLOCK_COUNT ? BLOCK_COLORS.red : BLOCK_COLORS.green;
    const opacity  = index < litBlocks ? 1 : .20;
    return `rgba(${ channels }, ${ opacity })`;
}

export { BLOCK_COUNT, blockColor, flightGauges };
