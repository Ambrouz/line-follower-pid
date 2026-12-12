import './style.css';
import {
  DEFAULT_BASE_SPEED,
  DEFAULT_GAINS,
  DEFAULT_ROBOT,
  createSimState,
  simStep,
  type SimParams,
  type SimState,
} from './core/sim';
import { lineError, normalizedPositions, readSensors } from './core/sensors';
import type { Pose } from './core/types';
import { TuningControls, byId } from './ui/controls';
import { EvolvePanel } from './ui/evolvePanel';
import { ErrorGraph } from './ui/graph';
import { loadTrackFromFile, loadTrackFromUrl, type LoadedTrack } from './ui/loadImage';
import { createMaskOverlay, drawScene, mix } from './ui/render';

/** Physics + control tick (s). The controller runs every tick, like a 240 Hz MCU loop. */
const DT = 1 / 240;
/** Push a graph sample every N ticks (60 Hz). */
const GRAPH_EVERY = 4;
const GRAPH_SECONDS = 10;
/** Record a trail point every N ticks; keep at most MAX_TRAIL points. */
const TRAIL_EVERY = 6;
const MAX_TRAIL = 2500;
/** Drag this far (world px) before the drag sets the heading. */
const AIM_DEADZONE = 6;

interface TrackEntry {
  id: string;
  name: string;
  file: string;
  start: Pose;
}

const base = import.meta.env.BASE_URL;
const robot = DEFAULT_ROBOT;

// --- DOM ----------------------------------------------------------------------

const canvas = byId<HTMLCanvasElement>('track-canvas');
const ctx = canvas.getContext('2d');
if (!ctx) throw new Error('2D canvas not available');
const canvasArea = byId<HTMLDivElement>('canvas-area');
const overlayEl = byId<HTMLDivElement>('overlay');
const trackButtons = byId<HTMLDivElement>('track-buttons');
const uploadInput = byId<HTMLInputElement>('upload');
const showMaskInput = byId<HTMLInputElement>('show-mask');
const trackInfo = byId<HTMLParagraphElement>('track-info');
const pauseBtn = byId<HTMLButtonElement>('pause');
const resetBtn = byId<HTMLButtonElement>('reset');
const defaultsBtn = byId<HTMLButtonElement>('defaults');
const tError = byId<HTMLElement>('t-error');
const tTerms = byId<HTMLElement>('t-terms');
const tWheels = byId<HTMLElement>('t-wheels');
const tTime = byId<HTMLElement>('t-time');
const sensorBar = byId<HTMLDivElement>('sensor-bar');

const graph = new ErrorGraph(byId<HTMLCanvasElement>('graph-canvas'), GRAPH_SECONDS * 60, GRAPH_SECONDS);
const tuning = new TuningControls({ ...DEFAULT_GAINS, baseSpeed: DEFAULT_BASE_SPEED });

sensorBar.style.gridTemplateColumns = `repeat(${robot.sensors.count}, 1fr)`;
const sensorCells = Array.from({ length: robot.sensors.count }, () => {
  const cell = document.createElement('i');
  sensorBar.appendChild(cell);
  return cell;
});

// --- Evolution ----------------------------------------------------------------

const evolve = new EvolvePanel({
  course() {
    if (!track) return 'Load a track first.';
    if (!startPose) return 'Place the robot on the line first, then press Evolve.';
    if (tuning.values.baseSpeed <= 0) return 'Set the speed above 0 first.';
    const readings = readSensors(track.analysis.mask, startPose, robot.sensors);
    const est = lineError(readings, normalizedPositions(robot.sensors), 0, robot.sensors.lostThreshold);
    if (est.lost) return 'The start is off the line. Place the robot on the line, then press Evolve.';
    return { mask: track.analysis.mask, start: startPose, robot, baseSpeed: tuning.values.baseSpeed };
  },
  apply(gains) {
    tuning.set(gains);
    if (!evolve.running) resetSim();
  },
  runningChanged(running) {
    if (running) setOverlay(null);
    else resetSim();
  },
});

// --- State --------------------------------------------------------------------

let track: LoadedTrack | null = null;
let maskOverlay: HTMLCanvasElement | null = null;
let startPose: Pose | null = null;
let sim: SimState | null = null;
let paused = false;
let placing: Pose | null = null;
let placingMoved = false;
let trail: number[] = [];
let ticks = 0;
let loadToken = 0;

function setOverlay(text: string | null, warn = false): void {
  overlayEl.hidden = text === null;
  overlayEl.textContent = text ?? '';
  overlayEl.classList.toggle('warn', warn);
}

function setPaused(p: boolean): void {
  paused = p;
  pauseBtn.textContent = p ? 'Run' : 'Pause';
  pauseBtn.setAttribute('aria-pressed', String(p));
}

function resetSim(): void {
  trail = [];
  ticks = 0;
  graph.clear();
  sim = startPose ? createSimState(startPose, robot) : null;
  setPaused(false);
  if (sim) setOverlay(null);
}

