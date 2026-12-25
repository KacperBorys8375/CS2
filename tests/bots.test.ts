import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { Match, type MatchConfig } from '../src/state/Match';
import { createCmd, freshGun, type Combatant, type UserCmd } from '../src/state/Combatant';
import type { RadioLine } from '../src/state/Radio';
import { PER_ROUND, SAME_GAP, TEAM_GAP } from '../src/ai/Comms';
import { Aim } from '../src/ai/Aim';
import { DIFFICULTIES, type Difficulty } from '../src/ai/Difficulty';
import { PathFinder } from '../src/ai/PathFinder';
import { botBuy, rollTaste, type BuyPlan } from '../src/ai/BotBuy';
import { GUNS } from '../src/weapons/WeaponDefs';
import { buildMap } from '../src/map/MapData';
import { NavGrid } from '../src/map/NavGrid';
import { SmokeVolume } from '../src/weapons/SmokeVolume';
import { DEG, Rng, wrapAngle } from '../src/engine/math';
import { DT, arm, map, nav, place, run, runUntil } from './helpers';

/** Mecz z graczem, w którym boty myślą same. */
function played(cfg: Partial<MatchConfig> = {}): Match {
  const m = new Match(map, nav, { playerTeam: 'CT', playerName: 'Ja', difficulty: 'normal', seed: 5, freezeTime: 0.2, ...cfg });
  m.start();
  runUntil(m, 5, () => m.phase === 'live');
  return m;
}
const mates = (m: Match): Combatant[] => m.team(m.human!.team).filter((c) => c !== m.human && c.alive);
/** Rywale nie przeszkadzają: stoją u siebie i nic nie robią. */
function pacify(m: Match): void {
  const own = m.human!.team;
  const command = m.director.command.bind(m.director);
  m.director.command = (c, dt) => (c.team === own ? command(c, dt) : { ...createCmd(), yaw: c.yaw });
}
const flat = (a: Vector3, b: Vector3): number => Math.hypot(a.x - b.x, a.z - b.z);

