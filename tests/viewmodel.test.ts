import { describe, expect, it } from 'vitest';
import type { Group, Mesh } from 'three';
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
