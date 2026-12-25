import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { Reader, Writer } from '../src/net/bytes';
import type { NetMatch } from '../src/net/NetMatch';
import { createCmd, type Combatant } from '../src/state/Combatant';
import type { GameEvents } from '../src/state/Events';
import { MSG_CMD, PROTOCOL, writeCmd } from '../src/net/wire';
import { hitboxes } from '../src/weapons/Hitboxes';
import { place } from './helpers';
import { FakeClient, Net, type Link } from './net-helpers';

/** Pokój z jednym graczem na stronę; mecz trwa, faza zakupów skończona. */
function duel(link: Link): { net: Net; a: FakeClient; b: FakeClient; me: Combatant; foe: Combatant } {
  const net = new Net();
  const a = net.join('Ala', link);
  a.say({ t: 'create', difficulty: 'easy', open: true, mode: 'classic', map: 'piaskowiec' });
  net.run(0.5);
  const b = net.join('Bartek', link);
  b.say({ t: 'join', code: a.room!.code });
  net.run(0.5);
  a.say({ t: 'start' });
  net.run(1);
  const s = net.server;
  const me = s.combatants[a.match!.human!.id];
  const foe = s.combatants[b.match!.human!.id];
  return { net, a, b, me, foe };
}

/** Boty stoją w kącie i nie przeszkadzają. */
function quiet(net: Net): void {
  const s = net.server;
  s.director.command = () => createCmd();
  for (const c of s.combatants) if (!c.human) c.body.pos.set(-40 + c.id, 0.1, 44);
  s.phaseEnd = s.now + 0.02;
  net.run(0.4);
  s.phaseEnd = s.now + 600;
}

const at = (m: NetMatch, c: Combatant): Combatant => m.combatants[c.id];

