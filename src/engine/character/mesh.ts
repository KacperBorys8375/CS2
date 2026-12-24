/** Budowniczy siatki postaci: wyciągane przekroje, bryły z fazą, paski i powłoki na SDF — wszystko w jednej geometrii z wagami kości. */
import { BufferAttribute, BufferGeometry, Color, Quaternion, Uint8BufferAttribute, Vector3 } from 'three';
import { clamp, lerp } from '../math';
import type { Sdf } from '../SdfMesh';
import { TILE, FOLD_TILE, type Layer } from './surface';
import { Weights, type Skin, type V3 } from './rig';
import { sdBox, sdEllipsoid, sdLimb } from './sdf';

/** Wygląd części: kolor z palety wariantu i parametry materiału. */
export interface Look {
  color: string;
  layer: Layer;
  rough: number;
  metal?: number;
  /** Siła fałd z mapy normalnych. */
  fold?: number;
  /** Mnożnik jasności. */
  mul?: number;
}
export type Palette = Record<string, number>;

export interface Station {
  at: V3;
  /** Połowa szerokości, promień z przodu i z tyłu. */
  a: number;
  f: number;
  b: number;
  /** Wykładnik superelipsy: 2 = elipsa, więcej = bardziej kanciasty. */
  e?: number;
}

export interface LoftOptions {
  st: Station[];
  nu: number;
  nv: number;
  look: Look;
  skin: Skin;
  /** Kierunki odniesienia przekroju: „w prawo” i „do przodu”. */
  right?: V3;
  front?: V3;
  /** Kąt szwu UV; 0 = przód, rośnie w prawo. */
  seam?: number;
  /** Przemieszczenie wzdłuż promienia w metrach. */
  disp?: (ang: number, v: number, x: number, y: number, z: number) => number;
  /** Lokalna zmiana wyglądu: jasność i siła fałd. */
  shade?: (ang: number, v: number, x: number, y: number, z: number) => number;
  foldAt?: (ang: number, v: number, x: number, y: number, z: number) => number;
}

export interface BoxOptions {
  rot?: Quaternion;
  bev?: number;
  /** Zwężenie górnej ściany: [x, z]. */
  taper?: [number, number];
  /** Drobiazg pomijany w uproszczonym modelu. */
  minor?: boolean;
  /** Nie zacienia otoczenia. */
  noAo?: boolean;
}

/** Własne współrzędne tekstury (w kaflach) z parametrów i położenia punktu. */
export type UvOf = (u: number, v: number, x: number, y: number, z: number) => [number, number];

interface Occluder {
  x: number;
  y: number;
  z: number;
  r: number;
  f: Sdf;
  mask: number;
}

const X: V3 = [1, 0, 0];
const FRONT: V3 = [0, 0, -1];
const w = new Weights();
const tmp = new Vector3();
const q0 = new Quaternion();

function catmull(a: number, b: number, c: number, d: number, t: number): number {
  return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
}
const superCos = (c: number, e: number): number => (e === 2 ? c : Math.sign(c) * Math.abs(c) ** (2 / e));

export class MeshBuilder {
  /** Liczba wierzchołków; bufory rosną skokowo, bo dokładanie po jednej liczbie do zwykłych tablic zajmowało czwartą część budowania. */
  private count = 0;
  private cap = 4096;
  private pos = new Float32Array(this.cap * 3);
  private nor = new Float32Array(this.cap * 3);
  private uv = new Float32Array(this.cap * 2);
  private fold = new Float32Array(this.cap * 3);
  private surf = new Float32Array(this.cap * 3);
  private mul = new Float32Array(this.cap);
  private si = new Uint8Array(this.cap * 4);
  private sw = new Float32Array(this.cap * 4);
  private vertMask = new Uint8Array(this.cap);
  private readonly slot: string[] = [];
  private readonly tris: number[] = [];
  private readonly triMask: number[] = [];
  private readonly occ: Occluder[] = [];
  /** Bryły zacieniające podzielone na poziome półki, żeby wierzchołek pytał tylko o sąsiednie. */
  private shelves: Occluder[][] = [];
  /** Do których wariantów należą kolejne części (maska bitowa). */
  mask = 255;

  /** `q` = gęstość siatki: 1 z bliska, ok. 0.5 z daleka. */
  constructor(readonly q: number) {}

