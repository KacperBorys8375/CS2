/** Upadek ciała: szkielet z kilkunastu cząstek (PBD) zderzany z mapą, a po uspokojeniu zamrożony. */
import { Quaternion, Vector3 } from 'three';
import { SOLID_PLAYER, createTrace, type CollisionWorld } from '../../physics/CollisionWorld';
import { clamp } from '../math';
import { ARM_BIND, LEG_BIND, frame, type Anim } from './pose';
import { B, BIND, BONES, FARM, ORIGIN, SHIN, THIGH, UARM, WRIST, sideBones, vec, type Side } from './rig';

/** Cząstki: tułów i głowa, potem pary lewa/prawa. */
const P = { head: 0, neck: 1, chest: 2, pelvis: 3, sh: 4, el: 6, ha: 8, hip: 10, kn: 12, an: 14, toe: 16, front: 18, back: 19 } as const;
const N = 20;
const TOP = [P.head, P.neck, P.chest, P.sh, P.sh + 1];
const BASE = [P.pelvis, P.hip, P.hip + 1, P.kn, P.kn + 1];
const RADIUS = [0.115, 0.085, 0.135, 0.12, 0.1, 0.1, 0.055, 0.055, 0.045, 0.045, 0.1, 0.1, 0.072, 0.072, 0.062, 0.062, 0.034, 0.034, 0.055, 0.055];
/** Odwrotność masy: tułów ciągnie kończyny, a nie odwrotnie. */
const INV = [1.1, 0.7, 0.45, 0.4, 0.8, 0.8, 1.5, 1.5, 2, 2, 0.6, 0.6, 1.1, 1.1, 1.5, 1.5, 2.2, 2.2, 1, 1];
/** Zderzaki oporządzenia: ładownice z przodu i plecak — leżące ciało opiera się na nich, a nie w nich tonie. */
const FRONT = new Vector3(0, 1.17, -0.128);
const BACK = new Vector3(0, 1.31, 0.17);
const GRAVITY = 9.8;
const STEP = 1 / 120;
/** Długość od łokcia do środka dłoni. */
const HAND = 0.075;

const enum Mode { equal, min, max }
interface Link {
  a: number;
  b: number;
  len: number;
  k: number;
  mode: Mode;
}

const REST: Vector3[] = (() => {
  const r: Vector3[] = [vec(BIND.headCenter), vec(BIND.neck), vec(BIND.chest), vec(BIND.pelvis)];
  for (const s of [-1, 1] as const) {
    const i = s > 0 ? 1 : 0;
    r[P.sh + i] = vec(BIND.shoulder, s);
    r[P.el + i] = ORIGIN[sideBones(s).farm].clone();
    r[P.ha + i] = vec(WRIST, s).add(vec(WRIST, s).sub(r[P.el + i]).normalize().multiplyScalar(HAND));
    r[P.hip + i] = vec(BIND.hip, s);
    r[P.kn + i] = vec(BIND.knee, s);
    r[P.an + i] = vec(BIND.ankle, s);
    r[P.toe + i] = vec(BIND.ball, s);
  }
  r[P.front] = FRONT;
  r[P.back] = BACK;
  return r;
})();

