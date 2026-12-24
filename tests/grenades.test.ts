import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { blindness, createCmd } from '../src/state/Combatant';
import { SMOKE_CELL, SMOKE_CELLS, SMOKE_NX, SMOKE_NY, SMOKE_TIME, SmokeVolume } from '../src/weapons/SmokeVolume';
import { FIRE } from '../src/weapons/Fire';
import type { NadeId } from '../src/weapons/WeaponDefs';
import type { Match } from '../src/state/Match';
import type { Team } from '../src/map/MapData';
import { SOLID_ALL, SOLID_SIGHT, createTrace } from '../src/physics/CollisionWorld';
import { arm, map, place, puppetMatch, run } from './helpers';

/** Granat gotowy do wybuchu dokładnie w podanym miejscu; `y` liczone od podłogi. */
function drop(m: Match, kind: NadeId, x: number, z: number, y = 0.1, team: Team = 'T'): void {
  const p = m.grenades.throw(m, m.team(team)[0], kind, 0.3);
  p.pos.set(x - 48, map.groundAt(x - 48, z - 48) + y, z - 48);
  p.vel.set(0, 0, 0);
  p.born = m.now - 10;
  m.tick(1 / 64);
}
function scene(): { m: Match; script: ReturnType<typeof puppetMatch>['script'] } {
  const { m, script } = puppetMatch();
  run(m, 0.2);
  place(m.team('T')[0], 49.5, 58, 0);
  place(m.team('CT')[0], 49.5, 44, Math.PI);
  run(m, 0.1);
  return { m, script };
}

