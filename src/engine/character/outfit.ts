/**
 * Stroje obu drużyn, po trzy na stronę.
 * T: 0 arafatka i koszula w musztardową kratę, 1 oliwkowa kominiarka i beżowa kamizelka, 2 brodacz w czapce i piaskowej kurtce.
 * CT: 0 szturmowiec w hełmie z przyłbicą, goglach i masce, 1 agentka bez hełmu w kurtce z napisami, 2 zwiadowca w kamuflażu z noktowizorem.
 */
import { Color, Vector3, type BufferGeometry } from 'three';
import type { Team } from '../../map/MapData';
import { lerp, smoothstep } from '../math';
import { smin, type Sdf } from '../SdfMesh';
import {
  armPoint, band, boots, collar, cuff, EYES, face, faceSdf, forearm, gaiter, grime, hand, headSdf, headShell, holed, hoodSdf, jaw, MOUTH, neck, opening, polar, pulledHair, rotY, shell, sleeve, sleeveText, trousers,
} from './body';
import { MeshBuilder, noise3, ridge3, type Look, type Palette, type Station } from './mesh';
import { B, armSkin, legSkin, rigid, sideBones, torsoSkin, type Side, type V3 } from './rig';
import { sdEllipsoid } from './sdf';
import { L, PRINT } from './surface';

export const VARIANTS = 3;
const SIDES = [-1, 1] as const;
const head = rigid(B.head);
const ALL = 0b111;

type Ring = [y: number, a: number, f: number, b: number, z: number];
const rings = (list: Ring[], e = 2): Station[] => list.map(([y, a, f, b, z]) => ({ at: [0, y, z], a, f, b, e }));

// --- palety -----------------------------------------------------------------------------

const CT_BASE: Palette = {
  shirt: 0x242c37, pants: 0x212831, vest: 0x222529, pouch: 0x2d3137, strap: 0x1f2226, belt: 0x1b1d20, glove: 0x232528, hard: 0x17191c,
  boot: 0x1f2022, sole: 0x131415, helmet: 0x26303b, mask: 0x202327, goggle: 0x16181b, glass: 0xffffff, pad: 0x212a35, mag: 0x34373c, face: 0xffffff,
  skin: 0xc08c6c, tag: 0x8c939b, patch: 0x121417, metal: 0x565c63, filter: 0x7f6a3f, visor: 0x2a3641,
};
const T_BASE: Palette = {
  shirt: 0xae7a38, pants: 0x65553c, rig: 0x54492f, pouch: 0x4d4429, strap: 0x26251f, belt: 0x2a251c, glove: 0x43301f, hard: 0x1d1a16,
  boot: 0x46321f, sole: 0x201a14, scarf: 0xc4b08a, wrap: 0x6a1c26, mask: 0x2c241e, skin: 0xa9764f, mag: 0x6a3616, metal: 0x6b6250, face: 0xffffff,
  pack: 0x4d4a30, roll: 0x6e5c40, hat: 0xad9469, lens: 0x17191a, goggle: 0x8a7443, lining: 0x776a45, fringe: 0xd8cdb2, patch: 0x6a1c26, hair: 0x2b1c12,
};
const PALETTES: Record<Team, Palette[]> = {
  CT: [
    CT_BASE,
    {
      ...CT_BASE, shirt: 0x1f293c, pants: 0x4b545d, vest: 0x4b4838, pouch: 0x434030, strap: 0x37352a, belt: 0x2a2620, glove: 0x6c6f71, hard: 0x3a3d40, boot: 0x4a3827, sole: 0x1f1a15,
      hair: 0x5d3f27, cup: 0x9a855b, patch: 0x1b2436, tag: 0xd9d8cf, mag: 0x2b2d2f,
    },
    { ...CT_BASE, shirt: 0x37424f, pants: 0x2f3947, vest: 0x1e2227, pouch: 0x282c33, helmet: 0x2f3945, mask: 0x17191d, cup: 0x25292d, glove: 0x2b2e33, pad: 0x1e2023, boot: 0x26282b, tag: 0x7d8a96, skin: 0xa87857 },
  ],
  T: [
    T_BASE,
    {
      ...T_BASE, shirt: 0xcdbcb0, pants: 0x5a5139, rig: 0xb9a47c, pouch: 0x6b5f3d, strap: 0x575842, belt: 0x33342a, glove: 0x6a6c6b, hard: 0x4c4e4c, boot: 0x3c2d1e, mask: 0x514e36,
      pad: 0xa8946d, clip: 0x3f5a3a, metal: 0x55565a, holster: 0x7a5a35,
    },
    {
      ...T_BASE, shirt: 0xa5865c, pants: 0x786c50, rig: 0x4d4c34, pouch: 0x44432e, strap: 0x3b3a26, belt: 0x4a3220, glove: 0x4b3420, boot: 0x553c25, hat: 0x7f3b24, skin: 0xb07c58,
      lining: 0xcdbb95, pack: 0x5b4a2c, roll: 0x8b3a2a, mask: 0x3a2f24, metal: 0x4a4c4f,
    },
  ],
};

const look = (color: string, layer: Look['layer'], rough: number, fold = 0, extra: Partial<Look> = {}): Look => ({ color, layer, rough, fold, ...extra });
const FACE_ON = { color: 'patch', layer: L.print, rough: 0.8 } as const;

/** Naszywka: cienka płytka z nadrukiem. `side` 1 = na piersi, −1 = na plecach. */
function patch(b: MeshBuilder, x: number, y: number, z: number, w: number, h: number, cell: readonly [number, number, number, number], side: 1 | -1, color = 'patch', tilt = 0): void {
  const nz = -side;
  b.surface(1, 1, false, (u, v, out) => {
    out.set(x + (0.5 - u) * w * side, y + (0.5 - v) * h, z + nz * 0.0035 - (0.5 - v) * h * tilt * nz);
  }, [x, y, z - nz * 0.2], { ...FACE_ON, color }, torsoSkin, [1, 1], undefined, (u, v) => [cell[0] + (cell[2] - cell[0]) * u, cell[1] + (cell[3] - cell[1]) * v]);
  if (b.far) return;
  b.box([x, y, z], [w / 2, h / 2, 0.003], { color, layer: L.nylon, rough: 0.85 }, torsoSkin, { rot: rotY(0, -Math.atan(tilt) * nz), bev: 0.0015, minor: true, noAo: true });
}

/** Koszula lub kurtka: tułów z fałdami i pogniecionym dołem. */
function top(b: MeshBuilder, lk: Look, list: Ring[], nu = 22, nv = 16, rough = 0.016): void {
  b.loft({
    st: rings(list), nu: b.seg(nu, 12), nv: b.seg(nv, 11), look: lk, skin: torsoSkin,
    disp: (ang, _v, x, y, z) => (ridge3(x * 10 + 3, y * 8 + x * 5, z * 10) - 0.5) * rough * smoothstep(1.52, 1.44, y) + Math.sin(ang * 5 + 1) * 0.004 * smoothstep(1.02, 0.92, y),
    foldAt: (_a, _v, _x, y) => (lk.fold ?? 0) * (0.8 + 0.5 * smoothstep(1.1, 0.98, y)),
  });
}

/** Rękawy podwinięte pod łokieć, z odsłoniętym przedramieniem. */
function rolled(b: MeshBuilder, lk: Look, roll: Look, skin: Look): void {
  for (const s of SIDES) {
    sleeve(b, s, lk, 0.362, 0.002, 0.003);
    cuff(b, s, roll, 0.338, 0.392, 0.0635, 0.058);
    forearm(b, s, skin, 0.36);
  }
}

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

/** Kurtka agentki wystaje spod kamizelki aż na biodra. */
const HEM: Ring[] = [[1.1, 0.15, 0.1, 0.1, 0.014], [1.085, 0.16, 0.112, 0.112, 0.014], [1.02, 0.168, 0.118, 0.12, 0.014], [0.955, 0.178, 0.124, 0.134, 0.014], [0.93, 0.178, 0.124, 0.134, 0.014], [0.935, 0.155, 0.1, 0.11, 0.014]];

