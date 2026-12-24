/** Zamienia opis mapy na jedną siatkę ze wspólnym materiałem, wypieczonym światłem i podziałem na kawałki do odrzucania. */
import {
  BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DoubleSide, Euler, ExtrudeGeometry, Group, Matrix4, Mesh, MeshBasicMaterial, Path,
  MeshStandardMaterial, PlaneGeometry, Quaternion, SRGBColorSpace, Shape, SphereGeometry, Vector3, type ShaderMaterial,
} from 'three';
import { SUN_COLOR, SUN_DIR, skyRadiance } from '../engine/Atmosphere';
import type { GameRenderer } from '../engine/Renderer';
import { Rng, clamp } from '../engine/math';
import { drawBackdrop } from './Backdrop';
import { dress } from './Dressing';
import { LightBaker } from './LightBaker';
import type { MapDef, Sign, TexName, VisBox, VisProp, VisRamp } from './MapData';
import { SITE_PAINT } from './MapKit';
import { Leaves, buildProp, clothSheet } from './PropMeshes';
import { buildSignAtlas } from './SignAtlas';
import { SURFACES, bakeSurfaces, type SurfaceArrays, type SurfaceName } from './SurfaceBaker';
import { WIND_GLSL, createDepthMaterial, createWorldMaterial, useSurfaces } from './WorldMaterial';
import { VIEWS, ViewSets, signOf } from './ViewSets';
import { WorldMesh, chunkKey } from './WorldMesh';

/** Rozjaśnienie lakierowanych materiałów: tekstura lakieru ma ok. 60% jasności. */
const LIFT: Partial<Record<TexName, number>> = { metal: 1.55, container: 2, planks: 1.5 };

type Quad = [Vector3, Vector3, Vector3, Vector3];
type UvBox = [number, number, number, number];
const WHOLE: UvBox = [0, 0, 1, 1];
/** Jaśniejszy niż biel, więc świetlówka dostaje poświatę. */
const BULB = new MeshBasicMaterial({ color: new Color(7, 5, 2.9) });

/** Teksele światła na metr: wnętrze mapy, wysokie partie i dachy, miasto w tle. */
const DENSE = 9;
const ROOF = 2.5;
const FAR = 0.25;
const ATLAS = 2048;
const SKY_RAYS = 112;

/** Tekstury materiałów nie zależą od mapy, więc następna mapa dostaje gotowe. */
let painted: { surf: SurfaceArrays; size: number } | null = null;

export class MapBuilder {
  readonly group = new Group();
  /** Kawałki mapy, które lista widoczności włącza razem: głębia i kolor tego samego miejsca albo liście. */
  readonly pieces: Mesh[][] = [];
  private views: ViewSets | null = null;
  private shown = -1;
  readonly world = new WorldMesh();
  readonly rng = new Rng(77);
  readonly leaves = new Leaves();
  private readonly bulbs: BufferGeometry[] = [];
  private decals: { index: number[]; texture: CanvasTexture } | null = null;
  /** Wszystko, co zwalnia `dispose` poza siatkami z `group`. */
  private readonly owned: { dispose(): void }[] = [];
  private readonly materials: ShaderMaterial[] = [];
  private painting: Promise<void> = Promise.resolve();
  private far = false;

  constructor(private readonly map: MapDef) {
    for (const b of map.boxes) this.box(b);
    for (const r of map.ramps) this.ramp(r);
    for (const c of map.cylinders) {
      const col = new Color(c.tint).multiplyScalar(1.5);
      const at = (y: number): Matrix4 => new Matrix4().makeTranslation(c.base.x, c.base.y + y, c.base.z);
      this.world.add(new CylinderGeometry(c.radius, c.radius, c.height, 24, 1), at(c.height / 2), col, 'paint', [0, 0, 2, 1]);
      for (const y of [0.03, c.height * 0.34, c.height * 0.67, c.height - 0.03])
        this.world.add(new CylinderGeometry(c.radius + 0.016, c.radius + 0.016, 0.035, 24, 1), at(y), col.clone().multiplyScalar(0.85), 'paint', [0, 0, 2, 0.05]);
      this.world.add(new CylinderGeometry(c.radius - 0.03, c.radius - 0.03, 0.012, 24, 1), at(c.height - 0.004), col.clone().multiplyScalar(0.6), 'paint');
      this.world.add(new CylinderGeometry(0.035, 0.035, 0.02, 10, 1), new Matrix4().makeTranslation(c.base.x + c.radius * 0.6, c.base.y + c.height + 0.008, c.base.z), new Color(0.5, 0.48, 0.44), 'paint');
    }
    for (const p of map.props) this.prop(p);
    this.signs(dress(map, this.world, this.leaves, new Rng(31)));
    this.far = true;
    drawBackdrop(map, this.world, this.rng, (b) => this.box(b));
    this.far = false;
    this.group.userData.world = true;
  }

