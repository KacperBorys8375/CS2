/**
 * Świat kolizji oparty na wypukłych bryłach (brushach) — tak jak w Quake/GoldSrc/Source.
 * Każdy brush to zbiór płaszczyzn. Trace AABB rozszerza płaszczyzny o połowę wymiarów hulla,
 * dzięki czemu skrzynie, obrócone skrzynie i rampy obsługuje ten sam, dokładny algorytm.
 */
import { Vector3 } from 'three';

export type SurfaceMat = 'sand' | 'concrete' | 'brick' | 'plaster' | 'wood' | 'metal' | 'tile' | 'cloth';

/** Maski zawartości brusha. */
export const SOLID_PLAYER = 1;
export const SOLID_BULLET = 2;
export const SOLID_SIGHT = 4;
export const SOLID_ALL = SOLID_PLAYER | SOLID_BULLET | SOLID_SIGHT;

export interface Brush {
  /** nx, ny, nz, d — kolejno dla każdej płaszczyzny. */
  planes: Float64Array;
  planeCount: number;
  min: Vector3;
  max: Vector3;
  mat: SurfaceMat;
  mask: number;
  /** Mnożnik obrażeń po przestrzeleniu na metr materiału (0 = nieprzestrzeliwalny). */
  penetration: number;
  stamp: number;
}

export interface TraceResult {
  fraction: number;
  startSolid: boolean;
  allSolid: boolean;
  normal: Vector3;
  end: Vector3;
  brush: Brush | null;
}

export function createTrace(): TraceResult {
  return { fraction: 1, startSolid: false, allSolid: false, normal: new Vector3(), end: new Vector3(), brush: null };
}

/** Odstęp od powierzchni, na którym zatrzymuje się trace (metry). */
const EPS = 0.002;
const CELL = 4;

export interface BrushOptions {
  mat?: SurfaceMat;
  mask?: number;
  penetration?: number;
}

export type RampDir = '+x' | '-x' | '+z' | '-z';

export class CollisionWorld {
  readonly brushes: Brush[] = [];
  private cells: Brush[][] = [];
  private gx = 0;
  private gz = 0;
  private nx = 0;
  private nz = 0;
  private stamp = 1;

  /** Przejmuje zawartość innego świata. Obraz i dźwięk trzymają jedno stałe odwołanie, a mapy się zmieniają. */
  become(o: CollisionWorld): void {
    (this as { brushes: Brush[] }).brushes = o.brushes;
    this.cells = o.cells;
    this.gx = o.gx;
    this.gz = o.gz;
    this.nx = o.nx;
    this.nz = o.nz;
  }

  // --- budowanie ---------------------------------------------------------

  addBox(min: Vector3, max: Vector3, opt: BrushOptions = {}): Brush {
    return this.push(axialPlanes(min, max), min, max, opt);
  }

  /** Skrzynia obrócona wokół osi Y. */
  addRotatedBox(center: Vector3, half: Vector3, yaw: number, opt: BrushOptions = {}): Brush {
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const ex = Math.abs(c) * half.x + Math.abs(s) * half.z;
    const ez = Math.abs(s) * half.x + Math.abs(c) * half.z;
    const min = new Vector3(center.x - ex, center.y - half.y, center.z - ez);
    const max = new Vector3(center.x + ex, center.y + half.y, center.z + ez);
    const planes = axialPlanes(min, max);
    const dirs = [
      [c, -s, half.x],
      [-c, s, half.x],
      [s, c, half.z],
      [-s, -c, half.z],
    ] as const;
    for (const [nx, nz, h] of dirs) planes.push(nx, 0, nz, nx * center.x + nz * center.z + h);
    return this.push(planes, min, max, opt);
  }

  /** Klin: góra rośnie od min.y do max.y w kierunku `dir`. */
  addRamp(min: Vector3, max: Vector3, dir: RampDir, opt: BrushOptions = {}): Brush {
    const planes = axialPlanes(min, max);
    const rise = max.y - min.y;
    const alongX = dir === '+x' || dir === '-x';
    const run = alongX ? max.x - min.x : max.z - min.z;
    const len = Math.hypot(rise, run);
    const sign = dir[0] === '+' ? 1 : -1;
    const n = new Vector3(alongX ? (-sign * rise) / len : 0, run / len, alongX ? 0 : (-sign * rise) / len);
    const low = new Vector3(
      alongX ? (sign > 0 ? min.x : max.x) : min.x,
      min.y,
      alongX ? min.z : sign > 0 ? min.z : max.z,
    );
    planes.push(n.x, n.y, n.z, n.dot(low));
    return this.push(planes, min, max, opt);
  }

