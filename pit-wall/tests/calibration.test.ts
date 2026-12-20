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
      const b = load(id);
      const r = calibrate(b, { modelOnly: true });
      // Wet races, races with several red flags (Melbourne 2023) and races with big holes in the
      // timing data (Miami 2025 lost laps 2-25) are rougher for the pure model.
      const wet = b.wetness.some((w) => w > 0.3);
      const laps = Object.values(b.laps);
      const filled = laps.reduce((a, l) => a + l.filled.filter(Boolean).length, 0) / Math.max(1, laps.reduce((a, l) => a + l.t.length, 0));
      const reds = b.status.filter((st, i) => st === 'RED' && b.status[i - 1] !== 'RED').length;
      expect(r.positionMae).toBeLessThanOrEqual(wet ? 6 : filled > 0.1 || reds >= 2 ? 5 : 3.2);
    });
  }
});
