/** Stroje obu drużyn: CT = operator w ciemnym granacie z kamizelką i hełmem, T = najemnik w brązach z ładownicą i arafatką. */
import { Color, Vector3, type BufferGeometry } from 'three';
import type { Team } from '../../map/MapData';
import { lerp, smoothstep } from '../math';
import { sdEllipsoid, smin, type Sdf } from '../SdfMesh';
import { band, boots, cuff, eyeStrip, forearm, gaiter, grime, hand, headSdf, headShell, neck, rotY, sleeve, trousers } from './body';
import { MeshBuilder, noise3, ridge3, type Look, type Palette, type Station } from './mesh';
import { B, legSkin, rigid, torsoSkin, type Side, type V3 } from './rig';
import { L } from './surface';

export const VARIANTS = 3;
const SIDES = [-1, 1] as const;
const head = rigid(B.head);

type Ring = [y: number, a: number, f: number, b: number, z: number];
const rings = (list: Ring[], e = 2): Station[] => list.map(([y, a, f, b, z]) => ({ at: [0, y, z], a, f, b, e }));

// --- palety -----------------------------------------------------------------------------

const CT_BASE: Palette = {
  shirt: 0x3f464f, pants: 0x34393f, vest: 0x272a2e, pouch: 0x303439, strap: 0x212326, belt: 0x1d1f22, glove: 0x232528, hard: 0x17191c,
  boot: 0x1f2022, sole: 0x131415, helmet: 0x343b44, mask: 0x1e2023, goggle: 0x1a1c1f, lens: 0x2f3841, pad: 0x1e2023, mag: 0x3b3d41, eyes: 0xbcbcbc, tag: 0x8c939b,
};
const T_BASE: Palette = {
  shirt: 0x64452f, pants: 0x7d6c4c, rig: 0x54492f, pouch: 0x5f5335, strap: 0x3d3323, belt: 0x3a281a, glove: 0x43301f, hard: 0x221c16,
  boot: 0x6a4f35, sole: 0x241c15, scarf: 0xb89d70, wrap: 0x7d3527, mask: 0x2c241e, skin: 0x9c6d4e, mag: 0x5a3018, metal: 0x4a4c4f, eyes: 0xbcbcbc, pack: 0x4d4a30, roll: 0x6e5c40,
  hat: 0x5c5234, lens: 0x1a1c1e, goggle: 0x1a1613,
};
const PALETTES: Record<Team, Palette[]> = {
  CT: [
    CT_BASE,
    { ...CT_BASE, shirt: 0x343b46, pants: 0x2c3138, helmet: 0x272b31, mask: 0x26282b },
    { ...CT_BASE, shirt: 0x444d59, pants: 0x373c43, vest: 0x2e3135, pouch: 0x383c41, helmet: 0x2a3038, mask: 0x252a31 },
  ],
  T: [
    T_BASE,
    { ...T_BASE, shirt: 0x5a3a26, pants: 0x6f6443, scarf: 0x6a5a40, mask: 0x2a211b, rig: 0x3f3a26, pouch: 0x4a442c, boot: 0x4b3826 },
    { ...T_BASE, shirt: 0x67402e, pants: 0x84755a, scarf: 0x8c7a56, rig: 0x4b3a26, pouch: 0x584429, boot: 0x5b4229 },
  ],
};

const look = (color: string, layer: Look['layer'], rough: number, fold = 0, extra: Partial<Look> = {}): Look => ({ color, layer, rough, fold, ...extra });

// --- CT ---------------------------------------------------------------------------------

const CT_SHIRT: Ring[] = [
  [1.0, 0.146, 0.094, 0.1, 0.015], [1.06, 0.152, 0.104, 0.102, 0.016], [1.14, 0.152, 0.108, 0.1, 0.018], [1.24, 0.157, 0.115, 0.107, 0.02],
  [1.34, 0.163, 0.12, 0.114, 0.02], [1.42, 0.178, 0.116, 0.118, 0.018], [1.47, 0.185, 0.102, 0.115, 0.015], [1.508, 0.17, 0.086, 0.104, 0.013],
  [1.54, 0.124, 0.077, 0.09, 0.012], [1.572, 0.088, 0.07, 0.077, 0.006], [1.59, 0.07, 0.062, 0.066, 0.002], [1.595, 0.05, 0.05, 0.05, 0.0],
];
const CT_VEST: Ring[] = [
  [1.052, 0.15, 0.11, 0.112, 0.012], [1.058, 0.168, 0.136, 0.136, 0.012], [1.13, 0.171, 0.143, 0.139, 0.012], [1.24, 0.178, 0.15, 0.145, 0.013],
  [1.32, 0.179, 0.153, 0.149, 0.013], [1.385, 0.164, 0.15, 0.148, 0.013], [1.44, 0.132, 0.138, 0.14, 0.012], [1.452, 0.11, 0.112, 0.118, 0.012],
];
const T_SHIRT: Ring[] = [
  [0.93, 0.155, 0.1, 0.112, 0.014], [0.905, 0.186, 0.13, 0.144, 0.014], [0.945, 0.19, 0.134, 0.144, 0.014], [1.03, 0.177, 0.125, 0.127, 0.014], [1.14, 0.167, 0.12, 0.111, 0.017],
  [1.24, 0.17, 0.126, 0.116, 0.02], [1.34, 0.176, 0.131, 0.123, 0.02], [1.42, 0.184, 0.123, 0.126, 0.018], [1.47, 0.188, 0.105, 0.12, 0.015],
  [1.508, 0.172, 0.089, 0.107, 0.013], [1.54, 0.128, 0.08, 0.095, 0.012], [1.575, 0.094, 0.075, 0.084, 0.006], [1.58, 0.06, 0.056, 0.06, 0.004],
];

