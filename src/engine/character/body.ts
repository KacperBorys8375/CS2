/** Wspólne części ciała: nogawki, buty, rękawy, dłonie i głowa. Wymiary w metrach, poza bazowa z `rig.ts`. */
import { Quaternion, Vector3 } from 'three';
import { clamp, smoothstep } from '../math';
import { smin, type Sdf } from '../SdfMesh';
import { MeshBuilder, noise3, ridge3, type Look, type Station, type UvOf } from './mesh';
import { BIND, ELBOW, FARM, UARM, WRIST, armSkin, footSkin, handBind, legSkin, rigid, sideBones, type Side, type V3 } from './rig';
import { sdEllipsoid, sdLimb, sdSphere } from './sdf';
import { FACE, L, SLEEVE_INK, SLEEVE_SIZE } from './surface';

const bump = (x: number, c: number, r: number): number => Math.exp(-(((x - c) / r) ** 2));

/** [y, x, z, a, f, b] kolejnych przekrojów nogawki. */
const LEG: [number, number, number, number, number, number][] = [
  [0.985, 0.08, 0.012, 0.07, 0.08, 0.095],
  [0.92, 0.092, 0.015, 0.092, 0.1, 0.12],
  [0.84, 0.099, 0.012, 0.094, 0.102, 0.11],
  [0.72, 0.107, 0.002, 0.088, 0.096, 0.094],
  [0.61, 0.112, -0.012, 0.079, 0.083, 0.082],
  [0.518, 0.115, -0.02, 0.073, 0.074, 0.073],
  [0.43, 0.118, -0.008, 0.072, 0.066, 0.083],
  [0.33, 0.121, 0.008, 0.073, 0.068, 0.084],
  [0.25, 0.123, 0.013, 0.077, 0.078, 0.082],
  [0.19, 0.124, 0.014, 0.072, 0.074, 0.075],
  [0.163, 0.124, 0.015, 0.05, 0.052, 0.053],
];

/** Proste nogawki opadające na but. */
const JEANS: typeof LEG = [
  ...LEG.slice(0, 5).map(([y, x, z, a, f, k]): (typeof LEG)[number] => [y, x, z, a * 0.98, f * 0.98, k * 0.98]),
  [0.518, 0.115, -0.02, 0.071, 0.072, 0.072],
  [0.43, 0.118, -0.008, 0.068, 0.064, 0.078],
  [0.33, 0.121, 0.008, 0.068, 0.066, 0.078],
  [0.24, 0.123, 0.012, 0.068, 0.072, 0.075],
  [0.16, 0.124, 0.008, 0.07, 0.092, 0.073],
  [0.128, 0.1245, 0.002, 0.073, 0.112, 0.073],
  [0.122, 0.1245, 0.002, 0.06, 0.094, 0.06],
];

/** `straight` = jeansy z przetarciami na udach, inaczej bojówki wpuszczone w buty. */
export function trousers(b: MeshBuilder, look: Look, straight = false): void {
  const skinP = pelvisSkin;
  b.loft({
    st: [
      { at: [0, 0.822, 0.02], a: 0.03, f: 0.02, b: 0.04 },
      { at: [0, 0.84, 0.018], a: 0.085, f: 0.056, b: 0.09 },
      { at: [0, 0.88, 0.016], a: 0.15, f: 0.092, b: 0.12 },
      { at: [0, 0.93, 0.015], a: 0.174, f: 0.11, b: 0.126 },
      { at: [0, 1.0, 0.013], a: 0.164, f: 0.108, b: 0.112 },
      { at: [0, 1.06, 0.013], a: 0.152, f: 0.1, b: 0.1 },
    ],
    nu: b.seg(18, 10), nv: b.seg(6, 5), look, skin: skinP,
    disp: (_a, _v, x, y, z) => (ridge3(x * 14, y * 11, z * 14) - 0.5) * 0.008,
  });
  for (const s of [-1, 1] as const) {
    b.loft({
      st: (straight ? JEANS : LEG).map(([y, x, z, a, f, bk]): Station => ({ at: [x * s, y, z], a, f, b: bk })),
      nu: b.seg(14, 8), nv: b.seg(24, 13), look, skin: legSkin(s), seam: s > 0 ? -Math.PI / 2 : Math.PI / 2,
      disp: (ang, _v, x, y, z) => {
        const back = Math.max(0, -Math.cos(ang));
        const front = Math.max(0, Math.cos(ang));
        if (straight) {
          const fold = Math.sin((y * 13 + Math.sin(ang + s) * 0.3) * Math.PI * 2) * (bump(y, 0.17, 0.06) * 0.006 + bump(y, 0.53, 0.07) * back * 0.006 + bump(y, 0.9, 0.05) * front * 0.004);
          return fold + (ridge3(x * 9 + s * 3, y * 7 + x * 6, z * 9) - 0.5) * 0.006;
        }
        const wave = Math.sin((y * 11 + Math.sin(ang * 1.5 + s) * 0.35 + s * 0.2) * Math.PI * 2);
        const slack = bump(y, 0.27, 0.075) * 0.009 + bump(y, 0.53, 0.09) * back * 0.007 + bump(y, 0.63, 0.05) * front * 0.004;
        return wave * slack + (ridge3(x * 9 + s * 3, y * 7 + x * 6, z * 9) - 0.5) * 0.009 * smoothstep(0.19, 0.24, y);
      },
      shade: straight ? (ang, _v, _x, y) => 1 + 0.42 * Math.max(0, Math.cos(ang)) ** 2 * (bump(y, 0.72, 0.13) + bump(y, 0.5, 0.05) * 0.7) + 0.16 * Math.max(0, -Math.cos(ang)) * bump(y, 0.78, 0.12) : undefined,
      foldAt: (ang, _v, _x, y) => (look.fold ?? 0) * (0.55 + bump(y, 0.27, 0.09) * 0.8 + bump(y, 0.53, 0.11) * (0.5 + 0.5 * Math.max(0, -Math.cos(ang))) + bump(y, 0.9, 0.08) * 0.7),
    });
  }
  b.occEllipsoid([0, 0.93, 0.012], [0.165, 0.12, 0.112]);
  for (const s of [-1, 1] as const) {
    b.occLimb([0.095 * s, 0.92, 0.01], [0.115 * s, 0.518, -0.02], 0.09, 0.066);
    b.occLimb([0.115 * s, 0.518, -0.02], [0.124 * s, 0.24, 0.012], 0.066, 0.064);
  }
}

