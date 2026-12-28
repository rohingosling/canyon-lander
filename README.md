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

<p align="center">
  <a href="https://rohingosling.github.io/canyon-lander/"><img src="assets/launch.svg" alt="Play Canyon Lander"></a>
</p>

<p align="center"><img src="assets/screenshots/hero-image.png" width="100%"></p>
<p align="center"><img src="assets/screenshots/refueling-pad.png" width="100%"></p>

Fly a lunar lander through lunar canyons and settle both feet on the landing pad. A short burn slows your descent. Tilt the lander, and the same burn carries you sideways, sometimes straight into the opposite wall. Try not to blow up.

Watch what your exhaust does to the ground. A blast near the pad can clear loose gravel from under the landing gear. Fire too close to a cliff and you may bring a shower of rocks down onto your head.

<br>

<a id="table-of-contents"></a>

## 📋 Table of Contents

- [🚀 Quick Start](#quick-start)
- [🎮 Flight Controls](#flight-controls)
- [🎛️ Flight Instruments](#flight-instruments)
- [🌙 Landing and Refuelling](#landing-and-refuelling)
- [🎬 Replay and Video Recording](#replay-and-video-recording)
- [🛠️ Build From Source](#build-from-source)
- [🗂️ Project Layout](#project-layout)
- [🔊 Audio Credits](#audio-credits)
- [📄 License](#license)

<br>

<a id="quick-start"></a>

## 🚀 Quick Start

1. [Play Canyon Lander](https://rohingosling.github.io/canyon-lander/) in a desktop browser. Leave **Easy** selected and press **Enter** to start your descent.
2. Find the two red beacons on the canyon floor. On the first level, the pad sits in the middle of the valley. Check the **VOR** dial on the right to see which way to steer.
3. Use **Space** to brake. Aim for a descent of **4 m/s or less** on Easy. Straighten up and cancel your sideways drift before either foot touches down.
4. Press **Enter** to jump to the replay and again to see your result. Choose **Next Level** after a successful landing or **Retry Level** for another attempt.

<br>

<a id="flight-controls"></a>

## 🎮 Flight Controls

| Action | Keys |
|---|---|
| Fire the main engine | **Space**, **W** or **↑** |
| Roll left or right | **A** / **D** or **←** / **→** |
| Pause or resume | **P** or **Esc** |
| Restart the level | **R** |
| Toggle full screen | **F** |
| Open the flight manual | **H** |

To move right, tap **D**, then tap **A** to stop the rotation while the lander is still tilted. Fire the main engine briefly. To stop drifting, tilt left and burn in the opposite direction. Returning the lander to vertical alone leaves it moving sideways.

You can hold thrust and roll together. The buttons below the canyon also work with a mouse. Switching tabs pauses the flight until you resume it.

<br>

<a id="flight-instruments"></a>

## 🎛️ Flight Instruments

Use **HUD** to show or hide the six dials. The numeric strip above the canyon stays visible either way.

| Left wall | Right wall |
|---|---|
| **Fuel** shows the remaining fraction of a tank. Straight up means half full. | **VOR** points toward the goal pad. Each dot represents 2 m of horizontal offset. |
| **Drift** shows your sideways speed and direction. | **Altitude** measures clearance above the surface below you. The short hand counts tens of metres. |
| **Attitude** shows a moving horizon against fixed wings. | **Vertical speed** rises above zero in a climb and drops below zero in a descent. |

In the default cockpit view, fly **toward** the VOR bar to centre it. With **Flip Instruments** on, the bar shows the lander's position relative to the pad. If the bar is left of centre, fly right. The horizon also turns with the lander in this view.

<br>

<a id="landing-and-refuelling"></a>

## 🌙 Landing and Refuelling

The first foot to touch the amber goal deck or the rocky floor cuts the engines. A safe landing beside the deck earns **Pad Missed** and a retry. On a wall ledge you can take off again while you still have fuel.

The [touchdown limits](src/game/difficulty.js) apply at first contact. On Medium and Hard, the faster you drift sideways, the slower you must descend.

| Difficulty | Fuel units | Descent at zero drift | Maximum drift | Descent at maximum drift | Tilt | Roll rate |
|---|---:|---:|---:|---:|---:|---:|
| Easy | 60 | 4 m/s | No fixed limit | 4 m/s | No fixed limit | No fixed limit |
| Medium | 40 | 3.5 m/s | 2 m/s | 2.8 m/s | 15° | 8°/s |
| Hard | 20 | 3 m/s | 1.2 m/s | 2.1 m/s | 6° | 2°/s |

From **level 26**, look for turquoise refuelling pads. Settle both feet fully on the deck and release the controls. While **REFUELLING** is on screen, the tank gains **4 fuel units per second**. An empty tank takes **15 seconds on Easy**, **10 on Medium** and **5 on Hard**. Pausing the game pauses the flow.

Wait for **REFUELLED** or lift off early with the fuel you've collected. Each pad works once per attempt. When the tank fills or you leave partway through, the beacons go dark and the droplet becomes an outline.

<br>

<a id="replay-and-video-recording"></a>

## 🎬 Replay and Video Recording

Replay starts ten seconds after engine cutoff or a crash. Press **Enter** to start it sooner. You can review up to **30 seconds before** the event and **5 seconds after** it.

| Action | Control |
|---|---|
| Pause or play | **Space** |
| Step back or forward one second | Tap **←** or **→** |
| Scan at 4× speed | Hold **←** or **→** |
| Inspect a moment in the flight | Drag the timeline and watch the dials |
| Skip to the result | **Enter** or double-click the canvas |

Select **Watch Replay** to fly through the recording again. **Save Replay (MP4)** exports a **1280 × 720** video at **30 fps** in supported browsers. Keep the tab visible during export. The video retains the numeric flight readings and omits the six dials. Turn off **Sound** for a silent copy.

<br>

<a id="build-from-source"></a>

## 🛠️ Build From Source

Install [Node.js](https://nodejs.org/) 24.x with npm. Clone the repository or [download the source ZIP](https://github.com/rohingosling/canyon-lander/archive/refs/heads/main.zip) and extract it. From the project directory, run the following commands.

```powershell
npm ci
npm run dev
```

Open the local address printed by Vite. For a production build, run `npm run build` and serve the contents of `dist/` over HTTP.

Run the simulation tests and the production browser checks with Google Chrome installed.

```powershell
npm test
npm run smoke
```

The [browser checks](tests/smoke.js) fly a successful landing, a missed approach and a crash. They also exercise replay, keyboard controls, the instruments and different window sizes.

<br>

<a id="project-layout"></a>

## 🗂️ Project Layout

The [Pages workflow](.github/workflows/pages.yml) builds the game for `/canyon-lander/`, tests that build in Chrome and publishes only the contents of `dist/`. Pull requests run the checks without deploying.

```text
canyon-lander/
├─ .github/workflows/pages.yml      Check the game and deploy it to GitHub Pages
├─ assets/
│  ├─ launch.svg                    Play button for this guide
│  └─ screenshots/hero-image.png    Canyon approach
│
├─ src/
│  ├─ main.js                       Flight, menus and replay timing
│  ├─ audio/                        Synthesized sounds and the gravel sample
│  ├─ game/                         Lander geometry and touchdown limits
│  ├─ input/                        Flight controls and keyboard shortcuts
│  ├─ levels/                       Campaign routes, rock formations and pads
│  ├─ render/                       Canyon, lander and instrument drawing
│  ├─ replay/                       Recording, playback and MP4 export
│  ├─ simulation/                   Motion, collisions, exhaust and debris
│  ├─ styles/                       Screen layout and menus
│  └─ ui/                           Flight readouts, dialogs and full screen
│
├─ tests/                           Simulation tests and browser checks
├─ tools/                           Local flight logging for the development server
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

The game synthesizes the engine sounds and touchdown beep with Web Audio. The [embedded gravel sample](src/audio/gravel.js) uses [FX_004_footstep_gravel_r.wav](https://freesound.org/people/d00121058/sounds/390757/) by **d00121058**, released under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

<br>

<a id="license"></a>

## 📄 License

Canyon Lander is released under the [MIT License](LICENSE). Copyright © 2026 Rohin Gosling.

The production build includes the license in `LICENSE.txt`. The [gravel recording](#audio-credits) retains its CC0 1.0 dedication.
