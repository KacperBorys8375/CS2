import { describe, expect, it } from 'vitest';
import { CUES, MUSIC_SR, cueLength, renderCue, type CueId } from '../src/audio/Music';
import { cueOf } from '../src/audio/Score';
import { RANGES, loudness } from '../src/audio/range';
import { HIT_TAKES, LOOPS, SHOT_TAKES, SR, impulse, recipes, take } from '../src/audio/Synth';
import { RELOAD_FOLEY } from '../src/audio/foley';
import { U } from '../src/physics/PlayerMovement';
import { BOMB_TIME, INTRO_TIME } from '../src/state/Match';
import { GUNS } from '../src/weapons/WeaponDefs';
import { puppetMatch, run } from './helpers';

const bank = new Map(recipes().map(([id, make]) => [id, make()]));
const rms = (d: Float32Array, from = 0, to = d.length / SR): number => {
  let s = 0;
  const a = Math.floor(from * SR);
  const b = Math.min(d.length, Math.floor(to * SR));
  for (let i = a; i < b; i++) s += d[i] * d[i];
  return Math.sqrt(s / Math.max(1, b - a));
};
/** Zgrubna jasność barwy: częstość przejść przez zero (Hz) w pierwszych 60 ms. */
const brightness = (d: Float32Array): number => {
  let n = 0;
  const len = Math.min(d.length, SR * 0.06);
  for (let i = 1; i < len; i++) if (d[i] >= 0 !== d[i - 1] >= 0) n++;
  return (n / len) * SR / 2;
};

