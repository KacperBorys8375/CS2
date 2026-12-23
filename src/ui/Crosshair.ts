/** Celownik rysowany na małym canvasie; wspólny dla HUD-u i podglądu w ustawieniach. */
import type { Settings } from './Settings';

export type CrosshairLook = Pick<Settings, 'chStyle' | 'chColor' | 'chSize' | 'chGap' | 'chThickness' | 'chOutline'>;

export function drawCrosshair(c: CanvasRenderingContext2D, w: number, h: number, look: CrosshairLook, spread: number, dpr: number): void {
  c.clearRect(0, 0, w, h);
  const x = Math.floor(w / 2);
  const y = Math.floor(h / 2);
  const t = Math.max(1, Math.round(look.chThickness * dpr));
  const len = Math.round(look.chSize * dpr);
  const gap = Math.round((look.chGap + spread) * dpr);
  const o = Math.floor(t / 2);
  const rects: [number, number, number, number][] = [];
  if (look.chStyle !== 'dot' && look.chStyle !== 'circle') {
    rects.push([x - o - gap - len, y - o, len, t], [x - o + t + gap, y - o, len, t], [x - o, y - o + t + gap, t, len]);
    if (look.chStyle !== 'tee') rects.push([x - o, y - o - gap - len, t, len]);
  }
  if (look.chStyle !== 'cross') rects.push([x - o, y - o, t, t]);
  if (look.chOutline) {
    c.fillStyle = 'rgba(0,0,0,0.75)';
    for (const [a, b, rw, rh] of rects) c.fillRect(a - 1, b - 1, rw + 2, rh + 2);
  }
  if (look.chStyle === 'circle') {
    const r = Math.max(3, look.chSize * dpr + spread * dpr);
    for (const [col, lw] of [['rgba(0,0,0,0.6)', t + (look.chOutline ? 2 : 0)], [look.chColor, t]] as [string, number][]) {
      c.strokeStyle = col;
      c.lineWidth = lw;
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.stroke();
    }
  }
  c.fillStyle = look.chColor;
  for (const [a, b, rw, rh] of rects) c.fillRect(a, b, rw, rh);
}

export class Crosshair {
  readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  private key = '';
  private smooth = 0;

  constructor() {
    this.canvas.className = 'crosshair';
    this.ctx = this.canvas.getContext('2d')!;
  }

  /** `spreadPx` — promień rozrzutu w pikselach CSS. */
  update(look: CrosshairLook, spreadPx: number, visible: boolean, dt: number): void {
    // Rozszerza się natychmiast, zwęża płynnie — jak w CS.
    this.smooth = spreadPx > this.smooth ? spreadPx : this.smooth + (spreadPx - this.smooth) * Math.min(1, dt * 14);
    const s = Math.min(90, Math.round(this.smooth * 2) / 2);
    const dpr = window.devicePixelRatio || 1;
    const key = visible ? `${s}|${dpr}|${look.chStyle}|${look.chColor}|${look.chSize}|${look.chGap}|${look.chThickness}|${look.chOutline}` : '-';
    if (key === this.key) return;
    this.key = key;
    const size = Math.round(260 * dpr);
    if (this.canvas.width !== size) this.canvas.width = this.canvas.height = size;
    if (!visible) this.ctx.clearRect(0, 0, size, size);
    else drawCrosshair(this.ctx, size, size, look, s, dpr);
  }
}
