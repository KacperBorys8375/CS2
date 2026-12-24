/** Materiał postaci: jeden MeshStandardMaterial, a tkaniny, nylon, skóra i twarze to warstwy dwóch tablic tekstur. */
import {
  DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, RepeatWrapping, RGBAFormat, type WebGLProgramParametersWithUniforms,
} from 'three';
import type { LightVolume } from '../../map/LightVolume';
import { Rng, clamp, smoothstep } from '../math';

export const L = {
  cloth: 0, molle: 1, nylon: 2, plaid: 3, knit: 4, shemagh: 5, leather: 6, plain: 7, beard: 8, camo: 9, folds: 10, skin: 11,
  /** Koszula w drobną kratę, włosy, twarze agentki i brodacza, naszywki, lustrzana szyba, chusta w pasy, lamówka i napis na rękawie. */
  check: 12, hair: 13, agent: 14, print: 15, lens: 16, wrap: 17, trim: 18, sleeve: 19,
} as const;
export type Layer = (typeof L)[keyof typeof L];
const LAYERS = 20;
const S = 256;

/** Bok kafla w metrach dla każdej warstwy. */
export const TILE: Record<number, number> = {
  [L.cloth]: 0.11, [L.molle]: 0.1524, [L.nylon]: 0.09, [L.plaid]: 0.17, [L.knit]: 0.05, [L.shemagh]: 0.066, [L.leather]: 0.12, [L.plain]: 0.25,
  [L.beard]: 1, [L.camo]: 0.5, [L.folds]: 0.4, [L.skin]: 0.13,
  [L.check]: 0.11, [L.hair]: 0.1, [L.agent]: 1, [L.print]: 1, [L.lens]: 1, [L.wrap]: 0.24, [L.trim]: 1, [L.sleeve]: 1,
};
/** Bok pola `L.sleeve` w metrach i miejsce liter w tym polu: [u0, u1, v0, v1]. */
export const SLEEVE_SIZE = 0.225;
export const SLEEVE_INK: [number, number, number, number] = [0.08, 0.92, 0.35, 0.65];
/** Okno twarzy: rzut od przodu, szerokość wokół środka głowy i wysokość od linii włosów po brodę. */
export const FACE = { w: 0.19, top: 1.815, h: 0.21 } as const;
/** Naszywki w `L.print`: [u0, v0, u1, v1]. */
export const PRINT = { swat: [0, 0, 0.75, 0.25], crest: [0.75, 0, 1, 0.25], agent: [0, 0.25, 0.75, 0.5], light: [0, 0.5, 0.75, 0.75], tag: [0, 0.75, 0.75, 1] } as const;
export const FOLD_TILE = TILE[L.folds];

/** Kafelkowalny szum 0..1 o różnej liczbie komórek w poziomie i pionie. */
function field(cx: number, cy: number, rng: Rng): (x: number, y: number) => number {
  const g = new Float32Array(cx * cy);
  for (let i = 0; i < g.length; i++) g[i] = rng.next();
  return (x, y) => {
    const fx = (x - Math.floor(x)) * cx, fy = (y - Math.floor(y)) * cy;
    const x0 = Math.min(cx - 1, fx | 0), y0 = Math.min(cy - 1, fy | 0);
    let tx = fx - x0, ty = fy - y0;
    tx = tx * tx * (3 - 2 * tx);
    ty = ty * ty * (3 - 2 * ty);
    const x1 = x0 + 1 === cx ? 0 : x0 + 1, y1 = y0 + 1 === cy ? 0 : y0 + 1;
    const a = g[y0 * cx + x0], b = g[y0 * cx + x1], c = g[y1 * cx + x0], d = g[y1 * cx + x1];
    return (a + (b - a) * tx) * (1 - ty) + (c + (d - c) * tx) * ty;
  };
}

interface Texel {
  h: number;
  r: number;
  g: number;
  b: number;
  rough: number;
  /** Farba: 1 = kolor z tekstury zamiast koloru części (napisy, lamówki, pasy). */
  ink: number;
}

const grey = (t: Texel, v: number): void => {
  t.r = t.g = t.b = v;
};

const LINEAR = Float32Array.from({ length: 256 }, (_, v) => (v / 255) ** 2.2);
const toLinear = (v: number): number => LINEAR[v];

/** Rysunek na płótnie S×S; `c` ma początek w lewym górnym rogu. */
function draw(f: (c: CanvasRenderingContext2D) => void): Uint8ClampedArray {
  const el = document.createElement('canvas');
  el.width = el.height = S;
  const c = el.getContext('2d', { willReadFrequently: true })!;
  f(c);
  return c.getImageData(0, 0, S, S).data;
}

/** Napis rozciągnięty na całe pole, więc krój z systemu gracza nie zmienia jego rozmiaru. */
function lettering(c: CanvasRenderingContext2D, text: string, x: number, y: number, w: number, h: number, color: string): void {
  c.save();
  c.font = '900 80px "Arial Narrow", "Liberation Sans Narrow", Arial, sans-serif';
  c.textBaseline = 'alphabetic';
  c.fillStyle = color;
  const m = c.measureText(text);
  const tw = m.actualBoundingBoxLeft + m.actualBoundingBoxRight, th = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
  c.translate(x, y);
  c.scale(w / tw, h / th);
  c.fillText(text, m.actualBoundingBoxLeft, m.actualBoundingBoxAscent);
  c.restore();
}

