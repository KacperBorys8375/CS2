import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { CollisionWorld } from '../src/physics/CollisionWorld';
import { EventBus } from '../src/state/Events';
import type { SimContext } from '../src/state/Sim';
import { fireGun } from '../src/weapons/Ballistics';
import { Match, type MatchConfig } from '../src/state/Match';
import { createCombatant, type Combatant, type UserCmd } from '../src/state/Combatant';
import { GUNS, type GunId } from '../src/weapons/WeaponDefs';
import { currentInaccuracy, maxSpeedOf } from '../src/weapons/WeaponSystem';
import { hitPunch, sprayPath } from '../src/weapons/Recoil';
import { U } from '../src/physics/PlayerMovement';
import { aimAt, arm, map, nav, place, puppetMatch, run, runUntil, type Script } from './helpers';

interface Duel { m: Match; script: Script; t: Combatant; ct: Combatant }

/** Pojedynek na środku mapy; T patrzy na północ, CT na południe. */
function duel(dist = 12, armor = true): Duel {
  const { m, script } = puppetMatch();
  run(m, 0.2);
  const t = m.team('T')[0];
  const ct = m.team('CT')[0];
  place(t, 49.5, 56, 0);
  place(ct, 49.5, 56 - dist, Math.PI);
  ct.armor = armor ? 100 : 0;
  ct.helmet = armor;
  run(m, 0.1);
  return { m, script, t, ct };
}

/** Jeden precyzyjny strzał: zerujemy losowość, żeby sprawdzać obrażenia, nie szczęście. */
function shootOnce(d: Duel, gun: GunId, part: 'head' | 'chest'): number {
  arm(d.m, d.t, gun);
  if (GUNS[gun].zoom) d.t.arms.zoom = 1;
  (d.m.rng as { next: () => number }).next = () => 0;
  const before = d.ct.hp;
  d.script.set(d.t.id, { ...aimAt(d.t, d.ct, part), attack: true });
  d.m.tick(1 / 64);
  d.script.set(d.t.id, { ...aimAt(d.t, d.ct, part) });
  d.m.tick(1 / 64);
  return before - d.ct.hp;
}

describe('celownik po trafieniu', () => {
  it('kamizelka i hełm trzymają celownik, bez nich trafienie go podrywa', () => {
    expect(hitPunch('chest', true, 30)).toBe(0);
    expect(hitPunch('chest', false, 30)).toBeCloseTo(3);
    expect(hitPunch('head', false, 80)).toBeGreaterThan(hitPunch('head', true, 80));
    expect(hitPunch('legs', false, 60)).toBe(0);
    const { m, ct: me, t: foe } = duel(12, false);
    for (let i = 0; i < 6; i++) m.damage(me, foe, { amount: 14, group: 'chest', armorPen: 0.5, weapon: 'glock', dir: new Vector3(0, 0, 1) });
    // Seria nie wyrzuca celownika w niebo, a po chwili wraca on na miejsce.
    expect(me.arms.punch.pitch).toBeGreaterThan(3);
    expect(me.arms.punch.pitch).toBeLessThanOrEqual(7);
    run(m, 0.8);
    expect(Math.abs(me.arms.punch.pitch)).toBeLessThan(0.05);
  });
});

