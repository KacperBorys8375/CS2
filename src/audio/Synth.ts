/** Synteza wszystkich dźwięków próbka po próbce. Wynik trafia do AudioBufferów — żadnych plików audio. */
import { Rng } from '../engine/math';
import { GUNS, type GunId } from '../weapons/WeaponDefs';

export const SR = 44100;
const TAU = Math.PI * 2;
const rng = new Rng(20260);
const noise = (): number => rng.next() * 2 - 1;

/** Filtr zmiennostanowy (TPT) z modulowaną częstotliwością. */
class Svf {
  private a = 0;
  private b = 0;
  private g = 0;
  private q = 0;
  private h = 0;
  lp = 0;
  bp = 0;
  hp = 0;
  /** Strojenie jest drogie (tangens), więc pętle robią je co kilka próbek. */
  tune(f: number, r: number): void {
    const g = Math.tan((Math.PI * Math.min(f, SR * 0.45)) / SR);
    this.g = g;
    this.q = 2 * r + g;
    this.h = 1 / (1 + 2 * r * g + g * g);
  }
  step(x: number): void {
    const g = this.g;
    this.hp = (x - this.q * this.a - this.b) * this.h;
    this.bp = g * this.hp + this.a;
    this.a = g * this.hp + this.bp;
    this.lp = g * this.bp + this.b;
    this.b = g * this.bp + this.lp;
  }
}

const buf = (sec: number): Float32Array => new Float32Array(Math.ceil(sec * SR));

function normalize(d: Float32Array, peak: number): Float32Array {
  let m = 1e-6;
  for (const x of d) m = Math.max(m, Math.abs(x));
  const k = peak / m;
  // Krótkie wygaszenie końca usuwa trzask.
  const f = Math.min(400, d.length);
  for (let i = 0; i < d.length; i++) d[i] *= k * Math.min(1, (d.length - i) / f);
  return d;
}

/** Szum pasmowy z obwiednią wykładniczą i zjazdem częstotliwości. */
function burst(d: Float32Array, at: number, len: number, f0: number, f1: number, res: number, decay: number, gain: number, mode: 'lp' | 'bp' | 'hp' = 'bp', attack = 0.0006): void {
  const s = new Svf();
  const o = Math.floor(at * SR);
  const n = Math.min(d.length - o, Math.floor(len * SR));
  const fall = Math.exp(-1 / (SR * decay));
  const slide = Math.exp(-8 / (SR * decay * 0.6));
  const rise = 1 / (attack * SR);
  let e = gain;
  let f = f0 - f1;
  for (let i = 0; i < n; i++) {
    if ((i & 7) === 0) {
      s.tune(f1 + f, res);
      f *= slide;
      if (e < gain * 1e-4) break;
    }
    s.step(noise());
    d[o + i] += s[mode] * e * (i * rise < 1 ? i * rise : 1);
    e *= fall;
  }
}

/** Sinus ze zjazdem — „kopnięcie" basu. */
function thump(d: Float32Array, at: number, f0: number, f1: number, sweep: number, decay: number, gain: number): void {
  const o = Math.floor(at * SR);
  const fall = Math.exp(-1 / (SR * decay));
  const slide = Math.exp(-1 / (SR * sweep));
  let ph = 0;
  let e = 1;
  let f = f0 - f1;
  for (let i = 0; o + i < d.length && e > 0.0005; i++) {
    ph += (TAU * (f1 + f)) / SR;
    d[o + i] += Math.sin(ph) * e * Math.min(1, i / (0.0015 * SR)) * gain;
    e *= fall;
    f *= slide;
  }
}

/** Suma tłumionych rezonansów — metal, drewno, dzwonki. */
function modes(d: Float32Array, at: number, list: [freq: number, decay: number, gain: number][], gain = 1): void {
  const o = Math.floor(at * SR);
  for (const [f, dec, g] of list) {
    const ph = rng.range(0, 1);
    // Tłumiony sinus liczony rekurencją — bez sinusa i wykładnika w każdej próbce.
    const w = (TAU * f) / SR;
    const k = Math.exp(-1 / (SR * dec));
    const c1 = 2 * k * Math.cos(w);
    const c2 = k * k;
    let y0 = Math.sin(ph);
    let y1 = k * Math.sin(ph + w);
    const n = Math.min(d.length - o, Math.ceil(dec * SR * 6.9));
    for (let i = 0; i < n; i++) {
      d[o + i] += y0 * g * gain * Math.min(1, i / 17);
      const y = c1 * y1 - c2 * y0;
      y0 = y1;
      y1 = y;
    }
  }
}

function drive(d: Float32Array, k: number): Float32Array {
  const c = Math.tanh(k);
  for (let i = 0; i < d.length; i++) d[i] = Math.tanh(d[i] * k) / c;
  return d;
}

/** Metaliczny klik mechanizmu: krótki impuls + rezonanse. */
function click(d: Float32Array, at: number, base: number, gain: number, len = 0.03): void {
  burst(d, at, len * 2, base * 2.1, base * 1.4, 0.35, len * 0.35, gain * 1.1);
  modes(d, at, [[base, len * 0.55, 0.5], [base * 1.73, len * 0.4, 0.35], [base * 2.61, len * 0.3, 0.25]], gain * 0.55);
}

interface GunVoice {
  dur: number;
  /** Trzask: częstotliwość górnoprzepustowa, czas i poziom. */
  crack: [number, number, number];
  /** Korpus wystrzału: f0, f1, zanikanie, poziom. */
  body: [number, number, number, number];
  thump: [number, number, number, number];
  mech: [number, number];
  tail: [number, number, number];
  drive: number;
  peak: number;
}

