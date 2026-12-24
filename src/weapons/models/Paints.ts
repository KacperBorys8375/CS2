/**
 * Malowania: opis wzorów, ich wypalanie na karcie i wspólny kod GLSL.
 * Świat czyta wszystkie wzory z jednej małej tablicy tekstur, a pierwsza osoba i podgląd ostre wersje wypalane na żądanie (ok. 1 ms).
 * Wzór kładziemy z położenia wierzchołka w układzie broni, więc przechodzi bez przerw przez części i działa na każdym modelu.
 */
import {
  ClampToEdgeWrapping, Color, DataTexture, FloatType, GLSL3, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Mesh, NoBlending, OrthographicCamera, PlaneGeometry, RGBAFormat,
  RepeatWrapping, SRGBColorSpace, Scene, ShaderMaterial, UnsignedByteType, Vector2, Vector4, WebGLArrayRenderTarget, WebGLRenderTarget, type Material, type Texture, type WebGLRenderer,
} from 'three';
import { SKINS, WEARS, unpackTune } from '../Skins';
import { NOISE, painter, type PaintKind } from './PaintShaders';

/** Strefy broni w bitach nad warstwą detali (`surf.w`): metalowy korpus, polimer i drewno, magazynek, głownia noża. Zero = zawsze fabryczne. */
export const ZONE = { body: 1, grip: 2, mag: 4, blade: 8 } as const;
/** Zakres malowania: `full` razem z magazynkiem, `most` bez niego, `body` sam metal, `grip` sam polimer i drewno. */
const SCOPE = { full: ZONE.body | ZONE.grip | ZONE.mag, most: ZONE.body | ZONE.grip, body: ZONE.body, grip: ZONE.grip } as const;

export interface PaintDef {
  kind: PaintKind;
  /** Domyślnie `most`. */
  on?: keyof typeof SCOPE;
  /** Drugi ton na strefach poza zakresem: [barwa sRGB, chropowatość, metaliczność]. */
  two?: readonly [number, number, number];
  /** Paleta sRGB. */
  c: readonly number[];
  p?: readonly number[];
  /** Wielkość wzoru względem domyślnej; `span` = wzór rozpięty raz na całej długości broni. */
  scale?: number;
  span?: boolean;
  /** Największy obrót przy losowaniu ułożenia (rad); wzory bez kierunku mogą obracać się dowolnie. */
  turn?: number;
  /** Wykończenie [chropowatość, metaliczność] dla maski 0 i 1. */
  a: readonly [number, number];
  b?: readonly [number, number];
  /** Przetarcia krawędzi 0–1, połysk opalizujący i świecenie. */
  wear: number;
  pearl?: number;
  glow?: number;
  /** Głębokość wzoru w metrach: dodatnia wypycha maskę, ujemna ją graweruje. */
  relief?: number;
}

