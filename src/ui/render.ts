import { lateralOffsets } from '../core/sensors';
import type { Mask, Pose, RobotConfig } from '../core/types';

const ACCENT = '#ff7a45';

/** A translucent tint of the detected line, to check the threshold on photos. */
export function createMaskOverlay(mask: Mask): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = mask.width;
  canvas.height = mask.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const img = ctx.createImageData(mask.width, mask.height);
  for (let i = 0; i < mask.data.length; i++) {
    if (!mask.data[i]) continue;
    const o = i * 4;
    img.data[o] = 30;
    img.data[o + 1] = 200;
    img.data[o + 2] = 255;
    img.data[o + 3] = 170;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

/** A replayed robot from an evolution generation. */
export interface Ghost {
  pose: Pose;
  /** 0..1, fades out after a robot is eliminated. */
  alpha: number;
  /** The best-scoring robot of the generation. */
  best: boolean;
  /** Eliminated (lost too long). */
  out: boolean;
}

export interface Scene {
  background: HTMLCanvasElement;
  overlay: HTMLCanvasElement | null;
  /** Flat [x0, y0, x1, y1, …] list of past axle positions. */
  trail: readonly number[];
  robot: RobotConfig;
  /** Current robot pose, or null if not placed yet. */
  pose: Pose | null;
  readings: readonly number[];
  lost: boolean;
  /** While dragging out a new placement: the pose being aimed. */
  placing: Pose | null;
  /** Evolution replay: when non-empty, ghosts are drawn instead of the robot. */
  ghosts?: readonly Ghost[];
}

export function drawScene(ctx: CanvasRenderingContext2D, scene: Scene): void {
  const { background } = scene;
  ctx.clearRect(0, 0, background.width, background.height);
  ctx.drawImage(background, 0, 0);
  if (scene.overlay) ctx.drawImage(scene.overlay, 0, 0);

  if (scene.ghosts && scene.ghosts.length) {
    // Best one last, so it is on top.
    for (const g of scene.ghosts) if (!g.best) drawGhost(ctx, g, scene.robot);
    for (const g of scene.ghosts) if (g.best) drawGhost(ctx, g, scene.robot);
    return;
  }

  drawTrail(ctx, scene.trail);

  if (scene.placing) {
    if (scene.pose) drawRobot(ctx, scene.pose, scene.robot, scene.readings, scene.lost, 0.25);
    drawRobot(ctx, scene.placing, scene.robot, null, false, 0.75);
    drawAimArrow(ctx, scene.placing);
  } else if (scene.pose) {
    drawRobot(ctx, scene.pose, scene.robot, scene.readings, scene.lost, 1);
  }
}

function drawTrail(ctx: CanvasRenderingContext2D, trail: readonly number[]): void {
  if (trail.length < 4) return;
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 122, 69, 0.55)';
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(trail[0]!, trail[1]!);
  for (let i = 2; i < trail.length; i += 2) ctx.lineTo(trail[i]!, trail[i + 1]!);
  ctx.stroke();
  ctx.restore();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Robot drawn in its local frame: +x forward, +y to the robot's right. */
function drawRobot(
  ctx: CanvasRenderingContext2D,
  pose: Pose,
  robot: RobotConfig,
  readings: readonly number[] | null,
  lost: boolean,
  alpha: number,
): void {
  const half = robot.wheelBase / 2;
  const s = robot.sensors;
  const span = ((s.count - 1) / 2) * s.spacing + s.radius + 3;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(pose.x, pose.y);
  ctx.rotate(pose.theta);

  // Chassis: a plate from behind the axle up to the sensor board.
  ctx.fillStyle = 'rgba(32, 38, 48, 0.88)';
  ctx.strokeStyle = lost ? '#ef5b5b' : '#596173';
  ctx.lineWidth = 1.5;
  roundRect(ctx, -20, -(half - 4), s.offset + 14, 2 * (half - 4), 7);
  ctx.fill();
  ctx.stroke();

  // Sensor board.
  ctx.fillStyle = 'rgba(20, 80, 60, 0.9)';
  roundRect(ctx, s.offset - 5, -span, 10, 2 * span, 3);
  ctx.fill();

  // Wheels.
  ctx.fillStyle = '#0b0d10';
  for (const side of [-1, 1]) {
    roundRect(ctx, -10, side * half - 3.5, 20, 7, 2.5);
    ctx.fill();
  }

  // Rear caster.
  ctx.fillStyle = '#8b93a3';
  ctx.beginPath();
  ctx.arc(-15, 0, 3, 0, Math.PI * 2);
  ctx.fill();

  // Heading marker.
  ctx.fillStyle = ACCENT;
  ctx.beginPath();
  ctx.moveTo(10, 0);
  ctx.lineTo(0, -6);
  ctx.lineTo(0, 6);
  ctx.closePath();
  ctx.fill();

  // Sensors: grey when they see paper, glowing orange when they see line.
  const offsets = lateralOffsets(s);
  offsets.forEach((l, i) => {
    const r = readings ? (readings[i] ?? 0) : 0;
    ctx.beginPath();
    ctx.arc(s.offset, l, s.radius + 0.5, 0, Math.PI * 2);
    ctx.fillStyle = mix('#3a4150', ACCENT, r);
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(255,255,255,0.55)';
    ctx.stroke();
  });

  ctx.restore();
}

/** See-through outline robot: chassis, wheels and sensor bar only. */
function drawGhost(ctx: CanvasRenderingContext2D, g: Ghost, robot: RobotConfig): void {
  if (g.alpha <= 0) return;
  const half = robot.wheelBase / 2;
  const s = robot.sensors;
  const span = ((s.count - 1) / 2) * s.spacing + s.radius;
  const color = g.out ? '#ef5b5b' : g.best ? ACCENT : '#5b8def';
  ctx.save();
  ctx.globalAlpha = g.alpha * (g.best ? 0.95 : 0.4);
  ctx.translate(g.pose.x, g.pose.y);
  ctx.rotate(g.pose.theta);
  ctx.fillStyle = color;
  roundRect(ctx, -20, -(half - 4), s.offset + 14, 2 * (half - 4), 7);
  ctx.globalAlpha *= 0.55;
  ctx.fill();
  ctx.globalAlpha /= 0.55;
  ctx.strokeStyle = color;
  ctx.lineWidth = g.best ? 2 : 1.25;
  ctx.stroke();
  ctx.fillStyle = '#0b0d10';
  for (const side of [-1, 1]) {
    roundRect(ctx, -10, side * half - 3, 20, 6, 2.5);
    ctx.fill();
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(s.offset, -span);
  ctx.lineTo(s.offset, span);
  ctx.stroke();
  ctx.restore();
}

function drawAimArrow(ctx: CanvasRenderingContext2D, pose: Pose): void {
  const len = 70;
  const ex = pose.x + Math.cos(pose.theta) * len;
  const ey = pose.y + Math.sin(pose.theta) * len;
  ctx.save();
  ctx.strokeStyle = ACCENT;
  ctx.fillStyle = ACCENT;
  ctx.lineWidth = 2.5;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(pose.x, pose.y);
  ctx.lineTo(ex, ey);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.translate(ex, ey);
  ctx.rotate(pose.theta);
  ctx.beginPath();
  ctx.moveTo(4, 0);
  ctx.lineTo(-9, -7);
  ctx.lineTo(-9, 7);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Linear blend between two #rrggbb colours, t ∈ [0, 1]. */
export function mix(a: string, b: string, t: number): string {
  const k = Math.max(0, Math.min(1, t));
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  const c = ca.map((v, i) => Math.round(v + (cb[i]! - v) * k));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}