/** Farba z płótna na texel; tło wzoru zostaje pod spodem. */
function inkFrom(d: Uint8ClampedArray, u: number, v: number, t: Texel): void {
  const i = (((v * S) | 0) * S + ((u * S) | 0)) * 4, a = d[i + 3] / 255;
  if (a === 0) return;
  t.r += (toLinear(d[i]) - t.r) * a;
  t.g += (toLinear(d[i + 1]) - t.g) * a;
  t.b += (toLinear(d[i + 2]) - t.b) * a;
  t.ink = a;
}

/** Wzory warstw: u, v w 0..1; kolory są mnożnikiem, gdzie 0,5 = bez zmian. */
interface Painter {
  depth: number;
  at: (u: number, v: number, t: Texel) => void;
}
function layerPainters(): Partial<Record<number, Painter>> {
  const rng = new Rng(77);
  // Pola używane wprost na siatce tekseli liczymy raz.
  const baked = (f: (x: number, y: number) => number): ((x: number, y: number) => number) => {
    const g = new Float32Array(S * S);
    for (let i = 0; i < g.length; i++) g[i] = f(((i % S) + 0.5) / S, (Math.floor(i / S) + 0.5) / S);
    return (x, y) => g[((y * S) | 0) * S + ((x * S) | 0)];
  };
  const n4 = field(4, 4, rng), n9 = field(9, 9, rng), n24 = baked(field(24, 24, rng)), n64 = baked(field(64, 64, rng)), n128 = baked(field(128, 128, rng));
  const mottle = baked((u, v) => n4(u, v) * 0.45 + n9(u, v) * 0.33 + n24(u, v) * 0.22);
  const f1 = field(3, 5, rng), f2 = field(5, 9, rng), f3 = field(9, 15, rng), w1 = field(3, 3, rng), w2 = field(4, 4, rng);
  const tau = Math.PI * 2;
  const hairs = field(90, 14, rng);
  const strands = field(70, 3, rng), locks = field(11, 2, rng);
  const letters = draw((c) => lettering(c, 'AGENT', S * SLEEVE_INK[0], S * SLEEVE_INK[2], S * (SLEEVE_INK[1] - SLEEVE_INK[0]), S * (SLEEVE_INK[3] - SLEEVE_INK[2]), '#ecc21c'));
  const patches = draw(paintPatches);
  const mirror = draw(paintMirror);
  const camoA = field(5, 7, rng), camoB = field(11, 15, rng), camoC = field(6, 8, rng), camoD = field(13, 17, rng);
  const list = {
    [L.cloth]: {
      depth: 0.6,
      at: (u, v, t) => {
        const twill = Math.sin((u + v) * 52 * tau) * 0.5 + 0.5;
        const rip = Math.max(smoothstep(0.86, 1, Math.cos(u * 16 * tau)), smoothstep(0.86, 1, Math.cos(v * 16 * tau))) * 0.6;
        const m = mottle(u, v);
        t.h = twill * 0.28 + rip * 0.55 + n128(u, v) * 0.5;
        grey(t, 0.5 * (0.8 + m * 0.32 + (twill - 0.5) * 0.05 + rip * 0.07 + (n128(u, v) - 0.5) * 0.14));
        t.rough = 0.5;
      },
    },
    [L.molle]: {
      depth: 2.2,
      at: (u, v, t) => {
        const row = (v * 4) % 1;
        const web = smoothstep(0.03, 0.08, row) * (1 - smoothstep(0.6, 0.66, row));
        const cell = (u * 4) % 1;
        const tack = web * (1 - smoothstep(0.03, 0.055, Math.abs(cell - 0.5)));
        const weave = (Math.sin(u * 64 * tau) * Math.sin(v * 64 * tau)) * 0.5 + 0.5;
        const belly = web * Math.sin(cell * Math.PI + Math.PI / 2) ** 2;
        t.h = web * 1.5 + belly * 0.7 - tack * 0.8 + weave * 0.3;
        grey(t, 0.5 * (0.74 + web * 0.24 - tack * 0.3 + (weave - 0.5) * 0.12 + (mottle(u, v) - 0.5) * 0.25));
        t.rough = 0.5;
      },
    },
    [L.nylon]: {
      depth: 0.9,
      at: (u, v, t) => {
        const weave = Math.sin(u * 40 * tau) * Math.sin(v * 40 * tau) * 0.5 + 0.5;
        t.h = weave * 0.8 + n64(u, v) * 0.5;
        grey(t, 0.5 * (0.84 + (weave - 0.5) * 0.18 + (mottle(u, v) - 0.5) * 0.4 + n64(u, v) * 0.12));
        t.rough = 0.5;
      },
    },
    [L.plaid]: {
      depth: 0.45,
      at: (u, v, t) => {
        const band = (x: number, a: number, b: number): number => smoothstep(a - 0.012, a + 0.012, x) * (1 - smoothstep(b - 0.012, b + 0.012, x));
        const pu = (u * 2) % 1, pv = (v * 2) % 1;
        const dark = (band(pu, 0.08, 0.42) + band(pv, 0.08, 0.42)) * 0.5;
        const thin = Math.max(band(pu, 0.68, 0.73), band(pv, 0.68, 0.73));
        const twill = Math.sin((u + v) * 54 * tau) * 0.5 + 0.5;
        const k = (0.98 + (mottle(u, v) - 0.5) * 0.5 + (twill - 0.5) * 0.07) * 0.5;
        t.r = k * (1.08 - dark * 0.42 - thin * 0.34);
        t.g = k * (1.08 - dark * 0.62 - thin * 0.46);
        t.b = k * (1.04 - dark * 0.6 - thin * 0.4);
        t.h = twill * 0.3 + n128(u, v) * 0.7;
        t.rough = 0.5;
      },
    },
    [L.knit]: {
      depth: 1.6,
      at: (u, v, t) => {
        const c = (u * 10) % 1;
        const rib = Math.sin(c * Math.PI);
        const st = Math.sin((v * 16 + Math.abs(c - 0.5) * 1.2) * tau) * 0.5 + 0.5;
        t.h = rib * 1.1 + st * 0.5;
        grey(t, 0.5 * (0.68 + rib * 0.3 + st * 0.12 + (n24(u, v) - 0.5) * 0.18));
        t.rough = 0.52;
      },
    },
    [L.shemagh]: {
      depth: 1,
      at: (u, v, t) => {
        const cx = (u * 4) % 1, cy = (v * 4) % 1;
        const net = Math.min(Math.abs(cx + cy - 1), Math.abs(cx - cy));
        const gap = smoothstep(0.1, 0.2, Math.min(Math.hypot(cx - 0.5, cy - 0.5), Math.hypot(Math.min(cx, 1 - cx), Math.min(cy, 1 - cy))));
        const line = (1 - smoothstep(0.13, 0.22, net)) * gap;
        const dot = 1 - smoothstep(0.11, 0.19, Math.min(Math.hypot(cx - 0.5, Math.min(cy, 1 - cy)), Math.hypot(Math.min(cx, 1 - cx), cy - 0.5)));
        const ink = Math.max(line, dot) * (0.8 + n64(u, v) * 0.2);
        const weave = Math.sin(u * 60 * tau) * Math.sin(v * 60 * tau) * 0.5 + 0.5;
        const k = 0.5 * (0.96 + (mottle(u, v) - 0.5) * 0.35 + (weave - 0.5) * 0.12);
        t.r = k * (1 - ink * 0.72);
        t.g = k * (1 - ink * 0.79);
        t.b = k * (1 - ink * 0.82);
        t.h = weave * 0.5 + ink * 0.3;
        t.rough = 0.5;
      },
    },
    [L.leather]: {
      depth: 0.8,
      at: (u, v, t) => {
        const g = n64(u, v) * 0.6 + n128(u, v) * 0.4;
        const crease = 1 - Math.abs(n24(u, v) * 2 - 1);
        t.h = g * 0.7 + smoothstep(0.8, 1, crease) * -0.3;
        grey(t, 0.5 * (0.84 + g * 0.16 + (mottle(u, v) - 0.5) * 0.4 - smoothstep(0.85, 1, crease) * 0.04));
        t.rough = 0.42 + g * 0.16;
      },
    },
    [L.plain]: {
      depth: 0.25,
      at: (u, v, t) => {
        t.h = n128(u, v) * 0.6 + n64(u, v) * 0.4;
        grey(t, 0.5 * (0.95 + (mottle(u, v) - 0.5) * 0.2));
        t.rough = 0.44 + n24(u, v) * 0.12;
      },
    },
    // Skóra: pory, plamy krwi pod powierzchnią, żyły i drobne włoski.
    [L.skin]: {
      depth: 0.5,
      at: (u, v, t) => {
        const m = mottle(u, v), pore = n128(u, v), red = n9(v, u), vein = smoothstep(0.93, 1, 1 - Math.abs(f1(u, v) * 2 - 1));
        const hair = smoothstep(0.8, 0.95, hairs(u + v * 0.35, v));
        const k = 0.5 * (0.88 + m * 0.2 + (pore - 0.5) * 0.08) * (1 - hair * 0.18);
        t.r = k * (1 + (red - 0.5) * 0.06 - vein * 0.06);
        t.g = k * (0.99 - (red - 0.5) * 0.12 - vein * 0.02);
        t.b = k * (0.98 - (red - 0.5) * 0.1 + vein * 0.03);
        t.h = pore * 0.35 + n64(u, v) * 0.25 + vein * 0.4;
        t.rough = 0.47 + pore * 0.1;
      },
    },
    [L.camo]: {
      depth: 0.7,
      at: (u, v, t) => {
        const a = camoA(u, v) * 0.68 + camoB(u, v) * 0.32, b = camoC(u, v) * 0.66 + camoD(u, v) * 0.34;
        let r = 1, g = 1, bl = 1;
        if (a > 0.57) [r, g, bl] = [0.62, 0.66, 0.66];
        else if (b > 0.6) [r, g, bl] = [1.42, 1.34, 1.24];
        else if (b < 0.36) [r, g, bl] = [0.8, 0.72, 0.62];
        const rip = Math.max(smoothstep(0.9, 1, Math.cos(u * 50 * tau)), smoothstep(0.9, 1, Math.cos(v * 50 * tau)));
        const k = 0.5 * (0.88 + n64(u, v) * 0.12 + (mottle(u, v) - 0.5) * 0.2 + rip * 0.05);
        t.r = r * k;
        t.g = g * k;
        t.b = bl * k;
        t.h = rip * 0.6 + n128(u, v) * 0.6;
        t.rough = 0.5;
      },
    },
    // Drobna krata: jasne tło, różowe pasy i cienka ciemniejsza nitka.
    [L.check]: {
      depth: 0.45,
      at: (u, v, t) => {
        const line = (x: number, a: number, b: number): number => smoothstep(a - 0.02, a + 0.02, x) * (1 - smoothstep(b - 0.02, b + 0.02, x));
        const pu = (u * 3) % 1, pv = (v * 3) % 1;
        const wide = (line(pu, 0.06, 0.46) + line(pv, 0.06, 0.46)) * 0.5;
        const thin = (line(pu, 0.66, 0.78) + line(pv, 0.66, 0.78)) * 0.5;
        const twill = Math.sin((u + v) * 40 * tau) * 0.5 + 0.5;
        const k = 0.5 * (0.98 + (mottle(u, v) - 0.5) * 0.3 + (twill - 0.5) * 0.06);
        t.r = k * (1.04 - wide * 0.24 - thin * 0.5);
        t.g = k * (1.04 - wide * 0.46 - thin * 0.74);
        t.b = k * (1.04 - wide * 0.42 - thin * 0.7);
        t.h = twill * 0.3 + n128(u, v) * 0.7;
        t.rough = 0.5;
      },
    },
    // Pasma biegną wzdłuż v.
    [L.hair]: {
      depth: 1.8,
      at: (u, v, t) => {
        const a = strands(u + (locks(u, v) - 0.5) * 0.05, v), b = locks(u, v), c = n128(u, v);
        t.h = a * 1.2 + b * 1.4;
        grey(t, 0.5 * (0.46 + a * 0.62 + b * 0.36 + (c - 0.5) * 0.2));
        t.rough = 0.36 + a * 0.14;
      },
    },
    [L.print]: {
      depth: 0.8,
      at: (u, v, t) => {
        const weave = Math.sin(u * 80 * tau) * Math.sin(v * 80 * tau) * 0.5 + 0.5;
        const e = Math.min(u < 0.75 ? Math.min(u, 0.75 - u) : Math.min(u - 0.75, 1 - u), (v * 4) % 1 / 4, (1 - ((v * 4) % 1)) / 4);
        t.h = weave * 0.4 + smoothstep(0.006, 0.014, e);
        grey(t, 0.5 * (0.86 + weave * 0.16 + (n64(u, v) - 0.5) * 0.2));
        t.rough = 0.5;
        inkFrom(patches, u, v, t);
      },
    },
    [L.lens]: {
      depth: 0,
      at: (u, v, t) => {
        t.h = 0;
        t.rough = 0.5;
        inkFrom(mirror, u, v, t);
        // Lustro barwi odbicia, więc zostaje zwykłym kolorem, a nie farbą.
        t.r *= 0.36;
        t.g *= 0.36;
        t.b *= 0.36;
        t.ink = 0;
      },
    },
    // Chusta na głowie: pasy bordowe, beżowe z rombami i brązowe, przedzielone żółtą nitką.
    [L.wrap]: {
      depth: 1.1,
      at: (u, v, t) => {
        const weave = Math.sin(u * 90 * tau) * Math.sin(v * 90 * tau) * 0.5 + 0.5;
        const wob = v + (n9(u, v) - 0.5) * 0.012;
        const k = 0.9 + (mottle(u, v) - 0.5) * 0.36 + (weave - 0.5) * 0.12;
        const stripe = (a: number, b: number): number => smoothstep(a - 0.006, a + 0.006, wob) * (1 - smoothstep(b - 0.006, b + 0.006, wob));
        const cx = (u * 12) % 1, cy = (v * 12) % 1;
        const net = 1 - smoothstep(0.1, 0.18, Math.min(Math.abs(cx + cy - 1), Math.abs(cx - cy)));
        grey(t, 0.5 * k * (1 - net * 0.5));
        t.ink = 0;
        const put = (a: number, r: number, g: number, b: number): void => {
          t.r += (r * k - t.r) * a;
          t.g += (g * k - t.g) * a;
          t.b += (b * k - t.b) * a;
          t.ink = Math.max(t.ink, a);
        };
        put(Math.max(stripe(0.22, 0.36), stripe(0.54, 0.7)), 0.17, 0.02, 0.026);
        put(Math.max(stripe(0.36, 0.385), stripe(0.515, 0.54), stripe(0.7, 0.725)), 0.4, 0.23, 0.06);
        put(stripe(0.8, 1.2), 0.13, 0.085, 0.04);
        t.h = weave * 0.4 + n64(u, v) * 0.4;
        t.rough = 0.5;
      },
    },
    // Panel z lamówką przy brzegach pola.
    [L.trim]: {
      depth: 1,
      at: (u, v, t) => {
        const weave = n64(u, v);
        const e = Math.min(u, 1 - u, v, 1 - v);
        const a = smoothstep(0.03, 0.045, e) * (1 - smoothstep(0.1, 0.115, e));
        const k = 0.86 + (mottle(u, v) - 0.5) * 0.4 + (weave - 0.5) * 0.12;
        t.r = (0.5 + (0.03 - 0.5) * a) * k;
        t.g = (0.5 + (0.125 - 0.5) * a) * k;
        t.b = (0.5 + (0.21 - 0.5) * a) * k;
        t.ink = a;
        t.h = weave * 0.4 + a * 1.4;
        t.rough = 0.48;
      },
    },
    [L.folds]: {
      depth: 11,
      at: (u, v, t) => {
        const du = (w1(u, v) - 0.5) * 0.34, dv = (w2(u, v) - 0.5) * 0.2;
        const r = (n: number): number => {
          const c = 1 - Math.abs(n * 2 - 1);
          return c * c * (3 - 2 * c);
        };
        const a = r(f1(u + du, v + dv + u)), b = r(f2(u + dv, v + du - u)), c = r(f3(u + du, v + dv));
        t.h = a * 0.8 + b * 0.45 + c * 0.16;
        grey(t, 0.5 * clamp(0.64 + t.h * 0.42, 0, 1.25));
        t.rough = 0.5;
      },
    },
  } satisfies Partial<Record<number, Painter>>;
  // Napis leży na takiej samej tkaninie jak reszta rękawa.
  const REPEAT = SLEEVE_SIZE / TILE[L.cloth];
  return {
    ...list,
    [L.sleeve]: {
      depth: 0.6,
      at: (u, v, t) => {
        list[L.cloth].at((u * REPEAT) % 1, (v * REPEAT) % 1, t);
        inkFrom(letters, u, v, t);
      },
    },
  };
}

