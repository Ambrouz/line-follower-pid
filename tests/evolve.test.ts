import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BOUNDS,
  DEFAULT_SETTINGS,
  Evolution,
  GENES,
  breed,
  createRng,
  evaluate,
  gaussian,
  initialPopulation,
  nextGeneration,
  randomGains,
  rank,
  scoreRun,
  selectElite,
  type Course,
  type EvolveSettings,
  type RunResult,
} from '../src/core/evolve';
import { DEFAULT_ROBOT } from '../src/core/sim';
import type { Gains, Mask } from '../src/core/types';

/** 400×400 image with a 14 px ring of radius 150 around the centre. */
function ringMask(): Mask {
  const w = 400;
  const data = new Uint8Array(w * w);
  for (let y = 0; y < w; y++) {
    for (let x = 0; x < w; x++) {
      const r = Math.hypot(x + 0.5 - 200, y + 0.5 - 200);
      if (Math.abs(r - 150) <= 7) data[y * w + x] = 1;
    }
  }
  return { width: w, height: w, data };
}

// On the ring's right edge, heading down the screen = clockwise around the ring.
const COURSE: Course = { mask: ringMask(), start: { x: 350, y: 200, theta: Math.PI / 2 }, robot: DEFAULT_ROBOT, baseSpeed: 200 };
const OFF_LINE: Course = { ...COURSE, start: { x: 200, y: 200, theta: 0 } };
const FAST: EvolveSettings = { ...DEFAULT_SETTINGS, duration: 6, recordEvery: 8 };

function fakeResult(gains: Gains, score: number, eliminated = false): RunResult {
  return { gains, score, eliminated, onLineDistance: 0, meanAbsError: 0, timeAlive: 0, trajectory: new Float32Array() };
}

describe('rng', () => {
  it('is deterministic per seed and in [0, 1)', () => {
    const a = createRng(42);
    const b = createRng(42);
    const c = createRng(43);
    const xs = Array.from({ length: 1000 }, () => a());
    expect(xs).toEqual(Array.from({ length: 1000 }, () => b()));
    expect(xs.slice(0, 5)).not.toEqual(Array.from({ length: 5 }, () => c()));
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...xs)).toBeLessThan(1);
  });

  it('produces roughly standard normal samples', () => {
    const rng = createRng(1);
    const xs = Array.from({ length: 20000 }, () => gaussian(rng));
    const mean = xs.reduce((s, x) => s + x, 0) / xs.length;
    const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mean) ** 2, 0) / xs.length);
    expect(Math.abs(mean)).toBeLessThan(0.03);
    expect(Math.abs(sd - 1)).toBeLessThan(0.03);
  });
});

describe('scoreRun', () => {
  it('rewards distance on the line and penalises average error', () => {
    const s = { duration: 20, errorWeight: 1 };
    expect(scoreRun(4000, 0, 200, s)).toBe(4000);
    // Mean error 0.1 costs 10 % of the 200·20 = 4000 px a perfect run covers.
    expect(scoreRun(4000, 0.1, 200, s)).toBeCloseTo(3600);
    expect(scoreRun(4000, 0.2, 200, s)).toBeLessThan(scoreRun(4000, 0.1, 200, s));
  });
});

describe('evaluate', () => {
  it('a well-tuned robot laps the ring and scores close to the maximum', () => {
    const r = evaluate({ kp: 2, ki: 0, kd: 0.15 }, COURSE, FAST);
    expect(r.eliminated).toBe(false);
    expect(r.timeAlive).toBeCloseTo(6);
    // Max on-line distance is 200 px/s · 6 s = 1200 px, minus the motor spin-up.
    expect(r.onLineDistance).toBeGreaterThan(1100);
    expect(r.meanAbsError).toBeLessThan(0.15);
    expect(r.score).toBeGreaterThan(900);
  });

  it('eliminates a robot that stays lost longer than lostLimit, for good', () => {
    // Placed in the middle of the ring, 150 px from the line: the spiral
    // search needs longer than 1 s to get there, so the run is cut short.
    const r = evaluate({ kp: 2, ki: 0, kd: 0.15 }, OFF_LINE, FAST);
    expect(r.eliminated).toBe(true);
    expect(r.timeAlive).toBeGreaterThan(FAST.lostLimit);
    expect(r.timeAlive).toBeLessThan(FAST.lostLimit + 0.05);
    expect(r.onLineDistance).toBe(0);
  });

  it('scores an untuned robot far below a tuned one', () => {
    // With no steering it keeps driving off the curve; the lost-line search
    // brings it back each time, but its error and lost time cost it.
    const bad = evaluate({ kp: 0, ki: 0, kd: 0 }, COURSE, FAST);
    const good = evaluate({ kp: 2, ki: 0, kd: 0.15 }, COURSE, FAST);
    expect(bad.score).toBeLessThan(good.score * 0.6);
    expect(bad.meanAbsError).toBeGreaterThan(good.meanAbsError * 3);
  });

  it('records a replay trajectory that ends where the robot stopped', () => {
    const r = evaluate({ kp: 2, ki: 0, kd: 0.15 }, OFF_LINE, FAST);
    const frames = r.trajectory.length / 4;
    // 1 s at one frame per 8 ticks of 1/240 s = 30 frames, plus start and end
    expect(frames).toBeGreaterThanOrEqual(31);
    expect(frames).toBeLessThanOrEqual(33);
    expect(r.trajectory[0]).toBeCloseTo(200);
    expect(r.trajectory[1]).toBeCloseTo(200);
    expect(r.trajectory[(frames - 1) * 4 + 3]).toBe(1); // last frame: lost
  });

  it('is deterministic', () => {
    const a = evaluate({ kp: 1.3, ki: 0.4, kd: 0.07 }, COURSE, FAST);
    const b = evaluate({ kp: 1.3, ki: 0.4, kd: 0.07 }, COURSE, FAST);
    expect(a.score).toBe(b.score);
  });
});

