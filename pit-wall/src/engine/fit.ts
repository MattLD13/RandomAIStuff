import type { Compound, CompoundModel, DriverLaps, FittedModel, LapStatus, StintInfo, TrackConfig } from '../data/types';
import { DRY, isDry } from '../data/types';
import { CLIFF_PRIOR, FUEL_PER_LAP, OFFSET_PRIOR, WEAR_PRIOR, WET_MODELS, fuelTime } from './model';
import { clamp, linfit, median, quantile, robustSd, round3, weightedMedian } from './stats';

// Fit the race's model from its real laps: tyre offsets and wear (blended 50/50 with priors),
// each driver's fuel-corrected Medium-equivalent base pace, pit loss, warm-up and SC/VSC pace.

export interface FitInput {
  totalLaps: number;
  drivers: number[];
  laps: Record<number, DriverLaps>;
  stints: Record<number, StintInfo[]>;
  pits: Record<number, { lap: number; stopTime: number | null; laneTime: number | null }[]>;
  status: LapStatus[];
  wetness: number[];
  track: TrackConfig;
  /** This circuit's fitted wear and offsets from earlier seasons, used as the prior when given. */
  trackPrior?: TrackPrior;
}

export interface TrackPrior {
  wear: Partial<Record<Compound, number>>;
  offset: Partial<Record<Compound, number>>;
  /** Earlier races it comes from. */
  races: string[];
}

export interface LapRef {
  driver: number;
  lap: number;
  t: number;
  compound: Compound;
  stintLap: number;
  age: number;
}

export function stintAt(stints: StintInfo[] | undefined, lap: number): StintInfo | undefined {
  return stints?.find((s) => lap >= s.startLap && lap <= s.endLap);
}

/** Median of normal green laps on each lap: the yardstick for the 103% rule. */
export function lapMedians(input: FitInput): number[] {
  const out: number[] = [];
  for (let L = 1; L <= input.totalLaps; L++) {
    const ts: number[] = [];
    for (const d of input.drivers) {
      const dl = input.laps[d];
      const t = dl?.t[L - 1];
      if (t != null && dl.kind[L - 1] === 'normal') ts.push(t);
    }
    out.push(ts.length ? median(ts) : NaN);
  }
  return out;
}

export function cleanLaps(input: FitInput): LapRef[] {
  const med = lapMedians(input);
  const out: LapRef[] = [];
  for (const d of input.drivers) {
    const dl = input.laps[d];
    if (!dl) continue;
    for (let L = 2; L <= input.totalLaps; L++) {
      const t = dl.t[L - 1];
      if (t == null || dl.kind[L - 1] !== 'normal') continue;
      if (input.status[L - 1] !== 'G' || input.status[L - 2] !== 'G') continue;
      if ((input.wetness[L - 1] ?? 0) > 0.05) continue;
      if (!(t <= 1.03 * med[L - 1])) continue;
      const st = stintAt(input.stints[d], L);
      if (!st || !isDry(st.compound)) continue;
      const stintLap = L - st.startLap;
      if (stintLap < 1) continue;
      out.push({ driver: d, lap: L, t, compound: st.compound, stintLap, age: st.ageAtStart + stintLap });
    }
  }
  return out;
}

const PRIOR_WARMUP: [number, number, number] = [1.0, 0.4, 0.1];

