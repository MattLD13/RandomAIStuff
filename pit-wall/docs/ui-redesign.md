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

Show real-time 3D cars that look like real modern F1 cars: correct proportions, the shapes the
regulations produce, and quality materials and lighting. A glance at a screenshot should read as
"an F1 car", not a toy. A blocky or cartoon car is not done.

### The car

- **Match each season's regulations.** The game covers two generations, and the car shown should
  match the race's season (`bundle.year`):
  - 2023 to 2025: ground-effect cars, 18-inch wheels with low-profile tyres (about 720 mm
    diameter), wheelbase up to 3600 mm, width 2000 mm. Full-width front wing with four elements
    that sweep up to the nose, a big rear wing with a beam wing below it, and a deep floor with
    venturi tunnels and fences.
  - 2026: smaller and lighter cars, wheelbase up to 3400 mm, width 1900 mm, narrower tyres,
    simpler front wing, and movable front and rear wing flaps (active aero).

  Check every figure against the FIA Formula 1 Technical Regulations for that season (published
  on fia.com) before modelling. Use public photos and technical drawings of real cars as
  references for proportions and surfaces. A pinned reference sheet in `docs/` (dimensions,
  side/top/front outlines) is welcome.
- **Every visible part should have the right shape.**
  - Body: a nose and survival cell with the right taper and height, and sidepods with
    undercut, inlet and downwash ramp in the current style.
  - Engine cover and rear: the engine cover with its fin, the airbox above the driver, and a
    tapering coke-bottle rear.
  - Aero: the floor edge and diffuser, and wings with real airfoil sections, endplates and
    the rear wing's swan-neck or central pillar.
  - Safety and wheels: the halo in its real shape, suspension arms, and wheel covers.
  - Driver: a helmet in the cockpit.
- **The level of detail means a few tens of thousands of triangles, not a few hundred.** Model
  each part as smooth, curved surfaces (subdivision, lofts with many sections, or a proper
  modelled mesh), with bevelled edges and no visible faceting. Keep it under about 150k
  triangles so phones run it smoothly.

### How to build it

Two acceptable routes; pick the one that gives the better result and say why in the commit:

1. **A modelled glTF.** A real 3D model (`.glb`) in `public/models/`, compressed with Draco or
   meshopt (aim for under 3 MB per car), loaded with `GLTFLoader`. It must be:
   - licensed for redistribution in a public repository (CC0, or CC-BY with credit in the README
     and in-game credits);
   - a generic modern F1 car, not a copy of a specific team's car. Many "free" F1 models online are
     ripped from licensed video games or are team replicas: do not use those, whatever licence the
     uploader claims.

   Record the source URL, author and licence in `public/models/CREDITS.md`. The body paint should
   be a separate material (or masked by vertex colour or texture) so the team colour can be
   applied at runtime.
2. **Built in code.** Extend or replace the draft in `src/app/three/car.ts`, which is only a
   rough start: a simple lofted chassis with basic wings, a halo and wheels. It is nowhere near the
   quality bar above; treat it as scaffolding. If you go this way, generate the surfaces at the
   detail level above.

### Materials, lighting and rendering

- **Paint:** physically based, with clearcoat and metallic flake for the team colour. Exposed
  carbon fibre should have a real weave (a normal or roughness map, generated or CC0).
- **Tyres:** matte rubber with sidewall detail and a coloured compound band. Use generic
  lettering or none: no Pirelli branding.
- **Other parts:** satin rims, a glossy visor and helmet.
- **Lighting:** a small HDR environment for reflections (for example a 1k CC0 studio HDRI from
  Poly Haven, bundled for offline use, credited) or `RoomEnvironment`, a key light with soft
  shadows, contact shadows or ambient occlusion under the car, ACES tone mapping and sRGB output.
- **Rendering:**
  - Anti-aliasing on, and the device pixel ratio capped at 2.
  - It must hold 60 fps on a mid-range phone; drop shadow resolution or detail when it can't.

### The component and where it shows

- **The component:** `Car3D` is lazy-loaded (`React.lazy` plus a dynamic import, so three.js and
  the models are in their own chunk and not in the main bundle). It should:
  - let the player drag to rotate (`OrbitControls`, no pan, little or no zoom), with slow
    auto-rotation that turns off under `prefers-reduced-motion`;
  - render only while on screen (`IntersectionObserver`) and dispose of everything on unmount;
  - show a flat team-colour silhouette if WebGL is not available.
- **Where:**
  - Home hero: the daily drill's team car, a large, dramatic shot.
  - Team picker: the selected team's car.
  - Drill brief and result: the car you run, on the compound it is on.
  - Optionally: the result screen's podium.

  No WebGL on the live race screen's main panels: it must stay fast on phones.
- **Liveries:**
  - Team colour from the bundle (`drivers[].teamColor`), with an automatic second colour and the
    driver's number.
  - No team logos, sponsor marks or copies of real liveries, and no copied team car designs:
    those belong to the teams, and this is a public repository (see `AGENTS.md`).

### Done when

- **Screenshots look like a modern F1 car:** front three-quarter, rear three-quarter, side, top
  and front views on both the phone and desktop screenshots (add them to the smoke test or a
  separate script). Put each next to a reference photo of a real car from the same season: the
  proportions and silhouette should match closely.
- **Both generations work:** 2023-2025 and 2026 cars are both done and picked by season.
- **The bundle stays lean:** three.js and the models load only on screens that show a car
  (check the build output: main chunk not much bigger than before).
- **Offline:** the app still works with the network off, models included.
- **Tests:** the smoke test passes on phone and desktop.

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
