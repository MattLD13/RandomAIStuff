# Pit Wall: F1 Head-of-Strategy Game (spec)

Personal-use, offline browser app. You are head of strategy for a real team at a real 2026 race weekend. Every number comes from real data.

## Core idea
- Like an NFL "2-minute drill" game, but for F1 strategy.
- Two modes:
  1. Full weekend: quali run plans, start tyres, every pit call, pace targets and team orders for both cars over the full race.
  2. Scenario drills: drop into a real moment (for example Abu Dhabi 2026, lap 38, VSC; Vegas 2026, lap 19, SC) with the real state of the race, make the call, and get scored against what really happened.
- The player is the strategist, not the driver. Drivers radio in, sometimes ignore manage calls, and complain when tyres go.

## Platform
- Single-page web app. Must run fully offline after first load (service worker cache, all race data bundled as JSON). No accounts, no server.
- Mobile-first (iPhone Safari), works on laptop too. Keyboard shortcuts on desktop.
- Save state in IndexedDB so a race can be paused and resumed.

## Data (bundled, from OpenF1, openf1.org)
Per race: laps, stints (compound, start/end lap, tyre age at start), pit stops (pit lane duration), race control messages (SC, VSC, red flags), drivers and teams, session results, qualifying results (Q1/Q2/Q3 times).
Write a fetch script that pulls every 2026 race from OpenF1 (endpoints: sessions, drivers, laps, stints, pit, race_control, session_result) and processes it into one JSON bundle per race. Rate limit: sleep between calls; Mexico City and Sao Paulo failed on the first pull in the prototype.
Known data issues:
- OpenF1 sometimes has null lap_duration on pit laps; fill from the next lap's date_start minus this lap's date_start.
- Some drivers' lap data is broken (Las Vegas 2026: Lawson's cumulative time drifts by 100+ s and puts him in the lead). Add a validation pass: compare each driver's cumulative time at the flag against the official classification and flag or repair drivers that diverge.
- Driver codes: check names, not guesses (CAM is Rafael Camara, Haas #51, in Vegas 2026).

## Simulation model (values from the chat prototype)
- Driver base pace: fuel-corrected, Medium-equivalent pace fitted from each driver's clean real laps (exclude lap 1, SC/VSC laps, in/out laps, laps over 103% of field median).
- Tyres per race: compound offset vs Medium, linear wear per lap, cliff (stint age where wear turns quadratic: extra 0.12*e + 0.03*e^2 seconds for e laps past the cliff). Fit from driver-relative within-stint slopes, blended 50/50 with priors (Soft 0.08, Medium 0.05, Hard 0.03 s/lap; cliffs 22/32/45). Enforce Soft wear > Medium > Hard.
- Fuel: 0.035 s per lap of burn.
- Warm-up: per-track out-lap penalties (Vegas +2.2, +0.9, +0.3 s on stint laps 0 to 2). Graining phases (Vegas Medium ages 3 to 8, Hard 3 to 10).
- Modes: Push (-0.30 s, wear x1.5, cliff x0.85), Normal, Manage (+0.40 s, wear x0.65, cliff x1.25).
- Pit stops: race median pit-lane loss plus 0 to 1 s, 5% chance of a slow stop (+2 to 5 s). Under SC cost x0.45, under VSC x0.60.
- SC: all cars run the field median lap; at the restart the field is bunched (about 0.8 s gaps). VSC: no bunching.
- Traffic: per-track overtake threshold (pace advantage per lap needed to pass): Vegas 0.3, Baku 0.4, Austin 0.7, Abu Dhabi 0.8, Qatar 0.9, Singapore 1.3. Below it you are held up. Dirty air +0.2 s within 1 s at low-tow tracks. Tow: Vegas -0.25 s within 1 s, Baku -0.25.
- Yo-yo: a car you just passed retakes you via the tow with a per-track probability (Vegas 35%).
- Rules: at least two dry compounds (30 s penalty otherwise). Per-race set limits (Qatar 2026: max 27 laps per set, counted across quali and race, incl. SC/VSC laps). Tyre allocation per car with Q3 extra Soft.
- Qualifying: real Q1/Q2/Q3 times as the base. Run plans: Safe (banker), Attack (about -0.15 s, 12% ruined), Tow (about -0.25 s, 20% ruined; team tow from teammate reduces risk but costs the tow car). Real cut lines per session.

## Biggest gap to fix (the main reason for a rebuild)
In the prototype every non-player car replays its real laps, so it cannot react. The rebuild should make every car an agent:
- Each AI car uses its fitted pace, wear and real strategy as its default plan, but reacts: gets held up, uses the tow, pits early under SC, covers undercuts.
- Grid and lap-1 order respond to changed qualifying (for example a knocked-out pole-sitter starts P11 and races through traffic).
- Calibration test: with no player changes, the sim should reproduce each real race's order and gaps within a tolerance. Run this as an automated test for every race.

## Lessons from playtesting (Vegas 2026, Ferrari, Dec 20)
- Rules engine must warn before a stop that leaves a car without two dry compounds (a Soft-to-Soft Safety Car stop was allowed and forced a second, full-price stop later).
- Under SC/VSC, compress gaps for every car, not just the player's, so the tower and pit-window math are right.
- Double stack: model the queue. Trailing car waits max(0, stationary time + ~1 s minus arrival gap); arrival gap under SC is about 60% of the green-flag gap.
- Cold-track Medium starts (Vegas) should be punishing: warm-up penalty plus graining laps 3 to 8, which dropped a P5 starter to P10 in 9 laps.
- Show a live projection of each car's stint vs cliff for the chosen mode, so "push" past the cliff (1:40 to 1:41 laps vs 1:37.6 on fresh tyres) is visible before the call.
- Team tow in quali worked: tow car sacrifices about 0.4 s; receiving car gains about 0.25 s.

## Strategist UI
- Pit wall screen: timing tower (gap, interval, tyre and age, stops), both cars' panels, lap chart, deg chart.
- Decision panel at any time: rejoin position and gaps if boxing now on each compound; projected race time for stay out, 1-stop and 2-stop options with best lap windows; undercut and overcut deltas vs nearest rivals; laps to cliff per mode; sets remaining.
- Calls: Box (compound), pace mode, target lap delta, team orders (swap, hold position), double stack.
- Radio feed with driver messages and rival intel (who just pitted, their tyres).
- Results: positions and points vs real, both cars' strategies vs real, a strategy grade.

## Scenario drills (2-minute drill mode)
- Seeded from real race moments with high strategic value: SC/VSC windows, undercut battles, last-stint tyre gambles.
- Fixed state at the moment, 1 to 3 decisions, sim to the flag, score = positions and points gained vs real.
- Leaderboard of personal best per drill (local only).

## Build plan
1. Port data processing to a Node script; output one JSON bundle per race.
2. Build the engine in TypeScript as a pure, seeded, deterministic module with unit tests and the calibration test.
3. Agent-based AI cars.
4. UI (Vite plus React or Svelte), PWA offline.
5. Scenario drills.

Prototype history: built in chat on Dec 20, 2026. Played Abu Dhabi (VER, won), Qatar (NOR, P5 = real), Vegas Ferrari team mode (LEC P5 in quali with a team tow; race HAM P15, LEC P16 vs real P7 and P10).
