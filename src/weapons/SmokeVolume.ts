/**
 * Dym jako objętość z wokseli. Rozlewa się od miejsca upadku metodą „fast marching” (równe fronty jak w powietrzu,
 * ale z obchodzeniem ścian), zawsze zajmuje tyle samo metrów sześciennych i dzięki temu wypełnia korytarze.
 * Kule wiercą w nim krótkie tunele, wybuch HE wydmuchuje dziurę, która potem zarasta.
 */
import { Vector3 } from 'three';
import { clamp } from '../engine/math';
import { SOLID_SIGHT, type CollisionWorld } from '../physics/CollisionWorld';

export const SMOKE_CELL = 0.5;
export const SMOKE_NX = 36;
export const SMOKE_NY = 14;
export const SMOKE_NZ = 36;
export const SMOKE_TIME = 18;
/** Objętość: kula o promieniu 3,6 m przycięta przez podłogę. */
export const SMOKE_CELLS = 1300;
const COUNT = SMOKE_NX * SMOKE_NY * SMOKE_NZ;
const GROW = 1;
const FADE = 3;
/** Ile razy wolniej niż na boki dym rozchodzi się w górę. */
const RISE = 1;
/** Grubość miękkiego brzegu w komórkach. */
const EDGE = 1.9;
const REFRESH = 1 / 20;
/** Dziura po HE zaczyna zarastać po pół sekundy, a po pięciu nie ma po niej śladu. */
const REFILL = 2.5;
const REFILL_FROM = 0.5;
const REFILL_SPREAD = 2;

/**
 * Kto stoi w samym środku chmury, widzi na parę kroków wokół siebie; krok dalej otacza go już pełna szarość.
 * Od tylu metrów od środka prześwit zaczyna się otwierać, na tylu jest pełny i taki ma promień.
 */
const CORE_FROM = 1.5;
const CORE_FULL = 0.8;
export const POCKET = 2.1;

export const HOLE_TIME = 0.6;
export const HOLE_RADIUS = 0.24;

/** Tunel po kuli; znika sam po `HOLE_TIME`. */
export interface SmokeHole {
  from: Vector3;
  dir: Vector3;
  len: number;
  at: number;
}

export function holeRadius(h: SmokeHole, now: number): number {
  const t = (now - h.at) / HOLE_TIME;
  return t >= 1 || t < 0 ? 0 : HOLE_RADIUS * Math.sqrt(1 - t);
}

const DIRS = [1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1];
const a = new Vector3();
const b = new Vector3();
const axis: [number, number][] = [[0, 0], [0, 0], [0, 0]];

