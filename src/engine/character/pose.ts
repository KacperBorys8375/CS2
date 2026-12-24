/**
 * Poza żywego zawodnika liczona w całości ze stanu gry: krok ze stopami przyklejonymi do ziemi, tułów zawieszony
 * na położeniu głowy z hitboxa i broń w dłoniach przez IK. Układ lokalny: przód = −Z, początek = stopy, yaw = 0.
 */
import { Matrix4, Quaternion, Vector3 } from 'three';
import { SOLID_PLAYER, createTrace, type CollisionWorld } from '../../physics/CollisionWorld';
import type { Combatant } from '../../state/Combatant';
import { DEG, clamp, damp, lerp, smoothstep, wrapAngle } from '../math';
import { GRIP_WRIST } from './body';
import { B, BIND, BONES, ELBOW, FARM, ORIGIN, SHIN, THIGH, UARM, WRIST, handBind, sideBones, vec, type Side } from './rig';

export type HoldKind = 'rifle' | 'sniper' | 'smg' | 'pistol' | 'knife' | 'nade' | 'c4';

/** Punkty chwytu broni w jej układzie. */
export interface Hold {
  kind: HoldKind;
  right: Vector3;
  left: Vector3 | null;
  under: boolean;
  muzzle: Vector3;
  eject: Vector3;
  /** Koniec kolby: wysokość i odległość za chwytem. */
  buttY: number;
  buttZ: number;
  shell: boolean;
  /** Nóż trzymany chwytem odwrotnym (karambit, szpon). */
  claw?: boolean;
  /** Dwa pistolety, po jednym w dłoni. */
  dual?: boolean;
}

interface Foot {
  /** Przegub palców w świecie (x, z), wysokość nad ziemią, obrót i uniesienie pięty. */
  x: number;
  z: number;
  lift: number;
  yaw: number;
  heel: number;
  ground: number;
  /** Krok w miejscu: postęp 0..1 lub −1, gdy stopa stoi. */
  step: number;
  fx: number;
  fz: number;
  fyaw: number;
  toe: number;
}

export interface Anim {
  phase: number;
  move: number;
  hip: number;
  bodyYaw: number;
  back: boolean;
  settle: boolean;
  air: number;
  land: number;
  vy: number;
  lean: number;
  side: number;
  blade: number;
  shots: number;
  shotAt: number;
  hitAt: number;
  hitSide: number;
  feet: [Foot, Foot];
  px: number;
  pz: number;
  fresh: boolean;
  /** Wygładzone ręce bez wspólnej broni (nóż, granat, bomba). */
  rh: Vector3;
  lh: Vector3;
  /** Położenie i obrót kości w układzie lokalnym (obrót względem pozy bazowej). */
  p: Vector3[];
  q: Quaternion[];
  /** Broń w układzie lokalnym. */
  wp: Vector3;
  wq: Quaternion;
  /** Druga sztuka z pary, w lewej dłoni. */
  wp2: Vector3;
  wq2: Quaternion;
  weaponShown: boolean;
  slung: boolean;
  /** Chwilowe obniżenie miednicy, gdy noga nie sięga. */
  drop: number;
}

const foot = (): Foot => ({ x: 0, z: 0, lift: 0, yaw: 0, heel: 0, ground: 0, step: -1, fx: 0, fz: 0, fyaw: 0, toe: 0 });

export function createAnim(c: Combatant): Anim {
  return {
    phase: Math.random(), move: 0, hip: 0, bodyYaw: c.yaw, back: false, settle: false, air: 0, land: 0, vy: 0, lean: 0, side: 0, blade: -0.4,
    shots: c.arms.shots, shotAt: -10, hitAt: -10, hitSide: 1, feet: [foot(), foot()], px: 0, pz: 0, fresh: true, rh: new Vector3(), lh: new Vector3(),
    p: Array.from({ length: BONES }, () => new Vector3()), q: Array.from({ length: BONES }, () => new Quaternion()),
    wp: new Vector3(), wq: new Quaternion(), wp2: new Vector3(), wq2: new Quaternion(), weaponShown: true, slung: false, drop: 0,
  };
}

// --- stałe geometrii -----------------------------------------------------------------------

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const off = (a: number, b: number): Vector3 => ORIGIN[a].clone().sub(ORIGIN[b]);
const PELVIS_SPINE = off(B.spine, B.pelvis);
const SPINE_CHEST = off(B.chest, B.spine);
const CHEST_NECK = off(B.neck, B.chest);
const NECK_HEAD = off(B.head, B.neck);
const HEAD_CENTER = vec(BIND.headCenter).sub(vec(BIND.head));
const ANKLE_BALL = vec(BIND.ankle).sub(vec(BIND.ball));

/** Ramka kończyny: oś Y wzdłuż kości, oś X = oś zgięcia. */
function frame(dir: Vector3, hinge: Vector3, out: Quaternion): Quaternion {
  fy.copy(dir).normalize();
  fx.copy(hinge).addScaledVector(fy, -hinge.dot(fy)).normalize();
  fz.crossVectors(fx, fy);
  return out.setFromRotationMatrix(fm.makeBasis(fx, fy, fz));
}
const fx = new Vector3(), fy = new Vector3(), fz = new Vector3();
const fm = new Matrix4();

