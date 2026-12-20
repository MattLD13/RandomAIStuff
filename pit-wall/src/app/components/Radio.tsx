import { useState } from 'react';
import type { RaceState } from '../../engine/race';

export function Radio({ race, limit = 60 }: { race: RaceState; limit?: number }) {
  const [mineOnly, setMineOnly] = useState(false);
  const events = race.events
    .filter((e) => !mineOnly || e.kind === 'control' || e.kind === 'warning' || (e.d != null && race.cars[e.d]?.player) || e.kind === 'team')
    .slice(-limit)
    .reverse();
  return (
    <div className="panel radio">
      <div className="panel-head">
        <h2>Radio</h2>
        <label className="small">
          <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} /> my team
        </label>
      </div>
      <ul className="feed">
        {events.map((e, i) => (
          <li key={i} className={`ev ev-${e.kind}`}>
            <span className="lapno">L{e.lap}</span>
            <span>{e.text}</span>
          </li>
        ))}
        {!events.length && <li className="muted">Lights out soon.</li>}
      </ul>
    </div>
  );
}