  private box(b: VisBox): void {
    const c = new Color(b.tint).multiplyScalar(this.rng.range(0.96, 1.03) * (LIFT[b.tex] ?? 1));
    const { scale } = SURFACES[b.tex];
    const cos = Math.cos(b.yaw);
    const sin = Math.sin(b.yaw);
    const { half: h, center: o } = b;
    const pt = (x: number, y: number, z: number): Vector3 =>
      new Vector3(o.x + x * cos + z * sin, o.y + y, o.z - x * sin + z * cos);
    const dir = (x: number, y: number, z: number): Vector3 => new Vector3(x * cos + z * sin, y, -x * sin + z * cos);
    const face = (n: [number, number, number], u: [number, number, number], v: [number, number, number], bit: number): void => {
      if ((b.hide ?? 0) & bit) return;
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
      const p = cs.map((k) => pt(...k)) as [Vector3, Vector3, Vector3, Vector3];
      const high = Math.min(p[0].y, p[2].y) > 6.2 || (n[1] > 0 && o.y + h.y > 6.2);
      this.world.quad(p, dir(...n), uv, c, b.tex, this.far ? FAR : high ? ROOF : DENSE);
    };
    face([1, 0, 0], [0, 0, -1], [0, 1, 0], 1);
    face([-1, 0, 0], [0, 0, 1], [0, 1, 0], 2);
    face([0, 0, 1], [1, 0, 0], [0, 1, 0], 4);
    face([0, 0, -1], [-1, 0, 0], [0, 1, 0], 8);
    face([0, 1, 0], [1, 0, 0], [0, 0, -1], 16);
    if (o.y - h.y > 0.05) face([0, -1, 0], [1, 0, 0], [0, 0, 1], 32);
    if (b.tex === 'container') this.containerFrame(b);
  }

  /** Narożne słupki i belki kontenera. */
  private containerFrame(b: VisBox): void {
    const { center: o, half: h } = b;
    const c = new Color(b.tint).multiplyScalar(1.35);
    const beam = (x: number, y: number, z: number, sx: number, sy: number, sz: number): void =>
      this.world.add(new BoxGeometry(), new Matrix4().compose(new Vector3(o.x + x, o.y + y, o.z + z), new Quaternion(), new Vector3(sx, sy, sz)), c, 'paint');
    const w = 0.13;
    for (const x of [-1, 1]) for (const z of [-1, 1]) beam(x * (h.x - w / 2 + 0.02), 0, z * (h.z - w / 2 + 0.02), w, h.y * 2 + 0.02, w);
    for (const y of [-1, 1]) {
      for (const z of [-1, 1]) beam(0, y * (h.y - w / 2 + 0.02), z * (h.z - w / 2 + 0.02), h.x * 2, w, w);
      for (const x of [-1, 1]) beam(x * (h.x - w / 2 + 0.02), y * (h.y - w / 2 + 0.02), 0, w, w, h.z * 2);
    }
    // Wrota na jednym końcu: zawiasy i drągi ryglujące.
    const long = h.x > h.z;
    for (const k of [-0.62, -0.22, 0.22, 0.62]) {
      if (long) beam(h.x + 0.04, 0, k * h.z, 0.045, h.y * 1.86, 0.045);
      else beam(k * h.x, 0, h.z + 0.04, 0.045, h.y * 1.86, 0.045);
    }
  }