interface LimbBind {
  upper: Quaternion;
  lower: Quaternion;
}
const limbBind = (a: Vector3, m: Vector3, e: Vector3): LimbBind => {
  const u = m.clone().sub(a), l = e.clone().sub(m);
  const n = new Vector3().crossVectors(u, l);
  return { upper: frame(u, n, new Quaternion()).clone().invert(), lower: frame(l, n, new Quaternion()).clone().invert() };
};
const side2 = <T>(f: (s: Side) => T): Record<Side, T> => ({ [-1]: f(-1), 1: f(1) }) as Record<Side, T>;
const ARM_BIND = side2((s) => limbBind(vec(BIND.shoulder, s), vec(ELBOW, s), vec(WRIST, s)));
const LEG_BIND = side2((s) => limbBind(vec(BIND.hip, s), vec(BIND.knee, s), vec(BIND.ankle, s)));
const HAND_INV = side2((s) => handBind(s).invert());
const FARM_AXIS = side2((s) => vec(WRIST, s).sub(vec(ELBOW, s)).normalize());
const CLAV_DIR = side2((s) => vec(BIND.shoulder, s).sub(vec(BIND.clav, s)));
const SHOULDER = side2((s) => vec(BIND.shoulder, s).sub(ORIGIN[B.chest]));
const CLAV = side2((s) => vec(BIND.clav, s).sub(ORIGIN[B.chest]));
const HIP = side2((s) => vec(BIND.hip, s).sub(ORIGIN[B.pelvis]));
const WRIST_GRIP = vec(GRIP_WRIST.grip);
const WRIST_CUP = vec(GRIP_WRIST.cup, -1);
/** Dołek strzelecki: punkt na przodzie prawego barku, do którego dociśnięta jest kolba. */
const POCKET = new Vector3(0.088, 1.515, -0.066).sub(ORIGIN[B.chest]);

const euler = (x: number, y: number, z: number): Quaternion =>
  new Quaternion().setFromAxisAngle(X, x).multiply(new Quaternion().setFromAxisAngle(Y, y)).multiply(new Quaternion().setFromAxisAngle(Z, z));
/** Obroty dłoni względem broni. */
const GRIP_R = euler(-0.3, 0.12, -0.1);
const GRIP_L_CUP = euler(-0.3, -0.35, 0.1);
/** Lustrzane odbicie chwytu prawej dłoni — lewy pistolet z pary. */
const GRIP_L_PAIR = new Quaternion(GRIP_R.x, -GRIP_R.y, -GRIP_R.z, GRIP_R.w);
/** Dłoń pod łożem: oś chwytu do przodu, wnętrze do góry, nadgarstek z tyłu po lewej. */
const GRIP_L_UNDER = new Quaternion().setFromAxisAngle(Y, 0.72)
  .multiply(new Quaternion().setFromAxisAngle(Z, 0.5))
  .multiply(new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(new Vector3(0, 1, 0), new Vector3(0, 0, -1), new Vector3(-1, 0, 0))));
const GRIP_L_MAG = euler(-0.1, -0.5, 0.3);

// --- zmienne robocze ------------------------------------------------------------------------

const tr = createTrace();
const v0 = new Vector3(), v1 = new Vector3(), v2 = new Vector3(), v3 = new Vector3(), v4 = new Vector3();
const neckAt = new Vector3(), headAt = new Vector3(), pivot = new Vector3(), wrist = new Vector3();
const q0 = new Quaternion(), q1 = new Quaternion(), q2 = new Quaternion(), aim = new Quaternion(), hq = new Quaternion();
const mid = new Vector3(), end = new Vector3(), hinge = new Vector3(), pole = new Vector3();
const ikd = new Vector3(), ikp = new Vector3();

/** Dwukostkowa IK; zostawia staw w `mid`, koniec w `end` i oś zgięcia w `hinge`. */
function ik(a: Vector3, target: Vector3, la: number, lb: number): void {
  ikd.copy(target).sub(a);
  let len = ikd.length();
  const max = (la + lb) * 0.999;
  const min = Math.abs(la - lb) + 0.05;
  if (len > max || len < min) {
    const want = clamp(len, min, max);
    ikd.multiplyScalar(want / (len || 1));
    len = want;
  }
  end.copy(a).add(ikd);
  ikd.divideScalar(len);
  const proj = (la * la - lb * lb + len * len) / (2 * len);
  const h = Math.sqrt(Math.max(0, la * la - proj * proj));
  ikp.copy(pole).addScaledVector(ikd, -pole.dot(ikd)).normalize();
  mid.copy(a).addScaledVector(ikd, proj).addScaledVector(ikp, h);
  hinge.crossVectors(ikp, ikd);
}

function setLimb(a: Anim, bones: [number, number, number], start: Vector3, bind: LimbBind): void {
  const [up, half, lo] = bones;
  a.p[up].copy(start);
  frame(v4.copy(mid).sub(start), hinge, a.q[up]).multiply(bind.upper);
  a.p[lo].copy(mid);
  a.p[half].copy(mid);
  frame(v4.copy(end).sub(mid), hinge, a.q[lo]).multiply(bind.lower);
  a.q[half].copy(a.q[up]).slerp(a.q[lo], 0.5);
}
const ARM_BONES = side2((s): [number, number, number] => [sideBones(s).uarm, sideBones(s).elbow, sideBones(s).farm]);
const LEG_BONES = side2((s): [number, number, number] => [sideBones(s).thigh, sideBones(s).knee, sideBones(s).shin]);

const ease = (t: number): number => smoothstep(0, 1, t);
const frac = (x: number): number => x - Math.floor(x);

// --- nogi -----------------------------------------------------------------------------------

/** Pozycje spoczynkowe stóp [x, z przegubu palców, obrót, pięta]: bokiem do celu, na wprost i w przyklęku. */
const STANCE = side2((s) => (s < 0
  ? { bladed: [-0.12, -0.235, 0.1, 0], square: [-0.145, -0.18, 0.18, 0], kneel: [-0.14, -0.4, 0.08, 0] }
  : { bladed: [0.15, 0.09, -0.62, 0.05], square: [0.15, -0.02, -0.38, 0.05], kneel: [0.125, 0.15, -0.1, 1.12] }));
function stance(s: Side, duck: number, square: number, out: number[]): void {
  const t = STANCE[s];
  for (let i = 0; i < 4; i++) out[i] = lerp(lerp(t.bladed[i], t.square[i], square), t.kneel[i], duck);
}
const st4 = [0, 0, 0, 0];

