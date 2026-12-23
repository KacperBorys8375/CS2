/** Zamienia opis mapy na scalone siatki (jedna na teksturę) — kilkanaście draw calli na cały poziom. */
import {
  BufferAttribute, BufferGeometry, CanvasTexture, Color, ConeGeometry, CylinderGeometry, DoubleSide, Euler, FrontSide, Group,
  Matrix3, Matrix4, Mesh, MeshBasicMaterial, MeshStandardMaterial, PlaneGeometry, Quaternion, SRGBColorSpace,
  SphereGeometry, Vector2, Vector3,
} from 'three';
import { Rng } from '../engine/math';
import type { LightVolume } from './LightVolume';
import { MAP_SIZE, type MapDef, type TexName, type VisBox, type VisProp, type VisRamp } from './MapData';
import { createSignTexture, type TexSet } from './Textures';

class Batch {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  idx: number[] = [];

  quad(p: Vector3[], n: Vector3, uv: number[], c: Color): void {
    const b = this.pos.length / 3;
    for (let i = 0; i < 4; i++) {
      this.pos.push(p[i].x, p[i].y, p[i].z);
      this.nor.push(n.x, n.y, n.z);
      this.uv.push(uv[i * 2], uv[i * 2 + 1]);
      this.col.push(c.r, c.g, c.b);
    }
    this.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }

