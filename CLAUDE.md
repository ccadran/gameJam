# CLAUDE.md

Read this at the start of every session. Section 4 overrides default agent behavior.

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
- GLB models compressed with Draco, animations made in Blender.
- No physics engine: simple player/wall collisions only.

### Boilerplate conventions (as they are in the repo)

- **Singleton `Experience`** ([src/Experience/Experience.ts](src/Experience/Experience.ts)). `main.ts` creates it with the canvas. Any other class calls `new Experience()` in its constructor to get the same instance, then caches what it needs (`scene`, `sizes`, `time`, `resources`, `camera`...) as fields.
- **Persistent engine vs. resettable run.** `Experience` (renderer, camera, loaded resources, debug) lives for the whole session. Everything that belongs to one attempt (house content, nanny, items, senses state, player) lives under `Game` ([src/Game/Game.ts](src/Game/Game.ts)). `Game` waits once for `resources` → `ready`, then creates `World`. `game.reset()` destroys the `World` and creates a new one, which is how death resets the run.
- **`destroy()` is mandatory for run-scoped classes.** It must undo everything the constructor did: remove objects from the scene, dispose the geometries, materials and textures the class created (not the shared ones from `resources`), and remove event listeners. A parent's `destroy()` calls its children's.
- **Update order.** It is defined in one place, `Experience.update()`: `game` → `camera` → `renderer`. Inside `Game`, children are updated by their parent's `update()`. Intended order inside a run: input → player → nanny → senses → audio.
- **Resize.** `Experience` handles `sizes` → `resize()` and passes it on to `camera` and `renderer`.
- **Class style.** One default-exported class per file, file name = class name, in PascalCase. Setup goes in `setX()`/`initX()` methods called from the constructor. `public instance` holds the wrapped three.js object (`Camera.instance`, `Renderer.instance`).
- **Folders.**
  - `src/Experience/`: persistent engine (Experience, Camera, Renderer).
  - `src/Game/`: run-scoped gameplay (Game, World/: World, Environment, Lights).
  - `src/Utils/`: engine utilities (Sizes, Time, Resources, Debug, EventEmitter).
  - Planned, create when needed: `src/Input/` (actions + device sources), `src/Game/Player/`, `src/Game/Nanny/`, `src/Game/Senses/`, `src/Game/Interactables/`, `src/Audio/`.
- **Events.** Utilities extend `EventEmitter` (`on`/`off`/`trigger`, namespaces via `event.namespace`). Events in use: `Sizes` → `resize`, `Time` → `tick`, `Resources` → `ready`.
- **Time.** `time.delta` and `time.elapsed` are in **seconds**. `delta` is clamped to 0.1 s so a long frame can't make objects tunnel through walls.
- **Assets.** Declare them in [src/sources.ts](src/sources.ts) (`{ name, type: "gltfModel" | "texture" | "cubeTexture", path }`). Read them with `resources.getItem(name)`. Classes created by `World` can assume resources are loaded.
- **Debug.** A Tweakpane panel (`experience.debug.ui`), toggled with `H`.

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
  - Never push directly to `dev` or `main`.

## 4. Agent rules (override default behavior)

- **No unrequested initiative.** Never modify, add or refactor code unless explicitly asked or validated. When asked for a plan or analysis, deliver it, stop, and wait for an explicit go-ahead.
- **Discussion mode by default.** If a message is a question or reflection without an explicit order (modify, apply, write…), answer in text only. No file edits, no commands that change state.
- **No assumptions, no hallucinations.** If unsure about architecture, code or impact, say so and ask. Announce what you will do, then do only that.
- **Debugging.** Find the root cause first. If you can't, say so explicitly and propose investigation leads. No blind or trial-and-error fixes.
- **Strict scope.** Report improvement opportunities (dead code, typos, optimizations) instead of folding them into the current change.
- **Never add a dependency or change game design without asking.**

## 5. Team

Clario, Gautier, Alan. Deadline ~22/12/2026.
