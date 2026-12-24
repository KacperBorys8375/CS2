/**
 * Dłonie w rękawicach: jedna siatka z funkcji odległości, zginana szkieletem (4 palce po 3 paliczki, kciuk, przedramię).
 * Układ prawej dłoni: palce wzdłuż −Z, wnętrze dłoni ku −X, kciuk po stronie +Y, początek przy kostkach.
 * Lewa dłoń to lustro prawej (skala x = −1), więc geometria powstaje tylko raz na drużynę.
 */
import { Bone, BufferAttribute, BufferGeometry, Color, Group, Matrix4, MeshDepthMaterial, Quaternion, Skeleton, SkinnedMesh, Uint8BufferAttribute, Vector3, type Mesh } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Rng } from '../../engine/math';
import { meshSdf, sdEllipsoid, sdLimb, smax, smin } from '../../engine/SdfMesh';
import type { Team } from '../../map/MapData';
import { GLOVE_LOOKS, HAND_EXTENT } from './Gloves';
import { TEX, handMaterial, handPaint, type Surf } from './Materials';
import { watchMesh } from './Watch';

const D = Math.PI / 180;

/** Kąty w stopniach. Palec: [kostka, środkowy, końcowy, odchylenie w stronę kciuka]; kciuk: [zgięcie, odwiedzenie, środkowy, końcowy]. */
export interface HandPose {
  f: [number, number, number, number][];
  t: [number, number, number, number];
}

interface Finger {
  /** Położenie kostki w układzie dłoni. */
  at: [number, number, number];
  len: [number, number, number];
  /** Promienie w stawach i na czubku. */
  r: [number, number, number, number];
}
export const FINGERS: Finger[] = [
  { at: [0.0015, 0.0305, 0.003], len: [0.044, 0.0265, 0.022], r: [0.0104, 0.0094, 0.0087, 0.0077] },
  { at: [0.0035, 0.01, -0.001], len: [0.048, 0.0305, 0.023], r: [0.0106, 0.0096, 0.0089, 0.0079] },
  { at: [0.0025, -0.0106, 0.003], len: [0.045, 0.0285, 0.023], r: [0.0102, 0.0092, 0.0085, 0.0075] },
  { at: [-0.0015, -0.0295, 0.0115], len: [0.0355, 0.022, 0.0205], r: [0.0092, 0.0084, 0.0078, 0.0069] },
];
export const THUMB: Finger = { at: [-0.0075, 0.0215, 0.0665], len: [0.043, 0.033, 0.0265], r: [0.0148, 0.0119, 0.0109, 0.0093] };
/** Kierunek kciuka w spoczynku i strona, w którą się zgina. */
const THUMB_DIR = new Vector3(-0.56, 0.6, -0.57).normalize();
const THUMB_CURL = new Vector3(0.62, -0.72, -0.2);
export const WRIST = new Vector3(0, -0.002, 0.1);

/** Poza, w której powstaje siatka: palce lekko zgięte i rozsunięte, żeby się nie zlewały. */
const REST: HandPose = { f: [[24, 34, 22, 13], [24, 34, 22, 3], [24, 34, 22, -8], [24, 34, 22, -20]], t: [0, 0, 6, 8] };

const thumbBase = ((): Quaternion => {
  const z = THUMB_DIR.clone().negate();
  const c = THUMB_CURL.clone().addScaledVector(THUMB_DIR, -THUMB_CURL.dot(THUMB_DIR)).normalize();
  const x = c.negate();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, new Vector3().crossVectors(z, x), z));
})();

const qa = new Quaternion();
const qb = new Quaternion();
const AX = new Vector3(1, 0, 0);
const AY = new Vector3(0, 1, 0);

/** Obrót lokalny stawu `j` (0–2) palca `i` (4 = kciuk). */
export function jointQuat(p: HandPose, i: number, j: number, out: Quaternion): Quaternion {
  if (i < 4) {
    const a = p.f[i];
    out.setFromAxisAngle(AY, a[j] * D);
    if (j === 0) out.premultiply(qa.setFromAxisAngle(AX, a[3] * D));
    return out;
  }
  const t = p.t;
  if (j === 0) return out.copy(thumbBase).multiply(qa.setFromAxisAngle(AX, t[1] * D)).multiply(qb.setFromAxisAngle(AY, t[0] * D));
  return out.setFromAxisAngle(AY, t[j + 1] * D);
}

/** Położenia stawów i czubka palca dla pozy (układ dłoni). */
export function fingerJoints(p: HandPose, i: number): Vector3[] {
  const fg = i < 4 ? FINGERS[i] : THUMB;
  const pts = [new Vector3(...fg.at)];
  const q = new Quaternion();
  const l = new Quaternion();
  for (let j = 0; j < 3; j++) {
    q.multiply(jointQuat(p, i, j, l));
    pts.push(new Vector3(0, 0, -fg.len[j]).applyQuaternion(q).add(pts[j]));
  }
  return pts;
}

const REST_J = [0, 1, 2, 3, 4].map((i) => fingerJoints(REST, i));

// --- powierzchnia -------------------------------------------------------------------------

/** Strona grzbietowa paliczka `j` palca `i` w pozie spoczynkowej. */
const DORSAL: Vector3[][] = [0, 1, 2, 3, 4].map((i) => {
  const q = new Quaternion(), l = new Quaternion();
  return [0, 1, 2].map((j) => {
    q.multiply(jointQuat(REST, i, j, l));
    return new Vector3(1, 0, 0).applyQuaternion(q);
  });
});

/** Zlane kapsuły w płaskiej tablicy — mesher pyta o odległość setki tysięcy razy. */
class Blob {
  private readonly d: number[] = [];
  private n = 0;
  private cx = 0;
  private cy = 0;
  private cz = 0;
  private cr = 0;