const LINKS: Link[] = (() => {
  const out: Link[] = [];
  const eq = (a: number, b: number, k = 1): void => void out.push({ a, b, len: REST[a].distanceTo(REST[b]), k, mode: Mode.equal });
  const min = (a: number, b: number, len: number, k = 0.6): void => void out.push({ a, b, len, k, mode: Mode.min });
  const max = (a: number, b: number, len: number, k = 0.6): void => void out.push({ a, b, len, k, mode: Mode.max });
  eq(P.neck, P.chest);
  eq(P.chest, P.pelvis);
  eq(P.neck, P.head);
  eq(P.sh, P.sh + 1);
  eq(P.hip, P.hip + 1);
  min(P.neck, P.pelvis, 0.47);
  min(P.head, P.chest, 0.4);
  for (const i of [0, 1]) {
    eq(P.neck, P.sh + i);
    eq(P.chest, P.sh + i);
    eq(P.pelvis, P.hip + i);
    eq(P.chest, P.hip + i, 0.35);
    eq(P.sh + i, P.hip + i, 0.12);
    eq(P.sh + i, P.hip + 1 - i, 0.12);
    min(P.head, P.sh + i, 0.2);
    out.push({ a: P.sh + i, b: P.el + i, len: UARM, k: 1, mode: Mode.equal }, { a: P.el + i, b: P.ha + i, len: FARM + HAND, k: 1, mode: Mode.equal });
    out.push({ a: P.hip + i, b: P.kn + i, len: THIGH, k: 1, mode: Mode.equal }, { a: P.kn + i, b: P.an + i, len: SHIN, k: 1, mode: Mode.equal });
    eq(P.an + i, P.toe + i);
    min(P.sh + i, P.ha + i, 0.24);
    min(P.hip + i, P.an + i, 0.36);
    min(P.kn + i, P.toe + i, 0.44);
    max(P.kn + i, P.toe + i, 0.545);
    min(P.chest, P.el + i, 0.23);
    min(P.pelvis, P.el + i, 0.21);
    min(P.chest, P.ha + i, 0.22);
    min(P.pelvis, P.ha + i, 0.21);
    min(P.head, P.ha + i, 0.19);
    min(P.neck, P.ha + i, 0.17);
    min(P.chest, P.kn + i, 0.5, 0.25);
    min(P.neck, P.kn + i, 0.58, 0.2);
    min(P.kn + i, P.hip + 1 - i, 0.22);
    min(P.ha + i, P.kn + i, 0.13);
  }
  for (const pad of [P.front, P.back]) for (const to of [P.chest, P.pelvis, P.neck, P.sh, P.sh + 1]) eq(pad, to, 0.9);
  min(P.kn, P.kn + 1, 0.17);
  min(P.an, P.an + 1, 0.15);
  max(P.kn, P.kn + 1, 0.72);
  min(P.ha, P.ha + 1, 0.12);
  return out;
})();

const tr = createTrace();
const va = new Vector3(), vb = new Vector3(), vc = new Vector3(), ext = new Vector3(), fwd = new Vector3(), right = new Vector3(), up = new Vector3();
const qa = new Quaternion(), qb = new Quaternion();

const PELVIS_INV = frame(REST[P.chest].clone().sub(REST[P.pelvis]), new Vector3(1, 0, 0), new Quaternion()).clone().invert();
const CHEST_INV = frame(REST[P.neck].clone().sub(REST[P.chest]), new Vector3(1, 0, 0), new Quaternion()).clone().invert();
const HEAD_UP = REST[P.head].clone().sub(REST[P.neck]);
const HEAD_OFF = vec(BIND.headCenter).sub(vec(BIND.head));
const FOOT_DIR = [-1, 1].map((s) => vec(BIND.ball, s as Side).sub(vec(BIND.ankle, s as Side)));

export class Ragdoll {
  /** Kości w świecie. */
  readonly p: Vector3[] = Array.from({ length: BONES }, () => new Vector3());
  readonly q: Quaternion[] = Array.from({ length: BONES }, () => new Quaternion());
  settled = false;
  private readonly x: Vector3[] = Array.from({ length: N }, () => new Vector3());
  private readonly old: Vector3[] = Array.from({ length: N }, () => new Vector3());
  private readonly v: Vector3[] = Array.from({ length: N }, () => new Vector3());
  private readonly hinge: Vector3[] = Array.from({ length: 4 }, () => new Vector3());
  private readonly handRel = [new Quaternion(), new Quaternion()];
  private readonly headRel = new Quaternion();
  private readonly footInv = [new Quaternion(), new Quaternion()];
  private acc = 0;
  private time = 0;
  private quiet = 0;
  /** Biodra wiszą na wyprostowanych rękach i nogach: podpory się ślizgają, aż ciało opadnie. */
  private propped = false;
  /** Strona, na którą przewraca się klęczące ciało (0 = jeszcze nie wybrana). */
  private side = 0;
  /** Kierunek trafienia — tam dopychamy ciało, które zatrzymało się na klęczkach. */
  private readonly push = new Vector3();