function buildCT(b: MeshBuilder): void {
  const shirt = look('shirt', L.cloth, 0.9, 0.8);
  const pants = look('pants', L.cloth, 0.92, 0.45);
  const vest = look('vest', L.molle, 0.88);
  const nylon = look('pouch', L.nylon, 0.86);
  const strap = look('strap', L.nylon, 0.82);
  const glove = look('glove', L.leather, 0.8);
  const hard = look('hard', L.plain, 0.5);
  const boot = look('boot', L.leather, 0.62);
  const sole = look('sole', L.plain, 0.85);
  const mask = look('mask', L.knit, 0.95, 0.12);

  trousers(b, pants);
  boots(b, boot, sole);
  b.loft({
    st: rings(CT_SHIRT),
    nu: b.seg(20, 12), nv: b.seg(14, 9), look: shirt, skin: torsoSkin,
    disp: (_a, _v, x, y, z) => (ridge3(x * 12, y * 9 + x * 4, z * 12) - 0.5) * 0.01 * smoothstep(1.52, 1.46, y),
  });
  b.occEllipsoid([0, 1.3, 0.02], [0.17, 0.26, 0.112]);
  b.occEllipsoid([0, 1.07, 0.015], [0.148, 0.14, 0.1]);
  for (const s of SIDES) {
    sleeve(b, s, shirt, 0.515, 0, 0.001);
    cuff(b, s, look('strap', L.nylon, 0.86), 0.508, 0.545, 0.0445, 0.04);
    band(b, [0.124 * s, 0.4, 0], 0.076, 0.072, 0.088, 0.011, strap, legSkin(s), 12, 2, true);
  }
  hand(b, 1, 'grip', glove, hard);
  hand(b, -1, 'cup', glove, hard);

  // kamizelka: płat wokół tułowia, pod pachami chowa się pod bluzę
  b.loft({
    st: rings(CT_VEST, 3),
    nu: b.seg(24, 14), nv: b.seg(10, 7), look: vest, skin: torsoSkin,
    foldAt: () => 0.12,
  });
  b.box([0, 1.298, -0.146], [0.126, 0.13, 0.014], vest, torsoSkin, { bev: 0.011, taper: [0.8, 1], noAo: true });
  b.box([0, 1.298, 0.164], [0.13, 0.142, 0.014], vest, torsoSkin, { bev: 0.011, taper: [0.82, 1], noAo: true });
  b.occEllipsoid([0, 1.25, 0.012], [0.17, 0.23, 0.14]);
  // magazynki z przodu
  for (const x of [-0.081, 0, 0.081]) {
    const r = rotY(-x * 2.2);
    const z = -0.176 + Math.abs(x) * 0.12;
    b.box([x, 1.148, z], [0.0355, 0.062, 0.017], nylon, torsoSkin, { rot: r, bev: 0.007 });
    b.box([x, 1.22, z + 0.001], [0.028, 0.016, 0.0115], look('mag', L.plain, 0.55), torsoSkin, { rot: r, bev: 0.004, minor: true });
    b.box([x, 1.178, z - 0.0185], [0.012, 0.03, 0.0025], strap, torsoSkin, { rot: r, bev: 0.002, minor: true, noAo: true });
  }
  b.box([-0.045, 1.36, -0.17], [0.05, 0.03, 0.012], nylon, torsoSkin, { bev: 0.006 });
  b.box([-0.045, 1.372, -0.1835], [0.03, 0.011, 0.0025], look('tag', L.nylon, 0.8), torsoSkin, { bev: 0.0015, minor: true, noAo: true });
  b.box([0.065, 1.36, -0.169], [0.026, 0.034, 0.013], nylon, torsoSkin, { bev: 0.006, minor: true });
  // boczne ładownice i radio z anteną
  for (const s of SIDES) {
    b.box([0.176 * s, 1.15, -0.02], [0.018, 0.058, 0.046], nylon, torsoSkin, { bev: 0.008 });
    b.box([0.17 * s, 1.145, 0.078], [0.018, 0.05, 0.034], nylon, torsoSkin, { rot: rotY(-0.5 * s), bev: 0.008, minor: true });
  }
  b.box([-0.118, 1.34, 0.176], [0.03, 0.062, 0.02], look('hard', L.plain, 0.6), torsoSkin, { bev: 0.006 });
  b.tube([[-0.128, 1.4, 0.18], [-0.13, 1.5, 0.186], [-0.134, 1.63, 0.19]], [0.006, 0.0045, 0.003], 5, hard, torsoSkin, true);
  // plecak hydracyjny
  b.box([0.02, 1.3, 0.194], [0.092, 0.115, 0.024], nylon, torsoSkin, { bev: 0.016, taper: [0.86, 0.8] });
  b.box([0.02, 1.34, 0.219], [0.05, 0.035, 0.004], look('tag', L.nylon, 0.85, 0, { mul: 0.75 }), torsoSkin, { bev: 0.003, minor: true, noAo: true });
  // szelki kamizelki
  for (const s of SIDES) shoulderStrap(b, s, 0.1, 0.056, 0.012, strap, CT_SHIRT, CT_VEST);
  b.box([-0.1, 1.45, -0.128], [0.02, 0.028, 0.014], hard, torsoSkin, { rot: rotY(0, -0.35), bev: 0.005, minor: true });
  b.tube([[-0.1, 1.425, -0.14], [-0.118, 1.33, -0.158], [-0.15, 1.2, -0.12], [-0.17, 1.17, -0.06]], [0.0045, 0.0045, 0.0045, 0.0045], 5, hard, torsoSkin, true);

  belt(b, look('belt', L.nylon, 0.8), look('hard', L.plain, 0.45));
  b.box([-0.135, 0.985, 0.098], [0.045, 0.06, 0.03], nylon, torsoSkin, { rot: rotY(0.75), bev: 0.012 });
  b.box([-0.168, 0.975, -0.03], [0.02, 0.045, 0.035], nylon, torsoSkin, { rot: rotY(0.1), bev: 0.008 });
  b.box([0.1, 0.985, 0.118], [0.04, 0.04, 0.02], nylon, torsoSkin, { rot: rotY(-0.55), bev: 0.008, minor: true });
  holster(b, strap, hard);
  cargo(b, -1, pants, 0.7);
  for (const s of SIDES) kneePad(b, s, look('pad', L.plain, 0.62), strap);

  ctHead(b, mask, strap, hard);
}

