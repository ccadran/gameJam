# AGENTS.md

Instructions for any coding agent on this repo (Codex, Gemini/Antigravity, Claude...).

1. Read [CLAUDE.md](CLAUDE.md) first. It is the single source of truth for the game design, architecture, conventions, performance rules and **agent rules (section 5)**. Everything in it applies to you; ignore only the parts that name Claude-specific tools.
2. Then read [docs/context.md](docs/context.md) (status, decisions, rejected ideas, task workflow) and [docs/notes.md](docs/notes.md) (tuned values, cabinet and asset details, tools).
3. If you were given a task brief (`docs/tasks/<name>.md`), it defines your scope. Do only what it says, stop at its "Done when", and report back with the summary it asks for.

Key rules, repeated because they matter most:

- Discussion mode by default. Do not edit files or run state-changing commands unless explicitly asked.
- Announce the plan, wait for the go, then do exactly that. No refactors, no extra fixes, no new dependencies, no game design changes without asking.
- Find the root cause before fixing a bug. No trial-and-error fixes.
- No allocation in `update()`. Performance comes first (arcade cabinet).
- Code, identifiers and commits in English. The user writes in French: answer in French.
- One branch per change (`feat/…`, `fix/…`, `chore/…`), PR into `dev`. Never push to `dev` or `main`. Run `pnpm format` and `pnpm build` before committing.