const VOICES: Partial<Record<GunId, GunVoice>> = {
  glock: { dur: 0.75, crack: [2600, 0.007, 0.9], body: [3400, 620, 0.042, 1.5], thump: [230, 88, 0.045, 0.75], mech: [2900, 0.3], tail: [900, 0.16, 0.2], drive: 2.0, peak: 0.72 },
  usp: { dur: 0.5, crack: [1400, 0.004, 0.25], body: [1500, 380, 0.036, 1.25], thump: [170, 92, 0.05, 0.55], mech: [3300, 0.5], tail: [520, 0.09, 0.12], drive: 1.4, peak: 0.5 },
  deagle: { dur: 1.35, crack: [1900, 0.011, 1.25], body: [2700, 300, 0.085, 1.7], thump: [165, 47, 0.13, 1.25], mech: [2100, 0.22], tail: [680, 0.34, 0.34], drive: 3.0, peak: 0.95 },
  mac10: { dur: 0.6, crack: [2200, 0.005, 0.7], body: [2300, 520, 0.036, 1.5], thump: [205, 95, 0.04, 0.7], mech: [1750, 0.6], tail: [760, 0.12, 0.16], drive: 2.2, peak: 0.66 },
  mp9: { dur: 0.55, crack: [3000, 0.005, 0.9], body: [3700, 800, 0.032, 1.35], thump: [245, 118, 0.034, 0.6], mech: [3700, 0.45], tail: [980, 0.11, 0.15], drive: 2.0, peak: 0.64 },
  ak47: { dur: 1.25, crack: [1700, 0.01, 1.2], body: [2500, 270, 0.072, 1.9], thump: [152, 50, 0.1, 1.25], mech: [1450, 0.42], tail: [640, 0.3, 0.32], drive: 3.2, peak: 0.88 },
  m4a4: { dur: 1.05, crack: [2700, 0.008, 1.15], body: [3700, 440, 0.055, 1.65], thump: [192, 68, 0.072, 0.95], mech: [2500, 0.35], tail: [860, 0.25, 0.27], drive: 2.6, peak: 0.82 },
  p250: { dur: 0.85, crack: [2250, 0.008, 1.05], body: [2900, 500, 0.052, 1.6], thump: [212, 76, 0.058, 0.95], mech: [2500, 0.32], tail: [820, 0.19, 0.23], drive: 2.3, peak: 0.77 },
  tec9: { dur: 0.75, crack: [2450, 0.006, 1.0], body: [2700, 590, 0.044, 1.65], thump: [236, 98, 0.042, 0.7], mech: [1850, 0.55], tail: [820, 0.15, 0.2], drive: 2.5, peak: 0.73 },
  fiveseven: { dur: 0.75, crack: [3400, 0.0065, 1.2], body: [4300, 780, 0.036, 1.4], thump: [252, 112, 0.037, 0.55], mech: [3450, 0.34], tail: [1080, 0.16, 0.2], drive: 2.0, peak: 0.71 },
  ump45: { dur: 0.7, crack: [1500, 0.005, 0.55], body: [1850, 370, 0.052, 1.65], thump: [172, 70, 0.062, 1.05], mech: [1500, 0.5], tail: [600, 0.15, 0.18], drive: 2.2, peak: 0.7 },
  p90: { dur: 0.5, crack: [3500, 0.0045, 0.95], body: [4500, 920, 0.028, 1.3], thump: [268, 130, 0.03, 0.5], mech: [4100, 0.42], tail: [1100, 0.1, 0.14], drive: 1.9, peak: 0.62 },
  nova: { dur: 1.6, crack: [1250, 0.013, 1.2], body: [2000, 200, 0.1, 2.2], thump: [138, 41, 0.13, 1.6], mech: [1000, 0.08], tail: [540, 0.38, 0.38], drive: 3.3, peak: 0.96 },
  galil: { dur: 1.15, crack: [2150, 0.009, 1.15], body: [2950, 345, 0.062, 1.8], thump: [174, 60, 0.082, 1.1], mech: [1750, 0.5], tail: [730, 0.27, 0.29], drive: 2.9, peak: 0.84 },
  famas: { dur: 1.0, crack: [3200, 0.0075, 1.25], body: [4300, 540, 0.047, 1.55], thump: [210, 82, 0.06, 0.8], mech: [2950, 0.4], tail: [960, 0.22, 0.25], drive: 2.4, peak: 0.8 },
  m4a1s: { dur: 0.6, crack: [1250, 0.004, 0.24], body: [1750, 310, 0.046, 1.35], thump: [152, 68, 0.062, 0.8], mech: [2350, 0.6], tail: [470, 0.11, 0.13], drive: 1.5, peak: 0.55 },
  sg553: { dur: 1.1, crack: [2900, 0.0085, 1.2], body: [3400, 400, 0.058, 1.7], thump: [184, 64, 0.076, 1.0], mech: [2150, 0.42], tail: [900, 0.26, 0.28], drive: 2.7, peak: 0.83 },
  aug: { dur: 0.95, crack: [3050, 0.0065, 1.05], body: [4000, 480, 0.045, 1.6], thump: [200, 76, 0.06, 0.9], mech: [3200, 0.5], tail: [1000, 0.2, 0.24], drive: 2.4, peak: 0.79 },
  m249: { dur: 1.2, crack: [2300, 0.0085, 1.2], body: [3300, 330, 0.06, 1.85], thump: [178, 58, 0.084, 1.25], mech: [1950, 0.6], tail: [760, 0.28, 0.3], drive: 3.0, peak: 0.87 },
  negev: { dur: 1.08, crack: [2000, 0.0075, 1.1], body: [2700, 300, 0.056, 1.95], thump: [196, 66, 0.075, 1.3], mech: [1350, 0.75], tail: [690, 0.22, 0.27], drive: 3.2, peak: 0.85 },
  g3sg1: { dur: 1.55, crack: [1850, 0.012, 1.45], body: [3100, 240, 0.078, 2.0], thump: [146, 44, 0.1, 1.35], mech: [1550, 0.4], tail: [600, 0.4, 0.36], drive: 3.2, peak: 0.93 },
  scar20: { dur: 1.65, crack: [2250, 0.0115, 1.5], body: [3500, 290, 0.07, 1.95], thump: [160, 50, 0.09, 1.25], mech: [2050, 0.45], tail: [720, 0.38, 0.34], drive: 3.0, peak: 0.92 },
  xm1014: { dur: 1.4, crack: [1450, 0.0115, 1.15], body: [2300, 240, 0.085, 2.1], thump: [150, 48, 0.11, 1.45], mech: [1650, 0.5], tail: [620, 0.33, 0.34], drive: 3.2, peak: 0.93 },
  mag7: { dur: 1.5, crack: [1600, 0.012, 1.25], body: [2500, 215, 0.09, 2.2], thump: [144, 44, 0.115, 1.55], mech: [1150, 0.12], tail: [700, 0.3, 0.36], drive: 3.5, peak: 0.95 },
  sawedoff: { dur: 1.75, crack: [1050, 0.015, 1.35], body: [1800, 165, 0.115, 2.4], thump: [126, 36, 0.15, 1.8], mech: [900, 0.08], tail: [480, 0.44, 0.42], drive: 3.8, peak: 0.98 },
  ssg08: { dur: 1.8, crack: [2050, 0.013, 1.6], body: [3700, 250, 0.076, 1.95], thump: [148, 45, 0.09, 1.2], mech: [1500, 0.12], tail: [650, 0.45, 0.37], drive: 3.0, peak: 0.94 },
  p2000: { dur: 0.79, crack: [2800, 0.0065, 0.95], body: [3100, 560, 0.046, 1.5], thump: [215, 82, 0.05, 0.8], mech: [2650, 0.32], tail: [860, 0.17, 0.21], drive: 2.1, peak: 0.73 },
  dualies: { dur: 0.63, crack: [3100, 0.006, 1.15], body: [3600, 700, 0.036, 1.4], thump: [240, 104, 0.036, 0.6], mech: [2450, 0.42], tail: [1000, 0.11, 0.14], drive: 2.2, peak: 0.72 },
  cz75: { dur: 0.68, crack: [2350, 0.0065, 1.0], body: [2950, 540, 0.044, 1.6], thump: [222, 90, 0.046, 0.85], mech: [2150, 0.5], tail: [780, 0.15, 0.19], drive: 2.4, peak: 0.75 },
  r8: { dur: 1.45, crack: [1700, 0.012, 1.4], body: [2400, 260, 0.095, 1.85], thump: [150, 42, 0.15, 1.4], mech: [1500, 0.1], tail: [600, 0.38, 0.37], drive: 3.2, peak: 0.98 },
  mp7: { dur: 0.53, crack: [3250, 0.0045, 0.9], body: [4000, 760, 0.03, 1.3], thump: [225, 110, 0.032, 0.55], mech: [3100, 0.5], tail: [900, 0.1, 0.14], drive: 1.9, peak: 0.62 },
  mp5sd: { dur: 0.42, crack: [1050, 0.003, 0.12], body: [1200, 330, 0.032, 1.15], thump: [150, 84, 0.045, 0.45], mech: [2700, 0.62], tail: [430, 0.075, 0.1], drive: 1.25, peak: 0.42 },
  bizon: { dur: 0.64, crack: [2050, 0.005, 0.72], body: [2150, 460, 0.042, 1.55], thump: [190, 84, 0.048, 0.85], mech: [1650, 0.58], tail: [700, 0.13, 0.17], drive: 2.2, peak: 0.68 },
  awp: { dur: 2.3, crack: [1500, 0.016, 1.8], body: [3100, 180, 0.105, 2.1], thump: [128, 34, 0.13, 1.5], mech: [1200, 0.14], tail: [520, 0.62, 0.42], drive: 3.4, peak: 1 },
};

/** Kolejny strzał z tej samej broni: odrobinę inna barwa, żeby seria nie brzmiała jak zapętlona próbka. */
const vary = (v: GunVoice): GunVoice => {
  const k = rng.range(0.955, 1.045), len = rng.range(0.92, 1.1);
  return { ...v, crack: [v.crack[0] * k, v.crack[1] * len, v.crack[2] * rng.range(0.92, 1.08)], body: [v.body[0] * k, v.body[1] * rng.range(0.96, 1.04), v.body[2] * len, v.body[3]], mech: [v.mech[0] * rng.range(0.95, 1.06), v.mech[1] * rng.range(0.8, 1.2)] };
};

function gunshot(v: GunVoice): Float32Array {
  const d = buf(v.dur);
  // Fala uderzeniowa: pojedynczy skok ciśnienia i dłuższe podciśnienie — stąd wrażenie „kopnięcia" w ucho.
  const n = Math.floor((0.0009 + v.thump[2] * 0.012) * SR);
  for (let i = 0; i < n * 4; i++) d[i] += (i < n ? 1 - i / n : -0.42 * Math.sin((Math.PI * (i - n)) / (n * 3))) * v.crack[2] * 1.1;
  burst(d, 0, 0.05, v.crack[0] * 1.6, v.crack[0], 0.9, v.crack[1], v.crack[2] * 1.5, 'hp', 0.0002);
  burst(d, 0.0006, 0.5, v.body[0], v.body[1], 0.5, v.body[2], v.body[3], 'lp');
  burst(d, 0.0015, 0.3, v.body[0] * 0.42, v.body[1] * 0.8, 0.28, v.body[2] * 0.8, v.body[3] * 0.9, 'bp');
  // Środek pasma (300–1500 Hz) daje „mięso"; sam niski sinus brzmiałby jak stopa perkusji.
  burst(d, 0.0008, 0.3, v.body[1] * 3.4, v.body[1] * 1.5, 0.42, v.body[2] * 1.05, v.body[3] * 1.35, 'bp', 0.0008);
  thump(d, 0, v.thump[0], v.thump[1], 0.02, v.thump[2], v.thump[3] * 0.55);
  drive(d, v.drive);
  // Nasycenie spłaszcza obwiednię — przywracamy uderzenie, żeby strzał był „trzaskiem", a nie szumem.
  const hit = 0.03 + v.body[2] * 0.5;
  for (let i = 0; i < d.length; i++) d[i] *= 0.38 + 0.62 * Math.exp(-i / SR / hit);
  // Odbicia od murów i ogon — to one dają „mięso" na otwartej przestrzeni.
  const refl: [number, number][] = [[0.021, 0.3], [0.037, 0.22], [0.058, 0.17], [0.09, 0.12], [0.137, 0.08]];
  const dry = d.slice(0, Math.floor(0.12 * SR));
  const lp = new Svf();
  lp.tune(v.tail[0] * 1.8, 0.8);
  for (const [t, g] of refl) {
    const o = Math.floor(t * SR);
    for (let i = 0; i < dry.length && o + i < d.length; i++) {
      lp.step(dry[i]);
      d[o + i] += lp.lp * g * v.tail[2] * 2.4;
    }
  }
  burst(d, 0.012, v.dur, v.tail[0], v.tail[0] * 0.35, 0.75, v.tail[1] * 1.15, v.tail[2] * 1.7, 'lp', 0.02);
  click(d, 0.028, v.mech[0], v.mech[1] * 0.55, 0.022);
  click(d, 0.052, v.mech[0] * 0.82, v.mech[1] * 0.42, 0.018);
  return normalize(d, v.peak);
}

