/** Proceduralne tekstury (CanvasTexture): albedo + mapa normalnych z mapy wysokości. Zero plików. */
import { CanvasTexture, RepeatWrapping, SRGBColorSpace, type Texture } from 'three';
import { Rng } from '../engine/math';
import type { TexName } from './MapData';

export interface TexSet {
  map: Texture;
  normal: Texture;
  roughness: number;
  metalness: number;
  /** Ile metrów świata pokrywa jeden kafel. */
  scale: number;
  normalScale: number;
}

const SIZE = 512;

interface Pen {
  c: CanvasRenderingContext2D;
  h: CanvasRenderingContext2D;
  rng: Rng;
  s: number;
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  return [el, el.getContext('2d', { willReadFrequently: true })!];
}

/** Kafelkowalny szum wartości; zwraca pole float 0..1. */
function noiseField(size: number, cells: number, octaves: number, rng: Rng, gain = 0.5): Float32Array {
  const out = new Float32Array(size * size);
  let amp = 1;
  let sum = 0;
  for (let o = 0; o < octaves; o++) {
    const n = cells << o;
    if (n > size / 2) break;
    const g = new Float32Array(n * n);
    for (let i = 0; i < g.length; i++) g[i] = rng.next();
    const k = n / size;
    for (let y = 0; y < size; y++) {
      const fy = y * k;
      const y0 = Math.floor(fy);
      let ty = fy - y0;
      ty = ty * ty * (3 - 2 * ty);
      const r0 = (y0 % n) * n;
      const r1 = ((y0 + 1) % n) * n;
      for (let x = 0; x < size; x++) {
        const fx = x * k;
        const x0 = Math.floor(fx);
        let tx = fx - x0;
        tx = tx * tx * (3 - 2 * tx);
        const a = x0 % n;
        const b = (x0 + 1) % n;
        const v = (g[r0 + a] * (1 - tx) + g[r0 + b] * tx) * (1 - ty) + (g[r1 + a] * (1 - tx) + g[r1 + b] * tx) * ty;
        out[y * size + x] += v * amp;
      }
    }
    sum += amp;
    amp *= gain;
  }
  for (let i = 0; i < out.length; i++) out[i] /= sum;
  return out;
}

function gray(v: number, a = 1): string {
  const g = Math.round(Math.max(0, Math.min(1, v)) * 255);
  return `rgba(${g},${g},${g},${a})`;
}

/** Nakłada szum na albedo (mnożnik) i wysokość (dodatek). */
function grain(p: Pen, field: Float32Array, albedo: number, height: number): void {
  const s = p.s;
  const ci = p.c.getImageData(0, 0, s, s);
  const hi = p.h.getImageData(0, 0, s, s);
  for (let i = 0; i < field.length; i++) {
    const n = field[i] - 0.5;
    const m = 1 + n * albedo;
    const j = i * 4;
    ci.data[j] *= m;
    ci.data[j + 1] *= m;
    ci.data[j + 2] *= m;
    const h = n * height * 255;
    hi.data[j] += h;
    hi.data[j + 1] += h;
    hi.data[j + 2] += h;
  }
  p.c.putImageData(ci, 0, 0);
  p.h.putImageData(hi, 0, 0);
}

function wrapped(s: number, x: number, y: number, r: number, fn: (x: number, y: number) => void): void {
  for (const dx of x < r ? [0, s] : x > s - r ? [0, -s] : [0])
    for (const dy of y < r ? [0, s] : y > s - r ? [0, -s] : [0]) fn(x + dx, y + dy);
}

function blotches(p: Pen, n: number, rMin: number, rMax: number, color: string, alpha: number): void {
  for (let i = 0; i < n; i++) {
    const x = p.rng.range(0, p.s);
    const y = p.rng.range(0, p.s);
    const r = p.rng.range(rMin, rMax);
    wrapped(p.s, x, y, r, (cx, cy) => {
      const g = p.c.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, `rgba(${color},${alpha})`);
      g.addColorStop(1, `rgba(${color},0)`);
      p.c.fillStyle = g;
      p.c.fillRect(cx - r, cy - r, r * 2, r * 2);
    });
  }
}