/** Biodra: jak tułów, ale z udem pod kieszeniami. */
const pelvisSkin = (x: number, y: number, _z: number, w: Parameters<ReturnType<typeof legSkin>>[3]): void => {
  const s: Side = x < 0 ? -1 : 1;
  const t = smoothstep(0.99, 0.82, y) * smoothstep(0, 0.1, Math.abs(x)) * 0.8;
  w.add(sideBones(s).thigh, t);
  const k = smoothstep(1.0, 1.15, y);
  w.add(0, (1 - t) * (1 - k));
  w.add(1, (1 - t) * k);
};

/** [z, x, y, a, góra, dół] kolejnych przekrojów cholewki od pięty do czubka. */
const FOOT: [number, number, number, number, number, number][] = [
  [0.091, 0.124, 0.056, 0.012, 0.014, 0.034],
  [0.081, 0.124, 0.06, 0.034, 0.052, 0.044],
  [0.045, 0.124, 0.066, 0.043, 0.075, 0.044],
  [0.0, 0.125, 0.062, 0.045, 0.078, 0.04],
  [-0.045, 0.126, 0.055, 0.046, 0.066, 0.034],
  [-0.095, 0.1285, 0.049, 0.0495, 0.044, 0.032],
  [-0.14, 0.13, 0.045, 0.051, 0.034, 0.028],
  [-0.176, 0.13, 0.043, 0.0455, 0.029, 0.026],
  [-0.199, 0.129, 0.04, 0.031, 0.02, 0.022],
  [-0.208, 0.129, 0.037, 0.006, 0.005, 0.006],
];

/** Podeszwa: [z, x, połowa szerokości]. */
const SOLE: [number, number, number][] = [
  [0.0935, 0.124, 0], [0.093, 0.124, 0.022], [0.075, 0.124, 0.037], [0.03, 0.1245, 0.042], [-0.04, 0.126, 0.043], [-0.095, 0.1285, 0.0495], [-0.14, 0.13, 0.0515],
  [-0.18, 0.13, 0.043], [-0.206, 0.129, 0.024], [-0.2075, 0.129, 0],
];

export function boots(b: MeshBuilder, look: Look, sole: Look): void {
  for (const s of [-1, 1] as const) {
    const skin = footSkin(s);
    b.loft({
      st: [
        { at: [0.124 * s, 0.25, 0.016], a: 0.054, f: 0.056, b: 0.058 },
        { at: [0.124 * s, 0.17, 0.016], a: 0.054, f: 0.058, b: 0.057 },
        { at: [0.124 * s, 0.12, 0.018], a: 0.049, f: 0.058, b: 0.055 },
        { at: [0.124 * s, 0.06, 0.02], a: 0.044, f: 0.06, b: 0.056 },
      ],
      nu: b.seg(10, 7), nv: b.seg(4, 3), look, skin,
      disp: (ang, _v, _x, y) => Math.sin(y * 150) * 0.002 * Math.max(0, Math.cos(ang)),
    });
    b.loft({
      st: FOOT.map(([z, x, y, a, up, dn]): Station => ({ at: [x * s, y, z], a, f: up, b: dn, e: 2.4 })),
      nu: b.seg(10, 7), nv: b.seg(13, 7), look, skin, front: [0, 1, 0], seam: Math.PI,
      // Nosek z grubszej skóry: ciemniejszy szew i wypukłość.
      disp: (_ang, _v, _x, _y, z) => 0.0022 * smoothstep(-0.148, -0.156, z),
      shade: (_ang, _v, _x, _y, z) => 1 - 0.35 * bump(z, -0.148, 0.01),
    });
    b.loft({
      st: SOLE.map(([z, x, a]): Station => ({ at: [x * s, 0.0135, z], a, f: a > 0 ? 0.0145 : 0, b: a > 0 ? 0.0135 : 0, e: 4 })),
      nu: 8, nv: b.seg(11, 7), look: sole, skin, front: [0, 1, 0], seam: Math.PI,
    });
    // sznurowanie wzdłuż podbicia
    for (const [y, z] of [[0.108, -0.072], [0.121, -0.053], [0.138, -0.0425], [0.16, -0.043]] as const)
      b.strap([[(0.1265 - 0.024) * s, y - 0.007, z + 0.006], [0.1265 * s, y, z - 0.001], [(0.1265 + 0.024) * s, y - 0.007, z + 0.006]], [[-s, 1, -1], [0, 0.7, -1], [s, 1, -1]], 0.007, 0.0045, { ...sole, mul: 1.8 }, skin, true);
    b.occLimb([0.124 * s, 0.2, 0.016], [0.124 * s, 0.07, 0.02], 0.045, 0.045);
    b.occLimb([0.124 * s, 0.05, 0.05], [0.13 * s, 0.035, -0.17], 0.034, 0.024);
  }
}