  limb(ax: number, ay: number, az: number, bx: number, by: number, bz: number, r0: number, r1: number, k: number): this {
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    this.d.push(ax, ay, az, dx, dy, dz, 1 / Math.max(1e-12, dx * dx + dy * dy + dz * dz), r0, r1 - r0, k);
    this.n++;
    return this;
  }
  /** Kula otaczająca do szybkiego odrzucania. */
  done(): this {
    const lo = [9, 9, 9], hi = [-9, -9, -9];
    const each = (f: (x: number, y: number, z: number, r: number) => void): void => {
      for (let i = 0; i < this.n * 10; i += 10) {
        const o = this.d;
        f(o[i], o[i + 1], o[i + 2], o[i + 7]);
        f(o[i] + o[i + 3], o[i + 1] + o[i + 4], o[i + 2] + o[i + 5], o[i + 7] + o[i + 8]);
      }
    };
    each((x, y, z) => [x, y, z].forEach((v, a) => {
      lo[a] = Math.min(lo[a], v);
      hi[a] = Math.max(hi[a], v);
    }));
    this.cx = (lo[0] + hi[0]) / 2;
    this.cy = (lo[1] + hi[1]) / 2;
    this.cz = (lo[2] + hi[2]) / 2;
    each((x, y, z, r) => void (this.cr = Math.max(this.cr, Math.hypot(x - this.cx, y - this.cy, z - this.cz) + r)));
    return this;
  }
  at(x: number, y: number, z: number): number {
    const ux = x - this.cx, uy = y - this.cy, uz = z - this.cz;
    const far = Math.sqrt(ux * ux + uy * uy + uz * uz) - this.cr;
    if (far > 0.02) return far;
    const o = this.d;
    let d = 1;
    for (let i = 0, e = this.n * 10; i < e; i += 10) {
      const px = x - o[i], py = y - o[i + 1], pz = z - o[i + 2];
      let t = (px * o[i + 3] + py * o[i + 4] + pz * o[i + 5]) * o[i + 6];
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const qx = px - o[i + 3] * t, qy = py - o[i + 4] * t, qz = pz - o[i + 5] * t;
      const v = Math.sqrt(qx * qx + qy * qy + qz * qz) - o[i + 7] - o[i + 8] * t;
      const k = o[i + 9];
      const h = d - v > k || v - d > k ? 0 : (k - Math.abs(d - v)) / k;
      d = (d < v ? d : v) - h * h * k * 0.25;
    }
    return d;
  }
}

const DIGITS: Blob[] = REST_J.map((p, i) => {
  const r = (i < 4 ? FINGERS[i] : THUMB).r;
  const b = new Blob();
  for (let j = 0; j < 3; j++) {
    const a = p[j], c = p[j + 1];
    const cut = j === 2 ? 1 - 0.0068 / a.distanceTo(c) : 1;
    const n = DORSAL[i][j];
    /** Punkt na osi paliczka odsunięty w stronę grzbietu o `o`. */
    const at = (t: number, o: number): [number, number, number] => [a.x + (c.x - a.x) * t + n.x * o, a.y + (c.y - a.y) * t + n.y * o, a.z + (c.z - a.z) * t + n.z * o];
    // Trzon węższy od stawów; opuszki po stronie wnętrza dłoni rozdziela zgięcie na stawie.
    b.limb(...at(0, 0), ...at(cut, 0), r[j] * (j === 0 ? 0.98 : 0.93), r[j + 1] * (j === 2 ? 1.02 : 0.93), 0.004);
    if (j > 0) b.limb(...at(0, 0.0004), ...at(0, 0.0004), r[j] * 1.02, r[j] * 1.02, 0.0035);
    const from = j === 0 ? 0.45 : 0.3, to = j === 2 ? 0.66 : 0.72;
    b.limb(...at(from, -r[j] * 0.24), ...at(to, -r[j] * 0.24), r[j] * 0.84, r[j + 1] * (j === 2 ? 0.94 : 0.86), 0.003);
  }
  return b.done();
});

/** Śródręcze bez kciuka — tym dłoń opiera się o broń. */
export const PALM = palmBones(new Blob()).done();
function palmBones(b: Blob): Blob {
  for (const { at: a } of FINGERS) b.limb(a[0] * 0.4 + 0.0005, a[1] * 0.62 - 0.001, 0.076, a[0], a[1], a[2] + 0.004, 0.0156, 0.0128, 0.013);
  return b.limb(-0.0062, -0.0205, 0.071, -0.0058, -0.0275, 0.034, 0.0155, 0.0132, 0.012);
}
/** Kłąb kciuka i błona między kciukiem a palcem wskazującym. */
const FLESH = ((): Blob => {
  const b = palmBones(new Blob());
  const t = REST_J[4];
  b.limb(t[0].x + 0.001, t[0].y - 0.006, t[0].z + 0.004, t[1].x, t[1].y, t[1].z, 0.0178, 0.014, 0.014);
  b.limb((t[1].x + t[0].x) / 2 + 0.002, (t[1].y + t[0].y) / 2, (t[1].z + t[0].z) / 2, 0.0005, 0.0305, 0.02, 0.0098, 0.0092, 0.016);
  return b.done();
})();

/** Położenie szczytów kostek wzdłuż palców: łuk przez cztery nasady, y od małego do wskazującego. */
function knuckleLine(y: number): number {
  let i = 0;
  while (i < 2 && y < FINGERS[i + 1].at[1]) i++;
  const a = FINGERS[i].at, b = FINGERS[i + 1].at;
  return a[2] + ((b[2] - a[2]) * (y - a[1])) / (b[1] - a[1]);
}
/** Garby kostek pod materiałem. */
const KNUCKLES = ((): Blob => {
  const b = new Blob();
  for (const { at: a, r } of FINGERS) b.limb(a[0] + 0.0035, a[1], a[2] + 0.007, a[0] + 0.0035, a[1], a[2] - 0.001, r[0] * 0.8, r[0] * 0.82, 0.005);
  return b.done();
})();

/** Nadgarstek i mankiet: walce eliptyczne wzdłuż Z. */
function wristSdf(x: number, y: number, z: number): number {
  const ry = 0.0285, rx = 0.0212;
  const u = (x - WRIST.x) / rx, v = (y - WRIST.y) / ry;
  return smax((Math.sqrt(u * u + v * v) - 1) * rx * 0.93, Math.abs(z - 0.103) - 0.034, 0.006);
}
function cuffSdf(x: number, y: number, z: number): number {
  const ry = 0.0322, rx = 0.0248;
  const u = (x - WRIST.x) / rx, v = (y - WRIST.y) / ry;
  return smax((Math.sqrt(u * u + v * v) - 1) * rx * 0.93, Math.abs(z - 0.1055) - 0.0135, 0.004);
}