function paintPatches(c: CanvasRenderingContext2D): void {
  const cell = S / 4;
  lettering(c, 'SWAT', 14, 13, 164, cell - 26, '#efb21d');
  lettering(c, 'AGENT', 14, cell + 13, 164, cell - 26, '#efc41d');
  lettering(c, 'AGENT', 16, cell * 2 + 17, 160, cell - 34, '#232a33');
  // Zwykła etykieta: pasek i dwie linijki.
  c.fillStyle = '#aeb6bc';
  c.fillRect(14, cell * 3 + 16, 38, 32);
  c.fillRect(62, cell * 3 + 18, 112, 9);
  c.fillRect(62, cell * 3 + 36, 78, 9);
  // Tarcza z dwoma krokwiami na ramię terrorysty.
  c.save();
  c.translate(S * 0.75 + cell / 2, cell / 2);
  c.strokeStyle = '#e0b02c';
  c.lineWidth = 3.5;
  c.beginPath();
  c.moveTo(-20, -22);
  c.lineTo(20, -22);
  c.lineTo(20, 4);
  c.quadraticCurveTo(16, 20, 0, 26);
  c.quadraticCurveTo(-16, 20, -20, 4);
  c.closePath();
  c.stroke();
  c.lineWidth = 5;
  for (const y of [-2, 10]) {
    c.beginPath();
    c.moveTo(-12, y);
    c.lineTo(0, y - 11);
    c.lineTo(12, y);
    c.stroke();
  }
  c.restore();
}

