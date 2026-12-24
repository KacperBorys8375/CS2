/** Cała mapa w jednej siatce: wierzchołki z numerem warstwy materiału i miejscem w atlasie światła. */
import { BufferAttribute, BufferGeometry, Matrix3, Matrix4, Sphere, Vector3, type Color } from 'three';
import { SURFACES, type SurfaceName } from './SurfaceBaker';

/** Prostokąt atlasu światła przypisany do czworokąta. */
export interface Chart {
  p: [Vector3, Vector3, Vector3, Vector3];
  n: Vector3;
  w: number;
  h: number;
  /** Położenie i rozmiar w tekselach. */
  x: number;
  y: number;
  tw: number;
  th: number;
  vertex: number;
  /** Wysokości (0..1), na których czworokąt jest pocięty na pasy: od dołu do góry. */
  rows: number[];
}

/** Jak mocno wiatr przesuwa punkt bryły (w metrach), według położenia w świecie. */
export type Sway = (p: Vector3) => number;
/** Największe wychylenie, jakie mieści się w bajcie atrybutu. */
export const SWAY_MAX = 0.5;

const GUTTER = 1;
/** Mury i bruk: każdy kafel wysokości muru dostaje własne przesunięcie w poziomie, więc wzór się nie powtarza. Spoina ukrywa styk pasów. */
const COURSES: ReadonlySet<SurfaceName> = new Set<SurfaceName>(['sandstone', 'brick', 'tile']);
const slide = (band: number): number => {
  const s = Math.sin(band * 127.1 + 3.7) * 43758.5453;
  return s - Math.floor(s);
};
/** Bok kawałka mapy, który gra pomija w całości, gdy jest poza kadrem albo zasłonięty. Dalekie tło jest cięte grubiej. */
const CHUNK = 8;
const FAR_CHUNK = 80;
export const chunkKey = (x: number, z: number, size = Math.max(Math.abs(x), Math.abs(z)) > 50 ? FAR_CHUNK : CHUNK): string => `${size}|${Math.floor(x / size)}|${Math.floor(z / size)}`;

export class WorldMesh {
  private readonly pos: number[] = [];
  private readonly nor: number[] = [];
  private readonly tan: number[] = [];
  private readonly uv: number[] = [];
  private readonly tint: number[] = [];
  private readonly mat: number[] = [];
  private readonly idx: number[] = [];
  readonly charts: Chart[] = [];
  /** Wierzchołki oświetlane punktowo (bryły obłe): numer wierzchołka. */
  readonly points: number[] = [];
  private light!: Float32Array;
  private shared!: BufferGeometry;

  private color(surface: SurfaceName, c: Color, out: number[]): void {
    // Kolor materiału jest w teksturze, a bryła tylko go odchyla; mocno barwimy lakier, deski i tkaniny.
    const k = SURFACES[surface].tint;
    const m = Math.max(c.r, c.g, c.b, 1e-4);
    const soft = k < 1 ? 1 / m : 1;
    out.push(1 + (c.r * soft - 1) * k, 1 + (c.g * soft - 1) * k, 1 + (c.b * soft - 1) * k);
  }

