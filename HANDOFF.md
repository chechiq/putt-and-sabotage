# HANDOFF

Process: `START_PROMPT.md`. Game: `SPEC.md`. Read both, then this file.

## State: WAVE 2 started, paused at the user's request

Gate 1: the user ordered wave 2 without naming slider values, so `BALL` and `SHOT` keep the numbers from the spec.

- Contracts for wave 2 are on `main` (`a19c8d9`): `CourseModel`, `setPodium`, `createBallIcon`, `UIIcons`, `GhostView.portalRole`.
- Agents C, D, E were stopped before writing any file: `feat/assets`, `feat/render`, `feat/ui` hold no commits. E has a full `src/ui/` draft in its context only: resume that agent if the session is still alive, otherwise it is lost.
- C's plan: one vertex-coloured material with per-vertex roughness and glow, so a trap is 1-3 draw calls. D asks for the units of `pan` and `impact.strength`: settle them before the restart.
- `src/core/GameEngine.ts` is the new headless match engine (rules + physics). It typechecks, but nothing uses it yet and it has no tests.
- The sandbox moved to `src/debug/` (`sandbox.ts`, `SandboxEngine.ts`). `src/main.ts` still starts it. Plan: keep it in dev behind `?sandbox`.

Waves 0 and 1 are done and merged into `main`:

- `src/types.ts`, `src/constants.ts`, `src/core/shared.ts`: contracts, numbers, RNG and grid helpers (lead).
- `src/physics/`, `src/traps/`, `src/core/CourseDefinitions.ts`: agent A. 61 tests.
- `src/core/{GameStateMachine,Scoring,PartyBox,BuildGrid}.ts`: agent B. 31 tests.
- `npm run dev` opens the sandbox. In dev mode `window.game = { engine, physics, view }`.

Checked in the browser: no console errors, 3 courses, all 12 placeable objects, goals, ball-to-ball hits, a shot and a hop by real input, dragging over the panel does not shoot.
Not checked: rules together with real physics and courses (the sandbox does not use `GameStateMachine`), the production build in a browser.

## Measured

- Roll, vertical deviation at 2 / 6 / 12 m/s: 0.0004 / 0.0023 / 0.0062 m.
- Restitution: ball 0.829, wall 0.51, cup floor 0.080.
- 10 m/s stops in 3.2 s; 14 m/s covers 14.3 m. From 1 m the ball needs about 2 m/s to reach the cup.

## Open points

- Aim preview misses the stop by up to 0.56 m on a long bank shot; portal, fan and black hole prediction is untested. 100 calls take about 45 ms, so bots must spread the search.
- Ramp: 8 m/s barely clears it, 12 m/s peaks at 1.5 m.
- The bundle is about 5 MB (1.8 MB gzip), Vite warns about chunk size.

## Notes for the next waves

- `addBall` and `raycastAimPreview` take the ball centre, not the surface point.
- `pairUid` is an id shared by both portal halves.
- The cup floor is not in `surfaceMeshes`: draw it at `cup.y - 0.48`. Walls stand 0.25 m outside `bounds`.
- Call `setCupDistances` during TIEBREAKER, otherwise the machine waits for it on timeout.
- Kill tallies and rolling-ball tracking are private in `GameStateMachine`: only the host can run the rules.
- Hot-seat: a ball rolling for 12 s stops blocking the turn. A ball motionless for 1 s sleeps even on ice, slopes or in wind.
- A hidden browser pane throttles `requestAnimationFrame`: do not judge speed there.

## Branches and worktrees (kept, the user decides)

- `feat/physics`, merged: `.claude/worktrees/agent-af078ea68ec5f6f54`
- `feat/rules`, merged: `.claude/worktrees/agent-a982729761583f3d9`
- `feat/assets` (C), empty: the worktree was removed automatically because nothing had changed
- `feat/render` (D), empty: the worktree was removed automatically because nothing had changed
- `feat/ui` (E), empty: the worktree was removed automatically because nothing had changed

## Next step

1. Start C, D, E again in new worktrees on the existing empty branches, first `git merge --ff-only main` (models and effort from `START_PROMPT.md`), then merge with `--no-ff`.
2. Lead: a hot-seat match test on `GameEngine` with real physics, then the client (input, camera, UI, settings in `localStorage`) and the new `main.ts`.
3. Solo and online stay switched off in the lobby until wave 3. Then GATE 2.
