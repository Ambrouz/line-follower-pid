import type { Gains } from './types';

export interface PidState {
  /** Accumulated ∫e dt (already clamped). */
  integral: number;
  /** Error from the previous step, or null right after a reset. */
  prevError: number | null;
  /** Low-pass filtered derivative of the error (1/s). */
  derivative: number;
}

export interface PidLimits {
  /** |integral| is clamped to this (anti-windup). */
  integralLimit: number;
  /** |output| is clamped to this. */
  outputLimit: number;
  /**
   * Time constant (s) of the first-order low-pass filter on the derivative.
   * 0 = unfiltered. A raw derivative of a sampled, slightly noisy error at a
   * high loop rate amplifies step-to-step jitter into chatter; filtering is
   * standard practice in real PID implementations.
   */
  derivativeTau?: number;
}

export interface PidTerms {
  p: number;
  i: number;
  d: number;
}

export interface PidResult {
  output: number;
  terms: PidTerms;
  state: PidState;
}

export const DEFAULT_LIMITS: PidLimits = {
  integralLimit: 2,
  outputLimit: Infinity,
  derivativeTau: 0,
};

export function createPid(): PidState {
  return { integral: 0, prevError: null, derivative: 0 };
}

function clamp(v: number, limit: number): number {
  return Math.max(-limit, Math.min(limit, v));
}

/**
 * One PID update. Pure: returns the new state instead of mutating.
 *
 * - The integral is clamped to ±integralLimit, so a long saturation (e.g. the
 *   robot off the line) cannot wind it up without bound.
 * - The derivative is 0 on the first step after a reset (no "derivative kick")
 *   and optionally low-pass filtered (derivativeTau).
 * - Gains are passed per call, so they can change live between steps.
 */
export function pidStep(
  state: PidState,
  error: number,
  dt: number,
  gains: Gains,
  limits: PidLimits = DEFAULT_LIMITS,
): PidResult {
  if (!(dt > 0)) {
    throw new RangeError(`pidStep: dt must be positive, got ${dt}`);
  }

  const integral = clamp(state.integral + error * dt, limits.integralLimit);
  const raw = state.prevError === null ? 0 : (error - state.prevError) / dt;
  const tau = limits.derivativeTau ?? 0;
  const alpha = tau > 0 ? dt / (tau + dt) : 1;
  const derivative = state.prevError === null ? 0 : state.derivative + alpha * (raw - state.derivative);

  const terms: PidTerms = {
    p: gains.kp * error,
    i: gains.ki * integral,
    d: gains.kd * derivative,
  };
  const output = clamp(terms.p + terms.i + terms.d, limits.outputLimit);

  return { output, terms, state: { integral, prevError: error, derivative } };
}
