/**
 * Noże. Układ: ostrze w stronę +f, grzbiet ku +y, ostrzona krawędź ku −y, płazy w ±x; jelec albo oś składania przy f = 0.
 * Składane są narysowane otwarte: ostrze to część `slide`, druga połówka motylka to `extra`; osie obrotu podaje `PIVOTS`.
 */
import type { Kit, P, Section } from './Kit';
import { TEX, type Surf } from './Materials';
import { M, tint } from './Parts';
import { parts, type Spec } from './Spec';
import { blade, outline, type Pt, type Row, type Steel } from './Blade';

/** Powierzchnie ostrza; malowania noży obejmują wszystko poza krawędzią tnącą. */
const steel = (flat: number, grind: number, r = 0.3): Steel => ({
  flat: { c: flat, r, m: 1, t: TEX.steel, w: 0.12, paint: 1 },
  grind: { c: grind, r: r * 0.68, m: 1, t: TEX.steel, w: 0.08, paint: 1 },
  edge: { c: 0xdcdfe1, r: 0.12, m: 1, t: TEX.steel, w: 0, paint: 0 },
  spine: { c: flat, r: r * 1.15, m: 1, t: TEX.steel, w: 0.2, paint: 1 },
  groove: { c: grind, r: r * 1.3, m: 1, t: TEX.steel, w: 0, paint: 1 },
});
/** Okucia rękojeści: stal, której malowania nie ruszają. */
const FIT: Surf = { ...M.stainless, c: 0x7d8083, r: 0.3, w: 0.25, paint: 0 };
const PIN: Surf = { ...M.bright, r: 0.22, paint: 0 };
const BRASS: Surf = { ...M.brass, c: 0xa9843c, r: 0.28, paint: 0 };
const DARK: Surf = { ...M.park, c: 0x2b2c2e, paint: 0 };
/** Laminat z włókna szklanego: matowy, z drobną fakturą. */
const G10: Surf = { c: 0x1b1c1e, r: 0.66, m: 0, t: TEX.poly, w: 0.25 };

/** Osie obrotu [f, y]: ostrza składanego względem rękojeści, drugiej połówki motylka względem ostrza i pierścienia na palcu. */
export const PIVOTS = {
  flip: [-0.004, -0.0025],
  falchion: [-0.004, -0.0035],
  stiletto: [-0.004, 0],
  navaja: [-0.005, -0.001],
  butterfly: [0, 0.0068],
  butterflyBite: [0, -0.0068],
  karambit: [-0.1125, -0.0235],
  talon: [-0.1165, -0.0225],
} as const satisfies Record<string, readonly [number, number]>;

const still = (): Pick<Spec, 'travel' | 'reload' | 'magGrab' | 'magTilt' | 'trigger' | 'handle' | 'hold' | 'eject'> => ({ travel: 0, reload: 'side', magGrab: [0, 0], magTilt: 0, trigger: [0, 0], handle: [0, 0, 0], hold: null, eject: [0, 0, 0] });

/** Okładziny po obu stronach trzpienia: obrys o grubości `t`, zaczynający się w odległości `x0` od środka. */
function scales(k: Kit, o: readonly P[], x0: number, t: number, s: Surf, b = 0.003): void {
  k.both((sd) => void k.prof(o, t, s, { x: sd * (x0 + t / 2), b, seg: 3 }));
}
/** Nit na wylot, widoczny z obu stron. */
const rivet = (k: Kit, f: number, y: number, x: number, r: number, s: Surf): void => void k.hi(() => k.pin(f, y, -x, x, r, s, { sides: 14, b: 0.0005 }));
/** Pierścień na palec: oś w poprzek ostrza. */
const ring = (k: Kit, [f, y]: readonly [number, number], ri: number, ro: number, w: number, s: Surf): void =>
  void k.at({ f, y, yaw: Math.PI / 2 }, () => k.lathe([[-w / 2, ri], [-w / 2, ro], [w / 2, ro], [w / 2, ri], [-w / 2, ri]], s, { sides: k.lod ? 10 : 30, b: 0.0013 }));
/** Wgłębienie w płazie albo okładzinie: ciemny krążek z jasnym rantem. */
const dimple = (k: Kit, f: number, y: number, x: number, r: number, rim: Surf): void => void k.hi(() => {
  k.pin(f, y, -x, x, r, rim, { sides: 16, b: 0.0004 });
  k.pin(f, y, -x - 0.0001, x + 0.0001, r * 0.72, M.void, { sides: 14, b: 0 });
});
/** Ząbki piły na grzbiecie. */
const saw = (k: Kit, f0: number, n: number, step: number, y: number, h: number, w: number, s: Surf): void => void k.hi(() => {
  for (let i = 0; i < n; i++) k.prof([[f0 + i * step, y - 0.001], [f0 + (i + 0.94) * step, y - 0.001], [f0 + (i + 0.16) * step, y + h]], w, s, { b: 0.0003 });
});
/** Karby pod kciuk: drobne poprzeczne nacięcia grzbietu. */
const jimps = (k: Kit, pts: readonly (readonly [number, number])[], w: number, s: Surf): void => void k.hi(() => {
  for (const [f, y] of pts) k.box(f, y, 0, 0.0013, 0.0016, w, s, { b: 0.0003 });
});
/** Rękojeść o owalnym przekroju z pierścieniami. */
function ribs(k: Kit, from: number, to: number, n: number, size: (f: number) => [number, number], s: Surf, o: { y?: number; grow?: number; len?: number } = {}): void {
  const grow = o.grow ?? 0.0012, l = (o.len ?? 0.0046) / 2;
  k.hi(() => {
    for (let i = 0; i < n; i++) {
      const f = from + ((to - from) * i) / (n - 1);
      const [w, h] = size(f);
      const c = { y: o.y ?? 0, w: w + grow, h: h + grow, r: Math.min(w, h) * 0.46 };
      k.loft([{ f: f + l, ...c }, { f: f - l, ...c }], s, { cap: 0.0009, q: 5 });
    }
  });
}

/** Regulaminowy nóż: czerniona głownia z jasnym szlifem, piłka na grzbiecie i gumowa rękojeść. */
export function knife(lod: boolean): Spec {
  const p = parts(lod), b = p.body;
  const st = steel(0x4a4d51, 0x9b9ea2, 0.4);
  blade(b, [
    { s: [0, 0.0155], e: [0, -0.0135], c: 'se', k: 0, g: 0.52, d: 0 },
    { s: [0.012, 0.0155], e: [0.01, -0.0135], k: 0 },
    { s: [0.024, 0.0155], e: [0.019, -0.0142], k: 1, d: 0 },
    { s: [0.036, 0.0155], e: [0.034, -0.0146], d: 1 },
    { s: [0.108, 0.0155], e: [0.112, -0.0146], d: 1 },
    { s: [0.126, 0.0155], e: [0.132, -0.0142], c: 's', d: 0, w: 0.02 },
    { s: [0.144, 0.0104], e: [0.154, -0.0114], w: 0.24 },
    { s: [0.166, 0.0068], e: [0.172, -0.0052], w: 0.24, t: 0.8 },
    { s: [0.186, 0.0045], e: [0.186, 0.0045], t: 0.35, c: 'se' },
  ], { t: 0.0044, steel: st, fuller: [0.2, 0.37] });
  saw(b, 0.03, 9, 0.0072, 0.0155, 0.0038, 0.0036, st.spine);
  b.prof([[-0.004, -0.0235, 0.003], [0.005, -0.0235, 0.003], [0.005, 0.0265, 0.003], [-0.004, 0.0265, 0.003]], 0.0215, DARK, { b: 0.002, seg: 2 });
  const size = (f: number): [number, number] => [0.0232 + 0.001 * Math.cos((f + 0.062) * 110), 0.0285 + 0.002 * Math.cos((f + 0.062) * 110)];
  const sec = (f: number): Section => ({ f, y: 0.0004, w: size(f)[0] - 0.0006, h: size(f)[1] - 0.0006, r: 0.0105 });
  b.loft([-0.003, -0.018, -0.034, -0.048, -0.062, -0.076, -0.092, -0.108].map(sec), M.rubber, { cap: 0.002, q: 5 });
  ribs(b, -0.0165, -0.0945, 11, size, M.rubber, { y: 0.0004 });
  b.loft([{ f: -0.107, y: 0, w: 0.0245, h: 0.032, r: 0.01 }, { f: -0.119, y: 0, w: 0.0235, h: 0.0305, r: 0.01 }], DARK, { cap: 0.003, q: 4 });
  dimple(b, -0.1135, 0, 0.0124, 0.0036, DARK);
  return { ...p, ...still(), muzzle: [0.18, 0], grip: { f: -0.055, y: 0, tilt: 0, w: 0.024, d: 0.03 } };
}