  private ramp(r: VisRamp): void {
    if (r.tex === 'sand' && r.max.y - r.min.y < 0.1) {
      this.drift(r);
      return;
    }
    const c = new Color(r.tint);
    const s = SURFACES[r.tex].scale;
    const { min, max } = r;
    const y = (x: number, z: number): number => {
      const t = r.dir[1] === 'x' ? (x - min.x) / (max.x - min.x) : (z - min.z) / (max.z - min.z);
      return min.y + (max.y - min.y) * (r.dir[0] === '+' ? t : 1 - t);
    };
    const P = (x: number, z: number, yy = y(x, z)): Vector3 => new Vector3(x, yy, z);
    const top: Quad = [P(min.x, max.z), P(max.x, max.z), P(max.x, min.z), P(min.x, min.z)];
    const n = new Vector3().crossVectors(top[1].clone().sub(top[0]), top[3].clone().sub(top[0])).normalize();
    this.world.quad(top, n, top.flatMap((p) => [p.x / s, -p.z / s]), c, r.tex, DENSE);
    const side = (a: Vector3, b: Vector3, nn: Vector3): void => {
      const a0 = a.clone().setY(min.y - 0.01);
      const b0 = b.clone().setY(min.y - 0.01);
      const u = (p: Vector3): number => (Math.abs(nn.x) > 0.5 ? p.z : p.x) / s;
      const q: Quad = [a0, b0, b, a];
      this.world.quad(q, nn, q.flatMap((p) => [u(p), p.y / s]), c, r.tex, DENSE);
    };
    side(top[0], top[1], new Vector3(0, 0, 1));
    side(top[2], top[3], new Vector3(0, 0, -1));
    side(top[1], top[2], new Vector3(1, 0, 0));
    side(top[3], top[0], new Vector3(-1, 0, 0));
  }