describe('granaty', () => {
  it('HE rani tym słabiej, im dalej, i nie działa przez ścianę', () => {
    const hurt = (x: number, z: number): number => {
      const { m } = scene();
      drop(m, 'he', x, z);
      return 100 - m.team('CT')[0].hp;
    };
    const near = hurt(49.5, 43);
    const far = hurt(49.5, 49);
    expect(near).toBeGreaterThan(75);
    expect(far).toBeGreaterThan(5);
    expect(far).toBeLessThan(near * 0.6);
    expect(hurt(36, 44)).toBe(0);
  });
  it('flash oślepia patrzących znacznie mocniej niż odwróconych', () => {
    const { m } = scene();
    const ct = m.team('CT')[0];
    drop(m, 'flash', 49.5, 48, 1.6);
    const facing = ct.flashUntil - m.now;
    expect(blindness(ct, m.now)).toBeGreaterThan(0.95);
    ct.flashUntil = 0;
    place(ct, 49.5, 44, 0);
    drop(m, 'flash', 49.5, 48, 1.6);
    expect(ct.flashUntil - m.now).toBeLessThan(facing / 3);
  });
  it('HE wybucha 1,5 s po rzucie, a kamizelka i osłona zmniejszają obrażenia', () => {
    const { m } = scene();
    const [t, ct] = [m.team('T')[0], m.team('CT')[0]];
    m.grenades.throw(m, t, 'he', 1);
    const from = m.now;
    while (m.grenades.projectiles.length) m.tick(1 / 64);
    expect(m.now - from).toBeCloseTo(1.5, 1);
    const lost = (armor: number, dx: number, dz: number, yaw = 0): number => {
      place(ct, 49.5, 44, yaw);
      ct.hp = 100;
      ct.armor = armor;
      drop(m, 'he', 49.5 + dx, 44 + dz);
      return 100 - ct.hp;
    };
    const bare = lost(0, 0, 3);
    expect(bare).toBeGreaterThan(50);
    expect(lost(100, 0, 3)).toBeLessThan(bare * 0.65);
    expect(lost(0, 0, 6)).toBeLessThan(bare * 0.65);
    expect(lost(0, 0, 9.5)).toBe(0);
  });
  it('flash wybucha 1,5 s po rzucie i słabnie z odległością, a przez mur i dym nie działa', () => {
    const { m } = scene();
    const [t, ct] = [m.team('T')[0], m.team('CT')[0]];
    m.grenades.throw(m, t, 'flash', 0);
    const from = m.now;
    while (m.grenades.projectiles.length) m.tick(1 / 64);
    expect(m.now - from).toBeCloseTo(1.5, 1);
    const blind = (z: number, yaw: number, before?: () => void): number => {
      ct.flashUntil = 0;
      place(ct, 49.5, z, yaw);
      before?.();
      drop(m, 'flash', 49.5, 58, 1.6);
      return Math.max(0, ct.flashUntil - m.now);
    };
    const near = blind(52, Math.PI), far = blind(36, Math.PI), back = blind(52, 0);
    expect(near).toBeGreaterThan(4);
    expect(far).toBeLessThan(near * 0.85);
    expect(back).toBeLessThan(near * 0.25);
    // Mur: wróg stoi w tunelu, z którego nie widać miejsca wybuchu.
    ct.flashUntil = 0;
    place(ct, 12, 54, 0);
    drop(m, 'flash', 49.5, 58, 1.6);
    expect(ct.flashUntil).toBe(0);
    expect(blind(44, Math.PI, () => {
      drop(m, 'smoke', 49.5, 51);
      run(m, 1.2);
    })).toBe(0);
  });
  it('oślepiony bot nikogo nie widzi', () => {
    const { m } = scene();
    const [t, ct] = [m.team('T')[0], m.team('CT')[0]];
    expect(m.perception.get(ct, t).visible).toBe(true);
    drop(m, 'flash', 49.5, 48, 1.6);
    run(m, 0.2);
    expect(m.perception.get(ct, t).visible).toBe(false);
  });
  it('dym zasłania widok obu stronom, a po rozwianiu widoczność wraca', () => {
    const { m } = scene();
    const [t, ct] = [m.team('T')[0], m.team('CT')[0]];
    drop(m, 'smoke', 49.5, 51);
    run(m, 1);
    expect(m.perception.get(ct, t).visible).toBe(false);
    expect(m.perception.get(t, ct).visible).toBe(false);
    expect(m.grenades.smokeDensityAt(new Vector3(1.5, 1.2, 3))).toBe(1);
    run(m, SMOKE_TIME);
    expect(m.grenades.smokes.length).toBe(0);
    expect(m.perception.get(ct, t).visible).toBe(true);
  });
  it('rzut: zawleczka, lot, wybuch i powrót do broni', () => {
    const { m, script } = scene();
    const t = m.team('T')[0];
    arm(m, t, 'ak47');
    t.arms.nades.he = 1;
    const seen: string[] = [];
    m.bus.on('nadePin', () => seen.push('pin'));
    m.bus.on('nadeThrow', () => seen.push('throw'));
    m.bus.on('explosion', () => seen.push('boom'));
    script.set(t.id, { select: 'nade' });
    m.tick(1 / 64);
    script.delete(t.id);
    run(m, 0.7);
    script.set(t.id, { attack: true });
    run(m, 0.5);
    script.delete(t.id);
    run(m, 2.5);
    expect(seen).toEqual(['pin', 'throw', 'boom']);
    expect(t.arms.nades.he).toBe(0);
    expect(t.arms.active).toBe('ak47');
  });
  it('gracz może anulować odbezpieczony granat zmianą broni', () => {
    const { m } = puppetMatch({ playerTeam: 'T', playerName: 'Ja' });
    run(m, 0.2);
    const me = m.human!;
    me.arms.nades.flash = 1;
    Object.assign(me.arms, { active: 'flash', readyAt: 0, triggerHeld: false });
    m.humanCmd = { ...createCmd(), attack: true };
    run(m, 0.2);
    expect(me.arms.nadeState).toBe(1);
    m.humanCmd.select = 'secondary';
    m.tick(1 / 64);
    m.humanCmd.attack = false;
    run(m, 1);
    expect(me.arms.active).toBe('glock');
    expect(me.arms.nades.flash).toBe(1);
  });
});

/** Współrzędne autorskie → świat. */
const at = (x: number, y: number, z: number): Vector3 => new Vector3(x - 48, y, z - 48);

