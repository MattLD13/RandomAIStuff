import type { Compound } from '../data/types';
import { DRY, isDry } from '../data/types';
import type { RaceContext } from './context';
import { lapsToCliff } from './model';
import type { CarState, PlannedStop, RaceEvent, RaceState } from './race';
import { rand } from './rng';
import { rulesMet, type Rules } from './regs';
import { bestSet, compoundRuleMet } from './rules';

// AI strategists. Each AI car starts from its team's real plan (real stop laps and compounds)
// and sticks to it while nothing has changed. It reacts when the race in front of it changes:
// it covers an undercut by the player, takes a cheap stop under an SC or VSC once its plan has
// moved, boxes when its tyres fall off the cliff, and adds a stop if it would break the
// two-compound rule. Autopilot player cars use the same logic.

type Ev = (e: Omit<RaceEvent, 'lap'>) => void;

function nextTyreStop(car: CarState, L: number): PlannedStop | undefined {
  return car.plan.find((p) => p.lap >= L && p.compound != null);
}

/** Move a stop to lap `to` and shift the later tyre stops by the same amount. */
function moveStop(car: CarState, stop: PlannedStop, to: number, N: number) {
  const delta = to - stop.lap;
  for (const p of car.plan) {
    if (p.compound == null || p.lap < stop.lap) continue;
    if (p === stop) p.lap = to;
    else p.lap = Math.min(N - 2, Math.max(to + 3, p.lap + delta));
    p.real = false;
  }
  car.plan.sort((a, b) => a.lap - b.lap);
  car.deviated = true;
}

function pickCompound(ctx: RaceContext, car: CarState, preferred: Compound | null, lapsLeft: number, rules?: Rules): Compound {
  const used = new Set(car.stints.map((s) => s.compound));
  const options: Compound[] = preferred ? [preferred, ...DRY] : [...DRY].reverse();
  const wet = (ctx.bundle.wetness[Math.min(ctx.N - 1, car.laps)] ?? 0) > 0.5;
  if (wet) return bestSet(car.inv, 'INTERMEDIATE') ? 'INTERMEDIATE' : options[0];
  for (const c of options) {
    if (!bestSet(car.inv, c)) continue;
    const cliff = ctx.bundle.model.compounds[c]?.cliff ?? 30;
    // Need a new compound for the rule? Then prefer one not used yet.
    if ((rules?.twoCompounds ?? true) && !compoundRuleMet(car.stints) && used.has(c) && options.some((o) => !used.has(o) && isDry(o) && bestSet(car.inv, o))) continue;
    if (cliff * 1.1 >= lapsLeft || c === options[options.length - 1]) return c;
  }
  return preferred ?? 'HARD';
}

export function aiDecide(ctx: RaceContext, s: RaceState, L: number, ev: Ev) {
  const N = ctx.N;
  const status = ctx.bundle.status[L - 1] ?? 'G';
  const lapsLeft = N - L;
  const prevOrder = s.order;

  for (const car of Object.values(s.cars)) {
    if (car.retired) continue;
    if (car.player && !car.autopilot) continue;

    // 1. Planned stop on this lap.
    const planned = car.plan.find((p) => p.lap === L);
    if (planned && L < N) {
      if (planned.compound == null) {
        car.box = { compound: null };
      } else {
        let c = planned.compound;
        if (!bestSet(car.inv, c)) c = pickCompound(ctx, car, null, lapsLeft);
        car.box = { compound: c };
      }
      continue;
    }
    if (car.box) continue;
    if (!s.options.aiReactions) continue;

    const next = nextTyreStop(car, L);
    const stintLaps = car.tyre.stintLap;

    // 2. Cover an undercut: the player car right behind us pitted last lap.
    if (!car.player && next && next.lap - L <= 8 && stintLaps >= 6 && status === 'G') {
      const myIdx = prevOrder.indexOf(car.d);
      const threat = prevOrder
        .slice(myIdx + 1, myIdx + 3)
        .map((d) => s.cars[d])
        .find((o) => o.player && o.pittedLast);
      if (threat) {
        const before = threat.history[threat.history.length - 2];
        const mine = car.history[car.history.length - 2];
        const gap = before && mine ? before.cum - mine.cum : 99;
        if (gap < 3.5 && rand(s.seed, 'cover', car.d, L) < 0.65) {
          moveStop(car, next, L, N);
          car.box = { compound: next.compound };
          ev({ kind: 'intel', d: car.d, text: `${car.code} boxes to cover ${threat.code}'s undercut`, important: true });
          continue;
        }
      }
    }

    if (!car.deviated) continue;

    // 3. Cheap stop under SC/VSC once the plan has moved off reality.
    if ((status === 'SC' || status === 'VSC') && stintLaps >= 5 && lapsLeft > 3) {
      const soon = next && next.lap - L <= 15;
      const wontLast = !next && lapsToCliff(ctx.bundle.model, car.tyre, 0) < lapsLeft - 2;
      const needRule = !rulesMet(s.rules, car.stints) && !next;
      if (soon || wontLast || needRule) {
        const c = pickCompound(ctx, car, next?.compound ?? null, lapsLeft, s.rules);
        if (next) moveStop(car, next, L, N);
        else car.plan.push({ lap: L, compound: c });
        car.box = { compound: next?.compound ?? c };
        ev({ kind: 'intel', d: car.d, text: `${car.code} takes the cheap stop under the ${status}` });
        continue;
      }
    }

    // 4a. The set would pass the per-set lap limit before the next stop: box now.
    const lim = s.rules.maxLapsPerSet;
    if (lim && car.setLimitLaps + 1 >= lim && lapsLeft > 0 && (!next || next.lap > L)) {
      const c = pickCompound(ctx, car, next?.compound ?? null, lapsLeft, s.rules);
      if (next) moveStop(car, next, L, N);
      car.box = { compound: c };
      continue;
    }

    // 4. Off the cliff and no stop coming: box now.
    if (lapsToCliff(ctx.bundle.model, car.tyre, 0) <= 0 && car.tyre.life > 0 && lapsLeft > 4 && (!next || next.lap > L + 2)) {
      const c = pickCompound(ctx, car, next?.compound ?? null, lapsLeft, s.rules);
      if (next) moveStop(car, next, L, N);
      car.box = { compound: c };
      continue;
    }

    // 5. Would break a rule (two compounds, minimum stops): plan a stop.
    if (!next && !rulesMet(s.rules, car.stints) && lapsLeft > 3) {
      const at = Math.min(N - 2, L + Math.max(1, Math.floor(Math.min(lapsLeft / 2, lapsToCliff(ctx.bundle.model, car.tyre, 0)))));
      car.plan.push({ lap: at, compound: pickCompound(ctx, car, null, N - at, s.rules) });
      car.plan.sort((a, b) => a.lap - b.lap);
    }
  }
}

