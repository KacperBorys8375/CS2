/** Drobne rekwizyty mapy: studnia, stragany, donice, wózki, pranie, wózek widłowy… Wszystko trafia do wspólnej siatki, więc nie dokłada wywołań rysowania. */
import {
  BoxGeometry, BufferAttribute, Color, ConeGeometry, CylinderGeometry, Euler, ExtrudeGeometry, LatheGeometry, Matrix4, PlaneGeometry, Quaternion, Shape, SphereGeometry, TorusGeometry, Vector2, Vector3,
  type BufferGeometry,
} from 'three';
import { Rng } from '../engine/math';
import type { TexName, VisProp } from './MapData';
import type { SurfaceName } from './SurfaceBaker';
import type { Sway, WorldMesh } from './WorldMesh';

export type At = (x: number, y: number, z: number, rx?: number, ry?: number, rz?: number, sx?: number, sy?: number, sz?: number) => Matrix4;

export interface PropCtx {
  world: WorldMesh;
  rng: Rng;
  /** Liście z przezroczystością rysuje osobna siatka. */
  leaves: Leaves;
}

/** Zieleń i suche trawy: siatki z kolorem i podatnością na wiatr, sklejane w jedną. */
export class Leaves {
  readonly list: BufferGeometry[] = [];

  /** Liść z płaszczyzny: `u` rośnie od nasady do czubka, więc nasada stoi, a czubek faluje do `sway` metrów. */
  add(g: BufferGeometry, m: Matrix4, color: Color, sway: number): void {
    const u = g.getAttribute('uv');
    const c = new Float32Array(u.count * 3), w = new Float32Array(u.count);
    for (let i = 0; i < u.count; i++) {
      const t = u.getX(i), k = 0.75 + 0.3 * t;
      c.set([color.r * k, color.g * k, color.b * k], i * 3);
      w[i] = sway * t * t;
    }
    g.setAttribute('color', new BufferAttribute(c, 3));
    g.setAttribute('sway', new BufferAttribute(w, 1));
    this.list.push(g.applyMatrix4(m));
  }
}

/**
 * Płat tkaniny wiszący w dół od y = 0, z zakładkami i lekko nierównym dołem. Cienkie pudełko, bo mapa rysuje tylko przednie strony ścianek.
 * `pegs` — ile razy materiał jest przypięty u góry; między klamerkami lekko opada.
 */
export function clothSheet(w: number, h: number, rng: Rng, folds = 0.025, pegs = 0): BufferGeometry {
  const g = new BoxGeometry(w, h, 0.012, Math.max(2, Math.round(w * 8)), Math.max(2, Math.round(h * 4)), 1);
  const p = g.getAttribute('position');
  const a = rng.range(0, 6), f = rng.range(7, 11), skew = rng.range(-0.03, 0.03);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), t = 0.5 - p.getY(i) / h;
    const sag = pegs ? 0.03 * Math.abs(Math.sin((x / w + 0.5) * Math.PI * pegs)) * (1 - t) : 0;
    const z = p.getZ(i) + folds * (0.35 + 0.65 * t) * (Math.sin(x * f + a) + 0.5 * Math.sin(x * f * 2.3 + a * 2 + t * 2));
    p.setXYZ(i, x, -t * h - sag + (skew * x + 0.012 * Math.sin(x * 13 + a)) * t, z);
  }
  g.computeVertexNormals();
  return g;
}

const WOOD = 0x9a7a55;
const DARK = 0x2b2825;
const STEEL = 0x8c8f8c;
const UP = new Vector3(0, 1, 0);

