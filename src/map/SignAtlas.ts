/** Wszystkie napisy, szyldy, dywany, plakaty i linie mapy na jednej teksturze — całość rysuje się jednym wywołaniem. */
import { CanvasTexture, SRGBColorSpace } from 'three';
import { Rng } from '../engine/math';
import type { Sign, SignStyle } from './MapData';

/** Położenie znaku na teksturze: u0, v0, u1, v1. */
export type UvRect = [number, number, number, number];

const W = 2048;
/** Odstęp, żeby mniejsze mipmapy nie mieszały sąsiadów. */
const GAP = 8;
const STENCIL = '"Arial Black", Impact, sans-serif';
const PLATE = 'Bahnschrift, "Arial Narrow", Impact, sans-serif';
const RED = 0x96281c;
/** Piksele na metr według rodzaju. */
const DENSITY = { spray: 130, floor: 84, board: 150, stripes: 56, line: 40, rug: 96, poster: 170, stain: 0, leak: 0, tracks: 0 } as const;
/** Zabrudzenia mają stały rozmiar obrazka, żeby plamy różnej wielkości dzieliły jedno miejsce. */
const GRIME: Partial<Record<SignStyle, [number, number]>> = { stain: [200, 200], leak: [110, 300], tracks: [400, 144] };

interface Cell {
  sign: Sign;
  w: number;
  h: number;
  x: number;
  y: number;
}

export function buildSignAtlas(signs: readonly Sign[]): { texture: CanvasTexture; uv: UvRect[] } {
  // Identyczne znaki dzielą jedno miejsce.
  const cells = new Map<string, Cell>();
  const keys = signs.map((s) => {
    const style = s.style ?? 'spray', fixed = GRIME[style];
    const key = (fixed ? [style, s.text] : [style, s.text, s.width, s.height, s.color, s.back]).join('|');
    if (fixed) {
      if (!cells.has(key)) cells.set(key, { sign: s, w: fixed[0], h: fixed[1], x: 0, y: 0 });
    } else if (!cells.has(key)) {
      const k = Math.min(DENSITY[style], 1024 / s.width, 420 / s.height);
      cells.set(key, { sign: s, w: Math.max(8, Math.round(s.width * k)), h: Math.max(8, Math.round(s.height * k)), x: 0, y: 0 });
    }
    return key;
  });
  const order = [...cells.values()].sort((a, b) => b.h - a.h || b.w - a.w);
  let x = GAP, y = GAP, row = 0;
  for (const c of order) {
    if (x + c.w + GAP > W) {
      x = GAP;
      y += row + GAP;
      row = 0;
    }
    c.x = x;
    c.y = y;
    x += c.w + GAP;
    row = Math.max(row, c.h);
  }
  const H = 2 ** Math.ceil(Math.log2(Math.max(256, y + row + GAP)));
  const el = document.createElement('canvas');
  el.width = W;
  el.height = H;
  const g = el.getContext('2d')!;
  for (const c of order) {
    g.save();
    g.beginPath();
    g.rect(c.x, c.y, c.w, c.h);
    g.clip();
    g.translate(c.x, c.y);
    paint(g, c.sign, c.w, c.h);
    g.restore();
  }
  const texture = new CanvasTexture(el);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  const uv = keys.map((k): UvRect => {
    const c = cells.get(k)!;
    return [c.x / W, 1 - (c.y + c.h) / H, (c.x + c.w) / W, 1 - c.y / H];
  });
  return { texture, uv };
}

const css = (hex: number, a = 1): string => `rgba(${(hex >> 16) & 255},${(hex >> 8) & 255},${hex & 255},${a})`;
const mix = (a: number, b: number, k: number): number => {
  const ch = (s: number): number => Math.round(((a >> s) & 255) * (1 - k) + ((b >> s) & 255) * k);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
};

