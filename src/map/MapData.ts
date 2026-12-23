/**
 * Mapa „de_piaskowiec”: opis logiczny (kolizje, strefy, spoty botów) i lista prymitywów wizualnych.
 * Plik nie dotyka DOM ani WebGL, więc symulacje meczów działają też w Node.
 *
 * Układ autorski: x 0..96 (zachód→wschód), z 0..96 (północ→południe), 1 m = 1 komórka.
 * Metoda: cały teren jest lity, a korytarze i place „wycinamy” prostokątami.
 */
import { Vector3 } from 'three';
import {
  CollisionWorld,
  SOLID_ALL,
  SOLID_BULLET,
  SOLID_PLAYER,
  SOLID_SIGHT,
  type RampDir,
  type SurfaceMat,
} from '../physics/CollisionWorld';
import { Rng } from '../engine/math';

export type TexName =
  | 'sand'
  | 'sandstone'
  | 'brick'
  | 'plaster'
  | 'concrete'
  | 'tile'
  | 'wood'
  | 'planks'
  | 'metal'
  | 'container'
  | 'cloth'
  | 'glass';

export interface VisBox {
  center: Vector3;
  half: Vector3;
  yaw: number;
  tex: TexName;
  tint: number;
  /** Tekstura rozciągnięta na ścianę (skrzynie) zamiast mapowania światowego. */
  fit?: boolean;
  castShadow?: boolean;
}

export interface VisRamp {
  min: Vector3;
  max: Vector3;
  dir: RampDir;
  tex: TexName;
  tint: number;
}

export interface VisCylinder {
  base: Vector3;
  radius: number;
  height: number;
  tex: TexName;
  tint: number;
}

export type PropKind = 'truck' | 'palm' | 'awning' | 'sandbags' | 'lamp' | 'wire';
export interface VisProp {
  kind: PropKind;
  pos: Vector3;
  yaw: number;
  size: Vector3;
  tint: number;
}

export interface Sign {
  text: string;
  pos: Vector3;
  yaw: number;
  width: number;
  height: number;
  flat?: boolean;
}

export type Team = 'T' | 'CT';
export type SiteId = 'A' | 'B';

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export interface Spawn {
  pos: Vector3;
  yaw: number;
}

export interface Spot {
  id: string;
  area: 'A' | 'B' | 'MID';
  /** hold = obrona CT, post = pilnowanie podłożonej bomby przez T. */
  use: ('hold' | 'post')[];
  pos: Vector3;
  look: Vector3[];
  crouch: boolean;
  /** Długa linia strzału — priorytet dla AWP. */
  sniper: boolean;
  /** Pozycja tylko dla snajpera. */
  sniperOnly: boolean;
}

export interface Callout extends Rect {
  name: string;
}

export interface MapDef {
  name: string;
  collision: CollisionWorld;
  boxes: VisBox[];
  ramps: VisRamp[];
  cylinders: VisCylinder[];
  props: VisProp[];
  signs: Sign[];
  spawns: Record<Team, Spawn[]>;
  buyZones: Record<Team, Rect>;
  sites: Record<SiteId, Rect>;
  plantSpots: Record<SiteId, Vector3[]>;
  spots: Spot[];
  callouts: Callout[];
  routes: Record<string, Vector3[]>;
  /** Punkty celowania granatów wsparcia dla botów. */
  nades: { id: string; from: Vector3; to: Vector3 }[];
  roofed: Rect[];
  bounds: Rect;
  /** Wysokość podłogi z uwzględnieniem ramp i schodów. */
  groundAt(x: number, z: number): number;
  isOpen(x: number, z: number): boolean;
}

export const MAP_SIZE = 96;
const O = MAP_SIZE / 2;
const N = MAP_SIZE;

const wx = (x: number): number => x - O;