/** Paralizator: trzask przebicia, seria nieregularnych wyładowań i gasnący przydźwięk przetwornicy. */
function discharge(): Float32Array {
  const d = buf(0.72);
  burst(d, 0, 0.05, 7200, 3600, 0.7, 0.004, 2.4, 'hp', 0.0002);
  burst(d, 0, 0.12, 5200, 2400, 0.5, 0.018, 1.3);
  thump(d, 0, 340, 150, 0.012, 0.02, 0.35);
  drive(d, 2);
  for (let t = 0.012; t < 0.5; t += rng.range(0.007, 0.019)) {
    const g = Math.exp(-t / 0.11) * rng.range(0.35, 1);
    burst(d, t, 0.02, rng.range(5200, 9500), 2800, 0.45, rng.range(0.0012, 0.0032), g * 1.3, 'bp', 0.0002);
    if (rng.chance(0.4)) modes(d, t, [[rng.range(2400, 4200), 0.006, 0.3]], g);
  }
  modes(d, 0, [[118, 0.11, 0.3], [236, 0.1, 0.24], [472, 0.08, 0.14], [944, 0.05, 0.08]], 0.22);
  return normalize(d, 0.8);
}

/** Pisk ładowanego kondensatora: ton płynnie rosnący z `f0` do `f1`. */
function whine(dur: number, f0: number, f1: number, peak: number): Float32Array {
  const d = buf(dur);
  let ph = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / d.length;
    ph += (TAU * f0 * Math.pow(f1 / f0, t)) / SR;
    d[i] = (Math.sin(ph) + 0.35 * Math.sin(ph * 2.01)) * Math.min(1, t * 9) * (1 - t) ** 0.7;
  }
  return normalize(d, peak);
}

type GunClass = 'pistol' | 'smg' | 'rifle' | 'sniper' | 'shotgun' | 'mg';
/** Strzał z daleka: bez trzasku, z miękkim atakiem i echem między budynkami. Jedna próbka na klasę broni. */
const FAR: Record<GunClass, [cutoff: number, low: number, dur: number, tail: number]> = {
  pistol: [1150, 105, 1.2, 0.2], smg: [1250, 120, 1.0, 0.16], rifle: [950, 78, 1.8, 0.34], sniper: [760, 54, 2.6, 0.6], shotgun: [680, 60, 2.0, 0.4],
  mg: [860, 66, 1.6, 0.27],
};
function distantShot([cut, low, dur, tail]: [number, number, number, number]): Float32Array {
  const d = buf(dur);
  burst(d, 0, 0.25, cut * 1.9, cut * 0.45, 0.6, 0.035, 1.6, 'lp', 0.002);
  thump(d, 0, low * 2.1, low, 0.03, 0.09, 1);
  drive(d, 1.7);
  const dry = d.slice(0, Math.floor(0.1 * SR));
  const lp = new Svf();
  for (const [t, g] of [[0.047, 0.42], [0.093, 0.3], [0.151, 0.3], [0.226, 0.2], [0.334, 0.15], [0.47, 0.1]]) {
    const o = Math.floor(t * rng.range(0.92, 1.08) * SR);
    lp.tune(cut * (1 - t), 0.8);
    for (let i = 0; i < dry.length && o + i < d.length; i++) {
      lp.step(dry[i]);
      d[o + i] += lp.lp * g;
    }
  }
  burst(d, 0.03, dur, cut * 0.75, cut * 0.22, 0.8, tail, 0.42, 'lp', 0.05);
  return normalize(d, 0.85);
}

function explosion(dur: number, big: boolean): Float32Array {
  const d = buf(dur);
  burst(d, 0, 0.12, 5200, 1800, 0.8, 0.018, 1.6, 'hp', 0.0002);
  burst(d, 0, dur, big ? 1500 : 2400, big ? 60 : 110, 0.6, big ? 0.75 : 0.26, 2.6, 'lp', 0.001);
  thump(d, 0, big ? 95 : 130, big ? 24 : 34, big ? 0.16 : 0.07, big ? 1.0 : 0.38, big ? 2.6 : 1.9);
  drive(d, big ? 3.6 : 3.2);
  const hit = big ? 0.3 : 0.085;
  for (let i = 0; i < d.length; i++) d[i] *= 0.34 + 0.66 * Math.exp(-i / SR / hit);
  burst(d, 0.03, dur, 420, 90, 0.7, dur * 0.32, 0.55, 'lp', 0.05);
  // Spadający gruz
  for (let i = 0; i < (big ? 60 : 22); i++) click(d, rng.range(0.25, dur * 0.75), rng.range(500, 2200), rng.range(0.01, 0.055), 0.02);
  return normalize(d, 1);
}

type StepMat = 'sand' | 'stone' | 'tile' | 'wood' | 'metal';
function footstep(mat: StepMat): Float32Array {
  const d = buf(0.28);
  const heel = 0;
  const toe = rng.range(0.055, 0.085);
  if (mat === 'sand') {
    for (let i = 0; i < 9; i++) burst(d, rng.range(0, 0.11), 0.05, rng.range(1800, 3800), 1300, 0.6, rng.range(0.006, 0.014), rng.range(0.2, 0.5));
    burst(d, heel, 0.12, 700, 240, 0.7, 0.03, 0.9, 'lp', 0.004);
    burst(d, toe, 0.12, 2600, 1100, 0.6, 0.028, 0.55, 'bp', 0.01);
    thump(d, heel, 120, 62, 0.02, 0.035, 0.55);
  } else if (mat === 'stone') {
    // Szorstki beton: stłumiona pięta i piasek zgrzytający pod podeszwą.
    burst(d, heel, 0.06, rng.range(2200, 2900), 850, 0.5, 0.009, 1.1);
    thump(d, heel, 190, 85, 0.012, 0.028, 0.8);
    burst(d, toe, 0.08, 3200, 1500, 0.6, 0.016, 0.45, 'bp', 0.003);
    for (let i = 0; i < 5; i++) burst(d, rng.range(0.01, 0.12), 0.03, rng.range(3000, 5600), 2400, 0.5, rng.range(0.003, 0.008), rng.range(0.1, 0.24));
  } else if (mat === 'tile') {
    // Płytki: twardy, jasny stuk z krótkim dzwonieniem.
    burst(d, heel, 0.04, 4200, 1700, 0.45, 0.006, 1.2);
    modes(d, heel, [[1180, 0.018, 0.34], [2140, 0.014, 0.26], [3320, 0.01, 0.16]]);
    thump(d, heel, 215, 98, 0.01, 0.024, 0.75);
    burst(d, toe, 0.05, 3800, 2000, 0.5, 0.009, 0.5, 'bp', 0.001);
  } else if (mat === 'wood') {
    thump(d, heel, 230, 120, 0.02, 0.055, 0.9);
    modes(d, heel, [[186, 0.06, 0.6], [342, 0.045, 0.45], [611, 0.03, 0.3], [980, 0.018, 0.2]]);
    burst(d, heel, 0.05, 1900, 700, 0.5, 0.008, 0.8);
    burst(d, toe, 0.06, 1500, 600, 0.5, 0.014, 0.35);
  } else {
    burst(d, heel, 0.05, 3000, 1200, 0.5, 0.008, 0.8);
    modes(d, heel, [[412, 0.09, 0.5], [871, 0.08, 0.42], [1523, 0.06, 0.34], [2410, 0.045, 0.24], [3630, 0.03, 0.15]]);
    thump(d, heel, 160, 92, 0.012, 0.03, 0.6);
    modes(d, toe, [[655, 0.05, 0.2], [1290, 0.04, 0.16]]);
  }
  return normalize(d, 0.8);
}

function impact(mat: 'stone' | 'wood' | 'metal' | 'sand'): Float32Array {
  const d = buf(0.4);
  if (mat === 'metal') {
    const f = rng.range(0.85, 1.2);
    burst(d, 0, 0.04, 5200, 2600, 0.5, 0.006, 1);
    modes(d, 0, [[1320 * f, 0.09, 0.5], [2240 * f, 0.075, 0.45], [3710 * f, 0.055, 0.35], [5120 * f, 0.035, 0.25]]);
  } else if (mat === 'wood') {
    burst(d, 0, 0.06, 2100, 700, 0.45, 0.012, 1.1);
    modes(d, 0, [[290, 0.03, 0.6], [560, 0.025, 0.4]]);
  } else if (mat === 'sand') {
    burst(d, 0, 0.2, 1400, 400, 0.7, 0.035, 1.1, 'lp');
  } else {
    burst(d, 0, 0.06, 4200, 1500, 0.55, 0.011, 1.2);
    burst(d, 0.004, 0.25, 2600, 1200, 0.7, 0.05, 0.3);
    for (let i = 0; i < 5; i++) click(d, rng.range(0.04, 0.22), rng.range(1800, 4200), 0.06, 0.012);
  }
  return normalize(d, 0.75);
}