describe('rozkazy gracza', () => {
  it('„za mną”: najbliższe boty idą za graczem w odstępie, jeden potwierdza, a po śmierci gracza wracają do siebie', () => {
    const m = played();
    pacify(m);
    const me = m.human!;
    const lines: RadioLine[] = [];
    m.bus.on('radio', (e) => lines.push(e.line));
    expect(m.order(me, 'follow')).toBe(true);
    run(m, 1.5);
    expect(lines.filter((l) => l === 'roger')).toHaveLength(1);
    const team = mates(m).filter((c) => m.director.bots.get(c.id)!.order.kind === 'follow');
    expect(team.length).toBeGreaterThanOrEqual(2);
    expect(team.length).toBeLessThanOrEqual(3);

    // Gracz idzie w stronę midu, potem staje.
    const path = nav.findPath(me.body.pos, map.spots.find((s) => s.area === 'MID')!.pos)!;
    let i = 1;
    runUntil(m, 14, () => {
      const p = path[Math.min(i, path.length - 1)];
      if (flat(p, me.body.pos) < 0.6 && i < path.length - 1) i++;
      m.humanCmd.yaw = Math.atan2(me.body.pos.x - p.x, me.body.pos.z - p.z);
      m.humanCmd.forward = flat(p, me.body.pos) > 0.6 ? 1 : 0;
      return i === path.length - 1 && m.humanCmd.forward === 0;
    });
    m.humanCmd.forward = 0;
    run(m, 4);
    for (const c of team) {
      const d = flat(c.body.pos, me.body.pos);
      expect(d, c.name).toBeLessThan(8);
      expect(d, c.name).toBeGreaterThan(1);
    }
    // Na postoju nie patrzą wszyscy tam, gdzie gracz.
    const away = team.filter((c) => Math.abs(wrapAngle(c.yaw - me.yaw)) > 0.8);
    expect(away.length).toBeGreaterThanOrEqual(team.length - 1);

    m.damage(me, m.team('T')[0], { amount: 500, group: 'chest', armorPen: 1, weapon: 'ak47', dir: new Vector3(0, 0, 1) });
    run(m, 1);
    // Kto akurat walczy, kończy najpierw wymianę ognia; reszta wraca do siebie od razu.
    const still = team.filter((c) => c.alive && m.director.bots.get(c.id)!.order.kind === 'follow');
    for (const c of still) expect(m.director.bots.get(c.id)!.busy, c.name).toBe(true);
    expect(still.length).toBeLessThan(team.length);
    // Wymiana z pistoletu przez całą mapę mogłaby trwać długo: rywale znikają z oczu.
    m.team('T').forEach((c, k) => place(c, 10 + k, 90));
    run(m, 6);
    for (const c of team) if (c.alive) expect(m.director.bots.get(c.id)!.order.kind, c.name).not.toBe('follow');
  });

  it('„za mną” wygasa samo', () => {
    const m = played();
    pacify(m);
    m.order(m.human!, 'follow');
    run(m, 1);
    expect(mates(m).some((c) => m.director.bots.get(c.id)!.order.kind === 'follow')).toBe(true);
    run(m, 41);
    expect(mates(m).some((c) => m.director.bots.get(c.id)!.order.kind === 'follow')).toBe(false);
  });

  it('T zmieniają cel ataku i idą z miejsca, w którym stoją', () => {
    const m = played({ playerTeam: 'T' });
    pacify(m);
    run(m, 14);
    const from = new Map(mates(m).map((c) => [c.id, c.body.pos.clone()]));
    for (const site of ['B', 'A'] as const) {
      m.order(m.human!, site === 'A' ? 'goA' : 'goB');
      expect(m.director.strategy.site).toBe(site);
      for (const c of mates(m)) {
        const o = m.director.bots.get(c.id)!.order;
        expect(o.kind).toBe('route');
        // Następny punkt nie cofa na spawn.
        if (o.kind === 'route' && flat(from.get(c.id)!, map.spawns.T[0].pos) > 25) expect(o.index).toBeGreaterThan(0);
      }
      run(m, 1);
    }
  });

  it('CT przesuwają obronę, ale przy pełnym składzie ktoś zostaje', () => {
    const m = played();
    pacify(m);
    run(m, 10);
    m.order(m.human!, 'goB');
    run(m, 2);
    const areas = mates(m).map((c) => m.director.bots.get(c.id)!.order).map((o) => (o.kind === 'hold' ? o.spot.area : '-'));
    expect(areas.filter((a) => a === 'B').length).toBe(3);
  });

  it('na mapie z jednym bombsite’em „na B” niczego nie zmienia', () => {
    const arena = buildMap('arena');
    expect(arena.siteIds).toHaveLength(1);
    for (const playerTeam of ['T', 'CT'] as const) {
      const m = new Match(arena, new NavGrid(arena), { playerTeam, playerName: 'Ja', difficulty: 'normal', seed: 5, freezeTime: 0.2, mode: 'wingman' });
      m.start();
      runUntil(m, 5, () => m.phase === 'live');
      run(m, 3);
      const before = mates(m).map((c) => m.director.bots.get(c.id)!.order);
      m.director.onOrder(m.human!, 'goB');
      expect(mates(m).map((c) => m.director.bots.get(c.id)!.order)).toEqual(before);
      expect(arena.siteIds).toContain(m.director.strategy.site);
    }
  });

  it('„trzymajcie pozycje” zatrzymuje w pobliżu na kilkanaście sekund', () => {
    const m = played({ playerTeam: 'T' });
    pacify(m);
    run(m, 8);
    const at = new Map(mates(m).map((c) => [c.id, c.body.pos.clone()]));
    m.order(m.human!, 'hold');
    run(m, 13);
    for (const c of mates(m)) {
      if (c.arms.c4) continue;
      expect(m.director.bots.get(c.id)!.order.kind).toBe('hold');
      expect(flat(c.body.pos, at.get(c.id)!), c.name).toBeLessThan(15);
    }
    // Rozkaz wygasa; jeśli w tym czasie padła bomba, boty stoją dalej, ale już przy niej.
    run(m, 10);
    for (const c of mates(m)) expect(m.director.orders.has(m.director.bots.get(c.id)!), c.name).toBe(false);
    if (m.bomb.state !== 'planted') expect(mates(m).some((c) => m.director.bots.get(c.id)!.order.kind !== 'hold')).toBe(true);
  });

  it('bot z bombą nie idzie za graczem, a wskazane miejsce sprawdza najwyżej dwóch', () => {
    const m = played({ playerTeam: 'T' });
    pacify(m);
    const carrier = mates(m)[0];
    for (const c of m.team('T')) c.arms.c4 = c === carrier;
    m.bomb.carrier = carrier;
    run(m, 0.5);
    m.order(m.human!, 'follow');
    expect(m.director.bots.get(carrier.id)!.order.kind).not.toBe('follow');
    m.order(m.human!, 'spread');
    run(m, 1);
    m.order(m.human!, 'spread');
    m.director.onPoint(m.human!, map.routes.short[1].clone(), false);
    const sent = mates(m).filter((c) => m.director.bots.get(c.id)!.order.kind === 'goto');
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.length).toBeLessThanOrEqual(2);
  });
});

