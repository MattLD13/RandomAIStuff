import { describe, expect, it } from 'vitest';
import { buildContext } from '../src/engine/context';
import { endDrillWindow, findDrills, scoreDrill, startDrill } from '../src/engine/drills';
import { cliffPenalty, paceEffect } from '../src/engine/model';
import { createQuali, finalOrder, gridFromQuali, runPart } from '../src/engine/quali';
import { createRace, runTo, stepLap, type Command } from '../src/engine/race';
import { rand } from '../src/engine/rng';
import { checkBox } from '../src/engine/rules';
import { realRules, ruleProblems } from '../src/engine/regs';
import { cutDeltas, projectStrategies, rejoinIfBox } from '../src/engine/strategy';
import { load } from './helpers';

const vegas = () => {
  const b = load('2026-21-las-vegas');
  return { b, ctx: buildContext(b) };
};
const byCode = (b: ReturnType<typeof load>, code: string) => b.drivers.find((d) => d.code === code)!.number;

describe('model', () => {
  it('cliff penalty is 0.12e + 0.03e^2 past the cliff', () => {
    expect(cliffPenalty(20, 22)).toBe(0);
    expect(cliffPenalty(25, 22)).toBeCloseTo(0.12 * 3 + 0.03 * 9);
  });
  it('push and manage change wear and cliff as specified', () => {
    expect(paceEffect(-0.3)).toEqual({ delta: -0.3, wear: 1.5, cliff: 0.85 });
    const m = paceEffect(0.4);
    expect(m.wear).toBeCloseTo(0.65);
    expect(m.cliff).toBeCloseTo(1.25);
  });
  it('random draws are keyed, not ordered', () => {
    expect(rand(7, 'a', 1, 2)).toBe(rand(7, 'a', 1, 2));
    expect(rand(7, 'a', 1, 2)).not.toBe(rand(7, 'a', 1, 3));
  });
});