/** Szyba gogli: żółto-zielone lustro z ciemnym odbiciem horyzontu i smugą światła. */
function paintMirror(c: CanvasRenderingContext2D): void {
  const g = c.createLinearGradient(0, 0, 0, S);
  for (const [at, col] of [[0, '#5d6d12'], [0.16, '#a9bb1e'], [0.36, '#eef04e'], [0.5, '#c3cf2c'], [0.54, '#5a6413'], [0.72, '#8d8a1c'], [1, '#c47a22']] as const) g.addColorStop(at, col);
  c.fillStyle = g;
  c.fillRect(0, 0, S, S);
  // Dachy i niebo odbite w szybie.
  c.fillStyle = 'rgba(38,46,14,0.75)';
  c.beginPath();
  c.moveTo(0, S * 0.62);
  for (const [x, y] of [[0, 0.5], [0.12, 0.5], [0.14, 0.44], [0.27, 0.44], [0.29, 0.52], [0.46, 0.55], [0.6, 0.52], [0.62, 0.42], [0.76, 0.42], [0.78, 0.5], [1, 0.47]]) c.lineTo(S * x, S * y);
  c.lineTo(S, S * 0.6);
  c.quadraticCurveTo(S / 2, S * 0.72, 0, S * 0.62);
  c.fill();
  c.fillStyle = 'rgba(255,255,226,0.5)';
  for (const [x, w] of [[0.2, 0.07], [0.31, 0.025]]) {
    c.beginPath();
    c.moveTo(S * (x + 0.08), 0);
    c.lineTo(S * (x + 0.08 + w), 0);
    c.lineTo(S * (x - 0.06 + w), S);
    c.lineTo(S * (x - 0.06), S);
    c.fill();
  }
  const side = c.createLinearGradient(0, 0, S, 0);
  for (const [at, a] of [[0, 0.7], [0.14, 0], [0.86, 0], [1, 0.7]]) side.addColorStop(at, `rgba(30,34,8,${a})`);
  c.fillStyle = side;
  c.fillRect(0, 0, S, S);
}

