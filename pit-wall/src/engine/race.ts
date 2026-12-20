import type { Compound, LapStatus, RaceBundle } from '../data/types';
import { isDry, pointsFor } from '../data/types';
import { aiDecide, legalizePlan } from './ai';
import { WEAR_SCALE, lapModel, residualFor, type RaceContext, type SimKind } from './context';
import { ageTyre, cliffPenalty, compoundModel, freshTyre, type TyreState } from './model';
import { rand, randn, randRange } from './rng';
import { RULE_PENALTY, applyReverseGrid, circuitSlug, realRules, ruleProblems, withWhatIf, type Rules, type WhatIf } from './regs';
import { SET_LIMIT_PENALTY, bestSet, coverRealStints, raceInventory, type TyreSet } from './rules';

// The race: every car is an agent. Lap by lap, each car's free lap comes from the model plus its
// real residual; then cars interact (held up below the overtake threshold, tow, dirty air,
// yo-yo), the SC queues the field, pit stops reorder it, and AI cars make their own calls.
// Pure and seeded: the same setup, seed and commands always give the same race.

export type TeamOrder = 'free' | 'hold' | 'swap';

export type Command =
  | { type: 'box'; driver: number; compound: Compound }
  | { type: 'cancelBox'; driver: number }
  | { type: 'pace'; driver: number; delta: number }
  | { type: 'order'; order: TeamOrder }
  | { type: 'doubleStack'; compounds: [Compound, Compound] }
  | { type: 'autopilot'; driver: number; on: boolean };

export interface PlannedStop {
  lap: number;
  /** null: a stop with no tyre change (drive-through or stop-go). */
  compound: Compound | null;
  /** True for the real stop on its real lap. */
  real?: boolean;
}

export interface SimStint {
  compound: Compound;
  startLap: number;
  endLap: number | null;
  ageAtStart: number;
  setId: string;
}

export interface LapRecord {
  lap: number;
  t: number;
  cum: number;
  pos: number;
  compound: Compound;
  age: number;
  kind: SimKind;
  pace: number;
}

export interface CarState {
  d: number;
  code: string;
  team: string;
  color: string;
  player: boolean;
  autopilot: boolean;
  cum: number;
  laps: number;
  retired: boolean;
  tyre: TyreState;
  setId: string;
  /** Laps on the current set including laps before this stint (quali, earlier stints). */
  setAge: number;
  /** Laps on this set that count toward the per-set limit (setAge, or race laps only in 2023). */
  setLimitLaps: number;
  stints: SimStint[];
  stops: number;
  pace: number;
  box: { compound: Compound | null } | null;
  pittedLast: boolean;
  plan: PlannedStop[];
  deviated: boolean;
  onReal: boolean;
  /** First lap the car left its real timeline (null while still on it). */
  offRealLap: number | null;
  lastLap: number | null;
  best: number | null;
  inv: TyreSet[];
  penalties: { secs: number; why: string }[];
  heldLaps: number;
  heldBy: number | null;
  yoyo: { by: number; lap: number } | null;
  cliffWarnedLap: number;
  setLimitBroken: boolean;
  history: LapRecord[];
}

export type EventKind = 'radio' | 'intel' | 'control' | 'team' | 'warning' | 'engineer';

export interface RaceEvent {
  lap: number;
  kind: EventKind;
  d?: number;
  text: string;
  /** Worth pausing autoplay for. */
  important?: boolean;
}

export interface ResultRow {
  d: number;
  pos: number;
  laps: number;
  status: 'FIN' | 'DNF' | 'DSQ';
  time: number | null;
  gap: number | null;
  lapsDown: number;
  penalty: number;
  /** Took the fastest-lap point. */
  fastestLap?: boolean;
  points: number;
}

export interface RaceState {
  raceId: string;
  seed: number;
  lap: number;
  N: number;
  cars: Record<number, CarState>;
  /** Running order at the end of the last completed lap (retired cars at the back). */
  order: number[];
  events: RaceEvent[];
  playerTeam: string | null;
  playerDrivers: number[];
  teamOrder: TeamOrder;
  finished: boolean;
  result: ResultRow[] | null;
  /** Grid slot by driver for this race. */
  gridSlot: Record<number, number>;
  /** The sporting rules this race runs under (real season rules plus any what-ifs). */
  rules: Rules;
  options: RaceOptions;
}