function ctHead(b: MeshBuilder, mask: Look, strap: Look, hard: Look): void {
  const cloth: Sdf = (x, y, z) => headSdf(x, y, z) - 0.005;
  gaiter(b, mask);
  neck(b, mask, 0.006);
  headShell(b, cloth, mask, 20, 13, 2.55, (_u, _v, x, y, z) => 1 - 0.35 * smoothstep(0.03, 0.0, Math.hypot(x, y - 1.672)) * smoothstep(-0.1, -0.13, z));
  b.occEllipsoid([0, 1.735, -0.045], [0.072, 0.115, 0.092]);

  // hełm wysoko wycięty nad uszami
  b.mask = 0b011;
  const shell = look('helmet', L.plain, 0.68);
  helmet(b, shell);
  b.box([0, 1.818, -0.148], [0.019, 0.02, 0.006], hard, head, { rot: rotY(0, 0.42), bev: 0.003 });
  b.box([0, 1.812, 0.092], [0.034, 0.024, 0.011], look('pouch', L.nylon, 0.86), head, { rot: rotY(0, -0.35), bev: 0.006, minor: true });
  for (const s of SIDES) {
    b.box([0.1035 * s, 1.8, -0.022], [0.0045, 0.0075, 0.052], hard, head, { rot: rotY(0.0, 0.0, 0.12 * s), bev: 0.003 });
    b.box([0.052 * s, 1.852, -0.02], [0.024, 0.0035, 0.045], look('helmet', L.nylon, 0.92, 0, { mul: 0.72 }), head, { rot: rotY(0, 0, -0.52 * s), bev: 0.002, minor: true, noAo: true });
    b.strap([[0.093 * s, 1.782, -0.04], [0.085 * s, 1.72, -0.062], [0.058 * s, 1.648, -0.105], [0, 1.609, -0.128]], [[s, 0.1, 0], [s, -0.1, -0.2], [s, -0.7, -0.5], [0, -1, -0.3]], 0.014, 0.0035, strap, head, true);
  }
  // gogle na oczach
  b.mask = 0b001;
  goggles(b, strap, 0.1);
  // maska przeciwgazowa
  b.mask = 0b010;
  gasMask(b);
  // czapka z daszkiem i okulary
  b.mask = 0b100;
  cap(b, look('helmet', L.cloth, 0.92, 0.2), 1);
  eyeStrip(b, cloth, { ...mask, mul: 0.8 });
  b.mask = 0b111;
  for (const s of SIDES) {
    const x = 0.0935 * s;
    const cup = (dx: number, k: number): Station => ({ at: [x + dx * s, 1.728, -0.018], a: 0.0295 * k, f: 0.037 * k, b: 0.037 * k, e: 2.7 });
    b.loft({ st: [cup(-0.016, 0.9), cup(0.004, 1), cup(0.014, 0.88), cup(0.0165, 0.6), cup(0.0145, 0.55), cup(0.0146, 0)], nu: b.seg(12, 8), nv: b.seg(6, 4), look: look('pouch', L.plain, 0.55), skin: head, right: [0, 0, 1], front: [0, 1, 0] });
    b.occEllipsoid([x, 1.728, -0.018], [0.018, 0.036, 0.029]);
  }
  b.mask = 0b100;
  b.strap([[-0.097, 1.755, -0.016], [-0.085, 1.812, -0.02], [-0.052, 1.852, -0.025], [0, 1.868, -0.028], [0.052, 1.852, -0.025], [0.085, 1.812, -0.02], [0.097, 1.755, -0.016]],
    [[-1, 0, 0], [-1, 0.4, 0], [-0.5, 1, 0], [0, 1, 0], [0.5, 1, 0], [1, 0.4, 0], [1, 0, 0]], 0.018, 0.005, hard, head);
  b.mask = 0b111;
  b.tube([[-0.1, 1.71, -0.04], [-0.085, 1.672, -0.1], [-0.04, 1.655, -0.152]], [0.0035, 0.003, 0.003], 4, hard, head, true);
  b.box([-0.032, 1.654, -0.158], [0.012, 0.006, 0.006], hard, head, { bev: 0.003, minor: true, noAo: true });
}

function helmet(b: MeshBuilder, shell: Look): void {
  const C: V3 = [0, 1.757, -0.03];
  const R: V3 = [0.103, 0.114, 0.127];
  // Dolna krawędź: czoło nad goglami, wycięcie nad uchem, niżej na karku.
  const cut = (a: number): number => {
    const c = Math.cos(a);
    return 1.779 + 0.01 * Math.sin(a) ** 2 - smoothstep(-0.25, -0.95, c) * 0.066;
  };
  b.surface(b.seg(22, 12), b.seg(11, 7), true, (u, v, out) => {
    const a = u * Math.PI * 2 + Math.PI;
    const edge = Math.acos((cut(a) - C[1]) / R[1]);
    const shellV = Math.min(1, v / 0.84);
    const p = shellV * edge;
    const inner = v > 0.84 ? (v - 0.84) / 0.16 : 0;
    const k = 1 - inner * 0.13 + smoothstep(0.86, 1, shellV) * 0.022 * (1 - inner);
    out.set(C[0] + Math.sin(a) * Math.sin(p) * R[0] * k, C[1] + Math.cos(p) * R[1] - inner * 0.002, C[2] - Math.cos(a) * Math.sin(p) * R[2] * k);
  }, C, shell, head, [0.7, 0.28], (_u, v, x, y, z) => (v > 0.9 ? 0.35 : 0.92 + noise3(x * 60, y * 60, z * 60) * 0.16));
  b.occEllipsoid([0, 1.79, -0.03], [0.098, 0.075, 0.12]);
}