function legs(a: Anim, c: Combatant, pos: Vector3, speed: number, lx: number, lz: number, duck: number, square: number, dt: number, world: CollisionWorld): void {
  const sin = Math.sin(c.yaw), cos = Math.cos(c.yaw);
  const ground = c.body.onGround;
  const moving = speed > 0.3;
  const run = smoothstep(1.4, 5, speed);
  // W biegu stopa ląduje bliżej ciała, a wybija się daleko za nim.
  const lead = lerp(0.47, 0.39, run);
  const mx = moving ? lx / speed : 0, mz = moving ? lz / speed : -1;
  const hs = Math.sin(a.hip), hc = Math.cos(a.hip);
  // Udział ruchu zgodnego z przodem miednicy: przy biegu tyłem stopa ląduje na palcach.
  const fwd = -(mx * hs + mz * hc);
  // Bokiem i tyłem kroki są krótsze i szybsze.
  const freq = (1.3 + 0.09 * speed) * lerp(1.14, 1, clamp(fwd, 0, 1));
  const duty = clamp(0.6 - 0.061 * speed, 0.26, 0.58) * lerp(0.92, 1, clamp(fwd, 0, 1));
  const travel = (speed / freq) * duty;
  if (moving && ground) a.phase = frac(a.phase + freq * dt);
  const bodySin = Math.sin(a.bodyYaw), bodyCos = Math.cos(a.bodyYaw);
  const maxMove = (speed + 11) * dt;
  for (let i = 0; i < 2; i++) {
    const s: Side = i ? 1 : -1;
    const f = a.feet[i];
    let tx: number, tz: number, tyaw: number, lift = 0, heel = 0, toe = 0;
    if (!ground) {
      // Lot: kolana podciągnięte przy wybiciu, nogi sięgają ziemi przy opadaniu.
      const tuck = clamp(0.55 + a.vy / 9, 0.12, 1) * (1 - duck * 0.5);
      const bx = s * 0.11, bz = s < 0 ? -0.2 : 0.12;
      tx = bx * hc + bz * hs;
      tz = -bx * hs + bz * hc;
      tyaw = a.hip - s * 0.1;
      lift = (s < 0 ? 0.3 : 0.16) * tuck;
      heel = s < 0 ? 0.35 : 0.85;
      toe = heel * 0.5;
      const wx = pos.x + tx * cos + tz * sin, wz = pos.z - tx * sin + tz * cos;
      const k = 1 - Math.exp(-16 * dt);
      // W powietrzu stopa jedzie z ciałem.
      f.x += pos.x - a.px + (wx - f.x - pos.x + a.px) * k;
      f.z += pos.z - a.pz + (wz - f.z - pos.z + a.pz) * k;
      f.step = -1;
      a.settle = true;
    } else if (moving) {
      const p = frac(a.phase + (s > 0 ? 0.5 : 0));
      let along: number;
      if (p < duty) {
        const u = p / duty;
        along = travel * (lead - u);
        const roll = smoothstep(0.45, 1, u);
        heel = roll * lerp(0.5, 0.85, run) - (1 - smoothstep(0, 0.16, u)) * 0.16 * Math.max(0, fwd);
      } else {
        const u = (p - duty) / (1 - duty);
        const b = (lead - 1) * travel, e = lead * travel, m = -travel * 0.75;
        const u2 = u * u, u3 = u2 * u;
        along = (2 * u3 - 3 * u2 + 1) * b + (u3 - 2 * u2 + u) * m + (3 * u2 - 2 * u3) * e + (u3 - u2) * m;
        lift = Math.sin(Math.PI * u ** 0.8) * (0.07 + 0.2 * run) * (1 - 0.45 * duck) * lerp(0.6, 1, Math.max(0, fwd));
        heel = lerp(lerp(0.5, 0.85, run), -0.16 * Math.max(0, fwd), smoothstep(0.1, 0.95, u)) + Math.sin(Math.PI * Math.min(1, u * 1.6)) * 0.5 * run * Math.max(0, fwd);
        toe = Math.max(0, heel) * Math.sin(Math.PI * u) * 0.7;
      }
      heel *= lerp(0.55, 1, Math.max(0, fwd));
      const bx = s * lerp(0.105, 0.07, run) * (1 + duck * 0.25), bz = -0.09;
      tx = bx * hc + bz * hs + mx * along;
      tz = -bx * hs + bz * hc + mz * along;
      tyaw = a.hip - s * 0.08;
      const wx = pos.x + tx * cos + tz * sin, wz = pos.z - tx * sin + tz * cos;
      const dx = wx - f.x, dz = wz - f.z;
      const d = Math.hypot(dx, dz);
      const k = d > maxMove ? maxMove / d : 1;
      f.x += dx * k;
      f.z += dz * k;
      f.step = -1;
      a.settle = true;
    } else {
      // Postój: stopy stoją w świecie, a zbyt odległa robi krok do pozycji.
      stance(s, duck, square, st4);
      // Patrząc w dół tułów cofa biodra, więc i stopy stają trochę dalej.
      st4[1] += Math.max(0, -c.pitch) * 0.09;
      const wx = pos.x + st4[0] * bodyCos + st4[1] * bodySin, wz = pos.z - st4[0] * bodySin + st4[1] * bodyCos;
      const wyaw = a.bodyYaw + st4[2];
      const other = a.feet[1 - i];
      if (f.step < 0) {
        const d = Math.hypot(wx - f.x, wz - f.z);
        const turn = Math.abs(wrapAngle(wyaw - f.yaw));
        const loose = a.settle ? 0.035 : 0.1;
        if ((d > loose || turn > (a.settle ? 0.25 : 0.45)) && (other.step < 0 || other.step > 0.45)) {
          f.step = 0;
          f.fx = f.x;
          f.fz = f.z;
          f.fyaw = f.yaw;
        }
      }
      tyaw = wyaw - c.yaw;
      if (f.step >= 0) {
        f.step = Math.min(1, f.step + dt / 0.2);
        const k = ease(f.step);
        f.x = lerp(f.fx, wx, k);
        f.z = lerp(f.fz, wz, k);
        lift = Math.sin(Math.PI * f.step) * clamp(Math.hypot(wx - f.fx, wz - f.fz) * 0.35, 0.025, 0.09);
        heel = lerp(st4[3], 0.35, Math.sin(Math.PI * f.step));
        f.yaw = f.fyaw + wrapAngle(wyaw - f.fyaw) * k;
        if (f.step >= 1) f.step = -1;
      } else {
        heel = st4[3];
        tyaw = f.yaw - c.yaw;
      }
    }
    if (ground && !moving) {
      f.lift = damp(f.lift, lift, 40, dt);
      f.heel = damp(f.heel, heel, 22, dt);
    } else {
      f.yaw = c.yaw + wrapAngle(damp(wrapAngle(f.yaw - c.yaw), wrapAngle(tyaw), 18, dt));
      f.lift = damp(f.lift, lift, ground ? 45 : 16, dt);
      f.heel = damp(f.heel, heel, ground ? 40 : 14, dt);
    }
    f.toe = damp(f.toe, toe, 40, dt);
    // Wysokość podłoża pod stopą: rampy i krawędzie skrzyń.
    let g = 0;
    if (ground) {
      world.raycast(v0.set(f.x, pos.y + 0.5, f.z), v1.set(f.x, pos.y - 0.42, f.z), SOLID_PLAYER, tr);
      if (!tr.startSolid && tr.fraction < 1) g = clamp(tr.end.y - pos.y, -0.4, 0.45);
    }
    f.ground = damp(f.ground, g, 20, dt);
  }
  if (ground && !moving && a.feet[0].step < 0 && a.feet[1].step < 0) a.settle = false;
}