export function fitModel(input: FitInput): FittedModel {
  const N = input.totalLaps;
  const clean = cleanLaps(input);
  const fc = (r: LapRef) => r.t - fuelTime(r.lap, N);

  // 1. Within-stint wear slopes (stint laps 3+ to skip warm-up), one per stint.
  const slopes: Record<string, { v: number[]; w: number[] }> = {};
  const byStint = new Map<string, LapRef[]>();
  for (const r of clean) {
    if (r.stintLap < 3) continue;
    const st = stintAt(input.stints[r.driver], r.lap)!;
    const k = `${r.driver}:${st.startLap}`;
    if (!byStint.has(k)) byStint.set(k, []);
    byStint.get(k)!.push(r);
  }
  for (const rs of byStint.values()) {
    if (rs.length < 5) continue;
    const { slope } = linfit(rs.map((r) => r.age), rs.map(fc));
    const c = rs[0].compound;
    (slopes[c] ??= { v: [], w: [] }).v.push(clamp(slope, -0.05, 0.3));
    slopes[c].w.push(rs.length);
  }

  const raw: FittedModel['fit']['raw'] = {};
  const wear: Record<string, number> = {};
  for (const c of DRY) {
    const s = slopes[c];
    const prior = input.trackPrior?.wear[c] ?? WEAR_PRIOR[c as 'SOFT'];
    const r = s && s.v.length >= 2 ? weightedMedian(s.v, s.w) : null;
    raw[c] = { wear: r == null ? null : round3(r), offset: null, n: s?.v.length ?? 0 };
    wear[c] = r == null ? prior : 0.5 * r + 0.5 * prior;
  }
  // Never below 40% of the prior (fuel and track evolution flatten the raw slopes), and
  // enforce Soft wear > Medium > Hard.
  for (const c of DRY) wear[c] = Math.max(wear[c], 0.4 * WEAR_PRIOR[c as 'SOFT']);
  wear.MEDIUM = clamp(wear.MEDIUM, 0.02, 0.2);
  if (wear.SOFT <= wear.MEDIUM + 0.008) wear.SOFT = wear.MEDIUM + 0.015;
  if (wear.HARD >= wear.MEDIUM - 0.008) wear.HARD = Math.max(0.008, wear.MEDIUM - 0.015);

  // Warm-up: track override, else prior blended with what stint laps 1-2 show.
  let warmup: [number, number, number] = input.track.warmup ?? PRIOR_WARMUP;

  // 2. Compound offsets from per-driver intercepts, then base pace.
  const intercept = (r: LapRef) => fc(r) - wear[r.compound] * r.age - (r.stintLap <= 2 ? warmup[r.stintLap] : 0);
  const perDriver: Record<number, Partial<Record<Compound, number[]>>> = {};
  for (const r of clean) ((perDriver[r.driver] ??= {})[r.compound] ??= []).push(intercept(r));
  const I: Record<number, Partial<Record<Compound, number>>> = {};
  for (const [d, cs] of Object.entries(perDriver)) {
    I[+d] = {};
    for (const [c, xs] of Object.entries(cs)) if (xs!.length >= 3) I[+d][c as Compound] = median(xs!);
  }
  const offset: Record<string, number> = { MEDIUM: 0 };
  for (const c of ['SOFT', 'HARD'] as const) {
    const diffs: number[] = [];
    for (const d of Object.keys(I)) {
      const a = I[+d][c];
      const m = I[+d].MEDIUM;
      if (a != null && m != null) diffs.push(a - m);
    }
    const r = diffs.length >= 3 ? median(diffs) : null;
    raw[c]!.offset = r == null ? null : round3(r);
    const op = input.trackPrior?.offset[c] ?? OFFSET_PRIOR[c];
    offset[c] = r == null ? op : 0.5 * r + 0.5 * op;
  }
  // Chain Soft <-> Hard when nobody ran the Medium.
  if (raw.SOFT!.offset == null && raw.HARD!.offset == null) {
    const diffs: number[] = [];
    for (const d of Object.keys(I)) {
      const s = I[+d].SOFT;
      const h = I[+d].HARD;
      if (s != null && h != null) diffs.push(h - s);
    }
    if (diffs.length >= 3) {
      const gap = 0.5 * median(diffs) + 0.5 * (OFFSET_PRIOR.HARD - OFFSET_PRIOR.SOFT);
      offset.SOFT = -gap * 0.55;
      offset.HARD = gap * 0.45;
    }
  }
  offset.SOFT = Math.min(offset.SOFT, -0.1);
  offset.HARD = Math.max(offset.HARD, 0.1);

  // Cliffs: priors scaled by how much harder or softer this track is on tyres, never shorter
  // than the long stints teams really ran.
  const stintEnds: Record<string, number[]> = {};
  for (const d of input.drivers)
    for (const s of input.stints[d] ?? [])
      if (isDry(s.compound)) (stintEnds[s.compound] ??= []).push(s.ageAtStart + s.endLap - s.startLap);
  const compounds = {} as Record<Compound, CompoundModel>;
  for (const c of DRY) {
    const p = c as 'SOFT';
    const scale = clamp(WEAR_PRIOR[p] / wear[c], 0.75, 1.35);
    const longest = stintEnds[c]?.length ? quantile(stintEnds[c], 0.9) * 0.95 : 0;
    compounds[c] = {
      offset: round3(offset[c]),
      wear: round3(wear[c]),
      cliff: Math.round(Math.max(CLIFF_PRIOR[p] * scale, longest)),
    };
  }
  compounds.INTERMEDIATE = WET_MODELS.INTERMEDIATE;
  compounds.WET = WET_MODELS.WET;

  const tyreTerm = (r: LapRef) =>
    compounds[r.compound].offset + compounds[r.compound].wear * r.age + (r.stintLap <= 2 ? warmup[r.stintLap] : 0);

  const basePace: Record<number, number> = {};
  const residualSd: Record<number, number> = {};
  const byDriver: Record<number, LapRef[]> = {};
  for (const r of clean) (byDriver[r.driver] ??= []).push(r);
  const allBase: number[] = [];
  for (const d of input.drivers) {
    const rs = byDriver[d] ?? [];
    if (rs.length < 3) continue;
    const xs = rs.map((r) => fc(r) - tyreTerm(r));
    basePace[d] = median(xs);
    allBase.push(basePace[d]);
    residualSd[d] = round3(clamp(robustSd(xs) || 0.3, 0.1, 0.8));
  }
  // Drivers with too few clean laps (early retirements): slowest-quartile pace.
  const fallback = allBase.length ? quantile(allBase, 0.75) : 90;
  for (const d of input.drivers) {
    if (basePace[d] == null) {
      basePace[d] = fallback;
      residualSd[d] = 0.35;
    }
    basePace[d] = round3(basePace[d]);
  }

  // Warm-up from data when the track has no override: residuals on stint laps 1 and 2.
  if (!input.track.warmup) {
    const w: number[][] = [[], []];
    for (const r of clean) {
      if (r.stintLap === 1 || r.stintLap === 2) {
        const res = fc(r) - basePace[r.driver] - compounds[r.compound].offset - compounds[r.compound].wear * r.age;
        w[r.stintLap - 1].push(res);
      }
    }
    const w1 = w[0].length >= 5 ? clamp(median(w[0]), 0, 2) : PRIOR_WARMUP[1];
    const w2 = w[1].length >= 5 ? clamp(median(w[1]), 0, 1) : PRIOR_WARMUP[2];
    warmup = [PRIOR_WARMUP[0], round3(0.5 * w1 + 0.5 * PRIOR_WARMUP[1]), round3(0.5 * w2 + 0.5 * PRIOR_WARMUP[2])];
  }

  // 3. Pit loss: in lap + out lap minus two expected laps, green-flag stops only.
  const losses: number[] = [];
  const stationary: number[] = [];
  const lanes: number[] = [];
  for (const d of input.drivers) {
    const dl = input.laps[d];
    for (const p of input.pits[d] ?? []) {
      if (p.stopTime != null && p.stopTime > 1.5 && p.stopTime < 6) stationary.push(p.stopTime);
      if (p.laneTime != null && p.laneTime > 12 && p.laneTime < 40) lanes.push(p.laneTime);
      // Against the driver's own laps either side, so no model error leaks in:
      // in + out - (lap before + second lap after), minus the out-lap warm-up the sim adds.
      const L = p.lap;
      if (!dl || L < 3 || L + 2 > N) continue;
      const [tb, tin, tout, ta] = [dl.t[L - 2], dl.t[L - 1], dl.t[L], dl.t[L + 1]];
      if (tb == null || tin == null || tout == null || ta == null) continue;
      if ([L - 1, L, L + 1, L + 2].some((x) => input.status[x - 1] !== 'G')) continue;
      if (dl.kind[L - 1] !== 'in' || dl.kind[L] !== 'out' || dl.kind[L - 2] !== 'normal' || dl.kind[L + 1] !== 'normal') continue;
      const loss = tin + tout - tb - ta - warmup[0] + warmup[2];
      if (loss > 5 && loss < 60) losses.push(loss);
    }
  }

  const neutralMedian = (kind: LapStatus) => {
    const ts: number[] = [];
    for (let L = 2; L <= N; L++) {
      // Skip the lap the period started on: it is partly green.
      if (input.status[L - 1] !== kind || input.status[L - 2] !== kind) continue;
      for (const d of input.drivers) {
        const dl = input.laps[d];
        const t = dl?.t[L - 1];
        if (t != null && dl.kind[L - 1] === 'neutral') ts.push(t);
      }
    }
    return ts.length ? median(ts) : NaN;
  };

  const med = lapMedians(input).filter((x, i) => Number.isFinite(x) && input.status[i] === 'G' && i > 0);
  const fieldMedian = med.length ? median(med) : fallback + 1;
  const sc = neutralMedian('SC');
  const vsc = neutralMedian('VSC');

  return {
    fuelPerLap: FUEL_PER_LAP,
    compounds,
    basePace,
    residualSd,
    fieldMedian: round3(fieldMedian),
    pitLoss: round3(losses.length >= 3 ? median(losses) : lanes.length ? median(lanes) * 0.85 : 21),
    stationary: round3(stationary.length >= 3 ? median(stationary) : 2.4),
    warmup,
    scLap: round3(Number.isFinite(sc) ? sc : fieldMedian * 1.4),
    vscLap: round3(Number.isFinite(vsc) ? vsc : fieldMedian * 1.3),
    fit: { cleanLaps: clean.length, raw, priorFrom: input.trackPrior?.races ?? [] },
  };
}