function buildCT(b: MeshBuilder): void {
  const cloth = look('shirt', L.cloth, 0.9, 0.8);
  const camo = look('shirt', L.camo, 0.92, 0.7);
  const vest = look('vest', L.molle, 0.88);
  const nylon = look('pouch', L.nylon, 0.86);
  const strap = look('strap', L.nylon, 0.82);
  const glove = look('glove', L.leather, 0.8);
  const hard = look('hard', L.plain, 0.5);

  // --- ubranie: 0 mundur, 1 kurtka i jeansy, 2 kamuflaż
  b.mask = 0b001;
  trousers(b, look('pants', L.cloth, 0.92, 0.45));
  b.mask = 0b010;
  trousers(b, look('pants', L.cloth, 0.94, 0.3), true);
  b.mask = 0b100;
  trousers(b, look('pants', L.camo, 0.93, 0.45));
  b.mask = ALL;
  boots(b, look('boot', L.leather, 0.62), look('sole', L.plain, 0.85));
  const shirt = (lk: Look, letters: boolean): void => {
    for (const s of SIDES) {
      const from = b.mark;
      sleeve(b, s, lk, 0.515, letters ? 0.003 : 0, 0.001);
      if (letters) sleeveText(b, s, from);
      cuff(b, s, letters ? lk : look('strap', L.nylon, 0.86), 0.508, 0.545, 0.0445, 0.04);
    }
  };
  // Tułów munduru i kurtki to ta sama siatka, różnią się kolorem.
  b.mask = 0b011;
  top(b, cloth, CT_SHIRT, 20, 14, 0.01);
  b.mask = 0b100;
  top(b, camo, CT_SHIRT, 20, 14, 0.01);
  b.mask = 0b001;
  shirt(cloth, false);
  b.mask = 0b010;
  shirt(cloth, true);
  b.loft({ st: rings(HEM), nu: b.seg(20, 11), nv: b.seg(7, 5), look: cloth, skin: torsoSkin, disp: (ang, _v, x, y, z) => (ridge3(x * 12, y * 10, z * 12) - 0.5) * 0.012 + Math.sin(ang * 6) * 0.003 });
  b.mask = 0b100;
  shirt(camo, false);
  b.mask = ALL;
  b.occEllipsoid([0, 1.3, 0.02], [0.17, 0.26, 0.112]);
  b.occEllipsoid([0, 1.07, 0.015], [0.148, 0.14, 0.1]);
  hand(b, 1, 'grip', glove, hard);
  hand(b, -1, 'cup', glove, hard);

  // --- kamizelka: płat wokół tułowia, pod pachami chowa się pod bluzę
  b.loft({ st: rings(CT_VEST, 3), nu: b.seg(24, 14), nv: b.seg(10, 7), look: vest, skin: torsoSkin, foldAt: () => 0.12 });
  b.box([0, 1.298, 0.164], [0.13, 0.142, 0.014], vest, torsoSkin, { bev: 0.011, taper: [0.82, 1], noAo: true });
  b.occEllipsoid([0, 1.25, 0.012], [0.17, 0.23, 0.14]);
  for (const s of SIDES) shoulderStrap(b, s, 0.108, 0.054, 0.012, strap, CT_SHIRT, CT_VEST, 0.009);
  b.mask = 0b110;
  b.box([0, 1.298, -0.146], [0.126, 0.13, 0.014], vest, torsoSkin, { bev: 0.011, taper: [0.8, 1], noAo: true });
  b.mask = ALL;
  // magazynki z przodu
  for (const x of [-0.081, 0, 0.081]) {
    const r = rotY(-x * 2.2);
    const z = -0.176 + Math.abs(x) * 0.12;
    b.box([x, 1.148, z], [0.0355, 0.062, 0.017], nylon, torsoSkin, { rot: r, bev: 0.007 });
    b.box([x, 1.22, z + 0.001], [0.028, 0.016, 0.0115], look('mag', L.plain, 0.55), torsoSkin, { rot: r, bev: 0.004, minor: true });
    b.box([x, 1.178, z - 0.0185], [0.012, 0.03, 0.0025], strap, torsoSkin, { rot: r, bev: 0.002, minor: true, noAo: true });
  }
  for (const s of SIDES) b.box([0.176 * s, 1.15, -0.02], [0.018, 0.058, 0.046], nylon, torsoSkin, { bev: 0.008 });

  b.mask = 0b101;
  belt(b, look('belt', L.nylon, 0.8), look('hard', L.plain, 0.45));
  b.box([-0.135, 0.985, 0.098], [0.045, 0.06, 0.03], nylon, torsoSkin, { rot: rotY(0.75), bev: 0.012 });
  b.box([-0.168, 0.975, -0.03], [0.02, 0.045, 0.035], nylon, torsoSkin, { rot: rotY(0.1), bev: 0.008 });
  for (const s of SIDES) {
    kneePad(b, s, look('pad', L.plain, 0.62), strap);
    band(b, [0.124 * s, 0.4, 0], 0.076, 0.072, 0.088, 0.011, strap, legSkin(s), 12, 2, true);
  }
  b.mask = 0b001;
  cargo(b, -1, look('pants', L.cloth, 0.92, 0.45), 0.7);
  b.mask = 0b100;
  cargo(b, -1, look('pants', L.camo, 0.93, 0.45), 0.7);
  b.mask = ALL;
  holster(b, strap, hard);

  b.mask = 0b001;
  assault(b, vest, nylon, strap, hard);
  b.mask = 0b010;
  agent(b, cloth, nylon, strap);
  b.mask = 0b100;
  scout(b, nylon, strap, hard);
  b.mask = ALL;
}

/** CT 0: ciężka kamizelka z kołnierzem i naramiennikami, hełm z podniesioną przyłbicą, lustrzane gogle i półmaska z filtrem. */
function assault(b: MeshBuilder, vest: Look, nylon: Look, strap: Look, hard: Look): void {
  const trim = look('pad', L.trim, 0.82);
  // Przedni panel z lamówką, taśmy i napis.
  b.surface(b.seg(8, 5), b.seg(6, 4), false, (u, v, out) => {
    const e = u * 2 - 1, y = 1.442 - v * 0.225, w = lerp(0.098, 0.134, smoothstep(0, 0.45, v));
    out.set(-e * w, y - (1 - v) ** 3 * 0.018 * (1 - e * e), -0.165 + e * e * 0.017 + (Math.abs(e) > 0.99 ? 0.016 : 0) + (v === 0 || v === 1 ? 0.014 : 0));
  }, [0, 1.33, 0.1], { ...vest, color: 'vest', layer: L.trim }, torsoSkin, [1, 1], undefined, (u, v) => [u, v]);
  for (const y of [1.312, 1.268]) b.box([0, y, -0.168], [0.112, 0.011, 0.0045], strap, torsoSkin, { bev: 0.002, minor: true, noAo: true });
  b.box([0.052, 1.29, -0.174], [0.014, 0.03, 0.006], hard, torsoSkin, { bev: 0.003, minor: true });
  patch(b, -0.004, 1.37, -0.169, 0.15, 0.052, PRINT.swat, 1);
  patch(b, 0, 1.36, 0.181, 0.17, 0.062, PRINT.swat, -1);
  b.box([0, 1.255, 0.188], [0.1, 0.062, 0.018], nylon, torsoSkin, { bev: 0.011 });
  // Kołnierz ochronny.
  neck(b, look('mask', L.knit, 0.95, 0.12), 0.012);
  b.surface(b.seg(22, 12), 5, true, (u, v, out) => {
    const a = u * Math.PI * 2 + Math.PI, c = Math.cos(a);
    const [r, y] = ([[0.128, 1.498], [0.118, 1.53], [0.108, 1.566], [0.1, 1.574], [0.093, 1.566], [0.094, 1.52]] as const)[Math.round(v * 5)];
    out.set(Math.sin(a) * r, y - Math.max(0, c) * 0.03 * smoothstep(1.5, 1.56, y) + Math.max(0, -c) * 0.008, -0.002 - c * r * 1.04);
  }, [0, 1.53, 0], trim, rigid(B.chest), [1, 1], undefined, (u, v) => [0.5 + 0.3 * Math.sin(u * Math.PI * 4), 0.36 - v * 0.42]);
  for (const s of SIDES) shoulderPad(b, s, trim);
  b.tube([[-0.118, 1.42, 0.176], [-0.128, 1.5, 0.18], [-0.132, 1.62, 0.184]], [0.006, 0.0045, 0.003], 5, hard, torsoSkin, true);

  // --- głowa
  const rubber = look('mask', L.plain, 0.5, 0, { mul: 1.5 });
  const o: V3 = [0, 1.7, -0.05];
  // Kaptur pod hełmem i półmaska z wysuniętym przodem.
  shell(b, (x, y, z) => headSdf(x, y, z) - 0.006, look('mask', L.knit, 0.95, 0.12), 18, 7, () => polar(o, 1.8), () => 2.6, o, { lips: [false, false] });
  const snout: Sdf = (x, y, z) => smin(headSdf(x, y, z) - 0.012, sdEllipsoid(x, y, z, 0, 1.668, -0.142, 0.03, 0.036, 0.036), 0.03);
  shell(b, snout, rubber, 18, 8, (a) => polar(o, 1.717 - 0.012 * a * a), (a) => 2.42 - 0.3 * a * a, o, { half: 1.3 });
  const metal = look('metal', L.plain, 0.42, 0, { metal: 0.5 });
  b.cyl([0, 1.668, -0.17], [0, 1.664, -0.192], 0.022, 0.019, 12, metal, head);
  b.cyl([0, 1.6642, -0.1905], [0, 1.664, -0.194], 0.013, 0.012, 10, hard, head, true);
  const d = new Vector3(-0.74, -0.18, -0.6).normalize(), q: V3 = [-0.034, 1.668, -0.138];
  const at = (t: number): V3 => [q[0] + d.x * t, q[1] + d.y * t, q[2] + d.z * t];
  b.cyl(at(0), at(0.026), 0.021, 0.021, 10, metal, head);
  b.cyl(at(0.02), at(0.052), 0.033, 0.033, 14, look('filter', L.plain, 0.5, 0, { metal: 0.25 }), head);
  b.cyl(at(0.05), at(0.056), 0.028, 0.025, 12, metal, head, true);
  b.cyl([0.046, 1.668, -0.122], [0.066, 1.666, -0.14], 0.016, 0.014, 10, metal, head);
  goggles(b, strap, 0.104);
  for (const s of SIDES) b.strap([[0.07 * s, 1.672, -0.098], [0.087 * s, 1.684, -0.055], [0.089 * s, 1.7, 0.0]], [[s, 0, -0.4], [s, 0, 0], [s, 0, 0.2]], 0.017, 0.004, strap, head, true);

  // Hełm: niżej na uszach i karku niż hełm zwiadowcy, z lamówką na krawędzi.
  helmet(b, look('helmet', L.trim, 0.66), [0.108, 0.117, 0.131], (a) => {
    const c = Math.cos(a);
    return 1.781 - smoothstep(0.55, 0.1, c) * 0.05 - smoothstep(-0.2, -0.9, c) * 0.018;
  }, (u, v) => [0.5 + 0.34 * Math.sin(u * Math.PI * 6), v < 0.84 ? 0.5 + (v / 0.84) * 0.46 : 0.99]);
  // Przyłbica odchylona na wierzch hełmu.
  const H: V3 = [0, 1.757, -0.03];
  for (const [r0, out, rough] of [[0.017, true, 0.14], [0.011, false, 0.3]] as const)
    b.surface(b.seg(16, 8), b.seg(6, 3), false, (u, v, p) => {
      const e = u * 2 - 1, a = e * 1.3, q = lerp(1.3, 0.6 + 0.42 * Math.abs(e) ** 2.6, v), k = r0 + (1 - v) * 0.009;
      p.set(H[0] + Math.sin(a) * Math.sin(q) * (0.108 + k), H[1] + Math.cos(q) * (0.117 + k), H[2] - Math.cos(a) * Math.sin(q) * (0.131 + k));
    }, out ? H : [0, 1.95, -0.4], look('visor', L.trim, rough, 0, { metal: 0.5 }), head, [1, 1], undefined, (u, v) => [0.07 + u * 0.86, 0.09 + v * 0.84]);
  for (const s of SIDES) b.cyl([0.103 * s, 1.806, -0.052], [0.124 * s, 1.808, -0.054], 0.016, 0.014, 10, hard, head);
}

