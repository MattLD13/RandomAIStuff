import type { Compound } from '../data/types';
import { DRY, isDry } from '../data/types';
import type { RaceContext } from './context';
import { lapsToCliff } from './model';
import type { CarState, PlannedStop, RaceEvent, RaceState } from './race';
import { rand } from './rng';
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

function pickCompound(ctx: RaceContext, car: CarState, preferred: Compound | null, lapsLeft: number): Compound {
  const used = new Set(car.stints.map((s) => s.compound));
  const options: Compound[] = preferred ? [preferred, ...DRY] : [...DRY].reverse();
  const wet = (ctx.bundle.wetness[Math.min(ctx.N - 1, car.laps)] ?? 0) > 0.5;
  if (wet) return bestSet(car.inv, 'INTERMEDIATE') ? 'INTERMEDIATE' : options[0];
  for (const c of options) {
    if (!bestSet(car.inv, c)) continue;
    const cliff = ctx.bundle.model.compounds[c]?.cliff ?? 30;
    // Need a new compound for the rule? Then prefer one not used yet.
    if (!compoundRuleMet(car.stints) && used.has(c) && options.some((o) => !used.has(o) && isDry(o) && bestSet(car.inv, o))) continue;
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
      const needRule = !compoundRuleMet(car.stints) && !next;
      if (soon || wontLast || needRule) {
        const c = pickCompound(ctx, car, next?.compound ?? null, lapsLeft);
        if (next) moveStop(car, next, L, N);
        else car.plan.push({ lap: L, compound: c });
        car.box = { compound: next?.compound ?? c };
        ev({ kind: 'intel', d: car.d, text: `${car.code} takes the cheap stop under the ${status}` });
        continue;
      }
    }

    // 4. Off the cliff and no stop coming: box now.
    if (lapsToCliff(ctx.bundle.model, car.tyre, 0) <= 0 && car.tyre.life > 0 && lapsLeft > 4 && (!next || next.lap > L + 2)) {
      const c = pickCompound(ctx, car, next?.compound ?? null, lapsLeft);
      if (next) moveStop(car, next, L, N);
      car.box = { compound: c };
      continue;
    }

    // 5. Would break the two-compound rule: plan a stop.
    if (!next && !compoundRuleMet(car.stints) && lapsLeft > 3) {
      const at = Math.min(N - 2, L + Math.max(1, Math.floor(Math.min(lapsLeft / 2, lapsToCliff(ctx.bundle.model, car.tyre, 0)))));
      car.plan.push({ lap: at, compound: pickCompound(ctx, car, null, N - at) });
      car.plan.sort((a, b) => a.lap - b.lap);
    }
  }
}