function cracks(p: Pen, n: number, dark: number, len = 14): void {
  p.c.lineCap = p.h.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    let x = p.rng.range(20, p.s - 20);
    let y = p.rng.range(20, p.s - 20);
    let a = p.rng.range(0, Math.PI * 2);
    const w = p.rng.range(0.7, 1.8);
    for (let k = 0; k < len; k++) {
      const nx = x + Math.cos(a) * p.rng.range(5, 13);
      const ny = y + Math.sin(a) * p.rng.range(5, 13);
      for (const [ctx, st] of [
        [p.c, `rgba(60,42,24,${dark})`],
        [p.h, gray(0.1, 0.8)],
      ] as const) {
        ctx.strokeStyle = st;
        ctx.lineWidth = w;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(nx, ny);
        ctx.stroke();
      }
      x = nx;
      y = ny;
      a += p.rng.range(-0.6, 0.6);
      if (x < 4 || y < 4 || x > p.s - 4 || y > p.s - 4) break;
    }
  }
}

/** Mur z bloków; `rows`×`cols` na kafel, przesunięcie co drugi rząd. */
function masonry(p: Pen, rows: number, cols: number, gap: number, vary: number, base: [number, number, number], mortar: string): void {
  const { c, h, s, rng } = p;
  c.fillStyle = mortar;
  c.fillRect(0, 0, s, s);
  h.fillStyle = gray(0.22);
  h.fillRect(0, 0, s, s);
  const rh = s / rows;
  const cw = s / cols;
  for (let r = 0; r < rows; r++) {
    const off = r % 2 ? cw / 2 : 0;
    for (let k = 0; k < cols; k++) {
      const v = 1 + rng.range(-vary, vary);
      const hue = rng.range(-6, 6);
      const x = k * cw + off;
      const col = `rgb(${Math.min(255, base[0] * v + hue)},${Math.min(255, base[1] * v)},${Math.min(255, base[2] * v - hue)})`;
      const hv = 0.62 + rng.range(-0.1, 0.1);
      const jx = rng.range(0, gap * 0.6);
      const jy = rng.range(0, gap * 0.6);
      for (const dx of x + cw > s ? [0, -s] : [0]) {
        const rx = x + dx + gap / 2 + jx / 2;
        const ry = r * rh + gap / 2 + jy / 2;
        const rw = cw - gap - jx;
        const rrh = rh - gap - jy;
        c.fillStyle = col;
        c.beginPath();
        c.roundRect(rx, ry, rw, rrh, gap * 0.9);
        c.fill();
        c.fillStyle = 'rgba(255,240,210,0.16)';
        c.fillRect(rx + 2, ry, rw - 4, 2);
        c.fillStyle = 'rgba(40,24,10,0.2)';
        c.fillRect(rx + 2, ry + rrh - 2, rw - 4, 2);
        h.fillStyle = gray(hv);
        h.beginPath();
        h.roundRect(rx, ry, rw, rrh, gap * 0.9);
        h.fill();
      }
    }
  }
}

type Painter = (p: Pen) => void;

