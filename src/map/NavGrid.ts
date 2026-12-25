/**
 * Siatka nawigacyjna generowana automatycznie z kolizji: flood-fill hullem gracza ze spawnów.
 * Skoro komórka jest „chodzalna” tylko wtedy, gdy mieści się w niej prawdziwy hull,
 * boty nigdy nie dostają ścieżki, której fizyka nie pozwoli przejść.
 */
import { Vector3 } from 'three';
import { SOLID_PLAYER, createTrace, type CollisionWorld } from '../physics/CollisionWorld';
import { HULL_RADIUS, STAND_HEIGHT, STEP_HEIGHT } from '../physics/PlayerMovement';
import type { MapDef } from './MapData';

export const NAV_CELL = 0.5;
const SQRT2 = Math.SQRT2;
const MAX_CLEAR = 4;

export class NavGrid {
  readonly w: number;
  readonly h: number;
  readonly height: Float32Array;
  readonly walkable: Uint8Array;
  /** Odległość (w komórkach, do MAX_CLEAR) od najbliższej przeszkody. */
  readonly clearance: Uint8Array;
  private readonly ox: number;
  private readonly oz: number;

  // bufory A*
  private readonly g: Float32Array;
  private readonly f: Float32Array;
  private readonly parent: Int32Array;
  private readonly mark: Uint32Array;
  private readonly closed: Uint32Array;
  private run = 0;
  private readonly heap: number[] = [];

  constructor(map: MapDef) {
    this.ox = map.bounds.x0;
    this.oz = map.bounds.z0;
    this.w = Math.round((map.bounds.x1 - map.bounds.x0) / NAV_CELL);
    this.h = Math.round((map.bounds.z1 - map.bounds.z0) / NAV_CELL);
    const n = this.w * this.h;
    this.height = new Float32Array(n);
    this.walkable = new Uint8Array(n);
    this.clearance = new Uint8Array(n);
    this.g = new Float32Array(n);
    this.f = new Float32Array(n);
    this.parent = new Int32Array(n);
    this.mark = new Uint32Array(n);
    this.closed = new Uint32Array(n);
    this.flood(map.collision, [...map.spawns.T, ...map.spawns.CT].map((s) => s.pos));
    this.computeClearance();
  }

  index(x: number, z: number): number {
    const cx = Math.floor((x - this.ox) / NAV_CELL);
    const cz = Math.floor((z - this.oz) / NAV_CELL);
    if (cx < 0 || cz < 0 || cx >= this.w || cz >= this.h) return -1;
    return cz * this.w + cx;
  }

  centerOf(i: number, out: Vector3): Vector3 {
    const cx = i % this.w;
    const cz = (i - cx) / this.w;
    return out.set(this.ox + (cx + 0.5) * NAV_CELL, this.height[i], this.oz + (cz + 0.5) * NAV_CELL);
  }