export interface RaceOptions {
  /** Cars interact (held up, tow, passes). Off = pure replay of each car's own laps. */
  interactions: boolean;
  /** AI cars react to the player (cover undercuts, SC stops after a plan change). */
  aiReactions: boolean;
  /** The player's cars still retire when they really did. */
  realRetirements: boolean;
  /** Drop the real lap residuals: every lap from the fitted model plus seeded noise. */
  modelOnly: boolean;
}

export interface RaceSetup {
  seed: number;
  playerTeam?: string | null;
  /** Starting order. Defaults to the real grid. */
  grid?: number[];
  /** Player's choice of starting compound per car. */
  startCompounds?: Record<number, Compound>;
  /** Which quali part each car reached (for its tyre inventory). Defaults from real quali. */
  qualiPart?: Record<number, 1 | 2 | 3>;
  /** Player cars driven by the AI agent (drills, after the decisions). */
  autopilot?: number[];
  /** What-if rule changes for this race (on top of the season's real rules). */
  whatIf?: WhatIf[];
  options?: Partial<RaceOptions>;
}

export const DEFAULT_OPTIONS: RaceOptions = { interactions: true, aiReactions: true, realRetirements: true, modelOnly: false };

const FOLLOW_GAP = 0.35;
const SC_GAP = 0.8;

function realQualiPart(bundle: RaceBundle, d: number): 1 | 2 | 3 {
  const q = bundle.quali.find((x) => x.driver === d);
  if (!q) return 1;
  if (q.times[2] != null || (q.position != null && q.position <= 10)) return 3;
  if (q.times[1] != null || (q.position != null && q.position <= 16)) return 2;
  return 1;
}

export function createRace(ctx: RaceContext, setup: RaceSetup): RaceState {
  const b = ctx.bundle;
  const playerTeam = setup.playerTeam ?? null;
  const playerDrivers = playerTeam ? b.drivers.filter((x) => x.team === playerTeam).map((x) => x.number) : [];
  const rules = withWhatIf(realRules(b.year, circuitSlug(b.circuit)), setup.whatIf ?? [], ctx.N);
  const grid = applyReverseGrid(setup.grid ?? b.grid, rules.reverseTop).filter((d) => b.retirements[d] !== 0 && ctx.drivers.includes(d));
  const cars: Record<number, CarState> = {};
  for (const info of b.drivers) {
    const d = info.number;
    const player = playerDrivers.includes(d);
    const realStints = b.stints[d] ?? [];
    const part = setup.qualiPart?.[d] ?? realQualiPart(b, d);
    const inv = coverRealStints(raceInventory(b, part), realStints);
    const first = realStints[0];
    let compound: Compound = setup.startCompounds?.[d] ?? first?.compound ?? 'MEDIUM';
    let set =
      first && compound === first.compound
        ? inv.find((s) => s.compound === compound && s.age === first.ageAtStart) ?? bestSet(inv, compound)
        : bestSet(inv, compound);
    if (!set) {
      compound = first?.compound ?? 'MEDIUM';
      set = bestSet(inv, compound) ?? { id: 'X1', compound, age: 0 };
      if (!inv.includes(set)) inv.push(set);
    }
    set.inUse = true;
    const plan: PlannedStop[] = (ctx.realStops[d] ?? []).map((s) => ({ ...s, real: true }));
    cars[d] = {
      d,
      code: info.code,
      team: info.team,
      color: info.teamColor,
      player,
      autopilot: !!setup.autopilot?.includes(d),
      cum: 0,
      laps: 0,
      retired: !grid.includes(d),
      tyre: freshTyre(b.model, compound, set.age),
      setId: set.id,
      setAge: set.age,
      setLimitLaps: rules.setLimitRaceLapsOnly ? 0 : set.age,
      stints: [{ compound, startLap: 1, endLap: null, ageAtStart: set.age, setId: set.id }],
      stops: 0,
      pace: 0,
      box: null,
      pittedLast: false,
      plan: player ? [] : plan,
      deviated: false,
      onReal: true,
      offRealLap: null,
      lastLap: null,
      best: null,
      inv,
      penalties: [],
      heldLaps: 0,
      heldBy: null,
      yoyo: null,
      cliffWarnedLap: -99,
      setLimitBroken: false,
      history: [],
    };
    if (player && setup.autopilot?.includes(d)) cars[d].plan = plan;
    // Under what-if rules the real plan may be illegal: the strategist re-plans before the start.
    if (rules.whatIf.length && (!player || cars[d].autopilot)) legalizePlan(ctx, cars[d], rules);
  }
  const gridSlot = Object.fromEntries(grid.map((d, i) => [d, i]));
  const order = [...grid, ...ctx.drivers.filter((d) => !grid.includes(d))];
  return {
    raceId: b.id,
    seed: setup.seed,
    lap: 0,
    N: ctx.N,
    cars,
    order,
    events: [],
    playerTeam,
    playerDrivers,
    teamOrder: 'free',
    finished: false,
    result: null,
    gridSlot,
    rules,
    options: { ...DEFAULT_OPTIONS, ...(setup.options ?? {}) },
  };
}

