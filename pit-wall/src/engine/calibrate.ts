import type { RaceBundle } from '../data/types';
import { buildContext } from './context';
import { createRace, runTo, type RaceOptions } from './race';
import { median } from './stats';

// Calibration: run a race with no player and compare the result with the real classification.

export interface CalibrationResult {
  id: string;
  compared: number;
  exact: number;
  positionMae: number;
  maxPosError: number;
  gapMedian: number;
  gapMax: number;
  rows: { d: number; code: string; real: number | null; sim: number; realGap: number | null; simGap: number | null }[];
}

export function calibrate(bundle: RaceBundle, opts: Partial<RaceOptions> = {}, seed = 1): CalibrationResult {
  const ctx = buildContext(bundle);
  const end = runTo(ctx, createRace(ctx, { seed, options: opts }));
  const rows = end.result!.map((r) => {
    const real = bundle.classification.find((c) => c.driver === r.d);
    return {
      d: r.d,
      code: end.cars[r.d].code,
      real: real?.position ?? null,
      sim: r.pos,
      realGap: real?.gap ?? null,
      simGap: r.gap,
    };
  });
  const cmp = rows.filter((r) => r.real != null);
  const errs = cmp.map((r) => Math.abs(r.real! - r.sim));
  const gapErrs = rows.filter((r) => r.realGap != null && r.simGap != null).map((r) => Math.abs(r.realGap! - r.simGap!));
  return {
    id: bundle.id,
    compared: cmp.length,
    exact: errs.filter((e) => e === 0).length,
    positionMae: errs.length ? errs.reduce((a, b) => a + b, 0) / errs.length : 0,
    maxPosError: errs.length ? Math.max(...errs) : 0,
    gapMedian: gapErrs.length ? median(gapErrs) : 0,
    gapMax: gapErrs.length ? Math.max(...gapErrs) : 0,
    rows,
  };
}
