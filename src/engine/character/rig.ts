/** Szkielet postaci: kości, poza bazowa (w której modelowana jest siatka) i wagi skóry. Przód = −Z, lewa strona = −X. */
import { Bone, Matrix4, Quaternion, Skeleton, Vector3 } from 'three';
import { clamp, smoothstep } from '../math';

export const B = {
  pelvis: 0, spine: 1, chest: 2, neck: 3, head: 4,
  clavL: 5, uarmL: 6, farmL: 7, twistL: 8, handL: 9,
  clavR: 10, uarmR: 11, farmR: 12, twistR: 13, handR: 14,
  thighL: 15, shinL: 16, footL: 17, toeL: 18,
  thighR: 19, shinR: 20, footR: 21, toeR: 22,
  // Kości połówkowe: obrót w połowie zgięcia, dzięki nim kolano i łokieć nie tracą objętości.
  kneeL: 23, kneeR: 24, elbowL: 25, elbowR: 26,
} as const;
export const BONES = 27;

export type V3 = readonly [number, number, number];
export type Side = -1 | 1;

/** Kości i stawy jednej strony ciała. */
export interface SideBones {
  clav: number;
  uarm: number;
  elbow: number;
  farm: number;
  twist: number;
  hand: number;
  thigh: number;
  knee: number;
  shin: number;
  foot: number;
  toe: number;
}
const LEFT: SideBones = { clav: B.clavL, uarm: B.uarmL, elbow: B.elbowL, farm: B.farmL, twist: B.twistL, hand: B.handL, thigh: B.thighL, knee: B.kneeL, shin: B.shinL, foot: B.footL, toe: B.toeL };
const RIGHT: SideBones = { clav: B.clavR, uarm: B.uarmR, elbow: B.elbowR, farm: B.farmR, twist: B.twistR, hand: B.handR, thigh: B.thighR, knee: B.kneeR, shin: B.shinR, foot: B.footR, toe: B.toeR };
export const sideBones = (s: Side): SideBones => (s < 0 ? LEFT : RIGHT);

export const UARM = 0.288;
export const FARM = 0.262;

/** Punkty charakterystyczne pozy bazowej dla prawej strony (lewa = odbicie w X). */
export const BIND = {
  pelvis: [0, 0.98, 0.015] as V3,
  spine: [0, 1.1, 0.02] as V3,
  chest: [0, 1.26, 0.025] as V3,
  neck: [0, 1.535, 0.015] as V3,
  head: [0, 1.628, -0.008] as V3,
  headCenter: [0, 1.735, -0.052] as V3,
  clav: [0.035, 1.485, 0.0] as V3,
  shoulder: [0.188, 1.485, 0.02] as V3,
  hip: [0.095, 0.95, 0.012] as V3,
  knee: [0.115, 0.518, -0.022] as V3,
  ankle: [0.125, 0.098, 0.018] as V3,
  /** Przegub palców, na wysokości podeszwy. */
  ball: [0.128, 0.03, -0.115] as V3,
};
const uDir = new Vector3(0.42, -0.8, -0.42).normalize();
const fDir = new Vector3(-0.1, -0.25, -0.96).normalize();
export const ELBOW: V3 = [BIND.shoulder[0] + uDir.x * UARM, BIND.shoulder[1] + uDir.y * UARM, BIND.shoulder[2] + uDir.z * UARM];
export const WRIST: V3 = [ELBOW[0] + fDir.x * FARM, ELBOW[1] + fDir.y * FARM, ELBOW[2] + fDir.z * FARM];

