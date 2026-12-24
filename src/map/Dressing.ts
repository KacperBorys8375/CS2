/** Drobiazgi bez wpływu na grę: chwasty i kamyki przy murach, plamy oleju, zacieki rdzy i ślady opon. Rozkłada je sam układ ścian, więc działają na każdej mapie. */
import { BoxGeometry, BufferAttribute, BufferGeometry, Color, Matrix4, Quaternion, Euler, Vector3 } from 'three';
import type { Rng } from '../engine/math';
import { type MapDef, type Sign, inRect } from './MapData';
import type { Leaves } from './PropMeshes';
import type { WorldMesh } from './WorldMesh';

/** Kawałek ściany stojącej na ziemi: punkt u podstawy i kierunek od ściany. */
interface Foot {
  p: Vector3;
  nx: number;
  nz: number;
}

/** Podstawy ścian pod gołym niebem, co metr. */
function wallFeet(map: MapDef): Foot[] {
  const list: Foot[] = [];
  const { bounds: b } = map;
  for (let x = b.x0 + 0.5; x < b.x1; x++)
    for (let z = b.z0 + 0.5; z < b.z1; z++) {
      if (!map.isOpen(x, z) || map.roofed.some((r) => inRect(r, x, z))) continue;
      const y = map.groundAt(x, z);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (map.isOpen(x + dx, z + dz)) continue;
        const px = x + dx * 0.42, pz = z + dz * 0.42;
        // Na rampach i schodach nic nie rośnie: podłoże nie jest tam płaskie.
        if (Math.abs(map.groundAt(px, pz) - y) < 0.01 && Math.abs(map.groundAt(x - dx * 0.4, z - dz * 0.4) - y) < 0.01) list.push({ p: new Vector3(px, y, pz), nx: -dx, nz: -dz });
      }
    }
  return list;
}

