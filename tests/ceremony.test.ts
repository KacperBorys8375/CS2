/** Przebieg meczu wokół rund: rozgrzewka, prezentacja drużyn, przerwa w połowie i rzeczy zostające po poległych. */
import { describe, expect, it } from 'vitest';
import { INTRO_TIME, Match } from '../src/state/Match';
import { START_MONEY } from '../src/state/Economy';
import { bestWeapon, switchTo } from '../src/weapons/WeaponSystem';
import { DT, map, nav, place, puppetMatch, run, runUntil } from './helpers';

const hurt = (m: Match, id: number, by: number): void =>
  m.damage(m.combatants[id], m.combatants[by], { amount: 500, group: 'chest', armorPen: 1, weapon: 'ak47', dir: m.combatants[id].body.pos.clone().setLength(1) });

describe('rozgrzewka', () => {
  it('wszyscy wracają, broń jest darmowa, a potem mecz zaczyna się od zera', () => {
    const { m } = puppetMatch({ warmup: 20, playerTeam: 'CT', playerName: 'Ja' });
    expect(m.phase).toBe('warmup');
    expect(m.mode.bomb).toBe(false);
    const [t] = m.team('T'), [ct] = m.team('CT');
    expect(m.canBuy(ct)).toBe(true);
    expect(m.buy(ct, 'awp')).toBe(true);
    expect(ct.arms.primary?.id).toBe('awp');
    hurt(m, t.id, ct.id);
    expect(t.alive).toBe(false);
    expect(ct.stats.kills).toBe(1);
    run(m, 3);
    expect(t.alive).toBe(true);
    expect(m.score).toEqual({ T: 0, CT: 0 });
    m.skipWarmup();
    expect(m.timeLeft).toBeLessThanOrEqual(3);
    run(m, 3.1);
    expect([m.phase, m.round]).toEqual(['freeze', 1]);
    expect(ct.stats.kills).toBe(0);
    expect(ct.money).toBe(START_MONEY);
    expect(ct.arms.primary).toBeNull();
    expect(m.bomb.carrier).toBe(t);
  });

  it('boty naprawdę walczą w rozgrzewce', () => {
    const m = new Match(map, nav, { playerTeam: null, playerName: '', difficulty: 'hard', seed: 3, warmup: 40 });
    let kills = 0;
    m.bus.on('kill', () => kills++);
    m.start();
    run(m, 39);
    expect(m.phase).toBe('warmup');
    expect(kills).toBeGreaterThan(4);
    expect(m.history).toHaveLength(0);
  });
});

describe('prezentacja i przerwa', () => {
  it('przed pierwszą rundą nie ma zakupów, dopóki trwa prezentacja', () => {
    const { m } = puppetMatch({ ceremony: true, freezeTime: 4 });
    const [ct] = m.team('CT');
    expect(m.introLeft).toBeCloseTo(INTRO_TIME, 1);
    expect(m.canBuy(ct)).toBe(false);
    run(m, 1);
    m.skipIntro();
    expect(m.introLeft).toBe(0);
    expect(m.timeLeft).toBeCloseTo(4, 1);
    expect(m.canBuy(ct)).toBe(true);
    expect(runUntil(m, 5, () => m.phase === 'live')).toBe(true);
  });

  it('w połowie meczu jest przerwa, zmiana stron i nowa prezentacja', () => {
    const { m } = puppetMatch({ ceremony: true, freezeTime: 0.2, mode: 'duel' });
    const { half } = m.mode;
    let breaks = 0;
    for (let i = 1; i <= half; i++) {
      runUntil(m, 9, () => m.phase === 'live');
      const [t] = m.team('T'), [ct] = m.team('CT');
      hurt(m, i % 2 ? t.id : ct.id, i % 2 ? ct.id : t.id);
      runUntil(m, 20, () => {
        if (m.halfBreak) breaks++;
        return m.phase === 'freeze';
      });
      if (i < half) expect([breaks, m.introLeft]).toEqual([0, 0]);
    }
    expect(breaks).toBeGreaterThan(300);
    expect(m.introLeft).toBeGreaterThan(6);
  });
});

describe('rzeczy na ziemi', () => {
  it('po poległym zostają granaty i zestaw, a kolega bierze to, co mu brakuje', () => {
    const { m } = puppetMatch({ teamSize: 2 });
    run(m, 0.2);
    const [a, b] = m.team('CT'), [t] = m.team('T');
    place(a, 49, 72);
    place(b, 60, 72);
    a.kit = true;
    a.arms.nades.flash = 2;
    a.arms.nades.smoke = 1;
    hurt(m, a.id, t.id);
    expect(m.drops.map((d) => d.item).sort()).toEqual(['flash', 'flash', 'kit', 'smoke', 'usp']);
    run(m, 2);
    for (const d of m.drops) d.pos.copy(b.body.pos);
    b.arms.nades.flash = 1;
    run(m, 0.1);
    expect([b.kit, b.arms.nades.flash, b.arms.nades.smoke]).toEqual([true, 2, 1]);
    expect(m.drops.map((d) => d.item).sort()).toEqual(['flash', 'usp']);
  });

  it('G rzuca trzymany granat pod nogi', () => {
    const { m, script } = puppetMatch();
    run(m, 0.2);
    const [t] = m.team('T');
    t.arms.nades.he = 1;
    switchTo(m, t, 'he');
    run(m, 1);
    script.set(t.id, { drop: true });
    run(m, DT);
    script.clear();
    expect(t.arms.nades.he).toBe(0);
    expect(m.drops.map((d) => d.item)).toEqual(['he']);
    expect(t.arms.active).toBe(bestWeapon(t));
  });
});