function paint(g: CanvasRenderingContext2D, s: Sign, w: number, h: number): void {
  const rng = new Rng((s.text.charCodeAt(0) || 7) * 31 + s.text.length * 7 + w);
  switch (s.style ?? 'spray') {
    case 'spray':
      lettering(g, s.text, w, h, css(s.color ?? RED, 0.92), STENCIL, 0.74);
      wear(g, w, h, rng, 1);
      return;
    case 'floor':
      if (s.text.length === 1) {
        g.strokeStyle = css(s.color ?? 0xc43c26, 0.88);
        g.lineWidth = h * 0.065;
        g.beginPath();
        g.arc(w / 2, h / 2, h * 0.44, 0, 7);
        g.stroke();
        lettering(g, s.text, w, h, css(s.color ?? 0xc43c26, 0.88), STENCIL, 0.62);
      } else lettering(g, s.text, w, h, css(s.color ?? 0xc43c26, 0.86), STENCIL, 0.8);
      wear(g, w, h, rng, 1.2);
      return;
    case 'line':
      g.fillStyle = css(s.color ?? 0xffffff, 0.82);
      g.fillRect(1, 1, w - 2, h - 2);
      wear(g, w, h, rng, 2.4);
      return;
    case 'stripes': {
      g.fillStyle = css(s.back ?? 0x2a2622, 0.85);
      g.fillRect(1, 1, w - 2, h - 2);
      g.fillStyle = css(s.color ?? 0xd9a02b, 0.9);
      for (let x = -h; x < w + h; x += h * 1.6) {
        g.beginPath();
        g.moveTo(x, h);
        g.lineTo(x + h, 0);
        g.lineTo(x + h * 1.8, 0);
        g.lineTo(x + h * 0.8, h);
        g.fill();
      }
      wear(g, w, h, rng, 2);
      return;
    }
    case 'board': {
      const back = s.back ?? 0x2f4f5f;
      const color = css(s.color ?? 0xf0e6cc);
      g.fillStyle = css(back);
      g.fillRect(0, 0, w, h);
      grime(g, w, h, rng, back);
      const b = Math.max(3, h * 0.045);
      g.strokeStyle = color;
      g.lineWidth = b * 0.7;
      g.strokeRect(b * 1.6, b * 1.6, w - b * 3.2, h - b * 3.2);
      lettering(g, s.text, w - b * 5, h, color, PLATE, 0.62, b * 2.5);
      scratches(g, w, h, rng, back);
      return;
    }
    case 'rug':
      rug(g, w, h, s.color ?? 0x9a2f26, s.back ?? 0xe0c48a, rng);
      return;
    case 'poster':
      poster(g, w, h, s, rng);
      return;
    case 'stain':
      stain(g, w, rng);
      return;
    case 'leak':
      leak(g, w, h, rng);
      return;
    case 'tracks':
      tracks(g, w, h, rng);
  }
}

/** Miękka plamka: podstawa wszystkich zabrudzeń. */
function blot(g: CanvasRenderingContext2D, x: number, y: number, r: number, color: number, a: number): void {
  const q = g.createRadialGradient(x, y, 0, x, y, r);
  q.addColorStop(0, css(color, a));
  q.addColorStop(0.6, css(color, a * 0.7));
  q.addColorStop(1, css(color, 0));
  g.fillStyle = q;
  g.fillRect(x - r, y - r, r * 2, r * 2);
}

/** Olej wsiąknięty w ziemię: ciemny środek, nierówny brzeg i krople dookoła. */
function stain(g: CanvasRenderingContext2D, w: number, rng: Rng): void {
  const c = w / 2;
  for (let i = 0; i < 46; i++) {
    const a = rng.range(0, 6.28), d = Math.sqrt(rng.next()) * w * 0.27;
    blot(g, c + Math.cos(a) * d, c + Math.sin(a) * d * 0.8, rng.range(w * 0.05, w * 0.17), 0x2a221a, 0.1);
  }
  for (let i = 0; i < 16; i++) {
    const a = rng.range(0, 6.28), d = rng.range(w * 0.2, w * 0.44);
    blot(g, c + Math.cos(a) * d, c + Math.sin(a) * d, rng.range(w * 0.008, w * 0.03), 0x241d16, 0.5);
  }
}

