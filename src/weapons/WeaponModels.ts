/** Proceduralne modele broni: profile boczne wytłaczane z fazowaniem + bryły obrotowe. */
import {
  BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, CapsuleGeometry, Color, CylinderGeometry, ExtrudeGeometry, Group, Matrix4,
  Mesh, MeshStandardMaterial, Quaternion, RepeatWrapping, SRGBColorSpace, Shape, SphereGeometry, Vector3,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Rng } from '../engine/math';
import type { WeaponId } from './WeaponDefs';

type Mat = 'metal' | 'poly' | 'wood';

export interface WeaponModel {
  /** Części ruchome osobno — na potrzeby animacji viewmodelu. */
  body: Group;
  mag: Group;
  slide: Group;
  muzzle: Vector3;
  eject: Vector3;
  /** Chwyt prawej ręki i podparcie lewej (układ broni). */
  right: Vector3;
  left: Vector3;
  leftStyle: 'under' | 'cup' | 'none';
  /** Przesunięcie suwadła/zamka przy strzale. */
  travel: number;
}

const C = {
  steel: 0x3a3c40, dark: 0x1d1e21, black: 0x141416, grey: 0x55585c, silver: 0xb9bcc0, wood: 0xa65a2a, woodDark: 0x7d3f1c,
  olive: 0x5b6b3c, oliveDark: 0x47542f, tan: 0xb39a6c, brass: 0xc79a3e, red: 0xb03022,
};

let materials: Record<Mat, MeshStandardMaterial> | null = null;
export function weaponMaterials(): Record<Mat, MeshStandardMaterial> {
  if (materials) return materials;
  const wear = grainTexture(false);
  const wood = grainTexture(true);
  materials = {
    metal: new MeshStandardMaterial({ vertexColors: true, metalness: 0.78, roughness: 0.42, map: wear, roughnessMap: wear }),
    poly: new MeshStandardMaterial({ vertexColors: true, metalness: 0.05, roughness: 0.72, map: wear }),
    wood: new MeshStandardMaterial({ vertexColors: true, metalness: 0, roughness: 0.48, map: wood }),
  };
  return materials;
}

function grainTexture(wood: boolean): CanvasTexture {
  const s = 256;
  const el = document.createElement('canvas');
  el.width = el.height = s;
  const c = el.getContext('2d')!;
  const r = new Rng(wood ? 5 : 9);
  c.fillStyle = wood ? 'rgb(226,226,226)' : 'rgb(232,232,232)';
  c.fillRect(0, 0, s, s);
  if (wood) {
    for (let i = 0; i < 90; i++) {
      const y = r.range(0, s);
      c.strokeStyle = `rgba(${r.chance(0.6) ? '60,40,30' : '255,250,240'},${r.range(0.08, 0.34)})`;
      c.lineWidth = r.range(0.6, 3);
      c.beginPath();
      c.moveTo(0, y);
      c.bezierCurveTo(s / 3, y + r.range(-10, 10), (s * 2) / 3, y + r.range(-10, 10), s, y);
      c.stroke();
    }
  } else {
    for (let i = 0; i < 2600; i++) {
      const v = r.chance(0.5) ? 255 : 150;
      c.fillStyle = `rgba(${v},${v},${v},${r.range(0.05, 0.25)})`;
      c.fillRect(r.range(0, s), r.range(0, s), r.range(1, 3), r.range(1, 3));
    }
    for (let i = 0; i < 50; i++) {
      c.strokeStyle = `rgba(255,255,255,${r.range(0.08, 0.3)})`;
      c.lineWidth = r.range(0.4, 1.1);
      const x = r.range(0, s);
      const y = r.range(0, s);
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + r.range(-40, 40), y + r.range(-8, 8));
      c.stroke();
    }
  }
  const t = new CanvasTexture(el);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.colorSpace = SRGBColorSpace;
  t.repeat.set(5, 5);
  return t;
}

function paint(g: BufferGeometry, hex: number): BufferGeometry {
  const c = new Color(hex);
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new BufferAttribute(a, 3));
  return g.index ? g.toNonIndexed() : g;
}

/** Zbiera geometrie wg materiału. Osie: f = do przodu (−Z), y = góra, x = prawo. */
class Builder {
  private readonly parts: Record<Mat, BufferGeometry[]> = { metal: [], poly: [], wood: [] };

