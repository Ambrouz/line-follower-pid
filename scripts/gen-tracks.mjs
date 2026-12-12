// Generates the built-in track PNGs in public/tracks/ plus tracks.json.
// Dependency-free: rasterises a distance field along a parametric closed curve
// and encodes an 8-bit greyscale PNG with node:zlib.
//
//   node scripts/gen-tracks.mjs

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

export const WIDTH = 900;
export const HEIGHT = 600;
const LINE_WIDTH = 14;
const PAPER = 246;
const INK = 22;
const TAU = Math.PI * 2;

/** Closed curves, t ∈ [0, 1). `startT` is where the default robot pose sits. */
export const TRACKS = [
  {
    id: 'oval',
    name: 'Oval',
    startT: 0.12,
    curve: stadium(450, 300, 230, 165),
  },
  {
    id: 'figure8',
    name: 'Figure eight',
    startT: 0.0,
    // Lemniscate of Gerono: crosses itself at the centre at ~95°.
    curve: (t) => {
      const a = t * TAU;
      return { x: 450 + 360 * Math.cos(a), y: 300 + 210 * Math.sin(2 * a) };
    },
  },
  {
    id: 'tight',
    name: 'Tight curves',
    startT: 0.02,
    curve: closedSpline([
      [180, 520], [90, 430], [100, 280], [110, 120], [210, 80], [290, 150],
      [270, 260], [330, 330], [410, 270], [420, 130], [510, 80], [600, 140],
      [580, 260], [640, 320], [720, 220], [700, 110], [790, 70], [850, 160],
      [830, 330], [760, 430], [820, 510], [700, 545], [560, 500], [450, 400],
      [350, 500],
    ]),
  },
];

/**
 * Closed uniform cubic B-spline over the given control points, t ∈ [0, 1).
 * B-splines are C2-continuous, so curvature changes smoothly instead of
 * spiking at the control points (the curve passes near, not through, them).
 */
function closedSpline(points) {
  const n = points.length;
  const P = (i) => points[((i % n) + n) % n];
  return (t) => {
    const u = (((t % 1) + 1) % 1) * n;
    const i = Math.floor(u);
    const f = u - i;
    const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
    const b0 = (1 - f) ** 3 / 6;
    const b1 = (3 * f ** 3 - 6 * f ** 2 + 4) / 6;
    const b2 = (-3 * f ** 3 + 3 * f ** 2 + 3 * f + 1) / 6;
    const b3 = f ** 3 / 6;
    return {
      x: b0 * p0[0] + b1 * p1[0] + b2 * p2[0] + b3 * p3[0],
      y: b0 * p0[1] + b1 * p1[1] + b2 * p2[1] + b3 * p3[1],
    };
  };
}

/** Stadium: two straights of length 2·halfLen joined by semicircles of radius r. */
function stadium(cx, cy, halfLen, r) {
  const straight = 2 * halfLen;
  const arc = Math.PI * r;
  const total = 2 * straight + 2 * arc;
  return (t) => {
    let s = (((t % 1) + 1) % 1) * total;
    // bottom straight, left→right
    if (s < straight) return { x: cx - halfLen + s, y: cy + r };
    s -= straight;
    // right semicircle, bottom→top (counter-clockwise on screen)
    if (s < arc) {
      const a = Math.PI / 2 - s / r;
      return { x: cx + halfLen + r * Math.cos(a), y: cy + r * Math.sin(a) };
    }
    s -= arc;
    // top straight, right→left
    if (s < straight) return { x: cx + halfLen - s, y: cy - r };
    s -= straight;
    // left semicircle, top→bottom
    const a = -Math.PI / 2 - s / r;
    return { x: cx - halfLen + r * Math.cos(a), y: cy + r * Math.sin(a) };
  };
}

/** Densely sample a closed curve so neighbouring samples are ≤ maxStep px apart. */
export function samplePolyline(curve, maxStep = 0.5) {
  const pts = [];
  let n = 2000;
  for (;;) {
    pts.length = 0;
    let worst = 0;
    let prev = curve(0);
    pts.push(prev);
    for (let i = 1; i <= n; i++) {
      const p = curve(i / n);
      worst = Math.max(worst, Math.hypot(p.x - prev.x, p.y - prev.y));
      if (i < n) pts.push(p);
      prev = p;
    }
    if (worst <= maxStep) return pts;
    n = Math.ceil(n * (worst / maxStep) * 1.1);
  }
}

/** Minimum radius of curvature along the curve (px), from discrete samples. */
export function minRadius(curve, n = 20000) {
  let min = Infinity;
  for (let i = 0; i < n; i++) {
    const a = curve((i - 1) / n);
    const b = curve(i / n);
    const c = curve((i + 1) / n);
    const ab = Math.hypot(b.x - a.x, b.y - a.y);
    const bc = Math.hypot(c.x - b.x, c.y - b.y);
    const ca = Math.hypot(a.x - c.x, a.y - c.y);
    const cross = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
    if (cross < 1e-12) continue;
    min = Math.min(min, (ab * bc * ca) / (2 * cross));
  }
  return min;
}

/** Render the track as 8-bit grey: dark anti-aliased line on light paper. */
export function renderTrack(track, width = WIDTH, height = HEIGHT) {
  const dist = new Float32Array(width * height).fill(Infinity);
  const r = LINE_WIDTH / 2;
  const reach = Math.ceil(r + 1);
  for (const p of samplePolyline(track.curve)) {
    const x0 = Math.max(0, Math.floor(p.x - reach));
    const x1 = Math.min(width - 1, Math.ceil(p.x + reach));
    const y0 = Math.max(0, Math.floor(p.y - reach));
    const y1 = Math.min(height - 1, Math.ceil(p.y + reach));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const d = Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y);
        const i = y * width + x;
        if (d < dist[i]) dist[i] = d;
      }
    }
  }
  const gray = new Uint8Array(width * height);
  for (let i = 0; i < gray.length; i++) {
    // Coverage ramps over 1 px at the edge for anti-aliasing.
    const cover = Math.max(0, Math.min(1, r + 0.5 - dist[i]));
    gray[i] = Math.round(PAPER + (INK - PAPER) * cover);
  }
  return gray;
}

/** Default start pose: on the curve at startT, heading along the tangent. */
export function startPose(track) {
  const p = track.curve(track.startT);
  const q = track.curve(track.startT + 1e-4);
  return {
    x: Math.round(p.x * 10) / 10,
    y: Math.round(p.y * 10) / 10,
    theta: Math.round(Math.atan2(q.y - p.y, q.x - p.x) * 1e4) / 1e4,
  };
}

// --- PNG encoding -----------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** Encode 8-bit greyscale pixels as a PNG (colour type 0, filter 0 per row). */
export function encodeGrayPng(gray, width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // colour type: greyscale
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter method
  ihdr[12] = 0; // no interlace
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0;
    raw.set(gray.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// --- main ---------------------------------------------------------------------

function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const outDir = join(root, 'public', 'tracks');
  mkdirSync(outDir, { recursive: true });
  const manifest = [];
  for (const track of TRACKS) {
    const gray = renderTrack(track);
    const file = `${track.id}.png`;
    writeFileSync(join(outDir, file), encodeGrayPng(gray, WIDTH, HEIGHT));
    manifest.push({ id: track.id, name: track.name, file, start: startPose(track) });
    console.log(`${file}: min curve radius ${minRadius(track.curve).toFixed(1)} px`);
  }
  writeFileSync(join(outDir, 'tracks.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`wrote ${TRACKS.length} tracks to ${outDir}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