function handSdf(x: number, y: number, z: number): number {
  let fingers = 1;
  if (z < 0.045) for (let i = 0; i < 4; i++) fingers = Math.min(fingers, DIGITS[i].at(x, y, z));
  let d = FLESH.at(x, y, z);
  // Zagłębienie we wnętrzu dłoni.
  if (d < 0.02) d = smax(d, -sdEllipsoid(x, y, z, -0.0228, -0.002, 0.04, 0.0095, 0.02, 0.03), 0.012);
  if (z > 0.03) d = smin(d, wristSdf(x, y, z), 0.018);
  d = smin(d, fingers, 0.0085);
  d = smin(d, DIGITS[4].at(x, y, z), 0.009);
  if (z < 0.04) d = smin(d, KNUCKLES.at(x, y, z), 0.005);
  if (z > 0.06) d = smin(d, cuffSdf(x, y, z), 0.0025);
  // Materiał ściągnięty rzepem marszczy się na nadgarstku nierównymi, krótkimi fałdami.
  if (z > 0.05 && z < 0.1 && d < 0.02) {
    const k = 1 - Math.abs(z - 0.078) / 0.028;
    if (k > 0) d -= 0.0016 * k * Math.pow(1 - Math.abs(Math.sin(z * 330 + Math.sin(y * 95 + x * 60) * 1.7 + x * 40)), 2) - 0.0005 * k;
  }
  return d;
}

export interface GloveStyle {
  back: Surf;
  palm: Surf;
  pad: Surf;
  cuff: Surf;
  sleeve: Surf;
  hem: Surf;
  /** To, co wystaje spod mankietu rękawa. */
  inner: Surf;
}
export const GLOVES: Record<Team, GloveStyle> = {
  CT: {
    back: { c: 0x2c2e31, r: 0.88, m: 0, t: TEX.cloth, w: 0 }, palm: { c: 0x222427, r: 0.58, m: 0, t: TEX.leather, w: 0 }, pad: { c: 0x1a1c1f, r: 0.46, m: 0, t: TEX.rubber, w: 0.3 },
    cuff: { c: 0x202329, r: 0.8, m: 0, t: TEX.cloth, w: 0 }, sleeve: { c: 0x353c47, r: 0.93, m: 0, t: TEX.cloth, w: 0 }, hem: { c: 0x2f353f, r: 0.93, m: 0, t: TEX.cloth, w: 0 },
    inner: { c: 0x17191c, r: 0.95, m: 0, t: TEX.cloth, w: 0 },
  },
  T: {
    back: { c: 0x75664c, r: 0.92, m: 0, t: TEX.cloth, w: 0 }, palm: { c: 0x3d2f22, r: 0.55, m: 0, t: TEX.leather, w: 0 }, pad: { c: 0x33281d, r: 0.5, m: 0, t: TEX.leather, w: 0.3 },
    cuff: { c: 0x352b1f, r: 0.62, m: 0, t: TEX.leather, w: 0 }, sleeve: { c: 0x6d3b2a, r: 0.95, m: 0, t: TEX.plaid, w: 0 }, hem: { c: 0x73422f, r: 0.95, m: 0, t: TEX.plaid, w: 0 },
    inner: { c: 0x5b5648, r: 0.95, m: 0, t: TEX.cloth, w: 0 },
  },
};

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const seg = new Vector3();
const rel = new Vector3();

/** Odległość do palca i udział kolejnych paliczków [dłoń, 1, 2, 3]. */
function fingerWeights(x: number, y: number, z: number, i: number, out: number[]): number {
  const p = REST_J[i];
  let best = 1;
  for (let j = 0; j < 3; j++) best = Math.min(best, sdLimb(x, y, z, p[j].x, p[j].y, p[j].z, p[j + 1].x, p[j + 1].y, p[j + 1].z, 0, 0));
  const soft = i < 4 ? [0.011, 0.0068, 0.006] : [0.016, 0.0095, 0.0075];
  const t: number[] = [];
  for (let j = 0; j < 3; j++) {
    // Płaszczyzna dwusieczna stawu.
    const prev = j === 0 ? (i < 4 ? seg.set(0, 0, -1) : seg.copy(THUMB_DIR)) : seg.copy(p[j]).sub(p[j - 1]).normalize();
    const n = rel.copy(p[j + 1]).sub(p[j]).normalize().add(prev).normalize();
    const s = (x - p[j].x) * n.x + (y - p[j].y) * n.y + (z - p[j].z) * n.z;
    t.push(smooth(-soft[j], soft[j], s - (j === 0 && i < 4 ? 0.004 : 0)));
  }
  out[0] = 1 - t[0];
  out[1] = t[0] * (1 - t[1]);
  out[2] = t[0] * t[1] * (1 - t[2]);
  out[3] = t[0] * t[1] * t[2];
  return best;
}

/** Kości: 0 dłoń, 1–12 palce, 13–15 kciuk, 16 przedramię. */
const ARM = 16;

/** Wagi kości w punkcie dłoni; `near` dostaje najbliższy palec, odległość od jego osi i udziały paliczków. */
function handSkin(x: number, y: number, z: number, index: number[], weight: number[], near?: number[]): void {
  const w = [0, 0, 0, 0], tw = [0, 0, 0, 0];
  let bi = 0, bd = 1;
  for (let i = 0; i < 4; i++) {
    const d = Math.hypot(x - REST_J[i][1].x, y - REST_J[i][1].y, z - REST_J[i][1].z) > 0.09 ? 1 : fingerWeights(x, y, z, i, w);
    if (d < bd) {
      bd = d;
      bi = i;
    }
  }
  fingerWeights(x, y, z, bi, w);
  const td = fingerWeights(x, y, z, 4, tw) - 0.003;
  near?.push(...(td < bd ? [4, td, ...tw] : [bi, bd, ...w]));
  // Błona między kciukiem a dłonią przechodzi płynnie, żeby skóra się nie rwała.
  const s = smooth(-0.013, 0.013, bd - td);
  const arm = smooth(0.078, 0.112, z);
  const all = new Float32Array(ARM + 1);
  for (let k = 1; k < 4; k++) {
    all[bi * 3 + k] = w[k] * (1 - s) * (1 - arm);
    all[12 + k] = tw[k] * s * (1 - arm);
  }
  all[0] = (w[0] * (1 - s) + tw[0] * s) * (1 - arm);
  all[ARM] = arm;
  for (let k = 0; k < 4; k++) {
    let m = 0;
    for (let i = 1; i <= ARM; i++) if (all[i] > all[m]) m = i;
    index[k] = m;
    weight[k] = all[m];
    all[m] = 0;
  }
}

