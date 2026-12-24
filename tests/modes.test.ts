import { describe, expect, it } from 'vitest';
import type { Vector3 } from 'three';
import { Match, type MatchConfig } from '../src/state/Match';
import { MODES, NET_MODES, mapFor } from '../src/state/Modes';
import { LADDER, raceWeapon } from '../src/state/Race';
import { createCmd, type Combatant, type GunState } from '../src/state/Combatant';
import { GUNS, isGun } from '../src/weapons/WeaponDefs';
import { buildMap } from '../src/map/MapData';
import { NavGrid } from '../src/map/NavGrid';
import { map, nav, place, puppetMatch, run, runUntil } from './helpers';

const live = (m: Match): void => void runUntil(m, 20, () => m.phase === 'live');
const hit = (m: Match, victim: Combatant, attacker: Combatant, weapon: 'ak47' | 'knife' = 'ak47'): void =>
  m.damage(victim, attacker, { amount: 500, group: 'chest', armorPen: 1, weapon, dir: victim.body.pos.clone().normalize() });

/** Mecz z graczem po stronie CT i żywymi botami. */
function played(cfg: Partial<MatchConfig> = {}): Match {
  const m = new Match(map, nav, { playerTeam: 'CT', playerName: 'Ja', difficulty: 'normal', seed: 5, freezeTime: 0.2, ...cfg });
  m.start();
  live(m);
  return m;
}

describe('przejmowanie botów', () => {
  it('poległy gracz dogrywa rundę ciałem bota, a w następnej wraca do siebie', () => {
    const m = played();
    const me = m.human!;
    const bot = m.team('CT').find((c) => !c.human)!;
    const foe = m.team('T')[0];
    expect(m.takeOver(bot)).toBe(false);
    hit(m, me, foe);
    expect(m.takeOver(foe)).toBe(false);
    expect(m.takeOver(bot)).toBe(true);
    expect(m.human).toBe(bot);
    expect(m.me).toBe(me);
    expect(m.director.bots.has(bot.id)).toBe(false);

    // Ciałem steruje gracz.
    place(bot, 88, 62);
    m.humanCmd.yaw = 0.2;
    m.humanCmd.forward = 1;
    const from = bot.body.pos.clone();
    run(m, 0.6);
    expect(bot.yaw).toBeCloseTo(0.2);
    expect(bot.body.pos.distanceTo(from)).toBeGreaterThan(1);

    // Fragi idą na konto gracza, a pieniądze zostają w kieszeni bota.
    const kills = me.stats.kills;
    const money = bot.money;
    hit(m, foe, bot);
    expect(me.stats.kills).toBe(kills + 1);
    expect(bot.stats.kills).toBe(0);
    expect(bot.money).toBeGreaterThan(money);

    // Po śmierci bota można wziąć następnego.
    hit(m, bot, m.team('T')[1]);
    const second = m.team('CT').find((c) => c.alive)!;
    expect(m.takeOver(second)).toBe(true);
    expect(bot.pilot).toBeNull();
    expect(m.director.bots.has(bot.id)).toBe(true);
    for (const c of m.team('T')) if (c.alive) hit(m, c, second);
    run(m, 0.05);
    expect(m.phase).toBe('over');
    expect(runUntil(m, 10, () => m.phase === 'freeze')).toBe(true);
    expect(m.human).toBe(me);
    expect(me.alive && me.pilot === null).toBe(true);
    expect(m.director.bots.size).toBe(9);
    expect(m.combatants.filter((c) => c.human)).toEqual([me]);
  });
});

