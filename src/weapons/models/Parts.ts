/** Wspólne powierzchnie i podzespoły broni: chwyty, kabłąki, spusty, lunety, kolby. */
import type { Kit, P, Section } from './Kit';
import { TEX, type Surf } from './Materials';

const s = (c: number, r: number, m: number, t: Surf['t'], w: number): Surf => ({ c, r, m, t, w });

export const M = {
  /** Oksydowana stal komory i lufy. */
  blued: s(0x26282d, 0.36, 0.9, TEX.steel, 0.62),
  /** Fosforanowana, matowa stal. */
  park: { ...s(0x2f3031, 0.58, 0.8, TEX.steel, 0.62), paint: 0 },
  /** Ta sama stal na korpusie: w odróżnieniu od dźwigni i osprzętu przyjmuje malowanie. */
  frame: s(0x2f3031, 0.58, 0.8, TEX.steel, 0.62),
  steel: s(0x77787a, 0.34, 1, TEX.steel, 0.5),
  bright: s(0xa9a8a4, 0.24, 1, TEX.steel, 0.2),
  stainless: s(0x86878a, 0.27, 1, TEX.steel, 0.15),
  /** Anodowane aluminium. */
  anod: s(0x2b2c2f, 0.5, 0.55, TEX.steel, 0.55),
  anodGrey: s(0x4b4d50, 0.48, 0.6, TEX.steel, 0.55),
  alu: s(0x6d6f70, 0.5, 0.85, TEX.steel, 0.5),
  black: s(0x17181a, 0.55, 0.3, TEX.steel, 0.5),
  poly: s(0x1e1f21, 0.62, 0, TEX.poly, 0.35),
  polyGrey: s(0x34363a, 0.64, 0, TEX.poly, 0.35),
  polyTan: s(0x7a6a4e, 0.68, 0, TEX.poly, 0.3),
  olive: s(0x454b33, 0.62, 0, TEX.poly, 0.45),
  oliveDark: s(0x333829, 0.66, 0, TEX.poly, 0.4),
  rubber: s(0x141414, 0.88, 0, TEX.rubber, 0.1),
  wood: s(0x522d0e, 0.7, 0, TEX.wood, 0.3),
  woodDark: s(0x43230b, 0.68, 0, TEX.wood, 0.3),
  brass: s(0x9c7a3a, 0.32, 1, TEX.steel, 0.2),
  void: s(0x060606, 0.95, 0, TEX.rubber, 0),
  white: s(0xe6e4da, 0.5, 0, TEX.rubber, 0),
  dot: s(0x7ed06a, 0.4, 0, TEX.rubber, 0),
  red: s(0x9c2a1c, 0.5, 0, TEX.rubber, 0),
} satisfies Record<string, Surf>;

export const tint = (a: Surf, c: number, r = a.r): Surf => ({ ...a, c, r });
/** Ta sama powierzchnia, ale zawsze fabryczna: przyrządy celownicze, spusty i dźwignie nie biorą malowania. */
export const bare = (a: Surf): Surf => ({ ...a, paint: 0 });

/** Przesuwa ścieżkę przekrojów prostopadle do jej kierunku (żebra magazynków). */
export function offsetPath(sec: readonly Section[], off: number, change: Partial<Section>): Section[] {
  return sec.map((c, i) => {
    const a = sec[Math.max(0, i - 1)], b = sec[Math.min(sec.length - 1, i + 1)];
    const l = Math.hypot(b.f - a.f, b.y - a.y) || 1;
    return { ...c, f: c.f - ((b.y - a.y) / l) * off, y: c.y + ((b.f - a.f) / l) * off, ...change };
  });
}

/** Spust: wklęsły język o czubku w (f, y). */
export function trigger(k: Kit, f: number, y: number, surf: Surf = M.steel, len = 0.022): void {
  k.strap([[f - 0.004, y + len], [f - 0.0065, y + len * 0.45, 0.012], [f + 0.0005, y]], 0.0042, 0.0062, bare(surf), { b: 0.0012 });
}

export function guard(k: Kit, path: readonly P[], surf: Surf, t = 0.0026, w = 0.0125): void {
  k.strap(path, t, w, surf);
}

