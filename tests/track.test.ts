import { describe, expect, it } from 'vitest';
import {
  binarize,
  boxBlur3,
  chooseTrackScale,
  estimateLineWidth,
  maskFromRgba,
  otsuThreshold,
  rgbaToGray,
} from '../src/core/track';
import type { Mask } from '../src/core/types';

function rgbaFromGray(gray: number[], alpha = 255): Uint8ClampedArray {
  const out = new Uint8ClampedArray(gray.length * 4);
  gray.forEach((g, i) => {
    out.set([g, g, g, alpha], i * 4);
  });
  return out;
}

describe('rgbaToGray', () => {
  it('uses BT.601 luma', () => {
    const px = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255]);
    expect(Array.from(rgbaToGray(px, 3, 1))).toEqual([76, 150, 29]);
  });

  it('composites transparent pixels over white', () => {
    const px = new Uint8ClampedArray([0, 0, 0, 0, 0, 0, 0, 128, 0, 0, 0, 255]);
    const g = rgbaToGray(px, 3, 1);
    expect(g[0]).toBe(255); // fully transparent black = paper
    expect(g[1]).toBeGreaterThan(120);
    expect(g[1]).toBeLessThan(135);
    expect(g[2]).toBe(0);
  });
});

describe('boxBlur3', () => {
  it('averages a 3×3 neighbourhood and clamps at the edges', () => {
    const g = new Uint8Array([0, 0, 0, 0, 90, 0, 0, 0, 0]);
    const b = boxBlur3(g, 3, 3);
    expect(b[4]).toBe(10); // 90 / 9
    expect(b[0]).toBe(Math.round(90 / 4)); // corner sees 4 pixels
  });
});

describe('otsuThreshold', () => {
  it('splits a bimodal histogram between the two modes', () => {
    const gray = new Uint8Array(1000);
    for (let i = 0; i < 1000; i++) gray[i] = i < 200 ? 30 + (i % 10) : 200 + (i % 20);
    const t = otsuThreshold(gray);
    expect(t).toBeGreaterThanOrEqual(39);
    expect(t).toBeLessThan(200);
  });

  it('handles uneven lighting where a fixed 128 would fail', () => {
    // A "photo": paper at ~90, line at ~40. A fixed threshold of 128 would mark everything as line.
    const gray = new Uint8Array(500);
    for (let i = 0; i < 500; i++) gray[i] = i % 5 === 0 ? 35 + (i % 7) : 85 + (i % 11);
    const mask = binarize(gray, 500, 1, otsuThreshold(gray));
    const lineCount = mask.data.reduce((a, b) => a + b, 0);
    expect(lineCount).toBe(100);
  });

  it('returns -1 for a flat image (nothing is line)', () => {
    const flat = new Uint8Array(100).fill(255);
    expect(otsuThreshold(flat)).toBe(-1);
    const mask = binarize(flat, 10, 10, -1);
    expect(mask.data.every((v) => v === 0)).toBe(true);
  });
});

describe('estimateLineWidth', () => {
  function maskOf(w: number, h: number, inside: (x: number, y: number) => boolean): Mask {
    const data = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x] = inside(x, y) ? 1 : 0;
    return { width: w, height: h, data };
  }

  it('measures vertical and horizontal strokes exactly', () => {
    expect(estimateLineWidth(maskOf(60, 60, (x) => x >= 20 && x < 26))).toBe(6);
    expect(estimateLineWidth(maskOf(60, 60, (_x, y) => y >= 10 && y < 24))).toBe(14);
  });

  it('measures a diagonal stroke by its perpendicular width (within ~10%)', () => {
    // |x − y| ≤ 5 → perpendicular width 11 / √2 ≈ 7.8 px
    const w = estimateLineWidth(maskOf(120, 120, (x, y) => Math.abs(x - y) <= 5));
    expect(w).toBeGreaterThanOrEqual(7);
    expect(w).toBeLessThanOrEqual(9);
  });

  it('measures a curved ring', () => {
    const w = estimateLineWidth(maskOf(200, 200, (x, y) => {
      const r = Math.hypot(x - 100, y - 100);
      return r >= 60 && r < 70;
    }));
    expect(w).toBeGreaterThanOrEqual(9);
    expect(w).toBeLessThanOrEqual(11);
  });

  it('returns 0 for an empty mask', () => {
    expect(estimateLineWidth(maskOf(10, 10, () => false))).toBe(0);
  });
});

describe('chooseTrackScale', () => {
  it('scales so the line ends up at the target width', () => {
    // 4000×3000 photo with a 40 px line → 0.35 → 1400×1050, line 14 px
    expect(chooseTrackScale(4000, 3000, 40)).toBeCloseTo(14 / 40);
    // Small drawing with a 7 px line is enlarged 2×
    expect(chooseTrackScale(800, 600, 7)).toBeCloseTo(2);
  });

  it('keeps the longest side within bounds', () => {
    // A hair-thin line in a big image would need 14× → capped at 4000 px
    expect(chooseTrackScale(2000, 1000, 1) * 2000).toBeCloseTo(4000);
    // A huge line in a small image would shrink to nothing → at least 600 px
    expect(chooseTrackScale(800, 800, 200) * 800).toBeCloseTo(600);
  });

  it('falls back to a fixed size when no line was measured', () => {
    expect(chooseTrackScale(1800, 1200, 0) * 1800).toBeCloseTo(900);
  });

  it('leaves the built-in tracks (900 px, 14 px line) unchanged', () => {
    expect(chooseTrackScale(900, 600, 14)).toBeCloseTo(1);
  });
});

describe('maskFromRgba', () => {
  it('marks dark pixels as line', () => {
    // 6×6 white image with a 2-px-wide black vertical stripe at x = 2..3
    const w = 6;
    const h = 6;
    const gray: number[] = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) gray.push(x === 2 || x === 3 ? 0 : 255);
    const { mask, threshold, lineFraction } = maskFromRgba(rgbaFromGray(gray), w, h);
    expect(threshold).toBeGreaterThan(0);
    for (let y = 0; y < h; y++) {
      expect(mask.data[y * w + 0]).toBe(0);
      expect(mask.data[y * w + 2]).toBe(1);
      expect(mask.data[y * w + 3]).toBe(1);
      expect(mask.data[y * w + 5]).toBe(0);
    }
    expect(lineFraction).toBeCloseTo(12 / 36);
  });
});
