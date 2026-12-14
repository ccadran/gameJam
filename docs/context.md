# Project context

Complements [CLAUDE.md](../CLAUDE.md) (code reference). This file holds what the code doesn't show: status, decisions, rejected ideas and the task workflow. Keep it short and up to date.

## Team and schedule

- Gobelins game jam, 7 people (art + dev). Devs: Clario (lead, `ccadran`), Gautier (dev + sound), Alan.
- Deadline ~22/12/2026. The game must run on the Axis arcade cabinet.
- Clario writes in French. Code, commits and docs are in English.

## Status (14/12/2026)

Done and merged into `dev`: input layer (keyboard, cabinet joysticks/buttons, P2 Arduino via Web Serial and via the cabinet launcher), player and collisions, doors and key, game loop (title, wake-up, death, victory, reset), senses + DOM overlay, audio engine and mix, nanny AI + animated model, the art team's house (`prepare_house.py`), debug panel (`H`).

Open PRs (check GitHub for the latest):

- #41 nanny patrol follows an ordered circuit, checks nearby rooms after a noise and routes around open door leaves.
- #32 doll vision post-process, #33 haunting after a screamer (Gautier).
- #22 cabinet test build: **never merge**.
- #2 `dev` → `main` release.

Still to do or to decide:

- Calibration in the debug panel (`H`): sensor thresholds, nanny radii and speeds, scream frequency, madness speed, run length. Write the good values down, freeze them in one PR.
- Home button → pause/exit overlay, screen texts (language not decided), final screamer images and sounds from the art/sound team.
- Room/door ids, key, spawns, lights and waypoints in the house are provisional.

## Decisions already taken (do not reopen without asking)

- No physics engine. No checkpoint: death resets the whole run.
- Both players hear the same sound (no headset). No visual feedback for tinnitus; tinnitus is permanent and whistles for the rest of the run.
- Madness kills directly (no "hunt" state, no death by panic, no screamer staying on screen, no sound on wake-up).
- Nanny patrol treats room order as a circuit. Randomness comes from inspection points and short pauses. A blocked leg gets one alternate route attempt before the next room.
- Nanny: no Attack state. Listen kill has no grace time (rejected). "Kill only if audible" rejected. She only screams while patrolling.
- Senses: binary thresholds for now; each sense has a reserve (empties while covered, refills uncovered, forced uncovered until 30 % when empty).
- Wake-up: one eyelid slit (not two eyes), two failed blinks, the bedroom door closes during it.
- Clario wants visual references proposed before visual choices.

## Workflow: task briefs for coding agents

Claude (or Clario) writes a short brief per task in `docs/tasks/<name>.md`, from [docs/tasks/\_template.md](tasks/_template.md). The agent then:

1. Reads `AGENTS.md`, `CLAUDE.md`, this file, `docs/notes.md` and the brief.
2. Reads the files listed in the brief before anything else, then posts a plan and waits for Clario's go.
3. Works on its own branch, stays inside the brief's scope, runs `pnpm format` and `pnpm build`.
4. Reports: files changed, what to test in game, anything left out or uncertain.

Tasks that cross several systems (game loop, death/retry, nanny ↔ senses) stay with Claude or Clario.
