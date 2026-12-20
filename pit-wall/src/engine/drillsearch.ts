import type { Compound } from '../data/types';
import type { RaceContext } from './context';
import { endDrillWindow, scoreDrill, startDrill, type Drill } from './drills';
import { runTo, stepLap, type Command, type RaceState } from './race';
import { bestSet } from './rules';

// What was possible in a drill: a small search over the obvious calls (stay out, or box each car
// on each compound now, next lap or three laps later). The best score found sets the star targets
// and is revealed as "best call found" once the player has earned it or tried a few times.

export interface Call {
  d: number;
  code: string;
  lap: number;
  compound: Compound;
}

export interface DrillTargets {
  /** Score of making no calls at all (the AI runs the real plan). */
  baseline: number;
  /** Best score the search found, and the calls that got it. */
  best: number;
  bestCalls: Call[];
  /** Scores for one, two and three stars. */
  stars: [number, number, number];
  /** 1 easy to 3 hard. */
  difficulty: 1 | 2 | 3;
}

export const SEARCH_SEED = 7;

function runWith(ctx: RaceContext, drill: Drill, start: RaceState, calls: Call[]): number {
  let s = structuredClone(start);
  const end = drill.startLap + drill.window - 1;
  while (s.lap < end && !s.finished) {
    const L = s.lap + 1;
    const cmds: Command[] = calls.filter((c) => c.lap === L).map((c) => ({ type: 'box', driver: c.d, compound: c.compound }));
    s = stepLap(ctx, s, cmds);
  }
  if (!s.finished) s = runTo(ctx, endDrillWindow(ctx, s));
  return scoreDrill(ctx.bundle, s, drill.team).score;
}

export function searchDrill(ctx: RaceContext, drill: Drill): DrillTargets {
  const start = startDrill(ctx, drill, SEARCH_SEED);
  const L0 = drill.startLap;
  const wet = (ctx.bundle.wetness[L0 - 1] ?? 0) > 0.5;
  const baseline = runWith(ctx, drill, start, []);
  const perCar: Record<number, { calls: Call[]; score: number }[]> = {};
  const live = start.playerDrivers.filter((d) => !start.cars[d].retired);
  for (const d of live) {
    const car = start.cars[d];
    const comps: Compound[] = wet ? ['INTERMEDIATE', 'WET'] : ['SOFT', 'MEDIUM', 'HARD'];
    const opts: { calls: Call[]; score: number }[] = [{ calls: [], score: baseline }];
    for (const c of comps) {
      if (!bestSet(car.inv, c)) continue;
      for (const lap of [L0, L0 + 1, L0 + 3]) {
        if (lap >= ctx.N - 1 || lap > L0 + drill.window - 1) continue;
        const calls = [{ d, code: car.code, lap, compound: c }];
        opts.push({ calls, score: runWith(ctx, drill, start, calls) });
      }
    }
    perCar[d] = opts.sort((a, b) => b.score - a.score);
  }
  let best = { score: baseline, calls: [] as Call[] };
  const tops = live.map((d) => perCar[d].slice(0, 3));
  const combos: Call[][] = tops.length === 2 ? tops[0].flatMap((a) => tops[1].map((b) => [...a.calls, ...b.calls])) : (tops[0] ?? []).map((a) => a.calls);
  for (const o of live.flatMap((d) => perCar[d])) if (o.score > best.score) best = o;
  for (const calls of combos) {
    if (calls.length < 2) continue;
    const score = runWith(ctx, drill, start, calls);
    if (score > best.score) best = { score, calls };
  }
  return { baseline, best: best.score, bestCalls: best.calls, stars: starTargets(baseline, best.score), difficulty: difficultyOf(drill, baseline, best.score) };
}

/**
 * One star: no worse than reality. Two: a good share of what was possible. Three: close to the
 * best found. When reality was already about the best, the stars ask you to match it.
 */
export function starTargets(baseline: number, best: number): [number, number, number] {
  const ref = Math.max(0, baseline);
  const gain = best - ref;
  if (gain < 4) return [ref - 6, ref - 2, Math.max(ref, Math.floor(best))];
  return [ref, Math.round(ref + 0.4 * gain), Math.round(ref + 0.8 * gain)];
}

/** Rookie: plenty of room above reality. Racer: some. Pro: only the exact right call will do. */
function difficultyOf(_drill: Drill, baseline: number, best: number): 1 | 2 | 3 {
  const gain = best - Math.max(0, baseline);
  return gain >= 20 ? 1 : gain >= 4 ? 2 : 3;
}

/** A drill is worth playing only if doing nothing does not already earn three stars. */
export function playable(t: DrillTargets): boolean {
  return starsFor(t.baseline, t.stars) < 3;
}

export function starsFor(score: number, stars: [number, number, number]): 0 | 1 | 2 | 3 {
  return score >= stars[2] ? 3 : score >= stars[1] ? 2 : score >= stars[0] ? 1 : 0;
}
