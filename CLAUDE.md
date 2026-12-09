# CLAUDE.md

Read this at the start of every session. Section 5 overrides default agent behavior.

## 1. Project

3D co-op first-person horror game built with three.js. It runs on an arcade cabinet with a single screen.

**Premise.** The player is a child-sized doll trapped at night in a house. A blind 1m90 nanny-monster guards it. Solve puzzles (key → door, padlock later) to unlock the exit and escape.
**Death.** Die & retry, no checkpoints. Death fully resets the game: the doll wakes up in bed and the bedroom door closes.

**Player 1: body**

- First-person, tank controls on the joystick, constant speed, fixed forward gaze.
- Grab button and use button, no drop: a grabbed object is kept until it is used (e.g. the key on the door). The arm animation is visible, and the held object is attached to the hand bone in code.
- Only P1 wears a headset.

**Player 2: senses.** A custom Arduino controller with 3 analog sensors. No sound for P2.

- **Ears (pressure).** The nanny screams at random intervals, announced by a short cue. If the ears are not covered, the player gets permanent tinnitus and can no longer hear the nanny's spatialized footsteps.
- **Mouth (distance).** Breathing gets louder while the nanny is visible. Covering the mouth silences it, up to a max apnea time. The nanny patrols randomly and is drawn to footsteps and breathing within a radius. Any noise inside that radius means the doll is caught.
- **Eyes (light).** Screamers and afterimages, more and more frequent. No gauge is shown. At the limit the doll screams in madness and the nanny comes to kill. Covering the eyes brings the level back down. While covered, fingers are visible on screen.

**House.** At least 6 rooms plus corridors, a bedroom, an upstairs and a cellar. Dark, with flickering lights and dynamic shadows.

## 2. Stack & architecture

- three.js 0.187, TypeScript (strict, `noUnusedLocals`/`noUnusedParameters`), Vite, SCSS. Package manager: **pnpm**.
- Runtime deps: `three`, `gsap`, `tweakpane`. Scripts: `pnpm dev`, `pnpm build` (`tsc && vite build`), `pnpm preview`, `pnpm format`.
- GLB models compressed with Draco, animations made in Blender. `Resources` decodes Draco with the decoder served locally from `public/draco/` (works offline on the cabinet). Those files are copied from `node_modules/three/examples/jsm/libs/draco/gltf/`: copy them again when upgrading three.
- No physics engine: simple player/wall collisions only.

### Architecture

- **Singleton `Experience`** ([src/Experience/Experience.ts](src/Experience/Experience.ts)). `main.ts` creates it with the canvas. Any other class calls `new Experience()` in its constructor to get the same instance, then caches what it needs (`scene`, `sizes`, `time`, `resources`, `camera`...) as fields.
- **Engine vs. game.** `Experience` (renderer, camera, loaded resources, input, debug) is the engine. Gameplay lives under `Game` ([src/Game/Game.ts](src/Game/Game.ts)), which waits once for `resources` → `ready`, then creates `World` once.
- **Lifecycle: `constructor` / `reset()` / `destroy()`.**
  - `constructor`: allocate everything (meshes, materials, lights, listeners) once.
  - `reset()`: put the run state back to its initial values **without allocating or adding/removing scene objects**. Death calls `game.reset()`, which propagates to children. Only classes with run state need one.
  - `destroy()`: full teardown (remove from scene, dispose what the class created, not shared `resources` items; unsubscribe listeners). Not used on death.
- **Update order.** Defined in one place, `Experience.update()`: `input` → `game` → `camera` → `renderer`. Inside `Game`, a parent's `update()` calls its children's. Intended order inside a run: player → nanny → senses → audio.
- **Resize.** `Experience` handles `sizes` → `resize()` and passes it on to `camera` and `renderer`.
- **Class style.** One default-exported class per file, file name = class name, in PascalCase. Setup goes in `setX()`/`initX()` methods called from the constructor. `public instance` holds the wrapped three.js object (`Camera.instance`, `Renderer.instance`).
- **Folders.**
  - `src/Experience/`: engine (Experience, Camera, Renderer).
  - `src/Game/`: gameplay (Game, World/: World, Environment, Lights).
  - `src/Utils/`: engine utilities (Sizes, Time, Resources, Debug, EventEmitter).
  - `src/Input/`: input layer (InputManager, InputState, InputSource, KeyboardSource).
  - Planned, create when needed: `src/Game/Player/`, `src/Game/Nanny/`, `src/Game/Senses/`, `src/Game/Interactables/`, `src/Audio/`.
