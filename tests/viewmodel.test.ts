import { describe, expect, it } from 'vitest';
import type { Group, Mesh } from 'three';
import { inspectPose, type Pose6 } from '../src/weapons/InspectMoves';
import { ALL_MODELS } from '../src/weapons/Skins';
import { isGun } from '../src/weapons/WeaponDefs';
import { createWeaponModel, fitHands, worldWeaponGeometry } from '../src/weapons/WeaponModels';
import { packHands } from '../src/weapons/models/Grips';
import { HAND_POSES } from '../src/weapons/models/HandPoses';
import { HandRig } from '../src/weapons/models/Hands';

const tris = (g: Group): number => g.children.reduce((s, o) => s + (o as Mesh).geometry.index!.count / 3, 0);

describe('modele broni i dłonie', () => {
  it('zapisane ułożenia dłoni pasują do modeli (inaczej: node tools/bake-hands.mjs)', { timeout: 60000 }, () => {
    for (const id of ALL_MODELS) {
      expect(HAND_POSES[id], id).toBeDefined();
      const fresh = packHands(fitHands(id));
      fresh.forEach((hand, i) => {
        const saved = HAND_POSES[id]![i];
        expect(saved === null, `${id} [${i}]`).toBe(hand === null);
        // Tolerancja 0,1 mm / 0,001 / 1° na różnice zaokrągleń między silnikami.
        hand?.forEach((x, k) => expect(Math.abs(x - saved![k]), `${id} [${i}][${k}]`).toBeLessThanOrEqual(10));
      });
    }
  });

  it('mieszczą się w budżecie trójkątów i wywołań rysowania', { timeout: 60000 }, () => {
    const hand = new HandRig(1, 'CT').mesh.geometry.index!.count / 3;
    for (const id of ALL_MODELS) {
      const m = createWeaponModel(id);
      const parts = [m.body, m.mag, m.slide, m.extra, m.glass].filter((g) => g.children.length);
      // Dwie dłonie, zegarek i błysk wylotowy dokładają cztery wywołania.
      expect(parts.length + 4, id).toBeLessThanOrEqual(9);
      expect(parts.reduce((s, g) => s + tris(g), 0) + hand * 2, id).toBeLessThanOrEqual(60000);
      const world = worldWeaponGeometry(id);
      expect(world.index!.count / 3, id).toBeLessThanOrEqual(2500);
      for (const a of ['position', 'normal', 'color']) expect(world.getAttribute(a), `${id} ${a}`).toBeDefined();
      if (isGun(id)) expect(m.muzzle.z, id).toBeLessThan(m.right.z);
    }
  });
});

describe('oglądanie broni', () => {
  const kinds = ['rifle', 'smg', 'shotgun', 'sniper', 'mg'] as const;
  const at = (kind: (typeof kinds)[number], t: number): Pose6 => {
    const p: Pose6 = [0, 0, 0, 0, 0, 0];
    expect(inspectPose(kind, t, p)).toBe(true);
    return p;
  };

  it('zaczyna i kończy się w zwykłym trzymaniu, bez skoków po drodze', () => {
    for (const kind of kinds) {
      for (const t of [0, 1]) for (const v of at(kind, t)) expect(Math.abs(v)).toBeLessThan(1e-6);
      let last = at(kind, 0);
      for (let t = 0.004; t <= 1; t += 0.004) {
        const p = at(kind, t);
        p.forEach((v, i) => expect(Math.abs(v - last[i])).toBeLessThan(i < 3 ? 0.09 : 0.012));
        last = p;
      }
    }
  });

  it('każdy rodzaj broni ogląda się inaczej', () => {
    for (const a of kinds) for (const b of kinds) {
      if (a >= b) continue;
      let gap = 0;
      for (let t = 0; t <= 1; t += 0.05) gap = Math.max(gap, ...at(a, t).slice(0, 3).map((v, i) => Math.abs(v - at(b, t)[i])));
      expect(gap, `${a} i ${b}`).toBeGreaterThan(0.25);
    }
  });
});
