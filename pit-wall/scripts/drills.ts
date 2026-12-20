// Find the drills in every race and search each for what was possible; writes
// public/data/drills.json, which the app loads instead of opening every race to find drills.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RaceBundle, RaceIndexEntry } from '../src/data/types';
import { buildContext } from '../src/engine/context';
import { findDrills } from '../src/engine/drills';
import { playable, searchDrill } from '../src/engine/drillsearch';
import type { DrillEntry } from '../src/data/types';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'public', 'data');
const index: RaceIndexEntry[] = JSON.parse(await readFile(join(DATA, 'index.json'), 'utf8'));
const out: DrillEntry[] = [];
const t0 = Date.now();
let skipped = 0;
for (const e of index) {
  const b: RaceBundle = JSON.parse(await readFile(join(DATA, 'races', `${e.id}.json`), 'utf8'));
  const ctx = buildContext(b);
  for (const d of findDrills(b, ctx)) {
    const targets = searchDrill(ctx, d);
    // Skip moments where making no call at all already earns three stars.
    if (!playable(targets)) {
      skipped++;
      continue;
    }
    out.push({ ...d, year: b.year, round: b.round, targets });
    const best = targets.bestCalls.map((c) => `${c.code} L${c.lap} ${c.compound[0]}`).join(' + ') || 'no call';
    console.log(`${d.id.padEnd(40)} best ${String(targets.best).padStart(4)} (${best})  stars ${targets.stars.join('/')}  diff ${targets.difficulty}`);
  }
}
await writeFile(join(DATA, 'drills.json'), JSON.stringify(out));
console.log(`\n${out.length} drills from ${index.length} races in ${((Date.now() - t0) / 1000).toFixed(0)} s (${skipped} skipped: no call needed).`);
