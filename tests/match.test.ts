import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { BOMB_TIME, DEFUSE_KIT_TIME, DEFUSE_TIME, PLANT_TIME, ROUND_TIME, type Match } from '../src/state/Match';
import { denyReason, lossBonus, purchase, settleRound, START_MONEY } from '../src/state/Economy';
import { createCombatant, type Combatant } from '../src/state/Combatant';
import type { Team } from '../src/map/MapData';
import { place, puppetMatch, run, runUntil } from './helpers';

const kill = (m: Match, victim: Combatant, by: Combatant | null = null): void =>
  m.damage(victim, by, { amount: 900, group: 'chest', armorPen: 1, weapon: 'ak47', dir: new Vector3(0, 0, 1) });

/** Mecz 1v1 z T stojącym na bombsicie A i zaczętym podkładaniem. */
function planted(): ReturnType<typeof puppetMatch> & { t: Combatant; ct: Combatant } {
  const p = puppetMatch();
  run(p.m, 0.2);
  const t = p.m.team('T')[0];
  const ct = p.m.team('CT')[0];
  place(t, 78, 18, 0, 2);
  place(ct, 84, 13, 0, 2);
  p.script.set(t.id, { use: true });
  run(p.m, PLANT_TIME + 0.1);
  p.script.delete(t.id);
  return { ...p, t, ct };
}

/** Wygrywa rundę wskazaną stroną i przechodzi do następnej. */
function win(m: Match, side: Team): void {
  runUntil(m, 5, () => m.phase === 'live');
  for (const c of m.team(side === 'T' ? 'CT' : 'T')) kill(m, c);
  runUntil(m, 10, () => m.phase === 'freeze' || m.phase === 'matchEnd');
}

describe('bomba', () => {
  it('podłożenie trwa 3,2 s, działa tylko na bombsicie i daje $300', () => {
    const { m, script } = puppetMatch();
    run(m, 0.2);
    const t = m.team('T')[0];
    place(t, 49.5, 56);
    script.set(t.id, { use: true });
    run(m, 4);
    expect(m.bomb.state).toBe('carried');
    place(t, 78, 18, 0, 2);
    run(m, PLANT_TIME - 0.2);
    expect(m.bomb.state).toBe('carried');
    run(m, 0.3);
    expect(m.bomb).toMatchObject({ state: 'planted', site: 'A' });
    expect(t.money).toBe(START_MONEY + 300);
  });
  it('odlicza 40 s z coraz szybszym pikaniem, wybucha i T wygrywa', () => {
    const { m, t } = planted();
    place(t, 49.5, 80, 0, 0);
    const beeps: number[] = [];
    m.bus.on('bombBeep', () => beeps.push(m.now));
    run(m, BOMB_TIME - 0.5);
    expect(m.bomb.state).toBe('planted');
    const gaps = beeps.slice(1).map((b, i) => b - beeps[i]);
    expect(gaps[0]).toBeGreaterThan(gaps[gaps.length - 1] * 4);
    run(m, 1);
    expect(m.lastEnd).toMatchObject({ winner: 'T', reason: 'bomb' });
    expect(m.team('CT')[0].alive).toBe(false);
  });
  it('rozbrajanie trwa 10 s, z zestawem 5 s, a puszczenie E zeruje postęp', () => {
    for (const kit of [false, true]) {
      const { m, script, ct } = planted();
      ct.kit = kit;
      place(ct, 78.6, 18.4, 0, 2);
      const need = kit ? DEFUSE_KIT_TIME : DEFUSE_TIME;
      script.set(ct.id, { use: true });
      run(m, need - 0.3);
      expect(m.bomb.state).toBe('planted');
      script.delete(ct.id);
      run(m, 0.1);
      expect(ct.defusing).toBe(0);
      script.set(ct.id, { use: true });
      run(m, need + 0.1);
      expect(m.bomb.state).toBe('defused');
      expect(m.lastEnd).toMatchObject({ winner: 'CT', reason: 'defuse' });
    }
  });
  it('śmierć wszystkich T po podłożeniu nie kończy rundy', () => {
    const { m, t } = planted();
    kill(m, t);
    run(m, 1);
    expect(m.phase).toBe('live');
  });
  it('zabity nosiciel upuszcza bombę, a kolega ją podnosi', () => {
    const { m } = puppetMatch({ teamSize: 2 });
    run(m, 0.2);
    const carrier = m.bomb.carrier!;
    const mate = m.team('T').find((c) => c !== carrier)!;
    place(carrier, 49.5, 56);
    place(mate, 49.5, 62);
    kill(m, carrier);
    run(m, 0.1);
    expect(m.bomb.state).toBe('dropped');
    place(mate, 49.5, 56);
    run(m, 0.1);
    expect(m.bomb).toMatchObject({ state: 'carried', carrier: mate });
  });
});

