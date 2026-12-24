import { describe, expect, it } from 'vitest';
import { Euler, Group, Vector3, type BufferGeometry, type Mesh } from 'three';
import { KNIFE_DRAW } from '../src/audio/knives';
import { recipes } from '../src/audio/Synth';
import { Rng } from '../src/engine/math';
import { KnifeMoves, type Cue } from '../src/weapons/KnifeMoves';
import { KNIFE_IDS, knifeModel, rollLoadout } from '../src/weapons/Skins';
import { createWeaponModel, weaponHands } from '../src/weapons/WeaponModels';
import { clonePose } from '../src/weapons/models/Hands';

const DT = 1 / 120;
const TAN = Math.tan((25 * Math.PI) / 180);
const sounds = new Set(recipes().map(([id]) => id));
type Act = 'draw' | 'show' | 'cut' | 'back' | 'stab';

/** Odtwarza ruch noża bez gry; po każdej klatce oddaje położenie chwytu i najbliższy kamery punkt noża. */
function play(id: ReturnType<typeof knifeModel>, act: Act, each: (t: number, grip: Vector3, nearest: number, tip: Vector3) => void, cues: Cue[] = []): void {
  const model = createWeaponModel(id);
  const hands = weaponHands(id);
  const root = new Group().add(model.body, model.slide, model.extra);
  const points: [Group, Vector3][] = [];
  for (const g of [model.body, model.slide, model.extra])
    g.traverse((o) => {
      const p = ((o as Mesh).geometry as BufferGeometry | undefined)?.getAttribute('position');
      if (p) for (let i = 0; i < p.count; i += 23) points.push([g, new Vector3().fromBufferAttribute(p, i)]);
    });
  const k = new KnifeMoves();
  k.cue = (c) => cues.push(c);
  const step = (now: number, drawAt: number, swing: number, showAt: number): void =>
    k.apply(id, model, root, new Vector3(), new Euler(0, 0, 0, 'YXZ'), clonePose(hands.right.pose), now, drawAt, swing, act === 'stab', showAt);
  const start = 100;
  if (act !== 'draw') {
    step(start - DT, 0, 0, 0);
    if (act === 'back') {
      step(start - 2, 0, start - 2, 0);
      step(start - DT, 0, start - 2, 0);
    }
  }
  const len = act === 'draw' ? 1.3 : act === 'show' ? k.inspectLength(id) + 0.3 : 1;
  const v = new Vector3(), grip = new Vector3();
  for (let t = 0; t <= len; t += DT) {
    step(start + t, act === 'draw' ? start : 0, act === 'draw' || act === 'show' ? 0 : start, act === 'show' ? start : 0);
    root.updateMatrixWorld(true);
    let near = 9;
    for (const [g, p] of points) near = Math.min(near, v.copy(p).applyMatrix4(g.matrixWorld).length());
    each(t, grip.copy(model.right).applyMatrix4(root.matrixWorld), near, v.copy(model.muzzle).applyMatrix4(model.slide.children.length ? model.slide.matrixWorld : model.body.matrixWorld));
  }
}
/** Czy punkt mieści się w kadrze 16:9 (z zapasem `m`). */
const framed = (p: Vector3, m = 1.08): boolean => p.z < 0 && Math.abs(p.y / -p.z) < TAN * m && Math.abs(p.x / -p.z) < TAN * m * (16 / 9);

describe('ruchy noży', () => {
  for (const knife of KNIFE_IDS) {
    const id = knifeModel(knife);
    it(`${id}: nie wchodzi w kamerę, nie znika z kadru i kończy w spoczynku`, () => {
      for (const act of ['draw', 'show', 'cut', 'back', 'stab'] as const) {
        const prev = new Vector3(), rest = new Vector3(), tip = new Vector3();
        let hidden = 0, longest = 0, nearest = 9, jump = 0, first = true;
        play(id, act, (_, grip, near, end) => {
          nearest = Math.min(nearest, near);
          if (!first) jump = Math.max(jump, prev.distanceTo(grip));
          first = false;
          prev.copy(grip);
          tip.copy(end);
          hidden = framed(grip) || framed(end) ? 0 : hidden + DT;
          longest = Math.max(longest, hidden);
        });
        expect(nearest, `${act}: odległość od kamery`).toBeGreaterThan(0.09);
        expect(longest, `${act}: czas poza kadrem`).toBeLessThan(0.16);
        expect(jump, `${act}: skok między klatkami`).toBeLessThan(0.05);
        const last = tip.clone();
        play(id, 'cut', (t, grip, __, end) => {
          if (t === 0) rest.copy(grip);
          if (t === 0) tip.copy(end);
        });
        expect(prev.distanceTo(rest), `${act}: dłoń po ruchu`).toBeLessThan(0.002);
        expect(last.distanceTo(tip), `${act}: ostrze po ruchu`).toBeLessThan(0.004);
      }
    });
  }
  it('każdy nóż ma własne dobycie i oglądanie, a odgłosy istnieją', () => {
    const seen = new Set<string>();
    for (const knife of KNIFE_IDS) {
      const cues: Cue[] = [];
      let trace = '';
      play(knifeModel(knife), 'draw', (t, g) => (trace += Math.round(t * 120) % 12 ? '' : `${g.x.toFixed(3)},${g.y.toFixed(3)};`));
      play(knifeModel(knife), 'show', (t, _, near) => (trace += Math.round(t * 120) % 40 ? '' : `${near.toFixed(3)};`), cues);
      seen.add(trace);
      for (const c of cues) expect(sounds.has(c.id), c.id).toBe(true);
      for (const [s] of KNIFE_DRAW[knife]) expect(sounds.has(s), s).toBe(true);
    }
    expect(seen.size).toBe(KNIFE_IDS.length);
  });
  it('boty dostają zwykły nóż w niespełna połowie przypadków, a resztę po równo', () => {
    const rng = new Rng(7);
    const n = new Map<string, number>();
    for (let i = 0; i < 6000; i++) {
      const { knife } = rollLoadout(rng);
      n.set(knife, (n.get(knife) ?? 0) + 1);
    }
    expect(n.size).toBe(KNIFE_IDS.length);
    expect(n.get('standard')! / 6000).toBeGreaterThan(0.4);
    expect(n.get('standard')! / 6000).toBeLessThan(0.5);
    for (const k of KNIFE_IDS) expect(n.get(k)!, k).toBeGreaterThan(150);
  });
});