  push(g: BufferGeometry, mat: Mat, color: number): this {
    this.parts[mat].push(paint(g, color));
    return this;
  }
  /** Profil boczny [f, y] wytłoczony na szerokość `w`. */
  prof(pts: [number, number][], w: number, mat: Mat, color: number, bevel = 0.003, x = 0): this {
    const s = new Shape();
    pts.forEach(([f, y], i) => (i ? s.lineTo(f, y) : s.moveTo(f, y)));
    s.closePath();
    const g = new ExtrudeGeometry(s, {
      depth: Math.max(0.0005, w - bevel * 2), bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 6,
    });
    g.translate(0, 0, -(w - bevel * 2) / 2);
    g.rotateY(Math.PI / 2);
    g.translate(x, 0, 0);
    return this.push(g, mat, color);
  }
  /** Walec wzdłuż lufy. */
  tube(f0: number, f1: number, y: number, r: number, mat: Mat, color: number, sides = 14, x = 0, r1 = r): this {
    const g = new CylinderGeometry(r1, r, f1 - f0, sides);
    g.rotateX(-Math.PI / 2);
    g.translate(x, y, -(f0 + f1) / 2);
    return this.push(g, mat, color);
  }
  box(f: number, y: number, x: number, len: number, h: number, w: number, mat: Mat, color: number, r = 0.002, rot = 0): this {
    const g: BufferGeometry = r > 0 ? new RoundedBoxGeometry(w, h, len, 2, Math.min(r, w / 2.1, h / 2.1, len / 2.1)) : new BoxGeometry(w, h, len);
    if (rot) g.rotateX(rot);
    g.translate(x, y, -f);
    return this.push(g, mat, color);
  }
  /** Walec w poprzek (dźwignie, śruby). */
  pin(f: number, y: number, x0: number, x1: number, r: number, mat: Mat, color: number): this {
    const g = new CylinderGeometry(r, r, x1 - x0, 10);
    g.rotateZ(Math.PI / 2);
    g.translate((x0 + x1) / 2, y, -f);
    return this.push(g, mat, color);
  }
  build(): Group {
    const out = new Group();
    const mats = weaponMaterials();
    for (const k of ['metal', 'poly', 'wood'] as Mat[]) {
      if (!this.parts[k].length) continue;
      const m = new Mesh(mergeAll(this.parts[k]), mats[k]);
      out.add(m);
    }
    return out;
  }
}

function mergeAll(list: BufferGeometry[]): BufferGeometry {
  const clean = list.map((g) => {
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(name)) g.deleteAttribute(name);
    g.morphAttributes = {};
    return g.index ? g.toNonIndexed() : g;
  });
  return mergeGeometries(clean, false)!;
}

const v = (x: number, y: number, f: number): Vector3 => new Vector3(x, y, -f);

function model(body: Builder, o: Partial<Omit<WeaponModel, 'body' | 'mag' | 'slide'>> & { mag?: Builder; slide?: Builder }): WeaponModel {
  return {
    body: body.build(),
    mag: (o.mag ?? new Builder()).build(),
    slide: (o.slide ?? new Builder()).build(),
    muzzle: o.muzzle ?? v(0, 0.03, 0.3),
    eject: o.eject ?? v(0.02, 0.06, 0.06),
    right: o.right ?? v(0, -0.045, -0.012),
    left: o.left ?? v(0, 0.0, 0.3),
    leftStyle: o.leftStyle ?? 'under',
    travel: o.travel ?? 0.03,
  };
}

