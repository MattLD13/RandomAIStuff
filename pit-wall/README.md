# Pit Wall

An offline browser game where you are head of strategy for an F1 team at a real 2026 race
weekend. You make the quali run plans, tyre choices, pit calls, pace targets and team orders.
Every number comes from real OpenF1 data.

Two modes:

- **Full weekend:** run both cars from qualifying to the flag.
- **Scenario drills:** drop into a real race moment (an SC, a VSC, an undercut battle), make
  the call, and get scored against what really happened.

See [SPEC.md](SPEC.md) for the full design: data, simulation model, AI cars, UI and build plan.

## Status

Spec only. Nothing is built yet.

## Planned layout

| Folder | Contents |
| --- | --- |
| `scripts/` | Node script that pulls every 2026 race from OpenF1 and writes one JSON bundle per race |
| `data/` | The processed race bundles |
| `engine/` | Pure, seeded TypeScript simulation, with unit tests and a calibration test per race |
| `app/` | Vite PWA (mobile-first, works offline) |