/** Pazur z pierścieniem: wklęsłe ostrze, wypukły grzbiet, okładziny z wcięciami na palce. */
export function karambit(lod: boolean): Spec {
  const p = parts(lod), b = p.body;
  const st = steel(0x5a5c60, 0xaeb1b4, 0.28);
  blade(b, [
    { s: [-0.006, 0.0135], e: [-0.006, -0.0125], c: 'se', k: 0, g: 0.4 },
    { s: [0.012, 0.0165], e: [0.004, -0.0135], k: 0 },
    { s: [0.032, 0.0152], e: [0.0135, -0.0142], k: 1 },
    { s: [0.052, 0.0082], e: [0.029, -0.0142], w: 0.01 },
    { s: [0.0695, -0.0042], e: [0.0445, -0.0192], w: 0.1 },
    { s: [0.0815, -0.0205], e: [0.0575, -0.0295], w: 0.24 },
    { s: [0.087, -0.0385], e: [0.0665, -0.0425], w: 0.28 },
    { s: [0.0868, -0.0555], e: [0.0728, -0.0555], w: 0.26, t: 0.8 },
    { s: [0.0822, -0.0715], e: [0.0822, -0.0715], t: 0.3, c: 'se' },
  ], { t: 0.0046, steel: st, edge: 0.0015, steps: 7 });
  jimps(b, [0, 1, 2, 3, 4, 5].map((i) => [0.001 + i * 0.0034, 0.0158 + 0.0009 * Math.sin(((i + 0.8) / 6) * Math.PI)] as const), 0.0044, st.spine);
  // Trzpień na całą długość i pierścień z jednego kawałka stali.
  const [rf, ry] = PIVOTS.karambit;
  const core: Pt[] = [[0.002, 0.0142, 1], [-0.028, 0.0145], [-0.06, 0.0118], [-0.088, 0.0035], [-0.1065, -0.0065, 1], [-0.0985, -0.0205, 1], [-0.084, -0.0135], [-0.0705, -0.0105], [-0.058, -0.0125], [-0.0465, -0.0095], [-0.034, -0.0125], [-0.022, -0.0105], [-0.01, -0.0138], [0.002, -0.0128, 1]];
  b.prof(outline(core, lod ? 1 : 4), 0.0048, FIT, { b: 0.0005 });
  ring(b, [rf, ry], 0.0134, 0.0186, 0.0064, FIT);
  // Okładzina jest o milimetr mniejsza od trzpienia, więc wokół niej widać stalową ramkę.
  const grip: Pt[] = [[-0.0045, 0.0128, 1], [-0.028, 0.0133], [-0.06, 0.0106], [-0.086, 0.0025], [-0.0985, -0.0045], [-0.0955, -0.0145], [-0.084, -0.0122], [-0.0705, -0.0092], [-0.058, -0.0112], [-0.0465, -0.0082], [-0.034, -0.0112], [-0.022, -0.0092], [-0.0105, -0.0122], [-0.0065, -0.012, 1]];
  scales(b, outline(grip, lod ? 1 : 4), 0.0022, 0.0062, G10, 0.0034);
  b.hi(() => {
    // Cienka czerwona przekładka między okładziną a stalą.
    b.both((s) => void b.prof(outline(grip.map(([f, y, c]) => [f * 1.004, y * 1.03, c ?? 0] as const), 3), 0.0007, { c: 0x6a1712, r: 0.6, m: 0, t: TEX.poly, w: 0 }, { x: s * 0.0026, b: 0 }));
    for (const [f, y] of [[-0.0165, 0.0018], [-0.05, 0.0012], [-0.083, -0.0045]] as const) b.both((s) => void b.screw(f, y, s * 0.0085, 0.0031, PIN, true));
  });
  return { ...p, ...still(), muzzle: [0.08, -0.03], grip: { f: -0.05, y: 0, tilt: 0, w: 0.017, d: 0.024, ring: PIVOTS.karambit } };
}

/** Szpon: smuklejszy i dłuższy pazur, kościane okładziny na mosiężnych nitach i mosiężny kołnierz. */
export function talon(lod: boolean): Spec {
  const p = parts(lod), b = p.body;
  const st = steel(0x616367, 0xb2b5b8, 0.24);
  blade(b, [
    { s: [-0.004, 0.0118], e: [-0.004, -0.0112], c: 'se', k: 0, g: 0.36 },
    { s: [0.01, 0.0132], e: [0.007, -0.0132], k: 0 },
    { s: [0.026, 0.0142], e: [0.0175, -0.0128], k: 1 },
    { s: [0.05, 0.0112], e: [0.036, -0.0098], w: 0.01 },
    { s: [0.074, 0.003], e: [0.0565, -0.0118], w: 0.01 },
    { s: [0.094, -0.0115], e: [0.0755, -0.0208], w: 0.2 },
    { s: [0.1065, -0.029], e: [0.0905, -0.034], w: 0.24 },
    { s: [0.112, -0.0465], e: [0.1015, -0.0478], w: 0.24, t: 0.8 },
    { s: [0.1125, -0.064], e: [0.1125, -0.064], t: 0.3, c: 'se' },
  ], { t: 0.0042, steel: st, edge: 0.0014, steps: 7 });
  for (const [f, y, r] of [[0.0245, 0.0052, 0.0034], [0.036, 0.0046, 0.0028], [0.0462, 0.0028, 0.0022]] as const) dimple(b, f, y, 0.0022, r, st.spine);
  const [rf, ry] = PIVOTS.talon;
  const core: Pt[] = [[0, 0.0118, 1], [-0.03, 0.0125], [-0.062, 0.0108], [-0.09, 0.0035], [-0.1105, -0.0062, 1], [-0.1025, -0.0205, 1], [-0.0875, -0.0125], [-0.072, -0.0098], [-0.054, -0.0118], [-0.036, -0.0102], [-0.018, -0.0122], [0, -0.0112, 1]];
  b.prof(outline(core, lod ? 1 : 4), 0.0044, FIT, { b: 0.0005 });
  ring(b, [rf, ry], 0.0134, 0.018, 0.0062, BRASS);
  const bone: Surf = { c: 0xb9a582, r: 0.42, m: 0, t: TEX.wood, w: 0 };
  const grip: Pt[] = [[-0.0125, 0.0115, 1], [-0.032, 0.0118], [-0.062, 0.0101], [-0.088, 0.003], [-0.1015, -0.0042], [-0.0985, -0.0148], [-0.0875, -0.0118], [-0.072, -0.0091], [-0.054, -0.0111], [-0.036, -0.0095], [-0.018, -0.0114], [-0.0125, -0.0113, 1]];
  scales(b, outline(grip, lod ? 1 : 4), 0.0021, 0.0062, bone, 0.0036);
  // Kołnierz między ostrzem a okładziną.
  b.prof([[-0.0128, -0.0122, 0.001], [-0.0005, -0.0122, 0.002], [-0.0005, 0.0126, 0.002], [-0.0128, 0.0126, 0.001]], 0.0172, BRASS, { b: 0.0028, seg: 3 });
  for (const [f, y] of [[-0.0245, 0.0008], [-0.052, 0.0002], [-0.0795, -0.0035]] as const) rivet(b, f, y, 0.0087, 0.0024, BRASS);
  return { ...p, ...still(), muzzle: [0.1, -0.03], grip: { f: -0.053, y: 0, tilt: 0, w: 0.017, d: 0.022, ring: PIVOTS.talon } };
}

/** Motylek: `body` to trzymana połówka rękojeści, `slide` ostrze, `extra` druga połówka z zatrzaskiem. */
export function butterfly(lod: boolean): Spec {
  const p = parts(lod);
  const st = steel(0x636569, 0xb0b3b6, 0.24);
  blade(p.slide, [
    { s: [-0.0078, 0.0056], e: [-0.0078, -0.0056], c: 'se', k: 0, g: 0.42 },
    { s: [0.004, 0.0112], e: [0.004, -0.0112], k: 0 },
    { s: [0.015, 0.0108], e: [0.013, -0.0104], k: 0 },
    { s: [0.024, 0.0106], e: [0.022, -0.0112], k: 1 },
    { s: [0.046, 0.0106], e: [0.05, -0.0122] },
    { s: [0.066, 0.0106], e: [0.074, -0.0118], c: 's', w: 0.02 },
    { s: [0.083, 0.0074], e: [0.092, -0.0088], w: 0.28 },
    { s: [0.1, 0.0034], e: [0.105, -0.0036], w: 0.26, t: 0.85 },
    { s: [0.1145, 0.0008], e: [0.1145, 0.0008], t: 0.35, c: 'se' },
  ], { t: 0.0034, steel: st, edge: 0.0013 });
  const metal: Surf = { ...FIT, c: 0x8a8d90, r: 0.26 };
  const handle = (k: Kit, y: number, o: 1 | -1): void => {
    // Korytko: dwie ścianki z rzędem otworów i pełny koniec.
    const wall: Pt[] = [[0.0065, y - 0.0036], [0.0065, y + 0.0036], [-0.004, y + 0.0059], [-0.06, y + 0.0055 + o * 0.0004], [-0.112, y + 0.0059], [-0.1185, y + 0.0034], [-0.1185, y - 0.0034], [-0.112, y - 0.0059], [-0.06, y - 0.0055 + o * 0.0004], [-0.004, y - 0.0059]];
    const holes = [0, 1, 2, 3, 4, 5, 6].map((i) => outline([0, 1, 2, 3, 4, 5].map((j) => [-0.0165 - i * 0.0135 + Math.cos(j * 1.0472) * (i % 2 ? 0.0024 : 0.0035), y + Math.sin(j * 1.0472) * (i % 2 ? 0.0024 : 0.0035)] as const), 2));
    k.both((s) => void k.prof(outline(wall, lod ? 1 : 3), 0.0023, metal, { x: s * 0.00435, b: 0.0007, holes }));
    k.box(-0.1125, y, 0, 0.011, 0.0106, 0.0066, metal, { b: 0.0006, r: 0.002 });
    k.hi(() => {
      k.both((s) => void k.screw(0, y, s * 0.0056, 0.0034, PIN, true));
      k.pin(-0.018, y + o * 0.0032, -0.0034, 0.0034, 0.0012, PIN, { sides: 8 });
    });
    // Z daleka nie widać otworów, więc wystarcza jedna belka.
    if (lod) k.box(-0.056, y, 0, 0.112, 0.0108, 0.0104, metal);
  };
  handle(p.body, PIVOTS.butterfly[1], 1);
  handle(p.extra, PIVOTS.butterflyBite[1], -1);
  p.extra.hi(() => {
    p.extra.strap([[-0.1165, -0.0075], [-0.1235, -0.0072, 0.002], [-0.1245, 0.0015]], 0.0022, 0.0046, PIN, { b: 0.0005 });
    p.extra.box(-0.1243, 0.0024, 0, 0.0034, 0.0032, 0.0092, PIN, { b: 0.0006, r: 0.0008 });
  });
  return { ...p, ...still(), muzzle: [0.11, 0], grip: { f: -0.055, y: 0, tilt: 0, w: 0.0108, d: 0.025 } };
}