/** Zaciek: pasma rdzy i brudu o różnej długości, najmocniejsze u góry. */
function leak(g: CanvasRenderingContext2D, w: number, h: number, rng: Rng): void {
  for (let i = 0; i < 26; i++) {
    const x = w / 2 + rng.gauss() * w * 0.13, len = h * rng.range(0.25, 0.95), t = rng.range(1.5, 6);
    const rust = rng.chance(0.45);
    for (let y = 4; y < len; y += 3) {
      const k = 1 - y / len;
      blot(g, x + Math.sin(y * 0.045 + i) * 1.8, y + 6, t * (0.7 + 0.5 * k) + 1, rust ? 0x7a4526 : 0x3f3831, 0.075 * k ** 0.7 * Math.min(1, y / 16));
    }
  }
}

/** Dwa pasy bieżnika odciśnięte w piasku, przerywane i starte na końcach. */
function tracks(g: CanvasRenderingContext2D, w: number, h: number, rng: Rng): void {
  for (const y of [h * 0.14, h * 0.86]) {
    for (let x = 0; x < w; x += 5) {
      const end = Math.sin((Math.PI * x) / w), worn = rng.range(0.4, 1) * end;
      blot(g, x, y, h * 0.1, 0x6e5b41, 0.1 * worn);
      g.fillStyle = css(0x55452f, 0.32 * worn);
      for (const s of [-1, 1]) {
        g.save();
        g.translate(x, y + s * h * 0.035);
        g.rotate(s * 0.6);
        g.fillRect(-1.2, -h * 0.03, 2.4, h * 0.06);
        g.restore();
      }
    }
  }
}

/** Tekst z rysowanymi strzałkami; dopasowuje wielkość do pola. Znak nowej linii dzieli na wiersze. */
function lettering(g: CanvasRenderingContext2D, text: string, w: number, h: number, color: string, font: string, fill: number, ox = 0): void {
  const rows = text.split('\n');
  g.fillStyle = g.strokeStyle = color;
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  rows.forEach((row, i) => {
    const rh = h / rows.length;
    let size = rh * fill;
    const parts = row.split(/([←→↑↓])/).filter((p) => p.trim());
    const measure = (): number[] => {
      g.font = `900 ${size}px ${font}`;
      return parts.map((p) => (/[←→↑↓]/.test(p) ? size * 1.15 : g.measureText(p.trim()).width));
    };
    let ws = measure();
    const gap = (): number => size * 0.28 * (parts.length - 1);
    const total = ws.reduce((a, b) => a + b, 0) + gap();
    if (total > w * 0.94) {
      size *= (w * 0.94) / total;
      ws = measure();
    }
    let x = ox + (w - ws.reduce((a, b) => a + b, 0) - gap()) / 2;
    const y = rh * (i + 0.5);
    parts.forEach((p, k) => {
      if (/[←→↑↓]/.test(p)) arrow(g, x + ws[k] / 2, y, size, { '→': 0, '←': Math.PI, '↑': -Math.PI / 2, '↓': Math.PI / 2 }[p]!);
      else g.fillText(p.trim(), x, y + size * 0.04);
      x += ws[k] + size * 0.28;
    });
  });
}

function arrow(g: CanvasRenderingContext2D, x: number, y: number, s: number, a: number): void {
  g.save();
  g.translate(x, y);
  g.rotate(a);
  g.scale(s, s);
  g.beginPath();
  for (const [px, py] of [[-0.52, -0.11], [0.08, -0.11], [0.08, -0.34], [0.54, 0], [0.08, 0.34], [0.08, 0.11], [-0.52, 0.11]]) g.lineTo(px, py);
  g.closePath();
  g.fill();
  g.restore();
}

/** Zużycie farby: losowe dziury. */
function wear(g: CanvasRenderingContext2D, w: number, h: number, rng: Rng, k: number): void {
  g.globalCompositeOperation = 'destination-out';
  const n = Math.min(900, (w * h * k) / 160);
  for (let i = 0; i < n; i++) {
    g.fillStyle = `rgba(0,0,0,${rng.range(0.2, 0.9)})`;
    g.beginPath();
    g.arc(rng.range(0, w), rng.range(0, h), rng.range(0.6, Math.min(5, h * 0.06 + 1.4)), 0, 7);
    g.fill();
  }
  g.globalCompositeOperation = 'source-over';
}