/** Chwyt pistoletowy karabinu: od górnego środka (f0, y0) do dolnego (f1, y1). */
export function rifleGrip(k: Kit, f0: number, y0: number, f1: number, y1: number, surf: Surf, o: { w?: number; d0?: number; d1?: number; r?: number; ribs?: Surf } = {}): void {
  const w = o.w ?? 0.03, d0 = o.d0 ?? 0.05, d1 = o.d1 ?? 0.044, r = o.r ?? 0.0125;
  const at = (t: number): [number, number] => [f0 + (f1 - f0) * t, y0 + (y1 - y0) * t];
  const sec: Section[] = [
    { f: at(0)[0], y: at(0)[1], w: w * 0.86, h: d0 * 1.06, r },
    { f: at(0.2)[0], y: at(0.2)[1], w: w * 0.95, h: d0 * 0.92, r },
    { f: at(0.45)[0], y: at(0.45)[1], w, h: d0 * 0.9, r },
    { f: at(0.75)[0], y: at(0.75)[1], w: w * 1.02, h: (d0 + d1) * 0.48, r },
    { f: at(1)[0], y: at(1)[1], w: w * 1.03, h: d1 * 1.06, r },
  ];
  k.loft(sec, surf, { cap: 0.003, cap0: 0, q: 5 });
  if (o.ribs)
    k.hi(() => {
      for (let i = 0; i < 6; i++) {
        const [f, y] = at(0.3 + i * 0.085);
        const pitch = Math.atan2(f1 - f0, y0 - y1);
        k.box(f, y, 0, d0 * 0.52, 0.0028, w * 1.045, o.ribs!, { pitch: -pitch, b: 0.0008 });
      }
    });
}

/** Zaczep pasa jako pętla z drutu. */
export function slingLoop(k: Kit, f: number, y: number, x: number, h: number, l: number, surf: Surf): void {
  k.hi(() => k.wire([[f - l / 2, y, x], [f - l / 2, y - h * 0.8, x], [f - l * 0.3, y - h, x], [f + l * 0.3, y - h, x], [f + l / 2, y - h * 0.8, x], [f + l / 2, y, x]], 0.0013, surf, { sides: 6, steps: 3 }));
}

/** Rząd nacięć (zamki pistoletów, karby). */
export function serrations(k: Kit, f0: number, n: number, step: number, y0: number, y1: number, w: number, surf: Surf, lean = 0, depth = 0.0009): void {
  k.hi(() => {
    for (let i = 0; i < n; i++) {
      const f = f0 + i * step;
      k.box(f, (y0 + y1) / 2, 0, step * 0.42, y1 - y0, w + depth, surf, { pitch: lean, b: 0.0003 });
    }
  });
}

export interface ScopeOpts {
  f0: number;
  f1: number;
  y: number;
  /** Promienie: tubus, obiektyw, okular. */
  r: number;
  ro: number;
  re: number;
  turret: number;
  surf: Surf;
}
/** Luneta z pokrętłami; soczewki trafiają do osobnej bryły ze szkłem. */
export function scope(k: Kit, glass: Kit, o: ScopeOpts): void {
  const { f0, f1, y, r, ro, re, turret, surf } = o;
  const L = f1 - f0;
  k.lathe([
    [f0, re * 0.82], [f0, re], [f0 + L * 0.13, re], [f0 + L * 0.2, r * 1.04, 0.01], [f0 + L * 0.66, r, 0.03], [f0 + L * 0.8, ro, 0.03], [f1, ro], [f1, ro * 0.88], [f1 - 0.012, ro * 0.86], [f1 - 0.012, 0],
  ], surf, { y, sides: k.lod ? 8 : 28 });
  k.lathe([[f0 + 0.007, 0], [f0 + 0.007, re * 0.82], [f0, re * 0.82]], M.void, { y, b: 0 });
  k.hi(() => {
    for (let i = 0; i < 9; i++) k.tube(f0 + 0.006 + i * 0.0032, f0 + 0.0078 + i * 0.0032, y, re + 0.0007, surf, { sides: 28, b: 0 });
    k.tube(f1 - 0.006, f1 - 0.002, y, ro + 0.0009, surf, { sides: 28 });
  });
  k.box(turret, y, 0, 0.034, r * 2.15, r * 2.15, surf, { r: 0.006, b: 0.003 });
  for (const [roll, len] of [[0, 0.017], [Math.PI / 2, 0.015]] as const)
    k.at({ y, roll }, () => {
      k.post(turret, 0, r * 0.9, r + len, r * 0.8, surf, { sides: 20 });
      k.hi(() => {
        for (let i = 0; i < 16; i++) {
          const a = (i / 16) * Math.PI * 2;
          k.at({ f: turret + Math.cos(a) * r * 0.81, x: Math.sin(a) * r * 0.81, y: r + len * 0.68, yaw: a }, () => k.box(0, 0, 0, 0.0011, len * 0.42, 0.0016, surf, { b: 0 }));
        }
      });
    });
  if (!k.lod) {
    glass.lathe([[f1 - 0.0125, ro * 0.86], [f1 - 0.0085, ro * 0.5, -1], [f1 - 0.007, 0]], { c: 0x2c5a78, r: 0.05, m: 0.2, t: TEX.rubber, w: 0 }, { y, b: 0, sides: 24 });
    glass.lathe([[f0 + 0.004, 0], [f0 + 0.0052, re * 0.5, -1], [f0 + 0.0068, re * 0.82]], { c: 0x35506a, r: 0.05, m: 0.2, t: TEX.rubber, w: 0 }, { y, b: 0, sides: 24 });
  }
}

