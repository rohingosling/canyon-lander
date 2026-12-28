//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-27
// Author:      Rohin Gosling
// Description: Shared fuel readings and block colours for flight, replay and MP4 export.
//-------------------------------------------------------------------------------------------------

import { clamp } from '../game/math.js';

const FUEL_BLOCK_COUNT = 10;

//-------------------------------------------------------------------------------------------------
function fuelGauge ( { fuel, capacity }, time )
{
    const remaining  = clamp ( fuel, 0, capacity );
    const fraction   = remaining / capacity;
    const percentage = Math.floor ( remaining * 100 / capacity );
    const fullBlocks = Math.floor ( percentage / 10 );

    // Use scene seconds so the warning freezes on pause and repeats at the same point in a replay.

    const flash = fraction > 0 && fullBlocks === 0 && time % 1 < .5;
    return {
        fraction,
        reading:   fraction > 0 && percentage === 0 ? "<1%" : percentage + "%",
        lowFuel:   fraction < .18,
        litBlocks: flash ? 1 : fullBlocks
    };
}

//-------------------------------------------------------------------------------------------------
function fuelBlockColor ( index, litBlocks )
{
    const channels = index < 2 ? "255, 85, 89" : "80, 229, 137";
    const opacity  = index < litBlocks ? 1 : .20;
    return `rgba(${ channels }, ${ opacity })`;
}

export { FUEL_BLOCK_COUNT, fuelBlockColor, fuelGauge };