/** Czapka z daszkiem; `dir` −1 = daszek do tyłu. */
function cap(b: MeshBuilder, lk: Look, dir: 1 | -1): void {
  const C: V3 = [0, 1.76, -0.032];
  b.surface(b.seg(20, 10), b.seg(8, 5), true, (u, v, out) => {
    const a = u * Math.PI * 2 + Math.PI;
    const p = Math.min(1, v / 0.88) * 1.46;
    const k = (v > 0.88 ? 0.9 : 1) + 0.03 * Math.sin(p) ** 6;
    out.set(Math.sin(a) * Math.sin(p) * 0.088 * k, C[1] + Math.cos(p) * 0.108, C[2] - Math.cos(a) * Math.sin(p) * 0.11 * k);
  }, C, lk, head, [0.6, 0.2], (u) => 0.94 + 0.1 * Math.abs(Math.sin(u * Math.PI * 6)));
  b.occEllipsoid([0, 1.79, -0.032], [0.082, 0.075, 0.104]);
  const bill = (top: number): void => {
    b.surface(b.seg(10, 6), b.seg(3, 2), false, (u, v, out) => {
      const a = (u * 2 - 1) * 1.05;
      const r = 0.098 + v * 0.068 * Math.cos(a * 1.15) ** 0.7;
      out.set(Math.sin(a) * r * 0.86, 1.777 + top - v * 0.012 - Math.sin(a) ** 2 * 0.014, C[2] - Math.cos(a) * r * dir * (dir < 0 ? 0.92 : 1));
    }, [0, top > 0 ? 1.6 : 1.95, -0.1], { ...lk, mul: top > 0 ? 1 : 0.6 }, head, [0.18, 0.07]);
  };
  bill(0.003);
  bill(-0.003);
}

function goggles(b: MeshBuilder, strap: Look, wideR: number): void {
  const frame = look('goggle', L.plain, 0.6);
  const cy = 1.741;
  // Owalny obrys okularów: u = kąt po ramce, k = skala, d = odsunięcie od twarzy.
  const rim = (t: number, k: number, r: number, out: Vector3): void => {
    const cx = Math.cos(t), sy = Math.sin(t);
    const a = Math.sign(cx) * Math.abs(cx) ** 0.7 * 0.98 * k;
    const nose = Math.max(0, -sy) * Math.exp(-((a / 0.2) ** 2)) * 0.014;
    out.set(Math.sin(a) * r * 0.87, cy + (Math.sign(sy) * Math.abs(sy) ** 0.75 * 0.034 + nose) * k, -0.05 - Math.cos(a) * r * 1.02);
  };
  b.surface(b.seg(24, 12), 4, true, (u, v, out) => {
    const t = u * Math.PI * 2;
    const [k, r] = [[1.0, wideR - 0.016], [1.05, wideR + 0.004], [1.04, wideR + 0.015], [0.93, wideR + 0.017], [0.87, wideR + 0.012]][Math.round(v * 4)];
    rim(t, k, r, out);
  }, [0, cy, -0.09], frame, head, [0.4, 0.04]);
  b.surface(b.seg(14, 8), b.seg(4, 3), false, (u, v, out) => {
    const a = (u * 2 - 1) * 0.9;
    const k = Math.sqrt(Math.max(0, 1 - Math.abs(u * 2 - 1) ** 5));
    const r = wideR + 0.0135;
    const nose = Math.exp(-((a / 0.2) ** 2)) * 0.012 * v;
    out.set(Math.sin(a) * r * 0.87, cy + (0.5 - v) * 0.064 * k + nose, -0.05 - Math.cos(a) * r * 1.02);
  }, [0, cy, -0.05], look('lens', L.plain, 0.12, 0, { metal: 0.85 }), head, [0.2, 0.06]);
  const y = cy + 0.004;
  for (const s of SIDES)
    b.strap([[0.087 * s, y, -0.066], [0.096 * s, y + 0.004, -0.02], [0.088 * s, y + 0.012, 0.035], [0.05 * s, y + 0.016, 0.074], [0, y + 0.018, 0.084]],
      [[s, 0, -0.2], [s, 0, 0], [s, 0, 0.5], [s * 0.5, 0, 1], [0, 0, 1]], 0.026, 0.004, strap, head, true);
}

function gasMask(b: MeshBuilder): void {
  const rubber = look('mask', L.plain, 0.5, 0, { mul: 1.2 });
  const metal = look('hard', L.plain, 0.42, 0, { metal: 0.3 });
  const f: Sdf = (x, y, z) => smin(headSdf(x, y, z), sdEllipsoid(x, y, z, 0, 1.678, -0.128, 0.034, 0.042, 0.036), 0.03) - 0.013;
  const o: V3 = [0, 1.71, -0.05];
  b.surface(b.seg(16, 10), b.seg(9, 6), false, (u, v, out) => {
    const a = (u * 2 - 1) * 1.5;
    const top = 0.066 - 0.01 * Math.abs(u * 2 - 1), bottom = -0.104 + 0.05 * (u * 2 - 1) ** 2;
    const y = top + (bottom - top) * v;
    dir.set(Math.sin(a) * 0.1, y, -Math.cos(a) * 0.1).normalize();
    MeshBuilder.shoot(f, o, dir, out);
  }, o, rubber, head, [0.26, 0.18]);
  for (const s of SIDES) {
    const n = dir.set(0.3 * s, 0.03, -1).normalize();
    const c: V3 = [0.0335 * s, 1.743, -0.141];
    const p = (d: number): V3 => [c[0] + n.x * d, c[1] + n.y * d, c[2] + n.z * d];
    b.cyl(p(0), p(0.021), 0.0305, 0.0285, 14, metal, head);
    b.cyl(p(0.018), p(0.0225), 0.024, 0.0235, 14, look('lens', L.plain, 0.1, 0, { metal: 0.85 }), head);
  }
  const d = new Vector3(-0.62, -0.32, -0.72).normalize();
  const q: V3 = [-0.034, 1.662, -0.142];
  const at = (t: number): V3 => [q[0] + d.x * t, q[1] + d.y * t, q[2] + d.z * t];
  b.cyl(at(0), at(0.03), 0.02, 0.02, 12, metal, head);
  b.cyl(at(0.022), at(0.062), 0.036, 0.036, 14, look('pouch', L.plain, 0.6), head);
  b.cyl(at(0.06), at(0.066), 0.03, 0.028, 12, metal, head, true);
  b.cyl([0, 1.672, -0.166], [0, 1.67, -0.186], 0.019, 0.017, 10, metal, head);
  const strap = look('strap', L.nylon, 0.85);
  for (const s of SIDES)
    b.strap([[0.08 * s, 1.752, -0.08], [0.0925 * s, 1.754, -0.03], [0.088 * s, 1.756, 0.035], [0, 1.758, 0.082]], [[s, 0, -0.3], [s, 0, 0], [s, 0, 0.5], [0, 0, 1]], 0.02, 0.004, strap, head, true);
}

