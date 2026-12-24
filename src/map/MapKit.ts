/**
 * Narzędzia do budowania map. Metoda: cały teren jest lity, a korytarze i place „wycinamy” prostokątami.
 * Współrzędne autorskie: x 0..96 (zachód→wschód), z 0..96 (północ→południe), 1 m = 1 komórka.
 */
import { Vector3 } from 'three';
import {
  CollisionWorld, SOLID_ALL, SOLID_BULLET, SOLID_PLAYER, SOLID_SIGHT, type RampDir, type SurfaceMat,
} from '../physics/CollisionWorld';
import { decorateFacades } from './Facades';
import type { NadeId } from '../weapons/WeaponDefs';
import type { Lineup, MapDef, NadeSpot, PropKind, Rect, Sign, SignStyle, SiteId, Spawn, Spot, Team, TexName, Theme, VisBox, VisCylinder, VisProp, VisRamp } from './MapData';

export const MAP_SIZE = 96;
const O = MAP_SIZE / 2;
const N = MAP_SIZE;

const wx = (x: number): number => x - O;

/** Barwy drużyn na oznaczeniach w terenie. */
export const TEAM_PAINT: Record<Team, number> = { T: 0xd9822b, CT: 0x3f7fc0 };
/** Czerwień bombsite’ów. */
export const SITE_PAINT = 0xc43c26;

/** Ta część `MapDef`, którą tworzy samo narzędzie. */
type BuiltMap = Pick<MapDef, 'collision' | 'boxes' | 'ramps' | 'cylinders' | 'props' | 'signs' | 'spots' | 'roofed' | 'bounds' | 'view' | 'groundAt' | 'isOpen'>;