const dist = (a: V3, b: V3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const THIGH = dist(BIND.hip, BIND.knee);
export const SHIN = dist(BIND.knee, BIND.ankle);

export const vec = (p: V3, s: Side = 1): Vector3 => new Vector3(p[0] * s, p[1], p[2]);

/** Obrót dłoni w pozie bazowej: palce wzdłuż przedramienia. */
export const handBind = (s: Side): Quaternion =>
  new Quaternion().setFromUnitVectors(new Vector3(0, 0, -1), new Vector3(fDir.x * s, fDir.y, fDir.z));

/** Położenia początków kości w pozie bazowej. */
export const ORIGIN: Vector3[] = (() => {
  const o: Vector3[] = [];
  o[B.pelvis] = vec(BIND.pelvis);
  o[B.spine] = vec(BIND.spine);
  o[B.chest] = vec(BIND.chest);
  o[B.neck] = vec(BIND.neck);
  o[B.head] = vec(BIND.head);
  for (const s of [-1, 1] as const) {
    const b = sideBones(s);
    o[b.clav] = vec(BIND.clav, s);
    o[b.uarm] = vec(BIND.shoulder, s);
    o[b.elbow] = o[b.farm] = o[b.twist] = vec(ELBOW, s);
    o[b.hand] = vec(WRIST, s);
    o[b.thigh] = vec(BIND.hip, s);
    o[b.knee] = o[b.shin] = vec(BIND.knee, s);
    o[b.foot] = vec(BIND.ankle, s);
    o[b.toe] = vec(BIND.ball, s);
  }
  return o;
})();

/** Szkielet, którego macierze (świat × odwrotność pozy bazowej) wpisuje wprost animacja. */
export class RigSkeleton extends Skeleton {
  dirty = true;
  constructor() {
    super(Array.from({ length: BONES }, () => new Bone()), Array.from({ length: BONES }, () => new Matrix4()));
  }
  override update(): void {
    if (!this.dirty || !this.boneTexture) return;
    this.dirty = false;
    this.boneTexture.needsUpdate = true;
  }
}

/** Akumulator wag jednego wierzchołka. */
export class Weights {
  readonly bone = [0, 0, 0, 0];
  readonly w = [0, 0, 0, 0];
  private n = 0;
  reset(): void {
    this.n = 0;
    this.bone.fill(0);
    this.w.fill(0);
  }
  /** Dokłada kość; przy nadmiarze wypada najsłabsza. */
  add(b: number, w: number): void {
    if (w <= 0.002) return;
    for (let i = 0; i < this.n; i++)
      if (this.bone[i] === b) {
        this.w[i] += w;
        return;
      }
    if (this.n < 4) {
      this.bone[this.n] = b;
      this.w[this.n++] = w;
      return;
    }
    let k = 0;
    for (let i = 1; i < 4; i++) if (this.w[i] < this.w[k]) k = i;
    if (this.w[k] < w) {
      this.bone[k] = b;
      this.w[k] = w;
    }
  }
  scale(k: number): void {
    for (let i = 0; i < this.n; i++) this.w[i] *= k;
  }
}

/** Wagi zależą tylko od położenia w pozie bazowej, więc nakładające się warstwy ubrania zginają się razem. */
export type Skin = (x: number, y: number, z: number, w: Weights) => void;

export const rigid = (b: number): Skin => (_x, _y, _z, w) => w.add(b, 1);

export const torsoSkin: Skin = (x, y, _z, w) => {
  const s: Side = x < 0 ? -1 : 1;
  const b = sideBones(s);
  const ax = Math.abs(x);
  const kSpine = smoothstep(1.0, 1.15, y);
  const kChest = smoothstep(1.13, 1.32, y);
  const kNeck = smoothstep(1.52, 1.585, y);
  const thigh = smoothstep(0.98, 0.84, y) * smoothstep(0.0, 0.11, ax) * 0.72;
  const clav = smoothstep(0.075, 0.19, ax) * smoothstep(1.34, 1.47, y) * 0.8 * (1 - kNeck);
  const arm = smoothstep(0.17, 0.25, ax) * smoothstep(1.3, 1.42, y) * 0.35;
  const rest = 1 - Math.max(clav, thigh) - arm * (1 - clav);
  w.add(B.pelvis, (1 - kSpine) * rest);
  w.add(B.spine, kSpine * (1 - kChest) * rest);
  w.add(B.chest, kChest * (1 - kNeck) * rest);
  w.add(B.neck, kNeck * rest);
  w.add(b.thigh, thigh);
  w.add(b.clav, clav * (1 - arm));
  w.add(b.uarm, arm);
};

function along(p: V3, d: Vector3, s: Side, x: number, y: number, z: number): number {
  return (x * s - p[0]) * d.x + (y - p[1]) * d.y + (z - p[2]) * d.z;
}
const elbowDir = uDir.clone().add(fDir).normalize();
const kneeDir = new Vector3(0.02, -1, 0).normalize();

export const armSkin = (s: Side): Skin => {
  const b = sideBones(s);
  return (x, y, z, w) => {
    const up = along(BIND.shoulder, uDir, s, x, y, z);
    const el = along(ELBOW, elbowDir, s, x, y, z);
    const fo = clamp(along(ELBOW, fDir, s, x, y, z) / FARM, 0, 1);
    const kArm = smoothstep(-0.08, -0.02, up);
    const lo = smoothstep(-0.005, 0.075, el);
    const hi = 1 - smoothstep(-0.075, 0.005, el);
    const mid = 1 - lo - hi;
    w.add(b.clav, (1 - kArm) * 0.75);
    w.add(B.chest, (1 - kArm) * 0.25);
    w.add(b.uarm, kArm * hi);
    w.add(b.elbow, kArm * mid);
    const tw = lo * smoothstep(0.1, 1, fo);
    w.add(b.farm, lo - tw);
    w.add(b.twist, tw);
  };
};

export const legSkin = (s: Side): Skin => {
  const b = sideBones(s);
  return (x, y, z, w) => {
    const kThigh = smoothstep(1.0, 0.8, y);
    const kn = along(BIND.knee, kneeDir, s, x, y, z);
    const lo = smoothstep(-0.005, 0.095, kn);
    const hi = 1 - smoothstep(-0.095, 0.005, kn);
    const ank = smoothstep(0.17, 0.09, y);
    w.add(B.pelvis, 1 - kThigh);
    w.add(b.thigh, kThigh * hi);
    w.add(b.knee, kThigh * (1 - lo - hi));
    w.add(b.shin, lo * (1 - ank));
    w.add(b.foot, lo * ank);
  };
};

export const footSkin = (s: Side): Skin => {
  const b = sideBones(s);
  return (_x, y, z, w) => {
    const shin = smoothstep(0.085, 0.19, y);
    const toe = smoothstep(BIND.ball[2] + 0.028, BIND.ball[2] - 0.028, z);
    w.add(b.shin, shin);
    w.add(b.foot, (1 - shin) * (1 - toe));
    w.add(b.toe, (1 - shin) * toe);
  };
};
