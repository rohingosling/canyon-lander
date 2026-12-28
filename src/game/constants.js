//-------------------------------------------------------------------------------------------------
// Project:     Canyon Lander
// Version:     0.1.0
// Date:        2026-12-26
// Author:      Rohin Gosling
// Description: World dimensions in metres and the original fixed step in seconds.
//-------------------------------------------------------------------------------------------------

const WORLD_WIDTH        = 160;
const CANYON_DEPTH       = 106;
const WORLD_TOP          = -8;
const GRAVITY            = 1.62;
const LANDER_MASS        = 12000; // kg, shared by the intact craft and its detached parts.
const STEP               = 1 / 120;
const REFUEL_RATE        = 4;     // Fuel units per second of simulation time.
const AFTERMATH_SECONDS  = 10;
const levelNumber        = ( level ) => String ( level ).padStart ( 2, "0" );

export { AFTERMATH_SECONDS, CANYON_DEPTH, GRAVITY, LANDER_MASS, REFUEL_RATE, STEP, WORLD_TOP, WORLD_WIDTH, levelNumber };
