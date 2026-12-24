import { Mesh, Scene, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Litter } from '../src/engine/Litter';
import type { LightVolume } from '../src/map/LightVolume';
import { CollisionWorld, type SurfaceMat } from '../src/physics/CollisionWorld';
import { createCombatant } from '../src/state/Combatant';
import { GUNS } from '../src/weapons/WeaponDefs';

/** Płaska podłoga na wysokości 0 i strzelec pośrodku. */
function setup() {
  const world = new CollisionWorld();
  world.addBox(new Vector3(-10, -1, -10), new Vector3(10, 0, 10), { mat: 'concrete' });
  world.finalize();
  const scene = new Scene();
  const litter = new Litter(scene, world, { patch: () => {} } as unknown as LightVolume);
  const who = createCombatant(0, 'Test', 'T', false);
  who.body.pos.set(0, 0, 0);
  litter.ejectPort = () => new Vector3(0, 1.4, 0);
  const heard: [string, SurfaceMat][] = [];
  litter.onLand = (_p, kind, mat) => heard.push([kind, mat]);
  let now = 0;
  const run = (sec: number): void => {
    for (let i = 0; i < sec * 60; i++) litter.update(1 / 60, (now += 1 / 60));
  };
  const mags = (): Mesh[] => scene.children.filter((o): o is Mesh => o instanceof Mesh && !('isInstancedMesh' in o) && o.visible);
  return { litter, who, heard, run, mags };
}

describe('łuski i magazynki', () => {
  it('łuska spada, dzwoni o podłogę i zostaje na jej poziomie', () => {
    const { litter, who, heard, run } = setup();
    litter.shot(who, 'ak47', 0);
    run(3);
    expect(heard[0]).toEqual(['brass', 'concrete']);
    const p = (litter as unknown as { casings: { rifle: { pieces: { pos: Vector3; moving: boolean }[] } } }).casings.rifle.pieces[0];
    expect(p.moving).toBe(false);
    expect(p.pos.y).toBeGreaterThan(0);
    expect(p.pos.y).toBeLessThan(0.02);
  });
  it('broń powtarzalna wyrzuca łuskę dopiero przy ruchu zamka', () => {
    const { litter, who, heard, run } = setup();
    litter.shot(who, 'awp', 0);
    run(0.5);
    expect(heard).toHaveLength(0);
    run(2);
    expect(heard.length).toBeGreaterThan(0);
  });
  it('pełne przeładowanie zostawia magazynek, a przerwane nie', () => {
    const { litter, who, run, mags } = setup();
    Object.assign(who.arms, { reloadStart: 0, reloadEnd: GUNS.ak47.reload });
    litter.reload(who, 'ak47');
    who.arms.reloadEnd = 0;
    run(1.5);
    expect(mags()).toHaveLength(0);
    Object.assign(who.arms, { reloadStart: 2, reloadEnd: 2 + GUNS.ak47.reload });
    litter.reload(who, 'ak47');
    run(4);
    expect(mags()).toHaveLength(1);
    litter.clear();
    expect(mags()).toHaveLength(0);
  });
});