const dir = new Vector3();

// --- elementy wspólne oporządzenia -----------------------------------------------------------

/** Głębokość tułowia w punkcie (x, y) z przodu (`front`) lub z tyłu, wzięta z przekrojów ubrania. */
function hug(list: Ring[], x: number, y: number, front: boolean, e = 2): number {
  const r = ringAt(list, y);
  const d = (1 - Math.min(1, Math.abs(x) / r[1]) ** e) ** (1 / e);
  return r[4] + (front ? -r[2] : r[3]) * d;
}

/** Przekrój tułowia na wysokości y. */
function ringAt(list: Ring[], y: number): Ring {
  let i = 0;
  while (i < list.length - 2 && list[i + 1][0] < y) i++;
  const p = list[i], q = list[i + 1];
  const t = Math.min(1, Math.max(0, (y - p[0]) / (q[0] - p[0])));
  return p.map((v, k) => v + (q[k] - v) * t) as Ring;
}

/** Taśma leżąca na tułowiu między dwoma punktami (x, y). */
function chestStrap(b: MeshBuilder, list: Ring[], from: [number, number], to: [number, number], front: boolean, width: number, thick: number, lk: Look, minor = false): void {
  const n = b.far ? 2 : 5;
  const pts: V3[] = [], up: V3[] = [];
  for (let i = 0; i <= n; i++) {
    const x = from[0] + ((to[0] - from[0]) * i) / n, y = from[1] + ((to[1] - from[1]) * i) / n;
    const z = hug(list, x, y, front);
    const dx = (hug(list, x + 0.01, y, front) - hug(list, x - 0.01, y, front)) / 0.02;
    pts.push([x, y, z + (front ? -0.004 : 0.004)]);
    up.push(front ? [dx, 0, -1] : [-dx, 0, 1]);
  }
  b.strap(pts, up, width, thick, lk, torsoSkin, minor);
}

function shoulderStrap(b: MeshBuilder, s: Side, x: number, width: number, thick: number, lk: Look, shirt: Ring[], list = shirt): void {
  const pts: V3[] = [], up: V3[] = [];
  // Do góry, dopóki koszula ma szerokość x; dalej taśma przechodzi przez wierzch barku.
  let top = 1.5;
  while (top < 1.6 && ringAt(shirt, top)[1] > x + 0.004) top += 0.004;
  const z = (y: number, front: boolean): number => {
    const a = hug(shirt, x, y, front), b0 = y < 1.44 ? hug(list, x, y, front) : a;
    return front ? Math.min(a, b0) - 0.003 : Math.max(a, b0) + 0.003;
  };
  const ys = [1.4, 1.45, 1.49, top - 0.018];
  const tilt = [0.1, 0.35, 0.8, 2];
  ys.forEach((y, i) => {
    pts.push([x * s, y, z(y, true)]);
    up.push([0.15 * s * i, tilt[i], -1]);
  });
  const mid = ringAt(shirt, top);
  pts.push([x * s, top - 0.004, mid[4]]);
  up.push([0.5 * s, 1, 0]);
  for (let i = 3; i >= 0; i--) {
    pts.push([x * s, ys[i], z(ys[i], false)]);
    up.push([0.15 * s * i, tilt[i], 1]);
  }
  b.strap(pts, up, width, thick, lk, torsoSkin);
}

function belt(b: MeshBuilder, lk: Look, buckle: Look): void {
  band(b, [0, 1.012, 0.013], 0.171, 0.119, 0.124, 0.024, lk, torsoSkin, 22, 2.2);
  b.box([0, 1.012, -0.11], [0.026, 0.019, 0.006], buckle, torsoSkin, { bev: 0.003, minor: true });
}

function holster(b: MeshBuilder, strap: Look, hard: Look): void {
  const skin = legSkin(1);
  const r = rotY(0, 0.08, -0.06);
  b.box([0.202, 0.83, -0.012], [0.016, 0.078, 0.036], hard, skin, { rot: r, bev: 0.008, taper: [1, 1.18] });
  b.box([0.206, 0.925, 0.002], [0.0125, 0.032, 0.02], look('hard', L.leather, 0.7), skin, { rot: rotY(0, 0.35, -0.06), bev: 0.005 });
  b.box([0.187, 0.93, 0.0], [0.006, 0.065, 0.024], strap, skin, { rot: r, bev: 0.003, minor: true });
  for (const y of [0.86, 0.785]) band(b, [0.104, y, 0.006], 0.098, 0.105, 0.108, 0.011, strap, skin, 14, 2, true);
}

