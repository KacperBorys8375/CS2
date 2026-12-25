/**
 * Hitboxy: kapsuły ułożone jak kości modelu 3D. Liczą się z samej postawy (kucki, pochylenie, faza kroku, broń w rękach),
 * więc serwer i gracz dostają to samo, a kula trafia w rękę i nogę tam, gdzie je widać.
 */
import { Vector3 } from 'three';
import { clamp, lerp } from '../engine/math';
import type { Combatant } from '../state/Combatant';
import type { HitGroup } from '../state/Events';
import { createStep, hipTurn, runOf, stance, stepAt } from '../state/Gait';
import { GUNS, isGun, isNade, type WeaponId } from './WeaponDefs';

export interface Hitbox {
  group: HitGroup;
  a: Vector3;
  b: Vector3;
  r: number;
}

/** Jak postać trzyma broń. */
export type HoldKind = 'rifle' | 'sniper' | 'smg' | 'pistol' | 'knife' | 'nade' | 'c4';

export function holdKind(id: WeaponId): HoldKind {
  if (!isGun(id)) return isNade(id) ? 'nade' : id === 'c4' ? 'c4' : 'knife';
  const k = GUNS[id].kind;
  return k === 'shotgun' || k === 'mg' ? 'rifle' : k === 'taser' ? 'pistol' : k;
}

/** Skręt tułowia bokiem do celu. */
export const BLADE: Record<HoldKind, number> = { rifle: -0.5, sniper: -0.62, smg: -0.42, pistol: -0.12, knife: -0.35, nade: -0.4, c4: -0.05 };
/** Ustawienie stóp na wprost (1) albo bokiem (0). */
export const squareOf = (k: HoldKind): number => (k === 'pistol' || k === 'c4' ? 1 : k === 'smg' ? 0.4 : 0);

type P3 = readonly [x: number, y: number, z: number];
/** Nadgarstki i łokcie w układzie celowania: [prawy nadgarstek, lewy, prawy łokieć, lewy]. Broń długa liczy się od dołka strzeleckiego, reszta od szyi. */
const ARMS: Record<HoldKind, readonly [P3, P3, P3, P3]> = {
  rifle: [[0.034, -0.01, -0.19], [-0.037, -0.058, -0.51], [0.189, -0.155, -0.035], [-0.196, -0.155, -0.325]],
  sniper: [[0.035, -0.017, -0.21], [-0.037, -0.066, -0.55], [0.176, -0.15, -0.035], [-0.19, -0.156, -0.355]],
  smg: [[0.035, -0.03, -0.155], [-0.06, -0.03, -0.31], [0.202, -0.175, -0.01], [-0.22, -0.225, -0.24]],
  pistol: [[0.048, 0.05, -0.328], [-0.048, 0.037, -0.342], [0.19, -0.153, -0.24], [-0.19, -0.176, -0.28]],
  knife: [[0.238, -0.259, -0.22], [-0.17, -0.21, -0.33], [0.322, -0.279, 0.027], [-0.313, -0.302, -0.13]],
  nade: [[0.212, -0.18, -0.204], [-0.05, -0.19, -0.31], [0.32, -0.27, 0.016], [-0.232, -0.321, -0.175]],
  c4: [[0.034, -0.446, -0.211], [-0.062, -0.444, -0.224], [0.193, -0.315, -0.05], [-0.232, -0.315, -0.071]],
};

const cap = (group: HitGroup, r: number): Hitbox => ({ group, a: new Vector3(), b: new Vector3(), r });
const [HEAD, NECK, CHEST, RIBS, WAIST, HIPS, UARM_R, UARM_L, FARM_R, FARM_L, THIGH_L, THIGH_R, SHIN_L, SHIN_R, FOOT_L, FOOT_R] = [
  cap('head', 0.135), cap('chest', 0.075), cap('chest', 0.115), cap('chest', 0.145), cap('stomach', 0.14), cap('stomach', 0.135),
  cap('chest', 0.065), cap('chest', 0.065), cap('chest', 0.055), cap('chest', 0.055),
  cap('legs', 0.09), cap('legs', 0.09), cap('legs', 0.068), cap('legs', 0.068), cap('legs', 0.055), cap('legs', 0.055),
];
const boxes: readonly Hitbox[] = [HEAD, NECK, CHEST, RIBS, WAIST, HIPS, UARM_R, UARM_L, FARM_R, FARM_L, THIGH_L, THIGH_R, SHIN_L, SHIN_R, FOOT_L, FOOT_R];
const LEGS = [[THIGH_L, SHIN_L, FOOT_L], [THIGH_R, SHIN_R, FOOT_R]] as const;

