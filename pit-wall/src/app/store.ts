// IndexedDB: saved races (paused and resumable) and personal bests for drills.

import type { Compound } from '../data/types';
import type { RunPlan } from '../engine/quali';
import type { Command } from '../engine/race';

export interface SavedGame {
  key: string; // 'weekend' or 'drill:<id>'
  kind: 'weekend' | 'drill';
  raceId: string;
  team: string;
  seed: number;
  phase: 'quali' | 'prerace' | 'race' | 'done';
  qualiPlans: Record<number, RunPlan>[]; // one entry per part run
  startCompounds: Record<number, Compound>;
  commands: { lap: number; cmd: Command }[];
  lap: number;
  drillId?: string;
  calls?: number;
  windowClosed?: boolean;
  updatedAt: number;
  label: string;
}

export interface DrillBest {
  drillId: string;
  score: number;
  pointsGained: number;
  positionsGained: number;
  when: number;
  attempts: number;
}

const DB = 'pit-wall';
const VERSION = 1;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('no IndexedDB'));
    const req = indexedDB.open(DB, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('saves')) db.createObjectStore('saves', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('drills')) db.createObjectStore('drills', { keyPath: 'drillId' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const req = fn(t.objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const saveGame = (g: SavedGame) => tx('saves', 'readwrite', (s) => s.put({ ...g, updatedAt: Date.now() })).catch(() => undefined);
export const loadGame = (key: string) => tx<SavedGame | undefined>('saves', 'readonly', (s) => s.get(key)).catch(() => undefined);
export const deleteGame = (key: string) => tx('saves', 'readwrite', (s) => s.delete(key)).catch(() => undefined);
export const listGames = () => tx<SavedGame[]>('saves', 'readonly', (s) => s.getAll()).catch(() => [] as SavedGame[]);

export const listBests = () => tx<DrillBest[]>('drills', 'readonly', (s) => s.getAll()).catch(() => [] as DrillBest[]);

export async function recordDrill(drillId: string, r: { score: number; pointsGained: number; positionsGained: number }): Promise<{ best: DrillBest; isNew: boolean }> {
  const prev = await tx<DrillBest | undefined>('drills', 'readonly', (s) => s.get(drillId)).catch(() => undefined);
  const attempts = (prev?.attempts ?? 0) + 1;
  const isNew = !prev || r.score > prev.score;
  const best: DrillBest = isNew ? { drillId, ...r, when: Date.now(), attempts } : { ...prev!, attempts };
  await tx('drills', 'readwrite', (s) => s.put(best)).catch(() => undefined);
  return { best, isNew };
}
