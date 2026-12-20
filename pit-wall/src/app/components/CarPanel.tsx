import { useMemo, useState } from 'react';
import type { Compound } from '../../data/types';
import { DRY } from '../../data/types';
import type { RaceContext } from '../../engine/context';
import { MODE_DELTA, compoundModel, lapsToCliff } from '../../engine/model';
import type { RaceState } from '../../engine/race';
import { ruleProblems } from '../../engine/regs';
import { checkBox, setsRemaining, type Warning } from '../../engine/rules';
import { stintProjection } from '../../engine/strategy';
import { gap, lapTime, paceLabel } from '../format';
import { Modal, TeamBar, Tyre } from './bits';

export interface CarPending {
  box: Compound | null;
  pace: number;
}

export function compoundsFor(ctx: RaceContext): Compound[] {
  return ctx.bundle.wetness.some((w) => w > 0) ? [...DRY, 'INTERMEDIATE', 'WET'] : DRY;
}

export function CarPanel(props: {
  ctx: RaceContext;
  race: RaceState;
  d: number;
  pending: CarPending;
  selected: boolean;
  locked: string | null;
  onSelect: () => void;
  onBox: (c: Compound | null) => void;
  onPace: (delta: number) => void;
}) {
  const { ctx, race, d, pending, locked } = props;
  const car = race.cars[d];
  const b = ctx.bundle;
  const [confirm, setConfirm] = useState<{ c: Compound; warnings: Warning[] } | null>(null);
  const idx = race.order.indexOf(d);
  const ahead = idx > 0 ? race.cars[race.order[idx - 1]] : null;
  const behind = race.order[idx + 1] != null ? race.cars[race.order[idx + 1]] : null;
  const cm = compoundModel(b.model, car.tyre.compound);
  const sets = setsRemaining(car.inv);
  const L = race.lap + 1;
  const proj = useMemo(() => stintProjection(ctx, race, d, pending.pace, 12), [ctx, race, d, pending.pace]);
  const cliff = {
    push: lapsToCliff(b.model, car.tyre, MODE_DELTA.push),
    normal: lapsToCliff(b.model, car.tyre, MODE_DELTA.normal),
    manage: lapsToCliff(b.model, car.tyre, MODE_DELTA.manage),
  };
  const ruleProbs = ruleProblems(race.rules, car.stints);
  const ruleOk = ruleProbs.length === 0;

  const box = (c: Compound) => {
    const warnings = checkBox({
      stints: car.stints,
      inventory: car.inv,
      compound: c,
      lap: L,
      totalLaps: race.N,
      maxLapsPerSet: race.rules.maxLapsPerSet,
      rules: race.rules,
      code: car.code,
    });
    if (warnings.some((w) => w.level === 'danger' || w.level === 'warn')) setConfirm({ c, warnings });
    else props.onBox(c);
  };

  if (car.retired)
    return (
      <div className="panel car retired">
        <div className="car-head">
          <TeamBar color={car.color} /> <b>{car.code}</b> <span className="muted">retired</span>
        </div>
      </div>
    );

  return (
    <div className={`panel car ${props.selected ? 'sel' : ''}`} onClick={props.onSelect}>
      <div className="car-head">
        <TeamBar color={car.color} />
        <b className="big">{car.code}</b>
        <span className="pos-badge">P{idx + 1}</span>
        <Tyre c={car.tyre.compound} age={car.setAge} />
        <span className="muted small">
          last {lapTime(car.lastLap)} · best {lapTime(car.best)}
        </span>
      </div>
      <div className="car-gaps small">
        <span>{ahead ? `${ahead.code} ${gap(car.cum - ahead.cum)}` : 'Leading'}</span>
        <span>{behind && !behind.retired ? `${behind.code} ${gap(behind.cum - car.cum)}` : ''}</span>
        <span className={ruleOk ? 'ok' : 'warn'}>{ruleOk ? 'rules met ✓' : ruleProbs.join(', ')}</span>
      </div>

      <div className="cliff-row small">
        <span title="Laps to the cliff in each mode">Cliff in</span>
        <span className={cliff.push < 3 ? 'warn' : ''}>Push {Math.floor(cliff.push)}</span>
        <span className={cliff.normal < 3 ? 'warn' : ''}>Normal {Math.floor(cliff.normal)}</span>
        <span className={cliff.manage < 3 ? 'warn' : ''}>Manage {Math.floor(cliff.manage)}</span>
        <span className="muted">(cliff at {cm.cliff} laps)</span>
      </div>
      <Sparkline proj={proj} />

      <div className="row-label">Pace: {paceLabel(pending.pace)}</div>
      <div className="seg" onClick={(e) => e.stopPropagation()}>
        {(['push', 'normal', 'manage'] as const).map((m) => (
          <button key={m} disabled={!!locked} className={Math.abs(pending.pace - MODE_DELTA[m]) < 0.01 ? 'on' : ''} onClick={() => props.onPace(MODE_DELTA[m])}>
            {m === 'push' ? 'Push' : m === 'normal' ? 'Normal' : 'Manage'}
          </button>
        ))}
      </div>
      <input
        type="range"
        min={-0.3}
        max={0.4}
        step={0.05}
        value={pending.pace}
        disabled={!!locked}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => props.onPace(+e.target.value)}
        aria-label="Target lap delta"
        className="slider"
      />

      <div className="row-label">
        Box
        {pending.box && <span className="boxcall">BOX BOX: {pending.box.toLowerCase()} this lap</span>}
      </div>
      <div className="boxrow" onClick={(e) => e.stopPropagation()}>
        {compoundsFor(ctx).map((c) => {
          const n = sets[c];
          const count = n ? n.fresh + n.used : 0;
          return (
            <button key={c} className={`boxbtn ${pending.box === c ? 'on' : ''}`} disabled={!!locked || count === 0 || L >= race.N} onClick={() => box(c)}>
              <Tyre c={c} size={20} />
              <span className="small">{n ? `${n.fresh}n ${n.used}u` : '0'}</span>
            </button>
          );
        })}
        {pending.box && (
          <button className="ghost" onClick={() => props.onBox(null)}>
            Cancel
          </button>
        )}
      </div>
      {locked && <div className="small muted">{locked}</div>}

      {confirm && (
        <Modal title={`Box ${car.code} for ${confirm.c.toLowerCase()}?`} onClose={() => setConfirm(null)}>
          {confirm.warnings.map((w, i) => (
            <p key={i} className={w.level}>
              {w.text}
            </p>
          ))}
          <div className="modal-actions">
            <button className="ghost" onClick={() => setConfirm(null)}>
              Don't box
            </button>
            <button
              className="danger"
              onClick={() => {
                props.onBox(confirm.c);
                setConfirm(null);
              }}
            >
              Box anyway
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function Sparkline({ proj }: { proj: ReturnType<typeof stintProjection> }) {
  if (!proj.laps.length) return null;
  const W = 300;
  const H = 46;
  const ts = [...proj.laps.map((p) => p.t), proj.fresh];
  const lo = Math.min(...ts) - 0.1;
  const hi = Math.max(...ts) + 0.1;
  const x = (i: number) => 4 + ((W - 8) * i) / Math.max(1, proj.laps.length - 1);
  const y = (t: number) => 4 + ((H - 8) * (t - lo)) / (hi - lo || 1);
  const first = proj.laps[0].t;
  const last = proj.laps[proj.laps.length - 1];
  return (
    <div className="spark">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
        <line x1={0} x2={W} y1={y(proj.fresh)} y2={y(proj.fresh)} stroke="#6fd18a" strokeDasharray="2 3" />
        {proj.laps.map((p, i) => (i > 0 ? <line key={i} x1={x(i - 1)} x2={x(i)} y1={y(proj.laps[i - 1].t)} y2={y(p.t)} stroke={p.pastCliff ? '#e8333a' : '#9fb3c8'} strokeWidth={2} /> : null))}
      </svg>
      <div className="spark-label small">
        next {proj.laps.length} laps: {lapTime(first)} → {lapTime(last.t)}
        {last.pastCliff ? ' (past the cliff)' : ''} · fresh set {lapTime(proj.fresh)}
      </div>
    </div>
  );
}
