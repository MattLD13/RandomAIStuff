import type { Compound, RaceBundle } from '../data/types';
import { pointsFor } from '../data/types';
import { isDry } from '../data/types';

// Sporting regulations, per season and per race, plus "what-if" rule changes the player can turn
// on for a weekend. Every rule the engine, the AI strategists and the strategy panel apply comes
// from one Rules object, kept on the race state.

export type WhatIf = 'two-stops' | 'tyre-cap' | 'free-tyres' | 'reverse-grid' | 'fastest-lap';

export interface Rules {
  season: number;
  /** Must use two dry compounds (waived once wet tyres are used). */
  twoCompounds: boolean;
  /** Minimum pit stops (Monaco 2025: two). Waived once wet tyres are used. */
  minStops: number;
  /** Most laps any set may run, or null. */
  maxLapsPerSet: number | null;
  /** The limit counts only race laps on the set (2023), not laps the set did earlier in the weekend. */
  setLimitRaceLapsOnly: boolean;
  /** One point for the fastest lap, if the car finishes in the top ten (2019 to 2024). */
  fastestLapPoint: boolean;
  /** DRS (to 2025) or the 2026 manual override. Information only: passing is set per track. */
  overtakeAid: 'DRS' | 'Overtake mode';
  /** Reverse this many of the top qualifiers (what-if). */
  reverseTop: number;
  whatIf: WhatIf[];
  /** Rules worth telling the player about at this race. */
  notes: string[];
}

export const RULE_PENALTY = 30;

/** The real rules for a race. `circuit` is the slugified OpenF1 circuit short name. */
export function realRules(season: number, circuit: string): Rules {
  const r: Rules = {
    season,
    twoCompounds: true,
    minStops: 0,
    maxLapsPerSet: null,
    setLimitRaceLapsOnly: false,
    fastestLapPoint: season >= 2019 && season <= 2024,
    overtakeAid: season >= 2026 ? 'Overtake mode' : 'DRS',
    reverseTop: 0,
    whatIf: [],
    notes: [],
  };
  // Lusail: Pirelli set limits after sidewall failures (2023: 18 laps, 2025: 25 laps). The 2026
  // figure is the one the spec gives.
  if (circuit === 'lusail') {
    const lim = season === 2023 ? 18 : season === 2025 ? 25 : season === 2026 ? 27 : null;
    if (lim) {
      r.maxLapsPerSet = lim;
      // 2023 counted race laps: 14 real stints ran 18 race laps on a set with a lap or two on it.
      r.setLimitRaceLapsOnly = season === 2023;
      r.notes.push(season === 2023 ? `Max ${lim} race laps on any set.` : `Max ${lim} laps on any set, quali laps included.`);
    }
  }
  // Monaco 2025: at least two stops (three sets) in a dry race.
  if (circuit === 'monte-carlo' && season === 2025) {
    r.minStops = 2;
    r.notes.push('At least two pit stops in a dry race.');
  }
  if (r.fastestLapPoint) r.notes.push('A point for the fastest lap if the car finishes in the top ten.');
  return r;
}

export const WHAT_IFS: { id: WhatIf; label: string; text: string }[] = [
  { id: 'two-stops', label: 'Two-stop rule', text: 'Every car must stop at least twice (the Monaco 2025 rule, everywhere).' },
  { id: 'tyre-cap', label: 'Tyre life cap', text: 'No set may run more than a third of the race (the Qatar 2023 problem).' },
  { id: 'free-tyres', label: 'Free tyres', text: 'No two-compound rule: one stint on one set is legal.' },
  { id: 'reverse-grid', label: 'Reverse grid', text: 'The top ten qualifiers start in reverse order.' },
  { id: 'fastest-lap', label: 'Fastest lap point', text: 'One point for the fastest lap, top ten finishers only.' },
];

export function withWhatIf(base: Rules, ids: WhatIf[], totalLaps: number): Rules {
  const r: Rules = { ...base, notes: [...base.notes], whatIf: [...ids] };
  for (const id of ids) {
    if (id === 'two-stops') r.minStops = Math.max(r.minStops, 2);
    if (id === 'tyre-cap') {
      const cap = Math.ceil(totalLaps / 3) + 1;
      r.maxLapsPerSet = Math.min(r.maxLapsPerSet ?? cap, cap);
    }
    if (id === 'free-tyres') r.twoCompounds = false;
    if (id === 'reverse-grid') r.reverseTop = 10;
    if (id === 'fastest-lap') r.fastestLapPoint = true;
  }
  if (ids.length) r.notes.unshift(`What-if rules: ${ids.map((i) => WHAT_IFS.find((w) => w.id === i)!.label).join(', ')}.`);
  return r;
}

function usedWet(stints: { compound: Compound }[]) {
  return stints.some((s) => !isDry(s.compound));
}

/** Rule problems for a car that has run these stints (each stint after the first is one stop). */
export function ruleProblems(rules: Rules, stints: { compound: Compound }[]): string[] {
  const out: string[] = [];
  if (usedWet(stints)) return out;
  if (rules.twoCompounds && new Set(stints.map((s) => s.compound)).size < 2) out.push('needs a second dry compound');
  const stops = stints.length - 1;
  if (stops < rules.minStops) out.push(`needs ${rules.minStops - stops} more stop${rules.minStops - stops > 1 ? 's' : ''}`);
  return out;
}

export const rulesMet = (rules: Rules, stints: { compound: Compound }[]) => ruleProblems(rules, stints).length === 0;

/** Starting order after a reverse-grid rule. */
export function applyReverseGrid(grid: number[], top: number): number[] {
  if (!top) return grid;
  const n = Math.min(top, grid.length);
  return [...grid.slice(0, n).reverse(), ...grid.slice(n)];
}

export function circuitSlug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** The driver who set the real fastest green lap (measured laps only, not filled ones). */
export function realFastestLap(b: RaceBundle): number | null {
  let best = Infinity;
  let who: number | null = null;
  for (const [d, dl] of Object.entries(b.laps)) {
    dl.t.forEach((t, i) => {
      if (t == null || dl.filled?.[i] || b.status[i] !== 'G' || (dl.kind[i] !== 'normal' && dl.kind[i] !== 'restart')) return;
      if (t < best) {
        best = t;
        who = Number(d);
      }
    });
  }
  return who;
}


/** Points a driver really scored under that season's rules (fastest-lap point included). */
export function realPointsOf(b: RaceBundle, d: number): number {
  const pos = b.classification.find((c) => c.driver === d)?.position ?? null;
  const fl = realRules(b.year, circuitSlug(b.circuit)).fastestLapPoint && realFastestLap(b) === d && pos != null && pos <= 10;
  return pointsFor(pos) + (fl ? 1 : 0);
}