const heels = [0, 0];

/**
 * Pięta, przy której noga sięga do przegubu palców: za krótka noga odrywa ją wcześniej, zamiast ślizgać stopę.
 * Zostawia kostkę w `v1`, biodro w `v0`, obrót stopy w `q1` (i sam yaw w `q0`); zwraca brakującą długość.
 */
function reachFoot(a: Anim, c: Combatant, pos: Vector3, i: number): number {
  const s: Side = i ? 1 : -1;
  const f = a.feet[i];
  const sin = Math.sin(c.yaw), cos = Math.cos(c.yaw);
  const dx = f.x - pos.x, dz = f.z - pos.z;
  const ball = a.p[sideBones(s).toe].set(dx * cos - dz * sin, BIND.ball[1] + f.lift + f.ground, dx * sin + dz * cos);
  v0.copy(HIP[s]).applyQuaternion(a.q[B.pelvis]).add(a.p[B.pelvis]);
  q0.setFromAxisAngle(Y, wrapAngle(f.yaw - c.yaw));
  let heel = f.heel;
  let over = 0;
  for (let k = 0; k < 6; k++) {
    q1.setFromAxisAngle(X, -heel).premultiply(q0);
    v1.copy(ANKLE_BALL);
    v1.x *= s;
    v1.applyQuaternion(q1).add(ball);
    over = v1.distanceTo(v0) - (THIGH + SHIN) * 0.994;
    if (over <= 0 || heel > 1.15) break;
    heel = Math.min(1.2, Math.max(0, heel) + over * 5 + 0.03);
  }
  heels[i] = heel;
  return Math.max(0, over);
}

function solveLegs(a: Anim, c: Combatant, pos: Vector3, duck: number): void {
  // Resztę braku bierze na siebie miednica.
  const drop = Math.max(reachFoot(a, c, pos, 0), reachFoot(a, c, pos, 1));
  a.drop = Math.max(a.drop * 0.8, Math.min(0.045, drop * 1.2));
  a.p[B.pelvis].y -= a.drop;
  a.p[B.spine].y -= a.drop * 0.5;
  for (let i = 0; i < 2; i++) {
    const s: Side = i ? 1 : -1;
    const f = a.feet[i];
    const b = sideBones(s);
    const yaw = wrapAngle(f.yaw - c.yaw);
    reachFoot(a, c, pos, i);
    const hip = v0, heel = heels[i];
    const py = lerp(a.hip, yaw, 0.55) + -s * (0.1 + 0.2 * duck * (s < 0 ? 1 : 0.4));
    pole.set(-Math.sin(py), 0.12, -Math.cos(py));
    ik(hip, v1, THIGH, SHIN);
    setLimb(a, LEG_BONES[s], hip, LEG_BIND[s]);
    a.p[b.foot].copy(end);
    a.q[b.foot].copy(q1);
    // Czubek zostaje płasko na ziemi, gdy pięta się unosi.
    a.q[b.toe].setFromAxisAngle(X, -Math.max(f.toe, Math.min(0, heel))).premultiply(q0);
    v2.copy(ANKLE_BALL).multiplyScalar(-1);
    v2.x *= s;
    a.p[b.toe].copy(v2.applyQuaternion(q1).add(end));
  }
}

// --- ręce ------------------------------------------------------------------------------------

/** Ustawia rękę tak, by nadgarstek trafił w `wrist`, a dłoń miała obrót `rot` (null = przedłużenie przedramienia). */
function arm(a: Anim, s: Side, rot: Quaternion | null, shrugX: number, shrugY: number, shrugZ: number): void {
  const b = sideBones(s);
  const chest = a.q[B.chest];
  const sh = v0.copy(SHOULDER[s]).applyQuaternion(chest).add(a.p[B.chest]);
  sh.x += shrugX;
  sh.y += shrugY;
  sh.z += shrugZ;
  // Daleki cel wyciąga bark do przodu zamiast urywać dłoń.
  const reach = wrist.distanceTo(sh) - (UARM + FARM) * 0.97;
  if (reach > 0) sh.addScaledVector(v1.copy(wrist).sub(sh).normalize(), Math.min(0.06, reach));
  const cl = a.p[b.clav].copy(CLAV[s]).applyQuaternion(chest).add(a.p[B.chest]);
  v1.copy(CLAV_DIR[s]).applyQuaternion(chest).normalize();
  v2.copy(sh).sub(cl).normalize();
  a.q[b.clav].setFromUnitVectors(v1, v2).multiply(chest);
  ik(sh, wrist, UARM, FARM);
  setLimb(a, ARM_BONES[s], sh, ARM_BIND[s]);
  a.p[b.hand].copy(end);
  const hand = a.q[b.hand];
  if (rot) hand.copy(rot).multiply(HAND_INV[s]);
  else hand.copy(a.q[b.farm]);
  // Połowa skręcenia dłoni rozłożona na przedramię.
  q0.copy(a.q[b.farm]).invert().multiply(hand);
  const ax = FARM_AXIS[s];
  const ang = wrapAngle(2 * Math.atan2(q0.x * ax.x + q0.y * ax.y + q0.z * ax.z, q0.w));
  a.p[b.twist].copy(a.p[b.farm]);
  a.q[b.twist].copy(a.q[b.farm]).multiply(q1.setFromAxisAngle(ax, clamp(ang, -2, 2) * 0.72));
}

