import type { SearchConfig } from './types';

/**
 * Turn radius of the lost-line search after travelling `distance` px along it.
 *
 * Turning on a fixed circle never reaches a line that isn't on that circle.
 * The robot instead drives an Archimedean spiral: each loop lies `spacing` px
 * outside the previous one, so the swept area keeps growing without gaps and
 * any line is eventually crossed.
 *
 * For an Archimedean spiral dR/dθ = spacing / 2π, and dθ = ds / R, so
 * R dR = spacing / 2π · ds, which gives R(s) = √(R0² + spacing · s / π).
 * A track line is a long curve, not a point, so it cannot fit between loops:
 * the spacing can be much wider than the sensor row, which makes the search
 * much faster (time to reach distance d ≈ π·d² / (spacing · speed)).
 * Using arc length (not time) keeps the geometry right when the speed changes.
 */
export function spiralRadius(distance: number, cfg: SearchConfig): number {
  const r0 = Math.max(0, cfg.startRadius);
  // One full tight loop first: a robot that just overshot a curve finds the
  // line again within that loop. Only then does the spiral open up.
  const grow = Math.max(0, distance - 2 * Math.PI * r0);
  return Math.sqrt(r0 * r0 + (cfg.spacing * grow) / Math.PI);
}

export interface WheelSpeeds {
  vL: number;
  vR: number;
}

/**
 * Wheel speeds that drive forward at `speed` on a circle of `radius`,
 * turning toward `side` (+1 = robot's right, −1 = left).
 *
 * In the y-down frame ω = (vL − vR) / L, and a right turn means ω > 0, so
 * vL/vR = speed · (1 ± side · L / 2R). If a wheel would exceed `maxWheel`,
 * both are scaled down together, which keeps the turn radius exact.
 */
export function arcWheelSpeeds(
  speed: number,
  radius: number,
  side: number,
  wheelBase: number,
  maxWheel: number,
): WheelSpeeds {
  const k = radius > 0 ? (Math.sign(side) * wheelBase) / (2 * radius) : 0;
  let vL = speed * (1 + k);
  let vR = speed * (1 - k);
  const peak = Math.max(Math.abs(vL), Math.abs(vR));
  if (peak > maxWheel && peak > 0) {
    const s = maxWheel / peak;
    vL *= s;
    vR *= s;
  }
  return { vL, vR };
}
