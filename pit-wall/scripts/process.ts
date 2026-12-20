// Turn the raw OpenF1 pull (data/raw/) into one bundle per race (public/data/races/<id>.json)
// plus an index (public/data/index.json).
//
// Fixes applied here:
// - Null lap_duration (often lap 1 and pit laps): rebuilt from the next lap's date_start minus
//   this lap's date_start; lap 1 from the race start, which is worked out from every car that
//   has both a lap 1 time and a lap 2 start.
// - Validation: each driver's cumulative time at the flag is compared with the official
//   classification. Gaps that are a whole number of 5 s are time penalties. Anything else is
//   repaired (outlier laps first, then the rest spread over the race) or flagged.
// - Driver codes come from OpenF1's own acronym and full name, never guessed.
//
// Usage: npx tsx scripts/process.ts [--only las-vegas | 2024 | 2023-18]

import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  Classification,
  Compound,
  DriverInfo,
  DriverLaps,
  LapKind,
  LapStatus,
  PitInfo,
  QualiEntry,
  RaceBundle,
  RaceIndexEntry,
  StintInfo,
  ValidationRow,
} from '../src/data/types';
import { pointsFor } from '../src/data/types';
import { fitModel, type TrackPrior } from '../src/engine/fit';
import { OFFSET_PRIOR, WEAR_PRIOR } from '../src/engine/model';
import { clamp } from '../src/engine/stats';
import { median } from '../src/engine/stats';
import { trackConfig, knownTrack } from '../src/engine/tracks';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RAW = join(ROOT, 'data', 'raw');
const OUT = join(ROOT, 'public', 'data');

const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;

const ts = (s: string | null | undefined) => (s ? Date.parse(s) / 1000 : null);
const r3 = (x: number) => Math.round(x * 1000) / 1000;

