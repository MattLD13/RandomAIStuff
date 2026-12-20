import type { DrillEntry, RaceBundle, RaceIndexEntry } from '../data/types';
import { buildContext, type RaceContext } from '../engine/context';

// Race data is bundled with the app (public/data) and cached by the service worker.

let indexP: Promise<RaceIndexEntry[]> | null = null;
const bundles = new Map<string, Promise<RaceBundle>>();
const contexts = new Map<string, RaceContext>();

export function loadIndex(): Promise<RaceIndexEntry[]> {
  indexP ??= fetch('./data/index.json').then((r) => {
    if (!r.ok) throw new Error(`index: ${r.status}`);
    return r.json();
  });
  return indexP;
}

let drillsP: Promise<DrillEntry[]> | null = null;

/** Every drill with its star targets (precomputed by scripts/drills.ts). */
export function loadDrills(): Promise<DrillEntry[]> {
  drillsP ??= fetch('./data/drills.json').then((r) => {
    if (!r.ok) throw new Error(`drills: ${r.status}`);
    return r.json();
  });
  return drillsP;
}

export function loadBundle(id: string): Promise<RaceBundle> {
  if (!bundles.has(id))
    bundles.set(
      id,
      fetch(`./data/races/${id}.json`).then((r) => {
        if (!r.ok) throw new Error(`${id}: ${r.status}`);
        return r.json();
      }),
    );
  return bundles.get(id)!;
}

export async function loadContext(id: string): Promise<RaceContext> {
  if (!contexts.has(id)) contexts.set(id, buildContext(await loadBundle(id)));
  return contexts.get(id)!;
}
