import type { Compound, LapKind, LapStatus, RaceBundle } from '../data/types';
import { ageTyre, freshTyre, modelLap, pitLossFactor, type TyreState } from './model';
import { median } from './stats';

// Everything derived once from a bundle: each car's real tyre state lap by lap, the model's
// prediction for that state, and the residual (real minus model). The sim adds a residual to its
// own model lap, so a car doing exactly what really happened reproduces its real lap.

/** Share of the pit-lane loss that falls on the in lap (the rest is on the out lap). */
export const IN_SHARE = 0.45;

/** Wear per lap relative to green running. */
export const WEAR_SCALE: Record<LapStatus, number> = { G: 1, SC: 0.3, VSC: 0.5, RED: 0 };

export type SimKind = 'lap1' | 'normal' | 'in' | 'out' | 'inout' | 'neutral' | 'restart' | 'red';

export interface RaceContext {
  bundle: RaceBundle;
  N: number;
  drivers: number[];
  driverIndex: Record<number, number>;
  /** Real tyre state at the start of each lap (index lap-1). */
  realTyre: Record<number, TyreState[]>;
  /** Real stint start lap for each lap, to tell whether a sim car is on the same set. */
  realStintStart: Record<number, number[]>;
  /** Real lap residuals (real lap minus model lap for the real state). */
  resid: Record<number, (number | null)[]>;
  /** Real cumulative time at the end of each lap. */
  realCum: Record<number, number[]>;
  /** Real running order at the end of each lap. */
  realOrder: number[][];
  /** Median real lap on each lap among cars on neutral laps (SC/VSC/red reference). */
  neutralRef: number[];
  /** Median residual for each kind on each lap, and over the whole race. */
  kindLapResid: Record<string, number>;
  kindResid: Record<string, number>;
  /** Real stops: driver -> [{ lap, compound after or null if no tyre change }]. */
  realStops: Record<number, { lap: number; compound: Compound | null }[]>;
  /** Real grid slot (0-based) by driver. */
  realGridSlot: Record<number, number>;
}

export function simKindFromReal(k: LapKind): SimKind {
  return k === 'outlier' ? 'normal' : k;
}

export function pitExtra(ctx: RaceContext, kind: SimKind, status: LapStatus): number {
  const loss = ctx.bundle.model.pitLoss * pitLossFactor(status);
  if (kind === 'in') return loss * IN_SHARE;
  if (kind === 'out') return loss * (1 - IN_SHARE);
  if (kind === 'inout') return loss;
  return 0;
}

/** The model's lap for a car in a state, before any residual. */
export function lapModel(
  ctx: RaceContext,
  d: number,
  L: number,
  tyre: TyreState,
  kind: SimKind,
  paceDelta: number,
): number {
  const b = ctx.bundle;
  const status = b.status[L - 1] ?? 'G';
  if (status !== 'G' || kind === 'red') {
    const ref = ctx.neutralRef[L - 1];
    return ref + pitExtra(ctx, kind, status);
  }
  const t = modelLap(b.model, b.track, d, L, ctx.N, tyre, b.wetness[L - 1] ?? 0, paceDelta);
  return t + pitExtra(ctx, kind, 'G');
}

