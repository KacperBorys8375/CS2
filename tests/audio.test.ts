import { describe, expect, it } from 'vitest';
import { LOOPS, SR, impulse, recipes } from '../src/audio/Synth';
import { RELOAD_FOLEY } from '../src/audio/foley';
import { GUNS } from '../src/weapons/WeaponDefs';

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
    const guns = [...bank].filter(([id]) => id.startsWith('shot_'));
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
    for (const id of [...used, 'cock', 'mode', 'taser_on', 'taser_charge', 'taser_ready']) expect(bank.has(id), id).toBe(true);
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
