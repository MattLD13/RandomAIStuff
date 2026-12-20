import type { TrackConfig } from '../data/types';

// Per-track racing constants. The values the spec gives (from the chat prototype) are used as
// is; the rest are estimates of how hard it is to pass at each circuit.

const DEFAULT: TrackConfig = {
  overtakeThreshold: 0.8,
  tow: -0.1,
  dirtyAir: 0.2,
  yoyo: 0.1,
  gridSlot: 0.22,
};

// Keyed by OpenF1 circuit_short_name, slugified.
const TRACKS: Record<string, Partial<TrackConfig>> = {
  'las-vegas': {
    overtakeThreshold: 0.3,
    tow: -0.25,
    dirtyAir: 0,
    yoyo: 0.35,
    warmup: [2.2, 0.9, 0.3],
    graining: { MEDIUM: [3, 8, 0.55], HARD: [3, 10, 0.45] },
  },
  baku: { overtakeThreshold: 0.4, tow: -0.25, dirtyAir: 0, yoyo: 0.3 },
  austin: { overtakeThreshold: 0.7 },
  'yas-marina-circuit': { overtakeThreshold: 0.8 },
  lusail: { overtakeThreshold: 0.9 },
  sakhir: { overtakeThreshold: 0.6, tow: -0.15, yoyo: 0.15 },
  jeddah: { overtakeThreshold: 0.5, tow: -0.25, dirtyAir: 0, yoyo: 0.25 },
  imola: { overtakeThreshold: 1.3, dirtyAir: 0.3 },
  singapore: { overtakeThreshold: 1.3, dirtyAir: 0.3 },
  'monte-carlo': { overtakeThreshold: 2.5, dirtyAir: 0.3, yoyo: 0 },
  hungaroring: { overtakeThreshold: 1.1, dirtyAir: 0.3 },
  zandvoort: { overtakeThreshold: 1.1, dirtyAir: 0.3 },
  melbourne: { overtakeThreshold: 0.8 },
  shanghai: { overtakeThreshold: 0.6, tow: -0.15, yoyo: 0.15 },
  suzuka: { overtakeThreshold: 1.0, dirtyAir: 0.25 },
  miami: { overtakeThreshold: 0.7, tow: -0.15, yoyo: 0.15 },
  montreal: { overtakeThreshold: 0.5, tow: -0.2, dirtyAir: 0, yoyo: 0.2 },
  catalunya: { overtakeThreshold: 1.0, dirtyAir: 0.25 },
  spielberg: { overtakeThreshold: 0.6, tow: -0.15, yoyo: 0.15 },
  silverstone: { overtakeThreshold: 0.6, tow: -0.15, yoyo: 0.15 },
  'spa-francorchamps': { overtakeThreshold: 0.45, tow: -0.25, dirtyAir: 0, yoyo: 0.25 },
  monza: { overtakeThreshold: 0.45, tow: -0.3, dirtyAir: 0, yoyo: 0.3 },
  madring: { overtakeThreshold: 0.8 },
  'kuala-lumpur': { overtakeThreshold: 0.55, tow: -0.15, yoyo: 0.15 },
  'mexico-city': { overtakeThreshold: 0.6, tow: -0.2, dirtyAir: 0, yoyo: 0.2 },
  interlagos: { overtakeThreshold: 0.5, tow: -0.2, dirtyAir: 0, yoyo: 0.2 },
};

export function trackConfig(circuitSlug: string): TrackConfig {
  return { ...DEFAULT, ...(TRACKS[circuitSlug] ?? {}) };
}

export const knownTrack = (circuitSlug: string) => circuitSlug in TRACKS;
