/** Materiał postaci: jeden MeshStandardMaterial, a tkaniny, nylon, skóra i twarze to warstwy dwóch tablic tekstur. */
import {
  DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, MeshStandardMaterial, RepeatWrapping, RGBAFormat, type WebGLProgramParametersWithUniforms,
} from 'three';
import type { LightVolume } from '../../map/LightVolume';
import { Rng, clamp, smoothstep } from '../math';

export const L = { cloth: 0, molle: 1, nylon: 2, plaid: 3, knit: 4, shemagh: 5, leather: 6, plain: 7, face: 8, camo: 9, folds: 10, skin: 11 } as const;
export type Layer = (typeof L)[keyof typeof L];
const LAYERS = 12;
const S = 256;

/** Bok kafla w metrach dla każdej warstwy. */
export const TILE: Record<number, number> = {
  [L.cloth]: 0.11, [L.molle]: 0.1524, [L.nylon]: 0.09, [L.plaid]: 0.17, [L.knit]: 0.05, [L.shemagh]: 0.066, [L.leather]: 0.12, [L.plain]: 0.25,
  [L.face]: 1, [L.camo]: 0.5, [L.folds]: 0.4, [L.skin]: 0.13,
};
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
}

const grey = (t: Texel, v: number): void => {
  t.r = t.g = t.b = v;
};

/** Wzory warstw: u, v w 0..1; kolory są mnożnikiem, gdzie 0,5 = bez zmian. */
function layerPainters(): Partial<Record<number, { depth: number; at: (u: number, v: number, t: Texel) => void }>> {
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
  const camoA = field(5, 7, rng), camoB = field(11, 15, rng), camoC = field(6, 8, rng), camoD = field(13, 17, rng);
  return {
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
        const k = (0.95 + (mottle(u, v) - 0.5) * 0.4 + (twill - 0.5) * 0.07) * 0.5;
        t.r = k * (1.12 - dark * 0.72 + thin * 0.55);
        t.g = k * (1.08 - dark * 0.7 + thin * 0.75);
        t.b = k * (1.02 - dark * 0.55 + thin * 0.8);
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
        const line = 1 - smoothstep(0.09, 0.17, net);
        const dot = 1 - smoothstep(0.12, 0.2, Math.min(Math.hypot(cx - 0.5, cy), Math.hypot(cx - 0.5, cy - 1)));
        const ink = Math.max(line, dot) * (0.75 + n64(u, v) * 0.25);
        const weave = Math.sin(u * 60 * tau) * Math.sin(v * 60 * tau) * 0.5 + 0.5;
        const k = 0.5 * (0.96 + (mottle(u, v) - 0.5) * 0.35 + (weave - 0.5) * 0.12);
        t.r = k * (1 - ink * 0.52);
        t.g = k * (1 - ink * 0.58);
        t.b = k * (1 - ink * 0.6);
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
      depth: 0.9,
      at: (u, v, t) => {
        const m = mottle(u, v), pore = n128(u, v), red = n9(v, u), vein = smoothstep(0.93, 1, 1 - Math.abs(f1(u, v) * 2 - 1));
        const hair = smoothstep(0.8, 0.95, hairs(u + v * 0.35, v));
        const k = 0.5 * (0.8 + m * 0.36 + (pore - 0.5) * 0.12) * (1 - hair * 0.22);
        t.r = k * (1.04 + (red - 0.5) * 0.12 - vein * 0.1);
        t.g = k * (0.99 - (red - 0.5) * 0.26 - vein * 0.02);
        t.b = k * (0.97 - (red - 0.5) * 0.22 + vein * 0.05);
        t.h = pore * 0.7 + n64(u, v) * 0.5 + vein * 0.5;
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
  };
}

/** Pasek oczu: skóra, brwi, powieki i tęczówki namalowane na płótnie. */
function paintFace(px: Uint8Array, at: number): void {
  const el = document.createElement('canvas');
  el.width = el.height = S;
  const c = el.getContext('2d', { willReadFrequently: true })!;
  c.fillStyle = '#a87857';
  c.fillRect(0, 0, S, S);
  const shade = (x: number, y: number, rx: number, ry: number, col: string): void => {
    c.save();
    c.translate(x, y);
    c.scale(rx, ry);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, col);
    g.addColorStop(1, col.replace(/[\d.]+\)$/, '0)'));
    c.fillStyle = g;
    c.fillRect(-1, -1, 2, 2);
    c.restore();
  };
  shade(128, 150, 11, 130, 'rgba(214,164,128,0.6)');
  for (const s of [-1, 1]) {
    const x = 128 + s * 38;
    shade(x, 108, 38, 96, 'rgba(48,26,19,0.92)');
    shade(x - s * 21, 150, 12, 74, 'rgba(58,30,22,0.6)');
    shade(x + s * 2, 176, 24, 26, 'rgba(92,48,40,0.55)');
    shade(x + s * 6, 215, 34, 44, 'rgba(205,140,108,0.6)');
    // białko, tęczówka i źrenica
    c.fillStyle = '#b9aea3';
    c.beginPath();
    c.ellipse(x, 130, 16, 19, 0, 0, 7);
    c.fill();
    c.fillStyle = '#3d2a1b';
    c.beginPath();
    c.ellipse(x - s, 127, 7, 19, 0, 0, 7);
    c.fill();
    c.fillStyle = '#070505';
    c.beginPath();
    c.ellipse(x - s, 127, 3.2, 10, 0, 0, 7);
    c.fill();
    c.fillStyle = '#ffffff';
    c.fillRect(x - s - 3, 116, 2, 5);
    // cień górnej powieki na oku
    shade(x, 113, 18, 15, 'rgba(20,10,8,0.75)');
    // powieki i rzęsy
    c.strokeStyle = '#2a1710';
    c.lineWidth = 5;
    c.beginPath();
    c.ellipse(x, 132, 17, 21, 0, Math.PI * 1.03, Math.PI * 1.97);
    c.stroke();
    c.strokeStyle = 'rgba(80,45,32,0.7)';
    c.lineWidth = 3;
    c.beginPath();
    c.ellipse(x, 130, 16, 21, 0, 0.1, Math.PI - 0.1);
    c.stroke();
    // brew
    c.lineCap = 'round';
    for (let i = 0; i < 46; i++) {
      // Włosek po włosku: gęste u nasady nosa, rzadsze i cieńsze ku skroni.
      const f = i / 45, bx = x + s * (-20 + f * 45), by = 74 - Math.sin(Math.min(1, f * 1.25) * Math.PI * 0.62) * 27 + f * 10;
      c.strokeStyle = `rgba(30,18,12,${0.85 - f * 0.3})`;
      c.lineWidth = 2.6 - f;
      c.beginPath();
      c.moveTo(bx, by + 11 - f * 6);
      c.lineTo(bx + s * (3 + f * 5), by - 9 + f * 8 + ((i * 7) % 5));
      c.stroke();
    }
  }
  shade(128, 90, 8, 60, 'rgba(110,66,46,0.5)');
  const d = c.getImageData(0, 0, S, S).data;
  const rng = new Rng(5), pores = field(80, 160, rng), blot = field(7, 14, rng);
  for (let i = 0; i < S * S; i++) {
    const u = (i % S) / S, v = Math.floor(i / S) / S, k0 = 0.86 + pores(u, v) * 0.16 + (blot(u, v) - 0.5) * 0.2;
    d[i * 4] *= k0;
    d[i * 4 + 1] *= k0 * (1.03 - blot(v, u) * 0.07);
    d[i * 4 + 2] *= k0 * (1.03 - blot(v, u) * 0.07);
    // Mnożnik względem szarości 1.0: wartość liniowa podzielona przez 2.
    for (let k = 0; k < 3; k++) px[at + i * 4 + k] = ((d[i * 4 + k] / 255) ** 2.2 * 255) / 2;
    px[at + i * 4 + 3] = 118;
  }
}