/** Naramiennik: dwie wypukłe płyty obracające się z ramieniem. */
function shoulderPad(b: MeshBuilder, s: Side, lk: Look): void {
  const bones = sideBones(s);
  const skin: Parameters<MeshBuilder['loft']>[0]['skin'] = (_x, _y, _z, w) => {
    w.add(bones.uarm, 0.72);
    w.add(bones.clav, 0.28);
  };
  const c0 = new Vector3(...armPoint(-0.02, s)), axis = new Vector3(...armPoint(0.2, s)).sub(c0).normalize();
  const out = new Vector3(s, 0.55, 0.12), side = new Vector3();
  out.addScaledVector(axis, -out.dot(axis)).normalize();
  side.crossVectors(axis, out).multiplyScalar(s);
  for (const [from, len, r0, half] of [[-0.03, 0.115, 0.073, 1.25], [0.062, 0.058, 0.07, 1.05]] as const) {
    if (b.far && from > 0) continue;
    b.surface(b.seg(10, 6), b.seg(5, 3), false, (u, v, p) => {
      const e = u * 2 - 1, a = e * half, edge = Math.abs(e) > 0.99 || v === 0 || v === 1;
      const r = r0 + 0.012 * Math.sin(Math.min(1, v * 1.15) * Math.PI * 0.8) - (edge ? 0.009 : 0) - (from < 0 ? (1 - v) ** 2 * 0.022 : 0);
      p.copy(c0).addScaledVector(axis, from + 0.02 + v * len * (1 - e * e * 0.16)).addScaledVector(out, Math.cos(a) * r).addScaledVector(side, Math.sin(a) * r);
    }, [c0.x + axis.x * 0.06, c0.y + axis.y * 0.06, c0.z + axis.z * 0.06], lk, skin, [1, 1], undefined, (u, v) => [u, v]);
  }
}

/** CT 1: agentka bez hełmu: kurtka z żółtym napisem na rękawach, oliwkowa kamizelka z kieszeniami, słuchawki i jeansy. */
function agent(b: MeshBuilder, cloth: Look, nylon: Look, strap: Look): void {
  const skin = look('skin', L.skin, 0.58);
  const hard = look('hard', L.plain, 0.55);
  collar(b, { ...cloth, fold: 0.3 }, resting(CT_SHIRT), 0.36, 0.9);
  neck(b, skin, -0.004);
  // Kieszenie na piersi, jasna naszywka, radio z przewodem.
  b.box([0.062, 1.372, -0.167], [0.047, 0.032, 0.011], nylon, torsoSkin, { bev: 0.006 });
  b.box([0.062, 1.392, -0.1785], [0.045, 0.013, 0.003], { ...nylon, mul: 1.18 }, torsoSkin, { bev: 0.002, minor: true, noAo: true });
  patch(b, -0.05, 1.372, -0.162, 0.082, 0.034, PRINT.light, 1, 'tag');
  b.box([-0.05, 1.302, -0.166], [0.052, 0.026, 0.01], nylon, torsoSkin, { bev: 0.006 });
  b.box([0.066, 1.292, -0.167], [0.03, 0.04, 0.012], nylon, torsoSkin, { bev: 0.006 });
  b.box([0.066, 1.334, -0.168], [0.02, 0.012, 0.009], hard, torsoSkin, { bev: 0.003, minor: true });
  b.box([-0.115, 1.412, -0.139], [0.02, 0.034, 0.014], hard, torsoSkin, { rot: rotY(0.35, -0.2), bev: 0.005, minor: true });
  for (const s of SIDES) {
    b.box([0.165 * s, 1.262, -0.055], [0.014, 0.036, 0.032], nylon, torsoSkin, { rot: rotY(0.25 * s), bev: 0.007, minor: true });
    b.box([0.1 * s, 1.452, -0.127], [0.024, 0.014, 0.007], hard, torsoSkin, { rot: rotY(0, -0.4), bev: 0.003, minor: true });
  }
  patch(b, 0, 1.36, 0.181, 0.2, 0.066, PRINT.agent, -1);
  b.box([0, 1.245, 0.19], [0.094, 0.06, 0.02], nylon, torsoSkin, { bev: 0.012 });
  b.box([0, 1.272, 0.212], [0.092, 0.028, 0.004], { ...nylon, mul: 1.15 }, torsoSkin, { bev: 0.003, minor: true, noAo: true });
  belt(b, look('belt', L.leather, 0.6), look('metal', L.plain, 0.4, 0, { metal: 0.6 }));

  // --- głowa
  face(b, L.agent);
  jaw(b, skin);
  pulledHair(b, look('hair', L.hair, 0.52));
  headset(b, look('cup', L.plain, 0.6), strap, true);
}