const FACTORY: Record<WeaponId, () => WeaponModel> = {
  ak47: () => {
    const b = new Builder();
    b.prof([[-0.06, 0.002], [0.235, 0.002], [0.24, 0.05], [0.235, 0.062], [-0.06, 0.062], [-0.066, 0.04]], 0.034, 'metal', C.steel);
    b.prof([[-0.062, 0.058], [0.175, 0.058], [0.175, 0.078], [0.16, 0.087], [-0.045, 0.087], [-0.062, 0.075]], 0.03, 'metal', C.dark, 0.007);
    for (let i = 0; i < 4; i++) b.box(0.0 + i * 0.04, 0.084, 0, 0.005, 0.008, 0.032, 'metal', C.steel, 0.001);
    b.box(0.205, 0.074, 0, 0.06, 0.03, 0.032, 'metal', C.steel);
    b.box(0.205, 0.093, 0, 0.05, 0.008, 0.016, 'metal', C.dark);
    b.prof([[0.24, 0.004], [0.43, 0.008], [0.43, 0.044], [0.24, 0.048]], 0.042, 'wood', C.wood, 0.008);
    b.prof([[0.24, 0.056], [0.42, 0.056], [0.42, 0.083], [0.24, 0.088]], 0.034, 'wood', C.wood, 0.01);
    for (let i = 0; i < 3; i++) b.box(0.3 + i * 0.045, 0.07, 0.0168, 0.022, 0.006, 0.003, 'poly', C.black, 0);
    b.tube(0.24, 0.67, 0.036, 0.0088, 'metal', C.dark);
    b.tube(0.42, 0.48, 0.066, 0.0085, 'metal', C.dark);
    b.prof([[0.46, 0.026], [0.49, 0.026], [0.485, 0.078], [0.47, 0.078]], 0.022, 'metal', C.steel);
    b.prof([[0.595, 0.024], [0.63, 0.024], [0.622, 0.092], [0.604, 0.092]], 0.02, 'metal', C.steel);
    b.tube(0.606, 0.62, 0.103, 0.011, 'metal', C.steel, 12);
    b.tube(0.665, 0.705, 0.036, 0.0125, 'metal', C.steel, 12, 0, 0.0135);
    b.tube(0.49, 0.64, 0.017, 0.003, 'metal', C.grey, 8);
    b.prof([[-0.035, 0.004], [0.005, 0.004], [-0.008, -0.05], [-0.022, -0.098], [-0.058, -0.094], [-0.046, -0.04]], 0.03, 'wood', C.woodDark, 0.007);
    b.prof([[0.0, 0.002], [0.062, 0.002], [0.056, -0.026], [0.006, -0.026], [0.003, -0.021], [0.05, -0.021], [0.054, -0.002], [0.0, -0.002]], 0.01, 'metal', C.dark, 0.001);
    b.box(0.022, -0.01, 0, 0.005, 0.02, 0.006, 'metal', C.grey, 0.001, 0.25);
    b.prof([[-0.06, 0.058], [-0.06, 0.012], [-0.12, -0.012], [-0.3, -0.075], [-0.305, 0.03], [-0.13, 0.05]], 0.034, 'wood', C.wood, 0.009);
    b.box(-0.306, -0.022, 0, 0.008, 0.108, 0.036, 'metal', C.steel);
    b.box(0.05, 0.03, 0.0185, 0.12, 0.012, 0.003, 'metal', C.grey, 0.001, 0.06);
    const mag = new Builder().prof(
      [[0.07, 0.006], [0.138, 0.006], [0.146, -0.05], [0.165, -0.11], [0.196, -0.168], [0.206, -0.184], [0.142, -0.216], [0.118, -0.172], [0.09, -0.11], [0.074, -0.05]],
      0.026, 'metal', C.steel, 0.004,
    );
    for (const o of [0, 0.022]) mag.prof([[0.09 + o, -0.01], [0.096 + o, -0.01], [0.112 + o, -0.09], [0.146 + o, -0.17], [0.139 + o, -0.173], [0.105 + o, -0.09]], 0.029, 'metal', C.dark, 0.001);
    const slide = new Builder().pin(0.13, 0.068, 0.014, 0.046, 0.0052, 'metal', C.grey).box(0.12, 0.068, 0.017, 0.05, 0.016, 0.004, 'metal', C.grey);
    return model(b, { mag, slide, muzzle: v(0, 0.036, 0.72), eject: v(0.025, 0.072, 0.1), left: v(0, 0.018, 0.335), travel: 0.045 });
  },
  m4a4: () => {
    const b = new Builder();
    b.prof([[-0.05, 0.012], [0.06, 0.004], [0.13, 0.004], [0.2, 0.02], [0.2, 0.074], [-0.06, 0.074], [-0.06, 0.03]], 0.034, 'metal', 0x2b2d31);
    b.box(0.07, 0.082, 0, 0.27, 0.014, 0.022, 'metal', C.dark);
    for (let i = 0; i < 12; i++) b.box(-0.05 + i * 0.022, 0.09, 0, 0.011, 0.006, 0.022, 'metal', C.dark, 0.001);
    b.tube(0.2, 0.43, 0.048, 0.0265, 'poly', 0x26282b, 8);
    b.box(0.315, 0.079, 0, 0.23, 0.01, 0.02, 'metal', C.dark);
    b.box(0.315, 0.018, 0, 0.23, 0.01, 0.02, 'metal', C.dark);
    for (const s of [-1, 1]) for (let i = 0; i < 6; i++) b.box(0.23 + i * 0.034, 0.048, s * 0.026, 0.018, 0.012, 0.004, 'poly', C.black, 0);
    b.tube(0.43, 0.62, 0.048, 0.008, 'metal', C.dark);
    b.tube(0.605, 0.65, 0.048, 0.0115, 'metal', C.steel, 12);
    b.prof([[0.455, 0.04], [0.5, 0.04], [0.482, 0.108], [0.47, 0.108]], 0.014, 'metal', C.dark);
    // kolimator
    b.prof([[0.02, 0.09], [0.085, 0.09], [0.085, 0.098], [0.02, 0.098]], 0.03, 'metal', C.dark);
    b.tube(0.012, 0.09, 0.119, 0.021, 'metal', 0x232528, 18);
    b.tube(0.088, 0.0915, 0.119, 0.017, 'poly', 0x3d6d78, 18);
    b.pin(0.05, 0.119, 0.018, 0.032, 0.008, 'metal', C.steel);
    b.prof([[-0.042, 0.014], [0.0, 0.01], [-0.012, -0.045], [-0.022, -0.094], [-0.058, -0.09], [-0.05, -0.03]], 0.03, 'poly', C.dark, 0.007);
    b.prof([[0.0, 0.006], [0.062, 0.006], [0.056, -0.022], [0.006, -0.022], [0.003, -0.017], [0.05, -0.017], [0.056, 0.002], [0, 0.002]], 0.01, 'metal', C.dark, 0.001);
    b.box(0.02, -0.006, 0, 0.005, 0.02, 0.006, 'metal', C.grey, 0.001, 0.25);
    b.prof([[0.062, 0.02], [0.132, 0.02], [0.132, -0.022], [0.062, -0.018]], 0.032, 'metal', 0x2b2d31);
    b.tube(-0.2, -0.05, 0.052, 0.0145, 'metal', C.dark, 12);
    b.prof([[-0.13, 0.076], [-0.25, 0.076], [-0.262, 0.06], [-0.262, -0.045], [-0.235, -0.045], [-0.17, 0.022], [-0.13, 0.03]], 0.036, 'poly', C.dark, 0.006);
    const mag = new Builder().prof([[0.066, 0.0], [0.128, 0.0], [0.13, -0.07], [0.142, -0.15], [0.08, -0.162], [0.068, -0.07]], 0.024, 'poly', 0x3a3c3e, 0.004);
    for (let i = 0; i < 3; i++) mag.box(0.1 + i * 0.004, -0.05 - i * 0.03, 0, 0.055, 0.005, 0.027, 'poly', C.black, 0.001);
    const slide = new Builder().box(-0.056, 0.08, 0, 0.018, 0.01, 0.046, 'metal', C.steel).box(0.07, 0.052, 0.0175, 0.05, 0.016, 0.002, 'metal', C.grey, 0);
    return model(b, { mag, slide, muzzle: v(0, 0.048, 0.665), eject: v(0.025, 0.055, 0.08), left: v(0, 0.016, 0.315), travel: 0.03 });
  },
  awp: () => {
    const b = new Builder();
    b.prof(
      [[-0.32, -0.062], [-0.32, 0.048], [-0.16, 0.05], [-0.07, 0.03], [0.02, 0.038], [0.4, 0.036], [0.42, 0.018], [0.4, 0.0], [0.17, -0.012], [0.05, -0.014], [0.0, -0.012], [-0.012, -0.05], [-0.026, -0.1], [-0.068, -0.094], [-0.075, -0.045], [-0.14, -0.035]],
      0.044, 'poly', C.olive, 0.009,
    );
    b.box(-0.327, -0.008, 0, 0.014, 0.112, 0.042, 'poly', C.black);
    b.prof([[-0.2, 0.052], [-0.09, 0.052], [-0.1, 0.066], [-0.2, 0.066]], 0.03, 'poly', C.oliveDark, 0.006);
    b.tube(-0.02, 0.24, 0.054, 0.0165, 'metal', C.steel, 16);
    b.tube(0.24, 0.8, 0.054, 0.0115, 'metal', C.dark, 14);
    b.tube(0.8, 0.88, 0.054, 0.0165, 'metal', C.steel, 14);
    for (const s of [-1, 1]) b.box(0.84, 0.054, s * 0.0155, 0.018, 0.012, 0.006, 'poly', C.black, 0);
    // luneta
    b.tube(-0.03, 0.2, 0.112, 0.0155, 'metal', C.black, 18);
    b.tube(0.19, 0.27, 0.112, 0.018, 'metal', C.black, 20, 0, 0.0285);
    b.tube(0.268, 0.276, 0.112, 0.025, 'poly', 0x35566e, 20);
    b.tube(-0.09, -0.028, 0.112, 0.024, 'metal', C.black, 20, 0, 0.018);
    b.tube(0.07, 0.11, 0.135, 0.011, 'metal', C.dark, 12);
    b.pin(0.09, 0.112, 0.014, 0.034, 0.011, 'metal', C.dark);
    for (const f of [0.015, 0.165]) b.box(f, 0.086, 0, 0.026, 0.036, 0.03, 'metal', C.dark);
    b.prof([[0.0, -0.01], [0.062, -0.01], [0.056, -0.036], [0.006, -0.036], [0.003, -0.031], [0.05, -0.031], [0.056, -0.014], [0, -0.014]], 0.01, 'metal', C.dark, 0.001);
    b.box(0.022, -0.02, 0, 0.005, 0.02, 0.006, 'metal', C.grey, 0.001, 0.25);
    for (const s of [-1, 1]) b.tube(0.34, 0.5, 0.004, 0.005, 'metal', C.dark, 8, s * 0.018);
    const mag = new Builder().prof([[0.075, -0.004], [0.155, -0.004], [0.155, -0.066], [0.078, -0.072]], 0.028, 'metal', C.dark, 0.004);
    const slide = new Builder().tube(-0.05, 0.05, 0.054, 0.0125, 'metal', C.silver, 14).pin(-0.02, 0.05, 0.008, 0.052, 0.005, 'metal', C.silver);
    slide.push(new SphereGeometry(0.011, 12, 10).translate(0.056, 0.046, 0.02), 'poly', C.black);
    return model(b, { mag, slide, muzzle: v(0, 0.054, 0.9), eject: v(0.03, 0.06, 0.05), left: v(0, 0.004, 0.27), right: v(0, -0.05, -0.02), travel: 0.075 });
  },
  mp9: () => {
    const b = new Builder();
    b.prof([[-0.09, 0.012], [0.2, 0.012], [0.215, 0.03], [0.215, 0.064], [0.19, 0.078], [-0.08, 0.078], [-0.09, 0.066]], 0.038, 'poly', 0x2c2e30, 0.007);
    b.box(0.06, 0.084, 0, 0.22, 0.01, 0.02, 'metal', C.dark);
    b.tube(0.2, 0.27, 0.046, 0.0085, 'metal', C.steel);
    b.tube(0.255, 0.285, 0.046, 0.013, 'metal', C.dark, 12);
    b.prof([[-0.028, 0.014], [0.03, 0.014], [0.018, -0.05], [0.014, -0.1], [-0.034, -0.1], [-0.036, -0.04]], 0.033, 'poly', 0x2c2e30, 0.007);
    b.prof([[0.14, 0.014], [0.185, 0.014], [0.178, -0.05], [0.15, -0.056]], 0.028, 'poly', 0x26282a, 0.007);
    b.prof([[0.03, 0.012], [0.1, 0.012], [0.094, -0.022], [0.036, -0.022], [0.034, -0.016], [0.086, -0.016], [0.092, 0.006], [0.03, 0.006]], 0.01, 'poly', C.black, 0.001);
    b.box(0.05, -0.002, 0, 0.005, 0.02, 0.006, 'metal', C.grey, 0.001, 0.25);
    b.tube(0.02, 0.07, 0.108, 0.018, 'metal', C.black, 16);
    b.tube(0.068, 0.071, 0.108, 0.0145, 'poly', 0x7d3d36, 16);
    b.box(0.045, 0.092, 0, 0.045, 0.01, 0.024, 'metal', C.dark);
    b.prof([[-0.09, 0.06], [-0.26, 0.058], [-0.27, 0.05], [-0.27, -0.03], [-0.255, -0.03], [-0.25, 0.04], [-0.09, 0.048]], 0.016, 'poly', C.black, 0.003);
    const mag = new Builder().prof([[-0.026, -0.09], [0.012, -0.09], [0.018, -0.2], [-0.02, -0.204]], 0.022, 'poly', C.black, 0.003);
    const slide = new Builder().box(0.1, 0.09, 0, 0.022, 0.012, 0.034, 'metal', C.grey);
    return model(b, { mag, slide, muzzle: v(0, 0.046, 0.3), eject: v(0.025, 0.055, 0.06), right: v(0, -0.04, 0), left: v(0, -0.016, 0.165), leftStyle: 'cup', travel: 0.03 });
  },
  mac10: () => {
    const b = new Builder();
    b.prof([[-0.085, 0.01], [0.175, 0.01], [0.175, 0.068], [-0.085, 0.068]], 0.042, 'metal', 0x34363a, 0.004);
    b.prof([[-0.08, 0.066], [0.17, 0.066], [0.165, 0.082], [-0.075, 0.082]], 0.034, 'metal', C.dark, 0.004);
    b.tube(0.175, 0.225, 0.042, 0.0115, 'metal', C.steel);
    b.tube(0.215, 0.33, 0.042, 0.0195, 'metal', 0x26282b, 16);
    for (let i = 0; i < 4; i++) b.tube(0.23 + i * 0.026, 0.234 + i * 0.026, 0.042, 0.0205, 'metal', C.black, 16);
    b.prof([[0.0, 0.012], [0.05, 0.012], [0.048, -0.105], [0.004, -0.105]], 0.034, 'metal', 0x34363a, 0.004);
    b.box(0.026, -0.05, 0, 0.046, 0.08, 0.037, 'poly', C.black, 0.004);
    b.prof([[0.05, 0.01], [0.112, 0.01], [0.108, -0.024], [0.054, -0.024], [0.052, -0.019], [0.102, -0.019], [0.106, 0.005], [0.05, 0.005]], 0.01, 'metal', C.dark, 0.001);
    b.box(0.07, -0.004, 0, 0.005, 0.02, 0.006, 'metal', C.grey, 0.001, 0.25);
    b.prof([[0.155, 0.012], [0.172, 0.012], [0.172, -0.06], [0.155, -0.06]], 0.024, 'poly', C.tan, 0.003);
    for (const s of [-1, 1]) b.tube(-0.2, -0.08, 0.034, 0.0035, 'metal', C.grey, 8, s * 0.017);
    b.box(-0.2, 0.01, 0, 0.006, 0.06, 0.04, 'metal', C.grey);
    b.box(0.165, 0.092, 0, 0.006, 0.018, 0.006, 'metal', C.grey, 0.001);
    b.box(-0.07, 0.092, 0, 0.006, 0.016, 0.018, 'metal', C.grey, 0.001);
    const mag = new Builder().prof([[0.008, -0.095], [0.044, -0.095], [0.044, -0.215], [0.008, -0.215]], 0.024, 'metal', C.dark, 0.003);
    const slide = new Builder().pin(0.05, 0.09, -0.006, 0.006, 0.008, 'metal', C.grey).box(0.05, 0.088, 0, 0.018, 0.018, 0.012, 'metal', C.grey);
    return model(b, { mag, slide, muzzle: v(0, 0.042, 0.34), eject: v(0.025, 0.045, 0.06), right: v(0, -0.048, 0.02), left: v(0, -0.028, 0.162), leftStyle: 'cup', travel: 0.045 });
  },
  glock: () => pistol({ slide: 0x24262a, frame: 0x1b1c1f, len: 0.185, h: 0.03, w: 0.026, barrel: 0.005, grip: 0x1b1c1f }),
  usp: () => pistol({ slide: 0x33363b, frame: 0x25272b, len: 0.19, h: 0.03, w: 0.028, barrel: 0.006, grip: 0x202225, silencer: true }),
  deagle: () => pistol({ slide: 0xb6b9bd, frame: 0x9da0a5, len: 0.255, h: 0.044, w: 0.034, barrel: 0.0, grip: 0x1b1b1d, heavy: true }),
  knife: () => {
    const b = new Builder();
    b.prof([[0.02, -0.012], [0.15, -0.014], [0.185, -0.004], [0.21, 0.012], [0.17, 0.02], [0.15, 0.015], [0.1, 0.017], [0.02, 0.017]], 0.0045, 'metal', C.silver, 0.0016);
    b.prof([[0.02, -0.0165], [0.15, -0.0175], [0.2, 0.006], [0.15, -0.012], [0.02, -0.0105]], 0.0015, 'metal', 0xe6e8ea, 0.0005);
    for (let i = 0; i < 5; i++) b.box(0.04 + i * 0.012, 0.018, 0, 0.005, 0.005, 0.0046, 'metal', C.grey, 0);
    b.box(0.014, 0.002, 0, 0.01, 0.05, 0.02, 'metal', C.dark);
    b.prof([[0.01, -0.015], [0.01, 0.016], [-0.05, 0.019], [-0.105, 0.015], [-0.112, -0.012], [-0.09, -0.018], [-0.05, -0.013]], 0.024, 'poly', C.black, 0.006);
    for (let i = 0; i < 5; i++) b.box(-0.015 - i * 0.018, 0.001, 0, 0.005, 0.032, 0.0255, 'poly', 0x2c2c2e, 0.001);
    b.box(-0.112, 0.001, 0, 0.01, 0.03, 0.02, 'metal', C.steel);
    return model(b, { muzzle: v(0, 0, 0.2), right: v(0, 0, -0.045), left: v(-0.2, -0.12, 0.05), leftStyle: 'none' });
  },
  he: () => {
    const b = new Builder();
    b.push(new SphereGeometry(0.032, 20, 14).scale(1, 1.18, 1), 'poly', C.olive);
    b.push(new CylinderGeometry(0.0328, 0.0328, 0.008, 20), 'poly', 0xd0b03c);
    return nadeTop(b, 0.038);
  },
  flash: () => {
    const b = new Builder();
    b.push(new CylinderGeometry(0.022, 0.022, 0.092, 6), 'metal', 0x8b9096);
    b.push(new CylinderGeometry(0.0235, 0.0235, 0.012, 20).translate(0, 0.03, 0), 'poly', 0x3f7fb8);
    b.push(new CylinderGeometry(0.0235, 0.0235, 0.012, 20).translate(0, -0.03, 0), 'poly', 0x3f7fb8);
    for (let i = 0; i < 6; i++) {
      const a = ((i + 0.5) / 6) * Math.PI * 2;
      b.push(new CylinderGeometry(0.005, 0.005, 0.003, 8).rotateX(Math.PI / 2).rotateY(a).translate(Math.sin(a) * 0.0195, 0, Math.cos(a) * 0.0195), 'poly', C.black);
    }
    return nadeTop(b, 0.05);
  },
  smoke: () => {
    const b = new Builder();
    b.push(new CylinderGeometry(0.026, 0.026, 0.1, 22), 'poly', 0x6f7a62);
    b.push(new CylinderGeometry(0.0266, 0.0266, 0.014, 22).translate(0, 0.02, 0), 'poly', 0xe8e4d8);
    b.push(new CylinderGeometry(0.0272, 0.0272, 0.005, 22).translate(0, 0.046, 0), 'metal', C.grey);
    b.push(new CylinderGeometry(0.0272, 0.0272, 0.005, 22).translate(0, -0.047, 0), 'metal', C.grey);
    return nadeTop(b, 0.054);
  },
  c4: () => {
    const b = new Builder();
    for (let i = -1; i <= 1; i++) b.box(0, 0, i * 0.052, 0.17, 0.045, 0.049, 'poly', 0xbfa676, 0.006);
    for (const f of [-0.055, 0.055]) b.box(f, 0, 0, 0.016, 0.049, 0.162, 'poly', C.black, 0.002);
    b.box(0.0, 0.03, -0.012, 0.09, 0.018, 0.105, 'poly', 0x2a2d30, 0.004);
    b.box(0.022, 0.041, -0.012, 0.028, 0.003, 0.08, 'poly', 0x6a1f18, 0);
    for (let r = 0; r < 2; r++) for (let k = 0; k < 4; k++) b.box(-0.008 - r * 0.02, 0.041, -0.046 + k * 0.022, 0.013, 0.005, 0.015, 'poly', 0x8d9298, 0.001);
    b.push(new SphereGeometry(0.0055, 10, 8).translate(0.052, 0.04, -0.03), 'poly', 0xff3524);
    for (const [c, o] of [[0xb03022, 0], [0x2f5fa8, 0.012], [0xd0b03c, 0.024]] as const) {
      const g = new CapsuleGeometry(0.0024, 0.075, 3, 6);
      g.rotateX(Math.PI / 2 + 0.3);
      g.rotateY(0.5 - o * 20);
      g.translate(0.055 + o * 0.4, 0.032, 0.03 - o);
      b.push(g, 'poly', c);
    }
    return model(b, { right: v(0.085, -0.012, -0.03), left: v(-0.085, -0.012, -0.03), leftStyle: 'cup', muzzle: v(0, 0, 0) });
  },
};