/** Punkt w układzie broni → układ lokalny postaci. */
const onWeapon = (a: Anim, p: Vector3, out: Vector3): Vector3 => out.copy(p).applyQuaternion(a.wq).add(a.wp);

/** Nadgarstek dla dłoni o obrocie `rot`, której środek chwytu leży w `grip`. */
function wristFor(s: Side, rot: Quaternion, grip: Vector3): void {
  wrist.copy(s > 0 ? WRIST_GRIP : WRIST_CUP).applyQuaternion(rot).add(grip);
}

const KICK: Record<HoldKind, [back: number, up: number]> = {
  rifle: [0.02, 0.028], sniper: [0.05, 0.11], smg: [0.012, 0.016], pistol: [0.026, 0.16], knife: [0, 0], nade: [0, 0], c4: [0, 0],
};
const BLADE: Record<HoldKind, number> = { rifle: -0.5, sniper: -0.62, smg: -0.42, pistol: -0.12, knife: -0.35, nade: -0.4, c4: -0.05 };
const pouch = new Vector3(), magAt = new Vector3(), boltAt = new Vector3(), leftAt = new Vector3(), grab = new Vector3();
const lq = new Quaternion();

/** Położenie lewej dłoni w trakcie wymiany magazynka. */
function reloadHand(a: Anim, h: Hold, r: number, neckY: number, out: Vector3): number {
  const low = h.kind === 'pistol';
  if (h.shell) {
    // Strzelba: dłoń krąży między pasem a portem ładowania.
    onWeapon(a, magAt.set(0, -0.035, -0.09), magAt);
    pouch.set(-0.06, neckY - 0.4, -0.2);
    out.lerpVectors(pouch, magAt, 0.5 - 0.5 * Math.cos(r * Math.PI * 2));
    return 1;
  }
  onWeapon(a, magAt.set(-0.004, low ? -0.12 : -0.13, low ? 0.02 : -0.1), magAt);
  onWeapon(a, boltAt.set(-0.03, 0.055, low ? 0.02 : -0.06), boltAt);
  pouch.set(-0.1, neckY - 0.43, -0.2);
  const seg = (t0: number, t1: number): number => ease(clamp((r - t0) / (t1 - t0), 0, 1));
  out.copy(leftAt).lerp(magAt, seg(0, 0.14)).lerp(pouch, seg(0.2, 0.36)).lerp(magAt, seg(0.44, 0.62)).lerp(boltAt, seg(0.7, 0.79)).lerp(leftAt, seg(0.84, 0.97));
  return seg(0, 0.14) * (1 - seg(0.84, 0.97));
}