describe('synteza dźwięku', () => {
  it('każda próbka jest słyszalna, skończona i nie przesterowana', () => {
    for (const [id, d] of bank) {
      let peak = 0;
      let bad = 0;
      for (const v of d) {
        if (!Number.isFinite(v)) bad++;
        peak = Math.max(peak, Math.abs(v));
      }
      expect(bad, id).toBe(0);
      expect(peak, id).toBeGreaterThan(0.05);
      expect(peak, id).toBeLessThanOrEqual(1);
    }
  });
  it('próbki nie kończą się trzaskiem', () => {
    for (const [id, d] of bank) {
      let tail = 0;
      if (LOOPS.includes(id)) {
        // Pętla: koniec łączy się z początkiem.
        expect(Math.abs(d[0] - d[d.length - 1]), id).toBeLessThan(0.12);
        continue;
      }
      for (let i = d.length - 10; i < d.length; i++) tail = Math.max(tail, Math.abs(d[i]));
      expect(tail, id).toBeLessThan(0.05);
    }
  });
  it('strzały mają ostry atak i własny charakter', () => {
    const guns = [...bank].filter(([id]) => id.startsWith('shot_') && !id.includes('#'));
    expect(guns.map(([id]) => id.slice(5)).sort()).toEqual(Object.keys(GUNS).sort());
    for (const [id, d] of guns) expect(rms(d, 0, 0.05), id).toBeGreaterThan(rms(d, 0.25, 0.4) * 2);
    // Każda broń ma własny głos: żadne dwie próbki nie są do siebie podobne długością i barwą naraz.
    const voice = new Set(guns.map(([, d]) => `${d.length}/${Math.round(brightness(d) / 40)}`));
    expect(voice.size).toBeGreaterThanOrEqual(guns.length - 1);
    // AWP grzmi najdłużej, USP z tłumikiem gaśnie najszybciej.
    const tail = (id: string): number => rms(bank.get(`shot_${id}`)!, 0.12, 0.4);
    expect(tail('awp')).toBeGreaterThan(tail('usp') * 2);
    for (const [quiet, loud] of [['usp', 'glock'], ['m4a1s', 'm4a4']]) {
      const [q, l] = [bank.get(`shot_${quiet}`)!, bank.get(`shot_${loud}`)!];
      expect(rms(q, 0, 0.1), quiet).toBeLessThan(rms(l, 0, 0.1) * 0.75);
    }
    expect(brightness(bank.get('shot_ak47')!)).not.toBeCloseTo(brightness(bank.get('shot_deagle')!), -1);
  });
  it('broń krótka trzyma swój charakter', () => {
    const shot = (id: string): Float32Array => bank.get(`shot_${id}`)!;
    // MP5-SD jest najcichszym pistoletem maszynowym, a rewolwer huczy dłużej od każdego innego pistoletu.
    for (const id of ['mp7', 'mp9', 'mac10', 'ump45', 'bizon', 'p90']) expect(rms(shot('mp5sd'), 0, 0.1), id).toBeLessThan(rms(shot(id), 0, 0.1) * 0.75);
    for (const id of ['glock', 'p2000', 'dualies', 'p250', 'cz75', 'fiveseven', 'tec9']) expect(rms(shot('r8'), 0.12, 0.4), id).toBeGreaterThan(rms(shot(id), 0.12, 0.4) * 1.3);
    // Wyładowanie to jasne trzaski, a nie huk.
    expect(brightness(shot('zeus'))).toBeGreaterThan(brightness(shot('p2000')) * 1.2);
    // Brakująca próbka nie zgłasza błędu, tylko milczy.
    const used = Object.values(RELOAD_FOLEY).flatMap((s) => s.map((x) => x[1]));
    for (const id of [...used, ...Object.values(GUNS).map((g) => `draw_${g.kind === 'taser' ? 'pistol' : g.kind}`), 'draw_nade', 'draw_c4', 'low_ammo', 'beep', 'beep_fast', 'pin', 'pin_molotov', ...['he', 'flash', 'smoke', 'decoy', 'molotov'].map((n) => `bounce_${n}`), 'cock', 'mode', 'taser_on', 'taser_charge', 'taser_ready']) expect(bank.has(id), id).toBe(true);
  });
  it('seria nie powtarza jednej próbki, a trafienia mają po kilka wersji', () => {
    for (const id of Object.keys(GUNS)) {
      const takes = Array.from({ length: SHOT_TAKES }, (_, i) => bank.get(take(`shot_${id}`, i))!);
      for (let i = 1; i < takes.length; i++) {
        // Inne próbki, ale ta sama broń: głośność uderzenia różni się najwyżej o jedną czwartą.
        expect(takes[i].some((v, k) => Math.abs(v - takes[0][k]) > 0.05), id).toBe(true);
        expect(rms(takes[i], 0, 0.06) / rms(takes[0], 0, 0.06), id).toBeGreaterThan(0.75);
        expect(rms(takes[i], 0, 0.06) / rms(takes[0], 0, 0.06), id).toBeLessThan(1.33);
      }
    }
    for (const id of ['dink', 'headshot', 'flesh', 'kevlar']) for (let i = 0; i < HIT_TAKES; i++) expect(bank.has(take(id, i)), id).toBe(true);
  });
  it('dźwięki cichną na tych samych odległościach co w CS2', () => {
    const at = (id: keyof typeof RANGES, units: number): number => loudness(RANGES[id], units * U);
    // Kroki: pełna głośność do 117 jednostek, połowa przy 400, cisza od 1100.
    expect(at('step', 100)).toBe(1);
    expect(at('step', 400)).toBeCloseTo(0.5, 1);
    expect(at('step', 1101)).toBe(0);
    expect(at('mech', 267)).toBeCloseTo(0.36, 1);
    expect(at('land', 430)).toBeCloseTo(0.45, 1);
    expect(at('hop', 156)).toBeCloseTo(0.26, 1);
    expect(at('low', 371)).toBeCloseTo(0.32, 1);
    // Strzał z daleka słychać z każdego miejsca mapy.
    expect(at('far', 3600)).toBeGreaterThan(0.2);
    for (const r of Object.values(RANGES)) for (let m = 0, last = 1; m < 200; m++) {
      const v = loudness(r, m);
      expect(v).toBeLessThanOrEqual(last);
      last = v;
    }
  });
  it('daleki strzał jest ciemniejszy od bliskiego i dłużej wybrzmiewa', () => {
    for (const [kind, gun] of [['pistol', 'glock'], ['smg', 'mp9'], ['rifle', 'm4a4'], ['sniper', 'awp'], ['shotgun', 'nova']]) {
      const [far, near] = [bank.get(`far_${kind}`)!, bank.get(`shot_${gun}`)!];
      expect(brightness(far), kind).toBeLessThan(brightness(near));
      expect(rms(far, 0.2, 0.5) / rms(far, 0, 0.05), kind).toBeGreaterThan(rms(near, 0.2, 0.5) / rms(near, 0, 0.05));
    }
  });
  it('ogień pali się równo przez całą pętlę', () => {
    const d = bank.get('fire')!;
    const parts = [0, 1, 2].map((s) => rms(d, s, s + 1));
    expect(Math.min(...parts)).toBeGreaterThan(Math.max(...parts) * 0.5);
  });
  it('wybuchy uderzają i cichną zamiast grać ścianą szumu', () => {
    for (const [id, late] of [['explosion', 0.4], ['bomb', 1.5]] as const) {
      const d = bank.get(id)!;
      expect(rms(d, 0, 0.06), id).toBeGreaterThan(rms(d, late, late + 0.3) * 2);
    }
  });
  it('pogłos ma energię jednostkową', () => {
    for (const ch of impulse(1.2, 0.3, 5000, 900, 0.01)) {
      let e = 0;
      for (const v of ch) e += v * v;
      expect(e).toBeCloseTo(1, 3);
    }
  });
});

