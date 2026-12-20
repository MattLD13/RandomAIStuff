// The shape of one race bundle (data/races/<id>.json), shared by the processing script,
// the engine and the app.

export type Compound = 'SOFT' | 'MEDIUM' | 'HARD' | 'INTERMEDIATE' | 'WET';
export const DRY: Compound[] = ['SOFT', 'MEDIUM', 'HARD'];
export const isDry = (c: Compound) => c === 'SOFT' || c === 'MEDIUM' || c === 'HARD';

/** Track status for a whole lap, from race control. */
export type LapStatus = 'G' | 'SC' | 'VSC' | 'RED';

/** What a car really did on a lap. Used to decide when a real lap time can be reused. */
export type LapKind =
  | 'lap1'
  | 'normal'
  | 'in'
  | 'out'
  | 'inout' // pitted on the out lap too
  | 'neutral' // SC or VSC lap
  | 'restart' // first green lap after an SC
  | 'red'
  | 'outlier'; // spin, damage, broken timing: never reused

export interface DriverInfo {
  number: number;
  code: string;
  name: string;
  team: string;
  teamColor: string;
}

export interface StintInfo {
  compound: Compound;
  startLap: number;
  endLap: number;
  ageAtStart: number;
}

export interface PitInfo {
  lap: number;
  laneTime: number | null;
  stopTime: number | null;
}

export interface DriverLaps {
  /** Lap time in seconds, index 0 = lap 1. null only where the car did not run the lap. */
  t: (number | null)[];
  kind: LapKind[];
  /** True where the time was rebuilt (null in OpenF1, or repaired by validation). */
  filled: boolean[];
}

export interface Classification {
  driver: number;
  position: number | null;
  laps: number;
  status: 'FIN' | 'DNF' | 'DNS' | 'DSQ';
  /** Gap to the winner in seconds, lead-lap finishers only. */
  gap: number | null;
  points: number;
}

export interface QualiEntry {
  driver: number;
  position: number | null;
  /** Best time in Q1, Q2 and Q3 (null if the driver did not set one in that part). */
  times: [number | null, number | null, number | null];
}

export interface CompoundModel {
  /** Pace offset vs Medium, seconds per lap. */
  offset: number;
  /** Linear wear, seconds per lap of age. */
  wear: number;
  /** Stint age where wear turns quadratic. */
  cliff: number;
}

export interface FittedModel {
  fuelPerLap: number;
  compounds: Record<Compound, CompoundModel>;
  /** Fuel-corrected, Medium-equivalent clean lap at zero fuel, per driver. */
  basePace: Record<number, number>;
  /** Standard deviation of each driver's clean-lap residuals. */
  residualSd: Record<number, number>;
  /** Field-median clean lap, for reference. */
  fieldMedian: number;
  /** Median time lost to a green-flag stop (in lap + out lap vs two clean laps). */
  pitLoss: number;
  /** Median stationary time. */
  stationary: number;
  /** Out-lap warm-up penalties on stint laps 0, 1, 2. */
  warmup: [number, number, number];
  /** Median lap under the SC and the VSC. */
  scLap: number;
  vscLap: number;
  /** Diagnostics from the fit. */
  fit: {
    cleanLaps: number;
    raw: Partial<Record<Compound, { offset: number | null; wear: number | null; n: number }>>;
    /** Earlier races at this circuit whose fits were the tyre prior. */
    priorFrom?: string[];
  };
}

export interface ValidationRow {
  driver: number;
  /** Bundle cumulative time minus official, seconds, before repair. */
  before: number | null;
  after: number | null;
  action: 'ok' | 'repaired' | 'flagged' | 'no-reference';
  note?: string;
}

export interface TrackConfig {
  /** Pace advantage per lap needed to pass. Below it you are held up. */
  overtakeThreshold: number;
  /** Lap time change within 1 s of the car ahead from the tow (negative = faster). */
  tow: number;
  /** Lap time penalty within 1 s of the car ahead from dirty air. */
  dirtyAir: number;
  /** Chance a car you just passed takes the place back on the next lap via the tow. */
  yoyo: number;
  /** Warm-up penalties on stint laps 0, 1, 2 (overrides the fitted values when set). */
  warmup?: [number, number, number];
  /** Graining: compound -> [first age, last age, peak seconds]. */
  graining?: Partial<Record<Compound, [number, number, number]>>;
  /** Seconds between grid slots at the start. */
  gridSlot: number;
}

export interface RaceBundle {
  id: string;
  year: number;
  round: number;
  name: string;
  circuit: string;
  location: string;
  country: string;
  date: string;
  sprintWeekend: boolean;
  totalLaps: number;
  drivers: DriverInfo[];
  /** Driver numbers in starting order. */
  grid: number[];
  pitLaneStarters: number[];
  quali: QualiEntry[];
  laps: Record<number, DriverLaps>;
  stints: Record<number, StintInfo[]>;
  pits: Record<number, PitInfo[]>;
  /** Track status per lap, index 0 = lap 1. */
  status: LapStatus[];
  /** Fraction of the field on intermediate or wet tyres per lap (0 = dry). */
  wetness: number[];
  /** Time penalties added after the flag (seconds), from validation against the official result. */
  timePenalties: Record<number, number>;
  /** Last lap each retired car completed. */
  retirements: Record<number, number>;
  classification: Classification[];
  model: FittedModel;
  track: TrackConfig;
  validation: ValidationRow[];
  notes: string[];
}

export interface RaceIndexEntry {
  id: string;
  year: number;
  round: number;
  name: string;
  location: string;
  date: string;
  totalLaps: number;
  teams: string[];
  winner: string;
  neutral: { lap: number; kind: 'SC' | 'VSC' | 'RED' }[];
  calibration?: { positionMae: number; gapMedian: number; exact: number };
}

export const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
export const pointsFor = (pos: number | null) => (pos && pos <= 10 ? POINTS[pos - 1] : 0);

/** A drill as stored in drills.json: the moment plus what the search found was possible. */
export interface DrillEntry {
  id: string;
  raceId: string;
  race: string;
  startLap: number;
  team: string;
  kind: 'SC' | 'VSC' | 'RED' | 'undercut' | 'late';
  title: string;
  brief: string;
  window: number;
  maxCalls: number;
  year: number;
  round: number;
  targets: {
    baseline: number;
    best: number;
    bestCalls: { d: number; code: string; lap: number; compound: Compound }[];
    stars: [number, number, number];
    difficulty: 1 | 2 | 3;
  };
}