export function solvePose(a: Anim, c: Combatant, h: Hold, pos: Vector3, height: number, now: number, dt: number, world: CollisionWorld): void {
  const arms = c.arms;
  const duck = c.body.duck;
  const sin = Math.sin(c.yaw), cos = Math.cos(c.yaw);
  const vx = c.body.vel.x, vz = c.body.vel.z;
  const lx = vx * cos - vz * sin, lz = vx * sin + vz * cos;
  const speed = Math.hypot(lx, lz);
  const ground = c.body.onGround;
  const jumped = Math.hypot(pos.x - a.px, pos.z - a.pz) > 1.2;
  const busy = c.planting > 0 || c.defusing > 0;
  const square = h.kind === 'pistol' || h.kind === 'c4' ? 1 : h.kind === 'smg' ? 0.4 : 0;
  if (a.fresh || jumped) {
    a.fresh = false;
    a.bodyYaw = c.yaw;
    for (let i = 0; i < 2; i++) {
      const f = a.feet[i];
      stance(i ? 1 : -1, duck, square, st4);
      f.x = pos.x + st4[0] * cos + st4[1] * sin;
      f.z = pos.z - st4[0] * sin + st4[1] * cos;
      f.yaw = c.yaw + st4[2];
      f.heel = st4[3];
      f.lift = f.toe = f.ground = 0;
      f.step = -1;
    }
    a.px = pos.x;
    a.pz = pos.z;
    a.rh.set(0.2, height - 0.5, -0.3);
    a.lh.set(-0.2, height - 0.5, -0.3);
  }

  // Strzały, lądowanie, trafienie.
  if (a.shots !== arms.shots) {
    if (arms.shots > a.shots) a.shotAt = now;
    a.shots = arms.shots;
  }
  if (ground && a.air > 0.4 && a.vy < -1.5) a.land = clamp(-a.vy / 9, 0, 1);
  a.air = damp(a.air, ground ? 0 : 1, ground ? 16 : 12, dt);
  a.land = damp(a.land, 0, 6.5, dt);
  a.vy = c.body.vel.y;
  const move = ground ? clamp(speed / 1.2, 0, 1) : 0;
  a.move = damp(a.move, move, 13, dt);
  const run = smoothstep(1.4, 5, speed) * a.move;

  // Biodra: ku kierunkowi ruchu, a przy cofaniu — odwrotnie do niego.
  const theta = Math.atan2(-lx, -lz);
  if (speed > 0.6) a.back = Math.abs(theta) > (a.back ? 1.4 : 1.9);
  const turn = wrapAngle(c.yaw - a.bodyYaw);
  if (speed > 0.3 || !ground) a.bodyYaw += turn * (1 - Math.exp(-14 * dt));
  else if (Math.abs(turn) > 0.75) a.settle = true;
  if (a.settle || Math.abs(turn) > 0.75) a.bodyYaw += turn * (1 - Math.exp(-11 * dt));
  let hip = wrapAngle(a.bodyYaw - c.yaw) + lerp(-0.42, -0.12, square) * (1 - 0.5 * duck);
  if (speed > 0.3) hip = lerp(hip, clamp(a.back ? wrapAngle(theta - Math.PI) : theta, -1.2, 1.2) * lerp(0.82, 0.6, duck), clamp(speed / 1.5, 0, 1));
  a.hip = damp(a.hip, hip, 11, dt);

  legs(a, c, pos, speed, lx, lz, duck, square, dt, world);

  // Pochylenie: w biegu do przodu, przy cofaniu prawie pion; przechył w stronę ruchu.
  const fwd = speed > 0.1 ? -lz / speed : 0;
  a.lean = damp(a.lean, run * (fwd > 0 ? 0.11 * fwd : 0.05 * fwd) + (busy ? 0.16 : 0), 9, dt);
  a.side = damp(a.side, speed > 0.1 ? (-lx / 6) * 0.1 * move : 0, 9, dt);
  const stride = Math.sin(a.phase * Math.PI * 2);
  const bounce = Math.cos(a.phase * Math.PI * 4 + 0.6) * a.move;
  const breath = Math.sin(now * 1.7 + c.id * 1.3);
  const flinch = Math.max(0, 1 - (now - a.hitAt) / 0.24);
  const hit = flinch * flinch * Math.min(1, (now - a.hitAt) / 0.03);

  // --- tułów zawieszony na głowie
  const pitch = clamp(c.pitch + (arms.punch.pitch * DEG) * 0.5, -1.45, 1.45);
  const lean = 0.11 + 0.25 * duck + a.lean + a.land * 0.22 + a.air * 0.06 - breath * 0.004;
  const twist = stride * 0.09 * run;
  let blade = BLADE[h.kind] + a.hip * 0.12;
  if (h.kind === 'nade') {
    if (arms.nadeState === 1) blade = -0.95;
    else if (now - arms.nadeThrownAt < 0.4) blade = 0.15;
  } else if (h.kind === 'knife' && now - arms.knifeSwing < 0.3) blade = 0.1;
  if (busy) blade = -0.08;
  a.blade = damp(a.blade, blade, 12, dt);
  const chestPitch = -lean * 1.15 + pitch * (pitch > 0 ? 0.27 : 0.2) - hit * 0.16;
  const roll = a.side + hit * 0.1 * a.hitSide;

  // R = pochylenie w układzie celowania × obrót tułowia.
  a.q[B.pelvis].setFromAxisAngle(X, -lean * 0.45 + pitch * 0.06).multiply(q0.setFromAxisAngle(Z, a.side * 0.6 + stride * 0.045 * a.move)).multiply(q0.setFromAxisAngle(Y, a.hip + twist));
  a.q[B.chest].setFromAxisAngle(X, chestPitch).multiply(q0.setFromAxisAngle(Z, roll)).multiply(q0.setFromAxisAngle(Y, a.blade - twist));
  a.q[B.spine].copy(a.q[B.pelvis]).slerp(a.q[B.chest], 0.5);
  const shouldered = h.kind === 'rifle' || h.kind === 'sniper' || h.kind === 'smg';
  const lookDown = busy ? -0.45 : 0;
  a.q[B.head].setFromAxisAngle(X, clamp(pitch * (pitch > 0 ? 0.8 : 0.74) + lookDown, -0.95, 0.95) - hit * 0.12).multiply(q0.setFromAxisAngle(Z, (shouldered ? -0.13 : 0) + hit * 0.16 * a.hitSide)).multiply(q0.setFromAxisAngle(Y, shouldered ? -0.05 : 0));
  a.q[B.neck].copy(a.q[B.chest]).slerp(a.q[B.head], 0.55);

  // Środek głowy pokrywa się z hitboxem (kapsuła od h−0.16 do h−0.12).
  const slope = clamp(Math.min(a.feet[0].ground, a.feet[1].ground), -0.12, 0);
  headAt.set(stride * 0.006 * run, height - 0.143 + bounce * 0.01 - a.land * 0.025 + slope * 0.08 + breath * 0.0015, -(0.06 + 0.1 * duck));
  const hp = a.p[B.head].copy(headAt).sub(v0.copy(HEAD_CENTER).applyQuaternion(a.q[B.head]));
  neckAt.copy(hp).sub(v0.copy(NECK_HEAD).applyQuaternion(a.q[B.neck]));
  a.p[B.neck].copy(neckAt);
  a.p[B.chest].copy(neckAt).sub(v0.copy(CHEST_NECK).applyQuaternion(a.q[B.chest]));
  a.p[B.spine].copy(a.p[B.chest]).sub(v0.copy(SPINE_CHEST).applyQuaternion(a.q[B.spine]));
  a.p[B.pelvis].copy(a.p[B.spine]).sub(v0.copy(PELVIS_SPINE).applyQuaternion(a.q[B.pelvis]));
  a.p[B.pelvis].y += slope * 0.4;
  a.p[B.spine].y += slope * 0.2;
  a.p[B.pelvis].x += stride * 0.012 * a.move;

  solveLegs(a, c, pos, duck);
  a.px = pos.x;
  a.pz = pos.z;

  // --- broń
  const t = now - a.shotAt;
  const [kb, ku] = KICK[h.kind];
  const kick = t < 0.35 ? Math.exp(-t / 0.055) : 0;
  const draw = ease(clamp((now - arms.drawStart) / 0.34, 0, 1));
  const reload = arms.reloadEnd > 0 ? clamp((now - arms.reloadStart) / Math.max(0.1, arms.reloadEnd - arms.reloadStart), 0, 1) : -1;
  const tilt = reload >= 0 ? smoothstep(0, 0.12, reload) * (1 - smoothstep(0.84, 0.98, reload)) : 0;
  aim.setFromAxisAngle(Y, -arms.punch.yaw * DEG * 0.5).multiply(q0.setFromAxisAngle(X, pitch));
  a.weaponShown = true;
  a.slung = false;
  pivot.copy(neckAt);
  pivot.y -= 0.04;
  const bobX = stride * 0.007 * a.move, bobY = -bounce * 0.006;

  if (shouldered && !busy) {
    a.wq.copy(aim).multiply(q0.setFromAxisAngle(X, ku * kick - (1 - draw) * 0.85 + tilt * 0.16)).multiply(q0.setFromAxisAngle(Z, 0.06 + tilt * 0.5));
    v0.copy(POCKET).applyQuaternion(a.q[B.chest]).add(a.p[B.chest]);
    v0.x += bobX;
    v0.y += bobY - (1 - draw) * 0.16 - tilt * 0.02;
    v0.addScaledVector(v1.set(0, 0, 1).applyQuaternion(aim), kb * kick);
    a.wp.copy(v0).sub(v1.set(0, h.buttY, Math.max(0.2, h.buttZ)).applyQuaternion(a.wq));
  } else if (h.dual && !busy) {
    // Para: strzelają na zmianę, więc odrzut dostaje tylko ta sztuka, która wystrzeliła ostatnia.
    for (const s of [1, -1] as const) {
      const k = (a.shots - 1) % 2 === (s > 0 ? 0 : 1) ? kick : 0;
      const p = s > 0 ? a.wp : a.wp2, r = s > 0 ? a.wq : a.wq2;
      r.copy(aim).multiply(q0.setFromAxisAngle(X, ku * k - (1 - draw) * 0.9 - tilt * 0.55)).multiply(q0.setFromAxisAngle(Z, s * tilt * 0.3));
      p.set(s * (0.125 - tilt * 0.02), 0.085 - (1 - draw) * 0.2 - tilt * 0.2 - 0.03 * run, -0.415 + kb * k + tilt * 0.12 + 0.03 * run).applyQuaternion(aim).add(pivot);
      p.x += bobX;
      p.y += bobY * s;
    }
  } else if (h.kind === 'pistol' && !busy) {
    a.wq.copy(aim).multiply(q0.setFromAxisAngle(X, ku * kick - (1 - draw) * 0.9 + tilt * 0.25)).multiply(q0.setFromAxisAngle(Z, tilt * 0.35));
    a.wp.set(0.014 + tilt * 0.05, 0.115 - (1 - draw) * 0.2 - tilt * 0.06 - 0.03 * run, -0.445 + kb * kick + tilt * 0.1 + 0.03 * run).applyQuaternion(aim).add(pivot);
    a.wp.x += bobX;
    a.wp.y += bobY;
  } else if (busy) {
    a.wq.setFromAxisAngle(X, 0.35);
    a.wp.set(0, Math.max(0.42, neckAt.y - 0.5), neckAt.z - 0.29);
    a.slung = c.defusing > 0;
  } else free(a, h, arms, now, dt, draw, bobX, bobY);

  // --- dłonie
  if (busy) {
    const w = now * 9;
    if (c.planting > 0) {
      hq.copy(a.wq).multiply(q2.copy(GRIP_R).multiply(q0.setFromAxisAngle(X, -0.5)));
      v0.set(0.03 + Math.sin(w * 0.7) * 0.02, 0.085 + Math.max(0, Math.sin(w)) * 0.03, 0.02);
      onWeapon(a, v0, grab);
    } else {
      hq.setFromAxisAngle(X, -0.55);
      grab.set(0.075 + Math.sin(w * 0.35) * 0.012, a.wp.y - 0.02 + Math.sin(w * 0.8) * 0.008, a.wp.z - 0.02);
    }
    wristFor(1, hq, grab);
    pole.set(0.75, -0.75, 0.3);
    arm(a, 1, hq, 0, 0.0, -0.02);
    hq.setFromAxisAngle(X, -0.45).multiply(q0.setFromAxisAngle(Z, -0.2));
    grab.set(-0.085 - Math.sin(w * 0.27) * 0.01, a.wp.y - 0.01, a.wp.z);
    wristFor(-1, hq, grab);
    pole.set(-0.75, -0.75, 0.3);
    arm(a, -1, hq, 0, 0.0, -0.02);
    return;
  }

  if (h.kind === 'knife' || h.kind === 'nade') {
    // Dłoń ustawiona jak na chwycie pionowym, a przedmiot trzymany w niej pod kątem.
    hq.copy(a.wq).multiply(h.claw ? CLAW_HAND : h.kind === 'knife' ? KNIFE_HAND : NADE_HAND);
    onWeapon(a, h.right, grab);
    wristFor(1, hq, grab);
    pole.set(0.8, -1, 0.35);
    arm(a, 1, hq, 0, 0, 0);
    wrist.copy(a.lh);
    pole.set(-0.8, -1, 0.3);
    arm(a, -1, null, 0, 0, 0);
    return;
  }

  hq.copy(a.wq).multiply(GRIP_R);
  onWeapon(a, h.right, grab);
  wristFor(1, hq, grab);
  if (h.kind === 'pistol') pole.set(0.6, -1, 0.1);
  else if (h.kind === 'c4') pole.set(0.7, -0.8, 0.4);
  else pole.set(0.85, -0.85, 0.15);
  arm(a, 1, hq, shouldered ? -0.012 : 0, shouldered ? 0.036 : 0.015, shouldered ? 0.0 : -0.015);

  if (h.dual) {
    hq.copy(a.wq2).multiply(GRIP_L_PAIR);
    grab.copy(h.right).setX(-h.right.x).applyQuaternion(a.wq2).add(a.wp2);
    wrist.copy(WRIST_GRIP).setX(-WRIST_GRIP.x).applyQuaternion(hq).add(grab);
    pole.set(-0.6, -1, 0.1);
    arm(a, -1, hq, 0, 0.015, -0.015);
    return;
  }

  const under = h.under;
  lq.copy(a.wq).multiply(under ? GRIP_L_UNDER : GRIP_L_CUP);
  v3.copy(h.left ?? h.right);
  // Długie łoże: chwyt bliżej, jeśli ręka nie sięga.
  const sh = v0.copy(SHOULDER[-1]).applyQuaternion(a.q[B.chest]).add(a.p[B.chest]);
  const limit = h.right.z - 0.13;
  for (let i = 0; i < 2 && under; i++) {
    onWeapon(a, v3, leftAt);
    wristFor(-1, lq, leftAt);
    const over = wrist.distanceTo(sh) - (UARM + FARM) * 0.93;
    if (over <= 0) break;
    v3.z = Math.min(limit, v3.z + over * 1.25);
  }
  onWeapon(a, v3, leftAt);
  if (reload >= 0) {
    const g = reloadHand(a, h, reload, neckAt.y, grab);
    lq.slerp(q2.copy(a.wq).multiply(GRIP_L_MAG), g);
  } else grab.copy(leftAt);
  wristFor(-1, lq, grab);
  if (under) pole.set(-0.45, -1, 0.05);
  else pole.set(-0.6, -1, 0.1);
  arm(a, -1, lq, 0.0, shouldered ? 0.026 : 0.015, shouldered ? -0.02 : -0.015);
}

