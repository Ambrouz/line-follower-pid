import { DEFAULT_SETTINGS, Evolution, type Course, type GenerationResult } from '../core/evolve';

/**
 * Runs the genetic search off the main thread (one generation is ~100k sim
 * ticks). Pull model: the page sends 'next' when it wants another generation,
 * so the worker stays at most one generation ahead of the ghost replay.
 */

export type ToWorker = { type: 'start'; course: Course; seed: number } | { type: 'next' };
export type FromWorker = { type: 'generation'; data: GenerationResult; ms: number } | { type: 'error'; message: string };

// The project compiles against the DOM lib; describe just the worker API used here.
const scope = self as unknown as {
  postMessage(message: FromWorker, transfer: Transferable[]): void;
  onmessage: ((e: MessageEvent<ToWorker>) => void) | null;
};

let evolution: Evolution | null = null;

scope.onmessage = (e) => {
  const msg = e.data;
  try {
    if (msg.type === 'start') {
      evolution = new Evolution(msg.course, DEFAULT_SETTINGS, msg.seed);
    } else if (msg.type === 'next' && evolution) {
      const t0 = performance.now();
      const data = evolution.step();
      const ms = performance.now() - t0;
      scope.postMessage(
        { type: 'generation', data, ms },
        data.results.map((r) => r.trajectory.buffer as ArrayBuffer),
      );
    }
  } catch (err) {
    scope.postMessage({ type: 'error', message: err instanceof Error ? err.message : String(err) }, []);
  }
};