const PAINT: Record<TexName, { paint: Painter; rough: number; metal: number; scale: number; bump: number; nScale: number }> = {
  sand: {
    rough: 0.97, metal: 0, scale: 5, bump: 2.2, nScale: 0.7,
    paint: (p) => {
      p.c.fillStyle = 'rgb(222,194,146)';
      p.c.fillRect(0, 0, p.s, p.s);
      p.h.fillStyle = gray(0.5);
      p.h.fillRect(0, 0, p.s, p.s);
      blotches(p, 26, 40, 130, '176,140,92', 0.22);
      blotches(p, 20, 30, 110, '244,224,184', 0.25);
      grain(p, noiseField(p.s, 6, 5, p.rng, 0.6), 0.22, 0.6);
      grain(p, noiseField(p.s, 128, 2, p.rng), 0.22, 0.28);
      for (let i = 0; i < 260; i++) {
        const x = p.rng.range(3, p.s - 3);
        const y = p.rng.range(3, p.s - 3);
        const r = p.rng.range(0.7, 2.6);
        p.c.fillStyle = p.rng.chance(0.5) ? 'rgba(130,102,70,0.6)' : 'rgba(250,236,206,0.6)';
        p.c.beginPath();
        p.c.arc(x, y, r, 0, 7);
        p.c.fill();
        p.h.fillStyle = gray(0.85);
        p.h.beginPath();
        p.h.arc(x, y, r, 0, 7);
        p.h.fill();
      }
    },
  },
  sandstone: {
    rough: 0.92, metal: 0, scale: 4, bump: 2.6, nScale: 0.9,
    paint: (p) => {
      masonry(p, 10, 5, 4, 0.07, [226, 214, 190], 'rgb(166,146,118)');
      blotches(p, 14, 40, 120, '140,104,64', 0.17);
      grain(p, noiseField(p.s, 5, 6, p.rng, 0.62), 0.24, 0.24);
      grain(p, noiseField(p.s, 90, 2, p.rng), 0.13, 0.14);
      cracks(p, 7, 0.35);
    },
  },
  brick: {
    rough: 0.94, metal: 0, scale: 4, bump: 3, nScale: 1,
    paint: (p) => {
      masonry(p, 20, 9, 3.5, 0.1, [212, 192, 168], 'rgb(178,160,136)');
      blotches(p, 18, 30, 100, '118,74,40', 0.16);
      grain(p, noiseField(p.s, 6, 5, p.rng, 0.6), 0.25, 0.2);
      grain(p, noiseField(p.s, 100, 2, p.rng), 0.16, 0.18);
    },
  },
  plaster: {
    rough: 0.9, metal: 0, scale: 5, bump: 2.4, nScale: 0.8,
    paint: (p) => {
      // Najpierw cegła, potem tynk z ubytkami, przez które widać mur.
      masonry(p, 20, 10, 4, 0.12, [186, 140, 104], 'rgb(150,122,94)');
      const f = noiseField(p.s, 4, 5, p.rng, 0.55);
      const ci = p.c.getImageData(0, 0, p.s, p.s);
      const hi = p.h.getImageData(0, 0, p.s, p.s);
      for (let i = 0; i < f.length; i++) {
        const j = i * 4;
        const cut = (f[i] - 0.335) * 26;
        const k = Math.max(0, Math.min(1, cut));
        const edge = k > 0 && k < 1 ? 0.78 : 1;
        ci.data[j] = (ci.data[j] * (1 - k) + 228 * k) * edge;
        ci.data[j + 1] = (ci.data[j + 1] * (1 - k) + 208 * k) * edge;
        ci.data[j + 2] = (ci.data[j + 2] * (1 - k) + 174 * k) * edge;
        const h = hi.data[j] * 0.45 * (1 - k) + 185 * k;
        hi.data[j] = hi.data[j + 1] = hi.data[j + 2] = h;
      }
      p.c.putImageData(ci, 0, 0);
      p.h.putImageData(hi, 0, 0);
      blotches(p, 16, 30, 120, '150,112,70', 0.16);
      grain(p, noiseField(p.s, 8, 5, p.rng, 0.6), 0.18, 0.14);
      cracks(p, 9, 0.4, 18);
    },
  },
  concrete: {
    rough: 0.88, metal: 0, scale: 4, bump: 1.8, nScale: 0.7,
    paint: (p) => {
      p.c.fillStyle = 'rgb(206,196,176)';
      p.c.fillRect(0, 0, p.s, p.s);
      p.h.fillStyle = gray(0.6);
      p.h.fillRect(0, 0, p.s, p.s);
      blotches(p, 24, 40, 140, '140,122,96', 0.2);
      blotches(p, 14, 30, 90, '232,224,206', 0.24);
      grain(p, noiseField(p.s, 7, 6, p.rng, 0.6), 0.2, 0.3);
      grain(p, noiseField(p.s, 120, 2, p.rng), 0.14, 0.2);
      for (const ctx of [p.c, p.h]) {
        ctx.fillStyle = ctx === p.c ? 'rgba(90,74,54,0.5)' : gray(0.15);
        ctx.fillRect(0, 0, p.s, 3);
        ctx.fillRect(0, 0, 3, p.s);
        ctx.fillRect(0, p.s / 2, p.s, 3);
        ctx.fillRect(p.s / 2, 0, 3, p.s);
      }
      cracks(p, 10, 0.35, 20);
    },
  },
  tile: {
    rough: 0.82, metal: 0, scale: 4, bump: 2, nScale: 0.7,
    paint: (p) => {
      p.c.fillStyle = 'rgb(140,118,90)';
      p.c.fillRect(0, 0, p.s, p.s);
      p.h.fillStyle = gray(0.2);
      p.h.fillRect(0, 0, p.s, p.s);
      const n = 5;
      const w = p.s / n;
      for (let y = 0; y < n; y++)
        for (let x = 0; x < n; x++) {
          const v = 1 + p.rng.range(-0.09, 0.07);
          p.c.fillStyle = `rgb(${214 * v},${192 * v},${156 * v})`;
          p.c.beginPath();
          p.c.roundRect(x * w + 2, y * w + 2, w - 4, w - 4, 4);
          p.c.fill();
          p.h.fillStyle = gray(0.6 + p.rng.range(-0.08, 0.08));
          p.h.beginPath();
          p.h.roundRect(x * w + 2, y * w + 2, w - 4, w - 4, 4);
          p.h.fill();
        }
      blotches(p, 20, 30, 110, '170,134,88', 0.24);
      grain(p, noiseField(p.s, 6, 6, p.rng, 0.6), 0.2, 0.2);
      cracks(p, 9, 0.4);
    },
  },
  wood: {
    rough: 0.8, metal: 0, scale: 1, bump: 3, nScale: 0.9,
    paint: (p) => {
      const { c, h, s, rng } = p;
      planks(p, 6, [184, 134, 80]);
      const plank = (x: number, y: number, w: number, hh: number, rot = 0): void => {
        for (const ctx of [c, h]) {
          ctx.save();
          ctx.translate(x + w / 2, y + hh / 2);
          ctx.rotate(rot);
          if (ctx === c) {
            ctx.fillStyle = 'rgba(30,16,6,0.45)';
            ctx.fillRect(-w / 2 - 4, -hh / 2 - 4, w + 8, hh + 8);
            const v = rng.range(0.94, 1.08);
            ctx.fillStyle = `rgb(${204 * v},${152 * v},${94 * v})`;
          } else ctx.fillStyle = gray(0.86);
          ctx.fillRect(-w / 2, -hh / 2, w, hh);
          if (ctx === c) {
            ctx.strokeStyle = 'rgba(110,70,32,0.35)';
            ctx.lineWidth = 1.4;
            const along = w > hh;
            for (let i = 0; i < 7; i++) {
              const o = ((i + 0.5) / 7 - 0.5) * (along ? hh : w) + rng.range(-2, 2);
              ctx.beginPath();
              if (along) {
                ctx.moveTo(-w / 2, o);
                ctx.bezierCurveTo(-w / 6, o + rng.range(-5, 5), w / 6, o + rng.range(-5, 5), w / 2, o);
              } else {
                ctx.moveTo(o, -hh / 2);
                ctx.bezierCurveTo(o + rng.range(-5, 5), -hh / 6, o + rng.range(-5, 5), hh / 6, o, hh / 2);
              }
              ctx.stroke();
            }
          }
          ctx.restore();
        }
      };
      const b = s * 0.125;
      plank(s * 0.5 - s * 0.62, s * 0.5 - b * 0.45, s * 1.24, b * 0.9, -Math.PI / 4);
      plank(0, 0, s, b);
      plank(0, s - b, s, b);
      plank(0, 0, b, s);
      plank(s - b, 0, b, s);
      for (const [x, y] of [[0.5, 0.5], [0.06, 0.06], [0.94, 0.06], [0.06, 0.94], [0.94, 0.94], [0.06, 0.5], [0.94, 0.5], [0.5, 0.06], [0.5, 0.94]]) {
        c.fillStyle = 'rgba(38,30,26,0.9)';
        c.beginPath();
        c.arc(x * s, y * s, 6, 0, 7);
        c.fill();
        c.fillStyle = 'rgba(210,200,190,0.6)';
        c.beginPath();
        c.arc(x * s - 2, y * s - 2, 2, 0, 7);
        c.fill();
      }
      grain(p, noiseField(s, 6, 5, rng, 0.6), 0.28, 0.14);
    },
  },
  planks: {
    rough: 0.82, metal: 0, scale: 1.6, bump: 3, nScale: 0.9,
    paint: (p) => {
      planks(p, 6, [214, 204, 188]);
      grain(p, noiseField(p.s, 5, 6, p.rng, 0.62), 0.42, 0.16);
    },
  },
  metal: {
    rough: 0.55, metal: 0.45, scale: 1, bump: 2.4, nScale: 0.7,
    paint: (p) => {
      const { c, h, s, rng } = p;
      c.fillStyle = 'rgb(204,204,200)';
      c.fillRect(0, 0, s, s);
      h.fillStyle = gray(0.55);
      h.fillRect(0, 0, s, s);
      for (const ctx of [c, h]) {
        ctx.lineWidth = s * 0.05;
        ctx.strokeStyle = ctx === c ? 'rgb(176,176,172)' : gray(0.85);
        ctx.strokeRect(s * 0.03, s * 0.03, s * 0.94, s * 0.94);
        ctx.lineWidth = 6;
        ctx.strokeStyle = ctx === c ? 'rgba(70,70,70,0.5)' : gray(0.2);
        ctx.strokeRect(s * 0.075, s * 0.075, s * 0.85, s * 0.85);
        ctx.fillStyle = ctx === c ? 'rgba(90,90,90,0.45)' : gray(0.25);
        ctx.fillRect(s * 0.08, s * 0.49, s * 0.84, 7);
      }
      for (let i = 0; i < 8; i++)
        for (const [x, y] of [[0.03, i / 7], [0.97, i / 7], [i / 7, 0.03], [i / 7, 0.97]]) {
          const px = Math.max(12, Math.min(s - 12, x * s));
          const py = Math.max(12, Math.min(s - 12, y * s));
          c.fillStyle = 'rgba(96,94,90,0.9)';
          c.beginPath();
          c.arc(px, py, 5, 0, 7);
          c.fill();
          h.fillStyle = gray(1);
          h.beginPath();
          h.arc(px, py, 5, 0, 7);
          h.fill();
        }
      blotches(p, 14, 14, 60, '128,72,34', 0.42);
      scratches(p, 60);
      grain(p, noiseField(s, 8, 5, rng, 0.6), 0.22, 0.06);
    },
  },
  container: {
    rough: 0.6, metal: 0.35, scale: 2, bump: 5, nScale: 1.1,
    paint: (p) => {
      const { c, h, s, rng } = p;
      const n = 8;
      const w = s / n;
      for (let i = 0; i < n; i++) {
        for (let x = 0; x < w; x++) {
          const t = x / w;
          const height = t < 0.35 ? 1 : t < 0.5 ? 1 - (t - 0.35) / 0.15 : t < 0.85 ? 0 : (t - 0.85) / 0.15;
          h.fillStyle = gray(0.2 + height * 0.6);
          h.fillRect(i * w + x, 0, 1.5, s);
          const shade = 0.8 + height * 0.2;
          c.fillStyle = `rgb(${222 * shade},${222 * shade},${218 * shade})`;
          c.fillRect(i * w + x, 0, 1.5, s);
        }
      }
      blotches(p, 16, 10, 50, '122,66,32', 0.45);
      for (let i = 0; i < 14; i++) {
        const x = rng.range(0, s);
        const y = rng.range(0, s * 0.6);
        const g = c.createLinearGradient(0, y, 0, y + 150);
        g.addColorStop(0, 'rgba(110,58,28,0.4)');
        g.addColorStop(1, 'rgba(110,58,28,0)');
        c.fillStyle = g;
        c.fillRect(x, y, rng.range(2, 6), 150);
      }
      scratches(p, 40);
      grain(p, noiseField(s, 7, 5, rng, 0.6), 0.22, 0.03);
    },
  },
  cloth: {
    rough: 0.95, metal: 0, scale: 1.2, bump: 1.6, nScale: 0.8,
    paint: (p) => {
      const { c, h, s, rng } = p;
      c.fillStyle = 'rgb(224,218,204)';
      c.fillRect(0, 0, s, s);
      h.fillStyle = gray(0.5);
      h.fillRect(0, 0, s, s);
      for (let i = 0; i < s; i += 4) {
        c.fillStyle = `rgba(90,70,50,${0.1 + (i % 8 ? 0.06 : 0)})`;
        c.fillRect(i, 0, 2, s);
        c.fillRect(0, i, s, 2);
        h.fillStyle = gray(0.8, 0.4);
        h.fillRect(i, 0, 2, s);
        h.fillRect(0, i, s, 2);
      }
      blotches(p, 14, 30, 110, '130,100,64', 0.2);
      grain(p, noiseField(s, 6, 5, rng, 0.6), 0.25, 0.25);
    },
  },
  glass: {
    rough: 0.18, metal: 0.2, scale: 1, bump: 0.6, nScale: 0.3,
    paint: (p) => {
      const { c, h, s } = p;
      const g = c.createLinearGradient(0, 0, s, s);
      g.addColorStop(0, 'rgb(190,214,226)');
      g.addColorStop(0.45, 'rgb(120,142,152)');
      g.addColorStop(0.5, 'rgb(214,232,240)');
      g.addColorStop(1, 'rgb(96,112,122)');
      c.fillStyle = g;
      c.fillRect(0, 0, s, s);
      h.fillStyle = gray(0.4);
      h.fillRect(0, 0, s, s);
      for (const ctx of [c, h]) {
        ctx.fillStyle = ctx === c ? 'rgb(255,250,240)' : gray(0.9);
        const w = s * 0.06;
        ctx.fillRect(0, 0, s, w);
        ctx.fillRect(0, s - w, s, w);
        ctx.fillRect(0, 0, w, s);
        ctx.fillRect(s - w, 0, w, s);
        ctx.fillRect(s / 2 - w / 2, 0, w, s);
        ctx.fillRect(0, s * 0.45, s, w * 0.8);
      }
    },
  },
};