function pistol(o: { slide: number; frame: number; len: number; h: number; w: number; barrel: number; grip: number; silencer?: boolean; heavy?: boolean }): WeaponModel {
  const b = new Builder();
  const L = o.len;
  const y0 = 0.028;
  b.prof([[-0.035, 0.012], [L - 0.05, 0.012], [L - 0.045, y0], [-0.04, y0]], o.w * 0.92, 'poly', o.frame, 0.003);
  const k = o.heavy ? 1.16 : 1;
  b.prof([[-0.034, 0.016], [0.014 * k, 0.014], [0.004 * k, -0.04 * k], [-0.004, -0.098 * k], [-0.05 * k, -0.094 * k], [-0.042 * k, -0.03 * k]], o.w * 1.05, 'poly', o.grip, 0.006);
  for (let i = 0; i < 4; i++) b.box(-0.022 - i * 0.003, -0.02 - i * 0.017, 0, 0.034, 0.004, o.w * 1.09, 'poly', C.black, 0.001);
  b.prof([[0.012, 0.012], [0.068, 0.012], [0.062, -0.022], [0.02, -0.022], [0.018, -0.017], [0.056, -0.017], [0.062, 0.007], [0.012, 0.007]], 0.011, 'poly', o.frame, 0.001);
  b.box(0.034, -0.003, 0, 0.005, 0.02, 0.006, 'metal', C.grey, 0.001, 0.22);
  b.box(-0.036, 0.034, 0, 0.012, 0.02, 0.01, 'metal', C.dark);
  if (o.heavy) {
    // Desert Eagle: trójkątna, masywna lufa zintegrowana ze szkieletem.
    b.prof([[0.09, 0.026], [L, 0.026], [L, 0.062], [L - 0.012, 0.073], [0.09, 0.073]], o.w * 0.92, 'metal', o.slide, 0.007);
    b.tube(L - 0.002, L + 0.002, 0.05, 0.0095, 'poly', C.black, 14);
    b.box(L * 0.7, 0.076, 0, 0.09, 0.006, 0.014, 'metal', o.frame);
  } else {
    b.tube(L - 0.04, L + 0.002, y0 + o.h * 0.5, 0.0075, 'metal', C.grey, 12);
    b.box(L - 0.062, 0.006, 0, 0.05, 0.012, o.w * 0.7, 'poly', o.frame);
  }
  const s = new Builder();
  const end = o.heavy ? 0.092 : L;
  const top = y0 + o.h;
  s.prof([[-0.045, y0], [end, y0], [end, top - 0.006], [end - 0.008, top], [-0.045, top]], o.w, 'metal', o.slide, 0.003);
  for (let i = 0; i < 5; i++) s.box(-0.036 + i * 0.007, y0 + o.h * 0.5, 0, 0.003, o.h * 0.75, o.w + 0.0015, 'metal', C.dark, 0);
  s.box(0.06, top - 0.006, o.w * 0.4, 0.034, 0.012, 0.007, 'metal', C.black, 0);
  s.box(-0.036, top + 0.004, -0.007, 0.007, 0.008, 0.006, 'metal', C.black, 0);
  s.box(-0.036, top + 0.004, 0.007, 0.007, 0.008, 0.006, 'metal', C.black, 0);
  s.box(-0.0395, top + 0.004, -0.007, 0.001, 0.003, 0.003, 'poly', 0xf2f2ea, 0);
  s.box(-0.0395, top + 0.004, 0.007, 0.001, 0.003, 0.003, 'poly', 0xf2f2ea, 0);
  (o.heavy ? b : s).box(L - 0.012, top + 0.004, 0, 0.008, 0.008, 0.004, 'metal', C.black, 0);
  let muzzle = L + 0.01;
  if (o.silencer) {
    b.tube(L, L + 0.15, y0 + o.h * 0.5, 0.0165, 'metal', 0x202225, 18);
    b.tube(L + 0.148, L + 0.152, y0 + o.h * 0.5, 0.007, 'poly', C.black, 12);
    for (const f of [0.01, 0.13]) b.tube(L + f, L + f + 0.006, y0 + o.h * 0.5, 0.0174, 'metal', C.grey, 18);
    muzzle = L + 0.16;
  }
  const mag = new Builder().prof([[-0.014, -0.02], [-0.004, -0.096 * k], [-0.048 * k, -0.093 * k], [-0.038, -0.02]], o.w * 0.72, 'metal', C.steel, 0.002).box(-0.026 * k, -0.1 * k, 0, 0.05 * k, 0.008, o.w * 0.95, 'poly', C.black);
  return model(b, { mag, slide: s, muzzle: v(0, y0 + o.h * 0.5, muzzle), eject: v(0.02, top, 0.055), right: v(0, -0.036, -0.018), left: v(-0.012, -0.048, -0.004), leftStyle: 'cup', travel: 0.034 });
}