  private push(planes: number[], min: Vector3, max: Vector3, opt: BrushOptions): Brush {
    const brush: Brush = {
      planes: Float64Array.from(planes),
      planeCount: planes.length / 4,
      min: min.clone(),
      max: max.clone(),
      mat: opt.mat ?? 'concrete',
      mask: opt.mask ?? SOLID_ALL,
      penetration: opt.penetration ?? 0,
      stamp: 0,
    };
    this.brushes.push(brush);
    return brush;
  }

  /** Buduje siatkę przyspieszającą; wołać po dodaniu wszystkich brushy. */
  finalize(): void {
    const min = new Vector3(Infinity, 0, Infinity);
    const max = new Vector3(-Infinity, 0, -Infinity);
    for (const b of this.brushes) {
      min.min(b.min);
      max.max(b.max);
    }
    this.gx = min.x - 1;
    this.gz = min.z - 1;
    this.nx = Math.ceil((max.x + 1 - this.gx) / CELL);
    this.nz = Math.ceil((max.z + 1 - this.gz) / CELL);
    this.cells = Array.from({ length: this.nx * this.nz }, () => []);
    for (const b of this.brushes) {
      const x0 = this.cx(b.min.x);
      const x1 = this.cx(b.max.x);
      const z0 = this.cz(b.min.z);
      const z1 = this.cz(b.max.z);
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) this.cells[z * this.nx + x].push(b);
    }
  }

  private cx(x: number): number {
    return Math.max(0, Math.min(this.nx - 1, Math.floor((x - this.gx) / CELL)));
  }
  private cz(z: number): number {
    return Math.max(0, Math.min(this.nz - 1, Math.floor((z - this.gz) / CELL)));
  }

  // --- zapytania ---------------------------------------------------------

  /** Przesuwa AABB o połówkowych wymiarach `ext` (środek w `start`) do `end`. */
  traceBox(start: Vector3, end: Vector3, ext: Vector3, mask: number, out: TraceResult): TraceResult {
    resetTrace(out);
    const stamp = ++this.stamp;
    const x0 = this.cx(Math.min(start.x, end.x) - ext.x - EPS);
    const x1 = this.cx(Math.max(start.x, end.x) + ext.x + EPS);
    const z0 = this.cz(Math.min(start.z, end.z) - ext.z - EPS);
    const z1 = this.cz(Math.max(start.z, end.z) + ext.z + EPS);
    const loY = Math.min(start.y, end.y) - ext.y - EPS;
    const hiY = Math.max(start.y, end.y) + ext.y + EPS;
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const cell = this.cells[z * this.nx + x];
        for (let i = 0; i < cell.length; i++) {
          const b = cell[i];
          if (b.stamp === stamp) continue;
          b.stamp = stamp;
          if ((b.mask & mask) === 0 || b.max.y < loY || b.min.y > hiY) continue;
          clipToBrush(b, start, end, ext, out);
        }
      }
    }
    out.end.lerpVectors(start, end, out.fraction);
    return out;
  }

  /** Promień (pocisk / linia wzroku) z przejściem DDA po siatce. */
  raycast(start: Vector3, end: Vector3, mask: number, out: TraceResult, ignore: Brush | null = null): TraceResult {
    resetTrace(out);
    const stamp = ++this.stamp;
    if (ignore) ignore.stamp = stamp;
    const dx = end.x - start.x;
    const dz = end.z - start.z;
    let x = this.cx(start.x);
    let z = this.cz(start.z);
    const stepX = dx > 0 ? 1 : -1;
    const stepZ = dz > 0 ? 1 : -1;
    const tDX = dx !== 0 ? CELL / Math.abs(dx) : Infinity;
    const tDZ = dz !== 0 ? CELL / Math.abs(dz) : Infinity;
    let tX = dx !== 0 ? (this.gx + (x + (dx > 0 ? 1 : 0)) * CELL - start.x) / dx : Infinity;
    let tZ = dz !== 0 ? (this.gz + (z + (dz > 0 ? 1 : 0)) * CELL - start.z) / dz : Infinity;
    for (;;) {
      const cell = this.cells[z * this.nx + x];
      for (let i = 0; i < cell.length; i++) {
        const b = cell[i];
        if (b.stamp === stamp) continue;
        b.stamp = stamp;
        if ((b.mask & mask) === 0) continue;
        clipToBrush(b, start, end, ZERO, out);
      }
      const tExit = Math.min(tX, tZ);
      if (out.fraction <= tExit || tExit > 1) break;
      if (tX < tZ) {
        x += stepX;
        tX += tDX;
        if (x < 0 || x >= this.nx) break;
      } else {
        z += stepZ;
        tZ += tDZ;
        if (z < 0 || z >= this.nz) break;
      }
    }
    out.end.lerpVectors(start, end, out.fraction);
    return out;
  }

  /** Czy odcinek jest wolny od przeszkód. */
  clear(a: Vector3, b: Vector3, mask = SOLID_SIGHT): boolean {
    const r = this.raycast(a, b, mask, scratch);
    return r.fraction >= 1 && !r.startSolid;
  }

  /** Bryła, w której środku leży punkt, albo `null`. */
  brushAt(p: Vector3, mask: number): Brush | null {
    for (const b of this.cells[this.cz(p.z) * this.nx + this.cx(p.x)]) {
      if ((b.mask & mask) === 0) continue;
      let inside = true;
      for (let i = 0; i < b.planeCount && inside; i++) {
        const o = i * 4;
        inside = b.planes[o] * p.x + b.planes[o + 1] * p.y + b.planes[o + 2] * p.z < b.planes[o + 3];
      }
      if (inside) return b;
    }
    return null;
  }

  /** Grubość brusha wzdłuż promienia wchodzącego w punkcie `p` (do przestrzeleń). */
  thickness(b: Brush, p: Vector3, dir: Vector3): number {
    let leave = Infinity;
    for (let i = 0; i < b.planeCount; i++) {
      const o = i * 4;
      const dn = b.planes[o] * dir.x + b.planes[o + 1] * dir.y + b.planes[o + 2] * dir.z;
      if (dn <= 1e-9) continue;
      const dist = b.planes[o + 3] - (b.planes[o] * p.x + b.planes[o + 1] * p.y + b.planes[o + 2] * p.z);
      leave = Math.min(leave, dist / dn);
    }
    return Number.isFinite(leave) ? Math.max(0, leave) : 0;
  }
}

