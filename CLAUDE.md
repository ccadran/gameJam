# CLAUDE.md

Read this at the start of every session. Section 5 overrides default agent behavior.

## 1. Project

3D co-op first-person horror game built with three.js. It runs on an arcade cabinet with a single screen.

**Premise.** The player is a child-sized doll trapped at night in a house. A blind 1m90 nanny-monster guards it. Solve puzzles (key → door, padlock later) to unlock the exit and escape.
**Death.** Die & retry, no checkpoints. Death fully resets the game. Death and wake-up are short in-engine sequences that keep the FPS camera: a slight camera move on death; on wake-up the doll is in bed and the gaze is turned to the bedroom door, which closes.

**Player 1: body**

- First-person, tank controls on the joystick, constant speed, fixed forward gaze.
- Grab/drop button. The arm animation is visible, and the held object is attached to the hand bone in code.
- Only P1 wears a headset.

**Player 2: senses.** A custom Arduino controller with 3 analog sensors. No sound for P2.

- **Ears (pressure).** The nanny screams at random intervals, announced by a short cue. If the ears are not covered, the player gets permanent tinnitus and can no longer hear the nanny's spatialized footsteps.
- **Mouth (distance).** Breathing gets louder while the nanny is visible. Covering the mouth silences it, up to a max apnea time. Breathing and footsteps (moving always makes noise, for now) attract the nanny, see "Nanny".
- **Eyes (light).** Screamers and afterimages, more and more frequent. No gauge is shown. At the limit the doll screams in madness and the nanny comes to kill. Covering the eyes brings the level back down. While covered, fingers are visible on screen.

**Nanny (designed, not built yet).** Blind, moves along a waypoint graph (see "Level authoring").

- States: **Patrol** (walks to a random neighbouring waypoint) → **Investigate** (noise inside the large hearing radius: goes to it via the graph; a new noise updates the target) → **Listen** (stops and leans to listen for a few seconds) → **Attack** if a noise happens inside the smaller kill radius, otherwise back to Patrol.
- Touching the doll (≈0.5 m) kills in any state.
- Locked doors block her. Once a door is unlocked she can patrol behind it (e.g. the cellar). Reset locks it again.
- Must not look linear: gradual turning, skip waypoints when a farther one is in line of sight, small pauses and offsets.
- Radii, durations and speeds are tuned from the debug panel.

**House.** Ground floor + cellar (no upstairs), at least 6 rooms plus corridors, the bedroom is on the ground floor. Dark, with flickering lights and dynamic shadows.

## 2. Stack & architecture

- three.js 0.187, TypeScript (strict, `noUnusedLocals`/`noUnusedParameters`), Vite, SCSS. Package manager: **pnpm**.
- Runtime deps: `three`, `gsap`, `tweakpane`. Scripts: `pnpm dev`, `pnpm build` (`tsc && vite build`), `pnpm preview`, `pnpm format`.
- GLB models compressed with Draco, animations made in Blender. `Resources` decodes Draco with the decoder served locally from `public/draco/` (works offline on the cabinet). Those files are copied from `node_modules/three/examples/jsm/libs/draco/gltf/`: copy them again when upgrading three.
- No physics engine: simple player/wall collisions only.

### Architecture

- **Singleton `Experience`** ([src/Experience/Experience.ts](src/Experience/Experience.ts)). `main.ts` creates it with the canvas. Any other class calls `new Experience()` in its constructor to get the same instance, then caches what it needs (`scene`, `sizes`, `time`, `resources`, `camera`...) as fields.
- **Engine vs. game.** `Experience` (renderer, camera, loaded resources, debug) is the engine. Gameplay lives under `Game` ([src/Game/Game.ts](src/Game/Game.ts)), which waits once for `resources` → `ready`, then creates `World` once.
- **Lifecycle: `constructor` / `reset()` / `destroy()`.**
  - `constructor`: allocate everything (meshes, materials, lights, listeners) once.
  - `reset()`: put the run state back to its initial values **without allocating or adding/removing scene objects**. Death calls `game.reset()`, which propagates to children. Only classes with run state need one.
  - `destroy()`: full teardown (remove from scene, dispose what the class created, not shared `resources` items; unsubscribe listeners). Not used on death.
- **Update order.** Defined in one place, `Experience.update()`: `game` → `camera` → `renderer`. Inside `Game`, a parent's `update()` calls its children's. Intended order inside a run: input → player → nanny → senses → audio.
- **Resize.** `Experience` handles `sizes` → `resize()` and passes it on to `camera` and `renderer`.
- **Class style.** One default-exported class per file, file name = class name, in PascalCase. Setup goes in `setX()`/`initX()` methods called from the constructor. `public instance` holds the wrapped three.js object (`Camera.instance`, `Renderer.instance`).
- **Folders.**
  - `src/Experience/`: engine (Experience, Camera, Renderer).
  - `src/Game/`: gameplay (Game, World/: World, Environment, Lights, House). `House` adds the level GLB to the scene, hides the helpers and exposes `getMarker(name)`.
  - `src/Utils/`: engine utilities (Sizes, Time, Resources, Debug, EventEmitter).
  - Planned, create when needed: `src/Input/` (actions + device sources), `src/Game/Player/`, `src/Game/Nanny/`, `src/Game/Senses/`, `src/Game/Interactables/`, `src/Audio/`.
