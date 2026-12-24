import { describe, expect, it } from 'vitest';
import { meshSdf, sdLimb, sdSphere, smin } from '../src/engine/SdfMesh';

describe('siatki z funkcji odległości', () => {
  const f = (x: number, y: number, z: number): number => smin(sdSphere(x, y, z, 0, 0, 0, 0.3), sdLimb(x, y, z, 0, 0, 0, 0.5, 0.4, 0.1, 0.12, 0.08), 0.1);
  const g = meshSdf(f, { min: [-0.5, -0.5, -0.5], max: [0.8, 0.8, 0.5], cell: 0.03, skin: (x, _y, _z, i, w) => { i[1] = 1; w[0] = 1; w[1] = Math.max(0, x); } });
  const p = g.getAttribute('position');
  const ix = g.getIndex()!;

  it('leży na powierzchni', () => {
    let worst = 0;
    for (let i = 0; i < p.count; i++) worst = Math.max(worst, Math.abs(f(p.getX(i), p.getY(i), p.getZ(i))));
    expect(p.count).toBeGreaterThan(500);
    expect(worst).toBeLessThan(0.004);
  });

  it('jest szczelna i ma trójkąty zwrócone na zewnątrz', () => {
    const edges = new Map<string, number>();
    for (let t = 0; t < ix.count; t += 3)
      for (let e = 0; e < 3; e++) {
        const a = ix.getX(t + e), b = ix.getX(t + ((e + 1) % 3));
        edges.set(`${a}>${b}`, (edges.get(`${a}>${b}`) ?? 0) + 1);
      }
    for (const [k, n] of edges) {
      const [a, b] = k.split('>');
      expect(n).toBe(1);
      expect(edges.has(`${b}>${a}`)).toBe(true);
    }
    // Objętość ze znakiem jest dodatnia tylko przy właściwym nawinięciu.
    let vol = 0;
    const q = (i: number): number[] => [p.getX(i), p.getY(i), p.getZ(i)];
    for (let t = 0; t < ix.count; t += 3) {
      const [a, b, c] = [q(ix.getX(t)), q(ix.getX(t + 1)), q(ix.getX(t + 2))];
      vol += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    }
    expect(vol).toBeGreaterThan(0.11);
    expect(vol).toBeLessThan(0.16);
  });

  it('normalizuje wagi kości', () => {
    const w = g.getAttribute('skinWeight');
    for (let i = 0; i < w.count; i++) expect(w.getX(i) + w.getY(i)).toBeCloseTo(1, 5);
  });
});
