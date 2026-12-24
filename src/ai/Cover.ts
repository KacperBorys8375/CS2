/** Szukanie osłony: najbliższe miejsce, z którego nie widać zagrożenia. */
import { Vector3 } from 'three';
import { SOLID_SIGHT } from '../physics/CollisionWorld';
import type { Match } from '../state/Match';

const RINGS = [1.1, 2, 3.1, 4.4, 6];
const DIRS = 12;
const EYE = 1.6;
const from = new Vector3();
const to = new Vector3();

/** Zapisuje w `out` osłonę przed `threat` (pozycja stóp) i zwraca true, gdy jest w zasięgu `reach` metrów. */
export function findCover(match: Match, pos: Vector3, threat: Vector3, reach: number, out: Vector3): boolean {
  const { nav, world, rng } = match;
  from.set(threat.x, threat.y + EYE, threat.z);
  const back = Math.atan2(pos.z - threat.z, pos.x - threat.x);
  const flip = rng.chance(0.5) ? 1 : -1;
  for (const r of RINGS) {
    if (r > reach) return false;
    for (let i = 0; i < DIRS; i++) {
      // Najpierw w bok i w tył, na końcu w stronę wroga.
      const turn = ((i + 1) >> 1) * (i % 2 ? 1 : -1) * flip;
      const a = back + (turn * Math.PI * 2) / DIRS;
      const x = pos.x + Math.cos(a) * r;
      const z = pos.z + Math.sin(a) * r;
      const k = nav.index(x, z);
      if (k < 0 || !nav.walkable[k] || Math.abs(nav.height[k] - pos.y) > 1.2) continue;
      to.set(x, nav.height[k] + EYE, z);
      if (world.clear(from, to, SOLID_SIGHT)) continue;
      to.y -= 0.55;
      if (world.clear(from, to, SOLID_SIGHT)) continue;
      if (!nav.lineWalkable(pos.x, pos.z, x, z, 0)) continue;
      out.set(x, nav.height[k], z);
      return true;
    }
  }
  return false;
}
