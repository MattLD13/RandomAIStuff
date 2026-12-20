import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { RaceBundle } from '../src/data/types';

const DIR = join(__dirname, '..', 'public', 'data', 'races');
const cache = new Map<string, RaceBundle>();

export const raceIds = () => readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort();

export function load(idPart: string): RaceBundle {
  const id = raceIds().find((x) => x.includes(idPart));
  if (!id) throw new Error(`no race matching ${idPart}`);
  if (!cache.has(id)) cache.set(id, JSON.parse(readFileSync(join(DIR, `${id}.json`), 'utf8')));
  return cache.get(id)!;
}