  constructor(private readonly world: CollisionWorld) {}

  get center(): Vector3 {
    return this.x[P.pelvis];
  }

  /** Start z bieżącej pozy; `vel` = prędkość ciała, `hit` = kierunek trafienia. */
  start(a: Anim, pos: Vector3, yaw: number, vel: Vector3, hit: Vector3): void {
    const root = qa.setFromAxisAngle(vb.set(0, 1, 0), yaw).clone();
    for (let i = 0; i < BONES; i++) {
      this.p[i].copy(a.p[i]).applyQuaternion(root).add(pos);
      this.q[i].copy(a.q[i]).premultiply(root);
    }
    const { x, p, q } = this;
    x[P.head].copy(HEAD_OFF).applyQuaternion(q[B.head]).add(p[B.head]);
    x[P.neck].copy(p[B.neck]);
    x[P.chest].copy(p[B.chest]);
    x[P.pelvis].copy(p[B.pelvis]);
    x[P.front].copy(FRONT).sub(ORIGIN[B.spine]).applyQuaternion(q[B.spine]).add(p[B.spine]);
    x[P.back].copy(BACK).sub(ORIGIN[B.chest]).applyQuaternion(q[B.chest]).add(p[B.chest]);
    this.headRel.copy(q[B.chest]).invert().multiply(q[B.head]);
    const h = Math.hypot(hit.x, hit.z);
    const hx = h > 0.05 ? hit.x / h : Math.sin(yaw), hz = h > 0.05 ? hit.z / h : Math.cos(yaw);
    this.push.set(hx, 0, hz);
    fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    const spin = (Math.random() - 0.5) * 2.4;
    for (const s of [-1, 1] as const) {
      const i = s > 0 ? 1 : 0;
      const b = sideBones(s);
      x[P.sh + i].copy(p[b.uarm]);
      x[P.el + i].copy(p[b.farm]);
      x[P.ha + i].copy(p[b.hand]).addScaledVector(va.copy(p[b.hand]).sub(p[b.farm]).normalize(), HAND);
      x[P.hip + i].copy(p[b.thigh]);
      x[P.kn + i].copy(p[b.shin]);
      x[P.an + i].copy(p[b.foot]);
      x[P.toe + i].copy(p[b.toe]);
      this.handRel[i].copy(q[b.farm]).invert().multiply(q[b.hand]);
      // Osie zgięcia z pozy: obrót uda i ramienia przeniesiony na oś z pozy bazowej.
      this.hinge[i].set(1, 0, 0).applyQuaternion(qb.copy(ARM_BIND[s].upper).invert()).applyQuaternion(q[b.uarm]);
      this.hinge[2 + i].set(1, 0, 0).applyQuaternion(qb.copy(LEG_BIND[s].upper).invert()).applyQuaternion(q[b.thigh]);
      vb.set(1, 0, 0).applyQuaternion(qb.copy(LEG_BIND[s].upper).invert());
      this.footInv[i].copy(frame(FOOT_DIR[i], vb, qb)).invert();
    }
    // Ręce i broń mogą wystawać za ścianę — cząstki wracają do wolnej przestrzeni wokół osi ciała.
    vc.set(pos.x, x[P.pelvis].y + 0.12, pos.z);
    for (let i = 0; i < N; i++) {
      ext.setScalar(RADIUS[i]);
      va.set(pos.x, Math.max(vc.y - 0.45, Math.min(x[i].y + 0.02, vc.y + 0.55)), pos.z);
      this.world.traceBox(va, x[i], ext, SOLID_PLAYER, tr);
      if (!tr.startSolid) x[i].copy(tr.end);
      else x[i].copy(va);
      const height = clamp((x[i].y - pos.y) / 1.6, 0, 1.1);
      const push = 0.25 + 2.1 * height * height;
      const v = this.v[i];
      v.copy(vel).multiplyScalar(0.85);
      v.x += hx * push + (hz * spin * (i & 1 ? 1 : -1) * height) / (i >= P.sh ? 1.2 : 4);
      v.z += hz * push - (hx * spin * (i & 1 ? 1 : -1) * height) / (i >= P.sh ? 1.2 : 4);
      v.y += -0.3 + Math.max(0, hit.y) * 1.5 * height;
    }
    // Kolana uginają się pod ciałem, każde trochę inaczej.
    for (const i of [0, 1]) this.v[P.kn + i].addScaledVector(fwd, 0.9 + Math.random() * 1.1);
    this.acc = 0;
    this.time = 0;
    this.quiet = 0;
    this.propped = false;
    this.side = 0;
    this.settled = false;
  }

