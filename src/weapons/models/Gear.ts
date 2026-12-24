/** Granaty i ładunek C4. */
import { SphereGeometry } from 'three';
import type { Kit, P } from './Kit';
import { TEX, type Surf } from './Materials';
import { M, tint } from './Parts';
import { parts, type Spec } from './Spec';

const base = { travel: 0, reload: 'side', magGrab: [0, 0], magTilt: 0, trigger: [0, 0], handle: [0, 0, 0] } as const;
export const none = (): Pick<Spec, 'travel' | 'reload' | 'magGrab' | 'magTilt' | 'trigger' | 'handle'> => ({ ...base, magGrab: [0, 0], trigger: [0, 0], handle: [0, 0, 0] });

/** Zapalnik M201: korpus, łyżka i zawleczka z kółkiem. */
export function fuze(b: Kit, pin: Kit, y: number, r: number, h: number, spoon: Surf = M.steel): void {
  b.post(0, 0, y - 0.004, y + 0.006, 0.0125, M.steel, { sides: 20 });
  b.box(0, y + 0.0135, 0, 0.0215, 0.018, 0.0155, M.alu, { b: 0.0018, r: 0.004 });
  b.box(-0.001, y + 0.0235, 0, 0.029, 0.0034, 0.0135, spoon, { b: 0.0008 });
  b.strap([[-0.014, y + 0.0235], [-0.0195, y + 0.0215, 0.006], [-r - 0.0045, y - 0.004, 0.014], [-r - 0.0035, y - h * 0.55, 0.03], [-r - 0.0055, y - h * 0.72]], 0.0016, 0.0135, spoon, { b: 0.0005 });
  pin.pin(0.002, y + 0.0145, -0.0115, 0.0125, 0.0013, M.bright, { sides: 8 });
  pin.hi(() => {
    const ring: [number, number, number][] = [];
    for (let i = 0; i <= 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      ring.push([0.002 + Math.sin(a) * 0.0115, y + 0.0035 + Math.cos(a) * 0.0115, 0.0135 + Math.sin(a) * 0.002]);
    }
    pin.wire(ring, 0.001, M.bright, { sides: 6, steps: 2 });
  });
}

export const vertical = (k: Kit, fn: () => void): void => void k.at({ pitch: Math.PI / 2 }, fn);

export function he(lod: boolean): Spec {
  const p = parts(lod);
  const b = p.body;
  const g = tint(M.olive, 0x3f4530, 0.5);
  const pts: P[] = [[-0.0365, 0], [-0.0365, 0.014]];
  for (let i = 1; i <= 11; i++) {
    const a = -Math.PI / 2 + 0.42 + (i / 11) * (Math.PI - 0.84);
    pts.push([Math.sin(a) * 0.0385, Math.pow(Math.cos(a), 0.82) * 0.0325, -1]);
  }
  pts.push([0.038, 0.0125, -1], [0.0385, 0]);
  vertical(b, () => {
    b.lathe(pts, g, { sides: lod ? 8 : 30 });
    b.tube(-0.0035, 0.0035, 0, 0.0328, tint(M.brass, 0xa88a2c, 0.6), { sides: 30 });
    b.hi(() => {
      for (const f of [-0.0205, 0.0205]) b.tube(f - 0.0007, f + 0.0007, 0, 0.0282, M.oliveDark, { sides: 30, b: 0 });
      b.tube(-0.0405, -0.037, 0, 0.0135, g, { sides: 20 });
    });
  });
  fuze(b, p.extra, 0.0395, 0.03, 0.07, tint(M.steel, 0x5d6147, 0.5));
  return { ...p, ...none(), muzzle: [0, 0], eject: [0, 0, 0], grip: { f: 0, y: 0, tilt: 0, w: 0.064, d: 0.064 }, hold: null };
}