describe('race engine', () => {
  it('is deterministic for a seed and a command list', () => {
    const { ctx, b } = vegas();
    const lec = byCode(b, 'LEC');
    const cmds = (lap: number): Command[] => (lap === 12 ? [{ type: 'box', driver: lec, compound: 'MEDIUM' }] : []);
    const a = runTo(ctx, createRace(ctx, { seed: 42, playerTeam: 'Ferrari' }), undefined, cmds);
    const c = runTo(ctx, createRace(ctx, { seed: 42, playerTeam: 'Ferrari' }), undefined, cmds);
    expect(a.result).toEqual(c.result);
  });

  it('applies the 30 s penalty when a car never uses a second dry compound', () => {
    const { ctx, b } = vegas();
    const end = runTo(ctx, createRace(ctx, { seed: 1, playerTeam: 'Ferrari' }));
    for (const d of [byCode(b, 'LEC'), byCode(b, 'HAM')]) {
      expect(end.cars[d].penalties.some((p) => p.why.includes('second dry compound'))).toBe(true);
    }
  });

  it('warns before a Soft-to-Soft stop that leaves the car one compound short', () => {
    const w = checkBox({
      stints: [{ compound: 'SOFT' }],
      inventory: [{ id: 'S1', compound: 'SOFT', age: 0 }],
      compound: 'SOFT',
      lap: 19,
      totalLaps: 50,
      code: 'LEC',
    });
    expect(w.some((x) => x.level === 'danger' && x.text.includes('second dry compound'))).toBe(true);
    const ok = checkBox({ stints: [{ compound: 'SOFT' }], inventory: [{ id: 'M1', compound: 'MEDIUM', age: 0 }], compound: 'MEDIUM', lap: 19, totalLaps: 50, code: 'LEC' });
    expect(ok.some((x) => x.level === 'danger')).toBe(false);
  });

  it('queues the trailing car in a double stack', () => {
    const { ctx, b } = vegas();
    const lec = byCode(b, 'LEC');
    const ham = byCode(b, 'HAM');
    let s = runTo(ctx, createRace(ctx, { seed: 3, playerTeam: 'Ferrari' }), 9);
    const gap = Math.abs(s.cars[lec].cum - s.cars[ham].cum);
    const trailing = s.cars[lec].cum > s.cars[ham].cum ? lec : ham;
    s = stepLap(ctx, s, [{ type: 'doubleStack', compounds: ['MEDIUM', 'MEDIUM'] }]);
    const wait = Math.max(0, b.model.stationary + 1 - gap);
    const msg = s.events.find((e) => e.text.startsWith('Double stack'));
    if (wait > 0) {
      expect(msg?.d).toBe(trailing);
      expect(msg!.text).toContain(wait.toFixed(1));
    } else expect(msg).toBeUndefined();
    expect(s.cars[lec].stops).toBe(1);
    expect(s.cars[ham].stops).toBe(1);
  });

  it('bunches the whole field behind the safety car', () => {
    const { ctx, b } = vegas();
    const lec = byCode(b, 'LEC');
    // Player change: LEC pits under the SC, which takes everyone behind off the real timeline.
    let s = runTo(ctx, createRace(ctx, { seed: 5, playerTeam: 'Ferrari' }), 19, (lap) =>
      lap === 20 ? [{ type: 'box', driver: lec, compound: 'MEDIUM' }] : [],
    );
    s = runTo(ctx, s, 25);
    const running = s.order.filter((d) => !s.cars[d].retired);
    const gaps = running.slice(1).map((d, i) => s.cars[d].cum - s.cars[running[i]].cum);
    // Every lead-lap car within a couple of seconds of the car ahead at the restart.
    const leadLap = gaps.filter((g) => g < 20);
    expect(leadLap.length).toBeGreaterThan(14);
    expect(Math.max(...leadLap)).toBeLessThan(3);
  });

  it('a lapped car unlaps under the SC at a realistic rate, not by the queue squeeze', () => {
    const { ctx, b } = vegas();
    const ant = byCode(b, 'ANT');
    const law = byCode(b, 'LAW');
    // LAW was two laps down and was waved through under the lap 19 SC, restarting ~37 s back.
    // A player change ahead takes him off the real timeline; he must not teleport to the queue.
    const s = runTo(ctx, createRace(ctx, { seed: 3, playerTeam: 'Mercedes' }), 26, (lap) =>
      lap === 19 ? [{ type: 'box', driver: ant, compound: 'MEDIUM' }] : [],
    );
    const leader = s.cars[s.order[0]];
    const realLeader = Math.min(...Object.values(ctx.realCum).map((r) => r[25] ?? Infinity));
    const realGap = ctx.realCum[law][25]! - realLeader;
    expect(Math.abs(s.cars[law].cum - leader.cum - realGap)).toBeLessThan(10);
  });

  it('a knocked-out pole-sitter starts P11 and races through traffic', () => {
    const { ctx, b } = vegas();
    const pole = b.grid[0];
    const grid = [...b.grid.slice(1, 11), pole, ...b.grid.slice(11)];
    let s = createRace(ctx, { seed: 9, grid });
    s = stepLap(ctx, s);
    const afterLap1 = s.order.indexOf(pole) + 1;
    expect(afterLap1).toBeGreaterThan(1);
    expect(afterLap1).toBeLessThanOrEqual(11);
    s = runTo(ctx, s);
    const finish = s.result!.find((r) => r.d === pole)!.pos;
    expect(finish).toBeLessThan(11);
  });

  it('push is faster now and costs tyre life', () => {
    const { ctx, b } = vegas();
    const lec = byCode(b, 'LEC');
    const base = runTo(ctx, createRace(ctx, { seed: 2, playerTeam: 'Ferrari' }), 3);
    const push = runTo(ctx, base, 8, (lap) => (lap === 4 ? [{ type: 'pace', driver: lec, delta: -0.3 }] : []));
    const norm = runTo(ctx, base, 8);
    expect(push.cars[lec].tyre.life).toBeGreaterThan(norm.cars[lec].tyre.life);
    const pushT = push.cars[lec].history.slice(3, 5).reduce((a, r) => a + r.t, 0);
    const normT = norm.cars[lec].history.slice(3, 5).reduce((a, r) => a + r.t, 0);
    expect(pushT).toBeLessThan(normT);
  });

  it('AI cars cover an undercut by the player', () => {
    const { b, ctx } = vegas();
    let covers = 0;
    for (const team of ['Ferrari', 'Williams', 'Haas F1 Team', 'Alpine', 'Mercedes']) {
      for (const seed of [1, 2, 3]) {
        const drivers = b.drivers.filter((d) => d.team === team).map((d) => d.number);
        let s = runTo(ctx, createRace(ctx, { seed, playerTeam: team }), 11);
        s = stepLap(ctx, s, drivers.map((driver) => ({ type: 'box', driver, compound: 'MEDIUM' }) as Command));
        s = stepLap(ctx, s);
        covers += s.events.filter((e) => e.text.includes('to cover')).length;
      }
    }
    expect(covers).toBeGreaterThan(0);
  });
});

describe('strategy panel', () => {
  it('projects stay out, one and two stops with windows', () => {
    const { ctx, b } = vegas();
    const lec = byCode(b, 'LEC');
    const s = runTo(ctx, createRace(ctx, { seed: 1, playerTeam: 'Ferrari' }), 10);
    const opts = projectStrategies(ctx, s, lec);
    expect(opts.map((o) => o.label)).toEqual(['Stay out', '1 stop', '2 stops']);
    expect(opts.find((o) => o.label === 'Stay out')!.penalty).toBe(30);
    const one = opts.find((o) => o.label === '1 stop')!;
    expect(one.stops[0].window[0]).toBeLessThanOrEqual(one.stops[0].lap);
    expect(one.stops[0].window[1]).toBeGreaterThanOrEqual(one.stops[0].lap);
    expect(Math.min(...opts.map((o) => o.delta))).toBe(0);
    const rj = rejoinIfBox(ctx, s, lec);
    expect(rj[0].pos).toBeGreaterThan(s.order.indexOf(lec) + 1);
    expect(cutDeltas(ctx, s, lec).length).toBeGreaterThan(0);
  });
});