/** Odbity pocisk z opadającym gwizdem. */
function ricochet(): Float32Array {
  const d = buf(0.55);
  const f0 = rng.range(2600, 4200);
  let ph = 0;
  for (let i = 0; i < d.length; i++) {
    const t = i / SR;
    ph += (TAU * (f0 * Math.exp(-t * 1.9) + Math.sin(t * 90) * 60)) / SR;
    d[i] = (Math.sin(ph) * 0.6 + Math.sin(ph * 2.02) * 0.2) * Math.exp(-t / 0.13) * Math.min(1, t / 0.004);
  }
  burst(d, 0, 0.04, 5200, 2600, 0.5, 0.007, 0.8);
  return normalize(d, 0.6);
}

function whizz(): Float32Array {
  const d = buf(0.16);
  const s = new Svf();
  for (let i = 0; i < d.length; i++) {
    const t = i / d.length;
    if ((i & 7) === 0) s.tune(5200 - 3300 * t, 0.16);
    s.step(noise());
    d[i] = s.bp * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.02)), 3);
  }
  burst(d, 0.052, 0.03, 7000, 4000, 0.8, 0.0035, 1.6, 'hp', 0.0002);
  return normalize(d, 0.7);
}

function tone(freqs: number[], dur: number, decay: number, shape: 'sine' | 'square', gain = 1): Float32Array {
  const d = buf(dur);
  for (let i = 0; i < d.length; i++) {
    const t = i / SR;
    let x = 0;
    for (const f of freqs) {
      const y = Math.sin(TAU * f * t);
      x += shape === 'sine' ? y : Math.tanh(y * 5);
    }
    d[i] = (x / freqs.length) * Math.exp(-t / decay) * Math.min(1, t / 0.002) * gain;
  }
  return normalize(d, gain);
}

/** Akord ze strunowym atakiem — dżingle końca rundy. */
function sting(notes: [freq: number, at: number][], dur: number, bright: number): Float32Array {
  const d = buf(dur);
  const fall = Math.exp(-1 / (SR * 0.75));
  for (const [f, at] of notes) {
    const o = Math.floor(at * SR);
    for (const det of [-0.35, 0, 0.4]) {
      let ph = rng.next();
      let e = 0.3;
      const s = new Svf();
      for (let i = 0; o + i < d.length; i++) {
        ph += (f + det) / SR;
        ph -= Math.floor(ph);
        if ((i & 15) === 0) s.tune(180 + bright * Math.exp((-i / SR) * 2.4), 0.5);
        s.step(ph * 2 - 1);
        d[o + i] += s.lp * Math.min(1, i / (0.012 * SR)) * e;
        e *= fall;
      }
    }
    thump(d, at, f * 1.02, f * 0.5, 0.05, 0.25, 0.3);
  }
  return normalize(d, 0.7);
}

export type SoundId = string;

/** Ile wersji ma każdy strzał i każde trafienie w ciało. */
export const SHOT_TAKES = 3;
export const HIT_TAKES = 3;
/** Nazwa kolejnej wersji dźwięku; pierwsza nie ma dopisku. */
export const take = (id: SoundId, n: number): SoundId => (n ? `${id}#${n}` : id);

type NadeSound = 'he' | 'flash' | 'smoke' | 'decoy';
/** Korpusy granatów: wysokość dzwonienia, jego długość i masa uderzenia. */
const CANS: Record<NadeSound, [ring: number, decay: number, weight: number]> = { he: [1420, 0.028, 1.1], flash: [2650, 0.06, 0.45], smoke: [1880, 0.05, 0.75], decoy: [2150, 0.038, 0.6] };

/** Akordy medali od podwójnego zabójstwa do asa. */
const MEDAL_CHORDS: readonly (readonly number[])[] = [[587, 880], [659, 988, 1319], [740, 1109, 1480, 1865], [880, 1109, 1319, 1760, 2217]];

