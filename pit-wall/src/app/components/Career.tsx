import { useMemo, useState } from 'react';
import type { DrillEntry } from '../../data/types';
import { LAP_MS, TIMEOUTS, UNLOCK_STARS, dailyDrill, readDaily, seasonStars, seasonsOf, today, unlockedSeasons } from '../career';
import { teamShort } from '../format';
import type { DrillBest, SavedGame } from '../store';
import { Modal } from './bits';

export function Stars({ n, of = 3, big }: { n: number; of?: number; big?: boolean }) {
  return (
    <span className={`stars ${big ? 'big' : ''}`} aria-label={`${n} of ${of} stars`}>
      {Array.from({ length: of }, (_, i) => (
        <span key={i} className={i < n ? 'on' : ''}>
          ★
        </span>
      ))}
    </span>
  );
}

const KIND: Record<DrillEntry['kind'], string> = { SC: 'SC', VSC: 'VSC', RED: 'RED', undercut: 'UNDERCUT', late: 'LATE' };
const DIFF = ['', 'Rookie', 'Racer', 'Pro'];

export function Home(props: {
  saves: SavedGame[];
  drills: DrillEntry[] | null;
  bests: Record<string, DrillBest>;
  onDaily: (d: DrillEntry) => void;
  onCareer: () => void;
  onQuick: () => void;
  onWeekend: () => void;
  onResume: (s: SavedGame) => void;
  onDelete: (s: SavedGame) => void;
}) {
  const live = props.saves.filter((s) => s.phase !== 'done').sort((a, b) => b.updatedAt - a.updatedAt);
  const daily = props.drills ? dailyDrill(props.drills) : null;
  const ds = readDaily();
  const doneToday = ds.done[today()];
  const totalStars = Object.values(props.bests).reduce((a, b) => a + (b.stars ?? 0), 0);
  const seasons = props.drills ? seasonsOf(props.drills) : [];
  return (
    <div className="home">
      <div className="hero">
        <h1>PIT WALL</h1>
        <p>Real F1 races from 2023 to 2026. Take the strategy call at the moment it mattered, with the clock running, and beat what really happened.</p>
      </div>
      <div className="menu">
        {daily && (
          <button className="primary big daily" onClick={() => props.onDaily(daily)}>
            <span className="row">
              Daily drill <span className="small">{ds.streak > 0 ? `🔥 ${ds.streak} day${ds.streak > 1 ? 's' : ''}` : ''}</span>
            </span>
            <span className="small">
              {daily.title} · {teamShort(daily.team)}
            </span>
            {doneToday != null ? <Stars n={doneToday} /> : <span className="small">About 2 minutes · same race for everyone today</span>}
          </button>
        )}
        <button className="big" onClick={props.onCareer} disabled={!props.drills}>
          <span className="row">
            Career <Stars n={1} of={1} /> <span className="small">{totalStars}</span>
          </span>
          <span className="small">
            Start in {seasons[0] ?? 2023}, earn {UNLOCK_STARS} stars in a season to open the next
          </span>
        </button>
        <button className="big" onClick={props.onQuick} disabled={!props.drills}>
          Quick drill
          <span className="small">A random moment from the seasons you have opened</span>
        </button>
        <button className="big" onClick={props.onWeekend}>
          Full weekend
          <span className="small">Quali run plans, start tyres and every call for both cars, with what-if rules</span>
        </button>
      </div>
      {live.length > 0 && (
        <div className="panel">
          <h2>Continue</h2>
          {live.map((s) => (
            <div key={s.key} className="saverow">
              <button className="link" onClick={() => props.onResume(s)}>
                {s.label} <span className="muted small">{s.phase === 'race' ? `lap ${s.lap}` : s.phase}</span>
              </button>
              <button className="ghost small" onClick={() => props.onDelete(s)} aria-label="Delete save">
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
      <p className="small muted foot">Works offline once loaded. Data: OpenF1 (openf1.org). Personal use.</p>
    </div>
  );
}

export function CareerScreen({ drills, bests, onPlay, onBack }: { drills: DrillEntry[]; bests: Record<string, DrillBest>; onPlay: (d: DrillEntry) => void; onBack: () => void }) {
  const seasons = seasonsOf(drills);
  const open = unlockedSeasons(drills, bests);
  const [year, setYear] = useState(() => Math.max(...[...open]));
  const list = useMemo(
    () => drills.filter((d) => d.year === year).sort((a, b) => a.round - b.round || a.startLap - b.startLap),
    [drills, year],
  );
  const byRace = useMemo(() => {
    const m = new Map<string, DrillEntry[]>();
    for (const d of list) m.set(d.race, [...(m.get(d.race) ?? []), d]);
    return [...m.entries()];
  }, [list]);
  const locked = !open.has(year);
  const prev = seasons[seasons.indexOf(year) - 1];
  const need = prev != null ? Math.max(0, UNLOCK_STARS - seasonStars(drills, bests, prev).got) : 0;
  return (
    <div className="drills">
      <header className="subbar">
        <button className="ghost" onClick={onBack}>
          ‹ Back
        </button>
        <h2>Career</h2>
      </header>
      <div className="seg seasons">
        {seasons.map((y) => {
          const st = seasonStars(drills, bests, y);
          return (
            <button key={y} className={y === year ? 'on' : ''} onClick={() => setYear(y)}>
              {open.has(y) ? '' : '🔒 '}
              {y}
              <span className="small"> {st.got}★</span>
            </button>
          );
        })}
      </div>
      {locked ? (
        <p className="pad">
          Earn {need} more star{need === 1 ? '' : 's'} in {prev} to open {year}.
        </p>
      ) : (
        <div className="career">
          {byRace.map(([race, ds]) => (
            <div key={race} className="panel">
              <h3>
                R{ds[0].round} {race.replace(' Grand Prix', '')}
              </h3>
              {ds.map((d) => (
                <button key={d.id} className="drillrow" onClick={() => onPlay(d)}>
                  <span className={`chip chip-${d.kind.toLowerCase()}`}>{KIND[d.kind]}</span>
                  <span className="dtitle">
                    Lap {d.startLap} · {teamShort(d.team)}
                  </span>
                  <span className="small muted">{DIFF[d.targets.difficulty]}</span>
                  <Stars n={bests[d.id]?.stars ?? 0} />
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** The card before the clock starts. */
export function DrillBrief({ entry, drivers, onGo, onExit }: { entry: DrillEntry; drivers: string; onGo: () => void; onExit: () => void }) {
  const [t1, t2, t3] = entry.targets.stars;
  return (
    <Modal title={entry.title} onClose={onExit}>
      <p>{entry.brief.replace(/ \(Really:.*\)$/, '').replace(/ Really,.*$/, '')}</p>
      <p className="small">
        You run <b>{teamShort(entry.team)}</b> ({drivers}).
      </p>
      <div className="goals">
        <div>
          <Stars n={1} /> score {t1} or better{t1 === 0 ? ' (match what really happened)' : ''}
        </div>
        <div>
          <Stars n={2} /> score {t2} or better
        </div>
        <div>
          <Stars n={3} /> score {t3} or better
        </div>
      </div>
      <p className="small muted">
        {entry.window} laps, {entry.maxCalls} calls, {TIMEOUTS} timeouts. The clock gives you {LAP_MS / 1000} s a lap; Next lap snaps it early. Score = points vs real × 10 +
        places vs real.
      </p>
      <button className="primary wide" onClick={onGo}>
        Lights out
      </button>
    </Modal>
  );
}

/** Result card for a drill. */
export function DrillOutcome(props: {
  entry: DrillEntry;
  score: number;
  stars: number;
  best: DrillBest | null;
  isNew: boolean;
  prevStars: number;
  onRetry: () => void;
  onNext: (() => void) | null;
}) {
  const { entry, score, stars, best } = props;
  const reveal = stars === 3 || (best?.attempts ?? 0) >= 3;
  const call = entry.targets.bestCalls.map((c) => `box ${c.code} for ${c.compound.toLowerCase()}s on lap ${c.lap}`).join(', ');
  return (
    <div className="panel outcome">
      <Stars n={stars} big />
      <div className="big">Score {score}</div>
      <div className="small muted">
        Targets {entry.targets.stars.join(' / ')}
        {best && best.attempts > 1 ? ` · best ${best.score} · ${best.attempts} tries` : ''}
        {props.isNew && best && best.attempts > 1 ? ' · new best!' : ''}
        {stars > props.prevStars && props.prevStars > 0 ? ` · +${stars - props.prevStars}★` : ''}
      </div>
      {reveal ? (
        <p className="small">
          Best call found: {call || 'make no change: what really happened was about the best'} (score {entry.targets.best}).
        </p>
      ) : (
        <p className="small muted">Earn three stars or try three times to see the best call found.</p>
      )}
      <div className="menu row">
        <button className="primary" onClick={props.onRetry}>
          Run it back
        </button>
        {props.onNext && <button onClick={props.onNext}>Next drill ›</button>}
      </div>
    </div>
  );
}
