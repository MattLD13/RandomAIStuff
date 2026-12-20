import { describe, expect, it } from 'vitest';
import { circuitSlug, realRules } from '../src/engine/regs';
import { load, raceIds } from './helpers';

describe('race bundles', () => {
  it('has every 2026 race that was run', () => {
    expect(raceIds().length).toBeGreaterThanOrEqual(23);
  });

  for (const id of raceIds()) {
    it(`${id}: laps, stints and model are complete`, () => {
      const b = load(id);
      for (const d of b.drivers) {
        const dl = b.laps[d.number];
        const c = b.classification.find((x) => x.driver === d.number);
        if (!c || c.laps === 0) continue;
        expect(dl.t.length).toBe(c.laps);
        expect(dl.t.every((t) => t != null && t > 30)).toBe(true);
        const st = b.stints[d.number];
        expect(st[0].startLap).toBe(1);
        expect(st[st.length - 1].endLap).toBe(c.laps);
      }
      const m = b.model.compounds;
      expect(m.SOFT.wear).toBeGreaterThan(m.MEDIUM.wear);
      expect(m.MEDIUM.wear).toBeGreaterThan(m.HARD.wear);
      expect(b.validation.filter((v) => v.action === 'flagged')).toEqual([]);
    });
  }

  it('repairs Lawson in Las Vegas (missing lap 1 put him in the lead)', () => {
    const b = load('2026-21-las-vegas');
    const law = b.drivers.find((d) => d.code === 'LAW')!;
    expect(b.laps[law.number].t[0]).toBeGreaterThan(200);
    expect(b.laps[law.number].filled[0]).toBe(true);
    const v = b.validation.find((x) => x.driver === law.number)!;
    expect(Math.abs(v.after ?? 99)).toBeLessThan(1);
  });

  it('uses real driver codes (CAM is Rafael Camara, Haas #51, in Vegas)', () => {
    const b = load('2026-21-las-vegas');
    const cam = b.drivers.find((d) => d.number === 51)!;
    expect(cam.code).toBe('CAM');
    expect(cam.name).toContain('Camara');
    expect(cam.team).toContain('Haas');
  });

  it('marks the Vegas safety car and the Qatar set limit', () => {
    expect(load('2026-21-las-vegas').status.slice(18, 25).every((s) => s === 'SC')).toBe(true);
    const b = load('2026-22-lusail');
    expect(realRules(b.year, circuitSlug(b.circuit)).maxLapsPerSet).toBe(27);
  });
});
