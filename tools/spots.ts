/** Narzędzie dev: dla spotów bez linii wzroku proponuje najbliższe dobre pozycje. */
import { buildMap, type MapId } from '../src/map/MapData';
import { NavGrid } from '../src/map/NavGrid';
const map = buildMap(process.argv.includes('arena') ? ('arena' satisfies MapId) : 'piaskowiec');
const nav = new NavGrid(map);
for (const s of map.spots) {
  const sees = (x: number, z: number, y: number) =>
    s.look.map((l) => {
      const e = l.clone().set(x, y + (s.crouch ? 1.17 : 1.63), z);
      return map.collision.clear(e, l);
    });
  const cur = sees(s.pos.x, s.pos.z, s.pos.y);
  if (cur.every(Boolean)) continue;
  const c: { x: number; z: number; d: number }[] = [];
  for (let dx = -7; dx <= 7; dx += 0.5)
    for (let dz = -7; dz <= 7; dz += 0.5) {
      const x = s.pos.x + dx, z = s.pos.z + dz;
      const i = nav.index(x, z);
      if (i < 0 || !nav.walkable[i] || Math.abs(nav.height[i] - s.pos.y) > 0.5) continue;
      if (sees(x, z, nav.height[i]).every(Boolean)) c.push({ x: x + 48, z: z + 48, d: Math.hypot(dx, dz) });
    }
  c.sort((a, b) => a.d - b.d);
  console.log(s.id, 'obecnie', [s.pos.x + 48, s.pos.z + 48], cur, '→', c.slice(0, 4).map((k) => `${k.x.toFixed(1)},${k.z.toFixed(1)}`).join('  '));
}
if (process.argv.includes('--ascii')) {
  for (let z = 0; z < 96; z++) {
    let r = String(z).padStart(2) + ' ';
    for (let x = 0; x < 96; x++) {
      const i = nav.index(x - 47.75, z - 47.75);
      r += nav.walkable[i] ? (nav.height[i] < 0.5 ? '.' : nav.height[i] < 1.6 ? '-' : ':') : map.isOpen(x - 47.5, z - 47.5) ? 'o' : '#';
    }
    console.log(r);
  }
}
