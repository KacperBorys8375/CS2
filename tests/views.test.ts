import { describe, expect, it } from 'vitest';
import { MAP_IDS, buildMap } from '../src/map/MapData';
import { NavGrid } from '../src/map/NavGrid';
import { VIEWS, ViewSets, signOf } from '../src/map/ViewSets';
import { Vector3 } from 'three';

describe('lista widoczności mapy', () => {
  it.each(MAP_IDS)('%s: miejsca, w których może stanąć gracz, mają niepuste listy', async (id) => {
    const { VIEWS: packed } = await VIEWS[id]();
    const sets = await ViewSets.unpack(packed);
    expect(sets.count).toBeGreaterThan(100);
    const map = buildMap(id);
    const nav = new NavGrid(map);
    const v = new Vector3();
    let cells = 0;
    let blank = 0;
    let shown = 0;
    for (let i = 0; i < nav.walkable.length; i++) {
      if (!nav.walkable[i]) continue;
      nav.centerOf(i, v);
      // Oczy w kucki, na stojąco i na szczycie skoku.
      for (const eye of [1.1, 1.63, 3]) {
        const set = sets.at(v.x, nav.height[i] + eye, v.z);
        cells++;
        if (set < 0) {
          blank++;
          continue;
        }
        let n = 0;
        for (let p = 0; p < packed.pieces; p++) if (sets.has(set, p)) n++;
        expect(n).toBeGreaterThan(3);
        shown += n / packed.pieces;
      }
    }
    // Pole całe w murze (np. pod niskim stropem) nie ma listy; gra rysuje tam całą mapę.
    console.log(`${id}: bez listy ${blank}/${cells}`);
    expect(blank / cells).toBeLessThan(0.02);
    // Lista, która pokazuje prawie wszystko, niczego nie daje.
    expect(shown / (cells - blank)).toBeLessThan(0.45);
  });

  it('pakowanie niczego nie gubi, a odcisk zmienia się razem z podziałem mapy', async () => {
    const { VIEWS: packed } = await VIEWS.arena();
    const a = await ViewSets.unpack(packed);
    const b = await ViewSets.unpack(await a.pack());
    for (let x = -24; x < 24; x += 3) for (let z = -24; z < 24; z += 3) {
      const s = a.at(x, 1.6, z);
      expect(b.at(x, 1.6, z)).toBe(s);
      if (s >= 0) for (let p = 0; p < packed.pieces; p += 7) expect(b.has(s, p)).toBe(a.has(s, p));
    }
    expect(a.at(500, 1.6, 0)).toBe(-1);
    expect(signOf([10, 20, 30])).not.toBe(signOf([10, 30, 20]));
    expect(signOf([10, 20, 30])).toBe(signOf([10, 20, 30]));
  });
});
