import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Compound } from '../../data/types';
import type { Command, TeamOrder } from '../../engine/race';
import { windowEnd, type Session } from '../game';
import { Flag, Modal, Tyre } from './bits';
import { CarPanel, compoundsFor, type CarPending } from './CarPanel';
import { DegChart, LapChart } from './Charts';
import { DecisionPanel } from './Decision';
import { Radio } from './Radio';
import { DrillBrief } from './Career';
import { LAP_MS, LAP_MS_NO_CALLS, TIMEOUTS, TIMEOUT_MS } from '../career';
import { Tower } from './Tower';

type Tab = 'wall' | 'strategy' | 'charts' | 'radio';

export function PitWall({ sess, onAdvance, onExit }: { sess: Session; onAdvance: (cmds: Command[]) => void; onExit: () => void }) {
  const { ctx, drill } = sess;
  const race = sess.race!;
  const mine = race.playerDrivers;
  const [selected, setSelected] = useState<number>(mine[0]);
  const [pending, setPending] = useState<Record<number, CarPending>>({});
  const [order, setOrder] = useState<TeamOrder>(race.teamOrder);
  const [auto, setAuto] = useState<0 | 1 | 4>(0);
  const [tab, setTab] = useState<Tab>('wall');
  const [help, setHelp] = useState(false);
  const [stack, setStack] = useState<Record<number, Compound> | null>(null);
  const wide = useWide();
  const lastEventCount = useRef(race.events.length);

  // Pending state follows the race (pace carries over, box calls clear after each lap).
  useEffect(() => {
    setPending(Object.fromEntries(mine.map((d) => [d, { box: race.cars[d].box?.compound ?? null, pace: race.cars[d].pace }])));
    setOrder(race.teamOrder === 'swap' ? 'swap' : race.teamOrder);
  }, [race.lap, race.finished]); // eslint-disable-line react-hooks/exhaustive-deps

  const callsUsed = sess.save.calls ?? 0;
  const inWindow = drill ? !sess.save.windowClosed && race.lap < windowEnd(drill) : true;
  const pendingCalls = useMemo(() => {
    let n = 0;
    for (const d of mine) {
      const p = pending[d];
      if (!p) continue;
      if (p.box) n++;
      if (Math.abs(p.pace - race.cars[d].pace) > 1e-9) n++;
    }
    if (order !== race.teamOrder) n++;
    return n;
  }, [pending, order, race, mine]);
  const callsLeft = drill ? drill.maxCalls - callsUsed - pendingCalls : Infinity;
  const locked = drill
    ? !inWindow
      ? 'Decision window closed: the AI strategist has your cars.'
      : callsLeft <= 0
        ? 'No calls left in this drill.'
        : null
    : null;

  // The drill clock: each lap in the decision window runs on a shot clock; timeouts stop it.
  const [started, setStarted] = useState(() => !drill || !sess.entry || callsUsed > 0 || race.lap >= drill.startLap);
  const clockOn = !!drill && inWindow && !race.finished && started;
  const lapMs = callsLeft <= 0 ? LAP_MS_NO_CALLS : LAP_MS;
  const [clock, setClock] = useState(lapMs);
  const [timeouts, setTimeouts] = useState(TIMEOUTS);
  const [timeoutLeft, setTimeoutLeft] = useState(0);
  useEffect(() => setClock(lapMs), [race.lap]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (callsLeft <= 0) setClock((c) => Math.min(c, LAP_MS_NO_CALLS));
  }, [callsLeft]);
  const inTimeout = timeoutLeft > 0;
  useEffect(() => {
    if (!clockOn) return;
    const t = setInterval(() => (inTimeout ? setTimeoutLeft((x) => Math.max(0, x - 100)) : setClock((c) => c - 100)), 100);
    return () => clearInterval(t);
  }, [clockOn, inTimeout]);
  const callTimeout = useCallback(() => {
    if (!clockOn || inTimeout || timeouts <= 0) return;
    setTimeouts((n) => n - 1);
    setTimeoutLeft(TIMEOUT_MS);
  }, [clockOn, inTimeout, timeouts]);

  const buildCommands = useCallback((): Command[] => {
    const cmds: Command[] = [];
    for (const d of mine) {
      const p = pending[d];
      const car = race.cars[d];
      if (!p || car.retired) continue;
      if (Math.abs(p.pace - car.pace) > 1e-9) cmds.push({ type: 'pace', driver: d, delta: p.pace });
      if (p.box && !car.box) cmds.push({ type: 'box', driver: d, compound: p.box });
      if (!p.box && car.box) cmds.push({ type: 'cancelBox', driver: d });
    }
    if (order !== race.teamOrder) cmds.push({ type: 'order', order });
    return cmds;
  }, [pending, order, race, mine]);

  const next = useCallback(() => {
    if (race.finished) return;
    onAdvance(buildCommands());
  }, [race.finished, onAdvance, buildCommands]);

  useEffect(() => {
    if (clockOn && !inTimeout && clock <= 0) next();
  }, [clock, clockOn, inTimeout, next]);

  // Autoplay: pause on anything important for us.
  useEffect(() => {
    const n = race.events.length;
    const fresh = race.events.slice(lastEventCount.current);
    lastEventCount.current = n;
    if (auto && fresh.some((e) => e.important)) setAuto(0);
  }, [race.events, auto]);
  useEffect(() => {
    if (!auto || race.finished) return;
    const t = setTimeout(next, auto === 4 ? 180 : 750);
    return () => clearTimeout(t);
  }, [auto, race.lap, race.finished, next]);
  // In a drill, once the window closes run straight to the flag.
  useEffect(() => {
    if (drill && sess.save.windowClosed && !race.finished && !auto) setAuto(4);
  }, [drill, sess.save.windowClosed, race.finished, auto]);

  const setBox = (d: number, c: Compound | null) => setPending((p) => ({ ...p, [d]: { ...p[d], box: c } }));
  const setPace = (d: number, v: number) => setPending((p) => ({ ...p, [d]: { ...p[d], pace: Math.round(v * 100) / 100 } }));

  // Keyboard shortcuts on desktop.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      const k = e.key.toLowerCase();
      if (k === ' ') {
        e.preventDefault();
        next();
      } else if (k === 't') callTimeout();
      else if (k === 'a') setAuto((a) => (a ? 0 : 1));
      else if (k === 'f') setAuto((a) => (a === 4 ? 0 : 4));
      else if (k === '1' && mine[0] != null) setSelected(mine[0]);
      else if (k === '2' && mine[1] != null) setSelected(mine[1]);
      else if (locked) return;
      else if (k === 's') setBox(selected, 'SOFT');
      else if (k === 'm') setBox(selected, 'MEDIUM');
      else if (k === 'h') setBox(selected, 'HARD');
      else if (k === 'i' && compoundsFor(ctx).includes('INTERMEDIATE')) setBox(selected, 'INTERMEDIATE');
      else if (k === 'c' || k === 'escape') setBox(selected, null);
      else if (k === 'arrowup') setPace(selected, -0.3);
      else if (k === 'arrowdown') setPace(selected, 0.4);
      else if (k === 'n') setPace(selected, 0);
      else if (k === 'o') setOrder('swap');
      else if (k === 'l') setOrder((o) => (o === 'hold' ? 'free' : 'hold'));
      else if (k === 'd' && mine.length === 2) setStack(Object.fromEntries(mine.map((d) => [d, race.cars[d].tyre.compound === 'HARD' ? 'MEDIUM' : 'HARD'])));
      else if (k === '?') setHelp(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, mine, selected, locked, ctx, race, callTimeout]);

  const status = race.finished ? 'END' : ctx.bundle.status[race.lap] ?? 'G';
  const L = Math.min(race.N, race.lap + 1);
  const selPace = pending[selected]?.pace ?? race.cars[selected]?.pace ?? 0;

  const tower = <Tower ctx={ctx} race={race} selected={selected} onSelect={setSelected} />;
  const cars = (
    <div className="cars">
      {mine.map((d) => (
        <CarPanel
          key={d}
          ctx={ctx}
          race={race}
          d={d}
          pending={pending[d] ?? { box: null, pace: 0 }}
          selected={selected === d}
          locked={locked}
          onSelect={() => setSelected(d)}
          onBox={(c) => setBox(d, c)}
          onPace={(v) => setPace(d, v)}
        />
      ))}
      {mine.length === 2 && (
        <div className="panel orders">
          <div className="row-label">Team orders</div>
          <div className="seg">
            {(['free', 'hold', 'swap'] as const).map((o) => (
              <button key={o} disabled={!!locked} className={order === o ? 'on' : ''} onClick={() => setOrder(o)}>
                {o === 'free' ? 'Race' : o === 'hold' ? 'Hold position' : 'Swap'}
              </button>
            ))}
          </div>
          <button
            className="wide"
            disabled={!!locked || L >= race.N}
            onClick={() => setStack(Object.fromEntries(mine.map((d) => [d, race.cars[d].tyre.compound === 'HARD' ? 'MEDIUM' : 'HARD'])))}
          >
            Double stack…
          </button>
        </div>
      )}
    </div>
  );
  const decision = <DecisionPanel ctx={ctx} race={race} d={selected} pace={selPace} />;
  const charts = (
    <>
      <LapChart ctx={ctx} race={race} />
      {!race.cars[selected]?.retired && <DegChart ctx={ctx} race={race} selected={selected} pace={selPace} />}
    </>
  );
  const radio = <Radio race={race} />;

  return (
    <div className="wall">
      <header className="topbar">
        <button className="ghost" onClick={onExit} aria-label="Menu">
          ☰
        </button>
        <div className="lapbox">
          <span className="lapnum">
            {race.finished ? 'FINISH' : `LAP ${L}`}
            <span className="muted">/{race.N}</span>
          </span>
          <Flag status={status} />
        </div>
        <div className="race-name small muted">{ctx.bundle.location}</div>
        {drill && (
          <div className="drillbar small">
            {inWindow ? `Calls ${Math.max(0, callsLeft)}/${drill.maxCalls} · window to lap ${windowEnd(drill)}` : 'AI running to the flag'}
          </div>
        )}
        {clockOn && (
          <div className={`shotclock ${clock < 3500 && !inTimeout ? 'urgent' : ''}`} title="Shot clock: the lap runs when it hits zero">
            <div className="track">
              <div className="fill" style={{ width: `${Math.max(0, (inTimeout ? timeoutLeft / TIMEOUT_MS : clock / lapMs) * 100)}%` }} />
            </div>
            <span className="secs">{inTimeout ? `TO ${Math.ceil(timeoutLeft / 1000)}` : Math.max(0, Math.ceil(clock / 1000))}</span>
            {inTimeout ? (
              <button className="ghost small" onClick={() => setTimeoutLeft(0)}>
                Resume
              </button>
            ) : (
              <button className="ghost small" onClick={callTimeout} disabled={timeouts <= 0} title="Timeout (T): stops the clock for 30 s">
                Timeout {'●'.repeat(timeouts)}
                {'○'.repeat(TIMEOUTS - timeouts)}
              </button>
            )}
          </div>
        )}
        <div className="controls">
          {!clockOn && (
            <>
              <button className={`ghost ${auto === 1 ? 'on' : ''}`} onClick={() => setAuto((a) => (a === 1 ? 0 : 1))} title="Autoplay (A)">
                {auto === 1 ? '❚❚' : '▶'}
              </button>
              <button className={`ghost ${auto === 4 ? 'on' : ''}`} onClick={() => setAuto((a) => (a === 4 ? 0 : 4))} title="Fast (F)">
                ⏩
              </button>
            </>
          )}
          <button className="primary" onClick={next} disabled={race.finished} title="Next lap (Space)">
            {pendingCalls ? `Next lap · ${pendingCalls} call${pendingCalls > 1 ? 's' : ''}` : 'Next lap'}
          </button>
          <button className="ghost desk" onClick={() => setHelp(true)} title="Shortcuts (?)">
            ?
          </button>
        </div>
      </header>

      {wide ? (
      <div className="desk-grid">
        <div className="col col-tower">{tower}</div>
        <div className="col col-cars">
          {cars}
          {decision}
        </div>
        <div className="col col-side">
          {charts}
          {radio}
        </div>
      </div>

      ) : (
      <div className="mobile">
        {tab === 'wall' && (
          <>
            {cars}
            {tower}
          </>
        )}
        {tab === 'strategy' && (
          <>
            <div className="seg">
              {mine.map((d) => (
                <button key={d} className={selected === d ? 'on' : ''} onClick={() => setSelected(d)}>
                  {race.cars[d].code}
                </button>
              ))}
            </div>
            {decision}
          </>
        )}
        {tab === 'charts' && charts}
        {tab === 'radio' && radio}
      </div>
      )}
      {!wide && <nav className="tabbar">
        {(['wall', 'strategy', 'charts', 'radio'] as Tab[]).map((t) => (
          <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {t === 'wall' ? 'Wall' : t === 'strategy' ? 'Strategy' : t === 'charts' ? 'Charts' : 'Radio'}
          </button>
        ))}
      </nav>}

      {drill && sess.entry && !started && (
        <DrillBrief
          entry={sess.entry}
          drivers={mine.map((d) => race.cars[d].code).join(' / ')}
          onGo={() => {
            setStarted(true);
            setClock(LAP_MS);
          }}
          onExit={onExit}
        />
      )}
      {stack && (
        <Modal title="Double stack" onClose={() => setStack(null)}>
          <p className="small">
            Both cars box this lap. The trailing car waits for its teammate: about the stationary time plus a second, minus the gap
            between them when they arrive (60% of the green-flag gap under SC/VSC).
          </p>
          {mine.map((d) => (
            <div key={d} className="stackrow">
              <b>{race.cars[d].code}</b>
              {compoundsFor(ctx).map((c) => (
                <button key={c} className={`boxbtn ${stack[d] === c ? 'on' : ''}`} onClick={() => setStack({ ...stack, [d]: c })}>
                  <Tyre c={c} size={20} />
                </button>
              ))}
            </div>
          ))}
          <div className="modal-actions">
            <button className="ghost" onClick={() => setStack(null)}>
              Cancel
            </button>
            <button
              className="primary"
              onClick={() => {
                for (const d of mine) setBox(d, stack[d]);
                setStack(null);
              }}
            >
              Box both
            </button>
          </div>
        </Modal>
      )}
      {help && (
        <Modal title="Keyboard shortcuts" onClose={() => setHelp(false)}>
          <table className="dtable">
            <tbody>
              {[
                ['Space', 'Next lap (sends queued calls; in a drill, snaps the clock)'],
                ['T', 'Timeout in a drill (stops the clock for 30 s)'],
                ['A / F', 'Autoplay / fast autoplay (pauses on events)'],
                ['1 / 2', 'Select car'],
                ['S M H I', 'Box selected car: soft, medium, hard, inter'],
                ['C or Esc', 'Cancel box'],
                ['↑ / N / ↓', 'Push / normal / manage'],
                ['D', 'Double stack'],
                ['O / L', 'Swap / hold position'],
              ].map(([k, v]) => (
                <tr key={k}>
                  <td>
                    <kbd>{k}</kbd>
                  </td>
                  <td>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Modal>
      )}
    </div>
  );
}

const WIDE = '(min-width: 980px)';
function useWide(): boolean {
  const [wide, setWide] = useState(() => typeof matchMedia !== 'undefined' && matchMedia(WIDE).matches);
  useEffect(() => {
    const mq = matchMedia(WIDE);
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return wide;
}
