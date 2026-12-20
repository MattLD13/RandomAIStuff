import type { RaceBundle } from '../data/types';
import { realPointsOf } from './regs';
import { buildContext, type RaceContext } from './context';
import { applyCommand, createRace, runTo, type RaceState } from './race';

// Scenario drills: real moments with strategic weight (a safety car or VSC window, an undercut
// battle, a late gamble). The race runs to the moment exactly as it really went; then the
// player has a few laps to make up to three calls for one team, and the sim runs to the flag.
// Score = the team's points and places gained against what really happened.

export interface Drill {
  id: string;
  raceId: string;
  race: string;
  startLap: number;
  team: string;
  kind: 'SC' | 'VSC' | 'RED' | 'undercut' | 'late';
  title: string;
  brief: string;
  /** Laps the player has to make calls (from startLap). */
  window: number;
  maxCalls: number;
}

export const DRILL_WINDOW = 6;
export const DRILL_CALLS = 3;

function realTeamPoints(b: RaceBundle, team: string) {
  return b.classification.filter((c) => b.drivers.find((d) => d.number === c.driver)?.team === team).reduce((a, c) => a + realPointsOf(b, c.driver), 0);
}

function realPositions(b: RaceBundle, team: string) {
  return b.classification
    .filter((c) => b.drivers.find((d) => d.number === c.driver)?.team === team)
    .map((c) => ({ d: c.driver, pos: c.position }));
}

/** Find drill-worthy moments in a race. */
export function findDrills(b: RaceBundle, ctx: RaceContext = buildContext(b)): Drill[] {
  const N = b.totalLaps;
  const out: Drill[] = [];
  const code = (d: number) => b.drivers.find((x) => x.number === d)?.code ?? String(d);
  const teamOf = (d: number) => b.drivers.find((x) => x.number === d)?.team ?? '';
  const ageAt = (d: number, L: number) => {
    const st = b.stints[d]?.find((s) => L >= s.startLap && L <= s.endLap);
    return st ? st.ageAtStart + L - st.startLap : 0;
  };
  const pitted = (d: number, from: number, to: number) => (b.pits[d] ?? []).some((p) => p.lap >= from && p.lap <= to);

  // Safety cars, VSCs, red flags (one drill per cluster: an SC that turns red is one moment).
  let lastNeutral = -99;
  for (let L = 2; L <= N - 3; L++) {
    const st = b.status[L - 1];
    if (st === 'G' || b.status[L - 2] === st) continue;
    if (L - lastNeutral <= 3) continue;
    lastNeutral = L;
    const order = ctx.realOrder[L - 2] ?? [];
    // The team of the best-placed car on worn tyres that has a real call to make.
    const pick = order.slice(0, 12).find((d) => ageAt(d, L) >= 8) ?? order[0];
    if (pick == null) continue;
    const late = L >= N * 0.65;
    const boxed = pitted(pick, L, L + 2);
    const kind = late && st !== 'RED' ? 'late' : st;
    const label = st === 'SC' ? 'Safety car' : st === 'VSC' ? 'VSC' : 'Red flag';
    out.push({
      id: `${b.id}-${st.toLowerCase()}-${L}`,
      raceId: b.id,
      race: b.name,
      startLap: L,
      team: teamOf(pick),
      kind: kind as Drill['kind'],
      title: `${b.location} lap ${L}: ${label}`,
      brief:
        `${label} on lap ${L} of ${N}. ${code(pick)} is P${order.indexOf(pick) + 1} on ${ageAt(pick, L)}-lap-old ` +
        `${(b.stints[pick]?.find((s) => L >= s.startLap && L <= s.endLap)?.compound ?? '').toLowerCase()}s. ` +
        `Box or stay out? (Really: ${boxed ? 'boxed' : 'stayed out'}.)`,
      window: DRILL_WINDOW,
      maxCalls: DRILL_CALLS,
    });
  }

  // Undercut battles: B within 2.5 s behind A pits first, A pits 1-3 laps later.
  const seen = new Set<string>();
  for (let L = 5; L <= N - 5; L++) {
    if (b.status[L - 1] !== 'G') continue;
    const order = ctx.realOrder[L - 2] ?? [];
    for (let i = 1; i < Math.min(order.length, 12); i++) {
      const A = order[i - 1];
      const B = order[i];
      if (teamOf(A) === teamOf(B)) continue;
      const gap = ctx.realCum[B][L - 2] - ctx.realCum[A][L - 2];
      if (!(gap < 2.5) || !pitted(B, L, L) || pitted(A, L, L)) continue;
      const aStop = (b.pits[A] ?? []).find((p) => p.lap > L && p.lap <= L + 3);
      if (!aStop) continue;
      const after = Math.min(N, aStop.lap + 2);
      const swapped = ctx.realCum[B][after - 1] < ctx.realCum[A][after - 1];
      const loser = swapped ? A : B;
      const key = `${L}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id: `${b.id}-undercut-${L}-${code(loser)}`,
        raceId: b.id,
        race: b.name,
        startLap: L - 1,
        team: teamOf(loser),
        kind: 'undercut',
        title: `${b.location} lap ${L - 1}: undercut battle`,
        brief:
          `${code(B)} is ${gap.toFixed(1)} s behind ${code(A)} and about to box. ` +
          `You run ${code(loser)}'s strategy. Really, ${swapped ? `${code(B)} jumped ${code(A)}` : `${code(A)} held on`}.`,
        window: DRILL_WINDOW,
        maxCalls: DRILL_CALLS,
      });
    }
  }

  // Keep the best few per race: neutral periods first, then the closest undercuts.
  const rank = (d: Drill) => (d.kind === 'SC' || d.kind === 'late' ? 0 : d.kind === 'VSC' ? 1 : d.kind === 'RED' ? 2 : 3);
  return out.sort((a, b2) => rank(a) - rank(b2) || a.startLap - b2.startLap).slice(0, 5).sort((a, b2) => a.startLap - b2.startLap);
}