describe('meldunki', () => {
  it('są rzadkie, bez powtórek i tylko od żywych', () => {
    const m = new Match(map, nav, { playerTeam: null, playerName: '', difficulty: 'hard', seed: 8, freezeTime: 2 });
    const last: Record<string, number> = {};
    const same: Record<string, number> = {};
    let count: Record<string, number> = {};
    let all = 0;
    m.bus.on('roundStart', () => (count = {}));
    m.bus.on('radio', (e) => {
      const t = e.who.team;
      expect(e.who.alive).toBe(true);
      expect(m.now - (last[t] ?? -100)).toBeGreaterThanOrEqual(TEAM_GAP - 0.01);
      const key = t + e.line + e.place;
      // Odstęp liczy się od zgłoszenia, a mówi się ułamek sekundy później.
      expect(m.now - (same[key] ?? -100)).toBeGreaterThan(SAME_GAP - 1.2);
      last[t] = same[key] = m.now;
      count[t] = (count[t] ?? 0) + 1;
      expect(count[t]).toBeLessThanOrEqual(PER_ROUND);
      all++;
    });
    m.start();
    while (m.round <= 6) m.tick(DT);
    expect(all).toBeGreaterThan(6);
  });
});

describe('celowanie', () => {
  /** Czas (s) od zauważenia do pierwszego trzymania celownika na celu i największe przestrzelenie. */
  function flick(d: Difficulty, seed: number): number {
    const aim = new Aim(DIFFICULTIES[d], new Rng(seed), 1);
    const cmd = createCmd();
    const goal = 40 * DEG;
    const size = Math.atan2(0.2, 15);
    aim.engage(1);
    let on = 0;
    for (let t = 0; t < 6; t += DT) {
      on = aim.track(cmd, goal, 0, size, { yaw: 0, pitch: 0 }, t, DT) < size ? on + DT : 0;
      if (on > 0.12) return t;
    }
    return 6;
  }
  it('rzut celownikiem jest skończony, a lepszy bot trafia szybciej', () => {
    const avg = (d: Difficulty): number => Array.from({ length: 60 }, (_, i) => flick(d, i + 1)).reduce((a, b) => a + b) / 60;
    const [easy, normal, hard, expert] = (['easy', 'normal', 'hard', 'expert'] as const).map(avg);
    console.log(`celownik na celu 40° dalej, 15 m: ${[easy, normal, hard, expert].map((x) => x.toFixed(2)).join(' / ')} s`);
    expect(easy).toBeGreaterThan(normal);
    expect(normal).toBeGreaterThan(hard);
    expect(hard).toBeGreaterThan(expert);
    // Człowiek potrzebuje na to ok. 0,4–1 s; weteran nie może być szybszy.
    expect(normal).toBeGreaterThan(0.45);
    expect(expert).toBeGreaterThan(0.2);
  });
});

/** Dwóch zawodników naprzeciw siebie na longu; myśli tylko T. */
function duelists(cfg: Partial<MatchConfig> = {}, gap = 14): { m: Match; bot: Combatant; foe: Combatant } {
  const m = new Match(map, nav, { playerTeam: null, playerName: '', difficulty: 'hard', seed: 4, teamSize: 1, freezeTime: 0.1, ...cfg });
  m.start();
  run(m, 0.2);
  const bot = m.team('T')[0];
  const foe = m.team('CT')[0];
  const command = m.director.command.bind(m.director);
  m.director.command = (c, dt) => (c === bot ? command(c, dt) : { ...createCmd(), yaw: c.yaw });
  bot.arms.c4 = false;
  place(bot, 85.5, 52 + gap / 2, 0);
  place(foe, 85.5, 52 - gap / 2, Math.PI);
  m.director.lastCommand(bot).yaw = 0;
  m.director.bots.get(bot.id)!.setOrder({ kind: 'goto', pos: bot.body.pos.clone(), look: foe.body.pos.clone().setY(1.5), quiet: false });
  return { m, bot, foe };
}