const KNIFE_TILT = new Quaternion().setFromAxisAngle(X, 0.95);
const KNIFE_HAND = new Quaternion().setFromAxisAngle(X, -0.95).multiply(euler(-0.15, 0.2, -0.25));
/** Chwyt odwrotny: ostrze w dół od małego palca, hakiem do przodu. */
const CLAW_TILT = new Quaternion().setFromAxisAngle(X, -1.4).multiply(new Quaternion().setFromAxisAngle(Z, Math.PI));
const CLAW_HAND = CLAW_TILT.clone().invert().multiply(euler(-0.15, 0.2, -0.25));
const NADE_HAND = euler(-0.1, 0.25, -0.3);

/** Nóż, granat i bomba: broń podąża za wygładzoną prawą dłonią. */
function free(a: Anim, h: Hold, arms: Combatant['arms'], now: number, dt: number, draw: number, bobX: number, bobY: number): void {
  const r = v1, l = v2;
  let rate = 16;
  let spin = 0;
  l.set(-0.17, -0.17, -0.33);
  if (h.kind === 'knife') {
    r.set(0.2, -0.17, -0.34);
    const t = now - arms.knifeSwing;
    if (t < 0.34) {
      rate = 34;
      if (arms.knifeStab) {
        if (t < 0.1) r.set(0.24, 0.0, -0.12);
        else r.set(0.06, 0.02, -0.56);
        spin = -0.75;
      } else if (t < 0.07) r.set(0.3, 0.06, -0.26);
      else {
        r.set(-0.1, -0.06, -0.48);
        spin = -0.5;
      }
      l.set(-0.2, -0.2, -0.2);
    }
  } else if (h.kind === 'nade') {
    r.set(0.17, -0.13, -0.29);
    l.set(-0.05, -0.15, -0.31);
    const t = now - arms.nadeThrownAt;
    const lob = arms.nadePower < 0.5;
    if (arms.nadeState === 1) {
      if (lob) r.set(0.26, -0.36, 0.06);
      else r.set(0.29, 0.06, 0.13);
      l.set(-0.11, 0.0, -0.47);
      rate = 13;
    } else if (t < 0.4) {
      rate = 30;
      a.weaponShown = false;
      if (lob) r.set(0.12, -0.05, -0.5);
      else if (t < 0.07) r.set(0.2, 0.24, -0.2);
      else if (t < 0.17) r.set(0.04, 0.1, -0.54);
      else r.set(-0.08, -0.26, -0.42);
      l.set(-0.24, -0.26, -0.12);
    }
  } else {
    r.set(0, -0.36, -0.31);
    l.set(-0.1, -0.36, -0.31);
  }
  r.y -= (1 - draw) * 0.2;
  r.applyQuaternion(q1.identity().slerp(aim, 0.8)).add(pivot);
  l.applyQuaternion(q1).add(pivot);
  r.x += bobX;
  r.y += bobY * 1.5;
  // Wolna ręka lekko pracuje w rytmie kroku.
  l.z += Math.sin(a.phase * Math.PI * 2) * 0.05 * a.move;
  const k = 1 - Math.exp(-rate * dt);
  a.rh.lerp(r, k);
  a.lh.lerp(l, k);
  a.wp.copy(a.rh);
  if (h.claw) a.wq.copy(aim).multiply(q0.setFromAxisAngle(X, -spin)).multiply(CLAW_TILT);
  else if (h.kind === 'knife') a.wq.copy(aim).multiply(KNIFE_TILT).multiply(q0.setFromAxisAngle(X, spin));
  else if (h.kind === 'c4') a.wq.setFromAxisAngle(X, 0.55);
  else a.wq.copy(aim);
}