function cargo(b: MeshBuilder, s: Side, lk: Look, y: number): void {
  const flat = { ...lk, fold: 0.25, mul: 0.94 };
  b.box([0.19 * s, y, 0.004], [0.016, 0.076, 0.062], flat, legSkin(s), { rot: rotY(0, 0, 0.09 * s), bev: 0.009 });
  b.box([0.205 * s, y + 0.054, 0.004], [0.006, 0.022, 0.064], { ...flat, mul: 1.02 }, legSkin(s), { rot: rotY(0, 0, 0.09 * s), bev: 0.004, minor: true });
}

function kneePad(b: MeshBuilder, s: Side, lk: Look, strap: Look): void {
  const skin = legSkin(s);
  const x = 0.115 * s;
  b.surface(b.seg(8, 5), b.seg(7, 4), false, (u, v, out) => {
    const a = (u * 2 - 1) * 1.15, t = v * 2 - 1;
    const bulge = 0.026 * (1 - t * t * 0.75) * (1 - (u * 2 - 1) ** 4 * 0.6) - (Math.abs(t) === 1 || u === 0 || u === 1 ? 0.014 : 0);
    const r = 0.07 + bulge;
    out.set(x + Math.sin(a) * r * 0.94, 0.505 - t * 0.075, -0.016 - Math.cos(a) * r + 0.008 * t);
  }, [x, 0.505, -0.02], lk, skin, [0.16, 0.15], (_u, v) => (Math.abs(v - 0.5) < 0.12 ? 1.35 : 1));
  for (const y of [0.548, 0.462]) band(b, [x, y, -0.014], 0.0765, 0.078, 0.082, 0.01, strap, skin, 12, 2, true);
}

// --- T ----------------------------------------------------------------------------------

function buildT(b: MeshBuilder): void {
  const all = b.mask;
  const pants = look('pants', L.cloth, 0.93, 0.48);
  const shirtA = look('shirt', L.cloth, 0.92, 0.5);
  const shirtB = look('shirt', L.plaid, 0.93, 0.8);
  const rig = look('rig', L.nylon, 0.88);
  const pouch = look('pouch', L.nylon, 0.9);
  const strap = look('strap', L.nylon, 0.85);
  const glove = look('glove', L.leather, 0.78);
  const hard = look('hard', L.plain, 0.55);
  const skin = look('skin', L.skin, 0.6);

  trousers(b, pants);
  boots(b, look('boot', L.leather, 0.82), look('sole', L.plain, 0.9));
  const jacket = (lk: Look): void =>
    b.loft({
      st: rings(T_SHIRT),
      nu: b.seg(22, 12), nv: b.seg(16, 11), look: lk, skin: torsoSkin,
      disp: (ang, _v, x, y, z) => (ridge3(x * 10 + 3, y * 8 + x * 5, z * 10) - 0.5) * 0.016 * smoothstep(1.52, 1.44, y) + Math.sin(ang * 5 + 1) * 0.004 * smoothstep(1.02, 0.92, y),
      foldAt: (_a, _v, _x, y) => (lk.fold ?? 0) * (0.8 + 0.5 * smoothstep(1.1, 0.98, y)),
    });
  // Wariant 0 i 2: podwinięte rękawy; wariant 1: kurtka z długim rękawem.
  b.mask = 0b010;
  jacket(shirtA);
  for (const s of SIDES) {
    sleeve(b, s, shirtA, 0.515, 0.003, 0.001);
    cuff(b, s, shirtA, 0.505, 0.55, 0.046, 0.041);
  }
  b.mask = 0b101;
  jacket(shirtB);
  for (const s of SIDES) {
    sleeve(b, s, shirtB, 0.372, 0.002, 0.003);
    cuff(b, s, shirtB, 0.352, 0.4, 0.0635, 0.0585);
    forearm(b, s, skin, 0.36);
  }
  b.mask = all;
  b.occEllipsoid([0, 1.3, 0.02], [0.175, 0.26, 0.118]);
  b.occEllipsoid([0, 1.05, 0.015], [0.165, 0.17, 0.114]);
  hand(b, 1, 'grip', glove, look('hard', L.leather, 0.7), skin);
  hand(b, -1, 'cup', glove, look('hard', L.leather, 0.7), skin);

  // ładownica na cztery magazynki
  band(b, [0, 1.135, 0.016], 0.181, 0.138, 0.133, 0.062, rig, torsoSkin, 24, 2.3);
  for (const x of [-0.117, -0.039, 0.039, 0.117]) {
    const r = rotY(-x * 2.6, 0.03);
    const z = -0.15 + x * x * 1.9;
    b.box([x, 1.13, z], [0.034, 0.082, 0.021], pouch, torsoSkin, { rot: r, bev: 0.008 });
    b.box([x, 1.196, z - 0.004], [0.036, 0.026, 0.0215], { ...pouch, mul: 0.86 }, torsoSkin, { rot: r, bev: 0.006 });
    b.box([x, 1.165, z - 0.0265], [0.009, 0.03, 0.0025], strap, torsoSkin, { rot: r, bev: 0.0015, minor: true, noAo: true });
  }
  for (const s of SIDES) {
    b.box([0.178 * s, 1.125, 0.0], [0.02, 0.058, 0.04], pouch, torsoSkin, { bev: 0.009 });
    shoulderStrap(b, s, 0.092, 0.036, 0.007, strap, T_SHIRT);
    chestStrap(b, T_SHIRT, [0.092 * s, 1.405], [-0.075 * s, 1.18], false, 0.034, 0.006, strap);
    chestStrap(b, T_SHIRT, [0.092 * s, 1.405], [0.088 * s, 1.19], true, 0.034, 0.006, strap);
  }
  // granaty i radio na szelkach
  b.cyl([0.093, 1.345, -0.152], [0.093, 1.29, -0.152], 0.019, 0.019, 10, look('pack', L.plain, 0.6), torsoSkin, true);
  b.box([-0.095, 1.335, -0.152], [0.02, 0.042, 0.013], hard, torsoSkin, { bev: 0.005 });
  b.tube([[-0.108, 1.37, -0.152], [-0.11, 1.47, -0.148]], [0.004, 0.003], 5, hard, torsoSkin, true);

  belt(b, look('belt', L.leather, 0.6), look('metal', L.plain, 0.4, 0, { metal: 0.7 }));
  b.box([-0.155, 0.955, 0.075], [0.04, 0.055, 0.026], pouch, torsoSkin, { rot: rotY(0.9), bev: 0.01 });
  b.box([0.186, 0.9, 0.03], [0.012, 0.075, 0.02], look('belt', L.leather, 0.65), legSkin(1), { rot: rotY(0, 0.1, -0.05), bev: 0.005 });
  b.box([0.188, 0.99, 0.025], [0.011, 0.035, 0.013], hard, legSkin(1), { rot: rotY(0, 0.1, -0.05), bev: 0.004, minor: true });
  for (const s of SIDES) cargo(b, s, pants, 0.7);
  b.mask = 0b011;
  kneePad(b, 1, look('mask', L.plain, 0.7), strap);
  b.mask = 0b010;
  kneePad(b, -1, look('mask', L.plain, 0.7), strap);
  // plecak z kocem
  b.mask = 0b010;
  b.box([0, 1.27, 0.186], [0.12, 0.15, 0.052], look('pack', L.nylon, 0.92, 0.3), torsoSkin, { bev: 0.03, taper: [0.88, 0.8] });
  b.box([0, 1.225, 0.243], [0.082, 0.072, 0.02], look('pack', L.nylon, 0.92, 0.2, { mul: 0.9 }), torsoSkin, { bev: 0.012 });
  b.cyl([-0.135, 1.44, 0.182], [0.135, 1.44, 0.182], 0.04, 0.04, 12, look('roll', L.cloth, 0.95, 0.5), torsoSkin);
  for (const s of SIDES) b.strap([[0.075 * s, 1.49, 0.16], [0.075 * s, 1.482, 0.21], [0.075 * s, 1.43, 0.225], [0.075 * s, 1.3, 0.242]], [[0, 1, 0], [0, 1, 0.6], [0, 0, 1], [0, 0, 1]], 0.018, 0.004, strap, torsoSkin, true);
  b.mask = all;

  tHead(b);
}

