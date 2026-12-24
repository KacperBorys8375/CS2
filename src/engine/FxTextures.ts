/** Atlasy cząsteczek i śladów rysowane na płótnie przy starcie gry. Oba mają siatkę 4×4. */
import { CanvasTexture, SRGBColorSpace } from 'three';
import { Rng, clamp } from './math';

/** Pola atlasu cząsteczek. */
export const CELL = {
  puff: [0, 1, 2],
  soft: 3,
  star: [4, 5, 6],
  glare: 7,
  chip: [8, 9],
  splinter: 10,
  mist: 11,
  fire: [12, 13],
  ring: 14,
  jet: 15,
} as const;

/** Pola atlasu śladów. */
export const DECAL = {
  stone: [0, 1, 2],
  wood: [3, 4],
  metal: [5, 6],
  blood: [8, 9, 10],
  pool: 11,
  scorch: [12, 13],
  burn: [14, 15],
} as const;

type Ctx = CanvasRenderingContext2D;

function atlas(size: number): [HTMLCanvasElement, Ctx, (cell: number, draw: (s: number) => void) => void] {
  const el = document.createElement('canvas');
  el.width = el.height = size;
  const c = el.getContext('2d', { willReadFrequently: true })!;
  const s = size / 4;
  const at = (cell: number, draw: (s: number) => void): void => {
    c.save();
    c.beginPath();
    c.rect((cell % 4) * s, (3 - (cell >> 2)) * s, s, s);
    c.clip();
    c.translate(((cell % 4) + 0.5) * s, (3 - (cell >> 2) + 0.5) * s);
    draw(s);
    c.restore();
  };
  return [el, c, at];
}

/** Kilka oktaw szumu wartości w kwadracie n×n, 0..1. */
function fbm(n: number, cells: number, oct: number, rng: Rng): Float32Array {
  const out = new Float32Array(n * n);
  let amp = 1;
  let sum = 0;
  for (let o = 0; o < oct; o++, cells *= 2, amp *= 0.55) {
    const g = Float32Array.from({ length: (cells + 1) ** 2 }, () => rng.next());
    sum += amp;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const fx = (x / n) * cells, fy = (y / n) * cells;
        const ix = Math.floor(fx), iy = Math.floor(fy);
        let tx = fx - ix, ty = fy - iy;
        tx *= tx * (3 - 2 * tx);
        ty *= ty * (3 - 2 * ty);
        const k = iy * (cells + 1) + ix;
        out[y * n + x] += amp * ((g[k] * (1 - tx) + g[k + 1] * tx) * (1 - ty) + (g[k + cells + 1] * (1 - tx) + g[k + cells + 2] * tx) * ty);
      }
  }
  for (let i = 0; i < out.length; i++) out[i] /= sum;
  return out;
}

/** Wypełnia pole pikselami z funkcji (d = odległość od środka 0..1, i = indeks szumu). */
function paint(c: Ctx, cell: number, s: number, fn: (x: number, y: number, d: number, i: number) => [number, number, number, number]): void {
  const img = c.createImageData(s, s);
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      const i = y * s + x;
      const dx = (x + 0.5) / (s / 2) - 1, dy = (y + 0.5) / (s / 2) - 1;
      const [r, g, b, a] = fn(dx, dy, Math.hypot(dx, dy), i);
      img.data[i * 4] = r * 255;
      img.data[i * 4 + 1] = g * 255;
      img.data[i * 4 + 2] = b * 255;
      img.data[i * 4 + 3] = clamp(a, 0, 1) * 255;
    }
  c.putImageData(img, (cell % 4) * s, (3 - (cell >> 2)) * s);
}

function polygon(c: Ctx, rng: Rng, r: number, n: number, squash: number): void {
  c.beginPath();
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 6.283 + rng.range(-0.25, 0.25);
    const k = r * rng.range(0.6, 1);
    c.lineTo(Math.cos(a) * k, Math.sin(a) * k * squash);
  }
  c.closePath();
  c.fill();
}

