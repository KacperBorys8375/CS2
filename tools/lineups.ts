/**
 * Narzędzie dev: dobiera kąt i siłę rzutów do nauki (`lineups`) i sprawdza, czy boty umieją wykonać `nades`.
 * tsx tools/lineups.ts [piaskowiec|medyna|arena] — wypisane liczby wklej do pliku mapy jako `aim`.
 */
import { Vector3 } from 'three';
import { buildMap, type MapId } from '../src/map/MapData';
import { SOLID_PLAYER, createTrace } from '../src/physics/CollisionWorld';
import { HULL_RADIUS, STAND_HEIGHT } from '../src/physics/PlayerMovement';
import { predictThrow } from '../src/weapons/Grenades';
import { NADES, type NadeId } from '../src/weapons/WeaponDefs';

const map = buildMap((process.argv[2] ?? 'piaskowiec') as MapId);
const EYE = 1.63;
const out = new Vector3();
const eye = new Vector3();

function miss(kind: NadeId, from: Vector3, to: Vector3, yaw: number, pitch: number, power: number): number {
  eye.copy(from).setY(from.y + EYE);
  predictThrow(map.collision, eye, yaw, pitch, power, kind === 'smoke' ? 4 : NADES[kind].fuse, out, kind === 'molotov');
  return Math.hypot(out.x - to.x, out.z - to.z) + Math.abs(out.y - to.y) * (kind === 'flash' ? 0.1 : 0.6);
}

/** Czy da się tu stanąć (stojący hull nie wchodzi w ścianę). */
const tr = createTrace();
const hull = new Vector3(HULL_RADIUS, STAND_HEIGHT / 2, HULL_RADIUS);
const stands = (p: Vector3): boolean => {
  eye.copy(p).setY(p.y + STAND_HEIGHT / 2 + 0.03);
  map.collision.traceBox(eye, eye, hull, SOLID_PLAYER, tr);
  return !tr.startSolid && map.isOpen(p.x, p.z) && Math.abs(map.groundAt(p.x, p.z) - p.y) < 0.02;
};

for (const l of map.lineups) {
  let best = { score: Infinity, yaw: 0, pitch: 0, power: 1, from: l.from };
  const from = new Vector3();
  for (const [ox, oz] of [[0, 0], [0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6], [1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2]]) {
    from.set(l.from.x + ox, l.from.y, l.from.z + oz);
    from.y = map.groundAt(from.x, from.z);
    if (!stands(from) && (ox || oz)) continue;
    const straight = Math.atan2(from.x - l.target.x, from.z - l.target.z);
    for (const power of [1, 0.5, 0])
      for (let dy = -0.12; dy <= 0.121; dy += 0.03)
        for (let pitch = -0.2; pitch <= 1.2; pitch += 0.03) {
          const yaw = straight + dy;
          const m = miss(l.kind, from, l.target, yaw, pitch, power);
          if (m > 2) continue;
          // Liczy się powtarzalność: rzut z błędem pół stopnia też ma trafić.
          const around = Math.max(...[[0.009, 0], [-0.009, 0], [0, 0.009], [0, -0.009]].map(([a, b]) => miss(l.kind, from, l.target, yaw + a, pitch + b, power)));
          const score = m + around + (power === 1 ? 0 : 0.6) + Math.hypot(ox, oz) * 0.4;
          if (score < best.score) best = { score, yaw, pitch, power, from: from.clone() };
        }
  }
  const now = miss(l.kind, l.from, l.target, l.yaw, l.pitch, l.power);
  const f = best.from;
  console.log(`${l.name}: teraz ${now.toFixed(2)} m → [${(f.x + 48).toFixed(1)}, ${(f.z + 48).toFixed(1)}, ${f.y.toFixed(1)}] … [${best.yaw.toFixed(3)}, ${best.pitch.toFixed(2)}, ${best.power}] ocena ${best.score.toFixed(2)}`);
}
console.log('--- granaty botów');
for (const n of map.nades) {
  const yaw = Math.atan2(n.from.x - n.to.x, n.from.z - n.to.z);
  const kinds: NadeId[] = n.kind ? [n.kind] : ['smoke', 'flash'];
  const err = kinds.map((k) => {
    let m = Infinity;
    for (const power of [1, 0.5, 0]) for (let pitch = -0.15; pitch <= 1.05; pitch += 0.05) m = Math.min(m, miss(k, n.from, n.to, yaw, pitch, power));
    return `${k} ${m.toFixed(1)}${m > (k === 'molotov' ? 2 : 2.6) ? ' ZA DALEKO' : ''}`;
  });
  console.log(`${n.id}: ${err.join(', ')}`);
}
