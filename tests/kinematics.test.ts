import { describe, expect, it } from 'vitest';
import { angularVelocity, motorResponse, stepDiffDrive, wrapAngle } from '../src/core/kinematics';
import type { Pose } from '../src/core/types';

const L = 40;

function run(pose: Pose, vL: number, vR: number, seconds: number, steps: number): Pose {
  let p = pose;
  for (let i = 0; i < steps; i++) p = stepDiffDrive(p, vL, vR, L, seconds / steps);
  return p;
}

describe('wrapAngle', () => {
  it('wraps into (-π, π]', () => {
    expect(wrapAngle(0)).toBe(0);
    expect(wrapAngle(Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(-Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(2 * Math.PI + 0.5)).toBeCloseTo(0.5);
    expect(wrapAngle(-2 * Math.PI - 0.5)).toBeCloseTo(-0.5);
  });
});

describe('motorResponse', () => {
  it('approaches the command exponentially with time constant tau', () => {
    // After one time constant a first-order system covers 1 − 1/e ≈ 63.2 % of the step.
    expect(motorResponse(0, 100, 0.2, 0.2)).toBeCloseTo(100 * (1 - Math.exp(-1)));
    // Many small steps equal one big step (exact discretisation).
    let v = 0;
    for (let i = 0; i < 48; i++) v = motorResponse(v, 100, 0.2, 0.2 / 48);
    expect(v).toBeCloseTo(100 * (1 - Math.exp(-1)), 9);
  });

  it('never overshoots, even with dt much larger than tau', () => {
    const v = motorResponse(0, 100, 0.01, 10);
    expect(v).toBeLessThanOrEqual(100);
    expect(v).toBeCloseTo(100);
  });

  it('is instant when tau is 0', () => {
    expect(motorResponse(5, -40, 0, 0.01)).toBe(-40);
  });
});

describe('stepDiffDrive', () => {
  it('drives straight along the heading when both wheels match', () => {
    const p = stepDiffDrive({ x: 10, y: 20, theta: 0 }, 100, 100, L, 0.5);
    expect(p.x).toBeCloseTo(60);
    expect(p.y).toBeCloseTo(20);
    expect(p.theta).toBe(0);

    const q = stepDiffDrive({ x: 0, y: 0, theta: Math.PI / 2 }, 50, 50, L, 2);
    expect(q.x).toBeCloseTo(0);
    expect(q.y).toBeCloseTo(100); // +y is down on screen
  });

  it('spins in place with equal and opposite wheel speeds', () => {
    const start = { x: 5, y: 7, theta: 0.3 };
    const p = stepDiffDrive(start, 30, -30, L, 0.25);
    expect(p.x).toBeCloseTo(start.x);
    expect(p.y).toBeCloseTo(start.y);
    // ω = (vL − vR)/L = 60/40 = 1.5 rad/s → Δθ = 0.375
    expect(p.theta).toBeCloseTo(0.3 + 0.375);
  });

  it('turns left (θ decreases, counter-clockwise on screen) when the right wheel is faster', () => {
    expect(angularVelocity(50, 100, L)).toBeLessThan(0);
    const p = stepDiffDrive({ x: 0, y: 0, theta: 0 }, 50, 100, L, 0.1);
    expect(p.theta).toBeLessThan(0);
    expect(p.y).toBeLessThan(0); // drifted up = robot's left when facing +x
  });

  it('turns right when the left wheel is faster', () => {
    const p = stepDiffDrive({ x: 0, y: 0, theta: 0 }, 100, 50, L, 0.1);
    expect(p.theta).toBeGreaterThan(0);
    expect(p.y).toBeGreaterThan(0);
  });

  it('follows an arc of radius L/2·(vR+vL)/(vR−vL)', () => {
    const vL = 60;
    const vR = 100;
    const R = (L / 2) * (vR + vL) / (vR - vL); // 80 px
    const omega = Math.abs(angularVelocity(vL, vR, L));
    const quarter = Math.PI / 2 / omega;
    const p = stepDiffDrive({ x: 0, y: 0, theta: 0 }, vL, vR, L, quarter);
    // Facing +x and turning left (up on screen): centre of the circle is at (0, −R).
    expect(p.x).toBeCloseTo(R);
    expect(p.y).toBeCloseTo(-R);
    expect(p.theta).toBeCloseTo(-Math.PI / 2);

    // Every point of the path stays at distance R from the centre.
    let q: Pose = { x: 0, y: 0, theta: 0 };
    for (let i = 0; i < 50; i++) {
      q = stepDiffDrive(q, vL, vR, L, 0.05);
      expect(Math.hypot(q.x - 0, q.y + R)).toBeCloseTo(R, 6);
    }
  });

  it('is exact: one big step equals many small steps', () => {
    const start = { x: 1, y: 2, theta: 0.7 };
    const big = stepDiffDrive(start, 80, 130, L, 1.3);
    const small = run(start, 80, 130, 1.3, 1000);
    expect(small.x).toBeCloseTo(big.x, 6);
    expect(small.y).toBeCloseTo(big.y, 6);
    expect(small.theta).toBeCloseTo(big.theta, 6);
  });

  it('is continuous as the wheel difference goes to zero', () => {
    const start = { x: 0, y: 0, theta: 0.2 };
    const straight = stepDiffDrive(start, 100, 100, L, 1);
    const almost = stepDiffDrive(start, 100, 100 + 1e-6, L, 1);
    expect(almost.x).toBeCloseTo(straight.x, 4);
    expect(almost.y).toBeCloseTo(straight.y, 4);
  });

  it('moves backward with negative wheel speeds', () => {
    const p = stepDiffDrive({ x: 0, y: 0, theta: 0 }, -20, -20, L, 1);
    expect(p.x).toBeCloseTo(-20);
  });
});