export function createParticleAtlas(): CanvasTexture {
  const [el, c, at] = atlas(512);
  const S = 128;
  const rng = new Rng(9091);

  CELL.puff.forEach((cell, k) => {
    const f = fbm(S, k === 2 ? 7 : 4, 5, rng);
    paint(c, cell, S, (_x, y, d, i) => {
      const n = f[i];
      const a = clamp((1 - d) * 2.1 - (1 - n) * (k === 2 ? 1.9 : 1.35), 0, 1) * (1 - d * d);
      const v = clamp(0.68 + n * 0.4 - y * 0.08, 0, 1);
      return [v, v, v, Math.max(0, a)];
    });
  });
  paint(c, CELL.soft, S, (_x, _y, d) => [1, 1, 1, Math.pow(clamp(1 - d, 0, 1), 1.7)]);

  // Błyski wylotowe: nieregularne płatki i jasne jądro.
  CELL.star.forEach((cell, k) => {
    const petals = [5, 4, 7][k];
    const len = Array.from({ length: petals }, () => rng.range(0.55, 1));
    const wide = Array.from({ length: petals }, () => rng.range(0.16, 0.3));
    const turn = rng.range(0, 6);
    const f = fbm(S, 6, 4, rng);
    paint(c, cell, S, (x, y, d, i) => {
      let v = Math.pow(clamp(1 - d / 0.42, 0, 1), 1.4) * 1.3;
      const ang = Math.atan2(y, x);
      for (let q = 0; q < petals; q++) {
        let da = Math.abs(ang - (turn + (q / petals) * 6.283 + (len[q] - 0.75)));
        da = Math.abs(((da + Math.PI) % 6.283) - Math.PI);
        const w = wide[q] * (1.25 - d / len[q]);
        if (w > 0) v = Math.max(v, clamp(1 - da / w, 0, 1) * clamp(1 - d / len[q], 0, 1) * 1.5);
      }
      v = clamp(v * (0.55 + f[i] * 0.9), 0, 1);
      return [1, 0.55 + 0.45 * v, 0.2 + 0.8 * v * v, v];
    });
  });
  paint(c, CELL.glare, S, (_x, _y, d) => {
    const v = Math.pow(clamp(1 - d, 0, 1), 3) + 0.6 * Math.pow(clamp(1 - d / 0.3, 0, 1), 1.5);
    return [1, 0.9, 0.75, clamp(v, 0, 1)];
  });

  CELL.chip.forEach((cell) => at(cell, (s) => {
    c.fillStyle = '#d8d8d8';
    polygon(c, rng, s * 0.4, 6, 0.7);
    c.fillStyle = '#8c8c8c';
    c.translate(s * 0.05, s * 0.08);
    polygon(c, rng, s * 0.26, 5, 0.6);
  }));
  at(CELL.splinter, (s) => {
    for (const [w, h, col] of [[0.46, 0.055, '#e8e8e8'], [0.34, 0.03, '#909090']] as const) {
      c.fillStyle = col;
      c.beginPath();
      c.moveTo(-s * w, -s * h * 0.4);
      c.lineTo(s * w * 0.5, -s * h);
      c.lineTo(s * w, 0);
      c.lineTo(s * w * 0.3, s * h);
      c.closePath();
      c.fill();
    }
  });
  const f = fbm(S, 9, 4, rng);
  paint(c, CELL.mist, S, (_x, _y, d, i) => {
    const n = f[i];
    return [0.8 + n * 0.2, 0.8, 0.8, clamp((1 - d) * 1.5 - (1 - n) * 1.75 + 0.25, 0, 1) * 1.8 * clamp((1 - d) * 3, 0, 1)];
  });

  CELL.fire.forEach((cell) => {
    const g = fbm(S, 5, 5, rng);
    paint(c, cell, S, (_x, _y, d, i) => {
      const v = clamp((1 - d) * 1.9 - (1 - g[i]) * 1.45, 0, 1);
      return [1, clamp(0.3 + v * 0.75, 0, 1), clamp(v * v * 1.1 - 0.15, 0, 1), Math.pow(v, 0.8)];
    });
  });
  paint(c, CELL.ring, S, (_x, _y, d) => [1, 1, 1, Math.pow(clamp(1 - Math.abs(d - 0.8) / 0.18, 0, 1), 2)]);
  // Struga gazów wzdłuż lufy (oś x).
  paint(c, CELL.jet, S, (x, y, _d, i) => {
    const t = (x + 1) / 2;
    const w = 0.55 * Math.sin(Math.PI * Math.pow(t, 0.6)) * (0.6 + f[i] * 0.7);
    const v = w > 0.01 ? clamp(1 - Math.abs(y) / w, 0, 1) * (1 - t * 0.6) : 0;
    return [1, 0.5 + 0.5 * v, 0.15 + 0.75 * v * v, v];
  });

  const t = new CanvasTexture(el);
  t.colorSpace = SRGBColorSpace;
  return t;
}

