import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { blindness, createCmd } from '../src/state/Combatant';
import { SMOKE_TIME } from '../src/weapons/Grenades';
import type { NadeId } from '../src/weapons/WeaponDefs';
import type { Match } from '../src/state/Match';
import { arm, place, puppetMatch, run } from './helpers';

/** Granat gotowy do wybuchu dokładnie w podanym miejscu. */
function drop(m: Match, kind: NadeId, x: number, z: number, y = 0.1): void {
  const p = m.grenades.throw(m, m.team('T')[0], kind, 0.3);
  p.pos.set(x - 48, y, z - 48);
  p.vel.set(0, 0, 0);
  p.born = m.now - 10;
  m.tick(1 / 64);
}
function scene(): { m: Match; script: ReturnType<typeof puppetMatch>['script'] } {
  const { m, script } = puppetMatch();
  run(m, 0.2);
  place(m.team('T')[0], 49.5, 58, 0);
  place(m.team('CT')[0], 49.5, 44, Math.PI);
  run(m, 0.1);
  return { m, script };
}

describe('granaty', () => {
  it('HE rani tym słabiej, im dalej, i nie działa przez ścianę', () => {
    const hurt = (x: number, z: number): number => {
      const { m } = scene();
      drop(m, 'he', x, z);
      return 100 - m.team('CT')[0].hp;
    };
    const near = hurt(49.5, 43);
    const far = hurt(49.5, 49);
    expect(near).toBeGreaterThan(75);
    expect(far).toBeGreaterThan(5);
    expect(far).toBeLessThan(near / 2);
    expect(hurt(36, 44)).toBe(0);
  });
  it('flash oślepia patrzących znacznie mocniej niż odwróconych', () => {
    const { m } = scene();
    const ct = m.team('CT')[0];
    drop(m, 'flash', 49.5, 48, 1.6);
    const facing = ct.flashUntil - m.now;
    expect(blindness(ct, m.now)).toBeGreaterThan(0.95);
    ct.flashUntil = 0;
    place(ct, 49.5, 44, 0);
    drop(m, 'flash', 49.5, 48, 1.6);
    expect(ct.flashUntil - m.now).toBeLessThan(facing / 3);
  });
  it('oślepiony bot nikogo nie widzi', () => {
    const { m } = scene();
    const [t, ct] = [m.team('T')[0], m.team('CT')[0]];
    expect(m.perception.get(ct, t).visible).toBe(true);
    drop(m, 'flash', 49.5, 48, 1.6);
    run(m, 0.2);
    expect(m.perception.get(ct, t).visible).toBe(false);
  });
  it('dym zasłania widok obu stronom, a po rozwianiu widoczność wraca', () => {
    const { m } = scene();
    const [t, ct] = [m.team('T')[0], m.team('CT')[0]];
    drop(m, 'smoke', 49.5, 51);
    run(m, 1);
    expect(m.perception.get(ct, t).visible).toBe(false);
    expect(m.perception.get(t, ct).visible).toBe(false);
    expect(m.grenades.smokeDensityAt(new Vector3(1.5, 1.2, 3))).toBe(1);
    run(m, SMOKE_TIME);
    expect(m.grenades.smokes.length).toBe(0);
    expect(m.perception.get(ct, t).visible).toBe(true);
  });
  it('rzut: zawleczka, lot, wybuch i powrót do broni', () => {
    const { m, script } = scene();
    const t = m.team('T')[0];
    arm(m, t, 'ak47');
    t.arms.nades.he = 1;
    const seen: string[] = [];
    m.bus.on('nadePin', () => seen.push('pin'));
    m.bus.on('nadeThrow', () => seen.push('throw'));
    m.bus.on('explosion', () => seen.push('boom'));
    script.set(t.id, { select: 'nade' });
    m.tick(1 / 64);
    script.delete(t.id);
    run(m, 0.7);
    script.set(t.id, { attack: true });
    run(m, 0.5);
    script.delete(t.id);
    run(m, 2.5);
    expect(seen).toEqual(['pin', 'throw', 'boom']);
    expect(t.arms.nades.he).toBe(0);
    expect(t.arms.active).toBe('ak47');
  });
  it('gracz może anulować odbezpieczony granat zmianą broni', () => {
    const { m } = puppetMatch({ playerTeam: 'T', playerName: 'Ja' });
    run(m, 0.2);
    const me = m.human!;
    me.arms.nades.flash = 1;
    Object.assign(me.arms, { active: 'flash', readyAt: 0, triggerHeld: false });
    m.humanCmd = { ...createCmd(), attack: true };
    run(m, 0.2);
    expect(me.arms.nadeState).toBe(1);
    m.humanCmd.select = 'secondary';
    m.tick(1 / 64);
    m.humanCmd.attack = false;
    run(m, 1);
    expect(me.arms.active).toBe('glock');
    expect(me.arms.nades.flash).toBe(1);
  });
});
