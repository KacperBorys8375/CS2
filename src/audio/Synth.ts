/** Synteza wszystkich dźwięków próbka po próbce. Wynik trafia do AudioBufferów — żadnych plików audio. */
import { Rng } from '../engine/math';
import type { GunId } from '../weapons/WeaponDefs';

export const SR = 44100;
const TAU = Math.PI * 2;
const rng = new Rng(20260);
const noise = (): number => rng.next() * 2 - 1;

/** Filtr zmiennostanowy (TPT) z modulowaną częstotliwością. */
class Svf {
  private a = 0;
  private b = 0;
  lp = 0;
  bp = 0;
  hp = 0;
  run(x: number, f: number, r: number): void {
    const g = Math.tan((Math.PI * Math.min(f, SR * 0.45)) / SR);
    const h = 1 / (1 + 2 * r * g + g * g);
    this.hp = (x - (2 * r + g) * this.a - this.b) * h;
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
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    s.run(noise(), f1 + (f0 - f1) * Math.exp(-t / (decay * 0.6)), res);
    d[o + i] += s[mode] * Math.exp(-t / decay) * Math.min(1, t / attack) * gain;
  }
}

/** Sinus ze zjazdem — „kopnięcie" basu. */
function thump(d: Float32Array, at: number, f0: number, f1: number, sweep: number, decay: number, gain: number): void {
  const o = Math.floor(at * SR);
  let ph = 0;
  for (let i = 0; o + i < d.length; i++) {
    const t = i / SR;
    const e = Math.exp(-t / decay);
    if (e < 0.0005) break;
    ph += (TAU * (f1 + (f0 - f1) * Math.exp(-t / sweep))) / SR;
    d[o + i] += Math.sin(ph) * e * Math.min(1, t / 0.0015) * gain;
  }
}

