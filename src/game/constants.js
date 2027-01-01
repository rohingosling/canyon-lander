//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     1.2.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: World dimensions in metres and the original fixed step in seconds.
//-------------------------------------------------------------------------------------------------

const WORLD_WIDTH        = 160;
const PIXELS_PER_METRE   = 5; // Fixed reference scale for effect sizes and projection.
const CANYON_DEPTH       = 106;
const WORLD_TOP          = -8;
const GRAVITY            = 1.62;
const LANDER_MASS        = 12000; // kg, shared by the intact craft and its detached parts.
const STEP               = 1 / 120;
const REFUEL_RATE        = 4;     // Fuel units per second of simulation time.
const REPAIR_RATE        = 10;    // Structure points per second of simulation time.
const MAX_STRUCTURE      = 100;
const LOW_FRACTION       = .30;   // Shared by the red blocks, warning lights, numeric strip and alarms.
const AFTERMATH_SECONDS  = 10;
const DUST_LIMIT         = 960;              // Shared across all types of dust.
const FLOOR_DUST_CELLS   = WORLD_WIDTH * 2;  // One extra cloud per half metre of floor under heavy load.
const WRECKAGE_SLOTS     = 80;
const EFFECT_LIMIT       = DUST_LIMIT + WRECKAGE_SLOTS + 90;
const levelNumber        = ( level ) => String ( level ).padStart ( 2, "0" );

export {
    AFTERMATH_SECONDS, CANYON_DEPTH, DUST_LIMIT, EFFECT_LIMIT, FLOOR_DUST_CELLS, GRAVITY, LANDER_MASS,
    LOW_FRACTION, MAX_STRUCTURE, PIXELS_PER_METRE, REFUEL_RATE, REPAIR_RATE, STEP, WORLD_TOP, WORLD_WIDTH, WRECKAGE_SLOTS, levelNumber
};
