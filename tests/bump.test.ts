import { describe, expect, it } from 'vitest';
import { HULL_RADIUS } from '../src/physics/PlayerMovement';
import type { Combatant } from '../src/state/Combatant';
import { place, puppetMatch, run } from './helpers';

/** Wolna przestrzeń na midzie Piaskowca; wszyscy patrzą wzdłuż osi Z. */
const X = 48;
const Z = 50;
const gap = (a: Combatant, b: Combatant): number => Math.hypot(a.body.pos.x - b.body.pos.x, a.body.pos.z - b.body.pos.z);

describe('zderzenia zawodników', () => {
  it('przeciwnika nie da się przepchnąć, a przez niego przejść', () => {
    const { m, script } = puppetMatch({ difficulty: 'easy' });
    run(m, 0.2);
    const [t] = m.team('T');
    const [ct] = m.team('CT');
    t.hp = ct.hp = 100;
    place(ct, X, Z);
    place(t, X, Z + 2);
    const was = ct.body.pos.clone();
    script.set(t.id, { forward: 1, yaw: 0 });
    run(m, 1.5);
    expect(ct.body.pos.distanceTo(was)).toBeLessThan(0.03);
    expect(gap(t, ct)).toBeGreaterThan(HULL_RADIUS * 2 - 0.16);
    expect(gap(t, ct)).toBeLessThan(HULL_RADIUS * 2 + 0.1);
    // Zatrzymany na przeciwniku nie ma już prędkości, więc jego strzał jest celny.
    expect(Math.hypot(t.body.vel.x, t.body.vel.z)).toBeLessThan(1);
  });

  it('dwaj idący na siebie przeciwnicy stają w połowie drogi, a z boku można się otrzeć', () => {
    const { m, script } = puppetMatch({ difficulty: 'easy' });
    run(m, 0.2);
    const [t] = m.team('T');
    const [ct] = m.team('CT');
    place(ct, X, Z);
    place(t, X, Z + 3, Math.PI);
    const mid = (ct.body.pos.z + t.body.pos.z) / 2;
    script.set(t.id, { forward: 1, yaw: 0 });
    script.set(ct.id, { forward: 1, yaw: Math.PI });
    run(m, 1.5);
    expect((ct.body.pos.z + t.body.pos.z) / 2).toBeCloseTo(mid, 0);
    expect(gap(t, ct)).toBeGreaterThan(HULL_RADIUS * 2 - 0.16);
    place(ct, X, Z);
    place(t, X + HULL_RADIUS * 1.6, Z + 2);
    script.delete(ct.id);
    run(m, 1.2);
    expect(t.body.pos.z).toBeLessThan(ct.body.pos.z - 1);
  });

  it('kolega ustępuje z drogi', () => {
    const { m, script } = puppetMatch({ teamSize: 2 });
    run(m, 0.2);
    const [a, b] = m.team('T');
    for (const c of m.team('CT')) place(c, 10, 10);
    place(b, X, Z);
    place(a, X, Z + 2);
    const was = b.body.pos.clone();
    script.set(a.id, { forward: 1, yaw: 0 });
    run(m, 1.5);
    expect(b.body.pos.distanceTo(was)).toBeGreaterThan(0.5);
  });
});
