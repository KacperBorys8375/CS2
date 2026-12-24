import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { createCmd, freshGun } from '../src/state/Combatant';
import { GUNS, type GunId } from '../src/weapons/WeaponDefs';
import { Net } from './net-helpers';
import { place } from './helpers';

/** Każda broń przez łącze 100 ms, w tym nierówne: serie w biegu, przeładowania i lunety mają u gracza i na serwerze wyglądać tak samo. */
describe('broń przez sieć', () => {
  it.each([{ lag: 0.05, jitter: 0 }, { lag: 0.03, jitter: 0.05 }])('strzały, magazynki i ruch zgadzają się dla każdej broni palnej (%o)', (link) => {
    const net = new Net();
    const a = net.join('Ala', link);
    a.say({ t: 'create', difficulty: 'easy', open: true, mode: 'classic', map: 'piaskowiec' });
    net.run(0.5);
    a.say({ t: 'start' });
    net.run(1);
    const s = net.server;
    s.director.command = () => createCmd();
    for (const c of s.combatants) if (!c.human) c.body.pos.set(-40 + c.id, 0.1, 44);
    s.phaseEnd = s.now + 0.02;
    net.run(0.4);
    s.phaseEnd = s.now + 6000;
    const me = s.combatants[a.match!.human!.id];
    const mine: Vector3[] = [];
    const real: Vector3[] = [];
    a.match!.bus.on('shot', (e) => e.who === a.match!.human && mine.push(e.to.clone()));
    s.bus.on('shot', (e) => e.who === me && real.push(e.to.clone()));
    let correction = 0;
    for (const id of Object.keys(GUNS) as GunId[]) {
      const def = GUNS[id];
      a.before = (m) => Object.assign(m.humanCmd, createCmd());
      place(me, 88, 62);
      me.hp = 100;
      me.arms.primary = null;
      me.arms[def.slot] = freshGun(id);
      me.arms.active = id;
      me.arms.reloadEnd = me.arms.reloadStart = 0;
      net.run(1.2);
      mine.length = real.length = 0;
      let t = 0;
      a.before = (m) => {
        t += m.step;
        if (t > 0.3) correction = Math.max(correction, m.correction);
        const h = m.humanCmd;
        h.side = Math.sin(t * 5) > 0 ? 1 : -1;
        h.forward = 0;
        h.pitch = 0.04;
        h.crouch = t % 1.3 < 0.3;
        h.attack = def.auto ? t < 1 || (t > 1.6 && t < 2) : t < 2 && t % (def.windup ? 0.6 : 0.22) < (def.windup ? 0.45 : 0.11);
        h.attack2 = def.zoom !== undefined && t > 0.1 && t < 0.16;
        h.reload = t > 2.1 && t < 2.1 + (def.reload > 2.4 ? 1 : 0.05);
      };
      net.run(8);
      expect(real.length, id).toBeGreaterThan(0);
      expect(mine.length, id).toBe(real.length);
      mine.forEach((p, i) => expect(p.distanceTo(real[i]), `${id}, strzał ${i}`).toBeLessThan(0.002));
      const own = a.match!.human!.arms;
      const { ammo, reserve } = me.arms[def.slot]!;
      expect(own[def.slot], id).toMatchObject({ ammo, reserve });
    }
    expect(correction).toBeLessThan(0.001);
  });
});