// --- wynik --------------------------------------------------------------------------------------

/** Wpisuje kości (położenie + obrót względem pozy bazowej) jako macierze skóry w świecie. */
export function writeBones(p: Vector3[], q: Quaternion[], pos: Vector3 | null, yaw: number, m: Float32Array): void {
  const rs = Math.sin(yaw / 2), rc = Math.cos(yaw / 2);
  const ys = Math.sin(yaw), yc = Math.cos(yaw);
  for (let i = 0; i < BONES; i++) {
    let { x, y, z, w } = q[i];
    let px = p[i].x, py = p[i].y, pz = p[i].z;
    if (pos) {
      // Złożenie z obrotem korzenia wokół Y.
      const nx = rc * x + rs * z, ny = rc * y + rs * w, nz = rc * z - rs * x, nw = rc * w - rs * y;
      x = nx;
      y = ny;
      z = nz;
      w = nw;
      const wx = px * yc + pz * ys;
      pz = pos.z - px * ys + pz * yc;
      px = pos.x + wx;
      py += pos.y;
    }
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
    const o = i * 16;
    const b = ORIGIN[i];
    const m0 = 1 - yy - zz, m1 = xy + wz, m2 = xz - wy, m4 = xy - wz, m5 = 1 - xx - zz, m6 = yz + wx, m8 = xz + wy, m9 = yz - wx, m10 = 1 - xx - yy;
    m[o] = m0;
    m[o + 1] = m1;
    m[o + 2] = m2;
    m[o + 3] = 0;
    m[o + 4] = m4;
    m[o + 5] = m5;
    m[o + 6] = m6;
    m[o + 7] = 0;
    m[o + 8] = m8;
    m[o + 9] = m9;
    m[o + 10] = m10;
    m[o + 11] = 0;
    m[o + 12] = px - (m0 * b.x + m4 * b.y + m8 * b.z);
    m[o + 13] = py - (m1 * b.x + m5 * b.y + m9 * b.z);
    m[o + 14] = pz - (m2 * b.x + m6 * b.y + m10 * b.z);
    m[o + 15] = 1;
  }
}

export { frame, ARM_BIND, LEG_BIND };