function grime(g: CanvasRenderingContext2D, w: number, h: number, rng: Rng, back: number): void {
  for (let i = 0; i < 60; i++) {
    const r = rng.range(h * 0.08, h * 0.4);
    const x = rng.range(0, w), y = rng.range(0, h);
    const q = g.createRadialGradient(x, y, 0, x, y, r);
    q.addColorStop(0, css(mix(back, rng.chance(0.5) ? 0x000000 : 0xf5e6c8, 0.5), 0.16));
    q.addColorStop(1, css(back, 0));
    g.fillStyle = q;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
}

/** Odpryski lakieru: rdza na brzegach i drobne plamki. */
function scratches(g: CanvasRenderingContext2D, w: number, h: number, rng: Rng, back: number): void {
  for (let i = 0; i < (w * h) / 900; i++) {
    const edge = rng.chance(0.5);
    const x = rng.range(0, w), y = edge ? rng.pick([rng.range(0, h * 0.08), rng.range(h * 0.92, h)]) : rng.range(0, h);
    g.fillStyle = css(rng.chance(0.6) ? 0x6b4630 : mix(back, 0xd8c8a8, 0.6), rng.range(0.25, 0.8));
    g.beginPath();
    g.ellipse(x, y, rng.range(0.6, edge ? 5 : 2.4), rng.range(0.5, 2), rng.range(0, 3), 0, 7);
    g.fill();
  }
}

/** Dywan: bordiura, medaliony i frędzle na krótszych bokach. */
function rug(g: CanvasRenderingContext2D, w: number, h: number, color: number, back: number, rng: Rng): void {
  const long = w >= h;
  const f = Math.min(w, h) * 0.055;
  const [x0, y0, x1, y1] = long ? [f, 0, w - f, h] : [0, f, w, h - f];
  g.strokeStyle = css(mix(back, 0xffffff, 0.25), 0.9);
  g.lineWidth = 1.4;
  for (let i = 0; i < (long ? h : w); i += 3) {
    g.beginPath();
    if (long) {
      g.moveTo(rng.range(0, f * 0.4), i);
      g.lineTo(w - rng.range(0, f * 0.4), i);
    } else {
      g.moveTo(i, rng.range(0, f * 0.4));
      g.lineTo(i, h - rng.range(0, f * 0.4));
    }
    g.stroke();
  }
  const dark = mix(color, 0x101018, 0.5);
  const u = Math.min(w, h);
  const layers: [number, number][] = [[0, dark], [0.05, back], [0.075, color], [0.15, dark], [0.17, mix(color, back, 0.22)]];
  for (const [d, c] of layers) {
    g.fillStyle = css(c);
    g.fillRect(x0 + d * u, y0 + d * u, x1 - x0 - 2 * d * u, y1 - y0 - 2 * d * u);
  }
  // Romby w bordiurze.
  const rhomb = (x: number, y: number, rx: number, ry: number, c: number): void => {
    g.fillStyle = css(c);
    g.beginPath();
    g.moveTo(x - rx, y);
    g.lineTo(x, y - ry);
    g.lineTo(x + rx, y);
    g.lineTo(x, y + ry);
    g.fill();
  };
  const b = u * 0.112;
  for (let x = x0 + b * 1.6; x < x1 - b; x += b * 0.9) for (const y of [y0 + b, y1 - b]) rhomb(x, y, b * 0.28, b * 0.24, back);
  for (let y = y0 + b * 1.6; y < y1 - b; y += b * 0.9) for (const x of [x0 + b, x1 - b]) rhomb(x, y, b * 0.24, b * 0.28, back);
  const n = Math.max(1, Math.round((Math.max(w, h) / u) * 1.1));
  const len = (long ? x1 - x0 : y1 - y0) - u * 0.4;
  for (let i = 0; i < n; i++) {
    const t = u * 0.2 + ((i + 0.5) * len) / n;
    const [cx, cy] = long ? [x0 + t, (y0 + y1) / 2] : [(x0 + x1) / 2, y0 + t];
    const r = Math.min(len / n / 2, u * 0.28);
    rhomb(cx, cy, r, r, dark);
    rhomb(cx, cy, r * 0.82, r * 0.82, back);
    rhomb(cx, cy, r * 0.62, r * 0.62, color);
    rhomb(cx, cy, r * 0.3, r * 0.3, dark);
  }
  // Splot i kurz.
  g.fillStyle = 'rgba(0,0,0,0.07)';
  for (let y = 0; y < h; y += 2) g.fillRect(x0, y, x1 - x0, 1);
  for (let i = 0; i < 26; i++) {
    const r = rng.range(u * 0.05, u * 0.25), x = rng.range(0, w), y = rng.range(0, h);
    const q = g.createRadialGradient(x, y, 0, x, y, r);
    q.addColorStop(0, 'rgba(214,186,140,0.3)');
    q.addColorStop(1, 'rgba(214,186,140,0)');
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = q;
    g.fillRect(x - r, y - r, r * 2, r * 2);
    g.globalCompositeOperation = 'source-over';
  }
}

/** Plakat: słońce nad wydmami albo statek, pod spodem napis. */
function poster(g: CanvasRenderingContext2D, w: number, h: number, s: Sign, rng: Rng): void {
  const back = s.back ?? 0xe6d3a8, color = s.color ?? 0xb5452c;
  g.fillStyle = css(mix(back, 0xffffff, 0.35));
  g.fillRect(0, 0, w, h);
  g.fillStyle = css(back);
  g.fillRect(w * 0.06, h * 0.045, w * 0.88, h * 0.7);
  g.save();
  g.beginPath();
  g.rect(w * 0.06, h * 0.045, w * 0.88, h * 0.7);
  g.clip();
  g.fillStyle = css(color);
  g.beginPath();
  g.arc(w * 0.62, h * 0.3, w * 0.2, 0, 7);
  g.fill();
  for (let i = 0; i < 3; i++) {
    g.fillStyle = css(mix(color, 0x2b1a14, 0.25 + i * 0.25));
    const y = h * (0.46 + i * 0.1);
    g.beginPath();
    g.moveTo(0, h);
    g.lineTo(0, y + h * 0.05);
    g.quadraticCurveTo(w * (0.25 + 0.2 * i), y - h * 0.1, w * 0.55, y + h * 0.03);
    g.quadraticCurveTo(w * 0.8, y + h * 0.1, w, y - h * 0.02);
    g.lineTo(w, h);
    g.fill();
  }
  // Wieża na horyzoncie.
  g.fillStyle = css(0x2b1a14, 0.92);
  g.fillRect(w * 0.25, h * 0.24, w * 0.055, h * 0.3);
  g.fillRect(w * 0.228, h * 0.24, w * 0.1, h * 0.02);
  g.beginPath();
  g.arc(w * 0.278, h * 0.235, w * 0.036, Math.PI, 0);
  g.fill();
  g.restore();
  g.save();
  g.translate(0, h * 0.77);
  lettering(g, s.text, w, h * 0.2, css(0x2b1a14), PLATE, 0.62);
  g.restore();
  // Zagięcia, zacieki i oddarty róg.
  g.fillStyle = 'rgba(60,40,20,0.1)';
  for (let i = 0; i < 5; i++) g.fillRect(rng.range(0, w), 0, rng.range(2, w * 0.06), h);
  g.fillRect(0, h * 0.5, w, 1.5);
  g.globalCompositeOperation = 'destination-out';
  g.fillStyle = '#000';
  g.beginPath();
  g.moveTo(w, 0);
  g.lineTo(w * rng.range(0.7, 0.86), 0);
  g.lineTo(w * 0.9, h * 0.07);
  g.lineTo(w, h * rng.range(0.1, 0.2));
  g.fill();
  g.globalCompositeOperation = 'source-over';
}