// --- Tracks -------------------------------------------------------------------

function describeTrack(t: LoadedTrack): void {
  const { threshold, lineFraction } = t.analysis;
  const pct = (lineFraction * 100).toFixed(1);
  const resized = t.width !== t.sourceWidth || t.height !== t.sourceHeight;
  const size = resized
    ? `${t.sourceWidth}×${t.sourceHeight} → ${t.width}×${t.height} px`
    : `${t.width}×${t.height} px`;
  let text = `${t.name} · ${size} · line ≈ ${t.lineWidth} px wide · auto threshold ${threshold} · line ${pct}% of pixels`;
  let warn = false;
  if (threshold < 0 || lineFraction < 0.001) {
    text += ' · No dark line found in this image.';
    warn = true;
  } else if (lineFraction > 0.4) {
    text += ' · Lots of dark area: the line should be darker than the background.';
    warn = true;
  }
  trackInfo.textContent = text;
  trackInfo.classList.toggle('warn', warn);
}

function useTrack(t: LoadedTrack, pose: Pose | null): void {
  if (evolve.running) evolve.stop('Stopped: the track changed.');
  track = t;
  maskOverlay = showMaskInput.checked ? createMaskOverlay(t.analysis.mask) : null;
  fitCanvas();
  startPose = pose;
  describeTrack(t);
  resetSim();
  if (!pose) setOverlay('Click on the line to place the robot, then drag to aim it.');
}

/**
 * Size the track canvas to the largest box that fits the space above the
 * graph while keeping the track's proportions, and match its pixel
 * resolution to that on-screen size (sharp on HiDPI, cheap on big tracks).
 * Runs on every resize of the area, e.g. entering full screen.
 */
function fitCanvas(): void {
  if (!track) return;
  const availW = canvasArea.clientWidth;
  const availH = canvasArea.clientHeight;
  if (availW <= 0 || availH <= 0) return;
  const scale = Math.min(availW / track.width, availH / track.height);
  const cssW = Math.max(1, Math.floor(track.width * scale));
  const cssH = Math.max(1, Math.floor(track.height * scale));
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
  const dpr = window.devicePixelRatio || 1;
  const pxW = Math.round(cssW * dpr);
  const pxH = Math.round(cssH * dpr);
  if (canvas.width !== pxW || canvas.height !== pxH) {
    canvas.width = pxW; // resizing clears the canvas and resets its transform
    canvas.height = pxH;
  }
  // Draw in track (world) pixels.
  ctx!.setTransform(pxW / track.width, 0, 0, pxH / track.height, 0, 0);
}

new ResizeObserver(fitCanvas).observe(canvasArea);
window.addEventListener('resize', fitCanvas); // also catches devicePixelRatio changes (zoom)

/**
 * Load a track and switch to it. The highlighted button changes only once the
 * load succeeds; on failure the current track keeps running and stays marked.
 * Stale loads (superseded by a newer click) are ignored.
 */
async function switchTrack(
  label: string,
  load: () => Promise<LoadedTrack>,
  pose: Pose | null,
  button: HTMLButtonElement | null,
): Promise<void> {
  const token = ++loadToken;
  trackInfo.textContent = `Loading ${label}…`;
  try {
    const t = await load();
    if (token !== loadToken) return;
    for (const b of trackButtons.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b === button));
    useTrack(t, pose);
  } catch (err) {
    if (token !== loadToken) return;
    const reason = err instanceof Error ? err.message : String(err);
    trackInfo.textContent = track
      ? `Could not load ${label} (${reason}). Still on ${track.name}.`
      : `Could not load ${label} (${reason}).`;
    trackInfo.classList.add('warn');
  }
}

function loadBuiltIn(entry: TrackEntry, button: HTMLButtonElement): Promise<void> {
  return switchTrack(entry.name, () => loadTrackFromUrl(`${base}tracks/${entry.file}`, entry.name), entry.start, button);
}

function loadUpload(file: File): Promise<void> {
  return switchTrack(file.name, () => loadTrackFromFile(file), null, null);
}

