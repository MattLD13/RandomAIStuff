import { describe, expect, it } from 'vitest';
import type { DrillEntry } from '../src/data/types';
import { UNLOCK_STARS, dailyDrill, nextDrill, unlockedSeasons } from '../src/app/career';
import { buildContext } from '../src/engine/context';
import { findDrills } from '../src/engine/drills';
import { playable, searchDrill, starTargets, starsFor } from '../src/engine/drillsearch';
import type { DrillBest } from '../src/app/store';
import { load } from './helpers';

const entry = (id: string, year: number, round: number, best = 20): DrillEntry => ({
  id,
  raceId: `${year}-${round}`,
  race: 'X',
  startLap: 10,
  team: 'T',
  kind: 'SC',
  title: id,
  brief: '',
  window: 6,
  maxCalls: 3,
  year,
  round,
  targets: { baseline: -10, best, bestCalls: [], stars: [0, 8, 16], difficulty: 2 },
});
const best = (id: string, stars: number): DrillBest => ({ drillId: id, score: 0, pointsGained: 0, positionsGained: 0, stars, when: 0, attempts: 1 });

describe('drill loop', () => {
  it('star targets: match reality for one, most of the possible gain for three', () => {
    expect(starTargets(-50, 100)).toEqual([0, 40, 80]);
    // Reality was already about the best: the stars ask you to match it.
    expect(starTargets(-30, 2)).toEqual([-6, -2, 2]);
    expect(starsFor(85, [0, 40, 80])).toBe(3);
    expect(starsFor(39, [0, 40, 80])).toBe(1);
    expect(starsFor(-1, [0, 40, 80])).toBe(0);
  });

  it('drops drills that doing nothing already wins', () => {
    expect(playable({ baseline: 5, best: 5, bestCalls: [], stars: starTargets(5, 5), difficulty: 3 })).toBe(false);
    expect(playable({ baseline: -40, best: 10, bestCalls: [], stars: starTargets(-40, 10), difficulty: 2 })).toBe(true);
  });

  it('every shipped drill needs a call for three stars', async () => {
    const { readFileSync } = await import('node:fs');
    const drills: DrillEntry[] = JSON.parse(readFileSync(new URL('../public/data/drills.json', import.meta.url), 'utf8'));
    expect(drills.length).toBeGreaterThan(100);
    for (const d of drills) expect(playable(d.targets)).toBe(true);
    for (const y of new Set(drills.map((d) => d.year))) expect(drills.filter((d) => d.year === y).length * 3).toBeGreaterThanOrEqual(UNLOCK_STARS * 2);
  });

  it('opens the next season after enough stars', () => {
    const drills = [...Array.from({ length: 10 }, (_, i) => entry(`a${i}`, 2023, i + 1)), entry('b0', 2024, 1)];
    expect([...unlockedSeasons(drills, {})]).toEqual([2023]);
    const bests = Object.fromEntries(drills.slice(0, 8).map((d) => [d.id, best(d.id, 3)]));
    expect(8 * 3).toBeGreaterThanOrEqual(UNLOCK_STARS);
    expect([...unlockedSeasons(drills, bests)]).toEqual([2023, 2024]);
    expect(nextDrill(drills, 'a9', new Set([2023]))).toBeNull();
    expect(nextDrill(drills, 'a9', new Set([2023, 2024]))?.id).toBe('b0');
  });

  it('the daily drill is the same all day and offers a real decision', () => {
    const drills = [entry('flat', 2023, 1, 0), entry('good', 2023, 2, 30), entry('good2', 2024, 1, 50)];
    const a = dailyDrill(drills, '2026-12-20');
    expect(a?.id).toBe(dailyDrill(drills, '2026-12-20')?.id);
    expect(a?.id).not.toBe('flat');
  });

  it('the search finds a better call than reality at the Vegas 2026 safety car', () => {
    const b = load('2026-21-las-vegas');
    const ctx = buildContext(b);
    const d = findDrills(b, ctx).find((x) => x.startLap === 19)!;
    const t = searchDrill(ctx, d);
    expect(t.best).toBeGreaterThan(0);
    expect(t.bestCalls.length).toBeGreaterThan(0);
    expect(t.stars[0]).toBe(0);
    expect(t.stars[2]).toBeLessThanOrEqual(t.best);
  });
});