/** CT 2: zwiadowca w szaroniebieskim kamuflażu: kominiarka, hełm z podniesionym noktowizorem i radio z anteną. */
function scout(b: MeshBuilder, nylon: Look, strap: Look, hard: Look): void {
  const mask = look('mask', L.knit, 0.95, 0.12);
  b.box([-0.045, 1.36, -0.17], [0.05, 0.03, 0.012], nylon, torsoSkin, { bev: 0.006 });
  patch(b, -0.045, 1.366, -0.1835, 0.07, 0.03, PRINT.tag, 1);
  b.box([0.065, 1.36, -0.169], [0.026, 0.034, 0.013], nylon, torsoSkin, { bev: 0.006, minor: true });
  for (const s of SIDES) b.box([0.17 * s, 1.145, 0.078], [0.018, 0.05, 0.034], nylon, torsoSkin, { rot: rotY(-0.5 * s), bev: 0.008, minor: true });
  b.box([-0.118, 1.34, 0.18], [0.03, 0.066, 0.022], look('hard', L.plain, 0.6), torsoSkin, { bev: 0.006 });
  b.tube([[-0.128, 1.4, 0.184], [-0.13, 1.53, 0.19], [-0.136, 1.78, 0.2]], [0.006, 0.0045, 0.003], 5, hard, torsoSkin);
  b.box([0.03, 1.3, 0.198], [0.092, 0.125, 0.028], nylon, torsoSkin, { bev: 0.018, taper: [0.86, 0.8] });
  b.box([0.03, 1.27, 0.23], [0.062, 0.06, 0.012], { ...nylon, mul: 0.85 }, torsoSkin, { bev: 0.008, minor: true });
  b.box([-0.1, 1.45, -0.128], [0.02, 0.028, 0.014], hard, torsoSkin, { rot: rotY(0, -0.35), bev: 0.005, minor: true });
  b.tube([[-0.1, 1.425, -0.14], [-0.118, 1.33, -0.158], [-0.15, 1.2, -0.12], [-0.17, 1.17, -0.06]], [0.0045, 0.0045, 0.0045, 0.0045], 5, hard, torsoSkin, true);

  // --- głowa
  const cloth: Sdf = (x, y, z) => hoodSdf(x, y, z) - 0.006;
  gaiter(b, mask);
  neck(b, mask, 0.006);
  headShell(b, holed(cloth, [EYES]), mask, 24, 14, 2.55);
  opening(b, cloth, EYES, { ...mask, mul: 0.8 }, 16, 6);
  b.occEllipsoid([0, 1.735, -0.045], [0.072, 0.115, 0.092]);
  helmet(b, look('helmet', L.plain, 0.82, 0, { mul: 0.95 }), [0.103, 0.114, 0.127], (a) => 1.779 + 0.01 * Math.sin(a) ** 2 - smoothstep(-0.25, -0.95, Math.cos(a)) * 0.066);
  for (const s of SIDES) {
    b.box([0.1035 * s, 1.8, -0.022], [0.0045, 0.0075, 0.052], hard, head, { bev: 0.003 });
    b.strap([[0.093 * s, 1.782, -0.04], [0.085 * s, 1.72, -0.062], [0.058 * s, 1.648, -0.105], [0, 1.609, -0.128]], [[s, 0.1, 0], [s, -0.1, -0.2], [s, -0.7, -0.5], [0, -1, -0.3]], 0.014, 0.0035, strap, head, true);
  }
  b.box([0, 1.812, 0.092], [0.034, 0.024, 0.011], look('pouch', L.nylon, 0.86), head, { rot: rotY(0, -0.35), bev: 0.006, minor: true });
  // Noktowizor: wysięgnik i cztery tubusy uniesione nad czoło.
  b.box([0, 1.828, -0.152], [0.019, 0.02, 0.008], hard, head, { rot: rotY(0, 0.42), bev: 0.003 });
  b.box([0, 1.862, -0.166], [0.012, 0.024, 0.014], hard, head, { rot: rotY(0, 0.3), bev: 0.004 });
  const tube = look('hard', L.plain, 0.4, 0, { mul: 1.7 });
  for (const s of SIDES)
    for (const [x, splay] of [[0.0195, 0.04], [0.053, 0.2]] as const) {
      const n = new Vector3(splay * s, 0.62, -0.72).normalize();
      const p: V3 = [x * s, 1.872 - splay * 0.03, -0.163 + splay * 0.055];
      const q = (t: number): V3 => [p[0] + n.x * t, p[1] + n.y * t, p[2] + n.z * t];
      b.cyl(q(-0.024), q(0.03), 0.0145, 0.0168, 10, tube, head);
      b.cyl(q(0.0295), q(0.0312), 0.0128, 0.0118, 10, look('glass', L.lens, 0.12, 0, { metal: 0.5, mul: 0.5 }), head, true);
    }
  headset(b, look('cup', L.plain, 0.55), strap, false);
}

/** Nauszniki, mikrofon i, gdy `over`, pałąk przez głowę. */
function headset(b: MeshBuilder, cup: Look, strap: Look, over: boolean): void {
  const hard = look('hard', L.plain, 0.5);
  for (const s of SIDES) {
    const x = (over ? 0.088 : 0.0935) * s;
    const st = (dx: number, k: number): Station => ({ at: [x + dx * s, 1.726, -0.026], a: 0.0295 * k, f: 0.038 * k, b: 0.038 * k, e: 2.7 });
    b.loft({ st: [st(-0.016, 0.9), st(0.004, 1), st(0.014, 0.88), st(0.0165, 0.6), st(0.0145, 0.55), st(0.0146, 0)], nu: b.seg(12, 8), nv: b.seg(6, 4), look: cup, skin: head, right: [0, 0, 1], front: [0, 1, 0] });
    if (over) b.loft({ st: [st(-0.022, 0.8), st(-0.02, 1.08), st(-0.009, 1.1), st(-0.006, 0.8)], nu: b.seg(12, 8), nv: 3, look: hard, skin: head, right: [0, 0, 1], front: [0, 1, 0] });
    b.occEllipsoid([x, 1.726, -0.026], [0.018, 0.036, 0.029]);
  }
  if (over) {
    const pts: V3[] = [], up: V3[] = [], p = new Vector3(), d = new Vector3();
    const hair: Sdf = (x, y, z) => headSdf(x, y, z) - 0.0115;
    for (let i = 0; i <= 8; i++) {
      const a = ((i / 8) * 2 - 1) * 1.5;
      d.set(Math.sin(a), Math.cos(a), 0);
      MeshBuilder.shoot(hair, [0, 1.742, -0.028], d, p);
      pts.push(i === 0 || i === 8 ? [Math.sign(a) * 0.0935, 1.752, -0.027] : [p.x, p.y, p.z]);
      up.push([d.x, d.y, 0]);
    }
    b.strap(pts, up, 0.028, 0.008, { ...strap, color: 'cup', layer: L.nylon }, head);
  }
  b.tube([[0.098, 1.706, -0.05], [0.084, 1.676, -0.104], [0.036, 1.661, -0.158]], [0.0035, 0.003, 0.003], 4, hard, head, true);
  b.box([0.029, 1.6605, -0.1625], [0.012, 0.0065, 0.0065], hard, head, { rot: rotY(0.4), bev: 0.003, minor: true, noAo: true });
}

/** Skorupa hełmu: `cut` = wysokość dolnej krawędzi zależnie od azymutu (0 = przód). */
function helmet(b: MeshBuilder, lk: Look, R: V3, cut: (a: number) => number, uvOf?: (u: number, v: number) => [number, number]): void {
  const C: V3 = [0, 1.757, -0.03];
  b.surface(b.seg(22, 12), b.seg(11, 7), true, (u, v, out) => {
    const a = u * Math.PI * 2 + Math.PI;
    const edge = Math.acos((cut(a) - C[1]) / R[1]);
    const shellV = Math.min(1, v / 0.84);
    const p = shellV * edge;
    const inner = v > 0.84 ? (v - 0.84) / 0.16 : 0;
    const k = 1 - inner * 0.13 + smoothstep(0.86, 1, shellV) * 0.022 * (1 - inner);
    out.set(C[0] + Math.sin(a) * Math.sin(p) * R[0] * k, C[1] + Math.cos(p) * R[1] - inner * 0.002, C[2] - Math.cos(a) * Math.sin(p) * R[2] * k);
  }, C, lk, head, [0.7, 0.28], (_u, v, x, y, z) => (v > 0.9 ? 0.35 : 0.92 + noise3(x * 60, y * 60, z * 60) * 0.16), uvOf);
  b.occEllipsoid([0, 1.79, -0.03], [0.098, 0.075, 0.12]);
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
  }, [0, cy, -0.05], look('glass', L.lens, 0.1, 0, { metal: 0.55 }), head, [1, 1], undefined, (u, v) => [u, v]);
  const y = cy + 0.004;
  for (const s of SIDES)
    b.strap([[0.087 * s, y, -0.066], [0.096 * s, y + 0.004, -0.02], [0.088 * s, y + 0.012, 0.035], [0.05 * s, y + 0.016, 0.074], [0, y + 0.018, 0.084]],
      [[s, 0, -0.2], [s, 0, 0], [s, 0, 0.5], [s * 0.5, 0, 1], [0, 0, 1]], 0.026, 0.004, strap, head, true);
}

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