describe('obrażenia', () => {
  it('AK zabija jednym strzałem w głowę przez hełm, M4 i pistolety startowe nie', () => {
    expect(shootOnce(duel(), 'ak47', 'head')).toBe(100);
    for (const g of ['m4a4', 'usp', 'glock', 'mp9', 'mac10'] as GunId[]) {
      const dmg = shootOnce(duel(), g, 'head');
      expect(dmg, g).toBeGreaterThan(40);
      expect(dmg, g).toBeLessThan(100);
    }
  });
  it('USP i Glock zabijają w głowę bez hełmu, Deagle także w hełmie', () => {
    expect(shootOnce(duel(8, false), 'usp', 'head')).toBe(100);
    expect(shootOnce(duel(8, false), 'glock', 'head')).toBe(100);
    expect(shootOnce(duel(8), 'deagle', 'head')).toBe(100);
  });
  it('AWP zabija w tułów, karabiny potrzebują 4 trafień w pancerz', () => {
    expect(shootOnce(duel(16), 'awp', 'chest')).toBe(100);
    const ak = shootOnce(duel(), 'ak47', 'chest');
    expect(ak).toBeGreaterThanOrEqual(25);
    expect(ak).toBeLessThan(34);
  });
  it('pancerz zużywa się, a obrażenia maleją z odległością', () => {
    const near = duel(6);
    const nearDmg = shootOnce(near, 'mac10', 'chest');
    expect(near.ct.armor).toBeLessThan(100);
    expect(shootOnce(duel(17), 'mac10', 'chest')).toBeLessThan(nearDmg);
  });
  it('ściana zatrzymuje pocisk', () => {
    const d = duel();
    place(d.t, 49.5, 56, 0);
    place(d.ct, 20, 56, Math.PI / 2);
    expect(shootOnce(d, 'ak47', 'head')).toBe(0);
  });
});

describe('ogień do swoich', () => {
  /** Strzelec i kolega w jednej linii, przeciwnik z boku nie przeszkadza. */
  const pair = (cfg: Partial<MatchConfig> = {}) => {
    const { m, script } = puppetMatch({ teamSize: 2, seed: 3, ...cfg });
    runUntil(m, 2, () => m.phase === 'live');
    const [a, b] = m.team('CT');
    for (const [i, c] of m.team('T').entries()) place(c, 8 + i * 3, 90);
    place(a, 88, 60, 0);
    place(b, 88, 52, 0);
    a.money = 1000;
    return { m, script, a, b };
  };
  const fire = (d: ReturnType<typeof pair>, gun: GunId, part: 'head' | 'chest'): number => {
    arm(d.m, d.a, gun);
    const before = d.b.hp;
    d.script.set(d.a.id, { ...aimAt(d.a, d.b, part), attack: true });
    run(d.m, 0.05);
    d.script.set(d.a.id, aimAt(d.a, d.b, part));
    run(d.m, 0.3);
    return before - d.b.hp;
  };

  it('kula w kolegę zabiera trzecią część obrażeń i nie liczy się do statystyk', () => {
    const d = pair();
    const dmg = fire(d, 'ak47', 'chest');
    expect(dmg).toBeGreaterThanOrEqual(10);
    expect(dmg).toBeLessThanOrEqual(13);
    expect(d.a.stats.damage).toBe(0);
  });
  it('zabicie kolegi kosztuje 300 $ i punkt', () => {
    const d = pair();
    d.b.hp = 5;
    fire(d, 'ak47', 'chest');
    expect(d.b.alive).toBe(false);
    expect(d.a.money).toBe(700);
    expect(d.a.stats.kills).toBe(-1);
  });
  it('po wyłączeniu i w trybach bez tej zasady kule przechodzą przez swoich', () => {
    expect(fire(pair({ friendlyFire: false }), 'ak47', 'chest')).toBe(0);
    expect(fire(pair({ mode: 'perks' }), 'ak47', 'chest')).toBe(0);
  });
  it('bot nie strzela, gdy na linii ognia stoi kolega', () => {
    const m = new Match(map, nav, { playerTeam: null, playerName: '', difficulty: 'expert', seed: 5, teamSize: 2, freezeTime: 0.1 });
    m.start();
    runUntil(m, 2, () => m.phase === 'live');
    const [shooter, mate] = m.team('CT');
    const foe = m.team('T')[0];
    let friendly = 0;
    let shots = 0;
    for (const c of [shooter, mate, foe]) arm(m, c, c === foe ? 'glock' : 'm4a4');
    // Trzyma zawodników w miejscu, ale nie rusza celownika.
    const hold = (mateX: number): void => {
      for (const [c, x, z] of [[shooter, 88, 66], [mate, mateX, 62], [foe, 88, 48]] as const) {
        c.body.pos.set(x - 48, 0.01, z - 48);
        c.body.vel.set(0, 0, 0);
        c.hp = 9000;
      }
    };
    m.bus.on('hurt', (e) => e.attacker?.team === e.victim.team && e.attacker !== e.victim && friendly++);
    m.bus.on('shot', (e) => e.who === shooter && shots++);
    for (let i = 0; i < 64 * 3; i++) {
      hold(88);
      m.tick(1 / 64);
    }
    expect(friendly).toBe(0);
    // Kolega schodzi z linii: bot od razu otwiera ogień.
    const blocked = shots;
    for (let i = 0; i < 64 * 3; i++) {
      hold(84);
      m.tick(1 / 64);
    }
    expect(shots).toBeGreaterThan(blocked + 2);
  });
});