const ZONES = ['back', 'palm', 'pad', 'cuff', 'sleeve', 'hem', 'inner'] as const;
type Zone = (typeof ZONES)[number];
/** Strefa `s` przechodząca w `to` z udziałem `mix` — miękkie granice, bo barwa siedzi w wierzchołkach. */
interface Paint {
  s: Zone;
  to?: Zone;
  mix?: number;
  /** Materiał mankietu nachodzący na resztę. */
  cover?: number;
  /** Krawędziowość: poniżej 0,5 zagłębienie, powyżej grzbiet. */
  e: number;
  /** Odległość ze znakiem od szwu wzdłuż ręki, od szwu dookoła niej i odległość ze znakiem od najbliższego stawu palca (m). */
  seam?: [number, number, number];
}
/** Bryła dłoni albo rękawa z opisem każdego wierzchołka. `uv` zastępuje rozwinięcie dłoni. */
interface Piece {
  geo: BufferGeometry;
  paints: Paint[];
  uv?: number[];
}
const FAR: [number, number, number] = [0.03, 0.03, 0.03];

/**
 * Sztywna nakładka z własną, gęstszą siatką: ochraniacz, listwa, rzep. `on` podaje punkt powierzchni i kierunek na zewnątrz, `h` grubość.
 * Skrajny rząd chowa się pod powierzchnię, więc brzeg jest wyraźnym uskokiem, a nie plamą koloru.
 */
function shell(nu: number, nv: number, on: (u: number, v: number, p: Vector3, n: Vector3) => void, h: (u: number, v: number) => number, zone: Zone, bone: number | null, uv?: (u: number, v: number) => [number, number]): Piece {
  const line = (i: number, n: number): number => (i === 0 ? 0 : i === n ? 1 : i === 1 ? 0.02 : i === n - 1 ? 0.98 : 0.02 + (0.96 * (i - 1)) / (n - 2));
  const pos: number[] = [], si: number[] = [], sw: number[] = [], idx: number[] = [], paints: Paint[] = [], uvs: number[] = [];
  const p = new Vector3(), n = new Vector3(), out = new Vector3();
  for (let j = 0; j <= nv; j++)
    for (let i = 0; i <= nu; i++) {
      const u = line(i, nu), v = line(j, nv);
      on(u, v, p, n);
      const rim = Math.min(i, nu - i, j, nv - j);
      p.addScaledVector(n, rim === 0 ? -0.0008 : h(u, v) * (rim === 1 ? 0.8 : 1));
      if (i === nu >> 1 && j === nv >> 1) out.copy(n);
      pos.push(p.x, p.y, p.z);
      const a = [bone ?? 0, 0, 0, 0], w = [1, 0, 0, 0];
      if (bone === null) handSkin(p.x, p.y, p.z, a, w);
      si.push(...a);
      sw.push(...w);
      paints.push({ s: zone, e: rim === 0 ? 0.1 : rim === 1 ? 0.86 : 0.5, seam: FAR });
      if (uv) uvs.push(...uv(u, v));
    }
  const m = nu + 1;
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const a = j * m + i;
      idx.push(a, a + 1, a + m + 1, a, a + m + 1, a + m);
    }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mid = (nv >> 1) * m + (nu >> 1);
  if (rel.fromBufferAttribute(geo.getAttribute('normal'), mid).dot(out) < 0) {
    geo.setIndex(idx.reverse());
    geo.computeVertexNormals();
  }
  geo.setAttribute('skinIndex', new BufferAttribute(new Uint16Array(si), 4));
  geo.setAttribute('skinWeight', new BufferAttribute(new Float32Array(sw), 4));
  return { geo, paints, uv: uv && uvs };
}
/** Wychodzi z wnętrza dłoni w kierunku `n`, aż trafi na powierzchnię. */
function climb(p: Vector3, n: Vector3): void {
  for (let k = 0; k < 24; k++) {
    const d = handSdf(p.x, p.y, p.z);
    if (d > -0.00005) return;
    p.addScaledVector(n, Math.max(0.0003, -d * 0.8));
  }
}

/** Ochraniacz kostek, listwy na palcach i pasek rzepu. */
function armour(): { hard: Piece[]; strap: Piece } {
  const hard = [
    shell(26, 9, (u, v, p, n) => {
      const y = 0.0365 - u * 0.0725;
      // Brzeg wycięty między kostkami, jak w odlewanym ochraniaczu.
      const wave = 0.0022 * Math.cos((y - 0.01) * (Math.PI * 2) / 0.0203);
      // Naroża ścięte łukiem, bo ostre odstawałyby od zaokrąglonego boku dłoni.
      const out = Math.abs(2 * u - 1) ** 4;
      p.set(-0.001, y * (0.93 - 0.1 * v * v), knuckleLine(y) - 0.0085 - wave * (1 - v) + 0.003 * out + v * (0.0265 - 0.012 * out));
      n.set(1, y * 11, v * 0.12 - 0.1).normalize();
      climb(p, n);
    }, (u, v) => {
      const y = 0.0365 - u * 0.0725;
      let dome = 0;
      for (const { at: a } of FINGERS) dome = Math.max(dome, Math.exp(-(((y - a[1]) / 0.0066) ** 2)));
      const along = Math.exp(-(((v - 0.42) / 0.34) ** 2));
      // Poprzeczne nacięcia odciążające guma nad każdą kostką.
      const slot = v > 0.6 && v < 0.9 ? 0.0005 * smooth(0.55, 0.9, dome) * (0.5 + 0.5 * Math.cos((v - 0.6) * 62)) : 0;
      return 0.0012 + dome * along * 0.0026 - slot;
    }, 'pad', 0),
  ];
  const side = new Vector3();
  // Listwy tylko na pierwszym paliczku: dalej palec musi się swobodnie zginać. Kciuk ma samą rękawicę.
  for (let i = 0, j = 0; i < 4; i++) {
      const a = REST_J[i][j], b = REST_J[i][j + 1], back = DORSAL[i][j];
      const t0 = 0.44, t1 = 0.84;
      hard.push(shell(8, 7, (u, v, p, n) => {
        side.subVectors(b, a).cross(back).normalize();
        // Zaokrąglone końce: ku nim nakładka się zwęża.
        const an = (u - 0.5) * 1.8 * (0.5 + 0.5 * Math.sqrt(1 - Math.abs(2 * v - 1) ** 3));
        p.lerpVectors(a, b, t0 + (t1 - t0) * v);
        n.copy(back).multiplyScalar(Math.cos(an)).addScaledVector(side, Math.sin(an));
        climb(p, n);
      }, (u, v) => 0.0004 + 0.0011 * Math.sqrt(Math.max(0, Math.sin(Math.PI * u) * Math.sin(Math.PI * v))), 'pad', 1 + i * 3 + j));
    }
  const strap = shell(20, 6, (u, v, p, n) => {
    const an = -1.25 + u * 2.7;
    p.set(WRIST.x, WRIST.y, 0.0975 + v * 0.0165);
    n.set(Math.cos(an), Math.sin(an) * 1.15, 0).normalize();
    climb(p, n);
  }, (u) => (u < 0.3 ? 0.0022 : 0.0014), 'pad', null);
  return { hard, strap };
}