  /** Dokłada dowolną geometrię three.js; `uvBox` mapuje jej UV do prostokąta tekstury. */
  add(geo: BufferGeometry, m: Matrix4, c: Color, uvBox: [number, number, number, number] = [0, 0, 1, 1]): void {
    const b = this.pos.length / 3;
    const p = geo.getAttribute('position');
    const n = geo.getAttribute('normal');
    const u = geo.getAttribute('uv');
    const v = new Vector3();
    const nm = new Matrix3().getNormalMatrix(m);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(m);
      this.pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(n, i).applyMatrix3(nm).normalize();
      this.nor.push(v.x, v.y, v.z);
      this.uv.push(uvBox[0] + (u ? u.getX(i) : 0) * uvBox[2], uvBox[1] + (u ? u.getY(i) : 0) * uvBox[3]);
      this.col.push(c.r, c.g, c.b);
    }
    const ix = geo.getIndex();
    if (ix) for (let i = 0; i < ix.count; i++) this.idx.push(b + ix.getX(i));
    else for (let i = 0; i < p.count; i++) this.idx.push(b + i);
    geo.dispose();
  }

  build(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('uv', new BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/** Rozjaśnienie lakierowanych materiałów — ciemne odcienie ginęły po przemnożeniu przez teksturę. */
const LIFT: Partial<Record<TexName, number>> = { metal: 1.9, container: 1.9, planks: 1.6, glass: 1.5 };

/** Fragment tekstury „metal” bez nitów i ramek — lakierowana blacha pojazdów. */
const PAINT_UV: [number, number, number, number] = [0.15, 0.12, 0.3, 0.3];

export class MapBuilder {
  readonly group = new Group();
  private readonly batches = new Map<string, Batch>();
  private readonly rng = new Rng(77);
  private readonly leaves = new Batch();

  constructor(
    private readonly map: MapDef,
    private readonly tex: Record<TexName, TexSet>,
    private readonly volume: LightVolume,
  ) {
    for (const b of map.boxes) this.box(b);
    for (const r of map.ramps) this.ramp(r);
    for (const c of map.cylinders) {
      const col = new Color(c.tint).multiplyScalar(1.8);
      const g = new CylinderGeometry(c.radius, c.radius, c.height, 18, 1);
      const m = new Matrix4().makeTranslation(c.base.x, c.base.y + c.height / 2, c.base.z);
      this.batch(c.tex, true).add(g, m, col, [0.12, 0.12, 0.3, 0.3]);
      for (const y of [0.05, c.height * 0.36, c.height * 0.66, c.height - 0.03]) {
        const ring = new CylinderGeometry(c.radius + 0.018, c.radius + 0.018, 0.04, 18, 1);
        this.batch(c.tex, true).add(ring, new Matrix4().makeTranslation(c.base.x, c.base.y + y, c.base.z), col.clone().multiplyScalar(0.8), PAINT_UV);
      }
    }
    for (const p of map.props) this.prop(p);
    this.siteLines();
    this.surroundings();
    this.finish();
    this.signs();
  }

  private batch(tex: TexName, cast: boolean): Batch {
    const k = `${tex}|${cast ? 1 : 0}`;
    let b = this.batches.get(k);
    if (!b) this.batches.set(k, (b = new Batch()));
    return b;
  }

  private box(b: VisBox): void {
    const out = this.batch(b.tex, b.castShadow !== false);
    const c = new Color(b.tint).multiplyScalar(this.rng.range(0.96, 1.03) * (LIFT[b.tex] ?? 1));
    const scale = this.tex[b.tex].scale;
    const cos = Math.cos(b.yaw);
    const sin = Math.sin(b.yaw);
    const { half: h, center: o } = b;
    const pt = (x: number, y: number, z: number): Vector3 =>
      new Vector3(o.x + x * cos + z * sin, o.y + y, o.z - x * sin + z * cos);
    const dir = (x: number, y: number, z: number): Vector3 => new Vector3(x * cos + z * sin, y, -x * sin + z * cos);
    const face = (n: [number, number, number], u: [number, number, number], v: [number, number, number]): void => {
      const corner = (su: number, sv: number): [number, number, number] => [
        n[0] * h.x + u[0] * su * h.x + v[0] * sv * h.x,
        n[1] * h.y + u[1] * su * h.y + v[1] * sv * h.y,
        n[2] * h.z + u[2] * su * h.z + v[2] * sv * h.z,
      ];
      const cs = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)];
      const uv: number[] = [];
      for (const [i, k] of cs.entries()) {
        if (b.fit) uv.push(i === 1 || i === 2 ? 1 : 0, i >= 2 ? 1 : 0);
        else {
          // Mapowanie światowe: tekstura płynie przez sąsiednie bryły bez szwów.
          const wx = b.yaw ? k[0] + o.x : o.x + k[0];
          const wy = o.y + k[1];
          const wz = o.z + k[2];
          uv.push((u[0] * wx + u[1] * wy + u[2] * wz) / scale, (v[0] * wx + v[1] * wy + v[2] * wz) / scale);
        }
      }
      out.quad(cs.map((k) => pt(...k)), dir(...n), uv, c);
    };
    face([1, 0, 0], [0, 0, -1], [0, 1, 0]);
    face([-1, 0, 0], [0, 0, 1], [0, 1, 0]);
    face([0, 0, 1], [1, 0, 0], [0, 1, 0]);
    face([0, 0, -1], [-1, 0, 0], [0, 1, 0]);
    face([0, 1, 0], [1, 0, 0], [0, 0, -1]);
    if (o.y - h.y > 0.05) face([0, -1, 0], [1, 0, 0], [0, 0, 1]);
  }

  private ramp(r: VisRamp): void {
    const out = this.batch(r.tex, true);
    const c = new Color(r.tint);
    const s = this.tex[r.tex].scale;
    const { min, max } = r;
    const y = (x: number, z: number): number => {
      const t = r.dir[1] === 'x' ? (x - min.x) / (max.x - min.x) : (z - min.z) / (max.z - min.z);
      return min.y + (max.y - min.y) * (r.dir[0] === '+' ? t : 1 - t);
    };
    const P = (x: number, z: number, yy = y(x, z)): Vector3 => new Vector3(x, yy, z);
    const top = [P(min.x, max.z), P(max.x, max.z), P(max.x, min.z), P(min.x, min.z)];
    const n = new Vector3().crossVectors(top[1].clone().sub(top[0]), top[3].clone().sub(top[0])).normalize();
    out.quad(top, n, top.flatMap((p) => [p.x / s, -p.z / s]), c);
    const side = (a: Vector3, b: Vector3, nn: Vector3): void => {
      const a0 = a.clone().setY(min.y - 0.01);
      const b0 = b.clone().setY(min.y - 0.01);
      const u = (p: Vector3): number => (Math.abs(nn.x) > 0.5 ? p.z : p.x) / s;
      out.quad([a0, b0, b, a], nn, [a0, b0, b, a].flatMap((p) => [u(p), p.y / s]), c);
    };
    side(top[0], top[1], new Vector3(0, 0, 1));
    side(top[2], top[3], new Vector3(0, 0, -1));
    side(top[1], top[2], new Vector3(1, 0, 0));
    side(top[3], top[0], new Vector3(-1, 0, 0));
  }

  private prop(p: VisProp): void {
    const base = new Matrix4().compose(p.pos, new Quaternion().setFromEuler(new Euler(0, p.yaw, 0)), new Vector3(1, 1, 1));
    const at = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): Matrix4 =>
      base.clone().multiply(new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(rx, ry, rz)), new Vector3(sx, sy, sz)));
    const tint = new Color(p.tint);
    switch (p.kind) {
      case 'sandbags': {
        const out = this.batch('cloth', true);
        const n = Math.round(p.size.x / 0.55);
        const w = p.size.x / n;
        for (let row = 0; row < 4; row++) {
          for (let i = 0; i < n - (row % 2); i++) {
            for (const dz of [-0.16, 0.16]) {
              const x = -p.size.x / 2 + (i + 0.5 + (row % 2) * 0.5) * w;
              const g = bagGeo();
              out.add(
                g,
                at(x, 0.13 + row * 0.235, dz * (1 - row * 0.08), 0, this.rng.range(-0.12, 0.12), this.rng.range(-0.05, 0.05), w * 1.06, 0.27, 0.42),
                tint.clone().multiplyScalar(this.rng.range(0.82, 1.08)),
              );
            }
          }
        }
        return;
      }
      case 'truck': {
        tint.multiplyScalar(1.9);
        const m = this.batch('metal', true);
        const g = this.batch('glass', true);
        const dark = new Color(0x2a2826);
        const bx = (x: number, y: number, z: number, sx: number, sy: number, sz: number, c: Color, out = m, uv = PAINT_UV): void =>
          out.add(boxGeo(), at(x, y, z, 0, 0, 0, sx, sy, sz), c, uv);
        bx(0, 0.55, 0, 5.1, 0.22, 1.7, dark);
        // skrzynia ładunkowa
        bx(-1.25, 0.78, 0, 2.6, 0.12, 1.96, tint);
        for (const z of [-0.95, 0.95]) bx(-1.25, 1.03, z, 2.6, 0.44, 0.08, tint);
        bx(-2.52, 1.03, 0, 0.08, 0.44, 1.96, tint);
        bx(-1.7, 1.05, 0.2, 0.8, 0.5, 0.8, new Color(0xb58a52), this.batch('wood', true), [0, 0, 1, 1]);
        // kabina
        bx(0.85, 0.98, 0, 1.5, 0.75, 1.98, tint);
        bx(0.8, 1.68, 0, 1.25, 0.62, 1.8, tint);
        bx(0.8, 2.0, 0, 1.36, 0.07, 1.88, tint.clone().multiplyScalar(0.85));
        const pane = new Color(0x39444a);
        bx(1.44, 1.66, 0, 0.04, 0.5, 1.6, pane, g, [0.2, 0.55, 0.2, 0.2]);
        bx(0.16, 1.68, 0, 0.04, 0.42, 1.4, pane, g, [0.2, 0.55, 0.2, 0.2]);
        for (const z of [-0.91, 0.91]) bx(0.82, 1.68, z, 0.9, 0.44, 0.03, pane, g, [0.2, 0.55, 0.2, 0.2]);
        // maska
        bx(2.08, 0.95, 0, 1.02, 0.58, 1.86, tint);
        bx(2.6, 0.92, 0, 0.05, 0.36, 1.3, dark);
        bx(2.66, 0.6, 0, 0.12, 0.2, 2.0, new Color(0x77736a));
        for (const z of [-0.74, 0.74])
          this.batch('metal', true).add(new CylinderGeometry(0.13, 0.13, 0.06, 14), at(2.61, 1.0, z, 0, 0, Math.PI / 2), new Color(0xfff4d8), PAINT_UV);
        for (const [x, z] of [[-1.55, -0.86], [-1.55, 0.86], [1.85, -0.86], [1.85, 0.86]]) {
          m.add(new CylinderGeometry(0.42, 0.42, 0.28, 20), at(x, 0.42, z, Math.PI / 2), new Color(0x201e1d), PAINT_UV);
          m.add(new CylinderGeometry(0.2, 0.2, 0.3, 12), at(x, 0.42, z, Math.PI / 2), new Color(0x8c8678), PAINT_UV);
          bx(x, 0.86, z, 1.02, 0.08, 0.34, tint.clone().multiplyScalar(0.8));
        }
        return;
      }
      case 'palm': {
        const out = this.batch('cloth', true);
        const h = p.size.y;
        const seg = 9;
        const bend = (t: number): number => t * t * 0.7;
        for (let i = 0; i < seg; i++) {
          const t = i / seg;
          const r = 0.19 - t * 0.07;
          out.add(new CylinderGeometry(r * 0.92, r * 1.14, h / seg + 0.05, 9, 1), at(bend(t + 0.5 / seg), (t + 0.5 / seg) * h, 0, 0, i, -0.12 * t), tint.clone().multiplyScalar(0.8 + (i % 2) * 0.22));
        }
        const n = 22;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + this.rng.range(-0.15, 0.15);
          const len = this.rng.range(2.1, 2.9);
          const droop = this.rng.range(0.7, 1.9);
          const lift = this.rng.range(0.1, 1.0);
          const g = new PlaneGeometry(len, 1.15, 7, 2);
          const pa = g.getAttribute('position');
          for (let k = 0; k < pa.count; k++) {
            const t = pa.getX(k) / len + 0.5;
            const w = pa.getY(k);
            pa.setXYZ(k, t * len, lift * t * 2 - droop * t * t * 1.5 - Math.abs(w) * 0.45, w);
          }
          g.computeVertexNormals();
          this.leaves.add(g, at(bend(1), h, 0, 0, a, 0), new Color(0.75, 0.9, 0.5).multiplyScalar(this.rng.range(0.75, 1.1)));
        }
        return;
      }
      case 'awning': {
        const out = this.batch('cloth', true);
        const w = p.size.x;
        const d = p.size.z;
        const n = Math.round(w / 0.5);
        const pale = new Color(0xe9dfc8);
        const ang = Math.atan2(p.size.y, d);
        for (let i = 0; i < n; i++) {
          const x = -w / 2 + ((i + 0.5) * w) / n;
          const c = i % 2 ? pale : tint;
          out.add(boxGeo(), at(x, -p.size.y / 2, d / 2, ang, 0, 0, w / n, 0.03, Math.hypot(d, p.size.y)), c);
          out.add(boxGeo(), at(x, -p.size.y - 0.13, d, 0, 0, 0, w / n, 0.26, 0.03), c);
        }
        const wood = this.batch('wood', true);
        for (const x of [-w / 2 + 0.1, w / 2 - 0.1])
          wood.add(boxGeo(), at(x, -p.size.y * 0.55 - 0.05, d / 2, ang, 0, 0, 0.06, 0.06, Math.hypot(d, p.size.y)), new Color(0x7a5a3a), [0.2, 0.3, 0.1, 0.1]);
        return;
      }
      case 'lamp': {
        const m = this.batch('metal', false);
        m.add(boxGeo(), at(0, 0.02, 0, 0, 0, 0, 0.8, 0.08, 0.26), new Color(0x55524a), PAINT_UV);
        const bulb = new Mesh(boxGeo(), new MeshBasicMaterial({ color: 0xffe2b0 }));
        bulb.applyMatrix4(at(0, -0.04, 0, 0, 0, 0, 0.7, 0.06, 0.16));
        this.group.add(bulb);
        return;
      }
      case 'wire': {
        const out = this.batch('cloth', true);
        const a = p.pos;
        const b = new Vector3(a.x + p.size.x, a.y, a.z + p.size.z);
        const n = 14;
        const pts = Array.from({ length: n + 1 }, (_, i) => {
          const t = i / n;
          return a.clone().lerp(b, t).setY(a.y - Math.sin(t * Math.PI) * p.size.y);
        });
        const dark = new Color(0x26221e);
        for (let i = 0; i < n; i++) {
          const d = pts[i + 1].clone().sub(pts[i]);
          const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), d.clone().normalize());
          out.add(new CylinderGeometry(0.018, 0.018, d.length(), 4, 1), new Matrix4().compose(pts[i].clone().addScaledVector(d, 0.5), q, new Vector3(1, 1, 1)), dark);
          if (i % 2 === 1 && i < n - 1) {
            const c = new Color(this.rng.pick([0xb5492f, 0xe4d3a6, 0x3f7396, 0xc48a2c]));
            const cone = new ConeGeometry(0.17, 0.36, 3, 1);
            out.add(cone, new Matrix4().compose(pts[i].clone().add(new Vector3(0, -0.2, 0)), new Quaternion().setFromEuler(new Euler(Math.PI, i, 0)), new Vector3(1, 1, 0.12)), c);
          }
        }
        return;
      }
    }
  }

  private siteLines(): void {
    const red = new Color(0xc2442c);
    const out = this.batch('concrete', false);
    for (const [id, r] of Object.entries(this.map.sites)) {
      const y = id === 'A' ? 2 : 0;
      const cx = (r.x0 + r.x1) / 2;
      const cz = (r.z0 + r.z1) / 2;
      const w = r.x1 - r.x0;
      const d = r.z1 - r.z0;
      const line = (x: number, z: number, sx: number, sz: number): void =>
        out.add(boxGeo(), new Matrix4().compose(new Vector3(x, y + 0.004, z), new Quaternion(), new Vector3(sx, 0.012, sz)), red, [0.1, 0.1, 0.3, 0.3]);
      line(cx, r.z0, w, 0.14);
      line(cx, r.z1, w, 0.14);
      line(r.x0, cz, 0.14, d);
      line(r.x1, cz, 0.14, d);
    }
  }

  /** Teren poza mapą, panorama miasta i detale na dachach. */
  private surroundings(): void {
    const rng = this.rng;
    const O = MAP_SIZE / 2;
    const ground = new PlaneGeometry(700, 700, 1, 1);
    ground.rotateX(-Math.PI / 2);
    this.batch('sand', false).add(ground, new Matrix4().makeTranslation(0, -0.6, 0), new Color(0xe9d8b2), [0, 0, 140, 140]);
    const block = (x: number, z: number, w: number, h: number, d: number, tint: number, tex: TexName): void => {
      this.box({ center: new Vector3(x, h / 2 - 0.6, z), half: new Vector3(w / 2, h / 2, d / 2), yaw: 0, tex, tint, castShadow: false });
      this.box({ center: new Vector3(x, h - 0.45, z), half: new Vector3(w / 2 + 0.15, 0.2, d / 2 + 0.15), yaw: 0, tex: 'sandstone', tint, castShadow: false });
      for (let k = 0; k < w * h * 0.03; k++) {
        const side = rng.pick([-1, 1]);
        const along = rng.range(-w / 2 + 1, w / 2 - 1);
        const y = rng.range(3, h - 2);
        this.box({ center: new Vector3(x + along, y, z + (d / 2 + 0.02) * side), half: new Vector3(0.5, 0.7, 0.03), yaw: 0, tex: 'glass', tint: 0x2c3a42, fit: true, castShadow: false });
        this.box({ center: new Vector3(x + (w / 2 + 0.02) * side, y, z + rng.range(-d / 2 + 1, d / 2 - 1)), half: new Vector3(0.03, 0.7, 0.5), yaw: 0, tex: 'glass', tint: 0x2c3a42, fit: true, castShadow: false });
      }
    };
    const tints = [0xe3cb9c, 0xd9b78a, 0xead9b8, 0xcfae84, 0xdcc6a0];
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * Math.PI * 2 + rng.range(-0.04, 0.04);
      const r = O * 1.28 + rng.range(6, 70);
      const x = Math.cos(a) * r * 1.15;
      const z = Math.sin(a) * r * 1.15;
      const w = rng.range(7, 16);
      const d = rng.range(7, 16);
      if (Math.abs(x) - w / 2 < O + 1 && Math.abs(z) - d / 2 < O + 1) continue;
      block(x, z, w, rng.range(6, 17), d, rng.pick(tints), rng.pick(['sandstone', 'plaster', 'brick'] as TexName[]));
    }
    // Charakterystyczne punkty orientacyjne.
    const stone = this.batch('sandstone', false);
    const tower = (x: number, z: number, h: number, r: number, c: number): void => {
      stone.add(new CylinderGeometry(r * 0.86, r, h, 16, 1), new Matrix4().makeTranslation(x, h / 2, z), new Color(c), [0, 0, 3, h / 4]);
      stone.add(new CylinderGeometry(r * 1.3, r * 0.9, 1.2, 16, 1), new Matrix4().makeTranslation(x, h + 0.5, z), new Color(c), [0, 0, 3, 0.4]);
      stone.add(new CylinderGeometry(r * 0.7, r * 0.7, 3, 16, 1), new Matrix4().makeTranslation(x, h + 2.4, z), new Color(c), [0, 0, 2, 0.8]);
      this.batch('plaster', false).add(new SphereGeometry(r * 0.95, 18, 12, 0, 7, 0, Math.PI / 2), new Matrix4().makeTranslation(x, h + 3.8, z), new Color(0x4f8f8a), [0, 0, 1, 1]);
    };
    tower(62, -20, 24, 2.2, 0xead6ac);
    tower(-60, 22, 20, 2, 0xe0c494);
    tower(-24, -62, 22, 2.1, 0xead6ac);
    tower(20, 64, 21, 2, 0xe6cd9e);
    // Dachy budynków na mapie.
    for (const b of [...this.map.boxes]) {
      if (b.castShadow === false || b.half.x * b.half.z < 10 || b.center.y + b.half.y < 6.5 || b.yaw) continue;
      const top = b.center.y + b.half.y;
      const n = Math.floor((b.half.x * b.half.z) / 16);
      for (let i = 0; i < Math.min(5, n); i++) {
        const x = b.center.x + rng.range(-0.75, 0.75) * b.half.x;
        const z = b.center.z + rng.range(-0.75, 0.75) * b.half.z;
        const s = rng.range(0.8, 1.7);
        const kind = rng.next();
        if (kind < 0.5) this.box({ center: new Vector3(x, top + s * 0.4, z), half: new Vector3(s * 0.6, s * 0.4, s * 0.5), yaw: rng.range(0, 3), tex: 'metal', tint: 0xb9b5a6, fit: true });
        else if (kind < 0.8) this.box({ center: new Vector3(x, top + 0.8, z), half: new Vector3(1.4, 0.8, 1.1), yaw: 0, tex: 'plaster', tint: 0xe3cda2 });
        else {
          const c = this.batch('metal', true);
          c.add(new CylinderGeometry(0.03, 0.03, 3, 5), new Matrix4().makeTranslation(x, top + 1.5, z), new Color(0x77736a), PAINT_UV);
          for (const y of [1.9, 2.3, 2.7]) c.add(boxGeo(), new Matrix4().compose(new Vector3(x, top + y, z), new Quaternion(), new Vector3(1.1 - y * 0.2, 0.03, 0.03)), new Color(0x77736a), PAINT_UV);
        }
      }
    }
  }

  private finish(): void {
    for (const [key, b] of this.batches) {
      if (!b.idx.length) continue;
      const [name, cast] = key.split('|');
      const t = this.tex[name as TexName];
      const mat = new MeshStandardMaterial({
        map: t.map, normalMap: t.normal, normalScale: new Vector2(t.normalScale, t.normalScale),
        roughness: t.roughness, metalness: t.metalness, vertexColors: true, shadowSide: FrontSide,
      });
      this.volume.patch(mat);
      const mesh = new Mesh(b.build(), mat);
      mesh.castShadow = cast === '1';
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
    }
    if (this.leaves.idx.length) {
      const mat = new MeshStandardMaterial({ map: leafTexture(), alphaTest: 0.45, side: DoubleSide, vertexColors: true, roughness: 0.8 });
      const mesh = new Mesh(this.leaves.build(), mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
    }
  }

  private signs(): void {
    for (const s of this.map.signs) {
      const mat = new MeshStandardMaterial({
        map: createSignTexture(s.text, s.width, s.height, !!s.flat), transparent: true, depthWrite: false,
        roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      });
      this.volume.patch(mat);
      const m = new Mesh(new PlaneGeometry(s.width, s.height), mat);
      m.position.copy(s.pos);
      if (s.flat) m.rotation.set(-Math.PI / 2, 0, s.yaw);
      else m.rotation.y = s.yaw;
      m.receiveShadow = true;
      this.group.add(m);
    }
  }
}