describe('nowe bronie w rękach bota', () => {
  it('rewolwer: ściąga spust i trafia', () => {
    const { m, bot, foe } = duelists();
    arm(m, bot, 'r8');
    let shots = 0;
    m.bus.on('shot', (e) => (shots += Number(e.who === bot && e.weapon === 'r8')));
    expect(runUntil(m, 12, () => !foe.alive)).toBe(true);
    expect(shots).toBeGreaterThan(0);
  });

  it('paralizator: podchodzi na zasięg i zabija', () => {
    const { m, bot, foe } = duelists({}, 5);
    bot.arms.taser = freshGun('zeus');
    foe.yaw = 0; // odwrócony plecami
    let weapon = '';
    m.bus.on('kill', (e) => (weapon = e.weapon));
    // Bot decyduje losowo, czy sięgnie po paralizator; bez broni palnej nie ma wyboru.
    bot.arms.primary = bot.arms.secondary = null;
    m.director.bots.get(bot.id)!.target = null;
    expect(runUntil(m, 10, () => !foe.alive)).toBe(true);
    expect(['zeus', 'knife']).toContain(weapon);
  });

  for (const id of ['glock', 'famas', 'aug', 'scar20', 'negev', 'nova', 'cz75', 'awp'] as const) {
    it(`${id}: bot umie tym zabić z ${id === 'nova' ? 7 : 14} m`, () => {
      const { m, bot, foe } = duelists({}, id === 'nova' ? 7 : 14);
      arm(m, bot, id);
      expect(runUntil(m, 20, () => !foe.alive)).toBe(true);
    });
  }

  it('sam nóż: bot dobiega i tnie', () => {
    const { m, bot, foe } = duelists();
    bot.arms.primary = bot.arms.secondary = null;
    bot.arms.active = 'knife';
    expect(runUntil(m, 15, () => !foe.alive)).toBe(true);
  });
});

describe('zakupy', () => {
  /** Kupuje dla każdego zawodnika drużyny przy zadanych pieniądzach, wiele razy z różnym gustem. */
  function shop(team: 'T' | 'CT', money: number, plan: BuyPlan, each: (c: Combatant) => void): void {
    const m = new Match(map, nav, { playerTeam: null, playerName: '', difficulty: 'normal', seed: 3, freezeTime: 30 });
    m.start();
    for (let i = 0; i < 60; i++)
      for (const c of m.team(team)) {
        c.money = money;
        c.armor = 0;
        c.helmet = c.kit = false;
        c.receipts.length = 0;
        Object.assign(c.arms, { primary: null, secondary: freshGun(team === 'T' ? 'glock' : 'usp'), taser: null, nades: { he: 0, flash: 0, smoke: 0, molotov: 0, decoy: 0 } });
        botBuy(m, c, plan, false, rollTaste(m.rng));
        expect(c.money).toBeGreaterThanOrEqual(0);
        each(c);
      }
  }

  it('pełny zakup: zawsze karabin i pancerz, a w drużynie są różne bronie i ogień', () => {
    for (const team of ['T', 'CT'] as const) {
      const guns = new Set<string>();
      let fire = 0;
      shop(team, 6000, 'full', (c) => {
        expect(GUNS[c.arms.primary!.id].kind).toBe('rifle');
        expect(c.armor).toBe(100);
        guns.add(c.arms.primary!.id);
        fire += c.arms.nades.molotov;
      });
      expect(guns.size).toBeGreaterThan(1);
      expect(fire).toBeGreaterThan(100);
    }
  });

  it('eko oszczędza, a force kupuje coś lepszego od pistoletu startowego', () => {
    let spent = 0;
    shop('T', 2000, 'eco', (c) => (spent += 2000 - c.money));
    expect(spent / 300).toBeLessThan(500);
    const guns = new Set<string>();
    let armed = 0;
    shop('CT', 2600, 'force', (c) => {
      if (c.arms.primary) guns.add(c.arms.primary.id);
      armed += Number(!!c.arms.primary && c.armor > 0);
    });
    expect(armed).toBeGreaterThan(270);
    expect(guns.size).toBeGreaterThanOrEqual(1);
  });
});

