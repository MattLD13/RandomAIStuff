#!/usr/bin/env node
// Pull every race weekend of a season from OpenF1 (https://openf1.org) into data/raw/<year>/.
// OpenF1 has full timing from 2023 on.
//
// One folder per race: data/raw/<year>/<round>-<slug>/<endpoint>.json. Files that already exist
// are skipped, so a run that fails part-way (Mexico City and Sao Paulo did in the
// prototype) can be restarted and only fetches what is missing.
//
// Usage: node scripts/fetch-openf1.mjs [--year 2026] [--only las-vegas] [--force]

import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAW_ROOT = join(ROOT, 'data', 'raw');
const API = 'https://api.openf1.org/v1';

const args = process.argv.slice(2);
const arg = (name, def) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : def;
};
const YEAR = Number(arg('--year', '2026'));
const ONLY = arg('--only', null);
const FORCE = args.includes('--force');
const RAW = join(RAW_ROOT, String(YEAR));

// OpenF1's free tier allows a few requests a second; stay well under it.
const GAP_MS = 1200;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastCall = 0;

async function get(endpoint, params) {
  const qs = new URLSearchParams(params).toString();
  const url = `${API}/${endpoint}?${qs}`;
  for (let attempt = 1; attempt <= 7; attempt++) {
    const wait = lastCall + GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    let res;
    try {
      res = await fetch(url, { headers: { accept: 'application/json' } });
    } catch (err) {
      console.warn(`  network error on ${endpoint} (attempt ${attempt}): ${err.message}`);
      await sleep(2000 * attempt);
      continue;
    }
    if (res.status === 404) return [];
    if (res.status === 429 || res.status >= 500) {
      const backoff = 3000 * attempt;
      console.warn(`  ${res.status} on ${endpoint}, retrying in ${backoff / 1000}s`);
      await sleep(backoff);
      continue;
    }
    const body = await res.json();
    // OpenF1 answers an empty query with {"detail": "No results found."}.
    if (!Array.isArray(body)) return [];
    return body;
  }
  throw new Error(`gave up on ${url}`);
}

const exists = (p) => access(p).then(() => true, () => false);

function slugify(s) {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

// Lap rows carry per-mini-sector arrays we never use; drop them to keep the cache small.
function slimLaps(rows) {
  return rows.map(({ segments_sector_1, segments_sector_2, segments_sector_3, ...rest }) => rest);
}

// The race session's endpoints, then the qualifying session's.
const RACE_ENDPOINTS = ['drivers', 'laps', 'stints', 'pit', 'race_control', 'session_result', 'weather', 'position'];
const QUALI_ENDPOINTS = ['session_result', 'drivers'];

async function fetchTo(file, endpoint, sessionKey, transform = (x) => x) {
  if (!FORCE && (await exists(file))) return 'cached';
  const rows = await get(endpoint, { session_key: sessionKey });
  await writeFile(file, JSON.stringify(transform(rows)));
  return rows.length;
}

async function main() {
  console.log(`Fetching ${YEAR} sessions from OpenF1…`);
  const sessions = await get('sessions', { year: YEAR });
  const races = sessions
    .filter((s) => s.session_name === 'Race' && !s.is_cancelled)
    .filter((s) => new Date(s.date_end) < new Date())
    .sort((a, b) => a.date_start.localeCompare(b.date_start));

  const meetings = await get('meetings', { year: YEAR });
  await mkdir(RAW, { recursive: true });

  const index = [];
  let round = 0;
  const failures = [];
  for (const race of races) {
    round++;
    const meeting = meetings.find((m) => m.meeting_key === race.meeting_key) ?? {};
    const slug = slugify(meeting.location ?? race.location ?? race.circuit_short_name);
    const quali = sessions.find((s) => s.meeting_key === race.meeting_key && s.session_name === 'Qualifying');
    const dir = join(RAW, `${String(round).padStart(2, '0')}-${slug}`);
    const sprint = sessions.some((s) => s.meeting_key === race.meeting_key && s.session_name === 'Sprint');
    const entry = { round, slug, dir: dir.slice(RAW.length + 1), race, quali: quali ?? null, meeting, sprint };
    index.push(entry);
    if (ONLY && slug !== ONLY) continue;

    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'session.json'), JSON.stringify(entry, null, 1));
    console.log(`R${round} ${race.circuit_short_name} (race ${race.session_key}, quali ${quali?.session_key ?? '—'})`);
    try {
      for (const ep of RACE_ENDPOINTS) {
        const n = await fetchTo(join(dir, `race_${ep}.json`), ep, race.session_key, ep === 'laps' ? slimLaps : undefined);
        console.log(`  race ${ep}: ${n}`);
      }
      if (quali) {
        for (const ep of QUALI_ENDPOINTS) {
          const n = await fetchTo(join(dir, `quali_${ep}.json`), ep, quali.session_key);
          console.log(`  quali ${ep}: ${n}`);
        }
      }
    } catch (err) {
      console.error(`  FAILED: ${err.message}`);
      failures.push(slug);
    }
  }
  await writeFile(join(RAW, 'index.json'), JSON.stringify(index, null, 1));
  if (failures.length) {
    console.error(`\nFailed: ${failures.join(', ')}. Run the script again to fetch only what is missing.`);
    process.exitCode = 1;
  } else {
    console.log(`\nDone: ${index.length} races in data/raw/.`);
  }
}

main();
