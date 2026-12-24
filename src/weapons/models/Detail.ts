/** Tablica detali powierzchni broni i rękawic. Same liczby, bez three.js, żeby dało się ją policzyć w wątku roboczym. */
import { Rng } from '../../engine/math';

/** Warstwy tablicy detali, które można nadać powierzchni. */
export const TEX = { steel: 0, poly: 1, wood: 2, rubber: 3, leather: 4, cloth: 5, plaid: 6 } as const;
export type TexLayer = (typeof TEX)[keyof typeof TEX];

export const SIZE = 512;
/** Warstwy pomocnicze, wspólne dla wszystkich powierzchni: zużycie w dużej skali, zagniecenia tkaniny i wybite napisy. */
export const GRUNGE = 7, CREASE = 8, MARKS = 9;
export const LAYERS = 10;

/** Napisy na broni; numer w tablicy to pole atlasu. Pole 0 jest puste. */
export const LABELS = [
  '', 'АВ', 'ОД', 'КБ 47118', '1974 г.', 'SAFE', 'SEMI', 'AUTO', 'SER. PW 208846', 'CAL. 5.56 MM', 'M4 CARBINE', 'PIASKOWIEC ARMS CO.', '.338 LAPUA MAG', 'AW 0713', 'CAL .45 AUTO', 'CAL .50 AE',
  '9x19', '5.7x28', '12 GA 3"', '10:47',
] as const;
export type Label = (typeof LABELS)[number];
/** Pola atlasu: dwie kolumny po szesnaście wierszy, każde o proporcjach 8:1. */
export const LABEL_W = SIZE / 2, LABEL_H = SIZE / 16;
export const labelCell = (l: Label): readonly [u: number, v: number] => {
  const i = LABELS.indexOf(l);
  return [(i % 2) / 2, Math.floor(i / 2) / 16];
};

/** Kafelkowalny szum wartości 0..1; `nx`, `ny` to liczba komórek na kafel. */
function noise(nx: number, ny: number, octaves: number, rng: Rng, gain = 0.5): Float32Array {
  const s = SIZE;
  const out = new Float32Array(s * s);
  let amp = 1;
  let sum = 0;
  for (let o = 0; o < octaves; o++) {
    const w = nx << o, h = ny << o;
    if (w > s || h > s) break;
    const g = new Float32Array(w * h);
    for (let i = 0; i < g.length; i++) g[i] = rng.next();
    const xa = new Int32Array(s), xb = new Int32Array(s), xt = new Float32Array(s);
    for (let x = 0; x < s; x++) {
      const f = (x * w) / s;
      const i = Math.floor(f);
      const t = f - i;
      xa[x] = i % w;
      xb[x] = (i + 1) % w;
      xt[x] = t * t * (3 - 2 * t);
    }
    for (let y = 0; y < s; y++) {
      const f = (y * h) / s;
      const i = Math.floor(f);
      const q = f - i;
      const ty = q * q * (3 - 2 * q);
      const r0 = (i % h) * w, r1 = ((i + 1) % h) * w;
      for (let x = 0; x < s; x++) {
        const a = g[r0 + xa[x]], b = g[r0 + xb[x]], c = g[r1 + xa[x]], d = g[r1 + xb[x]];
        const top = a + (b - a) * xt[x];
        out[y * s + x] += amp * (top + (c + (d - c) * xt[x] - top) * ty);
      }
    }
    sum += amp;
    amp *= gain;
  }
  for (let i = 0; i < out.length; i++) out[i] /= sum;
  return out;
}

/** Komórki Worleya: różnica odległości do dwóch najbliższych punktów (0 na granicy komórek). */
function cells(n: number, rng: Rng): Float32Array {
  const s = SIZE;
  const px = new Float32Array(n * n), py = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) {
    px[i] = rng.range(0.12, 0.88);
    py[i] = rng.range(0.12, 0.88);
  }
  const out = new Float32Array(s * s);
  const k = n / s;
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      const fx = x * k, fy = y * k;
      const cx = Math.floor(fx), cy = Math.floor(fy);
      let a = 9, b = 9;
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const q = ((cy + j + n) % n) * n + ((cx + i + n) % n);
          const dx = cx + i + px[q] - fx, dy = cy + j + py[q] - fy;
          const d = dx * dx + dy * dy;
          if (d < a) {
            b = a;
            a = d;
          } else if (d < b) b = d;
        }
      out[y * s + x] = Math.sqrt(b) - Math.sqrt(a);
    }
  return out;
}