/** Rysuje rekwizyt; false, gdy to rodzaj obsługiwany gdzie indziej. */
export function buildProp({ world, rng, leaves }: PropCtx, p: VisProp, at: At): boolean {
  const { x: sx, y: sy, z: sz } = p.size;
  const tint = (k = 1): Color => new Color(p.tint).multiplyScalar(k);
  const box = (x: number, y: number, z: number, w: number, h: number, d: number, c: number | Color, s: SurfaceName = 'paint', rx = 0, ry = 0, rz = 0): void =>
    world.add(new BoxGeometry(), at(x, y, z, rx, ry, rz, w, h, d), c instanceof Color ? c : new Color(c), s, [rng.next(), rng.next(), Math.max(0.1, Math.max(w, d)) * 0.6, Math.max(0.1, h) * 0.6]);
  const cyl = (x: number, y: number, z: number, r: number, h: number, c: number | Color, s: SurfaceName = 'paint', rx = 0, rz = 0, n = 12, r2 = r): void =>
    world.add(new CylinderGeometry(r2, r, h, n, 1), at(x, y, z, rx, 0, rz), c instanceof Color ? c : new Color(c), s, [0, 0, 1, h * 0.6]);
  /** Lina, kabel albo rura od a do b (współrzędne świata). */
  const link = (a: Vector3, b: Vector3, r: number, c: number | Color, s: SurfaceName = 'cloth', n = 5, sway: Sway | null = null): void => {
    const d = b.clone().sub(a);
    const q = new Quaternion().setFromUnitVectors(UP, d.clone().normalize());
    world.add(new CylinderGeometry(r, r, d.length(), n, 1), new Matrix4().compose(a.clone().addScaledVector(d, 0.5), q, new Vector3(1, 1, 1)), c instanceof Color ? c : new Color(c), s, undefined, sway);
  };
  /** Kołysanie sznura rozpiętego od `p.pos`: końce stoją, środek chodzi do `k` metrów. */
  const swing = (k: number): Sway => (q) => k * Math.sin(Math.PI * Math.min(1, Math.max(0, ((q.x - p.pos.x) * sx + (q.z - p.pos.z) * sz) / (sx * sx + sz * sz))));
  const rope = (n: number): Vector3[] => {
    const b = new Vector3(p.pos.x + sx, p.pos.y, p.pos.z + sz);
    return Array.from({ length: n + 1 }, (_, i) => p.pos.clone().lerp(b, i / n).setY(p.pos.y - Math.sin((i / n) * Math.PI) * sy));
  };
  const plant = (y: number, r: number, n: number, green: Color): void => {
    for (let i = 0; i < n; i++) {
      const len = r * rng.range(1.5, 2.4);
      const g = new PlaneGeometry(len, r * 0.75, 4, 1);
      const a = g.getAttribute('position');
      const lift = rng.range(0.5, 1.5) * r * 1.5;
      for (let k = 0; k < a.count; k++) {
        const t = a.getX(k) / len + 0.5;
        const w = a.getY(k);
        a.setXYZ(k, t * len * 0.75, lift * t * (1.7 - t), w * (1 - t * 0.4));
      }
      g.computeVertexNormals();
      leaves.add(g, at(0, y, 0, 0, (i / n) * Math.PI * 2 + rng.range(-0.3, 0.3), 0), green.clone().multiplyScalar(rng.range(0.75, 1.15)), r * 0.16);
    }
  };

  switch (p.kind) {
    case 'well': {
      const ring = [[0.62, 0], [0.86, 0], [0.86, 0.7], [0.93, 0.7], [0.93, 0.86], [0.6, 0.86], [0.6, 0.3]].map(([x, y]) => new Vector2(x, y));
      world.add(new LatheGeometry(ring, 22), at(0, 0, 0), tint(), 'sandstone', [0, 0, 1.7, 0.6]);
      cyl(0, 0.36, 0, 0.61, 0.02, 0x1c2c30, 'paint', 0, 0, 18);
      for (const s of [-1, 1]) box(s * 0.78, 1.1, 0, 0.13, 2.2, 0.13, WOOD, 'wood');
      cyl(0, 1.62, 0, 0.07, 1.7, WOOD, 'bark', 0, Math.PI / 2, 10);
      for (let i = 0; i < 5; i++) world.add(new TorusGeometry(0.085, 0.02, 6, 12), at(-0.12 + i * 0.045, 1.62, 0, 0, Math.PI / 2), new Color(0xc9b182), 'cloth');
      cyl(0, 1.3, 0.08, 0.012, 0.6, 0xc9b182, 'cloth', 0, 0, 5);
      cyl(0, 0.94, 0.08, 0.13, 0.24, 0x8a6a48, 'bark', 0, 0, 12, 0.16);
      for (const s of [-1, 1]) box(0, 2.38, s * 0.42, 2.05, 0.05, 1.05, 0xb98a5a, 'planks', s * 0.55);
      box(0, 2.64, 0, 2.1, 0.07, 0.12, WOOD, 'wood');
      return true;
    }
    case 'pot': {
      const r = sx / 2;
      const prof = [[0.55, 0], [0.62, 0.04], [0.92, 0.5], [0.98, 0.78], [0.84, 0.9], [1, 0.93], [1, 1], [0.8, 1], [0.76, 0.86]].map(([x, y]) => new Vector2(x * r, y * sy));
      world.add(new LatheGeometry(prof, 14), at(0, 0, 0), tint(1.1), 'cloth', [0, 0, 0.5, 0.4]);
      cyl(0, sy * 0.88, 0, r * 0.8, 0.02, 0x4a3524, 'cloth');
      plant(sy * 0.86, r * 1.05, 15, new Color(0.85, 0.95, 0.75));
      return true;
    }
    case 'bush':
      plant(0, sx / 2, 18, new Color(0.95, 0.98, 0.7));
      plant(0.06, sx / 3, 10, new Color(0.75, 0.9, 0.6));
      return true;
    case 'pallet': {
      const n = Math.round(sy / 0.145);
      for (let q = 0; q < n; q++) {
        const y = q * 0.145;
        const a = q ? rng.range(-0.06, 0.06) : 0;
        for (const z of [-0.34, 0, 0.34]) box(0, y + 0.06, z, 1.2, 0.08, 0.09, WOOD, 'wood', 0, a);
        for (let i = 0; i < 6; i++) box(-0.54 + i * 0.216, y + 0.122, 0, 0.15, 0.024, 0.8, rng.pick([0xa88a62, 0x9a7a55, 0xb59a72]), 'wood', 0, a);
      }
      return true;
    }
    case 'stall': {
      const w = sx;
      box(0, 0.88, 0, w, 0.06, 1.1, 0xb08a5a, 'wood');
      box(0, 0.46, 0.5, w - 0.1, 0.78, 0.04, tint(1.2), 'cloth');
      for (const x of [-1, 1]) for (const z of [-0.5, 0.5]) box(x * (w / 2 - 0.06), z > 0 ? 1.05 : 1.2, z, 0.08, z > 0 ? 2.1 : 2.4, 0.08, WOOD, 'wood');
      const n = Math.round(w / 0.44);
      for (let i = 0; i < n; i++) {
        const c = i % 2 ? new Color(0xefe4cc) : tint(1.25);
        const x = -w / 2 + ((i + 0.5) * w) / n;
        box(x, 2.28, 0.1, w / n, 0.03, 1.75, c, 'cloth', 0.19);
        world.add(clothSheet(w / n, 0.27, rng, 0.006), at(x, 2.13, 0.97), c, 'cloth', [rng.next(), 0, 0.7, 0.45], (q) => 0.05 * Math.max(0, p.pos.y + 2.13 - q.y) * 3.7);
      }
      // Skrzynki z owocami: po garści kul w jednym kolorze.
      const m = Math.floor(w / 0.62);
      for (let i = 0; i < m; i++) {
        const x = -w / 2 + ((i + 0.5) * w) / m;
        box(x, 0.98, 0.14, 0.54, 0.12, 0.62, 0xb59a72, 'wood', 0.2);
        const c = rng.pick([0xc8742a, 0xb8392c, 0x8f9f3a, 0xd9b13c, 0x7a3b52]);
        for (let k = 0; k < 9; k++) world.add(new SphereGeometry(0.075, 7, 5), at(x - 0.17 + (k % 3) * 0.17, 1.075 - (Math.floor(k / 3) - 1) * 0.036, 0.14 + (Math.floor(k / 3) - 1) * 0.18), new Color(c).multiplyScalar(rng.range(1.1, 1.5)), 'cloth');
      }
      return true;
    }
    case 'cart': {
      box(0, 0.62, 0, 1.9, 0.08, 1.0, 0xa8875c, 'wood');
      for (const z of [-0.5, 0.5]) box(0, 0.86, z, 1.9, 0.38, 0.05, 0x9a7a55, 'planks');
      box(-0.95, 0.86, 0, 0.05, 0.38, 1.0, 0x9a7a55, 'planks');
      for (const z of [-0.36, 0.36]) box(1.25, 0.56, z, 0.9, 0.06, 0.06, WOOD, 'wood', 0, 0, -0.1);
      for (const z of [-0.61, 0.61]) {
        world.add(new TorusGeometry(0.5, 0.045, 6, 22), at(-0.1, 0.54, z), new Color(0x7a5a3c), 'bark');
        for (let i = 0; i < 4; i++) box(-0.1, 0.54, z, 0.045, 0.98, 0.04, 0x8a6a48, 'wood', 0, 0, (i * Math.PI) / 4);
        cyl(-0.1, 0.54, z, 0.08, 0.14, 0x5a4632, 'bark', Math.PI / 2);
      }
      for (let i = 0; i < 4; i++) world.add(new SphereGeometry(0.27, 9, 7), at(-0.62 + i * 0.4, 0.86, rng.range(-0.18, 0.18), 0, rng.range(0, 3), 0.2, 1.1, 0.75, 0.95), tint().multiplyScalar(rng.range(0.7, 0.95)).multiply(new Color(0xd9c39a)), 'cloth', [rng.next(), 0, 1.4, 0.8]);
      return true;
    }
    case 'bench':
      for (const z of [-0.13, 0, 0.13]) box(0, 0.44, z, sx, 0.045, 0.11, 0xa88a62, 'wood');
      for (const x of [-0.65, 0.65]) box(x, 0.21, 0, 0.09, 0.42, 0.34, 0xd8ccb0, 'trim');
      return true;
    case 'laundry': {
      const pts = rope(12);
      const line = swing(0.1);
      for (let i = 0; i < 12; i++) link(pts[i], pts[i + 1], 0.008, 0xb8ab90, 'cloth', 5, line);
      const len = Math.hypot(sx, sz);
      const a = Math.atan2(-sz, sx);
      const n = Math.floor(len / 0.82);
      let shirt = rng.chance(0.5);
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n + rng.range(-0.012, 0.012);
        const y = p.pos.y - Math.sin(t * Math.PI) * sy - 0.01;
        const m = new Matrix4().compose(new Vector3(p.pos.x + sx * t, y, p.pos.z + sz * t), new Quaternion().setFromEuler(new Euler(0, a, 0)), new Vector3(1, 1, 1));
        const hang: Sway = (q) => line(q) + 0.17 * Math.max(0, y - q.y);
        // Spłowiałe, prane setki razy: żadnych czystych barw.
        const c = new Color(rng.pick([0xd9d2c2, 0xc9cdd0, 0xa8604c, 0x6a8494, 0xc7ab70, 0x8a9070, 0xe2dccf, 0x7b7f86])).multiplyScalar(1.3);
        shirt = !shirt && rng.chance(0.55);
        if (shirt) {
          // Koszula powieszona za dół: tułów i dwa rękawy.
          const h = rng.range(0.6, 0.72);
          world.add(clothSheet(0.48, h, rng, 0.022, 2), m, c, 'cloth', [rng.next(), 0, 0.8, 1.1], hang);
          for (const k of [-1, 1]) world.add(clothSheet(0.15, 0.46, rng, 0.012), m.clone().multiply(new Matrix4().makeRotationZ(k * 0.13).setPosition(k * 0.25, -h + 0.16, 0.012)), c.clone().multiplyScalar(0.94), 'cloth', [rng.next(), 0, 0.25, 0.8], hang);
        } else {
          const w = rng.range(0.42, 0.74), h = rng.range(0.55, 1.05);
          world.add(clothSheet(w, h, rng, 0.028, 2), m, c, 'cloth', [rng.next(), 0, w * 1.6, h * 1.6], hang);
          if (rng.chance(0.4)) world.add(clothSheet(w * 1.003, 0.06, rng, 0.0), m.clone().multiply(new Matrix4().makeTranslation(0, -h + 0.16, 0)).scale(new Vector3(1, 1, 5.5)), c.clone().multiplyScalar(0.6), 'cloth', [0, 0, w * 1.6, 0.1], hang);
        }
      }
      return true;
    }
    case 'cable':
      for (let k = 0; k < 2; k++) {
        const pts = rope(9);
        for (const [i, q] of pts.entries()) q.y -= k * 0.22 * Math.sin((i / 9) * Math.PI) + k * 0.05;
        for (let i = 0; i < 9; i++) link(pts[i], pts[i + 1], 0.014, DARK, 'cloth', 5, swing(0.05));
      }
      return true;
    case 'banner':
      cyl(0, 0.03, 0.1, 0.025, sx + 0.24, 0x5a4a38, 'bark', 0, Math.PI / 2, 8);
      for (const x of [-1, 1]) box(x * sx * 0.42, 0.03, 0.05, 0.04, 0.05, 0.12, DARK);
      {
        // Chorągiew: barwne pole z jasnymi lamówkami; dół odstaje od ściany i faluje.
        const top = p.pos.y;
        const flap: Sway = (q) => 0.05 * ((top - q.y) / sy) ** 2;
        const pale = new Color(0xd8ccb2);
        const strip = (y: number, h: number, c: Color): void => world.add(clothSheet(sx, h, new Rng(5), 0.012), at(0, y, 0.12), c, 'cloth', [0, y * 1.6, sx * 1.6, h * 1.6], flap);
        strip(-0.02, 0.08, tint(1.2));
        strip(-0.1, 0.09, pale);
        strip(-0.19, sy - 0.36, tint(1.3));
        strip(-sy + 0.17, 0.09, pale);
        strip(-sy + 0.08, 0.08, tint(1.2));
      }
      return true;
    case 'rubble': {
      const n = Math.round(9 + sx * 9);
      for (let i = 0; i < n; i++) {
        const a = rng.range(0, 6.28), d = Math.sqrt(rng.next()) * sx;
        const s = rng.range(0.07, 0.24) * (1.15 - d / sx / 2);
        world.add(new BoxGeometry(), at(Math.cos(a) * d, s * 0.28, Math.sin(a) * d * 0.7, rng.range(-0.4, 0.4), a, rng.range(-0.4, 0.4), s * 1.5, s * 0.8, s), tint(rng.range(0.8, 1.05)), (p.tex ?? 'sandstone') as SurfaceName, [rng.next(), rng.next(), 0.08, 0.05]);
      }
      return true;
    }
    case 'tires': {
      const n = Math.round(sy / 0.24);
      for (let i = 0; i < n; i++) world.add(new TorusGeometry(0.27, 0.12, 8, 18), at(rng.range(-0.03, 0.03), 0.12 + i * 0.235, rng.range(-0.03, 0.03), Math.PI / 2), tint(rng.range(0.9, 1.4)), 'cloth', [0, 0, 6, 1]);
      return true;
    }
    case 'bollard':
      cyl(0, 0.24, 0, sx / 2, 0.48, tint(), 'paint', 0, 0, 14, (sx / 2) * 0.86);
      cyl(0, 0.52, 0, (sx / 2) * 1.35, 0.12, tint(0.9), 'paint', 0, 0, 14, (sx / 2) * 1.2);
      for (let i = 0; i < 3; i++) world.add(new TorusGeometry(sx * 0.56, 0.035, 6, 16), at(0, 0.1 + i * 0.065, 0, Math.PI / 2 + 0.04 * i), new Color(0xb8a274), 'cloth', [0, 0, 4, 0.5]);
      return true;
    case 'cone':
      box(0, 0.02, 0, 0.36, 0.04, 0.36, DARK);
      world.add(new ConeGeometry(0.14, 0.52, 12, 1), at(0, 0.29, 0), tint(1.5), 'paint');
      cyl(0, 0.3, 0, 0.083, 0.09, 0xf0ece0, 'paint', 0, 0, 12, 0.062);
      return true;
    case 'railing': {
      const n = Math.max(1, Math.round(sx / 1.6));
      for (let i = 0; i <= n; i++) box(-sx / 2 + (i * sx) / n, sy / 2, 0, 0.06, sy, 0.06, tint(1.5));
      for (const y of [sy, sy * 0.55]) box(0, y, 0, sx, 0.05, 0.05, tint(1.5));
      return true;
    }
    case 'ladder':
      for (const x of [-0.22, 0.22]) box(x, sy / 2, 0.12, 0.05, sy, 0.05, tint());
      for (let y = 0.3; y < sy; y += 0.32) box(0, y, 0.12, 0.42, 0.03, 0.03, tint());
      return true;
    case 'pipe': {
      const b = new Vector3(p.pos.x + sx, p.pos.y + sy, p.pos.z + sz);
      link(p.pos, b, 0.09, tint(1.3), 'paint', 10);
      const n = Math.floor(p.pos.distanceTo(b) / 2.5);
      for (let i = 0; i <= n; i++) {
        const q = p.pos.clone().lerp(b, n ? i / n : 0);
        const d = b.clone().sub(p.pos).normalize().multiplyScalar(0.05);
        link(q.clone().sub(d), q.clone().add(d), 0.125, tint(1.1), 'paint', 10);
      }
      return true;
    }
    case 'forklift': {
      const yellow = tint(1.6);
      box(-0.25, 0.5, 0, 1.5, 0.5, 0.98, yellow);
      box(-0.78, 0.86, 0, 0.5, 0.42, 0.94, tint(1.25));
      box(-0.05, 0.92, 0, 0.5, 0.1, 0.5, DARK, 'cloth');
      box(-0.3, 1.14, 0, 0.1, 0.42, 0.5, DARK, 'cloth', 0, 0, 0.15);
      for (const z of [-0.46, 0.46]) {
        box(0.42, 1.36, z, 0.06, 1.35, 0.06, DARK, 'paint', 0, 0, 0.16);
        box(-0.86, 1.5, z, 0.06, 0.98, 0.06, DARK);
        box(0.6, 1.02, z * 0.62, 0.09, 2.0, 0.11, 0x5a5c5a);
        box(1.22, 0.08, z * 0.55, 1.12, 0.045, 0.11, STEEL);
        for (const [x, r] of [[0.36, 0.3], [-0.72, 0.24]]) {
          cyl(x, r, z * 1.06, r, 0.2, DARK, 'cloth', Math.PI / 2, 0, 18);
          cyl(x, r, z * 1.08, r * 0.52, 0.22, STEEL, 'paint', Math.PI / 2, 0, 12);
        }
      }
      box(-0.28, 2.02, 0, 1.24, 0.06, 1.0, DARK);
      for (const y of [0.24, 0.52]) box(0.66, y, 0, 0.05, 0.09, 0.86, 0x4a4c4a);
      world.add(new TorusGeometry(0.15, 0.018, 6, 14), at(0.24, 1.14, 0, 0, Math.PI / 2, 0.5), new Color(DARK), 'paint');
      return true;
    }
    case 'ship': {
      ship(world, at, rng, sx, sy, sz, tint());
      return true;
    }
    default:
      return false;
  }
}

