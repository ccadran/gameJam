# Project notes

Details gathered during development that are not in [CLAUDE.md](../CLAUDE.md). Treat them as working notes: check the code when in doubt.

## Links

- Notion (project brief, team): https://app.notion.com/p/07441f985f9a82b4b1d481e57fecfe78
- Netlify: site `phenomenal-beignet-9efcd0`, a deploy preview per PR. `/nanny.html` = nanny viewer.
- Axis Hub: https://axis-hub.netlify.app (upload = a URL to the hosted game, not files; images 1000×500 and 2560×1440 ≤ 1 MB, 2 LED colours, descriptions 160/900 chars).

## Nanny: tuned values and history

- Values set by Clario (10/12): hearing 3.5 m, kill 1.4 m, step loudness 0.8, sneak 0.375, calm breathing 0.25, investigate speed 0.9 m/s, apnea 8 s, stops 1.2 m from the noise. Sneak: stick < 0.7 or Shift, 0.5 m/s.
- Rejected: an Attack/hunt state, kill only if audible, grace time at the start of listen, death by panic, a screamer staying on screen, a wake-up sound, look acceleration (keep as is).
- Open-door bug (11/12): graph links ignored door leaves. Fix = walk back to the nearest waypoint + she pushes the blocking leaf shut (PR 28).
- Clips (Mixamo): idle = Zombie Idle, walk = Injured Walk, listen = Nervously Look Around, scream = Zombie Scream. Not decided: does she stop to scream, idle → walk transition.
- PR 35 (open): patrol picks a destination room with a memory (room = first word of the WP name; door/corridor/hall/stairs/arch/passage = passages, no pause) + rounded corners (`cornerRadius`). The study has no opening and stays closed.
- Bot balance simulator (Playwright, outside the repo): it can't hide, so human playtests are needed.

## Cabinet (Axis)

- Group 2 (right side) = P1's buttons: A = grab, X = use. Group 1 A/X/I = ears/mouth/eyes stand-in. PC: Enter = A, Backspace = X, Escape = Home.
- Axis buttons send no DOM keydown: audio unlocks on a mouse click.
- P2 Arduino `controleur-visage`: `oreilleDroite`/`oreilleGauche` "1"/"0", `bouche` mm (150 → 50 ramp; a hand stuck on the sensor reads ~2000 = uncovered), `yeux` 0–1023 (covered < 30 % of the learnt ambient light). The sketch is not versioned (on Clario's Mac).
- 14/12: the Arduino was not detected on the cabinet, but works with an up-to-date launcher on Clario's Mac (`HUSH-GAMEJAM/axis-launcher-test`, `env.json` with a fake `FIREBASE_API_KEY`, Node 22). Clario then confirmed it works. If it fails again: check the cabinet launcher date (USB detection since 09/09/2026), CH340 driver, unplug/replug.
- PR 22 = cabinet test build: never merge.

## Assets and Blender

- Art file: `HUSH-GAMEJAM/ASSETS/HUSH.blend` on Clario's Mac (Blender 5.3). Never edited: `prepare_house.py` writes `HUSH_game.blend` + `house.glb`.
- Art team's wall boxes are off by 3 mm–3 cm (`align_walls` fixes it). If they redo walls, align them to the mm.
- Headless Blender in a cloud container: `pip install bpy` works but has no Draco; compress after with `npx @gltf-transform/cli draco`.
- Door = art team's V4 model (`tools/blender/models/door.glb`, modelled at 1 m, scaled ×1.95). A sharper door texture may come from the art team.
- Nanny source GLB: 48k tris (above the 15–30k budget), hands renamed `hand_L`/`hand_R`, no animation inside.
- Doll hands: burlap-wrapped stumps, SVG placeholders in the DOM overlay for now; Clario wants 3D hands later. Not decided: opacity of the weave over covered eyes, shared arm for grabbing.
- Guidelines doc for the art team: https://claude.ai/artifact/QwdNMvaayFT58LvJVc8AU9 (not validated yet).