function buildArrays(): { albedo: DataArrayTexture; normal: DataArrayTexture } {
  const n = S * S * 4;
  const alb = new Uint8Array(n * LAYERS), nor = new Uint8Array(n * LAYERS);
  const h = new Float32Array(S * S);
  const t: Texel = { h: 0, r: 0.5, g: 0.5, b: 0.5, rough: 0.5 };
  const painters = layerPainters();
  for (let l = 0; l < LAYERS; l++) {
    const p = painters[l];
    const base = l * n;
    if (!p) {
      paintFace(alb, base);
      for (let i = 0; i < S * S; i++) nor.set([128, 128, 128, 255], base + i * 4);
      continue;
    }
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        const i = y * S + x;
        p.at((x + 0.5) / S, (y + 0.5) / S, t);
        h[i] = t.h;
        const k = base + i * 4;
        alb[k] = clamp(t.r, 0, 1) * 255;
        alb[k + 1] = clamp(t.g, 0, 1) * 255;
        alb[k + 2] = clamp(t.b, 0, 1) * 255;
        alb[k + 3] = clamp(t.rough, 0, 1) * 255;
        nor[k + 2] = alb[k];
        nor[k + 3] = 255;
      }
    for (let y = 0; y < S; y++)
      for (let x = 0; x < S; x++) {
        const gx = (h[y * S + ((x + 1) % S)] - h[y * S + ((x + S - 1) % S)]) * p.depth;
        const gy = (h[((y + 1) % S) * S + x] - h[((y + S - 1) % S) * S + x]) * p.depth;
        const l2 = 1 / Math.hypot(gx, gy, 1);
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
        vec2 chN = (texture(uChNormal, chAt).xy * 2.0 - 1.0) * smoothstep(0.35, 0.85, vChSurf.x);
        vec3 chF = texture(uChNormal, vec3(vChFold.xy, ${L.folds}.0)).xyz;
        diffuseColor.rgb *= chA.rgb * 2.0 * mix(1.0, pow(chF.z * 2.0, 1.55), min(vChFold.z, 1.0));
        // Odzież ma nierówny, sprany odcień.
        float chG = texture(uChNormal, vec3(vec2(vChRest.x + vChRest.z, vChRest.y) * 1.3, ${L.folds}.0)).z * 2.0;
        diffuseColor.rgb *= 0.86 + 0.24 * chG;`,
      )
      // Pył osiada na butach i nogawkach. Dopiero po kolorze wierzchołków, inaczej ciemny mundur by go wygasił.
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float chDust = (1.0 - smoothstep(0.0, 0.62, vChRest.y + (chG - 0.8) * 0.3)) * step(0.5, vChSurf.x);
        float chP = texture(uChNormal, vec3(vec2(vChRest.x - vChRest.z, vChRest.y + vChRest.z) * 3.7, ${L.folds}.0)).z * 2.0;
        chDust *= (0.05 + 0.34 * smoothstep(0.62, 1.05, chP * 0.7 + chG * 0.3)) * smoothstep(-0.05, 0.2, vChRest.y);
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
  mat.customProgramCacheKey = () => `${key.call(mat)}|postac4`;
  return {
    material: mat,
    dispose: () => {
      albedo.dispose();
      normal.dispose();
      mat.dispose();
    },
  };
}
