import type { RaceBundle } from '../data/types';
import { median } from './stats';
import { rand, randn } from './rng';

// Qualifying from the real Q1/Q2/Q3 times. AI cars set their real time in each part they really
// ran; a car that now reaches a part it did not really run gets its previous time plus the field's
// typical improvement. The player's cars run a plan per part:
//   Safe   - banker lap, the real time give or take a few hundredths
//   Attack - about -0.15 s, 12% of runs ruined (only the banker lap counts)
//   Tow    - about -0.25 s, 20% ruined; a team tow from the teammate cuts the risk but the tow
//            car sacrifices about 0.4 s.

export type RunPlan = 'safe' | 'attack' | 'tow' | 'give-tow';
export type QPart = 1 | 2 | 3;

export interface QualiState {
  raceId: string;
  seed: number;
  /** Next part to run (4 = done). */
  part: 1 | 2 | 3 | 4;
  times: Record<number, [number | null, number | null, number | null]>;
  /** Part a car was knocked out in (null = still in / made Q3). */
  out: Record<number, QPart | null>;
  log: { part: QPart; d?: number; text: string }[];
  playerDrivers: number[];
  /** Final order once part = 4. */
  order: number[];
  /** True when nothing the player did changed the real result. */
  sameAsReal: boolean;
}

export const CUTS = (n: number): [number, number] => [Math.min(n, 16), Math.min(n, 10)];

export function createQuali(bundle: RaceBundle, seed: number, playerDrivers: number[]): QualiState {
  const drivers = bundle.drivers.map((d) => d.number).filter((d) => bundle.quali.some((q) => q.driver === d) || bundle.grid.includes(d));
  return {
    raceId: bundle.id,
    seed,
    part: 1,
    times: Object.fromEntries(drivers.map((d) => [d, [null, null, null]])),
    out: Object.fromEntries(drivers.map((d) => [d, null])),
    log: [],
    playerDrivers,
    order: [],
    sameAsReal: true,
  };
}

/** Median improvement from one part to the next among cars that really ran both. */
function improvement(bundle: RaceBundle, from: 0 | 1): number {
  const xs: number[] = [];
  for (const q of bundle.quali) if (q.times[from] != null && q.times[from + 1] != null) xs.push(q.times[from + 1]! - q.times[from]!);
  return xs.length ? median(xs) : -0.2;
}

/** Base time for a driver in a part: the real time, or an estimate if they did not run it. */
export function baseTime(bundle: RaceBundle, s: QualiState, d: number, part: QPart): number | null {
  const q = bundle.quali.find((x) => x.driver === d);
  const real = q?.times[part - 1];
  if (real != null) return real;
  const prev = part > 1 ? s.times[d][part - 2] ?? q?.times[part - 2] ?? null : null;
  if (prev != null) return prev + improvement(bundle, (part - 2) as 0 | 1) + 0.05;
  // No time at all (crashed out, no lap): slowest real time in Q1 plus a margin.
  const q1 = bundle.quali.map((x) => x.times[0]).filter((x): x is number => x != null);
  return q1.length ? Math.max(...q1) + 0.5 : null;
}

export function planOdds(plan: RunPlan, teamTow: boolean): { gain: number; risk: number; label: string } {
  if (plan === 'attack') return { gain: -0.15, risk: 0.12, label: 'Attack: about -0.15 s, 12% ruined' };
  if (plan === 'tow') return teamTow ? { gain: -0.25, risk: 0.08, label: 'Team tow: about -0.25 s, 8% ruined' } : { gain: -0.25, risk: 0.2, label: 'Tow: about -0.25 s, 20% ruined' };
  if (plan === 'give-tow') return { gain: 0.4, risk: 0, label: 'Give the tow: about +0.4 s for this car' };
  return { gain: 0, risk: 0, label: 'Safe: banker lap' };
}