/** Siatka dłoni z funkcji odległości i jej podział na strefy. */
function handPiece(): Piece {
  /** Najbliższy palec, odległość od jego osi i udziały paliczków dla każdego wierzchołka. */
  const info: number[] = [];
  const geo = meshSdf(handSdf, { min: [-0.092, -0.064, -0.098], max: [0.036, 0.092, 0.141], cell: 0.0037, skin: (x, y, z, index, weight) => handSkin(x, y, z, index, weight, info) });
  const p = geo.getAttribute('position'), nor = geo.getAttribute('normal');
  const paints = Array.from({ length: p.count }, (_, i): Paint => {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // Zacienienie wgłębień: jak szybko robi się luźno, gdy oddalamy się od powierzchni.
    let shut = 0;
    for (const h of [0.003, 0.007]) shut += Math.max(0, 1 - handSdf(x + nor.getX(i) * h, y + nor.getY(i) * h, z + nor.getZ(i) * h) / h);
    const e = 0.5 - 0.5 * Math.min(1, Math.max(0, shut * 0.62 - 0.06));
    // Szew łączący mankiet z rękawicą i obszycie jego brzegu.
    const round = Math.min(z, 0.2085 - z) - 0.0905;
    if (z > 0.0905) return { s: 'cuff', e, seam: [0.03, round, 0.03] };
    const o = i * 6;
    const bi = info[o];
    const j = info[o + 5] > 0.5 ? 2 : info[o + 4] > 0.5 ? 1 : 0;
    const onFinger = info[o + 2] < 0.5;
    // Udział dłoni zmienia się płynnie, więc linia szwu nie skacze na granicy palca.
    const palmness = smooth(0.12, 0.88, info[o + 2]);
    // Strona grzbietowa liczona z położenia względem osi kości — normalna szarpałaby linię szwu na fałdach.
    let back = Math.max(-1, Math.min(bi === 4 ? 0.9 : 1, (x + 0.0015) / 0.011));
    let joint = 0.03, thick = 0.011;
    if (palmness < 1) {
      const a = REST_J[bi][j];
      seg.subVectors(REST_J[bi][j + 1], a);
      const len = seg.length();
      rel.set(x, y, z).sub(a);
      const along = rel.dot(seg) / len;
      rel.addScaledVector(seg, -along / len);
      if (onFinger) {
        const before = j > 0 ? along : 0.03, after = j < 2 ? along - len : 0.03;
        joint = Math.abs(before) < Math.abs(after) ? before : after;
      }
      const ray = Math.max(1e-4, rel.length());
      let own = rel.dot(DORSAL[bi][j]) / ray;
      // Nasada kciuka od strony grzbietu dłoni należy do grzbietu, choć leży po wewnętrznej stronie kciuka.
      if (bi === 4) own = Math.max(own, Math.min(0.9, (x - 0.002) / 0.008));
      back = own + (back - own) * palmness;
      thick = ray + (0.011 - ray) * palmness;
    }
    // Szew kończy się przed mankietem, więc tam odsuwa się poza zasięg przeszycia.
    const side = (back - 0.12) * thick;
    const seam: [number, number, number] = [side + Math.sign(side) * smooth(0.076, 0.082, z) * 0.02, round, joint];
    const cover = smooth(0.0865, 0.0905, z), mix = smooth(-0.08, 0.32, back);
    return back <= 0.12 ? { s: 'palm', to: 'back', mix, cover, e, seam } : { s: 'back', to: 'palm', mix: 1 - mix, cover, e, seam };
  });
  return { geo, paints };
}

/** Promień rozwinięcia rękawa: na obwód wchodzą dokładnie dwa raporty kratki i pięć kafli tkaniny. */
const UNROLL = 0.28 / (Math.PI * 2);
/** Kąt szwu pod ręką; naprzeciw niego siatka ma styk, więc tam nic nie może być widoczne. */
const SEAM_AT = -2.2;
interface Ring {
  z: number;
  /** Naddatek promienia (m) i udział fałd. */
  r: number;
  k: number;
  s: Zone;
  e: number;
}
/** Przekrój rękawa bez fałd: półosie y i x. */
const girth = (z: number): [number, number] => {
  const l = Math.max(0, z - 0.139);
  return [0.0372 + l * 0.078, 0.0308 + l * 0.081];
};
/**
 * Fałdy to osobne, zanikające ku końcom grzbiety, a nie fala. Przy mankiecie leżą naprzemiennie w rzędach, jak na ściśniętej rurze, dalej ciągną się
 * na skos w stronę łokcia. Każdy ma stromy brzeg od strony dłoni.
 */