describe('ciche przeładowanie', () => {
  /** Przeładowanie AK z klawiszem trzymanym do chwili `until`; zwraca czas trwania i zmiany tempa. */
  const reload = (until: number): { time: number; pace: boolean[] } => {
    const d = duel();
    arm(d.m, d.t, 'ak47');
    const g = d.t.arms.primary!;
    g.ammo = 5;
    const pace: boolean[] = [];
    d.m.bus.on('reloadPace', (e) => pace.push(e.quiet));
    const start = d.m.now;
    do {
      d.script.set(d.t.id, { yaw: 1.2, reload: d.m.now - start < until });
      d.m.tick(1 / 64);
    } while (d.t.arms.reloadEnd > 0 && d.m.now < start + 8);
    expect(g.ammo).toBe(30);
    return { time: d.m.now - start, pace };
  };
  it('wciśnięcie klawisza przeładowuje zwykłym tempem, a przytrzymanie prawie dwa razy wolniej', () => {
    const tap = reload(0.12);
    expect(tap.pace).toEqual([]);
    expect(tap.time).toBeCloseTo(GUNS.ak47.reload, 1);
    const held = reload(9);
    expect(held.pace).toEqual([true]);
    expect(held.time).toBeCloseTo(4.73, 0);
    expect(held.time).toBeGreaterThan(GUNS.ak47.reload * 1.75);
  });
  it('puszczenie klawisza w połowie przyspiesza resztę, bez utraty postępu', () => {
    const half = reload(2);
    expect(half.pace).toEqual([true, false]);
    expect(half.time).toBeGreaterThan(GUNS.ak47.reload * 1.2);
    expect(half.time).toBeLessThan(GUNS.ak47.reload * 1.75);
  });
});