export function flash(lod: boolean): Spec {
  const p = parts(lod);
  const b = p.body;
  const st = tint(M.alu, 0x5c5f63, 0.42);
  // Perforowany korpus: jasny ładunek widoczny w otworach.
  vertical(b, () => {
    b.tube(-0.047, 0.047, 0, 0.0185, tint(M.black, 0x3f4245, 0.7), { sides: 18 });
    for (const [a, c] of [[-0.052, -0.038], [0.038, 0.052]] as const) b.lathe([[a, 0], [a, 0.0225], [c, 0.0225], [c, 0]], st, { flat: true, sides: 6, b: 0.0012 });
    b.tube(-0.004, 0.004, 0, 0.0215, st, { sides: 24 });
    b.tube(-0.0375, -0.0335, 0, 0.0222, tint(M.poly, 0x2c5b86, 0.5), { sides: 24 });
    b.tube(0.0335, 0.0375, 0, 0.0222, tint(M.poly, 0x2c5b86, 0.5), { sides: 24 });
  });
  // Podłużne żebra między otworami.
  for (let i = 0; i < 6; i++) {
    const a = ((i + 0.5) / 6) * Math.PI * 2;
    b.at({ f: Math.cos(a) * 0.0195, x: Math.sin(a) * 0.0195, yaw: a }, () => b.box(0, 0, 0, 0.0045, 0.078, 0.0092, st, { b: 0.0009 }));
  }
  fuze(b, p.extra, 0.054, 0.0225, 0.085);
  return { ...p, ...none(), muzzle: [0, 0], eject: [0, 0, 0], grip: { f: 0, y: 0, tilt: 0, w: 0.045, d: 0.045 }, hold: null };
}

export function smoke(lod: boolean): Spec {
  const p = parts(lod);
  const b = p.body;
  const g = tint(M.olive, 0x4c5245, 0.58);
  vertical(b, () => {
    b.lathe([[-0.056, 0], [-0.056, 0.0235], [-0.0545, 0.0262, 0.001], [-0.051, 0.0262], [-0.05, 0.0252], [0.05, 0.0252], [0.051, 0.0262], [0.0545, 0.0262, 0.001], [0.056, 0.0235], [0.057, 0.012], [0.057, 0]], g, { sides: lod ? 10 : 30 });
    b.tube(0.0175, 0.0285, 0, 0.0256, tint(M.white, 0xc9c6ba, 0.6), { sides: 30, b: 0 });
    b.tube(0.0105, 0.0135, 0, 0.0256, tint(M.white, 0xc9c6ba, 0.6), { sides: 30, b: 0 });
    b.hi(() => {
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + 0.6;
        b.pin(0, 0, 0, 0, 0.001, M.void);
        b.tube(0.0565, 0.0574, Math.cos(a) * 0.0185, 0.0026, M.void, { x: Math.sin(a) * 0.0185, sides: 10, b: 0 });
      }
    });
  });
  fuze(b, p.extra, 0.0595, 0.0262, 0.095);
  return { ...p, ...none(), muzzle: [0, 0], eject: [0, 0, 0], grip: { f: 0, y: 0, tilt: 0, w: 0.0515, d: 0.0515 }, hold: null };
}