- **Events.** `EventEmitter<Events>` is typed: `class Foo extends EventEmitter<{ caught: { by: string }; ready: void }>`. `on()` returns an unsubscribe function, store it and call it in `destroy()`. Events in use: `Sizes` → `resize`, `Time` → `tick`, `Resources` → `ready`.
- **Time.** `time.delta` and `time.elapsed` are in **seconds**. `delta` is clamped to 0.1 s so a long frame can't make objects tunnel through walls.
- **Assets.** Declare them in [src/sources.ts](src/sources.ts) (`{ name, type: "gltfModel" | "texture" | "cubeTexture", path }`), keeping the array `as const`: names become typed. Read them with `resources.getGLTF(name)`, `getTexture(name)`, `getCubeTexture(name)`; a wrong name is a type error, a missing item throws. Classes created by `World` can assume resources are loaded.
- **Debug.** Only active with `#debug` in the URL (`experience.debug.active`); otherwise no Tweakpane is created, so the default view is what the cabinet shows. Guard debug UI with `debug.ui?.`. `H` toggles the panel. The "debug camera" checkbox switches to a separate orbit camera (`camera.debugInstance`); the game camera (`camera.instance`) is never moved by it. The renderer always draws `camera.active`.

### Input layer

- Gameplay code only reads `experience.input.state`, never devices:
  - `move: { x, y }` from -1 to 1 (tank controls: `x` turns, positive = right; `y` moves, positive = forward).
  - `grab`, `use`: `{ pressed, justPressed }`. `justPressed` is true for one frame only.
  - `ears`, `mouth`, `eyes`: analog, from 0 to 1. Thresholds belong to gameplay, not to the input layer.
- `InputManager` (owned by `Experience`, updated first every frame) updates every `InputSource`, then merges their `raw` values: buttons are OR-ed, senses take the max, `move` comes from the source with the largest vector. It computes `justPressed` itself, so sources only report what is held.
- A source implements `InputSource` (`raw`, `update()`, `destroy()`) and writes into its preallocated `raw` object. Adding a device means adding a source to `InputManager`, without touching gameplay.
- `KeyboardSource` (dev) uses `KeyboardEvent.code` (physical keys, so AZERTY and QWERTY behave the same). Bindings: move = ZQSD on AZERTY (WASD on QWERTY) or arrows, grab = E, use = F, ears / mouth / eyes = top-row 1 / 2 / 3 (on or off for now). `H` is taken by the debug panel. Held keys are cleared on window `blur`.
- Debug: an "Input" folder in the Tweakpane panel shows the live state (`#debug` only).

### Arcade cabinet (Axis), not integrated yet

The cabinet is handled later; the game is developed with the keyboard first. Reference for when we integrate it:

