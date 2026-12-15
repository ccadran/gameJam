# CLAUDE.md

Read this at the start of every session. Section 5 overrides default agent behavior.

## 1. Project

3D co-op first-person horror game built with three.js. It runs on an arcade cabinet with a single screen.

**Premise.** The player is a child-sized doll trapped at night in a house. A blind 1m90 nanny-monster guards it. Solve puzzles (key → door, padlock later) to unlock the exit and escape.
**Death.** Die & retry, no checkpoints. Death fully resets the game. Death and wake-up are short in-engine sequences that keep the FPS camera: a slight camera move on death; on wake-up the doll is in bed and the gaze is turned to the bedroom door, which closes.

**Player 1: body**

- First-person, classic two-stick FPS controls, P1 uses both hands. Joystick 1 walks forward/backward and strafes relative to the gaze, at constant speed (slower backwards). Joystick 2 turns the view: the body follows on yaw, pitch is limited, and the view stays where it was left.
- Grab button and use button, no drop: a grabbed object is kept until it is used (e.g. the key on the door). The arm animation is visible, and the held object is attached to the hand bone in code.
- No headset: both players hear the same sound from the cabinet.

**Player 2: senses.** A custom Arduino controller with 3 analog sensors. On-screen feedback: a hand over the view while a sense is covered, and one icon per sense showing its reserve.

- **Ears (pressure).** The nanny screams at random intervals, announced by a short cue. If the ears are not covered, the player gets permanent tinnitus and can no longer hear the nanny's spatialized footsteps.
- **Mouth (distance).** Breathing gets louder while the nanny is visible. Covering the mouth silences it, up to a max apnea time. Breathing and footsteps (moving always makes noise, for now) attract the nanny, see "Nanny".
- **Eyes (light).** Screamers, more frequent as the madness grows. Haunt and madness are linked: a screamer seen with open eyes haunts the doll with the thought for `hauntDuration` (4 s, `eyes.haunt` rises 0 → 1) and brings the screamer images and the anxious thoughts back. Meanwhile the madness rises along with it, up to `hauntPenalty` (0.3) at the end; covering the eyes ends the haunt at once and stops that rise. The madness also creeps up while the eyes are open, faster through 5 phases of `growthPhaseLength` (2 min) of run time (`growthRates`, 0.006 to 0.03 per second). Covering the eyes brings the madness back down (`recoverySpeed`), down to 0. The madness drives the ghost trails and a slow head sway (`player.madnessLevel`, camera only, so the trails show even standing still). No gauge is shown. While covered, fingers are visible on screen. When the madness gauge is full (`eyes` then `senses` emit `madness`), the `crying` loop starts and `World` calls `kill("madness")`.

**Nanny.** Blind, moves along a waypoint graph (see "Level authoring").

- States: **Patrol** (walks to a random neighbouring waypoint, short random pauses) → **Investigate** (a noise inside `hearingRadius × loudness`: goes to it via the graph, then straight, and stops `listenDistance` short of it so a still, silent doll survives; a new noise updates the target) → **Listen** (stops and leans for a few seconds) → back to Patrol, leaving towards the reachable waypoint farthest from the noise (within `leaveRadius`).
- Noises: each player footstep (loudness `stepLoudness`) and breathing, every frame (loudness = `mouth.breathing`, 0 while the mouth is covered).
- Any noise inside the smaller `killRadius` **while she listens** kills (`game.kill("caught")`), unless a wall or a closed door stands between them (thin segment test at head height, furniture ignored). Hearing itself still goes through walls. Touching the doll (`contactRadius` ≈ 0.5 m) kills in any state.
- `senses.nannyNear` is true while the doll is inside `killRadius`.
- She screams (`senses.ears.triggerScream()`) at random intervals, only while patrolling.
- Locked doors block her. Once a door is unlocked she can patrol behind it (e.g. the cellar). Reset locks it again. She opens a closed unlocked door only when her way goes through its doorway, and pushes shut an open leaf that blocks her way beside a doorway. When stuck on anything else she walks back to the nearest reachable waypoint (patrol) or repaths to the noise (investigate), without counting the missed waypoint as visited.
- Must not look linear: gradual turning, skip waypoints when a farther one is in line of sight, small pauses and offsets.
- Radii, durations and speeds are tuned from the "Nanny" debug folder. The "Difficulty" folder (first in the panel, built by `World`) switches off her hearing of steps / breathing, the listen kill, the contact kill, the scream (`nanny.abilities`) the night terror (`eyes.enabled`: no madness, no screamers) and `openAllDoors` (`doors.setOpenAll`: every door unlocked, open and kept open, also through resets; **on by default in `#debug`**), for solo playtests.
- She sings while patrolling (`nannySing` loop on her body, in `GameAudio`) and falls silent as soon as she investigates or listens: that silence tells the players she heard them.