const uDir = new Vector3(ELBOW[0] - BIND.shoulder[0], ELBOW[1] - BIND.shoulder[1], ELBOW[2] - BIND.shoulder[2]).divideScalar(UARM);
const fDir = new Vector3(WRIST[0] - ELBOW[0], WRIST[1] - ELBOW[1], WRIST[2] - ELBOW[2]).divideScalar(FARM);
/** Punkt na ręce: `d` metrów od barku wzdłuż kości (za łokciem — wzdłuż przedramienia). */
export function armPoint(d: number, s: Side): V3 {
  const [o, k, t] = d <= UARM ? [BIND.shoulder, uDir, d] as const : [ELBOW, fDir, d - UARM] as const;
  return [(o[0] + k.x * t) * s, o[1] + k.y * t, o[2] + k.z * t];
}

const CAP: [number, number][] = [[-0.0525, 0], [-0.05, 0.017], [-0.04, 0.034], [-0.02, 0.05], [0.012, 0.0605]];

/** Rękaw od barku do `end` metrów wzdłuż ręki; `fat` pogrubia materiał. */
export function sleeve(b: MeshBuilder, s: Side, look: Look, end: number, fat = 0, cuff = 0): void {
  const S = BIND.shoulder;
  const prof: [number, number][] = [[0.06, 0.063], [0.13, 0.059], [0.2, 0.0565], [0.262, 0.056], [0.315, 0.058], [0.37, 0.055], [0.43, 0.049], [0.49, 0.041], [0.53, 0.037], [0.55, 0.0355]];
  const st: Station[] = [
  ];
  // Kopuła barku: obraca się razem z ramieniem, więc nie traci kształtu przy uniesionej ręce.
  for (const [d, r] of CAP) {
    const p = armPoint(d, s);
    st.push({ at: [p[0] - 0.006 * s, p[1] - 0.015, p[2]], a: r + fat, f: r + fat, b: r + fat });
  }
  for (const [d, r] of prof) {
    if (d > end - 0.012) break;
    st.push({ at: armPoint(d, s), a: r + fat, f: r + fat, b: r + fat });
  }
  const last = st[st.length - 1].a;
  st.push({ at: armPoint(end, s), a: last + cuff, f: last + cuff, b: last + cuff });
  st.push({ at: armPoint(end + 0.004, s), a: last * 0.72, f: last * 0.72, b: last * 0.72 });
  b.loft({
    st, nu: b.seg(12, 7), nv: b.seg(end > 0.4 ? 22 : 18, 10), look, skin: armSkin(s), front: [0, 1, 0], seam: s > 0 ? -Math.PI / 2 : Math.PI / 2,
    disp: (ang, _v, x, y, z) => {
      const e = Math.hypot(x * s - ELBOW[0], y - ELBOW[1], z - ELBOW[2]);
      const inner = 0.5 + 0.5 * Math.cos(ang);
      return (ridge3(x * 12 + s * 5, y * 12, z * 12) - 0.5) * 0.014 * smoothstep(0.0, 0.12, _v) + Math.sin(z * 78 + y * 40 + ang) * 0.0065 * bump(e, 0.02, 0.1) * inner;
    },
    foldAt: (_a, _v, x, y, z) => {
      const e = Math.hypot(x * s - ELBOW[0], y - ELBOW[1], z - ELBOW[2]);
      const h = Math.hypot(x * s - S[0], y - S[1], z - S[2]);
      return (look.fold ?? 0) * (0.6 + bump(e, 0, 0.12) * 0.7 + bump(h, 0.06, 0.08) * 0.4);
    },
  });
}

/** Napis wzdłuż zewnętrznej strony ramienia, czytany od barku; `from` = znacznik siatki sprzed rękawa. */
export function sleeveText(b: MeshBuilder, s: Side, from: number): void {
  // Kierunki przekroju: na zewnątrz (środek liter) i wzdłuż wysokości liter.
  const out = new Vector3(1, 0.42, 0.1), side = new Vector3();
  out.addScaledVector(uDir, -out.dot(uDir)).normalize();
  side.crossVectors(out, uDir);
  const S = BIND.shoulder, START = 0.045;
  b.stamp(from, L.sleeve, (x, y, z) => {
    const px = x * s - S[0], py = y - S[1], pz = z - S[2];
    const d = px * uDir.x + py * uDir.y + pz * uDir.z;
    if (d > UARM + 0.02) return null;
    const o = px * out.x + py * out.y + pz * out.z, t = px * side.x + py * side.y + pz * side.z;
    if (o < 0) return null;
    const u = SLEEVE_INK[0] + (d - START) / SLEEVE_SIZE, v = 0.5 - (Math.atan2(t, o) * 0.062 * s) / SLEEVE_SIZE;
    // Na lewym rękawie napis biegnie od łokcia, żeby przy celowaniu nie stał do góry nogami.
    return s < 0 ? [1 - u, 1 - v] : [u, v];
  }, [0.02, 0.98, 0.3, 0.7]);
}

