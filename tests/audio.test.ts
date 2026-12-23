import { describe, expect, it } from 'vitest';
import { SR, impulse, recipes } from '../src/audio/Synth';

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
      if (id === 'wind') continue; // pętla: koniec łączy się z początkiem
      for (let i = d.length - 10; i < d.length; i++) tail = Math.max(tail, Math.abs(d[i]));
      expect(tail, id).toBeLessThan(0.05);
    }
  });
  it('strzały mają ostry atak i własny charakter', () => {
    const guns = [...bank].filter(([id]) => id.startsWith('shot_'));
    expect(guns.length).toBe(8);
    for (const [id, d] of guns) expect(rms(d, 0, 0.05), id).toBeGreaterThan(rms(d, 0.25, 0.4) * 2);
    // AWP grzmi najdłużej, USP z tłumikiem gaśnie najszybciej.
    const tail = (id: string): number => rms(bank.get(`shot_${id}`)!, 0.12, 0.4);
    expect(tail('awp')).toBeGreaterThan(tail('usp') * 2);
    expect(brightness(bank.get('shot_ak47')!)).not.toBeCloseTo(brightness(bank.get('shot_deagle')!), -1);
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