const PAINTS: Record<string, PaintDef> = {
  steppe: { kind: 'camo', on: 'full', c: [0xb29a6e, 0x8c7147, 0xc8b68e, 0x5d4a31, 0xd8caa8], p: [2, 2.6, 0.03], a: [0.72, 0], wear: 0.8 },
  moss: { kind: 'camo', on: 'full', c: [0x3f4a2b, 0x5d6638, 0x2a3020, 0x4a3823, 0x85834f], p: [2, 2, 0.05], a: [0.7, 0], wear: 0.8 },
  concrete: { kind: 'camo', on: 'full', c: [0x787d80, 0x9da2a4, 0x4f5458, 0x2d3034, 0xc9cccc], p: [1, 1.2, 0.04], a: [0.62, 0], wear: 0.8 },
  static: { kind: 'static', c: [0x39434b, 0x5a6a72, 0x222a31, 0x93a4a8, 0xe5564a], a: [0.55, 0.1], b: [0.4, 0], wear: 0.6 },
  oxide: { kind: 'oxide', c: [0x5d7580, 0x3d1d10, 0x7c3714, 0xb06226, 0xa8794f], p: [0.12], a: [0.42, 0.25], b: [0.95, 0.1], wear: 1 },
  runway: { kind: 'runway', c: [0x2b2e31, 0xe8761a, 0x1b1c1e, 0xe9e7de], a: [0.62, 0.05], b: [0.45, 0], wear: 0.7 },
  stonewash: { kind: 'stonewash', on: 'body', c: [0x26282b, 0x8f949a], a: [0.42, 0.9], b: [0.3, 1], wear: 1 },
  foam: { kind: 'foam', c: [0x0d2c55, 0x1c5f92, 0x9fd0e0, 0xf0f4ee], a: [0.3, 0.1], b: [0.42, 0], wear: 0.45 },
  comb: { kind: 'comb', c: [0x3a1c08, 0xb86406, 0xf6b52c, 0x241206], a: [0.6, 0], b: [0.16, 0.25], wear: 0.4 },
  twill: { kind: 'twill', c: [0x0b0c0e, 0x4e535a, 0xc62a22], p: [64, 1], a: [0.34, 0.35], b: [0.22, 0.45], wear: 0.25 },
  contour: { kind: 'contour', c: [0x33473a, 0x7b8460, 0xd9cfa6, 0x1f2b24, 0xf3ead0], a: [0.6, 0], b: [0.5, 0], wear: 0.6 },
  straw: { kind: 'straw', c: [0xd6b35c, 0xa85f28, 0x7a2f63, 0x2c3f9e, 0x5f9cc4], span: true, a: [0.24, 1], b: [0.36, 1], wear: 0.6 },
  prowl: { kind: 'prowl', c: [0xd9761c, 0x120d0a, 0xf0d9a8], a: [0.42, 0], b: [0.3, 0.1], wear: 0.55 },
  layers: { kind: 'layers', c: [0x62666d, 0xa6abb2], a: [0.18, 1], b: [0.44, 1], wear: 0.4 },
  board: { kind: 'board', on: 'full', c: [0x0c4a2c, 0x1f7d48, 0xe0b24a, 0xc9cdd0, 0x111416], a: [0.3, 0], b: [0.26, 1], wear: 0.4 },
  comic: { kind: 'comic', c: [0xf6cb2e, 0xe23b2e, 0x2aa3d4, 0x0e0e12, 0xf6f2e6], a: [0.42, 0], b: [0.36, 0], wear: 0.45 },
  frost: { kind: 'frost', c: [0x1d4a78, 0x6fb0d6, 0xf2faff], a: [0.14, 0.35], b: [0.6, 0], wear: 0.35 },
  orbweaver: { kind: 'web', c: [0x9c0f14, 0x4d0509, 0x0c0808], a: [0.2, 0.35], b: [0.5, 0], wear: 0.55 },
  temper: { kind: 'temper', on: 'body', c: [0x9aa0a6, 0xc9a04a, 0x7d3f86, 0x1f3fa6, 0x5fa9d8], a: [0.24, 1], b: [0.2, 1], wear: 0.45 },
  amethyst: { kind: 'gem', c: [0x2a0a52, 0x7a2fc0, 0xd59cff, 0xf4e2ff], a: [0.1, 0.55], b: [0.16, 0.3], wear: 0.35 },
  cherry: { kind: 'cherry', c: [0x12303a, 0xf7bfd0, 0xd64a7c, 0xf7d877, 0x4a2c20], a: [0.16, 0.15], b: [0.42, 0], wear: 0.35 },
  folk: { kind: 'folk', c: [0x0d0c10, 0xd5232f, 0x2d8a3a, 0xf2b61f, 0xe5569a], a: [0.24, 0], b: [0.4, 0], wear: 0.35 },
  midnight: { kind: 'neon', c: [0x0b0d1c, 0x19d8f0, 0xff2fa0, 0xffb13a], a: [0.26, 0.4], b: [0.5, 0], wear: 0.35, glow: 1.1 },
  aurora: { kind: 'aurora', c: [0x5a2ab0, 0x2a62c8, 0x12a08a, 0x58e08c, 0x14305c], span: true, a: [0.2, 0.75], b: [0.3, 0], wear: 0.3 },
  dragon: { kind: 'scales', c: [0x0f3b2a, 0x1f8f52, 0x9fd45a, 0xe9b949], p: [9, 1], a: [0.26, 0.55], b: [0.24, 1], wear: 0.4 },
  vein: { kind: 'vein', c: [0x101113, 0x5b5f66, 0xc48a2a, 0xffd778], a: [0.12, 0.05], b: [0.24, 1], wear: 0.25 },
  voltage: { kind: 'voltage', c: [0x070b1f, 0x1c3f9c, 0x3aa0ff, 0xf1f6ff], a: [0.2, 0.5], b: [0.4, 0], wear: 0.3, glow: 0.9 },
  sundown: { kind: 'sundown', c: [0xf6c833, 0xf4791f, 0xe52b62, 0x9a2ab8, 0x3b2fa8], span: true, a: [0.17, 0.85], wear: 0.25 },
  nacre: { kind: 'nacre', c: [0xe9e4ea, 0xbfd3d6, 0xf7eadf], a: [0.13, 0.45], b: [0.13, 0.45], wear: 0.2, pearl: 0.62 },
  nebula: { kind: 'nebula', c: [0x07061a, 0x31207c, 0xb02a94, 0x1f8ac8, 0xffb0d8], a: [0.14, 0.6], b: [0.3, 0], wear: 0.2, glow: 0.22 },
  bullion: { kind: 'scroll', c: [0xc98f26, 0xf3cb62, 0x6a4210], p: [8, 0.8], a: [0.2, 1], b: [0.55, 0.9], wear: 0, relief: -0.0004 },
  slate: { kind: 'cerakote', c: [0x42484e, 0x545b61, 0x353a3f], p: [0.08, 0.08, 0], a: [0.68, 0.05], wear: 0.8 },
  gunblue: { kind: 'anodize', on: 'body', c: [0x10151f, 0x25344f, 0x3a2a26, 0x4a5a78], p: [0.6, 0.55], a: [0.24, 0.95], b: [0.34, 0.95], wear: 0.9, turn: 0.1 },
  coyote: { kind: 'cerakote', on: 'full', c: [0x8c6f4a, 0x9d8159, 0x6b5233], p: [0.08, 0.08, 0.3], a: [0.74, 0], wear: 0.8 },
  birch: { kind: 'birch', on: 'full', c: [0xd3cdbf, 0xaea492, 0x2b2724, 0x85745f], a: [0.66, 0], b: [0.8, 0], wear: 0.7, turn: 0.1 },
  undergrowth: { kind: 'leaves', on: 'full', c: [0x2a2418, 0x5e6630, 0x8a7440, 0x3a4526, 0xa89a68], a: [0.7, 0], b: [0.62, 0], wear: 0.7, turn: Math.PI },
  pixelwood: { kind: 'digi', on: 'full', c: [0x59603a, 0x343b24, 0x1b1d17, 0x8d8a60], a: [0.7, 0], wear: 0.75, turn: 0 },
  pixeldust: { kind: 'digi', on: 'full', c: [0xb39d74, 0x8c7550, 0x5f4c34, 0xd6c8a4], a: [0.72, 0], wear: 0.75, turn: 0 },
  sandcoal: { kind: 'cerakote', on: 'grip', two: [0x2b2d2f, 0.58, 0.2], c: [0x96805a, 0xa9936b, 0x776241], p: [0.08, 0.08, 0.2], a: [0.74, 0], wear: 0.7 },
  shards: { kind: 'splinter', on: 'full', c: [0x74796c, 0x3c4a3e, 0x6b4a34, 0xa9a68f, 0x20241f], a: [0.66, 0], b: [0.66, 0], wear: 0.7, turn: Math.PI },
  cobalt: { kind: 'anodize', on: 'body', c: [0x0a1d52, 0x14409a, 0x060f33, 0x4a7cc8], p: [0.6, 0.25], a: [0.24, 1], b: [0.36, 1], wear: 0.5, turn: 0.1 },
  ember: { kind: 'anodize', on: 'body', c: [0x6e2a12, 0xa9552c, 0x3f1610, 0xd99a70], p: [0.6, 0.35], a: [0.24, 1], b: [0.36, 1], wear: 0.5, turn: 0.1 },
  enamel: { kind: 'crackle', c: [0x7c120f, 0x981f18, 0xb9ac92, 0x1c0e0c, 0xb0493a], p: [0.4, 0], a: [0.3, 0], b: [0.85, 0], wear: 0.9, turn: Math.PI, relief: -0.0005 },
  chips: { kind: 'forged', on: 'full', c: [0x060708, 0x6c737b, 0xb4bcc4], a: [0.34, 0.3], b: [0.18, 0.6], wear: 0.25, turn: Math.PI },
  lastlap: { kind: 'racing', c: [0xb01218, 0xeeece4, 0x121214, 0xf2b21c], a: [0.2, 0.1], b: [0.24, 0], wear: 0.55, turn: 0 },
  verdigris: { kind: 'oxide', on: 'body', two: [0x2c2019, 0.6, 0], c: [0x7d5128, 0x1c322c, 0x3b7566, 0x74a08e, 0x432c17], p: [0.02], a: [0.34, 0.95], b: [0.88, 0.05], wear: 0.6, turn: Math.PI },
  python: { kind: 'python', c: [0xc9b48a, 0x7a5a34, 0x2a1d12, 0xe2d6b4], a: [0.34, 0], b: [0.26, 0], wear: 0.45, relief: 0.0006 },
  raindrops: { kind: 'damask', on: 'body', c: [0x4d5055, 0x94999f, 0x6a6e74], a: [0.42, 1], b: [0.2, 1], wear: 0.3, turn: Math.PI, relief: 0.00015 },
  carrara: { kind: 'marble', c: [0xe9e7e2, 0xcfcdc9, 0x6f7276, 0xb08a4a], a: [0.1, 0], b: [0.16, 0.6], wear: 0.3, turn: Math.PI },
  walnut: { kind: 'walnut', on: 'grip', two: [0x8a6a30, 0.3, 1], c: [0x2c1608, 0x7a4520, 0xb98a3a, 0xf0cf7a], a: [0.28, 0], b: [0.22, 1], wear: 0.3, turn: 0, relief: 0.0003 },
  banknote: { kind: 'guilloche', c: [0xd9dcc4, 0x2f6b4c, 0x14382a, 0xa8322a], a: [0.56, 0], b: [0.4, 0.1], wear: 0.55, turn: 0.2 },
  fangs: { kind: 'fang', c: [0xd9860f, 0xffc94a, 0x140d08, 0xfff0b8], a: [0.16, 0.85], b: [0.22, 0.4], wear: 0.3, turn: 0 },
  inkpool: { kind: 'ink', c: [0xeae6da, 0x101726, 0x24508a, 0xb7c7d2, 0xa8322a], a: [0.22, 0], b: [0.22, 0], wear: 0.4, turn: Math.PI },
  chapel: { kind: 'glass', c: [0x8f1320, 0x123f9a, 0x0f6b3a, 0xe0a21c, 0x5a1a7a], a: [0.08, 0.3], b: [0.55, 0.9], wear: 0.3, turn: Math.PI, glow: 0, relief: 0.0008 },
  nickel: { kind: 'engrave', on: 'body', two: [0x15161a, 0.2, 0.1], c: [0x9a9890, 0xdedbd2, 0x2a2825], a: [0.2, 1], b: [0.6, 0.85], wear: 0.15, turn: 0, relief: -0.0005 },
  eclipsesoot: { kind: 'eclipse', c: [0x050507, 0x1a1c26, 0x4a4f6a, 0x9aa0c4], a: [0.12, 0.8], b: [0.16, 0.9], wear: 0.25, turn: Math.PI },
  edo: { kind: 'wave', c: [0xe6d9b8, 0x10294f, 0x2f6a98, 0xf4efe0, 0x9cc0cc], a: [0.3, 0], b: [0.4, 0], wear: 0.35, turn: 0 },
  magma: { kind: 'crackle', c: [0x0d0a0a, 0x241a18, 0xff6a10, 0xc01804, 0xffd060], p: [0, 1], a: [0.7, 0.1], b: [0.6, 0], wear: 0.3, turn: Math.PI, glow: 1.5, relief: -0.0011 },
  eclipsecarmine: { kind: 'eclipse', c: [0x0a0204, 0x7a0618, 0xe0183a, 0xff7a8a], a: [0.1, 0.85], b: [0.14, 0.9], wear: 0.2, turn: Math.PI },
  eclipseazure: { kind: 'eclipse', c: [0x02040f, 0x0a2aa0, 0x1f7aff, 0x9ad6ff], a: [0.1, 0.85], b: [0.14, 0.9], wear: 0.2, turn: Math.PI },
  rosegold: { kind: 'engrave', on: 'body', two: [0xcbc2b0, 0.3, 0], c: [0xb8735c, 0xf0b89c, 0x4a2018], a: [0.17, 1], b: [0.5, 0.9], wear: 0.1, turn: 0, relief: -0.0005 },
  eclipseemerald: { kind: 'eclipse', c: [0x010a06, 0x04663a, 0x12d880, 0xb6ffd8], a: [0.09, 0.85], b: [0.12, 0.9], wear: 0.15, turn: Math.PI },
  hetman: { kind: 'engrave', on: 'body', two: [0x4a070f, 0.24, 0], c: [0xb98420, 0xffd873, 0x3a1c06], p: [1], a: [0.16, 1], b: [0.45, 0.9], wear: 0.1, turn: 0, relief: -0.0006 },
};