describe('qualifying', () => {
  it('safe runs reproduce the real order and real grid', () => {
    const b = load('2026-21-las-vegas');
    let q = createQuali(b, 1, [byCode(b, 'LEC'), byCode(b, 'HAM')]);
    for (let i = 0; i < 3; i++) q = runPart(b, q, {});
    const real = [...b.quali].sort((a, c) => (a.position ?? 99) - (c.position ?? 99)).map((x) => x.driver);
    expect(finalOrder(q).slice(0, 10)).toEqual(real.slice(0, 10));
    expect(gridFromQuali(b, q.order, q.sameAsReal)).toEqual(b.grid);
  });
  it('team tow: the tow car gives up about 0.4 s, the other gains about 0.25 s', () => {
    const b = load('2026-21-las-vegas');
    const lec = byCode(b, 'LEC');
    const ham = byCode(b, 'HAM');
    // Find a seed where the tow run is not ruined.
    for (let seed = 1; seed < 40; seed++) {
      const q = runPart(b, createQuali(b, seed, [lec, ham]), { [lec]: 'tow', [ham]: 'give-tow' });
      const realL = b.quali.find((x) => x.driver === lec)!.times[0]!;
      const realH = b.quali.find((x) => x.driver === ham)!.times[0]!;
      if (q.log.some((l) => l.text.includes('ruined'))) continue;
      expect(q.times[lec][0]! - realL).toBeLessThan(-0.1);
      expect(Math.abs(q.times[ham][0]! - realH - 0.4)).toBeLessThan(0.15);
      return;
    }
    throw new Error('no clean tow run in 40 seeds');
  });
});

describe('scenario drills', () => {
  it('finds the Vegas lap 19 safety car and starts from the real race state', () => {
    const { b, ctx } = vegas();
    const drills = findDrills(b, ctx);
    const sc = drills.find((d) => d.startLap === 19 && d.kind === 'SC');
    expect(sc).toBeTruthy();
    const s = startDrill(ctx, sc!, 11);
    expect(s.lap).toBe(18);
    expect(Object.values(s.cars).every((c) => c.retired || c.onReal)).toBe(true);
    // No calls at all: the AI strategist reproduces the real result, score 0.
    const end = runTo(ctx, endDrillWindow(ctx, s));
    const score = scoreDrill(b, end, sc!.team);
    expect(score.pointsGained).toBe(0);
  });

  describe('regulations', () => {
    it('knows the real rules by season', () => {
      expect(realRules(2023, 'lusail').maxLapsPerSet).toBe(18);
      expect(realRules(2024, 'lusail').maxLapsPerSet).toBeNull();
      expect(realRules(2025, 'lusail').maxLapsPerSet).toBe(25);
      expect(realRules(2025, 'monte-carlo').minStops).toBe(2);
      expect(realRules(2024, 'monte-carlo').minStops).toBe(0);
      expect(realRules(2024, 'sakhir').fastestLapPoint).toBe(true);
      expect(realRules(2025, 'sakhir').fastestLapPoint).toBe(false);
      expect(realRules(2026, 'sakhir').overtakeAid).toBe('Overtake mode');
    });

    it('two-stop what-if: every AI car stops twice and nobody is penalised', () => {
      const { ctx, b } = vegas();
      const end = runTo(ctx, createRace(ctx, { seed: 4, whatIf: ['two-stops'] }));
      expect(end.rules.minStops).toBe(2);
      for (const r of end.result!) {
        if (r.status !== 'FIN') continue;
        expect(end.cars[r.d].stints.length - 1).toBeGreaterThanOrEqual(2);
        expect(ruleProblems(end.rules, end.cars[r.d].stints)).toEqual([]);
      }
    });

    it('tyre cap what-if: no AI set passes the cap', () => {
      const { ctx } = vegas();
      const end = runTo(ctx, createRace(ctx, { seed: 4, whatIf: ['tyre-cap'] }));
      const cap = end.rules.maxLapsPerSet!;
      expect(cap).toBe(18);
      for (const c of Object.values(end.cars)) expect(c.setLimitBroken).toBe(false);
    });

    it('reverse grid what-if flips the top ten', () => {
      const { ctx, b } = vegas();
      const s = createRace(ctx, { seed: 4, whatIf: ['reverse-grid'] });
      expect(s.order[0]).toBe(b.grid[9]);
      expect(s.order[9]).toBe(b.grid[0]);
    });

    it('fastest lap what-if gives one point to a top-ten finisher', () => {
      const { ctx } = vegas();
      const end = runTo(ctx, createRace(ctx, { seed: 4, whatIf: ['fastest-lap'] }));
      const fl = end.result!.filter((r) => r.fastestLap);
      expect(fl.length).toBeLessThanOrEqual(1);
      const total = end.result!.reduce((a, r) => a + r.points, 0);
      expect(total).toBe(101 + fl.length);
    });
  });
});