  /** Piasek nawiany pod ścianę: niski wał, który schodzi do zera po bokach i ku ulicy. */
  private drift(r: VisRamp): void {
    const { min, max } = r;
    const w = max.x - min.x, d = max.z - min.z, h = (max.y - min.y) * 1.5;
    const alongX = r.dir[1] === 'z';
    const { scale } = SURFACES.sand;
    const g = new PlaneGeometry(w, d, alongX ? 8 : 3, alongX ? 3 : 8).rotateX(-Math.PI / 2).translate((min.x + max.x) / 2, 0, (min.z + max.z) / 2);
    const p = g.getAttribute('position'), uv = g.getAttribute('uv');
    const phase = this.rng.range(0, 6);
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i);
      const tx = clamp((x - min.x) / w, 0, 1), tz = clamp((z - min.z) / d, 0, 1);
      // up: 1 przy ścianie, 0 od strony ulicy; side: przebieg wzdłuż ściany.
      const t = alongX ? tz : tx, side = alongX ? tx : tz, up = r.dir[0] === '+' ? t : 1 - t;
      const end = Math.max(0, Math.sin(Math.PI * side)) ** 0.7 * (0.8 + 0.2 * Math.sin(side * 9 + phase));
      p.setY(i, min.y + 0.002 + h * end * up ** 1.6);
      uv.setXY(i, x / scale, -z / scale);
    }
    g.computeVertexNormals();
    this.world.add(g, new Matrix4(), new Color(r.tint), 'sand', WHOLE);
  }

  private prop(p: VisProp): void {
    const base = new Matrix4().compose(p.pos, new Quaternion().setFromEuler(new Euler(0, p.yaw, 0)), new Vector3(1, 1, 1));
    const at = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): Matrix4 =>
      base.clone().multiply(new Matrix4().compose(new Vector3(x, y, z), new Quaternion().setFromEuler(new Euler(rx, ry, rz)), new Vector3(sx, sy, sz)));
    const tint = new Color(p.tint);
    const { world } = this;
    if (buildProp(this, p, at)) return;
    switch (p.kind) {
      case 'sandbags': {
        const n = Math.round(p.size.x / 0.55);
        const w = p.size.x / n;
        for (let row = 0; row < 4; row++) {
          for (let i = 0; i < n - (row % 2); i++) {
            for (const dz of [-0.16, 0.16]) {
              const x = -p.size.x / 2 + (i + 0.5 + (row % 2) * 0.5) * w;
              world.add(
                bagGeo(row === 3 ? 0 : Math.sign(dz), row === 0 || (i > 0 && i < n - 1 - (row % 2))),
                at(x, 0.13 + row * 0.235, dz * (1 - row * 0.08), 0, this.rng.range(-0.12, 0.12), this.rng.range(-0.05, 0.05), w * 1.06, 0.27, 0.42),
                tint.clone().multiplyScalar(this.rng.range(1.2, 1.6)), 'cloth', [this.rng.next(), this.rng.next(), 1.2, 0.8],
              );
            }
          }
        }
        return;
      }
      case 'truck': {
        this.truck(at, tint.multiplyScalar(1.5));
        return;
      }
      case 'arch': {
        const { x: w, y: r, z: d } = p.size;
        const tex = p.tex ?? 'plaster';
        const k = 1 / SURFACES[tex].scale;
        for (const s of [-1, 1]) {
          const shape = new Shape();
          const X = (t: number): number => s * (-w / 2 + t);
          shape.moveTo(X(0), 0);
          const n = 12;
          const pts = Array.from({ length: n + 1 }, (_, i) => {
            const a = (i / n) * (Math.PI / 2);
            return [X(r - r * Math.sin(a)), -r + r * Math.cos(a)];
          });
          for (const [x, y] of pts) shape.lineTo(x, y);
          shape.closePath();
          world.add(new ExtrudeGeometry(shape, { depth: d - 0.02, bevelEnabled: false, curveSegments: 1 }), at(0, 0, -d / 2 + 0.01), tint, tex, [0, 0, k, k]);
        }
        return;
      }
      case 'palm': {
        const h = p.size.y;
        const seg = 9;
        const bend = (t: number): number => t * t * 0.7;
        for (let i = 0; i < seg; i++) {
          const t = i / seg;
          const r = 0.19 - t * 0.07;
          world.add(new CylinderGeometry(r * 0.94, r * 1.1, h / seg + 0.05, 14, 1), at(bend(t + 0.5 / seg), (t + 0.5 / seg) * h, 0, 0, i, -0.12 * t), tint.clone().multiplyScalar(1.15 + (i % 2) * 0.12), 'bark', [0, 0, 2, 1]);
        }
        const n = 22;
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2 + this.rng.range(-0.15, 0.15);
          const len = this.rng.range(2.1, 2.9);
          const droop = this.rng.range(0.7, 1.9);
          const lift = this.rng.range(0.1, 1.0);
          const g = new PlaneGeometry(len, 1.15, 8, 2);
          const pa = g.getAttribute('position');
          for (let k = 0; k < pa.count; k++) {
            const t = pa.getX(k) / len + 0.5;
            const w = pa.getY(k);
            pa.setXYZ(k, t * len, lift * t * 2 - droop * t * t * 1.5 - Math.abs(w) * 0.45, w);
          }
          g.computeVertexNormals();
          // Dolne, stare liście są zżółkłe.
          this.leaves.add(g, at(bend(1), h, 0, 0, a, 0), new Color().lerpColors(new Color(0.95, 1, 0.8), new Color(1.25, 1, 0.62), Math.max(0, droop - 1.1)), len * 0.11);
        }
        return;
      }
      case 'awning': {
        const { rng } = this;
        const w = p.size.x;
        const d = p.size.z;
        const n = Math.round(w / 0.5);
        const pale = 0xd9cfba;
        const ang = Math.atan2(p.size.y, d);
        for (let i = 0; i < n; i++) {
          const x = -w / 2 + ((i + 0.5) * w) / n;
          const c = i % 2 ? new Color(pale) : tint.clone();
          c.multiplyScalar(i % 2 ? 1.2 : 1);
          const span = Math.hypot(d, p.size.y);
          const roof = new BoxGeometry(w / n, 0.012, span, 1, 1, 7);
          const q = roof.getAttribute('position');
          // Płótno zwisa między ramą a ścianą i wydyma się w podmuchach.
          for (let k = 0; k < q.count; k++) q.setY(k, q.getY(k) - 0.07 * Math.cos((q.getZ(k) / span) * Math.PI));
          roof.computeVertexNormals();
          const top = p.pos.y;
          world.add(roof, at(x, -p.size.y / 2, d / 2, ang), c, 'cloth', [rng.next(), 0, 0.8, 3], (v) => 0.05 * Math.sin(Math.PI * Math.min(1, Math.max(0, (top - v.y) / p.size.y))));
          world.add(clothSheet(w / n, 0.26, rng, 0.008), at(x, -p.size.y, d), c, 'cloth', [rng.next(), 0, 0.8, 0.45], (v) => 0.2 * Math.max(0, top - p.size.y - v.y));
        }
        for (const x of [-w / 2 + 0.1, w / 2 - 0.1])
          world.add(new BoxGeometry(), at(x, -p.size.y * 0.55 - 0.05, d / 2, ang, 0, 0, 0.06, 0.06, Math.hypot(d, p.size.y)), new Color(0x7a5a3a), 'wood', [0.2, 0.3, 0.1, 0.1]);
        return;
      }
      case 'lamp': {
        world.add(new BoxGeometry(), at(0, 0.02, 0, 0, 0, 0, 0.8, 0.08, 0.26), new Color(0x55524a), 'paint');
        this.bulbs.push(new BoxGeometry().applyMatrix4(at(0, -0.04, 0, 0, 0, 0, 0.7, 0.06, 0.16)));
        return;
      }
      case 'wire': {
        const a = p.pos;
        const b = new Vector3(a.x + p.size.x, a.y, a.z + p.size.z);
        const n = 14;
        const pts = Array.from({ length: n + 1 }, (_, i) => {
          const t = i / n;
          return a.clone().lerp(b, t).setY(a.y - Math.sin(t * Math.PI) * p.size.y);
        });
        const dark = new Color(0x26221e);
        const line = (v: Vector3): number => 0.1 * Math.sin(Math.PI * Math.min(1, Math.max(0, ((v.x - a.x) * p.size.x + (v.z - a.z) * p.size.z) / (p.size.x ** 2 + p.size.z ** 2))));
        const yaw = Math.atan2(-p.size.z, p.size.x);
        for (let i = 0; i < n; i++) {
          const d = pts[i + 1].clone().sub(pts[i]);
          const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), d.clone().normalize());
          world.add(new CylinderGeometry(0.009, 0.009, d.length(), 5, 1), new Matrix4().compose(pts[i].clone().addScaledVector(d, 0.5), q, new Vector3(1, 1, 1)), dark, 'cloth', WHOLE, line);
          for (const t of [0.25, 0.75]) {
            // Trójkątna chorągiewka z płótna, zwężona ku dołowi.
            const o = pts[i].clone().addScaledVector(d, t);
            const g = clothSheet(0.24, 0.34, this.rng, 0.012);
            const v = g.getAttribute('position');
            for (let k = 0; k < v.count; k++) v.setX(k, v.getX(k) * Math.max(0.04, 1 + v.getY(k) / 0.34));
            const c = new Color(this.rng.pick([0xa8513c, 0xcfc2a0, 0x54788e, 0xb98d43, 0x6f8262]));
            world.add(g, new Matrix4().makeRotationY(yaw).setPosition(o), c.multiplyScalar(1.35), 'cloth', [this.rng.next(), 0, 0.4, 0.5], (k) => line(k) + 0.3 * Math.max(0, o.y - k.y));
          }
        }
        return;
      }
    }
  }

  /** Pikap: profile boczne wytłaczane z fazą, osobno nadwozie, kabina, szyby i koła. */
  private truck(at: (x: number, y: number, z: number, rx?: number, ry?: number, rz?: number, sx?: number, sy?: number, sz?: number) => Matrix4, tint: Color): void {
    const { world } = this;
    const dark = new Color(0x26231f);
    const chrome = new Color(0x9b978c);
    const slab = (pts: [number, number][], width: number, z: number, c: Color, bevel = 0.045, surf: SurfaceName = 'paint', holes: [number, number, number][] = []): void => {
      const sh = new Shape();
      sh.moveTo(...pts[0]);
      for (const p of pts.slice(1)) sh.lineTo(...p);
      sh.closePath();
      for (const [x, y, r] of holes) sh.holes.push(new Path().absarc(x, y, r, 0, Math.PI * 2, true) as Path);
      const g = new ExtrudeGeometry(sh, { depth: Math.max(0.005, width - bevel * 2), bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 3, curveSegments: 16 });
      world.add(g, at(0, 0, z - width / 2 + bevel), c, surf, [0, 0, 0.6, 0.6]);
    };
    const box = (x: number, y: number, z: number, sx: number, sy: number, sz: number, c: Color, surf: SurfaceName = 'paint', uv = WHOLE): void =>
      world.add(new BoxGeometry(), at(x, y, z, 0, 0, 0, sx, sy, sz), c, surf, uv);
    const arch = (x: number): [number, number][] => Array.from({ length: 11 }, (_, i) => {
      const a = Math.PI * (1 - i / 10);
      return [x + Math.cos(a) * 0.52, 0.42 + Math.sin(a) * 0.52] as [number, number];
    });
    // Nadwozie z wyciętymi nadkolami: paka, próg i maska jednym profilem.
    const body: [number, number][] = [
      [-2.55, 0.5], ...arch(-1.55), [-0.9, 0.42], [1.2, 0.42], ...arch(1.85), [2.6, 0.5], [2.66, 0.62], [2.62, 1.0], [2.5, 1.12], [1.5, 1.22], [0.1, 1.24], [-2.55, 1.24],
    ];
    slab(body, 0.12, 0.92, tint);
    slab(body, 0.12, -0.92, tint);
    slab([[1.42, 0.62], [2.56, 0.62], [2.6, 0.98], [2.48, 1.13], [1.42, 1.235]], 1.78, 0, tint, 0.05);
    slab([[-0.05, 0.42], [1.5, 0.42], [1.5, 1.22], [-0.05, 1.22]], 1.76, 0, tint.clone().multiplyScalar(0.8), 0.02);
    box(-1.3, 0.74, 0, 2.5, 0.08, 1.76, tint.clone().multiplyScalar(0.55));
    box(-2.52, 0.98, 0, 0.09, 0.52, 1.76, tint);
    // Kabina zwężająca się ku górze i ciemne szyby.
    slab([[0.0, 1.22], [1.62, 1.2], [1.16, 1.83], [0.98, 1.9], [0.12, 1.9], [0.02, 1.8]], 1.66, 0, tint, 0.07);
    const glass = new Color(1, 1, 1);
    const pane: UvBox = [0.16, 0.74, 0.02, 0.02];
    const panel = (pts: [number, number][], z: number): void => {
      const sh = new Shape();
      sh.moveTo(...pts[0]);
      for (const p of pts.slice(1)) sh.lineTo(...p);
      world.add(new ExtrudeGeometry(sh, { depth: 0.012, bevelEnabled: false }), at(0, 0, z - 0.006), glass, 'glass', pane);
    };
    for (const z of [-0.832, 0.832]) panel([[0.14, 1.3], [1.4, 1.29], [1.1, 1.78], [0.16, 1.8]], z);
    world.add(new BoxGeometry(), at(1.4, 1.52, 0, 0, 0, 0.63, 0.02, 0.62, 1.44), glass, 'glass', pane);
    box(0.0, 1.53, 0, 0.03, 0.42, 1.3, glass, 'glass', pane);
    // Przód: atrapa, reflektory, zderzaki.
    box(2.61, 0.86, 0, 0.05, 0.24, 1.12, dark);
    for (const y of [0.79, 0.86, 0.93]) box(2.635, y, 0, 0.03, 0.022, 1.1, chrome);
    for (const z of [-0.72, 0.72]) {
      world.add(new CylinderGeometry(0.135, 0.135, 0.06, 20), at(2.6, 0.87, z, 0, 0, Math.PI / 2), chrome, 'paint');
      world.add(new CylinderGeometry(0.11, 0.11, 0.07, 20), at(2.605, 0.87, z, 0, 0, Math.PI / 2), new Color(1.5, 1.45, 1.3), 'paint');
      box(-2.575, 0.86, z * 1.12, 0.03, 0.2, 0.12, new Color(0x9c1f16));
    }
    box(2.72, 0.56, 0, 0.12, 0.17, 1.96, chrome);
    box(-2.64, 0.54, 0, 0.1, 0.15, 1.9, chrome);
    box(0, 0.44, 0, 4.9, 0.16, 1.2, dark);
    for (const z of [-1.03, 1.03]) box(1.22, 1.32, z, 0.1, 0.15, 0.16, dark);
    for (const x of [-1.55, 1.85])
      for (const z of [-0.84, 0.84]) {
        world.add(new CylinderGeometry(0.4, 0.4, 0.24, 30), at(x, 0.41, z, Math.PI / 2), new Color(0x2c2927), 'cloth', [0, 0, 3, 1]);
        world.add(new CylinderGeometry(0.23, 0.2, 0.26, 20), at(x, 0.41, z, Math.PI / 2), chrome, 'paint');
      }
    world.add(new BoxGeometry(), at(-1.7, 1.08, 0.2, 0, 0.12, 0, 0.8, 0.62, 0.8), new Color(1, 1, 1), 'wood');
  }

  /** Obrys strefy podkładania bomby: malowana ramka z grubymi narożnikami. */
  private siteMarks(): Sign[] {
    const out: Sign[] = [];
    for (const id of this.map.siteIds) {
      const r = this.map.sites[id];
      const y = this.map.groundAt((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2);
      const line = (x: number, z: number, len: number, t: number, alongX: boolean, up: number): void =>
        void out.push({ text: '', pos: new Vector3(x, y + up, z), yaw: alongX ? 0 : Math.PI / 2, width: len, height: t, flat: true, style: 'line', color: SITE_PAINT });
      const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
      const CORNER = 1.5, FAT = 0.3;
      for (const z of [r.z0, r.z1]) line(cx, z, r.x1 - r.x0 - CORNER * 2, 0.13, true, 0.012);
      for (const x of [r.x0, r.x1]) line(x, cz, r.z1 - r.z0 - CORNER * 2, 0.13, false, 0.012);
      for (const [x, i] of [[r.x0, 1], [r.x1, -1]])
        for (const [z, j] of [[r.z0, 1], [r.z1, -1]]) {
          line(x + (i * CORNER) / 2, z + (j * FAT) / 2 - j * 0.06, CORNER, FAT, true, 0.012);
          line(x + (i * FAT) / 2 - i * 0.06, z + j * (FAT + (CORNER - FAT) / 2) - j * 0.06, CORNER - FAT, FAT, false, 0.012);
        }
    }
    return out;
  }

  private signs(grime: Sign[]): void {
    const white = new Color(1, 1, 1);
    const list = [...grime, ...this.siteMarks(), ...this.map.signs];
    const { texture, uv } = buildSignAtlas(list);
    const index: number[] = [];
    list.forEach((s, i) => {
      const m = new Matrix4().makeRotationFromEuler(s.flat ? new Euler(-Math.PI / 2, 0, s.yaw) : new Euler(0, s.yaw, 0)).setPosition(s.pos);
      const w = s.width / 2, h = s.height / 2;
      const p = [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => new Vector3(x, y, 0).applyMatrix4(m)) as Quad;
      const n = new Vector3(0, 0, 1).transformDirection(m);
      const [u0, v0, u1, v1] = uv[i];
      index.push(...this.world.quad(p, n, [u0, v0, u1, v0, u1, v1, u0, v1], white, 'plaster', 5, false));
    });
    this.decals = { index, texture };
  }

  /** Tekstury, wypieczenie światła i siatki. Wymaga karty graficznej, dlatego osobno od budowania geometrii. */
  async bake(gr: GameRenderer, progress: (k: number) => Promise<void>): Promise<void> {
    const r = gr.renderer;
    await this.setDetail(gr);
    await progress(0.15);
    const fit = this.world.pack(ATLAS);
    if (fit < 0.8) console.warn(`Atlas światła: gęstość zmniejszona do ${Math.round(fit * 100)}%`);
    const parts = this.world.build();
    const baker = new LightBaker(r, this.world, parts.whole, ATLAS);
    const light = await baker.bake(this.map, { sunDir: SUN_DIR, sunColor: SUN_COLOR, skyColor: skyRadiance }, SKY_RAYS, (k) => progress(0.2 + k * 0.75));
    gr.world.uLight.value = light.texture;
    this.owned.push(light, parts.whole);

    const depth = createDepthMaterial(gr.world);
    const mat = createWorldMaterial(gr.world, painted!.surf, gr.detail.tier);
    this.materials.push(mat);
    this.owned.push(depth);
    for (const g of parts.chunks) {
      const pre = new Mesh(g, depth);
      pre.renderOrder = -10;
      const m = new Mesh(g, mat);
      m.castShadow = true;
      this.group.add(pre, m);
      this.pieces.push([pre, m]);
    }
    const d = this.decals;
    if (d?.index.length) {
      const dm = createWorldMaterial(gr.world, painted!.surf, gr.detail.tier, d.texture);
      this.materials.push(dm);
      this.owned.push(d.texture);
      const m = new Mesh(this.world.part(d.index), dm);
      m.renderOrder = 1;
      this.group.add(m);
    }
    if (this.bulbs.length) this.group.add(new Mesh(merge(this.bulbs, ['position', 'normal', 'uv']), BULB));
    if (this.leaves.list.length) {
      const map = leafTexture();
      const green = new MeshStandardMaterial({ map, alphaTest: 0.45, side: DoubleSide, roughness: 0.75, vertexColors: true });
      green.onBeforeCompile = (sh) => {
        sh.uniforms.uTime = gr.world.uTime;
        sh.vertexShader = sh.vertexShader
          .replace('#include <common>', `#include <common>\nattribute float sway;\n${WIND_GLSL}`)
          .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += wind(position, sway);');
      };
      this.owned.push(map, green);
      const palms = new Map<string, BufferGeometry[]>();
      for (const g of this.leaves.list) {
        g.computeBoundingSphere();
        const { x, z } = g.boundingSphere!.center, key = chunkKey(x, z, 16);
        palms.set(key, [...(palms.get(key) ?? []), g]);
      }
      for (const list of palms.values()) {
        const mesh = new Mesh(merge(list, ['position', 'normal', 'uv', 'color', 'sway']), green);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.group.add(mesh);
        this.pieces.push([mesh]);
      }
    }
    for (const o of this.group.children) if (o.matrixAutoUpdate) {
      o.updateMatrix();
      o.matrixAutoUpdate = false;
    }
    await this.loadViews();
  }

  /** Odcisk podziału na kawałki, zapisywany razem z listą widoczności. */
  get sign(): number {
    return signOf(this.pieces.map((p) => p[0].geometry.getIndex()!.count));
  }

  private async loadViews(): Promise<void> {
    try {
      const { VIEWS: packed } = await VIEWS[this.map.id]();
      if (packed.sign === this.sign) this.views = await ViewSets.unpack(packed);
      else console.warn('Lista widoczności nie pasuje do mapy, uruchom: node tools/bake-visible.mjs');
    } catch {
      // Stara przeglądarka bez dekompresji: gra działa, tylko rysuje całą mapę.
    }
  }

  /** Zostawia na scenie tylko kawałki widoczne z punktu `eye`. Bez punktu albo poza policzonym obszarem pokazuje wszystko. */
  cull(eye: Vector3 | null): void {
    const { views } = this;
    const set = eye && views ? views.at(eye.x, eye.y, eye.z) : -1;
    if (set === this.shown) return;
    this.shown = set;
    for (const [i, list] of this.pieces.entries()) {
      const on = set < 0 || views!.has(set, i);
      for (const m of list) m.visible = on;
    }
  }

  /** Rozdzielczość tekstur i bogactwo materiału zależą od jakości. Tekstury malujemy od nowa tylko wtedy, gdy zmienia się ich rozmiar. */
  setDetail(gr: GameRenderer): Promise<void> {
    // Kolejka: szybkie przełączanie jakości nie może malować dwóch kompletów naraz.
    this.painting = this.painting.then(() => this.paintSurfaces(gr));
    return this.painting;
  }

  private async paintSurfaces(gr: GameRenderer): Promise<void> {
    const { size, aniso, tier } = gr.detail;
    const old = painted;
    if (size !== old?.size) painted = { surf: await bakeSurfaces(gr.renderer, size, aniso), size };
    for (const m of this.materials) useSurfaces(m, painted!.surf, tier);
    if (old !== painted) old?.surf.dispose();
  }

  /** Zwalnia siatki, materiały i atlas światła. Najpierw zdejmij `group` ze sceny; tekstury materiałów zostają dla następnej mapy. */
  dispose(): void {
    for (const o of this.group.children) (o as Mesh).geometry.dispose();
    for (const m of this.materials) m.dispose();
    for (const o of this.owned) o.dispose();
    this.group.clear();
    this.materials.length = this.owned.length = this.pieces.length = 0;
  }
}