export function cloneState(s: RaceState): RaceState {
  return structuredClone(s);
}

function sameAsReal(ctx: RaceContext, car: CarState, L: number): boolean {
  const rt = ctx.realTyre[car.d]?.[L - 1];
  if (!rt) return false;
  const cur = car.stints[car.stints.length - 1];
  return (
    rt.compound === car.tyre.compound &&
    ctx.realStintStart[car.d][L - 1] === cur.startLap &&
    Math.abs(rt.life - car.tyre.life) < 1e-9 &&
    car.pace === 0
  );
}

export function applyCommand(ctx: RaceContext, s: RaceState, cmd: Command): string | null {
  const car = 'driver' in cmd ? s.cars[cmd.driver] : null;
  if (car && !car.player) return 'not your car';
  switch (cmd.type) {
    case 'box': {
      if (car!.retired) return 'retired';
      if (!bestSet(car!.inv, cmd.compound) && s.lap + 1 <= s.N) return `no ${cmd.compound} sets left`;
      car!.box = { compound: cmd.compound };
      return null;
    }
    case 'cancelBox':
      car!.box = null;
      return null;
    case 'pace':
      car!.pace = Math.max(-0.3, Math.min(0.4, cmd.delta));
      return null;
    case 'order':
      s.teamOrder = cmd.order;
      return null;
    case 'doubleStack': {
      const [a, b] = s.playerDrivers;
      if (a != null) applyCommand(ctx, s, { type: 'box', driver: a, compound: cmd.compounds[0] });
      if (b != null) applyCommand(ctx, s, { type: 'box', driver: b, compound: cmd.compounds[1] });
      return null;
    }
    case 'autopilot': {
      car!.autopilot = cmd.on;
      if (cmd.on) {
        const L = s.lap + 1;
        car!.plan = (ctx.realStops[car!.d] ?? []).filter((p) => p.lap >= L).map((p) => ({ ...p }));
        car!.deviated = true;
      }
      return null;
    }
  }
}

interface Work {
  car: CarState;
  kind: SimKind;
  free: number;
  end: number;
  pace: number;
  /** This lap is the real lap (same state, real residual). */
  real: boolean;
  /** Real lap and still on the real timeline: interactions with another such car are skipped. */
  onReal: boolean;
  startCum: number;
  pitting: boolean;
}

function teamOf(s: RaceState, d: number) {
  return s.cars[d].team;
}