**House.** Ground floor + cellar (no upstairs), at least 6 rooms plus corridors, the bedroom is on the ground floor. Dark, with flickering lights and dynamic shadows.

## 2. Stack & architecture

- three.js 0.187, TypeScript (strict, `noUnusedLocals`/`noUnusedParameters`), Vite, SCSS. Package manager: **pnpm**.
- Runtime deps: `three`, `gsap`, `tweakpane`. Scripts: `pnpm dev`, `pnpm build` (`tsc && vite build`), `pnpm preview`, `pnpm format`.
- GLB models compressed with Draco, animations made in Blender. `Resources` decodes Draco with the decoder served locally from `public/draco/` (works offline on the cabinet). Those files are copied from `node_modules/three/examples/jsm/libs/draco/gltf/`: copy them again when upgrading three.
- No physics engine: simple player/wall collisions only.

### Architecture

- **Singleton `Experience`** ([src/Experience/Experience.ts](src/Experience/Experience.ts)). `main.ts` creates it with the canvas. Any other class calls `new Experience()` in its constructor to get the same instance, then caches what it needs (`scene`, `sizes`, `time`, `resources`, `camera`...) as fields.
- **Engine vs. game.** `Experience` (renderer, camera, loaded resources, input, debug) is the engine. Gameplay lives under `Game` ([src/Game/Game.ts](src/Game/Game.ts)), which waits once for `resources` → `ready`, then creates `World` once.
- **Game loop.** `Game` owns the phase: `loading` → `title` → `wakeUp` → `playing` (⇄ `paused`, see "Exit overlay" under the cabinet section) → `dying` → `wakeUp`… and `playing` → `victory` → `title`. Any button (`grab`/`use`) starts a run from the title and leaves the victory screen. Every run, the first one included, starts with the wake-up sequence. `world.update()` only runs in `playing`, so gameplay classes never check the phase.
  - Ending a run: gameplay calls `experience.game.kill(cause)` (`"caught"` | `"madness"`) or `experience.game.win()`; calls outside `playing` are ignored. On `senses` `madness` (full eyes gauge) `World` calls `kill("madness")`. `World` calls `win()` when the player's feet enter `TRIGGER_exit` (`ExitZone`). The nanny calls `kill("caught")`.
  - Death: `DeathSequence` (camera drop + tilt, fade to black; when caught it holds the black screen until `capture` has played in full, `play(onComplete, hold)`, and every pooled one-shot is stopped so the capture is heard alone), then `game.reset()` under the black veil, then `WakeUpSequence`: camera at `SPAWN_wakeup` (in bed), fade in, `DOOR_bedroom` closes, the camera gets up to the player's pose and `player.enabled` is set back to true. Sequences drive `camera.instance` while `player.enabled` is false. Timings are in the "Game" debug folder, with kill/win buttons.
  - Events: `phase { from, to }`, `death { cause }`, `victory`.
  - Screens are DOM, in `index.html` (`#veil`, `#screen-title`, `#screen-victory`, styled in `style.scss`), driven by `src/UI/Screens.ts` (`show(name)`, `fade(opacity, duration)`, `setVeil(opacity)`).
