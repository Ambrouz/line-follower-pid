import { motorResponse, stepDiffDrive } from './kinematics';
import { createPid, pidStep, type PidLimits, type PidState, type PidTerms } from './pid';
import { arcWheelSpeeds, spiralRadius } from './search';
import { lineError, normalizedPositions, readSensors } from './sensors';
import type { Gains, Mask, Pose, RobotConfig } from './types';

export interface SimParams {
  robot: RobotConfig;
  gains: Gains;
  /** Forward speed when the line is centred (px/s). */
  baseSpeed: number;
}

export interface SimState {
  pose: Pose;
  pid: PidState;
  /** Last error measured while the line was visible (drives lost-line recovery). */
  lastSeenError: number;
  /** Error used on the latest step (pinned to ±1 when lost). */
  error: number;
  lost: boolean;
  /** Arc length (px) driven since the line was lost; 0 while it is visible. */
  searchDistance: number;
  /** Current spiral turn radius (px) while searching, else 0. */
  searchRadius: number;
  readings: number[];
  terms: PidTerms;
  /** Actual wheel speeds (px/s), lagging the commands by the motor response. */
  vL: number;
  vR: number;
  time: number;
}

export const DEFAULT_ROBOT: RobotConfig = {
  wheelBase: 40,
  maxWheelSpeed: 450,
  motorTau: 0.2,
  sensors: {
    count: 7,
    spacing: 9,
    offset: 38,
    radius: 3,
    lostThreshold: 0.25,
  },
  search: { startRadius: 25, spacing: 100 },
};

export const DEFAULT_GAINS: Gains = { kp: 2, ki: 0, kd: 0.15 };
export const DEFAULT_BASE_SPEED = 200;

/**
 * The PID output u is a steering fraction: the wheels run at base·(1 + u) and
 * base·(1 − u). Scaling by the base speed keeps the path curvature for a given
 * error the same at any speed. |u| ≤ 2 lets the inner wheel reverse at most as
 * fast as the base speed.
 */
export const STEER_LIMITS: PidLimits = { integralLimit: 1.5, outputLimit: 2, derivativeTau: 0.02 };

export function createSimState(pose: Pose, robot: RobotConfig = DEFAULT_ROBOT): SimState {
  return {
    pose: { ...pose },
    pid: createPid(),
    lastSeenError: 0,
    error: 0,
    lost: false,
    searchDistance: 0,
    searchRadius: 0,
    readings: new Array<number>(robot.sensors.count).fill(0),
    terms: { p: 0, i: 0, d: 0 },
    vL: 0,
    vR: 0,
    time: 0,
  };
}

function clamp(v: number, limit: number): number {
  return Math.max(-limit, Math.min(limit, v));
}

/**
 * One control + physics tick: read the sensors at the current pose, estimate
 * the line error, compute wheel commands, let the motors respond and
 * integrate the kinematics over dt. Pure: returns a new state.
 *
 * Line visible → PID steering. Line lost → spiral search toward the side the
 * line was last seen on (see search.ts). The PID is reset while searching, so
 * it restarts cleanly (no wound-up integral, no derivative kick) on reacquiring.
 */
export function simStep(state: SimState, mask: Mask, params: SimParams, dt: number): SimState {
  const { robot, gains, baseSpeed } = params;
  const readings = readSensors(mask, state.pose, robot.sensors);
  const est = lineError(
    readings,
    normalizedPositions(robot.sensors),
    state.lastSeenError,
    robot.sensors.lostThreshold,
  );

  let cmdL: number;
  let cmdR: number;
  let pid: PidState;
  let terms: PidTerms;
  let searchDistance = 0;
  let searchRadius = 0;

  if (est.lost) {
    searchDistance = state.lost ? state.searchDistance : 0;
    searchRadius = spiralRadius(searchDistance, robot.search);
    const side = state.lastSeenError < 0 ? -1 : 1;
    ({ vL: cmdL, vR: cmdR } = arcWheelSpeeds(baseSpeed, searchRadius, side, robot.wheelBase, robot.maxWheelSpeed));
    pid = createPid();
    terms = { p: 0, i: 0, d: 0 };
  } else {
    const step = pidStep(state.pid, est.error, dt, gains, STEER_LIMITS);
    const u = step.output;
    // Positive error = line to the robot's right → turn right → left wheel faster.
    cmdL = clamp(baseSpeed * (1 + u), robot.maxWheelSpeed);
    cmdR = clamp(baseSpeed * (1 - u), robot.maxWheelSpeed);
    pid = step.state;
    terms = step.terms;
  }

  const vL = motorResponse(state.vL, cmdL, robot.motorTau, dt);
  const vR = motorResponse(state.vR, cmdR, robot.motorTau, dt);
  const pose = stepDiffDrive(state.pose, vL, vR, robot.wheelBase, dt);
  if (est.lost) searchDistance += Math.abs((vL + vR) / 2) * dt;

  return {
    pose,
    pid,
    lastSeenError: est.lost ? state.lastSeenError : est.error,
    error: est.error,
    lost: est.lost,
    searchDistance,
    searchRadius,
    readings,
    terms,
    vL,
    vR,
    time: state.time + dt,
  };
}
