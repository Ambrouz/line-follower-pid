import { DEFAULT_SETTINGS, type Course, type GenerationResult, type RunResult } from '../core/evolve';
import type { Gains } from '../core/types';
import { byId } from './controls';
import { EvolutionChart, type GenerationPoint } from './evoChart';
import type { FromWorker, ToWorker } from './evolve.worker';
import type { Ghost } from './render';

export const GENERATIONS = 30;
const FADE_SECONDS = 0.6;
const SETTINGS = DEFAULT_SETTINGS;
const FRAME_DT = SETTINGS.recordEvery * SETTINGS.dt;

interface Best {
  gains: Gains;
  score: number;
  generation: number;
}

interface Replay {
  data: GenerationResult;
  /** Replay clock in simulated seconds. */
  t: number;
  /** When the replay is over: full run, or the last elimination plus a fade. */
  end: number;
}

function wrapDelta(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/** Pose of a replayed robot at time t, interpolated between recorded frames. */
function ghostAt(r: RunResult, t: number, isBest: boolean): Ghost | null {
  const frames = r.trajectory.length / 4;
  if (frames === 0) return null;
  const f = t / FRAME_DT;
  const i = Math.min(frames - 1, Math.floor(f));
  const j = Math.min(frames - 1, i + 1);
  const k = i === j ? 0 : f - i;
  const tr = r.trajectory;
  const x = tr[i * 4]! + (tr[j * 4]! - tr[i * 4]!) * k;
  const y = tr[i * 4 + 1]! + (tr[j * 4 + 1]! - tr[i * 4 + 1]!) * k;
  const theta = tr[i * 4 + 2]! + wrapDelta(tr[j * 4 + 2]! - tr[i * 4 + 2]!) * k;
  const out = r.eliminated && t >= r.timeAlive;
  const alpha = out ? Math.max(0, 1 - (t - r.timeAlive) / FADE_SECONDS) : 1;
  return { pose: { x, y, theta }, alpha, best: isBest, out };
}

/**
 * The "Evolve gains" card: runs the genetic search in a worker, replays each
 * generation as ghost robots, charts the best score per generation and keeps
 * the best gains found for "Apply best".
 */
export class EvolvePanel {
  private worker: Worker | null = null;
  private replay: Replay | null = null;
  private pending: GenerationResult | null = null;
  private received = 0;
  private history: GenerationPoint[] = [];
  private best: Best | null = null;
  /** Score of a perfect run: driving on the line the whole time with zero error. */
  private maxScore = 0;

  private readonly button = byId<HTMLButtonElement>('evolve');
  private readonly applyBtn = byId<HTMLButtonElement>('apply-best');
  private readonly speedSelect = byId<HTMLSelectElement>('replay-speed');
  private readonly status = byId<HTMLParagraphElement>('evo-status');
  private readonly bestEl = byId<HTMLElement>('evo-best');
  private readonly tableBody = byId<HTMLTableSectionElement>('evo-table-body');
  private readonly chart = new EvolutionChart(byId('evo-chart'), byId('evo-tooltip'), GENERATIONS);

  constructor(
    private readonly hooks: {
      /** Course to evolve on, or a reason why there is none. */
      course(): Course | string;
      apply(gains: Gains): void;
      runningChanged(running: boolean): void;
    },
  ) {
    this.button.addEventListener('click', () => (this.running ? this.stop('Stopped.') : this.start()));
    this.applyBtn.addEventListener('click', () => this.best && this.hooks.apply({ ...this.best.gains }));
    this.chart.setData([]);
    this.renderBest();
  }

  get running(): boolean {
    return this.worker !== null;
  }

  start(): void {
    const course = this.hooks.course();
    if (typeof course === 'string') {
      this.setStatus(course, true);
      return;
    }
    this.stop(null);
    this.maxScore = course.baseSpeed * SETTINGS.duration;
    this.history = [];
    this.best = null;
    this.received = 0;
    this.chart.setData([]);
    this.tableBody.replaceChildren();
    this.renderBest();

    const worker = new Worker(new URL('./evolve.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<FromWorker>) => this.onMessage(e.data);
    worker.onerror = (e) => this.stop(`Evolution failed: ${e.message}`, true);
    this.worker = worker;
    // Send a private copy of the mask; its buffer moves to the worker.
    const data = course.mask.data.slice();
    const msg: ToWorker = {
      type: 'start',
      course: { ...course, mask: { ...course.mask, data }, start: { ...course.start } },
      seed: (Math.random() * 2 ** 31) | 0,
    };
    worker.postMessage(msg, [data.buffer]);
    this.request();
    this.button.textContent = 'Stop';
    this.button.setAttribute('aria-pressed', 'true');
    this.setStatus(`Generation 1 / ${GENERATIONS}: driving ${SETTINGS.populationSize} robots…`);
    this.hooks.runningChanged(true);
  }

  /** Stop the run, keeping the chart and the best gains. `null` = keep the status text. */
  stop(message: string | null, warn = false): void {
    const was = this.running;
    this.worker?.terminate();
    this.worker = null;
    this.replay = null;
    this.pending = null;
    this.button.textContent = 'Evolve';
    this.button.setAttribute('aria-pressed', 'false');
    if (message !== null) this.setStatus(message, warn);
    if (was) this.hooks.runningChanged(false);
  }

  /** Advance the replay by `elapsed` real seconds; returns the ghosts to draw. */
  tick(elapsed: number): Ghost[] {
    if (!this.replay) return [];
    const speed = Number(this.speedSelect.value);
    const r = this.replay;
    r.t = speed > 0 ? r.t + elapsed * speed : r.end;
    if (r.t >= r.end) {
      this.finishReplay();
      return this.replay ? this.ghosts(this.replay) : [];
    }
    this.updateReplayStatus(r);
    return this.ghosts(r);
  }

  private ghosts(r: Replay): Ghost[] {
    const out: Ghost[] = [];
    r.data.results.forEach((res, i) => {
      const g = ghostAt(res, r.t, i === 0);
      if (g && g.alpha > 0) out.push(g);
    });
    return out;
  }

  private request(): void {
    this.worker?.postMessage({ type: 'next' } satisfies ToWorker);
  }

  private onMessage(msg: FromWorker): void {
    if (!this.worker) return;
    if (msg.type === 'error') {
      this.stop(`Evolution failed: ${msg.message}`, true);
      return;
    }
    this.received++;
    this.record(msg.data);
    if (this.replay) this.pending = msg.data;
    else this.beginReplay(msg.data);
  }

  private beginReplay(data: GenerationResult): void {
    const lastOut = Math.max(...data.results.map((r) => (r.eliminated ? r.timeAlive + FADE_SECONDS : SETTINGS.duration)));
    this.replay = { data, t: 0, end: Math.min(SETTINGS.duration, lastOut) };
    // Compute the next generation while this one is shown.
    if (this.received < GENERATIONS) this.request();
  }

  private finishReplay(): void {
    const finished = this.replay?.data.generation ?? -1;
    this.replay = null;
    if (this.pending) {
      const next = this.pending;
      this.pending = null;
      this.beginReplay(next);
    } else if (finished + 1 >= GENERATIONS) {
      this.stop(`Finished ${GENERATIONS} generations. Best score ${Math.round(this.best?.score ?? 0).toLocaleString()}.`);
    } else {
      this.setStatus(`Generation ${finished + 2} / ${GENERATIONS}: driving ${SETTINGS.populationSize} robots…`);
    }
  }

  private updateReplayStatus(r: Replay): void {
    const alive = r.data.results.filter((res) => !(res.eliminated && r.t >= res.timeAlive)).length;
    this.setStatus(
      `Generation ${r.data.generation + 1} / ${GENERATIONS} · ${r.t.toFixed(1)} s of ${SETTINGS.duration} s · ` +
        `${alive}/${r.data.results.length} still in the race`,
    );
  }

  private record(data: GenerationResult): void {
    const top = data.results[0]!;
    const survivors = data.results.filter((r) => !r.eliminated).length;
    this.history.push({
      generation: data.generation,
      bestScore: top.score,
      gains: { ...top.gains },
      survivors,
      population: data.results.length,
    });
    if (!top.eliminated && (!this.best || top.score > this.best.score)) {
      this.best = { gains: { ...top.gains }, score: top.score, generation: data.generation };
    }
    this.chart.setData([...this.history]);
    this.renderBest();

    const row = document.createElement('tr');
    for (const text of [
      String(data.generation + 1),
      Math.round(top.score).toLocaleString(),
      top.gains.kp.toFixed(2),
      top.gains.ki.toFixed(2),
      top.gains.kd.toFixed(3),
      `${survivors}/${data.results.length}`,
    ]) {
      const td = document.createElement('td');
      td.textContent = text;
      row.appendChild(td);
    }
    this.tableBody.appendChild(row);
  }

  private renderBest(): void {
    const b = this.best;
    this.applyBtn.disabled = !b;
    this.bestEl.innerHTML = b
      ? `<dt>K<sub>p</sub> / K<sub>i</sub> / K<sub>d</sub></dt><dd>${b.gains.kp.toFixed(2)} / ${b.gains.ki.toFixed(2)} / ${b.gains.kd.toFixed(3)}</dd>` +
        `<dt>Score</dt><dd>${Math.round(b.score).toLocaleString()} of ${Math.round(this.maxScore).toLocaleString()} max (gen ${b.generation + 1})</dd>`
      : '<dt>Best gains</dt><dd>–</dd>';
  }

  private setStatus(text: string, warn = false): void {
    this.status.textContent = text;
    this.status.classList.toggle('warn', warn);
  }
}