  update(dt: number): void {
    if (this.settled) return;
    this.acc = Math.min(this.acc + dt, 0.1);
    while (this.acc >= STEP) {
      this.acc -= STEP;
      this.step();
    }
    this.toBones();
  }

  private step(): void {
    const { x, old, v } = this;
    this.time += STEP;
    for (let i = 0; i < N; i++) {
      old[i].copy(x[i]);
      v[i].y -= GRAVITY * STEP;
      v[i].multiplyScalar(0.997);
      x[i].addScaledVector(v[i], STEP);
    }
    for (let n = 0; n < 2; n++) {
      for (let it = 0; it < 5; it++) this.solve();
      this.collide();
    }
    let fast = 0;
    for (let i = 0; i < N; i++) {
      v[i].copy(x[i]).sub(old[i]).divideScalar(STEP);
      const s = v[i].length();
      if (s > 9) v[i].multiplyScalar(9 / s);
      fast = Math.max(fast, s);
    }
    this.quiet = fast < 0.14 ? this.quiet + 1 : 0;
    this.propped = false;
    if (this.time > 0.6 && this.time < 3) {
      const neck = this.above(P.neck, 0.32), pelvis = this.above(P.pelvis, 0.3);
      if (neck && !pelvis) {
        // Siad: klatkę trzymają oba kolana, więc wolna droga prowadzi tylko do tyłu, na plecy.
        va.copy(x[P.pelvis]).multiplyScalar(2).sub(x[P.kn]).sub(x[P.kn + 1]).setY(0);
        if (va.lengthSq() < 1e-4) va.copy(this.push);
        va.normalize();
        const k = clamp((this.time - 0.6) * 24, 0, 13) * STEP;
        for (const i of TOP) v[i].addScaledVector(va, k);
      } else if (neck) {
        // Klęczące ciało najłatwiej przewrócić na bok, w stronę, w którą już się chyli.
        right.copy(x[P.hip + 1]).sub(x[P.hip]).setY(0).normalize();
        if (!this.side) this.side = right.dot(this.push) + right.dot(va.copy(x[P.neck]).sub(x[P.pelvis])) * 4 >= 0 ? 1 : -1;
        const k = clamp((this.time - 0.8) * 14, 0, 12) * this.side * STEP;
        for (const i of TOP) v[i].addScaledVector(this.push, 1.6 * STEP).addScaledVector(right, k);
        for (const i of BASE) v[i].addScaledVector(right, -k);
      }
      // Zadarta goleń: kolano prostuje się i stopa opada.
      let shin = false;
      for (let i = 0; i < 2; i++) {
        if (!this.above(P.an + i, 0.2)) continue;
        shin = true;
        fwd.copy(x[P.kn + i]).sub(x[P.hip + i]).setY(0).normalize();
        v[P.an + i].addScaledVector(fwd, 5 * STEP);
      }
      this.propped = pelvis;
      if (neck || pelvis || (shin && this.time < 2)) return;
    }
    // Tłumienie narasta, żeby ciało nie drżało po upadku.
    if (this.time > 0.9) for (const s of v) s.multiplyScalar(this.time > 1.3 ? 0.82 : 0.95);
    if ((this.quiet > 14 && this.time > 0.6) || this.time > (this.quiet ? 2 : 2.4)) this.settled = true;
  }