/** Cienkie rysy jako linie o losowym kierunku. */
function strokes(dst: Float32Array, rng: Rng, n: number, len: number, slope: number, power: number): void {
  const s = SIZE;
  for (let i = 0; i < n; i++) {
    let x = rng.range(0, s), y = rng.range(0, s);
    const a = rng.range(-slope, slope) + (rng.chance(0.5) ? Math.PI : 0);
    const l = rng.range(len * 0.3, len);
    const p = power * rng.range(0.3, 1);
    const dx = Math.cos(a), dy = Math.sin(a);
    for (let k = 0; k < l; k++) {
      // Punkt dzielony na dwa sąsiednie piksele, żeby ukośna rysa nie miała schodków.
      const px = Math.floor(x), py = Math.floor(y), flat = Math.abs(dx) > Math.abs(dy);
      const t = flat ? y - py : x - px, v = p * Math.sin((k / l) * Math.PI);
      const at = (qx: number, qy: number): number => ((qy + s) % s) * s + ((qx + s) % s);
      dst[at(px, py)] += v * (1 - t);
      dst[flat ? at(px, py + 1) : at(px + 1, py)] += v * t;
      x += dx;
      y += dy;
    }
  }
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/**
 * Wszystkie warstwy tablicy detali: RG = gradient wysokości, B = zmienność barwy i połysku, A = maska przetarć.
 * `labels` to obraz atlasu napisów, bo litery umie narysować tylko przeglądarka.
 */
export function detailPixels(labels: Uint8ClampedArray): Uint8Array<ArrayBuffer> {
  const s = SIZE;
  const data = new Uint8Array(s * s * 4 * LAYERS);
  const rng = new Rng(77);
  const wear = noise(8, 8, 5, rng, 0.62);
  strokes(wear, rng, 150, 180, 3, 0.16);
  const fine = noise(128, 128, 2, rng);
  const macro = noise(3, 3, 5, rng, 0.55);
  const half = (): number => 0.5;

  const layer = (l: number, height: Float32Array, bump: number, tone: (i: number) => number, wearOf: (i: number) => number): void => {
    const at = l * s * s * 4;
    const byte = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v) * 255;
    const k = bump * 0.5;
    for (let y = 0; y < s; y++) {
      const row = y * s, up = ((y + 1) % s) * s, down = ((y + s - 1) % s) * s;
      for (let x = 0; x < s; x++) {
        const i = row + x;
        const o = at + i * 4;
        data[o] = byte(0.5 + (height[row + ((x + 1) & (s - 1))] - height[row + ((x - 1) & (s - 1))]) * k);
        data[o + 1] = byte(0.5 + (height[up + x] - height[down + x]) * k);
        data[o + 2] = byte(tone(i));
        data[o + 3] = byte(wearOf(i));
      }
    }
  };
  const scale = (h: Float32Array, f: (i: number) => number): Float32Array => {
    for (let i = 0; i < h.length; i++) h[i] = f(i);
    return h;
  };

  // Stal: kierunkowe ślady szlifu wzdłuż U, ziarno i pojedyncze rysy.
  const scratch = new Float32Array(s * s);
  strokes(scratch, rng, 70, 260, 0.5, 0.9);
  const lay = noise(4, 256, 1, rng), lay2 = noise(9, 512, 1, rng);
  const st = scale(new Float32Array(s * s), (i) => lay[i] * 0.16 + lay2[i] * 0.14 + fine[i] * 0.3 - scratch[i] * 0.3);
  layer(TEX.steel, st, 1.1, (i) => 0.5 + (lay[i] - 0.5) * 0.24 + (macro[i] - 0.5) * 0.5 - scratch[i] * 0.22, (i) => wear[i]);

  // Polimer: ziarno formy wtryskowej.
  const grain = noise(116, 116, 2, rng, 0.45);
  scale(grain, (i) => smooth(0.34, 0.72, grain[i]));
  layer(TEX.poly, grain, 0.62, (i) => 0.5 + (macro[i] - 0.5) * 0.5 + (grain[i] - 0.5) * 0.24, (i) => wear[i]);

  // Drewno: słoje wzdłuż osi U z ostrym brzegiem drewna późnego, włókna i krótkie pory.
  const warp = noise(2, 5, 4, rng, 0.45);
  const fibre = noise(7, 256, 2, rng);
  const pores = noise(44, 512, 1, rng);
  const wood = new Float32Array(s * s), sink = new Float32Array(s * s);
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      const i = y * s + x;
      const f = (y / s) * 11 + warp[i] * 4.6;
      const ring = f - Math.floor(f);
      const late = ring < 0.8 ? Math.pow(ring / 0.8, 2.4) : 1 - smooth(0.8, 1, ring);
      const pore = smooth(0.74, 0.86, pores[i]) * (0.35 + late * 0.65);
      wood[i] = 0.72 - late * 0.44 + (fibre[i] - 0.5) * 0.5 + (macro[i] - 0.5) * 0.45 - pore * 0.34;
      sink[i] = -pore * 0.8 - late * 0.12 + fibre[i] * 0.12;
    }
  layer(TEX.wood, sink, 0.5, (i) => wood[i], (i) => wear[i]);

  // Guma i matowe wkładki.
  layer(TEX.rubber, fine, 0.6, (i) => 0.5 + (macro[i] - 0.5) * 0.8, (i) => wear[i]);

  // Skóra: komórki z miękkimi bruzdami i większe zagniecenia.
  const w1 = cells(17, rng), w2 = cells(41, rng);
  const crease = noise(5, 5, 5, rng, 0.6);
  const lea = scale(new Float32Array(s * s), (i) => smooth(0, 0.34, w1[i]) * 0.55 + smooth(0, 0.4, w2[i]) * 0.3 + crease[i] * 0.9);
  layer(TEX.leather, lea, 2.1, (i) => 0.18 + smooth(0, 0.4, w1[i]) * 0.22 + macro[i] * 0.5 + (crease[i] - 0.5) * 0.4, (i) => wear[i]);

  // Tkanina mundurowa: skośny splot i mocniejsza nitka ripstopu co 7 mm. Flanela: grubszy skos, puch, pasy i cienkie jasne linie.
  const cl = new Float32Array(s * s), fl = new Float32Array(s * s), bands = new Float32Array(s * s), lines = new Float32Array(s * s);
  const TAU = Math.PI * 2;
  const band = (x: number, p: number, q: number, e: number): number => smooth(p - e, p + e, x) * (1 - smooth(q - e, q + e, x));
  const rip = Float32Array.from({ length: s }, (_, x) => band(((x / s) * 8) % 1, 0.02, 0.13, 0.03));
  const wide = Float32Array.from({ length: s }, (_, x) => band(((x / s) * 2) % 1, 0.06, 0.4, 0.012) + band(((x / s) * 2) % 1, 0.8, 0.86, 0.01) * 0.8);
  const thin = Float32Array.from({ length: s }, (_, x) => Math.max(band(((x / s) * 2) % 1, 0.585, 0.61, 0.006), band(((x / s) * 2) % 1, 0.655, 0.68, 0.006)));
  const fuzz = noise(170, 170, 1, rng), slub = noise(90, 12, 1, rng), slub2 = noise(12, 90, 1, rng);
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      const i = y * s + x;
      const tw = 0.5 + 0.5 * Math.sin(((x + y) / s) * 58 * TAU);
      const yarn = (slub[i] + slub2[i]) * 0.5;
      cl[i] = tw * 0.42 + Math.max(rip[x], rip[y]) * 0.2 + yarn * 0.42 + fine[i] * 0.4;
      const ft = 0.5 + 0.5 * Math.sin(((x + y) / s) * 112 * TAU);
      // Nitki osnowy i wątku krzyżują się na skos, więc pas ma własną, prążkowaną krawędź.
      bands[i] = wide[x] * (0.35 + 0.3 * ft) + wide[y] * (0.65 - 0.3 * ft);
      lines[i] = Math.max(thin[x] * (0.55 + 0.45 * ft), thin[y] * (1 - 0.45 * ft));
      fl[i] = ft * 0.3 + fuzz[i] * 0.55 + fine[i] * 0.3;
    }
  layer(TEX.cloth, cl, 1.0, (i) => 0.26 + cl[i] * 0.26 + (macro[i] - 0.5) * 0.3, (i) => wear[i]);
  layer(TEX.plaid, fl, 0.8, (i) => 0.74 - bands[i] * 0.62 + (macro[i] - 0.5) * 0.22 + (fuzz[i] - 0.5) * 0.22, (i) => lines[i]);

  // Zużycie: R = smugi i odciski, G = plamy kurzu, B = zacieki smaru, A = gdzie powłoka już zeszła.
  const smear = noise(4, 7, 5, rng, 0.6), dust = noise(5, 5, 6, rng, 0.66), oil = noise(3, 3, 5, rng, 0.5), gate = noise(7, 7, 5, rng, 0.6);
  strokes(smear, rng, 26, 210, 0.7, 0.35);
  const g0 = GRUNGE * s * s * 4;
  for (let i = 0; i < s * s; i++) {
    const o = g0 + i * 4;
    data[o] = smooth(0.2, 0.8, smear[i]) * 255;
    data[o + 1] = smooth(0.48, 0.74, dust[i]) * 255;
    data[o + 2] = smooth(0.52, 0.7, oil[i]) * 255;
    data[o + 3] = smooth(0.36, 0.64, gate[i]) * 255;
  }

  // Zagniecenia tkaniny: ostre grzbiety o kilku kierunkach. B = grzbiet, A = wytarty i zakurzony obszar.
  const c1 = noise(5, 9, 3, rng, 0.42), c2 = noise(9, 5, 3, rng, 0.42), c3 = noise(17, 14, 2, rng, 0.4);
  const ridge = (v: number, k: number): number => Math.max(0, 1 - Math.abs(v - 0.5) * k);
  const cr = scale(new Float32Array(s * s), (i) => ridge(c1[i], 7) * 0.5 + ridge(c2[i], 8) * 0.38 + ridge(c3[i], 5) * 0.16);
  layer(CREASE, cr, 5, (i) => 0.34 + cr[i] * 0.62, (i) => smooth(0.4, 0.72, dust[i]));

  layer(MARKS, new Float32Array(s * s), 0, (i) => labels[i * 4 + 3] / 255, half);

  return data;
}