  private flood(world: CollisionWorld, seeds: Vector3[]): void {
    // Lekko cieńszy hull: komórki przy ścianach nie znikają przez zaokrąglenia siatki.
    const ext = new Vector3(HULL_RADIUS - 0.03, STAND_HEIGHT / 2, HULL_RADIUS - 0.03);
    const foot = new Vector3(0.12, 0.05, 0.12);
    const tr = createTrace();
    const a = new Vector3();
    const b = new Vector3();
    const probe = (i: number, fromY: number): number => {
      this.centerOf(i, a);
      a.y = fromY + STEP_HEIGHT + STAND_HEIGHT / 2;
      b.copy(a);
      b.y = fromY - STEP_HEIGHT * 1.3 + STAND_HEIGHT / 2;
      world.traceBox(a, b, ext, SOLID_PLAYER, tr);
      if (tr.startSolid) {
        // Niski sufit: spróbuj bez zapasu na stopień.
        a.y = fromY + 0.06 + STAND_HEIGHT / 2;
        world.traceBox(a, b, ext, SOLID_PLAYER, tr);
        if (tr.startSolid) return NaN;
      }
      if (tr.fraction >= 1 || tr.normal.y < 0.7) return NaN;
      const y = tr.end.y - STAND_HEIGHT / 2;
      // Podłoga musi być też pod środkiem komórki — inaczej to krawędź, z której bot spadnie.
      a.y = y + 0.3;
      b.copy(a);
      b.y = y - 0.35;
      world.traceBox(a, b, foot, SOLID_PLAYER, tr);
      return tr.fraction >= 1 && !tr.startSolid ? NaN : y;
    };
    const queue: number[] = [];
    for (const s of seeds) {
      const i = this.index(s.x, s.z);
      if (i < 0 || this.walkable[i]) continue;
      const y = probe(i, s.y);
      if (Number.isNaN(y)) continue;
      this.walkable[i] = 1;
      this.height[i] = y;
      queue.push(i);
    }
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q];
      const x = i % this.w;
      const z = (i - x) / this.w;
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = x + dx;
        const nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= this.w || nz >= this.h) continue;
        const j = nz * this.w + nx;
        if (this.walkable[j]) continue;
        const y = probe(j, this.height[i]);
        if (Number.isNaN(y) || Math.abs(y - this.height[i]) > STEP_HEIGHT) continue;
        this.walkable[j] = 1;
        this.height[j] = y;
        queue.push(j);
      }
    }
  }

  private computeClearance(): void {
    for (let z = 0; z < this.h; z++) {
      for (let x = 0; x < this.w; x++) {
        const i = z * this.w + x;
        if (!this.walkable[i]) continue;
        let best = MAX_CLEAR;
        for (let dz = -MAX_CLEAR; dz <= MAX_CLEAR && best > 0; dz++) {
          for (let dx = -MAX_CLEAR; dx <= MAX_CLEAR; dx++) {
            const d = Math.max(Math.abs(dx), Math.abs(dz));
            if (d >= best) continue;
            const nx = x + dx;
            const nz = z + dz;
            if (nx < 0 || nz < 0 || nx >= this.w || nz >= this.h || !this.walkable[nz * this.w + nx]) best = d;
          }
        }
        this.clearance[i] = best;
      }
    }
  }

  /** Najbliższa chodzalna komórka (spirala do ~4 m). */
  nearest(x: number, z: number, y?: number): number {
    const i = this.index(x, z);
    const ok = (k: number): boolean => this.walkable[k] === 1 && (y === undefined || Math.abs(this.height[k] - y) < 1.2);
    if (i >= 0 && ok(i)) return i;
    const cx = Math.floor((x - this.ox) / NAV_CELL);
    const cz = Math.floor((z - this.oz) / NAV_CELL);
    let best = -1;
    let bestD = Infinity;
    for (let r = 1; r <= 8 && best < 0; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const nx = cx + dx;
          const nz = cz + dz;
          if (nx < 0 || nz < 0 || nx >= this.w || nz >= this.h) continue;
          const k = nz * this.w + nx;
          const d = dx * dx + dz * dz;
          if (d < bestD && ok(k)) {
            best = k;
            bestD = d;
          }
        }
      }
    }
    if (best < 0 && y !== undefined) return this.nearest(x, z);
    return best;
  }

  /** Czy można przejść w linii prostej (z zachowaniem minimalnego odstępu od ścian). */
  lineWalkable(ax: number, az: number, bx: number, bz: number, minClear = 1): boolean {
    const dist = Math.hypot(bx - ax, bz - az);
    const steps = Math.ceil(dist / (NAV_CELL * 0.4));
    let prev = -1;
    for (let s = 0; s <= steps; s++) {
      const t = steps === 0 ? 0 : s / steps;
      const i = this.index(ax + (bx - ax) * t, az + (bz - az) * t);
      if (i === prev) continue;
      // Stoi przyklejony do ściany, czyli na polu, które siatka uważa za zajęte: liczy się dopiero to, dokąd z niego zejdzie.
      if (prev < 0 && i >= 0 && !this.walkable[i] && t * dist < NAV_CELL) continue;
      if (i < 0 || !this.walkable[i] || this.clearance[i] < minClear) return false;
      if (prev >= 0 && Math.abs(this.height[i] - this.height[prev]) > STEP_HEIGHT * 1.6) return false;
      prev = i;
    }
    return true;
  }

  /**
   * Najbliższe pole spełniające `safe`, licząc drogą, a nie w linii prostej. W `out` zapisuje najdalsze miejsce tej drogi,
   * do którego można iść na wprost. Zwraca false, gdy w promieniu kilku metrów takiego pola nie ma.
   */
  wayOut(from: Vector3, safe: (x: number, y: number, z: number) => boolean, out: Vector3): boolean {
    const start = this.nearest(from.x, from.z, from.y);
    if (start < 0) return false;
    const { w } = this;
    const prev = new Map<number, number>([[start, -1]]);
    for (const i of prev.keys()) {
      if (prev.size > 700) return false;
      this.centerOf(i, out);
      if (safe(out.x, out.y, out.z)) {
        for (let k = i; k >= 0; k = prev.get(k)!) {
          this.centerOf(k, out);
          if (this.lineWalkable(from.x, from.z, out.x, out.z, 0)) break;
        }
        return true;
      }
      for (const k of [i - 1, i + 1, i - w, i + w])
        if (this.walkable[k] === 1 && !prev.has(k) && Math.abs(this.height[k] - this.height[i]) <= STEP_HEIGHT * 1.2) prev.set(k, i);
    }
    return false;
  }

  /**
   * A* z kosztem bliskości ścian. `jitter` (0..1) lekko zaburza koszty per bot,
   * żeby drużyna nie szła gęsiego po jednej linii.
   */
  findPath(from: Vector3, to: Vector3, seed = 0, danger: Float32Array | null = null): Vector3[] | null {
    const start = this.nearest(from.x, from.z, from.y);
    const goal = this.nearest(to.x, to.z, to.y);
    if (start < 0 || goal < 0) return null;
    const run = ++this.run;
    const { g, f, parent, mark, closed, heap, w } = this;
    heap.length = 0;
    const gx = goal % w;
    const gz = (goal - gx) / w;
    const heur = (i: number): number => {
      const x = i % w;
      const dx = Math.abs(x - gx);
      const dz = Math.abs((i - x) / w - gz);
      return Math.max(dx, dz) + (SQRT2 - 1) * Math.min(dx, dz);
    };
    g[start] = 0;
    f[start] = heur(start);
    parent[start] = -1;
    mark[start] = run;
    this.heapPush(start);
    let found = false;
    while (heap.length) {
      const i = this.heapPop();
      if (closed[i] === run) continue;
      closed[i] = run;
      if (i === goal) {
        found = true;
        break;
      }
      const x = i % w;
      const z = (i - x) / w;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          const nx = x + dx;
          const nz = z + dz;
          if (nx < 0 || nz < 0 || nx >= w || nz >= this.h) continue;
          const j = nz * w + nx;
          if (!this.walkable[j] || closed[j] === run) continue;
          if (Math.abs(this.height[j] - this.height[i]) > STEP_HEIGHT * (dx && dz ? 1.5 : 1.05)) continue;
          if (dx && dz && (!this.walkable[z * w + nx] || !this.walkable[nz * w + x])) continue;
          const c = this.clearance[j];
          let cost = dx && dz ? SQRT2 : 1;
          cost *= c <= 1 ? 1.9 : c === 2 ? 1.25 : 1;
          if (seed) cost *= 1 + 0.35 * noise(nx >> 2, nz >> 2, seed);
          if (danger) cost += danger[j];
          const ng = g[i] + cost;
          if (mark[j] === run && ng >= g[j]) continue;
          mark[j] = run;
          g[j] = ng;
          f[j] = ng + heur(j);
          parent[j] = i;
          this.heapPush(j);
        }
      }
    }
    if (!found) return null;
    const cells: number[] = [];
    for (let i = goal; i >= 0; i = parent[i]) cells.push(i);
    cells.reverse();
    return this.smooth(cells, to);
  }

  private smooth(cells: number[], to: Vector3): Vector3[] {
    const pts = cells.map((i) => this.centerOf(i, new Vector3()));
    const last = pts[pts.length - 1];
    const gi = this.index(to.x, to.z);
    if (gi >= 0 && this.walkable[gi]) last.set(to.x, last.y, to.z);
    if (pts.length <= 2) return pts;
    const out: Vector3[] = [pts[0]];
    let anchor = 0;
    while (anchor < pts.length - 1) {
      let next = anchor + 1;
      const limit = Math.min(pts.length - 1, anchor + 40);
      for (let k = limit; k > anchor + 1; k -= k > anchor + 12 ? 4 : 1) {
        if (this.lineWalkable(pts[anchor].x, pts[anchor].z, pts[k].x, pts[k].z, 2)) {
          next = k;
          break;
        }
      }
      out.push(pts[next]);
      anchor = next;
    }
    return out;
  }

  private heapPush(i: number): void {
    const { heap, f } = this;
    heap.push(i);
    let c = heap.length - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (f[heap[p]] <= f[heap[c]]) break;
      const t = heap[p];
      heap[p] = heap[c];
      heap[c] = t;
      c = p;
    }
  }

  private heapPop(): number {
    const { heap, f } = this;
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      let p = 0;
      for (;;) {
        const l = p * 2 + 1;
        if (l >= heap.length) break;
        const r = l + 1;
        const c = r < heap.length && f[heap[r]] < f[heap[l]] ? r : l;
        if (f[heap[p]] <= f[heap[c]]) break;
        const t = heap[p];
        heap[p] = heap[c];
        heap[c] = t;
        p = c;
      }
    }
    return top;
  }
}

function noise(x: number, z: number, seed: number): number {
  let h = (x * 374761393 + z * 668265263 + seed * 974711) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