describe('tryby gry', () => {
  it('każdy tryb ma mapę, a nieznana mapa daje domyślną', () => {
    for (const d of Object.values(MODES)) expect(d.maps.length).toBeGreaterThan(0);
    expect(mapFor('duel', 'piaskowiec')).toBe('arena');
    expect(mapFor('deathmatch', 'arena')).toBe('arena');
    expect(NET_MODES).not.toContain('training');
  });

  it('pojedynek: 1 na 1, do 9 wygranych rund, zmiana stron po ósmej', () => {
    const { m } = puppetMatch({ mode: 'duel', teamSize: undefined });
    expect(m.combatants).toHaveLength(2);
    expect(m.roundsToWin).toBe(9);
    const first = m.team('T')[0];
    for (let i = 0; i < 8; i++) {
      live(m);
      hit(m, m.team('CT')[0], m.team('T')[0]);
      runUntil(m, 12, () => m.phase === 'freeze');
    }
    expect(first.team).toBe('CT');
    expect(m.score.CT).toBe(8);
    live(m);
    hit(m, m.team('T')[0], m.team('CT')[0]);
    expect(runUntil(m, 12, () => m.phase === 'matchEnd')).toBe(true);
    expect(m.winner).toBe('CT');
  });

  it('deathmatch: odradzanie, darmowa broń i koniec po zdobyciu limitu', () => {
    const { m } = puppetMatch({ mode: 'deathmatch', teamSize: 2 });
    live(m);
    const [a] = m.team('T');
    const [b] = m.team('CT');
    expect(m.bomb.carrier).toBeNull();
    expect(m.buy(a, 'awp')).toBe(true);
    hit(m, b, a);
    expect(b.alive).toBe(false);
    expect(m.score.T).toBe(1);
    expect(m.drops).toHaveLength(0);
    run(m, m.mode.respawn + 0.1);
    expect(b.alive).toBe(true);
    expect(b.hp).toBe(100);
    expect(b.arms.primary ?? b.arms.secondary).not.toBeNull();
    m.score.T = m.mode.target! - 1;
    hit(m, b, a);
    expect(m.phase).toBe('matchEnd');
    expect(m.winner).toBe('T');
  });

  it('wyścig zbrojeń: frag daje nową broń, nóż okrada z poziomu, ostatni poziom kończy mecz', () => {
    const { m } = puppetMatch({ mode: 'armsrace', teamSize: 2 });
    live(m);
    const [a] = m.team('T');
    const [b] = m.team('CT');
    expect(a.arms.active).toBe(raceWeapon(0));
    const kill = (x: Combatant, y: Combatant, w: string): void => {
      hit(m, y, x, w as 'ak47');
      if (m.phase === 'live') runUntil(m, 4, () => y.alive);
    };
    kill(a, b, raceWeapon(0));
    expect(a.level).toBe(1);
    expect(a.arms.active).toBe(raceWeapon(1));
    kill(a, b, 'ak47'); // zła broń nie awansuje
    expect(a.level).toBe(1);
    kill(b, a, 'knife');
    expect(a.level).toBe(0);
    expect(b.level).toBe(1);
    a.level = LADDER.length - 1;
    kill(a, b, 'knife');
    expect(m.phase).toBe('matchEnd');
    expect(m.winner).toBe('T');
    for (const id of LADDER) if (isGun(id)) expect(GUNS[id]).toBeDefined();
  });

  it('strzelnica: gracz jest sam, amunicja się nie kończy, cele nie strzelają', () => {
    const m = played({ mode: 'training' });
    expect(m.team('CT')).toHaveLength(1);
    const me = m.human!;
    me.arms.secondary!.reserve = 0;
    run(m, 0.1);
    expect(me.arms.secondary!.reserve).toBeGreaterThan(0);
    let shots = 0;
    m.bus.on('shot', () => shots++);
    run(m, 15);
    expect(shots).toBe(0);
    expect(me.hp).toBe(100);
    expect(m.phase).toBe('live');
  });
});

describe('radio', () => {
  it('bogaty bot kupuje karabin i rzuca go graczowi, a biedna drużyna odmawia', () => {
    const m = played({ freezeTime: 5 });
    const me = m.human!;
    const lines: string[] = [];
    m.bus.on('radio', (e) => lines.push(e.line));
    for (const c of m.team(me.team)) c.money = 800;
    run(m, 0.1);
    expect(m.order(me, 'drop')).toBe(true);
    expect(lines).toEqual(['drop', 'negative']);
    expect(m.order(me, 'drop')).toBe(false); // zbyt szybko po poprzednim
    run(m, 1);
    const rich = m.team(me.team).find((c) => c !== me)!;
    rich.money = 9000;
    m.order(me, 'drop');
    expect(lines.slice(2)).toEqual(['drop', 'roger']);
    expect(rich.money).toBeLessThan(6500);
    expect(m.drops.some((d) => d.item === (me.team === 'T' ? 'ak47' : 'm4a4'))).toBe(true);
  });

  it('znacznik trafia w ścianę, na którą patrzy gracz', () => {
    const m = played({ freezeTime: 5 });
    run(m, 0.1);
    let at: Vector3 | null = null;
    m.bus.on('point', (e) => (at = e.pos));
    expect(m.point(m.human!)).toBe(true);
    expect(at!.distanceTo(m.human!.body.pos)).toBeGreaterThan(1);
  });
});