/** Mankiet: gruby pierścień z zawiniętymi brzegami, który zamyka koniec rękawa. */
export function cuff(b: MeshBuilder, s: Side, look: Look, from: number, to: number, r0: number, r1: number): void {
  const st = ([[0, 0.8], [0.02, 1], [0.3, 1.03], [0.72, 1.02], [0.97, 1], [1, 0.9], [0.96, 0.62]] as const).map(([k, m]): Station => {
    const r = (r0 + (r1 - r0) * k) * m;
    return { at: armPoint(from + (to - from) * k, s), a: r, f: r, b: r };
  });
  b.loft({
    st, nu: b.seg(14, 7), nv: b.seg(9, 5), look, skin: armSkin(s), front: [0, 1, 0], seam: s > 0 ? -Math.PI / 2 : Math.PI / 2,
    disp: (ang, _v, x, y, z) => (ridge3(x * 26 + s * 3, y * 26, z * 26) - 0.5) * 0.005 + Math.sin(ang * 3 + s) * 0.0012,
  });
}

/** Odsłonięte przedramię. */
export function forearm(b: MeshBuilder, s: Side, look: Look, from: number): void {
  const prof: [number, number, number][] = [[0.3, 0.046, 0.048], [0.36, 0.048, 0.046], [0.42, 0.043, 0.039], [0.48, 0.035, 0.031], [0.54, 0.031, 0.026]];
  const st: Station[] = prof.filter(([d]) => d >= from - 0.04).map(([d, a, f]) => ({ at: armPoint(d, s), a, f, b: f }));
  b.loft({ st, nu: b.seg(10, 6), nv: b.seg(8, 4), look, skin: armSkin(s), front: [0, 1, 0], seam: Math.PI });
}

/** Środek chwytu względem nadgarstka w układzie dłoni (prawa strona; lewa = odbicie). */
export const GRIP_WRIST: Record<'grip' | 'cup', V3> = { grip: [0.024, -0.012, 0.092], cup: [0.034, -0.012, 0.092] };

/**
 * Dłoń w rękawicy zaciśnięta na walcu wzdłuż osi Y układu dłoni: palce idą do przodu (−Z) i zawijają się do środka.
 * `grip` = chwyt pistoletowy z palcem na spuście, `cup` = szeroki chwyt łoża.
 */
export function hand(b: MeshBuilder, s: Side, kind: 'grip' | 'cup', glove: Look, hard: Look, fingertips = glove): void {
  const q = handBind(s);
  const W = GRIP_WRIST[kind];
  const t = new Vector3();
  const T = (x: number, y: number, z: number): V3 => {
    t.set((x - W[0]) * s, y - W[1], z - W[2]).applyQuaternion(q);
    return [WRIST[0] * s + t.x, WRIST[1] + t.y, WRIST[2] + t.z];
  };
  const D = (x: number, y: number, z: number): V3 => {
    t.set(x * s, y, z).applyQuaternion(q);
    return [t.x, t.y, t.z];
  };
  const sb = sideBones(s);
  const skin = rigid(sb.hand);
  const o = kind === 'grip' ? 0 : 0.011;
  // śródręcze i mankiet
  b.loft({
    st: [
      { at: T(0.024 + o, -0.014, 0.152), a: 0.035, f: 0.032, b: 0.032 },
      { at: T(0.024 + o, -0.013, 0.118), a: 0.034, f: 0.03, b: 0.03 },
      { at: T(0.024 + o, -0.012, 0.094), a: 0.03, f: 0.023, b: 0.024 },
      { at: T(0.03 + o, -0.007, 0.055), a: 0.039, f: 0.018, b: 0.021, e: 2.5 },
      { at: T(0.034 + o, -0.002, 0.012), a: 0.046, f: 0.016, b: 0.013, e: 2.8 },
      { at: T(0.036 + o, -0.002, -0.018), a: 0.043, f: 0.013, b: 0.011, e: 2.8 },
      { at: T(0.036 + o, -0.002, -0.03), a: 0.026, f: 0.006, b: 0.006, e: 2.5 },
    ],
    nu: b.seg(10, 6), nv: b.seg(9, 5), look: glove, skin, right: D(0, 1, 0), front: D(1, 0, 0),
  });
  b.box(T(0.0505 + o, 0.0, -0.008), [0.005, 0.037, 0.013], hard, skin, { rot: q, bev: 0.004, minor: true, noAo: true });
  b.box(T(0.026 + o, -0.013, 0.112), [0.034, 0.0355, 0.011], hard, skin, { rot: q, bev: 0.007, minor: true, noAo: true });
  if (b.far) {
    b.box(T(kind === 'grip' ? 0.004 : 0.006, -0.004, -0.03), [0.034, 0.043, 0.014], glove, skin, { rot: q });
    b.box(T(-0.024 - o, 0.0, -0.01), [0.009, 0.04, 0.02], glove, skin, { rot: q });
    return;
  }
  const f = (y: number, r: number): void => {
    const p: V3[] = kind === 'grip'
      ? [T(0.036, y, -0.008), T(0.032, y, -0.032), T(0.01, y - 0.002, -0.0385), T(-0.016, y - 0.003, -0.0355), T(-0.0285, y - 0.004, -0.017), T(-0.0285, y - 0.004, -0.004)]
      : [T(0.046, y, -0.008), T(0.043, y, -0.033), T(0.021, y - 0.001, -0.047), T(-0.008, y - 0.002, -0.0475), T(-0.031, y - 0.003, -0.034), T(-0.038, y - 0.004, -0.014)];
    b.tube(p.slice(0, 5), [r, r * 1.08, r, r * 0.98, r * 0.94], 6, glove, skin, false, false);
    b.tube(p.slice(4), [r * 0.93, r * 0.84], 6, fingertips, skin);
  };
  f(0.009, 0.0118);
  f(-0.0135, 0.0116);
  f(-0.0345, 0.0104);
  if (kind === 'grip') {
    b.tube([T(0.036, 0.031, -0.008), T(0.034, 0.032, -0.036), T(0.024, 0.031, -0.062)], [0.0116, 0.0122, 0.0108], 6, glove, skin, false, false);
    b.tube([T(0.024, 0.031, -0.062), T(0.01, 0.027, -0.076)], [0.0106, 0.0094], 6, fingertips, skin);
    b.tube([T(0.026, 0.026, 0.046), T(0.004, 0.041, 0.036), T(-0.02, 0.041, 0.016)], [0.015, 0.0138, 0.0124], 6, glove, skin, false, false);
    b.tube([T(-0.02, 0.041, 0.016), T(-0.029, 0.037, -0.01)], [0.0122, 0.0104], 6, fingertips, skin);
  } else {
    f(0.0315, 0.0114);
    b.tube([T(0.036, 0.028, 0.048), T(0.012, 0.05, 0.042), T(-0.016, 0.055, 0.028)], [0.0152, 0.014, 0.0126], 6, glove, skin, false, false);
    b.tube([T(-0.016, 0.055, 0.028), T(-0.034, 0.053, 0.008)], [0.0124, 0.0106], 6, fingertips, skin);
  }
}

