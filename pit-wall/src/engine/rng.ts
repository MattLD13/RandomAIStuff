// Deterministic randomness keyed by what the draw is for, not by call order.
//
// Every draw hashes (seed, purpose, driver, lap, ...). So a player decision that changes one
// car does not shift the random numbers any other car sees, and two runs with the same seed and
// the same decisions are identical.

function hashString(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function mix(h: number): number {
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

/** Uniform [0, 1) for this seed and key. */
export function rand(seed: number, ...key: (string | number)[]): number {
  let h = mix(seed >>> 0 ^ 0x9e3779b9);
  for (const k of key) {
    const v = typeof k === 'number' ? mix(Math.floor(k * 1000) >>> 0 ^ 0x85ebca6b) : hashString(k);
    h = mix(h ^ v);
  }
  return h / 4294967296;
}

/** Standard normal for this seed and key (Box-Muller). */
export function randn(seed: number, ...key: (string | number)[]): number {
  const u = Math.max(1e-12, rand(seed, ...key, 'u'));
  const v = rand(seed, ...key, 'v');
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export const randRange = (lo: number, hi: number, seed: number, ...key: (string | number)[]) =>
  lo + (hi - lo) * rand(seed, ...key);

export function newSeed(): number {
  return (Math.random() * 4294967296) >>> 0;
}
