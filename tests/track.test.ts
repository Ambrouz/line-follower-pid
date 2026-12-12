import { describe, expect, it } from 'vitest';
import { binarize, boxBlur3, maskFromRgba, otsuThreshold, rgbaToGray } from '../src/core/track';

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