/** Kształt głowy bez okrycia. */
export const headSdf: Sdf = (x, y, z) => {
  const ax = Math.abs(x);
  let d = sdEllipsoid(x, y, z, 0, 1.762, -0.032, 0.076, 0.094, 0.097);
  d = smin(d, sdEllipsoid(x, y, z, 0, 1.692, -0.076, 0.059, 0.078, 0.066), 0.045);
  d = smin(d, sdSphere(x, y, z, 0, 1.636, -0.122, 0.021), 0.035);
  d = smin(d, sdLimb(ax, y, z, 0, 1.759, -0.128, 0.042, 1.757, -0.112, 0.012, 0.01), 0.022);
  d = smin(d, sdSphere(ax, y, z, 0.043, 1.706, -0.104, 0.022), 0.03);
  return smin(d, sdLimb(x, y, z, 0, 1.732, -0.143, 0, 1.704, -0.157, 0.008, 0.0135), 0.014);
};

/** Twarz bez maski: oczodoły, kąciki nosa i usta na zwykłej głowie. */
export const faceSdf: Sdf = (x, y, z) => {
  const ax = Math.abs(x);
  let d = headSdf(x, y, z);
  if (z > -0.09) return d;
  d = smin(d, sdLimb(x, y, z, 0, 1.728, -0.145, 0, 1.7035, -0.1605, 0.0062, 0.0105), 0.008);
  d = smin(d, sdSphere(ax, y, z, 0.0105, 1.6995, -0.1465, 0.0072), 0.007);
  d = smin(d, sdEllipsoid(x, y, z, 0, 1.668, -0.139, 0.024, 0.011, 0.0095), 0.012);
  // Oczodół: miękkie wycięcie kulą.
  const e = 0.0135 - Math.hypot(ax - 0.0325, (y - 1.739) * 1.25, z + 0.1595);
  return -smin(-d, -e, 0.012);
};

/** Materiał naciągnięty z brody na szyję, bez wcięcia pod szczęką. */
export const hoodSdf: Sdf = (x, y, z) => smin(headSdf(x, y, z), sdLimb(x, y, z, 0, 1.5, 0.012, 0, 1.655, -0.03, 0.06, 0.05), 0.05);

const headSkin = rigid(4);
const dirTmp = new Vector3();

/** Powłoka na głowie: kolumny od przodu dookoła, rzędy od czubka w dół do kąta `to` (0..π). */
export function headShell(
  b: MeshBuilder, f: Sdf, look: Look, nu: number, nv: number, to = 2.5, shade?: (u: number, v: number, x: number, y: number, z: number) => number, origin: V3 = [0, 1.735, -0.04],
): void {
  b.surface(b.seg(nu, 10), b.seg(nv, 7), true, (u, v, out) => {
    // Gęściej z przodu, gdzie jest twarz.
    const w = u * 2 - 1;
    const a = Math.PI * (w * 0.62 + w * Math.abs(w) * 0.38);
    const p = v * to;
    dirTmp.set(Math.sin(a) * Math.sin(p), Math.cos(p), -Math.cos(a) * Math.sin(p));
    MeshBuilder.shoot(f, origin, dirTmp, out);
  }, origin, look, headSkin, [0.52, 0.3], shade);
}