export function runPart(bundle: RaceBundle, prev: QualiState, plans: Record<number, RunPlan>): QualiState {
  const s: QualiState = structuredClone(prev);
  if (s.part > 3) return s;
  const part = s.part as QPart;
  const inPart = Object.keys(s.times).map(Number).filter((d) => s.out[d] == null);
  const [p0, p1] = s.playerDrivers;
  const teamTowTo = plans[p0] === 'give-tow' ? p1 : plans[p1] === 'give-tow' ? p0 : null;
  const code = (d: number) => bundle.drivers.find((x) => x.number === d)?.code ?? String(d);

  for (const d of inPart) {
    const base = baseTime(bundle, s, d, part);
    if (base == null) continue;
    const real = bundle.quali.find((x) => x.driver === d)?.times[part - 1];
    if (!s.playerDrivers.includes(d)) {
      s.times[d][part - 1] = real ?? +(base + 0.08 * randn(s.seed, 'q', d, part)).toFixed(3);
      continue;
    }
    const plan = plans[d] ?? 'safe';
    if (plan !== 'safe') s.sameAsReal = false;
    const teamTow = teamTowTo === d && plan === 'tow';
    const { gain, risk } = planOdds(plan, teamTow);
    const noise = 0.04 * randn(s.seed, 'qn', d, part);
    let t = base + gain + (plan === 'safe' ? 0 : noise);
    if (plan === 'safe' && real == null) t += noise;
    if (risk > 0 && rand(s.seed, 'ruin', d, part) < risk) {
      t = base + 0.35 + 0.3 * rand(s.seed, 'bank', d, part);
      const why = ['traffic in the final sector', 'a lock-up at the hairpin', 'track limits: lap deleted', 'yellow flags on the final run'];
      s.log.push({ part, d, text: `${code(d)}: final run ruined (${why[Math.floor(rand(s.seed, 'why', d, part) * why.length)]}). Banker lap only.` });
      s.sameAsReal = false;
    } else if (plan === 'tow' || plan === 'attack') {
      s.log.push({ part, d, text: `${code(d)}: ${plan === 'tow' ? (teamTow ? 'team tow worked' : 'got the tow') : 'attack lap stuck'}, ${(t - base).toFixed(2)} s vs banker.` });
    } else if (plan === 'give-tow') {
      s.log.push({ part, d, text: `${code(d)} gave the tow: ${(t - base).toFixed(2)} s slower.` });
    }
    s.times[d][part - 1] = +t.toFixed(3);
  }

  // Cut line.
  const ranked = inPart.filter((d) => s.times[d][part - 1] != null).sort((a, b) => s.times[a][part - 1]! - s.times[b][part - 1]!);
  const noTime = inPart.filter((d) => s.times[d][part - 1] == null);
  const all = [...ranked, ...noTime];
  const [c1, c2] = CUTS(Object.keys(s.times).length);
  const keep = part === 1 ? c1 : part === 2 ? c2 : all.length;
  const cutTime = ranked[keep - 1] != null ? s.times[ranked[keep - 1]][part - 1] : null;
  all.forEach((d, i) => {
    if (i >= keep && part < 3) s.out[d] = part;
  });
  if (part < 3) {
    const outCodes = all.slice(keep).map(code).join(', ');
    s.log.push({ part, text: `Q${part} cut line ${cutTime?.toFixed(3) ?? '-'}. Out: ${outCodes || 'nobody'}.` });
    for (const d of s.playerDrivers) {
      const i = all.indexOf(d);
      if (i >= 0) s.log.push({ part, d, text: `${code(d)} P${i + 1} in Q${part}${i >= keep ? ': knocked out' : ''} (${s.times[d][part - 1]?.toFixed(3) ?? 'no time'})` });
    }
  } else {
    for (const d of s.playerDrivers) {
      const i = all.indexOf(d);
      if (i >= 0) s.log.push({ part, d, text: `${code(d)} qualifies P${i + 1} (${s.times[d][2]?.toFixed(3)})` });
    }
  }
  s.part = (part + 1) as QualiState['part'];
  if (s.part === 4) s.order = finalOrder(s);
  return s;
}

export function finalOrder(s: QualiState): number[] {
  const ds = Object.keys(s.times).map(Number);
  const by = (part: QPart) => (a: number, b: number) => (s.times[a][part - 1] ?? 999) - (s.times[b][part - 1] ?? 999);
  const q3 = ds.filter((d) => s.out[d] == null).sort(by(3));
  const q2 = ds.filter((d) => s.out[d] === 2).sort(by(2));
  const q1 = ds.filter((d) => s.out[d] === 1).sort(by(1));
  return [...q3, ...q2, ...q1];
}

/** Part each car reached, for its race tyre inventory. */
export function partsReached(s: QualiState): Record<number, 1 | 2 | 3> {
  return Object.fromEntries(Object.keys(s.out).map((d) => [d, (s.out[+d] ?? 3) as 1 | 2 | 3]));
}

/**
 * Starting grid from a qualifying order. With the real result the real grid is used. Otherwise
 * each car's real grid penalty (places between its real quali and real grid slot) and pit-lane
 * starts are carried over.
 */
export function gridFromQuali(bundle: RaceBundle, order: number[], sameAsReal: boolean): number[] {
  if (sameAsReal) return bundle.grid;
  const realQ = [...bundle.quali].sort((a, b) => (a.position ?? 99) - (b.position ?? 99)).map((q) => q.driver);
  const starters = order.filter((d) => bundle.grid.includes(d));
  for (const d of bundle.grid) if (!starters.includes(d)) starters.push(d);
  const drop: Record<number, number> = {};
  for (const d of starters) {
    const qi = realQ.indexOf(d);
    const gi = bundle.grid.indexOf(d);
    if (qi >= 0 && gi > qi + 1) drop[d] = gi - qi;
  }
  let grid = [...starters];
  // Apply drops from the back so earlier moves do not shift later ones.
  for (const d of [...grid].reverse()) {
    if (!drop[d]) continue;
    const i = grid.indexOf(d);
    grid.splice(i, 1);
    grid.splice(Math.min(grid.length, i + drop[d]), 0, d);
  }
  const pl = bundle.pitLaneStarters.filter((d) => grid.includes(d));
  grid = [...grid.filter((d) => !pl.includes(d)), ...pl];
  return grid;
}
