import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { Match, type MatchConfig } from '../src/state/Match';
import { createCmd, type Combatant } from '../src/state/Combatant';
import { Blast, BLAST_REACH } from '../src/state/Blast';
import type { Bot } from '../src/ai/Bot';
import type { NadeId } from '../src/weapons/WeaponDefs';
import { map, nav, place, run, runUntil } from './helpers';

/** Mecz samych botów; myślą tylko te z podanej drużyny, reszta stoi. */
function scene(team: 'T' | 'CT', cfg: Partial<MatchConfig> = {}): { m: Match; bots: Bot[]; foes: Combatant[] } {
  const m = new Match(map, nav, { playerTeam: null, playerName: '', difficulty: 'normal', seed: 5, freezeTime: 0.2, teamSize: 2, ...cfg });
  const command = m.director.command.bind(m.director);
  m.director.command = (c, dt) => (c.team === team ? command(c, dt) : { ...createCmd(), yaw: c.yaw });
  m.start();
  runUntil(m, 5, () => m.phase === 'live');
  const foes = m.combatants.filter((c) => c.team !== team);
  // Rywale w dalekim kącie: nikt nikogo nie widzi.
  foes.forEach((c, i) => place(c, 85.5, 12 + i * 2));
  return { m, bots: m.team(team).map((c) => m.director.bots.get(c.id)!), foes };
}
function give(b: Bot, kind: NadeId, n = 1): void {
  const { arms } = b.c;
  for (const k of Object.keys(arms.nades) as NadeId[]) arms.nades[k] = 0;
  arms.nades[kind] = n;
}
/** Bot stoi i niczego od niego nie chcemy poza rzutem. */
function idle(b: Bot): void {
  b.setOrder({ kind: 'idle' });
  b.contact = b.target = null;
}

describe('granaty botów', () => {
  it('dym rzucony po wstaniu z kucek ląduje tam, gdzie miał', () => {
    const { m, bots: [b] } = scene('T');
    for (const [x, z] of [[49.5, 44], [51.5, 40], [51, 47]]) {
      // Przerwa między rzutami; w tym czasie bot robi, co chce.
      run(m, 4.1);
      place(b.c, 49.5, 62, 0, map.groundAt(1.5, 14));
      idle(b);
      give(b, 'smoke');
      b.c.body.duck = 1;
      b.c.body.height = 1.37;
      const to = new Vector3(x - 48, map.groundAt(x - 48, z - 48), z - 48);
      const at = m.now;
      let end: Vector3 | null = null;
      m.bus.on('smoke', (e) => (end = e.pos));
      expect(b.throwAt('smoke', to)).toBe(true);
      expect(runUntil(m, 10, () => end !== null), `dym na ${x}, ${z}`).toBe(true);
      expect(Math.hypot(end!.x - to.x, end!.z - to.z)).toBeLessThan(2.5);
      expect(m.now - at).toBeLessThan(8);
    }
  });

  it('po rzucie nie biega z następnym granatem w ręku', () => {
    const { m, bots: [b] } = scene('T');
    place(b.c, 49.5, 62, 0, map.groundAt(1.5, 14));
    idle(b);
    give(b, 'flash', 2);
    b.c.arms.active = 'flash';
    // Pierwsze sekundy rundy bot biegnie z nożem; liczy się tylko to, że odkłada granat.
    expect(runUntil(m, 1.5, () => b.c.arms.active !== 'flash')).toBe(true);
    expect(b.c.arms.nades.flash).toBe(2);
  });

  it('nie przerywa rzutem podkładania ani rozbrajania', () => {
    const { bots: [b] } = scene('T');
    idle(b);
    give(b, 'smoke');
    b.c.body.onGround = true;
    expect(b.canNade('smoke')).toBe(true);
    b.c.planting = 0.5;
    expect(b.canNade('smoke')).toBe(false);
    b.c.planting = 0;
    b.setOrder({ kind: 'plant', pos: b.c.body.pos.clone(), site: 'A' });
    expect(b.canNade('smoke')).toBe(false);
  });

  it('od własnego flasha zawsze się odwraca, a w oczy kolegów go nie rzuca', () => {
    const { m, bots: [b, mate] } = scene('T');
    b.diff.dodge = 0;
    const y = map.groundAt(1.5, 14);
    let worst = 0;
    m.bus.on('flashed', (e) => {
      if (e.who === b.c) worst = Math.max(worst, e.amount);
    });
    for (let k = 0; k < 5; k++) {
      place(b.c, 49.5, 62, 0, y);
      place(mate.c, 85.5, 90);
      idle(b);
      m.grenades.throw(m, b.c, 'flash', 0.5);
      run(m, 2);
    }
    expect(worst).toBeLessThan(1.6);
    give(b, 'flash');
    const to = new Vector3(1.5, map.groundAt(1.5, 0), 0);
    place(b.c, 49.5, 62, 0, y);
    // Gracz stoi przed botem i patrzy w to samo miejsce.
    place(mate.c, 49.5, 58, 0, map.groundAt(1.5, 10));
    mate.c.human = true;
    run(m, 4.1);
    place(mate.c, 49.5, 58, 0, map.groundAt(1.5, 10));
    idle(b);
    expect(b.throwAt('flash', to)).toBe(false);
    mate.c.yaw = Math.PI;
    expect(b.throwAt('flash', to)).toBe(true);
  });

  it('trafiony odkłada granat, zanim wyjmie zawleczkę', () => {
    const { m, bots: [b] } = scene('T');
    place(b.c, 49.5, 62, 0, map.groundAt(1.5, 14));
    idle(b);
    give(b, 'smoke');
    let back = 0;
    expect(b.throwAt('smoke', new Vector3(1.5, map.groundAt(1.5, -4), -4), () => back++)).toBe(true);
    expect(runUntil(m, 2, () => b.c.arms.active === 'smoke')).toBe(true);
    expect(b.c.arms.nadeState).toBe(0);
    b.hurt(new Vector3(1.5, 0, 0));
    expect(back).toBe(1);
    run(m, 0.2);
    expect(b.c.arms.nades.smoke).toBe(1);
  });

  it('przejęty bot z wyjętą zawleczką nie rzuca granatu sam', () => {
    const m = new Match(map, nav, { playerTeam: 'T', playerName: 'Ja', difficulty: 'normal', seed: 5, freezeTime: 0.2 });
    m.start();
    runUntil(m, 5, () => m.phase === 'live');
    const bot = m.team('T').find((c) => c !== m.human)!;
    bot.arms.nades.he = 1;
    Object.assign(bot.arms, { active: 'he', nadeState: 1, nadePullAt: m.now - 1, readyAt: 0 });
    m.human!.hp = 0;
    m.human!.alive = false;
    expect(m.takeOver(bot)).toBe(true);
    run(m, 0.5);
    expect(bot.arms.nades.he).toBe(1);
  });
});