/** Pierścień na lufę i jelec bagnetu. */
function muzzleGuard(b: Kit, s: Surf, y: number, low: number): void {
  b.prof([[-0.0045, low, 0.003], [0.004, low, 0.003], [0.004, y - 0.006, 0.002], [-0.0045, y - 0.006, 0.002]], 0.0205, s, { b: 0.0018, seg: 2 });
  b.lathe([[-0.0045, 0.0088], [-0.0045, 0.0128], [0.004, 0.0128], [0.004, 0.0088], [-0.0045, 0.0088]], s, { y, sides: lodSides(b, 26), b: 0.0009 });
}
const lodSides = (k: Kit, n: number): number => (k.lod ? 8 : n);

/** Bagnet M9: szeroka głownia z piłą, zbroczem i otworem do cięcia drutu, okrągła zielona rękojeść. */
export function m9(lod: boolean): Spec {
  const p = parts(lod), b = p.body;
  const st = steel(0x585a5e, 0xa8abae, 0.3);
  blade(b, [
    { s: [0, 0.0172], e: [0, -0.0165], c: 'se', k: 0, g: 0.56, d: 0 },
    { s: [0.012, 0.0172], e: [0.01, -0.0172], k: 0 },
    { s: [0.024, 0.0172], e: [0.02, -0.018], k: 1, d: 0 },
    { s: [0.034, 0.0172], e: [0.032, -0.0184], d: 1 },
    { s: [0.092, 0.0172], e: [0.092, -0.0184], d: 1 },
    { s: [0.102, 0.0172], e: [0.108, -0.0184], d: 0 },
    { s: [0.12, 0.0172], e: [0.134, -0.0174], c: 's', w: 0.02 },
    { s: [0.136, 0.0118], e: [0.156, -0.0138], w: 0.26 },
    { s: [0.158, 0.0076], e: [0.173, -0.0066], w: 0.26 },
    { s: [0.184, 0.0044], e: [0.184, 0.0044], t: 0.4, c: 'se' },
  ], { t: 0.005, steel: st, fuller: [0.24, 0.42], depth: 0.0012 });
  saw(b, 0.03, 14, 0.0056, 0.0172, 0.0032, 0.0042, st.spine);
  dimple(b, 0.1185, 0.0025, 0.0026, 0.0048, st.spine);
  muzzleGuard(b, DARK, 0.0315, -0.0225);
  const olive = tint(M.olive, 0x31362a, 0.6);
  const size = (f: number): [number, number] => [0.0246 - Math.abs(f + 0.056) * 0.02, 0.0278 - Math.abs(f + 0.056) * 0.024];
  b.loft([-0.004, -0.02, -0.038, -0.056, -0.074, -0.092, -0.106].map((f) => ({ f, y: 0, w: size(f)[0], h: size(f)[1], r: 0.012 })), olive, { cap: 0.001, q: 6 });
  ribs(b, -0.013, -0.099, 16, size, olive, { grow: 0.0015, len: 0.0034 });
  // Głowica z zatrzaskiem.
  b.loft([{ f: -0.105, y: 0.001, w: 0.0235, h: 0.0305, r: 0.008 }, { f: -0.122, y: 0.001, w: 0.0225, h: 0.0285, r: 0.008 }], DARK, { cap: 0.002, q: 4 });
  b.hi(() => {
    b.both((s) => void b.box(-0.1125, 0.0005, s * 0.0122, 0.0085, 0.0125, 0.0024, FIT, { b: 0.0006, r: 0.002 }));
    b.box(-0.1235, 0.0065, 0, 0.0035, 0.0085, 0.0115, M.void, { b: 0 });
  });
  return { ...p, ...still(), muzzle: [0.18, 0], grip: { f: -0.056, y: 0, tilt: 0, w: 0.025, d: 0.028 } };
}

/** Bagnet: długa, wąska głownia z podwójnym ostrzem przy sztychu i bakelitowe okładziny. */
export function bayonet(lod: boolean): Spec {
  const p = parts(lod), b = p.body;
  const st = steel(0x5e6064, 0xb0b3b6, 0.26);
  blade(b, [
    { s: [0, 0.0122], e: [0, -0.0122], c: 'se', k: 0, g: 0.66, d: 0 },
    { s: [0.012, 0.0122], e: [0.01, -0.0122], k: 0 },
    { s: [0.022, 0.0122], e: [0.019, -0.0126], k: 1, d: 0 },
    { s: [0.032, 0.0122], e: [0.031, -0.0128], d: 1 },
    { s: [0.108, 0.0122], e: [0.108, -0.0126], d: 1, w: 0.02 },
    { s: [0.13, 0.0122], e: [0.13, -0.0122], w: 0.3, d: 1 },
    { s: [0.152, 0.0102], e: [0.152, -0.0102], w: 0.36, d: 0.4 },
    { s: [0.173, 0.006], e: [0.173, -0.0058], w: 0.42, d: 0, g: 0.58 },
    { s: [0.19, 0.0002], e: [0.19, 0.0002], t: 0.4, c: 'se' },
  ], { t: 0.0048, steel: st, fuller: [0.38, 0.6], depth: 0.0013 });
  muzzleGuard(b, DARK, 0.0275, -0.0195);
  const bake: Surf = { c: 0x4a1d0e, r: 0.34, m: 0, t: TEX.wood, w: 0 };
  const side: Pt[] = [[-0.0045, 0.0122, 1], [-0.03, 0.0126], [-0.06, 0.0138], [-0.09, 0.0126], [-0.104, 0.0128, 1], [-0.104, -0.0132, 1], [-0.09, -0.0128], [-0.074, -0.0148], [-0.052, -0.0138], [-0.026, -0.0128], [-0.0045, -0.0124, 1]];
  b.prof(outline(side, lod ? 1 : 3), 0.005, FIT, { b: 0.0005 });
  scales(b, outline(side.map(([f, y, c]) => [f, y * 0.95, c ?? 0] as const), lod ? 1 : 3), 0.0024, 0.0088, bake, 0.0048);
  b.hi(() => {
    // Podłużne rowki w okładzinach.
    b.both((s) => {
      for (const y of [-0.006, -0.002, 0.002, 0.006]) b.box(-0.054, y, s * 0.0109, 0.07 - Math.abs(y) * 2, 0.0013, 0.0009, tint(bake, 0x1c0a05), { b: 0.0003 });
    });
  });
  for (const f of [-0.012, -0.097]) rivet(b, f, 0, 0.0114, 0.003, PIN);
  b.loft([{ f: -0.103, y: -0.0005, w: 0.0232, h: 0.0295, r: 0.0075 }, { f: -0.119, y: -0.0012, w: 0.0215, h: 0.0285, r: 0.0075 }], DARK, { cap: 0.002, q: 4 });
  b.hi(() => b.box(-0.111, 0.0142, 0, 0.0085, 0.0034, 0.0085, FIT, { b: 0.0007, r: 0.001 }));
  return { ...p, ...still(), muzzle: [0.185, 0], grip: { f: -0.054, y: 0, tilt: 0, w: 0.0225, d: 0.027 } };
}

/** Rękojeść noża składanego: stalowe wkładki, grzbiet i miejsce na ostrze w środku. */
function folder(b: Kit, side: readonly Pt[], gap: number, spine: readonly P[], liner: Surf = FIT): P[] {
  const o = outline(side, b.lod ? 1 : 4);
  b.both((s) => void b.prof(o, 0.0013, liner, { x: s * (gap + 0.00065), b: 0.0003 }));
  b.strap(spine, 0.003, gap * 2 + 0.0004, DARK, { b: 0.0003 });
  if (b.lod) b.prof(o, gap * 2, DARK);
  return o;
}
/** Śruba osi. */
const axle = (b: Kit, [f, y]: readonly [number, number], x: number, r: number): void => {
  b.hi(() => {
    b.pin(f, y, -x - 0.0008, x + 0.0008, r, PIN, { sides: 18, b: 0.0006 });
    b.both((s) => void b.at({ f, y, yaw: Math.PI / 2 }, () => b.lathe(s > 0 ? [[x, r * 0.5], [x + 0.0009, r * 0.5], [x + 0.0009, 0]] : [[-x - 0.0009, 0], [-x - 0.0009, r * 0.5], [-x, r * 0.5]], M.void, { sides: 6, flat: true, b: 0 })));
  });
};
const cut = (o: readonly Pt[], from: number, to: number): Pt[] => o.filter(([f]) => f >= from && f <= to).map((p) => [...p] as unknown as Pt);

