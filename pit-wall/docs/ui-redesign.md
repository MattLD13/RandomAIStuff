# UI redesign

Goal: make Pit Wall look and feel like a modern game, then add a second theme styled like a
real team's pit wall, and show real-time 3D cars in the places where they add the most. Read
`AGENTS.md` first; its rules (offline, phone first, no real F1 branding, lean bundle, engine
untouched) apply to every task here.

Do the tasks in order. Each one ends with a working, tested app and its own commit. For every
task: run `npm run build`, `npm test` and the browser smoke test (`tests/e2e/smoke.cjs`), and
look at the phone and desktop screenshots it writes before you commit.

## Where things are now

All styling is in `src/app/styles.css` (custom properties at the top: `--bg`, `--panel`,
`--accent` and so on). The screens:

| Screen | Component | Main classes |
| --- | --- | --- |
| Home | `Home` in `components/Career.tsx` | `.home`, `.hero`, `.menu`, `.daily` |
| Career | `CareerScreen` in `Career.tsx` | `.career`, `.seasons`, `.drillrow` |
| Drill brief (modal) | `DrillBrief` in `Career.tsx` | `.modal`, `.goals` |
| Drill result | `DrillOutcome` in `Career.tsx`, inside `Results` | `.outcome`, `.stars` |
| Race picker, team, rules | `RacePicker` in `components/Screens.tsx` | `.picker`, `.racecard`, `.teamcard`, `.rules`, `.whatif` |
| Qualifying | `QualiScreen` in `Screens.tsx` | `.quali`, `.planrow` |
| Live race | `PitWall` in `components/PitWall.tsx` | `.topbar`, `.shotclock`, `.desk-grid` (desktop, at 980 px and up), `.mobile` with `.tabbar` (phone) |
| Results | `Results` in `Screens.tsx` | `.results`, `.gradebox` |

The live race screen is built from `Tower.tsx` (timing tower), `CarPanel.tsx` (one card per
player car), `Decision.tsx` (box-now outcomes, projected strategies, undercut), `Charts.tsx`
(lap chart, lap times) and `Radio.tsx` (event feed).

## Problems found in a review (fix these in task 1)

1. Desktop menus waste the screen. Home is a 640 px column, and Career, the race picker and
   results are 900 px at most. At 1440 px most of the screen is empty and the text is small.
2. On the desktop race screen, the Decision panel (the most important thing during a call) sits
   below the car cards, under the fold. A retired car still takes a full empty card.
3. Star targets below zero read badly: "★ score −6 or better". Say it relative to reality:
   "★ lose no more than 6", "★★ within 2 of reality", "★★★ match or beat reality". Targets are in
   `entry.targets.stars`; text in `DrillBrief` and `DrillOutcome`.
4. The shot clock's timeout label "TO 30" is cryptic. Use "Timeout 0:30" or a clear icon and
   label (`PitWall.tsx`, `.shotclock`).
5. Career rows only say "Lap 10 · Alfa Romeo". Show what the moment is in a few words, from the
   drill's title or brief (for example "ZHO 2.4 s behind GAS, about to box").
6. The timing tower's last column (stops) has no heading (`Tower.tsx`).
7. The "?" help shows keyboard shortcuts on phones. Hide shortcuts on touch-only devices
   (`(hover: none)`) or show a touch help instead.
8. On phones the lap chart is squeezed to the left early in a race, because its x axis always
   spans the whole race. Show a window around the current lap, or start the axis at the first lap
   shown (`Charts.tsx`).

## Task 1: design system and the modern theme

Build a small design system and restyle every screen with it. This becomes the default theme.

- **Tokens.** Replace the ad hoc variables with a full set: colour (background layers, surface,
  raised surface, border, text levels, accent, positive, warning, danger, and the five tyre
  compounds), type scale, spacing scale (4 px base), radii, shadows and motion durations. Put
  every theme value in custom properties so task 3 can swap them.
- **Type.** Bundle the fonts with the app (offline): `@fontsource-variable/inter` for text and
  `@fontsource/jetbrains-mono` for timing figures are already installed. Import them in
  `src/app/main.tsx`. Use tabular figures for all times, gaps and positions.
- **Look.** Dark, high contrast, calm: layered surfaces, subtle borders, one strong accent,
  generous spacing, clear hierarchy (one primary action per screen). Motion should be short and
  purposeful: stars popping in on the result, the shot clock tightening in its last seconds, a
  pit call confirming.
