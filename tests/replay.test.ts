import { describe, expect, it } from 'vitest';
import { Highlights, describe as caption, medalOf, rate, type Beat, type Clip } from '../src/replay/Highlights';
import { Replay, duration, speedAt } from '../src/replay/Replay';
import { Tape } from '../src/replay/Tape';
import type { Combatant } from '../src/state/Combatant';
import { Match, type MatchConfig } from '../src/state/Match';
import type { WeaponId } from '../src/weapons/WeaponDefs';
import { DT, map, nav, place, puppetMatch, run } from './helpers';
import { Net } from './net-helpers';

const beat = (at: number, b: Partial<Beat> = {}): Beat => ({ at, kind: 'kill', points: 1, weapon: 'ak47', headshot: false, trait: '', ...b });
const slay = (m: Match, victim: Combatant, attacker: Combatant, weapon: WeaponId = 'ak47', headshot = false): void =>
  m.damage(victim, attacker, { amount: 900, group: headshot ? 'head' : 'chest', armorPen: 1, weapon, dir: attacker.body.pos.clone().sub(victim.body.pos).normalize() });

/** Mecz bez strzelania, w którym zabójstwa zadaje test. */
function staged(cfg: Partial<MatchConfig> = {}): { m: Match; h: Highlights; step: (sec: number) => void } {
  const { m } = puppetMatch({ teamSize: 5, ...cfg });
  const h = new Highlights(m);
  const step = (sec: number): void => {
    for (let i = Math.round(sec / DT); i > 0; i--) {
      m.tick(DT);
      h.update();
    }
  };
  for (let i = 0; m.phase !== 'live' && i < 2000; i++) step(DT);
  step(5);
  return { m, h, step };
}

function play(clip: Clip, each: (r: Replay) => void = () => {}): { r: Replay; kills: string[]; real: number } {
  const r = new Replay(map, nav, clip);
  const kills: string[] = [];
  r.bus.on('kill', ({ attacker, victim }) => kills.push(`${attacker?.name}>${victim.name}`));
  let real = 0;
  while (!r.done && real < 90) {
    r.tick(r.step);
    real += r.step / r.pace;
    each(r);
  }
  return { r, kills, real };
}

describe('nagranie meczu', () => {
  it('odtwarza ruch, kąty i zdrowie tak, jak było', () => {
    const m = new Match(map, nav, { playerTeam: null, playerName: '', difficulty: 'hard', seed: 4, freezeTime: 0.5 });
    const h = new Highlights(m);
    m.start();
    const seen: { t: number; pos: number[][]; hp: number[]; yaw: number[] }[] = [];
    for (let i = 0; i < 64 * 200 && !h.best; i++) {
      m.tick(DT);
      h.update();
      seen.push({ t: m.now, pos: m.combatants.map((c) => c.body.pos.toArray()), hp: m.combatants.map((c) => c.hp), yaw: m.combatants.map((c) => c.yaw) });
    }
    const clip = h.best!;
    expect(clip).not.toBeNull();
    let checked = 0;
    let worst = 0;
    play(clip, (r) => {
      // W chwili zapisu obraz musi się zgadzać; między klatkami jest wygładzony.
      const s = seen.find((x) => Math.abs(x.t - r.now) < DT);
      if (!s) return;
      checked++;
      r.combatants.forEach((c, i) => {
        if (!c.alive || s.hp[i] <= 0) return;
        worst = Math.max(worst, Math.hypot(c.body.pos.x - s.pos[i][0], c.body.pos.y - s.pos[i][1], c.body.pos.z - s.pos[i][2]));
      });
    });
    expect(checked).toBeGreaterThan(100);
    expect(worst).toBeLessThan(0.2);
  });

  it('wartość, która spada do zera akurat w pełnym zapisie, też wraca', () => {
    const { m } = puppetMatch({ teamSize: 5 });
    run(m, 1);
    const tape = new Tape(m);
    const [c] = m.combatants;
    const from = m.now;
    let keys = 0;
    let key = -Infinity;
    for (let i = 0; i < 64 * 5; i++) {
      m.tick(DT);
      // Luneta i granat znikają dokładnie w chwili pełnego zapisu.
      const full = m.now - key >= 2;
      if (full) key = m.now;
      keys += Number(full);
      c.arms.zoom = keys % 2 ? 1 : 0;
      c.arms.nades.he = keys % 2 ? 1 : 0;
      tape.update();
    }
    const roster = m.combatants.map((x) => ({ name: x.name, human: false, ping: 0, loadout: x.loadout, pilot: null }));
    const r = new Replay(map, nav, { snaps: tape.cut(from, m.now), from: from + 0.1, to: m.now, star: c.id, roster, beats: [beat(m.now)], difficulty: 'easy', mode: 'classic' } as unknown as Clip);
    const seen: number[] = [];
    while (!r.done) {
      r.tick(r.step);
      const z = r.combatants[c.id].arms.zoom;
      if (seen.at(-1) !== z) seen.push(z);
    }
    expect(seen).toEqual([1, 0, 1]);
  });

  it('trzyma tylko potrzebny kawałek meczu i zaczyna go pełnym stanem', () => {
    const { m, h, step } = staged();
    const { tape } = h;
    step(20);
    expect(m.now - tape.start).toBeLessThan(8);
    const cut = tape.cut(m.now - 3, m.now);
    expect(cut[0].key).toBe(true);
    expect(cut[0].at).toBeLessThanOrEqual(m.now - 3);
    const [a, b] = [m.team('CT')[0], m.team('T')];
    slay(m, b[0], a);
    step(9);
    slay(m, b[1], a);
    step(9);
    // Otwarta akcja trzyma w pamięci także swój początek.
    expect(m.now - tape.start).toBeGreaterThan(20);
  });

  it('nowa runda czyści taśmę', () => {
    const { m } = puppetMatch();
    const t = new Tape(m);
    run(m, 1);
    t.update();
    expect(t.size).toBeGreaterThan(0);
    t.reset();
    expect(t.cut(0, 999)).toHaveLength(0);
  });
});

