// Run the calibration for every race and write the scores into public/data/index.json.
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RaceBundle, RaceIndexEntry } from '../src/data/types';
import { calibrate } from '../src/engine/calibrate';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const indexFile = join(ROOT, 'public', 'data', 'index.json');
const verbose = process.argv.includes('-v');
const only = process.argv.find((a) => !a.startsWith('-') && !a.endsWith('.ts') && !a.includes('/'));

const index: RaceIndexEntry[] = JSON.parse(await readFile(indexFile, 'utf8'));
for (const e of index) {
  if (only && !e.id.includes(only)) continue;
  const bundle: RaceBundle = JSON.parse(await readFile(join(ROOT, 'public', 'data', 'races', `${e.id}.json`), 'utf8'));
  const res = calibrate(bundle);
  const off = calibrate(bundle, { interactions: false });
  const mod = calibrate(bundle, { modelOnly: true });
  e.calibration = { positionMae: +res.positionMae.toFixed(3), gapMedian: +res.gapMedian.toFixed(3), exact: res.exact, modelOnlyMae: +mod.positionMae.toFixed(2) } as any;
  console.log(
    `${e.id.padEnd(26)} exact ${String(res.exact).padStart(2)}/${res.compared}  pos MAE ${res.positionMae.toFixed(2)} (max ${res.maxPosError})  ` +
      `gap ${res.gapMedian.toFixed(2)} s (max ${res.gapMax.toFixed(1)})  | replay-only exact ${off.exact}  | model-only: pos MAE ${mod.positionMae.toFixed(2)} (max ${mod.maxPosError}), exact ${mod.exact}, gap median ${mod.gapMedian.toFixed(1)} s`,
  );
  if (verbose)
    for (const r of res.rows)
      if (r.real !== r.sim || (r.realGap != null && r.simGap != null && Math.abs(r.realGap - r.simGap) > 0.5))
        console.log(`    ${r.code.padEnd(4)} real P${r.real ?? '-'} sim P${r.sim}  gap real ${r.realGap?.toFixed(1) ?? '-'} sim ${r.simGap?.toFixed(1) ?? '-'}`);
}
if (!only) await writeFile(indexFile, JSON.stringify(index, null, 1));