describe('uczciwość', () => {
  it('nie strzela w dym, dopóki nikogo za nim nie zobaczył', () => {
    let hidden = 0;
    for (const seed of [4, 5, 6, 7, 8]) {
      const { m, bot, foe } = duelists({ seed });
      // Przeciwnik staje za dymem dopiero wtedy, gdy ten zdąży urosnąć.
      const spot = foe.body.pos.clone();
      place(foe, 10, 90);
      m.grenades.smokes.push(new SmokeVolume(99, new Vector3(85.5 - 48, 0.1, 52 - 48), m.now, m.world));
      run(m, 1.5);
      place(bot, 85.5, 59, 0);
      place(foe, spot.x + 48, spot.z + 48, Math.PI);
      arm(m, bot, 'ak47');
      const b = m.director.bots.get(bot.id)!;
      b.target = b.contact = null;
      m.perception.reset();
      let shots = 0;
      m.bus.on('shot', () => shots++);
      const eyes = (c: Combatant): Vector3 => c.body.pos.clone().setY(c.body.pos.y + 1.6);
      expect(m.grenades.smokeBlocks(eyes(bot), eyes(foe))).toBe(true);
      // Bot może wyjść zza dymu i wtedy wolno mu strzelać; liczy się czas, gdy nic nie widzi.
      for (let t = 0; t < 6 && !b.contact && !m.perception.get(bot, foe).visible; t += DT) {
        m.tick(DT);
        hidden += DT;
      }
      expect(shots, `ziarno ${seed}`).toBe(0);
    }
    expect(hidden).toBeGreaterThan(5);
  });

  it('CT oddają zalany bombsite i odbijają go razem, a bez podłożenia wracają na stanowiska', () => {
    const m = played({ playerTeam: 'T' });
    const command = m.director.command.bind(m.director);
    m.director.command = (c, dt) => (c.team === 'CT' ? command(c, dt) : { ...createCmd(), yaw: c.yaw });
    const cts = m.team('CT');
    // Decyzja bywa losowa, a tu sprawdzamy, co dzieje się po niej.
    (m.director as unknown as { shouldCede(hot: string, attackers: number): boolean }).shouldCede = (_hot, attackers) => attackers >= 3;
    run(m, 6);
    // Cała drużyna T stoi na A, a strzały nikogo nie zabijają: liczy się sama decyzja.
    const goal = map.plantSpots.A[0];
    m.team('T').forEach((c, i) => place(c, goal.x + 48 + (i % 3) * 1.4 - 1.4, goal.z + 48 + (i > 2 ? 1.4 : 0), 0, goal.y));
    const keep = (): void => {
      for (const c of m.combatants) c.hp = 100;
    };
    const orders = (): string[] => cts.map((c) => m.director.bots.get(c.id)!.order.kind);
    let back = false;
    for (let i = 0; i < 64 * 15 && !back; i++) {
      keep();
      m.tick(DT);
      back = orders().every((k) => k === 'goto');
    }
    expect(back).toBe(true);
    // Czekają przed bombsite'em, a nie wchodzą po jednym.
    for (let i = 0; i < 64 * 9; i++) {
      keep();
      m.tick(DT);
    }
    const near = cts.filter((c) => flat(c.body.pos, goal) < 9).length;
    expect(near).toBeLessThanOrEqual(1);
    for (let i = 0; i < 64 * 30 && !orders().includes('hold'); i++) {
      keep();
      m.tick(DT);
    }
    expect(orders()).toContain('hold');
  });

  it('doświadczeni obrońcy we dwóch nie uciekają przed czterema, a sam na czterech bywa, że tak', () => {
    const m = played({ difficulty: 'expert', playerTeam: null });
    const d = m.director as unknown as { shouldCede(hot: 'A', attackers: number, bots: unknown[]): boolean; cedeKey: string };
    const bots = m.team('CT').map((c) => m.director.bots.get(c.id)!);
    const at = map.plantSpots.A[0];
    const asked = (near: number): number => {
      bots.forEach((b, i) => (i < near ? place(b.c, at.x + 48 + i, at.z + 48, 0, at.y) : place(b.c, 48, 80 + i)));
      let n = 0;
      for (let i = 0; i < 200; i++) {
        d.cedeKey = '';
        if (d.shouldCede('A', 4, bots)) n++;
      }
      return n;
    };
    expect(asked(2)).toBe(0);
    expect(asked(1)).toBeGreaterThan(20);
    expect(asked(1)).toBeLessThan(80);
  });

  it('pojedynek: bot nie kampi — sam szuka gracza albo podkłada bombę', () => {
    for (const side of ['T', 'CT'] as const) {
      const m = played({ mode: 'duel', playerTeam: side, seed: 11 });
      const bot = m.combatants.find((c) => !c.human)!;
      // Gracz siedzi na spawnie, a bot nie może go zabić.
      let longest = 0;
      let still = 0;
      const anchor = bot.body.pos.clone();
      for (let i = 0; i < 60 * 64 && m.phase === 'live'; i++) {
        m.human!.hp = 100;
        m.tick(DT);
        if (flat(anchor, bot.body.pos) > 2.5) {
          anchor.copy(bot.body.pos);
          still = 0;
        } else still += DT;
        if (m.bomb.state !== 'planted') longest = Math.max(longest, still);
      }
      expect(longest, `strona gracza ${side}`).toBeLessThan(24);
    }
  });
});