/**
 * Make a car's plan legal under the race's rules before the start (what-if rules): split stints
 * that would pass the per-set lap limit, add stops up to the minimum, and change a compound if
 * the two-compound rule is not met. Stops the real plan already had keep their laps.
 */
export function legalizePlan(ctx: RaceContext, car: CarState, rules: Rules) {
  const N = ctx.N;
  const m = ctx.bundle.model;
  const stops = car.plan.filter((p) => p.compound != null).sort((a, b) => a.lap - b.lap);
  const other = car.plan.filter((p) => p.compound == null);
  type St = { start: number; end: number; compound: Compound; age: number; real: boolean };
  const stints: St[] = [];
  let start = 1;
  let comp = car.tyre.compound;
  let age = car.setLimitLaps;
  for (const p of stops) {
    stints.push({ start, end: p.lap, compound: comp, age, real: !!p.real });
    start = p.lap + 1;
    comp = p.compound!;
    age = 0;
  }
  stints.push({ start, end: N, compound: comp, age, real: true });

  const left: Record<string, number> = {};
  for (const set of car.inv) if (!set.inUse && !set.done) left[set.compound] = (left[set.compound] ?? 0) + 1;
  for (const st of stints.slice(1)) left[st.compound] = (left[st.compound] ?? 0) - 1;
  const pick = (laps: number, avoid?: Compound): Compound => {
    const order: Compound[] = ['HARD', 'MEDIUM', 'SOFT'];
    let best: Compound | null = null;
    for (const c of order) {
      if (c === avoid || (left[c] ?? 0) <= 0) continue;
      if ((m.compounds[c]?.cliff ?? 30) >= laps) best = c;
    }
    best ??= order.find((c) => c !== avoid && (left[c] ?? 0) > 0) ?? 'HARD';
    left[best] = (left[best] ?? 0) - 1;
    return best;
  };
  let changed = false;
  const split = (i: number, parts: number) => {
    const st = stints[i];
    const len = st.end - st.start + 1;
    const pieces: St[] = [];
    let s0 = st.start;
    for (let k = 0; k < parts; k++) {
      const e = k === parts - 1 ? st.end : s0 + Math.round(len / parts) - 1;
      pieces.push({ start: s0, end: e, compound: k === 0 ? st.compound : pick(e - s0 + 1), age: k === 0 ? st.age : 0, real: false });
      s0 = e + 1;
    }
    stints.splice(i, 1, ...pieces);
    changed = true;
  };

  const lim = rules.maxLapsPerSet;
  if (lim) {
    for (let i = 0; i < stints.length; i++) {
      const st = stints[i];
      const len = st.end - st.start + 1;
      if (len + st.age > lim) split(i, Math.ceil((len + st.age) / (lim - 1)));
    }
  }
  while (stints.length - 1 < rules.minStops) {
    let i = 0;
    for (let k = 1; k < stints.length; k++) if (stints[k].end - stints[k].start > stints[i].end - stints[i].start) i = k;
    split(i, 2);
  }
  if (rules.twoCompounds && new Set(stints.map((s) => s.compound)).size < 2 && stints.length > 1) {
    const last = stints[stints.length - 1];
    left[last.compound] = (left[last.compound] ?? 0) + 1;
    last.compound = pick(last.end - last.start + 1, last.compound);
    changed = true;
  }
  if (!changed) return;
  car.plan = [
    ...stints.slice(1).map((st, i) => ({ lap: stints[i].end, compound: st.compound, real: st.real && stops.some((p) => p.lap === stints[i].end && p.compound === st.compound) })),
    ...other,
  ].sort((a, b) => a.lap - b.lap);
  car.deviated = true;
}