export function molotov(lod: boolean): Spec {
  const p = parts(lod);
  const b = p.body;
  const rag: Surf = { c: 0x7c7261, r: 0.97, m: 0, t: TEX.cloth, w: 0 };
  const dirty: Surf = { ...rag, c: 0x5a5142 };
  // Butelka: szkło osobno, w środku bursztynowa ciecz.
  const bottle: P[] = [[-0.088, 0], [-0.088, 0.0275, 0.005], [-0.082, 0.0305, 0.006], [0.018, 0.0305, 0.02], [0.056, 0.0128, 0.024], [0.092, 0.0118], [0.093, 0.0142, 0.001], [0.1, 0.0142, 0.001], [0.101, 0.0115]];
  if (lod) vertical(b, () => b.lathe(bottle, { c: 0x3d2a12, r: 0.2, m: 0, t: TEX.rubber, w: 0 }));
  else {
    vertical(p.glass, () => p.glass.lathe(bottle, { c: 0x5c6a3a, r: 0.05, m: 0, t: TEX.rubber, w: 0 }, { sides: 30 }));
    vertical(b, () => {
      b.lathe([[-0.084, 0], [-0.084, 0.0262, 0.005], [-0.078, 0.0282, 0.005], [0.0, 0.0282], [0.002, 0]], { c: 0x6e3f0e, r: 0.18, m: 0, t: TEX.rubber, w: 0 }, { sides: 26 });
      b.tube(-0.05, 0.004, 0, 0.0309, { c: 0x8f8468, r: 0.85, m: 0, t: TEX.rubber, w: 0 }, { sides: 30, b: 0 });
      b.tube(-0.042, -0.004, 0, 0.0311, { c: 0x6b2a1c, r: 0.85, m: 0, t: TEX.rubber, w: 0 }, { sides: 30, b: 0 });
    });
  }
  // Szmata: skręcony knot wetknięty w szyjkę, zawinięty i spływający nierównymi płatami po boku butelki.
  b.loft([{ f: 0.001, y: 0.084, w: 0.019, h: 0.019, r: 0.009 }, { f: 0.002, y: 0.099, w: 0.0225, h: 0.021, r: 0.009 }, { f: -0.001, y: 0.108, w: 0.026, h: 0.0225, r: 0.0085 }, { f: 0.002, y: 0.118, w: 0.021, h: 0.0165, r: 0.007 }, { f: 0.0055, y: 0.129, w: 0.0125, h: 0.01, r: 0.0045 }, { f: 0.0045, y: 0.137, w: 0.0065, h: 0.0055, r: 0.0025 }], rag, { cap: 0.003, q: 4 });
  b.loft([{ f: -0.006, y: 0.108, w: 0.02, h: 0.011, r: 0.005 }, { f: -0.0165, y: 0.103, w: 0.021, h: 0.0062, r: 0.0028 }, { f: -0.0205, y: 0.09, w: 0.024, h: 0.0038, r: 0.0018 }, { f: -0.0195, y: 0.073, w: 0.0215, h: 0.0032, r: 0.0015 }, { f: -0.0245, y: 0.058, w: 0.026, h: 0.0028, r: 0.0013 }, { f: -0.0325, y: 0.041, w: 0.0165, h: 0.0022, r: 0.001 }], dirty, { cap: 0.001, q: 3 });
  b.hi(() => {
    b.loft([{ f: 0.006, y: 0.106, w: 0.017, h: 0.009, r: 0.004 }, { f: 0.0165, y: 0.1, w: 0.0185, h: 0.005, r: 0.0022 }, { f: 0.0195, y: 0.084, w: 0.0225, h: 0.0034, r: 0.0016 }, { f: 0.0185, y: 0.07, w: 0.014, h: 0.0026, r: 0.0012 }], rag, { cap: 0.001, q: 3 });
    vertical(b, () => {
      for (let i = 0; i < 4; i++) b.tube(0.077 + i * 0.0026, 0.0794 + i * 0.0026, 0, 0.0142, { c: 0x5f5136, r: 0.95, m: 0, t: TEX.cloth, w: 0 }, { sides: 18 });
    });
  });
  return { ...p, ...none(), muzzle: [0, 0.12], eject: [0, 0, 0], grip: { f: 0, y: -0.02, tilt: 0, w: 0.062, d: 0.062 }, hold: null };
}

/** Zestaw do rozbrajania: rozłożony pokrowiec ze szczypcami i śrubokrętem. Leży na boku jak broń, więc jego płaszczyzną jest f–y. */
export function kit(lod: boolean): Spec {
  const p = parts(lod);
  const b = p.body;
  const cloth: Surf = { c: 0x2f4a5c, r: 0.92, m: 0, t: TEX.cloth, w: 0 };
  const grip: Surf = { c: 0xb5311f, r: 0.6, m: 0, t: TEX.rubber, w: 0 };
  b.box(0, 0, 0, 0.27, 0.17, 0.016, cloth, { b: 0.005, r: 0.012 });
  b.box(-0.03, -0.045, 0.012, 0.17, 0.05, 0.02, tint(M.poly, 0x24394a), { b: 0.004, r: 0.008 });
  // Szczypce: dwie rękojeści, zawias i szczęki.
  for (const s of [-1, 1]) {
    b.box(-0.045, 0.03 + s * 0.019, 0.02, 0.115, 0.014, 0.014, grip, { b: 0.004, r: 0.005, pitch: s * 0.13 });
    b.box(0.066, 0.03 + s * 0.007, 0.02, 0.05, 0.012, 0.011, M.bright, { b: 0.002, pitch: s * -0.12 });
  }
  b.box(0.025, 0.03, 0.02, 0.026, 0.026, 0.015, M.steel, { b: 0.004, r: 0.01 });
  b.box(-0.055, -0.045, 0.026, 0.075, 0.016, 0.016, tint(M.poly, 0xc99a1e), { b: 0.004, r: 0.006 });
  b.box(0.03, -0.045, 0.026, 0.1, 0.005, 0.005, M.bright, { b: 0.001 });
  return { ...p, ...none(), muzzle: [0, 0], eject: [0, 0, 0], grip: { f: 0, y: 0, tilt: 0, w: 0.1, d: 0.1 }, hold: null };
}

