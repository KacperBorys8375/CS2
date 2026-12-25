import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createAnim, solvePose, type Hold } from '../src/engine/character/pose';
import { B } from '../src/engine/character/rig';
import type { UserCmd } from '../src/state/Combatant';
import { rayCombatant } from '../src/weapons/Ballistics';
import { hitboxes } from '../src/weapons/Hitboxes';
import type { GunId } from '../src/weapons/WeaponDefs';
import { arm, place, puppetMatch, run } from './helpers';
import { Net } from './net-helpers';

const RIFLE: Hold = {
  kind: 'rifle', right: new Vector3(0, -0.04, 0), left: new Vector3(0, -0.015, -0.32), under: true,
  muzzle: new Vector3(0, 0, -0.6), eject: new Vector3(0, 0, -0.1), buttY: -0.03, buttZ: 0.24, shell: false,
};
const PISTOL: Hold = { ...RIFLE, kind: 'pistol', left: new Vector3(0, -0.05, 0), under: false, buttZ: 0.02 };

const NAMES: Partial<Record<number, string>> = {
  [B.head]: 'głowa', [B.neck]: 'szyja', [B.chest]: 'klatka', [B.spine]: 'brzuch', [B.pelvis]: 'miednica',
  [B.farmL]: 'lewy łokieć', [B.farmR]: 'prawy łokieć', [B.handL]: 'lewa dłoń', [B.handR]: 'prawa dłoń',
  [B.shinL]: 'lewe kolano', [B.shinR]: 'prawe kolano', [B.footL]: 'lewa kostka', [B.footR]: 'prawa kostka', [B.toeL]: 'lewe palce', [B.toeR]: 'prawe palce',
};

const seg = new Vector3(), rel = new Vector3();
/** Odległość punktu od powierzchni kapsuły; ujemna w środku. */
function outside(p: Vector3, a: Vector3, b: Vector3, r: number): number {
  seg.subVectors(b, a);
  rel.subVectors(p, a);
  const k = Math.min(1, Math.max(0, rel.dot(seg) / Math.max(1e-9, seg.lengthSq())));
  return rel.addScaledVector(seg, -k).length() - r;
}

/** Najdalej wystający staw rysowanego modelu poza hitboxy, w trakcie ruchu `cmd` (cm). */
function worst(cmd: (t: number) => Partial<UserCmd>, from: number, to: number, z = 60, gun: GunId = 'ak47', hold = RIFLE): { name: string; cm: number } {
  const { m, script } = puppetMatch();
  run(m, 0.2);
  const c = m.team('T')[0];
  for (const o of m.combatants) if (o !== c) place(o, 20, 90);
  place(c, 88, z, 0);
  arm(m, c, gun);
  const anim = createAnim(c);
  let out = { name: '', cm: -Infinity };
  const dt = 1 / 64;
  for (let t = 0; t < to; t += dt) {
    script.set(c.id, { yaw: 0, ...cmd(t) });
    m.tick(dt);
    solvePose(anim, c, hold, c.body.pos, c.body.height, m.now, dt, m.world);
    if (t < from) continue;
    const boxes = hitboxes(c);
    for (const [bone, name] of Object.entries(NAMES)) {
      const p = anim.p[Number(bone)].clone().applyAxisAngle(new Vector3(0, 1, 0), c.yaw).add(c.body.pos);
      const cm = 100 * Math.min(...boxes.map((b) => outside(p, b.a, b.b, b.r)));
      if (cm > out.cm) out = { name: name!, cm };
    }
  }
  return out;
}

describe('hitboxy zgodne z modelem', () => {
  it.each([
    ['stoi', () => ({}), 0.8, 1, 1],
    ['patrzy w dół', () => ({ pitch: -0.7 }), 0.8, 1, 5],
    ['patrzy w górę', () => ({ pitch: 0.7 }), 0.8, 1, 3],
    ['kuca', () => ({ crouch: true }), 1, 1.2, 3],
    ['biegnie przodem', () => ({ forward: 1 }), 0.6, 1.4, 6],
    ['cofa się', () => ({ forward: -1 }), 0.6, 1.4, 6],
    ['idzie w kucki', () => ({ forward: 1, crouch: true }), 1, 1.8, 6],
  ] as [string, (t: number) => Partial<UserCmd>, number, number, number][])('%s: żaden staw nie wystaje', (_n, cmd, from, to, limit) => {
    const w = worst(cmd, from, to, cmd(0).forward === -1 ? 48 : 60);
    expect(w.cm, w.name).toBeLessThan(limit);
  });
  it('z pistoletem ręce też mają hitboxy', () => {
    const w = worst(() => ({}), 0.8, 1, 60, 'usp', PISTOL);
    expect(w.cm, w.name).toBeLessThan(3);
  });
  it('kula przelatująca przez głowę to zawsze trafienie w głowę, także gdy zasłania ją ręka', () => {
    const { m } = puppetMatch();
    run(m, 0.2);
    const c = m.team('T')[0];
    arm(m, c, 'ak47');
    for (const crouch of [0, 1]) for (const pitch of [-0.6, 0, 0.6]) for (let yaw = 0; yaw < 6.2; yaw += 0.4) {
      place(c, 50, 50, yaw);
      c.pitch = pitch;
      c.body.duck = crouch;
      c.body.height = 1.83 - 0.46 * crouch;
      const at = hitboxes(c)[0].a.clone();
      const o = at.clone().add(new Vector3(8, 0.1, 0));
      expect(rayCombatant(o, at.sub(o).normalize(), c)?.group, `yaw ${yaw.toFixed(1)} pitch ${pitch}`).toBe('head');
    }
  });
});

describe('cofanie w sieci', () => {
  it('serwer cofa także krok, pochylenie i prędkość, a po strzale oddaje je bez zmian', () => {
    const net = new Net(5);
    const a = net.join('A');
    a.say({ t: 'create', difficulty: 'easy', open: true, mode: 'classic', map: 'piaskowiec' });
    net.run(0.5);
    a.say({ t: 'start' });
    net.run(2);
    const s = net.server;
    const me = s.combatants[a.match!.human!.id];
    const foe = s.combatants.find((c) => c.team !== me.team && c.alive)!;
    const was = { stride: foe.stride, pitch: foe.pitch, vx: foe.body.vel.x };
    Object.assign(foe, { stride: 0.9, pitch: 0.5 });
    foe.body.vel.x = 4;
    const back = s as unknown as { rewind(c: unknown, view: number): { c: unknown; p: { stride: number; pitch: number; vx: number } }[] };
    const saved = back.rewind(me, s.now - 0.05).find((x) => x.c === foe)!;
    expect(saved.p).toMatchObject({ stride: 0.9, pitch: 0.5, vx: 4 });
    expect(foe.pitch).toBeCloseTo(was.pitch, 1);
    expect(foe.stride).toBeCloseTo(was.stride, 1);
    expect(foe.body.vel.x).toBeCloseTo(was.vx, 0);
  });
});