export function buildMap(): MapDef {
  const world = new CollisionWorld();
  const boxes: VisBox[] = [];
  const ramps: VisRamp[] = [];
  const cylinders: VisCylinder[] = [];
  const props: VisProp[] = [];
  const signs: Sign[] = [];
  const roofed: Rect[] = [];
  const slopes: { min: Vector3; max: Vector3; dir: RampDir }[] = [];

  const open = new Uint8Array(N * N);
  const floorH = new Float32Array(N * N);
  const floorTex: TexName[] = new Array(N * N).fill('sand');
  const wallH = new Float32Array(N * N).fill(7.5);
  const wallTex: TexName[] = new Array(N * N).fill('sandstone');
  const wallTint = new Int32Array(N * N).fill(0xe8d3a8);

  // --- pomocnicze -------------------------------------------------------

  const paint = (x0: number, z0: number, x1: number, z1: number, h: number, tex: TexName, tint: number): void => {
    for (let z = z0; z < z1; z++)
      for (let x = x0; x < x1; x++) {
        const i = z * N + x;
        wallH[i] = h;
        wallTex[i] = tex;
        wallTint[i] = tint;
      }
  };
  const carve = (x0: number, z0: number, x1: number, z1: number, h: number, tex: TexName = 'sand'): void => {
    for (let z = z0; z < z1; z++)
      for (let x = x0; x < x1; x++) {
        const i = z * N + x;
        open[i] = 1;
        floorH[i] = h;
        floorTex[i] = tex;
      }
  };
  const fill = (x0: number, z0: number, x1: number, z1: number): void => {
    for (let z = z0; z < z1; z++) for (let x = x0; x < x1; x++) open[z * N + x] = 0;
  };
  const surf = (tex: TexName): SurfaceMat => {
    switch (tex) {
      case 'planks':
      case 'wood':
        return 'wood';
      case 'container':
      case 'metal':
        return 'metal';
      case 'sandstone':
      case 'brick':
        return 'brick';
      case 'glass':
        return 'tile';
      default:
        return tex as SurfaceMat;
    }
  };
  interface BoxOpt {
    tint?: number;
    yaw?: number;
    fit?: boolean;
    pen?: number;
    collide?: boolean;
    mask?: number;
    visual?: boolean;
    castShadow?: boolean;
  }
  /** Pudełko: środek podstawy (x, y, z) i pełne wymiary. */
  const box = (
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    tex: TexName,
    o: BoxOpt = {},
  ): void => {
    const center = new Vector3(wx(x), y + sy / 2, wx(z));
    const half = new Vector3(sx / 2, sy / 2, sz / 2);
    const yaw = o.yaw ?? 0;
    if (o.visual !== false)
      boxes.push({ center, half, yaw, tex, tint: o.tint ?? 0xffffff, fit: o.fit, castShadow: o.castShadow });
    if (o.collide === false) return;
    const opt = { mat: surf(tex), mask: o.mask ?? SOLID_ALL, penetration: o.pen ?? 0 };
    if (yaw) world.addRotatedBox(center, half, yaw, opt);
    else world.addBox(center.clone().sub(half), center.clone().add(half), opt);
  };
  const boxMM = (
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    tex: TexName,
    o: BoxOpt = {},
  ): void => box((x0 + x1) / 2, y0, (z0 + z1) / 2, x1 - x0, y1 - y0, z1 - z0, tex, o);

  const ramp = (r: [number, number, number, number], h0: number, h1: number, dir: RampDir, tex: TexName): void => {
    carve(r[0], r[1], r[2], r[3], h0, tex);
    const min = new Vector3(wx(r[0]), h0, wx(r[1]));
    const max = new Vector3(wx(r[2]), h1, wx(r[3]));
    slopes.push({ min, max, dir });
    ramps.push({ min, max, dir, tex, tint: 0xffffff });
    world.addRamp(min, max, dir, { mat: surf(tex) });
  };
  /** Schody: widoczne stopnie zatrzymują kule, a gracz idzie po gładkiej rampie. */
  const stairs = (r: [number, number, number, number], h0: number, h1: number, dir: RampDir, tex: TexName): void => {
    carve(r[0], r[1], r[2], r[3], h0, tex);
    const min = new Vector3(wx(r[0]), h0, wx(r[1]));
    const max = new Vector3(wx(r[2]), h1, wx(r[3]));
    slopes.push({ min, max, dir });
    world.addRamp(min, max, dir, { mat: surf(tex), mask: SOLID_PLAYER });
    const steps = Math.round((h1 - h0) / 0.2);
    const alongX = dir[1] === 'x';
    const run = (alongX ? r[2] - r[0] : r[3] - r[1]) / steps;
    for (let i = 0; i < steps; i++) {
      const top = h0 + ((i + 1) * (h1 - h0)) / steps;
      const s = dir[0] === '+' ? i * run : (steps - 1 - i) * run;
      const o: BoxOpt = { mask: SOLID_BULLET | SOLID_SIGHT, tint: 0xe9dcc0 };
      // Stopnie są lekko niżej niż rampa kolizji, żeby stopy nie wisiały w powietrzu.
      const y1 = top - ((h1 - h0) / steps) * 0.5;
      if (alongX) boxMM(r[0] + s, h0, r[1], r[0] + s + run, y1, r[3], tex, o);
      else boxMM(r[0], h0, r[1] + s, r[2], y1, r[1] + s + run, tex, o);
    }
  };
  const roof = (x0: number, z0: number, x1: number, z1: number, y0: number, y1: number): void => {
    boxMM(x0, y0, z0, x1, y1, z1, 'concrete', { tint: 0xcdbd9c });
    roofed.push({ x0: wx(x0), z0: wx(z0), x1: wx(x1), z1: wx(z1) });
  };
  const lintel = (x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, tex: TexName, tint: number): void =>
    boxMM(x0, y0, z0, x1, y1, z1, tex, { tint });

  const crate = (x: number, z: number, size = 1.2, y = 0, yaw = 0, tint = 0xffffff): void =>
    box(x, y, z, size, size, size, 'wood', { fit: true, yaw, pen: 0.55, tint });
  const metalCrate = (x: number, z: number, sx: number, sy: number, sz: number, y = 0, tint = 0x7f8c74): void =>
    box(x, y, z, sx, sy, sz, 'metal', { fit: true, tint });
  const container = (x: number, z: number, alongX: boolean, y: number, tint: number, len = 6): void =>
    box(x, y, z, alongX ? len : 2.4, 2.6, alongX ? 2.4 : len, 'container', { tint });
  const barrel = (x: number, z: number, y: number, tint: number): void => {
    cylinders.push({ base: new Vector3(wx(x), y, wx(z)), radius: 0.31, height: 0.95, tex: 'metal', tint });
    box(x, y, z, 0.54, 0.95, 0.54, 'metal', { visual: false });
  };
  const sandbags = (x: number, z: number, len: number, alongX: boolean, y: number): void => {
    props.push({
      kind: 'sandbags',
      pos: new Vector3(wx(x), y, wx(z)),
      yaw: alongX ? 0 : Math.PI / 2,
      size: new Vector3(len, 1.0, 0.7),
      tint: 0xcbb285,
    });
    box(x, y, z, alongX ? len : 0.7, 1.0, alongX ? 0.7 : len, 'cloth', { visual: false });
  };
  const truck = (x: number, z: number, alongX: boolean, y: number, tint: number, flip = false): void => {
    // Kabina po stronie +długość; kolizja: maska, kabina i skrzynia ładunkowa.
    const yaw = (alongX ? 0 : -Math.PI / 2) + (flip ? Math.PI : 0);
    props.push({ kind: 'truck', pos: new Vector3(wx(x), y, wx(z)), yaw, size: new Vector3(5.2, 2.1, 2.1), tint });
    const s = flip ? -1 : 1;
    const part = (cx: number, len: number, h: number): void => {
      const px = alongX ? x + cx * s : x;
      const pz = alongX ? z : z + cx * s;
      box(px, y, pz, alongX ? len : 2.0, h, alongX ? 2.0 : len, 'metal', { visual: false });
    };
    part(-1.25, 2.7, 1.25);
    part(0.85, 1.5, 2.0);
    part(2.1, 1.0, 1.25);
  };
  const palm = (x: number, z: number, y: number, h: number): void => {
    props.push({ kind: 'palm', pos: new Vector3(wx(x), y, wx(z)), yaw: x * 1.7, size: new Vector3(0.36, h, 0.36), tint: 0x8a6d48 });
    box(x, y, z, 0.36, h, 0.36, 'wood', { visual: false, mask: SOLID_PLAYER | SOLID_BULLET });
  };
  const awning = (x: number, z: number, y: number, w: number, d: number, yaw: number, tint: number): void => {
    props.push({ kind: 'awning', pos: new Vector3(wx(x), y, wx(z)), yaw, size: new Vector3(w, 0.7, d), tint });
  };
  const lamp = (x: number, y: number, z: number): void => {
    props.push({ kind: 'lamp', pos: new Vector3(wx(x), y, wx(z)), yaw: 0, size: new Vector3(0.7, 0.12, 0.2), tint: 0xffd9a0 });
  };
  const wire = (x0: number, z0: number, x1: number, z1: number, y: number): void => {
    props.push({
      kind: 'wire',
      pos: new Vector3(wx(x0), y, wx(z0)),
      yaw: 0,
      size: new Vector3(x1 - x0, 0.7, z1 - z0),
      tint: 0x2a2622,
    });
  };
  const sign = (text: string, x: number, y: number, z: number, yaw: number, w: number, h: number, flat = false): void => {
    signs.push({ text, pos: new Vector3(wx(x), y, wx(z)), yaw, width: w, height: h, flat });
  };

  // --- budynki (kolor, materiał i wysokość ścian) ------------------------

  paint(0, 0, 34, 34, 8.5, 'brick', 0xe0c39c);
  paint(34, 0, 62, 18, 8, 'sandstone', 0xe9d9b6);
  paint(62, 0, 96, 32, 7.5, 'sandstone', 0xf0dcae);
  paint(0, 34, 22, 74, 7.5, 'plaster', 0xe0bd85);
  paint(22, 28, 44, 46, 9, 'plaster', 0xe8cfa2);
  paint(14, 52, 44, 80, 8, 'brick', 0xdcbb94);
  paint(54, 28, 62, 43, 9.5, 'plaster', 0xdcc8a4);
  paint(54, 50, 78, 81, 8.5, 'sandstone', 0xe4cb98);
  paint(68, 32, 78, 50, 8, 'brick', 0xdec09c);
  paint(76, 74, 96, 96, 7.5, 'plaster', 0xe5c794);
  paint(92, 30, 96, 76, 9, 'sandstone', 0xe9d2a0);
  paint(20, 88, 76, 96, 9, 'sandstone', 0xe6cf9f);
  paint(0, 72, 8, 96, 8, 'brick', 0xdfc19a);

  // --- strona T ----------------------------------------------------------

  carve(32, 78, 64, 92, 2, 'sand'); // T spawn
  carve(42, 64, 56, 78, 2, 'sand'); // top mid
  carve(64, 81, 73, 88, 2, 'sand'); // wyjście na long
  carve(73, 83, 74, 86, 2, 'concrete');
  carve(74, 76, 88, 90, 2, 'tile'); // long doors (budynek)
  carve(80, 75, 84, 76, 2, 'concrete');
  carve(22, 80, 32, 88, 2, 'sand'); // wyjście na tunele
  carve(8, 72, 22, 90, 2, 'sand'); // dziedziniec przed tunelem

  // --- mid ---------------------------------------------------------------

  ramp([44, 54, 54, 64], 0, 2, '+z', 'sand');
  carve(44, 30, 54, 54, 0, 'sand');
  carve(47, 28, 51, 30, 0, 'concrete'); // mid doors
  carve(38, 18, 60, 28, 0, 'concrete'); // CT mid
  carve(40, 5, 60, 18, 0, 'concrete'); // CT spawn

  // --- A -----------------------------------------------------------------

  ramp([60, 8, 68, 16], 0, 2, '+x', 'concrete'); // CT → A
  carve(68, 6, 92, 30, 2, 'tile'); // BS A
  stairs([54, 43, 60, 49], 0, 2, '+x', 'concrete'); // schody na short
  carve(60, 42, 68, 50, 2, 'concrete');
  carve(62, 24, 68, 42, 2, 'concrete'); // short
  carve(78, 72, 92, 75, 2, 'sand'); // za long doors
  ramp([78, 62, 92, 72], 0, 2, '+z', 'sand');
  carve(78, 38, 92, 62, 0, 'sand'); // long
  carve(72, 46, 78, 56, 0, 'concrete'); // wnęka
  carve(78, 30, 86, 38, 0, 'sand'); // pod siteem
  ramp([86, 30, 92, 38], 0, 2, '-z', 'concrete'); // rampa A

  // --- B -----------------------------------------------------------------

  carve(12, 70, 17, 72, 2, 'concrete');
  carve(8, 58, 20, 70, 2, 'concrete'); // górne tunele
  carve(8, 44, 14, 58, 2, 'concrete');
  stairs([8, 36, 14, 44], 0, 2, '+z', 'concrete'); // zejście na B
  carve(8, 33, 14, 36, 0, 'concrete');
  carve(6, 8, 30, 33, 0, 'tile'); // BS B
  carve(14, 46, 22, 52, 2, 'concrete');
  stairs([22, 46, 30, 52], 0, 2, '-x', 'concrete'); // dolne tunele
  carve(30, 46, 42, 52, 0, 'concrete');
  carve(42, 47, 44, 51, 0, 'concrete');
  carve(30, 20, 32, 24, 0, 'concrete'); // drzwi B
  carve(32, 18, 38, 26, 0, 'concrete');
  carve(30, 8, 40, 11, 0, 'concrete'); // zaułek CT → B

  // Bryła dzieląca CT spawn i CT mid — odcina linię strzału z mid.
  fill(46, 14, 54, 18);
  // Long corner: załamuje linię long doors → site, żeby walka zaczynała się na bliższym dystansie.
  fill(78, 58, 85, 60);

  // --- dachy, nadproża ---------------------------------------------------

  roof(8, 58, 20, 70, 5.2, 5.7);
  roof(8, 34, 14, 58, 5.2, 5.7);
  roof(14, 46, 30, 52, 5.2, 5.7);
  roof(30, 46, 42, 52, 3.2, 5.7);
  roof(74, 76, 88, 90, 5.6, 6.1);
  lintel(12, 70, 17, 72, 4.7, 7.5, 'plaster', 0xe0bd85);
  lintel(8, 33, 14, 34, 2.8, 7.5, 'plaster', 0xe0bd85);
  lintel(42, 47, 44, 51, 2.8, 9, 'plaster', 0xe8cfa2);
  lintel(73, 83, 74, 86, 4.7, 7.5, 'plaster', 0xe5c794);
  lintel(80, 75, 84, 76, 4.7, 7.5, 'plaster', 0xe5c794);
  lintel(47, 28, 51, 30, 3.0, 8, 'plaster', 0xe8cfa2);
  lintel(30, 20, 32, 24, 2.9, 8.5, 'brick', 0xe0c39c);
  lintel(30, 8, 34, 11, 2.7, 8.5, 'brick', 0xe0c39c);
  lintel(62, 40, 68, 41, 5.2, 7.5, 'sandstone', 0xf0dcae); // łuk nad shortem
  lintel(68, 24, 69, 30, 5.4, 7.5, 'sandstone', 0xf0dcae);
  lintel(66, 8, 67, 16, 5.4, 7.5, 'sandstone', 0xf0dcae);
  lintel(44, 63, 54, 64, 5.8, 8.5, 'sandstone', 0xe4cb98); // brama nad midem
  lintel(30, 80, 31, 88, 5.6, 8.5, 'brick', 0xdcbb94);

  // Mid doors: jedno skrzydło przymknięte, drugie odchylone — klasyczna szpara dla AWP.
  box(47.8, 0, 28.3, 1.6, 2.95, 0.12, 'planks', { pen: 0.4, tint: 0x7fa0a8 });
  box(50.7, 0, 30.8, 0.12, 2.95, 1.7, 'planks', { pen: 0.4, tint: 0x7fa0a8, yaw: 0.25 });
  // Drzwi B.
  box(31.8, 0, 20.6, 0.12, 2.85, 1.2, 'planks', { pen: 0.4, tint: 0x8a6a45 });
  // Long doors.
  box(74.6, 2, 82.3, 1.3, 2.65, 0.12, 'planks', { pen: 0.4, tint: 0x6f8f96, yaw: 0.2 });
  box(79.3, 2, 76.5, 0.12, 2.65, 1.3, 'planks', { pen: 0.4, tint: 0x6f8f96 });

  // --- osłony: T spawn / top mid ----------------------------------------

  truck(36.5, 81.2, true, 2, 0x8d9a7b);
  crate(62.8, 79.2, 1.4, 2);
  crate(62.9, 80.7, 1.2, 2, 0.12);
  barrel(33, 90.8, 2, 0x9c4a32);
  barrel(33.8, 91.2, 2, 0x4a6d7c);
  palm(58.5, 90, 2, 6.2);
  palm(40, 90.4, 2, 5.4);
  crate(43, 71, 1.5, 2);
  crate(43, 72.5, 1.2, 2, 0.1);
  crate(43, 71, 1.0, 3.5, 0.3);
  metalCrate(54.8, 67.2, 1.8, 1.3, 1.2, 2);
  barrel(55.4, 69, 2, 0x4a6d7c);
  crate(68.5, 87.2, 1.3, 2);
  barrel(66.5, 81.6, 2, 0x9c4a32);

  // --- osłony: mid -------------------------------------------------------

  crate(53.1, 51.2, 1.5); // xbox
  crate(53.1, 52.7, 1.2, 0, 0.08);
  crate(44.9, 41, 1.5);
  crate(44.9, 39.5, 1.2);
  metalCrate(52.9, 36.6, 1.7, 1.25, 1.1);
  barrel(44.5, 33, 0, 0x4a6d7c);
  sandbags(46.3, 32.4, 2.6, true, 0);
  box(48.9, 0, 45.4, 0.9, 1.0, 0.9, 'concrete', { tint: 0xdad0ba });

  // --- osłony: long ------------------------------------------------------

  container(75, 54.6, true, 0, 0x3f7396, 5.6);
  crate(73, 47.2, 1.3);
  crate(79, 45.2, 1.5);
  crate(79, 46.7, 1.2, 0, 0.1);
  crate(79, 45.2, 1.0, 1.5, 0.4);
  truck(90.4, 50.2, false, 0, 0xa8553c);
  metalCrate(84.4, 41.6, 2.0, 1.2, 1.2, 0, 0x8a7f5c);
  barrel(91.4, 60.5, 0, 0x9c4a32);
  barrel(91.4, 59.7, 0, 0x4a6d7c);
  crate(78.9, 73.9, 1.2, 2);
  palm(80, 56.4, 0, 6.4);
  crate(79.1, 31, 1.15); // podsadzka na site z longa
  crate(80.3, 30.9, 0.8, 0, 0.2);

  // long doors — wnętrze
  crate(86.8, 88.8, 1.4, 2);
  crate(85.3, 88.9, 1.2, 2, 0.1);
  metalCrate(87, 78.5, 1.3, 1.3, 1.8, 2, 0x6d7a86);
  box(79, 2, 84.4, 0.7, 3.6, 0.7, 'concrete', { tint: 0xd9c8a4 });

  // --- osłony: BS A ------------------------------------------------------

  crate(79.2, 15.2, 1.7, 2);
  crate(80.9, 15.2, 1.7, 2);
  crate(80.1, 15.2, 1.2, 3.7, 0.25);
  crate(79.2, 16.75, 1.3, 2, 0.06);
  container(88.9, 8.6, true, 2, 0xb0532f);
  metalCrate(91, 14, 1.3, 1.3, 1.9, 2);
  crate(73, 8, 1.4, 2);
  crate(74.45, 7.9, 1.2, 2, 0.1);
  crate(70, 19.6, 1.4, 2);
  crate(70, 18.1, 1.2, 2, 0.08);
  crate(70, 19.6, 1.0, 3.4, 0.3);
  sandbags(83.2, 28.8, 3.4, true, 2);
  sandbags(75.2, 25.4, 3.0, true, 2);
  metalCrate(88.3, 21.4, 1.4, 1.35, 1.4, 2, 0x8a7f5c);
  barrel(88.4, 22.6, 2, 0x9c4a32);
  barrel(77.5, 7, 2, 0x4a6d7c);
  palm(91, 25.5, 2, 5.6);
  boxMM(78, 2, 29.7, 80.2, 2.9, 30, 'sandstone', { tint: 0xf0dcae });
  // short
  crate(62.9, 34.2, 1.3, 2);
  metalCrate(67.3, 29.6, 1.1, 1.2, 1.5, 2);
  barrel(67.5, 42.5, 2, 0x9c4a32);
  crate(67.1, 49.1, 1.3, 2);

  // --- osłony: CT --------------------------------------------------------

  truck(42.4, 14.9, false, 0, 0x5f7486);
  crate(58.9, 26.8, 1.5);
  crate(57.4, 26.9, 1.2, 0, 0.1);
  metalCrate(39, 26.9, 1.6, 1.3, 1.2);
  sandbags(55.4, 21.2, 2.8, true, 0);
  barrel(59.4, 6, 0, 0x4a6d7c);
  crate(41, 6.2, 1.3);
  palm(57.6, 16.6, 0, 6);

  // --- osłony: BS B ------------------------------------------------------

  crate(15.4, 16.4, 1.7);
  crate(15.4, 18.1, 1.7);
  crate(15.4, 17.3, 1.2, 1.7, 0.2);
  crate(16.95, 18.3, 1.3, 0, 0.05);
  container(9.5, 9.4, true, 0, 0x4d7a57);
  container(18.6, 30.7, true, 0, 0x3f7396, 5);
  truck(27.6, 28.9, false, 0, 0x9a8a62, true);
  sandbags(25.4, 21.9, 3.0, false, 0);
  crate(7, 22.6, 1.4);
  crate(7, 24.05, 1.2, 0, 0.1);
  metalCrate(22.3, 9, 1.9, 1.3, 1.3);
  barrel(24, 8.7, 0, 0x9c4a32);
  barrel(6.6, 13.4, 0, 0x4a6d7c);
  palm(28.8, 13.6, 0, 6.6);
  crate(20.4, 23.6, 1.3, 0, 0.12);
  // zaułek
  crate(36.6, 10.2, 1.2);

  // --- osłony: tunele ----------------------------------------------------

  crate(18.9, 68.9, 1.5, 2);
  crate(18.9, 67.4, 1.2, 2, 0.08);
  // Ścianka łamiąca linię strzału dziedziniec → BS B.
  boxMM(8, 2, 60.6, 15.4, 5.2, 61.2, 'plaster', { tint: 0xe0bd85 });
  metalCrate(9, 68.6, 1.2, 1.3, 1.7, 2);
  crate(13.2, 47, 1.0, 2, 0.1);
  barrel(41.4, 46.6, 0, 0x9c4a32);
  crate(20.6, 73.4, 1.4, 2);
  crate(9.2, 88.6, 1.4, 2);
  barrel(21.2, 89.4, 2, 0x4a6d7c);
  palm(10, 75, 2, 6);
  truck(16, 87.8, true, 2, 0x7c6a52);

  // --- dekoracje ---------------------------------------------------------

  lamp(14, 5.1, 60.5);
  lamp(11, 5.1, 50);
  lamp(11, 5.1, 40);
  lamp(18, 5.1, 49);
  lamp(35, 3.1, 49);
  lamp(81, 5.5, 80.5);
  lamp(81, 5.5, 87);
  awning(60, 92, 4.9, 5, 2.2, Math.PI, 0xa8452f);
  awning(56, 5, 3.2, 4.6, 2, 0, 0x35607a);
  awning(72, 6, 5.2, 4.5, 2, 0, 0x35607a);
  awning(30, 27.5, 3.1, 4.4, 1.9, -Math.PI / 2, 0xa8452f);
  awning(92, 45, 3.3, 5, 2, -Math.PI / 2, 0xb98a3a);
  awning(56, 74, 5.2, 4.2, 1.9, -Math.PI / 2, 0x35607a);
  awning(8, 81, 5.1, 4.6, 2, Math.PI / 2, 0xb98a3a);
  wire(44, 36, 54, 39, 7.2);
  wire(44, 49.5, 54, 47, 7);
  wire(78, 57, 92, 54, 7.4);
  wire(78, 43, 92, 46, 7.2);
  wire(42, 76, 56, 73, 7.9);
  wire(62, 31, 68, 33, 7);
  wire(6, 27, 30, 22, 7.8);
  wire(38, 24, 60, 21, 7.4);

  sign('A', 80, 2.02, 18.8, 0, 3.6, 3.6, true);
  sign('B', 17.6, 0.02, 13.6, 0, 3.6, 3.6, true);
  sign('A →', 71.5, 4.4, 88 - 0.02, Math.PI, 2.2, 1.1);
  sign('← B', 27, 4.4, 80.02, 0, 2.2, 1.1);
  sign('A', 66, 4.3, 50 - 0.02, Math.PI, 1.3, 1.3);
  sign('← A', 54 - 0.02, 2.6, 40, -Math.PI / 2, 2.2, 1.1);
  sign('B →', 44.02, 2.6, 44.6, Math.PI / 2, 2.2, 1.1);
  sign('B', 38.02, 2.5, 27.2, Math.PI / 2, 1.2, 1.2);
  sign('A →', 57, 2.6, 5.02, 0, 2.2, 1.1);
  sign('B', 8.02, 4.3, 73.2, Math.PI / 2, 1.3, 1.3);
  sign('A', 78.02, 2.6, 41, Math.PI / 2, 1.6, 1.6);

  // --- generowanie brył z siatki ----------------------------------------

  const used = new Uint8Array(N * N);
  const greedy = (
    match: (i: number) => boolean,
    same: (i: number, j: number) => boolean,
    emit: (x0: number, z0: number, x1: number, z1: number, i: number) => void,
  ): void => {
    used.fill(0);
    for (let z = 0; z < N; z++) {
      for (let x = 0; x < N; x++) {
        const i = z * N + x;
        if (used[i] || !match(i)) continue;
        let x1 = x + 1;
        while (x1 < N && !used[z * N + x1] && match(z * N + x1) && same(i, z * N + x1)) x1++;
        let z1 = z + 1;
        grow: while (z1 < N) {
          for (let k = x; k < x1; k++) {
            const j = z1 * N + k;
            if (used[j] || !match(j) || !same(i, j)) break grow;
          }
          z1++;
        }
        for (let zz = z; zz < z1; zz++) for (let xx = x; xx < x1; xx++) used[zz * N + xx] = 1;
        emit(x, z, x1, z1, i);
      }
    }
  };
  greedy(
    (i) => !open[i],
    (i, j) => wallH[i] === wallH[j] && wallTex[i] === wallTex[j] && wallTint[i] === wallTint[j],
    (x0, z0, x1, z1, i) => boxMM(x0, -1, z0, x1, wallH[i], z1, wallTex[i], { tint: wallTint[i] }),
  );
  greedy(
    (i) => open[i] === 1,
    (i, j) => floorH[i] === floorH[j] && floorTex[i] === floorTex[j],
    (x0, z0, x1, z1, i) => boxMM(x0, -1.5, z0, x1, floorH[i], z1, floorTex[i]),
  );

  // Niewidzialny sufit gry nad dachami — nikt nie wyskoczy poza mapę.
  world.addBox(new Vector3(-O, 14, -O), new Vector3(O, 15, O), { mask: SOLID_PLAYER });

  decorateFacades({ open, floorH, wallH, wallTint, roofed, box });
  world.finalize();

  const cellIndex = (x: number, z: number): number => {
    const cx = Math.max(0, Math.min(N - 1, Math.floor(x + O)));
    const cz = Math.max(0, Math.min(N - 1, Math.floor(z + O)));
    return cz * N + cx;
  };

  // --- strefy i spoty ----------------------------------------------------

  const rect = (x0: number, z0: number, x1: number, z1: number): Rect => ({ x0: wx(x0), z0: wx(z0), x1: wx(x1), z1: wx(z1) });
  const at = (x: number, z: number, h: number): Vector3 => new Vector3(wx(x), h, wx(z));
  const spots: Spot[] = [];
  const spot = (
    id: string,
    area: Spot['area'],
    use: Spot['use'],
    p: [number, number, number],
    look: [number, number, number][],
    o: { crouch?: boolean; sniper?: boolean; sniperOnly?: boolean } = {},
  ): void => {
    spots.push({
      id,
      area,
      use,
      pos: at(...p),
      look: look.map((l) => at(l[0], l[1], l[2] + 1.5)),
      crouch: o.crouch ?? false,
      sniper: o.sniper ?? false,
      sniperOnly: o.sniperOnly ?? false,
    });
  };

  const LONG_TOP: [number, number, number] = [89, 65, 0.6];
  const LONG_MIDDLE: [number, number, number] = [85, 55, 0];
  const RAMP_A: [number, number, number] = [89, 33, 1.2];
  const SHORT_EXIT: [number, number, number] = [67, 27, 2];
  const SHORT_FAR: [number, number, number] = [65, 41, 2];
  const TUN_EXIT: [number, number, number] = [11, 34, 0];
  const B_DOOR: [number, number, number] = [31, 22, 0];
  const B_ALLEY: [number, number, number] = [31, 9.5, 0];
  const CT_RAMP: [number, number, number] = [67, 12, 1.8];
  const MID_TOP: [number, number, number] = [49, 63, 1.8];

  // A — obrona
  spot('a_ramp', 'A', ['hold'], [87.2, 27.2, 2], [LONG_MIDDLE, LONG_TOP, RAMP_A], { sniper: true });
  spot('a_bags', 'A', ['hold', 'post'], [83, 27.6, 2], [LONG_MIDDLE, LONG_TOP]);
  spot('a_stack', 'A', ['hold', 'post'], [80.9, 11.2, 2], [SHORT_EXIT, RAMP_A]);
  spot('a_short', 'A', ['hold'], [70.2, 21.1, 2], [SHORT_EXIT, SHORT_FAR]);
  spot('a_container', 'A', ['hold', 'post'], [90.6, 11.2, 2], [SHORT_EXIT, [86, 30, 2], CT_RAMP]);
  spot('a_shortdeep', 'A', ['hold'], [66.8, 26.2, 2], [SHORT_FAR, [63, 46, 2]]);
  spot('a_long', 'A', ['post'], [81.8, 43.4, 0], [[82, 29, 2], RAMP_A], { crouch: true });
  spot('a_shortpost', 'A', ['post'], [64.6, 30.5, 2], [[72, 27, 2], [69, 26, 2]]);
  spot('a_corner', 'A', ['post', 'hold'], [76.8, 8.4, 2], [CT_RAMP, SHORT_EXIT]);

  // B — obrona
  spot('b_back', 'B', ['hold', 'post'], [20.6, 10.8, 0], [TUN_EXIT, B_DOOR], { sniper: true });
  spot('b_bags', 'B', ['hold'], [26.3, 20.2, 0], [TUN_EXIT, [16, 28, 0]]);
  spot('b_stack', 'B', ['hold', 'post'], [18.4, 16.6, 0], [TUN_EXIT, B_DOOR, B_ALLEY]);
  spot('b_box', 'B', ['hold', 'post'], [7, 25.4, 0], [TUN_EXIT, [14, 30, 0]]);
  spot('b_crate', 'B', ['hold'], [21.5, 24.1, 0], [TUN_EXIT, [14, 30, 0]]);
  spot('b_corner', 'B', ['post'], [23.4, 11.2, 0], [B_ALLEY, B_DOOR], { crouch: true });
  spot('b_tunpost', 'B', ['post'], [9.2, 35.4, 0], [[16, 22, 0], [20, 26, 0]]);

  // Mid
  spot('m_doors', 'MID', ['hold'], [49.4, 21.4, 0], [MID_TOP, [49.5, 40, 0]], { sniper: true, sniperOnly: true });
  spot('m_bags', 'MID', ['hold'], [55.6, 20, 0], [[49.3, 28.8, 0]]);
  spot('m_west', 'MID', ['hold'], [40.6, 25.2, 0], [[49.6, 27.7, 0]]);

  const spawnRow = (cx: number, z: number, h: number, yaw: number, fan = 0): Spawn[] =>
    // `fan` rozchyla spojrzenia na boki — środek CT spawnu zasłania budynek.
    [-4, -2, 0, 2, 4].map((dx, i) => ({ pos: at(cx + dx, z + (i % 2) * 1.4, h + 0.01), yaw: yaw + (dx < 0 || (dx === 0 && fan > 0) ? -fan : fan) }));

  return {
    name: 'de_piaskowiec',
    collision: world,
    boxes,
    ramps,
    cylinders,
    props,
    signs,
    spawns: { T: spawnRow(49, 86.4, 2, 0), CT: spawnRow(50, 8.6, 0, Math.PI, 0.62) },
    buyZones: { T: rect(32, 77, 66, 92), CT: rect(38, 5, 61, 19) },
    sites: { A: rect(75, 10.5, 86, 21.5), B: rect(11, 11, 22, 22) },
    plantSpots: {
      A: [at(78, 18.2, 2), at(82.4, 17.4, 2), at(77.4, 14, 2), at(82.9, 13.6, 2)],
      B: [at(13.8, 15, 0), at(18, 20.2, 0), at(13.8, 19.4, 0), at(18.4, 14.4, 0)],
    },
    spots,
    callouts: [
      { name: 'T Spawn', ...rect(32, 78, 64, 92) },
      { name: 'Top Mid', ...rect(42, 60, 56, 78) },
      { name: 'Mid', ...rect(42, 30, 54, 60) },
      { name: 'Mid Doors', ...rect(46, 27, 52, 30) },
      { name: 'CT Mid', ...rect(38, 18, 60, 28) },
      { name: 'CT Spawn', ...rect(40, 5, 60, 18) },
      { name: 'Rampa CT', ...rect(60, 8, 68, 16) },
      { name: 'BS A', ...rect(68, 6, 92, 30) },
      { name: 'Short', ...rect(54, 24, 68, 50) },
      { name: 'Rampa A', ...rect(78, 30, 92, 40) },
      { name: 'Long', ...rect(72, 40, 92, 75) },
      { name: 'Long Doors', ...rect(64, 75, 88, 90) },
      { name: 'BS B', ...rect(6, 8, 30, 33) },
      { name: 'Drzwi B', ...rect(30, 18, 38, 26) },
      { name: 'Zaułek', ...rect(30, 8, 40, 11) },
      { name: 'Tunele', ...rect(8, 33, 20, 72) },
      { name: 'Dolne Tunele', ...rect(14, 46, 44, 52) },
      { name: 'Dziedziniec', ...rect(8, 72, 32, 90) },
    ],
    routes: {
      long: [at(70, 84.5, 2), at(82, 79, 2), at(82, 73.4, 2), at(82, 62.8, 0.2), at(87.4, 57, 0), at(85.5, 44.5, 0), at(89, 37, 0.2), at(88, 28, 2)],
      short: [at(49, 74, 2), at(49, 58, 0.8), at(51, 47, 0), at(61, 44, 2), at(65, 37, 2), at(65, 28, 2), at(71, 26.5, 2)],
      tunnels: [at(27, 84, 2), at(15, 79, 2), at(14.5, 71, 2), at(17, 50, 2), at(11, 45, 2), at(11, 35, 0), at(13, 27, 0)],
      midB: [at(49, 74, 2), at(49, 58, 0.8), at(49.5, 42, 0), at(45.4, 37.4, 0), at(49.4, 29, 0), at(42, 23, 0), at(34, 22, 0), at(28.5, 23.5, 0)],
      lower: [at(49, 74, 2), at(49, 58, 0.8), at(46, 49, 0), at(36, 49, 0), at(18, 49, 2), at(11, 45, 2), at(11, 35, 0)],
    },
    nades: [
      { id: 'short', from: at(65, 33, 2), to: at(75, 20, 2) },
      { id: 'long', from: at(85.5, 45, 0), to: at(84, 22, 2) },
      { id: 'tunnels', from: at(11, 38.5, 0.6), to: at(16, 22, 0) },
      { id: 'midB', from: at(38, 22.5, 0), to: at(24, 18, 0) },
      { id: 'mid', from: at(49.4, 60, 1.2), to: at(49.4, 25, 0) },
    ],
    roofed,
    bounds: { x0: -O, z0: -O, x1: O, z1: O },
    groundAt: (x, z) => {
      for (const s of slopes) {
        if (x < s.min.x || x > s.max.x || z < s.min.z || z > s.max.z) continue;
        const t = s.dir[1] === 'x' ? (x - s.min.x) / (s.max.x - s.min.x) : (z - s.min.z) / (s.max.z - s.min.z);
        return s.min.y + (s.max.y - s.min.y) * (s.dir[0] === '+' ? t : 1 - t);
      }
      return floorH[cellIndex(x, z)];
    },
    isOpen: (x, z) => open[cellIndex(x, z)] === 1,
  };
}