describe('pewny spust', () => {
  /** Trzyma przycisk przez `hold` sekund, a potem puszcza; liczy strzały w `total` sekund. */
  const click = (d: Duel, hold: number, total: number, cmd: Partial<UserCmd> = { attack: true }): number => {
    const from = d.t.arms.shots;
    for (let t = 0; t < total; t += 1 / 64) {
      d.script.set(d.t.id, { yaw: 1.2, ...(t < hold ? cmd : {}) });
      d.m.tick(1 / 64);
    }
    return d.t.arms.shots - from;
  };
  it('klik zrobiony tuż przed gotowością broni nie przepada, a jedno wciśnięcie to nadal jeden strzał', () => {
    const d = duel();
    arm(d.m, d.t, 'deagle');
    d.t.arms.nextAttack = d.m.now + 0.1;
    expect(click(d, 0.6, 1)).toBe(1);
    // Puszczony, zanim broń była gotowa: strzału nie ma, jak w CS2.
    d.t.arms.nextAttack = d.m.now + 0.3;
    expect(click(d, 0.1, 0.8)).toBe(0);
  });
  it('spust trzymany od przed zmianą broni nie strzela z następnej', () => {
    const d = duel();
    arm(d.m, d.t, 'deagle');
    d.script.set(d.t.id, { yaw: 1.2, attack: true });
    run(d.m, 0.1);
    d.script.set(d.t.id, { yaw: 1.2, attack: true, select: 'knife' });
    d.m.tick(1 / 64);
    d.script.set(d.t.id, { yaw: 1.2, attack: true, select: 'secondary' });
    d.m.tick(1 / 64);
    expect(click(d, 2, 2)).toBe(0);
  });
  it('luneta i zawleczka też czekają na gotowość broni', () => {
    const d = duel();
    arm(d.m, d.t, 'awp');
    d.t.arms.readyAt = d.m.now + 0.1;
    click(d, 0.3, 0.4, { attack2: true });
    expect(d.t.arms.zoom).toBe(1);
    d.t.arms.nades.he = 1;
    d.script.set(d.t.id, { yaw: 1.2, select: 'he' });
    d.m.tick(1 / 64);
    let pins = 0;
    d.m.bus.on('nadePin', () => pins++);
    run(d.m, 0.1);
    expect(d.m.now).toBeLessThan(d.t.arms.readyAt);
    click(d, 1.5, 1.6);
    expect(pins).toBe(1);
    expect(d.t.arms.nades.he).toBe(0);
  });
  it('pusta broń przeładowuje się sama po puszczeniu spustu', () => {
    const d = duel();
    arm(d.m, d.t, 'ak47');
    const g = d.t.arms.primary!;
    g.ammo = 3;
    d.script.set(d.t.id, { yaw: 1.2, attack: true });
    run(d.m, 0.29);
    expect(g.ammo).toBe(0);
    expect(d.t.arms.reloadEnd).toBe(0);
    d.script.set(d.t.id, { yaw: 1.2 });
    run(d.m, 0.15);
    expect(d.t.arms.reloadEnd).toBeGreaterThan(0);
    run(d.m, GUNS.ak47.reload);
    expect(g.ammo).toBe(30);
  });
  it('magazynek wskakuje w trakcie ruchu, więc resztę przeładowania można przerwać zmianą broni', () => {
    const d = duel();
    const swap = (part: number): number => {
      arm(d.m, d.t, 'ak47');
      const g = d.t.arms.primary!;
      g.ammo = 5;
      d.script.set(d.t.id, { yaw: 1.2, reload: true });
      d.m.tick(1 / 64);
      d.script.set(d.t.id, { yaw: 1.2 });
      run(d.m, GUNS.ak47.reload * part);
      d.script.set(d.t.id, { yaw: 1.2, select: 'knife' });
      d.m.tick(1 / 64);
      d.script.set(d.t.id, { yaw: 1.2 });
      run(d.m, GUNS.ak47.reload);
      return g.ammo;
    };
    expect(swap(0.5)).toBe(5);
    expect(swap(0.65)).toBe(30);
    // Naboje już są, ale strzelić można dopiero po dokończeniu ruchu.
    arm(d.m, d.t, 'ak47');
    d.t.arms.primary!.ammo = 5;
    d.script.set(d.t.id, { yaw: 1.2, reload: true });
    d.m.tick(1 / 64);
    d.script.set(d.t.id, { yaw: 1.2 });
    run(d.m, GUNS.ak47.reload * 0.7);
    expect(d.t.arms.primary!.ammo).toBe(30);
    expect(click(d, 0.2, 0.2)).toBe(0);
  });
  it('schowanie snajperki nie skraca czasu na rygiel', () => {
    const d = duel();
    arm(d.m, d.t, 'awp');
    d.t.arms.zoom = 1;
    d.script.set(d.t.id, { yaw: 1.2, attack: true });
    d.m.tick(1 / 64);
    const at = d.m.now;
    for (const select of ['knife', 'primary'] as const) {
      d.script.set(d.t.id, { yaw: 1.2, select });
      d.m.tick(1 / 64);
    }
    expect(d.t.arms.nextAttack - at).toBeCloseTo(GUNS.awp.cycle, 1);
  });
});

describe('przestrzelenia', () => {
  it('skrzynia dosunięta do muru nie otwiera kuli drogi przez mur', () => {
    const shot = (wall: boolean): number => {
      const world = new CollisionWorld();
      world.addBox(new Vector3(-10, -1, -40), new Vector3(10, 0, 10));
      world.addBox(new Vector3(-1, 0, -3), new Vector3(1, 2, -2.7), { mat: 'wood', penetration: 1 });
      if (wall) world.addBox(new Vector3(-1, 0, -5.5), new Vector3(1, 2, -3), { mat: 'concrete', penetration: 0.3 });
      world.finalize();
      let far = 0;
      const bus = new EventBus();
      bus.on('shot', (e) => (far = -e.to.z));
      const who = createCombatant(0, 'T', 'T', false);
      const ctx = { now: 0, world, bus, combatants: [], teamFire: false, rng: { next: () => 0 }, grenades: { pierceSmoke: () => {}, smokeBlocks: () => false } } as unknown as SimContext;
      fireGun(ctx, who, GUNS.awp, new Vector3(0, 1, 0), 0, 0, 0);
      return far;
    };
    expect(shot(false)).toBeGreaterThan(20);
    expect(shot(true)).toBeLessThan(3.1);
  });
});

