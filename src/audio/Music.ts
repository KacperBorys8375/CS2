/**
 * Muzyka menu i rund: krótkie utwory liczone nuta po nucie, tak jak reszta dźwięków. Wszystkie są w d-moll i w tempie
 * 96 uderzeń na minutę, więc takt trwa równe 2,5 s: cztery takty to dziesięć sekund odliczania, sześć to faza zakupów.
 */
import { Rng } from '../engine/math';

/** Muzyka nie ma nic powyżej 10 kHz, więc wystarcza połowa próbkowania i połowa pamięci. */
export const MUSIC_SR = 22050;
export const BAR = 2.5;
const BEAT = BAR / 4;
const TAU = Math.PI * 2;
/** Tyle wybrzmiewa pogłos za końcem utworu. */
const TAIL = 2.6;

export type CueId = 'menu' | 'intro' | 'freeze' | 'action' | 'bomb' | 'ten' | 'win' | 'lose' | 'mvp' | 'death' | 'victory' | 'defeat';
export type Stereo = [Float32Array, Float32Array];

interface CueDef {
  bars: number;
  /** Koniec przechodzi płynnie w początek. */
  loop?: boolean;
  /** Pogłos: 0 = sucho. */
  room: number;
  peak: number;
  play: (s: Stage) => void;
}