/** Suma tłumionych rezonansów — metal, drewno, dzwonki. */
function modes(d: Float32Array, at: number, list: [freq: number, decay: number, gain: number][], gain = 1): void {
  const o = Math.floor(at * SR);
  for (const [f, dec, g] of list) {
    const ph = rng.range(0, 1);
    for (let i = 0; o + i < d.length; i++) {
      const t = i / SR;
      const e = Math.exp(-t / dec);
      if (e < 0.001) break;
      d[o + i] += Math.sin(TAU * f * t + ph) * e * g * gain * Math.min(1, t / 0.0004);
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

const VOICES: Record<GunId, GunVoice> = {
  glock: { dur: 0.75, crack: [2600, 0.007, 0.9], body: [3400, 620, 0.042, 1.5], thump: [230, 88, 0.045, 0.75], mech: [2900, 0.3], tail: [900, 0.16, 0.2], drive: 2.0, peak: 0.72 },
  usp: { dur: 0.5, crack: [1400, 0.004, 0.25], body: [1500, 380, 0.036, 1.25], thump: [170, 92, 0.05, 0.55], mech: [3300, 0.5], tail: [520, 0.09, 0.12], drive: 1.4, peak: 0.5 },
  deagle: { dur: 1.35, crack: [1900, 0.011, 1.25], body: [2700, 300, 0.085, 1.7], thump: [165, 47, 0.13, 1.25], mech: [2100, 0.22], tail: [680, 0.34, 0.34], drive: 3.0, peak: 0.95 },
  mac10: { dur: 0.6, crack: [2200, 0.005, 0.7], body: [2300, 520, 0.036, 1.5], thump: [205, 95, 0.04, 0.7], mech: [1750, 0.6], tail: [760, 0.12, 0.16], drive: 2.2, peak: 0.66 },
  mp9: { dur: 0.55, crack: [3000, 0.005, 0.9], body: [3700, 800, 0.032, 1.35], thump: [245, 118, 0.034, 0.6], mech: [3700, 0.45], tail: [980, 0.11, 0.15], drive: 2.0, peak: 0.64 },
  ak47: { dur: 1.25, crack: [1700, 0.01, 1.2], body: [2500, 270, 0.072, 1.9], thump: [152, 50, 0.1, 1.25], mech: [1450, 0.42], tail: [640, 0.3, 0.32], drive: 3.2, peak: 0.88 },
  m4a4: { dur: 1.05, crack: [2700, 0.008, 1.15], body: [3700, 440, 0.055, 1.65], thump: [192, 68, 0.072, 0.95], mech: [2500, 0.35], tail: [860, 0.25, 0.27], drive: 2.6, peak: 0.82 },
  awp: { dur: 2.3, crack: [1500, 0.016, 1.8], body: [3100, 180, 0.105, 2.1], thump: [128, 34, 0.13, 1.5], mech: [1200, 0.14], tail: [520, 0.62, 0.42], drive: 3.4, peak: 1 },
};

function gunshot(v: GunVoice): Float32Array {
  const d = buf(v.dur);
  burst(d, 0, 0.05, v.crack[0] * 1.6, v.crack[0], 0.9, v.crack[1], v.crack[2] * 1.5, 'hp', 0.0002);
  burst(d, 0.0006, 0.5, v.body[0], v.body[1], 0.5, v.body[2], v.body[3], 'lp');
  burst(d, 0.0015, 0.3, v.body[0] * 0.42, v.body[1] * 0.8, 0.28, v.body[2] * 0.8, v.body[3] * 0.9, 'bp');
  thump(d, 0, v.thump[0], v.thump[1], 0.02, v.thump[2], v.thump[3]);
  drive(d, v.drive);
  // Nasycenie spłaszcza obwiednię — przywracamy uderzenie, żeby strzał był „trzaskiem", a nie szumem.
  const hit = 0.03 + v.body[2] * 0.5;
  for (let i = 0; i < d.length; i++) d[i] *= 0.38 + 0.62 * Math.exp(-i / SR / hit);
  // Odbicia od murów i ogon — to one dają „mięso" na otwartej przestrzeni.
  const refl: [number, number][] = [[0.021, 0.3], [0.037, 0.22], [0.058, 0.17], [0.09, 0.12], [0.137, 0.08]];
  const dry = d.slice(0, Math.floor(0.12 * SR));
  const lp = new Svf();
  for (const [t, g] of refl) {
    const o = Math.floor(t * SR);
    for (let i = 0; i < dry.length && o + i < d.length; i++) {
      lp.run(dry[i], v.tail[0] * 1.8, 0.8);
      d[o + i] += lp.lp * g * v.tail[2] * 2.4;
    }
  }
  burst(d, 0.012, v.dur, v.tail[0], v.tail[0] * 0.28, 0.75, v.tail[1], v.tail[2] * 1.25, 'lp', 0.02);
  click(d, 0.028, v.mech[0], v.mech[1] * 0.55, 0.022);
  click(d, 0.052, v.mech[0] * 0.82, v.mech[1] * 0.42, 0.018);
  return normalize(d, v.peak);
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

type StepMat = 'sand' | 'stone' | 'wood' | 'metal';
function footstep(mat: StepMat): Float32Array {
  const d = buf(0.28);
  const heel = 0;
  const toe = rng.range(0.055, 0.085);
  if (mat === 'sand') {
    for (let i = 0; i < 9; i++) burst(d, rng.range(0, 0.11), 0.05, rng.range(1800, 3800), 1300, 0.6, rng.range(0.006, 0.014), rng.range(0.2, 0.5));
    burst(d, heel, 0.12, 700, 240, 0.7, 0.03, 0.9, 'lp', 0.004);
    burst(d, toe, 0.12, 2600, 1100, 0.6, 0.028, 0.55, 'bp', 0.01);
  } else if (mat === 'stone') {
    burst(d, heel, 0.06, 2600, 900, 0.5, 0.009, 1.1);
    thump(d, heel, 190, 85, 0.012, 0.028, 0.75);
    burst(d, toe, 0.08, 3200, 1500, 0.6, 0.016, 0.45, 'bp', 0.003);
    burst(d, 0.01, 0.15, 1500, 700, 0.7, 0.04, 0.16);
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
    s.run(noise(), 5200 - 3300 * t, 0.16);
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
  for (const [f, at] of notes) {
    const o = Math.floor(at * SR);
    for (const det of [-0.35, 0, 0.4]) {
      let ph = rng.next();
      const s = new Svf();
      for (let i = 0; o + i < d.length; i++) {
        const t = i / SR;
        ph += (f + det) / SR;
        ph -= Math.floor(ph);
        s.run(ph * 2 - 1, 180 + bright * Math.exp(-t * 2.4), 0.5);
        d[o + i] += s.lp * Math.min(1, t / 0.012) * Math.exp(-t / 0.75) * 0.3;
      }
    }
    thump(d, at, f * 1.02, f * 0.5, 0.05, 0.25, 0.3);
  }
  return normalize(d, 0.7);
}

export type SoundId = string;

/** Lista generatorów; wywoływane po kawałku podczas ładowania, żeby nie blokować ekranu. */
export function recipes(): [SoundId, () => Float32Array][] {
  const r: [SoundId, () => Float32Array][] = [];
  for (const [id, v] of Object.entries(VOICES)) r.push([`shot_${id}`, () => gunshot(v)]);
  r.push(['explosion', () => explosion(2.4, false)], ['bomb', () => explosion(5, true)]);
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
    const d = buf(2.6);
    burst(d, 0, 0.15, 1900, 500, 0.5, 0.03, 1.6);
    const s = new Svf();
    for (let i = 0; i < d.length; i++) {
      const t = i / SR;
      s.run(noise(), 3400 - 900 * t, 0.8);
      d[i] += s.bp * 0.7 * Math.min(1, t / 0.12) * Math.exp(-t / 0.9);
    }
    return normalize(d, 0.6);
  }]);
  for (const mat of ['sand', 'stone', 'wood', 'metal'] as const) {
    for (let i = 0; i < 5; i++) r.push([`step_${mat}_${i}`, () => footstep(mat)]);
    for (let i = 0; i < 3; i++) r.push([`hit_${mat}_${i}`, () => impact(mat)]);
  }
  for (let i = 0; i < 3; i++) r.push([`rico_${i}`, ricochet], [`whizz_${i}`, whizz]);

  // „Dink": hełm dzwoni czysto i wysoko, goła głowa daje suchy trzask.
  r.push(['dink', () => {
    const d = buf(0.55);
    burst(d, 0, 0.02, 7500, 4500, 0.6, 0.0025, 1.3, 'hp', 0.0001);
    modes(d, 0, [[1865, 0.13, 0.75], [2790, 0.115, 0.7], [4180, 0.085, 0.55], [5630, 0.05, 0.36], [7420, 0.03, 0.2]]);
    thump(d, 0, 420, 190, 0.008, 0.022, 0.5);
    return normalize(d, 0.95);
  }]);
  r.push(['headshot', () => {
    const d = buf(0.35);
    burst(d, 0, 0.05, 3800, 1200, 0.5, 0.009, 1.5);
    burst(d, 0.006, 0.14, 900, 320, 0.6, 0.032, 1.3, 'lp');
    modes(d, 0, [[980, 0.03, 0.5], [2350, 0.045, 0.55], [3420, 0.03, 0.3]]);
    return normalize(drive(d, 1.6), 0.9);
  }]);
  r.push(['flesh', () => {
    const d = buf(0.22);
    thump(d, 0, 210, 80, 0.012, 0.035, 1);
    burst(d, 0, 0.12, 1300, 380, 0.6, 0.022, 1.1, 'lp');
    return normalize(d, 0.75);
  }]);
  r.push(['kevlar', () => {
    const d = buf(0.24);
    thump(d, 0, 260, 110, 0.01, 0.03, 0.9);
    burst(d, 0, 0.1, 2300, 900, 0.5, 0.014, 1.1);
    modes(d, 0, [[720, 0.025, 0.3], [1410, 0.02, 0.2]]);
    return normalize(d, 0.75);
  }]);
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
  r.push(['draw', () => { const d = buf(0.3); burst(d, 0, 0.16, 1500, 900, 0.7, 0.05, 0.6, 'bp', 0.03); click(d, 0.11, 2400, 0.6, 0.022); click(d, 0.16, 1500, 0.4, 0.025); return normalize(d, 0.45); }]);
  r.push(['knifedraw', () => { const d = buf(0.4); burst(d, 0, 0.2, 4200, 6800, 0.25, 0.09, 0.6, 'bp', 0.03); modes(d, 0.05, [[4100, 0.12, 0.3], [6230, 0.09, 0.2]]); return normalize(d, 0.4); }]);
  r.push(['dry', () => { const d = buf(0.08); click(d, 0, 2900, 1, 0.014); return normalize(d, 0.5); }]);
  r.push(['zoom', () => { const d = buf(0.14); click(d, 0, 3300, 0.8, 0.012); click(d, 0.05, 2500, 0.6, 0.014); return normalize(d, 0.4); }]);
  r.push(['swing', () => { const d = buf(0.24); burst(d, 0, 0.24, 900, 2600, 0.4, 0.07, 1, 'bp', 0.05); return normalize(d, 0.45); }]);
  r.push(['stab', () => { const d = buf(0.3); burst(d, 0, 0.18, 2600, 700, 0.5, 0.03, 1.2, 'bp'); thump(d, 0, 230, 90, 0.015, 0.05, 0.9); return normalize(d, 0.8); }]);
  r.push(['pin', () => { const d = buf(0.24); click(d, 0, 4200, 0.7, 0.03); modes(d, 0.05, [[5200, 0.06, 0.4], [7100, 0.05, 0.25]]); return normalize(d, 0.5); }]);
  r.push(['throw', () => { const d = buf(0.3); burst(d, 0, 0.26, 600, 1700, 0.5, 0.08, 1, 'bp', 0.06); return normalize(d, 0.45); }]);
  r.push(['bounce', () => { const d = buf(0.22); click(d, 0, 1650, 1, 0.03); modes(d, 0, [[2350, 0.05, 0.5], [3820, 0.04, 0.3]]); return normalize(d, 0.6); }]);
  r.push(['shell', () => { const d = buf(0.3); modes(d, 0, [[5200, 0.04, 0.6], [7300, 0.03, 0.4]]); modes(d, 0.07, [[5400, 0.03, 0.3], [7500, 0.02, 0.2]]); modes(d, 0.12, [[5100, 0.03, 0.15]]); return normalize(d, 0.35); }]);
  r.push(['land', () => { const d = buf(0.25); thump(d, 0, 150, 62, 0.02, 0.05, 1.2); burst(d, 0, 0.15, 1300, 400, 0.7, 0.03, 0.9, 'lp'); return normalize(d, 0.8); }]);
  r.push(['jump', () => { const d = buf(0.18); burst(d, 0, 0.15, 900, 1500, 0.7, 0.04, 0.8, 'bp', 0.02); return normalize(d, 0.35); }]);
  r.push(['cloth', () => { const d = buf(0.22); burst(d, 0, 0.2, 1700, 1100, 0.8, 0.05, 0.8, 'bp', 0.04); return normalize(d, 0.3); }]);

  // Bomba
  r.push(['beep', () => tone([2093, 2100], 0.13, 0.09, 'square', 0.6)]);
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
  r.push(['ui_deny', () => tone([196, 208], 0.18, 0.08, 'square', 0.3)]);
  r.push(['buy', () => { const d = buf(0.34); click(d, 0, 1700, 0.9, 0.025); click(d, 0.08, 2300, 0.8, 0.02); modes(d, 0.12, [[2637, 0.07, 0.3], [3951, 0.06, 0.2]]); return normalize(d, 0.5); }]);
  r.push(['money', () => { const d = buf(0.3); modes(d, 0, [[2349, 0.06, 0.5]]); modes(d, 0.07, [[3136, 0.09, 0.5]]); return normalize(d, 0.3); }]);
  r.push(['go', () => { const d = buf(0.5); modes(d, 0, [[880, 0.07, 0.6], [1760, 0.05, 0.2]]); modes(d, 0.14, [[1175, 0.12, 0.7], [2350, 0.07, 0.2]]); burst(d, 0, 0.3, 2400, 1800, 0.6, 0.1, 0.12); return normalize(d, 0.45); }]);
  r.push(['tick', () => tone([1046], 0.07, 0.03, 'sine', 0.35)]);
  r.push(['win', () => sting([[146.8, 0], [220, 0.11], [293.7, 0.22], [370, 0.33], [440, 0.44]], 2.8, 2600)]);
  r.push(['lose', () => sting([[146.8, 0], [174.6, 0.14], [138.6, 0.42], [110, 0.7]], 2.8, 900)]);
  r.push(['matchwin', () => sting([[146.8, 0], [220, 0.12], [293.7, 0.24], [370, 0.36], [440, 0.48], [587.3, 0.72], [740, 0.96]], 4.2, 3200)]);

  // Wiatr — pętla z płynnym przejściem końca w początek.
  r.push(['wind', () => {
    const n = SR * 9;
    const x = SR * 2;
    const raw = new Float32Array(n + x);
    const a = new Svf();
    const b = new Svf();
    for (let i = 0; i < raw.length; i++) {
      const t = i / SR;
      const g = 0.5 + 0.3 * Math.sin(t * 0.9) + 0.2 * Math.sin(t * 2.3 + 1);
      const w = noise();
      a.run(w, 260 + 240 * g, 0.55);
      b.run(w, 900 + 500 * g, 0.3);
      raw[i] = a.lp * (0.5 + g) + b.bp * 0.12 * g * g;
    }
    const d = raw.slice(0, n);
    for (let i = 0; i < x; i++) {
      const k = i / x;
      d[i] = raw[i] * Math.sqrt(k) + raw[n + i] * Math.sqrt(1 - k);
    }
    let m = 1e-6;
    for (const v of d) m = Math.max(m, Math.abs(v));
    for (let i = 0; i < n; i++) d[i] *= 0.5 / m;
    return d;
  }]);
  return r;
}

/** Odpowiedź impulsowa pogłosu (stereo). */
export function impulse(dur: number, decay: number, lp0: number, lp1: number, pre: number): [Float32Array, Float32Array] {
  const mk = (): Float32Array => {
    const d = buf(dur);
    const s = new Svf();
    const o = Math.floor(pre * SR);
    for (let i = o; i < d.length; i++) {
      const t = (i - o) / SR;
      s.run(noise(), lp1 + (lp0 - lp1) * Math.exp(-t * 3), 0.8);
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