/** Nóż składany z zadartym czubkiem, stalowym okuciem i drewnem. */
export function flip(lod: boolean): Spec {
  const p = parts(lod), b = p.body;
  const st = steel(0x606266, 0xb3b6b9, 0.25);
  blade(p.slide, [
    { s: [-0.011, 0.0072], e: [-0.011, -0.0072], c: 'se', k: 0, g: 0.4 },
    { s: [0.003, 0.0112], e: [0.004, -0.0105], k: 0 },
    { s: [0.016, 0.0118], e: [0.014, -0.013], k: 1 },
    { s: [0.038, 0.0104], e: [0.038, -0.0148] },
    { s: [0.062, 0.009], e: [0.065, -0.0144], w: 0.01 },
    { s: [0.083, 0.0106], e: [0.088, -0.0082], w: 0.16 },
    { s: [0.099, 0.0138], e: [0.102, 0.0028], w: 0.2, t: 0.85 },
    { s: [0.1115, 0.0186], e: [0.1115, 0.0186], t: 0.35, c: 'se' },
  ], { t: 0.0036, steel: st, edge: 0.0014 });
  p.slide.hi(() => p.slide.pin(0.021, 0.0052, -0.0066, 0.0066, 0.003, DARK, { sides: 14, b: 0.0008 }));
  const side: Pt[] = [[0.006, 0.0075], [-0.012, 0.0122], [-0.045, 0.0132], [-0.085, 0.0112], [-0.112, 0.0045], [-0.121, -0.0048], [-0.113, -0.0135], [-0.09, -0.0132], [-0.064, -0.0098], [-0.038, -0.0132], [-0.014, -0.0138], [0.004, -0.0105]];
  folder(b, side, 0.0022, [[-0.012, 0.0102], [-0.045, 0.0114, 0.05], [-0.085, 0.0094, 0.05], [-0.108, 0.0035, 0.02], [-0.1175, -0.0048]]);
  const wood: Surf = tint(M.wood, 0x4c2712, 0.44);
  const mid: Pt[] = [[-0.029, 0.0125, 1], ...cut(side, -0.1, -0.03).filter(([, y]) => y > 0), [-0.1, 0.0078, 1], [-0.1, -0.0136, 1], ...cut(side, -0.099, -0.03).filter(([, y]) => y < 0), [-0.029, -0.0134, 1]];
  scales(b, outline(mid, lod ? 1 : 4), 0.0034, 0.0044, wood, 0.0028);
  const front: Pt[] = [[-0.0292, 0.0128, 1], [-0.012, 0.0124], [0.006, 0.0076], [0.004, -0.0107], [-0.014, -0.014], [-0.0292, -0.0137, 1]];
  const rear: Pt[] = [[-0.0998, 0.0081, 1], [-0.0998, -0.0139, 1], [-0.113, -0.0136], [-0.1212, -0.0048], [-0.112, 0.0047]];
  for (const o of [front, rear]) scales(b, outline(o, lod ? 1 : 4), 0.0034, 0.0047, FIT, 0.0028);
  axle(b, PIVOTS.flip, 0.0081, 0.0042);
  for (const [f, y] of [[-0.043, 0.0005], [-0.088, -0.0015]] as const) rivet(b, f, y, 0.0082, 0.0018, BRASS);
  return { ...p, ...still(), muzzle: [0.11, 0.01], grip: { f: -0.056, y: 0, tilt: 0, w: 0.016, d: 0.025 } };
}

/** Falchion: szeroka, rozszerzająca się głownia ze ściętym czubkiem, składana, w aluminiowej rękojeści. */
export function falchion(lod: boolean): Spec {
  const p = parts(lod), b = p.body;
  const st = steel(0x595b5f, 0xacafb2, 0.27);
  blade(p.slide, [
    { s: [-0.011, 0.0075], e: [-0.011, -0.0075], c: 'se', k: 0, g: 0.36 },
    { s: [0.004, 0.0118], e: [0.005, -0.0118], k: 0 },
    { s: [0.018, 0.0124], e: [0.016, -0.0132], k: 1 },
    { s: [0.05, 0.0126], e: [0.05, -0.0162] },
    { s: [0.082, 0.0142], e: [0.082, -0.0198], c: 's', w: 0.01 },
    { s: [0.093, 0.0092], e: [0.102, -0.0186], w: 0.16 },
    { s: [0.108, 0.0042], e: [0.116, -0.0122], w: 0.2, t: 0.85 },
    { s: [0.1235, 0.0012], e: [0.1235, 0.0012], t: 0.35, c: 'se' },
  ], { t: 0.0042, steel: st, edge: 0.0016 });
  jimps(p.slide, [0, 1, 2, 3, 4].map((i) => [0.012 + i * 0.0036, 0.0124] as const), 0.004, st.spine);
  // Płetwa do otwierania palcem.
  p.slide.prof([[-0.0085, -0.0085, 0.002], [0.002, -0.0095, 0.002], [0.0035, -0.0188, 0.002], [-0.0015, -0.0195, 0.002]], 0.0038, st.spine, { b: 0.0006 });
  dimple(p.slide, 0.0305, 0.0038, 0.0022, 0.0044, st.spine);
  const side: Pt[] = [[0.0055, 0.009], [-0.014, 0.0138], [-0.05, 0.014], [-0.092, 0.0132], [-0.122, 0.0075], [-0.133, -0.0045], [-0.124, -0.0148], [-0.101, -0.013], [-0.082, -0.0142], [-0.06, -0.0112], [-0.038, -0.0142], [-0.016, -0.0148], [0.0035, -0.0108]];
  folder(b, side, 0.0025, [[-0.014, 0.0118], [-0.05, 0.0121, 0.05], [-0.092, 0.0113, 0.05], [-0.118, 0.0063, 0.02], [-0.1295, -0.0045]], DARK);
  const alu: Surf = { c: 0x44484d, r: 0.44, m: 0.6, t: TEX.steel, w: 0.4, paint: 0 };
  scales(b, outline(side, lod ? 1 : 4), 0.0037, 0.0046, alu, 0.003);
  b.hi(() => {
    // Wpuszczane wkładki z laminatu.
    const inlay: Pt[] = [[-0.024, 0.0078, 1], [-0.056, 0.0082], [-0.108, 0.0052, 1], [-0.114, -0.0055, 1], [-0.088, -0.0068], [-0.06, -0.0052], [-0.026, -0.0085, 1]];
    b.both((s) => {
      b.prof(outline(inlay, 3), 0.0012, G10, { x: s * 0.0083, b: 0.0004 });
      for (let i = 0; i < 6; i++) b.box(-0.037 - i * 0.0128, 0.0004, s * 0.0089, 0.0022, 0.0112, 0.0007, tint(G10, 0x0b0b0c), { b: 0.0002, pitch: 0.45 });
      for (const [f, y] of [[-0.1185, -0.0015], [-0.0165, 0.0095]] as const) b.screw(f, y, s * 0.0084, 0.0022, PIN, true);
    });
    // Klips do kieszeni.
    b.strap([[-0.122, 0.0128], [-0.112, 0.0148, 0.01], [-0.074, 0.0162]], 0.0012, 0.0052, PIN, { x: 0.0052, b: 0.0004 });
  });
  axle(b, PIVOTS.falchion, 0.0083, 0.0046);
  return { ...p, ...still(), muzzle: [0.12, 0], grip: { f: -0.06, y: 0, tilt: 0, w: 0.0166, d: 0.027 } };
}

