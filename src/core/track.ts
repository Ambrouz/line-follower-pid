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