describe('dym wolumetryczny', () => {
  const grown = (x: number, z: number, y = 0.1): { m: Match; s: SmokeVolume } => {
    const { m } = puppetMatch();
    run(m, 0.2);
    drop(m, 'smoke', x, z, y);
    run(m, 1.5);
    return { m, s: m.grenades.smokes[0] };
  };
  /** Rozpiętość dymu w metrach wzdłuż osi x, y, z. */
  const span = (s: SmokeVolume): number[] => s.hi.map((h, k) => (h - s.lo[k] + 1) * SMOKE_CELL);

  it('zajmuje zawsze tę samą objętość: na placu kopuła, w tunelu wydłużony wał', () => {
    const open = grown(49.5, 40);
    const tunnel = grown(12, 54);
    expect(open.s.count).toBe(SMOKE_CELLS);
    expect(tunnel.s.count).toBe(SMOKE_CELLS);
    const [ox, , oz] = span(open.s);
    const [tx, , tz] = span(tunnel.s);
    expect(Math.max(ox, oz)).toBeLessThan(9.6);
    expect(Math.max(tx, tz)).toBeGreaterThan(Math.max(ox, oz));
  });
  it('nie przecieka przez ściany: każda komórka łączy się z sąsiadem wolną drogą', () => {
    for (const [x, z, y] of [[49.5, 40, 0.1], [12, 54, 0.1], [38, 22.5, 0.1], [78, 18, 0.1]] as const) {
      const { s } = grown(x, z, y);
      const inside = new Set([...s.filled.subarray(0, s.count)]);
      const a = new Vector3();
      const b = new Vector3();
      for (let n = 1; n < s.count; n++) {
        const i = s.filled[n];
        s.centerOf(i, a);
        const linked = [1, -1, SMOKE_NX, -SMOKE_NX, SMOKE_NX * SMOKE_NY, -SMOKE_NX * SMOKE_NY].some(
          (d) => inside.has(i + d) && map.collision.clear(s.centerOf(i + d, b), a, SOLID_SIGHT),
        );
        expect(linked, `${x},${z} komórka ${n}`).toBe(true);
      }
    }
  });
  it('kula wierci tunel, przez który przez chwilę widać', () => {
    const { m } = grown(49.5, 51);
    const [a, b] = [at(49.5, 1.6, 58), at(49.5, 1.6, 44)];
    expect(m.grenades.smokeBlocks(a, b)).toBe(true);
    m.grenades.pierceSmoke(m.now, a, b);
    m.tick(1 / 64);
    expect(m.grenades.smokeBlocks(a, b)).toBe(false);
    expect(m.grenades.smokeBlocks(at(48.6, 1.6, 58), at(48.6, 1.6, 44))).toBe(true);
    run(m, 0.7);
    expect(m.grenades.smokeBlocks(a, b)).toBe(true);
    expect(m.grenades.holes.length).toBe(0);
  });
  it('ze środka chmury widać na kilka kroków, a krok dalej już nic', () => {
    const { m } = grown(49.5, 51);
    const { grenades: g } = m;
    const c = g.smokes[0].pos;
    const eye = (dx: number): Vector3 => new Vector3(c.x + dx, c.y + 1.5, c.z);
    expect(g.smokeBlocks(eye(0), eye(2.8))).toBe(false);
    expect(g.smokeBlocks(eye(0), eye(3.6))).toBe(true);
    expect(g.smokeBlocks(eye(0), eye(12))).toBe(true);
    // Z brzegu nie widać tego, kto stoi w środku, ani odległego o te same kilka kroków.
    expect(g.smokeBlocks(eye(2.8), eye(0))).toBe(true);
    expect(g.smokeBlocks(eye(1.6), eye(-1.2))).toBe(true);
    expect(g.smokePocketAt(eye(0))).toBe(1);
    expect(g.smokePocketAt(eye(1.6))).toBe(0);
  });
  it('przepada chwilę po zatrzymaniu, trwa ok. 18 s, płynnie rośnie i płynnie rzednie', () => {
    const { m } = puppetMatch();
    run(m, 0.2);
    const who = m.team('T')[0];
    place(who, 49.5, 58, 0);
    m.grenades.throw(m, who, 'smoke', 0);
    let rest = -1, pop = -1;
    for (let k = 0; k < 64 * 8 && pop < 0; k++) {
      m.tick(1 / 64);
      const p = m.grenades.projectiles[0];
      if (p && rest < 0 && p.vel.lengthSq() < 0.05) rest = m.now;
      if (m.grenades.smokes.length) pop = m.now;
    }
    expect(rest).toBeGreaterThan(0);
    expect(pop - rest).toBeGreaterThan(0);
    expect(pop - rest).toBeLessThan(0.6);
    const s = m.grenades.smokes[0];
    const total = (): number => s.density.reduce((a, v) => a + v, 0);
    let last = 0, jump = 0;
    const seen: number[] = [];
    while (m.grenades.smokes.length) {
      run(m, 0.1);
      const v = total();
      if (m.grenades.smokes.length) jump = Math.max(jump, Math.abs(v - last));
      last = v;
      seen.push(v);
    }
    const full = Math.max(...seen);
    expect(m.now - pop).toBeCloseTo(SMOKE_TIME, 0);
    expect(jump / full).toBeLessThan(0.35);
    expect(seen[Math.round((SMOKE_TIME - 1) * 10)] / full).toBeLessThan(0.5);
  });
  it('strzał w dym sam otwiera tunel', () => {
    const { m, script } = scene();
    const t = m.team('T')[0];
    place(m.team('CT')[0], 20, 56);
    drop(m, 'smoke', 49.5, 51);
    run(m, 1.2);
    arm(m, t, 'ak47');
    script.set(t.id, { attack: true });
    run(m, 0.05);
    expect(m.grenades.holes.length).toBe(1);
  });
  it('HE rozwiewa dym, który potem zarasta', () => {
    const { m } = grown(49.5, 51);
    const [a, b] = [at(49.5, 1.6, 58), at(49.5, 1.6, 44)];
    drop(m, 'he', 49.5, 51, 0.6);
    run(m, 0.2);
    expect(m.grenades.smokeBlocks(a, b)).toBe(false);
    run(m, 5);
    expect(m.grenades.smokeBlocks(a, b)).toBe(true);
  });
});

