# Pit Wall: instructions for coding agents

Pit Wall is an F1 head-of-strategy game. Real races from 2023 to 2026, replayed lap by lap from
OpenF1 timing data; you make the calls (box, compound, pace, team orders) and are graded against
what really happened. It is a React 19 + Vite PWA that works offline, with a deterministic
TypeScript race engine. `SPEC.md` is the original spec; `README.md` explains the engine, data
pipeline, regulations and calibration in detail. Read both before large changes.

This folder is one project in a repository that holds unrelated projects. Work only inside
`pit-wall/`.

## Setup and commands

Node 22 or later. Run everything from `pit-wall/`.

| Task | Command |
| --- | --- |
| Install | `npm ci` |
| Dev server | `npm run dev` |
| Type check and production build | `npm run build` (runs `tsc --noEmit`, then `vite build`) |
| Unit, engine and data tests | `npm test` (vitest, about 310 tests, a few minutes) |
| One test file | `npx vitest run tests/loop.test.ts` |
| Calibration report (rewrites `public/data/index.json`) | `npm run calibrate` |
| Regenerate drills and star targets (about 3 min) | `npm run drills` |
| Reprocess race bundles from raw data | `npx tsx scripts/process.ts` (needs `data/raw/`, which is not in git) |
| Browser smoke test | `npm run build`, then `npx vite preview --port 4173`, then `node tests/e2e/smoke.cjs` |

The smoke test needs Playwright and Chromium (`npm i -D playwright && npx playwright install chromium`
if they are not already installed). It writes screenshots to `shots/` (gitignored) and exits 1
on any page error or failed step. Look at the screenshots for any UI change: phone (iPhone 14)
and desktop (1440x900).

Do not run `scripts/fetch-openf1.mjs` unless the task is about data: it downloads every race
from the OpenF1 API (rate limited, slow) and is not needed for UI work. The processed bundles in
`public/data/` are committed.

## Layout

| Path | What |
| --- | --- |
| `src/engine/` | Deterministic race engine: `race.ts` (lap loop, pit stops, SC/VSC/red flags, finish), `model.ts` (lap-time and tyre model), `ai.ts` (AI strategists), `strategy.ts` (strategy panel projections), `regs.ts` (season rules and what-if rules), `drills.ts` and `drillsearch.ts` (drill finding, scoring, star targets), `quali.ts`, `rng.ts` (keyed hash RNG) |
| `src/app/` | React app: `App.tsx` (screens and flow), `game.ts` (session, grading), `career.ts` (stars, unlocks, daily drill), `store.ts` (IndexedDB saves, drill bests), `data.ts` (fetching bundles), `styles.css` (all styling) |
| `src/app/components/` | `Career.tsx` (Home, Career, drill brief and outcome), `Screens.tsx` (race picker, quali, results), `PitWall.tsx` (live race screen, shot clock, layout), `Tower.tsx` (timing tower), `CarPanel.tsx`, `Decision.tsx`, `Charts.tsx`, `Radio.tsx`, `bits.tsx` (small shared pieces) |
| `src/app/three/car.ts` | Rough draft of a procedural 3D car (three.js): scaffolding only, far below the quality bar in `docs/ui-redesign.md` task 2. Not wired into the UI. |
| `src/data/types.ts` | Shared types (race bundle, drills, index) |
| `scripts/` | Data pipeline (`fetch-openf1.mjs`, `process.ts`), `calibrate.ts`, `drills.ts`, `vite-offline.ts` (writes the service worker precache list at build time) |
| `public/data/` | Committed race bundles (`races/*.json`, 93 races), `index.json`, `drills.json` |
| `tests/` | `engine.test.ts`, `data.test.ts`, `calibration.test.ts`, `loop.test.ts`, `e2e/smoke.cjs` |
| `docs/` | Task specs for agents, starting with `ui-redesign.md` |

## Rules that must hold

1. **The engine is deterministic.** Same bundle + seed + commands gives the same race. Saves are
   stored as seed + command list and replayed, so engine changes can break old saves. Never use
   `Math.random()` or wall-clock time in `src/engine/`; use `rng.ts`.
2. **Calibration stays exact.** With no player input, every one of the 93 races must replay to
   the exact real classification (`npm test` checks it, and `npm run calibrate` prints it).
   UI work should not touch `src/engine/` at all; if it must, run the full test suite.
3. **`npm run build` and `npm test` pass before every commit**, and the smoke test passes for any
   change under `src/app/`.
4. **Offline first.** The app must keep working with the network off after the first load. Bundle
   assets (fonts, models, textures) with the app; never load them from a CDN or a font service at
   runtime. New assets under `public/` must be picked up by `scripts/vite-offline.ts`.
5. **Phone first, desktop too.** Every screen must work at 390x844 with touch, and use the space at
   1440x900. Tap targets at least 40 px. Keyboard shortcuts (listed in the in-game help) must keep
   working on desktop.
6. **No real F1 branding.** This is an unofficial fan project. Do not use the F1 logo, team logos,
   sponsor logos, F1's proprietary fonts, or 3D models or liveries copied from real cars. Team
   colours (already in the data) and driver codes and numbers are fine. 3D cars are original,
   generic designs painted in the team colour.
7. **No F1 TV data in this repository.** The repository is public. Data downloaded with someone's
   F1 TV login (the `livetiming.formula1.com` archive) must never be committed; it may only live in
   gitignored folders on a user's machine.
8. **Keep the bundle lean.** Main chunk is about 300 kB (98 kB gzipped). Heavy pieces such as
   three.js must load lazily (dynamic `import()`) and never on the live race screen's critical path.
9. **Respect `prefers-reduced-motion`.** Turn off auto-rotation and non-essential animation.
10. **Don't change data files by hand.** `public/data/` is generated by the scripts; change the
    scripts and regenerate.

## Conventions

- TypeScript strict, functional React components with hooks, plain CSS with custom properties in
  `src/app/styles.css` (no CSS framework). Match the existing formatting (2 spaces, single quotes,
  semicolons, lines up to about 160 characters).
- Keep comments short and about why, not what.
- Write UI text in plain, short English. Say what the player can do, not how the code works.
- Small, focused commits with a clear message. Do not commit `dist/`, `shots/`, `node_modules/` or
  `data/raw/`.

## Current work

The UI redesign is specified in `docs/ui-redesign.md`, split into tasks that can be done one at a
time. Start there.