describe('strzelba', () => {
  it('wypuszcza 9 śrucin: z bliska zabija, z daleka ledwie drapie, a zdarzenie strzału jest jedno', () => {
    const blast = (dist: number): { dmg: number; shots: number; pellets: number } => {
      const d = duel(dist);
      arm(d.m, d.t, 'nova');
      let shots = 0;
      let pellets = 0;
      d.m.bus.on('shot', (e) => {
        shots++;
        pellets = e.pellets?.length ?? 0;
      });
      d.script.set(d.t.id, { ...aimAt(d.t, d.ct, 'chest'), attack: true });
      d.m.tick(1 / 64);
      return { dmg: 100 - d.ct.hp, shots, pellets };
    };
    const near = blast(2);
    expect(near).toMatchObject({ shots: 1, pellets: 9 });
    expect(near.dmg).toBeGreaterThan(70);
    expect(blast(17).dmg).toBeLessThan(40);
  });
  it('ładuje po jednym naboju i można to przerwać strzałem', () => {
    const d = duel();
    arm(d.m, d.t, 'nova');
    const g = d.t.arms.primary!;
    g.ammo = 2;
    let shells = 0;
    d.m.bus.on('reload', () => shells++);
    d.script.set(d.t.id, { yaw: 1.2, reload: true });
    run(d.m, 0.1);
    d.script.set(d.t.id, { yaw: 1.2 });
    run(d.m, GUNS.nova.reload * 2.5 - 0.1);
    expect(g).toMatchObject({ ammo: 4, reserve: 30 });
    expect(d.t.arms.reloadEnd - d.t.arms.reloadStart).toBeCloseTo(GUNS.nova.reload, 5);
    d.script.set(d.t.id, { yaw: 1.2, attack: true });
    d.m.tick(1 / 64);
    expect(d.t.arms.shots).toBe(1);
    expect(g.ammo).toBe(3);
    expect(d.t.arms.reloadEnd).toBe(0);
    d.script.set(d.t.id, { yaw: 1.2 });
    run(d.m, 1);
    expect(g.ammo).toBe(3);
    shells = 0;
    d.script.set(d.t.id, { yaw: 1.2, reload: true });
    run(d.m, 0.1);
    d.script.set(d.t.id, { yaw: 1.2 });
    run(d.m, 5);
    expect(g).toMatchObject({ ammo: 8, reserve: 25 });
    expect(shells).toBe(5);
    expect(d.t.arms.reloadEnd).toBe(0);
  });
});