export function buildContext(bundle: RaceBundle): RaceContext {
  const N = bundle.totalLaps;
  const drivers = bundle.drivers.map((d) => d.number);
  const realTyre: Record<number, TyreState[]> = {};
  const realStintStart: Record<number, number[]> = {};
  const resid: Record<number, (number | null)[]> = {};
  const realCum: Record<number, number[]> = {};
  const realStops: RaceContext['realStops'] = {};

  // Neutral-lap reference: median real time on each lap among cars on neutral laps.
  const neutralRef: number[] = [];
  for (let L = 1; L <= N; L++) {
    const ts: number[] = [];
    for (const d of drivers) {
      const dl = bundle.laps[d];
      const t = dl?.t[L - 1];
      if (t != null && (dl.kind[L - 1] === 'neutral' || dl.kind[L - 1] === 'red')) ts.push(t);
    }
    const st = bundle.status[L - 1];
    neutralRef.push(ts.length ? median(ts) : st === 'SC' ? bundle.model.scLap : st === 'VSC' ? bundle.model.vscLap : bundle.model.fieldMedian);
  }

  const partial: RaceContext = {
    bundle,
    N,
    drivers,
    driverIndex: Object.fromEntries(drivers.map((d, i) => [d, i])),
    realTyre,
    realStintStart,
    resid,
    realCum,
    realOrder: [],
    neutralRef,
    kindLapResid: {},
    kindResid: {},
    realStops,
    realGridSlot: Object.fromEntries(bundle.grid.map((d, i) => [d, i])),
  };

  for (const d of drivers) {
    const dl = bundle.laps[d];
    const stints = bundle.stints[d] ?? [];
    const n = dl?.t.length ?? 0;
    const tyres: TyreState[] = [];
    const starts: number[] = [];
    let cur: TyreState | null = null;
    let curStart = 0;
    for (let L = 1; L <= n; L++) {
      const st = stints.find((s) => L >= s.startLap && L <= s.endLap) ?? stints[stints.length - 1];
      if (!st) break;
      if (!cur || st.startLap !== curStart) {
        cur = freshTyre(bundle.model, st.compound, st.ageAtStart);
        curStart = st.startLap;
      }
      tyres.push(cur);
      starts.push(curStart);
      cur = ageTyre(bundle.model, cur, 0, WEAR_SCALE[bundle.status[L - 1] ?? 'G']);
    }
    realTyre[d] = tyres;
    realStintStart[d] = starts;

    const r: (number | null)[] = [];
    let cum = 0;
    const cums: number[] = [];
    for (let L = 1; L <= n; L++) {
      const t = dl.t[L - 1];
      const tyre = tyres[L - 1];
      if (t == null || !tyre) {
        r.push(null);
        cums.push(NaN);
        continue;
      }
      cum += t;
      cums.push(cum);
      r.push(t - lapModel(partial, d, L, tyre, simKindFromReal(dl.kind[L - 1]), 0));
    }
    resid[d] = r;
    realCum[d] = cums;

    // Real stops: in-lap and the compound fitted (null when the set was not changed).
    const stops: { lap: number; compound: Compound | null }[] = [];
    for (const p of bundle.pits[d] ?? []) {
      const after = stints.find((s) => s.startLap === p.lap + 1);
      stops.push({ lap: p.lap, compound: after ? after.compound : null });
    }
    realStops[d] = stops;
  }

  // Real order at the end of each lap (by laps then time).
  for (let L = 1; L <= N; L++) {
    const running = drivers.filter((d) => Number.isFinite(realCum[d]?.[L - 1]));
    running.sort((a, b) => realCum[a][L - 1] - realCum[b][L - 1]);
    partial.realOrder.push(running);
  }

  // Residual medians by kind, per lap and over the race.
  const byKind: Record<string, number[]> = {};
  const byKindLap: Record<string, number[]> = {};
  for (const d of drivers) {
    const dl = bundle.laps[d];
    resid[d].forEach((x, i) => {
      if (x == null) return;
      const k = simKindFromReal(dl.kind[i]);
      const st = bundle.status[i];
      (byKind[`${k}:${st}`] ??= []).push(x);
      (byKindLap[`${k}:${i + 1}`] ??= []).push(x);
    });
  }
  for (const [k, xs] of Object.entries(byKind)) partial.kindResid[k] = xs.length >= 3 ? median(xs) : 0;
  for (const [k, xs] of Object.entries(byKindLap)) if (xs.length >= 3) partial.kindLapResid[k] = median(xs);
  return partial;
}

/**
 * Residual for a sim lap. The real residual when the sim lap is the same kind of lap as the
 * real one; otherwise a stand-in: the driver's nearest normal lap for a normal lap, or the
 * field's median for that kind of lap.
 */
export function residualFor(ctx: RaceContext, d: number, L: number, kind: SimKind, onReal = true): { r: number; real: boolean } {
  const dl = ctx.bundle.laps[d];
  const res = ctx.resid[d];
  const rk = dl?.kind[L - 1];
  // A neutralised lap's real time says where the car was in the queue (or that it was unlapping),
  // not how fast it was. Off the real timeline it runs a typical lap and the queue places it.
  const typicalNeutral = kind === 'neutral' && !onReal;
  if (rk != null && !typicalNeutral && res?.[L - 1] != null && simKindFromReal(rk) === kind) return { r: res[L - 1]!, real: true };
  if (kind === 'normal' && res) {
    for (let k = 1; k <= 6; k++) {
      for (const j of [L - k, L + k]) {
        if (j >= 2 && j <= res.length && res[j - 1] != null && dl.kind[j - 1] === 'normal') return { r: res[j - 1]!, real: false };
      }
    }
    return { r: 0, real: false };
  }
  const st = ctx.bundle.status[L - 1] ?? 'G';
  const lapK = ctx.kindLapResid[`${kind}:${L}`];
  if (lapK != null) return { r: lapK, real: false };
  return { r: ctx.kindResid[`${kind}:${st}`] ?? 0, real: false };
}