/** Miękka plama koloru w układzie płótna. */
function blob(c: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, col: string): void {
  c.save();
  c.translate(x, y);
  c.scale(rx, ry);
  const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
  g.addColorStop(0, col);
  g.addColorStop(0.55, col.replace(/[\d.]+\)$/, (a) => `${parseFloat(a) * 0.45})`));
  g.addColorStop(1, col.replace(/[\d.]+\)$/, '0)'));
  c.fillStyle = g;
  c.fillRect(-1, -1, 2, 2);
  c.restore();
}

interface Person {
  skin: string;
  brow: string;
  /** Grubość brwi i odstęp łuku od oka. */
  browW: number;
  browUp: number;
  lip: string;
  lipLow: string;
  iris: string;
  /** Rzęsy i kreska powieki. */
  lash: number;
  /** Zarost namalowany pod brodą z geometrii. */
  stubble: string | null;
  blush: number;
}
const AGENT: Person = { skin: '#c08c6c', brow: '#3d2718', browW: 1.5, browUp: 0.0165, lip: '#9a4f45', lipLow: '#b0645a', iris: '#4b3420', lash: 1.5, stubble: null, blush: 0.34 };
const BEARDED: Person = { skin: '#b07c58', brow: '#24160e', browW: 2.6, browUp: 0.0145, lip: '#7f4a3d', lipLow: '#93594b', iris: '#33220f', lash: 0.8, stubble: '34,20,12', blush: 0.24 };

