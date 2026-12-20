import { useCallback, useEffect, useState } from 'react';
import type { Compound } from '../data/types';
import type { DrillEntry } from '../data/types';
import { scoreDrill } from '../engine/drills';
import { starsFor } from '../engine/drillsearch';
import type { WhatIf } from '../engine/regs';
import { dailySeed, nextDrill, quickDrill, recordDaily, today, unlockedSeasons } from './career';
import type { RunPlan } from '../engine/quali';
import type { Command } from '../engine/race';
import { newSeed } from '../engine/rng';
import { loadContext, loadDrills } from './data';
import { advance, defaultStartCompounds, rebuild, type Session } from './game';
import { deleteGame, listBests, listGames, recordDrill, saveGame, type DrillBest, type SavedGame } from './store';
import { PitWall } from './components/PitWall';
import { CareerScreen, Home } from './components/Career';
import { QualiScreen, RacePicker, Results, raceLabel } from './components/Screens';

type Screen = 'home' | 'pick' | 'quali' | 'race' | 'results' | 'career' | 'loading';

export interface DrillResult {
  best: DrillBest;
  isNew: boolean;
  prevStars: number;
  score: number;
  stars: number;
}

export function App() {
  const [screen, setScreen] = useState<Screen>('home');
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen]);
  const [sess, setSess] = useState<Session | null>(null);
  const [saves, setSaves] = useState<SavedGame[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [drillResult, setDrillResult] = useState<DrillResult | null>(null);
  const [drills, setDrills] = useState<DrillEntry[] | null>(null);
  const [bests, setBests] = useState<Record<string, DrillBest>>({});

  const refreshSaves = useCallback(() => listGames().then(setSaves), []);
  const refreshBests = useCallback(() => listBests().then((xs) => setBests(Object.fromEntries(xs.map((x) => [x.drillId, x])))), []);
  useEffect(() => {
    refreshSaves();
    refreshBests();
    loadDrills()
      .then(setDrills)
      .catch((e) => setError(String(e?.message ?? e)));
  }, [refreshSaves, refreshBests]);
  const withEntry = (s: Session): Session => (s.save.drillId ? { ...s, entry: drills?.find((d) => d.id === s.save.drillId) } : s);

  const go = (s0: Session) => {
    const s = withEntry(s0);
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

  const startWeekend = (raceId: string, team: string, whatIf: WhatIf[] = []) =>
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
        whatIf,
        updatedAt: Date.now(),
        label: raceLabel(ctx.bundle, team) + (whatIf.length ? ' · what-if' : ''),
      };
      go(rebuild(ctx, save));
    });

  const startDrillGame = (d: DrillEntry, daily = false) =>
    guard(async () => {
      const ctx = await loadContext(d.raceId);
      setDrillResult(null);
      const save: SavedGame = {
        key: daily ? `daily:${today()}` : `drill:${d.id}`,
        kind: 'drill',
        daily: daily ? today() : undefined,
        raceId: d.raceId,
        team: d.team,
        seed: daily ? dailySeed() : newSeed(),
        phase: 'race',
        qualiPlans: [],
        startCompounds: {},
        commands: [],
        lap: d.startLap - 1,
        drillId: d.id,
        calls: 0,
        updatedAt: Date.now(),
        label: `${daily ? 'Daily' : 'Drill'}: ${d.title}`,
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
        const stars = next.entry ? starsFor(sc.score, next.entry.targets.stars) : 0;
        if (next.save.daily) recordDaily(stars, next.save.daily);
        recordDrill(next.drill.id, { ...sc, stars }).then((r) => {
          setDrillResult({ ...r, score: sc.score, stars });
          refreshBests();
        });
      }
      setTimeout(() => setScreen('results'), 900);
    }
  };

  const home = () => {
    setScreen('home');
    refreshSaves();
  };
  const open = drills ? unlockedSeasons(drills, bests) : new Set<number>();
  const quick = () => {
    const d = drills && quickDrill(drills, bests, open);
    if (d) startDrillGame(d);
  };
  const retry = () => {
    if (!sess) return;
    if (sess.entry) startDrillGame(sess.entry, !!sess.save.daily);
    else startWeekend(sess.save.raceId, sess.save.team, sess.save.whatIf ?? []);
  };
  const nextOne = sess?.entry && drills && !sess.save.daily ? nextDrill(drills, sess.entry.id, open) : null;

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
          drills={drills}
          bests={bests}
          onDaily={(d) => startDrillGame(d, true)}
          onCareer={() => setScreen('career')}
          onQuick={quick}
          onWeekend={() => setScreen('pick')}
          onResume={resume}
          onDelete={(s) => deleteGame(s.key).then(refreshSaves)}
        />
      )}
      {screen === 'loading' && <div className="loading">Loading race data…</div>}
      {screen === 'pick' && <RacePicker onPick={startWeekend} onBack={home} />}
      {screen === 'career' && drills && <CareerScreen drills={drills} bests={bests} onPlay={(d) => startDrillGame(d)} onBack={home} />}
      {screen === 'quali' && sess?.quali && <QualiScreen sess={sess} onRun={runQuali} onDone={toGrid} onExit={home} />}
      {screen === 'race' && sess?.race && <PitWall sess={sess} onAdvance={onAdvance} onExit={home} />}
      {screen === 'results' && sess?.race?.finished && (
        <Results
          sess={sess}
          onHome={home}
          drillResult={drillResult}
          onRetry={retry}
          onNext={nextOne ? () => startDrillGame(nextOne) : null}
        />
      )}
    </div>
  );
}
