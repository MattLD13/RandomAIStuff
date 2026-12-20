import { useEffect, useMemo, useState } from 'react';
import type { Compound, RaceBundle, RaceIndexEntry } from '../../data/types';
import type { RaceContext } from '../../engine/context';
import { findDrills, scoreDrill, type Drill } from '../../engine/drills';
import { CUTS, planOdds, type QualiState, type RunPlan } from '../../engine/quali';
import type { RaceState } from '../../engine/race';
import { loadBundle, loadContext, loadIndex } from '../data';
import { gap, lapTime, teamShort } from '../format';
import { gradeRace, playerDriversOf, type Session } from '../game';
import { listBests, type DrillBest, type SavedGame } from '../store';
import { TeamBar, Tyre } from './bits';
import { compoundsFor } from './CarPanel';

export function Home(props: { saves: SavedGame[]; onNew: () => void; onDrills: () => void; onResume: (s: SavedGame) => void; onDelete: (s: SavedGame) => void }) {
  const live = props.saves.filter((s) => s.phase !== 'done').sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <div className="home">
      <div className="hero">
        <h1>PIT WALL</h1>
        <p>Head of strategy at a real 2026 race weekend. Every lap, every tyre and every safety car comes from the real race.</p>
      </div>
      <div className="menu">
        <button className="primary big" onClick={props.onNew}>
          Full weekend
          <span className="small">Quali run plans, start tyres, every call for both cars</span>
        </button>
        <button className="big" onClick={props.onDrills}>
          Scenario drills
          <span className="small">Drop into a real SC, VSC or undercut fight and beat what really happened</span>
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

export function RacePicker({ onPick, onBack }: { onPick: (raceId: string, team: string) => void; onBack: () => void }) {
  const [index, setIndex] = useState<RaceIndexEntry[]>([]);
  const [race, setRace] = useState<string | null>(null);
  const [bundle, setBundle] = useState<RaceBundle | null>(null);
  useEffect(() => {
    loadIndex().then(setIndex);
  }, []);
  useEffect(() => {
    if (race) loadBundle(race).then(setBundle);
  }, [race]);
  return (
    <div className="picker">
      <header className="subbar">
        <button className="ghost" onClick={race ? () => setRace(null) : onBack}>
          ‹ Back
        </button>
        <h2>{race ? 'Pick your team' : 'Pick a race'}</h2>
      </header>
      {!race && (
        <div className="racelist">
          {index.map((e) => (
            <button key={e.id} className="racecard" onClick={() => setRace(e.id)}>
              <span className="round">R{e.round}</span>
              <span className="rname">{e.name.replace(' Grand Prix', '')}</span>
              <span className="small muted">
                {e.date} · {e.totalLaps} laps · won by {e.winner}
              </span>
              <span className="small">
                {e.neutral.map((n) => (
                  <span key={n.lap} className={`chip chip-${n.kind.toLowerCase()}`}>
                    {n.kind} L{n.lap}
                  </span>
                ))}
              </span>
            </button>
          ))}
        </div>
      )}
      {race && bundle && (
        <div className="teamlist">
          {[...new Set(bundle.drivers.map((d) => d.team))].map((t) => {
            const ds = bundle.drivers.filter((d) => d.team === t);
            return (
              <button key={t} className="teamcard" onClick={() => onPick(race, t)}>
                <TeamBar color={ds[0].teamColor} />
                <span className="tname">{teamShort(t)}</span>
                <span className="small muted">
                  {ds
                    .map((d) => {
                      const c = bundle.classification.find((x) => x.driver === d.number);
                      return `${d.code} ${c?.position ? `P${c.position}` : c?.status ?? ''}`;
                    })
                    .join(' · ')}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function QualiScreen(props: { sess: Session; onRun: (plans: Record<number, RunPlan>) => void; onDone: (starts: Record<number, Compound>) => void; onExit: () => void }) {
  const { ctx } = props.sess;
  const q = props.sess.quali!;
  const b = ctx.bundle;
  const mine = q.playerDrivers;
  const [plans, setPlans] = useState<Record<number, RunPlan>>({});
  const [starts, setStarts] = useState<Record<number, Compound>>(props.sess.save.startCompounds);
  const part = q.part;
  const inPart = (d: number) => q.out[d] == null;
  const code = (d: number) => b.drivers.find((x) => x.number === d)?.code ?? '';
  const [c1, c2] = CUTS(Object.keys(q.times).length);

  const lastPart = (Math.min(3, part - 1) || 0) as 0 | 1 | 2 | 3;
  const table = useMemo(() => {
    if (!lastPart) return [];
    const ds = Object.keys(q.times).map(Number);
    return ds
      .filter((d) => q.times[d][lastPart - 1] != null || q.out[d] == null || q.out[d]! >= lastPart)
      .filter((d) => (q.out[d] ?? 4) >= lastPart)
      .sort((a, b2) => (q.times[a][lastPart - 1] ?? 999) - (q.times[b2][lastPart - 1] ?? 999));
  }, [q, lastPart]);
  const best = table.length ? q.times[table[0]][lastPart - 1] : null;

  return (
    <div className="quali">
      <header className="subbar">
        <button className="ghost" onClick={props.onExit}>
          ☰
        </button>
        <h2>
          {b.location} qualifying {part <= 3 ? `· Q${part}` : '· done'}
        </h2>
      </header>

      {part <= 3 && (
        <div className="panel">
          <h3>Run plan for Q{part}</h3>
          <p className="small muted">
            {part === 1 ? `Top ${c1} go through.` : part === 2 ? `Top ${c2} go through.` : 'Shoot-out for pole.'} Base times are your drivers' real laps.
          </p>
          {mine.map((d) =>
            inPart(d) ? (
              <div key={d} className="planrow">
                <b>{code(d)}</b>
                <div className="seg">
                  {(['safe', 'attack', 'tow', 'give-tow'] as RunPlan[])
                    .filter((p) => p !== 'give-tow' || mine.filter(inPart).length === 2)
                    .map((p) => (
                      <button key={p} className={(plans[d] ?? 'safe') === p ? 'on' : ''} onClick={() => setPlans({ ...plans, [d]: p })}>
                        {p === 'safe' ? 'Safe' : p === 'attack' ? 'Attack' : p === 'tow' ? 'Tow' : 'Give tow'}
                      </button>
                    ))}
                </div>
                <span className="small muted">
                  {planOdds(plans[d] ?? 'safe', plans[d] === 'tow' && mine.some((o) => o !== d && plans[o] === 'give-tow')).label}
                </span>
              </div>
            ) : (
              <div key={d} className="planrow muted">
                <b>{code(d)}</b> out in Q{q.out[d]}
              </div>
            ),
          )}
          <button className="primary wide" onClick={() => props.onRun(plans)}>
            Run Q{part}
          </button>
        </div>
      )}

      {lastPart > 0 && (
        <div className="panel">
          <h3>Q{lastPart} result</h3>
          <table className="qtable">
            <tbody>
              {table.map((d, i) => {
                const real = b.quali.find((x) => x.driver === d);
                const cut = (lastPart === 1 && i === c1) || (lastPart === 2 && i === c2);
                return (
                  <tr key={d} className={`${mine.includes(d) ? 'mine' : ''} ${cut ? 'cutline' : ''}`}>
                    <td className="pos">{i + 1}</td>
                    <td>
                      <TeamBar color={b.drivers.find((x) => x.number === d)?.teamColor ?? '#888'} />
                      {code(d)}
                    </td>
                    <td className="num">{lapTime(q.times[d][lastPart - 1])}</td>
                    <td className="num small muted">{i > 0 && best ? gap((q.times[d][lastPart - 1] ?? 0) - best, 3) : ''}</td>
                    <td className="small muted">{real?.times[lastPart - 1] != null ? `real ${lapTime(real.times[lastPart - 1]!)}` : `really out in Q${realOutIn(real?.times)}`}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {q.log.length > 0 && (
        <div className="panel">
          <h3>Session log</h3>
          <ul className="feed">
            {[...q.log].reverse().map((l, i) => (
              <li key={i} className={`ev ${l.d != null && mine.includes(l.d) ? 'ev-radio' : 'ev-intel'}`}>
                <span className="lapno">Q{l.part}</span> {l.text}
              </li>
            ))}
          </ul>
        </div>
      )}

      {part === 4 && (
        <div className="panel">
          <h3>Start tyres</h3>
          {mine.map((d) => (
            <div key={d} className="planrow">
              <b>{code(d)}</b> grid P{q.order.indexOf(d) + 1}
              <div className="boxrow">
                {compoundsFor(ctx).map((c) => (
                  <button key={c} className={`boxbtn ${starts[d] === c ? 'on' : ''}`} onClick={() => setStarts({ ...starts, [d]: c })}>
                    <Tyre c={c} size={22} />
                  </button>
                ))}
              </div>
            </div>
          ))}
          <p className="small muted">
            {b.track.graining ? 'Cold track: mediums grain from laps 3 to 8 and take time to warm up. ' : ''}
            Two dry compounds are required in the race unless you use wet tyres (30 s penalty otherwise).
            {b.track.maxLapsPerSet ? ` Max ${b.track.maxLapsPerSet} laps on any set, quali laps included.` : ''}
          </p>
          <button className="primary wide" onClick={() => props.onDone(starts)}>
            Go to the grid
          </button>
        </div>
      )}
    </div>
  );
}

export function Results({ sess, onHome, onRetry, drillResult }: { sess: Session; onHome: () => void; onRetry?: () => void; drillResult?: { best: DrillBest; isNew: boolean } | null }) {
  const { ctx, drill } = sess;
  const race = sess.race!;
  const b = ctx.bundle;
  const grade = gradeRace(b, race);
  const ds = drill ? scoreDrill(b, race, drill.team) : null;
  const res = race.result ?? [];
  return (
    <div className="results">
      <header className="subbar">
        <h2>
          {b.name} · {drill ? 'Drill result' : 'Race result'}
        </h2>
      </header>
      <div className="panel gradebox">
        <div className={`grade grade-${grade.letter[0]}`}>{grade.letter}</div>
        <div>
          <div className="big">{grade.summary}</div>
          <div className="small muted">
            Points {grade.points} vs real {grade.realPoints} · places {grade.positionsGained >= 0 ? '+' : ''}
            {grade.positionsGained}
            {ds && ` · drill score ${ds.score}`}
            {drillResult && (drillResult.best.attempts === 1 ? ' · first attempt' : drillResult.isNew ? ' · new personal best!' : ` · best ${drillResult.best.score}`)}
          </div>
        </div>
      </div>

      <div className="panel">
        <h3>Your cars vs real</h3>
        {race.playerDrivers.map((d) => {
          const car = race.cars[d];
          const r = res.find((x) => x.d === d);
          const real = b.classification.find((x) => x.driver === d);
          return (
            <div key={d} className="vsrow">
              <div>
                <TeamBar color={car.color} /> <b>{car.code}</b> P{r?.pos} <span className="muted">(real {real?.position ? `P${real.position}` : real?.status})</span>
                {r && r.penalty > 0 && <span className="warn small"> +{r.penalty} s penalties</span>}
              </div>
              <StintBar label="You" total={race.N} stints={car.stints.map((s) => ({ compound: s.compound, from: s.startLap, to: s.endLap ?? car.laps }))} />
              <StintBar label="Real" total={race.N} stints={(b.stints[d] ?? []).map((s) => ({ compound: s.compound, from: s.startLap, to: s.endLap }))} />
              {car.penalties.length > 0 && <div className="small warn">{car.penalties.map((p) => `${p.secs} s: ${p.why}`).join('; ')}</div>}
            </div>
          );
        })}
      </div>

      <div className="panel">
        <h3>Classification</h3>
        <table className="qtable">
          <tbody>
            {res.map((r) => {
              const car = race.cars[r.d];
              const real = b.classification.find((x) => x.driver === r.d);
              const diff = real?.position ? real.position - r.pos : 0;
              return (
                <tr key={r.d} className={car.player ? 'mine' : ''}>
                  <td className="pos">{r.pos}</td>
                  <td>
                    <TeamBar color={car.color} />
                    {car.code}
                  </td>
                  <td className="num small">{r.status === 'DNF' ? 'DNF' : r.lapsDown ? `+${r.lapsDown} lap` : r.pos === 1 ? lapTime(r.time) : gap(r.gap, 3)}</td>
                  <td className="small">{r.points ? `${r.points} pts` : ''}</td>
                  <td className={`small ${diff > 0 ? 'ok' : diff < 0 ? 'warn' : 'muted'}`}>
                    real {real?.position ? `P${real.position}` : real?.status}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="menu">
        {onRetry && (
          <button className="primary" onClick={onRetry}>
            Try again
          </button>
        )}
        <button onClick={onHome}>Home</button>
      </div>
    </div>
  );
}

function StintBar({ label, total, stints }: { label: string; total: number; stints: { compound: Compound; from: number; to: number }[] }) {
  return (
    <div className="stintbar">
      <span className="small muted lbl">{label}</span>
      <div className="bar">
        {stints.map((s, i) => (
          <span
            key={i}
            className={`seg-${s.compound.toLowerCase()}`}
            style={{ left: `${((s.from - 1) / total) * 100}%`, width: `${((s.to - s.from + 1) / total) * 100}%` }}
            title={`${s.compound.toLowerCase()} laps ${s.from}-${s.to}`}
          >
            {s.to - s.from >= 4 ? `${s.compound[0]} ${s.to - s.from + 1}` : ''}
          </span>
        ))}
      </div>
    </div>
  );
}

export function DrillList({ onPlay, onBack }: { onPlay: (d: Drill) => void; onBack: () => void }) {
  const [drills, setDrills] = useState<Drill[] | null>(null);
  const [bests, setBests] = useState<Record<string, DrillBest>>({});
  useEffect(() => {
    (async () => {
      const index = await loadIndex();
      const all: Drill[] = [];
      for (const e of index) {
        const ctx: RaceContext = await loadContext(e.id);
        all.push(...findDrills(ctx.bundle, ctx));
      }
      setDrills(all);
      setBests(Object.fromEntries((await listBests()).map((x) => [x.drillId, x])));
    })();
  }, []);
  return (
    <div className="drills">
      <header className="subbar">
        <button className="ghost" onClick={onBack}>
          ‹ Back
        </button>
        <h2>Scenario drills</h2>
      </header>
      <p className="small muted pad">
        The race runs exactly as it really did up to the moment. You get a few laps and up to 3 calls; then the AI strategist runs your cars to the flag. Score = points
        gained vs real × 10 + places gained.
      </p>
      {!drills && <p className="pad">Loading drills…</p>}
      <div className="drilllist">
        {drills?.map((d) => (
          <button key={d.id} className="drillcard" onClick={() => onPlay(d)}>
            <span className={`chip chip-${d.kind.toLowerCase()}`}>{d.kind === 'late' ? 'LATE' : d.kind.toUpperCase()}</span>
            <span className="dtitle">{d.title}</span>
            <span className="small">{teamShort(d.team)}</span>
            <span className="small muted">{d.brief}</span>
            {bests[d.id] && (
              <span className="small best">
                Best {bests[d.id].score} ({bests[d.id].pointsGained >= 0 ? '+' : ''}
                {bests[d.id].pointsGained} pts) · {bests[d.id].attempts} tries
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

export function raceLabel(b: RaceBundle, team: string) {
  return `${b.location} · ${teamShort(team)} (${playerDriversOf(b, team)
    .map((d) => b.drivers.find((x) => x.number === d)?.code)
    .join('/')})`;
}

export type { RaceState, QualiState };

/** The session a driver really went out in, from their Q1-Q3 times. */
function realOutIn(times: (number | null)[] | undefined): number {
  if (!times) return 1;
  let last = 0;
  times.forEach((t, i) => {
    if (t != null) last = i + 1;
  });
  return Math.max(1, last);
}