async function init(): Promise<void> {
  let entries: TrackEntry[] = [];
  try {
    const res = await fetch(`${base}tracks/tracks.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    entries = (await res.json()) as TrackEntry[];
  } catch (err) {
    trackInfo.textContent = `Could not load built-in tracks (${err instanceof Error ? err.message : String(err)}). You can still upload an image.`;
    trackInfo.classList.add('warn');
    return;
  }
  const buttons = entries.map((entry) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = entry.name;
    b.addEventListener('click', () => void loadBuiltIn(entry, b));
    trackButtons.appendChild(b);
    return b;
  });
  if (entries[0] && buttons[0]) await loadBuiltIn(entries[0], buttons[0]);
}

// --- Placement: click to place, drag to aim -------------------------------------

function toWorld(e: PointerEvent): { x: number; y: number } {
  const rect = canvas.getBoundingClientRect();
  const w = track?.width ?? 1;
  const h = track?.height ?? 1;
  return {
    x: ((e.clientX - rect.left) / rect.width) * w,
    y: ((e.clientY - rect.top) / rect.height) * h,
  };
}

canvas.addEventListener('pointerdown', (e) => {
  if (!track || e.button !== 0) return;
  if (evolve.running) evolve.stop('Stopped: the robot was moved.');
  canvas.setPointerCapture(e.pointerId);
  const p = toWorld(e);
  placing = { x: p.x, y: p.y, theta: startPose?.theta ?? sim?.pose.theta ?? 0 };
  placingMoved = false;
  setOverlay(null);
});

canvas.addEventListener('pointermove', (e) => {
  if (!placing) return;
  const p = toWorld(e);
  const dx = p.x - placing.x;
  const dy = p.y - placing.y;
  if (placingMoved || Math.hypot(dx, dy) > AIM_DEADZONE) {
    placingMoved = true;
    placing.theta = Math.atan2(dy, dx);
  }
});

function finishPlacing(commit: boolean): void {
  if (!placing) return;
  if (commit) {
    startPose = { ...placing };
    resetSim();
  } else if (!sim) {
    setOverlay('Click on the line to place the robot, then drag to aim it.');
  }
  placing = null;
}

canvas.addEventListener('pointerup', () => finishPlacing(true));
canvas.addEventListener('pointercancel', () => finishPlacing(false));

// --- Controls -----------------------------------------------------------------

pauseBtn.addEventListener('click', () => setPaused(!paused));
resetBtn.addEventListener('click', resetSim);
defaultsBtn.addEventListener('click', () => tuning.set({ ...DEFAULT_GAINS, baseSpeed: DEFAULT_BASE_SPEED }));

uploadInput.addEventListener('change', () => {
  const file = uploadInput.files?.[0];
  if (file) void loadUpload(file);
  uploadInput.value = '';
});

showMaskInput.addEventListener('change', () => {
  maskOverlay = showMaskInput.checked && track ? createMaskOverlay(track.analysis.mask) : null;
});

window.addEventListener('keydown', (e) => {
  const target = e.target as HTMLElement | null;
  if (target && (target.tagName === 'BUTTON' || target.tagName === 'TEXTAREA')) return;
  if (e.key === ' ') {
    e.preventDefault();
    setPaused(!paused);
  } else if (e.key === 'r' || e.key === 'R') {
    if (!e.ctrlKey && !e.metaKey) resetSim();
  }
});

// --- Loop ---------------------------------------------------------------------

function updateTelemetry(s: SimState | null): void {
  if (!s) {
    tError.textContent = tTerms.textContent = tWheels.textContent = tTime.textContent = '–';
    tError.classList.remove('lost');
    sensorCells.forEach((c) => (c.style.background = ''));
    return;
  }
  tError.textContent = s.lost
    ? `lost · searching ${s.error > 0 ? 'right' : 'left'}, r ${s.searchRadius.toFixed(0)} px`
    : s.error.toFixed(3);
  tError.classList.toggle('lost', s.lost);
  tTerms.textContent = `${s.terms.p.toFixed(2)} / ${s.terms.i.toFixed(2)} / ${s.terms.d.toFixed(2)}`;
  tWheels.textContent = `${s.vL.toFixed(0)} / ${s.vR.toFixed(0)} px/s`;
  tTime.textContent = `${s.time.toFixed(1)} s`;
  s.readings.forEach((r, i) => {
    const cell = sensorCells[i];
    if (cell) cell.style.background = mix('#1e222b', '#ff7a45', r);
  });
}

let last = performance.now();
let acc = 0;

function frame(now: number): void {
  const elapsed = Math.min(0.1, (now - last) / 1000);
  last = now;

  const ghosts = evolve.running ? evolve.tick(paused ? 0 : elapsed) : [];

  if (track && sim && !paused && !placing && !evolve.running) {
    const params: SimParams = { robot, gains: tuning.values, baseSpeed: tuning.values.baseSpeed };
    const mask = track.analysis.mask;
    acc += elapsed;
    while (acc >= DT) {
      sim = simStep(sim, mask, params, DT);
      acc -= DT;
      ticks++;
      if (ticks % GRAPH_EVERY === 0) graph.push(sim.error, sim.lost);
      if (ticks % TRAIL_EVERY === 0) {
        trail.push(sim.pose.x, sim.pose.y);
        if (trail.length > MAX_TRAIL * 2) trail.splice(0, trail.length - MAX_TRAIL * 2);
      }
    }
  } else {
    acc = 0;
  }

  if (track) {
    drawScene(ctx!, {
      background: track.image,
      overlay: maskOverlay,
      trail,
      robot,
      pose: sim?.pose ?? null,
      readings: sim?.readings ?? [],
      lost: sim?.lost ?? false,
      placing,
      ghosts,
    });
  }
  graph.draw();
  updateTelemetry(sim);
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
void init();
