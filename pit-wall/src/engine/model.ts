import type { Compound, CompoundModel, FittedModel, TrackConfig } from '../data/types';
import { clamp } from './stats';

// The lap-time model. One function, `modelLap`, gives the expected lap for a car in a given
// state. The race sim adds each car's real per-lap residual on top, so a car whose state matches
// what really happened reproduces its real lap exactly.

export const FUEL_PER_LAP = 0.035;

export const WEAR_PRIOR: Record<'SOFT' | 'MEDIUM' | 'HARD', number> = { SOFT: 0.08, MEDIUM: 0.05, HARD: 0.03 };
export const CLIFF_PRIOR: Record<'SOFT' | 'MEDIUM' | 'HARD', number> = { SOFT: 22, MEDIUM: 32, HARD: 45 };
export const OFFSET_PRIOR: Record<Compound, number> = {
  SOFT: -0.5,
  MEDIUM: 0,
  HARD: 0.4,
  INTERMEDIATE: 0,
  WET: 0,
};

/** Default wet-tyre models. Their pace comes from the wetness term, not the offset. */
export const WET_MODELS: Record<'INTERMEDIATE' | 'WET', CompoundModel> = {
  INTERMEDIATE: { offset: 0, wear: 0.06, cliff: 30 },
  WET: { offset: 0, wear: 0.05, cliff: 35 },
};

export type PaceMode = 'push' | 'normal' | 'manage';

export const MODE_DELTA: Record<PaceMode, number> = { push: -0.3, normal: 0, manage: 0.4 };

/**
 * Pace target as a lap delta in seconds (-0.3 push ... +0.4 manage). Returns the wear and
 * cliff multipliers for it: push = wear x1.5, cliff x0.85; manage = wear x0.65, cliff x1.25.
 */
export function paceEffect(delta: number): { delta: number; wear: number; cliff: number } {
  const d = clamp(delta, -0.3, 0.4);
  if (d <= 0) {
    const f = d / -0.3;
    return { delta: d, wear: 1 + 0.5 * f, cliff: 1 - 0.15 * f };
  }
  const f = d / 0.4;
  return { delta: d, wear: 1 - 0.35 * f, cliff: 1 + 0.25 * f };
}

/** Extra time past the cliff: 0.12 e + 0.03 e^2 for e laps past it. */
export function cliffPenalty(lifeUsed: number, cliff: number): number {
  const e = lifeUsed - cliff;
  return e > 0 ? 0.12 * e + 0.03 * e * e : 0;
}

/** Pace penalty for running a compound on a track that is this wet (0 dry ... 1 full wet). */
export function wetPenalty(c: Compound, w: number): number {
  if (c === 'INTERMEDIATE') return 5.5 * (1 - w) * (1 - w) + 0.6 * Math.max(0, w - 0.85) * 10;
  if (c === 'WET') return 8 * (1 - w) * (1 - w) + 1.2;
  // Slicks: cheap in a light damp patch, hopeless once the field is on inters.
  return 12 * w * w + 3 * w;
}

export function grainingPenalty(track: TrackConfig, c: Compound, stintLap: number): number {
  const g = track.graining?.[c];
  if (!g) return 0;
  const [a, b, peak] = g;
  if (stintLap < a || stintLap > b) return 0;
  const mid = (a + b) / 2;
  const half = (b - a) / 2 + 1;
  return peak * (1 - Math.abs(stintLap - mid) / half);
}

/** Tyre state the model needs. degSum and life are accumulated lap by lap by the sim. */
export interface TyreState {
  compound: Compound;
  /** Laps on this set in this stint (0 = out lap or the start lap). */
  stintLap: number;
  /** Accumulated linear degradation in seconds. */
  degSum: number;
  /** Tyre life used, in laps scaled by the cliff multiplier of the mode used. */
  life: number;
}

export function warmupFor(model: FittedModel, track: TrackConfig): [number, number, number] {
  return track.warmup ?? model.warmup;
}

export function compoundModel(model: FittedModel, c: Compound): CompoundModel {
  return model.compounds[c] ?? (c === 'INTERMEDIATE' || c === 'WET' ? WET_MODELS[c] : model.compounds.MEDIUM);
}

/** Tyre component of a lap: compound offset + wear + cliff + warm-up + graining + wetness. */
export function tyreTime(
  model: FittedModel,
  track: TrackConfig,
  t: TyreState,
  wetness: number,
): number {
  const cm = compoundModel(model, t.compound);
  const warm = warmupFor(model, track);
  let x = cm.offset + t.degSum + cliffPenalty(t.life, cm.cliff);
  if (t.stintLap <= 2) x += warm[t.stintLap];
  x += grainingPenalty(track, t.compound, t.stintLap);
  x += wetPenalty(t.compound, wetness);
  return x;
}

export function fuelTime(lap: number, totalLaps: number): number {
  return FUEL_PER_LAP * (totalLaps - lap);
}

/** Expected green-flag lap for a driver. */
export function modelLap(
  model: FittedModel,
  track: TrackConfig,
  driver: number,
  lap: number,
  totalLaps: number,
  tyre: TyreState,
  wetness: number,
  paceDelta = 0,
): number {
  const base = model.basePace[driver] ?? model.fieldMedian - totalLaps * FUEL_PER_LAP * 0.5;
  return base + fuelTime(lap, totalLaps) + tyreTime(model, track, tyre, wetness) + paceDelta;
}

/** Advance a tyre by one lap. wearScale < 1 under SC/VSC. */
export function ageTyre(model: FittedModel, t: TyreState, paceDelta: number, wearScale = 1): TyreState {
  const cm = compoundModel(model, t.compound);
  const eff = paceEffect(paceDelta);
  return {
    compound: t.compound,
    stintLap: t.stintLap + 1,
    degSum: t.degSum + cm.wear * eff.wear * wearScale,
    life: t.life + wearScale / eff.cliff,
  };
}

/** A fresh or used set as it starts a stint. */
export function freshTyre(model: FittedModel, c: Compound, ageAtStart = 0): TyreState {
  const cm = compoundModel(model, c);
  return { compound: c, stintLap: 0, degSum: cm.wear * ageAtStart, life: ageAtStart };
}

/** Laps until the cliff at a pace delta, from this tyre state. */
export function lapsToCliff(model: FittedModel, t: TyreState, paceDelta: number): number {
  const cm = compoundModel(model, t.compound);
  const eff = paceEffect(paceDelta);
  return Math.max(0, (cm.cliff - t.life) * eff.cliff);
}

/** Pit-lane loss under each track status. */
export function pitLossFactor(status: 'G' | 'SC' | 'VSC' | 'RED'): number {
  return status === 'SC' ? 0.45 : status === 'VSC' ? 0.6 : status === 'RED' ? 0 : 1;
}
