import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { buildMap, type MapDef } from '../src/map/MapData';
import { NavGrid } from '../src/map/NavGrid';
import { SOLID_PLAYER, SOLID_SIGHT, createTrace } from '../src/physics/CollisionWorld';
import { HULL_RADIUS, STAND_HEIGHT } from '../src/physics/PlayerMovement';
import { BOMB_TIME, Match } from '../src/state/Match';
import { KITS, dealKits, planRetake, type Tier } from '../src/state/Retake';
import { GUNS, NADES } from '../src/weapons/WeaponDefs';
import { SHOP } from '../src/state/Economy';
import { Rng } from '../src/engine/math';
import { map, nav, puppetMatch, run, runUntil } from './helpers';

const arena = buildMap('arena');
const arenaNav = new NavGrid(arena);
const length = (path: Vector3[] | null): number => (path ? path.reduce((s, p, i) => (i ? s + p.distanceTo(path[i - 1]) : 0), 0) : Infinity);

describe('odbijanie: miejsca startu', () => {
  for (const [def, grid] of [[map, nav], [arena, arenaNav]] as [MapDef, NavGrid][]) {
    it(`${def.name}: CT stoją wolno, mają drogę do bomby i nie widzą jej od razu`, () => {
      const hull = new Vector3(HULL_RADIUS, STAND_HEIGHT / 2, HULL_RADIUS);
      for (const site of def.siteIds) {
        const groups = def.retakes[site]!;
        expect(groups.length).toBeGreaterThan(1);
        for (const g of groups) {
          expect(g).toHaveLength(4);
          g.forEach((s, i) => {
            const name = `${def.id} ${site} (${(s.pos.x + 48).toFixed(1)}, ${(s.pos.z + 48).toFixed(1)})`;
            const mid = s.pos.clone().setY(s.pos.y + STAND_HEIGHT / 2 + 0.03);
            expect(def.collision.traceBox(mid, mid, hull, SOLID_PLAYER, createTrace()).startSolid, `w bryle: ${name}`).toBe(false);
            expect(Math.abs(def.groundAt(s.pos.x, s.pos.z) - s.pos.y), `wysokość: ${name}`).toBeLessThan(0.1);
            for (const o of g.slice(0, i)) expect(o.pos.distanceTo(s.pos), `ciasno: ${name}`).toBeGreaterThan(1.2);
            const eye = s.pos.clone().setY(s.pos.y + 1.6);
            for (const b of def.plantSpots[site]) {
              const way = length(grid.findPath(s.pos, b));
              expect(way, `droga: ${name}`).toBeGreaterThan(15);
              expect(way, `droga: ${name}`).toBeLessThan(48);
              expect(def.collision.clear(eye, b.clone().setY(b.y + 1), SOLID_SIGHT), `widzi bombę: ${name}`).toBe(false);
            }
          });
        }
        expect(def.spots.filter((s) => s.area === site && s.use.includes('post') && !s.sniperOnly).length).toBeGreaterThan(3);
      }
    });
  }

  it('każdy zawodnik dostaje własne miejsce, a przeciwnicy nie widzą się na starcie', () => {
    for (let seed = 1; seed < 60; seed++) {
      const def = seed % 3 ? map : arena;
      const p = planRetake(def, new Rng(seed));
      for (const a of p.places.T.slice(0, 4))
        for (const b of p.places.CT) expect(def.collision.clear(a.pos.clone().setY(a.pos.y + 1.6), b.pos.clone().setY(b.pos.y + 1.6), SOLID_SIGHT)).toBe(false);
      for (const t of ['T', 'CT'] as const) {
        const four = p.places[t].slice(0, 4);
        expect(four).toHaveLength(4);
        four.forEach((s, i) => four.slice(0, i).forEach((o) => expect(o.pos.distanceTo(s.pos)).toBeGreaterThan(1.2)));
      }
    }
  });
});

describe('odbijanie: karty i przebieg rundy', () => {
  it('karty zawierają tylko broń swojej drużyny i mieszczą się w limitach granatów', () => {
    for (const k of KITS)
      for (const t of ['T', 'CT'] as const) {
        for (const g of k.guns[t]) expect(SHOP.some((s) => s.id === g && (s.team === 'both' || s.team === t)), `${k.name} ${t} ${g}`).toBe(true);
        expect(new Set(k.guns[t].map((g) => GUNS[g].slot)).size).toBe(k.guns[t].length);
        for (const n of k.nades) expect(k.nades.filter((x) => x === n).length).toBeLessThanOrEqual(NADES[n].max);
      }
    for (const tier of ['pistol', 'light', 'full'] as Tier[]) {
      const offer = dealKits(tier, new Rng(4));
      expect(new Set(offer).size).toBe(3);
      expect(offer.every((i) => KITS[i].tier === tier)).toBe(true);
    }
  });

  it('bomba leży od początku, a jej zegar rusza razem z rundą', () => {
    const { m } = puppetMatch({ mode: 'retake', teamSize: undefined, freezeTime: 1 });
    expect(m.combatants).toHaveLength(8);
    expect(m.bomb.state).toBe('planted');
    expect(m.siteAt(m.bomb.pos)).toBe(m.bomb.site);
    const c = m.team('CT')[0];
    expect(c.kit && c.armor === 100).toBe(true);
    expect(m.canBuy(c)).toBe(false);
    // Kartę można zmieniać tylko przed startem.
    const other = (c.pick + 1) % 3;
    expect(m.choose(c, other)).toBe(true);
    expect(c.arms.active).toBe(KITS[c.offer[other]].guns.CT[0]);
    expect(m.choose(c, 7)).toBe(false);
    run(m, 1.1);
    expect(m.phase).toBe('live');
    expect(m.bomb.explodeAt - m.now).toBeGreaterThan(BOMB_TIME - 0.3);
    expect(m.choose(c, 0)).toBe(false);
    // Nikt nie rozbroił: wybuch daje rundę T.
    expect(runUntil(m, BOMB_TIME + 1, () => m.phase === 'over')).toBe(true);
    expect(m.lastEnd).toMatchObject({ winner: 'T', reason: 'bomb' });
    expect(runUntil(m, 10, () => m.phase === 'freeze' && m.round === 2)).toBe(true);
    expect(m.bomb.state).toBe('planted');
    expect(m.team('CT').every((x) => x.alive && x.hp === 100)).toBe(true);
  });

  it('boty odbijają i bronią: rundy kończą się szybko i różnie', () => {
    for (const [def, grid] of [[map, nav], [arena, arenaNav]] as [MapDef, NavGrid][]) {
      const m = new Match(def, grid, { playerTeam: null, playerName: '', difficulty: 'normal', seed: 21, mode: 'retake', freezeTime: 0.5 });
      const ends: string[] = [];
      m.bus.on('roundEnd', (e) => ends.push(`${e.winner}:${e.reason}`));
      m.start();
      runUntil(m, 420, () => m.phase === 'matchEnd' || ends.length >= 8);
      console.log(`${def.id}: ${ends.join(' ')}, zacięć ${m.director.stuckEvents}`);
      expect(ends.length).toBeGreaterThanOrEqual(7);
      expect(ends.some((e) => e.startsWith('T'))).toBe(true);
      expect(ends.some((e) => e.startsWith('CT'))).toBe(true);
    }
  }, 60000);
});
