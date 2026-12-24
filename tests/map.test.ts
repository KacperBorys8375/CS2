import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { MAP_IDS, buildMap, inRect } from '../src/map/MapData';
import { COVER } from '../src/map/maps/medyna';
import { NavGrid } from '../src/map/NavGrid';
import { SOLID_ALL, SOLID_PLAYER, createTrace } from '../src/physics/CollisionWorld';
import { HULL_RADIUS, STAND_HEIGHT, U } from '../src/physics/PlayerMovement';
import { predictThrow } from '../src/weapons/Grenades';
import { NADES } from '../src/weapons/WeaponDefs';
import { explore } from './map-reach';

const dist = (p: Vector3[]): number => p.slice(1).reduce((s, v, i) => s + Math.hypot(v.x - p[i].x, v.z - p[i].z), 0);

describe.each(MAP_IDS)('mapa %s', (id) => {
  const map = buildMap(id);
  const nav = new NavGrid(map);
  const { tactics } = map;
  const start = map.spawns.T[2].pos;
  const onNav = (p: Vector3): boolean => {
    const i = nav.index(p.x, p.z);
    return i >= 0 && !!nav.walkable[i] && Math.abs(nav.height[i] - p.y) <= 0.6;
  };
  const plants = map.siteIds.flatMap((s) => map.plantSpots[s].map((p, i) => [`plant${s}${i}`, p] as [string, Vector3]));
  const spawns = [...map.spawns.T, ...map.spawns.CT, ...map.respawns];

  it('miejsca startu i odradzania są wolne od geometrii, na siatce i patrzą w otwartą przestrzeń', () => {
    const tr = createTrace();
    const ext = new Vector3(HULL_RADIUS, STAND_HEIGHT / 2, HULL_RADIUS);
    const bad: string[] = [];
    spawns.forEach((s, i) => {
      const c = s.pos.clone();
      c.y += STAND_HEIGHT / 2 + 0.02;
      map.collision.traceBox(c, c, ext, SOLID_PLAYER, tr);
      const eye = s.pos.clone().setY(s.pos.y + 1.6);
      const ahead = eye.clone().add(new Vector3(-Math.sin(s.yaw), 0, -Math.cos(s.yaw)).multiplyScalar(3));
      if (tr.startSolid || !onNav(s.pos) || !map.collision.clear(eye, ahead)) bad.push(`${i}: ${s.pos.x + 48},${s.pos.z + 48}`);
    });
    expect(bad).toEqual([]);
    expect(map.spawns.T.length).toBeGreaterThanOrEqual(5);
    expect(map.spawns.CT.length).toBeGreaterThanOrEqual(5);
  });

  it('zawodnik stojący na spocie, starcie albo w punkcie odradzania ma luz od brył', () => {
    // Punkt stykający się z bryłą więzi zawodnika na stałe, a siatka nawigacji tego nie widzi.
    const tr = createTrace();
    const ext = new Vector3(HULL_RADIUS + 0.08, STAND_HEIGHT / 2, HULL_RADIUS + 0.08);
    const pts = [...spawns.map((s, i) => [`start ${i}`, s.pos] as [string, Vector3]), ...map.spots.map((s) => [s.id, s.pos] as [string, Vector3]), ...plants];
    const tight = pts.filter(([, p]) => {
      const c = p.clone().setY(p.y + STAND_HEIGHT / 2 + 0.05);
      map.collision.traceBox(c, c, ext, SOLID_PLAYER, tr);
      return tr.startSolid;
    });
    expect(tight.map(([n, p]) => `${n} ${(p.x + 48).toFixed(1)},${(p.z + 48).toFixed(1)}`)).toEqual([]);
  });

  it('punktów odradzania jest dość, są rozrzucone i osiągalne', () => {
    const { respawns } = map;
    expect(respawns.length).toBeGreaterThanOrEqual(12);
    const near = respawns.flatMap((a, i) => respawns.slice(i + 1).filter((b) => a.pos.distanceTo(b.pos) < 3.5).map(() => i));
    expect(near).toEqual([]);
    for (const r of respawns) expect(nav.findPath(start, r.pos)).not.toBeNull();
  });

  it('każdy spot, punkt trasy i miejsce podłożenia leży na siatce nawigacji i jest osiągalne', () => {
    const pts: [string, Vector3][] = [
      ...map.spots.map((s) => [s.id, s.pos] as [string, Vector3]),
      ...Object.entries(map.routes).flatMap(([k, r]) => r.map((p, i) => [`${k}[${i}]`, p] as [string, Vector3])),
      ...map.nades.map((n) => [`nade ${n.id}`, n.from] as [string, Vector3]),
      ...map.lineups.map((n) => [`rzut ${n.name}`, n.from] as [string, Vector3]),
      ...plants,
    ];
    expect(pts.filter(([, p]) => !onNav(p) || !nav.findPath(start, p)).map(([n]) => n)).toEqual([]);
  });

  it('miejsca podkładania leżą w strefie, a CT docierają do nich szybciej', () => {
    const ct = map.spawns.CT[2].pos;
    for (const s of map.siteIds) for (const p of map.plantSpots[s]) {
      expect(inRect(map.sites[s], p.x, p.z)).toBe(true);
      expect(dist(nav.findPath(ct, p)!)).toBeLessThan(dist(nav.findPath(start, p)!));
    }
  });

  it('wiedza botów jest spójna', () => {
    for (const s of tactics.strategies) {
      expect(map.siteIds).toContain(s.site);
      for (const r of s.routes) expect(map.routes[r], r).toBeDefined();
    }
    for (const r of Object.keys(map.routes)) expect(tactics.staging[r], r).toBeLessThan(map.routes[r].length - 1);
    for (const s of map.siteIds) for (const use of ['hold', 'post'] as const) expect(map.spots.filter((p) => p.area === s && p.use.includes(use)).length).toBeGreaterThanOrEqual(4);
    for (const a of new Set(tactics.defence.flat())) expect(map.spots.some((p) => p.area === a && p.use.includes('hold') && !p.sniperOnly), a).toBe(true);
    expect(map.shots.length).toBeGreaterThanOrEqual(4);
  });

  it('spoty widzą to, czego mają pilnować', () => {
    const blind: string[] = [];
    for (const s of map.spots) {
      const eye = s.pos.clone();
      eye.y += s.crouch ? 1.17 : 1.63;
      s.look.forEach((l, i) => {
        if (!map.collision.clear(eye, l)) blind.push(`${s.id}#${i}`);
      });
    }
    expect(blind).toEqual([]);
  });

  it('rzuty do nauki trafiają tam, gdzie obiecują', () => {
    expect(map.lineups.length).toBeGreaterThanOrEqual(5);
    const out = new Vector3();
    const off = map.lineups.flatMap((l) => {
      predictThrow(map.collision, l.from.clone().setY(l.from.y + 1.63), l.yaw, l.pitch, l.power, l.kind === 'smoke' ? 4 : NADES[l.kind].fuse, out, l.kind === 'molotov');
      const m = Math.hypot(out.x - l.target.x, out.z - l.target.z);
      return m < 1.8 ? [] : [`${l.name}: ${m.toFixed(1)} m`];
    });
    expect(off).toEqual([]);
  });

  it('kable, girlandy i pranie są przyczepione do ścian z obu stron', () => {
    const tr = createTrace();
    const near = new Vector3(0.2, 0.2, 0.2);
    const loose: string[] = [];
    for (const v of map.props.filter((q) => ['cable', 'wire', 'laundry'].includes(q.kind)))
      for (const k of [0, 1]) {
        const e = new Vector3(v.pos.x + v.size.x * k, v.pos.y, v.pos.z + v.size.z * k);
        map.collision.traceBox(e, e, near, SOLID_ALL, tr);
        if (!tr.startSolid) loose.push(`${v.kind} ${(e.x + 48).toFixed(1)},${(e.z + 48).toFixed(1)}`);
      }
    expect(loose).toEqual([]);
  });

  it('kamera menu nie przelatuje przez ściany', () => {
    const at = ([x, y, z]: number[]): Vector3 => new Vector3(x - 48, y, z - 48);
    expect(map.shots.flatMap(([a, b], i) => (map.collision.clear(at(a), at(b)) ? [] : [i]))).toEqual([]);
  });

  it('każde miejsce gry ma nazwę', () => {
    const missing = new Set<string>();
    const p = new Vector3();
    for (let i = 0; i < nav.walkable.length; i++) {
      if (!nav.walkable[i]) continue;
      nav.centerOf(i, p);
      if (!map.callouts.some((c) => inRect(c, p.x, p.z))) missing.add(`${Math.round(p.x + 48)},${Math.round(p.z + 48)}`);
    }
    expect([...missing]).toEqual([]);
  });

  it('nie da się wyjść poza mapę ani utknąć', () => {
    const r = explore(map, (x, y, z) => onNav(new Vector3(x, y, z)));
    expect(r.leaks).toEqual([]);
    expect(r.traps).toEqual([]);
    expect(r.surfaces).toBeGreaterThan(1000);
  });

  it('główne przejścia mają co najmniej 1,3 m szerokości i 2,4 m wysokości', () => {
    // Ten sam zalew co siatka nawigacji, ale szerszym i wyższym graczem.
    const ext = new Vector3(0.65, 1.2, 0.65);
    const tr = createTrace();
    const a = new Vector3();
    const b = new Vector3();
    const seen = new Map<number, number>();
    const s = nav.index(start.x, start.z);
    const queue = [s];
    seen.set(s, nav.height[s]);
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q];
      for (const d of [1, -1, nav.w, -nav.w]) {
        const j = i + d;
        if (seen.has(j) || !nav.walkable[j]) continue;
        // Na pochyłości szeroki hull stoi wyżej, stąd kilka prób.
        const fits = [0.05, 0.2, 0.35].some((up) => {
          nav.centerOf(j, a);
          a.y += 1.2 + up;
          map.collision.traceBox(a, b.copy(a), ext, SOLID_PLAYER, tr);
          return !tr.startSolid;
        });
        if (!fits) continue;
        seen.set(j, 1);
        queue.push(j);
      }
    }
    const near = (p: Vector3): boolean => {
      for (let dz = -3; dz <= 3; dz++) for (let dx = -3; dx <= 3; dx++) if (seen.has(nav.index(p.x + dx * 0.5, p.z + dz * 0.5))) return true;
      return false;
    };
    const cut = [...Object.entries(map.routes).flatMap(([k, r]) => r.map((p, i) => [`${k}[${i}]`, p] as [string, Vector3])), ...plants, ['CT', map.spawns.CT[2].pos] as [string, Vector3]].filter(([, p]) => !near(p));
    expect(cut.map(([n]) => n)).toEqual([]);
  });
});