function wrinkles(team: Team): (a: number, z: number) => number {
  const rng = new Rng(team === 'CT' ? 21 : 64);
  const loose = team === 'CT' ? 1 : 1.25;
  const list: { z: number; a: number; tilt: number; span: number; w: number; h: number }[] = [];
  let z = team === 'CT' ? 0.158 : 0.17;
  for (let row = 0; z < 0.4; row++) {
    for (let q = 0; q < 3; q++)
      list.push({
        z: z + rng.range(-0.006, 0.006), a: ((q + (row % 2) * 0.5) / 3) * Math.PI * 2 + rng.range(-0.35, 0.35), tilt: rng.range(0.004, 0.013) * (row % 2 ? 1 : -1),
        span: rng.range(0.95, 1.5), w: rng.range(0.0058, 0.0085) + row * 0.0004, h: rng.range(0.0022, 0.0054) * loose,
      });
    z += rng.range(0.019, 0.027) + row * 0.001;
  }
  for (let q = 0; q < 5; q++) list.push({ z: rng.range(0.19, 0.36), a: rng.range(0, 6.28), tilt: rng.range(0.03, 0.05) * (q % 2 ? 1 : -1), span: rng.range(1.2, 1.7), w: 0.008, h: 0.004 * loose });
  return (a, z) => {
    let d = 0;
    for (const f of list) {
      const da = Math.atan2(Math.sin(a - f.a), Math.cos(a - f.a));
      const t = da / f.span;
      if (t <= -1 || t >= 1) continue;
      const l = z - f.z - f.tilt * da - 0.004 * da * da;
      const w = l < 0 ? f.w * 0.6 : f.w;
      if (l < -3 * w || l > 3 * w) continue;
      const v = f.h * (1 - t * t) ** 2 * Math.exp(-((l / w) ** 2));
      // Miękkie maksimum: krzyżujące się fałdy nie sumują się w guzy.
      d = Math.max(d, v) + 0.35 * Math.min(d, v);
    }
    return d;
  };
}