/** Cała twarz w rzucie od przodu (okno `FACE`): rysy leżą tam, gdzie ma je `faceSdf`. */
function paintPerson(px: Uint8Array, at: number, p: Person): void {
  const K = S / FACE.w, Q = S / FACE.h;
  const X = (x: number): number => S / 2 - x * K, Y = (y: number): number => (FACE.top - y) * Q;
  const d = draw((c) => {
    const spot = (x: number, y: number, rx: number, ry: number, col: string): void => blob(c, X(x), Y(y), rx * K, ry * Q, col);
    c.fillStyle = p.skin;
    c.fillRect(0, 0, S, S);
    // Bryła: jasne czoło, nos i kości policzkowe, ciemniejsze skronie i żuchwa.
    spot(0, 1.79, 0.05, 0.026, 'rgba(255,214,176,0.34)');
    spot(0, 1.725, 0.008, 0.034, 'rgba(255,220,188,0.42)');
    spot(0, 1.7015, 0.0085, 0.0075, 'rgba(255,214,186,0.4)');
    spot(0, 1.638, 0.018, 0.014, 'rgba(246,190,154,0.3)');
    for (const s of [-1, 1]) {
      spot(s * 0.05, 1.712, 0.026, 0.017, 'rgba(255,206,170,0.36)');
      spot(s * 0.047, 1.694, 0.03, 0.026, `rgba(178,72,50,${p.blush})`);
      spot(s * 0.075, 1.755, 0.028, 0.06, 'rgba(92,48,32,0.2)');
      spot(s * 0.066, 1.655, 0.04, 0.046, 'rgba(88,44,30,0.16)');
      spot(s * 0.0325, 1.7455, 0.026, 0.0175, 'rgba(96,46,32,0.5)');
      spot(s * 0.0155, 1.7415, 0.0085, 0.02, 'rgba(84,38,28,0.5)');
      spot(s * 0.0125, 1.712, 0.0075, 0.03, 'rgba(110,54,38,0.42)');
      spot(s * 0.034, 1.7235, 0.02, 0.0085, 'rgba(120,58,50,0.36)');
      // skrzydełko nosa, dziurka i bruzda do ust
      spot(s * 0.0145, 1.6985, 0.0075, 0.0085, 'rgba(120,50,38,0.55)');
      spot(s * 0.0072, 1.6928, 0.0052, 0.0034, 'rgba(38,12,10,0.95)');
      c.strokeStyle = `rgba(100,48,36,${p.stubble ? 0.3 : 0.14})`;
      c.lineWidth = 3.4;
      c.beginPath();
      c.moveTo(X(s * 0.0185), Y(1.697));
      c.quadraticCurveTo(X(s * 0.031), Y(1.683), X(s * 0.0305), Y(1.667));
      c.stroke();
    }
    spot(0, 1.6865, 0.02, 0.0065, 'rgba(110,50,38,0.4)');
    spot(0, 1.652, 0.02, 0.006, 'rgba(96,44,34,0.55)');
    spot(0, 1.606, 0.08, 0.02, 'rgba(70,34,24,0.25)');
    if (p.stubble) {
      spot(0, 1.64, 0.1, 0.06, `rgba(${p.stubble},0.75)`);
      for (const s of [-1, 1]) spot(s * 0.075, 1.68, 0.04, 0.06, `rgba(${p.stubble},0.7)`);
    }
    // Oczy
    for (const s of [-1, 1]) {
      const ex = s * 0.0325, ey = 1.7385;
      const lid = (up: number, dn: number): void => {
        c.beginPath();
        c.moveTo(X(ex - s * 0.0155), Y(ey - 0.0018));
        c.bezierCurveTo(X(ex - s * 0.009), Y(ey + up), X(ex + s * 0.007), Y(ey + up * 1.05), X(ex + s * 0.0155), Y(ey + 0.0012));
        c.bezierCurveTo(X(ex + s * 0.008), Y(ey - dn), X(ex - s * 0.006), Y(ey - dn), X(ex - s * 0.0155), Y(ey - 0.0018));
        c.closePath();
      };
      c.save();
      lid(0.0078, 0.0058);
      c.fillStyle = '#cfc4b8';
      c.fill();
      c.clip();
      const disc = (r: number, col: string): void => {
        c.fillStyle = col;
        c.beginPath();
        c.ellipse(X(ex), Y(ey + 0.0004), r * K, r * Q, 0, 0, 7);
        c.fill();
      };
      disc(0.0063, '#1c120a');
      disc(0.0056, p.iris);
      disc(0.0026, '#050303');
      c.fillStyle = 'rgba(20,8,6,0.55)';
      c.fillRect(0, Y(ey + 0.009), S, 0.0052 * Q);
      c.fillStyle = '#fff';
      c.fillRect(X(ex) - 3.4, Y(ey + 0.0032), 2.4, 2.6);
      c.restore();
      c.lineCap = 'round';
      c.strokeStyle = '#1d0f0a';
      c.lineWidth = 1.9 * p.lash;
      c.beginPath();
      c.moveTo(X(ex - s * 0.0158), Y(ey - 0.0014));
      c.bezierCurveTo(X(ex - s * 0.009), Y(ey + 0.0082), X(ex + s * 0.007), Y(ey + 0.0086), X(ex + s * 0.0172), Y(ey + 0.0012));
      c.stroke();
      c.strokeStyle = 'rgba(92,46,34,0.6)';
      c.lineWidth = 1.5;
      c.beginPath();
      c.moveTo(X(ex + s * 0.015), Y(ey));
      c.bezierCurveTo(X(ex + s * 0.008), Y(ey - 0.0066), X(ex - s * 0.006), Y(ey - 0.0066), X(ex - s * 0.015), Y(ey - 0.003));
      c.stroke();
      c.strokeStyle = 'rgba(84,42,30,0.55)';
      c.lineWidth = 1.7;
      c.beginPath();
      c.moveTo(X(ex - s * 0.0145), Y(ey + 0.0042));
      c.bezierCurveTo(X(ex - s * 0.007), Y(ey + 0.0122), X(ex + s * 0.008), Y(ey + 0.0126), X(ex + s * 0.0178), Y(ey + 0.004));
      c.stroke();
      // Brew włosek po włosku.
      for (let i = 0; i < 40; i++) {
        const f = i / 39;
        const bx = s * (0.0135 + f * 0.0375), by = ey + p.browUp + Math.sin(Math.min(1, f * 1.3) * Math.PI * 0.6) * 0.0052 - f * f * 0.0045;
        c.strokeStyle = p.brow;
        c.globalAlpha = 0.85 - f * 0.25;
        c.lineWidth = p.browW * (1.15 - f * 0.6);
        c.beginPath();
        c.moveTo(X(bx), Y(by - 0.0024 * (1 - f * 0.6)));
        c.lineTo(X(bx + s * (0.001 + f * 0.005)), Y(by + 0.0032 * (1 - f * 0.8)));
        c.stroke();
      }
      c.globalAlpha = 1;
    }
    // Usta
    const my = 1.6695, mw = 0.0245;
    c.fillStyle = p.lip;
    c.beginPath();
    c.moveTo(X(mw), Y(my));
    c.bezierCurveTo(X(0.012), Y(my + 0.006), X(0.006), Y(my + 0.0086), X(0), Y(my + 0.0062));
    c.bezierCurveTo(X(-0.006), Y(my + 0.0086), X(-0.012), Y(my + 0.006), X(-mw), Y(my));
    c.closePath();
    c.fill();
    c.fillStyle = p.lipLow;
    c.beginPath();
    c.moveTo(X(mw), Y(my));
    c.bezierCurveTo(X(0.012), Y(my - 0.0118), X(-0.012), Y(my - 0.0118), X(-mw), Y(my));
    c.closePath();
    c.fill();
    spot(0, my - 0.0056, 0.011, 0.0034, 'rgba(255,190,170,0.35)');
    c.strokeStyle = 'rgba(52,18,16,0.85)';
    c.lineWidth = 1.8;
    c.beginPath();
    c.moveTo(X(mw + 0.001), Y(my - 0.0006));
    c.quadraticCurveTo(X(0.008), Y(my + 0.0016), X(0), Y(my - 0.0002));
    c.quadraticCurveTo(X(-0.008), Y(my + 0.0016), X(-mw - 0.001), Y(my - 0.0006));
    c.stroke();
    if (p.stubble) {
      // Wąs: włoski od rynienki nosa w dół i na boki.
      for (let i = 0; i < 130; i++) {
        const f = ((i * 0.618034) % 1) * 2 - 1, g = (i * 0.754878) % 1;
        const x = f * 0.033, y = 1.6875 - Math.abs(f) ** 1.6 * 0.011 - g * 0.009;
        c.strokeStyle = `rgba(${p.stubble},${0.55 + g * 0.4})`;
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(X(x), Y(y));
        c.lineTo(X(x + f * 0.006), Y(y - 0.0055));
        c.stroke();
      }
    }
  });
  const rng = new Rng(9), pores = field(70, 78, rng), blot = field(9, 10, rng);
  for (let i = 0; i < S * S; i++) {
    const u = (i % S) / S, v = Math.floor(i / S) / S, side = smoothstep(0.2, 0.32, Math.min(u, 1 - u)), k0 = 0.985 + ((pores(u, v) - 0.5) * 0.13 + (blot(u, v) - 0.5) * 0.12) * side;
    const red = (blot(v, u) - 0.5) * 0.1 * side;
    for (let k = 0; k < 3; k++) px[at + i * 4 + k] = clamp(toLinear(d[i * 4 + k]) * k0 * (k === 0 ? 1 : 1 - red), 0, 1) * 127.5;
    px[at + i * 4 + 3] = 122 + pores(u, v) * 16;
  }
}

