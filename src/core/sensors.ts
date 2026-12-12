import type { Mask, Pose, SensorConfig } from './types';

export interface Point {
  x: number;
  y: number;
}

/**
 * Lateral offset of each sensor from the array centre, in px, ordered from
 * the robot's left (index 0) to its right. Positive = robot's right.
 */
export function lateralOffsets(cfg: SensorConfig): number[] {
  const c = (cfg.count - 1) / 2;
  return Array.from({ length: cfg.count }, (_, i) => (i - c) * cfg.spacing);
}

/** Sensor offsets normalised so the outermost sensors sit at ±1. */
export function normalizedPositions(cfg: SensorConfig): number[] {
  const c = (cfg.count - 1) / 2;
  if (c === 0) return [0];
  return Array.from({ length: cfg.count }, (_, i) => (i - c) / c);
}

/**
 * World positions of the sensors. The robot's right in the y-down frame is
 * (−sin θ, cos θ), forward is (cos θ, sin θ).
 */
export function sensorPositions(pose: Pose, cfg: SensorConfig): Point[] {
  const fx = Math.cos(pose.theta);
  const fy = Math.sin(pose.theta);
  const rx = -fy;
  const ry = fx;
  const cx = pose.x + fx * cfg.offset;
  const cy = pose.y + fy * cfg.offset;
  return lateralOffsets(cfg).map((l) => ({ x: cx + rx * l, y: cy + ry * l }));
}

/** Mask value at integer pixel (0 outside the image). */
function maskAt(mask: Mask, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= mask.width || y >= mask.height) return 0;
  return mask.data[y * mask.width + x]!;
}

/**
 * Bilinear sample of the mask at a continuous position. Pixel (i, j) is
 * centred at (i + 0.5, j + 0.5). Bilinear makes readings vary smoothly with
 * the pose, which keeps the derivative term from seeing pixel-sized jumps.
 */
export function sampleMask(mask: Mask, x: number, y: number): number {
  const fx = x - 0.5;
  const fy = y - 0.5;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = fx - x0;
  const ty = fy - y0;
  const a = maskAt(mask, x0, y0);
  const b = maskAt(mask, x0 + 1, y0);
  const c = maskAt(mask, x0, y0 + 1);
  const d = maskAt(mask, x0 + 1, y0 + 1);
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
}

const discCache = new Map<number, Point[]>();

/** Sample offsets on a 1 px grid inside a disc of the given radius. */
export function discOffsets(radius: number): Point[] {
  const cached = discCache.get(radius);
  if (cached) return cached;
  const pts: Point[] = [];
  const r = Math.max(0, radius);
  const n = Math.floor(r);
  for (let dy = -n; dy <= n; dy++) {
    for (let dx = -n; dx <= n; dx++) {
      if (dx * dx + dy * dy <= r * r) pts.push({ x: dx, y: dy });
    }
  }
  if (pts.length === 0) pts.push({ x: 0, y: 0 });
  discCache.set(radius, pts);
  return pts;
}

/** Analog reading of each sensor: the fraction of its disc covered by line, 0..1. */
export function readSensors(mask: Mask, pose: Pose, cfg: SensorConfig): number[] {
  const disc = discOffsets(cfg.radius);
  return sensorPositions(pose, cfg).map((p) => {
    let sum = 0;
    for (const o of disc) sum += sampleMask(mask, p.x + o.x, p.y + o.y);
    return sum / disc.length;
  });
}

export interface LineEstimate {
  /** Line position relative to the array centre, −1 (far left) … +1 (far right). */
  error: number;
  /** True when no sensor sees enough line. */
  lost: boolean;
}

/**
 * Weighted centroid of the readings, relative to the array centre.
 *
 * When the summed reading is below `lostThreshold` the line is considered
 * lost, and the error is pinned to the outermost value on the side where the
 * line was last seen (sign of `lastError`). The robot then keeps turning
 * that way until it finds the line again.
 */
export function lineError(
  readings: readonly number[],
  positions: readonly number[],
  lastError: number,
  lostThreshold: number,
): LineEstimate {
  let sum = 0;
  let weighted = 0;
  for (let i = 0; i < readings.length; i++) {
    const r = readings[i]!;
    sum += r;
    weighted += r * positions[i]!;
  }
  if (sum < lostThreshold || sum === 0) {
    return { error: lastError < 0 ? -1 : 1, lost: true };
  }
  return { error: weighted / sum, lost: false };
}
