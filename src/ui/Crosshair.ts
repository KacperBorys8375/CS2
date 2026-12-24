/** Celownik rysowany na małym canvasie; wspólny dla HUD-u i podglądu w ustawieniach. */
import type { Settings } from './Settings';

export type CrosshairLook = Pick<
  Settings,
  'xhStyle' | 'xhColor' | 'xhAlpha' | 'xhLength' | 'xhGap' | 'xhThickness' | 'xhOutline' | 'xhDot' | 'xhTee' | 'xhSplit'
>;

/** Odstęp, od którego liczone jest `xhGap` — jak w CS, gdzie 0 oznacza 4 jednostki od środka. */
const BASE_GAP = 4;
/** Jaka część ramienia odjeżdża w stylu dzielonym i jak bardzo przygasa. */
const SPLIT_RATIO = 0.45;
const SPLIT_ALPHA = 0.55;

/** Ile pikseli bufora przypada na jednostkę celownika przy danej wysokości okna. */
export function crosshairUnit(viewHeight: number, dpr: number): number {
  return (viewHeight * dpr) / 480;
}

export function drawCrosshair(c: CanvasRenderingContext2D, w: number, h: number, look: CrosshairLook, spread: number, unit: number): void {
  c.clearRect(0, 0, w, h);
  const x = Math.floor(w / 2);
  const y = Math.floor(h / 2);
  const t = Math.max(1, Math.round(look.xhThickness * unit));
  const len = Math.round(look.xhLength * unit);
  const base = Math.max(0, Math.round((BASE_GAP + look.xhGap) * unit));
  const o = Math.floor(t / 2);
  const line = look.xhOutline > 0 ? Math.max(1, Math.round(look.xhOutline * unit)) : 0;

  const bar = (gap: number, size: number, alpha: number): void => {
    if (size <= 0) return;
    const rects = [
      [x - o - gap - size, y - o, size, t],
      [x - o + t + gap, y - o, size, t],
      [x - o, y - o + t + gap, t, size],
    ];
    if (!look.xhTee) rects.push([x - o, y - o - gap - size, t, size]);
    paint(rects, alpha);
  };
  const paint = (rects: number[][], alpha: number): void => {
    if (line) {
      c.globalAlpha = alpha * look.xhAlpha * 0.85;
      c.fillStyle = '#000';
      for (const [a, b, rw, rh] of rects) c.fillRect(a - line, b - line, rw + line * 2, rh + line * 2);
      // Kolor półprzezroczysty nie może mieszać się z obrysem.
      for (const [a, b, rw, rh] of rects) c.clearRect(a, b, rw, rh);
    }
    c.globalAlpha = alpha * look.xhAlpha;
    c.fillStyle = look.xhColor;
    for (const [a, b, rw, rh] of rects) c.fillRect(a, b, rw, rh);
  };

  if (look.xhStyle === 'split' && spread > 0) {
    const limit = look.xhSplit * unit;
    const outer = Math.round(len * SPLIT_RATIO);
    const inner = len - outer;
    const near = base + Math.round(Math.min(spread, limit));
    if (spread <= limit) bar(near, len, 1);
    else {
      bar(near, inner, 1);
      bar(base + inner + Math.round(spread), outer, SPLIT_ALPHA);
    }
  } else bar(base + Math.round(spread), len, 1);
  if (look.xhDot) paint([[x - o, y - o, t, t]], 1);
  c.globalAlpha = 1;
}

const SIZE = 320;

export class Crosshair {
  readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  private spread = -1;
  private unit = 0;
  private shown = false;
  private smooth = 0;
  private dirty = true;
  private viewH = window.innerHeight;

  constructor() {
    this.canvas.className = 'crosshair';
    this.ctx = this.canvas.getContext('2d')!;
    // Odczyt innerHeight co klatkę potrafi wymusić przeliczenie układu.
    window.addEventListener('resize', () => (this.viewH = window.innerHeight));
  }

  /** Wymusza przerysowanie po zmianie ustawień. */
  invalidate(): void {
    this.dirty = true;
  }

  /** `spreadPx` — promień rozrzutu w pikselach CSS. */
  update(look: Settings, spreadPx: number, visible: boolean, dt: number): void {
    // Rozszerza się natychmiast, zwęża płynnie — jak w CS.
    this.smooth = spreadPx > this.smooth ? spreadPx : this.smooth + (spreadPx - this.smooth) * Math.min(1, dt * 14);
    const dpr = window.devicePixelRatio || 1;
    const unit = crosshairUnit(this.viewH, dpr);
    const s = look.xhStyle === 'static' ? 0 : Math.min(120, Math.round(this.smooth * 2) / 2);
    if (!this.dirty && visible === this.shown && unit === this.unit && (s === this.spread || !visible)) return;
    this.dirty = false;
    this.shown = visible;
    this.unit = unit;
    this.spread = s;
    const size = Math.round(SIZE * dpr);
    if (this.canvas.width !== size) this.canvas.width = this.canvas.height = size;
    if (visible) drawCrosshair(this.ctx, size, size, look, s * dpr, unit);
    else this.ctx.clearRect(0, 0, size, size);
  }
}
