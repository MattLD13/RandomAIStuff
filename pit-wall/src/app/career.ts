import type { DrillEntry } from '../data/types';
import type { DrillBest } from './store';

// The drill career: start in the oldest season and earn stars to open the next. Plus a daily
// drill (the same one for the whole day, same luck on every try) with a streak.

/** Stars needed in a season to open the next one. */
export const UNLOCK_STARS = 24;
/** Shot clock per lap in a drill, and once the calls are used up. */
export const LAP_MS = 12000;
export const LAP_MS_NO_CALLS = 3500;
export const TIMEOUTS = 2;
export const TIMEOUT_MS = 30000;

export const seasonsOf = (drills: DrillEntry[]) => [...new Set(drills.map((d) => d.year))].sort();

export function seasonStars(drills: DrillEntry[], bests: Record<string, DrillBest>, year: number) {
  const ds = drills.filter((d) => d.year === year);
  return { got: ds.reduce((a, d) => a + (bests[d.id]?.stars ?? 0), 0), max: ds.length * 3, count: ds.length };
}

export function unlockedSeasons(drills: DrillEntry[], bests: Record<string, DrillBest>): Set<number> {
  const out = new Set<number>();
  const years = seasonsOf(drills);
  for (let i = 0; i < years.length; i++) {
    if (i === 0) out.add(years[i]);
    else if (seasonStars(drills, bests, years[i - 1]).got >= UNLOCK_STARS) out.add(years[i]);
    else break;
  }
  return out;
}

export const today = () => new Date().toISOString().slice(0, 10);

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Today's drill: any season, a real decision (some gain possible), same all day. */
export function dailyDrill(drills: DrillEntry[], date = today()): DrillEntry | null {
  const pool = drills.filter((d) => d.targets.best - Math.max(0, d.targets.baseline) >= 4);
  const list = pool.length ? pool : drills;
  return list.length ? list[hash(date) % list.length] : null;
}

export const dailySeed = (date = today()) => hash(`seed:${date}`) % 1_000_000_007;

interface DailyState {
  last: string | null;
  streak: number;
  done: Record<string, number>;
}

const KEY = 'pitwall.daily';

export function readDaily(): DailyState {
  try {
    return { last: null, streak: 0, done: {}, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') };
  } catch {
    return { last: null, streak: 0, done: {} };
  }
}

/** Record a finished daily drill; the streak counts days in a row with a daily played. */
export function recordDaily(stars: number, date = today()): DailyState {
  const st = readDaily();
  const yesterday = new Date(Date.parse(date) - 86400000).toISOString().slice(0, 10);
  if (st.last !== date) st.streak = st.last === yesterday ? st.streak + 1 : 1;
  st.last = date;
  st.done[date] = Math.max(st.done[date] ?? 0, stars);
  localStorage.setItem(KEY, JSON.stringify(st));
  return st;
}

/** A random open drill, preferring ones without three stars yet. */
export function quickDrill(drills: DrillEntry[], bests: Record<string, DrillBest>, open: Set<number>): DrillEntry | null {
  const pool = drills.filter((d) => open.has(d.year));
  const fresh = pool.filter((d) => (bests[d.id]?.stars ?? 0) < 3);
  const list = fresh.length ? fresh : pool;
  return list.length ? list[Math.floor(Math.random() * list.length)] : null;
}

/** The next drill after this one in career order (same season, then the next). */
export function nextDrill(drills: DrillEntry[], id: string, open: Set<number>): DrillEntry | null {
  const order = drills.filter((d) => open.has(d.year)).sort((a, b) => a.year - b.year || a.round - b.round || a.startLap - b.startLap);
  const i = order.findIndex((d) => d.id === id);
  return i >= 0 && i + 1 < order.length ? order[i + 1] : null;
}
