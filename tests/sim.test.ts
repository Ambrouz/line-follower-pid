import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BASE_SPEED,
  DEFAULT_GAINS,
  DEFAULT_ROBOT,
  createSimState,
  simStep,
  type SimParams,
  type SimState,
} from '../src/core/sim';
import type { Mask } from '../src/core/types';

function stripeMask(w: number, h: number, x0: number, x1: number): Mask {
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = x0; x < x1; x++) data[y * w + x] = 1;
  return { width: w, height: h, data };
}

const PARAMS: SimParams = { robot: DEFAULT_ROBOT, gains: DEFAULT_GAINS, baseSpeed: DEFAULT_BASE_SPEED };
const DT = 1 / 240;

describe('simStep', () => {
  it('converges onto a straight line and stays on it', () => {
    // 14-px line centred at x = 60, running vertically.
    const mask = stripeMask(120, 2000, 53, 67);
    // Start 8 px right of the line, heading up and angled 0.25 rad to the right.
    let s: SimState = createSimState({ x: 68, y: 1950, theta: -Math.PI / 2 + 0.25 });
    let lostSteps = 0;
    for (let i = 0; i < 240 * 5; i++) {
      s = simStep(s, mask, PARAMS, DT);
      if (s.lost) lostSteps++;
    }
    // 5 s at 160 px/s ≈ 800 px travelled up the screen.
    expect(s.pose.y).toBeLessThan(1950 - 700);
    // The sensor row is 38 px ahead, so check the point under the sensors is on the line.
    const sensorX = s.pose.x + Math.cos(s.pose.theta) * DEFAULT_ROBOT.sensors.offset;
    expect(Math.abs(sensorX - 60)).toBeLessThan(2);
    expect(Math.abs(s.error)).toBeLessThan(0.05);
    expect(lostSteps).toBe(0);
  });

  it('turns toward the side where the line was last seen when lost', () => {
    const blank = stripeMask(200, 200, 0, 0);
    const start = { x: 100, y: 100, theta: 0 };

    const leftState: SimState = { ...createSimState(start), lastSeenError: -0.6 };
    const l = simStep(leftState, blank, PARAMS, DT);
    expect(l.lost).toBe(true);
    expect(l.vR).toBeGreaterThan(l.vL);
    expect(l.pose.theta).toBeLessThan(0); // left turn

    const rightState: SimState = { ...createSimState(start), lastSeenError: 0.6 };
    const r = simStep(rightState, blank, PARAMS, DT);
    expect(r.vL).toBeGreaterThan(r.vR);
    expect(r.pose.theta).toBeGreaterThan(0); // right turn
  });

  it('keeps lastSeenError while lost so the search direction does not flip', () => {
    const blank = stripeMask(200, 200, 0, 0);
    let s: SimState = { ...createSimState({ x: 100, y: 100, theta: 0 }), lastSeenError: -0.3 };
    for (let i = 0; i < 50; i++) s = simStep(s, blank, PARAMS, DT);
    expect(s.lastSeenError).toBe(-0.3);
    expect(s.error).toBe(-1);
  });

  it('oscillates with high P-only gain, and derivative action damps it', () => {
    // This is the behaviour the PID sliders are for. It comes from the motor lag.
    const mask = stripeMask(200, 4000, 93, 107); // line centred at x = 100
    const run = (kp: number, kd: number) => {
      let s: SimState = createSimState({ x: 112, y: 3950, theta: -Math.PI / 2 });
      let flips = 0;
      let prev = 0;
      let tailAbs = 0;
      const params: SimParams = { ...PARAMS, gains: { kp, ki: 0, kd } };
      for (let i = 0; i < 240 * 8; i++) {
        s = simStep(s, mask, params, DT);
        if (i < 240 * 3) continue; // skip the initial transient
        tailAbs += Math.abs(s.error);
        const sg = Math.abs(s.error) > 0.1 ? Math.sign(s.error) : 0;
        if (sg && prev && sg !== prev) flips++;
        if (sg) prev = sg;
      }
      return { flips, meanAbs: tailAbs / (240 * 5) };
    };
    const pOnly = run(6, 0);
    const damped = run(6, 0.3);
    expect(pOnly.flips).toBeGreaterThan(5); // sustained wobble over 5 s
    expect(damped.flips).toBe(0);
    expect(damped.meanAbs).toBeLessThan(0.02);
  });

  it('wheel speeds lag their commands (motor model)', () => {
    const mask = stripeMask(120, 400, 53, 67);
    const s = simStep(createSimState({ x: 60, y: 350, theta: -Math.PI / 2 }), mask, PARAMS, DT);
    // From standstill, one 1/240 s tick only gets a fraction of the way to base speed.
    expect(s.vL).toBeGreaterThan(0);
    expect(s.vL).toBeLessThan(DEFAULT_BASE_SPEED * 0.1);
  });

  it('clamps PID wheel commands to the robot limit', () => {
    // Instant motors, so one tick shows the commands. The robot faces +x; its right is +y.
    // A horizontal stripe under the rightmost sensor (y = 5 + 27) gives error = +1.
    const robot = { ...DEFAULT_ROBOT, motorTau: 0 };
    const mask: Mask = { width: 100, height: 100, data: new Uint8Array(100 * 100) };
    for (let y = 30; y < 35; y++) for (let x = 0; x < 100; x++) mask.data[y * 100 + x] = 1;
    const fast: SimParams = { robot, gains: { kp: 50, ki: 0, kd: 0 }, baseSpeed: 400 };
    const s = simStep(createSimState({ x: 5, y: 5, theta: 0 }, robot), mask, fast, DT);
    expect(s.lost).toBe(false);
    expect(s.error).toBeGreaterThan(0.9);
    expect(s.vL).toBe(DEFAULT_ROBOT.maxWheelSpeed); // 400·(1 + 2) = 1200 → clamped to 450
    expect(s.vR).toBeCloseTo(-400); // u is clamped to +2: 400·(1 − 2)
  });
});