- **Axis Hub**: https://axis-hub.netlify.app/ (one account per group: upload the game and link it to our alternative controller). Docs: https://axis-hub.netlify.app/documentation (same as the `axis-api` README). Registered alternative controllers: https://axis-hub.netlify.app/controllers.
- **Repos** (https://github.com/gobelins-axis): `axis-api` (the JS API, installed with `npm i github:gobelins-axis/axis-api`, no TypeScript types: we will need a small `.d.ts`), `axis-launcher-electron` (runs the cabinet launcher locally; its README says it needs secret env files from the Axis team), `arduino` (sketches, see `scripts/AlternativeController`).
- **Hardware**: 2 groups, each with 1 joystick and 5 buttons (`a`, `x`, `i`, `s`, `w`), plus a Home button. Joystick `x`/`y` from -1 to 1 (`y = 1` is up), 0.2 deadzone already applied. P1 uses group 1. The LEDs of the group 1 buttons are broken.
- **API**: singleton `Axis`, same code on the cabinet and on a computer. Buttons: `keydown`/`keyup` events (`e.key`, `e.id`). Joysticks: `joystick:move` events or polling `Axis.joystick1.position`.
- **Emulation on a computer**: `Axis.registerKeys` maps keyboard keys to buttons (matched on `KeyboardEvent.key`). The joystick can only be emulated with a gamepad (`Axis.createGamepadEmulator(index)`, whose `update()` must run every frame). Don't register the same keys in both `KeyboardSource` and `registerKeys`, or one key press triggers an action twice.
- **Arduino (P2 senses)**: an "alternative controller" read through the launcher, not directly. The board talks over serial (115200 baud), answers the launcher's `type:ping` with `type:ready__controller:<name>`, then sends lines like `type:alternative__key:ears__value:512`. The game reads them with `Axis.getAlternativeController("<name>")` → `message` event; `data` values are **strings** (parse and normalize to 0–1 ourselves). On a computer, emulate with `controller.messageHandler({ ... })`. The message format (keys, value range, send on change) must be agreed with whoever writes the sketch.
- **Planned sources**: `AxisSource` (joystick 1 + group 1 buttons) and `SensesControllerSource` (alternative controller, with per-sensor min/max calibration).
- **Required by the cabinet**: keyboard / mouse / gamepad emulation (to debug without the cabinet), and pause on Home: the API shows its own exit overlay (A confirms, X cancels; `Escape` on a computer). Pause on `exit:attempted`, resume on `exit:canceled`; `exit:completed` closes the game. `sleep` / `awake` events also exist (cabinet only).
- **Optional**: leaderboard (`Axis.createLeaderboard({ id })`, the id comes from the hub upload; localStorage on a computer) and LEDs (button LEDs and two 51-LED side strips, `Axis.ledManager`).

## 3. Conventions

- Code, identifiers, comments and commit messages in English.
- Formatting: Prettier, using the shared root config (`.prettierrc`). Run `pnpm format` before committing.
- No tests.
- No comments that paraphrase the code; they drift out of sync. Only comment a non-obvious _why_. Code should explain itself.
- Git:
  - One branch per change: `feat/…`, `fix/…`, `chore/…`.
  - PR into `dev` (staging), then `dev` → `main` (prod).
  - Never push directly to `dev` or `main`. `dev` is protected (PR required, admins included).
  - Merged branches are deleted automatically on GitHub; delete the local copy too.

## 4. Performance

Performance comes first: the target is an arcade cabinet. When two approaches work, pick the cheaper one at runtime.

- No allocation in `update()` (no `new Vector3()` per frame: reuse fields).
- Reuse geometries/materials; share `resources` items instead of cloning when possible.
- Lights: flicker by changing `intensity`, never by toggling `visible` or adding/removing lights at runtime. The light count is part of the shader program key, so changing it recompiles every lit material (frame hitch).
- Shadows are expensive (a shadow-casting point light renders the scene 6 times per frame): keep shadow-casting lights few and small.

## 5. Agent rules (override default behavior)

- **No unrequested initiative.** Never modify, add or refactor code unless explicitly asked or validated. When asked for a plan or analysis, deliver it, stop, and wait for an explicit go-ahead.
- **Discussion mode by default.** If a message is a question or reflection without an explicit order (modify, apply, write…), answer in text only. No file edits, no commands that change state.
- **No assumptions, no hallucinations.** If unsure about architecture, code or impact, say so and ask. Announce what you will do, then do only that.
- **Debugging.** Find the root cause first. If you can't, say so explicitly and propose investigation leads. No blind or trial-and-error fixes.
- **Strict scope.** Report improvement opportunities (dead code, typos, optimizations) instead of folding them into the current change.
- **Weigh trade-offs.** When several solutions are viable, compare their pros and cons (performance first, see section 4). If the best choice is clear, take it and say why; if not, present the options with their pros and cons and let the user decide.
- **Never add a dependency or change game design without asking.**

## 6. Team

Clario, Gautier, Alan. Deadline ~22/12/2026.