describe('trasy', () => {
  it('liczone po kawałku dochodzą do celu i nie zapychają ticku', () => {
    const finder = new PathFinder(nav);
    const [a, b] = [map.spawns.T[0].pos, map.plantSpots.A[0]];
    let path: Vector3[] | null = null;
    finder.request(1, a, b, 3, null, (p) => (path = p));
    let ticks = 0;
    while (!path && ticks++ < 200) finder.step();
    expect(ticks).toBeGreaterThan(1);
    expect(path!.at(-1)!.distanceTo(b)).toBeLessThan(0.8);
    const old = nav.findPath(a, b, 3)!;
    const len = (p: Vector3[]): number => p.reduce((s, q, i) => s + (i ? q.distanceTo(p[i - 1]) : 0), 0);
    expect(len(path!)).toBeLessThan(len(old) * 1.12);
  });
});

describe('zacięcia', () => {
  it('bot nie gubi się po strzelaninie i nie drży w miejscu, a prawdziwe utknięcie zauważa', () => {
    const m = new Match(map, nav, { playerTeam: null, playerName: '', difficulty: 'hard', seed: 9, freezeTime: 4 });
    const stuck: Combatant[] = [];
    m.director.stuckLog = (c) => stuck.push(c);
    m.start();
    // Jak długo bez przerwy każdy bot chce iść, a stoi.
    const still = new Map<number, number>();
    let shaking = 0;
    while (m.round <= 6 && m.now < 1000) {
      m.tick(DT);
      for (const [id, b] of m.director.bots) {
        const { cmd } = b as unknown as { cmd: UserCmd };
        const { alive, body } = m.combatants[id];
        const wants = m.phase === 'live' && alive && Math.hypot(cmd.forward, cmd.side) > 0.5;
        const t = wants && Math.hypot(body.vel.x, body.vel.z) < 0.4 ? (still.get(id) ?? 0) + DT : 0;
        still.set(id, t);
        if (Math.abs(t - 0.75) < DT / 2) shaking++;
      }
    }
    expect(m.round).toBe(7);
    expect(stuck.length).toBeLessThanOrEqual(1);
    expect(shaking).toBeLessThanOrEqual(1);

    runUntil(m, 30, () => m.phase === 'live');
    run(m, 1.5);
    const c = m.team('T').find((x) => x.alive && Math.hypot(x.body.vel.x, x.body.vel.z) > 3)!;
    const at = c.body.pos.clone();
    for (let i = 0; i < 160; i++) {
      m.tick(DT);
      c.body.pos.copy(at);
    }
    expect(stuck).toContain(c);
  }, 60000);
});