/** Stylet sprężynowy: wąska obosieczna głownia, jelec z kulkami, bursztynowe okładziny i guzik. */
export function stiletto(lod: boolean): Spec {
  const p = parts(lod), b = p.body;
  const st = steel(0x6a6c70, 0xbabdc0, 0.2);
  blade(p.slide, [
    { s: [-0.011, 0.0056], e: [-0.011, -0.0056], c: 'se', k: 0, g: 0.52, w: 0.02 },
    { s: [0.008, 0.0076], e: [0.008, -0.0076], k: 0, w: 0.02 },
    { s: [0.018, 0.0078], e: [0.016, -0.0079], k: 1, w: 0.48 },
    { s: [0.052, 0.0074], e: [0.052, -0.0075] },
    { s: [0.085, 0.0056], e: [0.085, -0.0057] },
    { s: [0.107, 0.0028], e: [0.107, -0.0028], t: 0.8 },
    { s: [0.121, 0], e: [0.121, 0], t: 0.35, c: 'se' },
  ], { t: 0.0044, steel: st, edge: 0.0011 });
  const side: Pt[] = [[0.0045, 0.0082, 1], [-0.02, 0.0088], [-0.05, 0.0104], [-0.09, 0.0098], [-0.116, 0.0068], [-0.1295, 0.0026], [-0.1295, -0.0042], [-0.114, -0.0092], [-0.088, -0.0112], [-0.055, -0.0108], [-0.022, -0.0092], [0.0045, -0.0086, 1]];
  folder(b, side, 0.0026, [[-0.012, 0.0068], [-0.05, 0.0086, 0.05], [-0.09, 0.008, 0.05], [-0.124, 0.0015]]);
  const horn: Surf = { c: 0x5c1c11, r: 0.24, m: 0, t: TEX.wood, w: 0 };
  const mid: Pt[] = [[-0.03, 0.0095, 1], [-0.05, 0.0104], [-0.09, 0.0098], [-0.1015, 0.0088, 1], [-0.1015, -0.0106, 1], [-0.088, -0.0112], [-0.055, -0.0108], [-0.03, -0.0097, 1]];
  scales(b, outline(mid, lod ? 1 : 4), 0.0038, 0.0046, horn, 0.0034);
  const front: Pt[] = [[-0.0302, 0.0097, 1], [-0.018, 0.0089], [0.0045, 0.0084, 1], [0.0045, -0.0088, 1], [-0.018, -0.0092], [-0.0302, -0.0099, 1]];
  const rear: Pt[] = [[-0.1013, 0.009, 1], [-0.1013, -0.0108, 1], [-0.114, -0.0093], [-0.1297, -0.0043], [-0.1297, 0.0027], [-0.116, 0.0069]];
  for (const o of [front, rear]) scales(b, outline(o, lod ? 1 : 4), 0.0038, 0.0049, FIT, 0.0034);
  // Jelec: dwa ramiona zakończone kulkami.
  b.both((s) => {
    b.prof([[-0.0015, s * 0.0075], [0.006, s * 0.0075], [0.0052, s * 0.0165, 0.001], [0.0002, s * 0.0165, 0.001]], 0.0092, FIT, { b: 0.0014, seg: 2 });
    b.hi(() => b.lathe([[-0.0014, 0], [-0.0005, 0.0026, -1], [0.0027, 0.0038, -1], [0.0059, 0.0026, -1], [0.0068, 0]], FIT, { y: s * 0.0178, sides: 14, b: 0 }));
  });
  b.hi(() => {
    b.pin(-0.0385, 0.0008, 0.008, 0.0112, 0.0034, PIN, { sides: 16, b: 0.0007 });
    b.box(-0.0505, 0.0008, 0.0089, 0.0085, 0.0034, 0.0014, PIN, { b: 0.0004, r: 0.0012 });
  });
  for (const [f, y] of [[-0.066, 0], [-0.095, -0.0008]] as const) rivet(b, f, y, 0.0086, 0.0016, BRASS);
  axle(b, PIVOTS.stiletto, 0.0087, 0.0036);
  return { ...p, ...still(), muzzle: [0.115, 0], grip: { f: -0.06, y: -0.0005, tilt: 0, w: 0.0168, d: 0.021 } };
}

/** Nóż z hakiem do patroszenia na grzbiecie i ażurową rękojeścią. */
export function gut(lod: boolean): Spec {
  const p = parts(lod), b = p.body;
  const st = steel(0x5b5d62, 0xaeb1b4, 0.28);
  blade(b, [
    { s: [-0.004, 0.0142], e: [-0.004, -0.0125], c: 'se', k: 0, g: 0.44 },
    { s: [0.01, 0.0152], e: [0.008, -0.0135], k: 0 },
    { s: [0.022, 0.0156], e: [0.0175, -0.0145], k: 1 },
    { s: [0.057, 0.0156], e: [0.052, -0.0178], c: 's' },
    { s: [0.0605, 0.0092], e: [0.063, -0.0178] },
    { s: [0.0695, 0.0068], e: [0.074, -0.0165] },
    { s: [0.0785, 0.0098], e: [0.0845, -0.0136], c: 's' },
    { s: [0.092, 0.0088], e: [0.0985, -0.0066], w: 0.02 },
    { s: [0.1125, 0.0036], e: [0.1125, 0.0036], t: 0.4, c: 'se' },
  ], { t: 0.0048, steel: st, edge: 0.0016 });
  // Hak: ostry język zawinięty nad wycięciem.
  b.prof(outline([[0.0662, 0.0172, 1], [0.0745, 0.0178], [0.0845, 0.0152], [0.0965, 0.0072, 1], [0.0785, 0.0085, 1], [0.0762, 0.0122]], lod ? 1 : 4), 0.0044, st.spine, { b: 0.0011 });
  jimps(b, [0, 1, 2, 3, 4, 5].map((i) => [0.018 + i * 0.0036, 0.0156] as const), 0.0046, st.spine);
  const core: Pt[] = [[0.001, 0.0148, 1], [-0.03, 0.0142], [-0.066, 0.0148], [-0.1, 0.0122], [-0.117, 0.004], [-0.1165, -0.0105], [-0.106, -0.0162], [-0.09, -0.0122], [-0.074, -0.0142], [-0.0575, -0.0108], [-0.041, -0.0138], [-0.025, -0.0108], [-0.011, -0.0178], [0.001, -0.0165, 1]];
  b.prof(outline(core, lod ? 1 : 4), 0.005, FIT, { b: 0.0006 });
  const grip: Pt[] = core.map(([f, y, c]) => [Math.min(-0.007, f * 0.975 - 0.0004), y * 0.9, c ?? 0] as const);
  scales(b, outline(grip, lod ? 1 : 4), 0.0024, 0.0068, G10, 0.0036);
  for (const [f, y, r] of [[-0.029, 0.0012, 0.0048], [-0.05, 0.0016, 0.0056], [-0.072, 0.0014, 0.0056]] as const) dimple(b, f, y, 0.0093, r, FIT);
  b.hi(() => {
    for (const [f, y] of [[-0.0145, -0.0008], [-0.0915, 0.0006]] as const) b.both((s) => void b.screw(f, y, s * 0.0091, 0.0029, PIN, true));
  });
  dimple(b, -0.107, -0.0035, 0.0094, 0.0035, FIT);
  return { ...p, ...still(), muzzle: [0.11, 0], grip: { f: -0.056, y: 0, tilt: 0, w: 0.0185, d: 0.027 } };
}

/** Nóż myśliwski: harpunowy grzbiet z karbami, przegięte ostrze i kątowy sztych. */
export function huntsman(lod: boolean): Spec {
  const p = parts(lod), b = p.body;
  const st = steel(0x5b5f64, 0xa4a7aa, 0.34);
  blade(b, [
    { s: [0, 0.0148], e: [0, -0.0138], c: 'se', k: 0, g: 0.45 },
    { s: [0.012, 0.0148], e: [0.01, -0.0138], k: 0 },
    { s: [0.024, 0.0152], e: [0.0195, -0.0148], k: 1 },
    { s: [0.046, 0.0172], e: [0.044, -0.0134] },
    { s: [0.068, 0.0208], e: [0.066, -0.0146], c: 's' },
    { s: [0.0735, 0.0158], e: [0.076, -0.0166], c: 's', w: 0.18 },
    { s: [0.1, 0.0136], e: [0.105, -0.0192], c: 'e', w: 0.24 },
    { s: [0.126, 0.0088], e: [0.127, -0.0072], w: 0.24, t: 0.9 },
    { s: [0.1465, 0.0036], e: [0.1465, 0.0036], t: 0.4, c: 'se' },
  ], { t: 0.0052, steel: st, edge: 0.0017 });
  saw(b, 0.024, 7, 0.0052, 0.0155, 0.0026, 0.0044, st.spine);
  dimple(b, 0.0135, 0.0004, 0.0027, 0.0036, st.spine);
  b.prof([[-0.0055, -0.0215, 0.003], [0.0035, -0.0195, 0.002], [0.0045, 0.0182, 0.002], [-0.0045, 0.0192, 0.003]], 0.0192, DARK, { b: 0.0022, seg: 2 });
  const tan: Surf = { c: 0x5d4a30, r: 0.74, m: 0, t: TEX.rubber, w: 0 };
  const size = (f: number): [number, number] => [0.0214 + 0.0008 * Math.cos((f + 0.052) * 95), 0.0272 + 0.0022 * Math.cos((f + 0.052) * 95)];
  b.loft([-0.004, -0.018, -0.034, -0.052, -0.07, -0.088, -0.104].map((f) => ({ f, y: 0, w: size(f)[0], h: size(f)[1], r: 0.0095 })), tan, { cap: 0.0015, q: 5 });
  // Rękojeść opleciona linką: ukośne zwoje.
  b.hi(() => {
    for (let i = 0; i < 13; i++) {
      const f = -0.0125 - i * 0.0068;
      const [w, h] = size(f);
      const ringPts: [number, number, number][] = [];
      for (let j = 0; j <= 12; j++) {
        const a = (j / 12) * Math.PI * 2;
        const c = Math.cos(a), s = Math.sin(a);
        ringPts.push([f + s * 0.0026, Math.sign(s) * Math.abs(s) ** 0.8 * (h / 2 + 0.0002), Math.sign(c) * Math.abs(c) ** 0.8 * (w / 2 + 0.0002)]);
      }
      b.wire(ringPts, 0.0021, i % 2 ? tan : tint(tan, 0x4d3c26), { sides: 6, steps: 2 });
    }
  });
  b.loft([{ f: -0.103, y: 0, w: 0.0222, h: 0.0302, r: 0.007 }, { f: -0.117, y: 0, w: 0.0195, h: 0.0245, r: 0.007 }], DARK, { cap: 0.0025, q: 4 });
  dimple(b, -0.1105, 0, 0.0112, 0.0038, DARK);
  return { ...p, ...still(), muzzle: [0.14, 0], grip: { f: -0.053, y: 0, tilt: 0, w: 0.0225, d: 0.029 } };
}