/** The race state at the start of a drill: the real race up to the lap before, player team set. */
export function startDrill(ctx: RaceContext, drill: Drill, seed: number): RaceState {
  const team = drill.team;
  const drivers = ctx.bundle.drivers.filter((d) => d.team === team).map((d) => d.number);
  let s = createRace(ctx, { seed, playerTeam: team, autopilot: drivers });
  s = runTo(ctx, s, drill.startLap - 1);
  // Hand over: the player makes the calls now.
  for (const d of drivers) {
    s.cars[d].autopilot = false;
    s.cars[d].plan = [];
  }
  s.events.push({ lap: s.lap, kind: 'control', text: `DRILL: ${drill.title}. You have ${drill.window} laps and up to ${drill.maxCalls} calls.`, important: true });
  return s;
}

/** After the decision window: both cars go back to the AI strategist, which adapts the real plan. */
export function endDrillWindow(ctx: RaceContext, s: RaceState): RaceState {
  const next = structuredClone(s);
  for (const d of next.playerDrivers) {
    const car = next.cars[d];
    if (car.retired) continue;
    applyCommand(ctx, next, { type: 'autopilot', driver: d, on: true });
    // Keep only as many of the real remaining stops as the car still owes.
    const realTotal = (ctx.realStops[d] ?? []).filter((p) => p.compound != null).length;
    const owed = Math.max(0, realTotal - car.stops);
    const tyreStops = car.plan.filter((p) => p.compound != null);
    car.plan = [...car.plan.filter((p) => p.compound == null), ...tyreStops.slice(Math.max(0, tyreStops.length - owed))].sort((a, b) => a.lap - b.lap);
    car.deviated = true;
    car.pace = 0;
  }
  next.events.push({ lap: next.lap, kind: 'control', text: 'Decision window closed: the AI strategist runs your cars to the flag.' });
  return next;
}

export interface DrillScore {
  points: number;
  realPoints: number;
  pointsGained: number;
  positionsGained: number;
  score: number;
  cars: { d: number; code: string; real: number | null; sim: number | null }[];
}

export function scoreDrill(b: RaceBundle, s: RaceState, team: string): DrillScore {
  const res = s.result ?? [];
  const cars = realPositions(b, team).map((r) => ({
    d: r.d,
    code: b.drivers.find((x) => x.number === r.d)?.code ?? '',
    real: r.pos,
    sim: res.find((x) => x.d === r.d)?.pos ?? null,
  }));
  const points = cars.reduce((a, c) => a + (res.find((x) => x.d === c.d)?.points ?? 0), 0);
  const realPoints = realTeamPoints(b, team);
  // A car out of the classification counts as last, in reality and in the sim alike.
  const positionsGained = cars.reduce((a, c) => a + ((c.real ?? 22) - (c.sim ?? 22)), 0);
  return {
    points,
    realPoints,
    pointsGained: points - realPoints,
    positionsGained,
    score: (points - realPoints) * 10 + positionsGained,
    cars,
  };
}