  get far(): boolean {
    return this.q < 0.8;
  }
  seg(n: number, min = 3): number {
    return Math.max(min, Math.round(n * this.q));
  }

  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, look: Look, skin: Skin, mul = 1, fold = look.fold ?? 0): number {
    const id = this.next(look.color), a = id * 3, b = id * 2, c = id * 4;
    this.pos[a] = x;
    this.pos[a + 1] = y;
    this.pos[a + 2] = z;
    this.nor[a] = nx;
    this.nor[a + 1] = ny;
    this.nor[a + 2] = nz;
    this.uv[b] = u / TILE[look.layer];
    this.uv[b + 1] = v / TILE[look.layer];
    this.fold[a] = u / FOLD_TILE;
    this.fold[a + 1] = v / FOLD_TILE;
    this.fold[a + 2] = fold;
    this.surf[a] = look.rough;
    this.surf[a + 1] = look.metal ?? 0;
    this.surf[a + 2] = look.layer;
    this.mul[id] = mul * (look.mul ?? 1);
    this.vertMask[id] = this.mask;
    w.reset();
    skin(x, y, z, w);
    const sum = w.w[0] + w.w[1] + w.w[2] + w.w[3] || 1;
    for (let i = 0; i < 4; i++) {
      this.si[c + i] = w.bone[i];
      this.sw[c + i] = w.w[i] / sum;
    }
    return id;
  }

  private next(slot: string): number {
    if (this.count === this.cap) {
      this.cap *= 2;
      const grow = <T extends Float32Array | Uint8Array>(old: T, size: number): T => {
        const a = new (old.constructor as new (n: number) => T)(this.cap * size);
        a.set(old);
        return a;
      };
      this.pos = grow(this.pos, 3);
      this.nor = grow(this.nor, 3);
      this.uv = grow(this.uv, 2);
      this.fold = grow(this.fold, 3);
      this.surf = grow(this.surf, 3);
      this.mul = grow(this.mul, 1);
      this.si = grow(this.si, 4);
      this.sw = grow(this.sw, 4);
      this.vertMask = grow(this.vertMask, 1);
    }
    this.slot.push(slot);
    return this.count++;
  }

  /** Trójkąt nawinięty zgodnie z normalnymi wierzchołków; zdegenerowane pomija. */
  tri(a: number, b: number, c: number): void {
    const p = this.pos, n = this.nor;
    const ax = p[a * 3], ay = p[a * 3 + 1], az = p[a * 3 + 2];
    const ux = p[b * 3] - ax, uy = p[b * 3 + 1] - ay, uz = p[b * 3 + 2] - az;
    const vx = p[c * 3] - ax, vy = p[c * 3 + 1] - ay, vz = p[c * 3 + 2] - az;
    const gx = uy * vz - uz * vy, gy = uz * vx - ux * vz, gz = ux * vy - uy * vx;
    if (gx * gx + gy * gy + gz * gz < 1e-14) return;
    const d = gx * (n[a * 3] + n[b * 3] + n[c * 3]) + gy * (n[a * 3 + 1] + n[b * 3 + 1] + n[c * 3 + 1]) + gz * (n[a * 3 + 2] + n[b * 3 + 2] + n[c * 3 + 2]);
    if (d >= 0) this.tris.push(a, b, c);
    else this.tris.push(a, c, b);
    this.triMask.push(this.mask);
  }

  /**
   * Siatka z funkcji (u, v) → punkt. `P` ma (nu+1)×(nv+1) punktów, `out` podaje punkt wewnątrz bryły dla rzędu,
   * od którego normalne mają się oddalać.
   */
  private emitGrid(
    P: Float32Array, nu: number, nv: number, closed: boolean, out: (j: number) => V3, look: Look, skin: Skin,
    uvAt: (i: number, j: number) => [number, number], extra?: (i: number, j: number, x: number, y: number, z: number) => [number, number],
  ): void {
    const row = nu + 1;
    const N = new Float32Array(P.length);
    let sign = 0;
    for (let j = 0; j <= nv; j++) {
      const c = out(j);
      for (let i = 0; i <= nu; i++) {
        const il = i > 0 ? i - 1 : closed ? nu - 1 : 0;
        const ir = i < nu ? i + 1 : closed ? 1 : nu;
        const a = (j * row + il) * 3, b = (j * row + ir) * 3;
        const d = (Math.max(0, j - 1) * row + i) * 3, e = (Math.min(nv, j + 1) * row + i) * 3;
        const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
        const vx = P[e] - P[d], vy = P[e + 1] - P[d + 1], vz = P[e + 2] - P[d + 2];
        let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
        const l = Math.sqrt(x * x + y * y + z * z);
        const k = (j * row + i) * 3;
        if (l < 1e-9) continue;
        x /= l;
        y /= l;
        z /= l;
        N[k] = x;
        N[k + 1] = y;
        N[k + 2] = z;
        sign += x * (P[k] - c[0]) + y * (P[k + 1] - c[1]) + z * (P[k + 2] - c[2]);
      }
    }
    const s = sign < 0 ? -1 : 1;
    const base = this.count;
    // Brzeg zbiegający się w punkt (kącik oka, czubek chusty) bierze normalną od sąsiada.
    const borrow = (at: number, from: number): void => {
      const k = at * 3, f = from * 3;
      if (N[k] === 0 && N[k + 1] === 0 && N[k + 2] === 0) N.copyWithin(k, f, f + 3);
    };
    for (let j = 0; j <= nv; j++) {
      borrow(j * row, j * row + 1);
      borrow(j * row + nu, j * row + nu - 1);
    }
    for (let i = 0; i <= nu; i++) {
      borrow(i, row + i);
      borrow(nv * row + i, (nv - 1) * row + i);
    }
    for (let j = 0; j <= nv; j++) {
      // Rząd zdegenerowany do punktu dostaje średnią normalną sąsiedniego rzędu.
      const k0 = j * row * 3;
      const flat = Math.hypot(P[k0] - P[k0 + 3 * (nu >> 1)], P[k0 + 1] - P[k0 + 1 + 3 * (nu >> 1)], P[k0 + 2] - P[k0 + 2 + 3 * (nu >> 1)]) < 1e-5 && closed;
      let mx = 0, my = 0, mz = 0;
      if (flat) {
        const jn = j === 0 ? 1 : j - 1;
        for (let i = 0; i < nu; i++) {
          const k = (jn * row + i) * 3;
          mx += N[k];
          my += N[k + 1];
          mz += N[k + 2];
        }
        const l = Math.hypot(mx, my, mz) || 1;
        mx /= l;
        my /= l;
        mz /= l;
      }
      for (let i = 0; i <= nu; i++) {
        const k = (j * row + i) * 3;
        const [tu, tv] = uvAt(i, j);
        const [mul, fold] = extra ? extra(i, j, P[k], P[k + 1], P[k + 2]) : [1, look.fold ?? 0];
        this.vert(P[k], P[k + 1], P[k + 2], (flat ? mx : N[k]) * s, (flat ? my : N[k + 1]) * s, (flat ? mz : N[k + 2]) * s, tu, tv, look, skin, mul, fold);
      }
    }
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const a = base + j * row + i, b = a + 1, c = a + row, d = c + 1;
        if ((i + j) & 1) {
          this.tri(a, b, c);
          this.tri(b, d, c);
        } else {
          this.tri(a, b, d);
          this.tri(a, d, c);
        }
      }
  }

  /** Bryła wyciągnięta po ścieżce stacji (kończyny, tułów, buty). */
  loft(o: LoftOptions): void {
    const { st, nu, nv, look } = o;
    const n = st.length;
    const R0 = o.right ?? X, F0 = o.front ?? FRONT;
    const seam = o.seam ?? Math.PI;
    const get = (t: number): { c: V3; a: number; f: number; b: number; e: number } => {
      const i = Math.min(n - 2, Math.floor(t)), u = t - i;
      const s0 = st[Math.max(0, i - 1)], s1 = st[i], s2 = st[i + 1], s3 = st[Math.min(n - 1, i + 2)];
      const g = (k: (s: Station) => number): number => catmull(k(s0), k(s1), k(s2), k(s3), u);
      return {
        c: [g((s) => s.at[0]), g((s) => s.at[1]), g((s) => s.at[2])],
        a: Math.max(0, g((s) => s.a)), f: Math.max(0, g((s) => s.f)), b: Math.max(0, g((s) => s.b)), e: lerp(s1.e ?? 2, s2.e ?? 2, u),
      };
    };
    // Rzędy równo wzdłuż długości łuku (z udziałem zmian promienia, żeby zaokrąglone końce były gęstsze).
    const FINE = 12;
    const len: number[] = [0];
    let prev = get(0);
    let circ = 0;
    const dir = new Vector3(), was = new Vector3();
    for (let i = 1; i <= (n - 1) * FINE; i++) {
      const s = get(i / FINE);
      const dr = (Math.abs(s.a - prev.a) + Math.abs(s.f + s.b - prev.f - prev.b) / 2) / 2;
      // Na zakręcie zewnętrzna strona jest dłuższa niż oś, więc i tam dokładamy rzędów.
      dir.set(s.c[0] - prev.c[0], s.c[1] - prev.c[1], s.c[2] - prev.c[2]);
      const step = dir.length();
      dir.divideScalar(step || 1);
      const turn = i > 1 && step > 1e-5 ? dir.angleTo(was) * s.a * 0.7 : 0;
      if (step > 1e-5) was.copy(dir);
      len.push(len[i - 1] + step + dr + turn);
      circ = Math.max(circ, Math.PI * (s.a + (s.f + s.b) / 2));
      prev = s;
    }
    const total = len[len.length - 1];
    const tile = TILE[look.layer];
    const around = Math.max(1, Math.round(circ / tile)) * tile;
    const P = new Float32Array((nu + 1) * (nv + 1) * 3);
    const centers: V3[] = [];
    const angs: number[] = [];
    let k = 0;
    for (let j = 0; j <= nv; j++) {
      const want = (j / nv) * total;
      while (k < len.length - 2 && len[k + 1] < want) k++;
      const t = Math.min(n - 1, (k + clamp((want - len[k]) / (len[k + 1] - len[k] || 1), 0, 1)) / FINE);
      const s = get(t);
      const s0 = get(Math.max(0, t - 0.08)), s1 = get(Math.min(n - 1, t + 0.08));
      let tx = s1.c[0] - s0.c[0], ty = s1.c[1] - s0.c[1], tz = s1.c[2] - s0.c[2];
      const tl = Math.hypot(tx, ty, tz) || 1;
      tx /= tl;
      ty /= tl;
      tz /= tl;
      const rd = R0[0] * tx + R0[1] * ty + R0[2] * tz;
      let rx = R0[0] - tx * rd, ry = R0[1] - ty * rd, rz = R0[2] - tz * rd;
      const rl = Math.hypot(rx, ry, rz) || 1;
      rx /= rl;
      ry /= rl;
      rz /= rl;
      let fx = ry * tz - rz * ty, fy = rz * tx - rx * tz, fz = rx * ty - ry * tx;
      if (fx * F0[0] + fy * F0[1] + fz * F0[2] < 0) {
        fx = -fx;
        fy = -fy;
        fz = -fz;
      }
      centers.push(s.c);
      const v = j / nv;
      for (let i = 0; i <= nu; i++) {
        const ang = seam + (i / nu) * Math.PI * 2;
        if (j === 0) angs.push(Math.atan2(Math.sin(ang), Math.cos(ang)));
        const sn = superCos(Math.sin(ang), s.e), cs = superCos(Math.cos(ang), s.e);
        const df = cs > 0 ? s.f : s.b;
        let dx = rx * s.a * sn + fx * df * cs, dy = ry * s.a * sn + fy * df * cs, dz = rz * s.a * sn + fz * df * cs;
        const m = (j * (nu + 1) + i) * 3;
        if (o.disp) {
          const l = Math.hypot(dx, dy, dz);
          if (l > 1e-5) {
            const h = 1 + o.disp(angs[i], v, s.c[0] + dx, s.c[1] + dy, s.c[2] + dz) / l;
            dx *= h;
            dy *= h;
            dz *= h;
          }
        }
        P[m] = s.c[0] + dx;
        P[m + 1] = s.c[1] + dy;
        P[m + 2] = s.c[2] + dz;
      }
    }
    this.emitGrid(P, nu, nv, true, (j) => centers[j], look, o.skin, (i, j) => [(i / nu) * around, (j / nv) * total],
      o.shade || o.foldAt
        ? (i, j, x, y, z) => [o.shade ? o.shade(angs[i], j / nv, x, y, z) : 1, o.foldAt ? o.foldAt(angs[i], j / nv, x, y, z) : (look.fold ?? 0)]
        : undefined);
  }

  /** Dowolna powierzchnia parametryczna; `inside` = punkt po wewnętrznej stronie. */
  surface(
    nu: number, nv: number, closed: boolean, at: (u: number, v: number, out: Vector3) => void, inside: V3, look: Look, skin: Skin,
    size: [number, number], shade?: (u: number, v: number, x: number, y: number, z: number) => number, uvOf?: UvOf,
  ): void {
    const P = new Float32Array((nu + 1) * (nv + 1) * 3);
    for (let j = 0; j <= nv; j++)
      for (let i = 0; i <= nu; i++) {
        at(closed && i === nu ? 0 : i / nu, j / nv, tmp);
        P.set([tmp.x, tmp.y, tmp.z], (j * (nu + 1) + i) * 3);
      }
    const tile = TILE[look.layer];
    const wu = closed ? Math.max(1, Math.round(size[0] / tile)) * tile : size[0];
    const wv = size[1];
    this.emitGrid(P, nu, nv, closed, () => inside, look, skin, (i, j) => {
      if (!uvOf) return [(i / nu) * wu, (j / nv) * wv];
      const k = (j * (nu + 1) + i) * 3;
      const [a, b] = uvOf(i / nu, j / nv, P[k], P[k + 1], P[k + 2]);
      return [a * tile, b * tile];
    },
      shade ? (i, j, x, y, z) => [shade(i / nu, j / nv, x, y, z), look.fold ?? 0] : undefined);
  }

  /** Ile trójkątów już jest; początek zakresu dla `stamp`. */
  get mark(): number {
    return this.triMask.length;
  }

  /**
   * Nadruk na gotowej tkaninie: trójkąty dodane od znacznika `from`, które zachodzą na pole [u0, u1] × [v0, v1], przechodzą na warstwę `layer`.
   * Siatka zostaje ta sama, więc napis układa się na fałdach i nic się nie przenika.
   */
  stamp(from: number, layer: Layer, uvOf: (x: number, y: number, z: number) => [number, number] | null, box: [number, number, number, number]): void {
    const copy = new Map<number, number>();
    const uvs = new Map<number, [number, number] | null>();
    const at = (i: number): [number, number] | null => {
      let r = uvs.get(i);
      if (r === undefined) uvs.set(i, (r = uvOf(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2])));
      return r;
    };
    const dup = (i: number, uv: [number, number]): number => {
      const had = copy.get(i);
      if (had !== undefined) return had;
      const id = this.next(this.slot[i]);
      for (const [l, size] of [[this.pos, 3], [this.nor, 3], [this.fold, 3], [this.surf, 3], [this.mul, 1], [this.vertMask, 1], [this.si, 4], [this.sw, 4]] as const) l.copyWithin(id * size, i * size, (i + 1) * size);
      this.surf[id * 3 + 2] = layer;
      this.uv.set(uv, id * 2);
      copy.set(i, id);
      return id;
    };
    for (let t = from; t < this.triMask.length; t++) {
      const v = [this.tris[t * 3], this.tris[t * 3 + 1], this.tris[t * 3 + 2]];
      const p = v.map(at);
      if (p.some((x) => x === null)) continue;
      const u = p.map((x) => x![0]), w1 = p.map((x) => x![1]);
      if (Math.max(...u) < box[0] || Math.min(...u) > box[1] || Math.max(...w1) < box[2] || Math.min(...w1) > box[3]) continue;
      for (let k = 0; k < 3; k++) this.tris[t * 3 + k] = dup(v[k], p[k]!);
    }
  }

  /** Prostopadłościan z fazą i normalnymi ważonymi ścianą: 44 trójkąty, a krawędzie łapią światło. */
  box(c: V3, half: V3, look: Look, skin: Skin, o: BoxOptions = {}): void {
    if (this.far && o.minor) return;
    const rot = o.rot ?? q0.identity();
    const bev = this.far ? 0 : Math.min(o.bev ?? 0.006, half[0] * 0.8, half[1] * 0.8, half[2] * 0.8);
    const flatSkin = blockSkin(skin, c);
    if (!o.noAo) {
      const inv = rot.clone().invert();
      const p = new Vector3();
      this.occ.push({
        mask: this.mask, x: c[0], y: c[1], z: c[2], r: Math.hypot(half[0], half[1], half[2]),
        f: (x, y, z) => {
          p.set(x - c[0], y - c[1], z - c[2]).applyQuaternion(inv);
          return sdBox(p.x, p.y, p.z, 0, 0, 0, half[0] - 0.003, half[1] - 0.003, half[2] - 0.003);
        },
      });
    }
    const id: number[] = [];
    const n = new Vector3();
    for (let ax = 0; ax < 3; ax++)
      for (let k = 0; k < 8; k++) {
        const s = [k & 1 ? 1 : -1, k & 2 ? 1 : -1, k & 4 ? 1 : -1];
        const p = [0, 1, 2].map((i) => s[i] * (half[i] - (i === ax ? 0 : bev)));
        if (o.taper) {
          const t = (p[1] / half[1] + 1) / 2;
          p[0] *= lerp(1, o.taper[0], t);
          p[2] *= lerp(1, o.taper[1], t);
        }
        n.set(ax === 0 ? s[0] : 0, ax === 1 ? s[1] : 0, ax === 2 ? s[2] : 0).applyQuaternion(rot);
        const u = ax === 0 ? p[2] : p[0], v = ax === 1 ? p[2] : p[1];
        tmp.set(p[0], p[1], p[2]).applyQuaternion(rot);
        id.push(this.vert(c[0] + tmp.x, c[1] + tmp.y, c[2] + tmp.z, n.x, n.y, n.z, u, v, look, flatSkin));
      }
    const at = (ax: number, k: number): number => id[ax * 8 + k];
    for (let ax = 0; ax < 3; ax++) {
      const a = 1 << ((ax + 1) % 3), b = 1 << ((ax + 2) % 3);
      for (const s of [0, 1 << ax]) {
        this.tri(at(ax, s), at(ax, s | a), at(ax, s | a | b));
        this.tri(at(ax, s), at(ax, s | a | b), at(ax, s | b));
      }
      if (!bev) continue;
      // Faza wzdłuż osi `ax` łączy ściany dwóch pozostałych osi.
      const p = (ax + 1) % 3, q = (ax + 2) % 3;
      for (const s of [0, a, b, a | b]) {
        this.tri(at(p, s), at(p, s | (1 << ax)), at(q, s));
        this.tri(at(p, s | (1 << ax)), at(q, s | (1 << ax)), at(q, s));
      }
    }
    if (bev) for (let k = 0; k < 8; k++) this.tri(at(0, k), at(1, k), at(2, k));
  }

  /** Taśma o prostokątnym przekroju po łamanej; `up` = normalna do ciała w każdym punkcie. */
  strap(pts: V3[], up: V3[], width: number, thick: number, look: Look, skin: Skin, minor = false): void {
    if (this.far && minor) return;
    const n = pts.length;
    const rings: number[][] = [];
    let len = 0;
    const t = new Vector3(), u = new Vector3(), s = new Vector3();
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      t.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      u.set(up[i][0], up[i][1], up[i][2]);
      u.addScaledVector(t, -u.dot(t)).normalize();
      s.crossVectors(t, u);
      if (i) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
      const ring: number[] = [];
      const p = pts[i];
      const put = (sx: number, sy: number, nx: number, ny: number): void => {
        const ox = (s.x * sx * width) / 2 + u.x * sy * thick, oy = (s.y * sx * width) / 2 + u.y * sy * thick, oz = (s.z * sx * width) / 2 + u.z * sy * thick;
        ring.push(this.vert(p[0] + ox, p[1] + oy, p[2] + oz, s.x * nx + u.x * ny, s.y * nx + u.y * ny, s.z * nx + u.z * ny, sx * width * 0.5, len, look, skin));
      };
      put(-1, 1, 0, 1);
      put(1, 1, 0, 1);
      put(1, 1, 1, 0);
      put(1, 0, 1, 0);
      put(-1, 0, -1, 0);
      put(-1, 1, -1, 0);
      rings.push(ring);
    }
    for (let i = 0; i < n - 1; i++)
      for (const [a, b] of [[0, 1], [2, 3], [4, 5]]) {
        this.tri(rings[i][a], rings[i][b], rings[i + 1][b]);
        this.tri(rings[i][a], rings[i + 1][b], rings[i + 1][a]);
      }
  }

  /** Rurka po łamanej z zaokrąglonymi końcami (palce, przewody, anteny). */
  tube(pts: V3[], r: number[], sides: number, look: Look, skin: Skin, minor = false, caps = true): void {
    if (this.far && minor) return;
    const st: Station[] = pts.map((p, i) => ({ at: p, a: r[i], f: r[i], b: r[i] }));
    const nu = this.far ? Math.max(4, sides - 2) : sides;
    const rows: { c: Vector3; r: number }[] = [];
    const v = (p: V3): Vector3 => new Vector3(p[0], p[1], p[2]);
    const first = v(pts[0]), last = v(pts[pts.length - 1]);
    if (caps) {
      const d = first.clone().sub(v(pts[1])).normalize();
      rows.push({ c: first.clone().addScaledVector(d, r[0]), r: 0 }, { c: first.clone().addScaledVector(d, r[0] * 0.6), r: r[0] * 0.75 });
    }
    st.forEach((s) => rows.push({ c: v(s.at), r: s.a }));
    if (caps) {
      const e = r[r.length - 1];
      const d = last.clone().sub(v(pts[pts.length - 2])).normalize();
      rows.push({ c: last.clone().addScaledVector(d, e * 0.6), r: e * 0.75 }, { c: last.clone().addScaledVector(d, e), r: 0 });
    }
    const nv = rows.length - 1;
    const P = new Float32Array((nu + 1) * (nv + 1) * 3);
    const t = new Vector3(), side = new Vector3(), up = new Vector3(), ref = new Vector3();
    t.copy(last).sub(first).normalize();
    // Stała oś odniesienia wybrana prostopadle do ścieżki, żeby rurka się nie skręcała.
    ref.set(Math.abs(t.x) < 0.6 ? 1 : 0, Math.abs(t.x) < 0.6 ? 0 : 1, 0);
    for (let j = 0; j <= nv; j++) {
      t.copy(rows[Math.min(nv, j + 1)].c).sub(rows[Math.max(0, j - 1)].c).normalize();
      side.copy(ref).addScaledVector(t, -ref.dot(t));
      if (side.lengthSq() < 0.01) side.copy(up);
      side.normalize();
      up.crossVectors(t, side);
      ref.copy(side);
      for (let i = 0; i <= nu; i++) {
        const a = (i / nu) * Math.PI * 2;
        const c = rows[j].c;
        const x = Math.cos(a) * rows[j].r, y = Math.sin(a) * rows[j].r;
        P.set([c.x + side.x * x + up.x * y, c.y + side.y * x + up.y * y, c.z + side.z * x + up.z * y], (j * (nu + 1) + i) * 3);
      }
    }
    const len = first.distanceTo(last);
    this.emitGrid(P, nu, nv, true, (j) => [rows[j].c.x, rows[j].c.y, rows[j].c.z], look, skin, (i, j) => [(i / nu) * r[0] * 6.28, (j / nv) * len]);
  }

  /** Walec lub stożek ścięty z ostrymi krawędziami i denkami. */
  cyl(a: V3, b: V3, r0: number, r1: number, sides: number, look: Look, skin: Skin, minor = false): void {
    if (this.far && minor) return;
    const nu = this.seg(sides, 6);
    const d = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const len = d.length();
    d.normalize();
    const s = new Vector3(Math.abs(d.x) < 0.7 ? 1 : 0, Math.abs(d.x) < 0.7 ? 0 : 1, 0);
    s.addScaledVector(d, -s.dot(d)).normalize();
    const t = new Vector3().crossVectors(d, s);
    const sk = blockSkin(skin, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
    const rows: number[][] = [[], [], [], []];
    for (let i = 0; i <= nu; i++) {
      const g = (i / nu) * Math.PI * 2, c = Math.cos(g), n = Math.sin(g);
      const x = s.x * c + t.x * n, y = s.y * c + t.y * n, z = s.z * c + t.z * n;
      const u = g * Math.max(r0, r1);
      rows[0].push(this.vert(a[0] + x * r0, a[1] + y * r0, a[2] + z * r0, x, y, z, u, 0, look, sk));
      rows[1].push(this.vert(b[0] + x * r1, b[1] + y * r1, b[2] + z * r1, x, y, z, u, len, look, sk));
      rows[2].push(this.vert(a[0] + x * r0, a[1] + y * r0, a[2] + z * r0, -d.x, -d.y, -d.z, c * r0, n * r0, look, sk));
      rows[3].push(this.vert(b[0] + x * r1, b[1] + y * r1, b[2] + z * r1, d.x, d.y, d.z, c * r1, n * r1, look, sk));
    }
    for (let i = 0; i < nu; i++) {
      this.tri(rows[0][i], rows[0][i + 1], rows[1][i + 1]);
      this.tri(rows[0][i], rows[1][i + 1], rows[1][i]);
      if (i > 0 && i < nu - 1) {
        this.tri(rows[2][0], rows[2][i], rows[2][i + 1]);
        this.tri(rows[3][0], rows[3][i], rows[3][i + 1]);
      }
    }
  }

  /** Powłoka: promienie ze środka do powierzchni SDF. */
  static shoot(f: Sdf, o: V3, d: Vector3, out: Vector3): void {
    let t = 0;
    for (let i = 0; i < 26; i++) {
      const h = -f(o[0] + d.x * t, o[1] + d.y * t, o[2] + d.z * t);
      if (Math.abs(h) < 0.0004) break;
      t += h;
    }
    out.set(o[0] + d.x * t, o[1] + d.y * t, o[2] + d.z * t);
  }

  // --- zacienienie ---------------------------------------------------------------------

  occLimb(a: V3, b: V3, r0: number, r1: number): void {
    const r = Math.max(r0, r1);
    this.occ.push({
      mask: this.mask, x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2, z: (a[2] + b[2]) / 2, r: Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) / 2 + r,
      f: (x, y, z) => sdLimb(x, y, z, a[0], a[1], a[2], b[0], b[1], b[2], r0, r1),
    });
  }
  occEllipsoid(c: V3, r: V3): void {
    this.occ.push({ mask: this.mask, x: c[0], y: c[1], z: c[2], r: Math.max(...r), f: (x, y, z) => sdEllipsoid(x, y, z, c[0], c[1], c[2], r[0], r[1], r[2]) });
  }

  /** Zacienienie wierzchołka w wariancie `bit`; `partial` mówi, czy zależy od części tylko niektórych wariantów. */
  private ao(i: number, bit: number, partial: { hit: boolean }): number {
    const p = this.pos, n = this.nor;
    const px = p[i * 3], py = p[i * 3 + 1], pz = p[i * 3 + 2];
    // Najpierw odrzucamy bryły poza zasięgiem najdłuższej próbki; zostaje ich kilka.
    let m = 0;
    for (const o of this.shelves[clamp(Math.floor(py / SHELF), 0, SHELVES - 1)]) {
      const own = (o.mask & bit) !== 0;
      if (!own && partial.hit) continue;
      const r = o.r + AO_REACH * 2, dx = px - o.x, dy = py - o.y, dz = pz - o.z;
      if (dx * dx + dy * dy + dz * dz < r * r) near[m++] = o;
    }
    let dark = 0;
    for (const [d, k] of AO_STEPS) {
      const x = px + n[i * 3] * d, y = py + n[i * 3 + 1] * d, z = pz + n[i * 3 + 2] * d;
      let f = d;
      for (let j = 0; j < m; j++) {
        const o = near[j], own = (o.mask & bit) !== 0;
        if (!own && partial.hit) continue;
        const r = o.r + d;
        if ((x - o.x) ** 2 + (y - o.y) ** 2 + (z - o.z) ** 2 > r * r) continue;
        if (o.mask !== this.mask) partial.hit = true;
        if (!own) continue;
        const h = o.f(x, y, z);
        if (h < f) f = h;
      }
      dark += clamp((d - f) / d - 0.22, 0, 1) * k;
    }
    return clamp(1 - dark, 0.16, 1);
  }

  // --- wynik -----------------------------------------------------------------------------

  /** Geometrie wariantów: wspólne wierzchołki, osobne kolory i indeksy. */
  build(palettes: Palette[], dirt: (x: number, y: number, z: number, ny: number, slot: string) => number, dust: Color): BufferGeometry[] {
    const n = this.count;
    this.shelves = Array.from({ length: SHELVES }, (_, i) => {
      const lo = i * SHELF - AO_REACH * 2, hi = (i + 1) * SHELF + AO_REACH * 2;
      return this.occ.filter((o) => (i === 0 || o.y + o.r > lo) && (i === SHELVES - 1 || o.y - o.r < hi));
    });
    const { vertMask } = this;
    // Cień liczymy tylko tam, gdzie wariant używa wierzchołka, i raz, jeśli w pobliżu nie ma części z innych wariantów.
    const ao = palettes.map(() => new Float32Array(n));
    const flag = { hit: false };
    for (let i = 0; i < n; i++) {
      let shared = -1;
      for (let k = 0; k < palettes.length; k++) {
        if (!(vertMask[i] & (1 << k))) continue;
        if (shared < 0) {
          flag.hit = false;
          ao[k][i] = this.ao(i, 1 << k, flag);
          if (!flag.hit) shared = ao[k][i];
        } else ao[k][i] = shared;
      }
    }
    const position = new BufferAttribute(this.pos.slice(0, n * 3), 3);
    const normal = new BufferAttribute(this.nor.slice(0, n * 3), 3);
    const uv = new BufferAttribute(this.uv.slice(0, n * 2), 2);
    const fold = new BufferAttribute(this.fold.slice(0, n * 3), 3);
    const surf = new BufferAttribute(this.surf.slice(0, n * 3), 3);
    const skinIndex = new Uint8BufferAttribute(this.si.slice(0, n * 4), 4);
    const skinWeight = new BufferAttribute(this.sw.slice(0, n * 4), 4);
    const c = new Color();
    const soil = new Float32Array(n);
    for (let i = 0; i < n; i++) soil[i] = dirt(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2], this.nor[i * 3 + 1], this.slot[i]);
    return palettes.map((pal, k) => {
      const col = new Float32Array(n * 3);
      const lin = new Map<string, Color>();
      for (const key of Object.keys(pal)) lin.set(key, new Color(pal[key]));
      for (let i = 0; i < n; i++) {
        if (!(vertMask[i] & (1 << k))) continue;
        c.copy(lin.get(this.slot[i]) ?? MISSING).multiplyScalar(this.mul[i]);
        c.lerp(dust, soil[i]).multiplyScalar(ao[k][i]);
        col[i * 3] = c.r;
        col[i * 3 + 1] = c.g;
        col[i * 3 + 2] = c.b;
      }
      const idx: number[] = [];
      for (let t = 0; t < this.triMask.length; t++) if (this.triMask[t] & (1 << k)) idx.push(this.tris[t * 3], this.tris[t * 3 + 1], this.tris[t * 3 + 2]);
      const g = new BufferGeometry();
      g.setAttribute('position', position);
      g.setAttribute('normal', normal);
      g.setAttribute('uv', uv);
      g.setAttribute('aFold', fold);
      g.setAttribute('aSurf', surf);
      g.setAttribute('skinIndex', skinIndex);
      g.setAttribute('skinWeight', skinWeight);
      g.setAttribute('color', new BufferAttribute(col, 3));
      g.setIndex(idx);
      return g;
    });
  }
}