describe('multiplayer', () => {
  it('gospodarz kończy rozgrzewkę, klient zna jej zasady, a rzeczy po poległym widać u obu', () => {
    const net = new Net(3, true);
    const a = net.join('Ala', { lag: 0.03, jitter: 0 });
    a.say({ t: 'create', difficulty: 'easy', open: true, mode: 'classic', map: 'piaskowiec' });
    net.run(0.5);
    const b = net.join('Bartek', { lag: 0.03, jitter: 0 });
    b.say({ t: 'join', code: a.room!.code });
    net.run(0.5);
    a.say({ t: 'start' });
    net.run(1);
    const m = b.match!;
    expect([m.phase, m.mode.freeBuy, m.mode.bomb]).toEqual(['warmup', true, false]);
    b.say({ t: 'ready' });
    net.run(4);
    expect(m.phase).toBe('warmup');
    a.say({ t: 'ready' });
    net.run(3.6);
    expect(m.phase).toBe('freeze');
    expect(m.introLeft).toBeGreaterThan(5);
    expect(Math.abs(m.introLeft - net.server.introLeft)).toBeLessThan(0.3);
    const s = net.server;
    const who = s.combatants[m.human!.id];
    // Boty stoją z dala, bo inaczej któryś mógłby od razu podnieść granat.
    quiet(net);
    who.arms.nades.smoke = 1;
    who.kit = true;
    s.damage(who, null, { amount: 500, group: 'chest', armorPen: 1, weapon: 'bomb', dir: new Vector3(0, 1, 0) });
    net.run(0.5);
    const items = s.drops.map((d) => d.item).sort();
    expect(items).toContain('smoke');
    expect(items).toContain('kit');
    expect(m.drops.map((d) => d.item).sort()).toEqual(items);
  });

  it('przewidywanie zgadza się z serwerem co do milimetra mimo 120 ms opóźnienia', () => {
    const { net, a, me } = duel({ lag: 0.06, jitter: 0 });
    quiet(net);
    let worst = 0;
    let t = 0;
    a.before = (m) => {
      t += m.step;
      worst = Math.max(worst, m.correction);
      const h = m.humanCmd;
      h.forward = Math.sin(t * 1.3) > -0.5 ? 1 : -1;
      h.side = Math.round(Math.sin(t * 2.1));
      h.yaw = t * 0.7;
      h.jump = t % 1.1 < 0.1;
      h.crouch = t % 2.3 < 0.4;
      h.walk = t % 3.7 < 0.6;
    };
    const from = me.body.pos.clone();
    net.run(8);
    expect(me.body.pos.distanceTo(from)).toBeGreaterThan(2);
    expect(worst).toBeLessThan(0.001);
    a.before = (m) => Object.assign(m.humanCmd, createCmd());
    net.run(1);
    expect(at(a.match!, me).body.pos.distanceTo(me.body.pos)).toBeLessThan(0.001);
  });

  it('nierówne łącze nie szarpie własną postacią, a zegar trzyma mały zapas komend', () => {
    const { net, a, me } = duel({ lag: 0.03, jitter: 0.04 });
    quiet(net);
    let worst = 0;
    a.before = (m) => {
      worst = Math.max(worst, m.correction);
      m.humanCmd.forward = 1;
      m.humanCmd.yaw = Math.sin(net.time) * 3;
    };
    net.run(10);
    console.log(`najgorsza korekta przy nierównym łączu ${worst.toFixed(4)} m`);
    expect(worst).toBeLessThan(0.05);
    expect(at(a.match!, me).body.pos.distanceTo(me.body.pos)).toBeLessThan(1.2);
  });

  it('kolega, który wpada na gracza, nie szarpie jego obrazem mimo 100 ms opóźnienia', () => {
    const { net, a, me } = duel({ lag: 0.05, jitter: 0 });
    quiet(net);
    const s = net.server;
    const mate = s.combatants.find((c) => c.team === me.team && !c.human)!;
    // Bot biegnie prosto przez stojącego gracza.
    mate.body.pos.copy(me.body.pos);
    mate.body.pos.z += 3;
    s.director.command = (c: Combatant) => (c === mate ? { ...createCmd(), forward: 1, yaw: 0 } : createCmd());
    const from = me.body.pos.clone();
    let worst = 0;
    a.before = (m) => (worst = Math.max(worst, m.correction));
    net.run(1.5);
    console.log(`popchnięty o ${me.body.pos.distanceTo(from).toFixed(2)} m, najgorsza korekta ${(worst * 1000).toFixed(0)} mm`);
    expect(me.body.pos.distanceTo(from)).toBeGreaterThan(0.1);
    expect(worst).toBeLessThan(0.05);
  });

  it('strzał u gracza i na serwerze trafia w ten sam punkt', () => {
    const { net, a, me } = duel({ lag: 0.05, jitter: 0 });
    quiet(net);
    const mine: Vector3[] = [];
    const real: Vector3[] = [];
    a.match!.bus.on('shot', (e) => e.who === a.match!.human && mine.push(e.to.clone()));
    net.server.bus.on('shot', (e) => e.who === me && real.push(e.to.clone()));
    a.before = (m) => {
      m.humanCmd.attack = Math.floor(net.time * 6) % 2 === 0;
      m.humanCmd.pitch = 0.05;
    };
    net.run(3);
    a.before = (m) => (m.humanCmd.attack = false);
    net.run(0.5);
    expect(real.length).toBeGreaterThan(5);
    expect(mine.length).toBe(real.length);
    mine.forEach((p, i) => expect(p.distanceTo(real[i]), `strzał ${i}`).toBeLessThan(0.001));
  });

  it('cofanie czasu: trafia ten, kto celował w biegnącego na własnym ekranie', () => {
    const { net, a, b, me, foe } = duel({ lag: 0.075, jitter: 0 });
    quiet(net);
    // Pusty, płaski korytarz „long”: strzelec patrzy w poprzek biegu przeciwnika.
    place(me, 88, 62);
    place(foe, 87, 48);
    net.server.director.command = () => createCmd();
    b.before = (m) => {
      m.humanCmd.yaw = Math.floor(net.time * 1.6) % 2 ? Math.PI / 2 : -Math.PI / 2;
      m.humanCmd.forward = 1;
    };
    net.run(0.6);
    let hits = 0;
    let shots = 0;
    net.server.bus.on('hurt', (e) => {
      if (e.attacker === me && e.victim === foe) hits++;
      foe.hp = 100;
    });
    net.server.bus.on('shot', (e) => e.who === me && shots++);
    a.before = (m) => {
      const seen = at(m, foe);
      const my = m.human!;
      const p = seen.prevPos.clone().lerp(seen.body.pos, m.viewAlpha);
      const d = Math.hypot(p.x - my.body.pos.x, p.z - my.body.pos.z);
      // Na ekranie widać klatkę piersiową, a nie punkt nad stopami: w biegu tułów jest pochylony.
      const ribs = hitboxes(seen)[3];
      const chest = ribs.a.clone().add(ribs.b).multiplyScalar(0.5).sub(seen.body.pos).add(p);
      m.humanCmd.yaw = Math.atan2(my.body.pos.x - chest.x, my.body.pos.z - chest.z);
      m.humanCmd.pitch = Math.atan2(chest.y - (my.body.pos.y + 1.63), d);
      m.humanCmd.attack = Math.floor(net.time * 2.5) % 2 === 0;
    };
    net.run(8);
    expect(shots).toBeGreaterThan(8);
    console.log(`trafienia ${hits}/${shots}`);
    expect(hits / shots).toBeGreaterThan(0.85);
    // Na równym łączu obraz przeciwnika czeka tylko na dwie migawki.
    expect(a.match!.delay).toBeLessThan(0.04);
  });

  it('zakup widać od razu i nie znika, zanim potwierdzi go serwer', () => {
    const { net, a, me } = duel({ lag: 0.1, jitter: 0 });
    const m = a.match!;
    const my = m.human!;
    expect(m.buy(my, 'kevlar')).toBe(true);
    let lost = 0;
    net.run(0.6, () => (lost += my.armor === 100 ? 0 : 1));
    expect(lost).toBe(0);
    expect(me.armor).toBe(100);
    expect(my.money).toBe(me.money);
    expect(m.buy(my, 'ak47')).toBe(false);
  });

  it('zwrot zakupu rozstrzyga serwer i wraca w migawce', () => {
    const { net, a, me } = duel({ lag: 0.06, jitter: 0 });
    const s = net.server;
    s.phaseEnd = s.now + 14;
    me.money = 5000;
    net.run(0.4);
    const mine = a.match!.human!;
    a.match!.onRefund = (item) => a.say({ t: 'refund', item });
    expect(a.match!.buy(mine, 'deagle')).toBe(true);
    net.run(0.4);
    expect(me.arms.secondary?.id).toBe('deagle');
    expect(a.match!.refund(mine, 'deagle')).toBe(true);
    net.run(0.4);
    expect(me.arms.secondary?.id).toBe(me.team === 'T' ? 'glock' : 'usp');
    expect(mine.arms.secondary?.id).toBe(me.arms.secondary?.id);
    expect(mine.money).toBe(5000);
    a.say({ t: 'refund', item: '__proto__' });
    a.say({ t: 'gift', item: '__proto__' });
    net.run(0.2);
    expect(me.money).toBe(5000);
    a.match!.onGift = (item) => a.say({ t: 'gift', item });
    const drops = s.drops.length;
    expect(a.match!.gift(mine, 'smoke')).toBe(true);
    net.run(0.2);
    expect(me.money).toBe(4700);
    expect(mine.money).toBe(4700);
    expect(s.drops.length).toBe(drops + 1);
  });

  it('zabójstwo, śmierć i nowa runda docierają do obu graczy', () => {
    const { net, a, b, me, foe } = duel({ lag: 0.05, jitter: 0.02 });
    quiet(net);
    const seen: Record<string, string[]> = { a: [], b: [] };
    for (const [k, c] of [['a', a], ['b', b]] as const) {
      c.match!.bus.on('kill', (e) => seen[k].push(`${e.attacker?.name}>${e.victim.name}`));
      c.match!.bus.on('roundStart', (e: GameEvents['roundStart']) => seen[k].push(`runda ${e.round}`));
    }
    net.server.damage(foe, me, { amount: 500, group: 'head', armorPen: 1, weapon: 'usp', dir: new Vector3(1, 0, 0) });
    net.run(0.4);
    expect(at(b.match!, foe).alive).toBe(false);
    expect(at(a.match!, foe).alive).toBe(false);
    expect(at(a.match!, me).stats.kills).toBe(1);
    net.server.phaseEnd = net.server.now;
    net.run(8);
    expect(seen.a).toEqual(['Ala>Bartek', 'runda 2']);
    expect(seen.b).toEqual(['Ala>Bartek', 'runda 2']);
    expect(at(b.match!, foe).alive).toBe(true);
    expect(at(b.match!, foe).body.pos.distanceTo(foe.body.pos)).toBeLessThan(0.5);
  });

  it('wyjście oddaje miejsce botowi, a powrót z tym samym żetonem przywraca postać', () => {
    const { net, b, foe } = duel({ lag: 0.04, jitter: 0 });
    b.drop();
    net.run(0.5);
    expect(foe.human).toBe(false);
    const c = net.join('Bartek', { lag: 0.04, jitter: 0 }, 'Bartek');
    net.run(0.3);
    c.say({ t: 'join', code: [...net.host.rooms.keys()][0] });
    net.run(0.5);
    expect(foe.human).toBe(true);
    expect(foe.name).toBe('Bartek');
    expect(c.match!.human!.id).toBe(foe.id);
  });

  it('kto zginął, nie dostanie w tej samej rundzie drugiego życia przez zmianę strony', () => {
    const { net, a, me, foe } = duel({ lag: 0.04, jitter: 0 });
    quiet(net);
    net.server.damage(me, foe, { amount: 500, group: 'head', armorPen: 1, weapon: 'glock', dir: new Vector3(1, 0, 0) });
    net.run(0.3);
    a.say({ t: 'side', side: me.team === 'T' ? 'CT' : 'T' });
    net.run(0.5);
    const now = a.match!.human;
    expect(now === null || !now.alive).toBe(true);
  });

  it('wysyłanie komend szybciej niż zegar nie przyspiesza postaci', () => {
    const { net, a, me } = duel({ lag: 0.02, jitter: 0 });
    quiet(net);
    place(me, 88, 62);
    a.mute = true;
    let seq = 100000;
    const w = new Writer();
    let far = 0;
    const from = me.body.pos.clone();
    net.run(1, () => {
      for (let i = 0; i < 5; i++) {
        w.reset();
        writeCmd(w, { seq: ++seq, body: me.id, cmd: { ...createCmd(), forward: 1 }, buys: [], view: 0 });
        a.send(w.done());
      }
      far = Math.hypot(me.body.pos.x - from.x, me.body.pos.z - from.z);
    });
    // Nóż to 250 jednostek/s = 6,35 m/s; odrobienie zaległości mieści się w połowie sekundy.
    expect(far).toBeGreaterThan(3);
    expect(far).toBeLessThan(6.35 * 1.6);
  }, 20000);

  it('śmieci na łączu zamykają tylko to połączenie', () => {
    const { net, a, b } = duel({ lag: 0.02, jitter: 0 });
    a.send(new Uint8Array([MSG_CMD, 1, 2]));
    a.send('{"t":');
    a.send(JSON.stringify({ t: 'side', side: { evil: 1 } }));
    net.run(0.5);
    expect(a.closed).toBe(true);
    expect(b.closed).toBe(false);
    expect(b.match!.ready).toBe(true);
    expect(() => new Reader(new Uint8Array(1)).u16()).toThrow(RangeError);
  });

  it('klient w innej wersji gry dostaje prośbę o odświeżenie i nie wchodzi do pokoju', () => {
    const { net, a } = duel({ lag: 0.02, jitter: 0 });
    const old = new FakeClient(net, 'Stary', { lag: 0.02, jitter: 0 }, 'Stary', PROTOCOL + 1);
    net.clients.push(old);
    old.say({ t: 'join', code: a.room!.code });
    net.run(0.5);
    expect(old.log.some((m) => m.t === 'error' && m.text.includes('Odśwież'))).toBe(true);
    expect(old.log.some((m) => m.t === 'hello')).toBe(false);
    expect(old.room).toBe(null);
  });

  it('dziesięciu graczy w pełnej walce mieści się w rozsądnym łączu', () => {
    const net = new Net(11);
    const all = Array.from({ length: 10 }, (_, i) => net.join(`G${i}`, { lag: 0.03, jitter: 0.02 }));
    all[0].say({ t: 'create', difficulty: 'normal', open: true, mode: 'classic', map: 'piaskowiec' });
    net.run(0.3);
    for (const c of all.slice(1)) c.say({ t: 'join', code: all[0].room!.code });
    net.run(0.3);
    expect(all[0].room!.players.filter((p) => p.side === 'T')).toHaveLength(5);
    all[0].say({ t: 'start' });
    net.run(0.5);
    for (const c of all)
      c.before = (m) => {
        const t = net.time + m.human!.id * 3.1;
        m.humanCmd.yaw = Math.sin(t * 0.9) * 3;
        m.humanCmd.forward = 1;
        m.humanCmd.side = Math.round(Math.sin(t * 3));
        m.humanCmd.attack = Math.sin(t * 2) > 0;
      };
    net.server.phaseEnd = net.server.now;
    net.run(3);
    const before = all.map((c) => c.bytes);
    let moved = 0;
    const last = net.server.combatants.map((c) => c.body.pos.clone());
    net.run(10, () => net.server.combatants.forEach((c, i) => {
      moved += c.body.pos.distanceTo(last[i]);
      last[i].copy(c.body.pos);
    }));
    expect(moved).toBeGreaterThan(80);
    const kbps = all.map((c, i) => ((c.bytes - before[i]) * 8) / 10 / 1000);
    console.log(`łącze na gracza: ${Math.round(Math.max(...kbps))} kb/s`);
    expect(Math.max(...kbps)).toBeLessThan(700);
  }, 60000);
});