/** Simulate one lap with the given commands. Returns the new state (the input is not changed). */
export function stepLap(ctx: RaceContext, prev: RaceState, commands: Command[] = []): RaceState {
  const s = cloneState(prev);
  if (s.finished) return s;
  const b = ctx.bundle;
  const L = s.lap + 1;
  const status: LapStatus = b.status[L - 1] ?? 'G';
  const prevStatus: LapStatus = L > 1 ? b.status[L - 2] ?? 'G' : 'G';
  const ev = (e: Omit<RaceEvent, 'lap'>) => s.events.push({ lap: L, ...e });
  const code = (d: number) => s.cars[d].code;

  for (const c of commands) applyCommand(ctx, s, c);

  // Track status changes.
  if (status !== prevStatus || L === 1) {
    if (status === 'SC') ev({ kind: 'control', text: 'SAFETY CAR deployed', important: true });
    else if (status === 'VSC') ev({ kind: 'control', text: 'VIRTUAL SAFETY CAR deployed', important: true });
    else if (status === 'RED') ev({ kind: 'control', text: 'RED FLAG: race suspended. Free tyre change.', important: true });
    else if (L > 1) ev({ kind: 'control', text: prevStatus === 'RED' ? 'Race resumes' : 'Green flag: racing resumes', important: true });
  }
  if (b.status[L] && b.status[L] !== status && status === 'SC') ev({ kind: 'control', text: 'Safety car in this lap' });

  // Retirements at the real lap.
  for (const car of Object.values(s.cars)) {
    if (car.retired) continue;
    const r = b.retirements[car.d];
    if (r != null && r === L - 1 && (!car.player || s.options.realRetirements)) {
      car.retired = true;
      ev({ kind: car.player ? 'radio' : 'intel', d: car.d, text: car.player ? `${car.code}: Car's stopped. I'm out.` : `${car.code} retires`, important: car.player });
    }
  }

  // AI calls (and autopilot player cars).
  aiDecide(ctx, s, L, ev);

  const running = s.order.filter((d) => !s.cars[d].retired);
  const startOrder = L === 1 ? [...running].sort((a, b2) => (s.gridSlot[a] ?? 99) - (s.gridSlot[b2] ?? 99)) : running;

  // Free laps.
  const work: Work[] = [];
  for (let i = 0; i < startOrder.length; i++) {
    const d = startOrder[i];
    const car = s.cars[d];
    const out = car.pittedLast;
    const boxing = car.box != null && L < s.N;
    let kind: SimKind;
    if (status === 'RED') kind = 'red';
    else if (L === 1) kind = boxing ? 'in' : 'lap1';
    else if (boxing && out) kind = 'inout';
    else if (boxing) kind = 'in';
    else if (out) kind = 'out';
    else if (status !== 'G') kind = 'neutral';
    else if (prevStatus !== 'G') kind = 'restart';
    else kind = 'normal';
    // After a red flag every car leaves the pit lane; follow the timing data's label for that lap.
    if (prevStatus === 'RED' && !boxing) {
      const rk = b.laps[d]?.kind[L - 1];
      if (rk === 'out' || rk === 'neutral' || rk === 'restart') kind = rk;
    }

    // Drivers sometimes ignore a manage call when they are right behind someone.
    let pace = car.player && !car.autopilot ? car.pace : 0;
    const ahead = i > 0 ? s.cars[startOrder[i - 1]] : null;
    const gapAhead = ahead ? car.cum - ahead.cum : 99;
    if (pace > 0.1 && status === 'G' && gapAhead < 1.0 && rand(s.seed, 'ignore', d, L) < 0.3) {
      pace = 0;
      ev({ kind: 'radio', d, text: `${car.code}: I'm not lifting now, I'm right with ${ahead!.code}.` });
    }

    const m = lapModel(ctx, d, L, car.tyre, kind, pace);
    let { r, real: realResid } = residualFor(ctx, d, L, kind, car.onReal);
    if (s.options.modelOnly && kind !== 'lap1') {
      realResid = false;
      const sd = b.model.residualSd[d] ?? 0.3;
      r = kind === 'normal' ? 0.5 * sd * randn(s.seed, 'noise', d, L) : (ctx.kindResid[`${kind}:${status}`] ?? 0);
    }
    let free = m + r;
    const realT = b.laps[d]?.t[L - 1];
    let real = realResid && pace === 0 && sameAsReal(ctx, car, L) && realT != null;
    if (L === 1) {
      const slotDiff = (s.gridSlot[d] ?? 0) - (ctx.realGridSlot[d] ?? s.gridSlot[d] ?? 0);
      if (slotDiff !== 0) {
        free += slotDiff * b.track.gridSlot;
        real = false;
      }
    }
    if (real) free = realT!;
    if ((kind === 'in' || kind === 'inout') && !real) {
      // Pit stop variation: 0-1 s, and 5% of stops are slow by 2-5 s.
      free += rand(s.seed, 'stop', d, L);
      if (rand(s.seed, 'slow', d, L) < 0.05) {
        const extra = randRange(2, 5, s.seed, 'slowx', d, L);
        free += extra;
        ev({ kind: car.player ? 'radio' : 'intel', d, text: `${car.code}: slow stop, about ${extra.toFixed(1)} s lost`, important: car.player });
      }
    }
    work.push({
      car,
      kind,
      free,
      end: car.cum + free,
      pace,
      real,
      onReal: real && car.onReal,
      startCum: car.cum,
      pitting: kind === 'in' || kind === 'inout',
    });
  }

  // Double stack: the trailing car waits for its teammate's stop.
  const byTeam = new Map<string, Work[]>();
  for (const w of work) if (w.pitting && status !== 'RED') (byTeam.get(w.car.team) ?? byTeam.set(w.car.team, []).get(w.car.team)!).push(w);
  for (const [, ws] of byTeam) {
    if (ws.length !== 2 || (ws[0].real && ws[1].real)) continue;
    const [lead, trail] = ws[0].startCum <= ws[1].startCum ? ws : [ws[1], ws[0]];
    const greenGap = trail.startCum - lead.startCum;
    const arrival = status === 'SC' || status === 'VSC' ? greenGap * 0.6 : greenGap;
    const wait = Math.max(0, b.model.stationary + 1.0 - arrival);
    if (wait > 0) {
      trail.free += wait;
      trail.end += wait;
      trail.real = false;
      trail.onReal = false;
      if (trail.car.player || lead.car.player)
        ev({ kind: 'team', d: trail.car.d, text: `Double stack: ${trail.car.code} queued ${wait.toFixed(1)} s behind ${lead.car.code}` });
    }
  }

  // Resolve the lap.
  const interact = s.options.interactions;
  if (status === 'G' && interact) resolveGreen(ctx, s, work, L, ev);
  else if ((status === 'SC' || status === 'RED' || status === 'VSC') && interact) resolveNeutral(ctx, s, work, status, prevStatus, L);
  work.sort((a, b2) => a.end - b2.end);

  // Commit.
  const leaderEnd = work.length ? work[0].end : 0;
  work.forEach((w, i) => {
    const car = w.car;
    const t = w.end - w.startCum;
    const realT = b.laps[car.d]?.t[L - 1];
    car.onReal = car.onReal && w.real && realT != null && Math.abs(t - realT) < 1e-6;
    if (!car.onReal && car.offRealLap == null) car.offRealLap = L;
    car.cum = w.end;
    car.laps = L;
    car.lastLap = t;
    if (status === 'G' && (w.kind === 'normal' || w.kind === 'restart')) car.best = car.best == null ? t : Math.min(car.best, t);
    car.history.push({ lap: L, t, cum: w.end, pos: i + 1, compound: car.tyre.compound, age: car.setAge, kind: w.kind, pace: w.pace });
    car.tyre = ageTyre(b.model, car.tyre, w.pace, WEAR_SCALE[status]);
    car.setAge += 1;
    car.setLimitLaps += 1;
    car.pittedLast = false;

    // Per-set lap limit (Qatar).
    const lim = s.rules.maxLapsPerSet;
    if (lim && car.setLimitLaps > lim && !car.setLimitBroken) {
      car.setLimitBroken = true;
      car.penalties.push({ secs: SET_LIMIT_PENALTY, why: `set over the ${lim}-lap limit` });
      if (car.player) ev({ kind: 'warning', d: car.d, text: `${car.code} has run a set past the ${lim}-lap limit: ${SET_LIMIT_PENALTY} s penalty.`, important: true });
    } else if (lim && car.player && car.setLimitLaps === lim - 3) {
      ev({ kind: 'engineer', d: car.d, text: `${car.code}: 3 laps left on this set before the ${lim}-lap limit.`, important: true });
    }

    // Pit stop at the end of the lap.
    if (car.box && L < s.N) {
      const c = car.box.compound;
      if (c == null) {
        car.stops += 1;
      } else {
        const realNext = b.stints[car.d]?.find((x) => x.startLap === L + 1);
        let set =
          realNext && realNext.compound === c && !car.player
            ? car.inv.find((x) => x.compound === c && !x.inUse && !x.done && x.age === realNext.ageAtStart)
            : undefined;
        set ??= bestSet(car.inv, c);
        if (!set) {
          set = { id: `${c[0]}x${car.inv.length}`, compound: c, age: 0 };
          car.inv.push(set);
        }
        const old = car.inv.find((x) => x.id === car.setId);
        if (old) {
          old.inUse = false;
          old.done = true;
          old.age = car.setAge;
        }
        set.inUse = true;
        const last = car.stints[car.stints.length - 1];
        last.endLap = L;
        car.stints.push({ compound: c, startLap: L + 1, endLap: null, ageAtStart: set.age, setId: set.id });
        car.tyre = freshTyre(b.model, c, set.age);
        car.setId = set.id;
        car.setAge = set.age;
        car.setLimitLaps = s.rules.setLimitRaceLapsOnly ? 0 : set.age;
        if (status !== 'RED') car.stops += 1;
        const others = s.playerDrivers.length && !car.player;
        if (others) {
          ev({ kind: 'intel', d: car.d, text: `${car.code} pits from P${i + 1}: ${c.toLowerCase()}${set.age ? ` (used, ${set.age})` : ''}` });
        } else if (car.player) {
          ev({ kind: 'team', d: car.d, text: `${car.code} stop done: ${c.toLowerCase()}${set.age ? ` (used, ${set.age})` : ''}` });
        }
      }
      car.box = null;
      car.pittedLast = status !== 'RED';
    }

    // Driver radio about tyres.
    if (car.player && !car.retired) {
      const cm = compoundModel(b.model, car.tyre.compound);
      const past = car.tyre.life - cm.cliff;
      if (past > 0 && L - car.cliffWarnedLap >= 4 && rand(s.seed, 'cliffmsg', car.d, L) < 0.8) {
        car.cliffWarnedLap = L;
        const lines = ['These tyres are gone!', 'No grip at the rear, box soon?', "I'm sliding everywhere, the tyres are finished.", "Rears are dead. I can't hold this pace."];
        ev({ kind: 'radio', d: car.d, text: `${car.code}: ${lines[Math.floor(rand(s.seed, 'line', car.d, L) * lines.length)]}`, important: true });
      } else if (past > -3 && past <= 0 && car.cliffWarnedLap < 0 && status === 'G') {
        car.cliffWarnedLap = -1;
        ev({ kind: 'engineer', d: car.d, text: `${car.code}: about ${Math.ceil(-past)} laps to the cliff at this pace.` });
      }
      if (cliffPenalty(car.tyre.life, cm.cliff) === 0 && car.cliffWarnedLap > 0 && car.tyre.stintLap === 0) car.cliffWarnedLap = -99;
      if (car.heldLaps === 3) ev({ kind: 'radio', d: car.d, text: `${car.code}: I'm stuck behind ${car.heldBy != null ? code(car.heldBy) : 'him'}, I can't get close enough to pass.` });
    }
  });

  // Order: running cars by time, retired at the back.
  s.order = [...work.map((w) => w.car.d), ...s.order.filter((d) => s.cars[d].retired)];
  s.lap = L;

  // Rule warnings for player cars as the end approaches.
  for (const d of s.playerDrivers) {
    const car = s.cars[d];
    if (car.retired || car.autopilot) continue;
    const left = s.N - L;
    const probs = ruleProblems(s.rules, car.stints);
    if (probs.length && (left === 10 || left === 5 || left === 2))
      ev({ kind: 'warning', d, text: `${car.code} ${probs.join(' and ')}: ${left} laps left (${RULE_PENALTY} s penalty at the flag).`, important: true });
  }

  if (L >= s.N) finish(ctx, s, leaderEnd);
  void isDry;
  return s;
}