describe('wybór najlepszej akcji', () => {
  it('więcej zabójstw i szybsze są warte więcej', () => {
    expect(rate([beat(0), beat(3), beat(6)], 0, false)).toBeGreaterThan(rate([beat(0), beat(3)], 0, false) + 1);
    expect(rate([beat(0), beat(1)], 0, false)).toBeGreaterThan(rate([beat(0), beat(5)], 0, false));
    expect(rate([beat(0), beat(3)], 3, true)).toBeGreaterThan(rate([beat(0), beat(3), beat(6)], 0, false));
  });

  it('zwykłe zabójstwo nie zasługuje na powtórkę, a podwójne tak', () => {
    const { m, h, step } = staged();
    const [a, foes] = [m.team('CT')[0], m.team('T')];
    slay(m, foes[0], a);
    step(3);
    expect(h.best).toBeNull();
    slay(m, foes[1], a);
    step(3);
    expect(h.best).toMatchObject({ star: a.id, title: 'Podwójne zabójstwo', team: 'CT' });
    expect(h.best!.beats).toHaveLength(2);
  });

  it('długa przerwa dzieli akcje, a lepsza wypiera gorszą', () => {
    const { m, h, step } = staged();
    const [a, b] = m.team('CT');
    const foes = m.team('T');
    slay(m, foes[0], a);
    step(14);
    slay(m, foes[1], a);
    step(3);
    expect(h.best).toBeNull();
    for (const f of foes.slice(2, 4)) slay(m, f, b, 'ak47', true);
    step(3);
    expect(h.best!.star).toBe(b.id);
  });

  it('zabójstwa kolegów i własna śmierć się nie liczą', () => {
    const { m, h, step } = staged();
    const [a, b, c] = m.team('CT');
    slay(m, b, a);
    slay(m, c, a);
    step(3);
    expect(h.best).toBeNull();
  });

  it('sam na kilku po wygranej rundzie dostaje swój tytuł', () => {
    const { m, h, step } = staged({ teamSize: 3 });
    const [a, ...mates] = m.team('CT');
    const foes = m.team('T');
    for (const c of mates) slay(m, c, foes[0]);
    step(0.2);
    for (const f of foes) {
      slay(m, f, a, 'deagle');
      step(1);
    }
    step(2);
    expect(h.best).toMatchObject({ star: a.id, title: 'Sam na trzech' });
    expect(h.best!.detail).toContain('Desert Eagle');
  });

  it('nagranie obejmuje zabójstwo, które skończyło mecz', () => {
    const { m, h, step } = staged({ mode: 'wingman', teamSize: undefined });
    const [a] = m.team('CT');
    const foes = m.team('T');
    slay(m, foes[0], a, 'ak47', true);
    step(0.5);
    m.tick(DT);
    // Ostatnie zabójstwo i koniec meczu w tym samym ticku: żadnej klatki pomiędzy.
    slay(m, foes[1], a, 'ak47', true);
    m.bus.emit('matchEnd', { winner: 'CT' });
    const { kills } = play(h.best!);
    expect(kills).toEqual(foes.map((f) => `${a.name}>${f.name}`));
  });

  it('podpisy odmieniają liczby i wymieniają broń', () => {
    const five = [0, 1, 2, 3, 4].map((i) => beat(i, { headshot: true }));
    expect(caption(five, 0, 5, 'runda 3')).toEqual({ title: 'As', detail: 'AK-47, same headshoty, runda 3' });
    expect(caption([beat(0, { weapon: 'knife', trait: 'Nożem' }), beat(1, { headshot: true })], 0, 5, '')).toEqual({ title: 'Podwójne zabójstwo', detail: 'nóż i AK-47, headshot, nożem' });
    expect(caption([beat(0, { kind: 'defuse', trait: 'Rozbrojenie w ostatniej chwili' })], 0, 5, 'runda 9')).toEqual({ title: 'Rozbrojenie w ostatniej chwili', detail: 'runda 9' });
    expect(caption([0, 1, 2, 3, 4, 5].map((i) => beat(i)), 0, 5, '').title).toBe('6 zabójstw z rzędu');
    expect(medalOf(4, 4)).toBe('ace');
    expect(medalOf(1, 5)).toBeNull();
  });
});

