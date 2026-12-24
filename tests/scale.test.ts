import { describe, expect, it } from 'vitest';
import { AdaptiveScale } from '../src/engine/AdaptiveScale';

/** Klatka kosztuje \`fixed\` + \`pixels\`·skala² sekund, zaokrąglone w górę do odświeżania. */
function run(hz: number, fixed: number, pixels: number, seconds: number): AdaptiveScale {
  const a = new AdaptiveScale();
  a.setRefresh(hz);
  for (let t = 0; t < seconds; ) {
    const dt = Math.max(1 / hz, fixed + pixels * a.scale * a.scale);
    a.update(dt);
    t += dt;
  }
  return a;
}

describe('automatyczna rozdzielczość', () => {
  it('nie rusza obrazu, gdy karta nadąża', () => {
    expect(run(60, 0.002, 0.008, 60).scale).toBe(1);
    expect(run(144, 0.001, 0.004, 60).scale).toBe(1);
  });

  it('na ekranie 60 Hz schodzi tak nisko, jak trzeba, żeby utrzymać 60 FPS', () => {
    const a = run(60, 0.003, 0.02, 17);
    expect(a.scale).toBeLessThan(0.86);
    expect(a.scale).toBeGreaterThanOrEqual(0.6);
  });

  it('dla szybkiego ekranu oddaje najwyżej 20% rozdzielczości, jeśli jest powyżej 60 FPS', () => {
    const a = run(144, 0.002, 0.011, 17);
    expect(a.scale).toBeLessThan(1);
    expect(a.scale).toBeGreaterThanOrEqual(0.8);
  });

  it('nie obniża obrazu przez chwilowe zadyszki tuż po wczytaniu, także po zmianie jakości', () => {
    const a = new AdaptiveScale();
    a.setRefresh(60);
    a.reset();
    for (let i = 0; i < 180; i++) a.update(1 / 60);
    for (let i = 0; i < 60; i++) a.update(0.026);
    for (let i = 0; i < 600; i++) a.update(1 / 60);
    expect(a.scale).toBe(1);
  });

  it('oddaje ostrość, gdy mniejsza liczba pikseli nic nie daje', () => {
    expect(run(60, 0.022, 0, 20).scale).toBe(1);
  });

  it('nie zostaje przy rozmytym obrazie, gdy zysk był tylko złudzeniem', () => {
    // Laptop chłodzi się przez pierwsze sekundy: klatki skracają się same z siebie, a rozdzielczość nic nie zmienia.
    const a = new AdaptiveScale();
    a.setRefresh(60);
    let t = 0;
    while (t < 60) {
      const dt = 0.0182 + 0.007 * Math.max(0, 1 - t / 24);
      a.update(dt);
      t += dt;
    }
    expect(a.scale).toBe(1);
  });

  it('przy naprawdę za słabej karcie wraca na najniższą skalę po próbie', () => {
    expect(run(60, 0.006, 0.04, 40).scale).toBe(0.6);
  });
});