/** Kąt od pionu, pod którym promień ze środka `o` trafia w wysokość `y` na powierzchni odległej o `r`. */
export const polar = (o: V3, y: number, r = 0.1): number => Math.atan2(r, y - o[1]);

/**
 * Pas powłoki na głowie: od kąta `top` do `bottom` (liczonych od pionu, zależnie od azymutu; 0 = przód) z brzegami zawiniętymi do środka.
 * `half` < π zostawia otwarty tył.
 */
export function shell(
  b: MeshBuilder, f: Sdf, look: Look, nu: number, nv: number, top: (a: number) => number, bottom: (a: number) => number, o: V3,
  opts: { half?: number; lips?: [boolean, boolean]; shade?: (u: number, v: number, x: number, y: number, z: number) => number; uvOf?: UvOf; size?: [number, number]; skin?: Parameters<MeshBuilder['loft']>[0]['skin'] } = {},
): void {
  const half = opts.half ?? Math.PI, closed = half >= Math.PI;
  const [l0, l1] = opts.lips ?? [true, true];
  const n = b.seg(nv, 3) + (l0 ? 1 : 0) + (l1 ? 1 : 0);
  b.surface(b.seg(nu, 10), n, closed, (u, v, out) => {
    const w = u * 2 - 1;
    const a = half * (closed ? w * 0.68 + w * Math.abs(w) * 0.32 : w);
    const j = Math.round(v * n), body = n - (l0 ? 1 : 0) - (l1 ? 1 : 0);
    const k = clamp((j - (l0 ? 1 : 0)) / body, 0, 1);
    const p = top(a) + (bottom(a) - top(a)) * k;
    dirTmp.set(Math.sin(a) * Math.sin(p), Math.cos(p), -Math.cos(a) * Math.sin(p));
    MeshBuilder.shoot(f, o, dirTmp, out);
    if ((l0 && j === 0) || (l1 && j === n)) {
      const d = Math.hypot(out.x - o[0], out.y - o[1], out.z - o[2]);
      out.set(o[0] + (out.x - o[0]) * (1 - 0.011 / d), o[1] + (out.y - o[1]) * (1 - 0.011 / d), o[2] + (out.z - o[2]) * (1 - 0.011 / d));
    }
  }, o, look, opts.skin ?? headSkin, opts.size ?? [0.52, 0.16], opts.shade, opts.uvOf);
}

const faceUv: UvOf = (_u, _v, x, y) => [clamp(0.5 - x / FACE.w, 0.01, 0.99), clamp((FACE.top - y) / FACE.h, 0.01, 0.99)];

/** Odsłonięta twarz: siatka na `faceSdf` z teksturą rzutowaną od przodu. */
export function face(b: MeshBuilder, layer: Look['layer']): void {
  const nu = b.seg(26, 12), nv = b.seg(24, 11);
  const o: V3 = [0, 1.71, -0.06];
  b.surface(nu, nv, false, (u, v, out) => {
    const w = u * 2 - 1;
    const a = 1.72 * (w * 0.6 + w * Math.abs(w) * 0.4);
    // Równe rzędy na twarzy, a ostatnie zawijają pod brodę.
    const y = 1.822 - Math.min(1, v / 0.9) * 0.2;
    const oz = -0.05 - 0.035 * smoothstep(1.69, 1.63, y);
    dirTmp.set(Math.sin(a), 0, -Math.cos(a));
    if (v > 0.9) dirTmp.y = -(v - 0.9) * 9;
    dirTmp.normalize();
    MeshBuilder.shoot(faceSdf, [0, Math.max(y, 1.628), oz], dirTmp, out);
  }, o, { color: 'face', layer, rough: 0.7 }, headSkin, [1, 1], undefined, faceUv);
}

/** Spód żuchwy łagodnie przechodzący w szyję; z przodu chowa się pod twarzą. */
export function jaw(b: MeshBuilder, look: Look): void {
  const o: V3 = [0, 1.71, -0.045];
  shell(b, (x, y, z) => hoodSdf(x, y, z) + 0.0025, { ...look, rough: 0.7, mul: 0.94 }, 18, 6, () => polar(o, 1.7), () => 2.62, o, { lips: [false, false], size: [0.4, 0.12] });
}

