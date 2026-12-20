import type { Compound, RaceBundle } from '../data/types';
import { isDry } from '../data/types';
import { ruleProblems, type Rules } from './regs';

// Sporting rules the strategist has to live with: two dry compounds (unless wet tyres were used),
// a per-race limit on laps per set (Qatar 2026: 27, quali laps included), and the tyre allocation.

export const COMPOUND_PENALTY = 30;
export const SET_LIMIT_PENALTY = 30;

export interface TyreSet {
  id: string;
  compound: Compound;
  /** Laps already on the set (quali and practice laps included). */
  age: number;
  inUse?: boolean;
  /** Retired from use (taken off the car). */
  done?: boolean;
}

/** Race inventory for a car, by how far it went in qualifying. */
export function raceInventory(bundle: RaceBundle, qualiPart: 1 | 2 | 3, extraSoftUsed = 1): TyreSet[] {
  const sets: TyreSet[] = [];
  const add = (c: Compound, age: number, n: number) => {
    for (let i = 0; i < n; i++) sets.push({ id: `${c[0]}${sets.filter((s) => s.compound === c).length + 1}`, compound: c, age });
  };
  const sprint = bundle.sprintWeekend;
  add('HARD', 0, 2);
  add('MEDIUM', 0, sprint ? 2 : 2);
  add('MEDIUM', 3, 1);
  // Softs: two runs per quali part, one used set each run; Q3 cars get an extra new set.
  const softTotal = sprint ? 6 : 8;
  const usedInQuali = qualiPart === 1 ? 2 : qualiPart === 2 ? 4 : 5 + Math.max(0, extraSoftUsed - 1);
  const practice = sprint ? 1 : 2;
  const left = Math.max(1, softTotal - practice - usedInQuali + (qualiPart === 3 ? 1 : 0));
  // A car keeps its last two quali sets (used, 3 laps each); the rest went back.
  add('SOFT', 0, Math.max(0, left - 2));
  add('SOFT', 3, Math.min(2, left));
  if (bundle.wetness.some((w) => w > 0)) {
    add('INTERMEDIATE', 0, 4);
    add('WET', 0, 2);
  }
  return sets;
}

/** Make sure the inventory can cover what the car really ran (keeps AI plans legal). */
export function coverRealStints(inv: TyreSet[], stints: { compound: Compound; ageAtStart: number }[]): TyreSet[] {
  const out = inv.map((s) => ({ ...s }));
  for (const st of stints) {
    const free = out.find((s) => s.compound === st.compound && !s.inUse && s.age === st.ageAtStart && !(s as any)._claimed);
    const any = free ?? out.find((s) => s.compound === st.compound && !(s as any)._claimed);
    if (any) {
      (any as any)._claimed = true;
      any.age = st.ageAtStart;
    } else {
      const s: TyreSet = { id: `${st.compound[0]}${out.filter((x) => x.compound === st.compound).length + 1}`, compound: st.compound, age: st.ageAtStart };
      (s as any)._claimed = true;
      out.push(s);
    }
  }
  return out.map(({ _claimed, ...s }: any) => s);
}

export function usedDryCompounds(stints: { compound: Compound }[]): Set<Compound> {
  return new Set(stints.map((s) => s.compound).filter(isDry));
}

export function usedWet(stints: { compound: Compound }[]): boolean {
  return stints.some((s) => !isDry(s.compound));
}

/** True when the car has met the two-compound rule (or is exempt because wets were used). */
export function compoundRuleMet(stints: { compound: Compound }[]): boolean {
  return usedWet(stints) || usedDryCompounds(stints).size >= 2;
}

export interface Warning {
  level: 'info' | 'warn' | 'danger';
  text: string;
}

/**
 * Check a box call before it is made. Warns when the stop leaves the car still needing a second
 * dry compound (the Soft-to-Soft SC stop from the Vegas playtest), when no set of that compound
 * is left, and when a set would run past the per-set lap limit.
 */
export function checkBox(opts: {
  stints: { compound: Compound }[];
  inventory: TyreSet[];
  compound: Compound;
  lap: number;
  totalLaps: number;
  maxLapsPerSet?: number | null;
  rules?: Rules;
  code: string;
}): Warning[] {
  const w: Warning[] = [];
  const set = bestSet(opts.inventory, opts.compound);
  if (!set) {
    w.push({ level: 'danger', text: `No ${opts.compound.toLowerCase()} sets left.` });
    return w;
  }
  const after = [...opts.stints, { compound: opts.compound }];
  const remaining = opts.totalLaps - opts.lap;
  const probs = opts.rules ? ruleProblems(opts.rules, after) : compoundRuleMet(after) ? [] : ['needs a second dry compound'];
  for (const p of probs) {
    const what = p.startsWith('needs a second') ? 'a second dry compound' : p.replace('needs ', '');
    w.push({ level: 'danger', text: `${opts.code} would still need ${what}: another stop later or a ${COMPOUND_PENALTY} s penalty.` });
  }
  const counted = opts.rules?.setLimitRaceLapsOnly ? 0 : set.age;
  if (opts.maxLapsPerSet && counted + remaining > opts.maxLapsPerSet) {
    w.push({
      level: 'warn',
      text: counted
        ? `Set limit: this ${opts.compound.toLowerCase()} (${set.age} laps old) can only do ${opts.maxLapsPerSet - counted} more laps; ${remaining} remain.`
        : `Set limit: a set can do ${opts.maxLapsPerSet} race laps; ${remaining} remain.`,
    });
  }
  if (set.age > 0) w.push({ level: 'info', text: `Best set available is used (${set.age} laps).` });
  return w;
}

/** Freshest unused set of a compound. */
export function bestSet(inv: TyreSet[], c: Compound): TyreSet | undefined {
  return inv.filter((s) => s.compound === c && !s.inUse && !s.done).sort((a, b) => a.age - b.age)[0];
}

export function setsRemaining(inv: TyreSet[]): Record<string, { fresh: number; used: number }> {
  const out: Record<string, { fresh: number; used: number }> = {};
  for (const s of inv) {
    if (s.inUse || s.done) continue;
    const r = (out[s.compound] ??= { fresh: 0, used: 0 });
    if (s.age === 0) r.fresh++;
    else r.used++;
  }
  return out;
}