describe('arena', () => {
  it('jest mała, prawie symetryczna i szybko prowadzi do walki', () => {
    const map = buildMap('arena');
    const nav = new NavGrid(map);
    const { view } = map;
    expect(view.x1 - view.x0).toBeLessThanOrEqual(42);
    expect(view.z1 - view.z0).toBeLessThanOrEqual(50);
    // Od startu na bombsite T biegnie 5–12 s, więc obie drużyny spotykają się po kilku sekundach.
    const run = 225 * U;
    for (const name of Object.keys(map.routes)) {
      const r = map.routes[name];
      const path = [map.spawns.T[2].pos, ...r];
      let len = 0;
      for (let i = 1; i < path.length; i++) len += dist([path[i - 1], ...nav.findPath(path[i - 1], path[i])!]);
      expect(len / run, name).toBeGreaterThan(4);
      expect(len / run, name).toBeLessThan(12);
    }
    // Skrzydła są równie długie.
    const wing = (x: number): number => dist(nav.findPath(map.spawns.T[2].pos, new Vector3(x, 0, -7))!);
    expect(Math.abs(wing(-13) - wing(13))).toBeLessThan(4);
  });
});

describe('medyna', () => {
  it('skrzynie mają jedną miarę: połówka, niska i wysoka', () => {
    const map = buildMap('medyna');
    const eye = 1.63, crouched = 1.37, jump = 1.62;
    expect(COVER.low).toBeGreaterThan(crouched); // kucający jest cały schowany
    expect(COVER.low).toBeLessThan(eye); // stojący strzela nad nią
    expect(COVER.low).toBeLessThan(jump); // da się na nią wskoczyć
    expect(COVER.high).toBeGreaterThan(1.83); // stojący jest cały schowany
    expect(COVER.high - COVER.low).toBeLessThan(jump); // z niskiej na wysoką
    const wrong: string[] = [];
    for (const b of map.boxes) {
      if (b.tex !== 'wood' || b.half.x < 0.6 || b.half.z < 0.6) continue;
      const h = b.half.y * 2;
      if (![COVER.half, COVER.low].some((k) => Math.abs(k - h) < 0.01)) wrong.push(`${(b.center.x + 48).toFixed(1)},${(b.center.z + 48).toFixed(1)}: ${h.toFixed(2)}`);
    }
    expect(wrong).toEqual([]);
  });

  it('na każdy bombsite prowadzą co najmniej dwie różne drogi T', () => {
    const map = buildMap('medyna');
    for (const site of map.siteIds) {
      const routes = new Set(map.tactics.strategies.filter((s) => s.site === site).flatMap((s) => s.routes));
      expect(routes.size, site).toBeGreaterThanOrEqual(2);
    }
  });
});
