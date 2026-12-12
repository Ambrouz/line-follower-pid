import type { Mask } from './types';

/**
 * Convert RGBA pixels to 8-bit luma (BT.601), compositing over a white
 * background first so transparent regions count as paper, not line.
 */
export function rgbaToGray(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): Uint8Array {
  const n = width * height;
  if (rgba.length < n * 4) {
    throw new RangeError(`rgbaToGray: expected ${n * 4} bytes, got ${rgba.length}`);
  }
  const gray = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    const a = rgba[o + 3]! / 255;
    const r = rgba[o]! * a + 255 * (1 - a);
    const g = rgba[o + 1]! * a + 255 * (1 - a);
    const b = rgba[o + 2]! * a + 255 * (1 - a);
    gray[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
  }
  return gray;
}

/** 3×3 box blur with clamped edges. Cheap noise suppression for photos. */
export function boxBlur3(gray: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(gray.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let count = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          sum += gray[yy * width + xx]!;
          count++;
        }
      }
      out[y * width + x] = Math.round(sum / count);
    }
  }
  return out;
}

/**
 * Otsu's method: the threshold t that maximises the between-class variance of
 * {v ≤ t} and {v > t}. Returns -1 when the image has a single grey level
 * (there is no meaningful split, so nothing should count as line).
 */
export function otsuThreshold(gray: Uint8Array): number {
  const hist = new Float64Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]!]!++;

  const total = gray.length;
  let sumAll = 0;
  for (let v = 0; v < 256; v++) sumAll += v * hist[v]!;

  let wDark = 0;
  let sumDark = 0;
  let best = -1;
  let bestVar = 0;
  for (let t = 0; t < 256; t++) {
    wDark += hist[t]!;
    if (wDark === 0) continue;
    const wLight = total - wDark;
    if (wLight === 0) break;
    sumDark += t * hist[t]!;
    const meanDark = sumDark / wDark;
    const meanLight = (sumAll - sumDark) / wLight;
    const between = wDark * wLight * (meanDark - meanLight) ** 2;
    if (between > bestVar) {
      bestVar = between;
      best = t;
    }
  }
  return best;
}

/** Pixels with grey value ≤ threshold become line (1). */
export function binarize(gray: Uint8Array, width: number, height: number, threshold: number): Mask {
  const data = new Uint8Array(width * height);
  for (let i = 0; i < data.length; i++) data[i] = gray[i]! <= threshold ? 1 : 0;
  return { width, height, data };
}

/**
 * Run length through every line pixel along one direction (dx, dy), in pixels
 * counted along that direction. Two passes: run lengths ending at each pixel
 * scanning forward, then the maximum filled back over each run.
 */
function directionalRuns(mask: Mask, dx: number, dy: number): Uint16Array {
  const { width: w, height: h, data } = mask;
  const runs = new Uint16Array(w * h);
  // Visit pixels so that (x - dx, y - dy) is always visited before (x, y).
  const ys = dy >= 0 ? { from: 0, to: h, step: 1 } : { from: h - 1, to: -1, step: -1 };
  for (let y = ys.from; y !== ys.to; y += ys.step) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!data[i]) continue;
      const px = x - dx;
      const py = y - dy;
      const prev = px >= 0 && py >= 0 && px < w && py < h ? runs[py * w + px]! : 0;
      runs[i] = Math.min(65535, prev + 1);
    }
  }
  // Backward: propagate each run's final (maximum) count over the whole run.
  for (let y = ys.to - ys.step; y !== ys.from - ys.step; y -= ys.step) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (!data[i]) continue;
      const nx = x + dx;
      const ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < w && ny < h && data[ny * w + nx]) runs[i] = runs[ny * w + nx]!;
    }
  }
  return runs;
}

/**
 * Estimate the stroke width of the line in px. For each line pixel take the
 * shortest run through it among 4 directions (horizontal, vertical, both
 * diagonals, the diagonals scaled by √2). The shortest run is roughly
 * perpendicular to the stroke, so it approximates the local width within ~8%
 * at any angle. The median over all line pixels ignores junctions and ends.
 * Returns 0 if there is no line.
 */
export function estimateLineWidth(mask: Mask): number {
  const dirs: [number, number, number][] = [
    [1, 0, 1],
    [0, 1, 1],
    [1, 1, Math.SQRT2],
    [1, -1, Math.SQRT2],
  ];
  const runs = dirs.map(([dx, dy]) => directionalRuns(mask, dx, dy));
  const hist = new Uint32Array(1024);
  let count = 0;
  for (let i = 0; i < mask.data.length; i++) {
    if (!mask.data[i]) continue;
    let min = Infinity;
    for (let d = 0; d < dirs.length; d++) min = Math.min(min, runs[d]![i]! * dirs[d]![2]);
    hist[Math.min(1023, Math.round(min))]!++;
    count++;
  }
  if (count === 0) return 0;
  let seen = 0;
  for (let v = 0; v < hist.length; v++) {
    seen += hist[v]!;
    if (seen * 2 >= count) return v;
  }
  return hist.length - 1;
}

export interface ScaleOptions {
  /** Line width (px) the robot's sensor row is designed for. */
  targetLineWidth: number;
  /** Bounds on the longest side of the resulting track (px). */
  minSide: number;
  maxSide: number;
  /** Longest side used when no line width could be measured. */
  fallbackSide: number;
}

export const DEFAULT_SCALE_OPTIONS: ScaleOptions = {
  targetLineWidth: 14,
  minSide: 600,
  maxSide: 4000,
  fallbackSide: 900,
};

/**
 * Scale factor for an image whose line is `lineWidth` px wide (in source px),
 * chosen so the line becomes `targetLineWidth` px. The robot is then the same
 * size relative to the line on every track: a photo with a thin line in a
 * large image keeps its detail instead of being squashed until nearby parts of
 * the line merge under the sensors. The longest side is kept within bounds.
 */
export function chooseTrackScale(
  width: number,
  height: number,
  lineWidth: number,
  opts: ScaleOptions = DEFAULT_SCALE_OPTIONS,
): number {
  const longest = Math.max(width, height);
  if (!(longest > 0)) return 1;
  const ideal = lineWidth > 0 ? opts.targetLineWidth / lineWidth : opts.fallbackSide / longest;
  const lo = opts.minSide / longest;
  const hi = opts.maxSide / longest;
  return Math.min(hi, Math.max(lo, ideal));
}

export interface TrackAnalysis {
  mask: Mask;
  threshold: number;
  /** Fraction of pixels classified as line. */
  lineFraction: number;
}

/** Full pipeline: RGBA → grey → blur → Otsu → binary mask (dark = line). */
export function maskFromRgba(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): TrackAnalysis {
  const gray = boxBlur3(rgbaToGray(rgba, width, height), width, height);
  const threshold = otsuThreshold(gray);
  const mask = binarize(gray, width, height, threshold);
  let count = 0;
  for (let i = 0; i < mask.data.length; i++) count += mask.data[i]!;
  return { mask, threshold, lineFraction: mask.data.length ? count / mask.data.length : 0 };
}
