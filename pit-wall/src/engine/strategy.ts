import type { Compound } from '../data/types';
import { DRY, isDry } from '../data/types';
import type { RaceContext } from './context';
import { IN_SHARE, WEAR_SCALE } from './context';
import { MODE_DELTA, ageTyre, compoundModel, freshTyre, lapsToCliff, modelLap, pitLossFactor, type TyreState } from './model';
import type { CarState, RaceState } from './race';
import { RULE_PENALTY, ruleProblems } from './regs';
import { bestSet, setsRemaining } from './rules';

// The decision panel's numbers: where a car rejoins if it boxes now, projected race time for
// staying out, one stop and two stops (with the best lap windows), undercut and overcut deltas
// against the nearest rivals, laps to the cliff per mode, and the projected stint.

export interface Rejoin {
  compound: Compound;
  pos: number;
  ahead: { d: number; code: string; gap: number } | null;
  behind: { d: number; code: string; gap: number } | null;
  loss: number;
  available: boolean;
}

/** Where the car comes out if it boxes at the end of the next lap. */
export function rejoinIfBox(ctx: RaceContext, s: RaceState, d: number): Rejoin[] {
  const L = Math.min(s.N, s.lap + 1);
  const status = ctx.bundle.status[L - 1] ?? 'G';
  const car = s.cars[d];
  const loss = ctx.bundle.model.pitLoss * pitLossFactor(status);
  return DRY.concat(ctx.bundle.wetness.some((w) => w > 0) ? (['INTERMEDIATE'] as Compound[]) : []).map((c) => {
    // Fresh tyre gains a little on the out lap vs the old set; ignore that, it is noise here.
    const t = car.cum + loss;
    const others = s.order.filter((o) => o !== d && !s.cars[o].retired);
    const ahead = others.filter((o) => s.cars[o].cum <= t).pop();
    const behind = others.find((o) => s.cars[o].cum > t);
    const pos = others.filter((o) => s.cars[o].cum <= t).length + 1;
    return {
      compound: c,
      pos,
      ahead: ahead != null ? { d: ahead, code: s.cars[ahead].code, gap: t - s.cars[ahead].cum } : null,
      behind: behind != null ? { d: behind, code: s.cars[behind].code, gap: s.cars[behind].cum - t } : null,
      loss,
      available: !!bestSet(car.inv, c),
    };
  });
}

/** Model time for a run of laps from a tyre state (green flag, no traffic). */
function stintTime(ctx: RaceContext, d: number, from: number, to: number, tyre: TyreState, pace: number): { t: number; tyre: TyreState } {
  const b = ctx.bundle;
  let t = 0;
  let ty = tyre;
  for (let L = from; L <= to; L++) {
    t += modelLap(b.model, b.track, d, L, ctx.N, ty, b.wetness[L - 1] ?? 0, pace);
    ty = ageTyre(b.model, ty, pace, WEAR_SCALE[b.status[L - 1] ?? 'G'] === 0 ? 0 : 1);
  }
  return { t, tyre: ty };
}

export interface StrategyOption {
  label: string;
  stops: { lap: number; window: [number, number]; compound: Compound }[];
  time: number;
  delta: number;
  penalty: number;
  note?: string;
}

function setOk(ctx: RaceContext, car: CarState, plan: { compound: Compound }[]): boolean {
  const need: Record<string, number> = {};
  for (const p of plan) need[p.compound] = (need[p.compound] ?? 0) + 1;
  const have = setsRemaining(car.inv);
  for (const [c, n] of Object.entries(need)) if ((have[c]?.fresh ?? 0) + (have[c]?.used ?? 0) < n) return false;
  return true;
}

/**
 * Projected time to the flag for stay out / one stop / two stops from now, at the car's current
 * pace setting. Searches every stop lap and compound; the window is the laps within 0.5 s of the best.
 */