describe('odtwarzanie', () => {
  it('zwalnia przy ostatnim zabójstwie i przewija przestoje', () => {
    const beats = [beat(3), beat(13), beat(15)];
    expect(speedAt(3, beats)).toBe(1);
    expect(speedAt(8, beats)).toBeGreaterThan(3);
    expect(speedAt(12.5, beats)).toBe(1);
    expect(speedAt(15, beats)).toBeLessThan(0.5);
    expect(duration({ from: 0, to: 16.7, beats })).toBeLessThan(14);
    // Rozbrojenie nie ma chwili, na której warto zwalniać.
    expect(speedAt(3, [beat(3, { kind: 'defuse' })])).toBe(1);
  });

  it('pokazuje akcję od przodu, a wcześniejszych zabójstw nie ogłasza', () => {
    const { m, h, step } = staged();
    const [a, b] = m.team('CT');
    const foes = m.team('T');
    place(a, 40, 40);
    slay(m, foes[4], b);
    step(6);
    for (const f of foes.slice(0, 3)) {
      slay(m, f, a);
      step(1.5);
    }
    step(3);
    const clip = h.best!;
    const { r, kills, real } = play(clip);
    expect(r.star.id).toBe(a.id);
    expect(r.human).toBeNull();
    expect(kills).toEqual(foes.slice(0, 3).map((f) => `${a.name}>${f.name}`));
    // Kto zginął przed nagraniem, leży od początku.
    expect(new Replay(map, nav, clip).combatants[foes[4].id].alive).toBe(false);
    expect(real).toBeLessThan(duration(clip) + 1);
    expect(r.progress).toBe(1);
    // Drugie obejrzenie wygląda tak samo.
    expect(play(clip).kills).toEqual(kills);
  });

  it('działa też z meczu sieciowego, z nazwami graczy', () => {
    const net = new Net();
    const c = net.join('Ala');
    net.run(0.5);
    c.say({ t: 'create', difficulty: 'normal', open: true, mode: 'classic', map: 'piaskowiec' });
    net.run(0.5);
    c.say({ t: 'start' });
    net.run(1);
    const cm = c.match!;
    expect(cm).not.toBeNull();
    const h = new Highlights(cm);
    const tick = cm.tick.bind(cm);
    cm.tick = (dt) => {
      tick(dt);
      h.update();
    };
    const s = net.server;
    for (let i = 0; i < 60 && s.phase !== 'live'; i++) net.run(0.5);
    net.run(4);
    const me = s.combatants[cm.human!.id];
    const foes = s.team(me.team === 'T' ? 'CT' : 'T').filter((x) => x.alive).slice(0, 2);
    for (const f of foes) {
      slay(s, f, me);
      net.run(0.7);
    }
    net.run(3);
    expect(h.best).toMatchObject({ star: me.id, name: 'Ala' });
    expect(play(h.best!).kills.filter((k) => k.startsWith('Ala>')).length).toBeGreaterThanOrEqual(2);
  });
});
