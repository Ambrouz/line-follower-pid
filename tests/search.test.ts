import { describe, expect, it } from 'vitest';
import { angularVelocity, stepDiffDrive } from '../src/core/kinematics';
import { arcWheelSpeeds, spiralRadius } from '../src/core/search';
import type { Pose } from '../src/core/types';

const CFG = { startRadius: 25, spacing: 45 };
const L = 40;

describe('spiralRadius', () => {
  it('holds startRadius for one full tight loop, then grows monotonically', () => {
    const loop = 2 * Math.PI * CFG.startRadius;
    expect(spiralRadius(0, CFG)).toBe(25);
    expect(spiralRadius(loop * 0.99, CFG)).toBe(25);
    let prev = 25;
    for (const d of [loop + 10, loop + 100, loop + 1000, loop + 10000]) {
      const r = spiralRadius(d, CFG);
      expect(r).toBeGreaterThan(prev);
      prev = r;
    }
  });

  it('puts successive loops `spacing` px apart (Archimedean)', () => {
    // Drive the spiral and measure the radius gained per full turn.
    let pose: Pose = { x: 0, y: 0, theta: 0 };
    let dist = 0;
    let heading = 0;
    const dt = 1 / 480;
    const speed = 200;
    const turnRadii: number[] = [];
    let nextTurn = 2 * Math.PI;
    while (turnRadii.length < 6) {
      const r = spiralRadius(dist, CFG);
      const { vL, vR } = arcWheelSpeeds(speed, r, 1, L, Infinity);
      heading += angularVelocity(vL, vR, L) * dt;
      pose = stepDiffDrive(pose, vL, vR, L, dt);
      dist += ((vL + vR) / 2) * dt;
      if (heading >= nextTurn) {
        turnRadii.push(r);
        nextTurn += 2 * Math.PI;
      }
    }
    for (let i = 1; i < turnRadii.length; i++) {
      expect(turnRadii[i]! - turnRadii[i - 1]!).toBeCloseTo(CFG.spacing, 0);
    }
  });

  it('treats negative distance as zero', () => {
    expect(spiralRadius(-50, CFG)).toBe(25);
  });
});

describe('arcWheelSpeeds', () => {
  const curvature = (vL: number, vR: number) => angularVelocity(vL, vR, L) / ((vL + vR) / 2);

  it('drives a circle of the requested radius on the requested side', () => {
    const right = arcWheelSpeeds(100, 80, 1, L, Infinity);
    expect((right.vL + right.vR) / 2).toBeCloseTo(100);
    expect(curvature(right.vL, right.vR)).toBeCloseTo(1 / 80); // ω > 0 = right turn (y-down)
    const left = arcWheelSpeeds(100, 80, -1, L, Infinity);
    expect(curvature(left.vL, left.vR)).toBeCloseTo(-1 / 80);
  });

  it('reverses the inner wheel for radii below half the wheelbase', () => {
    const { vL, vR } = arcWheelSpeeds(100, 10, 1, L, Infinity);
    expect(vR).toBeLessThan(0);
    expect(vL).toBeGreaterThan(0);
  });

  it('scales both wheels together at the speed limit, keeping the radius', () => {
    const { vL, vR } = arcWheelSpeeds(400, 25, 1, L, 450);
    expect(Math.max(Math.abs(vL), Math.abs(vR))).toBeCloseTo(450);
    expect(curvature(vL, vR)).toBeCloseTo(1 / 25);
  });

  it('stands still at zero speed', () => {
    const { vL, vR } = arcWheelSpeeds(0, 25, 1, L, 450);
    expect(vL).toBeCloseTo(0);
    expect(vR).toBeCloseTo(0);
  });
});