/** Rękaw jednej drużyny; w całości na kości przedramienia. CT: mundur z mankietem na rzep, T: flanela podwinięta na koszulkę. */
function sleevePieces(team: Team): Piece[] {
  const N = 46;
  const fold = wrinkles(team);
  const ct = team === 'CT';
  const rings: Ring[] = [];
  const add = (s: Zone, list: [z: number, r: number, k: number, e: number][]): void => void list.forEach(([z, r, k, e]) => rings.push({ z, r, k, s, e }));
  if (ct) {
    add('hem', [[0.1175, -0.0125, 0, 0.1], [0.1132, -0.004, 0, 0.2], [0.1118, -0.0006, 0, 0.5], [0.1116, 0.0012, 0, 0.72], [0.1124, 0.0023, 0, 0.7], [0.1145, 0.0027, 0, 0.55]]);
    for (let z = 0.119; z < 0.1465; z += 0.0055) add('hem', [[z, 0.0027, 0.12, 0.5]]);
    add('hem', [[0.1478, 0.0026, 0.1, 0.55], [0.1494, 0.0021, 0.1, 0.66], [0.1502, 0.0008, 0.1, 0.4]]);
    add('sleeve', [[0.1506, -0.0004, 0.2, 0.12], [0.1522, -0.0002, 0.35, 0.3], [0.155, 0.0005, 0.6, 0.45]]);
  } else {
    add('inner', [[0.119, -0.0105, 0, 0.1], [0.1138, -0.0052, 0, 0.3], [0.1122, -0.0036, 0, 0.6], [0.1128, -0.0024, 0, 0.6], [0.1155, -0.002, 0, 0.5], [0.121, -0.0022, 0, 0.3], [0.1265, -0.0024, 0, 0.05]]);
    add('hem', [[0.1262, -0.0014, 0, 0.1], [0.1222, 0.0004, 0, 0.35], [0.1206, 0.0026, 0, 0.7], [0.1212, 0.0046, 0.05, 0.75], [0.1236, 0.0057, 0.15, 0.6]]);
    for (let z = 0.128; z < 0.157; z += 0.005) add('hem', [[z, 0.0059, 0.4, 0.5]]);
    add('hem', [[0.1592, 0.0056, 0.4, 0.62], [0.1614, 0.0044, 0.4, 0.7], [0.1622, 0.0022, 0.35, 0.3]]);
    add('sleeve', [[0.1622, 0.0002, 0.35, 0.08], [0.1645, 0, 0.5, 0.25], [0.168, 0.0004, 0.8, 0.42]]);
  }
  let z = rings[rings.length - 1].z;
  while (z < 0.37) add('sleeve', [[(z += 0.0047 + (z - 0.15) * 0.03), 0.0006, 1, 0.5]]);
  // Rękaw sięga daleko za kadr: przy wyprostowanym ramieniu nie widać jego końca.
  while (z < 0.63) add('sleeve', [[(z += 0.03), 0.0006, 1, 0.5]]);

  const jig = ct ? 0 : 1;
  const lift = (a: number, r: Ring): number => {
    const tight = r.s === 'sleeve' ? Math.exp(-(r.z - (ct ? 0.15 : 0.162)) / 0.016) : 0;
    // Materiał zebrany w mankiet układa się w drobne, gasnące zakładki.
    const pleat = tight * 0.0017 * Math.pow(0.5 + 0.5 * Math.cos(a * 8 + Math.sin(a * 3) * 1.2), 1.5);
    // Wywinięty brzeg flaneli faluje.
    const wave = jig * (r.s === 'hem' ? 0.0009 * Math.sin(a * 3 + 1) + 0.0007 * Math.sin(a * 7 + r.z * 140) : 0);
    return r.r + fold(a, r.z) * r.k + pleat + wave;
  };
  const place = (a: number, r: Ring, out: Vector3): Vector3 => {
    const [ry, rx] = girth(r.z);
    const d = lift(a, r);
    const slip = jig * (r.s === 'hem' ? 0.0016 * Math.sin(a * 2 + 0.4) : 0);
    return out.set(WRIST.x + Math.cos(a) * (rx + d), WRIST.y + Math.sin(a) * (ry + d), r.z + slip);
  };
  const pos: number[] = [], uv: number[] = [], paints: Paint[] = [], idx: number[] = [];
  const rows = ct ? [0.1155, 0.1465] : [0.158];
  rings.forEach((r, i) => {
    for (let j = 0; j <= N; j++) {
      const t = (j / N) * Math.PI * 2 - Math.PI;
      const a = SEAM_AT + t;
      place(a, r, rel);
      pos.push(rel.x, rel.y, rel.z);
      uv.push(-rel.z, t * UNROLL);
      const crest = r.k * (fold(a, r.z) - 0.0016) / 0.0036;
      // Szew podłużny pod ręką i przeszycia mankietu dookoła.
      const mid = rows.length > 1 ? (rows[0] + rows[1]) / 2 : 1;
      const around = r.s === 'inner' ? 0.03 : r.z < mid ? r.z - rows[0] : rows[1] - r.z;
      paints.push({ s: r.s, e: Math.min(1, Math.max(0, r.e + Math.max(-0.45, Math.min(0.42, crest * 0.55)))), seam: [r.s === 'sleeve' ? t * 0.04 : 0.03, ct || r.s === 'hem' ? around : 0.03, 0.03] });
      if (i > 0 && j < N) {
        const b = i * (N + 1) + j, c = b - N - 1;
        idx.push(c, c + 1, b + 1, c, b + 1, b);
      }
    }
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  // Styk siatki: obie kopie wierzchołka dostają wspólną normalną.
  const nor = g.getAttribute('normal');
  for (let i = 0; i < rings.length; i++) {
    const a = i * (N + 1), b = a + N;
    rel.fromBufferAttribute(nor, a).add(seg.fromBufferAttribute(nor, b)).normalize();
    nor.setXYZ(a, rel.x, rel.y, rel.z);
    nor.setXYZ(b, rel.x, rel.y, rel.z);
  }
  const n = paints.length;
  const si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    si[i * 4] = ARM;
    sw[i * 4] = 1;
  }
  g.setAttribute('skinIndex', new BufferAttribute(si, 4));
  g.setAttribute('skinWeight', new BufferAttribute(sw, 4));

  if (!ct) return [{ geo: g, paints, uv }];
  // Patka na rzep zapinająca mankiet munduru.
  const flat: Ring = { z: 0, r: 0.0027, k: 0, s: 'hem', e: 0.5 };
  const tab = shell(14, 5, (u, v, p, dir) => {
    const a = 0.35 + u * 2;
    place(a, { ...flat, z: 0.1195 + v * 0.023 }, p);
    dir.set(Math.cos(a), Math.sin(a), 0);
  }, (u) => (u > 0.72 ? 0.0022 : 0.0015), 'hem', ARM, (u, v) => [-0.1195 - v * 0.023, (0.35 + u * 2 - SEAM_AT) * UNROLL]);
  return [{ geo: g, paints, uv }, tab];
}

/**
 * Dłoń rozwinięta na płasko (m): pierwsza oś biegnie od nadgarstka wzdłuż każdego palca do czubka, druga w poprzek i dookoła niego.
 * Dzięki temu bandaże owijają palce, a pasy nie rozlewają się na kciuku. Przejścia między kośćmi biorą się z wag skóry.
 */
function unfold(g: BufferGeometry): Float32Array {
  const p = g.getAttribute('position'), bi = g.getAttribute('skinIndex'), bw = g.getAttribute('skinWeight');
  const out = new Float32Array(p.count * 2);
  const along = new Vector3(), side = new Vector3();
  for (let n = 0; n < p.count; n++) {
    const x = p.getX(n), y = p.getY(n), z = p.getZ(n);
    for (let k = 0; k < 4; k++) {
      const w = bw.getComponent(n, k), b = bi.getComponent(n, k);
      if (w <= 0) continue;
      let u = -z, v = y * (1 + Math.max(0, 0.014 - x) / 0.04);
      if (b > 0 && b < ARM) {
        const i = Math.floor((b - 1) / 3), j = (b - 1) % 3;
        const fg = i < 4 ? FINGERS[i] : THUMB;
        const a = REST_J[i][j], back = DORSAL[i][j];
        along.subVectors(REST_J[i][j + 1], a).normalize();
        side.crossVectors(back, along);
        if (side.y < 0) side.negate();
        rel.set(x, y, z).sub(a);
        const r = fg.r[j];
        u = rel.dot(along) - fg.at[2];
        for (let q = 0; q < j; q++) u += fg.len[q];
        // Im dalej od grzbietu, tym szybciej rośnie druga oś: na bokach palca wzór się nie rozciąga, a od spodu schodzi się bez szwu.
        v = fg.at[1] + rel.dot(side) * (1 + Math.max(0, r - rel.dot(back)) / r);
      }
      out[n * 2] += u * w;
      out[n * 2 + 1] += v * w;
    }
  }
  return out;
}

interface Layout {
  geo: BufferGeometry;
  paints: Paint[];
  /** Liczba indeksów bez twardych nakładek; leżą na końcu, więc bandaże i miękkie rękawice rysują po prostu krótszą listę. */
  soft: BufferAttribute;
  /** Od tego wierzchołka do `to` materiał bierze detal z własnego rozwinięcia (rękaw). */
  from: number;
  to: number;
}
let palmPieces: { hand: Piece; hard: Piece[]; strap: Piece } | null = null;
const layouts = new Map<Team, Layout>();
/** Siatka dłoni z rękawem i podział wierzchołków na strefy materiału; dłoń liczona raz, rękaw raz na drużynę. */
function handLayout(team: Team): Layout {
  let out = layouts.get(team);
  if (out) return out;
  const { hand, hard, strap } = (palmPieces ??= { hand: handPiece(), ...armour() });
  const sleeve = sleevePieces(team);
  const list = [hand, strap, ...sleeve, ...hard];
  const geo = mergeGeometries(list.map((q) => q.geo), false)!;
  const paints = list.flatMap((q) => q.paints);
  const uv = unfold(geo);
  let at = 0;
  for (const q of list) {
    if (q.uv) uv.set(q.uv, at * 2);
    at += q.paints.length;
  }
  geo.setAttribute('edge', new BufferAttribute(new Float32Array(paints.map((p) => p.e)), 1));
  geo.setAttribute('seam', new BufferAttribute(new Float32Array(paints.flatMap((p) => p.seam ?? FAR)), 3));
  geo.setAttribute('kuv', new BufferAttribute(uv, 2));
  const count = (l: Piece[], f: (q: Piece) => number): number => l.reduce((s, q) => s + f(q), 0);
  const from = count([hand, strap], (q) => q.paints.length);
  const whole = geo.index!.array as Uint16Array;
  const soft = new BufferAttribute(whole.slice(0, whole.length - count(hard, (q) => q.geo.index!.count)), 1);
  for (const q of sleeve) q.geo.dispose();
  layouts.set(team, (out = { geo, paints, soft, from, to: from + count(sleeve, (q) => q.paints.length) }));
  return out;
}

const looks = new Map<string, BufferGeometry>();
/** Barwy i rodzaje materiału dla drużyny i rękawic. Reszta siatki jest wspólna, więc zmiana rękawic trwa około milisekundy. */
function gloveGeometry(team: Team, gloves: number): BufferGeometry {
  const key = `${team}${gloves}`;
  let out = looks.get(key);
  if (out) return out;
  const { geo, paints, soft, from, to: end } = handLayout(team);
  const look = GLOVE_LOOKS[gloves];
  const st: GloveStyle = look ? { ...GLOVES[team], ...look } : GLOVES[team];
  const n = paints.length;
  const col = new Float32Array(n * 3), sf = new Uint8Array(n * 4);
  const lin = {} as Record<Zone, Color>;
  for (const z of ZONES) lin[z] = new Color().setHex(st[z].c);
  const c = new Color();
  const cuff = st.cuff;
  paints.forEach(({ s: sk, to: tk = sk, mix = 0, cover = 0 }, i) => {
    const s = st[sk], to = st[tk];
    c.copy(lin[sk]).lerp(lin[tk], mix).lerp(lin.cuff, cover);
    c.toArray(col, i * 3);
    const r = s.r + (to.r - s.r) * mix, w = s.w + (to.w - s.w) * mix, pk = (s.paint ?? 0) + ((to.paint ?? 0) - (s.paint ?? 0)) * mix;
    sf[i * 4] = (r + (cuff.r - r) * cover) * 255;
    sf[i * 4 + 1] = (pk + ((cuff.paint ?? 0) - pk) * cover) * 255;
    sf[i * 4 + 2] = w * (1 - cover) * 255;
    sf[i * 4 + 3] = (cover > 0.5 ? cuff.t : mix > 0.5 ? to.t : s.t) | (i >= from && i < end ? 8 : 0);
  });
  out = new BufferGeometry();
  for (const [name, a] of Object.entries(geo.attributes)) out.setAttribute(name, a);
  out.setIndex(st.pad.t === TEX.cloth ? soft : geo.index);
  out.setAttribute('color', new BufferAttribute(col, 3));
  out.setAttribute('surf', new Uint8BufferAttribute(sf, 4, true));
  looks.set(key, out);
  return out;
}

/** Włącza wzór rękawic `gloves` w materiale dłoni. */
export function useGloves(gloves: number, small = false): void {
  handPaint.set(GLOVE_LOOKS[gloves]?.layer ?? -1, HAND_EXTENT, false, 0, small);
}

// --- szkielet ------------------------------------------------------------------------------

/** Własny materiał cienia: wspólny z bronią zmieniałby wariant shadera dwa razy na klatkę. */
const HAND_DEPTH = new MeshDepthMaterial();

export class HandRig {
  readonly group = new Group();
  readonly mesh: SkinnedMesh;
  private readonly bones: Bone[] = [];
  private readonly q = new Quaternion();
  private readonly dir = new Vector3();
  private watch?: Mesh;

  constructor(readonly side: 1 | -1, team: Team, gloves = 0) {
    const make = (parent: Bone | null, x: number, y: number, z: number): Bone => {
      const b = new Bone();
      b.position.set(x, y, z);
      parent?.add(b);
      return b;
    };
    const root = make(null, 0, 0, 0);
    this.bones.push(root);
    for (let i = 0; i < 5; i++) {
      const fg = i < 4 ? FINGERS[i] : THUMB;
      let prev = root;
      for (let j = 0; j < 3; j++) {
        prev = j === 0 ? make(root, ...fg.at) : make(prev, 0, 0, -fg.len[j - 1]);
        this.bones.push(prev);
      }
    }
    this.bones.push(make(root, WRIST.x, WRIST.y, WRIST.z));
    this.mesh = new SkinnedMesh(gloveGeometry(team, gloves), handMaterial());
    this.mesh.customDepthMaterial = HAND_DEPTH;
    this.mesh.add(root);
    this.setPose(REST);
    this.mesh.updateMatrixWorld(true);
    this.mesh.bind(new Skeleton(this.bones));
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    if (side < 0) {
      this.mesh.scale.x = -1;
      const [ry, rx] = girth(WATCH_Z);
      this.watch = watchMesh(rx + 0.003, ry + 0.003, 3.3);
      this.watch.position.z = WATCH_Z - WRIST.z;
      this.watch.visible = team === 'CT';
      this.bones[ARM].add(this.watch);
    }
    this.group.add(this.mesh);
  }

  setTeam(team: Team, gloves = 0): void {
    if (this.watch) this.watch.visible = team === 'CT';
    this.mesh.geometry = gloveGeometry(team, gloves);
  }

  setPose(p: HandPose): void {
    for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) jointQuat(p, i, j, this.bones[1 + i * 3 + j].quaternion);
  }

  /** Kieruje przedramię w stronę łokcia podanego w układzie rodzica grupy; nadgarstek zgina się najwyżej o `max` radianów. */
  aimArm(elbow: Vector3, max = 1.1): void {
    const d = this.dir.copy(WRIST);
    d.x *= this.side;
    d.applyQuaternion(this.group.quaternion).add(this.group.position);
    d.subVectors(elbow, d).normalize().applyQuaternion(this.q.copy(this.group.quaternion).invert());
    d.x *= this.side;
    const arm = this.bones[ARM];
    arm.quaternion.setFromUnitVectors(AZ, d);
    const a = 2 * Math.acos(Math.min(1, Math.abs(arm.quaternion.w)));
    if (a > max) arm.quaternion.slerp(IDENT, 1 - max / a);
  }
}
/** Środek mankietu munduru, na którym siedzi zegarek. */
const WATCH_Z = 0.131;
const AZ = new Vector3(0, 0, 1);
const IDENT = new Quaternion();

export function mixPose(a: HandPose, b: HandPose, t: number, out: HandPose): HandPose {
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) out.f[i][j] = a.f[i][j] + (b.f[i][j] - a.f[i][j]) * t;
  for (let j = 0; j < 4; j++) out.t[j] = a.t[j] + (b.t[j] - a.t[j]) * t;
  return out;
}
export const clonePose = (p: HandPose): HandPose => ({ f: p.f.map((x) => [...x] as [number, number, number, number]), t: [...p.t] });

export const OPEN: HandPose = { f: [[8, 14, 8, 6], [6, 14, 8, 1], [8, 16, 8, -4], [12, 18, 10, -10]], t: [-6, 6, 6, 8] };
export const RELAXED: HandPose = { f: [[26, 34, 18, 4], [30, 38, 20, 0], [34, 40, 22, -4], [38, 42, 22, -8]], t: [6, 0, 16, 18] };