- **Doll vision.** `DollVision` (created by `Renderer`) is the whole post-process, chained by hand (no `EffectComposer`) to keep full-screen passes to a minimum on the cabinet: the scene renders into the only multisampled, mipmapped target (half float; the canvas itself is not antialiased), then glass eyes → ghost trails (only while the madness is above 0) → one final pass to the canvas. The glass eyes (a `ShaderPass` on linear colours): along every edge of the screen (a band of the same thickness on all four edges, measured in screen heights, rounded inner corners, soft, noise-bent border) slow organic waves (domain-warped value noise) and a blur (Vogel disc on lower mip levels); the sharp centre skips the noise and costs one texture read. The ghost trails are the screamers' afterimages: an `AfterimagePass` whose blend is replaced by a plain mix, so the whole previous view lingers and smears; `World` sets `trailLevel` to `eyes.madness` every frame (damp = `maxDamp` 0.993 × level^`curve` 0.35, strong early, tuned for 60 fps and rescaled to the frame's length so the trails last as long at any framerate), `clearTrails()` on reset; off at level 0. The final pass merges the stock `OutputPass` (tone mapping + sRGB, same defines) with the look of three.js' "postprocessing / advanced" example (top-right view, without its bloom and vignette): film grain (0.15), bleach bypass (1), same maths and order as `FilmShader`, `BleachBypassShader`. No vignette in the post-process: the senses overlay's breathing vignette already darkens the edges when the nanny comes close. Skipped for the debug orbit camera. Everything is in the "Doll vision" debug folder: global on/off, then each effect with its own on/off and settings.
- **Senses overlay.** P2's visual feedback is a DOM overlay (`#senses-overlay` in `index.html`, `src/UI/SensesOverlay.ts`, created by `World`), not three.js post-processing: it costs nothing when idle and only animates `opacity`/`transform`, so the canvas is never re-rasterized. It reads `Senses` every frame and writes a style only when the value changed. Screamers: the image fading in from 0 to full (`flashFadeIn`), then gone (the afterimage is `DollVision`'s ghost trails); while haunted, the same images come back as thoughts (no extra layers), more often and more opaque as `eyes.haunt` grows; when the haunt ends no new one comes and the last one fades out; images in `public/images/senses/` (placeholders). Hands slide in while a sense is covered, tremble when its reserve is low, are torn away when it runs out. Breathing pulses a dark vignette, madness tightens another one (flickers near the limit). The scream shakes the canvas with a CSS animation. Visible only in `playing`, `paused` and `dying`. Settings in the "Senses overlay" debug folder.
- **Lifecycle: `constructor` / `reset()` / `destroy()`.**
  - `constructor`: allocate everything (meshes, materials, lights, listeners) once.
  - `reset()`: put the run state back to its initial values **without allocating or adding/removing scene objects**. Death calls `game.reset()`, which propagates to children. Only classes with run state need one.
  - `destroy()`: full teardown (remove from scene, dispose what the class created, not shared `resources` items; unsubscribe listeners). Not used on death.