  /** Czy pod cząstką jest więcej niż `gap` wolnej przestrzeni. */
  private above(i: number, gap: number): boolean {
    ext.setScalar(RADIUS[i]);
    va.copy(this.x[i]);
    vb.copy(va).y -= gap;
    this.world.traceBox(va, vb, ext, SOLID_PLAYER, tr);
    return !tr.startSolid && tr.fraction >= 1;
  }

  private solve(): void {
    const { x } = this;
    for (const l of LINKS) {
      const a = x[l.a], b = x[l.b];
      va.copy(b).sub(a);
      const d = va.length() || 1e-5;
      if ((l.mode === Mode.min && d >= l.len) || (l.mode === Mode.max && d <= l.len)) continue;
      const wa = INV[l.a], wb = INV[l.b];
      va.multiplyScalar(((d - l.len) / d / (wa + wb)) * l.k);
      a.addScaledVector(va, wa);
      b.addScaledVector(va, -wb);
    }
    // Kolana zginają się tylko do przodu, a uda nie odchylają się daleko w tył.
    right.copy(x[P.hip + 1]).sub(x[P.hip]);
    up.copy(x[P.chest]).sub(x[P.pelvis]);
    fwd.crossVectors(up, right).normalize();
    for (let i = 0; i < 2; i++) {
      const hp = x[P.hip + i], kn = x[P.kn + i], an = x[P.an + i];
      const bend = (kn.x - (hp.x + an.x) / 2) * fwd.x + (kn.y - (hp.y + an.y) / 2) * fwd.y + (kn.z - (hp.z + an.z) / 2) * fwd.z;
      if (bend < 0.02) {
        const k = (0.02 - bend) * 0.4;
        kn.addScaledVector(fwd, k);
        an.addScaledVector(fwd, -k);
      }
      const back = (kn.x - hp.x) * fwd.x + (kn.y - hp.y) * fwd.y + (kn.z - hp.z) * fwd.z;
      if (back < -0.17) kn.addScaledVector(fwd, (-0.17 - back) * 0.5);
    }
    // Głowa nie przechodzi przez plecy ani mostek.
    vb.copy(x[P.neck]).sub(x[P.chest]).normalize();
    va.copy(x[P.head]).sub(x[P.neck]);
    const lift = va.dot(vb);
    if (lift < 0.09) x[P.head].addScaledVector(vb, (0.09 - lift) * 0.5);
  }

  private collide(): void {
    const { x, old } = this;
    for (let i = 0; i < N; i++) {
      ext.setScalar(RADIUS[i]);
      this.world.traceBox(old[i], x[i], ext, SOLID_PLAYER, tr);
      if (tr.startSolid) {
        // Dotyk powierzchni bywa liczony jako start w bryle: próba od wyższego punktu.
        va.copy(old[i]);
        va.y += 0.04;
        this.world.traceBox(va, x[i], ext, SOLID_PLAYER, tr);
        if (tr.startSolid) {
          x[i].copy(old[i]);
          continue;
        }
      }
      if (tr.fraction >= 1) continue;
      const n = vb.copy(tr.normal);
      vc.copy(tr.end);
      va.copy(x[i]).sub(vc);
      va.addScaledVector(n, -va.dot(n));
      // Tarcie: podeszwy trzymają mocniej niż tkanina.
      const grip = this.propped ? 0.98 : i >= P.an && i < P.front ? 0.5 : 0.8;
      va.multiplyScalar(grip);
      // Odbieramy też część ruchu wykonanego przed zderzeniem.
      vc.addScaledVector(n, 0.0005);
      up.copy(vc).add(va);
      this.world.traceBox(vc, up, ext, SOLID_PLAYER, tr);
      x[i].copy(tr.startSolid ? vc : tr.end);
    }
  }