export function createDecals(): CanvasTexture {
  const [el, c, at] = atlas(1024);
  const S = 256;
  const rng = new Rng(4242);
  const disc = (r: number, stops: [number, string][]): void => {
    const g = c.createRadialGradient(0, 0, 0, 0, 0, r);
    for (const [k, col] of stops) g.addColorStop(k, col);
    c.fillStyle = g;
    c.beginPath();
    c.arc(0, 0, r, 0, 7);
    c.fill();
  };

  // Odprysk w kamieniu i tynku: wykruszony krater z jasnym, świeżym przełomem, otwór i pył osiadły dookoła.
  // Ślady są obracane losowo, więc nie ma w nich kierunkowego światła, tylko zacienienie wgłębienia.
  DECAL.stone.forEach((cell) => {
    const big = fbm(S, 5, 4, rng), fine = fbm(S, 26, 3, rng);
    const cracks = Array.from({ length: 5 }, () => ({ a: rng.range(-3.14, 3.14), len: rng.range(0.4, 0.8), bend: rng.range(-0.6, 0.6) }));
    paint(c, cell, S, (x, y, d, i) => {
      // Odległość zniekształcona szumem: krater ma postrzępiony, niesymetryczny brzeg.
      const e = d + (big[i] - 0.5) * 0.34 + (fine[i] - 0.5) * 0.09;
      const RIM = 0.32;
      if (e < RIM) {
        const deep = 1 - e / RIM;
        const facet = 0.62 + 0.8 * (fine[i] - 0.1) + 0.5 * (big[i] - 0.5);
        const hole = clamp((deep - 0.66) / 0.1, 0, 1);
        const v = clamp((0.98 - 0.52 * deep) * facet, 0.05, 1) * (1 - hole * 0.94);
        return [v, v * 0.9, v * 0.73, clamp((RIM - e) / 0.03, 0, 1) * 0.95];
      }
      let crack = 0;
      const ang = Math.atan2(y, x);
      for (const { a, len, bend } of cracks) {
        let da = Math.abs(ang - a - bend * d - (big[i] - 0.5) * 0.7);
        da = Math.min(da, 6.283 - da);
        if (d < len) crack = Math.max(crack, clamp(1 - (da * d) / (0.012 * (1.1 - d / len)), 0, 1));
      }
      if (crack > 0.05) return [0.2, 0.16, 0.11, crack * 0.6];
      const dust = clamp(1 - (e - RIM) / 0.4, 0, 1) ** 2 * clamp(fine[i] * 2 - 0.6, 0, 1);
      return [0.9, 0.83, 0.68, dust * 0.4];
    });
  });

  DECAL.wood.forEach((cell) => at(cell, (s) => {
    disc(s * 0.24, [[0, 'rgba(40,22,10,0.55)'], [1, 'rgba(40,22,10,0)']]);
    // Drzazgi wzdłuż słojów.
    for (let i = 0; i < 26; i++) {
      const y = rng.range(-0.1, 0.1) * s;
      const x = rng.range(0.05, 0.3) * s * (rng.chance(0.5) ? 1 : -1);
      c.fillStyle = rng.chance(0.6) ? `rgba(228,186,126,${rng.range(0.5, 0.95)})` : 'rgba(120,76,38,0.7)';
      c.beginPath();
      c.moveTo(0, y - 2);
      c.lineTo(x, y + rng.range(-3, 3));
      c.lineTo(0, y + 3);
      c.fill();
    }
    c.fillStyle = 'rgba(18,9,4,0.98)';
    polygon(c, rng, s * 0.085, 9, 0.8);
  }));

  // Blacha: wgniecenie, przebity otwór z wywiniętym jasnym brzegiem i odpryśnięta farba do gołego metalu.
  DECAL.metal.forEach((cell) => {
    const f = fbm(S, 8, 4, rng);
    const chip = Array.from({ length: 18 }, () => rng.range(0.24, 0.42));
    paint(c, cell, S, (x, y, d, i) => {
      const n = f[i];
      const q = ((Math.atan2(y, x) / 6.283 + 1) % 1) * 18;
      const k = Math.floor(q), u = q - k;
      const bare = (chip[k] * (1 - u) + chip[(k + 1) % 18] * u) * (0.7 + 0.6 * n);
      const hole = 0.125 * (0.88 + 0.24 * n);
      if (d < hole) return [0.03, 0.03, 0.035, 1];
      if (d < hole + 0.055) {
        const v = 0.95 - 0.5 * Math.abs((d - hole) / 0.055 - 0.35);
        return [v, v * 0.99, v * 0.96, 1];
      }
      if (d < bare) {
        const v = 0.4 + 0.3 * n + 0.18 * (d / bare);
        return [v, v, v * 1.02, clamp((bare - d) / 0.02, 0, 1) * 0.94];
      }
      return [0.05, 0.05, 0.055, 0.5 * clamp(1 - (d - bare) / 0.3, 0, 1) ** 2];
    });
  });

  const drop = (x: number, y: number, r: number, a: number): void => {
    c.fillStyle = `rgba(${rng.int(74, 104)},${rng.int(4, 10)},${rng.int(5, 11)},${a})`;
    c.beginPath();
    c.arc(x, y, r, 0, 7);
    c.fill();
  };
  DECAL.blood.forEach((cell) => at(cell, (s) => {
    // Rozbryzg: zbite centrum i wydłużone krople na zewnątrz.
    for (let i = 0; i < 26; i++) {
      const a = rng.range(0, 6.283);
      const d = Math.pow(rng.next(), 1.4) * s * 0.17;
      drop(Math.cos(a) * d, Math.sin(a) * d, s * rng.range(0.02, 0.075), 0.9);
    }
    for (let i = 0; i < 34; i++) {
      const a = rng.range(0, 6.283);
      const d = s * rng.range(0.16, 0.46);
      const r = s * rng.range(0.004, 0.02) * (1.3 - d / (s * 0.5));
      c.fillStyle = `rgba(${rng.int(78, 108)},6,8,${rng.range(0.6, 0.95)})`;
      c.beginPath();
      c.ellipse(Math.cos(a) * d, Math.sin(a) * d, r * rng.range(1.4, 4), r, a, 0, 7);
      c.fill();
    }
  }));
  at(DECAL.pool, (s) => {
    for (let i = 0; i < 40; i++) {
      const a = rng.range(0, 6.283);
      const d = Math.sqrt(rng.next()) * s * 0.3;
      c.fillStyle = 'rgba(66,5,7,0.94)';
      c.beginPath();
      c.arc(Math.cos(a) * d, Math.sin(a) * d * 0.8, s * rng.range(0.05, 0.13), 0, 7);
      c.fill();
    }
  });

  // Osmalenie po wybuchu (promieniste smugi) i po ogniu (nieregularne plamy).
  DECAL.scorch.forEach((cell) => {
    const f = fbm(S, 6, 5, rng);
    const rays = Array.from({ length: 64 }, () => rng.range(0.55, 1));
    paint(c, cell, S, (x, y, d, i) => {
      const q = ((Math.atan2(y, x) / 6.283 + 1) % 1) * 64;
      const k = Math.floor(q);
      const reach = rays[k] * (1 - (q - k)) + rays[(k + 1) % 64] * (q - k);
      const a = clamp(1.25 - d / reach, 0, 1) * (0.45 + 0.75 * f[i]);
      const v = 0.045 + 0.05 * f[i] + 0.1 * d;
      return [v, v * 0.93, v * 0.85, a * 0.94];
    });
  });
  DECAL.burn.forEach((cell) => {
    const f = fbm(S, 5, 5, rng);
    paint(c, cell, S, (_x, _y, d, i) => {
      const a = clamp((1 - d) * 2 - (1 - f[i]) * 1.5, 0, 1);
      const v = 0.05 + 0.07 * f[i];
      return [v, v * 0.92, v * 0.82, a * 0.85];
    });
  });

  const t = new CanvasTexture(el);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