/** Kępka suchej trawy: wąskie, wygięte źdźbła. Wysokość do ok. 30 cm, więc nikt się w niej nie schowa. */
function tuft(leaves: Leaves, at: Vector3, size: number, rng: Rng): void {
  const n = Math.round(9 + size * 26);
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = rng.range(0, 6.28), r = Math.sqrt(rng.next()) * size * 0.35, h = size * rng.range(0.45, 1), lean = rng.range(0.15, 0.75) * h, w = rng.range(0.004, 0.009);
    const dx = Math.cos(a), dz = Math.sin(a), b = pos.length / 3;
    for (let k = 0; k <= 3; k++) {
      const t = k / 3, half = w * (1 - t * 0.85), out = r + lean * t * t;
      for (const s of [-1, 1]) {
        pos.push(dx * out - dz * half * s, h * t * (1 - 0.18 * t), dz * out + dx * half * s);
        // Środek tekstury liścia jest pełny, więc źdźbło nie dostaje dziur.
        uv.push(t, 0.5 + 0.02 * s);
      }
      if (k) idx.push(b + k * 2 - 2, b + k * 2 - 1, b + k * 2, b + k * 2, b + k * 2 - 1, b + k * 2 + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  // Trawa oświetlona jak ziemia pod nią: normalne w górę, bez migotania cienkich źdźbeł.
  g.setAttribute('normal', new BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(idx);
  const dry = rng.next();
  leaves.add(g, new Matrix4().setPosition(at), new Color().lerpColors(new Color(1.0, 1.05, 0.75), new Color(2.6, 1.7, 1.5), 0.25 + dry * 0.75), size * 0.14);
}

export function dress(map: MapDef, world: WorldMesh, leaves: Leaves, rng: Rng): Sign[] {
  const grime: Sign[] = [];
  const feet = wallFeet(map);
  const e = new Euler(), q = new Quaternion(), one = new Vector3();
  for (const f of feet) {
    const along = rng.range(-0.45, 0.45);
    const at = f.p.clone().add(new Vector3(f.nz * along, 0, f.nx * along));
    if (rng.chance(map.theme === 'port' ? 0.07 : 0.13)) {
      const n = rng.int(1, 3);
      for (let i = 0; i < n; i++) {
        const s = rng.range(-0.3, 0.3), o = rng.range(-0.02, 0.12);
        tuft(leaves, new Vector3(at.x + f.nz * s + f.nx * o, at.y, at.z + f.nx * s + f.nz * o), rng.range(0.1, 0.3), rng);
      }
    }
    // Okruchy tynku i kamyki, które odpadły od muru.
    if (rng.chance(0.3)) {
      const n = rng.int(2, 7);
      for (let i = 0; i < n; i++) {
        const s = rng.range(-0.5, 0.5), o = rng.next() ** 2 * 0.45, k = rng.range(0.012, 0.05);
        const c = new Color(0xd8c09a).multiplyScalar(rng.range(0.7, 1.05));
        q.setFromEuler(e.set(rng.range(-0.5, 0.5), rng.range(0, 6), rng.range(-0.5, 0.5)));
        world.add(new BoxGeometry(), new Matrix4().compose(new Vector3(at.x + f.nz * s + f.nx * o, at.y + k * 0.25, at.z + f.nx * s + f.nz * o), q, one.set(k * 1.4, k * 0.8, k)), c, 'trim', [rng.next(), rng.next(), 0.03, 0.03]);
      }
    }
    // Zaciek na murze: zaczyna się nad głową i spływa do ziemi.
    if (rng.chance(0.05)) {
      const h = rng.range(1.4, 2.6);
      grime.push({ text: String(rng.int(0, 2)), pos: new Vector3(at.x - f.nx * (0.08 - 0.012), at.y + h / 2 + rng.range(0.9, 1.5), at.z - f.nz * (0.08 - 0.012)), yaw: Math.atan2(f.nx, f.nz), width: rng.range(0.5, 0.9), height: h, style: 'leak' });
    }
  }
  // Plamy oleju: pod autami i wózkami oraz kilka przypadkowych na otwartym terenie.
  const spill = (x: number, z: number, d: number): void => {
    if (!map.isOpen(x, z)) return;
    const y = map.groundAt(x, z), r = d / 2;
    if ([[r, r], [-r, r], [r, -r], [-r, -r]].some(([a, b]) => !map.isOpen(x + a, z + b) || Math.abs(map.groundAt(x + a, z + b) - y) > 0.01)) return;
    grime.push({ text: String(rng.int(0, 2)), pos: new Vector3(x, y + 0.012, z), yaw: rng.range(0, 6), width: d, height: d, flat: true, style: 'stain' });
  };
  for (const p of map.props)
    if (p.kind === 'truck' || p.kind === 'forklift') {
      spill(p.pos.x + rng.range(-0.4, 0.4), p.pos.z + rng.range(-0.4, 0.4), rng.range(1.2, 1.7));
      if (p.kind === 'truck') {
        // Koleiny za autem.
        const back = new Vector3(Math.cos(p.yaw), 0, -Math.sin(p.yaw));
        for (const dir of [-1, 1]) {
          const c = p.pos.clone().addScaledVector(back, dir * 4.4);
          const y = map.groundAt(c.x, c.z);
          const clear = [-2.4, 0, 2.4].every((t) => [-0.95, 0.95].every((s) => {
            const x = c.x + back.x * t - back.z * s, z = c.z + back.z * t + back.x * s;
            return map.isOpen(x, z) && Math.abs(map.groundAt(x, z) - y) < 0.01;
          }));
          if (clear) grime.push({ text: String(dir), pos: c.setY(y + 0.011), yaw: p.yaw, width: 5, height: 1.8, flat: true, style: 'tracks' });
        }
      }
    }
  for (let i = 0; i < 40; i++) spill(rng.range(map.bounds.x0, map.bounds.x1), rng.range(map.bounds.z0, map.bounds.z1), rng.range(0.5, 1.5));
  return grime;
}