/** Warstwy: najpierw malowania broni (numer − 1), dalej wzory rękawic dopisane przez `glovePaint`. */
const LAYERS: PaintDef[] = SKINS.slice(1).map((s) => {
  const d = PAINTS[s.id];
  if (!d) throw new Error(`Malowanie ${s.id} nie ma wzoru`);
  return d;
});
/** Tyle warstw trafia do tablicy świata. */
export const WORLD_LAYERS = LAYERS.length;
export const paintLayer = (skin: number): number => skin - 1;
/** Rejestruje wzór rękawic i zwraca jego warstwę. */
export function glovePaint(d: PaintDef): number {
  return LAYERS.push(d) - 1;
}

/** Długość broni na osi −Z: gdzie się zaczyna i ile mierzy (m), oraz strefy, które mają na niej wyraźny udział. */
export interface Extent {
  from: number;
  len: number;
  zones: number;
}
/** Liczba 0..1 z ziarna wzoru; ziarno 0 to zawsze ułożenie domyślne. */
function shift(seed: number, n: number): number {
  let h = Math.imul(seed * 8 + n, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}
/** Ułożenie wzoru: x, y = cosinus i sinus obrotu razy powtórzenia na metr, z, w = przesunięcie. */
export function paintFit(layer: number, e: Extent, seed: number, out: Vector4): Vector4 {
  const d = LAYERS[layer];
  const r = (n: number): number => (seed === 0 ? 0 : shift(seed, n) * 2 - 1);
  if (d.span) {
    // Przejście barw mieści się na broni raz, więc ziarno je odwraca, pochyla i przesuwa tylko w poprzek.
    const k = (r(1) < -0.2 ? -0.94 : 0.94) / e.len, a = r(2) * 0.12;
    const kc = k * Math.cos(a), ks = k * Math.sin(a), mid = e.from + e.len / 2;
    return out.set(kc, ks, 0.5 - mid * kc, 0.5 - mid * ks + r(3) * 0.22);
  }
  // Pistolet dostaje drobniejszy wzór niż karabin, żeby zawsze było widać kilka powtórzeń, a nie jedną plamę.
  const k = 1 / ((0.125 + 0.15 * e.len) * (d.scale ?? 1)), a = r(1) * (d.turn ?? 0.35);
  return out.set(k * Math.cos(a), k * Math.sin(a), (e.len * 7.3 + 1 + r(2)) % 1, (e.len * 3.7 + 1 + r(3)) % 1);
}
/** Strefy ze wzorem i z drugim tonem. Gdy na broni prawie nie ma stref z zakresu (np. sam metal na pistolecie z polimeru), wzór kładzie się wszędzie. */
export function paintTones(layer: number, e: Extent, knife: boolean, out: Vector2): Vector2 {
  if (knife) return out.set(ZONE.blade, 0);
  const d = LAYERS[layer];
  const on = SCOPE[d.on ?? 'most'];
  const a = e.zones & on ? on : SCOPE.most;
  return out.set(a, d.two ? SCOPE.most & ~a : 0);
}
const tint = new Color();
export const finishA = (d: PaintDef, out: Vector4): Vector4 => out.set(...d.a, ...(d.b ?? d.a));
/** Barwa i chropowatość drugiego tonu. */
export function finishC(d: PaintDef, out: Vector4): Vector4 {
  tint.setHex(d.two?.[0] ?? 0);
  return out.set(tint.r, tint.g, tint.b, d.two?.[1] ?? 0.5);
}
/** Stan broni jako liczba 0..1 dla shaderów. */
export const wearLevel = (tune: number): number => unpackTune(tune).wear / (WEARS.length - 1);

const blank = new DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
blank.needsUpdate = true;

/** Zdarta farba na broni w świecie: maska w kanale alfa ostatniej warstwy tablicy. */
const SCUFF: PaintDef = { kind: 'scuff', c: [], a: [0, 0], wear: 0 };

/** Zestaw uniformów jednego materiału (broń albo rękawice). */
export class PaintSlot {
  readonly uPaint: { value: Texture } = { value: blank };
  readonly uPaintFit = { value: new Vector4() };
  readonly uPaintA = { value: new Vector4() };
  /** Przetarcia, opalizacja, świecenie i głębokość wzoru. */
  readonly uPaintB = { value: new Vector4() };
  readonly uPaintC = { value: new Vector4() };
  /** Strefy ze wzorem i z drugim tonem, stan broni 0..1, metaliczność drugiego tonu. */
  readonly uPaintZ = { value: new Vector4() };
  private layer = -1;

  /** Włącza wzór; `layer` < 0 wyłącza. Tani, więc można wołać co klatkę. `tune` jak w `Loadout`, `small` = wersja robocza do miniatur. */
  set(layer: number, e: Extent, knife = false, tune = 0, small = false): void {
    const t = layer < 0 ? null : small ? paints.draft(layer) : paints.sharp(layer);
    const z = this.uPaintZ.value;
    z.z = wearLevel(tune);
    if (!t) {
      this.layer = -1;
      z.x = z.y = 0;
      return;
    }
    this.uPaint.value = t;
    paintFit(layer, e, unpackTune(tune).seed, this.uPaintFit.value);
    paintTones(layer, e, knife, tones);
    z.x = tones.x;
    z.y = tones.y;
    if (layer === this.layer) return;
    this.layer = layer;
    const d = LAYERS[layer];
    finishA(d, this.uPaintA.value);
    this.uPaintB.value.set(d.wear, d.pearl ?? 0, d.glow ?? 0, d.relief ?? 0);
    finishC(d, this.uPaintC.value);
    z.w = d.two?.[2] ?? 0;
  }
}
const tones = new Vector2();

/** Dla shadera wierzchołków: 1 = wzór, 2 = drugi ton, 0 = powierzchnia fabryczna. */
export const PAINT_TONE = /* glsl */ `
float paintTone(int zone, vec2 m) { return (zone & int(m.x)) > 0 ? 1.0 : (zone & int(m.y)) > 0 ? 2.0 : 0.0; }`;

/** Dwa rzuty (z boku i z góry) z wąskim przejściem; `TAP` podaje materiał. Ściany czołowe obsługuje przesunięcie o x. */
export const PAINT_GLSL = /* glsl */ `
vec2 paintUv(vec2 q, vec4 fit) { return vec2(q.x * fit.x - q.y * fit.y, q.x * fit.y + q.y * fit.x) + fit.zw; }
vec4 paintAt(vec3 p, vec3 n, vec4 fit) {
  vec3 w = abs(n);
  vec2 a = paintUv(vec2(p.x * w.z - p.z, p.y), fit), b = paintUv(vec2(-p.z, p.x), fit);
  return mix(PAINT_TAP(a), PAINT_TAP(b), smoothstep(0.42, 0.58, w.y / (w.x + w.y + w.z * 0.5 + 1e-4)));
}
/* Opalizacja: odcień płynie z kątem patrzenia i fazą zapisaną w masce. */
vec3 paintPearl(vec3 c, float phase, float facing, float k) {
  vec3 h = 0.5 + 0.5 * cos(6.2831853 * (phase + facing * 1.7 + vec3(0.0, 0.33, 0.67)));
  return mix(c, c * (0.25 + 1.15 * h), k);
}`;

const WORLD_SIZE = 256;
const DRAFT_SIZE = 512;
/** Ile ostrych wzorów trzymamy: broń główna, pistolet, nóż i rękawice z zapasem na obserwowanie innych. */
const KEEP = 7;
/** Ile wzorów naraz kompiluje się w tle, gdy menu już działa. */
const BATCH = 4;

class PaintShop {
  /** Tablica małych wzorów dla modeli w świecie. */
  readonly world: { value: Texture | null } = { value: null };
  private r: WebGLRenderer | null = null;
  private size = 1024;
  private readonly mats = new Map<PaintKind, ShaderMaterial>();
  private readonly scene = new Scene();
  private readonly quad = new Mesh(new PlaneGeometry(2, 2));
  private readonly cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private noise: WebGLRenderTarget | null = null;
  private scratch: { rt: WebGLRenderTarget; layer: number } | null = null;
  private readonly pool: { rt: WebGLRenderTarget; layer: number; used: number }[] = [];
  private clock = 0;
  private compiling: Promise<unknown> | null = null;

  /**
   * Zleca kompilację szumu i wszystkich wzorów, zaczynając od warstw `mine` — im wcześniej podczas wczytywania, tym lepiej.
   * Nic nie zostaje na później: wzory dorabiane po wczytaniu zatrzymywały obraz graczowi, który od razu kliknął „Graj”.
   */
  start(r: WebGLRenderer, size: number, mine: readonly number[]): void {
    this.r = r;
    this.size = size;
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    const o = { glslVersion: GLSL3, vertexShader: 'out vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', depthTest: false, depthWrite: false, blending: NoBlending, toneMapped: false };
    this.noise = new WebGLRenderTarget(512, 512, { type: HalfFloatType, format: RGBAFormat, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, wrapS: RepeatWrapping, wrapT: RepeatWrapping, depthBuffer: false });
    const uN = { value: this.noise.texture };
    for (const d of [...LAYERS, SCUFF])
      if (!this.mats.has(d.kind))
        this.mats.set(d.kind, new ShaderMaterial({ ...o, fragmentShader: painter(d.kind), uniforms: { uN, uC: { value: [0, 1, 2, 3, 4].map(() => new Color()) }, uP: { value: new Vector4() }, uPx: { value: 1 }, uLod: { value: 0 } } }));
    const first = new ShaderMaterial({ ...o, fragmentShader: NOISE });
    const kinds = new Set([SCUFF, ...mine.map((l) => LAYERS[l])].map((d) => d.kind));
    const rest = [...this.mats.keys()].filter((k) => !kinds.has(k));
    this.compiling = (async () => {
      await this.compile([first, ...[...kinds].map((k) => this.mats.get(k)!)]);
      this.draw(first, this.noise!);
      first.dispose();
      while (rest.length) await this.compile(rest.splice(0, BATCH).map((k) => this.mats.get(k)!));
    })();
  }

  private compile(mats: ShaderMaterial[]): Promise<unknown> {
    const r = this.r!, warm = new Scene();
    for (const m of mats) {
      const q = new Mesh(this.quad.geometry, m);
      q.frustumCulled = false;
      warm.add(q);
    }
    const prev = r.getRenderTarget();
    r.setRenderTarget(this.noise);
    const done = r.compileAsync(warm, this.cam);
    r.setRenderTarget(prev);
    return done;
  }

  /** Zakłada tablicę świata i wypala w niej wszystkie malowania. */
  async finish(): Promise<void> {
    await this.compiling;
    const rt = new WebGLArrayRenderTarget(WORLD_SIZE, WORLD_SIZE, WORLD_LAYERS + 1, {
      format: RGBAFormat, type: UnsignedByteType, colorSpace: SRGBColorSpace, generateMipmaps: false, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter,
      wrapS: RepeatWrapping, wrapT: RepeatWrapping, anisotropy: 4, depthBuffer: false,
    });
    rt.texture.wrapR = ClampToEdgeWrapping;
    this.bake(SCUFF, rt, WORLD_SIZE, WORLD_LAYERS);
    for (let i = 0; i < WORLD_LAYERS; i++) {
      // Mipmapy całej tablicy liczymy raz, po ostatniej warstwie.
      rt.texture.generateMipmaps = i === WORLD_LAYERS - 1;
      this.bake(LAYERS[i], rt, WORLD_SIZE, i);
      finishes.show(i);
    }
    this.world.value = rt.texture;
  }

  private draw(m: ShaderMaterial, rt: WebGLRenderTarget | WebGLArrayRenderTarget, at = 0): void {
    const r = this.r!;
    const prev = r.getRenderTarget(), auto = r.autoClear;
    r.autoClear = false;
    this.quad.material = m;
    r.setRenderTarget(rt, at);
    r.render(this.scene, this.cam);
    r.setRenderTarget(prev);
    r.autoClear = auto;
  }

  private bake(d: PaintDef, rt: WebGLRenderTarget | WebGLArrayRenderTarget, size: number, at = 0): void {
    const m = this.mats.get(d.kind)!;
    const u = m.uniforms;
    (u.uC.value as Color[]).forEach((c, i) => c.setHex(d.c[i] ?? 0));
    (u.uP.value as Vector4).set(d.p?.[0] ?? 0, d.p?.[1] ?? 0, d.p?.[2] ?? 0, d.p?.[3] ?? 0);
    u.uPx.value = 1 / size;
    u.uLod.value = Math.max(0, Math.log2(512 / size));
    this.draw(m, rt, at);
  }

  /** Ostry wzór dla pierwszej osoby; najdawniej używany ustępuje miejsca nowemu. */
  sharp(layer: number): Texture | null {
    if (!this.world.value) return null; // jeszcze trwa wczytywanie
    this.clock++;
    let e = this.pool.find((x) => x.layer === layer);
    if (!e) {
      if (this.pool.length < KEEP) {
        e = { rt: this.sheet(this.size), layer, used: 0 };
        this.pool.push(e);
      } else e = this.pool.reduce((a, b) => (b.used < a.used ? b : a));
      e.layer = layer;
      this.bake(LAYERS[layer], e.rt, this.size);
    }
    e.used = this.clock;
    return e.rt.texture;
  }

  /** Jedna robocza tekstura na wszystkie miniatury, żeby seria zdjęć nie wypychała wzorów używanych w grze. */
  draft(layer: number): Texture | null {
    if (!this.world.value) return null; // jeszcze trwa wczytywanie
    this.scratch ??= { rt: this.sheet(DRAFT_SIZE), layer: -1 };
    if (this.scratch.layer !== layer) this.bake(LAYERS[(this.scratch.layer = layer)], this.scratch.rt, DRAFT_SIZE);
    return this.scratch.rt.texture;
  }

  private sheet(s: number): WebGLRenderTarget {
    return new WebGLRenderTarget(s, s, {
      format: RGBAFormat, type: UnsignedByteType, colorSpace: SRGBColorSpace, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter,
      wrapS: RepeatWrapping, wrapT: RepeatWrapping, anisotropy: 8, depthBuffer: false,
    });
  }

  /** Oddaje pamięć po ekwipunku: zostaje `keep` ostatnio używanych wzorów. */
  trim(keep: number): void {
    this.scratch?.rt.dispose();
    this.scratch = null;
    this.pool.sort((a, b) => b.used - a.used);
    for (const e of this.pool.splice(keep)) e.rt.dispose();
  }
}

/**
 * Tabela wykończeń dla shadera świata: po cztery teksele na warstwę, ostatni mówi, czy wzór jest już wypalony.
 * Tekstura zamiast uniformów, bo przy tylu malowaniach zabrakłoby wektorów.
 */
class FinishTable {
  private readonly data = new Float32Array(WORLD_LAYERS * 16);
  readonly texture = new DataTexture(this.data, 4, WORLD_LAYERS, RGBAFormat, FloatType);

  constructor() {
    const v = new Vector4();
    LAYERS.slice(0, WORLD_LAYERS).forEach((d, i) => this.data.set([...finishA(d, v).toArray(), d.wear, d.pearl ?? 0, d.glow ?? 0, d.two?.[2] ?? 0, ...finishC(d, v).toArray()], i * 16));
    this.texture.needsUpdate = true;
  }
  show(layer: number): void {
    this.data[layer * 16 + 12] = 1;
    this.texture.needsUpdate = true;
  }
}
const finishes = new FinishTable();
export const paints = new PaintShop();

/**
 * Dokłada malowania do instancjonowanego materiału broni w świecie. Atrybut `aPaint` to ułożenie wzoru (`paintFit`), `aTone` = [numer
 * malowania, strefy wzoru, strefy drugiego tonu, stan 0..1], a strefa powierzchni przychodzi w czwartej składowej barwy wierzchołka. Wywołać po innych poprawkach shadera tego materiału.
 */
export function patchWorldPaint(mat: Material): void {
  const prev = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey();
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r);
    sh.uniforms.uPaints = paints.world;
    sh.uniforms.uFinish = { value: finishes.texture };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 aPaint;
        attribute vec4 aTone;
        ${PAINT_TONE}
        flat varying vec4 vPaint;
        flat varying vec3 vTone;
        varying vec3 vRest;
        varying vec3 vRestN;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vPaint = aPaint;
        vTone = vec3(aTone.x < 0.5 ? 0.0 : paintTone(int(color.a * 15.0 + 0.5), aTone.yz), aTone.x - 1.0, aTone.w);
        vRest = position;
        vRestN = normal;`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform mediump sampler2DArray uPaints;
        uniform highp sampler2D uFinish;
        flat varying vec4 vPaint;
        flat varying vec3 vTone;
        varying vec3 vRest;
        varying vec3 vRestN;
        #define PAINT_TAP(q) texture(uPaints, vec3(q, vTone.y))
        ${PAINT_GLSL}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float paintK = 0.0;
        vec4 paintA = vec4(0.5), paintB = vec4(0.0), pt = vec4(0.0);
        int pi = int(vTone.y + 0.5);
        if (vTone.x > 0.5 && texelFetch(uFinish, ivec2(3, pi), 0).x > 0.5) {
          paintA = texelFetch(uFinish, ivec2(0, pi), 0);
          paintB = texelFetch(uFinish, ivec2(1, pi), 0);
          pt = paintAt(vRest, vRestN, vPaint);
          if (vTone.x > 1.5) {
            vec4 flatTone = texelFetch(uFinish, ivec2(2, pi), 0);
            pt = vec4(flatTone.rgb, 0.0);
            paintA = vec4(flatTone.a, paintB.w, flatTone.a, paintB.w);
          }
          vec3 pc = pt.rgb;
          if (paintB.y > 0.0) pc = paintPearl(pc, pt.a, dot(normalize(vNormal), normalize(vViewPosition)), paintB.y);
          // Zużycie: wyblakła powłoka i łaty zdarte do fabrycznej powierzchni.
          float scuff = texture(uPaints, vec3(vec2(vRest.x - vRest.z, vRest.y) * 4.0, ${WORLD_LAYERS}.0)).a;
          paintK = 1.0 - smoothstep(0.0, 0.08, scuff - 0.95 + 0.46 * pow(vTone.z, 0.6)) * min(1.0, 0.45 + paintB.x);
          pc = mix(pc, vec3(dot(pc, vec3(0.3, 0.58, 0.12))) * 0.85, vTone.z * 0.3) * (1.0 - vTone.z * 0.12);
          diffuseColor.rgb = mix(diffuseColor.rgb, pc, paintK);
          paintA.xz = paintA.xz * (1.0 + vTone.z * 0.45) + vTone.z * 0.1;
        }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, max(0.22, mix(paintA.x, paintA.z, pt.a)), paintK);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, mix(paintA.y, paintA.w, pt.a) * 0.75, paintK);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += pt.rgb * (pt.a * paintB.z * paintK);`);
  };
  mat.customProgramCacheKey = () => `${key}-paint`;
}
