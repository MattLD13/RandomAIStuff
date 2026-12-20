import { useEffect, useMemo, useState } from 'react';
import type { Compound, RaceBundle, RaceIndexEntry } from '../../data/types';
import { scoreDrill } from '../../engine/drills';
import { CUTS, planOdds, type QualiState, type RunPlan } from '../../engine/quali';
import type { RaceState } from '../../engine/race';
import { loadBundle, loadIndex } from '../data';
import { WHAT_IFS, circuitSlug, realRules, type WhatIf } from '../../engine/regs';
import { gap, lapTime, teamShort } from '../format';
import { gradeRace, playerDriversOf, weekendRules, type Session } from '../game';
import type { DrillResult } from '../App';
import { TeamBar, Tyre } from './bits';
import { DrillOutcome } from './Career';
import { compoundsFor } from './CarPanel';

export function RacePicker({ onPick, onBack }: { onPick: (raceId: string, team: string, whatIf: WhatIf[]) => void; onBack: () => void }) {
  const [index, setIndex] = useState<RaceIndexEntry[]>([]);
  const [year, setYear] = useState<number | null>(null);
  const [race, setRace] = useState<string | null>(null);
  const [team, setTeam] = useState<string | null>(null);
  const [whatIf, setWhatIf] = useState<WhatIf[]>([]);
  const [bundle, setBundle] = useState<RaceBundle | null>(null);
  useEffect(() => {
    loadIndex().then((ix) => {
      setIndex(ix);
      setYear((y) => y ?? Math.max(...ix.map((e) => e.year ?? 2026)));
    });
  }, []);
  useEffect(() => {
    if (race) loadBundle(race).then(setBundle);
  }, [race]);
  const years = [...new Set(index.map((e) => e.year ?? 2026))].sort();
  const real = bundle ? realRules(bundle.year, circuitSlug(bundle.circuit)) : null;
  const back = team ? () => setTeam(null) : race ? () => setRace(null) : onBack;
  return (
    <div className="picker">
      <header className="subbar">
        <button className="ghost" onClick={back}>
          ‹ Back
        </button>
        <h2>{team ? 'Rules' : race ? 'Pick your team' : 'Pick a race'}</h2>
      </header>
      {!race && (
        <>
          <div className="seg seasons">
            {years.map((y) => (
              <button key={y} className={y === year ? 'on' : ''} onClick={() => setYear(y)}>
                {y}
              </button>
            ))}
          </div>
          <div className="racelist">
            {index
              .filter((e) => (e.year ?? 2026) === year)
              .map((e) => (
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
        </>
      )}
      {race && !team && bundle && (
        <div className="teamlist">
          {[...new Set(bundle.drivers.map((d) => d.team))].map((t) => {
            const ds = bundle.drivers.filter((d) => d.team === t);
            return (
              <button key={t} className="teamcard" onClick={() => setTeam(t)}>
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
      {race && team && bundle && real && (
        <div className="panel rules">
          <h3>{bundle.year} rules at {bundle.location}</h3>
          <ul className="small">
            <li>Two dry compounds unless wet tyres are used.</li>
            <li>{real.overtakeAid === 'DRS' ? 'DRS within a second of the car ahead.' : 'Overtake mode (manual override) instead of DRS.'}</li>
            {real.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
          <h3>What-if rules</h3>
          <p className="small muted">Change the rules for this weekend. The AI strategists re-plan for them; your grade is still against the real result.</p>
          <div className="whatifs">
            {WHAT_IFS.filter((w) => !(w.id === 'fastest-lap' && real.fastestLapPoint)).map((w) => {
              const on = whatIf.includes(w.id);
              return (
                <button key={w.id} className={`whatif ${on ? 'on' : ''}`} onClick={() => setWhatIf(on ? whatIf.filter((x) => x !== w.id) : [...whatIf, w.id])}>
                  <b>{w.label}</b>
                  <span className="small">{w.text}</span>
                </button>
              );
            })}
          </div>
          <button className="primary wide" onClick={() => onPick(race, team, whatIf)}>
            {whatIf.length ? 'Start with what-if rules' : 'Start with the real rules'}
          </button>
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
  const rules = weekendRules(b, props.sess.save);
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
            {rules.twoCompounds ? 'Two dry compounds are required in the race unless you use wet tyres (30 s penalty otherwise). ' : 'No two-compound rule this weekend. '}
            {rules.notes.join(' ')}
          </p>
          <button className="primary wide" onClick={() => props.onDone(starts)}>
            Go to the grid
          </button>
        </div>
      )}
    </div>
  );
}

export function Results({
  sess,
  onHome,
  onRetry,
  onNext,
  drillResult,
}: {
  sess: Session;
  onHome: () => void;
  onRetry: () => void;
  onNext: (() => void) | null;
  drillResult: DrillResult | null;
}) {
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
      {drill && sess.entry && drillResult && (
        <DrillOutcome
          entry={sess.entry}
          score={drillResult.score}
          stars={drillResult.stars}
          best={drillResult.best}
          isNew={drillResult.isNew}
          prevStars={drillResult.prevStars}
          onRetry={onRetry}
          onNext={onNext}
        />
      )}
      <div className="panel gradebox">
        {/* A drill is graded in stars above; the letter is for full weekends. */}
        {!drill && <div className={`grade grade-${grade.letter[0]}`}>{grade.letter}</div>}
        <div>
          <div className="big">{grade.summary}</div>
          <div className="small muted">
            Points {grade.points} vs real {grade.realPoints} · places {grade.positionsGained >= 0 ? '+' : ''}
            {grade.positionsGained}
            {ds && ` · drill score ${ds.score}`}
            {race.rules.whatIf.length > 0 && ' · what-if rules (real teams raced under the real ones)'}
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
                  <td className="num small">{r.status !== 'FIN' ? r.status : r.lapsDown ? `+${r.lapsDown} lap` : r.pos === 1 ? lapTime(r.time) : gap(r.gap, 3)}</td>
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
        {!drill && (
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
