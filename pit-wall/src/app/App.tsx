import { useCallback, useEffect, useState } from 'react';
import type { Compound } from '../data/types';
import { scoreDrill, type Drill } from '../engine/drills';
import type { RunPlan } from '../engine/quali';
import type { Command } from '../engine/race';
import { newSeed } from '../engine/rng';
import { loadContext } from './data';
import { advance, defaultStartCompounds, rebuild, type Session } from './game';
import { deleteGame, listGames, recordDrill, saveGame, type DrillBest, type SavedGame } from './store';
import { PitWall } from './components/PitWall';
import { DrillList, Home, QualiScreen, RacePicker, Results, raceLabel } from './components/Screens';

type Screen = 'home' | 'pick' | 'quali' | 'race' | 'results' | 'drills' | 'loading';

export function App() {
  const [screen, setScreen] = useState<Screen>('home');
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen]);
  const [sess, setSess] = useState<Session | null>(null);
  const [saves, setSaves] = useState<SavedGame[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [drillResult, setDrillResult] = useState<{ best: DrillBest; isNew: boolean } | null>(null);

  const refreshSaves = useCallback(() => listGames().then(setSaves), []);
  useEffect(() => {
    refreshSaves();
  }, [refreshSaves]);

  const go = (s: Session) => {
    setSess(s);
    saveGame(s.save);
    const p = s.save.phase;
    setScreen(p === 'quali' || p === 'prerace' ? 'quali' : p === 'done' ? 'results' : 'race');
  };

  const guard = async (fn: () => Promise<void>) => {
    try {
      setError(null);
      setScreen('loading');
      await fn();
    } catch (e: any) {
      setError(String(e?.message ?? e));
      setScreen('home');
    }
  };

  const startWeekend = (raceId: string, team: string) =>
    guard(async () => {
      const ctx = await loadContext(raceId);
      const save: SavedGame = {
        key: `weekend:${raceId}:${team}`,
        kind: 'weekend',
        raceId,
        team,
        seed: newSeed(),
        phase: 'quali',
        qualiPlans: [],
        startCompounds: defaultStartCompounds(ctx.bundle, team),
        commands: [],
        lap: 0,
        updatedAt: Date.now(),
        label: raceLabel(ctx.bundle, team),
      };
      go(rebuild(ctx, save));
    });

  const startDrillGame = (d: Drill) =>
    guard(async () => {
      const ctx = await loadContext(d.raceId);
      setDrillResult(null);
      const save: SavedGame = {
        key: `drill:${d.id}`,
        kind: 'drill',
        raceId: d.raceId,
        team: d.team,
        seed: newSeed(),
        phase: 'race',
        qualiPlans: [],
        startCompounds: {},
        commands: [],
        lap: d.startLap - 1,
        drillId: d.id,
        calls: 0,
        updatedAt: Date.now(),
        label: `Drill: ${d.title}`,
      };
      go(rebuild(ctx, save));
    });

  const resume = (save: SavedGame) =>
    guard(async () => {
      const ctx = await loadContext(save.raceId);
      go(rebuild(ctx, save));
    });

  const runQuali = (plans: Record<number, RunPlan>) => {
    if (!sess) return;
    const save = { ...sess.save, qualiPlans: [...sess.save.qualiPlans, plans] };
    const next = rebuild(sess.ctx, save);
    if (next.quali!.part === 4) next.save.phase = 'prerace';
    go(next);
  };

  const toGrid = (starts: Record<number, Compound>) => {
    if (!sess) return;
    go(rebuild(sess.ctx, { ...sess.save, startCompounds: starts, phase: 'race' }));
  };

  const onAdvance = (cmds: Command[]) => {
    if (!sess) return;
    const next = advance(sess, cmds);
    setSess(next);
    saveGame(next.save);
    if (next.race!.finished) {
      if (next.drill) {
        const sc = scoreDrill(next.ctx.bundle, next.race!, next.drill.team);
        recordDrill(next.drill.id, sc).then(setDrillResult);
      }
      setTimeout(() => setScreen('results'), 900);
    }
  };

  const home = () => {
    setScreen('home');
    refreshSaves();
  };

  return (
    <div className="app">
      {error && (
        <div className="error" onClick={() => setError(null)}>
          {error}
        </div>
      )}
      {screen === 'home' && (
        <Home
          saves={saves}
          onNew={() => setScreen('pick')}
          onDrills={() => setScreen('drills')}
          onResume={resume}
          onDelete={(s) => deleteGame(s.key).then(refreshSaves)}
        />
      )}
      {screen === 'loading' && <div className="loading">Loading race data…</div>}
      {screen === 'pick' && <RacePicker onPick={startWeekend} onBack={home} />}
      {screen === 'drills' && <DrillList onPlay={startDrillGame} onBack={home} />}
      {screen === 'quali' && sess?.quali && <QualiScreen sess={sess} onRun={runQuali} onDone={toGrid} onExit={home} />}
      {screen === 'race' && sess?.race && <PitWall sess={sess} onAdvance={onAdvance} onExit={home} />}
      {screen === 'results' && sess?.race?.finished && (
        <Results
          sess={sess}
          onHome={home}
          drillResult={drillResult}
          onRetry={sess.drill ? () => startDrillGame(sess.drill!) : () => startWeekend(sess.save.raceId, sess.save.team)}
        />
      )}
    </div>
  );
}