function nadeTop(b: Builder, y: number): WeaponModel {
  b.push(new CylinderGeometry(0.0095, 0.012, 0.022, 12).translate(0, y + 0.008, 0), 'metal', C.grey);
  b.box(-0.012, y + 0.02, 0, 0.036, 0.004, 0.012, 'metal', C.silver, 0.001);
  b.box(-0.031, y - 0.012, 0, 0.004, 0.064, 0.012, 'metal', C.silver, 0.001, -0.12);
  return model(b, { right: v(0, 0, -0.004), left: v(-0.03, y + 0.02, 0), leftStyle: 'none', muzzle: v(0, 0, 0.05) });
}

export function createWeaponModel(id: WeaponId): WeaponModel {
  return FACTORY[id]();
}

/** Jedna scalona siatka na broń — do modeli zewnętrznych i przedmiotów na ziemi (instancing). */
const worldCache = new Map<WeaponId, BufferGeometry>();
export function worldWeaponGeometry(id: WeaponId): BufferGeometry {
  let g = worldCache.get(id);
  if (!g) {
    const m = createWeaponModel(id);
    const list: BufferGeometry[] = [];
    for (const grp of [m.body, m.mag, m.slide])
      for (const o of grp.children) if (o instanceof Mesh) list.push(o.geometry as BufferGeometry);
    g = mergeAll(list);
    worldCache.set(id, g);
  }
  return g;
}

