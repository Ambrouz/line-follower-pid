import { describe, expect, it } from 'vitest';
import { createPid, pidStep, type PidState } from '../src/core/pid';

const P = { kp: 2, ki: 0, kd: 0 };
const I = { kp: 0, ki: 1, kd: 0 };
const D = { kp: 0, ki: 0, kd: 1 };
const NO_LIMITS = { integralLimit: Infinity, outputLimit: Infinity };

describe('pidStep', () => {
  it('P only: output is kp·error', () => {
    const r = pidStep(createPid(), 0.5, 0.01, P, NO_LIMITS);
    expect(r.output).toBeCloseTo(1);
    expect(r.terms).toEqual({ p: 1, i: 0, d: 0 });
  });

  it('I accumulates error·dt over time', () => {
    let s: PidState = createPid();
    let out = 0;
    for (let i = 0; i < 100; i++) {
      const r = pidStep(s, 0.5, 0.01, I, NO_LIMITS);
      s = r.state;
      out = r.output;
    }
    // ∫ 0.5 dt over 1 s = 0.5
    expect(s.integral).toBeCloseTo(0.5);
    expect(out).toBeCloseTo(0.5);
  });

  it('clamps the integral (anti-windup) and unwinds immediately', () => {
    let s: PidState = createPid();
    const limits = { integralLimit: 0.2, outputLimit: Infinity };
    for (let i = 0; i < 1000; i++) s = pidStep(s, 1, 0.01, I, limits).state;
    expect(s.integral).toBeCloseTo(0.2);
    // A single opposite step reduces it right away instead of waiting out 10 s of windup.
    s = pidStep(s, -1, 0.01, I, limits).state;
    expect(s.integral).toBeCloseTo(0.19);
  });

  it('D responds to the rate of change of the error', () => {
    const first = pidStep(createPid(), 0.1, 0.01, D, NO_LIMITS);
    const second = pidStep(first.state, 0.3, 0.01, D, NO_LIMITS);
    expect(second.terms.d).toBeCloseTo((0.3 - 0.1) / 0.01);
    const steady = pidStep(second.state, 0.3, 0.01, D, NO_LIMITS);
    expect(steady.terms.d).toBeCloseTo(0);
  });

  it('has no derivative kick on the first step after a reset', () => {
    const r = pidStep(createPid(), 1, 0.001, D, NO_LIMITS);
    expect(r.terms.d).toBe(0);
    expect(r.output).toBe(0);
  });

  it('reset (createPid) clears integral and history', () => {
    let s: PidState = createPid();
    for (let i = 0; i < 10; i++) s = pidStep(s, 1, 0.1, { kp: 1, ki: 1, kd: 1 }, NO_LIMITS).state;
    expect(s.integral).not.toBe(0);
    s = createPid();
    expect(s).toEqual({ integral: 0, prevError: null, derivative: 0 });
  });

  it('clamps the output', () => {
    const r = pidStep(createPid(), 10, 0.01, P, { integralLimit: Infinity, outputLimit: 2 });
    expect(r.output).toBe(2);
    const n = pidStep(createPid(), -10, 0.01, P, { integralLimit: Infinity, outputLimit: 2 });
    expect(n.output).toBe(-2);
  });

  it('applies new gains on the very next step (live tuning)', () => {
    const a = pidStep(createPid(), 0.5, 0.01, { kp: 1, ki: 0, kd: 0 }, NO_LIMITS);
    const b = pidStep(a.state, 0.5, 0.01, { kp: 3, ki: 0, kd: 0 }, NO_LIMITS);
    expect(a.output).toBeCloseTo(0.5);
    expect(b.output).toBeCloseTo(1.5);
  });

  it('does not mutate the input state', () => {
    const s = createPid();
    pidStep(s, 1, 0.1, { kp: 1, ki: 1, kd: 1 });
    expect(s).toEqual({ integral: 0, prevError: null, derivative: 0 });
  });

  it('low-pass filters the derivative when derivativeTau > 0', () => {
    const limits = { integralLimit: Infinity, outputLimit: Infinity, derivativeTau: 0.09 };
    const dt = 0.01;
    // alpha = dt / (tau + dt) = 0.1
    let s = pidStep(createPid(), 0, dt, D, limits).state;
    const step = pidStep(s, 0.1, dt, D, limits); // raw derivative = 10
    expect(step.terms.d).toBeCloseTo(1); // 10% of the raw jump
    s = step.state;
    // A constant error afterwards decays the filtered derivative toward 0.
    let last = step.terms.d;
    for (let i = 0; i < 20; i++) {
      const r = pidStep(s, 0.1, dt, D, limits);
      expect(r.terms.d).toBeLessThan(last);
      last = r.terms.d;
      s = r.state;
    }
    expect(last).toBeGreaterThan(0);
    expect(last).toBeLessThan(0.15);
  });

  it('rejects non-positive dt', () => {
    expect(() => pidStep(createPid(), 1, 0, P)).toThrow(RangeError);
  });
});