/** Wysokość wierzchu ubrania w odległości `r` od osi szyi: tam opiera się kołnierz. */
const resting = (list: Ring[]) => (a: number, r: number): number => {
  const c = Math.cos(a), s = Math.sin(a);
  let y = 1.6;
  for (; y > 1.4; y -= 0.004) {
    const k = ringAt(list, y), d = c > 0 ? k[2] : k[3], z = 0.004 - c * r - k[4];
    if (((s * r) / k[1]) ** 2 + (z / d) ** 2 <= 1) break;
  }
  return y;
};

/** Taśma leżąca na tułowiu między dwoma punktami (x, y). */
function chestStrap(b: MeshBuilder, list: Ring[], from: [number, number], to: [number, number], front: boolean, width: number, thick: number, lk: Look, minor = false): void {
  const n = b.far ? 2 : 5;
  const pts: V3[] = [], up: V3[] = [];
  for (let i = 0; i <= n; i++) {
    const x = from[0] + ((to[0] - from[0]) * i) / n, y = from[1] + ((to[1] - from[1]) * i) / n;
    const z = hug(list, x, y, front);
    const dx = (hug(list, x + 0.01, y, front) - hug(list, x - 0.01, y, front)) / 0.02;
    pts.push([x, y, z + (front ? -0.0085 : 0.0085)]);
    up.push(front ? [dx, 0, -1] : [-dx, 0, 1]);
  }
  b.strap(pts, up, width, thick, lk, torsoSkin, minor);
}