- **Update order.** Defined in one place, `Experience.update()`: `input` → `game` → `camera` → `renderer`. Inside `Game`, a parent's `update()` calls its children's. Order inside a run: player → nanny → senses → game audio → senses overlay.
- **Resize.** `Experience` handles `sizes` → `resize()` and passes it on to `camera` and `renderer`.
- **Class style.** One default-exported class per file, file name = class name, in PascalCase. Setup goes in `setX()`/`initX()` methods called from the constructor. `public instance` holds the wrapped three.js object (`Camera.instance`, `Renderer.instance`).
- **Folders.**
  - `src/Experience/`: engine (Experience, Camera, Renderer, DollVision).
  - `src/Game/`: gameplay (Game, Sequences/: WakeUpSequence, DeathSequence; World/: World, Environment, Lights, House, HouseLights, Collisions; Player/: Player, Usable). `House` adds the level GLB to the scene, hides the helpers and exposes `getMarker(name)` and `findByPrefix(prefix)`. `HouseLights` (created by `World`) adds a point light under each `LIGHT_` empty, turns on cast/receive shadows on the house meshes, flickers lights with `flicker` through `intensity` only, and has a "Lights" debug folder (ambient included).
  - `src/Utils/`: engine utilities (Sizes, Time, Resources, Debug, EventEmitter).
  - `src/UI/`: DOM screens (Screens) and the senses overlay (SensesOverlay).
  - `src/Input/`: input layer (InputManager, InputState, InputSource, KeyboardSource).
  - `src/Game/Interactables/`: `Doors` builds one `Door` per `DOOR_` mesh (`get(id)`, `use(targetId, itemId, from?)`, `reset()`). A `Door` swings open/closed with a gsap tween (`open(from?)`, `close()`), away from the `from` position (the player or the nanny) when it opens, keeps `aimPoint` (middle of the leaf, world space) up to date for aiming, emits `opened` / `closed` (only when the state changes, whoever calls `open()`/`close()`), `unlocked` and `locked` (use without the right key), and `use(itemId, from?)` returns `"opened" | "closed" | "unlocked" | "locked"`: a locked door opens only with the item whose id equals its `lockedBy`; an unlocked door toggles. `reset()` puts every door back to its exported state. `World` registers every door as a player `Usable` and, on `used`, calls `doors.use(...)` then `player.consumeHeldItem()` when the result is `"unlocked"`. `ExitZone` tests whether a position is inside `TRIGGER_exit`. Debug folder "Doors".
  - `src/Game/Nanny/`: `Nanny` (state machine, movement, hearing, scream, `position`, `yaw`, `state`; events `state { from, to }` and `footstep` (reused vector, copy it) for spatial audio), `NavGraph` (`WP_` graph, A*, door-gated links), `NannyBody` (placeholder mesh until the model exists), `NannyDebugView` (graph links, blue = open, orange = behind a locked door, and the hearing/kill rings; shown with the debug camera), `NannyDebugHud` (`#debug` only, DOM: state, distance to the doll and zone, scream countdown, a flash on each of her steps, and a "stay silent" alert while she listens within `killRadius`). In `#debug` her body glows by state: green patrol, orange investigate, red listen.
  - `src/Audio/`: audio engine (AudioManager, SoundEmitter, SoundLoop, `sounds.ts`). `src/Game/Audio/`: GameAudio, the gameplay wiring. See "Audio".
- **Events.** `EventEmitter<Events>` is typed: `class Foo extends EventEmitter<{ caught: { by: string }; ready: void }>`. `on()` returns an unsubscribe function, store it and call it in `destroy()`. Events in use: `Sizes` → `resize`, `Time` → `tick`, `Resources` → `ready`.
- **Time.** `time.delta` and `time.elapsed` are in **seconds**. `delta` is clamped to 0.1 s so a long frame can't make objects tunnel through walls.
- **Assets.** Declare them in [src/sources.ts](src/sources.ts) (`{ name, type: "gltfModel" | "texture" | "cubeTexture", path }`), keeping the array `as const`: names become typed. Read them with `resources.getGLTF(name)`, `getTexture(name)`, `getCubeTexture(name)`; a wrong name is a type error, a missing item throws. Classes created by `World` can assume resources are loaded.
- **Debug.** The Tweakpane panel is always built, hidden; `H` toggles it on any build. `#debug` in the URL (`experience.debug.active`) opens it at start and turns on the debug-only helpers (debug camera, nanny HUD and glow, `openAllDoors` on by default). Guard debug UI with `debug.ui?.`. The "debug camera" checkbox switches to a separate orbit camera (`camera.debugInstance`); the game camera (`camera.instance`) is never moved by it. The renderer always draws `camera.active`. In `#debug` the debug camera starts framed above the whole level; while it is active, ceilings (`CEILING_`) and fog are hidden (`camera` emits `debugCameraChange`).

### Level authoring (Blender → GLB)