/** Włosy zaczesane do koka: południki biegną od koka do linii włosów, więc pasma też. */
export function pulledHair(b: MeshBuilder, look: Look): void {
  const o: V3 = [0, 1.745, -0.035];
  // [kąt wokół osi tył–przód (0 = czubek głowy), kąt linii włosów od osi]
  const line: [number, number][] = [[0, 2.36], [0.45, 2.34], [0.9, 2.16], [1.3, 1.9], [1.62, 1.72], [1.9, 1.3], [2.3, 1.12], [Math.PI, 1.02]];
  const edge = (g: number): number => {
    let i = 0;
    while (i < line.length - 2 && line[i + 1][0] < g) i++;
    const [g0, p0] = line[i], [g1, p1] = line[i + 1];
    return p0 + (p1 - p0) * smoothstep(0, 1, (g - g0) / (g1 - g0));
  };
  const f: Sdf = (x, y, z) => headSdf(x, y, z) - 0.0095;
  const n = b.seg(13, 7);
  b.surface(b.seg(28, 14), n, true, (u, v, out) => {
    const g = u * Math.PI * 2 - Math.PI, k = Math.min(1, v * (n / (n - 1)));
    const p = 0.12 + (edge(Math.abs(g)) - 0.12) * k;
    dirTmp.set(Math.sin(g) * Math.sin(p), Math.cos(g) * Math.sin(p), Math.cos(p));
    MeshBuilder.shoot(f, o, dirTmp, out);
    // Pasma: płytkie rowki wzdłuż zaczesania, a przy linii włosów warstwa schodzi do skóry.
    const lift = (ridge3(Math.sin(g) * 7, Math.cos(g) * 7, k * 1.6) - 0.5) * 0.004 - (k > 0.93 ? (v === 1 ? 0.012 : 0.0035) : 0);
    out.addScaledVector(dirTmp, lift);
  }, o, look, headSkin, [0.5, 0.26]);
  b.occEllipsoid([0, 1.76, -0.02], [0.08, 0.092, 0.095]);
  // kok
  const c: V3 = [0, 1.752, 0.083];
  b.surface(b.seg(14, 8), b.seg(8, 5), true, (u, v, out) => {
    const g = u * Math.PI * 2, p = 0.08 + v * 2.1, twist = Math.sin(g * 3 + v * 7) * 0.0026;
    out.set(c[0] + Math.sin(g) * Math.sin(p) * (0.034 + twist), c[1] + Math.cos(g) * Math.sin(p) * (0.031 + twist), c[2] + Math.cos(p) * 0.026);
  }, c, look, headSkin, [0.2, 0.07]);
}

/** Otwór w kominiarce: środek na wysokości `y`, połowa szerokości `half` (radiany) i wysokości `tall` (metry). */
export interface Hole {
  y: number;
  half: number;
  tall: number;
  /** Kształt końców: większy = bardziej prostokątny. */
  pow: number;
}
export const EYES: Hole = { y: 1.7395, half: 0.86, tall: 0.0205, pow: 3.4 };
export const MOUTH: Hole = { y: 1.6685, half: 0.33, tall: 0.0135, pow: 2.2 };
const HOLE_Z = -0.03;
const holeTall = (h: Hole, k: number): number => h.tall * Math.sqrt(Math.max(0, 1 - Math.abs(k) ** h.pow));

/** Materiał z otworami: wewnątrz otworu powierzchnia zapada się pod skórę. */
export const holed = (f: Sdf, holes: Hole[]): Sdf => (x, y, z) => {
  const d = f(x, y, z);
  if (z > -0.05) return d;
  let sink = 0;
  for (const h of holes) {
    const k = Math.atan2(x, HOLE_Z - z) / h.half;
    if (Math.abs(k) >= 1) continue;
    const e = Math.max(Math.abs(k), Math.abs(y - h.y) / (holeTall(h, k) + 1e-4));
    sink = Math.max(sink, 1 - smoothstep(0.86, 1, e));
  }
  return d + sink * 0.02;
};

/** Skóra w otworze, z rysami twarzy pod materiałem, i obręb na brzegu. `f` to materiał bez otworów. */
export function opening(b: MeshBuilder, f: Sdf, h: Hole, rim: Look, nu: number, nv: number): void {
  const o: V3 = [0, h.y, HOLE_Z];
  let lift = 0;
  const g: Sdf = (x, y, z) => faceSdf(x, y, z) * (1 - lift) + (f(x, y, z) - 0.0012) * lift;
  const at = (k: number, w: number, out: Vector3): void => {
    const a = k * h.half;
    lift = smoothstep(0.62, 1, Math.max(Math.abs(k), Math.abs(w)));
    dirTmp.set(Math.sin(a), 0, -Math.cos(a));
    MeshBuilder.shoot(g, [0, h.y + w * holeTall(h, k), HOLE_Z], dirTmp, out);
  };
  b.surface(b.seg(nu, 6), b.seg(nv, 4), false, (u, v, out) => {
    const k = u * 2 - 1;
    at(k * 0.7 + k * Math.abs(k) * 0.3, 1 - v * 2, out);
  }, o, { color: 'face', layer: L.beard, rough: 0.72, mul: 0.82 }, headSkin, [1, 1], undefined, faceUv);
  if (b.far) return;
  const p = new Vector3(), pts: V3[] = [], N = h.half > 0.5 ? 22 : 14;
  for (let i = 0; i < N; i++) {
    const t = (i / N) * Math.PI * 2, c = Math.cos(t);
    at(Math.sign(c) * Math.abs(c) ** 0.8 * 0.985, Math.sin(t) >= 0 ? 1 : -1, p);
    pts.push([p.x, p.y, p.z - 0.0006]);
  }
  pts.push(pts[0]);
  b.tube(pts, pts.map(() => 0.0036), 5, rim, headSkin, false, false);
}

/** Wagi okrycia szyi: dół z klatką, góra z głową. */
const neckSkin: Parameters<MeshBuilder['loft']>[0]['skin'] = (_x, y, _z, w) => {
  const k = smoothstep(1.52, 1.57, y), h = smoothstep(1.58, 1.65, y);
  w.add(2, 1 - k);
  w.add(3, k * (1 - h));
  w.add(4, k * h);
};