/** Statek przy nabrzeżu: kadłub wzdłuż x, nadbudówka na rufie i kontenery na pokładzie. */
function ship(world: WorldMesh, at: At, rng: Rng, len: number, h: number, w: number, tint: Color): void {
  const hull = (k: number, y0: number, dy: number, c: Color, s: TexName = 'paint'): void => {
    const L = len / 2, B = (w / 2) * k;
    const sh = new Shape();
    sh.moveTo(-L, -B * 0.8);
    sh.lineTo(-L + 2, -B);
    sh.lineTo(L - 9, -B);
    sh.quadraticCurveTo(L - 2, -B * 0.8, L * (0.97 + k * 0.03), 0);
    sh.quadraticCurveTo(L - 2, B * 0.8, L - 9, B);
    sh.lineTo(-L + 2, B);
    sh.lineTo(-L, B * 0.8);
    sh.closePath();
    world.add(new ExtrudeGeometry(sh, { depth: dy, bevelEnabled: false, curveSegments: 6 }), at(0, y0, 0, -Math.PI / 2), c, s, [0, 0, 0.8, 0.8]);
  };
  hull(0.96, -1.2, 1.6, new Color(0x8f2f24).multiplyScalar(1.3));
  hull(0.985, 0.4, 0.25, new Color(0xe8e2d2).multiplyScalar(1.4));
  hull(1, 0.65, h - 1.25, tint.clone().multiplyScalar(1.4), 'container');
  hull(1.004, h - 0.6, 0.6, new Color(0xe8e2d2).multiplyScalar(1.4));
  hull(1.02, h, 0.35, new Color(0xe8e2d2).multiplyScalar(1.4));
  const box = (x: number, y: number, z: number, a: number, b: number, c: number, col: number, s: SurfaceName = 'paint'): void =>
    world.add(new BoxGeometry(), at(x, y, z, 0, 0, 0, a, b, c), new Color(col).multiplyScalar(s === 'glass' ? 1 : 1.5), s, [0, 0, a * 0.4, b * 0.4]);
  // Bulaje i kotwica na burtach.
  for (let x = -len / 2 + 4; x < len / 2 - 12; x += 3.1) for (const s of [-1, 1]) world.add(new CylinderGeometry(0.24, 0.24, 0.1, 12), at(x, h - 1.7, s * w * 0.503, Math.PI / 2), new Color(0x20282c), 'paint');
  for (const s of [-1, 1]) box(len / 2 - 10, h - 2.2, s * w * 0.503, 0.9, 1.1, 0.2, 0x3a3836);
  const x0 = -len / 2 + 5.5;
  box(x0, h + 2.4, 0, 6, 4.5, w * 0.78, 0xe6e0d0);
  box(x0, h + 5.6, 0, 5, 2.2, w * 0.86, 0xe6e0d0);
  for (let i = 0; i < 6; i++) box(x0 + 2.52, h + 5.8, -w * 0.36 + i * w * 0.145, 0.06, 0.9, w * 0.12, 0xffffff, 'glass');
  for (const y of [1.6, 3.3]) for (let i = 0; i < 5; i++) for (const s of [-1, 1]) box(x0 - 2.2 + i * 1.1, h + y, s * w * 0.391, 0.55, 0.6, 0.06, 0xffffff, 'glass');
  world.add(new CylinderGeometry(0.9, 1.1, 3, 14), at(x0 - 1.4, h + 8, 0), tint.clone().multiplyScalar(1.4), 'paint');
  world.add(new CylinderGeometry(0.06, 0.06, 6, 6), at(x0 + 1.6, h + 9.4, 0), new Color(0xd8d4c8), 'paint');
  for (let i = 0; i < 5; i++) for (const z of [-1, 0, 1]) {
    const n = rng.int(0, 2);
    for (let q = 0; q < n; q++) box(x0 + 7.6 + i * 6.3, h + 1.65 + q * 2.6, z * 2.55, 6, 2.5, 2.4, rng.pick([0xa85f41, 0x5f8597, 0x5f7d62, 0xb98a3a, 0x8a8f94]), 'container');
  }
}