/** Skleja siatki o tych samych atrybutach w jedną. */
function merge(list: BufferGeometry[], names: string[]): BufferGeometry {
  const out = new BufferGeometry();
  for (const name of names) {
    const src = list.map((g) => g.getAttribute(name));
    const data = new Float32Array(src.reduce((n, a) => n + a.array.length, 0));
    let o = 0;
    for (const a of src) {
      data.set(a.array, o);
      o += a.array.length;
    }
    out.setAttribute(name, new BufferAttribute(data, src[0].itemSize));
  }
  const idx: number[] = [];
  let b = 0;
  for (const g of list) {
    const ix = g.getIndex()!;
    for (let i = 0; i < ix.count; i++) idx.push(b + ix.getX(i));
    b += g.getAttribute('position').count;
    g.dispose();
  }
  out.setIndex(idx);
  return out;
}

/**
 * Worek z piaskiem: kula „ukwadratowiona”, żeby warstwy przylegały bez prześwitów. Worek przykryty z góry nie ma ścianki
 * od środka stosu (`out` to strona widoczna z zewnątrz), a otoczony innymi (`inner`) także spodu: worków są setki i te trójkąty były trzecią częścią całej mapy.
 */
function bagGeo(out: number, inner: boolean): BufferGeometry {
  const g = new SphereGeometry(0.5, 14, 9);
  const p = g.getAttribute('position');
  const q = (v: number, e: number): number => Math.sign(v) * Math.pow(Math.abs(v * 2), e) * 0.5;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, q(p.getX(i), 0.6), q(p.getY(i), 0.75), q(p.getZ(i), 0.6));
  g.computeVertexNormals();
  const ix = g.getIndex()!, kept: number[] = [];
  for (let i = 0; i < ix.count; i += 3) {
    const t = [ix.getX(i), ix.getX(i + 1), ix.getX(i + 2)];
    const y = (p.getY(t[0]) + p.getY(t[1]) + p.getY(t[2])) / 3, z = (p.getZ(t[0]) + p.getZ(t[1]) + p.getZ(t[2])) / 3;
    if ((!inner || y > -0.4) && z * out > -0.4) kept.push(...t);
  }
  g.setIndex(kept);
  return g;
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