function scarf(b: MeshBuilder, lk: Look, big: number): void {
  const neckSkin = (_x: number, y: number, _z: number, w: Parameters<typeof torsoSkin>[3]): void => {
    const k = smoothstep(1.5, 1.6, y);
    w.add(B.chest, 1 - k);
    w.add(B.neck, k);
  };
  b.loft({
    st: rings([
      [1.485, 0.09, 0.07, 0.085, 0.004], [1.475, 0.122, 0.112, 0.108, -0.002], [1.505, 0.127, 0.121, 0.106, -0.004], [1.545, 0.106, 0.112, 0.09, -0.01],
      [1.585, 0.094, 0.108, 0.082, -0.018], [1.62, 0.082, 0.098, 0.074, -0.022], [1.625, 0.06, 0.07, 0.058, -0.02],
    ]),
    nu: b.seg(20, 11), nv: b.seg(12, 7), look: lk, skin: neckSkin,
    disp: (ang, _v, x, y, z) => big * (Math.sin(y * 150 + Math.sin(ang + 0.6) * 2.4 + ang * 0.8) * 0.0065 + (ridge3(x * 16, y * 26, z * 16) - 0.5) * 0.013),
  });
  // trójkąt materiału na piersi
  b.surface(b.seg(8, 5), b.seg(6, 4), false, (u, v, out) => {
    const w = (1 - v) ** 0.8;
    const x = (u * 2 - 1) * 0.105 * w;
    out.set(x, 1.505 - v * 0.135 + Math.abs(u * 2 - 1) * 0.02 * w, -0.112 - 0.034 * Math.sin(Math.min(1, v * 1.4) * 1.5) + x * x * 2.2 - Math.sin(u * 14) * 0.004 * w);
  }, [0, 1.42, 0.05], lk, neckSkin, [0.2, 0.14]);
}

