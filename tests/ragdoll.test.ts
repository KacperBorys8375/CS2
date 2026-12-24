/** Ciało po śmierci ma leżeć, a nie siedzieć ani klęczeć — niezależnie od pozy i kierunku trafienia. */
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createAnim, solvePose, type Hold } from '../src/engine/character/pose';
import { Ragdoll } from '../src/engine/character/ragdoll';
import { B } from '../src/engine/character/rig';
import { CROUCH_HEIGHT, STAND_HEIGHT } from '../src/physics/PlayerMovement';
import { place, puppetMatch, run } from './helpers';

const HOLD: Hold = {
  kind: 'rifle', right: new Vector3(0, -0.05, 0.02), left: new Vector3(0, 0, -0.3), under: false, muzzle: new Vector3(0, 0, -0.6), eject: new Vector3(0, 0, -0.1),
  buttY: -0.02, buttZ: 0.25, shell: false,
};

function upright(crouch: boolean, runs: number): number {
  const { m } = puppetMatch();
  const c = m.combatants[0];
  place(c, 49, 66, 0, 3);
  run(m, 2);
  const height = crouch ? CROUCH_HEIGHT : STAND_HEIGHT;
  let bad = 0;
  for (let n = 0; n < runs; n++) {
    c.yaw = (n / runs) * Math.PI * 2;
    const anim = createAnim(c);
    for (let t = 0; t < 0.6; t += 1 / 60) solvePose(anim, c, HOLD, c.body.pos, height, t, 1 / 60, m.world);
    const doll = new Ragdoll(m.world);
    const a = n * 2.399;
    doll.start(anim, c.body.pos, c.yaw, new Vector3(), new Vector3(Math.sin(a), 0, Math.cos(a)));
    for (let t = 0; t < 4 && !doll.settled; t += 1 / 60) doll.update(1 / 60);
    const neck = doll.p[B.neck].y - c.body.pos.y, pelvis = doll.p[B.pelvis].y - c.body.pos.y;
    if (neck > 0.42 || pelvis > 0.42) bad++;
  }
  return bad;
}

describe('upadek ciała', () => {
  it('stojący kończy na ziemi', () => expect(upright(false, 300)).toBe(0));
  it('kucający kończy na ziemi', () => expect(upright(true, 300)).toBe(0));
});