function planks(p: Pen, n: number, base: [number, number, number]): void {
  const { c, h, s, rng } = p;
  const w = s / n;
  for (let i = 0; i < n; i++) {
    const v = rng.range(0.86, 1.06);
    c.fillStyle = `rgb(${base[0] * v},${base[1] * v},${base[2] * v})`;
    c.fillRect(i * w, 0, w, s);
    h.fillStyle = gray(0.55 + rng.range(-0.05, 0.05));
    h.fillRect(i * w, 0, w, s);
    c.strokeStyle = 'rgba(70,40,18,0.3)';
    c.lineWidth = 1.5;
    for (let k = 0; k < 6; k++) {
      const x = i * w + ((k + 0.5) / 6) * w;
      c.beginPath();
      c.moveTo(x, 0);
      c.bezierCurveTo(x + rng.range(-7, 7), s * 0.33, x + rng.range(-7, 7), s * 0.66, x, s);
      c.stroke();
    }
    if (rng.chance(0.6)) {
      const kx = i * w + w * rng.range(0.3, 0.7);
      const ky = rng.range(30, s - 30);
      for (let r = 9; r > 1; r -= 2.5) {
        c.strokeStyle = 'rgba(64,34,14,0.5)';
        c.beginPath();
        c.ellipse(kx, ky, r * 0.7, r, 0, 0, 7);
        c.stroke();
      }
    }
    c.fillStyle = 'rgba(26,14,6,0.8)';
    c.fillRect(i * w - 1.5, 0, 3, s);
    h.fillStyle = gray(0.02);
    h.fillRect(i * w - 2, 0, 4, s);
  }
  c.fillStyle = 'rgba(26,14,6,0.8)';
  c.fillRect(s - 1.5, 0, 1.5, s);
}