/** `over` podnosi taśmę na barku nad kołnierz i fałdy. */
function shoulderStrap(b: MeshBuilder, s: Side, x: number, width: number, thick: number, lk: Look, shirt: Ring[], list = shirt, over = 0.004): void {
  const pts: V3[] = [], up: V3[] = [];
  // Do góry, dopóki koszula ma szerokość x; dalej taśma przechodzi przez wierzch barku.
  let top = 1.5;
  while (top < 1.6 && ringAt(shirt, top)[1] > x + 0.004) top += 0.004;
  const z = (y: number, front: boolean): number => {
    const a = hug(shirt, x, y, front), b0 = y < 1.44 ? hug(list, x, y, front) : a;
    const gap = list === shirt ? 0.007 : 0.003;
    return front ? Math.min(a, b0) - gap : Math.max(a, b0) + gap;
  };
  const ys = [1.4, 1.45, 1.49, top - 0.018 + over * 0.6];
  const tilt = [0.1, 0.35, 0.8, 2];
  ys.forEach((y, i) => {
    pts.push([x * s, y, z(y, true)]);
    up.push([0.3 * s * i, tilt[i], -1]);
  });
  const mid = ringAt(shirt, top);
  pts.push([(x + over * 0.4) * s, top - 0.004 + over, mid[4]]);
  up.push([0.95 * s, 1, 0]);
  for (let i = 3; i >= 0; i--) {
    pts.push([x * s, ys[i], z(ys[i], false)]);
    up.push([0.3 * s * i, tilt[i], 1]);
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
  const glove = look('glove', L.leather, 0.78);
  const skin = look('skin', L.skin, 0.6);
  const pants = look('pants', L.cloth, 0.93, 0.36);
  trousers(b, pants);
  boots(b, look('boot', L.leather, 0.82), look('sole', L.plain, 0.9));
  for (const s of SIDES) cargo(b, s, pants, 0.7);
  hand(b, 1, 'grip', glove, look('hard', L.leather, 0.7), skin);
  hand(b, -1, 'cup', glove, look('hard', L.leather, 0.7), skin);
  b.occEllipsoid([0, 1.3, 0.02], [0.175, 0.26, 0.118]);
  b.occEllipsoid([0, 1.05, 0.015], [0.165, 0.17, 0.114]);
  b.occEllipsoid([0, 1.735, -0.045], [0.072, 0.115, 0.092]);
  b.occLimb([0, 1.5, 0], [0, 1.58, -0.012], 0.095, 0.07);
  b.mask = 0b001;
  desert(b, skin);
  b.mask = 0b010;
  militia(b, skin);
  b.mask = 0b100;
  bearded(b, skin);
  b.mask = ALL;
}

/** T 0: koszula w musztardową kratę, ciemne szelki, chusta w bordowe pasy, okulary i arafatka z frędzlami. */
function desert(b: MeshBuilder, skin: Look): void {
  const shirt = look('shirt', L.plaid, 0.93, 0.45);
  const strap = look('strap', L.nylon, 0.85);
  const pouch = look('pouch', L.nylon, 0.9);
  const hard = look('hard', L.plain, 0.55);
  const red = look('wrap', L.cloth, 0.93, 0.5);
  top(b, shirt, T_SHIRT);
  rolled(b, shirt, look('lining', L.cloth, 0.93, 0.5), skin);
  // Plisa z guzikami i kieszenie z klapkami.
  chestStrap(b, T_SHIRT, [0, 1.36], [0, 0.93], true, 0.032, 0.003, { ...shirt, mul: 0.8 });
  for (const s of SIDES) {
    const z = hug(T_SHIRT, 0.062, 1.31, true) - 0.005, r = rotY(-0.34 * s, 0.03);
    b.box([0.062 * s, 1.3, z], [0.04, 0.048, 0.006], { ...shirt, fold: 0.3, mul: 0.92 }, torsoSkin, { rot: r, bev: 0.004 });
    b.box([0.062 * s, 1.34, z - 0.005], [0.042, 0.017, 0.005], { ...shirt, fold: 0.2, mul: 1.08 }, torsoSkin, { rot: r, bev: 0.003, minor: true });
    b.cyl([0.062 * s, 1.332, z - 0.009], [0.062 * s, 1.332, z - 0.013], 0.006, 0.005, 8, hard, torsoSkin, true);
  }
  // Szelki z klamrami i pas z ładownicami.
  for (const s of SIDES) {
    shoulderStrap(b, s, 0.118, 0.042, 0.008, strap, T_SHIRT, T_SHIRT, 0.012);
    chestStrap(b, T_SHIRT, [0.118 * s, 1.41], [0.128 * s, 1.05], true, 0.042, 0.007, strap);
    chestStrap(b, T_SHIRT, [0.118 * s, 1.41], [0.05 * s, 1.05], false, 0.042, 0.007, strap);
    b.box([0.123 * s, 1.235, hug(T_SHIRT, 0.123, 1.235, true) - 0.016], [0.026, 0.02, 0.006], hard, torsoSkin, { rot: rotY(-0.6 * s), bev: 0.003 });
  }
  band(b, [0, 1.028, 0.014], 0.186, 0.135, 0.137, 0.029, look('belt', L.nylon, 0.8), torsoSkin, 24, 2.1);
  b.box([0, 1.028, -0.125], [0.03, 0.022, 0.006], look('metal', L.plain, 0.4, 0, { metal: 0.7 }), torsoSkin, { bev: 0.003, minor: true });
  for (const [x, z, a] of [[0.092, -0.117, -0.42], [-0.092, -0.117, 0.42], [-0.156, -0.066, 1.0]] as const) {
    b.box([x, 1.018, z], [0.034, 0.058, 0.021], pouch, torsoSkin, { rot: rotY(a), bev: 0.008 });
    b.box([x, 1.058, z - 0.003], [0.036, 0.022, 0.0225], { ...pouch, mul: 1.2 }, torsoSkin, { rot: rotY(a), bev: 0.005 });
  }
  b.box([-0.14, 0.985, 0.095], [0.045, 0.065, 0.032], pouch, torsoSkin, { rot: rotY(0.8), bev: 0.012 });
  b.box([0.13, 0.99, 0.1], [0.045, 0.05, 0.028], pouch, torsoSkin, { rot: rotY(-0.75), bev: 0.012 });
  // Opaska z węzłem na prawym ramieniu i tarcze na barkach.
  armBand(b, 1, red, 0.262);
  for (const s of SIDES) armPatch(b, s);

  // --- głowa
  const sh = look('scarf', L.shemagh, 0.94, 0.4);
  const o: V3 = [0, 1.735, -0.04];
  shell(b, faceSdf, look('skin', L.skin, 0.66), 20, 3, () => polar(o, 1.79), () => polar(o, 1.7), o, { lips: [false, false] });
  turban(b);
  aviators(b);
  // Arafatka: naciągnięta na nos, owinięta wokół szyi i spuszczona na pierś.
  const m: V3 = [0, 1.69, -0.05];
  const folds: Sdf = (x, y, z) => smin(headSdf(x, y, z), sdEllipsoid(x, y, z, 0, 1.664, -0.112, 0.05, 0.05, 0.05), 0.03) - 0.013
    - Math.sin((y * 1.0 + Math.abs(x) * 0.55) * 160) * 0.0028 - (ridge3(x * 20, y * 30, z * 20) - 0.5) * 0.007;
  shell(b, folds, sh, 24, 11, (a) => polar(m, 1.7245 + 0.004 * Math.cos(a * 2) - 0.012 * smoothstep(2, 3, Math.abs(a))), () => 2.55, m, { lips: [true, false] });
  scarf(b, sh, 1.15);
  drape(b, sh, red);
  neck(b, sh, 0.012);
}

/** Chusta zawiązana z tyłu głowy: pasy idą wokół, końce zwisają na kark. */
function turban(b: MeshBuilder): void {
  const lk = look('hat', L.wrap, 0.93, 0.3);
  const C: V3 = [0, 1.76, -0.032];
  const f: Sdf = (x, y, z) => smin(headSdf(x, y, z), sdEllipsoid(x, y, z, 0, 1.785, -0.024, 0.079, 0.083, 0.1), 0.02) - 0.0125
    - Math.sin((y + z * 0.3 + x * 0.16) * 135) * 0.0026 - (ridge3(x * 14, y * 34, z * 14) - 0.5) * 0.006;
  shell(b, f, lk, 24, 11, () => 0.02, (a) => polar(C, 1.7625 - 0.03 * smoothstep(0.75, 1.6, Math.abs(a)) - 0.022 * smoothstep(1.8, 3, Math.abs(a))), C, { lips: [false, true], size: [0.6, 0.24], uvOf: (u, v) => [u * 2.5, 0.12 + v * 0.8] });
  b.occEllipsoid([0, 1.79, -0.032], [0.084, 0.078, 0.104]);
  const red = look('wrap', L.cloth, 0.93, 0.4), tan = look('hat', L.shemagh, 0.93, 0.4);
  // węzeł i dwa końce
  b.tube([[0.026, 1.752, 0.072], [0.004, 1.745, 0.092], [-0.024, 1.738, 0.078]], [0.013, 0.0175, 0.013], 7, red, head);
  ribbon(b, [[-0.004, 1.738, 0.09], [-0.022, 1.695, 0.108], [-0.036, 1.64, 0.112], [-0.045, 1.585, 0.122]], 0.05, red);
  ribbon(b, [[0.008, 1.738, 0.09], [0.024, 1.7, 0.104], [0.03, 1.655, 0.108], [0.04, 1.61, 0.116]], 0.044, tan);
}

/** Zwisający koniec chusty: wygięty pas materiału widoczny z obu stron. */
function ribbon(b: MeshBuilder, pts: V3[], width: number, lk: Look): void {
  for (const s of [1, -1] as const)
    b.surface(b.seg(4, 2), pts.length - 1, false, (u, v, out) => {
      const p = pts[Math.round(v * (pts.length - 1))], e = u * 2 - 1, w = width * (0.55 + 0.45 * Math.min(1, v * 2));
      out.set(p[0] + (e * w) / 2, p[1] + Math.abs(e) * 0.006 * v, p[2] - e * e * 0.012 + s * 0.0022 + Math.sin(e * 3 + v * 4) * 0.004);
    }, [pts[1][0], pts[1][1], pts[1][2] - s], s > 0 ? lk : { ...lk, mul: 0.7 }, head, [width, 0.16]);
}

/** Płat arafatki na piersi: bordowy pas wzdłuż boku i frędzle na ukośnym dolnym brzegu. */
function drape(b: MeshBuilder, lk: Look, red: Look): void {
  const at = (u: number, v: number, lift: number, out: Vector3): void => {
    // Górny brzeg przy szyi, dolny opada od lewego barku do rogu na środku piersi.
    const x0 = lerp(0.118, -0.122, u), y0 = 1.515 - 0.02 * Math.sin(u * Math.PI);
    const x1 = lerp(0.062, -0.13, u), y1 = lerp(1.25, 1.41, u ** 0.85);
    const x = lerp(x0, x1, v), y = lerp(y0, y1, v);
    const wave = Math.sin(u * 15 + v * 5) * 0.0045 + Math.sin(u * 7 - v * 9) * 0.004;
    out.set(x, y, hug(T_SHIRT, x, Math.min(y, 1.47), true) - 0.014 - 0.024 * Math.sin(Math.PI * Math.min(1, u * 0.9 + 0.08)) * (1 - v * 0.55) - 0.028 * (1 - v) ** 2 - wave - lift);
  };
  const skin = scarfSkin;
  b.surface(b.seg(14, 7), b.seg(11, 6), false, (u, v, out) => at(u, v, 0, out), [0, 1.42, 0.08], lk, skin, [0.24, 0.24]);
  b.surface(2, b.seg(9, 5), false, (u, v, out) => at(0.05 + u * 0.17, 0.12 + v * 0.88, 0.0035, out), [0, 1.42, 0.08], red, skin, [0.03, 0.22]);
  if (b.far) return;
  const N = 36;
  b.surface(N, 1, false, (u, v, out) => {
    at(u, 1, 0.0015, out);
    if (v === 0) return;
    const long = Math.round(u * N) & 1;
    out.y -= long ? 0.03 : 0.004;
    out.x += long ? 0.004 : 0;
    out.z += long ? 0.004 : 0;
  }, [0, 1.42, 0.08], look('fringe', L.cloth, 0.95), skin, [0.24, 0.03]);
}

/** Opaska na ramieniu z węzłem i krótkim końcem. */
function armBand(b: MeshBuilder, s: Side, lk: Look, d: number): void {
  const skin = armSkin(s);
  const st = (t: number, r: number): Station => ({ at: armPoint(d + t, s), a: r, f: r, b: r });
  b.loft({ st: [st(-0.03, 0.058), st(-0.027, 0.0655), st(0, 0.068), st(0.026, 0.0665), st(0.03, 0.058)], nu: b.seg(14, 8), nv: b.seg(7, 4), look: lk, skin, front: [0, 1, 0], disp: (ang, v) => Math.sin(v * 16 + ang) * 0.0028 });
  const c = armPoint(d, s);
  b.box([c[0] + 0.066 * s, c[1] + 0.012, c[2] + 0.018], [0.013, 0.017, 0.02], lk, skin, { bev: 0.008 });
  b.box([c[0] + 0.076 * s, c[1] - 0.03, c[2] + 0.034], [0.004, 0.036, 0.015], lk, skin, { rot: rotY(0.3, 0.25, 0.2 * s), bev: 0.002 });
}

/** Bordowa tarcza na boku ramienia, obrócona razem z nim. */
function armPatch(b: MeshBuilder, s: Side): void {
  const p = armPoint(0.1, s), q = armPoint(0.17, s);
  const down = new Vector3(q[0] - p[0], q[1] - p[1], q[2] - p[2]).normalize(), out = new Vector3(s, 0.42, 0.1);
  out.addScaledVector(down, -out.dot(down)).normalize();
  const side = new Vector3().crossVectors(down, out).multiplyScalar(-1);
  const [u0, v0, u1, v1] = PRINT.crest;
  b.surface(b.seg(4, 2), 2, false, (u, v, o) => {
    const e = u * 2 - 1, r = 0.0665 - e * e * 0.0085;
    o.set(p[0], p[1], p[2]).addScaledVector(down, (v - 0.5) * 0.066).addScaledVector(out, r).addScaledVector(side, e * 0.027);
  }, p, { ...FACE_ON }, armSkin(s), [1, 1], undefined, (u, v) => [u0 + (u1 - u0) * u, v0 + (v1 - v0) * v]);
}

/** T 1: oliwkowa kominiarka, jasna koszula w różową kratę i beżowa kamizelka z płytami. */
function militia(b: MeshBuilder, skin: Look): void {
  const shirt = look('shirt', L.check, 0.93, 0.7);
  const plate = look('rig', L.nylon, 0.9, 0.12);
  const strap = look('strap', L.nylon, 0.85);
  const pouch = look('pouch', L.nylon, 0.9);
  const clip = look('clip', L.plain, 0.5);
  const hard = look('hard', L.plain, 0.55);
  top(b, shirt, CT_SHIRT, 20, 13, 0.012);
  rolled(b, shirt, shirt, skin);
  collar(b, shirt, resting(CT_SHIRT), 0.42, 0.9);

  // Kamizelka: pas boczny, płyty z obszyciem i zielone klamry na ramionach.
  b.loft({ st: rings(CT_VEST, 3), nu: b.seg(24, 14), nv: b.seg(9, 6), look: plate, skin: torsoSkin });
  b.occEllipsoid([0, 1.25, 0.012], [0.17, 0.23, 0.14]);
  b.box([0, 1.3, -0.148], [0.124, 0.128, 0.015], { ...plate, mul: 1.06 }, torsoSkin, { bev: 0.012, taper: [0.8, 1], noAo: true });
  b.box([0, 1.3, 0.164], [0.128, 0.138, 0.015], { ...plate, mul: 1.02 }, torsoSkin, { bev: 0.012, taper: [0.82, 1], noAo: true });
  b.box([0, 1.36, -0.165], [0.078, 0.036, 0.004], { ...plate, mul: 0.86 }, torsoSkin, { bev: 0.003, noAo: true });
  for (const x of [-0.078, 0, 0.078]) b.box([x, 1.27, -0.165 + Math.abs(x) * 0.05], [0.03, 0.036, 0.006], { ...plate, mul: 0.94 }, torsoSkin, { rot: rotY(-x * 1.2), bev: 0.004, minor: true });
  b.box([0, 1.212, -0.166], [0.12, 0.012, 0.005], strap, torsoSkin, { bev: 0.003, noAo: true });
  // Osłona brzucha z przeszyciami i pas boczny.
  b.box([0, 1.113, -0.137], [0.112, 0.043, 0.012], { ...plate, mul: 0.92 }, torsoSkin, { bev: 0.008, noAo: true });
  for (const x of [-0.056, 0, 0.056]) b.box([x, 1.113, -0.1495], [0.0025, 0.036, 0.002], { ...plate, mul: 0.6 }, torsoSkin, { bev: 0.001, minor: true, noAo: true });
  band(b, [0, 1.165, 0.012], 0.176, 0.147, 0.144, 0.014, { ...plate, mul: 0.8 }, torsoSkin, 24, 3);
  for (const s of SIDES) {
    shoulderStrap(b, s, 0.112, 0.062, 0.016, { ...plate, color: 'pad' }, CT_SHIRT, CT_VEST, 0.009);
    b.box([0.1 * s, 1.437, -0.139], [0.03, 0.02, 0.008], clip, torsoSkin, { rot: rotY(0, -0.35), bev: 0.004 });
    b.box([0.1 * s, 1.405, -0.151], [0.022, 0.026, 0.005], strap, torsoSkin, { rot: rotY(0, -0.12), bev: 0.003 });
    b.box([0.174 * s, 1.2, 0.0], [0.013, 0.038, 0.05], { ...plate, mul: 0.88 }, torsoSkin, { bev: 0.007 });
  }
  // Pas z ładownicami, kabura z tyłu biodra.
  band(b, [0, 1.015, 0.013], 0.176, 0.122, 0.127, 0.029, look('belt', L.nylon, 0.8), torsoSkin, 24, 2.2);
  b.box([0, 1.015, -0.113], [0.03, 0.021, 0.007], hard, torsoSkin, { bev: 0.003, minor: true });
  for (const [x, z, a] of [[0.078, -0.115, -0.36], [-0.078, -0.115, 0.36], [0.142, -0.078, -0.95], [-0.142, -0.078, 0.95]] as const) {
    b.box([x, 1.0, z], [0.031, 0.052, 0.02], pouch, torsoSkin, { rot: rotY(a), bev: 0.007 });
    b.box([x, 1.036, z - 0.002], [0.033, 0.019, 0.0215], { ...pouch, mul: 1.18 }, torsoSkin, { rot: rotY(a), bev: 0.005, minor: true });
  }
  const tan = look('holster', L.leather, 0.65);
  b.box([-0.19, 0.93, 0.012], [0.017, 0.085, 0.036], tan, legSkin(-1), { rot: rotY(0, 0.08, 0.06), bev: 0.008, taper: [1, 1.15] });
  b.box([-0.196, 1.025, 0.02], [0.012, 0.03, 0.019], hard, legSkin(-1), { rot: rotY(0, 0.3, 0.06), bev: 0.005 });
  b.box([0.16, 0.985, 0.07], [0.03, 0.06, 0.04], pouch, torsoSkin, { rot: rotY(-0.5), bev: 0.012 });
  b.box([0, 0.99, 0.142], [0.052, 0.046, 0.022], pouch, torsoSkin, { bev: 0.01 });

  // --- głowa: kominiarka z otworem na oczy i drugim na usta
  const mask = look('mask', L.knit, 0.95, 0.12);
  const cloth: Sdf = (x, y, z) => hoodSdf(x, y, z) - 0.0075 - (ridge3(x * 14, y * 20, z * 14) - 0.5) * 0.003;
  headShell(b, holed(cloth, [EYES, MOUTH]), mask, 26, 18, 2.55);
  opening(b, cloth, EYES, { ...mask, mul: 0.8 }, 16, 6);
  opening(b, cloth, MOUTH, { ...mask, mul: 0.8 }, 8, 5);
  neck(b, mask, 0.004);
}

/** T 2: rdzawa czapka, broda, piaskowa kurtka z kożuchem, oliwkowa uprząż z magazynkami i plecak. */
function bearded(b: MeshBuilder, skin: Look): void {
  const coat = look('shirt', L.cloth, 0.94, 0.42);
  const rig = look('rig', L.nylon, 0.88);
  const pouch = look('pouch', L.nylon, 0.9);
  const strap = look('strap', L.nylon, 0.85);
  const hard = look('hard', L.plain, 0.55);
  const fur = look('lining', L.knit, 0.97, 0.7);
  top(b, coat, T_SHIRT);
  for (const s of SIDES) {
    sleeve(b, s, coat, 0.505, 0.004, 0.001);
    cuff(b, s, fur, 0.488, 0.538, 0.05, 0.045);
  }
  collar(b, fur, resting(T_SHIRT), 0.3, 1.02, 1.3);
  // Listwa w barwie kurtki: ciemny zamek chował się miejscami w fałdach i wyglądał na poszarpany.
  chestStrap(b, T_SHIRT, [0.004, 1.44], [0.004, 0.93], true, 0.034, 0.009, { ...coat, mul: 0.82 });

  // Uprząż na cztery magazynki, z których wystają rdzawe końcówki.
  band(b, [0, 1.135, 0.016], 0.181, 0.138, 0.133, 0.062, rig, torsoSkin, 24, 2.3);
  for (const x of [-0.117, -0.039, 0.039, 0.117]) {
    const r = rotY(-x * 2.6, 0.03), z = -0.15 + x * x * 1.9;
    b.box([x, 1.125, z], [0.034, 0.076, 0.021], pouch, torsoSkin, { rot: r, bev: 0.008 });
    b.box([x, 1.214, z - 0.001], [0.027, 0.026, 0.0135], look('mag', L.plain, 0.5), torsoSkin, { rot: r, bev: 0.005 });
    b.box([x, 1.168, z - 0.0265], [0.009, 0.034, 0.0025], strap, torsoSkin, { rot: r, bev: 0.0015, minor: true, noAo: true });
  }
  for (const s of SIDES) {
    b.box([0.178 * s, 1.125, 0.0], [0.02, 0.058, 0.04], pouch, torsoSkin, { bev: 0.009 });
    shoulderStrap(b, s, 0.112, 0.04, 0.008, strap, T_SHIRT, T_SHIRT, 0.014);
    chestStrap(b, T_SHIRT, [0.112 * s, 1.405], [0.098 * s, 1.19], true, 0.04, 0.006, strap);
  }
  b.cyl([0.1, 1.345, -0.152], [0.1, 1.285, -0.156], 0.02, 0.02, 10, look('pack', L.plain, 0.6), torsoSkin, true);
  b.box([-0.1, 1.33, -0.15], [0.021, 0.044, 0.013], hard, torsoSkin, { rot: rotY(0.25), bev: 0.005 });
  b.tube([[-0.113, 1.37, -0.148], [-0.116, 1.47, -0.144]], [0.004, 0.003], 5, hard, torsoSkin, true);
  b.box([0.186, 0.9, 0.03], [0.012, 0.075, 0.02], look('belt', L.leather, 0.65), legSkin(1), { rot: rotY(0, 0.1, -0.05), bev: 0.005 });
  for (const s of SIDES) kneePad(b, s, look('mask', L.plain, 0.7), strap);
  // Plecak ze zwiniętym kocem.
  b.box([0, 1.27, 0.186], [0.12, 0.15, 0.052], look('pack', L.nylon, 0.92, 0.3), torsoSkin, { bev: 0.03, taper: [0.88, 0.8] });
  b.box([0, 1.225, 0.243], [0.082, 0.072, 0.02], look('pack', L.nylon, 0.92, 0.2, { mul: 1.15 }), torsoSkin, { bev: 0.012 });
  b.cyl([-0.135, 1.44, 0.182], [0.135, 1.44, 0.182], 0.04, 0.04, 12, look('roll', L.cloth, 0.95, 0.5), torsoSkin);
  for (const s of SIDES) b.strap([[0.075 * s, 1.49, 0.16], [0.075 * s, 1.482, 0.21], [0.075 * s, 1.43, 0.225], [0.075 * s, 1.3, 0.242]], [[0, 1, 0], [0, 1, 0.6], [0, 0, 1], [0, 0, 1]], 0.018, 0.004, strap, torsoSkin, true);

  // --- głowa
  face(b, L.beard);
  jaw(b, skin);
  neck(b, skin);
  // Krótkie włosy między czapką a karkiem; z przodu zostaje twarz.
  const nape: V3 = [0, 1.72, -0.03];
  b.surface(b.seg(14, 8), b.seg(4, 3), false, (u, v, out) => {
    const a = (u * 2 - 1) * 2.05, p = lerp(polar(nape, 1.76), polar(nape, 1.648, 0.085), v);
    MeshBuilder.shoot((x, y, z) => headSdf(x, y, z) - 0.0085, nape, new Vector3(Math.sin(a) * Math.sin(p), Math.cos(p), Math.cos(a) * Math.sin(p)), out);
  }, nape, look('hair', L.hair, 0.95), head, [0.3, 0.1]);
  beard(b);
  beanie(b);
}

/** Broda od baków po szyję: strzępiasty dolny brzeg i pasma w dół. */
function beard(b: MeshBuilder): void {
  const lk = look('hair', L.hair, 0.95);
  const o: V3 = [0, 1.7, -0.06];
  const f: Sdf = (x, y, z) => {
    const chin = sdEllipsoid(x, y, z, 0, 1.625, -0.118, 0.046, 0.05, 0.04);
    return smin(headSdf(x, y, z) - 0.0085, chin, 0.02) - (ridge3(x * 60, y * 9, z * 60) - 0.5) * 0.006 - (noise3(x * 26, y * 16, z * 26) - 0.5) * 0.007;
  };
  shell(b, f, lk, 24, 9, (a) => {
    const c = Math.abs(a);
    // Pod wargą nisko, na policzku wyżej, przy uchu do baków.
    return polar(o, 1.655 + 0.022 * smoothstep(0.18, 0.42, c) + 0.026 * smoothstep(0.5, 1.0, c) + 0.06 * smoothstep(1.1, 1.5, c));
  }, (a) => 2.5 - 0.42 * smoothstep(0.9, 1.6, Math.abs(a)), o, { half: 1.78, size: [0.36, 0.14] });
  for (const s of SIDES) b.tube([[0.002 * s, 1.6865, -0.1525], [0.016 * s, 1.683, -0.1495], [0.029 * s, 1.672, -0.1385], [0.033 * s, 1.658, -0.1305]], [0.0055, 0.0065, 0.006, 0.0045], 5, lk, head);
}

/** Dziergana czapka z wywiniętym brzegiem, naciągnięta na uszy. */
function beanie(b: MeshBuilder): void {
  const lk = look('hat', L.knit, 0.96, 0.15);
  const C: V3 = [0, 1.76, -0.032];
  const f: Sdf = (x, y, z) => smin(headSdf(x, y, z), sdEllipsoid(x, y, z, 0, 1.79, -0.014, 0.076, 0.09, 0.096), 0.02) - 0.011 - (ridge3(x * 12, y * 16, z * 12) - 0.5) * 0.007;
  const low = (a: number): number => 1.784 - 0.058 * smoothstep(0.6, 1.5, Math.abs(a)) - 0.012 * smoothstep(1.9, 3, Math.abs(a));
  shell(b, f, lk, 22, 9, () => 0.02, (a) => polar(C, low(a) + 0.012), C, { lips: [false, false], size: [0.6, 0.2] });
  shell(b, (x, y, z) => f(x, y, z) - 0.006, { ...lk, mul: 0.92 }, 22, 3, (a) => polar(C, low(a) + 0.036), (a) => polar(C, low(a)), C, { size: [0.65, 0.05] });
  b.occEllipsoid([0, 1.79, -0.032], [0.082, 0.078, 0.102]);
}

const scarfSkin = (_x: number, y: number, _z: number, w: Parameters<typeof torsoSkin>[3]): void => {
  const k = smoothstep(1.5, 1.6, y);
  w.add(B.chest, 1 - k);
  w.add(B.neck, k);
};

/** Zwoje materiału na szyi. */
function scarf(b: MeshBuilder, lk: Look, big: number): void {
  b.loft({
    st: rings([
      [1.485, 0.09, 0.07, 0.085, 0.004], [1.475, 0.126, 0.116, 0.09, -0.002], [1.505, 0.131, 0.126, 0.104, -0.004], [1.545, 0.112, 0.118, 0.096, -0.01],
      [1.585, 0.098, 0.112, 0.088, -0.018], [1.62, 0.084, 0.1, 0.078, -0.022], [1.625, 0.06, 0.07, 0.058, -0.02],
    ]),
    nu: b.seg(20, 11), nv: b.seg(12, 7), look: lk, skin: scarfSkin,
    disp: (ang, _v, x, y, z) => big * (Math.sin(y * 150 + Math.sin(ang + 0.6) * 2.4 + ang * 0.8) * 0.0065 + (ridge3(x * 16, y * 26, z * 16) - 0.5) * 0.013),
  });
}

/** Okulary-pilotki: łezki z cienką metalową oprawką. */
function aviators(b: MeshBuilder): void {
  const frame = look('goggle', L.plain, 0.35, 0, { metal: 0.7 });
  const lens = look('lens', L.plain, 0.08, 0, { metal: 0.35 });
  // Obrys łezki: szerszy u góry, opadający ku zewnętrznej stronie.
  const at = (s: Side, t: number, k: number, lift: number, out: Vector3): void => {
    const c = Math.cos(t), n = Math.sin(t);
    const drop = n < 0 ? 1.34 : 0.84;
    const x = 0.0355 + (Math.sign(c) * Math.abs(c) ** 0.84 * 0.0305 + (n < 0 ? 0.004 * n * n : 0)) * k;
    const y = 1.7415 + Math.sign(n) * Math.abs(n) ** 0.86 * 0.0205 * drop * k;
    out.set(x * s, y, -0.1605 + x * x * 7 + (y - 1.7415) * 0.1 - lift);
  };
  const p = new Vector3();
  for (const s of SIDES) {
    b.surface(b.seg(16, 9), 2, true, (u, v, out) => at(s, u * Math.PI * 2, v, 0.0012 * (1 - v), out), [0.0355 * s, 1.7415, -0.08], lens, head, [0.05, 0.04]);
    if (!b.far) {
      const pts: V3[] = [];
      for (let i = 0; i <= 16; i++) {
        at(s, (i / 16) * Math.PI * 2, 1.02, 0.0006, p);
        pts.push([p.x, p.y, p.z]);
      }
      pts[16] = pts[0];
      b.tube(pts, pts.map(() => 0.0014), 4, frame, head, false, false);
    }
    b.tube([[0.066 * s, 1.752, -0.129], [0.0795 * s, 1.752, -0.09], [0.084 * s, 1.749, -0.03]], [0.0022, 0.0022, 0.0022], 4, frame, head, true);
  }
  b.tube([[-0.008, 1.7495, -0.1605], [0, 1.751, -0.162], [0.008, 1.7495, -0.1605]], [0.0015, 0.0015, 0.0015], 4, frame, head, true);
}

// --- całość --------------------------------------------------------------------------------

const DUST: Record<Team, Color> = { CT: new Color(0x8c7a5e), T: new Color(0xa08a66) };
const CLEAN = new Set(['lens', 'goggle', 'glass', 'face', 'visor']);

/** Geometrie wariantów jednej drużyny; `q` = gęstość siatki. */
export function buildTeam(team: Team, q: number): BufferGeometry[] {
  const b = new MeshBuilder(q);
  b.mask = ALL;
  if (team === 'CT') buildCT(b);
  else buildT(b);
  return b.build(PALETTES[team], (x, y, z, ny, slot) => {
    if (CLEAN.has(slot)) return 0;
    return grime(x, y, z, ny) * (y > 1.55 ? 0.35 : 1) * (team === 'CT' ? 0.24 : 0.36) * (slot === 'sole' || slot === 'boot' ? 0.3 : 1);
  }, DUST[team]);
}