export function projectStrategies(ctx: RaceContext, s: RaceState, d: number): StrategyOption[] {
  const car = s.cars[d];
  const b = ctx.bundle;
  const N = s.N;
  const L0 = s.lap + 1;
  if (L0 > N || car.retired) return [];
  const pace = car.pace;
  const loss = b.model.pitLoss;
  // Only this lap's status is known: a stop now under the SC/VSC is cheap; later stops assume green.
  const nowStatus = b.status[L0 - 1] ?? 'G';
  const lossAt = (k: number) => (k === L0 ? loss * pitLossFactor(nowStatus) : loss);
  const limit = s.rules.maxLapsPerSet;
  const comps = DRY.filter((c) => bestSet(car.inv, c));
  const ageOf = (c: Compound) => bestSet(car.inv, c)?.age ?? 0;

  // Prefix: laps on current tyres from L0 to k (inclusive), cached.
  const cur: number[] = [0];
  let ty = car.tyre;
  for (let L = L0; L <= N; L++) {
    cur.push(cur[cur.length - 1] + modelLap(b.model, b.track, d, L, N, ty, b.wetness[L - 1] ?? 0, pace));
    ty = ageTyre(b.model, ty, pace, 1);
  }
  const curTo = (k: number) => cur[k - L0 + 1];
  const curAgeAt = (k: number) => car.setLimitLaps + (k - L0 + 1);
  const stint = (c: Compound, from: number, to: number) => (from > to ? 0 : stintTime(ctx, d, from, to, freshTyre(b.model, c, ageOf(c)), pace).t);
  const penaltyFor = (cs: Compound[]) => RULE_PENALTY * ruleProblems(s.rules, [...car.stints, ...cs.map((compound) => ({ compound }))]).length;
  const overLimit = (age: number) => (limit && age > limit ? 1 : 0);
  const limAge = (c: Compound) => (s.rules.setLimitRaceLapsOnly ? 0 : ageOf(c));

  const opts: StrategyOption[] = [];
  // Stay out.
  {
    const pen = penaltyFor([]) + (overLimit(curAgeAt(N)) ? 30 : 0);
    opts.push({ label: 'Stay out', stops: [], time: curTo(N) + pen, delta: 0, penalty: pen, note: pen ? 'penalty: rules not met' : undefined });
  }
  // One stop at lap k (in lap), compound c.
  if (N - L0 >= 2) {
    let best = { time: Infinity, k: 0, c: 'MEDIUM' as Compound };
    const byLap: Record<string, number[]> = {};
    for (const c of comps) {
      for (let k = L0; k <= N - 1; k++) {
        if (overLimit(curAgeAt(k)) || overLimit(limAge(c) + N - k)) continue;
        const pen = penaltyFor([c]);
        const t = curTo(k) + lossAt(k) + stint(c, k + 1, N) + pen;
        (byLap[c] ??= [])[k] = t;
        if (t < best.time) best = { time: t, k, c };
      }
    }
    if (best.time < Infinity) {
      const row = byLap[best.c];
      let a = best.k;
      let z = best.k;
      while (a - 1 >= L0 && row[a - 1] != null && row[a - 1] - best.time < 0.5) a--;
      while (z + 1 <= N - 1 && row[z + 1] != null && row[z + 1] - best.time < 0.5) z++;
      opts.push({ label: '1 stop', stops: [{ lap: best.k, window: [a, z], compound: best.c }], time: best.time, delta: 0, penalty: penaltyFor([best.c]) });
    }
  }
  // Two stops at k1 < k2.
  if (N - L0 >= 5) {
    let best = { time: Infinity, k1: 0, k2: 0, c1: 'MEDIUM' as Compound, c2: 'MEDIUM' as Compound };
    for (const c1 of comps) {
      for (const c2 of comps) {
        if (!setOk(ctx, car, [{ compound: c1 }, { compound: c2 }])) continue;
        const pen = penaltyFor([c1, c2]);
        for (let k1 = L0; k1 <= N - 3; k1 += 1) {
          if (overLimit(curAgeAt(k1))) continue;
          const base = curTo(k1) + lossAt(k1) + loss + pen;
          if (base > best.time) continue;
          // Stint 2 prefix from k1+1.
          let t2 = 0;
          let ty2 = freshTyre(b.model, c1, ageOf(c1));
          for (let k2 = k1 + 1; k2 <= N - 1; k2++) {
            t2 += modelLap(b.model, b.track, d, k2, N, ty2, b.wetness[k2 - 1] ?? 0, pace);
            ty2 = ageTyre(b.model, ty2, pace, 1);
            if (overLimit(limAge(c1) + k2 - k1)) break;
            if (k2 - k1 < 3) continue;
            if (overLimit(limAge(c2) + N - k2)) continue;
            const t = base + t2 + stint(c2, k2 + 1, N);
            if (t < best.time) best = { time: t, k1, k2, c1, c2 };
          }
        }
      }
    }
    if (best.time < Infinity) {
      opts.push({
        label: '2 stops',
        stops: [
          { lap: best.k1, window: [Math.max(L0, best.k1 - 2), best.k1 + 2], compound: best.c1 },
          { lap: best.k2, window: [best.k2 - 2, Math.min(N - 1, best.k2 + 2)], compound: best.c2 },
        ],
        time: best.time,
        delta: 0,
        penalty: penaltyFor([best.c1, best.c2]),
      });
    }
  }
  const fastest = Math.min(...opts.map((o) => o.time));
  for (const o of opts) o.delta = o.time - fastest;
  void isDry;
  void IN_SHARE;
  return opts;
}

