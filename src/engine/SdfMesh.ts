/**
 * Siatki z funkcji odległości (SDF): miękko zlane bryły na dłonie, ubrania i postacie.
 * Algorytm „surface nets" liczony tylko w blokach przy powierzchni, więc koszt rośnie z polem, a nie z objętością.
 */
import { BufferAttribute, BufferGeometry, Color, Uint16BufferAttribute } from 'three';

/** Odległość ze znakiem; ujemna w środku bryły. Musi rosnąć nie szybciej niż rzeczywista odległość. */
export type Sdf = (x: number, y: number, z: number) => number;

export interface SdfMeshOptions {
  min: [number, number, number];
  max: [number, number, number];
  /** Bok komórki siatki w metrach. */
  cell: number;
  /** Kolor wierzchołka (liniowy) na podstawie położenia i normalnej. */
  color?: (x: number, y: number, z: number, nx: number, ny: number, nz: number, out: Color) => void;
  /** Wagi kości: wpisz do 4 indeksów i wag; sumę normalizuje mesher. */
  skin?: (x: number, y: number, z: number, index: number[], weight: number[]) => void;
}

const BLOCK = 8;

export function meshSdf(f: Sdf, o: SdfMeshOptions): BufferGeometry {
  const { cell, min, max } = o;
  const bx = Math.max(1, Math.ceil((max[0] - min[0]) / cell / BLOCK));
  const by = Math.max(1, Math.ceil((max[1] - min[1]) / cell / BLOCK));
  const bz = Math.max(1, Math.ceil((max[2] - min[2]) / cell / BLOCK));
  const nx = bx * BLOCK + 1, ny = by * BLOCK + 1, nz = bz * BLOCK + 1;
  const val = new Float32Array(nx * ny * nz).fill(NaN);
  const at = (i: number, j: number, k: number): number => i + nx * (j + ny * k);
  const blocks: [number, number, number][] = [];
  // Zapas na niedokładność miękkich połączeń: blok pomijamy dopiero, gdy powierzchnia na pewno go nie dotyka.
  const reach = (BLOCK * cell * Math.sqrt(3)) / 2 + cell;
  for (let k = 0; k < bz; k++)
    for (let j = 0; j < by; j++)
      for (let i = 0; i < bx; i++) {
        const h = (BLOCK * cell) / 2;
        const d = f(min[0] + i * BLOCK * cell + h, min[1] + j * BLOCK * cell + h, min[2] + k * BLOCK * cell + h);
        if (Math.abs(d) > reach * 1.15) continue;
        blocks.push([i, j, k]);
        for (let c = 0; c <= BLOCK; c++)
          for (let b = 0; b <= BLOCK; b++)
            for (let a = 0; a <= BLOCK; a++) {
              const x = i * BLOCK + a, y = j * BLOCK + b, z = k * BLOCK + c;
              const q = at(x, y, z);
              if (Number.isNaN(val[q])) val[q] = f(min[0] + x * cell, min[1] + y * cell, min[2] + z * cell);
            }
      }

  const vert = new Map<number, number>();
  const pos: number[] = [];
  const idx: number[] = [];
  const cellVertex = (x: number, y: number, z: number): number => {
    const key = at(x, y, z);
    const known = vert.get(key);
    if (known !== undefined) return known;
    let sx = 0, sy = 0, sz = 0, n = 0;
    for (let e = 0; e < 12; e++) {
      const [a, b] = EDGES[e];
      const va = val[at(x + (a & 1), y + ((a >> 1) & 1), z + (a >> 2))];
      const vb = val[at(x + (b & 1), y + ((b >> 1) & 1), z + (b >> 2))];
      if (va < 0 === vb < 0) continue;
      const t = va / (va - vb);
      sx += (a & 1) + ((b & 1) - (a & 1)) * t;
      sy += ((a >> 1) & 1) + (((b >> 1) & 1) - ((a >> 1) & 1)) * t;
      sz += (a >> 2) + ((b >> 2) - (a >> 2)) * t;
      n++;
    }
    const id = pos.length / 3;
    pos.push(min[0] + (x + sx / n) * cell, min[1] + (y + sy / n) * cell, min[2] + (z + sz / n) * cell);
    vert.set(key, id);
    return id;
  };

  const seen = new Set<number>();
  for (const [bi, bj, bk] of blocks)
    for (let c = 0; c <= BLOCK; c++)
      for (let b = 0; b <= BLOCK; b++)
        for (let a = 0; a <= BLOCK; a++) {
          const x = bi * BLOCK + a, y = bj * BLOCK + b, z = bk * BLOCK + c;
          const q = at(x, y, z);
          const v0 = val[q];
          for (let axis = 0; axis < 3; axis++) {
            const x1 = x + (axis === 0 ? 1 : 0), y1 = y + (axis === 1 ? 1 : 0), z1 = z + (axis === 2 ? 1 : 0);
            if (x1 >= nx || y1 >= ny || z1 >= nz) continue;
            const v1 = val[at(x1, y1, z1)];
            if (Number.isNaN(v1) || v0 < 0 === v1 < 0) continue;
            // Cztery komórki wokół krawędzi tworzą jeden czworokąt.
            const u = (axis + 1) % 3, w = (axis + 2) % 3;
            const p = [x, y, z];
            if (p[u] === 0 || p[w] === 0 || p[u] >= [nx, ny, nz][u] - 1 || p[w] >= [nx, ny, nz][w] - 1) continue;
            const key = q * 3 + axis;
            if (seen.has(key)) continue;
            seen.add(key);
            const quad: number[] = [];
            let whole = true;
            for (const [du, dw] of [[-1, -1], [0, -1], [0, 0], [-1, 0]]) {
              const t = [x, y, z];
              t[u] += du;
              t[w] += dw;
              for (let m = 0; m < 8 && whole; m++) whole = !Number.isNaN(val[at(t[0] + (m & 1), t[1] + ((m >> 1) & 1), t[2] + (m >> 2))]);
              if (!whole) break;
              quad.push(cellVertex(t[0], t[1], t[2]));
            }
            if (!whole) continue;
            const [i0, i1, i2, i3] = v0 < 0 ? quad : [quad[3], quad[2], quad[1], quad[0]];
            idx.push(i0, i1, i2, i0, i2, i3);
          }
        }

  const count = pos.length / 3;
  const P = new Float32Array(pos);
  const N = new Float32Array(count * 3);
  const C = o.color ? new Float32Array(count * 3) : null;
  const SI = o.skin ? new Uint16Array(count * 4) : null;
  const SW = o.skin ? new Float32Array(count * 4) : null;
  const col = new Color();
  const h = cell * 0.35;
  for (let i = 0; i < count; i++) {
    let x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
    let gx = 0, gy = 1, gz = 0;
    // Dwa kroki Newtona dociągają wierzchołek do powierzchni i wygładzają schodki siatki.
    for (let s = 0; s < 3; s++) {
      gx = f(x + h, y, z) - f(x - h, y, z);
      gy = f(x, y + h, z) - f(x, y - h, z);
      gz = f(x, y, z + h) - f(x, y, z - h);
      const l = Math.hypot(gx, gy, gz) || 1;
      gx /= l;
      gy /= l;
      gz /= l;
      if (s === 2) break;
      const d = Math.max(-cell * 0.6, Math.min(cell * 0.6, f(x, y, z)));
      x -= gx * d;
      y -= gy * d;
      z -= gz * d;
    }
    P.set([x, y, z], i * 3);
    N.set([gx, gy, gz], i * 3);
    if (C) {
      o.color!(x, y, z, gx, gy, gz, col);
      C.set([col.r, col.g, col.b], i * 3);
    }
    if (SI && SW) {
      const si = [0, 0, 0, 0], sw = [0, 0, 0, 0];
      o.skin!(x, y, z, si, sw);
      const sum = sw[0] + sw[1] + sw[2] + sw[3] || 1;
      SI.set(si, i * 4);
      SW.set(sw.map((v) => v / sum), i * 4);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(P, 3));
  g.setAttribute('normal', new BufferAttribute(N, 3));
  if (C) g.setAttribute('color', new BufferAttribute(C, 3));
  if (SI && SW) {
    g.setAttribute('skinIndex', new Uint16BufferAttribute(SI, 4));
    g.setAttribute('skinWeight', new BufferAttribute(SW, 4));
  }
  g.setIndex(idx);
  return g;
}

const EDGES: [number, number][] = [
  [0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7],
];

// --- bryły podstawowe ----------------------------------------------------------------

export const sdSphere = (x: number, y: number, z: number, cx: number, cy: number, cz: number, r: number): number =>
  Math.hypot(x - cx, y - cy, z - cz) - r;

/** Przybliżona odległość do elipsoidy — dokładna przy powierzchni. */
export function sdEllipsoid(x: number, y: number, z: number, cx: number, cy: number, cz: number, rx: number, ry: number, rz: number): number {
  const px = x - cx, py = y - cy, pz = z - cz;
  const k0 = Math.hypot(px / rx, py / ry, pz / rz);
  const k1 = Math.hypot(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
  return k1 < 1e-9 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
}

/** Kapsuła o promieniu r0 na początku i r1 na końcu. */
export function sdLimb(
  x: number, y: number, z: number,
  ax: number, ay: number, az: number, bx: number, by: number, bz: number, r0: number, r1: number,
): number {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const px = x - ax, py = y - ay, pz = z - az;
  const t = Math.min(1, Math.max(0, (px * dx + py * dy + pz * dz) / (dx * dx + dy * dy + dz * dz)));
  return Math.hypot(px - dx * t, py - dy * t, pz - dz * t) - (r0 + (r1 - r0) * t);
}

/** Prostopadłościan o połowach boków hx, hy, hz i zaokrągleniu r. */
export function sdBox(x: number, y: number, z: number, cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, r = 0): number {
  const qx = Math.abs(x - cx) - hx + r, qy = Math.abs(y - cy) - hy + r, qz = Math.abs(z - cz) - hz + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - r;
}

/** Miękka suma: k = szerokość zlania w metrach. */
export function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
/** Miękka część wspólna; `smax(a, -b, k)` wycina b z a. */
export const smax = (a: number, b: number, k: number): number => -smin(-a, -b, k);