describe('ogień', () => {
  const lit = (x: number, z: number, y = 0.1): { m: Match; script: ReturnType<typeof puppetMatch>['script'] } => {
    const p = puppetMatch();
    run(p.m, 0.2);
    drop(p.m, 'molotov', x, z, y);
    return p;
  };
  it('koktajl T rozlewa się powoli, granat CT od razu zajmuje mniejszy obszar, a oba palą 7 s', () => {
    const widest = (team: Team, after: number): { cells: number; r: number; end: number } => {
      const { m } = puppetMatch();
      run(m, 0.2);
      drop(m, 'molotov', 49.5, 40, 0.1, team);
      run(m, after);
      const f = m.grenades.fires[0];
      return { cells: f.cells.length, r: Math.max(...f.cells.map((c) => Math.hypot(c.x - f.pos.x, c.z - f.pos.z))), end: f.end - f.start };
    };
    expect(widest('CT', 0.25).cells).toBe(widest('CT', 2).cells);
    expect(widest('T', 0.25).cells).toBeLessThan(widest('T', 2).cells / 2);
    expect(widest('T', 2).r).toBeGreaterThan(widest('CT', 2).r + 0.6);
    expect([widest('T', 1).end, widest('CT', 1).end]).toEqual([7, 7]);
  });
  it('rozlewa się po podłodze w swoim promieniu i gaśnie po czasie', () => {
    const { m } = lit(49.5, 40);
    let out = 0;
    m.bus.on('fireOut', (e) => out += e.smothered ? 100 : 1);
    run(m, 0.2);
    const early = m.grenades.fires[0].cells.length;
    run(m, 1.8);
    const f = m.grenades.fires[0];
    expect(f.cells.length).toBeGreaterThan(early * 1.5);
    for (const c of f.cells) {
      expect(Math.hypot(c.x - f.pos.x, c.z - f.pos.z)).toBeLessThanOrEqual(FIRE.T.radius * 1.14);
      expect(c.y).toBeCloseTo(map.groundAt(c.x, c.z), 1);
      expect(map.isOpen(c.x, c.z)).toBe(true);
    }
    run(m, FIRE.T.time);
    expect(m.grenades.fires.length).toBe(0);
    expect(out).toBe(1);
  });
  it('nie przechodzi przez ścianę', () => {
    // Korytarz tunelu ma ściany grubsze niż zasięg jednej komórki.
    const { m } = lit(12, 54);
    run(m, 1.5);
    const f = m.grenades.fires[0];
    expect(f.cells.length).toBeGreaterThan(20);
    for (const c of f.cells) expect(map.isOpen(c.x, c.z)).toBe(true);
  });
  it('parzy wroga i rzucającego do ok. 40 HP/s, a kolegów tylko przy ogniu do swoich', () => {
    const { m } = puppetMatch({ teamSize: 2, friendlyFire: false });
    run(m, 0.2);
    const [thrower, mate] = m.team('T');
    const [foe, other] = m.team('CT');
    place(thrower, 49.5, 40);
    place(mate, 50.6, 40);
    place(foe, 49.5, 38.8);
    place(other, 20, 56);
    foe.armor = 100;
    drop(m, 'molotov', 49.5, 40);
    run(m, 1);
    const first = 100 - foe.hp;
    expect(first).toBeGreaterThan(9);
    expect(first).toBeLessThan(36);
    run(m, 1);
    const second = 100 - foe.hp - first;
    expect(second).toBeGreaterThan(30);
    expect(second).toBeLessThanOrEqual(42);
    expect(foe.armor).toBe(100);
    expect(thrower.hp).toBeLessThan(50);
    expect(mate.hp).toBe(100);
    let by = '';
    m.bus.on('kill', (e) => (by = e.victim === foe ? `${e.weapon}/${e.attacker?.name}` : by));
    foe.hp = 5;
    run(m, 0.3);
    expect(by).toBe(`molotov/${thrower.name}`);

    const f = puppetMatch({ teamSize: 2 }).m;
    run(f, 0.2);
    const [who, near] = f.team('T');
    for (const [i, c] of [who, ...f.team('CT')].entries()) place(c, 20 + i * 2, 56);
    place(near, 50.6, 40);
    drop(f, 'molotov', 49.5, 40);
    run(f, 2);
    const burnt = 100 - near.hp;
    expect(burnt).toBeGreaterThan(15);
    expect(burnt).toBeLessThan((first + second) * 0.5);
  });
  it('dym rzucony w ogień wybucha od razu i go gasi, a butelka w dymie się nie zapala', () => {
    const { m } = lit(49.5, 40);
    run(m, 1.5);
    let smothered = false;
    let fizzled = 0;
    m.bus.on('fireOut', (e) => (smothered = e.smothered));
    m.bus.on('fireFizzle', () => fizzled++);
    const p = m.grenades.throw(m, m.team('T')[0], 'smoke', 0.3);
    p.pos.copy(at(49.5, 0.2, 40));
    p.vel.set(0, 0, 0);
    p.born = m.now - 0.3;
    m.tick(1 / 64);
    expect(m.grenades.smokes.length).toBe(1);
    run(m, 1.2);
    expect(m.grenades.fires.length).toBe(0);
    expect(smothered).toBe(true);
    drop(m, 'molotov', 49.5, 40);
    expect(m.grenades.fires.length).toBe(0);
    expect(fizzled).toBe(1);
  });
  it('butelka pęka o ziemię albo po 2 s w powietrzu i wtedy ogień spada na ziemię, chyba że jest za wysoko', () => {
    const { m } = puppetMatch();
    run(m, 0.2);
    const seen: string[] = [];
    m.bus.on('fire', () => seen.push('fire'));
    m.bus.on('fireFizzle', () => seen.push('fizzle'));
    const p = m.grenades.throw(m, m.team('T')[0], 'molotov', 1);
    p.pos.copy(at(49.5, 3, 40));
    p.vel.set(2, 1, 0);
    run(m, 1.4);
    expect(seen).toEqual(['fire']);
    const q = m.grenades.throw(m, m.team('T')[0], 'molotov', 1);
    q.pos.copy(at(49.5, 4, 40));
    q.vel.set(0, 8, 0);
    run(m, 2.1);
    expect(seen).toEqual(['fire', 'fizzle', 'fire']);
    expect(m.grenades.fires[1].pos.y).toBeCloseTo(map.groundAt(1.5, -8), 1);
    const r = m.grenades.throw(m, m.team('T')[0], 'molotov', 1);
    r.pos.copy(at(49.5, 12, 40));
    r.vel.set(0, 0, 0);
    r.born = m.now - 1.95;
    run(m, 0.1);
    expect(seen).toEqual(['fire', 'fizzle', 'fire', 'fizzle']);
  });
  it('stanie w ogniu boli coraz bardziej', () => {
    const { m } = lit(49.5, 40);
    run(m, 1.5);
    const ct = m.team('CT')[0];
    ct.hp = 100;
    ct.armor = 0;
    place(ct, 49.5, 40);
    const lost: number[] = [];
    for (let k = 0; k < 5; k++) {
      const was = ct.hp;
      run(m, 0.2);
      place(ct, 49.5, 40);
      lost.push(was - ct.hp);
    }
    expect(lost[0]).toBeGreaterThan(0);
    expect(lost[4]).toBeGreaterThan(lost[1]);
    expect(lost[1]).toBeGreaterThanOrEqual(lost[0]);
  });
  it('rzut z wyskoku ląduje w tym samym miejscu, niezależnie od chwili puszczenia przycisku', () => {
    const land = (wait: number): Vector3 => {
      const { m, script } = puppetMatch();
      run(m, 0.2);
      const t = m.team('T')[0];
      place(t, 49.5, 58, 0, map.groundAt(1.5, 10));
      run(m, 0.3);
      script.set(t.id, { jump: true });
      for (let k = 0; k < wait; k++) m.tick(1 / 64);
      expect(t.body.onGround).toBe(false);
      const p = m.grenades.throw(m, t, 'smoke', 1);
      while (m.grenades.projectiles.length) m.tick(1 / 64);
      return p.pos;
    };
    const first = land(1);
    for (const wait of [3, 5, 7]) expect(land(wait).distanceTo(first), `po ${wait} tickach`).toBeLessThan(0.05);
    expect(land(16).distanceTo(first)).toBeGreaterThan(0.5);
  });
});

