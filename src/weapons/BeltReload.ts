/** Karabiny maszynowe w pierwszej osobie: taśma idąca przy strzale i przeładowanie z otwieraniem pokrywy donośnika. */
import { Quaternion, Vector3, type Euler } from 'three';
import { smoothstep } from '../engine/math';
import type { WeaponModel } from './WeaponModels';
import type { HandSet, Placed } from './models/Grips';
import type { Grip } from './Viewmodel';

export interface BeltView {
  model: WeaponModel;
  hands: HandSet;
  lh: Grip;
  rh: Grip;
  pos: Vector3;
  rot: Euler;
}

const bump = (t: number, a: number, b: number, c: number, d: number): number => smoothstep(a, b, t) * (1 - smoothstep(c, d, t));
/** Otwarcie pokrywy i odchylenie luźnego końca taśmy [rad]. */
const COVER = 1.12, LOOSE = 1.45;
/** Skok taśmy przy strzale [m]. */
const STEP = 0.0118;
/** Punkt taśmy, za który łapie dłoń, i odsunięcie dłoni od miejsca na pokrywie. */
const PINCH = new Vector3(-0.034, 0.068, -0.085);
const LAY = new Vector3(-0.036, -0.006, -0.05);
const v = new Vector3();
const q = new Quaternion();
const lay: { -readonly [K in keyof Placed]: Placed[K] } = { pos: new Vector3(), quat: new Quaternion(), pose: null as unknown as Placed['pose'] };

/** Obrót taśmy wokół wylotu skrzynki i przesunięcie wzdłuż niej. */
function swing(m: WeaponModel, a: number, dy = 0): void {
  if (!m.belt) return;
  const [x, y] = m.beltExit, c = Math.cos(a), s = Math.sin(a);
  m.belt.rotation.z = a;
  m.belt.position.set(x - c * x + s * y, y - s * x - c * y + dy, 0);
}

/** Ile nabojów wisi między skrzynką a donośnikiem: ostatnie znikają od strony skrzynki. */
export function setBelt(m: WeaponModel, ammo: number): void {
  if (!m.belt) return;
  const g = m.belt.geometry;
  m.belt.visible = ammo > 0;
  g.setDrawRange(0, (g.index!.count / m.beltRounds) * Math.min(ammo, m.beltRounds));
}

/** Po strzale taśma wchodzi o jeden nabój i chwilę się kołysze. */
export function feedBelt(m: WeaponModel, since: number, cycle: number): void {
  if (since > 0.6) return swing(m, 0);
  swing(m, Math.sin(since * 46) * Math.exp(-since * 9) * 0.045, -STEP * (1 - smoothstep(0, cycle, since)));
}

function cover(m: WeaponModel, a: number): void {
  const [f, y] = m.hinge;
  m.extra.rotation.x = -a;
  v.set(0, y, -f);
  m.extra.position.copy(v).sub(v.applyQuaternion(m.extra.quaternion));
}

/** Rączka napinania: po prawej ciągnie ją prawa dłoń (M249), po lewej lewa (Negev); `u` od 0 do 1. */
export function rackBelt({ model, hands, lh, rh, pos, rot }: BeltView, u: number): void {
  if (u <= 0 || u >= 1) return;
  const pull = bump(u, 0.34, 0.56, 0.62, 0.68);
  const w = bump(u, 0, 0.3, 0.72, 1);
  model.slide.position.z = pull * model.travel;
  const right = hands.bolt !== null;
  if (right) {
    rh.toward(hands.bolt!, w, model.slide);
    rh.pos.x += Math.sin(w * Math.PI) * 0.03;
  } else if (hands.handle) {
    lh.toward(hands.handle, w, model.slide);
    lh.pos.x -= Math.sin(w * Math.PI) * 0.035;
  }
  rot.z += w * (right ? 0.3 : -0.12);
  rot.y += w * (right ? 0.12 : -0.05);
  rot.x += w * 0.05 + pull * 0.03;
  pos.z += pull * 0.025 - w * 0.02;
  pos.y += w * (right ? 0.012 : 0.02);
  pos.x -= w * (right ? 0.03 : 0);
}