/** Komin zmarszczony pod brodą — skraca optycznie szyję. */
export function gaiter(b: MeshBuilder, look: Look): void {
  b.loft({
    st: ([
      [1.51, 0.09, 0.066, 0.078, 0.008], [1.525, 0.114, 0.094, 0.104, 0.004], [1.555, 0.107, 0.097, 0.1, -0.002], [1.59, 0.092, 0.096, 0.088, -0.012],
      [1.62, 0.081, 0.094, 0.08, -0.024], [1.64, 0.068, 0.078, 0.07, -0.03], [1.645, 0.05, 0.06, 0.055, -0.03],
    ] as const).map(([y, a, f, bk, z]): Station => ({ at: [0, y, z], a, f, b: bk })),
    nu: b.seg(16, 9), nv: b.seg(10, 6), look, skin: neckSkin,
    disp: (ang, _v, x, y, z) => Math.sin(y * 170 + Math.sin(ang + 0.6) * 2.2) * 0.0035 + (ridge3(x * 16, y * 26, z * 16) - 0.5) * 0.008,
  });
}

/**
 * Wykładany kołnierz rozchylony z przodu: stójka, zagięcie i płat z rogami oparty na ubraniu.
 * `base` = wysokość ubrania w kierunku `a` (0 = przód) i odległości `r` od osi szyi.
 */
export function collar(b: MeshBuilder, look: Look, base: (a: number, r: number) => number, open = 0.34, wide = 1, tall = 1): void {
  const arc = Math.PI * 2 - open * 2;
  b.surface(b.seg(24, 12), 5, false, (u, v, out) => {
    const a = -(open + u * arc), row = Math.round(v * 5), c = Math.max(0, Math.cos(a));
    const corner = Math.exp(-(((Math.min(u, 1 - u) * arc) / 0.5) ** 2));
    const reach = (0.106 + corner * 0.024) * wide;
    const r = [0.067, 0.072, 0.079, 0.091 * wide, reach, reach - 0.004][row];
    const peak = 1.592 + 0.021 * tall - c * 0.034;
    // Grubszy kołnierz leży wyżej, żeby fałdy kurtki nie przebijały.
    const lift = Math.max(0, tall - 1) * 0.03;
    const y = row === 0 ? 1.55 : row === 1 ? peak - 0.003 : row === 2 ? peak : row === 3 ? Math.max(base(a, r) + 0.0105 + lift, peak - 0.03) : base(a, r) + (row === 4 ? 0.0085 + lift : 0.001);
    out.set(Math.sin(a) * r, y, 0.004 - Math.cos(a) * r - c * 0.004);
  }, [0, 1.5, 0], look, neckSkin, [0.5, 0.09]);
}

export function neck(b: MeshBuilder, look: Look, fat = 0): void {
  b.loft({
    st: [
      { at: [0, 1.51, 0.014], a: 0.066 + fat, f: 0.06 + fat, b: 0.066 + fat },
      { at: [0, 1.56, 0.006], a: 0.058 + fat, f: 0.056 + fat, b: 0.06 + fat },
      { at: [0, 1.62, -0.008], a: 0.057 + fat, f: 0.058 + fat, b: 0.06 + fat },
      { at: [0, 1.68, -0.016], a: 0.056, f: 0.056, b: 0.06 },
    ],
    nu: b.seg(12, 7), nv: b.seg(5, 3), look,
    skin: neckSkin,
    disp: (ang, _v, _x, y) => (fat ? Math.sin(y * 120 + Math.sin(ang * 2) * 1.6) * 0.003 : 0),
  });
}

/** Pierścień (pas, opaska) wokół kończyny lub tułowia. */
export function band(
  b: MeshBuilder, at: V3, a: number, f: number, bk: number, h: number, look: Look, skin: Parameters<MeshBuilder['loft']>[0]['skin'], nu = 14, e = 2, minor = false,
): void {
  if (b.far && minor) return;
  const st = (y: number, k: number): Station => ({ at: [at[0], at[1] + y, at[2]], a: a * k, f: f * k, b: bk * k, e });
  b.loft({ st: minor ? [st(-h, 0.94), st(0, 1.01), st(h, 0.94)] : [st(-h, 0.9), st(-h * 0.92, 1), st(h * 0.92, 1), st(h, 0.9)], nu: b.seg(nu, 8), nv: minor ? 2 : 3, look, skin });
}

/** Kurz i zabrudzenia: ziemia na butach i kolanach, przetarcia na ramionach. */
export function grime(x: number, y: number, z: number, ny: number): number {
  const n = noise3(x * 9, y * 9, z * 9) * 0.6 + noise3(x * 27, y * 27, z * 27) * 0.4;
  const low = smoothstep(0.5, 0.0, y) ** 1.5 * 0.55;
  const knee = bump(y, 0.5, 0.09) * smoothstep(-0.03, -0.09, z) * 0.35;
  return clamp((low + knee + smoothstep(0.55, 1, ny) * 0.12 + 0.04) * (0.2 + n * 1.4), 0, 0.8);
}

export const rotY = (a: number, x = 0, z = 0): Quaternion =>
  new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), a).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), x)).multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), z));