/** Nuta zapisana po angielsku, np. `D3`, `Bb2`, `C#4`. */
function hz(note: string): number {
  const m = /^([A-G])([#b]?)(\d)$/.exec(note)!;
  const semi = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[m[1]]! + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  return 440 * 2 ** ((semi + (Number(m[3]) - 4) * 12 - 9) / 12);
}

/** Filtr zmiennostanowy; ten sam co w `Synth`, tylko dla tego próbkowania. */
class Filter {
  private a = 0;
  private b = 0;
  private g = 0;
  private h = 0;
  private r = 0;
  bp = 0;
  hp = 0;
  tune(f: number, r: number): void {
    this.g = Math.tan((Math.PI * Math.min(f, MUSIC_SR * 0.45)) / MUSIC_SR);
    this.r = 2 * r;
    this.h = 1 / (1 + this.r * this.g + this.g * this.g);
  }
  lp(x: number): number {
    this.hp = (x - (this.r + this.g) * this.a - this.b) * this.h;
    this.bp = this.g * this.hp + this.a;
    this.a = this.g * this.hp + this.bp;
    const y = this.g * this.bp + this.b;
    this.b = this.g * this.bp + y;
    return y;
  }
}

/** Orkiestra: instrumenty dopisują się do dwóch kanałów. Czas podawany jest w uderzeniach. */
class Stage {
  readonly out: Stereo;
  constructor(sec: number, readonly rng: Rng) {
    const n = Math.ceil(sec * MUSIC_SR);
    this.out = [new Float32Array(n), new Float32Array(n)];
  }

  private put(at: number, len: number, pan: number, gen: (i: number, t: number) => number): void {
    const [l, r] = this.out;
    const o = Math.floor(at * MUSIC_SR);
    const n = Math.min(l.length - o, Math.floor(len * MUSIC_SR));
    const gl = Math.cos((pan + 1) * Math.PI * 0.25) * 1.2, gr = Math.sin((pan + 1) * Math.PI * 0.25) * 1.2;
    for (let i = 0; i < n; i++) {
      const x = gen(i, i / MUSIC_SR);
      l[o + i] += x * gl;
      r[o + i] += x * gr;
    }
  }

  /** Smyczkowa plama: po dwie rozstrojone piły na nutę, każda z innej strony. */
  pad(notes: string[], beat: number, beats: number, gain: number, bright = 700, rise = 1.1): void {
    const len = beats * BEAT, end = len + 1.1;
    notes.forEach((note, k) => {
      for (const side of [-1, 1]) {
        const f = hz(note) * (1 + side * 0.0028), flt = new Filter();
        let ph = this.rng.next();
        this.put(beat * BEAT, end, side * (0.35 + 0.12 * k), (i, t) => {
          const env = Math.min(1, t / rise) * (t > len ? Math.max(0, 1 - (t - len) / 1.1) ** 2 : 1);
          if ((i & 31) === 0) flt.tune(bright * (0.55 + 0.45 * env) * (1 + 0.12 * Math.sin(t * 0.9 + k)), 0.6);
          ph += f / MUSIC_SR;
          ph -= Math.floor(ph);
          return flt.lp(ph * 2 - 1) * env * gain;
        });
      }
    });
  }

  /** Bas: piła z podbiciem oktawę niżej i filtrem zamykającym się po ataku. */
  bass(note: string, beat: number, beats: number, gain: number, cut = 420): void {
    const f = hz(note), flt = new Filter(), len = beats * BEAT;
    let ph = 0;
    this.put(beat * BEAT, len + 0.06, 0, (i, t) => {
      if ((i & 15) === 0) flt.tune(90 + cut * Math.exp(-t / 0.11), 0.4);
      ph += f / MUSIC_SR;
      const saw = (ph - Math.floor(ph)) * 2 - 1;
      const env = Math.min(1, t / 0.004) * (t > len ? Math.max(0, 1 - (t - len) / 0.06) : 1) * (0.55 + 0.45 * Math.exp(-t / 0.18));
      return (flt.lp(saw) * 0.8 + Math.sin(TAU * f * t) * 0.6) * env * gain;
    });
  }

  /** Krótka szarpana nuta z trzema cichnącymi echami po przeciwnych stronach. */
  pluck(note: string, beat: number, gain: number, bright = 2600, decay = 0.22): void {
    const f = hz(note);
    [1, 0.42, 0.2, 0.09].forEach((g, k) => {
      const flt = new Filter();
      let ph = 0;
      this.put((beat + k * 0.75) * BEAT, decay * 6, k === 0 ? 0 : k % 2 ? -0.7 : 0.7, (i, t) => {
        if ((i & 15) === 0) flt.tune(200 + bright * Math.exp(-t / (decay * 0.45)), 0.45);
        ph += f / MUSIC_SR;
        const x = ph - Math.floor(ph);
        return flt.lp(x * 2 - 1 + (x < 0.5 ? 0.5 : -0.5)) * Math.min(1, t / 0.003) * Math.exp(-t / decay) * gain * g;
      });
    });
  }

  /** Blacha: jasność rośnie razem z głośnością, stąd wrażenie „otwierania się” akordu. */
  brass(notes: string[], beat: number, beats: number, gain: number, bright = 1900): void {
    const len = beats * BEAT;
    notes.forEach((note, k) => {
      for (const det of [-0.004, 0.0035]) {
        const f = hz(note) * (1 + det), flt = new Filter();
        let ph = this.rng.next();
        this.put(beat * BEAT, len + 0.5, det * 90 + (k - notes.length / 2) * 0.12, (i, t) => {
          const env = Math.min(1, t / 0.07) * (0.72 + 0.28 * Math.exp(-t / 0.3)) * (t > len ? Math.max(0, 1 - (t - len) / 0.5) ** 2 : 1);
          if ((i & 15) === 0) flt.tune(180 + bright * env * env * (0.6 + 0.4 * Math.exp(-t / 0.5)), 0.5);
          ph += f / MUSIC_SR;
          ph -= Math.floor(ph);
          return flt.lp(ph * 2 - 1) * env * gain;
        });
      }
    });
  }

  /** Duży bęben: opadający ton i uderzenie w naciąg. */
  drum(beat: number, gain: number, f0 = 128, f1 = 46, decay = 0.3, pan = 0): void {
    const flt = new Filter();
    flt.tune(900, 0.7);
    let ph = 0;
    this.put(beat * BEAT, decay * 6, pan, (_, t) => {
      ph += (f1 + (f0 - f1) * Math.exp(-t / 0.035)) / MUSIC_SR;
      return (Math.sin(TAU * ph) * Math.exp(-t / decay) + flt.lp(this.rng.next() * 2 - 1) * Math.exp(-t / 0.03) * 1.1) * Math.min(1, t / 0.0015) * gain;
    });
  }

  /** Krótki szum: talerz (`cut` wysoko) albo werbel (`cut` nisko). */
  hiss(beat: number, gain: number, cut = 6500, decay = 0.03, pan = 0.25): void {
    const flt = new Filter();
    flt.tune(cut, 0.5);
    this.put(beat * BEAT, decay * 7, pan, (_, t) => {
      flt.lp(this.rng.next() * 2 - 1);
      return (cut > 4000 ? flt.hp : flt.bp) * Math.exp(-t / decay) * gain;
    });
  }

  /** Tyknięcie zegara. */
  tick(beat: number, gain: number, f = 2300): void {
    this.put(beat * BEAT, 0.09, 0, (_, t) => (Math.sin(TAU * f * t) + 0.5 * Math.sin(TAU * f * 1.51 * t)) * Math.exp(-t / 0.011) * Math.min(1, t / 0.0005) * gain);
  }

  /** Narastający szum przed mocnym wejściem; urywa się w chwili `beat`. */
  rise(beat: number, beats: number, gain: number): void {
    const len = beats * BEAT;
    for (const side of [-0.7, 0.7]) {
      const flt = new Filter();
      this.put((beat - beats) * BEAT, len, side, (i, t) => {
        const k = t / len;
        if ((i & 31) === 0) flt.tune(300 + 5200 * k * k, 0.35);
        flt.lp(this.rng.next() * 2 - 1);
        return flt.bp * k ** 2.4 * Math.min(1, (len - t) / 0.02) * gain;
      });
    }
  }
}

/** Ósemki basu z akcentem na mocnych częściach taktu. */
function pulse(s: Stage, note: string, bar: number, bars: number, gain: number, cut = 420): void {
  for (let i = 0; i < bars * 8; i++) s.bass(note, bar * 4 + i * 0.5, 0.36, gain * (i % 8 === 0 ? 1.2 : i % 2 ? 0.62 : 0.85), cut);
}

const Dm = ['D3', 'F3', 'A3'], Bb = ['D3', 'F3', 'Bb3'], Gm = ['D3', 'G3', 'Bb3'], Asus = ['D3', 'E3', 'A3'], A = ['C#3', 'E3', 'A3'], F = ['C3', 'F3', 'A3'];

export const CUES: Record<CueId, CueDef> = {
  /** Spokojny motyw menu: osiem taktów samych smyczków, osiem z pulsem i melodią. */
  menu: { bars: 16, loop: true, room: 0.34, peak: 0.6, play: (s) => {
    [[Dm, 'D2'], [Bb, 'Bb1'], [Gm, 'G1'], [Asus, 'A1'], [Dm, 'D2'], [F, 'F1'], [Gm, 'G1'], [A, 'A1']].forEach(([chord, root], i) => {
      s.pad(chord as string[], i * 8, 8, 0.075, i < 4 ? 520 : 760, 1.6);
      s.bass(root as string, i * 8, 7.6, 0.17, 160);
      s.drum(i * 8, 0.4);
      s.drum(i * 8 + 6.5, 0.18, 110, 52, 0.2, -0.3);
      if (i >= 4) pulse(s, root as string, i * 2, 2, 0.12, 300);
    });
    const tune: [string, number][] = [['A4', 0], ['D5', 1.5], ['E5', 3], ['F5', 4], ['E5', 6], ['C5', 8], ['A4', 9.5], ['F4', 11], ['G4', 12], ['A4', 14], ['Bb4', 16], ['D5', 17.5], ['F5', 19], ['E5', 20], ['D5', 22], ['C#5', 24], ['E5', 25.5], ['A5', 27], ['G5', 28], ['E5', 30]];
    for (const [n, b] of tune) s.pluck(n, 32 + b, 0.1, 1500, 0.3);
    for (const [n, b] of tune) if (b % 4 === 0) s.pluck(n, b, 0.05, 900, 0.42);
    for (let b = 32; b < 64; b++) s.hiss(b + 0.5, 0.018, 7000, 0.025, b % 2 ? 0.5 : -0.5);
  } },
  /** Prezentacja drużyny: bęben na każde nazwisko i mocne wejście pod koniec. */
  intro: { bars: 2.6, room: 0.3, peak: 0.85, play: (s) => {
    s.pad(Dm, 0, 10, 0.09, 900, 1.4);
    s.bass('D1', 0, 10, 0.3, 220);
    for (let i = 0; i < 6; i++) s.drum(i * 1.6, 0.6 + 0.07 * i, 130, 48, 0.34);
    for (let i = 0; i < 8; i++) s.drum(6.4 + i * 0.25, 0.16 + i * 0.045, 190, 90, 0.1, i % 2 ? 0.4 : -0.4);
    s.rise(8.4, 5, 0.32);
    s.brass(['D2', 'A2', 'D3', 'F3'], 8.4, 1.7, 0.16);
    s.drum(8.4, 1.1, 140, 38, 0.6);
  } },
  /** Zakupy: cichy puls, który w ostatnich dwóch taktach się rozpędza. */
  freeze: { bars: 6, room: 0.2, peak: 0.55, play: (s) => {
    s.pad(Dm, 0, 8, 0.05, 480);
    s.pad(Bb, 8, 8, 0.055, 560);
    s.pad(Asus, 16, 8, 0.07, 900);
    pulse(s, 'D2', 0, 2, 0.13, 260);
    pulse(s, 'Bb1', 2, 2, 0.15, 320);
    pulse(s, 'A1', 4, 2, 0.19, 520);
    for (let b = 0; b < 24; b++) s.hiss(b + 0.5, 0.02 + b * 0.0012, 7000, 0.022, b % 2 ? 0.4 : -0.4);
    for (let b = 0; b < 24; b += 4) s.drum(b, 0.34 + b * 0.012);
    for (let i = 0; i < 16; i++) s.drum(20 + i * 0.25, 0.06 + i * 0.016, 200, 95, 0.09, i % 2 ? 0.5 : -0.5);
    s.rise(24, 6, 0.3);
  } },
  /** Pierwsze sekundy rundy: pełny rytm, który sam cichnie, żeby odsłonić kroki. */
  action: { bars: 4, room: 0.18, peak: 0.7, play: (s) => {
    s.brass(['D2', 'A2', 'D3'], 0, 2.4, 0.15, 1500);
    s.drum(0, 1.15, 140, 38, 0.55);
    s.hiss(0, 0.16, 5200, 0.42, 0);
    for (let bar = 0; bar < 4; bar++) {
      const fade = [1, 0.8, 0.52, 0.24][bar];
      for (const [b, g] of [[0, 0.8], [0.75, 0.4], [1.5, 0.62], [2.5, 0.7], [3.25, 0.4]]) if (bar || b) s.drum(bar * 4 + b, g * fade, 126, 48, 0.22);
      for (const b of [1, 3]) s.hiss(bar * 4 + b, 0.2 * fade, 1500, 0.075, 0);
      for (let i = 0; i < 16; i++) s.hiss(bar * 4 + i * 0.25, (i % 4 === 2 ? 0.055 : 0.026) * fade, 7200, 0.02, i % 2 ? 0.4 : -0.4);
      pulse(s, bar === 2 ? 'Bb1' : 'D2', bar, 1, 0.2 * fade, 560);
    }
  } },
  /** Bomba tyka: niespokojny, zapętlony puls z dysonansem. */
  bomb: { bars: 4, loop: true, room: 0.2, peak: 0.5, play: (s) => {
    pulse(s, 'D2', 0, 2, 0.17, 380);
    pulse(s, 'Eb2', 2, 1, 0.17, 420);
    pulse(s, 'D2', 3, 1, 0.17, 380);
    s.pad(['D3', 'Eb3', 'A3'], 0, 8, 0.045, 620);
    s.pad(['D3', 'Ab3', 'Bb3'], 8, 8, 0.05, 700);
    for (let b = 0; b < 16; b += 2) s.drum(b, b % 4 ? 0.24 : 0.46);
    for (let i = 0; i < 32; i++) s.hiss(i * 0.5, i % 2 ? 0.032 : 0.016, 6800, 0.02, i % 4 < 2 ? 0.5 : -0.5);
    for (const [n, b] of [['D5', 2], ['Eb5', 6], ['D5', 10], ['Ab4', 13.5], ['A4', 14]] as const) s.pluck(n, b, 0.055, 1700, 0.24);
  } },
  /** Ostatnie dziesięć sekund: zegar coraz gęstszy i narastający klaster. */
  ten: { bars: 4, room: 0.16, peak: 0.72, play: (s) => {
    s.pad(['D3', 'Eb3'], 0, 16, 0.05, 700, 4);
    s.pad(['A3', 'Bb3', 'D4'], 8, 8, 0.05, 1300, 3.5);
    for (let i = 0; i < 16; i++) s.tick(i, 0.2 + i * 0.008);
    for (let i = 0; i < 16; i++) s.tick(8 + i * 0.5, 0.1 + i * 0.006, 2900);
    for (let i = 0; i < 16; i++) s.drum(12 + i * 0.25, 0.12 + i * 0.03, 190, 84, 0.11, i % 2 ? 0.4 : -0.4);
    for (let b = 0; b < 16; b += b < 8 ? 2 : 1) s.drum(b, 0.42 + b * 0.02);
    pulse(s, 'D2', 0, 4, 0.16, 420);
    s.rise(16, 9, 0.34);
  } },
  win: { bars: 2.6, room: 0.3, peak: 0.8, play: (s) => {
    s.brass(['D2', 'D3', 'F3', 'A3'], 0, 1.4, 0.14);
    s.brass(['F2', 'C3', 'F3', 'A3'], 1.5, 0.9, 0.13);
    s.brass(['G2', 'D3', 'G3', 'Bb3'], 2.5, 1.4, 0.14, 2100);
    s.brass(['D2', 'A2', 'D3', 'F#3', 'A3', 'D4'], 4, 4, 0.125, 2500);
    for (const [b, g] of [[0, 1], [1.5, 0.6], [2.5, 0.75], [3.5, 0.4], [3.75, 0.5], [4, 1.15]]) s.drum(b, g, 135, 42, 0.42);
    s.hiss(4, 0.14, 5200, 0.5, 0);
    s.rise(4, 2, 0.2);
  } },
  lose: { bars: 3, room: 0.34, peak: 0.7, play: (s) => {
    s.brass(['D2', 'A2', 'D3', 'F3'], 0, 2.4, 0.13, 1100);
    s.brass(['Bb1', 'F2', 'Bb2', 'D3'], 2.5, 2.4, 0.13, 900);
    s.brass(['G1', 'D2', 'G2', 'Bb2'], 5, 4.6, 0.14, 700);
    for (const [b, g] of [[0, 0.9], [2.5, 0.7], [5, 0.95]]) s.drum(b, g, 118, 36, 0.6);
    s.pad(['G2', 'D3', 'Bb3'], 5, 6, 0.05, 520);
  } },
  /** Gracz jest MVP rundy. */
  mvp: { bars: 3.4, room: 0.3, peak: 0.82, play: (s) => {
    [[['D2', 'A2', 'D3', 'F3'], 0, 2], [['Bb1', 'F2', 'Bb2', 'D3'], 2, 2], [['F2', 'C3', 'F3', 'A3'], 4, 2], [['C2', 'G2', 'C3', 'E3'], 6, 2], [['D2', 'A2', 'D3', 'F#3'], 8, 4]].forEach(([n, b, l]) => s.brass(n as string[], b as number, (l as number) - 0.15, 0.11, 1700));
    for (const [n, b] of [['A4', 0], ['D5', 0.75], ['F5', 1.5], ['F5', 2], ['D5', 2.75], ['Bb4', 3.5], ['C5', 4], ['F5', 4.75], ['A5', 5.5], ['G5', 6], ['E5', 6.75], ['G5', 7.5], ['F#5', 8], ['A5', 8.75], ['D6', 9.5]] as const) s.pluck(n, b, 0.14, 3000, 0.3);
    for (let i = 0; i < 16; i++) s.drum(i * 0.5, i % 4 === 0 ? 0.85 : i % 4 === 3 ? 0.45 : 0.24, 130, 46, 0.2);
    for (let i = 0; i < 4; i++) s.hiss(1 + i * 2, 0.2, 1500, 0.08, 0);
    s.drum(8, 1.15, 140, 38, 0.6);
    s.hiss(8, 0.16, 5200, 0.55, 0);
  } },
  /** Kamera śmierci: głuche uderzenie i niski, zawieszony ton. */
  death: { bars: 2.4, room: 0.4, peak: 0.5, play: (s) => {
    s.drum(0, 1, 105, 32, 0.75);
    s.bass('D1', 0, 7, 0.3, 120);
    s.pad(['D2', 'A2', 'Eb3'], 0, 7, 0.08, 420, 0.7);
    s.pluck('Eb4', 1, 0.06, 700, 0.5);
    s.pluck('D4', 2.5, 0.06, 700, 0.6);
  } },
  victory: { bars: 6, room: 0.32, peak: 0.85, play: (s) => {
    [[['D2', 'A2', 'D3', 'F3'], 'D2'], [['Bb1', 'F2', 'Bb2', 'D3'], 'Bb1'], [['F2', 'C3', 'F3', 'A3'], 'F1'], [['C2', 'G2', 'C3', 'E3'], 'C2'], [['Bb1', 'F2', 'D3', 'F3'], 'Bb1']].forEach(([n, root], i) => {
      s.brass(n as string[], i * 4, 3.7, 0.095, 1500 + i * 130);
      s.pad(n as string[], i * 4, 4, 0.04, 900, 0.5);
      pulse(s, root as string, i, 1, 0.14, 460);
      for (const [b, g] of [[0, 0.9], [1.5, 0.4], [2, 0.55], [3.5, 0.42]]) s.drum(i * 4 + b, g, 130, 44, 0.26);
      for (const b of [1, 3]) s.hiss(i * 4 + b, 0.15, 1500, 0.08, 0);
    });
    const tune: [string, number][] = [['A4', 0], ['D5', 1], ['E5', 2], ['F5', 3], ['F5', 4], ['E5', 5.5], ['D5', 6], ['C5', 8], ['F5', 9], ['G5', 10], ['A5', 11], ['G5', 12], ['E5', 13.5], ['C5', 14], ['D5', 16], ['F5', 17], ['A5', 18], ['C6', 19], ['D6', 20]];
    for (const [n, b] of tune) s.pluck(n, b, 0.14, 3000, 0.34);
    s.brass(['D2', 'A2', 'D3', 'F#3', 'A3'], 20, 4.5, 0.11, 2400);
    s.drum(20, 1.2, 140, 36, 0.7);
    s.hiss(20, 0.16, 5200, 0.6, 0);
    s.rise(20, 4, 0.22);
  } },
  defeat: { bars: 5, room: 0.38, peak: 0.7, play: (s) => {
    ([[['D2', 'A2', 'F3'], 0], [['C2', 'G2', 'E3'], 4], [['Bb1', 'F2', 'D3'], 8], [['A1', 'E2', 'C#3'], 12]] as [string[], number][]).forEach(([n, b]) => {
      s.pad(n, b, 4, 0.11, 640, 0.6);
      s.brass(n, b, 3.4, 0.05, 700);
      s.drum(b, 0.7, 112, 36, 0.55);
    });
    for (const [n, b] of [['A4', 0.5], ['F4', 2], ['G4', 4.5], ['E4', 6], ['F4', 8.5], ['D4', 10], ['E4', 12.5], ['C#4', 14], ['D4', 16]] as const) s.pluck(n, b, 0.1, 1200, 0.5);
    s.pad(['D2', 'A2', 'D3'], 16, 3, 0.1, 460, 0.4);
    s.drum(16, 0.8, 105, 32, 0.8);
  } },
};

/** Pogłos z czterech grzebieni i dwóch filtrów wszechprzepustowych; kanały mają inne opóźnienia, stąd szerokość. */
function reverb(d: Float32Array, side: number, wet: number): void {
  const sum = new Float32Array(d.length);
  for (const ms of [29.7, 37.1, 41.1, 43.7]) {
    const n = Math.floor(((ms + side * 1.3) * MUSIC_SR) / 1000), ring = new Float32Array(n);
    const fb = 0.001 ** (n / MUSIC_SR / 1.9);
    let lp = 0;
    for (let i = 0, k = 0; i < d.length; i++, k = k + 1 === n ? 0 : k + 1) {
      const y = ring[k];
      lp += (y - lp) * 0.55;
      ring[k] = d[i] + lp * fb;
      sum[i] += y;
    }
  }
  for (const ms of [5, 1.7]) {
    const n = Math.floor((ms * MUSIC_SR) / 1000), ring = new Float32Array(n);
    for (let i = 0, k = 0; i < sum.length; i++, k = k + 1 === n ? 0 : k + 1) {
      const y = ring[k] - 0.7 * sum[i];
      ring[k] = sum[i] + 0.7 * y;
      sum[i] = y;
    }
  }
  for (let i = 0; i < d.length; i++) d[i] += sum[i] * wet * 0.4;
}

export const cueLength = (id: CueId): number => CUES[id].bars * BAR;

/** Liczy cały utwór. Pętla dostaje wybrzmienie końca doklejone do początku, więc szwu nie słychać. */
export function renderCue(id: CueId): Stereo {
  const def = CUES[id];
  const len = Math.round(cueLength(id) * MUSIC_SR);
  let seed = 20260;
  for (const c of id) seed = (seed * 31 + c.charCodeAt(0)) >>> 0;
  const s = new Stage(cueLength(id) + TAIL, new Rng(seed));
  def.play(s);
  let peak = 1e-6;
  const out = s.out.map((full, side) => {
    reverb(full, side, def.room);
    const d = def.loop ? full.slice(0, len) : full;
    if (def.loop) for (let i = len; i < full.length; i++) d[i - len] += full[i];
    for (let i = 0; i < d.length; i++) {
      // Łagodne nasycenie zamiast przesterowania na mocnych wejściach.
      d[i] = Math.tanh(d[i] * 1.15);
      peak = Math.max(peak, Math.abs(d[i]));
    }
    return d;
  }) as Stereo;
  const fade = MUSIC_SR * 0.4;
  for (const d of out) for (let i = 0; i < d.length; i++) d[i] *= (def.peak / peak) * (def.loop ? 1 : Math.min(1, (d.length - 1 - i) / fade));
  return out;
}