- Test world: [tools/blender/build_test_world.py](tools/blender/build_test_world.py) generates `public/models/test_world.glb` (`testWorld` in `sources.ts`). Never edit the GLB: change the script and run `/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tools/blender/build_test_world.py`. Content: bedroom, bathroom, living room, kitchen, entrance (exit), corridor, stairs, cellar. Puzzle: `KEY_cellar` (kitchen) → `DOOR_cellar`, `KEY_exit` (cellar) → `DOOR_exit` → `TRIGGER_exit`.
- Export: 1 unit = 1 m, transforms applied, Z-up in Blender (the exporter converts to Y-up), Draco on, custom properties on (they become `object.userData`).
- Only what the code looks up is named; everything else is decor with free names, merged by material to save draw calls. Code matches **prefixes**, never full names (Blender's `.001` becomes `001` in three.js). Parameters go in custom properties, not in names.

| Prefix                                        | Blender object                             | Meaning                                                                                                                                                                     |
| --------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `COL_`                                        | box, rotated only around the vertical axis | wall/obstacle; hidden                                                                                                                                                       |
| `FLOOR_`                                      | mesh                                       | walkable surface, ray cast down for height (stairs = ramp); hidden                                                                                                          |
| `CEILING_`                                    | mesh                                       | ceiling; hidden while the debug camera is active                                                                                                                            |
| `TRIGGER_<id>`                                | box                                        | zone test (`TRIGGER_exit`); hidden                                                                                                                                          |
| `DOOR_<id>`                                   | mesh, origin on the hinge                  | rotates around the vertical axis; `lockedBy: "<keyId>"` if locked; unlocked doors are exported open; has a `COL_door_<id>` child that swings with it                        |
| `KEY_<keyId>`                                 | mesh                                       | grabbable, unlocks the door whose `lockedBy` matches                                                                                                                        |
| `SPAWN_wakeup`, `SPAWN_player`, `SPAWN_nanny` | empty                                      | wake-up pose in bed, then where the player takes control (next to the bed, outside its collider), nanny start; facing = Blender +Y (three.js −Z)                            |
| `WP_<area>_<n>`                               | empty on the floor                         | nanny graph node                                                                                                                                                            |
| `AUDIO_<id>`                                  | empty                                      | 3D sound: `sound` (a name from `sounds.ts`), `volume` (0–1, default 1); loops, or with `intervalMin` / `intervalMax` (s) plays once then again after a random pause (phone) |
| `LIGHT_<id>`                                  | empty                                      | the code creates the light from `type`, `color`, `intensity`, `distance`, `flicker`, `castShadow`; tunable in debug                                                         |

- Hidden helpers (`COL_`, `FLOOR_`, `TRIGGER_`) use a magenta material, so a helper the code forgot to hide is obvious.
- Collisions are 2D: the XY footprint of `COL_` boxes, only those whose height range overlaps the character's (ground floor and cellar never collide with each other).
- Waypoint links are computed at load: two `WP_` are linked if a segment as thick as the nanny crosses no `COL_`. A link crossing a `DOOR_` that has `lockedBy` stays disabled while that door is locked. Place waypoints on the axis of doors and passages.
- Sizes: doll eye height ≈ 1.1 m, nanny 1.9 m, doors 0.9 m, corridors ≥ 1.2 m.

### Player and collisions

- `Collisions` (created by `World` from `House`) turns every `COL_` box into a 2D oriented footprint with a height range, once. `COL_door_*` footprints are recomputed every frame from their world matrix so they follow the doors. `resolve(position, radius, minY, maxY)` pushes a circle out of the overlapping footprints (a few passes, which gives wall sliding). `getFloorHeight(x, z, fromY)` casts a ray down on the `FLOOR_` meshes (0.4 m step up).
- `Player` owns the P1 body: `position` (feet), `yaw`, `pitch`, `heldItem`, `enabled`. It drives `camera.instance` (eye height, yaw, pitch). Speeds, radius, reach and pitch limit are in `settings`, tunable in the "Player" debug folder. A `move` shorter than `sneakThreshold` (half-tilted stick) sneaks: `sneakSpeed`, and footsteps at `sneakLoudness` (`player.stepLoudness`, read by the nanny and the step sound).
- `enabled = false` stops reading input and leaves the camera alone, for scripted sequences. `setPose(position, yaw)` places it; `reset()` puts it back on `SPAWN_player`, empties the hand and shows the keys again.
- Grab (`KEY_*`) and use pick the closest target in reach and inside a cone around the gaze. Grabbing hides the key and sets `heldItem` to its id (`KEY_cellar` → `cellar`, comparable to `lockedBy`). Use targets are registered with `registerUsable({ id, aimPoint })`; the player only emits `used`, the target decides and calls `consumeHeldItem()` if the key was spent.
- Events: `footstep` (feet position, every `stepLength` metres actually walked; the vector is reused, copy it), `grabbed { id }`, `used { targetId, itemId }`.
- `Collisions` also tests thick segments (`isSegmentClear`, `segmentCrosses`), used by the nanny for graph links and line of sight.

### Input layer

- Gameplay code only reads `experience.input.state`, never devices:
  - `move: { x, y }` from -1 to 1 (walk: `x` strafes, positive = right; `y` moves, positive = forward).
  - `look: { x, y }` from -1 to 1 (turn rate: positive `x` = turn right, positive `y` = look up).
  - `grab`, `use`: `{ pressed, justPressed }`. `justPressed` is true for one frame only.
  - `ears`, `mouth`, `eyes`: analog, from 0 to 1. Thresholds belong to gameplay, not to the input layer.
- `InputManager` (owned by `Experience`, updated first every frame) updates every `InputSource`, then merges their `raw` values: buttons are OR-ed, senses take the max, `move` and `look` each come from the source with the largest vector. It computes `justPressed` itself, so sources only report what is held.
- A source implements `InputSource` (`raw`, `update()`, `destroy()`) and writes into its preallocated `raw` object. Adding a device means adding a source to `InputManager`, without touching gameplay.
- `KeyboardSource` (dev) uses `KeyboardEvent.code` (physical keys, so AZERTY and QWERTY behave the same). Bindings: move = ZQSD on AZERTY (WASD on QWERTY), look = arrows, grab = E, use = F, ears / mouth / eyes = top-row 1 / 2 / 3 (on or off for now), Shift held = sneak (scales `move` to 0.5). `H` is taken by the debug panel. Held keys are cleared on window `blur`.
- Debug: an "Input" folder in the Tweakpane panel shows the live state.

### Arcade cabinet (Axis), partly integrated

The cabinet is handled later; the game is developed with the keyboard first. Reference for when we integrate it:

- **Axis Hub**: https://axis-hub.netlify.app/ (one account per group: upload the game and link it to our alternative controller). Docs: https://axis-hub.netlify.app/documentation (same as the `axis-api` README). Registered alternative controllers: https://axis-hub.netlify.app/controllers.
- **Repos** (https://github.com/gobelins-axis): `axis-api` (the JS API, installed with `npm i github:gobelins-axis/axis-api`, no TypeScript types: we will need a small `.d.ts`), `axis-launcher-electron` (runs the cabinet launcher locally; its README says it needs secret env files from the Axis team), `arduino` (sketches, see `scripts/AlternativeController`).
- **Hardware**: 2 groups, each with 1 joystick and 5 buttons (`a`, `x`, `i`, `s`, `w`), plus a Home button. Joystick `x`/`y` from -1 to 1 (`y = 1` is up), 0.2 deadzone already applied. P1 uses both joysticks (1 = move, 2 = look). The LEDs of the group 1 buttons are broken.
- **API**: singleton `Axis`, same code on the cabinet and on a computer. Buttons: `keydown`/`keyup` events (`e.key`, `e.id`). Joysticks: `joystick:move` events or polling `Axis.joystick1.position`.
- **Emulation on a computer**: `Axis.registerKeys` maps keyboard keys to buttons (matched on `KeyboardEvent.key`). The joystick can only be emulated with a gamepad (`Axis.createGamepadEmulator(index)`, whose `update()` must run every frame). Don't register the same keys in both `KeyboardSource` and `registerKeys`, or one key press triggers an action twice.
- **Arduino (P2 senses)**: an "alternative controller" read through the launcher, not directly. The board talks over serial (115200 baud), answers the launcher's `type:ping` with `type:ready__controller:<name>`, then sends lines like `type:alternative__key:ears__value:512`. The game reads them with `Axis.getAlternativeController("<name>")` → `message` event; `data` values are **strings** (parse and normalize to 0–1 ourselves). On a computer, emulate with `controller.messageHandler({ ... })`. The message format (keys, value range, send on change) must be agreed with whoever writes the sketch.
- **Sources**: `AxisSource` (joystick 1 = move, joystick 2 = look; P1's buttons are group 2, the right-hand side: A = grab, X = use; group 1 A/X/I = ears/mouth/eyes as a stand-in for the Arduino). P2's Arduino (`controleur-visage`, fields `oreilleDroite`, `oreilleGauche` 0/1, `bouche` mm, `yeux` 0–1023) is read by `AxisControllerSource` on the cabinet (through the launcher) and by `SerialSource` on a computer (Web Serial, "connect Arduino" in the debug panel). Both feed a `FaceController`: both ears must be pressed, the mouth ramps from `mouthRestMm` to `mouthCoveredMm`, the eyes compare the light to an ambient level learnt on the fly (covered under `eyesCoveredRatio` of it), so no per-room calibration.
- **Required by the cabinet**: keyboard / mouse / gamepad emulation (to debug without the cabinet), and pause on Home. `sleep` / `awake` events also exist (cabinet only).
- **Exit overlay (integrated)**: `axis-api` is a dependency (pinned commit, types in `src/types/axis-api.d.ts`, import it as `import { Axis } from "axis-api"`: the default import gives the module object under Vite). Home (`Escape` on a computer) shows the API's own overlay: A confirms (or Home again), X cancels. `Game` listens to `exit:attempted` / `exit:canceled`: while the overlay is open it pauses the game (`playing` → `paused`, which pauses audio), freezes gsap (`gsap.globalTimeline`, so wake-up/death sequences and door tweens hold too) and skips `Game.update()`. `exit:completed` needs nothing: the launcher closes the game (on a computer the game just stays paused). Computer emulation: `Enter` = A, `Backspace` = X (group 2, P1's side), registered with `Axis.registerKeys` in `Game`.
- **Optional**: leaderboard (`Axis.createLeaderboard({ id })`, the id comes from the hub upload; localStorage on a computer) and LEDs (button LEDs and two 51-LED side strips, `Axis.ledManager`).

### Audio

- three.js audio (Web Audio), no extra dependency. `AudioManager` (`experience.audio`, engine) owns the `AudioListener` (child of `camera.instance`) and the buses: `ambience`, `sfx`, `nanny`, `scream`, `ui`, each a gain + lowpass into the listener.
- **Adding a sound**: drop the file in `public/sounds/<category>/` and add an entry to [src/Audio/sounds.ts](src/Audio/sounds.ts) (`{ name, files, bus, volume, loop?, refDistance?, rolloff?, maxDistance?, pitchVariation? }`, the array stays `as const` so names are typed). Several `files` = variants picked at random. Replacing a placeholder = overwriting the file with the same name, no code. `.ogg`, mono for 3D sounds. `Resources` loads them with the rest; a missing file only warns. Placeholders are generated by `bash tools/audio/make_placeholders.sh` (ffmpeg).
- **API**: `audio.play(name, volume?)` (non-spatial one-shot), `audio.playAt(name, position, volume?)` (3D one-shot at a fixed point), `audio.createLoop(name, parent?)` → `SoundLoop` (`setLevel(level, fade)`, `setRate(rate)`; started once, then only faded), `setBusLevel(bus, level, fade)`, `setBusMuffle(bus, frequency | null)`, `pause()` / `resume()`. A `SoundEmitter(object)` is a small pool of 3D voices attached to a moving object (`play(name)`). 3D sounds fade with `refDistance` / `rolloff` (inverse model, never fully silent) or, when the definition sets `maxDistance`, linearly down to silence at `maxDistance` (radio, fireplace).
- **Unlock**: the context starts on the first keydown / pointerdown / touchstart; nothing plays before, loops start then.
- **Output**: the cabinet's speakers, heard by both players. Panning is `equalpower` (HRTF only helps with headphones, switchable in debug); speakers can't render front/back, so `SoundEmitter` dulls sounds behind the listener (`rearMuffle`).
- **GameAudio** (created by `World`, updated after the senses) wires events to sounds: player `footstep` / `grabbed`, ears `cue` / `screamStart` / `tinnitus`, mouth `gasp` and `breathing` level, eyes `screamer` / `madness`, door events (3D at the door), game `phase` / `death`. Title and victory share a global ambience; in game the house loop crossfades with the cellar loop under `cellarBelow`, `AUDIO_` loops play in game. Tinnitus (permanent for the run): the ringing loop (on the `ui` bus, never muffled, not even by covered ears) fades in over `tinnitusFadeIn` (no onset sound) and rings until the run ends; `nanny` bus muted, every other world bus (`ambience`, `sfx`, `scream`, which also carries the cue) muffled at `tinnitusMuffle` (250 Hz: footsteps live below 500 Hz) and lowered to `tinnitusVolume` while the run lasts; `reset()` clears it. On `dying` every loop (ambience, `AUDIO_` markers, body, song, crying, tinnitus) and the nanny voice fade out over `deathSilenceFade` so only the death sound is heard; the wake-up brings the ambience back (no wake-up sound). The heartbeat follows the nanny's distance (`senses.nannyNear` while there is no nanny). `anxiousThoughts` plays on its own voice (`audio.createVoice()`) on each screamer. Not haunted (screamer seen with covered eyes): it is cut (`audio.stopVoice()`, 30 ms fade against clicks) when `SensesOverlay` emits `screamerEnd`, or faded over `thoughtsCoverFade` (0.5 s) when the eyes get covered. Haunted: it loops, its volume rising from `thoughtsStartVolume` (5 %) to full along `eyes.haunt`^`thoughtsCurve` (2.5: quiet at first, swelling towards the penalty); when the haunt ends (eyes covered or time up) it fades out over `thoughtsCoverFade` (`updateThoughts()`). Also cut on death, title, victory and reset. `Ears.cueDuration` and `screamDuration` are set by `GameAudio` from the length of `screamCue` and `nannyScream` (`audio.getDuration()`, longest variant): the scream starts when the cue ends and the tinnitus window lasts as long as the scream; the `ambience`, `sfx` and `nanny` buses fade out (`screamAmbienceFade`) from the cue to the end of the scream and fade back in after it (the cue and the scream are on `scream`, the ringing on `ui`), intermittent `AUDIO_` sounds wait; they are read-only in debug, change the files to change the timing. Being uncovered at any moment of the scream triggers the tinnitus at once; covered ears muffle every bus (`earsCoverMuffle`) live, cleared when the run stops (death, title, victory).
- **Nanny**: `Nanny.voice` is a `SoundEmitter` on her body; she plays `nannyStep` on it at each step, and `World` registers her with `gameAudio.setNanny(nanny)`, so the scream plays from her body (on its own one-voice `SoundEmitter`, so her footsteps can't cut it) and the heartbeat follows her distance. `reset()` stops her voice. `nannyApproach` (own voice, looped) starts when `senses.nannyNear` turns true (inside `killRadius`, the red ring) and fades out over `approachFadeOut` when it turns false; also on the `nanny` bus.
- Debug folder "Audio": context state, master volume, panning, rear muffle, bus mix, a button per sound, and a "Game audio" subfolder.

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