function tHead(b: MeshBuilder): void {
  const cloth: Sdf = (x, y, z) => headSdf(x, y, z) - 0.006;
  const all = b.mask;
  b.occEllipsoid([0, 1.735, -0.045], [0.072, 0.115, 0.092]);
  b.occLimb([0, 1.5, 0], [0, 1.58, -0.012], 0.095, 0.07);

  // 0: arafatka owinięta wokół całej głowy, widać tylko oczy
  b.mask = 0b001;
  const sh = look('scarf', L.shemagh, 0.94, 0.4);
  const wrap: Sdf = (x, y, z) => {
    const base = smin(headSdf(x, y, z), sdEllipsoid(x, y, z, 0, 1.792, -0.026, 0.085, 0.082, 0.104), 0.03);
    const eyes = smoothstep(0.05, 0.022, Math.abs(y - 1.739)) * smoothstep(-0.07, -0.11, z);
    const diag = Math.sin((y * 1.0 + x * 0.42 + z * 0.22) * 145) * 0.0042 + (ridge3(x * 20, y * 30, z * 20) - 0.5) * 0.008;
    return base - 0.012 - diag * (1 - eyes) + eyes * 0.006;
  };
  headShell(b, wrap, sh, 26, 19, 2.55);
  eyeStrip(b, wrap, { ...sh, fold: 0, mul: 0.8 }, 0.0045, 0.0225, 1.0);
  scarf(b, sh, 1);
  // płat materiału spływający z tyłu głowy na kark i łopatki
  neck(b, sh, 0.01);
  b.surface(b.seg(14, 8), b.seg(8, 5), false, (u, v, out) => {
    const e = u * 2 - 1, a = e * lerp(1.0, 1.32, v);
    const spread = smoothstep(0.3, 1, v), wave = Math.sin(u * 21 + v * 3) * 0.006 * v;
    out.set(
      Math.sin(a) * (lerp(0.089, 0.098, v) + spread * 0.055 + wave), 1.775 - v * 0.335 + e * e * 0.09 * v,
      lerp(-0.034, 0.0, v) + Math.cos(a) * (lerp(0.118, 0.1, smoothstep(0, 0.45, v)) + spread * 0.052 + wave),
    );
  }, [0, 1.55, -0.05], sh, (_x, y, _z, w) => {
    const k = smoothstep(1.56, 1.7, y);
    w.add(B.head, k);
    w.add(B.chest, 1 - k);
  }, [0.26, 0.34], (u, v) => 0.92 + 0.12 * Math.sin(u * 19 + v * 3));

  // 1: kominiarka i szal na szyi
  b.mask = 0b010;
  const mask = look('mask', L.knit, 0.95, 0.12);
  headShell(b, cloth, mask, 20, 13, 2.55);
  eyeStrip(b, cloth, { ...mask, mul: 0.85 });
  neck(b, mask, 0.008);
  cap(b, look('hat', L.camo, 0.93, 0.2), 1);
  // 2: chusta na głowie, okulary i szal zasłaniający usta
  b.mask = 0b100;
  headShell(b, headSdf, look('skin', L.skin, 0.58), 20, 12, 2.2);
  // komin naciągnięty na nos
  headShell(b, (x, y, z) => headSdf(x, y, z) - 0.01 * smoothstep(1.728, 1.712, y + Math.abs(x) * 0.12) - (ridge3(x * 18, y * 34, z * 18) - 0.5) * 0.006 + 0.003, look('scarf', L.cloth, 0.95, 0.4), 20, 13, 2.55);
  bandana(b, look('wrap', L.shemagh, 0.92, 0.35));
  sunglasses(b);
  b.mask = 0b110;
  scarf(b, look('scarf', L.cloth, 0.95, 0.7), 0.9);
  b.mask = 0b100;
  neck(b, look('skin', L.skin, 0.6));
  b.mask = all;
}

function bandana(b: MeshBuilder, lk: Look): void {
  const C: V3 = [0, 1.76, -0.032];
  const f: Sdf = (x, y, z) => Math.min(headSdf(x, y, z), sdEllipsoid(x, y, z, 0, 1.77, -0.03, 0.079, 0.093, 0.1)) - 0.006 - Math.sin((y + z * 0.35) * 130) * 0.0022;
  b.surface(b.seg(20, 10), b.seg(9, 6), true, (u, v, out) => {
    const a = u * Math.PI * 2 + Math.PI;
    const edge = 1.4 + (1 - Math.cos(a)) * 0.13;
    const p = Math.min(1, v / 0.88) * edge;
    dir.set(Math.sin(a) * Math.sin(p), Math.cos(p), -Math.cos(a) * Math.sin(p));
    MeshBuilder.shoot(f, C, dir, out);
    if (v > 0.88) out.lerp(dir.set(C[0], out.y, C[2]), 0.09);
  }, C, lk, head, [0.6, 0.2]);
  b.occEllipsoid([0, 1.79, -0.032], [0.078, 0.075, 0.098]);
  b.box([0.0, 1.735, 0.078], [0.016, 0.013, 0.012], lk, head, { bev: 0.006 });
  b.strap([[0.006, 1.73, 0.084], [0.018, 1.68, 0.1], [0.026, 1.63, 0.102]], [[0, 0, 1], [0, 0.3, 1], [0, 0, 1]], 0.03, 0.004, lk, head, true);
  b.strap([[-0.006, 1.73, 0.084], [-0.022, 1.69, 0.103], [-0.036, 1.65, 0.106]], [[0, 0, 1], [0, 0.3, 1], [0, 0, 1]], 0.03, 0.004, lk, head, true);
}

function sunglasses(b: MeshBuilder): void {
  const frame = look('goggle', L.plain, 0.35);
  const lens = look('lens', L.plain, 0.12, 0, { metal: 0.6 });
  for (const s of SIDES) {
    b.surface(b.seg(6, 4), b.seg(4, 3), false, (u, v, out) => {
      const x = 0.007 + u * 0.054, t = v * 2 - 1;
      const k = Math.sqrt(1 - Math.abs(u * 2 - 1) ** 4 * 0.75);
      out.set(x * s, 1.7405 - t * 0.0195 * k, -0.1575 + x * x * 6.5 + t * t * 0.002);
    }, [0.034 * s, 1.74, -0.08], lens, head, [0.05, 0.04]);
    b.tube([[0.004 * s, 1.754, -0.158], [0.034 * s, 1.762, -0.151], [0.066 * s, 1.756, -0.128], [0.078 * s, 1.75, -0.09], [0.08 * s, 1.747, -0.03]], [0.0034, 0.0034, 0.0034, 0.003, 0.003], 4, frame, head);
  }
}

// --- całość --------------------------------------------------------------------------------

const DUST: Record<Team, Color> = { CT: new Color(0x8c7a5e), T: new Color(0xa08a66) };
const CLEAN = new Set(['lens', 'eyes', 'goggle']);

/** Geometrie wariantów jednej drużyny; `q` = gęstość siatki. */
export function buildTeam(team: Team, q: number): BufferGeometry[] {
  const b = new MeshBuilder(q);
  b.mask = 0b111;
  if (team === 'CT') buildCT(b);
  else buildT(b);
  const dust = DUST[team];
  return b.build(PALETTES[team], (x, y, z, ny, slot, c) => {
    if (CLEAN.has(slot)) return;
    c.lerp(dust, grime(x, y, z, ny) * (y > 1.55 ? 0.35 : 1) * (team === 'CT' ? 0.24 : 0.36) * (slot === 'sole' ? 0.4 : 1));
  });
}