describe('ucieczka z ognia', () => {
  it('przyciśnięty do rogu w ślepym kącie znajduje wyjście z płomieni', () => {
    const { m, bots, foes } = scene('T', { teamSize: 1 });
    foes.forEach((c) => place(c, 10, 90));
    const b = bots[0];
    idle(b);
    // Wnęka drzwi przy bombsite'cie A: jedyna droga prowadzi z powrotem, przez ogień i za róg.
    place(b.c, 93.62, 14.62, 0, 2);
    const p = m.grenades.throw(m, foes[0], 'molotov', 1);
    p.pos.set(92.4 - 48, 2.3, 12.6 - 48);
    p.prev.copy(p.pos);
    p.vel.set(0, -2, 0);
    const burning = (): boolean => m.grenades.fireAt(b.c.body.pos, 0) !== null;
    expect(runUntil(m, 2, burning)).toBe(true);
    // Podskok w miejscu też na chwilę wynosi go z ognia, dlatego liczy się dopiero odejście.
    expect(runUntil(m, 2, () => !burning() && Math.hypot(b.c.body.pos.x - 45.62, b.c.body.pos.z + 33.38) > 2)).toBe(true);
    expect(b.c.hp).toBeGreaterThan(50);
  });
});

describe('ucieczka przed bombą', () => {
  it('schronienie leży poza zasięgiem fali i da się tam dobiec', () => {
    for (const site of ['A', 'B'] as const) {
      const bomb = map.plantSpots[site][0];
      const field = new Blast(nav, bomb.clone());
      const to = field.refuge(bomb, 60, new Vector3());
      expect(field.pathTo(to), site).toBeGreaterThan(BLAST_REACH - 1);
      // Kto ma mało czasu, biegnie tylko tyle, ile zdąży.
      const near = field.refuge(bomb, 15, new Vector3());
      expect(field.pathTo(near)).toBeLessThanOrEqual(15.5);
      expect(field.pathTo(near)).toBeGreaterThan(11);
    }
  });

  it('gdy „save” zostaje odwołany, rozbrajający wraca do bomby', () => {
    const { m, bots, foes } = scene('CT');
    const at = map.plantSpots.A[0];
    foes.forEach((c) => place(c, 10, 90));
    const near = map.spots.filter((s) => s.area === 'A' && s.pos.distanceTo(at) > 7);
    bots.forEach((b, i) => place(b.c, near[i].pos.x + 48, near[i].pos.z + 48, 0, near[i].pos.y));
    m.bomb.state = 'planted';
    m.bomb.site = 'A';
    m.bomb.pos.copy(at);
    m.bomb.explodeAt = m.now + 39;
    const d = m.director as unknown as { shouldSave: () => boolean };
    d.shouldSave = () => true;
    run(m, 5);
    const away = bots.map((b) => (b.order.kind === 'goto' ? b.order.pos.distanceTo(at) : 0));
    for (const x of away) expect(x).toBeGreaterThan(20);
    d.shouldSave = () => false;
    for (const c of foes) {
      c.hp = 0;
      c.alive = false;
    }
    let defused = false;
    m.bus.on('bombDefused', () => (defused = true));
    expect(runUntil(m, 33, () => defused)).toBe(true);
  });
});