/**
 * Pełne przeładowanie; `t` od 0 do 1: pokrywa w górę, stara skrzynka w dół, nowa na miejsce, taśma na donośnik, pokrywa, rączka.
 * `passed` mówi, że oś czasu właśnie minęła podany punkt, a `jolt` szarpie bronią.
 */
export function reloadBelt(g: BeltView, t: number, passed: (at: number) => boolean, jolt: (k: number) => void): void {
  const { model, hands, lh, pos, rot } = g;
  // Pokrywa i taśma: broń niżej i bokiem do oka. Skrzynka: broń w górę.
  const top = bump(t, 0.01, 0.09, 0.19, 0.27) + bump(t, 0.55, 0.64, 0.78, 0.86);
  const low = bump(t, 0.17, 0.27, 0.54, 0.62);
  const sway = Math.sin(t * Math.PI * 5) * 0.012 * (top + low);
  pos.x -= top * 0.03 + low * 0.03;
  pos.y += low * 0.085 - top * 0.022;
  pos.z -= top * 0.075 + low * 0.055;
  rot.x += low * 0.13 - top * 0.05 + sway;
  rot.y -= top * 0.16 + low * 0.08 - sway;
  rot.z += top * 0.2 - low * 0.24;

  const open = smoothstep(0.075, 0.15, t);
  const shut = smoothstep(0.735, 0.79, t);
  const back = t > 0.15 && t < 0.24 ? Math.sin(((t - 0.15) / 0.09) * Math.PI * 2) * 0.05 * (1 - (t - 0.15) / 0.09) : 0;
  cover(model, COVER * (open - shut) + back);

  const out = smoothstep(0.25, 0.37, t) * (1 - smoothstep(0.42, 0.555, t));
  const first = smoothstep(0, 0.4, out), away = smoothstep(0.2, 1, out);
  model.mag.position.set(-away * 0.16, -first * 0.055 - away * 0.34, away * 0.09);
  model.mag.rotation.set(away * 0.4, 0, away * 0.45 + first * 0.06);

  // Nowa skrzynka przychodzi z odchyloną taśmą, którą dłoń kładzie potem na donośnik.
  const fresh = t > 0.4;
  if (fresh) setBelt(model, model.beltRounds);
  const laid = smoothstep(0.62, 0.7, t);
  swing(model, fresh ? LOOSE * (1 - laid) + Math.sin(t * 90) * 0.03 * (1 - laid) : smoothstep(0.24, 0.3, t) * 0.5);

  const part = model.mag;
  if (hands.slap) {
    lh.toward(hands.slap, smoothstep(0.01, 0.07, t), model.extra);
    lh.pos.y += Math.sin(smoothstep(0.01, 0.07, t) * Math.PI) * 0.03;
  }
  const grab = smoothstep(0.155, 0.235, t);
  if (hands.mag) lh.toward(hands.mag, grab, part);
  lh.pos.x -= Math.sin(grab * Math.PI) * 0.09;
  if (hands.slap && model.belt) {
    // Dłoń prowadzi koniec taśmy po łuku, a na końcu dociska pokrywę.
    const reach = smoothstep(0.565, 0.625, t);
    v.copy(PINCH).applyQuaternion(model.belt.quaternion).add(model.belt.position).sub(PINCH);
    lay.pos.copy(hands.slap.pos).add(LAY).add(v);
    lay.quat.copy(hands.slap.quat).premultiply(q.copy(model.belt.quaternion).slerp(ID, 0.45));
    lay.pose = hands.slap.pose;
    lh.toward(lay as Placed, reach);
    lh.pos.x -= Math.sin(reach * Math.PI) * 0.05;
    const press = smoothstep(0.69, 0.735, t);
    lh.toward(hands.slap, press, model.extra);
    lh.pos.y += Math.sin(press * Math.PI) * 0.04;
  }
  if (hands.left) {
    const r = smoothstep(0.805, 0.88, t);
    lh.toward(hands.left, r);
    lh.pos.x -= Math.sin(r * Math.PI) * 0.06;
  }
  rackBelt(g, (t - 0.82) / 0.18);

  if (passed(0.08)) jolt(-0.25);
  if (passed(0.255)) jolt(-0.4);
  if (passed(0.55)) jolt(0.95);
  if (passed(0.785)) jolt(-0.8);
  if (passed(0.937)) jolt(0.5);
}
const ID = new Quaternion();