/** Lista generatorów; wywoływane po kawałku podczas ładowania, żeby nie blokować ekranu. */
export function recipes(): [SoundId, () => Float32Array][] {
  const r: [SoundId, () => Float32Array][] = [];
  for (const id of Object.keys(GUNS) as GunId[]) for (let i = 0; i < SHOT_TAKES; i++) r.push([take(`shot_${id}`, i), () => (id === 'zeus' ? discharge() : gunshot(i ? vary(VOICES[id]!) : VOICES[id]!))]);
  for (const k of Object.keys(FAR) as GunClass[]) r.push([`far_${k}`, () => distantShot(FAR[k])]);
  r.push(['explosion', () => explosion(2.4, false)], ['bomb', () => explosion(5, true)]);
  r.push(['blastwave', () => {
    // Podmuch: ściana powietrza z piaskiem, która narasta, uderza i opada.
    const d = buf(1.5);
    burst(d, 0, 0.5, 260, 1500, 0.6, 0.12, 1.1, 'lp', 0.06);
    burst(d, 0.05, 1.4, 1900, 260, 0.5, 0.36, 0.9, 'lp', 0.05);
    burst(d, 0.06, 1.1, 4600, 2600, 0.4, 0.3, 0.2, 'bp', 0.08);
    thump(d, 0.06, 78, 30, 0.12, 0.3, 1.3);
    return normalize(d, 0.8);
  }]);
  r.push(['flashbang', () => {
    const d = buf(1.2);
    burst(d, 0, 0.1, 7000, 3000, 0.8, 0.012, 2, 'hp', 0.0001);
    burst(d, 0, 0.6, 4200, 320, 0.6, 0.075, 2.2, 'lp');
    thump(d, 0, 210, 60, 0.03, 0.12, 1.3);
    drive(d, 3.4);
    burst(d, 0.02, 1, 900, 240, 0.7, 0.26, 0.4, 'lp', 0.02);
    return normalize(d, 0.95);
  }]);
  r.push(['ring', () => {
    const d = buf(4.5);
    for (let i = 0; i < d.length; i++) {
      const t = i / SR;
      d[i] = (Math.sin(TAU * 3950 * t) + 0.5 * Math.sin(TAU * 3962 * t) + 0.25 * Math.sin(TAU * 7900 * t)) * Math.min(1, t / 0.05) * Math.exp(-t / 1.5);
    }
    return normalize(d, 0.5);
  }]);
  r.push(['smoke', () => {
    // Głuche „puf" zapalnika, a po nim długi syk uchodzącego gazu.
    const d = buf(3.4);
    burst(d, 0, 0.2, 1500, 320, 0.55, 0.035, 2, 'lp');
    thump(d, 0, 190, 70, 0.02, 0.06, 1.1);
    burst(d, 0.03, 3.3, 5200, 2300, 0.85, 1.05, 0.75, 'bp', 0.12);
    burst(d, 0.05, 1.2, 900, 300, 0.7, 0.35, 0.5, 'lp', 0.08);
    return normalize(d, 0.62);
  }]);
  r.push(['glass', () => {
    const d = buf(0.8);
    burst(d, 0, 0.05, 6500, 3200, 0.6, 0.007, 1.5, 'hp', 0.0002);
    thump(d, 0, 300, 140, 0.01, 0.02, 0.5);
    for (let i = 0; i < 16; i++) {
      const at = Math.pow(rng.next(), 2) * 0.42;
      const f = rng.range(2600, 7800);
      modes(d, at, [[f, rng.range(0.012, 0.05), 0.5], [f * rng.range(1.3, 1.7), 0.02, 0.3]], 0.75 - at);
    }
    return normalize(d, 0.75);
  }]);
  r.push(['ignite', () => {
    // Rozlana benzyna zajmuje się z głębokim „wuuf".
    const d = buf(1.5);
    burst(d, 0, 1.4, 1700, 170, 0.6, 0.3, 2.2, 'lp', 0.07);
    burst(d, 0.02, 0.9, 3000, 900, 0.6, 0.2, 0.7, 'bp', 0.09);
    thump(d, 0.02, 95, 44, 0.09, 0.24, 1.1);
    return normalize(drive(d, 1.5), 0.85);
  }]);
  r.push(['fire', () => loop(3, 0.6, (d) => {
    const a = new Svf();
    const b = new Svf();
    let g = 0.5;
    for (let i = 0; i < d.length; i++) {
      if ((i & 31) === 0) {
        g += (rng.next() - g) * 0.08;
        a.tune(240 + 260 * g, 0.6);
        b.tune(1300 + 900 * g, 0.7);
      }
      const w = noise();
      a.step(w);
      b.step(w);
      d[i] = a.lp * (0.7 + g) + b.bp * 0.2 * g;
    }
    // Trzaski płonącego paliwa.
    for (let i = 0; i < 46; i++) burst(d, rng.range(0, 3.4), 0.03, rng.range(1800, 6000), 1500, 0.4, rng.range(0.0015, 0.006), rng.range(0.15, 0.7));
  })]);
  for (const mat of ['sand', 'stone', 'tile', 'wood', 'metal'] as const) {
    for (let i = 0; i < 5; i++) r.push([`step_${mat}_${i}`, () => footstep(mat)]);
    if (mat !== 'tile') for (let i = 0; i < 3; i++) r.push([`hit_${mat}_${i}`, () => impact(mat)]);
  }
  for (let i = 0; i < 3; i++) r.push([`rico_${i}`, ricochet], [`whizz_${i}`, whizz]);

  // „Dink": hełm dzwoni czysto i wysoko, goła głowa daje suchy trzask.
  for (let i = 0; i < HIT_TAKES; i++) {
    const k = [1, 0.965, 1.04][i];
    r.push([take('dink', i), () => {
      const d = buf(0.55);
      burst(d, 0, 0.02, 7500, 4500, 0.6, 0.0025, 1.3, 'hp', 0.0001);
      modes(d, 0, [[1865 * k, 0.13, 0.75], [2790 * k, 0.115, 0.7], [4180 * k, 0.085, 0.55], [5630 * k, 0.05, 0.36], [7420 * k, 0.03, 0.2]]);
      thump(d, 0, 420, 190, 0.008, 0.022, 0.5);
      return normalize(d, 0.95);
    }]);
    r.push([take('headshot', i), () => {
      const d = buf(0.35);
      burst(d, 0, 0.05, 3800 * k, 1200, 0.5, 0.009, 1.5);
      burst(d, 0.006, 0.14, 900 * k, 320, 0.6, 0.032, 1.3, 'lp');
      modes(d, 0, [[980 * k, 0.03, 0.5], [2350 * k, 0.045, 0.55], [3420 * k, 0.03, 0.3]]);
      return normalize(drive(d, 1.6), 0.9);
    }]);
    r.push([take('flesh', i), () => {
      const d = buf(0.22);
      thump(d, 0, 210 * k, 80, 0.012, 0.035, 1);
      burst(d, 0, 0.12, 1300 * k, 380, 0.6, 0.022 * (0.9 + 0.12 * i), 1.1, 'lp');
      return normalize(d, 0.75);
    }]);
    r.push([take('kevlar', i), () => {
      const d = buf(0.24);
      thump(d, 0, 260 * k, 110, 0.01, 0.03, 0.9);
      burst(d, 0, 0.1, 2300 * k, 900, 0.5, 0.014, 1.1);
      modes(d, 0, [[720 * k, 0.025, 0.3], [1410 * k, 0.02, 0.2]]);
      return normalize(d, 0.75);
    }]);
  }
  r.push(['kill', () => {
    const d = tone([660, 990], 0.32, 0.09, 'sine', 0.8);
    modes(d, 0.05, [[1320, 0.12, 0.6]]);
    return normalize(d, 0.55);
  }]);
  r.push(['death', () => {
    const d = buf(0.7);
    thump(d, 0.24, 120, 55, 0.02, 0.09, 1.1);
    burst(d, 0.24, 0.25, 700, 200, 0.7, 0.06, 1, 'lp');
    burst(d, 0.34, 0.2, 1500, 500, 0.6, 0.04, 0.45);
    return normalize(d, 0.75);
  }]);

  // Mechanika broni
  r.push(['magout', () => { const d = buf(0.3); click(d, 0, 1900, 1, 0.025); burst(d, 0.03, 0.12, 2600, 1500, 0.5, 0.035, 0.45, 'bp', 0.01); click(d, 0.09, 1100, 0.45, 0.03); return normalize(d, 0.6); }]);
  r.push(['magin', () => { const d = buf(0.3); burst(d, 0, 0.09, 1700, 2600, 0.5, 0.03, 0.4, 'bp', 0.02); click(d, 0.07, 1250, 1.1, 0.035); thump(d, 0.07, 240, 130, 0.01, 0.03, 0.8); click(d, 0.1, 2700, 0.5, 0.018); return normalize(d, 0.7); }]);
  r.push(['bolt', () => { const d = buf(0.34); click(d, 0, 2300, 0.8, 0.025); burst(d, 0.01, 0.09, 3400, 2100, 0.4, 0.03, 0.4, 'bp', 0.01); click(d, 0.125, 1700, 1.15, 0.035); thump(d, 0.125, 280, 150, 0.008, 0.025, 0.6); return normalize(d, 0.72); }]);
  r.push(['boltup', () => { const d = buf(0.5); click(d, 0, 2000, 0.8, 0.03); burst(d, 0.05, 0.16, 2400, 3300, 0.4, 0.06, 0.4, 'bp', 0.03); click(d, 0.2, 1400, 1, 0.035); burst(d, 0.24, 0.13, 3300, 2200, 0.4, 0.05, 0.35, 'bp', 0.03); click(d, 0.4, 1800, 1.1, 0.03); return normalize(d, 0.62); }]);
  r.push(['pump', () => {
    const d = buf(0.5);
    click(d, 0, 1250, 1, 0.035);
    burst(d, 0.01, 0.1, 2300, 1500, 0.45, 0.04, 0.55, 'bp', 0.01);
    thump(d, 0.09, 210, 105, 0.01, 0.035, 0.7);
    click(d, 0.09, 950, 1, 0.04);
    burst(d, 0.17, 0.09, 1600, 2500, 0.45, 0.035, 0.5, 'bp', 0.015);
    thump(d, 0.25, 250, 120, 0.01, 0.035, 0.9);
    click(d, 0.25, 1500, 1.25, 0.035);
    return normalize(d, 0.75);
  }]);
  r.push(['shellin', () => { const d = buf(0.26); click(d, 0, 2100, 0.45, 0.018); burst(d, 0.02, 0.08, 1500, 2300, 0.5, 0.028, 0.45, 'bp', 0.015); click(d, 0.09, 1350, 1, 0.026); thump(d, 0.09, 260, 140, 0.008, 0.022, 0.6); return normalize(d, 0.6); }]);
  // Karabin maszynowy: pokrywa donośnika, skrzynka, taśma i długa rączka napinania.
  r.push(['coverup', () => { const d = buf(0.42); click(d, 0, 2200, 1, 0.022); click(d, 0.03, 1500, 0.6, 0.025); burst(d, 0.05, 0.2, 1500, 2700, 0.35, 0.07, 0.32, 'bp', 0.04); click(d, 0.3, 980, 0.8, 0.04); return normalize(d, 0.58); }]);
  r.push(['boxout', () => { const d = buf(0.45); click(d, 0, 1500, 1, 0.03); burst(d, 0.03, 0.2, 1300, 800, 0.5, 0.06, 0.6, 'bp', 0.02); for (let i = 0; i < 7; i++) click(d, 0.09 + i * 0.03 + rng.range(0, 0.012), rng.range(3200, 4800), rng.range(0.12, 0.3), 0.012); return normalize(d, 0.55); }]);
  r.push(['boxin', () => { const d = buf(0.42); burst(d, 0, 0.1, 1100, 1700, 0.5, 0.035, 0.45, 'bp', 0.03); thump(d, 0.09, 175, 82, 0.012, 0.05, 1.1); click(d, 0.09, 860, 1.2, 0.045); click(d, 0.13, 2300, 0.6, 0.02); return normalize(d, 0.75); }]);
  r.push(['belt', () => { const d = buf(0.62); for (let i = 0; i < 17; i++) { const t = 0.02 + i * 0.027 + rng.range(-0.008, 0.008); modes(d, t, [[rng.range(3300, 4700), 0.016, 0.3], [rng.range(5600, 7200), 0.011, 0.2]], rng.range(0.35, 1)); burst(d, t, 0.02, 4200, 2600, 0.4, 0.005, 0.25); } click(d, 0.5, 1700, 1, 0.026); return normalize(d, 0.5); }]);
  r.push(['covershut', () => { const d = buf(0.4); burst(d, 0, 0.07, 1900, 1300, 0.5, 0.025, 0.25, 'bp', 0.03); thump(d, 0.06, 230, 104, 0.01, 0.045, 1.2); click(d, 0.06, 1050, 1.35, 0.045); modes(d, 0.06, [[640, 0.05, 0.35], [1490, 0.04, 0.25]]); click(d, 0.1, 2500, 0.5, 0.018); return normalize(d, 0.8); }]);
  r.push(['mgrack', () => { const d = buf(0.55); click(d, 0, 1700, 0.7, 0.028); burst(d, 0.01, 0.2, 1500, 2600, 0.4, 0.075, 0.55, 'bp', 0.03); click(d, 0.2, 1150, 0.9, 0.035); thump(d, 0.31, 215, 96, 0.01, 0.04, 1); click(d, 0.31, 1300, 1.35, 0.042); click(d, 0.34, 2600, 0.4, 0.018); return normalize(d, 0.78); }]);
  r.push(['slide', () => { const d = buf(0.24); click(d, 0, 2700, 0.6, 0.02); burst(d, 0.005, 0.05, 4000, 2600, 0.4, 0.02, 0.35, 'bp', 0.006); click(d, 0.062, 2050, 1.1, 0.026); thump(d, 0.062, 320, 180, 0.006, 0.018, 0.45); return normalize(d, 0.66); }]);
  r.push(['cock', () => { const d = buf(0.27); click(d, 0, 2700, 0.35, 0.012); click(d, 0.065, 1850, 0.6, 0.016); click(d, 0.155, 2250, 1, 0.02); return normalize(d, 0.55); }]);
  r.push(['mode', () => { const d = buf(0.13); click(d, 0, 3150, 0.9, 0.012); click(d, 0.036, 2200, 0.7, 0.016); return normalize(d, 0.42); }]);
  r.push(['boltback', () => { const d = buf(0.24); burst(d, 0, 0.08, 2200, 3200, 0.4, 0.03, 0.45, 'bp', 0.012); click(d, 0.08, 1800, 1.1, 0.03); thump(d, 0.08, 270, 150, 0.008, 0.022, 0.5); return normalize(d, 0.62); }]);
  r.push(['slap', () => { const d = buf(0.3); burst(d, 0, 0.05, 1500, 600, 0.6, 0.012, 0.8, 'lp'); click(d, 0.022, 2350, 0.7, 0.02); burst(d, 0.025, 0.05, 3600, 2200, 0.4, 0.018, 0.4, 'bp', 0.005); click(d, 0.066, 1500, 1.3, 0.038); thump(d, 0.066, 300, 145, 0.008, 0.028, 0.8); return normalize(d, 0.78); }]);
  // Rewolwer: zatrzask bębenka, garść łusek na bruku, szybkoładowacz i zatrzaśnięcie.
  r.push(['cyl_open', () => { const d = buf(0.3); click(d, 0, 2500, 0.7, 0.016); burst(d, 0.03, 0.08, 1500, 2300, 0.4, 0.03, 0.3, 'bp', 0.015); click(d, 0.1, 1350, 1, 0.034); modes(d, 0.1, [[2980, 0.05, 0.12]]); return normalize(d, 0.6); }]);
  r.push(['cases', () => {
    const d = buf(0.85);
    burst(d, 0, 0.06, 2600, 1700, 0.45, 0.02, 0.5, 'bp', 0.006);
    click(d, 0.03, 1700, 0.7, 0.02);
    for (let i = 0; i < 8; i++) {
      const f = rng.range(3600, 5200);
      const at = 0.2 + rng.range(0, 0.2);
      modes(d, at, [[f, 0.035, 0.5], [f * 1.47, 0.025, 0.35]], 0.55);
      modes(d, at + rng.range(0.06, 0.16), [[f * 1.03, 0.022, 0.3], [f * 1.5, 0.016, 0.2]], 0.4);
    }
    return normalize(d, 0.6);
  }]);
  r.push(['loader', () => { const d = buf(0.36); for (let i = 0; i < 4; i++) click(d, i * 0.013, rng.range(2300, 3100), 0.3, 0.012); burst(d, 0.02, 0.09, 1500, 2500, 0.45, 0.03, 0.5, 'bp', 0.02); click(d, 0.1, 1300, 1.1, 0.03); thump(d, 0.1, 230, 130, 0.01, 0.026, 0.7); click(d, 0.17, 2800, 0.55, 0.018); return normalize(d, 0.68); }]);
  r.push(['cyl_close', () => { const d = buf(0.32); burst(d, 0, 0.06, 1900, 2600, 0.45, 0.024, 0.3, 'bp', 0.02); click(d, 0.05, 1150, 1.3, 0.036); thump(d, 0.05, 260, 120, 0.008, 0.03, 0.9); click(d, 0.075, 2500, 0.6, 0.02); return normalize(d, 0.78); }]);
  r.push(['taser_on', () => { const d = whine(0.34, 1300, 3400, 0.3); for (let i = 0; i < 5; i++) burst(d, rng.range(0.05, 0.26), 0.02, rng.range(5200, 9000), 3200, 0.45, 0.002, rng.range(0.1, 0.32)); return normalize(d, 0.34); }]);
  r.push(['taser_charge', () => whine(1.3, 420, 1500, 0.16)]);
  r.push(['taser_ready', () => { const d = whine(0.55, 1500, 3900, 0.28); modes(d, 0.3, [[2637, 0.05, 0.3]]); modes(d, 0.4, [[3520, 0.045, 0.32]]); return normalize(d, 0.34); }]);
  // Wyciąganie broni: każda klasa ma własny mechanizm.
  r.push(['draw_pistol', () => { const d = buf(0.34); burst(d, 0, 0.12, 1700, 1000, 0.7, 0.035, 0.5, 'bp', 0.02); click(d, 0.09, 2500, 0.7, 0.02); burst(d, 0.15, 0.05, 3900, 2600, 0.4, 0.018, 0.35, 'bp', 0.006); click(d, 0.2, 2100, 1, 0.022); return normalize(d, 0.45); }]);
  r.push(['draw_smg', () => { const d = buf(0.38); burst(d, 0, 0.15, 1500, 900, 0.7, 0.045, 0.6, 'bp', 0.03); click(d, 0.1, 2300, 0.7, 0.02); click(d, 0.2, 1700, 0.9, 0.024); return normalize(d, 0.45); }]);
  r.push(['draw_rifle', () => { const d = buf(0.62); burst(d, 0, 0.18, 1300, 800, 0.7, 0.055, 0.7, 'bp', 0.03); click(d, 0.13, 1500, 0.6, 0.026); burst(d, 0.27, 0.09, 2400, 3300, 0.4, 0.032, 0.42, 'bp', 0.014); click(d, 0.35, 1900, 0.9, 0.026); click(d, 0.44, 1550, 1.15, 0.034); thump(d, 0.44, 270, 145, 0.008, 0.024, 0.6); return normalize(d, 0.5); }]);
  r.push(['draw_sniper', () => { const d = buf(0.6); burst(d, 0, 0.24, 1100, 700, 0.7, 0.07, 0.8, 'bp', 0.04); thump(d, 0.16, 190, 100, 0.012, 0.035, 0.6); click(d, 0.17, 1200, 0.9, 0.034); click(d, 0.36, 1850, 0.8, 0.026); return normalize(d, 0.48); }]);
  r.push(['draw_shotgun', () => { const d = buf(0.5); burst(d, 0, 0.18, 1200, 750, 0.7, 0.055, 0.7, 'bp', 0.03); click(d, 0.15, 1000, 0.9, 0.036); thump(d, 0.15, 220, 115, 0.01, 0.03, 0.5); click(d, 0.27, 1400, 0.7, 0.03); return normalize(d, 0.48); }]);
  r.push(['draw_mg', () => { const d = buf(0.7); burst(d, 0, 0.26, 1000, 620, 0.7, 0.08, 0.8, 'bp', 0.04); thump(d, 0.18, 165, 82, 0.014, 0.045, 0.8); click(d, 0.18, 900, 0.9, 0.04); for (let i = 0; i < 6; i++) modes(d, 0.28 + i * 0.035, [[rng.range(3300, 4500), 0.014, 0.3]], 0.5); return normalize(d, 0.5); }]);
  r.push(['draw_nade', () => { const d = buf(0.26); burst(d, 0, 0.16, 1700, 1100, 0.75, 0.045, 0.8, 'bp', 0.03); modes(d, 0.1, [[2900, 0.02, 0.18], [4300, 0.016, 0.12]]); return normalize(d, 0.36); }]);
  r.push(['draw_c4', () => { const d = buf(0.4); burst(d, 0, 0.24, 1200, 800, 0.75, 0.07, 0.8, 'bp', 0.04); thump(d, 0.17, 200, 110, 0.012, 0.03, 0.6); click(d, 0.18, 1600, 0.5, 0.026); return normalize(d, 0.4); }]);
  // Ostatnie naboje: metaliczny stuk podajnika, coraz wyższy przy każdym strzale (wysokość daje tempo odtwarzania).
  r.push(['low_ammo', () => { const d = buf(0.16); modes(d, 0, [[1950, 0.022, 0.55], [3240, 0.03, 0.5], [5150, 0.02, 0.3]]); burst(d, 0, 0.02, 5200, 3400, 0.5, 0.004, 0.8, 'hp', 0.0002); return normalize(d, 0.6); }]);
  r.push(['knifedraw', () => { const d = buf(0.4); burst(d, 0, 0.2, 4200, 6800, 0.25, 0.09, 0.6, 'bp', 0.03); modes(d, 0.05, [[4100, 0.12, 0.3], [6230, 0.09, 0.2]]); return normalize(d, 0.4); }]);
  r.push(['dry', () => { const d = buf(0.08); click(d, 0, 2900, 1, 0.014); return normalize(d, 0.5); }]);
  r.push(['zoom', () => { const d = buf(0.14); click(d, 0, 3300, 0.8, 0.012); click(d, 0.05, 2500, 0.6, 0.014); return normalize(d, 0.4); }]);
  r.push(['swing', () => { const d = buf(0.24); burst(d, 0, 0.24, 900, 2600, 0.4, 0.07, 1, 'bp', 0.05); return normalize(d, 0.45); }]);
  // Noże: pchnięcie, młynek na palcu, klapnięcie połówki motylka, zatrzask i złożenie ostrza, złapanie w dłoń, zgrzyt o mur.
  r.push(['thrust', () => { const d = buf(0.26); burst(d, 0, 0.13, 2200, 700, 0.5, 0.045, 1, 'bp', 0.022); burst(d, 0, 0.2, 520, 240, 0.7, 0.05, 0.8, 'lp', 0.02); return normalize(d, 0.45); }]);
  r.push(['knifespin', () => {
    const d = buf(0.72);
    // Każdy obrót to krótki szum powietrza i ciche dzwonienie pierścienia.
    for (let i = 0; i < 4; i++) {
      const at = i * 0.14 + i * i * 0.008, g = 0.75 + 0.1 * i;
      burst(d, at, 0.12, 1500, 3400, 0.45, 0.04, g, 'bp', 0.03);
      modes(d, at + 0.05, [[3350 + i * 60, 0.03, 0.16], [5480, 0.022, 0.1]], g);
    }
    return normalize(d, 0.42);
  }]);
  r.push(['flap', () => { const d = buf(0.2); click(d, 0, 2500, 0.9, 0.018); modes(d, 0, [[1880, 0.035, 0.4], [3240, 0.045, 0.45], [5350, 0.03, 0.25]]); click(d, 0.026, 3300, 0.4, 0.014); return normalize(d, 0.5); }]);
  r.push(['knifesnap', () => { const d = buf(0.24); burst(d, 0, 0.05, 2600, 5200, 0.4, 0.02, 0.4, 'bp', 0.012); click(d, 0.028, 2100, 1.2, 0.024); thump(d, 0.028, 420, 210, 0.006, 0.018, 0.5); modes(d, 0.028, [[3900, 0.05, 0.35], [6150, 0.04, 0.22]]); return normalize(d, 0.6); }]);
  r.push(['knifefold', () => { const d = buf(0.2); burst(d, 0, 0.05, 3600, 2200, 0.4, 0.02, 0.35, 'bp', 0.01); click(d, 0.03, 1500, 1, 0.022); modes(d, 0.03, [[2650, 0.03, 0.25]]); return normalize(d, 0.45); }]);
  r.push(['knifecatch', () => { const d = buf(0.18); thump(d, 0, 260, 130, 0.01, 0.025, 0.9); burst(d, 0, 0.09, 1500, 700, 0.7, 0.022, 0.8, 'bp'); return normalize(d, 0.5); }]);
  r.push(['knifewall', () => { const d = buf(0.4); burst(d, 0, 0.1, 5200, 3300, 0.35, 0.035, 0.7, 'bp', 0.004); modes(d, 0, [[2870, 0.09, 0.4], [4630, 0.07, 0.35], [7120, 0.05, 0.2]]); return normalize(d, 0.5); }]);
  r.push(['stab', () => { const d = buf(0.3); burst(d, 0, 0.18, 2600, 700, 0.5, 0.03, 1.2, 'bp'); thump(d, 0, 230, 90, 0.015, 0.05, 0.9); return normalize(d, 0.8); }]);
  r.push(['pin', () => { const d = buf(0.24); click(d, 0, 4200, 0.7, 0.03); modes(d, 0.05, [[5200, 0.06, 0.4], [7100, 0.05, 0.25]]); return normalize(d, 0.5); }]);
  r.push(['throw', () => { const d = buf(0.3); burst(d, 0, 0.26, 600, 1700, 0.5, 0.08, 1, 'bp', 0.06); return normalize(d, 0.45); }]);
  r.push(['bounce', () => { const d = buf(0.22); click(d, 0, 1650, 1, 0.03); modes(d, 0, [[2350, 0.05, 0.5], [3820, 0.04, 0.3]]); return normalize(d, 0.6); }]);
  for (const [k, [ring, dec, weight]] of Object.entries(CANS)) r.push([`bounce_${k}`, () => {
    const d = buf(0.3);
    thump(d, 0, 230 * weight + 90, 95, 0.01, 0.03, weight);
    burst(d, 0, 0.04, ring * 2.2, ring, 0.5, 0.006, 0.9);
    modes(d, 0, [[ring, dec, 0.55], [ring * 1.62, dec * 0.8, 0.4], [ring * 2.71, dec * 0.55, 0.25]]);
    return normalize(d, 0.6);
  }]);
  r.push(['bounce_molotov', () => { const d = buf(0.24); thump(d, 0, 330, 170, 0.008, 0.02, 0.6); modes(d, 0, [[2480, 0.035, 0.5], [3920, 0.05, 0.4], [6100, 0.03, 0.22]]); return normalize(d, 0.55); }]);
  // Koktajl: zapalniczka zamiast zawleczki.
  r.push(['pin_molotov', () => { const d = buf(0.55); click(d, 0, 3600, 0.5, 0.012); burst(d, 0.02, 0.05, 6800, 4200, 0.45, 0.014, 0.8, 'hp', 0.004); click(d, 0.16, 3400, 0.6, 0.012); burst(d, 0.18, 0.06, 7200, 4200, 0.45, 0.018, 1, 'hp', 0.004); burst(d, 0.23, 0.3, 700, 1300, 0.7, 0.09, 0.7, 'bp', 0.06); return normalize(d, 0.42); }]);
  // Łuska: na twardym podłożu dzwoni i podskakuje, na piasku tylko stuka.
  for (let i = 0; i < 3; i++) r.push([`shell_${i}`, () => {
    const d = buf(0.42);
    const f = rng.range(4300, 6200);
    for (let k = 0, at = 0, g = 1; k < 4; k++, at += rng.range(0.05, 0.1) * g, g *= 0.52) modes(d, at, [[f * rng.range(0.98, 1.03), 0.042, 0.6], [f * 1.46, 0.03, 0.36], [f * 2.1, 0.014, 0.16]], g);
    return normalize(d, 0.35);
  }]);
  r.push(['shell_soft', () => { const d = buf(0.14); burst(d, 0, 0.05, 2600, 1200, 0.5, 0.01, 0.7, 'bp', 0.001); modes(d, 0, [[4800, 0.008, 0.25]]); return normalize(d, 0.25); }]);
  r.push(['hull', () => { const d = buf(0.3); for (const [at, g] of [[0, 1], [0.09, 0.45], [0.15, 0.2]]) { burst(d, at, 0.03, 2400, 1300, 0.5, 0.006, g, 'bp', 0.001); modes(d, at, [[1420, 0.014, 0.4 * g], [2650, 0.01, 0.3 * g]]); } return normalize(d, 0.35); }]);
  // Pusty magazynek i upuszczona broń.
  r.push(['mag_hard', () => { const d = buf(0.5); for (const [at, g] of [[0, 1], [0.085, 0.5], [0.16, 0.24], [0.2, 0.14]]) { click(d, at, rng.range(1300, 1700), g, 0.022); modes(d, at, [[rng.range(700, 860), 0.03, 0.4 * g], [rng.range(1900, 2300), 0.035, 0.3 * g], [3650, 0.02, 0.18 * g]]); } thump(d, 0, 260, 140, 0.01, 0.024, 0.5); return normalize(d, 0.55); }]);
  r.push(['mag_soft', () => { const d = buf(0.3); thump(d, 0, 190, 95, 0.014, 0.034, 0.9); burst(d, 0, 0.12, 1500, 500, 0.6, 0.026, 0.8, 'lp'); click(d, 0.01, 1350, 0.35, 0.018); return normalize(d, 0.45); }]);
  r.push(['gun_drop', () => { const d = buf(0.75); for (const [at, g] of [[0, 1], [0.11, 0.62], [0.21, 0.34], [0.27, 0.2]]) { thump(d, at, 210, 100, 0.012, 0.04, g); click(d, at, rng.range(900, 1300), 1.1 * g, 0.034); modes(d, at, [[rng.range(560, 700), 0.05, 0.3 * g], [rng.range(1500, 1900), 0.055, 0.3 * g], [3100, 0.03, 0.16 * g]]); burst(d, at, 0.04, 3200, 1500, 0.5, 0.01, 0.6 * g); } return normalize(d, 0.75); }]);
  // Oporządzenie w biegu: klamry, taśmy i ładownice.
  for (let i = 0; i < 3; i++) r.push([`gear_${i}`, () => {
    const d = buf(0.24);
    burst(d, 0, 0.16, rng.range(1300, 1900), 900, 0.6, 0.045, 0.7, 'bp', 0.03);
    for (let k = 0; k < 3; k++) click(d, rng.range(0.02, 0.15), rng.range(2300, 4200), rng.range(0.1, 0.3), 0.012);
    return normalize(d, 0.3);
  }]);
  // Wróble na dachach: kilka krótkich ćwierknięć o opadającym tonie.
  for (let i = 0; i < 4; i++) r.push([`bird_${i}`, () => {
    const d = buf(1.1);
    const notes = rng.int(2, 6);
    for (let k = 0, at = 0.02; k < notes; k++, at += rng.range(0.11, 0.2)) {
      const f0 = rng.range(3400, 5200), bend = rng.range(-1900, 900), len = rng.range(0.035, 0.08), g = rng.range(0.4, 1);
      let ph = 0;
      for (let n = 0; n < len * SR; n++) {
        const u = n / (len * SR);
        ph += (TAU * (f0 + bend * u + 260 * Math.sin(u * 34))) / SR;
        d[Math.floor(at * SR) + n] += Math.sin(ph) * Math.sin(Math.PI * u) ** 2 * g;
      }
    }
    return normalize(d, 0.3);
  }]);
  r.push(['land', () => { const d = buf(0.25); thump(d, 0, 150, 62, 0.02, 0.05, 1.2); burst(d, 0, 0.15, 1300, 400, 0.7, 0.03, 0.9, 'lp'); return normalize(d, 0.8); }]);
  r.push(['jump', () => { const d = buf(0.18); burst(d, 0, 0.15, 900, 1500, 0.7, 0.04, 0.8, 'bp', 0.02); return normalize(d, 0.35); }]);
  r.push(['cloth', () => { const d = buf(0.22); burst(d, 0, 0.2, 1700, 1100, 0.8, 0.05, 0.8, 'bp', 0.04); return normalize(d, 0.3); }]);

  // Bomba
  r.push(['beep', () => tone([2093, 2100], 0.13, 0.09, 'square', 0.6)]);
  // Ostatnie dziesięć sekund: wyższy i krótszy sygnał, żeby od razu było słychać, że czasu brakuje.
  r.push(['beep_fast', () => tone([2637, 2648], 0.085, 0.06, 'square', 0.6)]);
  r.push(['key', () => tone([1244], 0.07, 0.05, 'square', 0.4)]);
  r.push(['armed', () => {
    const d = buf(1.05);
    let ph = 0;
    for (let i = 0; i < d.length; i++) {
      const t = i / SR;
      ph += (TAU * (1500 + 2100 * t * t)) / SR;
      d[i] = Math.tanh(Math.sin(ph) * 3) * Math.min(1, t / 0.01);
    }
    return normalize(d, 0.55);
  }]);
  r.push(['planted', () => {
    const d = buf(0.6);
    for (let i = 0; i < 3; i++) d.set(tone([1760 * (1 + i * 0.12)], 0.11, 0.08, 'square', 0.5), Math.floor(i * 0.13 * SR));
    return d;
  }]);
  r.push(['defuse', () => {
    const d = buf(0.5);
    click(d, 0, 2600, 0.8, 0.02);
    click(d, 0.12, 1900, 0.6, 0.02);
    burst(d, 0.18, 0.2, 3600, 2400, 0.4, 0.06, 0.4, 'bp', 0.02);
    click(d, 0.36, 3100, 0.7, 0.02);
    return normalize(d, 0.5);
  }]);

  // Interfejs i dżingle
  r.push(['ui_hover', () => tone([1480], 0.04, 0.012, 'sine', 0.22)]);
  r.push(['ui_click', () => { const d = buf(0.1); click(d, 0, 1500, 1, 0.016); thump(d, 0, 420, 240, 0.008, 0.018, 0.6); return normalize(d, 0.5); }]);
  // Kliknięcie krótkofalówki: otwarcie kanału i krótki szum.
  r.push(['ui_radio', () => { const d = buf(0.12); click(d, 0, 2100, 0.7, 0.01); click(d, 0.055, 1500, 0.5, 0.03); return normalize(d, 0.3); }]);
  r.push(['ui_ping', () => tone([1320, 1980], 0.22, 0.07, 'sine', 0.3)]);
  // Wyzwanie: dwa jasne dzwonki w górę.
  r.push(['ui_challenge', () => {
    const d = buf(0.8);
    modes(d, 0, [[784, 0.16, 0.5], [1568, 0.1, 0.2]]);
    modes(d, 0.12, [[1175, 0.26, 0.6], [2350, 0.16, 0.22], [3525, 0.08, 0.08]]);
    return normalize(d, 0.4);
  }]);
  // Medale za serie: każdy następny ma wyższy akord, dłuższy ogon i mocniejsze uderzenie.
  MEDAL_CHORDS.forEach((chord, i) => r.push([`ui_medal_${i + 2}`, () => {
    const d = buf(0.6 + i * 0.28);
    thump(d, 0, 210 - i * 22, 74 - i * 9, 0.018 + i * 0.006, 0.07 + i * 0.045, 0.7 + i * 0.25);
    burst(d, 0, 0.12 + i * 0.05, 5200, 2600, 0.5, 0.03 + i * 0.015, 0.22, 'bp', 0.001);
    chord.forEach((f, k) => modes(d, k * 0.055, [[f, 0.16 + i * 0.07, 0.5], [f * 2.01, 0.1 + i * 0.04, 0.2], [f * 3.02, 0.05, 0.08]]));
    return normalize(d, 0.42 + i * 0.09);
  }]));
  // Skrzynka: dwa zatrzaski, skrzypnięcie wieka i głuche oparcie o ścianę.
  r.push(['ui_crate', () => {
    const d = buf(0.55);
    click(d, 0, 2100, 0.9, 0.018);
    click(d, 0.09, 1800, 0.8, 0.02);
    burst(d, 0.16, 0.2, 700, 1500, 0.25, 0.07, 0.6, 'bp', 0.05);
    thump(d, 0.34, 170, 80, 0.015, 0.05, 1);
    click(d, 0.34, 900, 0.5, 0.03);
    return normalize(d, 0.5);
  }]);
  r.push(['ui_deny', () => tone([196, 208], 0.18, 0.08, 'square', 0.3)]);
  r.push(['buy', () => { const d = buf(0.34); click(d, 0, 1700, 0.9, 0.025); click(d, 0.08, 2300, 0.8, 0.02); modes(d, 0.12, [[2637, 0.07, 0.3], [3951, 0.06, 0.2]]); return normalize(d, 0.5); }]);
  r.push(['money', () => { const d = buf(0.3); modes(d, 0, [[2349, 0.06, 0.5]]); modes(d, 0.07, [[3136, 0.09, 0.5]]); return normalize(d, 0.3); }]);
  r.push(['win', () => sting([[146.8, 0], [220, 0.11], [293.7, 0.22], [370, 0.33], [440, 0.44]], 2.8, 2600)]);

  // Wiatr — pętla z płynnym przejściem końca w początek.
  r.push(['wind', () => loop(9, 2, (d) => {
    const a = new Svf();
    const b = new Svf();
    let g = 0;
    for (let i = 0; i < d.length; i++) {
      if ((i & 63) === 0) {
        const t = i / SR;
        g = 0.5 + 0.3 * Math.sin(t * 0.9) + 0.2 * Math.sin(t * 2.3 + 1);
        a.tune(260 + 240 * g, 0.55);
        b.tune(900 + 500 * g, 0.3);
      }
      const w = noise();
      a.step(w);
      b.step(w);
      d[i] = a.lp * (0.5 + g) + b.bp * 0.12 * g * g;
    }
  })]);
  // Ziarno z nazwy: dźwięk brzmi tak samo niezależnie od kolejności i liczby wątków.
  return r.map(([id, make]) => [id, () => {
    let h = 20260;
    for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    rng.reseed(h);
    return make();
  }]);
}