describe('lost-line spiral search', () => {
  const blank = stripeMask(10, 10, 0, 0);

  it('starts with a tight turn and widens the radius as it searches', () => {
    let s: SimState = { ...createSimState({ x: 0, y: 0, theta: 0 }), lastSeenError: 0.4 };
    s = simStep(s, blank, PARAMS, DT);
    expect(s.lost).toBe(true);
    expect(s.searchRadius).toBeCloseTo(DEFAULT_ROBOT.search.startRadius);
    const radii: number[] = [];
    for (let i = 0; i < 240 * 6; i++) {
      s = simStep(s, blank, PARAMS, DT);
      if (i % 240 === 0) radii.push(s.searchRadius);
    }
    for (let i = 1; i < radii.length; i++) expect(radii[i]!).toBeGreaterThan(radii[i - 1]!);
    expect(s.searchDistance).toBeGreaterThan(0);
    // The PID is held in reset while searching.
    expect(s.pid).toEqual({ integral: 0, prevError: null, derivative: 0 });
    expect(s.terms).toEqual({ p: 0, i: 0, d: 0 });
  });

  it('does not orbit one spot: the robot drifts outward over time', () => {
    const start = { x: 0, y: 0, theta: 0 };
    let s: SimState = createSimState(start);
    let maxEarly = 0;
    let maxLate = 0;
    for (let i = 0; i < 240 * 30; i++) {
      s = simStep(s, blank, PARAMS, DT);
      const d = Math.hypot(s.pose.x - start.x, s.pose.y - start.y);
      if (i < 240 * 2) maxEarly = Math.max(maxEarly, d);
      else maxLate = Math.max(maxLate, d);
    }
    expect(maxLate).toBeGreaterThan(maxEarly * 3);
  });

  it('finds a distant line from any starting heading, then follows it', () => {
    // Line: vertical, 14 px wide, centred at x = 500, long enough not to end
    // while the robot follows it. The robot starts 300 px away.
    const mask = stripeMask(800, 4000, 493, 507);
    for (const theta of [0, Math.PI / 2, Math.PI, -Math.PI / 2, 2.3]) {
      for (const base of [DEFAULT_BASE_SPEED, 45]) {
        let s: SimState = createSimState({ x: 200, y: 2000, theta });
        const params: SimParams = { ...PARAMS, baseSpeed: base };
        let foundAt = -1;
        // Allow distance-based time: the spiral needs about the same path length at any speed.
        const maxSteps = Math.round((240 * 60 * DEFAULT_BASE_SPEED) / base);
        for (let i = 0; i < maxSteps && foundAt < 0; i++) {
          s = simStep(s, mask, params, DT);
          if (i > 0 && !s.lost && Math.abs(s.pose.x - 500) < 60) foundAt = i;
        }
        expect(foundAt, `theta ${theta} base ${base}`).toBeGreaterThan(0);
        // Once found, it settles onto the line: after ~600 px of travel it is
        // tracking, and it stays on the line for the last stretch.
        const settle = Math.round((240 * 3 * DEFAULT_BASE_SPEED) / base);
        let lostTail = 0;
        for (let i = 0; i < settle; i++) {
          s = simStep(s, mask, params, DT);
          if (i > settle * 0.7 && s.lost) lostTail++;
        }
        expect(lostTail, `theta ${theta} base ${base}`).toBe(0);
        const sensorX = s.pose.x + Math.cos(s.pose.theta) * DEFAULT_ROBOT.sensors.offset;
        expect(Math.abs(sensorX - 500), `theta ${theta} base ${base}`).toBeLessThan(5);
      }
    }
  });
});
