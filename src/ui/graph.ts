/**
 * Scrolling plot of the tracking error. Samples go into a fixed-size ring
 * buffer; the newest sample is drawn at the right edge.
 */
export class ErrorGraph {
  private readonly values: Float32Array;
  private readonly lost: Uint8Array;
  private head = 0;
  private size = 0;
  private readonly ctx: CanvasRenderingContext2D;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    readonly capacity: number,
    /** Seconds of history the buffer spans, for the axis label. */
    private readonly windowSeconds: number,
  ) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas not available');
    this.ctx = ctx;
    this.values = new Float32Array(capacity);
    this.lost = new Uint8Array(capacity);
  }

  push(error: number, lost: boolean): void {
    this.values[this.head] = error;
    this.lost[this.head] = lost ? 1 : 0;
    this.head = (this.head + 1) % this.capacity;
    this.size = Math.min(this.size + 1, this.capacity);
  }

  clear(): void {
    this.head = 0;
    this.size = 0;
  }

  /** i = 0 is the oldest retained sample. */
  private at(i: number): { v: number; lost: boolean } {
    const idx = (this.head - this.size + i + this.capacity) % this.capacity;
    return { v: this.values[idx]!, lost: this.lost[idx] === 1 };
  }

  draw(): void {
    const { canvas, ctx } = this;
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const padL = 30;
    const padR = 6;
    const plotW = w - padL - padR;
    const yOf = (v: number) => h / 2 - (v * (h / 2 - 8));

    // Grid: 0 and ±0.5, ±1.
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const g of [1, 0.5, 0, -0.5, -1]) {
      const y = Math.round(yOf(g)) + 0.5;
      ctx.strokeStyle = g === 0 ? '#3c4352' : '#252a34';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(w - padR, y);
      ctx.stroke();
      if (g !== 0.5 && g !== -0.5) {
        ctx.fillStyle = '#6b7383';
        ctx.fillText(g > 0 ? `+${g}` : `${g}`, padL - 6, y);
      }
    }
    ctx.textAlign = 'left';
    ctx.fillStyle = '#6b7383';
    ctx.fillText(`${this.windowSeconds} s`, padL + 4, h - 8);
    ctx.textAlign = 'right';
    ctx.fillText('+ line to the right · − to the left', w - padR - 2, 9);

    if (this.size < 2) return;

    // Draw newest at the right edge; contiguous runs share a colour.
    const dx = plotW / (this.capacity - 1);
    const x0 = padL + plotW - (this.size - 1) * dx;
    ctx.lineWidth = 1.75;
    ctx.lineJoin = 'round';
    let i = 0;
    while (i < this.size - 1) {
      const runLost = this.at(i + 1).lost;
      ctx.strokeStyle = runLost ? '#ef5b5b' : '#4cc38a';
      ctx.beginPath();
      ctx.moveTo(x0 + i * dx, yOf(this.at(i).v));
      let j = i + 1;
      while (j < this.size && this.at(j).lost === runLost) {
        ctx.lineTo(x0 + j * dx, yOf(this.at(j).v));
        j++;
      }
      ctx.stroke();
      i = j - 1;
      if (j >= this.size) break;
    }

    // Current value.
    const last = this.at(this.size - 1);
    ctx.fillStyle = last.lost ? '#ef5b5b' : '#4cc38a';
    ctx.beginPath();
    ctx.arc(padL + plotW, yOf(last.v), 3, 0, Math.PI * 2);
    ctx.fill();
  }
}