function scratches(p: Pen, n: number): void {
  for (let i = 0; i < n; i++) {
    const x = p.rng.range(0, p.s);
    const y = p.rng.range(0, p.s);
    const a = p.rng.range(-0.5, 0.5) + (p.rng.chance(0.3) ? Math.PI / 2 : 0);
    const l = p.rng.range(8, 60);
    p.c.strokeStyle = p.rng.chance(0.5) ? 'rgba(250,250,245,0.35)' : 'rgba(60,40,30,0.3)';
    p.c.lineWidth = p.rng.range(0.6, 1.6);
    p.c.beginPath();
    p.c.moveTo(x, y);
    p.c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    p.c.stroke();
  }
}

function normalFrom(h: CanvasRenderingContext2D, s: number, strength: number): HTMLCanvasElement {
  const src = h.getImageData(0, 0, s, s).data;
  const [el, ctx] = canvas(s, s);
  const out = ctx.createImageData(s, s);
  const at = (x: number, y: number): number => src[(((y + s) % s) * s + ((x + s) % s)) * 4] / 255;
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      const l = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const i = (y * s + x) * 4;
      out.data[i] = (dx * l * 0.5 + 0.5) * 255;
      out.data[i + 1] = (dy * l * 0.5 + 0.5) * 255;
      out.data[i + 2] = (l * 0.5 + 0.5) * 255;
      out.data[i + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
  return el;
}

export function createTextures(anisotropy: number): Record<TexName, TexSet> {
  const out = {} as Record<TexName, TexSet>;
  let seed = 11;
  for (const name of Object.keys(PAINT) as TexName[]) {
    const def = PAINT[name];
    const [cEl, c] = canvas(SIZE, SIZE);
    const [, h] = canvas(SIZE, SIZE);
    def.paint({ c, h, rng: new Rng(seed++ * 7919), s: SIZE });
    const map = new CanvasTexture(cEl);
    map.colorSpace = SRGBColorSpace;
    const normal = new CanvasTexture(normalFrom(h, SIZE, def.bump));
    for (const t of [map, normal]) {
      t.wrapS = t.wrapT = RepeatWrapping;
      t.anisotropy = anisotropy;
    }
    out[name] = { map, normal, roughness: def.rough, metalness: def.metal, scale: def.scale, normalScale: def.nScale };
  }
  return out;
}

/** Napisy i symbole malowane sprayem na ścianach i podłodze. */
export function createSignTexture(text: string, w: number, h: number, flat: boolean): CanvasTexture {
  const px = 256;
  const [el, c] = canvas(px * (w / h), px);
  const rng = new Rng(text.charCodeAt(0) * 31 + text.length);
  c.clearRect(0, 0, el.width, px);
  const color = flat ? 'rgba(196,60,38,0.85)' : 'rgba(150,40,28,0.92)';
  c.fillStyle = color;
  c.strokeStyle = color;
  if (flat) {
    c.lineWidth = 16;
    c.beginPath();
    c.arc(px / 2, px / 2, px * 0.43, 0, 7);
    c.stroke();
  }
  c.font = `900 ${flat ? px * 0.62 : px * 0.72}px "Arial Black", Impact, sans-serif`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText(text, el.width / 2, px * 0.53, el.width * 0.94);
  // Zużycie farby: losowe dziury.
  c.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 420; i++) {
    c.fillStyle = `rgba(0,0,0,${rng.range(0.2, 0.9)})`;
    c.beginPath();
    c.arc(rng.range(0, el.width), rng.range(0, px), rng.range(0.6, 5), 0, 7);
    c.fill();
  }
  const t = new CanvasTexture(el);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Miękka cząsteczka: dym, kurz, krew. */
export function createPuffTexture(kind: 'soft' | 'smoke' | 'spark' | 'flash'): CanvasTexture {
  const s = 128;
  const [el, c] = canvas(s, s);
  const rng = new Rng(kind.length * 97);
  if (kind === 'smoke') {
    const f = noiseField(s, 4, 5, rng, 0.6);
    const img = c.createImageData(s, s);
    for (let y = 0; y < s; y++)
      for (let x = 0; x < s; x++) {
        const d = Math.hypot(x - s / 2, y - s / 2) / (s / 2);
        const n = f[y * s + x];
        const a = Math.max(0, Math.min(1, (1 - d) * 2.2 - (1 - n) * 0.9));
        const i = (y * s + x) * 4;
        const v = 200 + n * 55;
        img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
        img.data[i + 3] = a * 255;
      }
    c.putImageData(img, 0, 0);
  } else if (kind === 'flash') {
    c.translate(s / 2, s / 2);
    for (let i = 0; i < 9; i++) {
      c.rotate((Math.PI * 2) / 9 + rng.range(-0.15, 0.15));
      const len = s * rng.range(0.28, 0.49);
      const g = c.createLinearGradient(0, 0, len, 0);
      g.addColorStop(0, 'rgba(255,240,190,0.95)');
      g.addColorStop(1, 'rgba(255,150,40,0)');
      c.fillStyle = g;
      c.beginPath();
      c.moveTo(0, -s * 0.07);
      c.lineTo(len, 0);
      c.lineTo(0, s * 0.07);
      c.fill();
    }
    const g = c.createRadialGradient(0, 0, 0, 0, 0, s * 0.24);
    g.addColorStop(0, 'rgba(255,255,240,1)');
    g.addColorStop(1, 'rgba(255,190,80,0)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, s * 0.24, 0, 7);
    c.fill();
  } else {
    const g = c.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(kind === 'spark' ? 0.25 : 0.45, kind === 'spark' ? 'rgba(255,255,255,0.6)' : 'rgba(255,255,255,0.5)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, s, s);
  }
  const t = new CanvasTexture(el);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** Atlas dziur po kulach 2×2: beton, drewno, metal, krew. */
export function createDecalAtlas(): CanvasTexture {
  const s = 128;
  const [el, c] = canvas(s * 2, s * 2);
  const rng = new Rng(4242);
  const hole = (ox: number, oy: number, rim: string, core: string, r: number, chips: string, n: number): void => {
    c.save();
    c.translate(ox + s / 2, oy + s / 2);
    for (let i = 0; i < n; i++) {
      const a = rng.range(0, 7);
      const d = rng.range(r * 0.8, r * 2.4);
      c.fillStyle = chips;
      c.beginPath();
      c.ellipse(Math.cos(a) * d, Math.sin(a) * d, rng.range(2, 8), rng.range(1.5, 4), a, 0, 7);
      c.fill();
    }
    let g = c.createRadialGradient(0, 0, r * 0.4, 0, 0, r * 2.2);
    g.addColorStop(0, rim);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, r * 2.2, 0, 7);
    c.fill();
    g = c.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, core);
    g.addColorStop(0.8, core);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, r, 0, 7);
    c.fill();
    c.restore();
  };
  hole(0, 0, 'rgba(92,74,54,0.75)', 'rgba(22,16,12,0.98)', 17, 'rgba(236,222,196,0.75)', 26);
  hole(s, 0, 'rgba(94,54,24,0.75)', 'rgba(24,12,5,0.98)', 15, 'rgba(226,182,120,0.85)', 20);
  hole(0, s, 'rgba(196,196,200,0.85)', 'rgba(14,14,16,1)', 13, 'rgba(230,230,235,0.5)', 9);
  c.save();
  c.translate(s * 1.5, s * 1.5);
  for (let i = 0; i < 44; i++) {
    const a = rng.range(0, 7);
    const d = Math.pow(rng.next(), 1.6) * s * 0.42;
    c.fillStyle = `rgba(${rng.int(96, 130)},${rng.int(6, 16)},${rng.int(8, 16)},${rng.range(0.5, 0.95)})`;
    c.beginPath();
    c.arc(Math.cos(a) * d, Math.sin(a) * d, rng.range(1.5, 11) * (1 - d / s), 0, 7);
    c.fill();
  }
  c.restore();
  const t = new CanvasTexture(el);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
