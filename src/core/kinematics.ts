import type { Pose } from './types';

/** Below this angular speed (rad/s) the motion is integrated as a straight line. */
const OMEGA_EPS = 1e-9;

/** Wrap an angle to (-π, π]. */
export function wrapAngle(a: number): number {
  const twoPi = 2 * Math.PI;
  let r = a % twoPi;
  if (r <= -Math.PI) r += twoPi;
  else if (r > Math.PI) r -= twoPi;
  return r;
}

/**
 * Angular velocity of a differential-drive body in the y-down world frame.
 * A faster right wheel turns the robot left, which in y-down coordinates means
 * θ decreases, so ω = (vL − vR) / L.
 */
export function angularVelocity(vL: number, vR: number, wheelBase: number): number {
  return (vL - vR) / wheelBase;
}

/**
 * First-order motor response: the wheel speed moves toward the commanded
 * speed with time constant `tau`. Exact for a command held constant over dt,
 * so it is stable for any dt. tau ≤ 0 means an ideal motor (instant).
 */
export function motorResponse(current: number, command: number, tau: number, dt: number): number {
  if (tau <= 0) return command;
  return command + (current - command) * Math.exp(-dt / tau);
}

/**
 * Advance a differential-drive pose by `dt` seconds with constant wheel speeds.
 *
 * Uses exact arc integration: with constant wheel speeds the body moves along a
 * circular arc (or a straight line when both wheels match), so the result does
 * not depend on how `dt` is subdivided.
 */
export function stepDiffDrive(
  pose: Pose,
  vL: number,
  vR: number,
  wheelBase: number,
  dt: number,
): Pose {
  const v = (vL + vR) / 2;
  const omega = angularVelocity(vL, vR, wheelBase);
  const { x, y, theta } = pose;

  if (Math.abs(omega) < OMEGA_EPS) {
    return {
      x: x + v * Math.cos(theta) * dt,
      y: y + v * Math.sin(theta) * dt,
      theta,
    };
  }

  const theta2 = theta + omega * dt;
  const r = v / omega;
  return {
    x: x + r * (Math.sin(theta2) - Math.sin(theta)),
    y: y - r * (Math.cos(theta2) - Math.cos(theta)),
    theta: wrapAngle(theta2),
  };
}
