import { describe, expect, it } from 'vitest';
import { calibrate } from '../src/engine/calibrate';
import { load, raceIds } from './helpers';

// With no player changes, the agent sim (interactions and AI reactions on) must reproduce each
// real race's classification and gaps. A second, harder check drops the real lap residuals and
// drives every car from the fitted model alone.
describe('calibration: every 2026 race', () => {
  for (const id of raceIds()) {
    it(`${id} reproduces the real order and gaps`, () => {
      const r = calibrate(load(id));
      expect(r.compared).toBeGreaterThan(10);
      expect(r.positionMae).toBeLessThanOrEqual(0.2);
      expect(r.maxPosError).toBeLessThanOrEqual(2);
      expect(r.gapMedian).toBeLessThan(0.5);
    });
    it(`${id} model-only run lands near the real order`, () => {
      const r = calibrate(load(id), { modelOnly: true });
      expect(r.positionMae).toBeLessThanOrEqual(2.6);
    });
  }
});
