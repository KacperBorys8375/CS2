/** Drobne tekstury rysowane na płótnie: cząsteczki i dziury po kulach. Napisy mapy są w SignAtlas, a materiały maluje SurfaceBaker. */
import { CanvasTexture, SRGBColorSpace } from 'three';
import { Rng } from '../engine/math';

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
