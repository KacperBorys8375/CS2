import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { buildMap } from '../src/map/MapData';
import { NavGrid } from '../src/map/NavGrid';
import { SOLID_PLAYER, createTrace } from '../src/physics/CollisionWorld';
import { HULL_RADIUS, STAND_HEIGHT } from '../src/physics/PlayerMovement';

const map = buildMap();
const nav = new NavGrid(map);

const dist = (p: Vector3[]): number => p.slice(1).reduce((s, v, i) => s + Math.hypot(v.x - p[i].x, v.z - p[i].z), 0);

describe('mapa de_piaskowiec', () => {
  it('spawny są wolne od geometrii', () => {
    const tr = createTrace();
    const ext = new Vector3(HULL_RADIUS, STAND_HEIGHT / 2, HULL_RADIUS);
    for (const s of [...map.spawns.T, ...map.spawns.CT]) {
      const c = s.pos.clone();
      c.y += STAND_HEIGHT / 2 + 0.02;
      map.collision.traceBox(c, c, ext, SOLID_PLAYER, tr);
      expect(tr.startSolid).toBe(false);
    }
  });

  it('każdy spot, punkt trasy i miejsce podłożenia leży na siatce nawigacji', () => {
    const pts: [string, Vector3][] = [
      ...map.spots.map((s) => [s.id, s.pos] as [string, Vector3]),
      ...Object.entries(map.routes).flatMap(([k, r]) => r.map((p, i) => [`${k}[${i}]`, p] as [string, Vector3])),
      ...map.plantSpots.A.map((p, i) => [`plantA${i}`, p] as [string, Vector3]),
      ...map.plantSpots.B.map((p, i) => [`plantB${i}`, p] as [string, Vector3]),
    ];
    const bad = pts.filter(([, p]) => {
      const i = nav.index(p.x, p.z);
      return i < 0 || !nav.walkable[i] || Math.abs(nav.height[i] - p.y) > 0.6;
    });
    expect(bad.map(([n]) => n)).toEqual([]);
  });

  it('wszystkie trasy ze spawnów na oba bombsite’y istnieją, a CT są szybciej', () => {
    const t = map.spawns.T[2].pos;
    const ct = map.spawns.CT[2].pos;
    for (const site of ['A', 'B'] as const) {
      const goal = map.plantSpots[site][0];
      const pt = nav.findPath(t, goal);
      const pc = nav.findPath(ct, goal);
      expect(pt).not.toBeNull();
      expect(pc).not.toBeNull();
      expect(dist(pc!)).toBeLessThan(dist(pt!));
    }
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
});