const THIGH = 0.434;
const SHIN = 0.422;

/** Położenie głowy: lekko przed osią ciała, zgodnie z modelem 3D. */
export function headPos(c: Combatant, out: Vector3): Vector3 {
  const f = 0.06 + 0.1 * c.body.duck;
  return out.set(
    c.body.pos.x - Math.sin(c.yaw) * f,
    c.body.pos.y + c.body.height - 0.16,
    c.body.pos.z - Math.cos(c.yaw) * f,
  );
}

const step = createStep();
const st = [0, 0, 0, 0];
const neck = new Vector3(), chest = new Vector3(), spine = new Vector3(), pelvis = new Vector3(), ref = new Vector3();
const hip = new Vector3(), ankle = new Vector3(), ball = new Vector3(), dir = new Vector3(), pole = new Vector3();

/** Punkt (x, y, z) obrócony wokół pionu o `yaw`, potem pochylony o `pitch`, dodany do `o`. */
function put(out: Vector3, o: Vector3, x: number, y: number, z: number, pitch: number, yaw = 0): Vector3 {
  const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
  const z1 = -x * sy + z * cy;
  return out.set(o.x + x * cy + z * sy, o.y + y * cp - z1 * sp, o.z + y * sp + z1 * cp);
}

/** Zwraca współdzieloną tablicę — nie przechowywać referencji. */
export function hitboxes(c: Combatant): readonly Hitbox[] {
  const { pos, vel, height: h, duck, onGround } = c.body;
  const sin = Math.sin(c.yaw), cos = Math.cos(c.yaw);
  const lx = vel.x * cos - vel.z * sin, lz = vel.x * sin + vel.z * cos;
  const speed = Math.hypot(lx, lz);
  const kind = holdKind(c.arms.active);
  const busy = c.planting > 0 || c.defusing > 0;
  const square = squareOf(kind);
  const pitch = c.pitch;

  // Biodra ku kierunkowi ruchu, a na postoju lekko bokiem do celu.
  const theta = Math.atan2(-lx, -lz);
  const w = clamp((speed - 0.3) / 0.9, 0, 1);
  const turn = lerp(lerp(-0.42, -0.12, square) * (1 - 0.5 * duck), hipTurn(theta, Math.abs(theta) > 1.65, duck), w);
  const ahead = speed > 0.1 ? -lz / speed : 0;
  const run = onGround ? runOf(speed) : 0;

  // Tułów zawieszony na głowie, tak samo jak w modelu.
  const lean = 0.11 + 0.25 * duck + run * ahead * (ahead > 0 ? 0.11 : 0.05) + (busy ? 0.16 : 0) + (onGround ? 0 : 0.06);
  const tc = -lean * 1.15 + pitch * (pitch > 0 ? 0.27 : 0.2);
  const th = clamp(pitch * (pitch > 0 ? 0.8 : 0.74) + (busy ? -0.45 : 0), -0.95, 0.95);
  const tp = -lean * 0.45 + pitch * 0.06;
  const tn = lerp(tc, th, 0.55), ts = (tc + tp) / 2;
  const blade = busy ? -0.08 : BLADE[kind] + turn * 0.12;
  HEAD.a.set(0, h - 0.16, -(0.06 + 0.1 * duck));
  HEAD.b.copy(HEAD.a).y += 0.04;
  ref.copy(HEAD.a).y += 0.017;
  put(neck, ref, 0, -0.107, 0.044, th);
  put(neck, neck, 0, -0.093, 0.023, tn);
  put(chest, neck, 0, -0.275, 0.01, tc);
  put(spine, chest, 0, -0.16, -0.005, ts);
  put(pelvis, spine, 0, -0.12, -0.005, tp);
  NECK.a.copy(neck);
  put(NECK.b, neck, 0, 0.06, 0, tn);
  put(CHEST.a, chest, -0.12, 0.17, 0, tc, blade);
  put(CHEST.b, chest, 0.12, 0.17, 0, tc, blade);
  put(RIBS.a, chest, -0.06, 0.03, 0, tc, blade);
  put(RIBS.b, chest, 0.06, 0.03, 0, tc, blade);
  put(WAIST.a, spine, -0.05, 0, 0, ts, (blade + turn) / 2);
  put(WAIST.b, spine, 0.05, 0, 0, ts, (blade + turn) / 2);
  put(HIPS.a, pelvis, -0.07, 0, 0, tp, turn);
  put(HIPS.b, pelvis, 0.07, 0, 0, tp, turn);

  // Ręce: dłonie na broni, która idzie za celownikiem.
  const arms = ARMS[busy ? 'c4' : kind];
  if (!busy && (kind === 'rifle' || kind === 'sniper' || kind === 'smg')) put(ref, chest, 0.088, 0.255, -0.091, tc, blade);
  else ref.copy(neck);
  const aim = busy ? 0 : pitch;
  for (let i = 0; i < 2; i++) {
    const up = i ? UARM_L : UARM_R, fore = i ? FARM_L : FARM_R;
    const [wx, wy, wz] = arms[i], [ex, ey, ez] = arms[i + 2];
    put(up.a, chest, i ? -0.188 : 0.188, 0.235, -0.005, tc, blade);
    put(up.b, ref, ex, ey, ez, aim);
    fore.a.copy(up.b);
    put(fore.b, ref, wx, wy, wz, aim);
    // Dłoń jest przedłużeniem przedramienia.
    fore.b.addScaledVector(dir.subVectors(fore.b, fore.a).normalize(), 0.07);
  }

  const mx = speed > 0.1 ? lx / speed : 0, mz = speed > 0.1 ? lz / speed : -1;
  const hs = Math.sin(turn), hc = Math.cos(turn);
  const fwd = -(mx * hs + mz * hc);
  for (let i = 0; i < 2; i++) {
    const s = i ? 1 : -1;
    let x: number, z: number, yaw: number, lift = 0, heel: number;
    if (!onGround) {
      const tuck = clamp(0.55 + vel.y / 9, 0.12, 1) * (1 - duck * 0.5);
      const bx = s * 0.11, bz = i ? 0.12 : -0.2;
      x = bx * hc + bz * hs;
      z = -bx * hs + bz * hc;
      yaw = turn - s * 0.1;
      lift = (i ? 0.16 : 0.3) * tuck;
      heel = i ? 0.85 : 0.35;
    } else {
      stance(i, duck, square, st);
      [x, z, yaw, heel] = st;
      z += Math.max(0, -pitch) * 0.09;
      if (w > 0) {
        stepAt((c.stride + (i ? 0.5 : 0)) % 1, speed, fwd, duck, step);
        const bx = s * lerp(0.105, 0.07, run) * (1 + duck * 0.25), bz = -0.09;
        x = lerp(x, bx * hc + bz * hs + mx * step.along, w);
        z = lerp(z, -bx * hs + bz * hc + mz * step.along, w);
        yaw = lerp(yaw, turn - s * 0.08, w);
        heel = lerp(heel, step.heel, w);
        lift = step.lift * w;
      }
    }
    const [thigh, shin, foot] = LEGS[i];
    put(hip, pelvis, s * 0.095, -0.03, -0.003, tp, turn);
    ball.set(x, 0.03 + lift, z);
    // Kostka nad przegubem palców: pięta w górze przenosi ją do przodu.
    const back = -0.068 * Math.sin(heel) + 0.133 * Math.cos(heel);
    ankle.set(x + back * Math.sin(yaw), ball.y + 0.068 * Math.cos(heel) + 0.133 * Math.sin(heel), z + back * Math.cos(yaw));
    const py = lerp(turn, yaw, 0.55) - s * (0.1 + 0.2 * duck * (i ? 0.4 : 1));
    pole.set(-Math.sin(py), 0.12, -Math.cos(py));
    knee(hip, ankle, thigh.b);
    thigh.a.copy(hip);
    shin.a.copy(thigh.b);
    shin.b.copy(ankle);
    foot.a.copy(ankle).y -= 0.03;
    foot.b.set(x - 0.04 * Math.sin(yaw), ball.y + 0.02, z - 0.04 * Math.cos(yaw));
  }

  for (const b of boxes) {
    world(b.a, pos, sin, cos);
    world(b.b, pos, sin, cos);
  }
  return boxes;
}

/** Kolano: zgięcie nogi w stronę `pole`. */
function knee(a: Vector3, e: Vector3, out: Vector3): void {
  dir.subVectors(e, a);
  const full = dir.length() || 1;
  const len = Math.min(full, (THIGH + SHIN) * 0.999);
  dir.divideScalar(full);
  const along = (THIGH * THIGH - SHIN * SHIN + len * len) / (2 * len);
  const off = Math.sqrt(Math.max(0, THIGH * THIGH - along * along));
  pole.addScaledVector(dir, -pole.dot(dir)).normalize();
  out.copy(a).addScaledVector(dir, along).addScaledVector(pole, off);
}

function world(v: Vector3, pos: Vector3, sin: number, cos: number): void {
  v.set(pos.x + v.x * cos + v.z * sin, pos.y + v.y, pos.z - v.x * sin + v.z * cos);
}
