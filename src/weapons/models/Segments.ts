/** Cyfry siedmiosegmentowe rysowane na płótnie: licznik zabójstw i wyświetlacz bomby. */
import { CanvasTexture, SRGBColorSpace } from 'three';

/** Które z siedmiu kresek świecą w cyfrach 0–9: góra, prawa górna, prawa dolna, dół, lewa dolna, lewa górna, środek. */
const LIT = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f];
const DASH = 0x40;
const W = 23;
const H = 42;
const T = 5.5;
const TOP = 7;

export interface SegmentColors {
  back: string;
  on: string;
  off: string;
}

export class SegmentScreen {
  readonly texture: CanvasTexture;
  private readonly g: CanvasRenderingContext2D;
  private shown: string | null = null;

  constructor(private readonly digits: number, private readonly colors: SegmentColors) {
    const el = document.createElement('canvas');
    el.width = Math.round(digits * 29.5 + 12.5);
    el.height = 56;
    this.g = el.getContext('2d')!;
    this.texture = new CanvasTexture(el);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.anisotropy = 8;
  }

  /** Cyfry, spacje (zgaszone pole) i kreski; maluje tylko po zmianie. */
  show(text: string): void {
    if (text === this.shown) return;
    this.shown = text;
    const { g, colors } = this;
    g.fillStyle = colors.back;
    g.fillRect(0, 0, g.canvas.width, g.canvas.height);
    for (let i = 0; i < this.digits; i++) {
      const c = text[i] ?? ' ';
      const on = c === '-' ? DASH : c === ' ' ? 0 : LIT[+c];
      for (let s = 0; s < 7; s++) {
        g.fillStyle = on & (1 << s) ? colors.on : colors.off;
        this.bar(9 + i * 29.5, s);
      }
    }
    this.texture.needsUpdate = true;
  }

  /** Jedna kreska cyfry w polu 23×42 px. */
  private bar(x: number, s: number): void {
    const { g } = this;
    const mid = TOP + (H - T) / 2;
    if (s === 0 || s === 3 || s === 6) g.fillRect(x + T * 0.8, s === 0 ? TOP : s === 3 ? TOP + H - T : mid, W - T * 1.6, T);
    else g.fillRect(s < 3 ? x + W - T : x, s === 1 || s === 5 ? TOP + T * 0.8 : mid + T * 0.8, T, (H - T) / 2 - T * 0.6);
  }
}
