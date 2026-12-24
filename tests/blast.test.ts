import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { BLAST_LETHAL, BLAST_REACH, BLAST_SPEED, blastDamage } from '../src/state/Blast';
import { BOMB_TIME, type Drop } from '../src/state/Match';
import { freshGun } from '../src/state/Combatant';
import { map, place, puppetMatch, run } from './helpers';

/** Mecz z bombą podłożoną na środku bombsite'u A. */
function planted(): ReturnType<typeof puppetMatch> {
  const p = puppetMatch({ teamSize: 2 });
  const { m } = p;
  run(m, 0.2);
  const s = map.sites.A;
  const x = (s.x0 + s.x1) / 2;
  const z = (s.z0 + s.z1) / 2;
  Object.assign(m.bomb, { state: 'planted', site: 'A', pos: new Vector3(x, map.groundAt(x, z), z), plantedAt: m.now, explodeAt: m.now + BOMB_TIME, nextBeep: Infinity });
  m.bomb.carrier = null;
  m.phaseEnd = Infinity;
  return p;
}

describe('wybuch bomby', () => {
  it('fala biegnie od bomby coraz dalej, nie wychodzi poza zasięg i zmiata broń z ziemi', () => {
    const { m } = planted();
    const wave = m.blastField().wave();
    expect(wave.length).toBeGreaterThan(80);
    expect(wave.length).toBeLessThan(420);
    for (let i = 1; i < wave.length; i++) expect(wave[i].path).toBeGreaterThanOrEqual(wave[i - 1].path);
    expect(wave.at(-1)!.path).toBeLessThanOrEqual(BLAST_REACH);
    // Kierunek pokazuje na zewnątrz: dalej od bomby niż punkt startu.
    const out = wave.filter((p) => p.path > 4 && p.path < 9 && p.dx * (p.pos.x - m.bomb.pos.x) + p.dz * (p.pos.z - m.bomb.pos.z) > 0).length;
    expect(out).toBeGreaterThan(wave.filter((p) => p.path > 4 && p.path < 9).length * 0.8);

    const near = wave.find((p) => p.path > 6)!;
    const drop: Drop = { id: 77, item: 'ak47', gun: null, pos: near.pos.clone(), vel: new Vector3(), yaw: 0, resting: true, owner: 0, born: m.now, movedAt: m.now };
    m.drops.push(drop);
    const from = drop.pos.distanceTo(m.bomb.pos);
    m.bomb.explodeAt = m.now;
    run(m, 1);
    expect(drop.pos.distanceTo(m.bomb.pos)).toBeGreaterThan(from + 0.5);
  });
  it('rzucona wcześniej broń leci i ląduje, zamiast zawisnąć w powietrzu', () => {
    const { m } = planted();
    const near = map.spots.map((s) => s.pos).filter((p) => p.distanceTo(m.bomb.pos) > 3).sort((a, b) => a.distanceTo(m.bomb.pos) - b.distanceTo(m.bomb.pos))[0];
    m.dropGun(m.team('T')[0], freshGun('ak47'));
    const [d] = m.drops;
    d.pos.copy(near).setY(near.y + 0.1);
    d.vel.set(0, 0, 0);
    run(m, 4.7);
    const from = d.pos.clone();
    m.bomb.explodeAt = m.now;
    run(m, 4);
    expect(d.pos.distanceTo(from)).toBeGreaterThan(0.6);
    expect(d.pos.y - map.groundAt(d.pos.x, d.pos.z)).toBeLessThan(0.25);
    expect(d.resting).toBe(true);
  });

  it('zabija z bliska, a dalej słabnie równo do zera', () => {
    expect(blastDamage(0)).toBeGreaterThan(200);
    expect(blastDamage(BLAST_LETHAL)).toBeCloseTo(100);
    expect(blastDamage((BLAST_LETHAL + BLAST_REACH) / 2)).toBeCloseTo(50);
    expect(blastDamage(BLAST_REACH)).toBe(0);
    let last = Infinity;
    for (let d = 0; d < 50; d += 0.5) {
      expect(blastDamage(d)).toBeLessThanOrEqual(last);
      last = blastDamage(d);
    }
  });
  it('podgląd obrażeń zgadza się z tym, co zabierze fala, a pancerz nie pomaga ani nie cierpi', () => {
    const { m } = planted();
    const ct = m.team('CT')[0];
    // Szukamy miejsca, w którym fala rani, ale nie zabija.
    const spot = map.spots.find((s) => {
      ct.body.pos.copy(s.pos);
      const hurt = m.blastHurt(ct);
      return hurt > 15 && hurt < 80;
    })!;
    place(ct, spot.pos.x + 48, spot.pos.z + 48);
    ct.armor = 100;
    ct.helmet = true;
    const hurt = m.blastHurt(ct);
    m.bomb.explodeAt = m.now;
    run(m, 0.1);
    expect(ct.hp).toBe(100);
    run(m, BLAST_REACH / BLAST_SPEED);
    expect(ct.hp).toBe(100 - hurt);
    expect(ct.armor).toBe(100);
  });
  it('idzie drogą, a nie przez ściany', () => {
    const { m } = planted();
    const ct = m.team('CT')[0];
    let behind = 0;
    for (const s of map.spots) {
      ct.body.pos.copy(s.pos);
      const straight = s.pos.distanceTo(m.bomb.pos);
      // Najkrótsza droga nie może być krótsza niż linia prosta (z dokładnością do siatki).
      if (straight < BLAST_REACH - 4) expect(m.blastHurt(ct)).toBeLessThanOrEqual(blastDamage(Math.max(0, straight * 0.93 - 1.5)) + 1);
      if (straight < BLAST_LETHAL + 8 && m.blastHurt(ct) < blastDamage(straight) - 25) behind++;
    }
    expect(behind).toBeGreaterThan(0);
  });
});