  /** `density` — teksele światła na metr. Bez `solid` trójkąty nie trafiają do bryły mapy (naklejki). */
  quad(p: [Vector3, Vector3, Vector3, Vector3], n: Vector3, uv: number[], c: Color, surface: SurfaceName, density: number, solid = true): number[] {
    const b = this.pos.length / 3;
    const du1 = uv[2] - uv[0], dv1 = uv[3] - uv[1], du2 = uv[6] - uv[0], dv2 = uv[7] - uv[1];
    const e1 = p[1].clone().sub(p[0]);
    const e2 = p[3].clone().sub(p[0]);
    const det = du1 * dv2 - du2 * dv1;
    const t = e1.clone().multiplyScalar(dv2).addScaledVector(e2, -dv1).multiplyScalar(Math.sign(det) || 1).normalize();
    const col: number[] = [];
    this.color(surface, c, col);
    const rows = [0, 1];
    const bands = COURSES.has(surface) && Math.abs(du1) > 1e-6 && Math.abs(dv1) < 1e-6 && Math.abs(du2) < 1e-6;
    if (bands) for (let v = Math.floor(uv[1] + 1e-4) + 1; v < uv[7] - 1e-4; v++) rows.splice(-1, 0, (v - uv[1]) / dv2);
    const tri: number[] = [];
    const at = new Vector3();
    for (let r = 0; r + 1 < rows.length; r++) {
      const o = b + r * 4;
      const shift = bands ? slide(Math.floor(uv[1] + ((rows[r] + rows[r + 1]) / 2) * dv2)) : 0;
      // Pas: lewy dół, prawy dół, prawa góra, lewa góra.
      for (const [right, t0] of [[0, rows[r]], [1, rows[r]], [1, rows[r + 1]], [0, rows[r + 1]]]) {
        at.lerpVectors(p[right], p[3 - right], t0);
        this.pos.push(at.x, at.y, at.z);
        this.nor.push(n.x, n.y, n.z);
        this.tan.push(t.x, t.y, t.z, det < 0 ? -1 : 1);
        this.uv.push(uv[right * 2] + (uv[6 - right * 2] - uv[right * 2]) * t0 + shift, uv[right * 2 + 1] + (uv[7 - right * 2] - uv[right * 2 + 1]) * t0);
        this.tint.push(...col);
        this.mat.push(SURFACES[surface].layer, 0, 0, 0);
      }
      tri.push(o, o + 1, o + 2, o, o + 2, o + 3);
    }
    if (solid) this.idx.push(...tri);
    const w = Math.max(e1.length(), p[2].distanceTo(p[3]));
    const h = Math.max(e2.length(), p[2].distanceTo(p[1]));
    this.charts.push({ p, n, w: w * density, h: h * density, x: 0, y: 0, tw: 0, th: 0, vertex: b, rows });
    return tri;
  }

