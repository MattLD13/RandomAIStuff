# Pit Wall

An offline browser game where you are head of strategy for an F1 team at a real 2026 race
weekend. You make the quali run plans, tyre choices, pit calls, pace targets and team orders.
Every number comes from real OpenF1 data.

Two modes:

- **Full weekend:** run both cars from qualifying to the flag, then get a grade against the
  points your team really scored.
- **Scenario drills:** drop into a real race moment (an SC, a VSC, a red flag, an undercut
  battle) with a few calls to make, and get scored against what really happened. Personal
  bests are kept on the device.

See [SPEC.md](SPEC.md) for the full design.

## Run it

```sh
npm install
npm run dev        # http://localhost:5173
npm test           # unit, data and per-race calibration tests
npm run build      # typecheck + production build in dist/ (with the offline service worker)
npm run preview    # serve dist/
```

The processed race data is committed in `public/data/`, so you do not need to fetch anything
to play. To rebuild it from OpenF1:

```sh
npm run fetch      # raw OpenF1 responses into data/raw/ (cached, resumable, rate limited)
npm run process    # raw data -> public/data/races/<id>.json + public/data/index.json
npm run calibrate  # replay every race and write calibration numbers into the index
```

## Layout

| Path | Contents |
| --- | --- |
| `scripts/fetch-openf1.mjs` | Pulls every finished 2026 race and its qualifying from OpenF1 |
| `scripts/process.ts` | Cleans the data and writes one bundle per race (see below) |
| `scripts/calibrate.ts` | Prints sim vs real results for every race |
| `scripts/vite-offline.ts` | Vite plugin that writes `sw.js`, precaching the app and all race data |
| `src/data/` | Shared types for the bundles |
| `src/engine/` | Pure, seeded simulation: tyre model and fit, race, AI strategists, quali, strategy projections, rules, drills |
| `src/app/` | React UI, IndexedDB saves, PWA wiring |
| `public/data/` | The 23 processed race bundles (about 1 MB) |
| `tests/` | Engine unit tests, data checks, and a calibration test for every race |

## How the sim works

- **Residual-anchored laps.** Each lap is a model lap (fuel, tyre wear and cliff, pace mode,
  warm-up, graining) plus that driver's real residual on that lap. A car whose state matches
  reality (same tyres, same age, same kind of lap) reproduces its real lap exactly. Change
  something and the model takes over from there.
- **Agent AI cars.** Every car has a strategist. It follows the real plan while nothing
  changes, and reacts when it does: cheap stops under an SC or VSC, covering an undercut,
  adding a stop for the two-compound rule, boxing at the cliff.
- **Interactions.** Dirty air, tow, overtake thresholds per track, Vegas yo-yo, SC/VSC queues
  (lapped cars are waved past after a few SC laps), red flags, double stacks, team orders.
- **Keyed randomness.** Every random draw is keyed by seed, car and lap, so one change does not
  reshuffle the luck of every other car. A save is the seed plus your command log, replayed.

## Data fixes in processing

- Missing `lap_duration` values (lap 1, pit laps, gaps in the feed) are filled from lap start
  times and checked against the official race time.
- Stint and pit laps are aligned to the pit-out flags; penalties are detected from the official
  classification gaps.
- Driver codes and names come from OpenF1 (for example #51 is CAM, Haas).
- SC/VSC/red flag laps come from race control messages.
- Track settings that the data cannot give (overtake difficulty, tow, Vegas warm-up and
  graining, the Lusail 27-lap tyre limit) are in `src/engine/tracks.ts`.

## Calibration

With no player changes, every race replays to the exact real classification (23 of 23),
with a median gap error of 0.02 to 0.3 s. With residuals switched off (pure model), the
position error is 0.2 to 2.4 places per car. `npm test` fails if either gets worse.

## Known limits

- Wet and mixed races (Sao Paulo, for example) use a rough wetness penalty; the pure model is
  weakest there.
- Shanghai's fitted pit loss (about 31 s) is high, because most of its stops came near
  neutralised laps.
- The strategy panel assumes no more safety cars and no traffic. It knows the status of the
  current lap only.