describe('multiplayer: tryby i przejmowanie botów', () => {
  it('poległy gracz przejmuje bota na serwerze i wraca do siebie w nowej rundzie', () => {
    const { net, a, b, me, foe } = duel({ lag: 0.05, jitter: 0.01 });
    quiet(net);
    const s = net.server;
    const bot = s.team(me.team).find((c) => !c.human)!;
    a.say({ t: 'takeover', id: bot.id });
    net.run(0.3);
    expect(bot.human).toBe(false);
    s.damage(me, foe, { amount: 500, group: 'chest', armorPen: 1, weapon: 'ak47', dir: new Vector3(1, 0, 0) });
    net.run(0.3);
    let ready = 0;
    a.match!.onReady = () => ready++;
    place(bot, 88, 62, 0.1);
    a.say({ t: 'takeover', id: bot.id });
    net.run(0.4);
    expect(a.match!.human!.id).toBe(bot.id);
    expect(a.match!.me!.id).toBe(me.id);
    expect(ready).toBe(1);
    expect(b.match!.combatants[bot.id].pilot!.id).toBe(me.id);
    let worst = 0;
    a.before = (m) => {
      worst = Math.max(worst, m.correction);
      m.humanCmd.forward = 1;
      m.humanCmd.yaw = 0.1;
    };
    const from = bot.body.pos.clone();
    net.run(1.5);
    expect(bot.body.pos.distanceTo(from)).toBeGreaterThan(2);
    expect(worst).toBeLessThan(0.01);
    expect(at(a.match!, bot).body.pos.distanceTo(bot.body.pos)).toBeLessThan(1);
    a.before = (m) => Object.assign(m.humanCmd, createCmd());
    s.phaseEnd = s.now;
    net.run(9);
    expect(s.round).toBe(2);
    expect(a.match!.human!.id).toBe(me.id);
    expect(a.match!.human!.alive).toBe(true);
    expect(bot.pilot).toBeNull();
    expect(at(a.match!, me).body.pos.distanceTo(me.body.pos)).toBeLessThan(0.01);
  });

  it('wyjście w trakcie prowadzenia bota zwalnia oba ciała, a powrót oddaje własne', () => {
    const { net, a, me, foe } = duel({ lag: 0.02, jitter: 0 });
    quiet(net);
    const s = net.server;
    const bot = s.team(me.team).find((c) => !c.human)!;
    s.damage(me, foe, { amount: 500, group: 'chest', armorPen: 1, weapon: 'ak47', dir: new Vector3(1, 0, 0) });
    a.say({ t: 'takeover', id: bot.id });
    net.run(0.2);
    const code = a.room!.code;
    a.drop();
    net.run(0.2);
    expect(me.human || bot.human).toBe(false);
    expect(bot.pilot).toBeNull();
    const again = net.join('Ala', { lag: 0.02, jitter: 0 });
    again.say({ t: 'join', code });
    net.run(0.4);
    expect(again.match!.human!.id).toBe(me.id);
  });

  it('deathmatch przez sieć: gracz odradza się i dalej steruje bez korekt', () => {
    const net = new Net(5);
    const a = net.join('Ala', { lag: 0.04, jitter: 0 });
    a.say({ t: 'create', difficulty: 'easy', open: true, mode: 'deathmatch', map: 'piaskowiec' });
    net.run(0.3);
    a.say({ t: 'start' });
    net.run(4);
    const s = net.server;
    s.director.command = () => createCmd();
    const me = s.combatants[a.match!.human!.id];
    let born = 0;
    a.match!.bus.on('respawn', ({ who }) => born += who === a.match!.human ? 1 : 0);
    s.damage(me, null, { amount: 500, group: 'chest', armorPen: 1, weapon: 'fall', dir: new Vector3(1, 0, 0) });
    net.run(0.5);
    expect(a.match!.human!.alive).toBe(false);
    net.run(3);
    expect(born).toBe(1);
    expect(a.match!.human!.alive).toBe(true);
    a.before = (m) => (m.humanCmd.forward = 1);
    net.run(1);
    expect(at(a.match!, me).body.pos.distanceTo(me.body.pos)).toBeLessThan(0.6);
  });

  it('zmiana trybu na mniejszy sadza nadmiar graczy na widowni', () => {
    const net = new Net(6);
    const all = Array.from({ length: 4 }, (_, i) => net.join(`G${i}`, { lag: 0.01, jitter: 0 }));
    all[0].say({ t: 'create', difficulty: 'easy', open: true, mode: 'classic', map: 'piaskowiec' });
    net.run(0.2);
    for (const c of all.slice(1)) c.say({ t: 'join', code: all[0].room!.code });
    net.run(0.2);
    all[0].say({ t: 'set', difficulty: 'easy', open: true, mode: 'duel', map: 'piaskowiec' });
    net.run(0.2);
    const r = all[0].room!;
    expect(r.map).toBe('arena');
    expect(r.players.filter((p) => p.side === 'spec')).toHaveLength(2);
    expect(r.players.filter((p) => p.side === 'T')).toHaveLength(1);
  });
});