async function readJson<T = any>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function slugify(s: string) {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function toCompound(c: string | null | undefined): Compound | null {
  const u = (c ?? '').toUpperCase();
  if (u === 'SOFT' || u === 'MEDIUM' || u === 'HARD' || u === 'INTERMEDIATE' || u === 'WET') return u;
  return null;
}

interface RawLap {
  driver_number: number;
  lap_number: number;
  date_start: string | null;
  lap_duration: number | null;
  is_pit_out_lap: boolean;
}

async function processRace(dirName: string, priorFor: (year: number, circuit: string) => TrackPrior | undefined): Promise<{ bundle: RaceBundle; index: RaceIndexEntry } | null> {
  const dir = join(RAW, dirName);
  const session = await readJson<any>(join(dir, 'session.json'), null);
  if (!session) return null;
  const notes: string[] = [];

  const rawDrivers = await readJson<any[]>(join(dir, 'race_drivers.json'), []);
  const rawLaps = await readJson<RawLap[]>(join(dir, 'race_laps.json'), []);
  const rawStints = await readJson<any[]>(join(dir, 'race_stints.json'), []);
  const rawPits = await readJson<any[]>(join(dir, 'race_pit.json'), []);
  const rawRc = await readJson<any[]>(join(dir, 'race_race_control.json'), []);
  const rawResult = await readJson<any[]>(join(dir, 'race_session_result.json'), []);
  const rawPos = await readJson<any[]>(join(dir, 'race_position.json'), []);
  const rawQuali = await readJson<any[]>(join(dir, 'quali_session_result.json'), []);
  if (!rawLaps.length || !rawResult.length) {
    console.warn(`  ${dirName}: missing laps or results, skipped`);
    return null;
  }

  // Drivers: one row per number, codes and names straight from OpenF1.
  const drivers: DriverInfo[] = [];
  for (const d of rawDrivers) {
    if (drivers.some((x) => x.number === d.driver_number)) continue;
    const name = d.full_name
      ? d.full_name
          .split(' ')
          .map((w: string) => (w === w.toUpperCase() ? w[0] + w.slice(1).toLowerCase() : w))
          .join(' ')
      : `${d.first_name} ${d.last_name}`;
    drivers.push({
      number: d.driver_number,
      code: d.name_acronym ?? String(d.last_name ?? '').slice(0, 3).toUpperCase(),
      name,
      team: d.team_name ?? 'Unknown',
      teamColor: `#${d.team_colour ?? '888888'}`,
    });
  }
  const resultDrivers = new Set(rawResult.map((r) => r.driver_number));
  for (const n of resultDrivers) if (!drivers.some((d) => d.number === n)) notes.push(`driver #${n} in results but not in driver list`);
  const nums = drivers.filter((d) => resultDrivers.has(d.number)).map((d) => d.number);

  const winner = rawResult.find((r) => r.position === 1);
  const totalLaps: number = winner?.number_of_laps ?? Math.max(...rawLaps.map((l) => l.lap_number));

  // Classification.
  // Some older results (Austin 2023) leave a post-race DSQ as position null with dsq false,
  // while running as many laps as classified cars; they also leave points at 0 below the winner.
  const minClassifiedLaps = Math.min(...rawResult.filter((r) => r.position != null).map((r) => r.number_of_laps ?? 0));
  const classification: Classification[] = rawResult
    .filter((r) => nums.includes(r.driver_number))
    .map((r) => {
      const silentDsq = r.position == null && !r.dsq && !r.dnf && !r.dns && (r.number_of_laps ?? 0) >= minClassifiedLaps;
      if (silentDsq) notes.push(`#${r.driver_number}: no position but full distance; treated as DSQ`);
      return {
        driver: r.driver_number,
        position: r.position ?? null,
        laps: r.number_of_laps ?? 0,
        status: r.dsq || silentDsq ? 'DSQ' : r.dns ? 'DNS' : r.dnf ? 'DNF' : 'FIN',
        gap: typeof r.gap_to_leader === 'number' ? r.gap_to_leader : null,
        points: Math.max(r.points ?? 0, pointsFor(r.position)),
      };
    });
  const officialTime: Record<number, number> = {};
  for (const r of rawResult) if (typeof r.duration === 'number') officialTime[r.driver_number] = r.duration;
  const lapsDone: Record<number, number> = Object.fromEntries(classification.map((c) => [c.driver, c.laps]));

  // Laps by driver.
  const byDriver: Record<number, Map<number, RawLap>> = {};
  for (const l of rawLaps) (byDriver[l.driver_number] ??= new Map()).set(l.lap_number, l);

  // Race start: from cars with both a lap 1 time and a lap 2 start.
  const starts: number[] = [];
  for (const d of nums) {
    const m = byDriver[d];
    const l1 = m?.get(1);
    const l2s = ts(m?.get(2)?.date_start);
    if (l1?.lap_duration && l2s) starts.push(l2s - l1.lap_duration);
    const l1s = ts(l1?.date_start);
    if (l1s && l1?.lap_duration && l2s && Math.abs(l1s + l1.lap_duration - l2s) < 1) starts.push(l1s);
  }
  let raceStart = starts.length ? median(starts) : ts(session.race.date_start)!;
  // Prefer anchoring on the official race times: finish timestamp minus official time, the
  // median over the finishers (one car's last-lap timestamp can be a second off, Singapore 2024).
  const anchors: number[] = [];
  for (const c of classification) {
    if (c.status !== 'FIN' || officialTime[c.driver] == null) continue;
    const lastLap = byDriver[c.driver]?.get(c.laps);
    const ls = ts(lastLap?.date_start);
    if (ls && lastLap?.lap_duration) anchors.push(ls + lastLap.lap_duration - officialTime[c.driver]);
  }
  if (anchors.length) {
    const anchored = median(anchors);
    // With too few lap-2 timestamps (Miami 2025 lost laps 2-25), the fallback is the scheduled
    // start, minutes before lights out: trust the anchor outright then.
    if (Math.abs(anchored - raceStart) < 15 || starts.length < 3) raceStart = anchored;
  }

  // A typical lap for this race (no real lap is under half of it).
  const typicalLap = median(rawLaps.map((l) => l.lap_duration).filter((x): x is number => x != null && x > 0));

  // Two candidate lap series per driver: lap_duration first, or date differences first.
  const buildSeries = (d: number, preferDates: boolean) => {
    const m = byDriver[d] ?? new Map();
    const n = lapsDone[d] ?? 0;
    const t: (number | null)[] = [];
    const filled: boolean[] = [];
    for (let L = 1; L <= n; L++) {
      const cur = m.get(L);
      const next = m.get(L + 1);
      const s = L === 1 ? raceStart : ts(cur?.date_start);
      const e = ts(next?.date_start);
      const byDate = s != null && e != null ? e - s : null;
      const dur = cur?.lap_duration ?? null;
      let v: number | null;
      if (L === 1) v = byDate ?? dur; // lap 1 timing in OpenF1 does not start at the lights
      else v = preferDates ? byDate ?? dur : dur ?? byDate;
      t.push(v != null ? r3(v) : null);
      filled.push(dur == null || (L === 1 && byDate != null));
    }
    // Missing lap rows: share out the time between the nearest known lap starts.
    for (let L = 2; L <= n; L++) {
      if (t[L - 1] != null) continue;
      let a = L;
      while (a > 1 && !m.get(a)?.date_start) a--;
      let b = L + 1;
      while (b <= n + 1 && !m.get(b)?.date_start) b++;
      const sa = a === 1 ? raceStart : ts(m.get(a)?.date_start);
      let sb = ts(m.get(b)?.date_start);
      if (sb == null && b === n + 1) {
        const last = m.get(n);
        if (last?.date_start && last.lap_duration) sb = ts(last.date_start)! + last.lap_duration;
      }
      if (sa == null || sb == null) continue;
      let known = 0;
      const gaps: number[] = [];
      for (let k = a; k < b; k++) {
        if (t[k - 1] == null) gaps.push(k);
        else known += t[k - 1]!;
      }
      const each = (sb - sa - known) / gaps.length;
      if (each > 30 && each < 4000) for (const k of gaps) {
        t[k - 1] = r3(each);
        filled[k - 1] = true;
      }
    }
    // Impossible laps (Suzuka 2024: a 3.3 s lap after the red flag) are timing glitches: the
    // missing time sits in a neighbouring lap. Move it back, keeping the car's total.
    for (let L = 1; L <= n; L++) {
      const v = t[L - 1];
      if (v == null || v >= 0.5 * typicalLap) continue;
      const nb = [L - 1, L + 1].filter((j) => j >= 1 && j <= n && t[j - 1] != null).sort((x, y) => t[y - 1]! - t[x - 1]!)[0];
      const need = typicalLap - v;
      if (nb == null || t[nb - 1]! - need < 0.5 * typicalLap) continue;
      t[nb - 1] = r3(t[nb - 1]! - need);
      t[L - 1] = r3(typicalLap);
      filled[L - 1] = true;
      if (!preferDates) notes.push(`#${d} lap ${L}: ${v.toFixed(1)} s timing glitch, ${need.toFixed(1)} s moved back from lap ${nb}`);
    }
    return { t, filled };
  };

  // Lap medians (for repairs), from the lap_duration series.
  const series: Record<number, { t: (number | null)[]; filled: boolean[] }> = {};
  for (const d of nums) series[d] = buildSeries(d, false);

  // Penalties announced and not served in a stop: used to explain diffs at the flag.
  const unserved: Record<number, number> = {};
  for (const m of rawRc) {
    const msg: string = m.message ?? '';
    const mm = msg.match(/(\d+) SECOND TIME PENALTY FOR CAR (\d+)/);
    if (!mm) continue;
    const secs = +mm[1];
    const car = +mm[2];
    if (/PENALTY SERVED/.test(msg)) {
      if (m.lap_number < totalLaps) unserved[car] = (unserved[car] ?? 0) - secs;
    } else unserved[car] = (unserved[car] ?? 0) + secs;
  }

  // Validation pass.
  const validation: ValidationRow[] = [];
  const timePenalties: Record<number, number> = {};
  const fieldMed: number[] = [];
  for (let L = 1; L <= totalLaps; L++) {
    const xs = nums.map((d) => series[d].t[L - 1]).filter((x): x is number => x != null);
    fieldMed.push(xs.length ? median(xs) : NaN);
  }
  const sum = (xs: (number | null)[]) => xs.reduce<number>((a, b) => a + (b ?? 0), 0);
  for (const d of nums) {
    const n = lapsDone[d];
    const ref = officialTime[d];
    if (!n) continue;
    if (ref == null || n !== totalLaps) {
      validation.push({ driver: d, before: null, after: null, action: 'no-reference' });
      continue;
    }
    const a = series[d];
    const b = buildSeries(d, true);
    const da = sum(a.t) - ref;
    const db = sum(b.t) - ref;
    let best = Math.abs(db) < Math.abs(da) - 0.2 ? b : a;
    let diff = best === b ? db : da;
    const before = r3(diff);

    // Whole multiples of 5 s short of the official time: a time penalty added after the laps.
    const pen = Math.round(-diff / 5) * 5;
    if (pen >= 5 && Math.abs(diff + pen) < 1.0) {
      timePenalties[d] = pen;
      diff += pen;
    }
    let action: ValidationRow['action'] = 'ok';
    let note: string | undefined = pen >= 5 && timePenalties[d] ? `${pen} s time penalty` : undefined;
    if (Math.abs(diff) > 1.0) {
      // Repair. First, laps that are wildly off the field on that lap in the direction of the error.
      const t = [...best.t];
      const filled = [...best.filled];
      const rel: number[] = [];
      for (let L = 2; L <= n; L++) if (t[L - 1] != null) rel.push(t[L - 1]! - fieldMed[L - 1]);
      const typical = median(rel);
      for (let iter = 0; iter < 10 && Math.abs(diff) > 1.0; iter++) {
        let worst = -1;
        let worstErr = 0;
        for (let L = 1; L <= n; L++) {
          const v = t[L - 1];
          if (v == null) continue;
          const err = v - (fieldMed[L - 1] + typical);
          if (Math.sign(err) === Math.sign(diff) && Math.abs(err) > Math.abs(worstErr) && Math.abs(err) > 3) {
            worst = L;
            worstErr = err;
          }
        }
        if (worst < 0) break;
        const fix = Math.sign(worstErr) * Math.min(Math.abs(worstErr), Math.abs(diff));
        t[worst - 1] = r3(t[worst - 1]! - fix);
        filled[worst - 1] = true;
        diff -= fix;
      }
      // Then spread what is left across every lap.
      if (Math.abs(diff) > 0.5 && Math.abs(diff) < 30) {
        const per = diff / n;
        for (let L = 1; L <= n; L++) if (t[L - 1] != null) t[L - 1] = r3(t[L - 1]! - per);
        diff = 0;
      }
      best = { t, filled };
      action = Math.abs(diff) <= 1.0 ? 'repaired' : 'flagged';
      note = `${note ? note + '; ' : ''}cumulative time was ${before > 0 ? '+' : ''}${before.toFixed(1)} s vs official`;
    }
    series[d] = best;
    validation.push({ driver: d, before, after: r3(diff), action, note });
  }
  // Lapped finishers have no official time to check against. Use the penalties race control
  // announced and never saw served, then add whatever whole 5 s steps the official order of
  // cars on the same lap needs (post-race penalties often never reach the feed).
  const lapped = classification.filter((c) => c.status === 'FIN' && officialTime[c.driver] == null && c.position != null);
  for (const c of lapped) if ((unserved[c.driver] ?? 0) > 0) timePenalties[c.driver] = unserved[c.driver];
  const total = (d: number) => sum(series[d].t) + (timePenalties[d] ?? 0);
  for (let iter = 0; iter < 30; iter++) {
    let changed = false;
    const groups = new Map<number, Classification[]>();
    for (const c of lapped) (groups.get(c.laps) ?? groups.set(c.laps, []).get(c.laps)!).push(c);
    for (const g of groups.values()) {
      g.sort((a, b) => a.position! - b.position!);
      for (let i = 1; i < g.length; i++) {
        const ahead = g[i - 1].driver;
        const me = g[i].driver;
        if (total(me) < total(ahead)) {
          const need = Math.ceil((total(ahead) - total(me) + 0.05) / 5) * 5;
          timePenalties[me] = (timePenalties[me] ?? 0) + need;
          notes.push(`#${me}: ${need} s penalty implied by the official order (lapped)`);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }

  // Track status per lap, from race-control periods over the leader's lap windows.
  const lapStart: number[] = [raceStart];
  for (let L = 2; L <= totalLaps; L++) {
    const s = nums.map((d) => ts(byDriver[d]?.get(L)?.date_start)).filter((x): x is number => x != null);
    lapStart.push(s.length ? Math.min(...s) : lapStart[L - 2] + (fieldMed[L - 2] || 90));
  }
  lapStart.push(raceStart + (officialTime[winner?.driver_number] ?? lapStart[totalLaps - 1] - raceStart + 90));

  type Period = { kind: 'SC' | 'VSC' | 'RED'; from: number; to: number };
  const periods: Period[] = [];
  const lapEndAfter = (t: number) => lapStart.find((x) => x > t) ?? t + 120;
  let open: Partial<Record<'SC' | 'VSC' | 'RED', number>> = {};
  for (const m of [...rawRc].sort((a, b) => a.date.localeCompare(b.date))) {
    const msg: string = m.message ?? '';
    const t = ts(m.date)!;
    if (/^SAFETY CAR DEPLOYED/.test(msg)) open.SC = t;
    else if (/SAFETY CAR IN THIS LAP/.test(msg) && open.SC != null) {
      periods.push({ kind: 'SC', from: open.SC, to: lapEndAfter(t) });
      delete open.SC;
    } else if (/^(VSC|VIRTUAL SAFETY CAR) DEPLOYED/.test(msg)) open.VSC = t;
    else if (/^(VSC|VIRTUAL SAFETY CAR) ENDING/.test(msg) && open.VSC != null) {
      periods.push({ kind: 'VSC', from: open.VSC, to: t + 10 });
      delete open.VSC;
    } else if (/^RED FLAG/.test(msg)) {
      if (open.SC != null) {
        periods.push({ kind: 'SC', from: open.SC, to: t });
        delete open.SC;
      }
      open.RED = t;
    } else if (/SESSION STARTED|SESSION RESUMED/.test(msg) && open.RED != null) {
      periods.push({ kind: 'RED', from: open.RED, to: t });
      delete open.RED;
    }
  }
  for (const [k, from] of Object.entries(open)) periods.push({ kind: k as any, from: from!, to: lapStart[totalLaps] });

  const status: LapStatus[] = [];
  const overlap = (a: number, b: number, p: Period) => Math.max(0, Math.min(b, p.to) - Math.max(a, p.from));
  for (let L = 1; L <= totalLaps; L++) {
    const a = lapStart[L - 1];
    const b = lapStart[L];
    let st: LapStatus = 'G';
    let bestFrac = 0.25;
    for (const p of periods) {
      const f = overlap(a, b, p) / Math.max(1, b - a);
      if (p.kind === 'RED' ? f > 0 : f >= bestFrac) {
        if (p.kind === 'RED' || st !== 'RED') {
          st = p.kind;
          bestFrac = f;
        }
      }
    }
    status.push(st);
  }
  // One RED lap per suspension: the lap holding most of it. Partial red laps run as SC laps, and
  // the slow restart lap after a red flag runs behind the safety car.
  // (Melbourne 2023 had three suspensions: pick each one's lap first, then demote the rest.)
  const redLaps = new Set<number>();
  for (const p of periods.filter((p) => p.kind === 'RED')) {
    let best = -1;
    let most = 0;
    for (let L = 1; L <= totalLaps; L++) {
      const o = overlap(lapStart[L - 1], lapStart[L], p);
      if (o > most) {
        most = o;
        best = L;
      }
    }
    if (best > 0) redLaps.add(best);
  }
  const greenMed = median(fieldMed.filter((x, i) => status[i] === 'G'));
  for (let L = 1; L <= totalLaps; L++) if (status[L - 1] === 'RED' && !redLaps.has(L)) status[L - 1] = 'SC';
  for (const best of redLaps) if (best < totalLaps && !redLaps.has(best + 1) && fieldMed[best] > 1.25 * greenMed) status[best] = 'SC';

  // Stints, cleaned so each driver's laps are covered with no overlaps.
  const stints: Record<number, StintInfo[]> = {};
  for (const d of nums) {
    const rows = rawStints
      .filter((s) => s.driver_number === d)
      .sort((a, b) => a.stint_number - b.stint_number || a.lap_start - b.lap_start);
    const list: StintInfo[] = [];
    for (const s of rows) {
      const c = toCompound(s.compound);
      const start = s.lap_start ?? (list.length ? list[list.length - 1].endLap + 1 : 1);
      const end = s.lap_end ?? lapsDone[d];
      if (start > (lapsDone[d] || 0) || end < start) continue;
      const prev = list[list.length - 1];
      if (prev && start <= prev.endLap) prev.endLap = start - 1;
      list.push({ compound: c ?? ('UNKNOWN' as any), startLap: start, endLap: Math.min(end, lapsDone[d]), ageAtStart: s.tyre_age_at_start ?? 0 });
    }
    // OpenF1 sometimes starts a stint on the in lap (Melbourne, Montreal, Monaco 2026). The
    // pit-out-lap flags are reliable: move a boundary one lap later when only the next lap is
    // flagged as an out lap.
    const outFlag = (L: number) => !!byDriver[d]?.get(L)?.is_pit_out_lap;
    for (let i = 1; i < list.length; i++) {
      const bnd = list[i].startLap;
      if (!outFlag(bnd) && outFlag(bnd + 1) && bnd + 1 <= list[i].endLap) {
        list[i].startLap = bnd + 1;
        list[i - 1].endLap = bnd;
      }
    }
    // Unknown compounds: take the neighbour's guess (Medium if nothing better).
    for (let i = 0; i < list.length; i++) {
      if ((list[i].compound as string) === 'UNKNOWN') {
        const guess = list[i - 1]?.compound === 'HARD' || list[i + 1]?.compound === 'HARD' ? 'MEDIUM' : 'HARD';
        notes.push(`#${d} stint ${i + 1}: compound unknown in OpenF1, assumed ${guess}`);
        list[i].compound = guess;
      }
    }
    if (list.length) {
      list[0].startLap = 1;
      list[list.length - 1].endLap = lapsDone[d];
      for (let i = 1; i < list.length; i++) list[i].startLap = list[i - 1].endLap + 1;
    } else if (lapsDone[d] > 0) {
      list.push({ compound: 'MEDIUM', startLap: 1, endLap: lapsDone[d], ageAtStart: 0 });
      notes.push(`#${d}: no stint data, assumed one Medium stint`);
    }
    stints[d] = list.filter((s) => s.endLap >= s.startLap);
  }

  // Pit stops (lap = in-lap). OpenF1's pit lap numbers are unreliable in some races (Melbourne
  // 2026 has them tens of laps off), so the in laps come from the out-lap flags and the stint
  // changes; pit rows only supply lane and stationary times.
  const pits: Record<number, PitInfo[]> = {};
  for (const d of nums) {
    const inLaps = new Set<number>();
    for (const [L, row] of byDriver[d] ?? new Map()) if (row.is_pit_out_lap && L >= 2 && L <= lapsDone[d]) inLaps.add(L - 1);
    for (let i = 1; i < stints[d].length; i++) inLaps.add(stints[d][i].startLap - 1);
    const rows = rawPits.filter((p) => p.driver_number === d);
    const used = new Set<any>();
    const list: PitInfo[] = [];
    for (const L of [...inLaps].sort((a, b) => a - b)) {
      if (L < 1 || L >= (lapsDone[d] ?? 0)) continue;
      // Match a pit row: same in lap, else nearest by time to the end of the in lap.
      const lapEnd = ts(byDriver[d]?.get(L + 1)?.date_start);
      let row = rows.find((p) => p.lap_number === L && !used.has(p));
      if (!row && lapEnd != null) {
        row = rows
          .filter((p) => !used.has(p))
          .sort((a, b) => Math.abs(ts(a.date)! - lapEnd) - Math.abs(ts(b.date)! - lapEnd))[0];
        if (row && Math.abs(ts(row.date)! - lapEnd) > 90) row = undefined;
      }
      if (row) used.add(row);
      list.push({ lap: L, laneTime: row?.lane_duration ?? row?.pit_duration ?? null, stopTime: row?.stop_duration ?? null });
    }
    pits[d] = list;
  }

  // Wetness: share of running cars on inters or wets.
  const wetness: number[] = [];
  for (let L = 1; L <= totalLaps; L++) {
    let on = 0;
    let wet = 0;
    for (const d of nums) {
      const st = stints[d].find((s) => L >= s.startLap && L <= s.endLap);
      if (!st) continue;
      on++;
      if (st.compound === 'INTERMEDIATE' || st.compound === 'WET') wet++;
    }
    wetness.push(on ? r3(wet / on) : 0);
  }

  // Lap kinds.
  const laps: Record<number, DriverLaps> = {};
  for (const d of nums) {
    const { t, filled } = series[d];
    const inLaps = new Set((pits[d] ?? []).map((p) => p.lap));
    const kind: LapKind[] = [];
    for (let L = 1; L <= t.length; L++) {
      const st = status[L - 1];
      const isIn = inLaps.has(L);
      const isOut = inLaps.has(L - 1) || !!byDriver[d]?.get(L)?.is_pit_out_lap;
      let k: LapKind;
      // A red flag comes first, even on lap 1 (Monaco 2024: red on lap 1, cars into the pit lane).
      if (st === 'RED') k = 'red';
      else if (L === 1) k = isIn ? 'in' : 'lap1';
      else if (isIn && isOut) k = 'inout';
      else if (isIn) k = 'in';
      else if (isOut) k = 'out';
      else if (st !== 'G') k = 'neutral';
      else if (status[L - 2] !== 'G') k = 'restart';
      else k = 'normal';
      if (k === 'normal' && t[L - 1] != null && Number.isFinite(fieldMed[L - 1]) && t[L - 1]! > 1.07 * fieldMed[L - 1]) k = 'outlier';
      if (t[L - 1] == null) k = 'outlier';
      kind.push(k);
    }
    laps[d] = { t, kind, filled };
  }

  // Retirements.
  const retirements: Record<number, number> = {};
  for (const c of classification) if (c.status === 'DNF' || c.status === 'DSQ') retirements[c.driver] = c.laps;
  for (const c of classification) if (c.status === 'DNS') retirements[c.driver] = 0;
  // Classified finishers who stopped before the flag (a car still on the lead lap that never
  // completed its last lap) run as retirements too, so the sim does not invent the missing lap.
  const leaderT = winner ? sum(series[winner.driver_number]?.t ?? []) : Infinity;
  for (const c of classification) {
    if (c.status !== 'FIN' || c.laps >= totalLaps || retirements[c.driver] != null) continue;
    const cum = sum(series[c.driver]?.t ?? []);
    if (cum < leaderT - 1) {
      retirements[c.driver] = c.laps;
      notes.push(`#${c.driver}: classified on ${c.laps} laps but stopped before the flag; runs as a retirement`);
    }
  }

  // Starting grid: the first position OpenF1 has for each car in the race session.
  const firstPos: Record<number, { date: string; position: number }> = {};
  for (const p of [...rawPos].sort((a, b) => a.date.localeCompare(b.date))) {
    if (!(p.driver_number in firstPos)) firstPos[p.driver_number] = p;
  }
  const qualiOrder = [...rawQuali].filter((q) => q.position != null).sort((a, b) => a.position - b.position).map((q) => q.driver_number);
  let grid = nums
    .filter((d) => lapsDone[d] > 0 || retirements[d] !== 0)
    .sort((a, b) => (firstPos[a]?.position ?? 99) - (firstPos[b]?.position ?? 99) || qualiOrder.indexOf(a) - qualiOrder.indexOf(b));
  if (!Object.keys(firstPos).length) {
    grid = [...nums].sort((a, b) => (qualiOrder.indexOf(a) + 1 || 99) - (qualiOrder.indexOf(b) + 1 || 99));
    notes.push('no position data: grid taken from qualifying order');
  }
  const pitLaneStarters: number[] = [];
  for (const m of rawRc) {
    const mm = (m.message ?? '').match(/CAR (\d+) .*(?:WILL START FROM THE PIT LANE|PIT LANE START)/);
    if (mm) pitLaneStarters.push(+mm[1]);
  }
  grid = grid.filter((d) => retirements[d] !== 0);

  // Qualifying.
  const quali: QualiEntry[] = rawQuali
    .filter((q) => nums.includes(q.driver_number) || drivers.some((d) => d.number === q.driver_number))
    .map((q) => {
      const dur = Array.isArray(q.duration) ? q.duration : [q.duration, null, null];
      return {
        driver: q.driver_number,
        position: q.position ?? null,
        times: [0, 1, 2].map((i) => (typeof dur[i] === 'number' ? r3(dur[i]) : null)) as [number | null, number | null, number | null],
      };
    })
    .sort((a, b) => (a.position ?? 99) - (b.position ?? 99));

  const circuitSlug = slugify(session.race.circuit_short_name);
  if (!knownTrack(circuitSlug)) notes.push(`no track config for "${circuitSlug}", defaults used`);
  const track = trackConfig(circuitSlug);

  const trackPrior = priorFor(session.race.year, circuitSlug);
  const model = fitModel({ totalLaps, drivers: nums, laps, stints, pits, status, wetness, track, trackPrior });

  const id = `${session.race.year}-${String(session.round).padStart(2, '0')}-${session.slug}`;
  const name: string = session.meeting?.meeting_name ?? `${session.race.country_name} Grand Prix`;
  const sprint = !!session.sprint;

  const bundle: RaceBundle = {
    id,
    year: session.race.year,
    round: session.round,
    name,
    circuit: session.meeting?.circuit_short_name ?? session.race.circuit_short_name,
    location: session.meeting?.location ?? session.race.location,
    country: session.race.country_name,
    date: session.race.date_start.slice(0, 10),
    sprintWeekend: sprint,
    totalLaps,
    drivers: drivers.filter((d) => nums.includes(d.number)),
    grid,
    pitLaneStarters,
    quali,
    laps,
    stints,
    pits,
    status,
    wetness,
    retirements,
    classification,
    model,
    track,
    validation,
    notes,
    timePenalties,
  };

  const neutral: RaceIndexEntry['neutral'] = [];
  for (let L = 1; L <= totalLaps; L++) {
    const s = status[L - 1];
    if (s !== 'G' && (L === 1 || status[L - 2] !== s)) neutral.push({ lap: L, kind: s });
  }
  const win = drivers.find((d) => d.number === winner?.driver_number);
  const index: RaceIndexEntry = {
    id,
    year: session.race.year,
    round: session.round,
    name,
    location: bundle.location,
    date: bundle.date,
    totalLaps,
    teams: [...new Set(bundle.drivers.map((d) => d.team))],
    winner: win?.code ?? '?',
    neutral,
  };
  return { bundle, index };
}

interface PastFit {
  id: string;
  year: number;
  circuit: string;
  wet: boolean;
  raw: RaceBundle['model']['fit']['raw'];
}

/**
 * This circuit's tyre prior from dry races in earlier seasons: only what those races measured
 * (not values that were themselves priors), each clamped to 0.3-3x the generic prior, then
 * blended 50/50 with the generic prior so one odd year (Vegas 2024 graining) cannot run away.
 * Opt-in (TRACK_PRIOR=1): over 2024-2026 it made model-only finishing orders slightly worse
 * (26 races worse, 16 better), so the generic prior stays the default.
 */
function makePrior(past: Map<string, PastFit>, year: number, circuit: string): TrackPrior | undefined {
  if (!process.env.TRACK_PRIOR) return undefined;
  const xs = [...past.values()].filter((p) => p.circuit === circuit && p.year < year && !p.wet);
  if (!xs.length) return undefined;
  const wear: TrackPrior['wear'] = {};
  const offset: TrackPrior['offset'] = {};
  for (const c of ['SOFT', 'MEDIUM', 'HARD'] as const) {
    const w = xs.map((p) => p.raw[c]?.wear).filter((v): v is number => v != null).map((v) => clamp(v, 0.3 * WEAR_PRIOR[c], 3 * WEAR_PRIOR[c]));
    if (w.length) wear[c] = r3(0.5 * WEAR_PRIOR[c] + (0.5 * w.reduce((a, v) => a + v, 0)) / w.length);
    const o = xs.map((p) => p.raw[c]?.offset).filter((v): v is number => v != null);
    if (o.length && c !== 'MEDIUM') offset[c] = r3(0.5 * OFFSET_PRIOR[c] + (0.5 * o.reduce((a, v) => a + v, 0)) / o.length);
  }
  return { wear, offset, races: xs.map((p) => p.id) };
}

const pastFit = (b: RaceBundle): PastFit => ({
  id: b.id,
  year: b.year,
  circuit: slugify(b.circuit),
  wet: b.wetness.reduce((a, w) => a + w, 0) / Math.max(1, b.wetness.length) > 0.15,
  raw: b.model.fit.raw,
});

async function main() {
  // Seasons oldest first, so a race can use earlier seasons at the same circuit as its prior.
  const seasons = (await readdir(RAW)).filter((d) => /^\d{4}$/.test(d)).sort();
  const dirs: string[] = [];
  for (const y of seasons) for (const d of (await readdir(join(RAW, y))).filter((d) => /^\d\d-/.test(d)).sort()) dirs.push(`${y}/${d}`);
  await mkdir(join(OUT, 'races'), { recursive: true });
  const indexFile = join(OUT, 'index.json');
  const prevIndex: RaceIndexEntry[] = await readJson(indexFile, []);
  const past = new Map<string, PastFit>();
  for (const e of prevIndex) {
    const b = await readJson<RaceBundle | null>(join(OUT, 'races', `${e.id}.json`), null);
    if (b) past.set(b.id, pastFit(b));
  }
  const priorFor = (year: number, circuit: string) => makePrior(past, year, circuit);
  const index: RaceIndexEntry[] = [];
  for (const dirName of dirs) {
    const [year, dir] = dirName.split('/');
    const id = `${year}-${dir}`;
    if (only && !id.includes(only)) {
      const prev = prevIndex.find((e) => e.id === id);
      if (prev) index.push(prev);
      continue;
    }
    const res = await processRace(dirName, priorFor);
    if (!res) continue;
    const { bundle, index: entry } = res;
    past.set(bundle.id, pastFit(bundle));
    const prev = prevIndex.find((e) => e.id === entry.id);
    if (prev?.calibration) entry.calibration = prev.calibration;
    await writeFile(join(OUT, 'races', `${bundle.id}.json`), JSON.stringify(bundle));
    index.push(entry);
    const v = bundle.validation;
    const fixed = v.filter((x) => x.action === 'repaired').length;
    const flagged = v.filter((x) => x.action === 'flagged').length;
    const pens = Object.entries(bundle.timePenalties).map(([d, s]) => `${bundle.drivers.find((x) => x.number === +d)?.code}+${s}`);
    console.log(
      `${bundle.id.padEnd(24)} ${bundle.totalLaps} laps  pace fit on ${bundle.model.fit.cleanLaps} laps  ` +
        `wear S/M/H ${bundle.model.compounds.SOFT.wear}/${bundle.model.compounds.MEDIUM.wear}/${bundle.model.compounds.HARD.wear}  ` +
        `pit ${bundle.model.pitLoss}s  repaired ${fixed} flagged ${flagged}${pens.length ? '  penalties ' + pens.join(' ') : ''}`,
    );
    for (const row of v.filter((x) => x.action === 'repaired' || x.action === 'flagged'))
      console.log(`    ${row.action} #${row.driver}: ${row.note}`);
    for (const n of bundle.notes) console.log(`    note: ${n}`);
  }
  index.sort((a, b) => a.year - b.year || a.round - b.round);
  await writeFile(indexFile, JSON.stringify(index, null, 1));
  console.log(`\n${index.length} races written to public/data/.`);
}

main();