- **Desktop layout.** Menus use the width: Home as a hero plus a grid of mode cards, Career as a
  two-column grid of races, the race picker as a wider grid, results in two columns (your cars and
  classification side by side). Keep a sensible maximum width (about 1200 to 1280 px).
- **Race screen.** On desktop, the Decision panel must be visible without scrolling when a call
  is being made: for example tower on the left, the car cards and Decision in the middle with the
  cards made more compact, charts and radio on the right. A retired car collapses to one line. On
  phones keep the tab bar, with the Wall tab showing the selected car and its decision first.
- **Fix problems 1 to 8** above.

Done when: every screen in the table is restyled with the tokens, the eight problems are fixed,
nothing on the desktop race screen needs scrolling to make a call at 1440x900, the phone layout
works at 390x844, and the smoke test passes.

## Task 2: 3D cars

Wire up the draft in `src/app/three/car.ts` and show a real-time 3D car where it adds the most.

- **The draft.** `buildCar({ color, accent?, compound?, number? })` returns a `THREE.Group` of an
  original open-wheel car built from code (lofted chassis and sidepods, front and rear wings,
  halo, helmet, suspension, wheels with a compound-coloured sidewall band, number on the nose),
  plus `setCompound()` and `dispose()`. It type-checks but has never been rendered: render it,
  look at it from all sides, and fix anything that looks wrong (normals, proportions, parts
  floating or intersecting, wing orientation).
- **Component.** Write a `Car3D` React component that is lazy-loaded (`React.lazy` plus a dynamic
  import of three.js, so three.js is in its own chunk and not in the main bundle). It should:
  - set up the renderer, camera, an environment map (for example `RoomEnvironment` through
    `PMREMGenerator`), soft shadows on a transparent floor, and ACES tone mapping;
  - let the player drag to rotate (`OrbitControls`, no zoom or pan), with slow auto-rotation;
  - render only while on screen (`IntersectionObserver`) and dispose of everything on unmount;
  - turn auto-rotation off under `prefers-reduced-motion`;
  - render nothing (or a flat team-colour silhouette) if WebGL is not available.
- **Where.**
  - Home hero: the daily drill's team car.
  - Team picker: the selected team's car.
  - Drill brief and result: the car you run, on the compound it is on.
  - Optionally: the result screen's podium.

  Do not put a WebGL canvas on the live race screen's main panels: it must stay fast on phones.
- **Liveries.** Team colour from the bundle (`drivers[].teamColor`), an automatic accent colour,
  the driver's number. No logos, sponsor marks or copies of real cars or liveries.

Done when: the car looks right from every angle in screenshots, three.js loads only on screens
that show a car (check the build output: main chunk not much bigger than before), the app still
works offline, and the smoke test passes on phone and desktop.

## Task 3: the pit wall theme

Add a second theme that looks like the monitors on a real team's pit wall, and a setting to
switch between the two (stored in `localStorage`, applied as `data-theme` on the root element).

- **The look.** Near-black, with each panel framed like a monitor (thin bezel, slight inner glow,
  a label strip along the top). Dense, information-first layout. Monospaced figures for all
  timing. Timing-screen colour conventions: purple for the fastest lap overall, green for a
  personal best, yellow for slower, plus the compound colours. Status colours for green, SC, VSC
  and red flags across the top bar. Optional: faint scanlines or a carbon texture, kept subtle and
  off under `prefers-reduced-motion`.
- **Race screen.** Arrange the desktop race screen like a row of pit wall monitors (tower, cars
  and decision, charts, radio) and reuse the same components. On phones it is the same layout as
  the modern theme with the pit wall styling.
- **Scope.** Theme values come from the tokens in task 1. The theme should mostly be a different
  set of custom properties plus a few theme-specific rules, not a second copy of the CSS.

Done when: both themes work on every screen, switching is instant and remembered, the smoke test
passes in both themes (run it once with each), and screenshots of the race screen in the pit wall
theme read like a team's timing monitors.

## Not in scope here

- Older seasons (2018 to 2022) from F1's live timing archive. That needs an F1 TV login and is
  on hold. Never commit any data from that archive (see `AGENTS.md`).
- Engine, data pipeline or calibration changes.