const AO_STEPS: [number, number][] = [[0.02, 0.3], [0.055, 0.4], [0.12, 0.35]];
const AO_REACH = 0.12;
const SHELF = 0.06, SHELVES = 34;
const near: Occluder[] = [];
const MISSING = new Color(1, 0, 1);

/** Cała bryła dostaje wagi swojego środka, więc się nie wygina. */
function blockSkin(skin: Skin, c: V3): Skin {
  const s = new Weights();
  skin(c[0], c[1], c[2], s);
  return (_x, _y, _z, out) => {
    for (let i = 0; i < 4; i++) out.add(s.bone[i], s.w[i]);
  };
}

/** Szum wartości 3D 0..1 — fałdy, brud i nierówności. */
function hash3(a: number, b: number, c: number): number {
  let n = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 1274126177);
  n = Math.imul(n ^ (n >>> 13), 1103515245);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}
export function noise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  let fx = x - xi, fy = y - yi, fz = z - zi;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  fz = fz * fz * (3 - 2 * fz);
  const a = lerp(lerp(hash3(xi, yi, zi), hash3(xi + 1, yi, zi), fx), lerp(hash3(xi, yi + 1, zi), hash3(xi + 1, yi + 1, zi), fx), fy);
  const b = lerp(lerp(hash3(xi, yi, zi + 1), hash3(xi + 1, yi, zi + 1), fx), lerp(hash3(xi, yi + 1, zi + 1), hash3(xi + 1, yi + 1, zi + 1), fx), fy);
  return lerp(a, b, fz);
}
/** Zaokrąglone grzbiety 0..1 — fałdy tkaniny. */
export const ridge3 = (x: number, y: number, z: number): number => {
  const c = 1 - Math.abs(noise3(x, y, z) * 2 - 1);
  return c * c * (3 - 2 * c);
};