const ZERO = new Vector3();
const scratch = createTrace();

function axialPlanes(min: Vector3, max: Vector3): number[] {
  return [
    1, 0, 0, max.x, -1, 0, 0, -min.x,
    0, 1, 0, max.y, 0, -1, 0, -min.y,
    0, 0, 1, max.z, 0, 0, -1, -min.z,
  ];
}

function resetTrace(out: TraceResult): void {
  out.fraction = 1;
  out.startSolid = false;
  out.allSolid = false;
  out.brush = null;
  out.normal.set(0, 0, 0);
}

function clipToBrush(b: Brush, s: Vector3, e: Vector3, ext: Vector3, out: TraceResult): void {
  const p = b.planes;
  let enter = -1;
  let leave = 1;
  let clip = -1;
  let startOut = false;
  let getOut = false;
  for (let i = 0; i < b.planeCount; i++) {
    const o = i * 4;
    const nx = p[o];
    const ny = p[o + 1];
    const nz = p[o + 2];
    const dist = p[o + 3] + Math.abs(nx) * ext.x + Math.abs(ny) * ext.y + Math.abs(nz) * ext.z;
    const d1 = nx * s.x + ny * s.y + nz * s.z - dist;
    const d2 = nx * e.x + ny * e.y + nz * e.z - dist;
    if (d2 > 0) getOut = true;
    if (d1 > 0) startOut = true;
    if (d1 > 0 && (d2 >= EPS || d2 >= d1)) return;
    if (d1 <= 0 && d2 <= 0) continue;
    if (d1 > d2) {
      const f = Math.max(0, (d1 - EPS) / (d1 - d2));
      if (f > enter) {
        enter = f;
        clip = o;
      }
    } else {
      const f = Math.min(1, (d1 + EPS) / (d1 - d2));
      if (f < leave) leave = f;
    }
  }
  if (!startOut) {
    out.startSolid = true;
    if (!getOut) {
      out.allSolid = true;
      out.fraction = 0;
      out.brush = b;
    }
    return;
  }
  if (enter < leave && enter > -1 && enter < out.fraction) {
    out.fraction = Math.max(0, enter);
    out.brush = b;
    out.normal.set(p[clip], p[clip + 1], p[clip + 2]);
  }
}
