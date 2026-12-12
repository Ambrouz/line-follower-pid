import { createSimState, simStep, type SimParams } from './sim';
import type { Gains, Mask, Pose, RobotConfig } from './types';

/**
 * Genetic search for PID gains. Pure and deterministic for a given seed: all
 * randomness comes from the `Rng` passed in, and robots are simulated
 * headlessly with the same simStep the visible robot uses.
 */

export type Rng = () => number;

/** Small, fast seeded PRNG (mulberry32). Returns floats in [0, 1). */
export function createRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal sample (Box–Muller). */
export function gaussian(rng: Rng): number {
  const u = Math.max(rng(), 1e-12);
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export type GeneKey = keyof Gains;
export const GENES: readonly GeneKey[] = ['kp', 'ki', 'kd'];
export type Bounds = Record<GeneKey, { min: number; max: number }>;

/** Same ranges as the sliders, so "Apply best" always fits. */
export const DEFAULT_BOUNDS: Bounds = {
  kp: { min: 0, max: 6 },
  ki: { min: 0, max: 5 },
  kd: { min: 0, max: 0.5 },
};

export interface EvolveSettings {
  populationSize: number;
  /** Fraction of each generation kept as parents (and carried over unchanged). */
  eliteFraction: number;
  /** Mutation noise per gene, as a fraction of that gene's range. */
  mutationScale: number;
  /** Simulated seconds each robot drives. */
  duration: number;
  /** A robot that stays lost longer than this (s) is out for good. */
  lostLimit: number;
  /** Weight of the average-error penalty (see scoreRun). */
  errorWeight: number;
  dt: number;
  /** Record a replay pose every N ticks (0 = don't record). */
  recordEvery: number;
  bounds: Bounds;
}

export const DEFAULT_SETTINGS: EvolveSettings = {
  populationSize: 20,
  eliteFraction: 0.2,
  mutationScale: 0.06,
  duration: 20,
  lostLimit: 1,
  errorWeight: 1,
  dt: 1 / 240,
  recordEvery: 8,
  bounds: DEFAULT_BOUNDS,
};

export interface RunResult {
  gains: Gains;
  score: number;
  /** Distance (px) driven forward while the line was visible. */
  onLineDistance: number;
  /** Mean |error| over the time driven (lost ticks count as 1). */
  meanAbsError: number;
  /** True if the robot stayed lost longer than lostLimit. */
  eliminated: boolean;
  /** Simulated seconds the robot drove before finishing or being eliminated. */
  timeAlive: number;
  /** Replay poses [x, y, θ, lost(0|1)] × n, one every recordEvery ticks. */
  trajectory: Float32Array;
}

/**
 * Score = distance driven on the line − errorWeight · meanAbsError · (the
 * distance a perfect robot covers in the full run). A mean error of 0.1 thus
 * costs 10 % of the best possible score.
 */
export function scoreRun(
  onLineDistance: number,
  meanAbsError: number,
  baseSpeed: number,
  settings: Pick<EvolveSettings, 'duration' | 'errorWeight'>,
): number {
  return onLineDistance - settings.errorWeight * meanAbsError * baseSpeed * settings.duration;
}

export interface Course {
  mask: Mask;
  start: Pose;
  robot: RobotConfig;
  baseSpeed: number;
}

/** Drive one robot headlessly for up to settings.duration seconds. */
export function evaluate(gains: Gains, course: Course, settings: EvolveSettings = DEFAULT_SETTINGS): RunResult {
  const { mask, start, robot, baseSpeed } = course;
  const params: SimParams = { robot, gains, baseSpeed };
  const steps = Math.round(settings.duration / settings.dt);
  const rec = settings.recordEvery > 0 ? settings.recordEvery : 0;
  const frames = rec ? Math.floor(steps / rec) + 1 : 0;
  const trajectory = new Float32Array(frames * 4);
  let frame = 0;
  const record = (x: number, y: number, theta: number, lost: boolean) => {
    if (frame >= frames) return;
    trajectory.set([x, y, theta, lost ? 1 : 0], frame * 4);
    frame++;
  };

  let s = createSimState(start, robot);
  if (rec) record(s.pose.x, s.pose.y, s.pose.theta, false);
  let onLine = 0;
  let sumAbs = 0;
  let lostFor = 0;
  let eliminated = false;
  let i = 0;
  for (; i < steps; i++) {
    s = simStep(s, mask, params, settings.dt);
    sumAbs += Math.abs(s.error);
    if (s.lost) {
      lostFor += settings.dt;
    } else {
      lostFor = 0;
      onLine += Math.max(0, (s.vL + s.vR) / 2) * settings.dt;
    }
    if (rec && (i + 1) % rec === 0) record(s.pose.x, s.pose.y, s.pose.theta, s.lost);
    if (lostFor > settings.lostLimit) {
      eliminated = true;
      i++;
      break;
    }
  }
  if (rec && eliminated) record(s.pose.x, s.pose.y, s.pose.theta, true);

  const meanAbsError = i > 0 ? sumAbs / i : 0;
  return {
    gains: { ...gains },
    score: scoreRun(onLine, meanAbsError, baseSpeed, settings),
    onLineDistance: onLine,
    meanAbsError,
    eliminated,
    timeAlive: i * settings.dt,
    trajectory: trajectory.slice(0, frame * 4),
  };
}

function clampGene(key: GeneKey, v: number, bounds: Bounds): number {
  const { min, max } = bounds[key];
  return Math.min(max, Math.max(min, v));
}

export function randomGains(rng: Rng, bounds: Bounds = DEFAULT_BOUNDS): Gains {
  const g = {} as Gains;
  for (const k of GENES) g[k] = bounds[k].min + rng() * (bounds[k].max - bounds[k].min);
  return g;
}

/**
 * Child of two parents: each gene is a random blend of the parents' values
 * (allowed to land slightly outside them, so the search can still extend
 * past both), plus a small Gaussian mutation, clamped to the bounds.
 */
export function breed(a: Gains, b: Gains, rng: Rng, settings: Pick<EvolveSettings, 'mutationScale' | 'bounds'>): Gains {
  const child = {} as Gains;
  for (const k of GENES) {
    const t = -0.1 + rng() * 1.2;
    const blended = a[k] + (b[k] - a[k]) * t;
    const range = settings.bounds[k].max - settings.bounds[k].min;
    child[k] = clampGene(k, blended + gaussian(rng) * settings.mutationScale * range, settings.bounds);
  }
  return child;
}

/** Survivors first, then by score. Eliminated robots always rank below survivors. */
export function rank(results: readonly RunResult[]): RunResult[] {
  return [...results].sort((x, y) => {
    if (x.eliminated !== y.eliminated) return x.eliminated ? 1 : -1;
    return y.score - x.score;
  });
}

/**
 * The parents for the next generation: the top eliteFraction of the
 * survivors. Eliminated robots are out for good. Only if fewer than two
 * robots survived are the best eliminated ones used, so the search can go on.
 */
export function selectElite(results: readonly RunResult[], eliteFraction: number): RunResult[] {
  const ranked = rank(results);
  const n = Math.max(2, Math.ceil(results.length * eliteFraction));
  const survivors = ranked.filter((r) => !r.eliminated);
  if (survivors.length >= 2) return survivors.slice(0, n);
  return ranked.slice(0, n);
}

/** Elites carry over unchanged; the rest are children of two random elites. */
export function nextGeneration(results: readonly RunResult[], rng: Rng, settings: EvolveSettings = DEFAULT_SETTINGS): Gains[] {
  const elite = selectElite(results, settings.eliteFraction);
  const next: Gains[] = elite.map((r) => ({ ...r.gains }));
  while (next.length < settings.populationSize) {
    const i = Math.floor(rng() * elite.length);
    let j = Math.floor(rng() * (elite.length - 1));
    if (j >= i) j++;
    next.push(breed(elite[i]!.gains, elite[j]!.gains, rng, settings));
  }
  return next;
}

export function initialPopulation(rng: Rng, settings: EvolveSettings = DEFAULT_SETTINGS): Gains[] {
  return Array.from({ length: settings.populationSize }, () => randomGains(rng, settings.bounds));
}

export interface GenerationResult {
  generation: number;
  /** All robots of the generation, best first (see rank). */
  results: RunResult[];
}

/**
 * A whole evolution run: call step() to drive the current generation and
 * breed the next one. Holds the population and RNG between generations.
 */
export class Evolution {
  generation = 0;
  private population: Gains[];
  private readonly rng: Rng;

  constructor(
    readonly course: Course,
    readonly settings: EvolveSettings = DEFAULT_SETTINGS,
    seed = 1,
  ) {
    this.rng = createRng(seed);
    this.population = initialPopulation(this.rng, settings);
  }

  step(): GenerationResult {
    const results = rank(this.population.map((g) => evaluate(g, this.course, this.settings)));
    this.population = nextGeneration(results, this.rng, this.settings);
    return { generation: this.generation++, results };
  }
}