/** Worek z piaskiem: kula „ukwadratowiona”, żeby warstwy przylegały bez prześwitów. */
function bagGeo(): BufferGeometry {
  const g = new SphereGeometry(0.5, 12, 8);
  const p = g.getAttribute('position');
  const q = (v: number, e: number): number => Math.sign(v) * Math.pow(Math.abs(v * 2), e) * 0.5;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, q(p.getX(i), 0.6), q(p.getY(i), 0.75), q(p.getZ(i), 0.6));
  g.computeVertexNormals();
  return g;
}

let unitBox: BufferGeometry | null = null;
/** Świeża kopia jednostkowego sześcianu (Batch.add zwalnia geometrię po użyciu). */
function boxGeo(): BufferGeometry {
  if (!unitBox) {
    const f = new Batch();
    const w = new Color(1, 1, 1);
    const faces: [number, number, number][][] = [
      [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
      [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
      [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    ];
    for (const [n, u, v] of faces) {
      const p = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(
        ([a, b]) => new Vector3((n[0] + u[0] * a + v[0] * b) / 2, (n[1] + u[1] * a + v[1] * b) / 2, (n[2] + u[2] * a + v[2] * b) / 2),
      );
      f.quad(p, new Vector3(...n), [0, 0, 1, 0, 1, 1, 0, 1], w);
    }
    unitBox = f.build();
  }
  return unitBox.clone();
}

function leafTexture(): CanvasTexture {
  const el = document.createElement('canvas');
  el.width = 256;
  el.height = 96;
  const c = el.getContext('2d')!;
  c.strokeStyle = 'rgb(96,120,48)';
  c.lineWidth = 6;
  c.beginPath();
  c.moveTo(0, 48);
  c.lineTo(252, 48);
  c.stroke();
  for (let i = 0; i < 34; i++) {
    const x = 6 + i * 7.2;
    const l = 46 * Math.sin(Math.min(1, (i + 3) / 14) * 1.57) * (1 - Math.max(0, i - 20) / 18);
    for (const s of [-1, 1]) {
      c.fillStyle = i % 2 ? 'rgb(98,132,54)' : 'rgb(124,150,66)';
      c.beginPath();
      c.moveTo(x, 48);
      c.quadraticCurveTo(x + 14, 48 + s * l * 0.5, x + 22, 48 + s * l);
      c.quadraticCurveTo(x + 8, 48 + s * l * 0.5, x + 7, 48);
      c.fill();
    }
  }
  const t = new CanvasTexture(el);
  t.colorSpace = SRGBColorSpace;
  return t;
}
