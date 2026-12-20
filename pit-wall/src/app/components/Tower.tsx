import { useState } from 'react';
import type { RaceContext } from '../../engine/context';
import { towerRows, type RaceState } from '../../engine/race';
import { gap, lapTime } from '../format';
import { TeamBar, Tyre } from './bits';

export function Tower({ ctx, race, selected, onSelect }: { ctx: RaceContext; race: RaceState; selected: number | null; onSelect: (d: number) => void }) {
  const [mode, setMode] = useState<'int' | 'gap'>('int');
  const [intel, setIntel] = useState<number | null>(null);
  const rows = towerRows(race);
  const realOrder = race.lap > 0 ? ctx.realOrder[race.lap - 1] ?? [] : ctx.bundle.grid;
  return (
    <div className="panel tower">
      <div className="panel-head">
        <h2>Timing</h2>
        <div className="seg small">
          <button className={mode === 'int' ? 'on' : ''} onClick={() => setMode('int')}>
            Interval
          </button>
          <button className={mode === 'gap' ? 'on' : ''} onClick={() => setMode('gap')}>
            Leader
          </button>
        </div>
      </div>
      <table className="tower-table">
        <tbody>
          {rows.map((r) => {
            const car = r.car;
            const last = car.history[car.history.length - 1];
            const inPit = last && (last.kind === 'in' || last.kind === 'inout') && !car.retired;
            const out = last?.kind === 'out';
            const realPos = realOrder.indexOf(r.d) + 1;
            const value = car.retired
              ? 'OUT'
              : r.pos === 1
                ? lapTime(car.lastLap)
                : r.lapsDown > 0
                  ? `+${r.lapsDown} LAP`
                  : mode === 'int'
                    ? gap(r.interval)
                    : gap(r.gap);
            return (
              <tr
                key={r.d}
                className={`${car.player ? 'mine' : ''} ${selected === r.d ? 'sel' : ''} ${car.retired ? 'ret' : ''}`}
                onClick={() => (car.player ? onSelect(r.d) : setIntel(intel === r.d ? null : r.d))}
              >
                <td className="pos">{car.retired ? '' : r.pos}</td>
                <td className="code">
                  <TeamBar color={car.color} />
                  {car.code}
                  {race.playerTeam && realPos > 0 && !car.retired && race.lap > 0 && (
                    <span className={`delta ${realPos > r.pos ? 'up' : realPos < r.pos ? 'down' : ''}`} title={`Really P${realPos} at this point`}>
                      {realPos !== r.pos ? (realPos > r.pos ? `▲${realPos - r.pos}` : `▼${r.pos - realPos}`) : ''}
                    </span>
                  )}
                </td>
                <td className="gapcell">{value}</td>
                <td className="tyrecell">{!car.retired && <Tyre c={car.tyre.compound} age={car.setAge} size={18} />}</td>
                <td className="stops">{inPit ? <span className="pit">PIT</span> : out ? <span className="pit out">OUT</span> : car.stops}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {intel != null && (
        <div className="intel">
          <IntelCard race={race} d={intel} />
        </div>
      )}
    </div>
  );
}

function IntelCard({ race, d }: { race: RaceState; d: number }) {
  const car = race.cars[d];
  return (
    <div>
      <b>{car.code}</b> {car.team}: {car.stints.map((s) => `${s.compound[0]}${s.ageAtStart ? '(u)' : ''} ${s.startLap}-${s.endLap ?? ''}`).join(' → ')}. Last{' '}
      {lapTime(car.lastLap)}, best {lapTime(car.best)}.{car.heldBy != null ? ` Held up by ${race.cars[car.heldBy].code}.` : ''}
    </div>
  );
}