  /** Dokłada dowolną geometrię three.js; `uvBox` mapuje jej UV do prostokąta tekstury. */
  add(geo: BufferGeometry, m: Matrix4, c: Color, surface: SurfaceName, uvBox: [number, number, number, number] = [0, 0, 1, 1], sway: Sway | null = null): void {
    const b = this.pos.length / 3;
    const p = geo.getAttribute('position');
    const n = geo.getAttribute('normal');
    const u = geo.getAttribute('uv');
    const v = new Vector3();
    const nm = new Matrix3().getNormalMatrix(m);
    const col: number[] = [];
    this.color(surface, c, col);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m);
      this.pos.push(v.x, v.y, v.z);
      this.mat.push(SURFACES[surface].layer, 1, sway ? Math.round((Math.min(SWAY_MAX, sway(v)) / SWAY_MAX) * 255) : 0, 0);
      v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
      this.nor.push(v.x, v.y, v.z);
      // Styczna w poprzek osi bryły — przy obłych kształtach wystarcza do faktury.
      const tx = Math.abs(v.y) > 0.9 ? 1 : v.z, tz = Math.abs(v.y) > 0.9 ? 0 : -v.x;
      const l = Math.hypot(tx, tz) || 1;
      this.tan.push(tx / l, 0, tz / l, 1);
      this.uv.push(uvBox[0] + (u ? u.getX(i) : 0) * uvBox[2], uvBox[1] + (u ? u.getY(i) : 0) * uvBox[3]);
      this.tint.push(...col);
      this.points.push(b + i);
    }
    const ix = geo.getIndex();
    if (ix) for (let i = 0; i < ix.count; i++) this.idx.push(b + ix.getX(i));
    else for (let i = 0; i < p.count; i++) this.idx.push(b + i);
    geo.dispose();
  }

  /** Układa prostokąty w atlasie; zwraca współczynnik, o jaki trzeba było zmniejszyć gęstość. */
  pack(size: number): number {
    this.light = new Float32Array((this.pos.length / 3) * 2);
    this.points.forEach((v, i) => {
      this.light[v * 2] = ((i % size) + 0.5) / size;
      this.light[v * 2 + 1] = (Math.floor(i / size) + 0.5) / size;
    });
    const top = Math.ceil(this.points.length / size) + GUTTER;
    for (let k = 1; k > 0.05; k *= 0.94) {
      for (const c of this.charts) {
        c.tw = Math.max(2, Math.min(size - 4, Math.ceil(c.w * k) + 1));
        c.th = Math.max(2, Math.min(size - 4, Math.ceil(c.h * k) + 1));
      }
      if (!this.shelves(size, top)) continue;
      for (const c of this.charts) {
        const x0 = c.x + 0.5, x1 = c.x + c.tw - 0.5, y0 = c.y + 0.5, y1 = c.y + c.th - 0.5;
        for (let r = 0; r + 1 < c.rows.length; r++) {
          const a = y0 + (y1 - y0) * c.rows[r], b = y0 + (y1 - y0) * c.rows[r + 1];
          this.light.set([x0, a, x1, a, x1, b, x0, b].map((q) => q / size), (c.vertex + r * 4) * 2);
        }
      }
      return k;
    }
    throw new Error('Atlas światła jest za mały na tę mapę');
  }

  private shelves(size: number, top: number): boolean {
    const order = [...this.charts].sort((a, b) => b.th - a.th || b.tw - a.tw);
    let x = GUTTER;
    let y = top;
    let row = 0;
    // Mniejsze prostokąty układamy w kolumny na tej samej półce, żeby nie marnować miejsca.
    let colX = 0;
    let colY = 0;
    let colW = 0;
    for (const c of order) {
      if (row && colW >= c.tw && colY + c.th <= y + row) {
        c.x = colX;
        c.y = colY;
        colY += c.th + GUTTER * 2;
        continue;
      }
      if (x + c.tw + GUTTER > size) {
        y += row + GUTTER * 2;
        x = GUTTER;
        row = 0;
      }
      if (!row) row = c.th;
      if (y + row + GUTTER > size) return false;
      c.x = x;
      c.y = y;
      colX = x;
      colY = y + c.th + GUTTER * 2;
      colW = c.tw;
      x += c.tw + GUTTER * 2;
    }
    return true;
  }

  /** Siatka ze wspólnymi wierzchołkami i własną listą trójkątów. */
  part(index: number[]): BufferGeometry {
    const g = new BufferGeometry();
    for (const [name, a] of Object.entries(this.shared.attributes)) g.setAttribute(name, a);
    g.setIndex(new BufferAttribute(new Uint32Array(index), 1));
    const p = index.map((i) => new Vector3(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]));
    g.boundingSphere = new Sphere().setFromPoints(p);
    return g;
  }

  /** Całość (do map głębi) i kawałki do rysowania. */
  build(): { whole: BufferGeometry; chunks: BufferGeometry[] } {
    const g = (this.shared = new BufferGeometry());
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Int8Array(this.nor.map((v) => Math.round(v * 127))), 3, true));
    g.setAttribute('aTangent', new BufferAttribute(new Int8Array(this.tan.map((v) => Math.round(v * 127))), 4, true));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('aTint', new BufferAttribute(new Uint8Array(this.tint.map((v) => Math.max(0, Math.min(255, Math.round(v * 127.5))))), 3, true));
    g.setAttribute('aMat', new BufferAttribute(new Uint8Array(this.mat), 4));
    g.setAttribute('aLight', new BufferAttribute(this.light, 2));
    const cells = new Map<string, number[]>();
    for (let i = 0; i < this.idx.length; i += 3) {
      const at = (k: number): number => (this.pos[this.idx[i] * 3 + k] + this.pos[this.idx[i + 1] * 3 + k] + this.pos[this.idx[i + 2] * 3 + k]) / 3;
      const key = chunkKey(at(0), at(2));
      let c = cells.get(key);
      if (!c) cells.set(key, (c = []));
      c.push(this.idx[i], this.idx[i + 1], this.idx[i + 2]);
    }
    return { whole: this.part(this.idx), chunks: [...cells.values()].map((c) => this.part(c)) };
  }
}