/** Bowie: wielka głownia ze ściętym grzbietem, mosiężny jelec w kształcie litery S i rękojeść ze skórzanych krążków. */
export function bowie(lod: boolean): Spec {
  const p = parts(lod), b = p.body;
  const st = steel(0x5f6165, 0xb1b4b7, 0.25);
  blade(b, [
    { s: [0, 0.018], e: [0, -0.0162], c: 'se', k: 0, g: 0.5 },
    { s: [0.012, 0.018], e: [0.0095, -0.0162], k: 0 },
    { s: [0.025, 0.018], e: [0.0195, -0.0182], k: 1 },
    { s: [0.07, 0.0184], e: [0.07, -0.0196] },
    { s: [0.122, 0.0192], e: [0.122, -0.0204], c: 's', w: 0.02 },
    { s: [0.144, 0.0118], e: [0.152, -0.0184], w: 0.24 },
    { s: [0.168, 0.0072], e: [0.178, -0.0108], w: 0.24 },
    { s: [0.19, 0.0062], e: [0.195, -0.0012], w: 0.24, t: 0.8 },
    { s: [0.209, 0.0068], e: [0.209, 0.0068], t: 0.35, c: 'se' },
  ], { t: 0.0054, steel: st, edge: 0.0018 });
  b.strap([[0.0105, 0.0312], [0.0035, 0.0275, 0.006], [-0.0005, 0.018, 0.01], [-0.0005, -0.018, 0.01], [-0.0045, -0.0262, 0.006], [-0.0118, -0.0292]], 0.0056, 0.0165, BRASS, { b: 0.0016, seg: 2 });
  b.loft([{ f: 0.0035, y: 0, w: 0.0185, h: 0.0335, r: 0.006 }, { f: -0.0065, y: 0, w: 0.0212, h: 0.0285, r: 0.0095 }], BRASS, { cap: 0.0008, q: 4 });
  const hide: Surf = { c: 0x5c3218, r: 0.62, m: 0, t: TEX.leather, w: 0 };
  const size = (f: number): [number, number] => {
    const u = (f + 0.054) / 0.05;
    return [0.0242 - 0.0022 * u * u, 0.0302 - 0.0034 * u * u + 0.0008 * u];
  };
  b.loft([-0.006, -0.02, -0.037, -0.054, -0.071, -0.088, -0.101].map((f) => ({ f, y: 0, w: size(f)[0], h: size(f)[1], r: 0.0118 })), hide, { cap: 0.0004, q: 6 });
  b.hi(() => {
    for (let i = 0; i < 17; i++) {
      const f = -0.0105 - i * 0.0054;
      const [w, h] = size(f);
      const edge = i < 2 || i > 14;
      b.loft([{ f: f + 0.0023, y: 0, w: w + 0.0007, h: h + 0.0007, r: 0.0118 }, { f: f - 0.0023, y: 0, w: w + 0.0007, h: h + 0.0007, r: 0.0118 }], edge ? (i % 2 ? BRASS : DARK) : tint(hide, i % 3 === 1 ? 0x4b2712 : 0x63371b), { cap: 0.0007, q: 5 });
    }
  });
  b.loft([{ f: -0.1005, y: 0, w: 0.0225, h: 0.0285, r: 0.0095 }, { f: -0.109, y: 0, w: 0.0252, h: 0.0338, r: 0.011 }, { f: -0.1215, y: 0, w: 0.0212, h: 0.0268, r: 0.0098 }], BRASS, { cap: 0.003, q: 5 });
  return { ...p, ...still(), muzzle: [0.2, 0], grip: { f: -0.054, y: 0, tilt: 0, w: 0.0245, d: 0.03 } };
}

/** Kukri: ciężka głownia wygięta do przodu, ciemne drewno i mosiężne okucia. */
export function kukri(lod: boolean): Spec {
  const p = parts(lod), b = p.body;
  const st = steel(0x515357, 0xa9acaf, 0.31);
  blade(b, [
    { s: [0, 0.0115], e: [0, -0.0115], c: 'se', k: 0, g: 0.52, d: 0 },
    { s: [0.018, 0.0132], e: [0.018, -0.0118], k: 0, d: 0 },
    { s: [0.036, 0.0152], e: [0.033, -0.0122], k: 1, d: 1 },
    { s: [0.066, 0.0165], e: [0.058, -0.0108], d: 1 },
    { s: [0.096, 0.013], e: [0.086, -0.0148], d: 1 },
    { s: [0.126, 0.0032], e: [0.114, -0.0275], d: 0 },
    { s: [0.154, -0.0095], e: [0.144, -0.0412], g: 0.46 },
    { s: [0.18, -0.0242], e: [0.174, -0.0505] },
    { s: [0.2, -0.0378], e: [0.199, -0.0542], t: 0.8 },
    { s: [0.2155, -0.0505], e: [0.2155, -0.0505], t: 0.4, c: 'se' },
  ], { t: 0.006, steel: st, edge: 0.0019, fuller: [0.16, 0.3], depth: 0.0011 });
  // Nacięcie „cho" u nasady ostrza.
  b.hi(() => b.prof(outline([[0.0208, -0.0113, 1], [0.0225, -0.0082], [0.0255, -0.0095], [0.0285, -0.0082], [0.03, -0.0114, 1]], 3), 0.0034, M.void, { b: 0 }));
  b.loft([{ f: 0.0045, y: 0, w: 0.0165, h: 0.0265, r: 0.007 }, { f: -0.012, y: 0, w: 0.0212, h: 0.0288, r: 0.0095 }], BRASS, { cap: 0.0015, q: 5 });
  const wood: Surf = tint(M.woodDark, 0x3a1c0c, 0.4);
  b.loft([
    { f: -0.0115, y: 0, w: 0.0205, h: 0.0275, r: 0.0095 }, { f: -0.026, y: 0.0002, w: 0.0218, h: 0.0268, r: 0.0105 }, { f: -0.046, y: 0, w: 0.0238, h: 0.0302, r: 0.0115 }, { f: -0.064, y: -0.0002, w: 0.0228, h: 0.0282, r: 0.011 },
    { f: -0.082, y: -0.0006, w: 0.0224, h: 0.0272, r: 0.0108 }, { f: -0.098, y: -0.0018, w: 0.0242, h: 0.0325, r: 0.0115 }, { f: -0.1115, y: -0.0038, w: 0.0262, h: 0.0412, r: 0.0125 },
  ], wood, { cap: 0.0012, q: 6 });
  b.hi(() => {
    for (const f of [-0.0525, -0.0565, -0.0605]) b.loft([{ f: f + 0.0013, y: 0, w: 0.0248, h: 0.0312, r: 0.0118 }, { f: f - 0.0013, y: 0, w: 0.0248, h: 0.0312, r: 0.0118 }], f === -0.0565 ? BRASS : wood, { cap: 0.0009, q: 6 });
  });
  b.loft([{ f: -0.111, y: -0.0038, w: 0.0252, h: 0.0402, r: 0.0122 }, { f: -0.1155, y: -0.0044, w: 0.0236, h: 0.0382, r: 0.0115 }], BRASS, { cap: 0.0016, q: 5 });
  for (const f of [-0.03, -0.085]) rivet(b, f, 0, 0.0121, 0.0022, BRASS);
  return { ...p, ...still(), muzzle: [0.2, -0.03], grip: { f: -0.053, y: 0, tilt: 0, w: 0.0235, d: 0.029 } };
}

