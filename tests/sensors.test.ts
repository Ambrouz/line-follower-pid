import { describe, expect, it } from 'vitest';
import {
  discOffsets,
  lineError,
  normalizedPositions,
  readSensors,
  sampleMask,
  sensorPositions,
} from '../src/core/sensors';
import type { Mask, Pose, SensorConfig } from '../src/core/types';

/** W×H fake image with a vertical stripe covering pixel columns [x0, x1). */
function stripeMask(w: number, h: number, x0: number, x1: number): Mask {
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = x0; x < x1; x++) data[y * w + x] = 1;
  return { width: w, height: h, data };
}

const CFG: SensorConfig = { count: 7, spacing: 4, offset: 10, radius: 1, lostThreshold: 0.25 };
// Facing up the screen (θ = −π/2): the robot's right is +x, so sensors spread along x.
const POSE: Pose = { x: 20, y: 30, theta: -Math.PI / 2 };
const POS = normalizedPositions(CFG);

function errorFor(mask: Mask, lastError = 0) {
  return lineError(readSensors(mask, POSE, CFG), POS, lastError, CFG.lostThreshold);
}

describe('sensor geometry', () => {
  it('places the row ahead of the axle, left to right', () => {
    const pts = sensorPositions(POSE, CFG);
    expect(pts).toHaveLength(7);
    pts.forEach((p, i) => {
      expect(p.y).toBeCloseTo(20); // 10 px ahead (up) of y = 30
      expect(p.x).toBeCloseTo(20 + (i - 3) * 4); // index 0 = robot's left
    });
  });

  it('puts the robot right at +y when facing +x (y-down frame)', () => {
    const pts = sensorPositions({ x: 0, y: 0, theta: 0 }, CFG);
    expect(pts[0]!.y).toBeLessThan(0);
    expect(pts[6]!.y).toBeGreaterThan(0);
  });

  it('normalises positions to ±1', () => {
    expect(POS[0]).toBe(-1);
    expect(POS[3]).toBe(0);
    expect(POS[6]).toBe(1);
  });

  it('builds a disc of sample offsets', () => {
    expect(discOffsets(1)).toHaveLength(5);
    expect(discOffsets(0)).toHaveLength(1);
  });
});

describe('sampleMask', () => {
  it('is 1 inside, 0 outside and interpolates at edges', () => {
    const m = stripeMask(10, 10, 4, 6);
    expect(sampleMask(m, 5, 5)).toBe(1);
    expect(sampleMask(m, 1.5, 5)).toBe(0);
    expect(sampleMask(m, 4, 5)).toBeCloseTo(0.5); // halfway between column 3 (0) and 4 (1)
    expect(sampleMask(m, -50, -50)).toBe(0); // off the image reads as no line
  });
});

describe('readSensors + lineError on a fake image', () => {
  it('gives ≈0 when the line is under the centre sensor', () => {
    const r = errorFor(stripeMask(40, 40, 19, 21));
    expect(r.lost).toBe(false);
    expect(r.error).toBeCloseTo(0);
  });

  it('is positive when the line is to the right, negative to the left', () => {
    const right = errorFor(stripeMask(40, 40, 27, 29)); // under sensor 5 (x = 28)
    expect(right.error).toBeCloseTo(2 / 3);
    const left = errorFor(stripeMask(40, 40, 11, 13)); // under sensor 1 (x = 12)
    expect(left.error).toBeCloseTo(-2 / 3);
  });

  it('interpolates between sensors (sub-spacing resolution)', () => {
    // Stripe centred at x = 26, midway between sensor 4 (x = 24) and sensor 5 (x = 28).
    const r = errorFor(stripeMask(40, 40, 24, 28));
    const readings = readSensors(stripeMask(40, 40, 24, 28), POSE, CFG);
    expect(readings[4]).toBeCloseTo(readings[5]!);
    expect(r.error).toBeCloseTo(0.5);
  });

  it('reads the extreme value at the outermost sensor', () => {
    const r = errorFor(stripeMask(40, 40, 31, 33)); // under sensor 6 (x = 32)
    expect(r.error).toBeCloseTo(1);
  });

  it('reports lost and remembers the last side when there is no line', () => {
    const blank = stripeMask(40, 40, 0, 0);
    expect(errorFor(blank, -0.4)).toEqual({ error: -1, lost: true });
    expect(errorFor(blank, 0.7)).toEqual({ error: 1, lost: true });
  });

  it('reads a full-width crossing as centred', () => {
    const full = stripeMask(40, 40, 0, 40);
    const r = errorFor(full);
    expect(r.lost).toBe(false);
    expect(r.error).toBeCloseTo(0);
  });
});