describe('boty w trybach z odradzaniem', () => {
  for (const [mode, id] of [['deathmatch', 'piaskowiec'], ['armsrace', 'arena']] as const) {
    it(`${mode} na mapie ${id} toczy się bez przestojów`, () => {
      const def = id === 'piaskowiec' ? map : buildMap(id);
      const m = new Match(def, id === 'piaskowiec' ? nav : new NavGrid(def), { playerTeam: null, playerName: '', difficulty: 'normal', seed: 3, mode, freezeTime: 0.5 });
      m.start();
      m.humanCmd = createCmd();
      let kills = 0;
      m.bus.on('kill', () => kills++);
      run(m, 90);
      console.log(`${mode}: ${kills} zabójstw w 90 s, zacięć ${m.director.stuckEvents}`);
      expect(kills).toBeGreaterThan(18);
    }, 60000);
  }
});

describe('zakup dla kolegi', () => {
  const start = (): Match => {
    const m = new Match(map, nav, { playerTeam: 'CT', playerName: 'Ja', difficulty: 'normal', seed: 5, freezeTime: 9 });
    m.start();
    run(m, 0.1);
    return m;
  };

  it('broń ląduje u bota, na którego patrzy gracz, a bot dziękuje', () => {
    const m = start();
    const me = m.human!;
    const mate = m.team('CT').find((c) => c !== me)!;
    m.team('CT').forEach((c, i) => { if (c !== me && c !== mate) place(c, 40 + i * 3, 6); });
    place(me, 50, 12, 0);
    place(mate, 50, 8);
    mate.arms.primary = null;
    me.money = 6000;
    const lines: string[] = [];
    m.bus.on('radio', (e) => { if (e.who === mate) lines.push(e.line); });
    const own = me.arms.primary;
    expect(m.gift(me, 'm4a4')).toBe(true);
    run(m, 1.5);
    expect((mate.arms.primary as GunState | null)?.id).toBe('m4a4');
    expect(me.arms.primary).toBe(own);
    expect(me.money).toBe(6000 - GUNS.m4a4.price);
    expect(lines).toContain('thanks');
  });

  it('nie sprzedaje pancerza, broni drugiej drużyny ani na kredyt i ma limit na rundę', () => {
    const m = start();
    const me = m.human!;
    me.money = 100;
    expect(m.gift(me, 'm4a4')).toBe(false);
    me.money = 16000;
    expect(m.gift(me, 'kevlar')).toBe(false);
    expect(m.gift(me, 'ak47')).toBe(false);
    expect(m.gift(me, 'zeus')).toBe(false);
    let n = 0;
    while (m.gift(me, 'decoy') && n < 50) n++;
    expect(n).toBe(8);
    // Prezentu nie da się zwrócić za gotówkę.
    expect(m.refund(me, 'decoy')).toBe(false);
  });
});

describe('zwrot zakupów', () => {
  it('oddaje pełną cenę za nieużywaną rzecz i tylko raz', () => {
    const m = new Match(map, nav, { playerTeam: 'CT', playerName: 'Ja', difficulty: 'normal', seed: 5, freezeTime: 5 });
    m.start();
    run(m, 0.1);
    const me = m.human!;
    me.money = 6000;
    for (const id of ['m4a4', 'deagle', 'helmet', 'he', 'kit'] as const) expect(m.buy(me, id)).toBe(true);
    for (const id of ['m4a4', 'deagle', 'helmet', 'he', 'kit'] as const) expect(m.refund(me, id)).toBe(true);
    expect(me).toMatchObject({ money: 6000, armor: 0, helmet: false, kit: false });
    expect(me.arms.primary).toBeNull();
    expect(me.arms.secondary?.id).toBe('usp');
    expect(me.arms.active).toBe('usp');
    expect(me.arms.nades.he).toBe(0);
    expect(m.refund(me, 'm4a4')).toBe(false);
  });

  it('nie przyjmuje ostrzelanej broni ani rzeczy z poprzedniej rundy', () => {
    const m = new Match(map, nav, { playerTeam: 'CT', playerName: 'Ja', difficulty: 'normal', seed: 5, freezeTime: 5 });
    m.start();
    run(m, 0.1);
    const me = m.human!;
    me.money = 6000;
    m.buy(me, 'mp9');
    me.arms.primary!.ammo--;
    expect(m.refund(me, 'mp9')).toBe(false);
    expect(m.refund(me, 'usp')).toBe(false);
    me.arms.primary!.ammo++;
    me.receipts.length = 0;
    expect(m.refund(me, 'mp9')).toBe(false);
  });
});