/** Tanto: prosta głownia z kątowym sztychem, okrągły jelec i rękojeść w krzyżowym oplocie. */
export function tanto(lod: boolean): Spec {
  const p = parts(lod), b = p.body;
  const st = steel(0x6d6f73, 0xc3c6c9, 0.2);
  blade(b, [
    { s: [0, 0.0122], e: [0, -0.0128], c: 'se', k: 0.9, g: 0.42 },
    { s: [0.05, 0.0132], e: [0.05, -0.0122], g: 0.5 },
    { s: [0.1, 0.0146], e: [0.1, -0.0108], g: 0.5 },
    { s: [0.142, 0.0164], e: [0.139, -0.0088], c: 'e', g: 0.46 },
    { s: [0.158, 0.0174], e: [0.157, 0.0046], g: 0.4, t: 0.85 },
    { s: [0.169, 0.0182], e: [0.169, 0.0182], t: 0.35, c: 'se' },
  ], { t: 0.0056, steel: st, edge: 0.0012, steps: 7 });
  // Mosiężna tuleja u nasady i jelec z rantem.
  b.prof([[-0.002, -0.0136, 0.001], [0.0155, -0.0132, 0.001], [0.0155, 0.0132, 0.001], [-0.002, 0.013, 0.001]], 0.0088, BRASS, { b: 0.0014, seg: 2 });
  b.lathe([[-0.0055, 0], [-0.0055, 0.0215], [-0.005, 0.0228], [-0.0012, 0.0228], [-0.0007, 0.0215], [-0.0007, 0]], DARK, { sides: lodSides(b, 36) });
  b.hi(() => {
    // Prześwity w jelcu i złocony rant.
    for (let i = 0; i < 6; i++) b.at({ roll: (i * Math.PI) / 3 + 0.5 }, () => b.box(-0.003, 0.0176, 0, 0.0052, 0.0034, 0.0066, M.void, { b: 0, r: 0.0008 }));
    b.lathe([[-0.0048, 0.0226], [-0.0048, 0.0234], [-0.0014, 0.0234], [-0.0014, 0.0226]], BRASS, { sides: 36, b: 0.0004 });
  });
  const ray: Surf = { c: 0xcfc7b2, r: 0.7, m: 0, t: TEX.leather, w: 0 };
  const cord: Surf = { c: 0x16181d, r: 0.86, m: 0, t: TEX.cloth, w: 0 };
  const size = (f: number): [number, number] => [0.0202 + 0.006 * (f + 0.056) * (f + 0.056) * 40, 0.0262 + 0.008 * (f + 0.056) * (f + 0.056) * 40];
  b.loft([-0.0055, -0.024, -0.042, -0.06, -0.078, -0.096, -0.112].map((f) => ({ f, y: 0, w: size(f)[0], h: size(f)[1], r: 0.0096 })), b.lod ? cord : ray, { cap: 0.0008, q: 6 });
  b.hi(() => {
    // Oplot: dwie taśmy biegną skosem w przeciwne strony, więc na bokach zostają romby.
    for (let i = 0; i < 10; i++) for (const dir of [1, -1]) {
      const f = -0.0125 - i * 0.0101, [w, h] = size(f), pts: [number, number, number][] = [];
      for (let j = 0; j <= 16; j++) {
        const a = (j / 16) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
        pts.push([f + dir * s * 0.0052, Math.sign(s) * Math.abs(s) ** 0.8 * (h / 2 + 0.0004), Math.sign(c) * Math.abs(c) ** 0.8 * (w / 2 + (dir > 0 ? 0.0006 : 0.0002))]);
      }
      for (const o of [-0.0011, 0.0011]) b.wire(pts.map(([q, y, x]) => [q + o, y, x] as [number, number, number]), 0.0014, cord, { sides: 5, steps: 1 });
    }
    // Ozdoba pod oplotem.
    b.both((s) => void b.loft([{ f: -0.034, y: 0.001, x: s * 0.0104, w: 0.0026, h: 0.0044, r: 0.001 }, { f: -0.047, y: -0.0006, x: s * 0.0104, w: 0.0026, h: 0.0038, r: 0.001 }], BRASS, { cap: 0.0008, q: 3 }));
  });
  b.loft([{ f: -0.0045, y: 0, w: 0.0212, h: 0.0278, r: 0.0098 }, { f: -0.0105, y: 0, w: 0.021, h: 0.0274, r: 0.0098 }], DARK, { cap: 0.0008, q: 5 });
  b.loft([{ f: -0.111, y: 0, w: 0.0222, h: 0.0292, r: 0.01 }, { f: -0.1205, y: 0, w: 0.0212, h: 0.0274, r: 0.0098 }], DARK, { cap: 0.0026, q: 5 });
  return { ...p, ...still(), muzzle: [0.16, 0.015], grip: { f: -0.056, y: 0, tilt: 0, w: 0.0216, d: 0.0276 } };
}

/** Kris: obosieczna głownia falująca jak wąż, z rozszerzoną nasadą, i rzeźbiona, zakrzywiona rękojeść. */
export function kris(lod: boolean): Spec {
  const p = parts(lod), b = p.body;
  const st = steel(0x4b4c4e, 0x8f9296, 0.36);
  const n = 19;
  const rows = Array.from({ length: n }, (_, i): Row => {
    const u = i / (n - 1), f = 0.021 + u * 0.165;
    const wave = Math.sin(u * Math.PI * 5.4) * 0.0062 * (1 - u * 0.55), half = 0.0104 * (1 - u ** 2.6 * 0.72) + 0.0004;
    return { s: [f, wave + half], e: [f, wave - half], w: 0.46, g: 0.54, k: 1 };
  });
  blade(b, [
    { s: [0, 0.0142], e: [0, -0.0165], c: 'se', k: 0.2, w: 0.2, g: 0.56 },
    { s: [0.0058, 0.0148], e: [0.005, -0.0238], c: 'e', k: 0.4, w: 0.3 },
    { s: [0.0128, 0.0116], e: [0.0135, -0.0132], k: 0.9, w: 0.42 },
    ...rows,
    { s: [0.199, 0.0002], e: [0.199, 0.0002], t: 0.4, c: 'se' },
  ], { t: 0.0056, steel: st, edge: 0.0012, steps: 3 });
  // Kielich z koralikami między nasadą a drewnem.
  b.lathe([[-0.013, 0.0098], [-0.0105, 0.0128, 0.002], [-0.006, 0.0104, 0.002], [-0.002, 0.0138, 0.001], [0.0012, 0.0138, 0.001], [0.0012, 0]], BRASS, { sides: lodSides(b, 26) });
  b.hi(() => {
    for (let i = 0; i < 14; i++) b.at({ roll: (i / 14) * Math.PI * 2 }, () => b.box(-0.0004, 0.0138, 0, 0.0024, 0.0022, 0.0024, i % 2 ? { c: 0x8a1420, r: 0.16, m: 0, t: TEX.wood, w: 0, paint: 0 } : BRASS, { b: 0.0007, r: 0.0008 }));
  });
  const wood: Surf = tint(M.woodDark, 0x4a2410, 0.34);
  const spine: readonly (readonly [f: number, y: number, w: number, h: number])[] = [
    [-0.011, 0, 0.0186, 0.0212], [-0.022, 0.0008, 0.0196, 0.0236], [-0.038, 0.0014, 0.0212, 0.0268], [-0.056, 0.0008, 0.0216, 0.0278], [-0.074, -0.0016, 0.021, 0.0272], [-0.09, -0.0064, 0.0216, 0.029], [-0.1035, -0.0136, 0.0232, 0.0324], [-0.1135, -0.0216, 0.0212, 0.0286],
  ];
  b.loft(spine.map(([f, y, w, h]) => ({ f, y, w, h, r: Math.min(w, h) * 0.46 })), wood, { cap: 0.005, q: 6 });
  b.hi(() => {
    // Rzeźbione żłobki i obrączki.
    for (const [i, k] of [[1, 1], [4, 1], [5, 1.01]] as const) {
      const [f, y, w, h] = spine[i];
      for (const o of [-0.0016, 0.0016]) b.loft([{ f: f + o + 0.0008, y, w: w * k + 0.0012, h: h * k + 0.0012, r: w * 0.48 }, { f: f + o - 0.0008, y, w: w * k + 0.0012, h: h * k + 0.0012, r: w * 0.48 }], o < 0 ? BRASS : wood, { cap: 0.0006, q: 5 });
    }
    b.both((s) => {
      for (let i = 0; i < 5; i++) b.box(-0.0315 - i * 0.0078, 0.0014 - i * 0.0002, s * 0.0106, 0.0019, 0.0158, 0.0012, tint(wood, 0x1d0c05), { b: 0.0004, pitch: 0.5 });
    });
  });
  return { ...p, ...still(), muzzle: [0.19, 0], grip: { f: -0.054, y: 0.0002, tilt: 0, w: 0.0218, d: 0.0276 } };
}

/** Kindżał: szeroka, prosta głownia obosieczna ze zbroczem i rogowa rękojeść z wielkimi nitami. */
export function kindjal(lod: boolean): Spec {
  const p = parts(lod), b = p.body;
  const st = steel(0x67696d, 0xbcbfc2, 0.22);
  blade(b, [
    { s: [0, 0.0182], e: [0, -0.0182], c: 'se', k: 0.3, w: 0.1, g: 0.66, d: 0 },
    { s: [0.012, 0.0182], e: [0.012, -0.0182], k: 1, w: 0.34, d: 0 },
    { s: [0.022, 0.0182], e: [0.022, -0.0182], d: 1 },
    { s: [0.09, 0.0172], e: [0.09, -0.0172], d: 1 },
    { s: [0.13, 0.0158], e: [0.13, -0.0158], d: 1 },
    { s: [0.15, 0.0136], e: [0.15, -0.0136], w: 0.4, g: 0.6, d: 0 },
    { s: [0.174, 0.0078], e: [0.174, -0.0078], w: 0.46, g: 0.54 },
    { s: [0.192, 0.0026], e: [0.192, -0.0026], t: 0.7 },
    { s: [0.203, 0], e: [0.203, 0], t: 0.35, c: 'se' },
  ], { t: 0.0052, steel: st, edge: 0.0013, fuller: [0.38, 0.62], depth: 0.0014 });
  const silver: Surf = { ...FIT, c: 0xa7a9aa, r: 0.24 };
  b.prof([[-0.008, -0.0172, 0.002], [0.006, -0.0162, 0.002], [0.0075, 0, 0.002], [0.006, 0.0162, 0.002], [-0.008, 0.0172, 0.002]], 0.0176, silver, { b: 0.0022, seg: 3 });
  const horn: Surf = { c: 0x1d1713, r: 0.3, m: 0, t: TEX.wood, w: 0 };
  // Wąska w chwycie, rozszerzona na obu końcach.
  const spine: readonly (readonly [f: number, w: number, h: number])[] = [
    [-0.007, 0.0186, 0.0322], [-0.018, 0.0192, 0.0286], [-0.032, 0.0186, 0.0232], [-0.05, 0.018, 0.0218], [-0.068, 0.0184, 0.0232], [-0.082, 0.0196, 0.0276], [-0.094, 0.0202, 0.033], [-0.108, 0.0186, 0.0316], [-0.122, 0.0156, 0.0214],
  ];
  b.loft(spine.map(([f, w, h]) => ({ f, y: 0, w, h, r: w * 0.44 })), horn, { cap: 0.005, q: 6 });
  b.hi(() => {
    for (const [f, x] of [[-0.0195, 0.0096], [-0.0965, 0.01]] as const) b.both((s) => {
      // Kopulaste nity na ozdobnych rozetach.
      b.at({ f, yaw: Math.PI / 2 }, () => {
        b.lathe(s > 0 ? [[x - 0.001, 0.0088], [x + 0.0008, 0.0082], [x + 0.0008, 0]] : [[-x - 0.0008, 0], [-x - 0.0008, 0.0082], [-x + 0.001, 0.0088]], silver, { sides: 20, b: 0.0003 });
        b.lathe(s > 0 ? [[x, 0.0052], [x + 0.0022, 0.0044, -1], [x + 0.0036, 0.0024, -1], [x + 0.004, 0]] : [[-x - 0.004, 0], [-x - 0.0036, 0.0024, -1], [-x - 0.0022, 0.0044, -1], [-x, 0.0052]], silver, { sides: 16, b: 0 });
      });
      for (let i = 0; i < 10; i++) b.pin(f + Math.cos((i / 10) * Math.PI * 2) * 0.0068, Math.sin((i / 10) * Math.PI * 2) * 0.0068, s * x, s * (x + 0.0014), 0.0009, DARK, { sides: 6, b: 0 });
    });
    for (const f of [-0.036, -0.066]) {
      const h = 0.0236, w = 0.0192;
      b.loft([{ f: f + 0.0012, y: 0, w, h, r: 0.0082 }, { f: f - 0.0012, y: 0, w, h, r: 0.0082 }], silver, { cap: 0.0007, q: 5 });
    }
  });
  return { ...p, ...still(), muzzle: [0.19, 0], grip: { f: -0.051, y: 0, tilt: 0, w: 0.0184, d: 0.0226 } };
}