describe('granaty przy ścianach', () => {
  it('dym i ogień rozlewają się także wtedy, gdy granat padnie tuż przy murze lub skrzyni', () => {
    const { m } = puppetMatch();
    run(m, 0.2);
    m.phaseEnd = Infinity;
    const bad: string[] = [];
    for (const spot of map.spots) {
      // Dosuwamy granat do najbliższej ściany w czterech kierunkach.
      for (const [dx, dz] of [[4, 0], [-4, 0], [0, 4], [0, -4]]) {
        const p = m.grenades.throw(m, m.team('T')[0], 'smoke', 0.3);
        const tr = map.collision.traceBox(
          spot.pos.clone().setY(spot.pos.y + 0.1), spot.pos.clone().add(new Vector3(dx, 0.1, dz)), new Vector3(0.06, 0.06, 0.06), SOLID_ALL, createTrace(),
        );
        p.pos.copy(tr.end);
        p.vel.set(0, 0, 0);
        p.born = m.now - 10;
        m.tick(1 / 64);
        run(m, 1.1);
        const n = m.grenades.smokes[0].count;
        m.grenades.clear();
        const f = m.grenades.throw(m, m.team('T')[0], 'molotov', 0.3);
        f.pos.copy(tr.end);
        f.vel.set(0, 0, 0);
        run(m, 1.3);
        const c = m.grenades.fires[0]?.cells.length ?? 0;
        m.grenades.clear();
        if (n < 400 || c < 12) bad.push(`${spot.id}[${dx},${dz}] dym ${n} ogień ${c}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('kto oślepi wroga koledze, dostaje asystę', () => {
    const { m } = puppetMatch({ teamSize: 2, friendlyFire: false });
    run(m, 0.2);
    const [me, mate] = m.team('T');
    const [foe] = m.team('CT');
    place(me, 48, 62, 0);
    place(mate, 50, 62, 0);
    place(foe, 48, 54, Math.PI);
    const kills: { assist: unknown; flashAssist: boolean }[] = [];
    m.bus.on('kill', (e) => kills.push(e));
    foe.flashStart = m.now;
    foe.flashUntil = m.now + 3;
    foe.flashPower = 1;
    foe.flashedBy = mate;
    m.damage(foe, me, { amount: 500, group: 'chest', armorPen: 1, weapon: 'ak47', dir: new Vector3(0, 0, -1) });
    expect(kills[0]).toMatchObject({ assist: mate, flashAssist: true });
    expect(mate.stats.assists).toBe(1);
  });
});