function resolveGreen(ctx: RaceContext, s: RaceState, work: Work[], L: number, ev: (e: Omit<RaceEvent, 'lap'>) => void) {
  const tr = ctx.bundle.track;
  // Tow and dirty air from the gap at the start of the lap.
  if (L > 1) {
    for (let i = 1; i < work.length; i++) {
      const w = work[i];
      const a = work[i - 1];
      if (w.onReal && a.onReal) continue;
      if (w.pitting || a.pitting || w.kind === 'out' || a.kind === 'out') continue;
      const gap = w.startCum - a.startCum;
      if (gap < 1.0) {
        w.free += tr.tow + tr.dirtyAir;
        w.end = w.startCum + w.free;
        w.real = false;
        w.onReal = false;
      }
    }
  }

  // Team order: swap the player's cars if they are running together.
  if (s.teamOrder === 'swap' && s.playerDrivers.length === 2) {
    const idx = s.playerDrivers.map((d) => work.findIndex((w) => w.car.d === d));
    if (idx[0] >= 0 && idx[1] >= 0 && Math.abs(idx[0] - idx[1]) === 1) {
      const lead = work[Math.min(...idx)];
      const trail = work[Math.max(...idx)];
      if (trail.startCum - lead.startCum < 2.5) {
        trail.end = Math.min(trail.end, lead.end) + 0.2;
        lead.end = trail.end + 0.5;
        lead.real = trail.real = lead.onReal = trail.onReal = false;
        ev({ kind: 'team', text: `Swap done: ${lead.car.code} lets ${trail.car.code} through` });
        s.teamOrder = 'hold';
      } else {
        ev({ kind: 'team', text: `Swap not possible: cars ${(trail.startCum - lead.startCum).toFixed(1)} s apart` });
        s.teamOrder = 'free';
      }
    } else {
      ev({ kind: 'team', text: 'Swap not possible: cars are not running together' });
      s.teamOrder = 'free';
    }
  }

  const thr = tr.overtakeThreshold * (L === 1 ? 0.5 : 1);
  const placed: Work[] = [];
  for (const w of work) {
    w.car.heldBy = null;
    let pos = placed.length;
    let held = false;
    while (pos > 0) {
      const a = placed[pos - 1];
      if (w.onReal && a.onReal) {
        // Both cars are doing exactly what really happened: reality decides.
        if (w.end < a.end) {
          pos--;
          continue;
        }
        break;
      }
      if (w.end >= a.end + FOLLOW_GAP) break;
      const pit = w.pitting || a.pitting || w.kind === 'out' || a.kind === 'out';
      if (pit) {
        if (w.end < a.end) {
          pos--;
          continue;
        }
        break;
      }
      // Wheel to wheel.
      const sameTeamHold =
        s.teamOrder === 'hold' && s.playerTeam && w.car.team === s.playerTeam && a.car.team === s.playerTeam;
      const adv = a.free - w.free;
      const yoyo = w.car.yoyo && w.car.yoyo.by === a.car.d && w.car.yoyo.lap === L - 1 && rand(s.seed, 'yoyo', w.car.d, L) < tr.yoyo;
      const canPass = !sameTeamHold && (adv >= thr || yoyo);
      if (canPass && w.end < a.end + 0.1) {
        w.end = Math.min(w.end, a.end - 0.2);
        a.end += 0.1;
        w.real = w.onReal = a.real = a.onReal = false;
        if (tr.yoyo > 0 && !yoyo) a.car.yoyo = { by: w.car.d, lap: L };
        if (w.car.player || a.car.player)
          ev({ kind: 'intel', d: w.car.d, text: yoyo ? `${w.car.code} takes the place back from ${a.car.code} with the tow` : `${w.car.code} passes ${a.car.code}` });
        pos--;
        continue;
      }
      // Held up.
      w.end = Math.max(w.end, a.end + FOLLOW_GAP + 0.15 * rand(s.seed, 'follow', w.car.d, L));
      w.real = w.onReal = false;
      w.car.heldBy = a.car.d;
      held = true;
      break;
    }
    w.car.heldLaps = held ? w.car.heldLaps + 1 : 0;
    placed.splice(pos, 0, w);
  }
  work.splice(0, work.length, ...placed);
}