/** Navaja: długa składana głownia z klinowym grzbietem, zapadka na sprężynie i rękojeść zakończona rybim ogonem. */
export function navaja(lod: boolean): Spec {
  const p = parts(lod), b = p.body;
  const st = steel(0x66686c, 0xb7babd, 0.23);
  blade(p.slide, [
    { s: [-0.011, 0.0068], e: [-0.011, -0.0068], c: 'se', k: 0, g: 0.44 },
    { s: [0.004, 0.0088], e: [0.004, -0.0088], k: 0 },
    { s: [0.015, 0.0092], e: [0.0135, -0.0106], k: 1 },
    { s: [0.05, 0.0098], e: [0.05, -0.0132] },
    { s: [0.075, 0.0094], e: [0.078, -0.0144], c: 's', w: 0.02 },
    { s: [0.095, 0.0044], e: [0.1, -0.0126], w: 0.2 },
    { s: [0.112, 0.0014], e: [0.1155, -0.0062], w: 0.24, t: 0.85 },
    { s: [0.1245, 0.0012], e: [0.1245, 0.0012], t: 0.35, c: 'se' },
  ], { t: 0.0038, steel: st, edge: 0.0013 });
  // Zęby zapadki na pięcie ostrza.
  p.slide.hi(() => {
    for (let i = 0; i < 4; i++) p.slide.at({ f: PIVOTS.navaja[0], y: PIVOTS.navaja[1], pitch: 0.5 + i * 0.42 }, () => p.slide.box(0, 0.0098, 0, 0.0028, 0.0028, 0.0036, st.spine, { b: 0.0004 }));
  });
  const side: Pt[] = [[0.005, 0.0082], [-0.014, 0.0112], [-0.046, 0.0136], [-0.08, 0.0116], [-0.106, 0.0036], [-0.124, -0.0082], [-0.137, -0.0144, 1], [-0.1335, -0.0208], [-0.124, -0.0218, 1], [-0.112, -0.0176], [-0.092, -0.0116], [-0.066, -0.0092], [-0.038, -0.0112], [-0.014, -0.0118], [0.0035, -0.0092]];
  folder(b, side, 0.0023, [[-0.012, 0.0092], [-0.046, 0.0117, 0.05], [-0.08, 0.0098, 0.05], [-0.106, 0.0018, 0.03], [-0.128, -0.0132]]);
  const bone: Surf = { c: 0xc7b48e, r: 0.36, m: 0, t: TEX.wood, w: 0 };
  const mid: Pt[] = [[-0.0285, 0.0122, 1], [-0.046, 0.0136], [-0.08, 0.0116], [-0.0985, 0.0064, 1], [-0.1005, -0.014, 1], [-0.092, -0.0116], [-0.066, -0.0092], [-0.038, -0.0112], [-0.0285, -0.0117, 1]];
  scales(b, outline(mid, lod ? 1 : 4), 0.0035, 0.0046, bone, 0.003);
  const front: Pt[] = [[-0.0287, 0.0125, 1], [-0.014, 0.0114], [0.005, 0.0084], [0.0035, -0.0094], [-0.014, -0.012], [-0.0287, -0.012, 1]];
  const rear: Pt[] = [[-0.0983, 0.0068, 1], [-0.1003, -0.0143, 1], [-0.112, -0.0179], [-0.124, -0.022, 1], [-0.1337, -0.021], [-0.1373, -0.0144, 1], [-0.124, -0.008], [-0.106, 0.0039]];
  for (const o of [front, rear]) scales(b, outline(o, lod ? 1 : 4), 0.0035, 0.0049, BRASS, 0.0029);
  b.hi(() => {
    // Stalowa sprężyna zapadki na grzbiecie i mosiężne ćwieki w kości.
    b.strap([[-0.002, 0.0116], [-0.03, 0.0148, 0.04], [-0.062, 0.0146]], 0.0016, 0.0046, PIN, { b: 0.0004 });
    for (let i = 0; i < 5; i++) for (const o of [0, 1]) b.both((s) => void b.pin(-0.039 - i * 0.0128 - o * 0.0064, 0.0014 - i * 0.0006 + (o ? -0.0038 : 0.0034), s * 0.007, s * 0.0087, o ? 0.0009 : 0.0013, BRASS, { sides: 8, b: 0.0002 }));
    b.both((s) => {
      for (const f of [-0.0195, -0.0225, -0.0255]) b.box(f, 0.0003, s * 0.0084, 0.0009, 0.0206, 0.0006, DARK, { b: 0.0002 });
    });
  });
  axle(b, PIVOTS.navaja, 0.0085, 0.0038);
  return { ...p, ...still(), muzzle: [0.12, 0], grip: { f: -0.058, y: 0.001, tilt: 0, w: 0.0166, d: 0.0236 } };
}

/** Tasak: szeroka, prostokątna głownia z otworem do zawieszania i drewniane okładziny na trzech nitach. */
export function cleaver(lod: boolean): Spec {
  const p = parts(lod), b = p.body;
  const st = steel(0x55575b, 0x9fa2a6, 0.34);
  blade(b, [
    { s: [-0.002, 0.0122], e: [-0.002, -0.0122], c: 'se', k: 0, g: 0.62 },
    { s: [0.01, 0.0128], e: [0.0085, -0.0128], k: 0 },
    { s: [0.02, 0.0152], e: [0.0135, -0.0215], c: 'e', k: 0.6 },
    { s: [0.032, 0.0172], e: [0.022, -0.0318], c: 'e', k: 1, g: 0.72 },
    { s: [0.09, 0.0176], e: [0.09, -0.0336] },
    { s: [0.1455, 0.0168], e: [0.147, -0.0322], c: 'se' },
    { s: [0.1535, 0.0092], e: [0.1545, -0.0262], t: 0.85 },
    { s: [0.1568, -0.0086], e: [0.1568, -0.0086], t: 0.4, c: 'se' },
  ], { t: 0.0044, steel: st, edge: 0.0018 });
  dimple(b, 0.1375, 0.0072, 0.0023, 0.0046, st.spine);
  // Wybity znak kowala.
  b.hi(() => b.both((s) => {
    for (const [f, y] of [[0.05, 0.004], [0.056, 0.004], [0.053, 0.0005]] as const) b.box(f, y, s * 0.00222, 0.0036, 0.0022, 0.0004, st.groove, { b: 0.0001, r: 0.0006 });
  }));
  const core: Pt[] = [[0.001, 0.0124, 1], [-0.03, 0.0126], [-0.062, 0.0138], [-0.094, 0.0126], [-0.1165, 0.0142], [-0.1245, 0.0046], [-0.1225, -0.0126], [-0.112, -0.0186], [-0.098, -0.0134], [-0.074, -0.0128], [-0.05, -0.0144], [-0.026, -0.0126], [0.001, -0.0124, 1]];
  b.prof(outline(core, lod ? 1 : 4), 0.0042, FIT, { b: 0.0004 });
  const wood: Surf = tint(M.wood, 0x6b3d1c, 0.5);
  const grip: Pt[] = core.map(([f, y, c]) => [Math.min(-0.0065, f * 0.985), y * 0.95, c ?? 0] as const);
  scales(b, outline(grip, lod ? 1 : 4), 0.002, 0.0076, wood, 0.0042);
  for (const [f, y] of [[-0.019, 0], [-0.056, 0], [-0.098, 0.0002]] as const) rivet(b, f, y, 0.0099, 0.0034, BRASS);
  return { ...p, ...still(), muzzle: [0.15, -0.008], grip: { f: -0.056, y: 0, tilt: 0, w: 0.0194, d: 0.0268 } };
}

export const KNIFE_FACTORY = { knife, karambit, butterfly, m9, bayonet, flip, gut, huntsman, falchion, bowie, talon, stiletto, kukri, tanto, kris, kindjal, navaja, cleaver };
