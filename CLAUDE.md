# CLAUDE.md

Read this at the start of every session. Section 5 overrides default agent behavior.

## 1. Project

3D co-op first-person horror game built with three.js. It runs on an arcade cabinet with a single screen.

**Premise.** The player is a child-sized doll trapped at night in a house. A blind 1m90 nanny-monster guards it. Solve puzzles (key → door, padlock later) to unlock the exit and escape.
**Death.** Die & retry, no checkpoints. Death fully resets the game: the doll wakes up in bed and the bedroom door closes.

**Player 1: body**

- First-person, tank controls on the joystick, constant speed, fixed forward gaze.
- Grab/drop button. The arm animation is visible, and the held object is attached to the hand bone in code.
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
  - `src/Game/`: gameplay (Game, World/: World, Environment, Lights).
  - `src/Utils/`: engine utilities (Sizes, Time, Resources, Debug, EventEmitter).
  - Planned, create when needed: `src/Input/` (actions + device sources), `src/Game/Player/`, `src/Game/Nanny/`, `src/Game/Senses/`, `src/Game/Interactables/`, `src/Audio/`.
- **Events.** `EventEmitter<Events>` is typed: `class Foo extends EventEmitter<{ caught: { by: string }; ready: void }>`. `on()` returns an unsubscribe function, store it and call it in `destroy()`. Events in use: `Sizes` → `resize`, `Time` → `tick`, `Resources` → `ready`.
- **Time.** `time.delta` and `time.elapsed` are in **seconds**. `delta` is clamped to 0.1 s so a long frame can't make objects tunnel through walls.
- **Assets.** Declare them in [src/sources.ts](src/sources.ts) (`{ name, type: "gltfModel" | "texture" | "cubeTexture", path }`), keeping the array `as const`: names become typed. Read them with `resources.getGLTF(name)`, `getTexture(name)`, `getCubeTexture(name)`; a wrong name is a type error, a missing item throws. Classes created by `World` can assume resources are loaded.
- **Debug.** Only active with `#debug` in the URL (`experience.debug.active`); otherwise no Tweakpane is created, so the default view is what the cabinet shows. Guard debug UI with `debug.ui?.`. `H` toggles the panel. The "debug camera" checkbox switches to a separate orbit camera (`camera.debugInstance`); the game camera (`camera.instance`) is never moved by it. The renderer always draws `camera.active`.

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
