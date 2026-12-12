import type { Gains } from '../core/types';

export interface Tuning extends Gains {
  baseSpeed: number;
}

type Key = keyof Tuning;

const DECIMALS: Record<Key, number> = { kp: 2, ki: 2, kd: 3, baseSpeed: 0 };

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing from the page`);
  return el as T;
}

/**
 * Wires the four sliders to a live Tuning object. `onInput` fires on every
 * slider movement; values are read by the sim on its next step.
 */
export class TuningControls {
  private readonly inputs: Record<Key, HTMLInputElement>;
  private readonly outputs: Record<Key, HTMLOutputElement>;

  constructor(
    readonly values: Tuning,
    private readonly onInput: (values: Tuning) => void = () => {},
  ) {
    const keys: Key[] = ['kp', 'ki', 'kd', 'baseSpeed'];
    this.inputs = {} as Record<Key, HTMLInputElement>;
    this.outputs = {} as Record<Key, HTMLOutputElement>;
    for (const key of keys) {
      const input = byId<HTMLInputElement>(key);
      const output = input.parentElement?.querySelector('output');
      if (!output) throw new Error(`output for #${key} missing`);
      this.inputs[key] = input;
      this.outputs[key] = output;
      input.addEventListener('input', () => {
        this.values[key] = Number(input.value);
        this.render(key);
        this.onInput(this.values);
      });
    }
    this.set(values);
  }

  set(next: Partial<Tuning>): void {
    Object.assign(this.values, next);
    for (const key of Object.keys(this.inputs) as Key[]) {
      this.inputs[key].value = String(this.values[key]);
      this.render(key);
    }
    this.onInput(this.values);
  }

  private render(key: Key): void {
    const v = this.values[key];
    this.outputs[key].value = key === 'baseSpeed' ? `${v.toFixed(0)}` : v.toFixed(DECIMALS[key]);
  }
}

export { byId };
