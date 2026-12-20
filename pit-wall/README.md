# Pit Wall

An offline browser game where you are head of strategy for an F1 team at real races from
2023 to 2026: every race OpenF1 has timing for. You make the quali run plans, tyre choices,
pit calls, pace targets and team orders. Every number comes from real OpenF1 data.

## The game loop

The core is the **drill**, about two minutes long, built like an arcade two-minute drill:

1. **Brief.** A real moment (a safety car, a VSC, a red flag, an undercut fight, a late
   gamble), the team you run, and three star targets.
2. **The clock runs.** You get a 6-lap decision window. Each lap runs on a 12-second shot
   clock (3.5 s once your 3 calls are used), and **Next lap** snaps it early. Two
   **timeouts** stop the clock for up to 30 s.
3. **To the flag.** The AI strategist takes your cars to the end at speed.
4. **Result.** Score = points vs real × 10 + places vs real. One star for matching reality,
   two and three for getting most of what was possible. **Run it back** for another try.
   After three stars, or three tries, it shows the best call the search found.

Around it:

- **Career:** start in 2023 and earn 24 stars in a season to open the next.
- **Daily drill:** one drill a day, with the same luck on every try, and a streak.
- **Quick drill:** a random moment from the seasons you have opened.
- **Full weekend:** the long form. Quali, start tyres and every call for both cars, under
  the season's real rules or **what-if rules** (two-stop rule, tyre life cap, free tyres,
  reverse grid, fastest-lap point). Graded against the points your team really scored.

### Star targets

`npm run drills` finds the drills in every race and, for each one, tries the obvious calls:
stay out, or box either car on each compound this lap, next lap or three laps later, and the
best pairs. The best score found sets the targets: one star for no worse than reality, two
for 40% of the possible gain, three for 80%. When reality was already about the best call,
the targets ask you to match it.

## Regulations

`src/engine/regs.ts` holds the rules per season and race, and the engine, the AI strategists
and the strategy panel all read them from there:

| Rule | Where |
| --- | --- |
| Two dry compounds unless wet tyres are used | every race |
| Fastest-lap point for a top-ten finisher | 2019 to 2024 |
| Max laps on a set | Lusail 2023 (18 race laps), 2025 (25), 2026 (27, from the spec) |
| At least two stops | Monaco 2025 |
| DRS / overtake mode | DRS to 2025, overtake mode in 2026 (shown only; passing is set per track) |

Real disqualifications (Spa 2024, Russell underweight) stand whatever your strategy: the car
races, then is excluded.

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
npm run drills     # find every drill and search it for the star targets (a few minutes)
```

`npm run fetch -- --year 2024` fetches one season; raw data goes to `data/raw/<year>/`.

## Layout

| Path | Contents |
| --- | --- |
| `scripts/fetch-openf1.mjs` | Pulls every finished 2026 race and its qualifying from OpenF1 |
| `scripts/process.ts` | Cleans the data and writes one bundle per race (see below) |
| `scripts/calibrate.ts` | Prints sim vs real results for every race |
| `scripts/vite-offline.ts` | Vite plugin that writes `sw.js`, precaching the app and all race data |
| `src/data/` | Shared types for the bundles |
| `scripts/drills.ts` | Finds every drill and searches it for star targets (`public/data/drills.json`) |
| `src/engine/` | Pure, seeded simulation: tyre model and fit, race, AI strategists, quali, strategy projections, regulations, drills and drill search |
| `src/app/` | React UI, career and daily drill, IndexedDB saves, PWA wiring |
| `public/data/` | The processed race bundles, the index and the drills |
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
- Races are processed oldest first. `TRACK_PRIOR=1 npx tsx scripts/process.ts` uses the same
  circuit's measured tyre wear from earlier dry races as the prior, in place of the generic
  one. It is off by default: across all races it made the pure-model finishing order slightly
  worse (26 races worse, 16 better).
- Post-race disqualifications: OpenF1 marks most as DSQ. Austin 2023 (HAM, LEC) has no
  position and a full race distance instead, so such rows are read as DSQ. A DSQ car races,
  then goes to the back with no points.
- Time penalties that race control never announced (Lusail 2023 track limits, for example)
  come from the gap between a car's lap times and its official race time, in 5 s steps.
- Data holes and glitches: Miami 2025 lost laps 2 to 25 for every car (filled from lap
  start times, race start anchored on the official times), Suzuka 2024 has a 3.3 s lap
  after the red flag (time moved back from the neighbouring lap), and some same-compound
  stops are missing from the stint data (an AI car on its real plan is never penalised
  for that).
- Track settings that the data cannot give (overtake difficulty, tow, Vegas warm-up and
  graining, the Lusail 27-lap tyre limit) are in `src/engine/tracks.ts`.

## Calibration

With no player changes, every race replays to the exact real classification (93 of 93,
2023 to 2026), with every gap within 0.5 s of the real one. With residuals switched off (pure
model), the mean position error per car is 1.3 places (0.2 to 5.2 per race):

| Season | Races | Pure-model position error (mean, range) |
| --- | --- | --- |
| 2023 | 22 | 1.40 (0.56 to 3.41) |
| 2024 | 24 | 1.21 (0.25 to 5.20) |
| 2025 | 24 | 1.54 (0.33 to 3.57) |
| 2026 | 23 | 1.15 (0.18 to 2.40) |

`npm test` fails if either gets worse. The pure-model limit is 3.2 places for a dry race,
5 for a race with many filled laps or two red flags, and 6 for a wet race.

## Known limits

- Wet and mixed races (Sao Paulo 2024, Melbourne 2025, Silverstone 2025) use a rough wetness
  penalty; the pure model is weakest there (up to 5.2 places).
- Shanghai's fitted pit loss (about 31 s) is high, because most of its stops came near
  neutralised laps.
- The strategy panel assumes no more safety cars and no traffic. It knows the status of the
  current lap only.
