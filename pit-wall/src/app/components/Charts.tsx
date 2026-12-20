import type { RaceContext } from '../../engine/context';
import type { RaceState } from '../../engine/race';
import { stintProjection } from '../../engine/strategy';
import { COMPOUND_COLOR, lapTime } from '../format';

const W = 360;

/** Position by lap for every car; the player's cars bold, their real positions dashed. */
export function LapChart({ ctx, race }: { ctx: RaceContext; race: RaceState }) {
  const H = 220;
  const n = Object.keys(race.cars).length;
  const N = race.N;
  const x = (lap: number) => 24 + ((W - 30) * lap) / N;
  const y = (pos: number) => 8 + ((H - 20) * (pos - 1)) / Math.max(1, n - 1);
  const cars = Object.values(race.cars).sort((a, b) => Number(a.player) - Number(b.player));
  const grid = (d: number) => (race.gridSlot[d] ?? n - 1) + 1;
  return (
    <div className="panel chart">
      <div className="panel-head">
        <h2>Lap chart</h2>
        <span className="muted small">dashed: where your cars really were</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="svgchart" role="img" aria-label="Position by lap">
        {[1, 5, 10, 15, 20].filter((p) => p <= n).map((p) => (
          <g key={p}>
            <line x1={22} x2={W - 4} y1={y(p)} y2={y(p)} className="gridline" />
            <text x={2} y={y(p) + 3} className="axis">
              P{p}
            </text>
          </g>
        ))}
        {[10, 20, 30, 40, 50, 60, 70].filter((l) => l < N).map((l) => (
          <text key={l} x={x(l)} y={H - 1} className="axis" textAnchor="middle">
            {l}
          </text>
        ))}
        {race.playerDrivers.map((d) => {
          const pts = [`${x(0)},${y(ctx.realGridSlot[d] != null ? ctx.realGridSlot[d] + 1 : grid(d))}`];
          for (let L = 1; L <= race.lap; L++) {
            const p = ctx.realOrder[L - 1]?.indexOf(d);
            if (p == null || p < 0) break;
            pts.push(`${x(L)},${y(p + 1)}`);
          }
          return <polyline key={`r${d}`} points={pts.join(' ')} fill="none" stroke={race.cars[d].color} strokeWidth={1.5} strokeDasharray="3 3" opacity={0.8} />;
        })}
        {cars.map((c) => {
          const pts = [`${x(0)},${y(grid(c.d))}`, ...c.history.map((h) => `${x(h.lap)},${y(h.pos)}`)];
          return (
            <polyline
              key={c.d}
              points={pts.join(' ')}
              fill="none"
              stroke={c.color}
              strokeWidth={c.player ? 2.6 : 1}
              opacity={c.player ? 1 : 0.45}
            />
          );
        })}
        {race.playerDrivers.map((d) => {
          const c = race.cars[d];
          const h = c.history[c.history.length - 1];
          if (!h) return null;
          return (
            <text key={`l${d}`} x={Math.min(W - 26, x(h.lap) + 3)} y={y(h.pos) - 3} className="axis strong" fill={c.color}>
              {c.code}
            </text>
          );
        })}
      </svg>
    </div>
  );
}

/** Lap times for the player's cars, and the projected rest of the stint at the chosen pace. */
export function DegChart({ ctx, race, selected, pace }: { ctx: RaceContext; race: RaceState; selected: number; pace: number }) {
  const H = 200;
  const car = race.cars[selected];
  const proj = stintProjection(ctx, race, selected, pace, 30);
  const pts = race.playerDrivers.flatMap((d) =>
    race.cars[d].history.filter((h) => h.kind === 'normal' || h.kind === 'restart').map((h) => ({ d, lap: h.lap, t: h.t, c: h.compound })),
  );
  const all = [...pts.map((p) => p.t), ...proj.laps.map((p) => p.t), proj.fresh];
  if (!all.length) return null;
  const lo = Math.min(...all) - 0.3;
  const hi = Math.min(Math.max(...all) + 0.3, lo + 6);
  const N = race.N;
  const x = (lap: number) => 30 + ((W - 36) * lap) / N;
  const y = (t: number) => 6 + ((H - 22) * (Math.min(hi, t) - lo)) / (hi - lo);
  const ticks = [lo + 0.3, (lo + hi) / 2, hi - 0.3];
  const cliffLap = proj.laps.find((p) => p.pastCliff)?.lap;
  return (
    <div className="panel chart">
      <div className="panel-head">
        <h2>Lap times and stint projection</h2>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="svgchart" role="img" aria-label="Lap times">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={28} x2={W - 4} y1={y(t)} y2={y(t)} className="gridline" />
            <text x={0} y={y(t) + 3} className="axis">
              {lapTime(t)}
            </text>
          </g>
        ))}
        <line x1={x(race.lap)} x2={x(N)} y1={y(proj.fresh)} y2={y(proj.fresh)} stroke="#6fd18a" strokeDasharray="2 3" />
        <text x={x(N) - 2} y={y(proj.fresh) - 3} className="axis" textAnchor="end" fill="#6fd18a">
          fresh set
        </text>
        {pts.map((p, i) => (
          <circle key={i} cx={x(p.lap)} cy={y(p.t)} r={p.d === selected ? 2.4 : 1.6} fill={COMPOUND_COLOR[p.c]} opacity={p.d === selected ? 1 : 0.45} />
        ))}
        <polyline
          points={proj.laps.map((p) => `${x(p.lap)},${y(p.t)}`).join(' ')}
          fill="none"
          stroke={COMPOUND_COLOR[car.tyre.compound]}
          strokeWidth={2}
          strokeDasharray="5 3"
        />
        {cliffLap && (
          <g>
            <line x1={x(cliffLap)} x2={x(cliffLap)} y1={6} y2={H - 16} stroke="#e8333a" strokeDasharray="3 3" />
            <text x={x(cliffLap) + 3} y={14} className="axis" fill="#e8333a">
              cliff
            </text>
          </g>
        )}
      </svg>
      <div className="small muted">
        {car.code}: dashed line is the rest of this stint at the chosen pace. Laps past the cliff turn slow fast.
      </div>
    </div>
  );
}
