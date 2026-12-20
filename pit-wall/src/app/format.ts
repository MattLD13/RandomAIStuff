import type { Compound } from '../data/types';

export function lapTime(t: number | null | undefined): string {
  if (t == null || !Number.isFinite(t)) return '-';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return m > 0 ? `${m}:${s.toFixed(3).padStart(6, '0')}` : s.toFixed(3);
}

export function gap(x: number | null | undefined, digits = 1): string {
  if (x == null || !Number.isFinite(x)) return '';
  return `${x >= 0 ? '+' : '-'}${Math.abs(x).toFixed(digits)}`;
}

export function signed(x: number, digits = 1): string {
  return `${x > 0 ? '+' : x < 0 ? '-' : '±'}${Math.abs(x).toFixed(digits)}`;
}

export const COMPOUND_COLOR: Record<Compound, string> = {
  SOFT: '#e8333a',
  MEDIUM: '#f3d23b',
  HARD: '#eeeeee',
  INTERMEDIATE: '#3fbf4f',
  WET: '#2f7fe0',
};

export const COMPOUND_LETTER: Record<Compound, string> = { SOFT: 'S', MEDIUM: 'M', HARD: 'H', INTERMEDIATE: 'I', WET: 'W' };

export const paceLabel = (d: number) => (d <= -0.25 ? 'Push' : d >= 0.35 ? 'Manage' : Math.abs(d) < 0.01 ? 'Normal' : d < 0 ? `Push ${d.toFixed(2)}` : `Manage +${d.toFixed(2)}`);

export function teamShort(t: string) {
  return t.replace(/ F1 Team| Racing$/g, '').replace('Red Bull Racing', 'Red Bull');
}