export interface CutDelta {
  rival: number;
  code: string;
  gap: number;
  kind: 'undercut' | 'overcut';
  /** Time gained on the rival over the two stops (positive = good for us). */
  gain: number;
  /** gain minus the gap: positive means we come out ahead. */
  net: number;
}

/** Undercut on the car ahead and overcut against the car behind, boxing next lap vs them a lap later. */
export function cutDeltas(ctx: RaceContext, s: RaceState, d: number, compound?: Compound): CutDelta[] {
  const b = ctx.bundle;
  const car = s.cars[d];
  const L = s.lap + 1;
  if (L + 2 > s.N || car.retired) return [];
  const idx = s.order.indexOf(d);
  const out: CutDelta[] = [];
  const c = compound ?? (DRY.find((x) => x !== car.tyre.compound && bestSet(car.inv, x)) ?? 'MEDIUM');
  const lap = (dd: number, k: number, ty: TyreState, pace: number) => modelLap(b.model, b.track, dd, k, s.N, ty, b.wetness[k - 1] ?? 0, pace);
  const twoLaps = (dd: number, cs: CarState, stopAt: number, newC: Compound, pace: number) => {
    // Laps L, L+1, L+2 when stopping at the end of `stopAt`.
    let ty = cs.tyre;
    let t = 0;
    for (let k = L; k <= L + 2; k++) {
      t += lap(dd, k, ty, pace);
      if (k === stopAt) {
        ty = freshTyre(b.model, newC, 0);
      } else ty = ageTyre(b.model, ty, pace, 1);
    }
    return t;
  };
  const ahead = s.order.slice(0, idx).reverse().find((o) => !s.cars[o].retired);
  const behind = s.order.slice(idx + 1).find((o) => !s.cars[o].retired);
  if (ahead != null) {
    const r = s.cars[ahead];
    const rc = DRY.find((x) => x !== r.tyre.compound) ?? 'MEDIUM';
    const ours = twoLaps(d, car, L, c, car.pace);
    const theirs = twoLaps(ahead, r, L + 1, rc, 0);
    const gap = car.cum - r.cum;
    out.push({ rival: ahead, code: r.code, gap, kind: 'undercut', gain: theirs - ours, net: theirs - ours - gap });
  }
  if (behind != null) {
    const r = s.cars[behind];
    const rc = DRY.find((x) => x !== r.tyre.compound) ?? 'MEDIUM';
    const ours = twoLaps(d, car, L + 1, c, car.pace);
    const theirs = twoLaps(behind, r, L, rc, 0);
    const gap = r.cum - car.cum;
    out.push({ rival: behind, code: r.code, gap, kind: 'overcut', gain: theirs - ours, net: gap + (theirs - ours) });
  }
  return out;
}

/** Laps to the cliff in each mode. */
export function cliffByMode(ctx: RaceContext, car: CarState) {
  return {
    push: lapsToCliff(ctx.bundle.model, car.tyre, MODE_DELTA.push),
    normal: lapsToCliff(ctx.bundle.model, car.tyre, MODE_DELTA.normal),
    manage: lapsToCliff(ctx.bundle.model, car.tyre, MODE_DELTA.manage),
  };
}

/** Projected lap times for the rest of the stint at a pace setting, with the cliff marked. */
export function stintProjection(ctx: RaceContext, s: RaceState, d: number, pace: number, laps = 25) {
  const b = ctx.bundle;
  const car = s.cars[d];
  const out: { lap: number; t: number; pastCliff: boolean }[] = [];
  let ty = car.tyre;
  const cm = compoundModel(b.model, ty.compound);
  for (let k = s.lap + 1; k <= Math.min(s.N, s.lap + laps); k++) {
    out.push({ lap: k, t: modelLap(b.model, b.track, d, k, s.N, ty, b.wetness[k - 1] ?? 0, pace), pastCliff: ty.life > cm.cliff });
    ty = ageTyre(b.model, ty, pace, 1);
  }
  // Reference: a fresh set of the same compound.
  const fresh = modelLap(b.model, b.track, d, s.lap + 1, s.N, { ...freshTyre(b.model, car.tyre.compound, 0), stintLap: 3 }, 0, 0);
  return { laps: out, fresh, cliff: cm.cliff };
}