export function createKit() {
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
      case 'paint':
      case 'metal':
        return 'metal';
      case 'sandstone':
      case 'trim':
      case 'brick':
        return 'brick';
      case 'glass':
        return 'tile';
      case 'bark':
        return 'wood';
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
    hide?: number;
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
      boxes.push({ center, half, yaw, tex, tint: o.tint ?? 0xffffff, fit: o.fit, hide: o.hide });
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
  /** Nadproże z łukiem: zaokrąglone naroża przejścia zatrzymują kule i wzrok jak na obrazie. */
  const lintel = (x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, tex: TexName, tint: number, arched = true): void => {
    boxMM(x0, y0, z0, x1, y1, z1, tex, { tint });
    if (!arched) return;
    const alongX = x1 - x0 > z1 - z0;
    const w = alongX ? x1 - x0 : z1 - z0;
    const d = alongX ? z1 - z0 : x1 - x0;
    const r = Math.min(w / 2, 1.5, (y0 - floorH[Math.floor((z0 + z1) / 2) * N + Math.floor((x0 + x1) / 2)]) * 0.34);
    props.push({
      kind: 'arch', pos: new Vector3(wx((x0 + x1) / 2), y0, wx((z0 + z1) / 2)), yaw: alongX ? 0 : Math.PI / 2, size: new Vector3(w, r, d), tint, tex,
    });
    for (let i = 0; i < 3; i++) {
      const t0 = i / 4, t1 = (i + 1) / 4, tm = (t0 + t1) / 2;
      const drop = r * (1 - Math.sqrt(1 - (1 - tm) ** 2));
      for (const [a, b] of [[t0 * r, t1 * r], [w - t1 * r, w - t0 * r]])
        boxMM(alongX ? x0 + a : x0, y0 - drop, alongX ? z0 : z0 + a, alongX ? x0 + b : x1, y0, alongX ? z1 : z0 + b, tex, { visual: false, mask: SOLID_BULLET | SOLID_SIGHT });
    }
  };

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
  const sign = (text: string, x: number, y: number, z: number, yaw: number, w: number, h: number, o: { flat?: boolean; style?: SignStyle; color?: number; back?: number } = {}): void => {
    signs.push({ text, pos: new Vector3(wx(x), y, wx(z)), yaw, width: w, height: h, ...o });
  };
  const floorAt = (x: number, z: number): number => floorH[Math.floor(z) * N + Math.floor(x)];
  /** Napis na podłodze; czyta się go, patrząc na północ (yaw 0). */
  const mark = (text: string, x: number, z: number, w: number, h: number, color: number, yaw = 0): void =>
    sign(text, x, floorAt(x, z) + 0.02, z, yaw, w, h, { flat: true, style: 'floor', color });
  /** Linia albo pas ostrzegawczy na podłodze. */
  const stripe = (x0: number, z0: number, x1: number, z1: number, color: number, style: 'line' | 'stripes' = 'line', back = 0x2a2622): void => {
    const alongX = x1 - x0 >= z1 - z0;
    const x = (x0 + x1) / 2, z = (z0 + z1) / 2;
    sign('', x, floorAt(x, z) + 0.014, z, alongX ? 0 : Math.PI / 2, alongX ? x1 - x0 : z1 - z0, alongX ? z1 - z0 : x1 - x0, { flat: true, style, color, back });
  };
  /** Dywan na podłodze; bok `w` wzdłuż x przy yaw 0. */
  const rug = (x: number, z: number, w: number, d: number, color: number, back: number, yaw = 0): void =>
    sign(String(signs.length), x, floorAt(x, z) + 0.017, z, yaw, w, d, { flat: true, style: 'rug', color, back });
  /** Szyld na ścianie: deska albo blacha z napisem. Punkt leży na murze, `yaw` wskazuje, dokąd patrzy szyld. */
  const board = (text: string, x: number, y: number, z: number, yaw: number, w: number, h: number, color: number, back: number): void => {
    const nx = Math.sin(yaw), nz = Math.cos(yaw);
    const t = 0.07;
    const side = Math.abs(nx) > 0.5;
    box(x + (nx * t) / 2, y - h / 2 - 0.04, z + (nz * t) / 2, side ? t : w + 0.08, h + 0.08, side ? w + 0.08 : t, 'wood', { collide: false, tint: 0x8a6a48 });
    sign(text, x + nx * (t + 0.004), y, z + nz * (t + 0.004), yaw, w, h, { style: 'board', color, back });
  };
  /** Niewidzialna ściana: zatrzymuje graczy i granaty, przepuszcza wzrok i kule. */
  const clip = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): void =>
    void world.addBox(new Vector3(wx(x0), y0, wx(z0)), new Vector3(wx(x1), y1, wx(z1)), { mask: SOLID_PLAYER });
  const prop = (kind: PropKind, x: number, y: number, z: number, sx: number, sy: number, sz: number, tint = 0xffffff, yaw = 0, tex?: TexName): void => {
    props.push({ kind, pos: new Vector3(wx(x), y, wx(z)), yaw, size: new Vector3(sx, sy, sz), tint, tex });
  };
  /** Sama kolizja rekwizytu, którego obraz rysuje `prop`. */
  const solid = (x: number, y: number, z: number, sx: number, sy: number, sz: number, mat: TexName, o: BoxOpt = {}): void =>
    box(x, y, z, sx, sy, sz, mat, { ...o, visual: false });

  /** Studnia z daszkiem — niska osłona i punkt orientacyjny. */
  const well = (x: number, z: number, y: number): void => {
    prop('well', x, y, z, 1.7, 2.7, 1.7, 0xe2cfa6);
    solid(x, y, z, 1.5, 0.86, 1.5, 'sandstone');
    for (const s of [-1, 1]) solid(x + s * 0.78, y, z, 0.14, 2.2, 0.14, 'wood');
  };
  const pot = (x: number, z: number, y: number, size = 0.7, tint = 0xb56a44): void => {
    prop('pot', x, y, z, size, size * 1.05, size, tint);
    if (size > 0.55) solid(x, y, z, size * 0.8, size, size * 0.8, 'brick');
  };
  const pallet = (x: number, z: number, y: number, yaw = 0, n = 1): void => {
    prop('pallet', x, y, z, 1.2, 0.145 * n, 0.8, 0xffffff, yaw);
    solid(x, y, z, 1.2, 0.145 * n, 0.8, 'wood', { yaw, pen: 0.6 });
  };
  /** Stragan z daszkiem i towarem; klient stoi od strony, w którą patrzy `yaw` (0 = południe). */
  const stall = (x: number, z: number, y: number, yaw: number, tint: number, w = 2.6): void => {
    prop('stall', x, y, z, w, 2.5, 1.2, tint, yaw);
    const side = Math.abs(Math.sin(yaw)) > 0.5;
    solid(x, y, z, side ? 1.1 : w, 0.95, side ? w : 1.1, 'wood', { pen: 0.5 });
  };
  const cart = (x: number, z: number, y: number, alongX: boolean, tint = 0xffffff): void => {
    prop('cart', x, y, z, 2.3, 1.15, 1.3, tint, alongX ? 0 : Math.PI / 2);
    solid(x, y, z, alongX ? 2.3 : 1.3, 1.1, alongX ? 1.3 : 2.3, 'wood', { pen: 0.5 });
  };
  const bench = (x: number, z: number, y: number, alongX: boolean): void => {
    prop('bench', x, y, z, 1.7, 0.46, 0.42, 0xffffff, alongX ? 0 : Math.PI / 2);
    solid(x, y, z, alongX ? 1.7 : 0.42, 0.46, alongX ? 0.42 : 1.7, 'wood');
  };
  const tires = (x: number, z: number, y: number, n = 3): void => {
    prop('tires', x, y, z, 0.78, 0.24 * n, 0.78, 0x2a2826);
    solid(x, y, z, 0.68, 0.24 * n, 0.68, 'cloth', { pen: 0.3 });
  };
  const forklift = (x: number, z: number, y: number, yaw: number, tint = 0xd39a2a): void => {
    prop('forklift', x, y, z, 2.5, 2.1, 1.15, tint, yaw);
    const side = Math.abs(Math.sin(yaw)) > 0.5;
    solid(x, y, z, side ? 1.1 : 1.9, 1.15, side ? 1.9 : 1.1, 'metal');
    solid(x, y + 1.95, z, side ? 1.1 : 1.3, 0.12, side ? 1.3 : 1.1, 'metal');
  };
  const cone = (x: number, z: number, y: number): void => prop('cone', x, y, z, 0.36, 0.55, 0.36, 0xd9622b);
  /** Gruz przy ścianie: tylko obraz, niższy niż stopień. */
  const rubble = (x: number, z: number, y: number, r = 0.8, tex: TexName = 'sandstone'): void => prop('rubble', x, y, z, r, 0.24, r, 0xe0caa0, x + z, tex);
  /** Proporzec drużyny na ścianie; `yaw` jak w szyldzie. */
  const banner = (x: number, y: number, z: number, yaw: number, w: number, h: number, color: number, text = ''): void => {
    prop('banner', x, y, z, w, h, 0.1, color, yaw);
    if (text) sign(text, x + Math.sin(yaw) * 0.16, y - h * 0.45, z + Math.cos(yaw) * 0.16, yaw, w * 0.8, w * 0.8, { style: 'floor', color: 0xf2e8d2 });
  };
  /** Sznur z praniem i zwykłe kable między budynkami. */
  const laundry = (x0: number, z0: number, x1: number, z1: number, y: number): void => prop('laundry', x0, y, z0, x1 - x0, 0.35, z1 - z0);
  const cable = (x0: number, z0: number, x1: number, z1: number, y: number, sag = 0.5): void => prop('cable', x0, y, z0, x1 - x0, sag, z1 - z0);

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
  /** Rząd pięciu miejsc startu; `fan` rozchyla spojrzenia na boki, gdy na wprost stoi budynek. */
  const spawnRow = (cx: number, z: number, h: number, yaw: number, fan = 0): Spawn[] =>
    [-4, -2, 0, 2, 4].map((dx, i) => ({ pos: at(cx + dx, z + (i % 2) * 1.4, h + 0.01), yaw: yaw + (dx < 0 || (dx === 0 && fan > 0) ? -fan : fan) }));

  const cellIndex = (x: number, z: number): number => {
    const cx = Math.max(0, Math.min(N - 1, Math.floor(x + O)));
    const cz = Math.max(0, Math.min(N - 1, Math.floor(z + O)));
    return cz * N + cx;
  };

  /** Miejsce odradzania zwrócone ku punktowi (tx, tz). */
  const respawn = (x: number, z: number, h: number, tx: number, tz: number): Spawn => ({ pos: at(x, z, h + 0.01), yaw: Math.atan2(x - tx, z - tz) });

  /** Granat botów: skąd, dokąd i opcjonalnie czym, dla kogo i przy którym bombsite’cie. */
  const nade = (id: string, from: [number, number, number], to: [number, number, number], o: Pick<NadeSpot, 'kind' | 'team' | 'site'> = {}): NadeSpot => ({ id, from: at(...from), to: at(...to), ...o });
  /** Rzut do nauki; `aim` = [yaw, pitch, siła] wylicza `tools/lineups.ts`. */
  const lineup = (
    name: string, kind: NadeId, site: SiteId, from: [number, number, number], target: [number, number, number], aim: [number, number, number], tip: string,
  ): Lineup => ({ name, kind, site, from: at(...from), target: at(...target), yaw: aim[0], pitch: aim[1], power: aim[2], tip });

  /** Zamienia siatkę w bryły, dodaje detal elewacji i domyka kolizje. Wołać raz, na końcu. */
  const finish = <T extends { theme: Theme }>(def: T): T & BuiltMap => {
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
      (x0, z0, x1, z1, i) => {
        // Poziom −1 oznacza pustkę: tam widać otoczenie, np. wodę.
        if (wallH[i] > -1) boxMM(x0, -1, z0, x1, wallH[i], z1, wallTex[i], { tint: wallTint[i] });
      },
    );
    greedy(
      (i) => open[i] === 1,
      (i, j) => floorH[i] === floorH[j] && floorTex[i] === floorTex[j],
      (x0, z0, x1, z1, i) => boxMM(x0, -1.5, z0, x1, floorH[i], z1, floorTex[i]),
    );

    // Niewidzialny sufit gry nad dachami — nikt nie wyskoczy poza mapę.
    world.addBox(new Vector3(-O, 14, -O), new Vector3(O, 15, O), { mask: SOLID_PLAYER });

    decorateFacades({
      theme: def.theme, size: N, signs, open, floorH, floorTex, wallH, wallTex, wallTint, roofed, box,
      drift: (x0, z0, x1, z1, y, h, dir) => ramps.push({ min: new Vector3(wx(x0), y, wx(z0)), max: new Vector3(wx(x1), y + h, wx(z1)), dir, tex: 'sand', tint: 0xffffff }),
      pot,
    });
    world.finalize();

    const view: Rect = { x0: O, z0: O, x1: -O, z1: -O };
    for (let i = 0; i < N * N; i++) {
      if (!open[i]) continue;
      const x = wx(i % N), z = wx(Math.floor(i / N));
      view.x0 = Math.min(view.x0, x);
      view.x1 = Math.max(view.x1, x + 1);
      view.z0 = Math.min(view.z0, z);
      view.z1 = Math.max(view.z1, z + 1);
    }

    return {
      ...def, view,
      collision: world, boxes, ramps, cylinders, props, signs, spots, roofed,
      bounds: { x0: -O, z0: -O, x1: O, z1: O },
      groundAt: (x: number, z: number): number => {
        for (const s of slopes) {
          if (x < s.min.x || x > s.max.x || z < s.min.z || z > s.max.z) continue;
          const t = s.dir[1] === 'x' ? (x - s.min.x) / (s.max.x - s.min.x) : (z - s.min.z) / (s.max.z - s.min.z);
          return s.min.y + (s.max.y - s.min.y) * (s.dir[0] === '+' ? t : 1 - t);
        }
        return floorH[cellIndex(x, z)];
      },
      isOpen: (x: number, z: number): boolean => open[cellIndex(x, z)] === 1,
    };
  };

  return {
    paint, carve, fill, box, boxMM, ramp, stairs, roof, lintel, crate, metalCrate, container, barrel, sandbags, truck, palm, awning, lamp, wire, sign,
    mark, stripe, rug, board, clip, prop, solid, well, pot, pallet, stall, cart, bench, tires, forklift, cone, rubble, banner, laundry, cable,
    rect, respawn, at, spot, spawnRow, nade, lineup, finish,
  };
}