export function c4(lod: boolean): Spec {
  const p = parts(lod);
  const b = p.body;
  const block: Surf = { c: 0x85795f, r: 0.72, m: 0, t: TEX.rubber, w: 0 };
  const tape: Surf = { c: 0x1b1b1c, r: 0.5, m: 0, t: TEX.cloth, w: 0 };
  // Dwie warstwy kostek plastiku owiniętych taśmą.
  for (const x of [-0.052, 0, 0.052]) b.box(0, 0, x, 0.176, 0.044, 0.05, block, { b: 0.0055, r: 0.004 });
  for (const f of [-0.058, 0.058]) {
    b.box(f, 0, 0, 0.021, 0.0462, 0.1575, tape, { b: 0.004, r: 0.001 });
    b.hi(() => b.box(f + 0.007, 0, 0, 0.012, 0.0474, 0.1588, tape, { b: 0.004, yaw: 0.05 }));
  }
  // Sterownik z klawiaturą i wyświetlaczem.
  b.box(0.0, 0.0315, -0.016, 0.106, 0.021, 0.094, tint(M.poly, 0x2a2c2e), { b: 0.0035, r: 0.004 });
  b.box(0.032, 0.0425, -0.016, 0.027, 0.0022, 0.076, M.black, { b: 0.0008 });
  b.box(0.032, 0.0434, -0.016, 0.0195, 0.0014, 0.068, { c: 0x3a0f0a, r: 0.15, m: 0, t: TEX.rubber, w: 0 }, { b: 0 });
  b.hi(() => {
    // Cyfry siedmiosegmentowe „00:45".
    const on: Surf = { c: 0xff4a24, r: 0.4, m: 0, t: TEX.rubber, w: 0 };
    const seg = (x: number, bits: number): void => {
      const S: [number, number, number, number][] = [[0.0056, 0, 0.0014, 0.0062], [0.0028, 0.0036, 0.0046, 0.0013], [-0.0028, 0.0036, 0.0046, 0.0013], [-0.0056, 0, 0.0014, 0.0062], [-0.0028, -0.0036, 0.0046, 0.0013], [0.0028, -0.0036, 0.0046, 0.0013], [0, 0, 0.0014, 0.0062]];
      S.forEach(([f, dx, l, w], i) => (bits >> i) & 1 && b.box(0.032 + f, 0.0442, x + dx, l, 0.0006, w, on, { b: 0 }));
    };
    seg(-0.042, 0b0111111);
    seg(-0.0275, 0b0111111);
    seg(-0.0065, 0b1100110);
    seg(0.008, 0b1101101);
    for (const f of [-0.0025, 0.0025]) b.box(0.032 + f, 0.0442, -0.0168, 0.0016, 0.0006, 0.0016, on, { b: 0 });
    for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) b.box(0.0085 - r * 0.0135, 0.0435, -0.043 + c * 0.0165, 0.0098, 0.005, 0.0125, tint(M.poly, 0x5d6062), { b: 0.0014 });
    b.box(-0.012, 0.0435, 0.0165, 0.03, 0.004, 0.0095, tint(M.poly, 0x7c2417), { b: 0.0012 });
    // Przewody do zapalników w kostkach.
    const wire = (c: number, o: number): void => void b.wire([[0.046, 0.034, 0.012 + o], [0.068, 0.043 + o * 0.5, 0.02 + o], [0.074, 0.036, 0.042 + o * 0.6], [0.055 - o, 0.034, 0.057], [0.034 - o * 1.4, 0.021, 0.057]], 0.0021, { c, r: 0.45, m: 0, t: TEX.rubber, w: 0 }, { sides: 8, steps: 5 });
    wire(0x9c2119, 0);
    wire(0x1f4a86, 0.007);
    wire(0xb08a1e, 0.014);
    for (let i = 0; i < 3; i++) b.post(0.034 - i * 0.0098, 0.057, 0.018, 0.0265, 0.0036, M.alu, { sides: 12 });
  });
  b.raw(new SphereGeometry(0.0042, lod ? 6 : 14, lod ? 4 : 10).translate(0.0245, 0.0435, 0.034), { c: 0xff3018, r: 0.3, m: 0, t: TEX.rubber, w: 0 });
  return { ...p, ...none(), muzzle: [0, 0], eject: [0, 0, 0], grip: { f: -0.02, y: 0, tilt: 0, w: 0.156, d: 0.045 }, hold: { type: 'cup', f: -0.02, y: 0, w: 0.156, h: 0.045 } };
}
