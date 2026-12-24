/** Dokąd da się dojść i doskoczyć na mapie: górne oszacowanie zasięgu gracza, do testów szczelności i pułapek. */
import { Vector3 } from 'three';
import type { MapDef } from '../src/map/MapData';
import { SOLID_PLAYER, createTrace } from '../src/physics/CollisionWorld';
import { CROUCH_HEIGHT, HULL_RADIUS, STEP_HEIGHT } from '../src/physics/PlayerMovement';

const CELL = 0.5;
/** Najwyższy stopień, na który wejdzie skok z kucnięciem. */
export const JUMP = 1.62;
const SLACK = 0.75;
/** Utrata wysokości na komórkę lotu. */
const LOSS = 0.1;

export interface Reach {
  /** Miejsca nad murami albo poza planszą, do których sięga skok. */
  leaks: string[];
  /** Powierzchnie, z których nie ma powrotu na teren. */
  traps: string[];
  /** Ile powierzchni jest osiągalnych. */
  surfaces: number;
}

export function explore(map: MapDef, home: (x: number, y: number, z: number) => boolean): Reach {
  const { collision: world, bounds } = map;
  const w = Math.round((bounds.x1 - bounds.x0) / CELL);
  const ext = new Vector3(HULL_RADIUS - 0.02, CROUCH_HEIGHT / 2, HULL_RADIUS - 0.02);
  const tr = createTrace();
  const a = new Vector3();
  const b = new Vector3();
  const X = (i: number): number => bounds.x0 + ((i % w) + 0.5) * CELL;
  const Z = (i: number): number => bounds.z0 + (Math.floor(i / w) + 0.5) * CELL;
  const name = (i: number, y: number): string => `${(X(i) + 48).toFixed(1)},${(Z(i) + 48).toFixed(1)} h=${y.toFixed(1)}`;
  const free = (i: number, j: number, y: number): boolean => {
    a.set(X(i), y + CROUCH_HEIGHT / 2, Z(i));
    b.set(X(j), y + CROUCH_HEIGHT / 2, Z(j));
    world.traceBox(a, b, ext, SOLID_PLAYER, tr);
    return !tr.startSolid && tr.fraction >= 1;
  };
  const land = (i: number, y: number): number => {
    a.set(X(i), y + CROUCH_HEIGHT / 2, Z(i));
    b.copy(a).setY(-6);
    world.traceBox(a, b, ext, SOLID_PLAYER, tr);
    return tr.startSolid ? NaN : tr.fraction >= 1 ? -Infinity : tr.end.y - CROUCH_HEIGHT / 2;
  };
  const around = (i: number): number[] => {
    const x = i % w, z = Math.floor(i / w);
    const out: number[] = [];
    if (x > 0) out.push(i - 1);
    if (x < w - 1) out.push(i + 1);
    if (z > 0) out.push(i - w);
    if (z < w - 1) out.push(i + w);
    return out;
  };

  // Poziom lotu: najwyżej, jak da się przelecieć nad komórką. Skok sięga JUMP nad odbicie, a dalej niż ok. 3 m opada wolniej niż naprawdę.
  const level = new Float32Array(w * w).fill(-Infinity);
  const power = new Float32Array(w * w).fill(-Infinity);
  const queue: number[] = [];
  const raise = (i: number, y: number, pw = y + SLACK): void => {
    // Sufit obcina skok.
    let top = Math.min(y, pw);
    while (top > -1) {
      a.set(X(i), top + CROUCH_HEIGHT / 2, Z(i));
      world.traceBox(a, a, ext, SOLID_PLAYER, tr);
      if (!tr.startSolid) break;
      top -= 0.2;
    }
    if (top <= level[i] + 0.05 && (top < level[i] - 0.05 || pw <= power[i] + 0.05)) return;
    level[i] = top;
    power[i] = pw;
    queue.push(i);
  };
  for (const s of [...map.spawns.T, ...map.spawns.CT]) {
    const i = Math.floor((s.pos.z - bounds.z0) / CELL) * w + Math.floor((s.pos.x - bounds.x0) / CELL);
    raise(i, s.pos.y + JUMP);
  }
  const leaks = new Set<string>();
  while (queue.length) {
    const i = queue.pop()!;
    const y = land(i, level[i]);
    if (y === -Infinity) {
      leaks.add(`${name(i, level[i])} bez podłogi`);
      continue;
    }
    if (!map.isOpen(X(i), Z(i))) leaks.add(name(i, level[i]));
    if (leaks.size > 20) break;
    if (y + JUMP > level[i] + 0.05) raise(i, y + JUMP);
    const on = power[i] - LOSS;
    for (const j of around(i)) if (level[j] < level[i] + 0.05 && free(i, j, level[i])) raise(j, level[i], on);
    // Niżej też można przelecieć, np. pod nadprożem.
    for (const j of around(i)) for (let q = level[i] - 0.4; q > y + 0.1; q -= 0.4) if (level[j] < q - 0.05 && free(i, j, q)) {
      raise(j, q, on);
      break;
    }
  }

  // Powierzchnie pod poziomem lotu i droga powrotna z każdej z nich.
  const nodes: { i: number; y: number }[] = [];
  const at = new Map<number, number[]>();
  for (let i = 0; i < level.length; i++) {
    let y = level[i];
    for (let n = 0; n < 4 && y > -1; n++) {
      const s = land(i, y);
      if (!Number.isFinite(s)) break;
      (at.get(i) ?? at.set(i, []).get(i)!).push(nodes.length);
      nodes.push({ i, y: s });
      // Szukamy niższej powierzchni pod spodem (np. pod pomostem).
      y = -Infinity;
      for (let q = s - CROUCH_HEIGHT - 0.1; q > -0.5; q -= 0.3) if (!Number.isNaN(land(i, q))) {
        y = q;
        break;
      }
    }
  }
  const back = nodes.map(({ i, y }) => home(X(i), y, Z(i)));
  const linked = (from: { i: number; y: number }, to: { i: number; y: number }): boolean => {
    const rise = to.y - from.y;
    if (rise > JUMP - 0.1) return false;
    return [0.05, STEP_HEIGHT * 0.6].some((up) => {
      const y = Math.max(from.y, to.y) + up;
      return free(from.i, from.i, y) && free(from.i, to.i, y);
    });
  };
  for (let changed = true; changed; ) {
    changed = false;
    nodes.forEach((n, k) => {
      if (back[k]) return;
      for (const j of around(n.i)) for (const m of at.get(j) ?? []) if (back[m] && linked(n, nodes[m])) {
        back[k] = changed = true;
        return;
      }
    });
  }
  return { leaks: [...leaks], traps: nodes.filter((_, k) => !back[k]).map((n) => name(n.i, n.y)), surfaces: nodes.length };
}