describe('selection and breeding', () => {
  it('random gains stay inside the bounds', () => {
    const rng = createRng(3);
    for (let i = 0; i < 500; i++) {
      const g = randomGains(rng);
      for (const k of GENES) {
        expect(g[k]).toBeGreaterThanOrEqual(DEFAULT_BOUNDS[k].min);
        expect(g[k]).toBeLessThanOrEqual(DEFAULT_BOUNDS[k].max);
      }
    }
  });

  it('children mix their parents plus small noise, clamped to bounds', () => {
    const rng = createRng(9);
    const a = { kp: 1, ki: 0.5, kd: 0.1 };
    const b = { kp: 3, ki: 1.5, kd: 0.3 };
    for (let i = 0; i < 500; i++) {
      const c = breed(a, b, rng, DEFAULT_SETTINGS);
      for (const k of GENES) {
        const lo = Math.min(a[k], b[k]);
        const hi = Math.max(a[k], b[k]);
        const range = DEFAULT_BOUNDS[k].max - DEFAULT_BOUNDS[k].min;
        // blend can extend 10 % past the parents; noise is ~6 % of range (allow 5σ)
        const slack = 0.1 * (hi - lo) + 5 * 0.06 * range;
        expect(c[k]).toBeGreaterThanOrEqual(Math.max(DEFAULT_BOUNDS[k].min, lo - slack));
        expect(c[k]).toBeLessThanOrEqual(Math.min(DEFAULT_BOUNDS[k].max, hi + slack));
      }
    }
    // Parents at the upper bound never produce a child above it.
    const top = { kp: 6, ki: 5, kd: 0.5 };
    for (let i = 0; i < 200; i++) expect(breed(top, top, rng, DEFAULT_SETTINGS).kp).toBeLessThanOrEqual(6);
  });

  it('ranks survivors above eliminated robots regardless of score', () => {
    const g = { kp: 1, ki: 0, kd: 0 };
    const ranked = rank([fakeResult(g, 100), fakeResult(g, 900, true), fakeResult(g, 300)]);
    expect(ranked.map((r) => r.score)).toEqual([300, 100, 900]);
  });

  it('keeps the best 20 % of survivors; eliminated robots are never parents', () => {
    const results = Array.from({ length: 20 }, (_, i) =>
      // the 5 highest raw scores were eliminated
      fakeResult({ kp: i / 10, ki: 0, kd: 0 }, i * 10, i >= 15),
    );
    const elite = selectElite(results, 0.2);
    expect(elite).toHaveLength(4);
    expect(elite.every((r) => !r.eliminated)).toBe(true);
    expect(elite.map((r) => r.score)).toEqual([140, 130, 120, 110]);
  });

  it('falls back to the best eliminated robots if fewer than two survived', () => {
    const results = Array.from({ length: 10 }, (_, i) => fakeResult({ kp: i, ki: 0, kd: 0 }, i, true));
    expect(selectElite(results, 0.2).map((r) => r.score)).toEqual([9, 8]);
  });

  it('next generation: elites unchanged, then children, same population size', () => {
    const rng = createRng(5);
    const results = initialPopulation(rng).map((g, i) => fakeResult(g, i));
    const next = nextGeneration(results, rng);
    expect(next).toHaveLength(20);
    const elite = selectElite(results, 0.2);
    expect(next.slice(0, 4)).toEqual(elite.map((r) => r.gains));
  });
});

describe('evolution on the ring', () => {
  it('the best score never drops and improves on the random start', () => {
    const settings: EvolveSettings = { ...FAST, duration: 5, recordEvery: 0, populationSize: 12 };
    const rng = createRng(2024);
    let population = initialPopulation(rng, settings);
    const bestPerGen: number[] = [];
    for (let gen = 0; gen < 6; gen++) {
      const results = population.map((g) => evaluate(g, COURSE, settings));
      bestPerGen.push(rank(results)[0]!.score);
      population = nextGeneration(results, rng, settings);
    }
    for (let i = 1; i < bestPerGen.length; i++) expect(bestPerGen[i]!).toBeGreaterThanOrEqual(bestPerGen[i - 1]!);
    // The surviving best is a real line follower on this course.
    expect(bestPerGen.at(-1)!).toBeGreaterThan(700);
  });
});

describe('Evolution', () => {
  it('steps through numbered generations with ranked results', () => {
    const settings: EvolveSettings = { ...FAST, duration: 2, recordEvery: 0, populationSize: 6 };
    const evo = new Evolution(COURSE, settings, 11);
    const g0 = evo.step();
    const g1 = evo.step();
    expect(g0.generation).toBe(0);
    expect(g1.generation).toBe(1);
    expect(g1.results).toHaveLength(6);
    expect(rank(g1.results)).toEqual(g1.results);
    // Elitism: the best of generation 0 is re-run unchanged, so the best can't get worse.
    expect(g1.results[0]!.score).toBeGreaterThanOrEqual(g0.results[0]!.score);
  });

  it('is reproducible for a given seed', () => {
    const settings: EvolveSettings = { ...FAST, duration: 1, recordEvery: 0, populationSize: 6 };
    const a = new Evolution(COURSE, settings, 99).step();
    const b = new Evolution(COURSE, settings, 99).step();
    expect(a.results.map((r) => r.gains)).toEqual(b.results.map((r) => r.gains));
  });
});