describe('rundy', () => {
  it('po upływie czasu bez bomby wygrywają CT, a żywi T nie dostają pieniędzy', () => {
    const { m } = puppetMatch();
    run(m, 1);
    for (const c of m.combatants) c.money = 1000; // boty zdążyły zrobić zakupy
    run(m, ROUND_TIME);
    expect(m.lastEnd).toMatchObject({ winner: 'CT', reason: 'time' });
    expect(m.team('T')[0].money).toBe(1000);
    expect(m.team('CT')[0].money).toBe(1000 + 3250);
  });
  it('nowa runda czyści wszystko i oddaje sprzęt tylko ocalałym', () => {
    const { m } = puppetMatch({ teamSize: 2 });
    run(m, 0.2);
    const [a, b] = m.team('T');
    a.arms.primary = { id: 'ak47', ammo: 3, reserve: 10 };
    b.arms.primary = { id: 'ak47', ammo: 3, reserve: 10 };
    a.armor = b.armor = 80;
    m.grenades.smokes.push({ id: 1, pos: new Vector3(), start: m.now, end: m.now + 18 });
    kill(m, b);
    expect(m.drops.length).toBe(1);
    for (const c of m.team('CT')) kill(m, c, a);
    run(m, 6.1);
    expect(m.round).toBe(2);
    expect(m.drops.length).toBe(0);
    expect(m.grenades.smokes.length).toBe(0);
    expect(a.arms.primary).toMatchObject({ id: 'ak47', ammo: 30, reserve: 90 });
    expect(a.armor).toBe(80);
    expect(b.arms.primary).toBeNull();
    expect(b.armor).toBe(0);
    expect(m.combatants.every((c) => c.alive && c.hp === 100 && c.planting === 0)).toBe(true);
    expect(m.combatants.filter((c) => c.arms.c4).length).toBe(1);
    expect(a.stats.kills).toBe(2);
  });
  it('po 12 rundach następuje zmiana stron z wyzerowaną kasą, a 13. wygrana kończy mecz', () => {
    const { m } = puppetMatch();
    const first = m.team('T')[0];
    let half = 0;
    let end: Team | null = null;
    m.bus.on('halfTime', () => half++);
    m.bus.on('matchEnd', (e) => (end = e.winner));
    for (let i = 0; i < 12; i++) win(m, 'T');
    expect(half).toBe(1);
    expect(first.team).toBe('CT');
    expect(m.score).toEqual({ T: 0, CT: 12 });
    expect(m.combatants.every((c) => c.money === START_MONEY)).toBe(true);
    win(m, 'CT');
    expect(end).toBe('CT');
    expect(m.phase).toBe('matchEnd');
    expect(m.score.CT).toBe(13);
  });
  it('przy 12:12 rusza dogrywka do 16', () => {
    const { m } = puppetMatch();
    for (let i = 0; i < 12; i++) win(m, i % 2 ? 'T' : 'CT');
    for (let i = 0; i < 12; i++) win(m, i % 2 ? 'T' : 'CT');
    expect(m.score).toEqual({ T: 12, CT: 12 });
    expect(m.phase).toBe('freeze');
    expect(m.roundsToWin).toBe(16);
    expect(m.team('T')[0].money).toBe(10000);
    win(m, 'T');
    win(m, 'T');
    win(m, 'T');
    expect(m.score).toEqual({ T: 12, CT: 15 });
    win(m, 'CT');
    expect(m.phase).toBe('matchEnd');
  });
  it('zakończony mecz zwalnia wszystkich słuchaczy zdarzeń', () => {
    const { m } = puppetMatch();
    let n = 0;
    m.bus.on('roundStart', () => n++);
    m.bus.emit('roundStart', { round: 1 });
    m.dispose();
    m.bus.emit('roundStart', { round: 2 });
    expect(n).toBe(1);
  });
});

describe('ekonomia', () => {
  it('bonus za porażki rośnie do $3400', () => {
    expect([0, 1, 2, 3, 4, 9].map(lossBonus)).toEqual([1400, 1900, 2400, 2900, 3400, 3400]);
  });
  it('T z podłożoną bombą dostają $800 więcej po porażce', () => {
    const pay = (bomb: boolean): number => {
      const t = createCombatant(0, 't', 'T', false);
      t.money = 0;
      settleRound([t], 'CT', 'defuse', bomb, { T: 1, CT: 1 });
      return t.money;
    };
    expect(pay(true) - pay(false)).toBe(800);
  });
  it('sklep pilnuje drużyny, pieniędzy, limitów i dopłaty do hełmu', () => {
    const c = createCombatant(0, 'x', 'CT', false);
    expect(denyReason(c, 'ak47')).toMatch(/drużyny/);
    expect(denyReason(c, 'm4a4')).toMatch(/pieniędzy/);
    c.money = 16000;
    expect(purchase(c, 'kevlar').ok).toBe(true);
    expect(purchase(c, 'helmet').ok).toBe(true);
    expect(c.money).toBe(16000 - 650 - 350);
    purchase(c, 'flash');
    purchase(c, 'flash');
    expect(denyReason(c, 'flash')).toMatch(/liczba/);
    purchase(c, 'm4a4');
    expect(purchase(c, 'awp').replaced?.id).toBe('m4a4');
  });
  it('kupować można tylko w strefie i w czasie zakupów', () => {
    const { m } = puppetMatch();
    run(m, 0.2);
    const ct = m.team('CT')[0];
    expect(m.buy(ct, 'kevlar')).toBe(true);
    place(ct, 49.5, 56);
    expect(m.canBuy(ct)).toBe(false);
    run(m, 21);
    const p = m.map.spawns.CT[0].pos;
    place(ct, p.x + 48, p.z + 48, 0, p.y);
    expect(m.canBuy(ct)).toBe(false);
  });
});