function buildArrays(): { albedo: DataArrayTexture; normal: DataArrayTexture } {
  const n = S * S * 4;
  const alb = new Uint8Array(n * LAYERS), nor = new Uint8Array(n * LAYERS);
  const h = new Float32Array(S * S);
  const t: Texel = { h: 0, r: 0.5, g: 0.5, b: 0.5, rough: 0.5, ink: 0 };
  const painters = layerPainters();
  for (let l = 0; l < LAYERS; l++) {
    const p: Painter | undefined = painters[l];
    const base = l * n;
    if (!p) {
      paintPerson(alb, base, l === L.agent ? AGENT : BEARDED);
      new Uint32Array(nor.buffer, base, S * S).fill(0xff808080);
      continue;
    }
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        const i = y * S + x;
        t.ink = 0;
        p.at((x + 0.5) / S, (y + 0.5) / S, t);
        h[i] = t.h;
        const k = base + i * 4;
        alb[k] = clamp(t.r, 0, 1) * 255;
        alb[k + 1] = clamp(t.g, 0, 1) * 255;
        alb[k + 2] = clamp(t.b, 0, 1) * 255;
        alb[k + 3] = clamp(t.rough, 0, 1) * 255;
        nor[k + 2] = alb[k];
        nor[k + 3] = 255 * (1 - t.ink);
      }
    if (p.depth === 0) {
      for (let k = base; k < base + n; k += 4) nor[k] = nor[k + 1] = 128;
      continue;
    }
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        const gx = (h[y * S + ((x + 1) % S)] - h[y * S + ((x + S - 1) % S)]) * p.depth;
        const gy = (h[((y + 1) % S) * S + x] - h[((y + S - 1) % S) * S + x]) * p.depth;
        const l2 = 1 / Math.sqrt(gx * gx + gy * gy + 1);
        const k = base + (y * S + x) * 4;
        nor[k] = (-gx * l2 * 0.5 + 0.5) * 255;
        nor[k + 1] = (-gy * l2 * 0.5 + 0.5) * 255;
      }
  }
  const make = (d: Uint8Array): DataArrayTexture => {
    const x = new DataArrayTexture(d, S, S, LAYERS);
    x.format = RGBAFormat;
    x.wrapS = x.wrapT = RepeatWrapping;
    x.magFilter = LinearFilter;
    x.minFilter = LinearMipmapLinearFilter;
    x.generateMipmaps = true;
    x.anisotropy = 4;
    x.needsUpdate = true;
    return x;
  };
  return { albedo: make(alb), normal: make(nor) };
}

