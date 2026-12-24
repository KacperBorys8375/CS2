/** Błędy znalezione w przeglądzie kodu; każdy test odtwarza jeden z nich. */
import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { Match, type MatchConfig } from '../src/state/Match';
import { createCmd, freshGun, type Combatant } from '../src/state/Combatant';
import { purchase, refund } from '../src/state/Economy';
import { DT, arm, map, nav, place, puppetMatch, run, runUntil } from './helpers';

const live = (m: Match): void => void runUntil(m, 20, () => m.phase === 'live');
const slay = (m: Match, victim: Combatant, attacker: Combatant): void =>
  m.damage(victim, attacker, { amount: 900, group: 'chest', armorPen: 1, weapon: 'ak47', dir: new Vector3(1, 0, 0) });
function played(cfg: Partial<MatchConfig>): Match {
  const m = new Match(map, nav, { playerTeam: 'CT', playerName: 'Ja', difficulty: 'normal', seed: 5, freezeTime: 0.2, ...cfg });
  m.start();
  return m;
}

describe('zasady', () => {
  it('pominięcie prezentacji nie zostawia botów bez zakupów', () => {
    let poor = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const m = new Match(map, nav, { playerTeam: 'CT', playerName: 'Ja', difficulty: 'normal', seed, mode: 'duel', ceremony: true });
      m.start();
      run(m, 0.5);
      m.skipIntro();
      const bot = m.team('T')[0];
      const { money } = bot;
      live(m);
      run(m, 1);
      if (bot.money === money) poor++;
    }
    expect(poor).toBe(0);
  });

  it('deathmatch kończy się raz, nawet gdy ostatni granat zabija dwóch', () => {
    const m = played({ mode: 'deathmatch' });
    live(m);
    const ends: unknown[] = [];
    m.bus.on('matchEnd', (e) => ends.push(e.winner));
    const [a, b] = m.team('T');
    const me = m.team('CT')[0];
    m.score.CT = m.mode.target! - 1;
    slay(m, a, me);
    slay(m, b, me);
    expect(ends).toEqual(['CT']);
    expect(m.score.CT).toBe(m.mode.target);
  });

  it('dogrywka skrzydłowych nie daje więcej, niż wynosi limit kasy', () => {
    const { m } = puppetMatch({ mode: 'wingman', teamSize: 2 });
    live(m);
    const { half } = m.rules;
    m.round = half * 2;
    m.score = { T: half - 1, CT: half };
    for (const c of m.team('CT')) slay(m, c, m.team('T')[0]);
    runUntil(m, 20, () => m.phase === 'freeze');
    expect(m.overtime).toBe(1);
    const [c] = m.combatants;
    const { money } = c;
    expect(money).toBeGreaterThan(0);
    expect(money).toBeLessThanOrEqual(8000);
  });

  it('zwrot kamizelki oddaje też pieniądze za dokupiony hełm', () => {
    const { m } = puppetMatch();
    const [c] = m.combatants;
    c.money = 1000;
    purchase(c, 'kevlar');
    purchase(c, 'helmet');
    expect(c.money).toBe(0);
    expect(refund(c, 'kevlar')).toBe(true);
    expect([c.money, c.armor, c.helmet]).toEqual([1000, 0, false]);
    expect(refund(c, 'helmet')).toBe(false);
  });

  it('asysta i nagroda za zabójstwo ciałem bota należą do człowieka', () => {
    const m = played({});
    live(m);
    const me = m.human!;
    const [f1, f2] = m.team('T');
    slay(m, me, f1);
    run(m, 0.2);
    const bot = m.team('CT').find((c) => !c.human && c.alive)!;
    expect(m.takeOver(bot)).toBe(true);
    const cash = [me.money, bot.money];
    slay(m, f1, bot);
    expect([me.money - cash[0], bot.money - cash[1]]).toEqual([300, 0]);
    m.damage(f2, bot, { amount: 60, group: 'chest', armorPen: 1, weapon: 'ak47', dir: new Vector3(1, 0, 0) });
    slay(m, f2, m.team('CT').find((c) => c !== me && c !== bot && c.alive)!);
    expect([me.stats.assists, bot.stats.assists]).toEqual([1, 0]);
  });

  it('własny błysk sprzed śmierci nie daje asysty przy własnym zabójstwie', () => {
    const m = played({});
    live(m);
    const me = m.human!;
    const [f1, f2] = m.team('T');
    slay(m, me, f1);
    run(m, 0.2);
    const bot = m.team('CT').find((c) => !c.human && c.alive)!;
    m.takeOver(bot);
    Object.assign(f2, { flashedBy: me, flashStart: m.now, flashUntil: m.now + 3, flashPower: 1 });
    slay(m, f2, bot);
    expect([me.stats.kills, me.stats.assists]).toEqual([1, 0]);
  });
});