/** Dłoń w rękawicy zaciśnięta na uchwycie wzdłuż osi Y; `side` 1 = prawa, -1 = lewa. */
export function createHand(side: 1 | -1, glove: number, sleeve: number): Group {
  const parts: BufferGeometry[] = [];
  const add = (g: BufferGeometry, c: number): void => void parts.push(paint(g, c));
  const seg = (a: Vector3, b: Vector3, r: number, c: number): void => {
    const d = b.clone().sub(a);
    const g = new CapsuleGeometry(r, d.length(), 4, 10);
    g.applyMatrix4(new Matrix4().compose(a.clone().addScaledVector(d, 0.5), new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), d.clone().normalize()), new Vector3(1, 1, 1)));
    add(g, c);
  };
  const S = side;
  const p = (x: number, y: number, z: number): Vector3 => new Vector3(x * S, y, z);
  // śródręcze
  const palm = new RoundedBoxGeometry(0.03, 0.088, 0.078, 3, 0.012);
  palm.rotateY(-0.25 * S);
  palm.translate(0.03 * S, -0.004, 0.012);
  add(palm, glove);
  const knuckle = new RoundedBoxGeometry(0.016, 0.082, 0.028, 2, 0.007);
  knuckle.translate(0.041 * S, 0.0, -0.022);
  add(knuckle, 0x2a2b2e);
  // palce owinięte wokół chwytu
  for (let i = 0; i < 4; i++) {
    const y = 0.03 - i * 0.0215;
    const r = i === 3 ? 0.0088 : 0.0102;
    seg(p(0.034, y, -0.02), p(0.014, y - 0.001, -0.044), r, glove);
    seg(p(0.014, y - 0.001, -0.044), p(-0.02, y - 0.002, -0.037), r * 0.96, glove);
    seg(p(-0.02, y - 0.002, -0.037), p(-0.03, y - 0.002, -0.014), r * 0.9, glove);
  }
  // kciuk
  seg(p(0.02, 0.026, 0.036), p(-0.014, 0.044, 0.018), 0.0125, glove);
  seg(p(-0.014, 0.044, 0.018), p(-0.028, 0.042, -0.014), 0.0108, glove);
  // nadgarstek, mankiet i przedramię
  seg(p(0.032, -0.012, 0.04), p(0.05, -0.03, 0.09), 0.027, glove);
  seg(p(0.047, -0.027, 0.084), p(0.053, -0.033, 0.1), 0.0315, 0x2a2b2e);
  const a = p(0.056, -0.038, 0.11);
  const e = p(0.115, -0.16, 0.42);
  const d = e.clone().sub(a);
  const arm = new CylinderGeometry(0.058, 0.036, d.length(), 16, 1);
  arm.applyMatrix4(new Matrix4().compose(a.clone().addScaledVector(d, 0.5), new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), d.clone().normalize()), new Vector3(1, 1, 1)));
  add(arm, sleeve);
  for (const t of [0.04, 0.09, 0.3, 0.36]) {
    const fold = new CylinderGeometry(0.0395 + t * 0.055, 0.0385 + t * 0.055, 0.012, 16, 1);
    fold.applyMatrix4(new Matrix4().compose(a.clone().addScaledVector(d, t), new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), d.clone().normalize()), new Vector3(1, 1, 1)));
    add(fold, new Color(sleeve).multiplyScalar(0.72).getHex());
  }
  const g = new Group();
  g.add(new Mesh(mergeAll(parts), weaponMaterials().poly));
  return g;
}

export function disposeGroup(g: Group): void {
  g.traverse((o) => {
    if (o instanceof Mesh) (o.geometry as BufferGeometry).dispose();
  });
}

