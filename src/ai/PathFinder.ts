/**
 * Kolejka tras botów. Pełne A* przez całą mapę trwa kilka milisekund, więc liczy się je po kawałku:
 * naraz jedną trasę i najwyżej `BUDGET` pól na tick. Do czasu wyniku bot idzie po starej drodze.
 */
import { Vector3 } from 'three';
import { NAV_CELL, type NavGrid } from '../map/NavGrid';
import { STEP_HEIGHT } from '../physics/PlayerMovement';

/** Tyle pól siatki rozwija jeden tick. */
const BUDGET = 700;
/** Lekko zachłanna heurystyka: dużo mniej pól, a trasa najwyżej o kilka procent dłuższa. */
const GREED = 1.2;
const DX = [1, -1, 0, 0, 1, 1, -1, -1];
const DZ = [0, 0, 1, -1, 1, -1, 1, -1];

interface Request {
  id: number;
  from: Vector3;
  to: Vector3;
  seed: number;
  danger: Float32Array | null;
  done: (path: Vector3[] | null) => void;
}

export class PathFinder {
  private readonly queue: Request[] = [];
  private cur: Request | null = null;
  private goal = -1;
  private run = 0;
  private readonly g: Float32Array;
  private readonly f: Float32Array;
  private readonly parent: Int32Array;
  private readonly mark: Uint32Array;
  private readonly closed: Uint32Array;
  private readonly heap: number[] = [];

  constructor(private readonly nav: NavGrid) {
    const n = nav.walkable.length;
    this.g = new Float32Array(n);
    this.f = new Float32Array(n);
    this.parent = new Int32Array(n);
    this.mark = new Uint32Array(n);
    this.closed = new Uint32Array(n);
  }

  /** Zamawia trasę; nowe zamówienie tego samego bota zastępuje poprzednie. */
  request(id: number, from: Vector3, to: Vector3, seed: number, danger: Float32Array | null, done: Request['done']): void {
    if (this.cur?.id === id) this.cur = null;
    const old = this.queue.find((r) => r.id === id);
    if (old) {
      old.from.copy(from);
      old.to.copy(to);
      old.done = done;
      return;
    }
    this.queue.push({ id, from: from.clone(), to: to.clone(), seed, danger, done });
  }

  cancel(id: number): void {
    if (this.cur?.id === id) this.cur = null;
    const i = this.queue.findIndex((r) => r.id === id);
    if (i >= 0) this.queue.splice(i, 1);
  }

  clear(): void {
    this.cur = null;
    this.queue.length = 0;
  }

  /** Porcja pracy na jeden tick. */
  step(budget = BUDGET): void {
    if (!this.cur) {
      const next = this.queue.shift();
      if (!next) return;
      this.cur = next;
      if (!this.begin(next)) return this.finish(null);
    }
    const { nav, g, f, parent, mark, closed, heap, run, goal } = this;
    const { w, h, walkable, height, clearance } = nav;
    const { seed, danger } = this.cur;
    const gx = goal % w;
    const gz = (goal - gx) / w;
    for (let n = 0; n < budget; ) {
      if (!heap.length) return this.finish(null);
      const i = this.pop();
      if (closed[i] === run) continue;
      closed[i] = run;
      n++;
      if (i === goal) return this.finish(this.trace());
      const x = i % w;
      const z = (i - x) / w;
      for (let k = 0; k < 8; k++) {
        const nx = x + DX[k];
        const nz = z + DZ[k];
        if (nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
        const j = nz * w + nx;
        if (!walkable[j] || closed[j] === run) continue;
        const diag = k > 3;
        if (Math.abs(height[j] - height[i]) > STEP_HEIGHT * (diag ? 1.5 : 1.05)) continue;
        if (diag && (!walkable[z * w + nx] || !walkable[nz * w + x])) continue;
        const c = clearance[j];
        // Bliskość ściany kosztuje, a szum odróżnia trasy kolegów, żeby nie szli gęsiego.
        let cost = (diag ? Math.SQRT2 : 1) * (c <= 1 ? 1.9 : c === 2 ? 1.25 : 1) * (1 + 0.35 * noise(nx >> 2, nz >> 2, seed));
        if (danger) cost += danger[j];
        const ng = g[i] + cost;
        if (mark[j] === run && ng >= g[j]) continue;
        mark[j] = run;
        g[j] = ng;
        const ax = Math.abs(nx - gx);
        const az = Math.abs(nz - gz);
        f[j] = ng + GREED * (Math.max(ax, az) + (Math.SQRT2 - 1) * Math.min(ax, az));
        parent[j] = i;
        this.push(j);
      }
    }
  }

  private begin(r: Request): boolean {
    const start = this.nav.nearest(r.from.x, r.from.z, r.from.y);
    this.goal = this.nav.nearest(r.to.x, r.to.z, r.to.y);
    if (start < 0 || this.goal < 0) return false;
    const run = ++this.run;
    this.heap.length = 0;
    this.g[start] = 0;
    this.f[start] = 0;
    this.parent[start] = -1;
    this.mark[start] = run;
    this.push(start);
    return true;
  }

  private finish(path: Vector3[] | null): void {
    const r = this.cur!;
    this.cur = null;
    r.done(path);
  }

  /** Odtwarza trasę i prostuje ją tam, gdzie da się przejść na skos. */
  private trace(): Vector3[] {
    const { nav, parent } = this;
    const pts: Vector3[] = [];
    for (let i = this.goal; i >= 0; i = parent[i]) pts.push(nav.centerOf(i, new Vector3()));
    pts.reverse();
    const last = pts[pts.length - 1];
    const { to } = this.cur!;
    const gi = nav.index(to.x, to.z);
    if (gi >= 0 && nav.walkable[gi] && Math.abs(nav.height[gi] - to.y) < 1.2) last.set(to.x, last.y, to.z);
    if (pts.length <= 2) return pts;
    const out = [pts[0]];
    const reach = Math.round(20 / NAV_CELL);
    for (let a = 0; a < pts.length - 1; ) {
      let next = a + 1;
      for (let k = Math.min(pts.length - 1, a + reach); k > a + 1; k -= k > a + 12 ? 4 : 1) {
        if (nav.lineWalkable(pts[a].x, pts[a].z, pts[k].x, pts[k].z, 2)) {
          next = k;
          break;
        }
      }
      out.push(pts[next]);
      a = next;
    }
    return out;
  }

  private push(i: number): void {
    const { heap, f } = this;
    let c = heap.length;
    heap.push(i);
    const v = f[i];
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (f[heap[p]] <= v) break;
      heap[c] = heap[p];
      c = p;
    }
    heap[c] = i;
  }

  private pop(): number {
    const { heap, f } = this;
    const top = heap[0];
    const last = heap.pop()!;
    const n = heap.length;
    if (!n) return top;
    const v = f[last];
    let p = 0;
    for (;;) {
      let c = p * 2 + 1;
      if (c >= n) break;
      if (c + 1 < n && f[heap[c + 1]] < f[heap[c]]) c++;
      if (v <= f[heap[c]]) break;
      heap[p] = heap[c];
      p = c;
    }
    heap[p] = last;
    return top;
  }
}

function noise(x: number, z: number, seed: number): number {
  let h = (x * 374761393 + z * 668265263 + seed * 974711) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