interface FacadeCtx {
  open: Uint8Array;
  floorH: Float32Array;
  wallH: Float32Array;
  wallTint: Int32Array;
  roofed: Rect[];
  box: (
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    tex: TexName,
    o?: { tint?: number; collide?: boolean; castShadow?: boolean; fit?: boolean },
  ) => void;
}

/** Automatyczny detal elewacji: cokoły, gzymsy, okna z okiennicami i ślepe drzwi. */
function decorateFacades(c: FacadeCtx): void {
  const rng = new Rng(1337);
  const isRoofed = (x: number, z: number): boolean =>
    c.roofed.some((r) => x - O > r.x0 && x - O < r.x1 && z - O > r.z0 && z - O < r.z1);
  const get = (x: number, z: number): number => z * N + x;
  const shutters = [0x5d8596, 0x7a5a3a, 0x8c4334, 0x6f7f5a];

  // dir: 0 = ściana po stronie -z, 1 = +z, 2 = -x, 3 = +x
  for (let dir = 0; dir < 4; dir++) {
    const vertical = dir >= 2;
    for (let line = 1; line < N - 1; line++) {
      let start = -1;
      let key = '';
      for (let k = 0; k <= N; k++) {
        let nextKey = '';
        if (k < N) {
          const x = vertical ? line : k;
          const z = vertical ? k : line;
          const sx = x + (dir === 2 ? -1 : dir === 3 ? 1 : 0);
          const sz = z + (dir === 0 ? -1 : dir === 1 ? 1 : 0);
          if (c.open[get(x, z)] && !c.open[get(sx, sz)]) {
            const i = get(sx, sz);
            nextKey = `${c.floorH[get(x, z)]}|${c.wallH[i]}|${c.wallTint[i]}|${isRoofed(x + 0.5, z + 0.5) ? 1 : 0}`;
          }
        }
        if (nextKey === key) continue;
        if (key) emitRun(dir, line, start, k, key);
        key = nextKey;
        start = k;
      }
    }
  }

  function emitRun(dir: number, line: number, k0: number, k1: number, key: string): void {
    const [fh, wh, , rf] = key.split('|').map(Number);
    const tint = Number(key.split('|')[2]);
    const vertical = dir >= 2;
    const len = k1 - k0;
    const mid = (k0 + k1) / 2;
    const face = dir === 0 || dir === 2 ? line : line + 1;
    const sgn = dir === 0 || dir === 2 ? 1 : -1; // kierunek od ściany do wnętrza
    const place = (
      along: number,
      y: number,
      w: number,
      h: number,
      depth: number,
      tex: TexName,
      tnt: number,
      offset = 0,
      fit = false,
      shadow = false,
    ): void => {
      const d = face + sgn * (depth / 2 + offset);
      if (vertical) c.box(d, y, along, depth, h, w, tex, { tint: tnt, collide: false, fit, castShadow: shadow });
      else c.box(along, y, d, w, h, depth, tex, { tint: tnt, collide: false, fit, castShadow: shadow });
    };
    // cokół
    place(mid, fh, len, 0.38, 0.05, 'concrete', 0xc9b28a);
    if (rf) return;
    // gzyms
    place(mid, wh - 0.32, len, 0.4, 0.16, 'sandstone', shade(tint, 1.06), 0, false, true);
    if (len < 4) return;
    const count = Math.floor(len / 4.2);
    const step = len / count;
    for (let i = 0; i < count; i++) {
      const along = k0 + step * (i + 0.5) + rng.range(-0.4, 0.4);
      const upper = fh + 3.7;
      if (upper + 1.9 < wh - 0.4 && rng.chance(0.72)) {
        const color = rng.pick(shutters);
        place(along, upper, 1.15, 1.45, 0.04, 'glass', 0x2c3a42, 0, true);
        place(along, upper - 0.12, 1.5, 0.12, 0.2, 'sandstone', shade(tint, 1.08), 0, false, true);
        place(along, upper + 1.45, 1.4, 0.12, 0.12, 'sandstone', shade(tint, 1.08));
        if (rng.chance(0.75)) {
          place(along - 0.86, upper, 0.55, 1.45, 0.07, 'planks', color, 0, true);
          place(along + 0.86, upper, 0.55, 1.45, 0.07, 'planks', color, 0, true);
        }
      }
      if (rng.chance(0.2)) {
        place(along + 1.4, fh, 1.25, 2.25, 0.1, 'planks', rng.pick(shutters), 0, true);
        place(along + 1.4, fh + 2.25, 1.55, 0.14, 0.16, 'sandstone', shade(tint, 1.08));
      } else if (rng.chance(0.14) && fh + 3 < wh) {
        // klimatyzator
        place(along + 1.2, fh + 2.7, 0.9, 0.6, 0.42, 'metal', 0xc9c6bb, 0, true, true);
      }
    }
  }
}

function shade(hex: number, k: number): number {
  const r = Math.min(255, Math.round(((hex >> 16) & 255) * k));
  const g = Math.min(255, Math.round(((hex >> 8) & 255) * k));
  const b = Math.min(255, Math.round((hex & 255) * k));
  return (r << 16) | (g << 8) | b;
}

/** Nazwa lokalizacji do HUD-u i komunikatów. */
export function calloutAt(map: MapDef, x: number, z: number): string {
  for (const c of map.callouts) if (x >= c.x0 && x < c.x1 && z >= c.z0 && z < c.z1) return c.name;
  return '';
}

export function inRect(r: Rect, x: number, z: number): boolean {
  return x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1;
}