describe('odrzut i celność', () => {
  it('ogień ciągły podnosi lufę, a puszczenie spustu zeruje wzorzec', () => {
    const d = duel();
    arm(d.m, d.t, 'ak47');
    d.script.set(d.t.id, { yaw: 1.2, attack: true });
    run(d.m, 1);
    expect(d.t.arms.punch.pitch).toBeGreaterThan(4);
    d.script.set(d.t.id, { yaw: 1.2 });
    run(d.m, 0.9);
    expect(Math.abs(d.t.arms.punch.pitch)).toBeLessThan(0.1);
    expect(d.t.arms.recoilIndex).toBeLessThan(0.5);
  });
  it('wzór serii AK zgadza się z CS: w górę, w prawo, w lewo i znowu w prawo', () => {
    const ak = GUNS.ak47;
    const p = sprayPath(ak.kicks, ak.cycle, 30);
    expect(p[0]).toEqual({ yaw: 0, pitch: 0 });
    // Pierwsze osiem kul idzie prawie pionowo.
    for (const q of p.slice(0, 6)) expect(Math.abs(q.yaw)).toBeLessThan(1);
    expect(p[8].pitch).toBeGreaterThan(8);
    const swing = p.map((q) => q.yaw);
    expect(Math.max(...swing.slice(9, 16))).toBeGreaterThan(3);
    expect(Math.min(...swing.slice(17, 27))).toBeLessThan(-1.5);
    expect(Math.max(...swing.slice(27))).toBeGreaterThan(2);
    expect(Math.max(...p.map((q) => q.pitch))).toBeLessThan(13);
  });
  it('bronie samoczynne mają różne wzory, a ta sama broń zawsze taki sam', () => {
    const path = (id: GunId): string => JSON.stringify(sprayPath(GUNS[id].kicks, GUNS[id].cycle, 15));
    // MP7 i MP5-SD mają w CS2 to samo ziarno, więc strzelają tak samo.
    const autos = Object.values(GUNS).filter((g) => g.auto && g.id !== 'mp5sd').map((g) => g.id);
    expect(new Set(autos.map(path)).size).toBe(autos.length);
    expect(path('mp5sd')).toBe(path('mp7'));
    const d = duel();
    arm(d.m, d.t, 'm4a4');
    const shots: number[] = [];
    d.m.bus.on('shot', () => shots.push(d.t.arms.punch.yaw));
    d.script.set(d.t.id, { yaw: 1.2, attack: true });
    run(d.m, 1.2);
    const want = sprayPath(GUNS.m4a4.kicks, GUNS.m4a4.cycle, shots.length);
    shots.forEach((y, i) => expect(Math.abs(y - want[i].yaw), `strzał ${i + 1}`).toBeLessThan(0.5));
  });
  it('seria jest celniejsza w kucki, a krótkie przerwy zerują rozrzut', () => {
    const after = (cmd: object, n: number, rest: number): number => {
      const d = duel();
      arm(d.m, d.t, 'ak47');
      d.script.set(d.t.id, { yaw: 1.2, ...cmd });
      run(d.m, 0.5);
      d.script.set(d.t.id, { yaw: 1.2, attack: true, ...cmd });
      runUntil(d.m, 3, () => d.t.arms.shots >= n);
      d.script.set(d.t.id, { yaw: 1.2, ...cmd });
      run(d.m, rest);
      return currentInaccuracy(d.t);
    };
    expect(after({ crouch: true }, 6, 0)).toBeLessThan(after({}, 6, 0));
    expect(after({}, 2, 0.4)).toBeLessThan(0.0085);
    // Po dłuższej serii lufa uspokaja się wolniej.
    expect(after({}, 10, 0.25)).toBeGreaterThan(after({}, 2, 0.25) * 1.3);
  });
  it('bieg i skok psują celność, a counter-strafe ją przywraca', () => {
    const d = duel();
    arm(d.m, d.t, 'ak47');
    run(d.m, 0.5);
    const still = currentInaccuracy(d.t);
    d.script.set(d.t.id, { side: 1 });
    run(d.m, 0.5);
    const running = currentInaccuracy(d.t);
    expect(running).toBeGreaterThan(still * 15);
    d.script.set(d.t.id, { side: -1 });
    const stopped = runUntil(d.m, 0.15, () => currentInaccuracy(d.t) < still * 1.05);
    expect(stopped).toBe(true);
    d.script.set(d.t.id, { jump: true });
    run(d.m, 0.15);
    expect(currentInaccuracy(d.t)).toBeGreaterThan(running);
  });
  it('lądowanie i świeży strzał rozchwiewają celownik, który potem się uspokaja', () => {
    const d = duel();
    arm(d.m, d.t, 'ak47');
    run(d.m, 0.5);
    const still = currentInaccuracy(d.t);
    d.script.set(d.t.id, { jump: true });
    expect(runUntil(d.m, 0.2, () => !d.t.body.onGround)).toBe(true);
    expect(runUntil(d.m, 1.2, () => d.t.body.onGround)).toBe(true);
    d.m.tick(1 / 64);
    expect(currentInaccuracy(d.t)).toBeGreaterThan(still * 5);
    run(d.m, 1);
    expect(currentInaccuracy(d.t)).toBeLessThan(still * 1.1);
  });
  it('chód jest celniejszy od biegu, a SSG 08 strzela celnie w szczycie skoku', () => {
    const d = duel();
    arm(d.m, d.t, 'mac10');
    const at = (cmd: object): number => {
      place(d.t, 49.5, 40, 0);
      d.script.set(d.t.id, cmd);
      run(d.m, 0.6);
      return currentInaccuracy(d.t);
    };
    expect(at({ side: 1, walk: true })).toBeLessThan(at({ side: 1 }));
    const apex = (g: GunId): number => {
      arm(d.m, d.t, g);
      if (GUNS[g].zoom) d.t.arms.zoom = 1;
      d.script.set(d.t.id, {});
      run(d.m, 1);
      d.script.set(d.t.id, { jump: true });
      runUntil(d.m, 1, () => !d.t.body.onGround && d.t.body.vel.y < 0.3);
      return currentInaccuracy(d.t);
    };
    expect(apex('ssg08')).toBeLessThan(0.012);
    expect(apex('awp')).toBeGreaterThan(0.06);
  });
  it('trafienie spowalnia, a prędkość wraca po chwili', () => {
    const d = duel();
    shootOnce(d, 'ak47', 'chest');
    expect(d.ct.body.velModifier).toBeLessThan(0.55);
    run(d.m, 1.6);
    expect(d.ct.body.velModifier).toBe(1);
  });
  it('AWP bez lunety jest bezużyteczna, a luneta spowalnia', () => {
    const d = duel();
    arm(d.m, d.t, 'awp');
    const hip = currentInaccuracy(d.t);
    d.t.arms.zoom = 1;
    expect(hip).toBeGreaterThan(currentInaccuracy(d.t) * 20);
    expect(maxSpeedOf(d.t)).toBeCloseTo(100 * U);
  });
});

