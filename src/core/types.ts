/**
 * Shared types for the pure simulation core.
 *
 * Coordinate convention: world units are track-image pixels, x to the right,
 * y DOWN (screen convention). A heading `theta` of 0 points along +x and the
 * robot's forward vector is (cos θ, sin θ). Because y points down, increasing
 * θ rotates clockwise on screen, so a left turn (as seen by the robot) means θ
 * decreases.
 */

export interface Pose {
  x: number;
  y: number;
  theta: number;
}

/** Binary track mask: data[y * width + x] === 1 where the line is. */
export interface Mask {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface SensorConfig {
  /** Number of sensors in the row. */
  count: number;
  /** Centre-to-centre spacing between neighbouring sensors (px). */
  spacing: number;
  /** Distance of the sensor row ahead of the wheel axle (px). */
  offset: number;
  /** Radius of the disc each sensor averages over (px). */
  radius: number;
  /** If the summed readings fall below this, the line counts as lost. */
  lostThreshold: number;
}

export interface RobotConfig {
  /** Distance between the two wheels (px). */
  wheelBase: number;
  /** Absolute wheel speed limit (px/s). */
  maxWheelSpeed: number;
  /**
   * Motor time constant (s): wheel speeds approach their command with a
   * first-order lag. This lag is what makes high gains oscillate, as on a
   * real robot. 0 = wheels respond instantly.
   */
  motorTau: number;
  sensors: SensorConfig;
  search: SearchConfig;
}

/** Spiral search used while the line is lost (see search.ts). */
export interface SearchConfig {
  /** Turn radius (px) right after the line is lost: tight, to catch overshoots fast. */
  startRadius: number;
  /**
   * Distance (px) between successive loops of the spiral. A track line is a
   * long curve, so it can't hide between loops; wider spacing finds it sooner.
   */
  spacing: number;
}

export interface Gains {
  kp: number;
  ki: number;
  kd: number;
}
