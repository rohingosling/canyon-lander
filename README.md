# Canyon Lander

[![JavaScript](https://img.shields.io/badge/JavaScript-ES%20modules-F7DF1E?style=flat&logo=javascript&logoColor=black)](https://developer.mozilla.org/en-US/docs/Web/JavaScript)
[![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=flat&logo=html5&logoColor=white)](https://developer.mozilla.org/en-US/docs/Web/HTML)
[![CSS](https://img.shields.io/badge/CSS-663399?style=flat&logo=css&logoColor=white)](https://developer.mozilla.org/en-US/docs/Web/CSS)
[![Canvas 2D](https://img.shields.io/badge/Canvas-2D-1C658C?style=flat)](https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API)
[![Vite](https://img.shields.io/badge/Vite-8.4.6-646CFF?style=flat&logo=vite&logoColor=white)](https://vite.dev/)
[![Node.js](https://img.shields.io/badge/Node.js-24-5FA04E?style=flat&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![GitHub Actions](https://img.shields.io/badge/GitHub%20Actions-2088FF?style=flat&logo=githubactions&logoColor=white)](https://github.com/rohingosling/canyon-lander/actions/workflows/pages.yml)
[![GitHub Pages](https://img.shields.io/badge/GitHub%20Pages-222222?style=flat&logo=githubpages&logoColor=white)](https://rohingosling.github.io/canyon-lander/)
[![License: MIT](https://img.shields.io/badge/License-MIT-2E8B57?style=flat)](LICENSE)
[![Release v1.2.0](https://img.shields.io/badge/Release-v1.2.0-2463A8?style=flat)](https://github.com/rohingosling/canyon-lander/releases/tag/v1.2.0)

<p align="center">
  <a href="https://rohingosling.github.io/canyon-lander/"><img src="assets/launch.svg" alt="Play Canyon Lander"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="assets/screenshots/hero-image.png">
    <img src="assets/GIF/hero-flight-3.gif" alt="The lander stops to refuel on Level 67, then survives a rockfall and lands with an empty tank on Level 01" width="100%">
  </picture>
</p>

Fly a lander through lunar canyons and settle both feet on the landing pad. Making contact with the canyon floor cuts the main engine, so make sure you land on the landing pad. A short burn slows your descent. Tilt the lander with the attitude thrusters so your main engine burn carries you sideways. Try not to blow up.

If falling rocks have covered the landing pad, you can perform short strategically vectored blasts of the main engine to clear loose gravel from under the landing gear. Fire too close to a cliff and you may bring a shower of rocks down onto your head.

<br>

<a id="table-of-contents"></a>

## 📋 Table of Contents

- [🚀 Quick Start](#quick-start)
- [🎮 Flight Controls](#flight-controls)
- [🎛️ Flight Instruments](#flight-instruments)
  - [Structure](#structure)
  - [Annunciators](#annunciators)
  - [Fuel](#fuel)
  - [Drift](#drift)
  - [Attitude](#attitude)
  - [ADF](#adf)
  - [VOR](#vor)
  - [Altitude](#altitude)
  - [Vertical speed](#vertical-speed)
- [🌙 Landing, Repairs and Refuelling](#landing-and-refuelling)
- [🎬 Replay and Video Recording](#replay-and-video-recording)
- [🛠️ Build From Source](#build-from-source)
- [🗂️ Project Layout](#project-layout)
- [🔊 Audio Credits](#audio-credits)
- [📄 License](#license)

<br>

<a id="quick-start"></a>

## 🚀 Quick Start

1. [Play Canyon Lander](https://rohingosling.github.io/canyon-lander/) in a desktop browser. Leave **Easy** selected and press **Enter** to start your descent.
2. Find the two red beacons on the canyon floor. On the first level, the pad sits in the middle of the valley. The [VOR](#vor) bar shows your position by default. If the bar is left of centre, steer right.
3. Use **Space** to brake. Aim for a descent of **4 m/s or less** on Easy. Straighten up and cancel your sideways drift before either foot touches down.
4. Press **Enter** to jump to the replay and again to see your result. On **Touchdown**, choose **Next Level** to advance or **Replay Level** to fly the same canyon again. After a miss or crash, choose **Retry Level**. After landing on Level 100, **Play Again** starts a new run at Level 01.

In menus, press **↑** or **↓** to move between rows and **←** or **→** to move across a row. Press **Enter** or **Space** to choose the highlighted button. For example, on **Touchdown** press **↓** once from **Next Level** to reach **Replay Level**.

**Start** always opens Level 01 and keeps your progress. To choose a canyon, set the difficulty and select **PLAY · LEVEL**. The left panel shows all 100 levels with the highest available level highlighted. Click a number or use the arrow keys and press **Enter** or **Space** to fly. Choose **Back** or press **Esc** to return to the menu.

Only Level 01 is available at first. A successful landing unlocks the next level before the replay starts. The **Flown** count increases the first time you launch on each level. During flight, the top left shows your level and, on wide screens, the canyon name.

All difficulties share your [saved progress](src/levels/progress.js) in this browser. Older saves keep every level through your highest unlock available. The game counts the earlier levels as flown and adds the highest one when you launch there. If your browser blocks local storage, progress lasts until you close or reload the tab. To reset progress, close the game tabs and clear the site’s data.

<br>

<a id="flight-controls"></a>

## 🎮 Flight Controls

| Action | Keys |
|---|---|
| Fire the main engine | **Space**, **W** or **↑** |
| Roll left or right | **A** / **D** or **←** / **→** |
| Pause or resume | **P** or **Esc** |
| Restart the level | **R**, then confirm during a flight |
| Toggle full screen | **F** |
| Open the flight manual | **H** |

To move right, tap **D**, then tap **A** to stop the rotation while the lander is still tilted. Fire the main engine briefly. To stop drifting, tilt left and burn in the opposite direction. Returning the lander to vertical alone leaves it moving sideways.

You can hold thrust and roll together. The buttons below the canyon also work with a mouse. Switching tabs pauses the flight until you resume it.

**A/V sync** aligns the live picture with the sound you hear during flight.

<br>

<a id="flight-instruments"></a>

## 🎛️ Flight Instruments

Use **HUD** to show or hide the seven dials and the two [annunciators](#annunciators). Try **Flip Instruments** on the home screen to see the horizon and VOR bar change before launch. The preview shows the lander tilted 20° left and 4 m left of the pad centre.

When you start a flight, the dials switch to the actual launch readings. The numeric strip stays visible and responds immediately. The needles take about 0.3 seconds to settle after a sudden change.

**Flip Instruments** starts **on**. The horizon tilts with the lander and the VOR bar shows your position relative to the landing pad. **Switch it off for an internal cockpit view of the instruments.** The horizon then tilts opposite your roll and the VOR bar points towards the pad. Only these two dials change. The camera stays outside the lander.

You can change either setting while paused. Your choices carry over to retries and new levels. Reloading the page turns both switches back on.

The seven dial examples below show one approach with the default settings. The screenshot shows the dials and warning lights alongside the blue refuelling pads and red repair pad on Level 49.

<img src="assets/screenshots/hero-image.png" width="100%" alt="Level 49 with seven dials, two green warning lights, two blue fuel pads, one red repair pad and the striped landing deck">

### Structure

Each flight starts with **100 hit points (HP)**. Read **Structure** beside **Fuel** at the top of the screen. Both bars have **three red blocks followed by seven green blocks**. Each structure block represents 10 HP. A light bump against a canyon wall takes you from 100% to 92%, leaving nine blocks lit.

For **canyon impacts**, damage depends on how fast the point of contact moves into the wall, ledge or outcrop. Rolling into the rock can make a hit harder. Sliding along it costs no further HP until you pull clear and hit it again.

| Impact | Speed as a share of the destruction speed | HP lost |
| --- | --- | --- |
| Light | Above zero and below ⅓ | 8 |
| Medium | From ⅓ to below ⅔ | 16 |
| Hard | From ⅔ to below the limit | 24 |

The canyon destruction speed is **6 m/s on Easy**, **4 m/s on Medium** and **2.5 m/s on Hard**. A rock pressed against a wall, rim, floor or pad can also destroy the lander instantly if you hit it at that surface’s limit.

**Loose rocks** cost **0.5–2.0 HP per hit** on every difficulty, even in mid-air. Damage depends on the rock’s radius and how fast the two surfaces close at the point of impact. Rotation counts. Sliding sideways can throw sparks without increasing damage.

The smallest rocks (0.14 m radius) and hits at **0.32 m/s or less** cost **0.5 HP**. Damage rises steadily with closing speed until **5 m/s**, where each rock reaches its maximum. The largest rocks (0.81 m radius) can deal **2.0 HP**. A rock with a radius of 0.475 m hitting at 2.66 m/s costs **0.875 HP**.

Each rock in a shower counts separately. A rock resting against the hull costs no further HP until it breaks contact and strikes again.

Rocks hitting the canyon or lander kick up grey dust that fades over **6–12 seconds**. Dust from hits on the lander falls at **60–85% of lunar gravity**, so individual puffs settle at different rates. When exhaust hits a canyon wall or the floor, the main engine raises a heavier cloud than the attitude thrusters. These fresh puffs fade over **2–4 seconds**. Metal decks and girders block the jets.

Both types of grey dust share a **35% opacity limit**. Faster puffs reach their maximum size sooner. Dust from rocks hitting the canyon stays visible longer as it fades. Halfway through its life, a puff retains about 37% of its original opacity, compared with 25% for dust from jets or rocks hitting the lander. The jets can lift settled dust again, and a low pass with the main engine firing can sweep it across the floor or a landing deck. During a rockfall, use the [flight instruments](#flight-instruments) to check your roll, speed and ground clearance.

Fractional damage adds up throughout the flight. **Structure** rounds to the nearest whole percent, but only a full ten-block bar shows **100%**. Even 99.99 HP reads **99%**. If you see **0%** with the last red block still flashing, you have less than 0.5 HP left. The warning light and alarm use your actual HP. The lander explodes at zero HP. From Level 10, you can [restore lost HP](#landing-and-refuelling) on a red spanner pad.

<a id="warning-lights"></a>

### Annunciators

<img src="assets/instruments/annunciators-green.png" width="180" alt="STRUCTURE and FUEL both steady green at 75%"> <img src="assets/instruments/annunciators-red.png" width="180" alt="STRUCTURE and FUEL both steady red at 20%">


Look above the fuel dial. The upper **STRUCTURE** light tracks your remaining hit points. The lower **FUEL** light tracks the fuel left in your tank. Both use the exact readings, so a light can still be green when the strip first shows 30%.

| Amount remaining | Annunciator | Alarm with Sound on |
| --- | --- | --- |
| Above 30% | Steady green | Silent |
| Above 10% through 30% | Steady red | Two beeps every second |
| Above 0% through 10% | Flashes red once per second | Two beeps every second |
| Empty fuel tank | FUEL flashes red twice per second | Two beeps every half-second |

At **10% or less**, the last red block in the matching bar flashes in time with the light. At zero, all ten blocks stay dim. A fast **FUEL** flash means the tank is empty, even if you still have [reserve thrust](#fuel).

Listen for **two high beeps** for low fuel or **two descending tones** for low structure. Both alarms can sound together. Visit a [blue refuelling pad](#blue-refuelling-platforms) for fuel or a [red repair pad](#red-repair-platforms) for structure. Each light turns green and its alarm stops as soon as its reading rises above 30%.

When the flight ends, both alarms fall silent and any flashing lights blink once per second.

### Fuel

<img src="assets/instruments/fuel.png" width="180" alt="Fuel needle at the three-quarter mark">

The gauge shows **¾ of a tank**. That leaves 37.5 fuel units on Easy, 30 on Medium and 22.5 on Hard.

The needle runs from **E** (empty) to **F** (full). Straight up means half full. The numeric strip switches to **Low fuel** at 30% and **Empty** at zero. The alarm starts at 15 fuel units on Easy, 12 on Medium and 9 on Hard.

At **Empty**, you still have **5 fuel units in reserve** on every difficulty. The main engine and attitude thrusters share this supply. Hold thrust, roll or both. After an initial cutout, the selected jets fire together in random bursts at **full power**, averaging **50% of normal thrust**. Allow for cutouts when slowing your descent.

Only firing jets use reserve fuel. Coasting, cutouts and pausing cost nothing. Combining thrust and roll burns fuel faster. The times below are averages from 1,000 runs per combination, each starting with a full reserve. Actual times vary with the bursts.

| Controls held | Fuel units per second while firing | Average time on reserve |
| --- | ---: | ---: |
| Main engine alone | 1.90 | 5.30 s |
| Main engine and one roll direction | 2.16 | 4.65 s |
| Main engine and both roll directions | 2.42 | 4.20 s |
| One roll direction alone | 0.26 | 38.55 s |
| Both roll directions together | 0.52 | 19.28 s |

Holding both roll directions cancels the turning force but still burns fuel for both pairs of attitude thrusters.

The gauge shows the main tank. The **FUEL** light and alarm stay at double speed while the tank is empty, even when you coast or run out of reserve. Settle on a blue pad with lit arrows and release the controls. The first fuel you take on restores all five reserve units and returns both warnings to their normal speed.

In an explosion, structure drops to zero immediately and the remaining fuel burns away over **0.8 seconds**.

### Drift

<img src="assets/instruments/drift.png" width="180" alt="Drift needle pointing to 2 on the right">

The lander is moving **2 m/s to the right**. To slow that drift, tilt left and fire a short burst.

The needle shows sideways speed over the ground. Straight up means no drift. Each small tick represents 0.5 m/s, up to 10 m/s in either direction.

### Attitude

<img src="assets/instruments/attitude.png" width="210" alt="Attitude indicator with roll angles marked from 0° to 60° on both sides. The triangle points to 20° left.">

Read the triangle against the marks around the rim. Here it points to **20° left**. Roll right until the triangle reaches **0°** and the horizon lines up with the fixed wings.

The degree labels around the rim appear only in this illustration. In the game, count outwards from the top mark in either direction. The ticks mark **10°, 20°, 30°, 45° and 60°**.

In the cockpit view, the same left roll moves the triangle to the right of the top mark. The wings stay fixed in both views.

The pitch marks are **5°** apart. Hold **↑** to fire the main engine. The horizon rises two marks above the fixed wings to show **10° nose down**, then eases back to centre even if you keep holding the key. When the engine stops, the horizon drops two marks to show **10° nose up**. In either direction, the dial takes 0.6 seconds to reach the peak and another 1.2 seconds to settle. Only the display moves in pitch.

Rock strikes, canyon bumps and ground crashes make the horizon and pitch marks bounce for about a second. Rock strikes produce a slower, more pronounced swing. Heavier rocks and faster impacts move the horizon further. Use the triangle to read your roll while the horizon settles.

If the lander breaks apart, the horizon and triangle keep tracking the roll of the **ascent stage** (the cockpit). The horizon bobs again when the cockpit hits the canyon or a pad. Falling rocks, detached parts and even small metal chips from the explosion can shake the cockpit instruments. You can follow the tumble and impacts in the replay and saved video too.

When a foot touches down on a refuelling, repair or landing pad, the horizon bobs and the ADF needle swings. The faster the foot meets the deck, the larger the motion. It happens once per landing, even on an empty pad.

### ADF

<img src="assets/instruments/adf.png" width="180" alt="North-up ADF with a white arrowhead pointing just east of south">

Follow the **white arrowhead** on the **Automatic Direction Finder (ADF)** to locate the nearest landing, refuelling or repair pad. Here the arrow points just east of south at about **173°**. The rounded tail points in the opposite direction.

North stays at the top, even when you roll or change **Flip Instruments**. Read clockwise from north. Each small tick is 5° and the numbers are tens of degrees, so **12** means **120°**.

The needle swings around the beacon bearing in time with the horizon on touchdown or after a rock strike, canyon bump or ground crash. The main engine’s pitch cue affects only the attitude indicator.

After an explosion, the needle keeps the beacon bearing from the lander’s last position. It swings around that bearing in time with the horizon at **3 Hz** when a rock strikes the detached cockpit. Hits from other parts and metal chips produce a **4 Hz** swing, as do cockpit impacts against the canyon, any pad or its supports. Heavier objects and faster impacts produce a larger swing.

The ADF automatically tunes to the nearest **non-directional beacon (NDB)**. Each pad has one at its centre. An empty service pad still transmits, so check the arrows beside its icon before stopping. To find the final landing pad, use the [VOR](#vor).

### VOR

<img src="assets/instruments/vor.png" width="180" alt="VOR bar two dots to the left of centre">

The bar is two dots left of centre, so the lander is **4 m left of the pad centre**. Each dot represents 2 m. The outer dot means 8 m or more. The VOR keeps tracking the amber landing pad even during repairs or refuelling.

Fly right to bring the bar into the centre ring. With the [drift](#drift) shown above, you'll cross the pad centre in two seconds if you coast. A short burn while tilted left will slow both your drift and your descent.

In the cockpit view, the bar sits two dots to the right for the same approach. Fly towards the bar to centre it.

### Altitude

<img src="assets/instruments/altitude.png" width="180" alt="Altimeter with the short hand between 2 and 3 and the long hand at 7">

The altimeter (ALT) shows **27 m of clearance**. The short, thick hand counts tens of metres and has passed 2. The long, thin hand adds 7 m. Add another 100 m when **100+** appears.

The dial measures the gap from the lowest part of the lander to the surface beneath its centre. Watch for a sudden drop in clearance as you cross a ledge.

### Vertical speed

<img src="assets/instruments/vertical-speed.png" width="180" alt="Vertical speed needle three ticks below zero">

The lander is **descending at 3 m/s**. The numeric strip shows descent as positive, so it reads **+3.0 m/s**.

On the vertical speed dial (V/S), zero points straight left. Each tick represents 1 m/s. The needle rises for a climb and drops for a descent. It stops at **15 m/s in either direction**. For higher speeds, read the numeric strip.

Below 20 m of clearance, the strip warns **Fast descent** if you exceed the [goal landing limit](#landing-and-refuelling) for your difficulty and current drift. Descending faster than 12 m/s triggers the warning at any altitude.

<br>

<a id="landing-and-refuelling"></a>

## 🌙 Landing, Repairs and Refuelling

**Landing Strobe** flashes the white roof light once per second when the lander's centre is **15 m or less** from the nearest point on a deck, including an empty service pad. Directly above a deck, an upright lander enters range with its feet **12.3 m** above the surface. With reduced motion enabled, the light stays steady while in range.

The first foot to touch the amber goal deck or the rocky floor cuts the engines. Rocks resting on either surface can also trigger cutoff. When both feet settle safely on the goal deck, the two red beacons turn **steady green** and a short beep confirms touchdown. A safe landing beside the deck earns **Pad Missed** and a retry. On a wall ledge you can take off again while you have fuel in the tank or in reserve.

These [touchdown limits](src/game/difficulty.js) apply at first contact with the goal or canyon floor. On Medium and Hard, the faster you drift sideways, the slower you must descend.

| Difficulty | Fuel units | Descent at zero drift | Maximum drift | Descent at maximum drift | Tilt | Roll rate |
|---|---:|---:|---:|---:|---:|---:|
| Easy | 50 | 4 m/s | No fixed limit | 4 m/s | No fixed limit | No fixed limit |
| Medium | 40 | 3.5 m/s | 2 m/s | 2.8 m/s | 15° | 8°/s |
| Hard | 30 | 3 m/s | 1.2 m/s | 2.1 m/s | 6° | 2°/s |

On **repair and refuelling pads**, keep each foot’s downward speed **below 6 m/s on Easy, 4 m/s on Medium and 2.5 m/s on Hard**. At or above that speed the lander breaks up. Stop rolling before touchdown, since a rotating foot can hit faster than the descent reading suggests.

### Red repair platforms

From **Level 10**, each canyon has one red platform marked with a **spanner**. Look for it about two-thirds of the way along the route, where the canyon has room for a supported deck. Approach from above, settle both feet fully on the deck and release the controls.

A wrench clicks twice a second while **REPAIRING**. The platform restores **10 HP per second** from a supply of **100 HP** per flight. A lander arriving with 65 HP takes 3.5 seconds to repair and leaves 65 HP for a later visit. **REPAIRED** means the hull is full. **PAD EMPTY** means the supply ran out first.

Save some fuel for takeoff. If you settle on a red pad with both the main tank and reserve empty, the flight ends with **Pad Missed**. A blue pad with fuel left can still get you airborne.

### Blue refuelling platforms

From **Level 26**, each canyon also has one to four blue platforms marked with a **droplet**. These replenish fuel only.

Each blue pad starts every attempt with **one tank of fuel** for your difficulty. Settle both feet fully on the deck and release the controls to take on **4 fuel units per second**. A full pad fills an empty tank in **12.5 seconds on Easy**, **10 seconds on Medium** or **7.5 seconds on Hard**.

With **Sound** on, the pump ticks four times a second as fuel flows. Two rising tones and **REFUELLED** tell you that your tank is full or the pad has run dry.

### Reading the arrows

On either type of platform, you can lift off at any time and return for the remaining supply. Pausing stops the transfer. Check the arrows on both sides of the icon.

| Supply remaining on the pad | Arrows lit on each side |
| --- | --- |
| Full | All three |
| At least ⅔ but less than full | Two closest to the icon |
| Below ⅔ with supply left | Only the one closest to the icon |
| Empty | None. The deck dims and the icon becomes an outline. |

You can still land on an empty pad. The **ADF** and **Landing Strobe** still detect it.

<br>

<a id="replay-and-video-recording"></a>

## 🎬 Replay and Video Recording

Replay starts ten seconds after engine cutoff or a crash. Press **Enter** to start it sooner. Every replay and saved video starts at launch, includes every repair and refuelling stop and ends **5 seconds after** cutoff or the explosion.

The view stays fixed while you fly. In replays and saved videos, the camera eases in and out up to **3×** to keep the lander and the final landing pad together on screen. After a crash it keeps the wreckage and landing pad in view.

| Action | Control |
|---|---|
| Pause or continue from the current frame | **Pause** / **Play** on the timeline, **Space**, **P** or **Esc** |
| Play the recording again from the beginning | **Replay from start** on the timeline |
| Step back or forward one second | Tap **←** or **→** |
| Scan at 4× speed | Hold **←** or **→** |
| Inspect a moment in the flight | Drag the timeline and watch the dials |
| Skip to the result | **Enter** or double-click the canvas |

During playback, press **↓** to reach the replay buttons. Use **←** and **→** to move between them, then **Enter** or **Space** to choose one. Press **↑** to return to the replay and use **←** and **→** to seek again.

On the results screen, use **HUD** to show or hide all seven dials and both warning lights. **Flip Instruments** changes the VOR and horizon. The final frame previews your choice. You can change either setting and save another copy of the same flight.

- **Replay Level** starts a fresh flight on the same difficulty. The next level stays unlocked.
- **Watch replay** plays the last flight again from the beginning of the recording.
- **Save replay (MP4)** exports the full replay at **1280 × 720** with a target of **30 fps** in supported browsers. The video header shows the level, difficulty, replay time, zoom, descent rate, fuel and structure even with **HUD** off.

Keep the tab visible during export. Turn off **Sound** for a silent copy. If your browser cannot record audio, the game tries a video-only MP4 and reports whether the file includes sound.

For a screenshot, pause a flight and choose **Save screenshot (PNG)** or use the camera on the replay timeline, even while paused. The PNG contains the canyon and any visible dials and warning lights. The numeric strip and menus stay outside the image.

<br>

<a id="build-from-source"></a>

## 🛠️ Build From Source

Install [Node.js](https://nodejs.org/) 24.x with npm. Clone the repository or [download the source ZIP](https://github.com/rohingosling/canyon-lander/archive/refs/heads/main.zip) and extract it. From the project directory, run the following commands.

```powershell
npm ci
npm run dev
```

Open the local address printed by Vite. For a production build, run `npm run build` and serve the contents of `dist/` over HTTP.

Run `npm test` for the Node.js tests. The production browser checks also need Google Chrome.

```powershell
npm test
npm run smoke
```

The [browser checks](tests/smoke.js) fly a successful landing, a missed approach and a crash. They also check saved progress, the five-unit reserve, full-flight replay, PNG screenshots, keyboard controls, the instruments and different window sizes. To check MP4 export as well, install FFmpeg with `ffmpeg` and `ffprobe` on your PATH and run `npm run smoke -- --media`.

<br>

<a id="project-layout"></a>

## 🗂️ Project Layout

The [Pages workflow](.github/workflows/pages.yml) builds the game for `/canyon-lander/`, tests that build in Chrome and publishes only the contents of `dist/`. Pull requests run the checks without deploying.

```text
canyon-lander/
├─ .github/workflows/pages.yml      Check the game and deploy it to GitHub Pages
├─ assets/
│  ├─ launch.svg                    Play button for this guide
│  ├─ GIF/hero-flight-3.gif         Level 67 refuelling and Level 01 rockfall
│  ├─ instruments/                  Seven HUD dials and green and red annunciators
│  └─ screenshots/hero-image.png    Still view of the canyon and HUD
│
├─ src/
│  ├─ main.js                       Flight, menus and replay timing
│  ├─ audio/                        Synthesized effects, gravel and alarm samples
│  ├─ game/                         Lander geometry, fuel capacities and landing limits
│  ├─ input/                        Flight controls and keyboard shortcuts
│  ├─ levels/
│  │  ├─ campaign.js                Routes, canyon shapes and service pad positions
│  │  ├─ design.js                  Route checks and girder placement
│  │  ├─ geology.js                 Seeded ridges and outcrops
│  │  └─ progress.js                Unlocked levels and canyons flown in this browser
│  │
│  ├─ render/                       Canvas drawing, instruments and steelwork
│  ├─ replay/                       Cameras, recording, playback, MP4 and PNG export
│  ├─ simulation/                   Flight, damage, repairs, fuel, exhaust and debris
│  ├─ styles/                       Screen layout and menus
│  └─ ui/                           Level picker, flight readouts, dialogs and full screen
│
├─ tests/                           Simulation tests and browser checks
├─ tools/                           Local flight logging for the development server
├─ .gitignore                       Local files and generated output to ignore
├─ index.html                       Game entry point and flight manual
├─ package.json                     npm commands and development dependencies
├─ package-lock.json                Locked dependency versions
├─ vite.config.js                   Development server and production build
├─ LICENSE                          MIT licence for the game
└─ README.md                        This guide
```

<br>

<a id="audio-credits"></a>

## 🔊 Audio Credits

Web Audio synthesizes the engines, fuel pump, refuelling tones, ratcheting wrench and touchdown beep. The game also includes three [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) samples.

| Sound | Recording | Creator |
| --- | --- | --- |
| [Low fuel](src/audio/alarms.js) | [beep beep](https://freesound.org/people/Kodack/sounds/258193/) | Kodack |
| [Low structure](src/audio/alarms.js) | [beep.wav](https://freesound.org/people/SamsterBirdies/sounds/561347/) | SamsterBirdies |
| [Gravel](src/audio/gravel.js) | [FX_004_footstep_gravel_r.wav](https://freesound.org/people/d00121058/sounds/390757/) | d00121058 |

<br>

<a id="license"></a>

## 📄 License

Canyon Lander is released under the [MIT License](LICENSE). Copyright © 2026 Rohin Gosling.

The production build includes the license in `LICENSE.txt`. The [audio samples](#audio-credits) retain their CC0 1.0 dedications.