  private toBones(): void {
    const { x, p, q } = this;
    right.copy(x[P.hip + 1]).sub(x[P.hip]);
    frame(va.copy(x[P.chest]).sub(x[P.pelvis]), right, q[B.pelvis]).multiply(PELVIS_INV);
    right.copy(x[P.sh + 1]).sub(x[P.sh]);
    frame(va.copy(x[P.neck]).sub(x[P.chest]), right, q[B.chest]).multiply(CHEST_INV);
    q[B.spine].copy(q[B.pelvis]).slerp(q[B.chest], 0.5);
    p[B.pelvis].copy(x[P.pelvis]);
    p[B.chest].copy(x[P.chest]);
    p[B.neck].copy(x[P.neck]);
    p[B.spine].copy(ORIGIN[B.spine]).sub(ORIGIN[B.pelvis]).applyQuaternion(q[B.pelvis]).add(p[B.pelvis]);
    // Głowa: najmniejszy obrót, który ustawia oś szyi, więc twarz nie przeskakuje.
    qa.copy(q[B.chest]).multiply(this.headRel);
    va.copy(HEAD_UP).applyQuaternion(qa).normalize();
    vb.copy(x[P.head]).sub(x[P.neck]).normalize();
    q[B.head].setFromUnitVectors(va, vb).multiply(qa);
    p[B.head].copy(x[P.head]).sub(va.copy(HEAD_OFF).applyQuaternion(q[B.head]));
    q[B.neck].copy(q[B.chest]).slerp(q[B.head], 0.5);
    for (let i = 0; i < 2; i++) {
      const s: Side = i ? 1 : -1;
      const b = sideBones(s);
      p[b.clav].copy(ORIGIN[b.clav]).sub(ORIGIN[B.chest]).applyQuaternion(q[B.chest]).add(p[B.chest]);
      q[b.clav].copy(q[B.chest]);
      this.limb(x[P.sh + i], x[P.el + i], x[P.ha + i], this.hinge[i], ARM_BIND[s], b.uarm, b.elbow, b.farm);
      p[b.hand].copy(x[P.ha + i]).sub(x[P.el + i]).setLength(FARM).add(x[P.el + i]);
      // Dłoń wiotczeje do przedłużenia przedramienia.
      this.handRel[i].slerp(qa.identity(), 0.04);
      q[b.hand].copy(q[b.farm]).multiply(this.handRel[i]);
      p[b.twist].copy(p[b.farm]);
      q[b.twist].copy(q[b.farm]);
      const hg = this.hinge[2 + i];
      this.limb(x[P.hip + i], x[P.kn + i], x[P.an + i], hg, LEG_BIND[s], b.thigh, b.knee, b.shin);
      p[b.foot].copy(x[P.an + i]);
      frame(va.copy(x[P.toe + i]).sub(x[P.an + i]), hg, q[b.foot]).multiply(this.footInv[i]);
      p[b.toe].copy(x[P.toe + i]);
      q[b.toe].copy(q[b.foot]);
    }
  }

  private limb(a: Vector3, m: Vector3, e: Vector3, hinge: Vector3, bind: { upper: Quaternion; lower: Quaternion }, up1: number, half: number, lo: number): void {
    const { p, q } = this;
    va.copy(m).sub(a);
    vb.copy(e).sub(m);
    vc.crossVectors(va, vb);
    const bend = vc.length() / (va.length() * vb.length() || 1);
    if (bend > 0.12) {
      vc.normalize();
      // Oś nie może nagle zmienić zwrotu przy przejściu przez wyprost.
      if (vc.dot(hinge) > -0.2) hinge.lerp(vc, clamp(bend, 0.1, 0.6)).normalize();
    }
    p[up1].copy(a);
    frame(va, hinge, q[up1]).multiply(bind.upper);
    p[lo].copy(m);
    p[half].copy(m);
    frame(vb, hinge, q[lo]).multiply(bind.lower);
    q[half].copy(q[up1]).slerp(q[lo], 0.5);
  }
}