const VERT = /* glsl */ `
attribute vec3 aFold;
attribute vec3 aSurf;
varying vec2 vChUv;
varying vec3 vChFold;
varying vec3 vChSurf;
varying vec3 vChRest;`;

const FRAG = /* glsl */ `
uniform highp sampler2DArray uChAlbedo;
uniform highp sampler2DArray uChNormal;
varying vec2 vChUv;
varying vec3 vChFold;
varying vec3 vChSurf;
varying vec3 vChRest;
vec3 chPerturb(vec3 eye, vec3 n, vec2 st, vec2 d) {
  vec3 q0 = dFdx(eye), q1 = dFdy(eye);
  vec2 st0 = dFdx(st), st1 = dFdy(st);
  vec3 q1p = cross(q1, n), q0p = cross(n, q0);
  vec3 t = q1p * st0.x + q0p * st1.x;
  vec3 b = q1p * st0.y + q0p * st1.y;
  float det = max(dot(t, t), dot(b, b));
  float k = det == 0.0 ? 0.0 : inversesqrt(det);
  return normalize(n + (t * d.x + b * d.y) * k);
}`;

export interface CharacterMaterial {
  material: MeshStandardMaterial;
  dispose: () => void;
}

export function createCharacterMaterial(volume: LightVolume): CharacterMaterial {
  const { albedo, normal } = buildArrays();
  const mat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
  volume.patch(mat, true);
  const base = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey;
  mat.onBeforeCompile = (sh: WebGLProgramParametersWithUniforms, r) => {
    base.call(mat, sh, r);
    sh.uniforms.uChAlbedo = { value: albedo };
    sh.uniforms.uChNormal = { value: normal };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>${VERT}`)
      .replace('#include <uv_vertex>', '#include <uv_vertex>\nvChUv = uv;\nvChFold = aFold;\nvChSurf = aSurf;\nvChRest = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>${FRAG}`)
      .replace(
        '#include <map_fragment>',
        `vec3 chAt = vec3(vChUv, floor(vChSurf.z + 0.5));
        vec4 chA = texture(uChAlbedo, chAt);
        vec4 chT = texture(uChNormal, chAt);
        vec2 chN = (chT.xy * 2.0 - 1.0) * smoothstep(0.35, 0.85, vChSurf.x);
        vec3 chF = texture(uChNormal, vec3(vChFold.xy, ${L.folds}.0)).xyz;
        diffuseColor.rgb *= chA.rgb * 2.0 * mix(1.0, pow(chF.z * 2.0, 1.55), min(vChFold.z, 1.0));
        // Odzież ma nierówny, sprany odcień.
        float chG = texture(uChNormal, vec3(vec2(vChRest.x + vChRest.z, vChRest.y) * 1.3, ${L.folds}.0)).z * 2.0;
        diffuseColor.rgb *= 0.86 + 0.24 * chG;
        // Napisy i lamówki mają własny kolor, niezależny od koloru tkaniny pod nimi.
        vec3 chInk = chA.rgb * mix(1.0, pow(chF.z * 2.0, 1.55), min(vChFold.z, 1.0)) * (0.8 + 0.2 * chG);`,
      )
      // Pył osiada na butach i nogawkach. Dopiero po kolorze wierzchołków, inaczej ciemny mundur by go wygasił.
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        diffuseColor.rgb = mix(chInk, diffuseColor.rgb, chT.a);
        float chDust = (1.0 - smoothstep(0.0, 0.62, vChRest.y + (chG - 0.8) * 0.3)) * step(0.5, vChSurf.x);
        float chP = texture(uChNormal, vec3(vec2(vChRest.x - vChRest.z, vChRest.y + vChRest.z) * 3.7, ${L.folds}.0)).z * 2.0;
        chDust *= (0.04 + 0.24 * smoothstep(0.62, 1.05, chP * 0.7 + chG * 0.3)) * smoothstep(-0.05, 0.2, vChRest.y);
        // Ciemny mundur ma zostać ciemny: kurz mniej go rozjaśnia.
        chDust *= 0.35 + 0.65 * smoothstep(0.015, 0.12, dot(diffuseColor.rgb, vec3(0.33)));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.33, 0.25, 0.16) * (0.7 + 0.4 * chG), chDust);`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(vChSurf.x * chA.a * 2.0, 0.05, 1.0);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vChSurf.y;')
      .replace(
        '#include <normal_fragment_maps>',
        'normal = chPerturb(-vViewPosition, normal, vChFold.xy, chN + (chF.xy * 2.0 - 1.0) * vChFold.z);',
      )
      // Jaśniejszy obrys w świetle otoczenia: sylwetka odcina się od tła także w tunelu.
      .replace(
        '#include <aomap_fragment>',
        `float chRim = pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 3.0);
        reflectedLight.indirectDiffuse *= 1.0 + chRim * 1.1 * step(0.5, vChSurf.x);
        #include <aomap_fragment>`,
      );
  };
  mat.customProgramCacheKey = () => `${key.call(mat)}|postac5`;
  return {
    material: mat,
    dispose: () => {
      albedo.dispose();
      normal.dispose();
      mat.dispose();
    },
  };
}