describe('muzyka', () => {
  const ids = Object.keys(CUES) as CueId[];
  const cues = new Map(ids.map((id) => [id, renderCue(id)]));

  it('każdy utwór gra w obu kanałach, bez przesterowania i trzasku na końcu', () => {
    for (const [id, [l, r]] of cues) {
      for (const d of [l, r]) {
        let peak = 0;
        for (const v of d) peak = Math.max(peak, Number.isFinite(v) ? Math.abs(v) : 9);
        expect(peak, id).toBeGreaterThan(0.2);
        expect(peak, id).toBeLessThanOrEqual(CUES[id].peak + 1e-6);
        const seam = CUES[id].loop ? Math.abs(d[0] - d[d.length - 1]) : Math.abs(d[d.length - 1]);
        expect(seam, id).toBeLessThan(0.05);
      }
      expect(l.some((v, i) => Math.abs(v - r[i]) > 0.02), id).toBe(true);
      expect(l.length / MUSIC_SR, id).toBeGreaterThanOrEqual(cueLength(id));
    }
  });

  it('start rundy sam cichnie, a odliczanie narasta', () => {
    const level = (id: CueId, from: number): number => {
      const d = cues.get(id)![0];
      let s = 0;
      for (let i = Math.floor(from * MUSIC_SR); i < (from + 2.5) * MUSIC_SR; i++) s += d[i] * d[i];
      return Math.sqrt(s);
    };
    expect(level('action', 7.5)).toBeLessThan(level('action', 0) * 0.35);
    expect(level('ten', 7.5)).toBeGreaterThan(level('ten', 0) * 1.8);
    expect(level('freeze', 12.5)).toBeGreaterThan(level('freeze', 0) * 1.4);
  });

  it('utwór wynika z chwili meczu', () => {
    const { m } = puppetMatch({ playerTeam: 'CT', freezeTime: 15, ceremony: true });
    const me = m.human!;
    const now = (): string => cueOf(m, me, 100)?.id ?? '';
    expect(now()).toBe('intro');
    m.skipIntro();
    expect(now()).toBe('freeze');
    // Utwór zakupów kończy się dokładnie ze startem rundy.
    expect(cueOf(m, me, 100)!.at).toBeCloseTo(cueLength('freeze') - m.timeLeft, 3);
    m.phaseEnd = m.liveStart = m.now;
    run(m, 0.1);
    expect(now()).toBe('action');
    m.liveStart = m.now - 11;
    expect(now()).toBe('');
    me.alive = false;
    expect(cueOf(m, me, 1)!.id).toBe('death');
    expect(cueOf(m, me, 9)).toBeNull();
    me.alive = true;
    m.phaseEnd = m.now + 6;
    expect(cueOf(m, me, 100)).toMatchObject({ id: 'ten' });
    expect(cueOf(m, me, 100)!.at).toBeCloseTo(4, 3);
    Object.assign(m.bomb, { state: 'planted', plantedAt: m.now, explodeAt: m.now + BOMB_TIME });
    m.phaseEnd = Infinity;
    expect(now()).toBe('bomb');
    m.bomb.explodeAt = m.now + 9;
    expect(now()).toBe('ten');
    m.phase = 'over';
    m.lastEnd = { winner: 'CT', reason: 'defuse', mvp: null };
    expect(now()).toBe('win');
    m.lastEnd = { winner: 'CT', reason: 'defuse', mvp: me };
    expect(now()).toBe('mvp');
    m.lastEnd = { winner: 'T', reason: 'bomb', mvp: null };
    expect(now()).toBe('lose');
    m.phase = 'matchEnd';
    m.winner = 'CT';
    expect(now()).toBe('victory');
    expect(cueLength('intro')).toBe(INTRO_TIME);
  });
});