function hash(x: number, y: number, z: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ Math.imul(seed, 974711);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Gładki szum: kłęby wystają nieregularnie zamiast tworzyć idealną kulę. */
function billow(x: number, y: number, z: number, seed: number): number {
  const s = 1 / 3.2;
  const fx = x * s, fy = y * s, fz = z * s;
  const ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
  const tx = fx - ix, ty = fy - iy, tz = fz - iz;
  let v = 0;
  for (let k = 0; k < 8; k++) {
    const ox = k & 1, oy = (k >> 1) & 1, oz = k >> 2;
    v += hash(ix + ox, iy + oy, iz + oz, seed) * (ox ? tx : 1 - tx) * (oy ? ty : 1 - ty) * (oz ? tz : 1 - tz);
  }
  return v;
}

export class SmokeVolume {
  readonly end: number;
  /** Róg siatki o najmniejszych współrzędnych. */
  readonly origin = new Vector3();
  /** Bieżąca gęstość 0..1 w komórkach; indeks x + NX·(y + NY·z). */
  readonly density = new Float32Array(COUNT);
  /** Zajęte komórki w kolejności zalewania. */
  readonly filled = new Int32Array(SMOKE_CELLS);
  count = 0;
  /** Rośnie przy każdej zmianie gęstości — sygnał dla grafiki. */
  version = 0;
  /** Zakres zajętych komórek (włącznie). */
  readonly lo = [SMOKE_NX, SMOKE_NY, SMOKE_NZ];
  readonly hi = [-1, -1, -1];

  private readonly cost = new Float32Array(COUNT).fill(Infinity);
  private readonly state = new Uint8Array(COUNT);
  private readonly blast = new Float32Array(COUNT);
  private readonly blastAt = new Float32Array(COUNT);
  private readonly heap: number[] = [];
  private readonly keys: number[] = [];
  private front = 0;
  private nextRefresh = 0;
  private changeUntil: number;

  constructor(
    readonly id: number,
    readonly pos: Vector3,
    readonly start: number,
    world: CollisionWorld,
  ) {
    this.end = start + SMOKE_TIME;
    this.changeUntil = start + GROW + 0.2;
    const snap = (v: number): number => Math.floor(v / SMOKE_CELL) * SMOKE_CELL;
    // Źródło unosi się nad ziemię, o ile pozwala na to sufit.
    a.set(pos.x, pos.y + 0.1, pos.z);
    let rise = 1.1;
    while (rise > 0.2 && !world.clear(a, b.set(pos.x, pos.y + rise, pos.z), SOLID_SIGHT)) rise -= 0.3;
    this.origin.set(snap(pos.x) - (SMOKE_NX / 2) * SMOKE_CELL, snap(pos.y) - 3 * SMOKE_CELL, snap(pos.z) - (SMOKE_NZ / 2) * SMOKE_CELL);
    const seed = this.findSeed(world, b.set(pos.x, pos.y + Math.max(0.2, rise), pos.z));
    this.cost[seed] = 0;
    this.push(seed, 0);
    // Dokładne odległości wokół źródła — inaczej front startuje jako ośmiościan i dym ma szpic.
    const src = this.centerOf(seed, new Vector3());
    for (let n = 0; n < 125; n++) {
      const dx = (n % 5) - 2, dy = (Math.floor(n / 5) % 5) - 2, dz = Math.floor(n / 25) - 2;
      const l = Math.hypot(dx, dy, dz);
      if (!l || l > 2.3) continue;
      const i = this.indexAt(src.x + dx * SMOKE_CELL, src.y + dy * SMOKE_CELL, src.z + dz * SMOKE_CELL);
      if (i < 0 || !world.clear(src, this.centerOf(i, a), SOLID_SIGHT)) continue;
      this.cost[i] = l;
      this.push(i, l);
    }
    this.update(start, world);
  }

  /** Najbliższa komórka, której środek jest w wolnej przestrzeni — granat mógł paść tuż przy ścianie. */
  private findSeed(world: CollisionWorld, from: Vector3): number {
    const src = from.clone();
    let best = this.indexAt(src.x, src.y, src.z);
    let bestD = Infinity;
    for (let n = 0; n < 27; n++) {
      const i = this.indexAt(src.x + ((n % 3) - 1) * SMOKE_CELL, src.y + ((Math.floor(n / 3) % 3) - 1) * SMOKE_CELL, src.z + (Math.floor(n / 9) - 1) * SMOKE_CELL);
      const d = this.centerOf(i, a).distanceToSquared(src);
      if (d < bestD && world.clear(src, a, SOLID_SIGHT)) {
        bestD = d;
        best = i;
      }
    }
    return best;
  }

  indexAt(x: number, y: number, z: number): number {
    const i = Math.floor((x - this.origin.x) / SMOKE_CELL);
    const j = Math.floor((y - this.origin.y) / SMOKE_CELL);
    const k = Math.floor((z - this.origin.z) / SMOKE_CELL);
    if (i < 0 || j < 0 || k < 0 || i >= SMOKE_NX || j >= SMOKE_NY || k >= SMOKE_NZ) return -1;
    return i + SMOKE_NX * (j + SMOKE_NY * k);
  }

  centerOf(i: number, out: Vector3): Vector3 {
    const x = i % SMOKE_NX;
    const r = (i - x) / SMOKE_NX;
    const y = r % SMOKE_NY;
    const z = (r - y) / SMOKE_NY;
    return out.set(this.origin.x + (x + 0.5) * SMOKE_CELL, this.origin.y + (y + 0.5) * SMOKE_CELL, this.origin.z + (z + 0.5) * SMOKE_CELL);
  }

  update(now: number, world: CollisionWorld): void {
    if (this.count < SMOKE_CELLS && this.heap.length) {
      const t = clamp((now - this.start + 0.03) / GROW, 0, 1);
      // Promień rośnie szybko i hamuje; objętość to jego sześcian.
      const target = Math.ceil(SMOKE_CELLS * Math.pow(1 - (1 - t) * (1 - t), 2.4));
      while (this.count < target && this.heap.length) this.expand(world);
    }
    if (now > this.end - FADE - 0.1) this.changeUntil = this.end;
    if (now >= this.nextRefresh && now <= this.changeUntil + REFRESH * 2) {
      this.nextRefresh = now + REFRESH;
      this.refresh(now);
    }
  }

  private expand(world: CollisionWorld): void {
    const i = this.pop();
    if (this.state[i]) return;
    this.state[i] = 1;
    this.filled[this.count++] = i;
    this.front = Math.max(this.front, this.cost[i]);
    const x = i % SMOKE_NX;
    const r = (i - x) / SMOKE_NX;
    const y = r % SMOKE_NY;
    const z = (r - y) / SMOKE_NY;
    this.lo[0] = Math.min(this.lo[0], x); this.lo[1] = Math.min(this.lo[1], y); this.lo[2] = Math.min(this.lo[2], z);
    this.hi[0] = Math.max(this.hi[0], x); this.hi[1] = Math.max(this.hi[1], y); this.hi[2] = Math.max(this.hi[2], z);
    this.centerOf(i, a);
    for (let d = 0; d < 18; d += 3) {
      const nx = x + DIRS[d], ny = y + DIRS[d + 1], nz = z + DIRS[d + 2];
      if (nx < 0 || ny < 0 || nz < 0 || nx >= SMOKE_NX || ny >= SMOKE_NY || nz >= SMOKE_NZ) continue;
      const j = nx + SMOKE_NX * (ny + SMOKE_NY * nz);
      if (this.state[j]) continue;
      b.set(a.x + DIRS[d] * SMOKE_CELL, a.y + DIRS[d + 1] * SMOKE_CELL, a.z + DIRS[d + 2] * SMOKE_CELL);
      if (!world.clear(a, b, SOLID_SIGHT)) continue;
      const t = this.solve(j, nx, ny, nz);
      if (t < this.cost[j]) {
        this.cost[j] = t;
        this.push(j, t);
      }
    }
  }

  /** Czas dotarcia frontu do komórki z już zalanych sąsiadów (równanie eikonału, schemat pod wiatr). */
  private solve(j: number, x: number, y: number, z: number): number {
    const near = (ok1: boolean, i1: number, ok2: boolean, i2: number): number =>
      Math.min(ok1 && this.state[i1] ? this.cost[i1] : Infinity, ok2 && this.state[i2] ? this.cost[i2] : Infinity);
    axis[0][0] = near(x > 0, j - 1, x < SMOKE_NX - 1, j + 1);
    axis[0][1] = 1;
    axis[1][0] = near(y > 0, j - SMOKE_NX, y < SMOKE_NY - 1, j + SMOKE_NX);
    axis[1][1] = 1 / (RISE * RISE);
    axis[2][0] = near(z > 0, j - SMOKE_NX * SMOKE_NY, z < SMOKE_NZ - 1, j + SMOKE_NX * SMOKE_NY);
    axis[2][1] = 1;
    if (axis[0][0] > axis[1][0]) swap(0, 1);
    if (axis[1][0] > axis[2][0]) swap(1, 2);
    if (axis[0][0] > axis[1][0]) swap(0, 1);
    const f = 0.78 + 0.5 * billow(x, y, z, this.id);
    let sw = 0, st = 0, stt = 0;
    let t = Infinity;
    for (let k = 0; k < 3; k++) {
      const [v, w] = axis[k];
      if (v >= t) break;
      sw += w; st += w * v; stt += w * v * v;
      const disc = st * st - sw * (stt - f * f);
      if (disc < 0) break;
      t = (st + Math.sqrt(disc)) / sw;
    }
    return t;
  }

  private refresh(now: number): void {
    const k = clamp((this.end - now) / FADE, 0, 1);
    // Pod koniec dym rzednie i kurczy się od brzegów.
    const front = this.front * (0.6 + 0.4 * k) + 0.35;
    const thin = Math.pow(k, 0.8);
    for (let n = 0; n < this.count; n++) {
      const i = this.filled[n];
      let d = clamp((front - this.cost[i]) / EDGE, 0, 1) * thin;
      if (this.blast[i] > 0) {
        const back = clamp((now - this.blastAt[i]) / REFILL, 0, 1);
        d *= 1 - this.blast[i] * (1 - back * back * (3 - 2 * back));
        if (back >= 1) this.blast[i] = 0;
      }
      this.density[i] = d;
    }
    this.version++;
  }

  /** Podmuch: wymiata dym w promieniu `r`, za ścianą nie działa. Dziura zarasta od brzegów. */
  blow(world: CollisionWorld, at: Vector3, r: number, now: number): void {
    let hit = false;
    a.copy(at);
    a.y += 0.25;
    for (let n = 0; n < this.count; n++) {
      const i = this.filled[n];
      this.centerOf(i, b);
      const d = b.distanceTo(a);
      if (d > r || (d > 0.8 && !world.clear(a, b, SOLID_SIGHT))) continue;
      const amp = clamp((r - d) / (r * 0.22), 0, 1);
      if (amp < this.blast[i] * 0.5) continue;
      this.blast[i] = amp;
      this.blastAt[i] = now + REFILL_FROM + REFILL_SPREAD * (1 - d / r);
      hit = true;
    }
    if (!hit) return;
    this.changeUntil = Math.max(this.changeUntil, now + REFILL_FROM + REFILL_SPREAD + REFILL);
    this.nextRefresh = 0;
  }

  /** Promień prześwitu wokół oka `p`: 0 poza środkiem chmury, `POCKET` w samym środku. */
  pocket(p: Vector3): number {
    const d = Math.hypot(p.x - this.pos.x, p.z - this.pos.z);
    if (d >= CORE_FROM || p.y < this.pos.y - 0.2 || p.y > this.pos.y + 2.4) return 0;
    // Za ścianą, po drugiej stronie której padł granat, środka nie ma.
    const i = this.indexAt(p.x, p.y, p.z);
    if (i < 0 || !this.state[i] || this.cost[i] > (CORE_FROM / SMOKE_CELL) * 2) return 0;
    const k = clamp((CORE_FROM - d) / (CORE_FROM - CORE_FULL), 0, 1);
    return POCKET * k * k * (3 - 2 * k);
  }

  /** Metry gęstego dymu na odcinku (p + u·s dla s w skip..len); przerywa po przekroczeniu `limit`. */
  thickness(p: Vector3, u: Vector3, len: number, limit: number, holes: readonly SmokeHole[], now: number, skip = 0): number {
    if (!this.count) return 0;
    let t0 = skip;
    let t1 = len;
    for (let k = 0; k < 3; k++) {
      const o = k === 0 ? p.x : k === 1 ? p.y : p.z;
      const d = k === 0 ? u.x : k === 1 ? u.y : u.z;
      const org = k === 0 ? this.origin.x : k === 1 ? this.origin.y : this.origin.z;
      const min = org + this.lo[k] * SMOKE_CELL;
      const max = org + (this.hi[k] + 1) * SMOKE_CELL;
      if (Math.abs(d) < 1e-7) {
        if (o < min || o > max) return 0;
        continue;
      }
      const n = (min - o) / d;
      const f = (max - o) / d;
      t0 = Math.max(t0, Math.min(n, f));
      t1 = Math.min(t1, Math.max(n, f));
    }
    if (t0 >= t1) return 0;
    const q = 1 / SMOKE_CELL;
    const sx = (p.x + u.x * (t0 + 1e-5) - this.origin.x) * q;
    const sy = (p.y + u.y * (t0 + 1e-5) - this.origin.y) * q;
    const sz = (p.z + u.z * (t0 + 1e-5) - this.origin.z) * q;
    let x = clamp(Math.floor(sx), 0, SMOKE_NX - 1);
    let y = clamp(Math.floor(sy), 0, SMOKE_NY - 1);
    let z = clamp(Math.floor(sz), 0, SMOKE_NZ - 1);
    const stepX = u.x > 0 ? 1 : -1, stepY = u.y > 0 ? 1 : -1, stepZ = u.z > 0 ? 1 : -1;
    const dX = u.x ? SMOKE_CELL / Math.abs(u.x) : Infinity;
    const dY = u.y ? SMOKE_CELL / Math.abs(u.y) : Infinity;
    const dZ = u.z ? SMOKE_CELL / Math.abs(u.z) : Infinity;
    let nX = u.x ? t0 + (u.x > 0 ? x + 1 - sx : sx - x) * dX : Infinity;
    let nY = u.y ? t0 + (u.y > 0 ? y + 1 - sy : sy - y) * dY : Infinity;
    let nZ = u.z ? t0 + (u.z > 0 ? z + 1 - sz : sz - z) * dZ : Infinity;
    let t = t0;
    let sum = 0;
    while (t < t1) {
      const next = Math.min(nX, nY, nZ, t1);
      const d = this.density[x + SMOKE_NX * (y + SMOKE_NY * z)];
      if (d > 0 && !(holes.length && inHole(holes, now, p, u, (t + next) * 0.5))) {
        sum += d * (next - t);
        if (sum > limit) return sum;
      }
      t = next;
      if (nX <= nY && nX <= nZ) {
        x += stepX;
        nX += dX;
        if (x < 0 || x >= SMOKE_NX) break;
      } else if (nY <= nZ) {
        y += stepY;
        nY += dY;
        if (y < 0 || y >= SMOKE_NY) break;
      } else {
        z += stepZ;
        nZ += dZ;
        if (z < 0 || z >= SMOKE_NZ) break;
      }
    }
    return sum;
  }

  /** Gęstość w punkcie z interpolacją trójliniową. */
  sample(p: Vector3): number {
    const fx = (p.x - this.origin.x) / SMOKE_CELL - 0.5;
    const fy = (p.y - this.origin.y) / SMOKE_CELL - 0.5;
    const fz = (p.z - this.origin.z) / SMOKE_CELL - 0.5;
    const x = Math.floor(fx), y = Math.floor(fy), z = Math.floor(fz);
    if (x < 0 || y < 0 || z < 0 || x >= SMOKE_NX - 1 || y >= SMOKE_NY - 1 || z >= SMOKE_NZ - 1) return 0;
    const tx = fx - x, ty = fy - y, tz = fz - z;
    let v = 0;
    for (let k = 0; k < 8; k++) {
      const ox = k & 1, oy = (k >> 1) & 1, oz = k >> 2;
      const d = this.density[x + ox + SMOKE_NX * (y + oy + SMOKE_NY * (z + oz))];
      if (d) v += d * (ox ? tx : 1 - tx) * (oy ? ty : 1 - ty) * (oz ? tz : 1 - tz);
    }
    return v;
  }

  // --- kopiec ---------------------------------------------------------------

  private push(i: number, key: number): void {
    const { heap, keys } = this;
    let c = heap.length;
    heap.push(i);
    keys.push(key);
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (keys[p] <= key) break;
      heap[c] = heap[p];
      keys[c] = keys[p];
      c = p;
    }
    heap[c] = i;
    keys[c] = key;
  }

  private pop(): number {
    const { heap, keys } = this;
    const top = heap[0];
    const i = heap.pop()!;
    const key = keys.pop()!;
    const n = heap.length;
    if (n) {
      let p = 0;
      for (;;) {
        let c = p * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && keys[c + 1] < keys[c]) c++;
        if (keys[c] >= key) break;
        heap[p] = heap[c];
        keys[p] = keys[c];
        p = c;
      }
      heap[p] = i;
      keys[p] = key;
    }
    return top;
  }
}

function swap(i: number, j: number): void {
  const t = axis[i];
  axis[i] = axis[j];
  axis[j] = t;
}

function inHole(holes: readonly SmokeHole[], now: number, p: Vector3, u: Vector3, t: number): boolean {
  for (const h of holes) {
    const r = holeRadius(h, now);
    if (r <= 0) continue;
    const x = p.x + u.x * t - h.from.x, y = p.y + u.y * t - h.from.y, z = p.z + u.z * t - h.from.z;
    const s = x * h.dir.x + y * h.dir.y + z * h.dir.z;
    if (s < 0 || s > h.len) continue;
    if (x * x + y * y + z * z - s * s < r * r) return true;
  }
  return false;
}
