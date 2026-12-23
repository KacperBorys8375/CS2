import { describe, expect, it } from 'vitest';
import { AdaptiveScale } from '../src/engine/AdaptiveScale';

/** Ekran 60 Hz: klatka trwa tyle, ile liczy karta, ale nie krócej niż odświeżenie. */
function play(s: AdaptiveScale, sec: number, cost: (scale: number) => number): { last: number; changes: number } {
  let changes = 0;
  let last = 0;
  for (let t = 0; t < sec; t += last) {
    last = Math.max(1 / 60, cost(s.scale));
    if (s.update(last)) changes++;
  }
  return { last, changes };
}

describe('automatyczna rozdzielczość', () => {
  it('nie rusza ostrości, gdy karta wyrabia', () => {
    const s = new AdaptiveScale();
    play(s, 60, () => 0.009);
    expect(s.scale).toBe(1);
  });
  it('obniża rozdzielczość do 60 FPS i nie pulsuje', () => {
    const s = new AdaptiveScale();
    const gpu = (k: number): number => 0.004 + 0.018 * k * k;
    expect(play(s, 20, gpu).last).toBeLessThan(1 / 58);
    expect(s.scale).toBeGreaterThan(0.7);
    expect(play(s, 120, gpu).changes).toBeLessThan(12);
  });
  it('wraca do pełnej ostrości, gdy obciążenie minie', () => {
    const s = new AdaptiveScale();
    play(s, 15, (k) => 0.026 * k * k);
    expect(s.scale).toBeLessThan(0.9);
    play(s, 150, () => 0.008);
    expect(s.scale).toBe(1);
  });
  it('nie psuje obrazu, gdy ogranicza procesor albo zegar ekranu — także po przycięciu na starcie', () => {
    for (const dt of [0.0178, 0.024]) {
      const s = new AdaptiveScale();
      play(s, 3, () => 0.04);
      play(s, 25, () => dt);
      expect(s.scale, String(dt)).toBe(1);
    }
  });
});
