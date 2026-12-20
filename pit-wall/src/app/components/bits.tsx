import type { Compound } from '../../data/types';
import { COMPOUND_COLOR, COMPOUND_LETTER } from '../format';

export function Tyre({ c, age, size = 22 }: { c: Compound; age?: number; size?: number }) {
  return (
    <span className="tyre" title={`${c.toLowerCase()}${age != null ? `, ${age} laps` : ''}`}>
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
        <circle cx="12" cy="12" r="10" fill="#111" stroke={COMPOUND_COLOR[c]} strokeWidth="3.2" />
        <text x="12" y="16.2" textAnchor="middle" fontSize="11" fontWeight="700" fill={COMPOUND_COLOR[c]}>
          {COMPOUND_LETTER[c]}
        </text>
      </svg>
      {age != null && <span className="tyre-age">{age}</span>}
    </span>
  );
}

export function TeamBar({ color }: { color: string }) {
  return <span className="teambar" style={{ background: color }} />;
}

export function Flag({ status }: { status: string }) {
  const map: Record<string, [string, string]> = {
    G: ['GREEN', 'flag-green'],
    SC: ['SAFETY CAR', 'flag-sc'],
    VSC: ['VSC', 'flag-vsc'],
    RED: ['RED FLAG', 'flag-red'],
    END: ['CHEQUERED', 'flag-end'],
  };
  const [label, cls] = map[status] ?? map.G;
  return <span className={`flag ${cls}`}>{label}</span>;
}

export function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button className="ghost" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