/** Obejma lunety na szynie. */
export function scopeRing(k: Kit, f: number, y: number, r: number, base: number, surf: Surf): void {
  k.tube(f - 0.0085, f + 0.0085, y, r + 0.0035, surf, { sides: 20 });
  k.box(f, (y - r + base) / 2, 0, 0.018, y - r - base + 0.004, 0.02, surf, { b: 0.0012 });
  k.box(f, y, 0, 0.012, 0.005, (r + 0.0065) * 2, surf, { b: 0.0008 });
  k.both((sd) => void k.screw(f, y - 0.0005, sd * (r + 0.0066), 0.0022, M.steel, true));
}

/** Teleskopowa kolba karabinka na rurze bufora. */
export function carbineStock(k: Kit, f1: number, y: number, len: number, surf: Surf, tube: Surf): void {
  const e = f1 - len;
  k.tube(e + 0.03, f1, y, 0.0145, tube, { sides: 18 });
  k.hi(() => {
    for (let i = 0; i < 5; i++) k.box(f1 - 0.018 - i * 0.016, y - 0.0146, 0, 0.006, 0.0014, 0.007, M.void, { b: 0 });
  });
  k.lathe([[e + 0.006, 0], [e + 0.006, 0.0205], [f1 - 0.072, 0.0205], [f1 - 0.066, 0.017], [f1 - 0.066, 0]], surf, { y, sides: 20 });
  k.prof([
    [e, y + 0.022, 0.004], [e, y - 0.108, 0.01], [e + 0.026, y - 0.112, 0.008], [e + 0.05, y - 0.075, 0.03], [f1 - 0.088, y - 0.036, 0.02], [f1 - 0.07, y - 0.03, 0.006], [f1 - 0.066, y - 0.004, 0.006], [f1 - 0.085, y + 0.022, 0.008],
  ], 0.034, surf, { b: 0.005, seg: 3, holes: [[[e + 0.03, y - 0.034, 0.006], [e + 0.062, y - 0.034, 0.006], [e + 0.05, y - 0.052, 0.006], [e + 0.032, y - 0.066, 0.005]]] });
  k.box(e - 0.003, y - 0.044, 0, 0.01, 0.13, 0.036, M.rubber, { b: 0.003, r: 0.003 });
  k.box(f1 - 0.082, y - 0.034, 0, 0.034, 0.008, 0.012, surf, { b: 0.0015, pitch: 0.12 });
}

/** Składana muszka/szczerbinka na szynie. */
export function flipSight(k: Kit, f: number, y: number, h: number, s: Surf, rear: boolean): void {
  const surf = bare(s);
  k.box(f, y + 0.0035, 0, 0.026, 0.008, 0.023, surf, { b: 0.001 });
  k.both((sd) => {
    k.prof([[f - 0.009, y + 0.005], [f + 0.009, y + 0.005], [f + 0.005, y + h, 0.004], [f - 0.006, y + h, 0.004]], 0.0032, surf, { x: sd * 0.0085 });
  });
  if (rear) k.at({ f: f - 0.001, y: y + h * 0.72 }, () => k.lathe([[-0.0014, 0.0025], [-0.0014, 0.0058], [0.0014, 0.0058], [0.0014, 0.0025], [-0.0014, 0.0025]], surf, { sides: 16, b: 0.0003 }));
  else k.post(f, 0, y + 0.004, y + h * 0.86, 0.0011, M.steel, { sides: 8 });
  k.both((sd) => void k.screw(f, y + 0.009, sd * 0.0103, 0.0024, M.steel));
}