function resolveNeutral(ctx: RaceContext, s: RaceState, work: Work[], status: LapStatus, prevStatus: LapStatus, L: number) {
  // No passing under SC/VSC/red except through the pit lane. Under the SC the queue closes up:
  // each car's gap to the car ahead shrinks toward 0.8 s.
  const onTrack = work.filter((w) => !w.pitting);
  const pitting = work.filter((w) => w.pitting);
  const deploy = status === 'SC' && prevStatus === 'G';
  const squeeze = status === 'RED' ? 0 : status === 'SC' ? 0.35 : 1;
  const m = ctx.bundle.model;
  const lapRef = m.fieldMedian;
  // Lapped cars keep their gap until they are waved past (after a few SC laps), then drive round
  // at race pace to the back of the queue. Squeezing their whole gap would unlap them at once.
  let scLaps = 0;
  for (let k = L - 1; k >= 0 && ctx.bundle.status[k] === 'SC'; k--) scLaps++;
  const waved = status === 'SC' && scLaps > 4;
  const head = onTrack[0];
  for (let i = 0; i < onTrack.length; i++) {
    const w = onTrack[i];
    if (i === 0) continue;
    const a = onTrack[i - 1];
    if (w.onReal && a.onReal) continue;
    if (status === 'VSC' || deploy) {
      w.end = Math.max(w.end, a.end + 0.3);
    } else {
      const g = Math.max(0, w.startCum - a.startCum);
      const natural = w.startCum + w.free;
      // A car a lap or more behind the head of the queue is lapped (see above).
      const lapped = status === 'SC' && w.startCum - head.startCum >= lapRef;
      const raceLap = w.startCum + Math.min(w.free, lapRef);
      // A real lap already holds whatever unlapping really happened on it.
      let target = lapped ? (waved && !w.real ? raceLap : natural) : a.end + SC_GAP + Math.max(0, g - SC_GAP) * squeeze;
      if (lapped) target = Math.max(target, a.end + SC_GAP);
      w.end = w.real && a.real ? Math.max(w.end, a.end + 0.3) : Math.max(target, a.end + 0.3);
    }
    if (Math.abs(w.end - (w.startCum + w.free)) > 1e-9) w.real = w.onReal = false;
  }
  const all = [...onTrack, ...pitting].sort((a, b) => a.end - b.end);
  for (let i = 1; i < all.length; i++) {
    const w = all[i];
    const a = all[i - 1];
    if (w.onReal && a.onReal) continue;
    if (w.end < a.end + 0.3) {
      w.end = a.end + 0.3;
      w.real = w.onReal = false;
    }
  }
  work.splice(0, work.length, ...all);
}

