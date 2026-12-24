import { describe, expect, it } from 'vitest';
import { Writer } from '../src/net/bytes';
import { createCmd } from '../src/state/Combatant';
import { place } from './helpers';
import { Net, type FakeClient, type Link } from './net-helpers';

const LINK: Link = { lag: 0.04, jitter: 0 };

/** Dwoje graczy w meczu po fazie zakupów; boty stoją z dala. */
function started(mode: 'classic' | 'deathmatch' = 'classic'): { net: Net; a: FakeClient; b: FakeClient } {
  const net = new Net();
  const a = net.join('Ala', LINK);
  a.say({ t: 'create', difficulty: 'easy', open: true, mode, map: 'piaskowiec' });
  net.run(0.5);
  const b = net.join('Bartek', LINK);
  b.say({ t: 'join', code: a.room!.code });
  net.run(0.5);
  a.say({ t: 'start' });
  net.run(1);
  const s = net.server;
  s.director.command = () => createCmd();
  for (const c of s.combatants) if (!c.human) c.body.pos.set(-40 + c.id, 0.1, 44);
  s.phaseEnd = s.now + 0.02;
  net.run(0.4);
  s.phaseEnd = s.now + 600;
  return { net, a, b };
}

describe('krótka przerwa w biegu', () => {
  it.each(['łącze', 'klatki'])('pół sekundy bez komend nie szarpie kamerą (%s)', (what) => {
    const { net, a } = started();
    place(net.server.combatants[a.match!.human!.id], 88, 62);
    net.run(0.4);
    let worst = 0;
    a.before = (m) => {
      m.humanCmd.forward = 1;
      m.humanCmd.yaw = 0;
      worst = Math.max(worst, m.correction);
    };
    net.run(0.6);
    worst = 0;
    if (what === 'łącze') {
      a.link = { lag: LINK.lag + 0.45, jitter: 0 };
      net.run(0.04);
      a.link = LINK;
      net.run(1.4);
    } else {
      const { frame } = a;
      a.frame = () => {};
      net.run(0.5);
      a.frame = frame;
      net.run(0.8);
    }
    expect(worst).toBeLessThan(0.01);
  }, 20000);
});

describe('powrót po zerwaniu łącza', () => {
  it.each([true, false])('ta sama strona wraca do swojej postaci i może chodzić (serwer zauważył zerwanie: %s)', (noticed) => {
    const { net, b } = started();
    const { id } = b.match!.human!;
    net.run(3);
    b.back(noticed);
    net.run(1);
    expect(b.match!.human!.id).toBe(id);
    const me = net.server.combatants[id];
    expect(net.server.combatants.filter((c) => c.human)).toHaveLength(2);
    place(me, 88, 62);
    net.run(0.3);
    const from = me.body.pos.clone();
    b.before = (m) => {
      m.humanCmd.forward = 1;
      m.humanCmd.yaw = 0;
    };
    net.run(1);
    expect(me.body.pos.distanceTo(from)).toBeGreaterThan(3);
  }, 20000);

  it('po zamianie stron wracający dostaje własną postać, a nie kogoś z przeciwnej drużyny', () => {
    const { net, b } = started();
    const s = net.server;
    const own = s.combatants[b.match!.human!.id];
    b.drop();
    net.run(0.1);
    for (const c of s.combatants) c.team = c.team === 'T' ? 'CT' : 'T';
    b.back(true);
    net.run(0.5);
    expect(b.match!.human!.id).toBe(own.id);
  });
});

describe('odporność serwera', () => {
  it('zapis dłuższy niż bufor powiększa go bez błędu', () => {
    const w = new Writer();
    for (let i = 0; i < 3000; i++) w.f32(i);
    for (let i = 0; i < 3000; i++) w.u8(i & 255);
    expect(w.done()).toHaveLength(15000);
    expect(new DataView(w.done().buffer).getFloat32(4 * 2999, true)).toBe(2999);
  });

  it('kto wyrzuca broń bez końca, nie zapycha łącza ani nie zamyka pokoju', () => {
    const { net, a } = started('deathmatch');
    const s = net.server;
    const me = s.combatants[a.match!.human!.id];
    for (let i = 0; i < 300; i++) s.dropGun(me, { ...me.arms.secondary! });
    net.run(0.5);
    expect(net.host.rooms.size).toBe(1);
    expect(s.drops.length).toBeLessThanOrEqual(24);
  });

  it('jeden gracz nie zajmie wszystkich pokoi', () => {
    const net = new Net();
    const a = net.join('Ala', LINK);
    for (let i = 0; i < 60; i++) {
      a.say({ t: 'create', difficulty: 'easy', open: true, mode: 'classic', map: 'piaskowiec' });
      net.run(0.2);
    }
    const b = net.join('Bartek', LINK);
    net.run(0.2);
    b.say({ t: 'create', difficulty: 'easy', open: true, mode: 'classic', map: 'piaskowiec' });
    net.run(0.3);
    expect(b.room).not.toBeNull();
  });

  it('kolegę w biegu trafia się tam, gdzie widać go na ekranie', () => {
    const { net, a } = started();
    const s = net.server;
    const me = s.combatants[a.match!.human!.id];
    const mate = s.combatants.find((c) => c.team === me.team && c !== me)!;
    place(me, 88, 62);
    me.arms.primary = null;
    let x = 85;
    let hits = 0;
    s.bus.on('hurt', (e) => e.victim === mate && hits++);
    const eye = a.match!.human!;
    net.run(1.2, () => {
      x += 0.005 * 5;
      place(mate, x, 48);
      mate.hp = 100;
      const seen = a.match!.combatants[mate.id].body.pos;
      const m = a.match!.humanCmd;
      m.yaw = Math.atan2(-(seen.x - eye.body.pos.x), -(seen.z - eye.body.pos.z));
      m.pitch = -Math.atan2(0.55, 14);
      m.attack = net.time % 0.3 < 0.05;
    });
    expect(s.teamFire).toBe(true);
    expect(hits).toBeGreaterThan(0);
  }, 20000);
});