- **Events.** `EventEmitter<Events>` is typed: `class Foo extends EventEmitter<{ caught: { by: string }; ready: void }>`. `on()` returns an unsubscribe function, store it and call it in `destroy()`. Events in use: `Sizes` → `resize`, `Time` → `tick`, `Resources` → `ready`.
- **Time.** `time.delta` and `time.elapsed` are in **seconds**. `delta` is clamped to 0.1 s so a long frame can't make objects tunnel through walls.
- **Assets.** Declare them in [src/sources.ts](src/sources.ts) (`{ name, type: "gltfModel" | "texture" | "cubeTexture", path }`), keeping the array `as const`: names become typed. Read them with `resources.getGLTF(name)`, `getTexture(name)`, `getCubeTexture(name)`; a wrong name is a type error, a missing item throws. Classes created by `World` can assume resources are loaded.
- **Debug.** Only active with `#debug` in the URL (`experience.debug.active`); otherwise no Tweakpane is created, so the default view is what the cabinet shows. Guard debug UI with `debug.ui?.`. `H` toggles the panel. The "debug camera" checkbox switches to a separate orbit camera (`camera.debugInstance`); the game camera (`camera.instance`) is never moved by it. The renderer always draws `camera.active`. In `#debug` the debug camera starts framed above the whole level; while it is active, ceilings (`CEILING_`) and fog are hidden (`camera` emits `debugCameraChange`).

### Level authoring (Blender → GLB)

- Test world: [tools/blender/build_test_world.py](tools/blender/build_test_world.py) generates `public/models/test_world.glb` (`testWorld` in `sources.ts`). Never edit the GLB: change the script and run `/Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python tools/blender/build_test_world.py`. Content: bedroom, bathroom, living room, kitchen, entrance (exit), corridor, stairs, cellar. Puzzle: `KEY_cellar` (kitchen) → `DOOR_cellar`, `KEY_exit` (cellar) → `DOOR_exit` → `TRIGGER_exit`.
- Export: 1 unit = 1 m, transforms applied, Z-up in Blender (the exporter converts to Y-up), Draco on, custom properties on (they become `object.userData`).
- Only what the code looks up is named; everything else is decor with free names, merged by material to save draw calls. Code matches **prefixes**, never full names (Blender's `.001` becomes `001` in three.js). Parameters go in custom properties, not in names.

| Prefix                                        | Blender object                             | Meaning                                                                                                                                          |
| --------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `COL_`                                        | box, rotated only around the vertical axis | wall/obstacle; hidden                                                                                                                            |
| `FLOOR_`                                      | mesh                                       | walkable surface, ray cast down for height (stairs = ramp); hidden                                                                               |
| `CEILING_`                                    | mesh                                       | ceiling; hidden while the debug camera is active                                                                                                 |
| `TRIGGER_<id>`                                | box                                        | zone test (`TRIGGER_exit`); hidden                                                                                                               |
| `DOOR_<id>`                                   | mesh, origin on the hinge                  | rotates around the vertical axis; `lockedBy: "<keyId>"` if locked                                                                                |
| `KEY_<keyId>`                                 | mesh                                       | grabbable, unlocks the door whose `lockedBy` matches                                                                                             |
| `SPAWN_wakeup`, `SPAWN_player`, `SPAWN_nanny` | empty                                      | wake-up pose in bed, then where the player takes control (next to the bed, outside its collider), nanny start; facing = Blender +Y (three.js −Z) |
| `WP_<area>_<n>`                               | empty on the floor                         | nanny graph node                                                                                                                                 |
| `LIGHT_<id>`                                  | empty                                      | the code creates the light from `type`, `color`, `intensity`, `distance`, `flicker`, `castShadow`; tunable in debug                              |

- Hidden helpers (`COL_`, `FLOOR_`, `TRIGGER_`) use a magenta material, so a helper the code forgot to hide is obvious.
- Collisions are 2D: the XY footprint of `COL_` boxes, only those whose height range overlaps the character's (ground floor and cellar never collide with each other).
- Waypoint links are computed at load: two `WP_` are linked if a segment as thick as the nanny crosses no `COL_`. A link crossing a `DOOR_` that has `lockedBy` stays disabled while that door is locked. Place waypoints on the axis of doors and passages.
- Sizes: doll eye height ≈ 1.1 m, nanny 1.9 m, doors 0.9 m, corridors ≥ 1.2 m.

### Input layer (to build)

- Gameplay code only reads abstract actions, never devices: `move`, `grab`, `drop`, plus `ears`, `mouth`, `eyes` as analog values from 0 to 1.
- Keyboard mapping for dev. The arcade cabinet API and the Arduino come in later as new input sources, without touching gameplay code.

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