describe('obsługa broni', () => {
  it('szybkostrzelność zgadza się z definicją, a pusty magazynek przeładowuje się sam', () => {
    const d = duel();
    arm(d.m, d.t, 'ak47');
    d.script.set(d.t.id, { yaw: 1.2, attack: true });
    run(d.m, 1);
    expect(d.t.arms.shots).toBeGreaterThanOrEqual(9);
    expect(d.t.arms.shots).toBeLessThanOrEqual(11);
    run(d.m, 2.4);
    expect(d.t.arms.primary!.ammo).toBe(0);
    d.script.set(d.t.id, { yaw: 1.2 });
    run(d.m, 2.6);
    expect(d.t.arms.primary).toMatchObject({ ammo: 30, reserve: 2 });
  });
  it('przeładowanie wyrzuca resztę magazynka, a bez zapasu nie rusza', () => {
    const d = duel();
    arm(d.m, d.t, 'ak47');
    const g = d.t.arms.primary!;
    Object.assign(g, { ammo: 12, reserve: 1 });
    const reload = (): void => {
      d.script.set(d.t.id, { yaw: 1.2, reload: true });
      run(d.m, 0.1);
      d.script.set(d.t.id, { yaw: 1.2 });
      run(d.m, GUNS.ak47.reload);
    };
    reload();
    expect(g).toMatchObject({ ammo: 30, reserve: 0 });
    g.ammo = 7;
    reload();
    expect(g).toMatchObject({ ammo: 7, reserve: 0 });
  });
  it('tempo ognia nie zależy od długości kroku symulacji', () => {
    const d = duel();
    arm(d.m, d.t, 'mp9');
    d.script.set(d.t.id, { yaw: 1.2, attack: true });
    run(d.m, 1.75);
    expect(d.t.arms.shots).toBeGreaterThanOrEqual(25);
    expect(d.t.arms.shots).toBeLessThanOrEqual(26);
  });
  it('AK przebija deskę, ale nie całą skrzynię, a pistolet traci na niej więcej', () => {
    const through = (gun: GunId, thick: number): number => {
      const world = new CollisionWorld();
      world.addBox(new Vector3(-10, -1, -10), new Vector3(10, 0, 10));
      if (thick) world.addBox(new Vector3(-1, 0, -3 - thick), new Vector3(1, 3, -3), { mat: 'wood', penetration: 0.55 });
      world.finalize();
      const a = createCombatant(0, 'a', 'T', false);
      const b = createCombatant(1, 'b', 'CT', false);
      b.body.pos.set(0, 0, -6);
      let dealt = 0;
      const ctx = {
        now: 0, rng: { next: () => 0 }, bus: new EventBus(), world, combatants: [a, b],
        grenades: { pierceSmoke: () => undefined, smokeBlocks: () => false },
        damage: (_v: Combatant, _a: Combatant, info: { amount: number }) => (dealt = info.amount),
      } as unknown as SimContext;
      fireGun(ctx, a, GUNS[gun], new Vector3(0, 1.3, 0), 0, 0, 0);
      return dealt;
    };
    const open = through('ak47', 0);
    expect(open).toBeGreaterThan(34);
    expect(through('ak47', 0.1)).toBeGreaterThan(open * 0.7);
    expect(through('ak47', 1.2)).toBeLessThan(6);
    expect(through('glock', 0.1) / through('glock', 0)).toBeLessThan(through('ak47', 0.1) / open);
  });
  it('pistolet strzela raz na kliknięcie', () => {
    const d = duel();
    arm(d.m, d.t, 'glock');
    d.script.set(d.t.id, { yaw: 1.2, attack: true });
    run(d.m, 1);
    expect(d.t.arms.shots).toBe(1);
  });
  it('zmiana broni przerywa przeładowanie i wymaga czasu na wyciągnięcie', () => {
    const d = duel();
    arm(d.m, d.t, 'ak47');
    d.t.arms.primary!.ammo = 5;
    d.script.set(d.t.id, { reload: true });
    run(d.m, 0.1);
    expect(d.t.arms.reloadEnd).toBeGreaterThan(0);
    d.script.set(d.t.id, { select: 'secondary' });
    d.m.tick(1 / 64);
    d.script.set(d.t.id, { attack: true });
    run(d.m, 0.3);
    expect(d.t.arms.active).toBe('glock');
    expect(d.t.arms.secondary!.ammo).toBe(20);
    d.script.delete(d.t.id);
    run(d.m, 3);
    expect(d.t.arms.primary!.ammo).toBe(5);
  });
  it('AWP po strzale wraca do przybliżenia', () => {
    const d = duel();
    arm(d.m, d.t, 'awp');
    d.t.arms.zoom = 2;
    d.script.set(d.t.id, { yaw: 1.2, attack: true });
    run(d.m, 0.1);
    expect(d.t.arms.zoom).toBe(0);
    d.script.set(d.t.id, { yaw: 1.2 });
    run(d.m, 1.6);
    expect(d.t.arms.zoom).toBe(2);
  });
  it('nóż: pchnięcie w plecy zabija, z przodu nie; sięga tylko na wyciągnięcie ręki', () => {
    for (const [dist, yaw, dead, hurt] of [[1.1, 0, true, true], [1.1, Math.PI, false, true], [2.6, 0, false, false]] as const) {
      const d = duel(dist);
      place(d.ct, 49.5, 56 - dist, yaw);
      Object.assign(d.t.arms, { active: 'knife', readyAt: 0, nextAttack: 0 });
      d.script.set(d.t.id, { ...aimAt(d.t, d.ct, 'chest'), attack2: true });
      run(d.m, 0.05);
      expect(d.ct.alive).toBe(!dead);
      expect(d.ct.hp < 100).toBe(hurt);
    }
  });
  it('z nożem biega się najszybciej', () => {
    const d = duel();
    const speeds = (['ak47', 'm4a4', 'awp', 'deagle'] as GunId[]).map((g) => {
      arm(d.m, d.t, g);
      return maxSpeedOf(d.t);
    });
    d.t.arms.active = 'knife';
    expect(maxSpeedOf(d.t)).toBeGreaterThan(Math.max(...speeds));
  });
});