function finish(ctx: RaceContext, s: RaceState, leaderTime: number) {
  const b = ctx.bundle;
  s.finished = true;
  const rows: ResultRow[] = [];
  for (const car of Object.values(s.cars)) {
    if (!car.history.length && car.retired) continue;
    // A lapped car takes the flag the first time it crosses the line after the leader.
    let laps = car.laps;
    let time = car.cum;
    if (!car.retired) {
      const realLaps = b.classification.find((c) => c.driver === car.d)?.laps;
      // A car still on its real timeline finishes on its real lap count (timing rounding can
      // otherwise put a nearly-lapped car on the wrong side of the leader's flag).
      const realThrough = car.offRealLap == null || (realLaps != null && car.offRealLap > realLaps);
      const h = realThrough && realLaps ? car.history.find((r) => r.lap === realLaps) : car.history.find((r) => r.cum >= leaderTime - 1e-9);
      if (h) {
        laps = h.lap;
        time = h.cum;
      }
    }
    // An AI car still on its real plan was legal in reality: a shortfall here is a gap in the
    // timing data (OpenF1 misses some same-compound stops, Monaco 2025), not a broken rule.
    const realPlan = !car.player && !car.deviated;
    if (!car.retired && !realPlan) for (const why of ruleProblems(s.rules, car.stints)) car.penalties.push({ secs: RULE_PENALTY, why });
    const real = b.timePenalties?.[car.d];
    if (real && !car.retired) car.penalties.push({ secs: real, why: 'real time penalty' });
    const pen = car.penalties.reduce((a, p) => a + p.secs, 0);
    rows.push({
      d: car.d,
      pos: 0,
      laps,
      status: car.retired ? 'DNF' : 'FIN',
      time: time + pen,
      gap: null,
      lapsDown: s.N - laps,
      penalty: pen,
      points: 0,
    });
  }
  // Classified (90% of the distance) first, then by laps and the time of the last crossing,
  // whether the car finished or retired.
  const minLaps = Math.floor(s.N * 0.9);
  // A real disqualification (underweight, plank, fuel) stands whatever the strategy: the car
  // races, then is excluded at the end.
  for (const r of rows) if (b.classification.find((c) => c.driver === r.d)?.status === 'DSQ') r.status = 'DSQ';
  rows.sort((a, b2) => {
    if ((a.status === 'DSQ') !== (b2.status === 'DSQ')) return a.status === 'DSQ' ? 1 : -1;
    const ca = a.laps >= minLaps;
    const cb = b2.laps >= minLaps;
    if (ca !== cb) return ca ? -1 : 1;
    if (a.laps !== b2.laps) return b2.laps - a.laps;
    return a.time! - b2.time!;
  });
  const win = rows[0]?.time ?? 0;
  rows.forEach((r, i) => {
    r.pos = i + 1;
    r.gap = r.status === 'FIN' && r.lapsDown === 0 ? r.time! - win : null;
    r.points = r.status === 'DSQ' ? 0 : pointsFor(r.pos);
  });
  // Fastest lap point (2019 to 2024, or as a what-if): fastest green lap, top ten finishers only.
  if (s.rules.fastestLapPoint) {
    let fl: CarState | null = null;
    for (const c of Object.values(s.cars)) if (c.best != null && (!fl || c.best < fl.best!)) fl = c;
    const row = fl && rows.find((r) => r.d === fl!.d);
    if (row && row.pos <= 10 && row.status === 'FIN') {
      row.points += 1;
      row.fastestLap = true;
    }
  }
  s.result = rows;
  s.events.push({ lap: s.N, kind: 'control', text: `CHEQUERED FLAG: ${s.cars[rows[0].d].code} wins`, important: true });
}

/** Run to the flag (or to a lap) with no further commands. */
export function runTo(ctx: RaceContext, s: RaceState, lap = ctx.N, commandsAt?: (lap: number, s: RaceState) => Command[]): RaceState {
  let cur = s;
  while (!cur.finished && cur.lap < lap) cur = stepLap(ctx, cur, commandsAt?.(cur.lap + 1, cur) ?? []);
  return cur;
}

/** Gap to the car ahead and to the leader at the end of the last lap. */
export function towerRows(s: RaceState) {
  const leader = s.order.length ? s.cars[s.order[0]] : null;
  const leaderLast = leader?.lastLap ?? 90;
  return s.order.map((d, i) => {
    const car = s.cars[d];
    const ahead = i > 0 ? s.cars[s.order[i - 1]] : null;
    const gap = leader && !car.retired ? car.cum - leader.cum : null;
    const lapsDown = gap != null && gap > leaderLast ? Math.floor(gap / leaderLast) : 0;
    return {
      d,
      pos: i + 1,
      car,
      gap,
      lapsDown,
      interval: ahead && !car.retired && !ahead.retired ? car.cum - ahead.cum : null,
    };
  });
}