describe('rzeczy na ziemi', () => {
  it('E bierze to, na co się patrzy, także gdy odłożona broń wypycha najstarszą', () => {
    const m = played({ mode: 'survival' });
    live(m);
    const me = m.human!;
    place(me, 88, 62);
    arm(m, me, 'mp9');
    m.drops.length = 0;
    for (let i = 0; i < 9; i++) m.dropGun(m.team('CT')[1] ?? me, freshGun('ak47'));
    for (const d of m.drops) d.pos.set(30, 0, 30);
    m.dropGun(me, freshGun('awp'));
    const d = m.drops.at(-1)!;
    d.pos.set(me.body.pos.x, 0.1, me.body.pos.z - 1.2);
    d.resting = true;
    m.humanCmd.use = true;
    run(m, DT * 2);
    expect(me.arms.primary?.id).toBe('awp');
  });

  it('wyrzucenie jedynej broni kończy lunetę i przeładowanie', () => {
    const { m, script } = puppetMatch({ teamSize: 1 });
    live(m);
    const [c] = m.combatants;
    arm(m, c, 'awp');
    c.arms.secondary = null;
    Object.assign(c.arms, { zoom: 1, reloadStart: m.now, reloadEnd: m.now + 3 });
    script.set(c.id, { drop: true });
    m.tick(DT);
    expect([c.arms.active, c.arms.zoom, c.arms.reloadEnd]).toEqual(['knife', 0, 0]);
  });
});

describe('boty', () => {
  it('uciekają też z ognia kolegi, gdy może je zranić', () => {
    const m = played({ teamSize: 5 });
    live(m);
    expect(m.teamFire).toBe(true);
    for (const c of m.team('T')) c.body.pos.set(-40, 0.1, 44);
    const [bot, mate] = m.team('CT').filter((c) => !c.human);
    m.team('T').forEach((c) => (c.maxHp = c.hp = 1e6));
    const cmd = m.director.command.bind(m.director);
    m.director.command = (c, dt) => (c === bot ? cmd(c, dt) : { ...createCmd(), yaw: c.yaw });
    run(m, 6);
    const { fire } = m.grenades as unknown as { fire: { ignite(m: Match, owner: Combatant, id: number, at: Vector3): void } };
    fire.ignite(m, mate, 900, bot.body.pos);
    const hp = bot.hp;
    run(m, 6);
    expect(hp - bot.hp).toBeLessThan(45);
  });

  it('po zestaw idą bez zamiany karabinu na leżący obok pistolet maszynowy', () => {
    const m = played({ teamSize: 5 });
    live(m);
    for (const c of m.team('T')) c.body.pos.set(-40, 0.1, 44);
    const [bot, mate] = m.team('CT').filter((c) => !c.human);
    const cmd = m.director.command.bind(m.director);
    m.director.command = (c, dt) => (c === bot ? cmd(c, dt) : { ...createCmd(), yaw: c.yaw });
    arm(m, bot, 'm4a1s');
    bot.kit = false;
    const at = bot.body.pos;
    m.drop(mate, 'kit')!.pos.set(at.x + 2.3, at.y + 0.2, at.z);
    m.dropGun(mate, freshGun('mp9'));
    m.drops.at(-1)!.pos.set(at.x + 1.7, at.y + 0.2, at.z);
    for (const d of m.drops) d.vel.set(0, 0, 0);
    const b = m.director.bots.get(bot.id)! as unknown as { fetchId: number; fetchUntil: number };
    const got: string[] = [];
    m.bus.on('pickup', (e) => e.who === bot && got.push(e.item));
    b.fetchId = m.drops[0].id;
    b.fetchUntil = m.now + 8;
    run(m, 5);
    expect(got).toEqual(['kit']);
  });
});
