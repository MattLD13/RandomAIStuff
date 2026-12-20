import { useMemo } from 'react';
import type { RaceContext } from '../../engine/context';
import type { RaceState } from '../../engine/race';
import { cutDeltas, projectStrategies, rejoinIfBox } from '../../engine/strategy';
import { setsRemaining } from '../../engine/rules';
import { signed } from '../format';
import { Tyre } from './bits';

export function DecisionPanel({ ctx, race, d, pace }: { ctx: RaceContext; race: RaceState; d: number; pace: number }) {
  const car = race.cars[d];
  const withPace = useMemo(() => {
    const s = structuredClone(race);
    s.cars[d].pace = pace;
    return s;
  }, [race, d, pace]);
  const rejoin = useMemo(() => rejoinIfBox(ctx, race, d), [ctx, race, d]);
  const opts = useMemo(() => projectStrategies(ctx, withPace, d), [ctx, withPace, d]);
  const cuts = useMemo(() => cutDeltas(ctx, withPace, d), [ctx, withPace, d]);
  const sets = setsRemaining(car.inv);
  const status = ctx.bundle.status[race.lap] ?? 'G';
  if (car.retired) return null;
  return (
    <div className="panel decision">
      <div className="panel-head">
        <h2>Decision: {car.code}</h2>
        <span className="muted small">
          pit loss {(rejoin[0]?.loss ?? 0).toFixed(1)} s{status !== 'G' ? ` under ${status}` : ''}
        </span>
      </div>

      <h4>If we box this lap</h4>
      <table className="dtable">
        <tbody>
          {rejoin
            .filter((r) => r.available)
            .map((r) => (
              <tr key={r.compound}>
                <td>
                  <Tyre c={r.compound} size={18} />
                </td>
                <td>
                  rejoin <b>P{r.pos}</b>
                </td>
                <td className="small">{r.ahead ? `${r.ahead.code} ${r.ahead.gap.toFixed(1)} s ahead` : 'clear air'}</td>
                <td className="small">{r.behind ? `${r.behind.code} ${r.behind.gap.toFixed(1)} s behind` : ''}</td>
              </tr>
            ))}
        </tbody>
      </table>

      <h4>Projected to the flag (no traffic, no more SCs)</h4>
      <table className="dtable">
        <tbody>
          {opts.map((o) => (
            <tr key={o.label} className={o.delta === 0 ? 'best' : ''}>
              <td>{o.label}</td>
              <td className="num">{o.delta === 0 ? 'best' : `+${o.delta.toFixed(1)} s`}</td>
              <td className="small">
                {o.stops.length
                  ? o.stops.map((s, i) => (
                      <span key={i} className="stopchip">
                        <Tyre c={s.compound} size={14} /> lap {s.window[0] === s.window[1] ? s.window[0] : `${s.window[0]}-${s.window[1]}`}
                      </span>
                    ))
                  : '—'}
                {o.penalty ? <span className="warn"> +{o.penalty} s penalty</span> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {cuts.length > 0 && (
        <>
          <h4>Undercut / overcut (box next lap, rival a lap later)</h4>
          <table className="dtable">
            <tbody>
              {cuts.map((c) => (
                <tr key={c.kind}>
                  <td>{c.kind === 'undercut' ? `Undercut ${c.code}` : `Overcut ${c.code}`}</td>
                  <td className="small">gap {c.gap.toFixed(1)} s</td>
                  <td className="small">gain {signed(c.gain)} s</td>
                  <td className={c.net > 0 ? 'ok' : 'warn'}>{c.net > 0 ? `ahead by ${c.net.toFixed(1)}` : `behind by ${(-c.net).toFixed(1)}`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h4>Sets left</h4>
      <div className="sets">
        {Object.entries(sets).map(([c, n]) => (
          <span key={c} className="setchip">
            <Tyre c={c as any} size={16} /> {n.fresh} new{n.used ? `, ${n.used} used` : ''}
          </span>
        ))}
        {race.rules.maxLapsPerSet ? <span className="setchip warn">max {race.rules.maxLapsPerSet} laps a set</span> : null}
        {race.rules.minStops ? <span className="setchip warn">min {race.rules.minStops} stops</span> : null}
      </div>
    </div>
  );
}
