import type { Gains } from '../core/types';

export interface GenerationPoint {
  generation: number;
  bestScore: number;
  gains: Gains;
  survivors: number;
  population: number;
}

const SERIES = '#f26b38'; // validated against the dark surface (OKLCH L in band, ≥ 3:1)
const SURFACE = '#171a21';
const GRID = '#252a34';
const AXIS_TEXT = '#8b93a3';

/**
 * Best score per generation: one series, so no legend. The title says what
 * it is. Hovering shows a crosshair and a tooltip with that generation's best
 * gains.
 */
export class EvolutionChart {
  private points: GenerationPoint[] = [];
  private hover: number | null = null;
  private readonly ctx: CanvasRenderingContext2D;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly tooltip: HTMLElement,
    private readonly minGenerations: number,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas not available');
    this.ctx = ctx;
    canvas.addEventListener('pointermove', (e) => this.onMove(e));
    canvas.addEventListener('pointerleave', () => {
      this.hover = null;
      this.tooltip.hidden = true;
      this.draw();
    });
  }

  setData(points: GenerationPoint[]): void {
    this.points = points;
    this.draw();
  }

  private layout() {
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    const pad = { l: 40, r: 10, t: 10, b: 22 };
    const n = Math.max(this.minGenerations, this.points.length);
    const scores = this.points.map((p) => p.bestScore);
    let lo = scores.length ? Math.min(...scores) : 0;
    let hi = scores.length ? Math.max(...scores) : 1;
    if (hi - lo < 1) {
      lo -= 50;
      hi += 50;
    }
    const span = hi - lo;
    lo -= span * 0.12;
    hi += span * 0.12;
    const x = (g: number) => pad.l + (n <= 1 ? 0 : (g / (n - 1)) * (w - pad.l - pad.r));
    const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (h - pad.t - pad.b);
    return { w, h, pad, n, lo, hi, x, y };
  }

  private onMove(e: PointerEvent): void {
    if (!this.points.length) return;
    const rect = this.canvas.getBoundingClientRect();
    const { x } = this.layout();
    const px = e.clientX - rect.left;
    let best = 0;
    for (let i = 1; i < this.points.length; i++) {
      if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i;
    }
    this.hover = best;
    this.draw();
  }

  draw(): void {
    const { canvas, ctx } = this;
    const dpr = window.devicePixelRatio || 1;
    const L = this.layout();
    if (canvas.width !== Math.round(L.w * dpr) || canvas.height !== Math.round(L.h * dpr)) {
      canvas.width = Math.round(L.w * dpr);
      canvas.height = Math.round(L.h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, L.w, L.h);
    ctx.font = '11px system-ui, sans-serif';

    // Recessive grid with 3 y ticks.
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= 2; i++) {
      const v = L.lo + ((L.hi - L.lo) * i) / 2;
      const yy = Math.round(L.y(v)) + 0.5;
      ctx.strokeStyle = GRID;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(L.pad.l, yy);
      ctx.lineTo(L.w - L.pad.r, yy);
      ctx.stroke();
      ctx.fillStyle = AXIS_TEXT;
      ctx.fillText(Math.round(v).toLocaleString(), L.pad.l - 6, yy);
    }
    // x ticks: first and last generation.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = AXIS_TEXT;
    ctx.fillText('gen 1', L.x(0) + 8, L.h - 6);
    ctx.fillText(`gen ${L.n}`, L.x(L.n - 1) - 10, L.h - 6);

    if (!this.points.length) {
      ctx.textAlign = 'center';
      ctx.fillText('Press Evolve to start', (L.pad.l + L.w - L.pad.r) / 2, L.h / 2 - 6);
      return;
    }

    // Crosshair under the marks.
    if (this.hover !== null) {
      const hx = Math.round(L.x(this.hover)) + 0.5;
      ctx.strokeStyle = '#3c4352';
      ctx.beginPath();
      ctx.moveTo(hx, L.pad.t);
      ctx.lineTo(hx, L.h - L.pad.b);
      ctx.stroke();
    }

    // 2 px line.
    ctx.strokeStyle = SERIES;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    this.points.forEach((p, i) => (i ? ctx.lineTo(L.x(i), L.y(p.bestScore)) : ctx.moveTo(L.x(i), L.y(p.bestScore))));
    ctx.stroke();

    // 8 px markers with a 2 px surface ring: on every point while there is
    // room for them, otherwise only on the latest and the hovered generation.
    const roomy = L.x(1) - L.x(0) >= 14;
    const last = this.points.length - 1;
    this.points.forEach((p, i) => {
      if (!roomy && i !== last && i !== this.hover) return;
      const r = i === this.hover ? 5 : 4;
      ctx.beginPath();
      ctx.arc(L.x(i), L.y(p.bestScore), r + 2, 0, Math.PI * 2);
      ctx.fillStyle = SURFACE;
      ctx.fill();
      ctx.beginPath();
      ctx.arc(L.x(i), L.y(p.bestScore), r, 0, Math.PI * 2);
      ctx.fillStyle = SERIES;
      ctx.fill();
    });

    this.updateTooltip(L);
  }

  private updateTooltip(L: ReturnType<EvolutionChart['layout']>): void {
    const p = this.hover !== null ? this.points[this.hover] : undefined;
    if (!p) {
      this.tooltip.hidden = true;
      return;
    }
    this.tooltip.hidden = false;
    this.tooltip.innerHTML =
      `<strong>Generation ${p.generation + 1}</strong><br>` +
      `Best score ${Math.round(p.bestScore).toLocaleString()}<br>` +
      `K<sub>p</sub> ${p.gains.kp.toFixed(2)} · K<sub>i</sub> ${p.gains.ki.toFixed(2)} · K<sub>d</sub> ${p.gains.kd.toFixed(3)}<br>` +
      `${p.survivors}/${p.population} survived`;
    // Beside the crosshair, and above or below the point, so it never covers the line near it.
    const px = L.x(this.hover!);
    const py = L.y(p.bestScore);
    const tw = this.tooltip.offsetWidth;
    const th = this.tooltip.offsetHeight;
    const left = px > L.w / 2 ? px - tw - 12 : px + 12;
    const top = py < L.h / 2 ? py + 14 : py - th - 14;
    this.tooltip.style.left = `${Math.max(0, Math.min(L.w - tw, left))}px`;
    this.tooltip.style.top = `${top}px`;
  }
}