/** Pętla z płynnym przejściem końca w początek: `fill` dostaje bufor dłuższy o zakładkę. */
function loop(sec: number, overlap: number, fill: (d: Float32Array) => void): Float32Array {
  const n = Math.floor(SR * sec);
  const x = Math.floor(SR * overlap);
  const raw = new Float32Array(n + x);
  fill(raw);
  const d = raw.slice(0, n);
  for (let i = 0; i < x; i++) {
    const k = i / x;
    d[i] = raw[i] * Math.sqrt(k) + raw[n + i] * Math.sqrt(1 - k);
  }
  let m = 1e-6;
  for (const v of d) m = Math.max(m, Math.abs(v));
  for (let i = 0; i < n; i++) d[i] *= 0.5 / m;
  return d;
}

/** Dźwięki grane w pętli — koniec próbki łączy się z początkiem. */
export const LOOPS: readonly SoundId[] = ['wind', 'fire'];

/** Odpowiedź impulsowa pogłosu (stereo). */
export function impulse(dur: number, decay: number, lp0: number, lp1: number, pre: number): [Float32Array, Float32Array] {
  const mk = (): Float32Array => {
    const d = buf(dur);
    const s = new Svf();
    const o = Math.floor(pre * SR);
    for (let i = o; i < d.length; i++) {
      const t = (i - o) / SR;
      if ((i & 15) === 0) s.tune(lp1 + (lp0 - lp1) * Math.exp(-t * 3), 0.8);
      s.step(noise());
      d[i] = s.lp * Math.exp(-t / decay);
    }
    for (let k = 0; k < 7; k++) {
      const i = o + Math.floor(rng.range(0.004, 0.09) * SR);
      if (i < d.length) d[i] += rng.range(0.3, 0.8) * (rng.chance(0.5) ? 1 : -1);
    }
    let e = 0;
    for (const v of d) e += v * v;
    const k = 1 / Math.sqrt(e);
    for (let i = 0; i < d.length; i++) d[i] *= k;
    return d;
  };
  return [mk(), mk()];
}
