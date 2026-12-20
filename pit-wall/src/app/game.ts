import type { Compound, DrillEntry, RaceBundle } from '../data/types';
import type { RaceContext } from '../engine/context';
import { endDrillWindow, findDrills, startDrill, type Drill } from '../engine/drills';
import { createQuali, gridFromQuali, partsReached, runPart, type QualiState } from '../engine/quali';
import { createRace, stepLap, type Command, type RaceState } from '../engine/race';
import { circuitSlug, realPointsOf, realRules, withWhatIf, type Rules } from '../engine/regs';
import type { SavedGame } from './store';

// A game session is rebuilt from its save by replaying: the engine is deterministic, so the
// seed plus the list of calls is the whole save.

export interface Session {
  save: SavedGame;
  ctx: RaceContext;
  quali: QualiState | null;
  race: RaceState | null;
  drill: Drill | null;
  /** The drill's star targets, when it is a drill. */
  entry?: DrillEntry;
}

export const playerDriversOf = (b: RaceBundle, team: string) => b.drivers.filter((d) => d.team === team).map((d) => d.number);

export function drillById(ctx: RaceContext, id: string): Drill | null {
  return findDrills(ctx.bundle, ctx).find((d) => d.id === id) ?? null;
}

export function windowEnd(drill: Drill) {
  return drill.startLap + drill.window - 1;
}

export function newRace(ctx: RaceContext, save: SavedGame, quali: QualiState | null): RaceState {
  const b = ctx.bundle;
  const grid = quali ? gridFromQuali(b, quali.order, quali.sameAsReal) : b.grid;
  return createRace(ctx, {
    seed: save.seed,
    playerTeam: save.team,
    grid,
    startCompounds: save.startCompounds,
    qualiPart: quali ? partsReached(quali) : undefined,
    whatIf: save.whatIf,
  });
}

export function rebuild(ctx: RaceContext, save: SavedGame): Session {
  const b = ctx.bundle;
  if (save.kind === 'drill') {
    const drill = drillById(ctx, save.drillId!);
    if (!drill) throw new Error('drill not found');
    let race = startDrill(ctx, drill, save.seed);
    race = replay(ctx, race, save, drill);
    return { save, ctx, quali: null, race, drill };
  }
  let quali = createQuali(b, save.seed, playerDriversOf(b, save.team));
  for (const plans of save.qualiPlans) quali = runPart(b, quali, plans);
  let race: RaceState | null = null;
  if (save.phase === 'race' || save.phase === 'done') race = replay(ctx, newRace(ctx, save, quali), save, null);
  return { save, ctx, quali, race, drill: null };
}

function replay(ctx: RaceContext, start: RaceState, save: SavedGame, drill: Drill | null): RaceState {
  let race = start;
  while (race.lap < save.lap && !race.finished) {
    const L = race.lap + 1;
    race = stepLap(ctx, race, save.commands.filter((c) => c.lap === L).map((c) => c.cmd));
    if (drill && race.lap === windowEnd(drill)) race = endDrillWindow(ctx, race);
  }
  return race;
}

export const COUNTS_AS_CALL: Command['type'][] = ['box', 'doubleStack', 'order', 'pace'];

/** One lap with the queued calls. Returns the new session (save updated, not yet persisted). */
export function advance(sess: Session, cmds: Command[]): Session {
  const { ctx } = sess;
  let race = sess.race!;
  const L = race.lap + 1;
  const save: SavedGame = {
    ...sess.save,
    commands: [...sess.save.commands, ...cmds.map((cmd) => ({ lap: L, cmd }))],
    calls: (sess.save.calls ?? 0) + cmds.filter((c) => COUNTS_AS_CALL.includes(c.type)).length,
  };
  race = stepLap(ctx, race, cmds);
  if (sess.drill && race.lap === windowEnd(sess.drill)) {
    race = endDrillWindow(ctx, race);
    save.windowClosed = true;
  }
  save.lap = race.lap;
  if (race.finished) save.phase = 'done';
  return { ...sess, race, save };
}

export interface Grade {
  letter: string;
  pointsGained: number;
  positionsGained: number;
  points: number;
  realPoints: number;
  summary: string;
}

export function gradeRace(b: RaceBundle, race: RaceState): Grade {
  const team = race.playerTeam!;
  const mine = race.playerDrivers;
  const res = race.result ?? [];
  const points = mine.reduce((a, d) => a + (res.find((r) => r.d === d)?.points ?? 0), 0);
  const realPoints = mine.reduce((a, d) => a + realPointsOf(b, d), 0);
  const positionsGained = mine.reduce((a, d) => {
    const real = b.classification.find((c) => c.driver === d)?.position ?? b.drivers.length;
    const sim = res.find((r) => r.d === d)?.pos ?? b.drivers.length;
    return a + (real - sim);
  }, 0);
  const pointsGained = points - realPoints;
  const score = pointsGained + 0.5 * positionsGained;
  const letter = score >= 10 ? 'A+' : score >= 5 ? 'A' : score >= 1.5 ? 'B' : score >= -1 ? 'C' : score >= -5 ? 'D' : 'F';
  const summary =
    pointsGained > 0
      ? `${pointsGained} more ${pointsGained === 1 ? 'point' : 'points'} than ${team} really scored.`
      : pointsGained < 0
        ? `${-pointsGained} fewer ${pointsGained === -1 ? 'point' : 'points'} than ${team} really scored.`
        : `Same points as ${team} really scored.`;
  return { letter, pointsGained, positionsGained, points, realPoints, summary };
}

/** Rules for a weekend before the race exists (quali screen). */
export function weekendRules(b: RaceBundle, save: SavedGame): Rules {
  return withWhatIf(realRules(b.year, circuitSlug(b.circuit)), save.whatIf ?? [], b.totalLaps);
}

export function defaultStartCompounds(b: RaceBundle, team: string): Record<number, Compound> {
  return Object.fromEntries(playerDriversOf(b, team).map((d) => [d, b.stints[d]?.[0]?.compound ?? 'MEDIUM']));
}
