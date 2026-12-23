/** Modele zawodników: instancing części ciała + dwukostkowa IK rąk i nóg. ~20 draw calli na 10 postaci. */
import {
  BufferAttribute, BufferGeometry, CapsuleGeometry, Color, ConeGeometry, CylinderGeometry, DynamicDrawUsage, Group, InstancedMesh, Matrix4,
  MeshBasicMaterial, MeshStandardMaterial, Quaternion, SphereGeometry, Vector3, type Scene,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import type { LightVolume } from '../map/LightVolume';
import type { Team } from '../map/MapData';
import { SOLID_PLAYER, createTrace, type CollisionWorld } from '../physics/CollisionWorld';
import type { Combatant } from '../state/Combatant';
import { GUNS, isGun, isNade, type WeaponId } from '../weapons/WeaponDefs';
import { createWeaponModel, worldWeaponGeometry } from '../weapons/WeaponModels';
import { clamp, damp, lerp, wrapAngle } from './math';

type Part = 'torso' | 'head' | 'pelvis' | 'uarm' | 'farm' | 'thigh' | 'shin';
const PARTS: Part[] = ['torso', 'head', 'pelvis', 'uarm', 'farm', 'thigh', 'shin'];
const PAIRED = new Set<Part>(['uarm', 'farm', 'thigh', 'shin']);

const UARM = 0.29;
const FARM = 0.28;
const THIGH = 0.45;
const SHIN = 0.44;

const PALETTE: Record<Team, Record<string, number>> = {
  CT: { cloth: 0x3f6286, clothDark: 0x3a5675, vest: 0x1f2c3d, gear: 0x151c26, helmet: 0x2b4666, face: 0x1b2028, skin: 0xc99a74, boot: 0x17191d, glove: 0x20242a, accent: 0x7fb4e6 },
  T: { cloth: 0x7b3f2a, clothDark: 0x6d5a40, vest: 0x3a3020, gear: 0x241d14, helmet: 0xa8412e, face: 0xb9472f, skin: 0xb98660, boot: 0x2a2019, glove: 0x2e2822, accent: 0xf0b04a },
};

function tint(g: BufferGeometry, hex: number, k = 1): BufferGeometry {
  const c = new Color(hex).multiplyScalar(k);
  const n = g.getAttribute('position').count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new BufferAttribute(a, 3));
  g.deleteAttribute('uv');
  return g.index ? g.toNonIndexed() : g;
}
const rbox = (w: number, h: number, d: number, r: number, x: number, y: number, z: number): BufferGeometry =>
  new RoundedBoxGeometry(w, h, d, Math.max(w, h, d) > 0.26 ? 2 : 1, Math.min(r, w / 2.05, h / 2.05, d / 2.05)).translate(x, y, z);
const ball = (r: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1): BufferGeometry => new SphereGeometry(r, 12, 8).scale(sx, sy, sz).translate(x, y, z);
/** Kończyna rośnie w dół (−Y) od początku układu. */
const limb = (r: number, len: number, x = 0, z = 0, r2 = r): BufferGeometry => {
  const g = new CapsuleGeometry(r, len, 3, 9);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const t = clamp(0.5 - p.getY(i) / len, 0, 1);
    const k = lerp(1, r2 / r, t);
    p.setX(i, p.getX(i) * k);
    p.setZ(i, p.getZ(i) * k);
  }
  return g.translate(x, -len / 2, z);
};

function buildPart(part: Part, team: Team): BufferGeometry {
  const c = PALETTE[team];
  const g: BufferGeometry[] = [];
  const ct = team === 'CT';
  switch (part) {
    case 'torso':
      g.push(tint(rbox(0.34, 0.3, 0.21, 0.09, 0, 0.41, 0), c.cloth));
      g.push(tint(rbox(0.3, 0.28, 0.19, 0.08, 0, 0.16, 0), c.cloth, 0.9));
      g.push(tint(rbox(0.37, 0.36, 0.27, 0.06, 0, 0.35, -0.005), c.vest));
      g.push(tint(rbox(0.3, 0.05, 0.285, 0.02, 0, 0.47, -0.004), c.gear));
      for (const x of [-0.105, 0, 0.105]) g.push(tint(rbox(0.085, 0.125, 0.06, 0.018, x, 0.235, -0.145), ct ? 0x2b3c52 : 0x55452c));
      g.push(tint(rbox(0.24, 0.27, 0.09, 0.03, 0, 0.36, 0.155), ct ? 0x24344a : 0x4a3a26));
      for (const x of [-0.12, 0.12]) g.push(tint(rbox(0.06, 0.12, 0.25, 0.025, x, 0.53, 0), c.vest));
      for (const x of [-0.2, 0.2]) g.push(tint(ball(0.078, x, 0.495, 0, 1, 0.95, 1), c.cloth));
      g.push(tint(new CylinderGeometry(0.056, 0.066, 0.11, 12).translate(0, 0.575, -0.01), ct ? c.face : c.helmet));
      if (ct) g.push(tint(rbox(0.16, 0.045, 0.012, 0.004, 0, 0.42, 0.203), 0xdfe8f0));
      break;
    case 'head':
      g.push(tint(ball(0.105, 0, 0.005, 0, 0.88, 1.14, 1), c.face));
      if (ct) {
        g.push(tint(rbox(0.15, 0.042, 0.05, 0.018, 0, 0.02, -0.082), 0x0d1116));
        g.push(tint(rbox(0.125, 0.026, 0.02, 0.009, 0, 0.022, -0.103), c.accent));
        g.push(tint(new SphereGeometry(0.133, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.52).scale(0.96, 0.95, 1.06).translate(0, 0.03, 0.006), c.helmet));
        g.push(tint(new CylinderGeometry(0.133, 0.135, 0.022, 18).scale(0.98, 1, 1.09).translate(0, 0.028, 0.004), c.clothDark));
        for (const x of [-0.115, 0.115]) g.push(tint(rbox(0.035, 0.085, 0.07, 0.015, x, -0.012, 0.012), c.gear));
        g.push(tint(rbox(0.05, 0.035, 0.03, 0.008, 0, 0.115, -0.108), c.gear));
      } else {
        g.push(tint(rbox(0.128, 0.036, 0.03, 0.012, 0, 0.022, -0.086), c.skin));
        for (const x of [-0.031, 0.031]) g.push(tint(ball(0.0095, x, 0.024, -0.102), 0x140f0b));
        g.push(tint(ball(0.114, 0, 0.05, 0.006, 0.93, 0.92, 1.03), c.helmet));
        g.push(tint(new CylinderGeometry(0.114, 0.115, 0.026, 18).scale(0.955, 1, 1.05).translate(0, 0.056, 0.005), 0xe7dcc2));
        g.push(tint(new CylinderGeometry(0.086, 0.112, 0.085, 12).translate(0, -0.105, -0.004), c.helmet, 0.8));
        g.push(tint(rbox(0.1, 0.17, 0.03, 0.012, 0.02, -0.1, 0.115), c.helmet, 0.8));
      }
      break;
    case 'pelvis':
      g.push(tint(rbox(0.3, 0.19, 0.21, 0.07, 0, -0.01, 0), c.clothDark));
      g.push(tint(rbox(0.32, 0.05, 0.225, 0.02, 0, 0.07, 0), c.gear));
      g.push(tint(rbox(0.06, 0.09, 0.08, 0.015, -0.17, 0.02, 0.02), c.gear));
      break;
    case 'uarm':
      g.push(tint(limb(0.062, UARM, 0, 0, 0.05), c.cloth));
      g.push(tint(rbox(0.1, 0.05, 0.012, 0.004, 0, -0.1, -0.062), c.accent));
      g.push(tint(rbox(0.012, 0.05, 0.1, 0.004, 0.06, -0.1, 0), c.accent));
      g.push(tint(rbox(0.012, 0.05, 0.1, 0.004, -0.06, -0.1, 0), c.accent));
      break;
    case 'farm':
      g.push(tint(limb(0.05, FARM - 0.05, 0, 0, 0.038), c.cloth, 0.92));
      g.push(tint(rbox(0.075, 0.08, 0.075, 0.02, 0, -0.01, 0.01), c.gear));
      g.push(tint(rbox(0.066, 0.105, 0.075, 0.026, 0, -FARM, 0), c.glove));
      break;
    case 'thigh':
      g.push(tint(limb(0.088, THIGH, 0, 0, 0.064), c.clothDark));
      g.push(tint(rbox(0.05, 0.13, 0.11, 0.02, 0.08, -0.17, 0), c.clothDark, 0.8));
      break;
    case 'shin':
      g.push(tint(limb(0.064, SHIN - 0.04, 0, 0, 0.05), c.clothDark, 0.94));
      g.push(tint(rbox(0.1, 0.12, 0.07, 0.025, 0, -0.005, -0.045), c.gear));
      g.push(tint(limb(0.056, 0.13, 0, 0).translate(0, -SHIN + 0.13, 0.004), c.boot));
      g.push(tint(rbox(0.1, 0.085, 0.27, 0.03, 0, -SHIN + 0.0, -0.058), c.boot));
      break;
  }
  return mergeGeometries(g, false)!;
}

interface Anim {
  phase: number;
  move: number;
  legYaw: number;
  fallDir: Vector3 | null;
  fallRoll: number;
  weapon: WeaponId;
  shots: number;
  shotAt: number;
  hitAt: number;
  /** Wylot lufy i okno wyrzutowe w świecie, z ostatniej klatki. */
  muzzle: Vector3;
  eject: Vector3;
}

interface HandPoints {
  right: Vector3;
  left: Vector3 | null;
  muzzle: Vector3;
  eject: Vector3;
}

const CAP = 10;
const m = new Matrix4();
const root = new Matrix4();
const q = new Quaternion();
const q2 = new Quaternion();
const p0 = new Vector3();
const p1 = new Vector3();
const p2 = new Vector3();
const dir = new Vector3();
const ONE = new Vector3(1, 1, 1);
const DOWN = new Vector3(0, -1, 0);
const UP = new Vector3(0, 1, 0);

export class CharacterRenderer {
  private readonly meshes = {} as Record<Team, Record<Part, InstancedMesh>>;
  private readonly guns = new Map<WeaponId, InstancedMesh>();
  private readonly hands = new Map<WeaponId, HandPoints>();
  private readonly anim = new Map<number, Anim>();
  private readonly marker: InstancedMesh;
  private readonly counts = new Map<InstancedMesh, number>();
  private readonly gunMat: MeshStandardMaterial;

  constructor(
    private readonly scene: Scene,
    volume: LightVolume,
    private readonly world: CollisionWorld,
  ) {
    const mat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.02 });
    volume.patch(mat, true);
    this.gunMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.35 });
    volume.patch(this.gunMat, true);
    const group = new Group();
    for (const team of ['T', 'CT'] as Team[]) {
      this.meshes[team] = {} as Record<Part, InstancedMesh>;
      for (const part of PARTS) {
        const mesh = this.instanced(buildPart(part, team), mat, PAIRED.has(part) ? CAP * 2 : CAP);
        this.meshes[team][part] = mesh;
        group.add(mesh);
      }
    }
    for (const id of [...Object.keys(GUNS), 'knife', 'he', 'flash', 'smoke', 'c4'] as WeaponId[]) {
      const mesh = this.instanced(worldWeaponGeometry(id), this.gunMat, 24);
      this.guns.set(id, mesh);
      group.add(mesh);
      const w = createWeaponModel(id);
      this.hands.set(id, { right: w.right, left: w.leftStyle === 'none' ? null : w.left, muzzle: w.muzzle, eject: w.eject });
    }
    const cone = new ConeGeometry(0.09, 0.14, 4).rotateX(Math.PI);
    this.marker = new InstancedMesh(cone, new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, depthTest: false, fog: false }), CAP);
    this.marker.frustumCulled = false;
    this.marker.renderOrder = 20;
    group.add(this.marker);
    scene.add(group);
  }

  private instanced(g: BufferGeometry, mat: MeshStandardMaterial, cap: number): InstancedMesh {
    const im = new InstancedMesh(g, mat, cap);
    im.instanceMatrix.setUsage(DynamicDrawUsage);
    im.castShadow = true;
    im.receiveShadow = true;
    im.frustumCulled = false;
    im.count = 0;
    return im;
  }

  begin(): void {
    this.counts.clear();
  }

  private put(mesh: InstancedMesh, mat: Matrix4): void {
    const i = this.counts.get(mesh) ?? 0;
    if (i >= mesh.instanceMatrix.count) return;
    mesh.setMatrixAt(i, mat);
    this.counts.set(mesh, i + 1);
  }

  end(): void {
    const all: InstancedMesh[] = [this.marker, ...this.guns.values()];
    for (const t of ['T', 'CT'] as Team[]) all.push(...Object.values(this.meshes[t]));
    for (const mesh of all) {
      const n = this.counts.get(mesh) ?? 0;
      mesh.count = n;
      mesh.visible = n > 0;
      if (n) mesh.instanceMatrix.needsUpdate = true;
    }
  }

  /** Broń leżąca na ziemi, granat w locie albo podłożona bomba. */
  putWeapon(id: WeaponId, mat: Matrix4): void {
    this.put(this.guns.get(id)!, mat);
  }

  putMarker(pos: Vector3, color: number, bob: number): void {
    const i = this.counts.get(this.marker) ?? 0;
    m.compose(p0.copy(pos).setY(pos.y + bob), q.identity(), ONE);
    this.marker.setColorAt(i, tmpColor.setHex(color));
    if (this.marker.instanceColor) this.marker.instanceColor.needsUpdate = true;
    this.put(this.marker, m);
  }

  onDeath(c: Combatant, hit: Vector3): void {
    const a = this.state(c);
    // Upadek w stronę impetu, ale nie w ścianę.
    const base = Math.atan2(hit.x, hit.z);
    let best: Vector3 | null = null;
    let bestScore = -1;
    for (let i = 0; i < 8; i++) {
      const ang = base + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 4);
      const d = new Vector3(Math.sin(ang), 0, Math.cos(ang));
      p0.copy(c.body.pos).setY(c.body.pos.y + 0.5);
      p1.copy(p0).addScaledVector(d, 1.8);
      this.world.raycast(p0, p1, SOLID_PLAYER, trace);
      const score = trace.fraction - i * 0.09;
      if (score > bestScore) {
        bestScore = score;
        best = d;
      }
    }
    a.fallDir = best;
    a.fallRoll = (Math.random() - 0.5) * 0.9;
  }

  reset(): void {
    this.anim.clear();
  }

  muzzle(c: Combatant): Vector3 {
    return this.state(c).muzzle;
  }
  eject(c: Combatant): Vector3 {
    return this.state(c).eject;
  }

  hurt(c: Combatant, now: number): void {
    this.state(c).hitAt = now;
  }

  private state(c: Combatant): Anim {
    let a = this.anim.get(c.id);
    if (!a) {
      a = { phase: Math.random() * 6, move: 0, legYaw: 0, fallDir: null, fallRoll: 0, weapon: c.arms.active, shots: c.arms.shots, shotAt: -10, hitAt: -10, muzzle: new Vector3(), eject: new Vector3() };
      a.muzzle.copy(c.body.pos).setY(c.body.pos.y + 1.4);
      a.eject.copy(a.muzzle);
      this.anim.set(c.id, a);
    }
    return a;
  }

  draw(c: Combatant, pos: Vector3, height: number, now: number, dt: number): void {
    const a = this.state(c);
    const set = this.meshes[c.team];
    const dead = !c.alive;
    const ft = dead ? clamp((now - c.diedAt) / 0.62, 0, 1) : 0;
    const fall = ft * ft * (1.9 - 0.9 * ft);
    const duck = dead ? 0 : c.body.duck;

    // Korzeń: pozycja stóp + obrót; po śmierci obrót wokół stóp w stronę impetu.
    q.setFromAxisAngle(UP, c.yaw);
    if (dead && a.fallDir) {
      dir.crossVectors(UP, a.fallDir).normalize();
      q2.setFromAxisAngle(dir, fall * (Math.PI / 2 - 0.02));
      q.premultiply(q2);
      p0.copy(pos);
      p0.y += 0.13 * fall;
      p0.addScaledVector(a.fallDir, -0.35 * fall);
    } else p0.copy(pos);
    root.compose(p0, q, ONE);

    const vx = dead ? 0 : c.body.vel.x;
    const vz = dead ? 0 : c.body.vel.z;
    const sin = Math.sin(c.yaw);
    const cos = Math.cos(c.yaw);
    const side = vx * cos - vz * sin;
    const fwd = -vx * sin - vz * cos;
    const speed = Math.hypot(side, fwd);
    a.move = damp(a.move, clamp(speed / 5.4, 0, 1), 12, dt);
    a.phase += dt * (4 + speed * 1.75) * (speed > 0.3 ? 1 : 0);
    const air = !dead && !c.body.onGround ? 1 : 0;

    const h = dead ? 1.83 : height;
    const hipY = h * 0.53 - 0.1 * duck - Math.abs(Math.sin(a.phase)) * 0.025 * a.move + 0.02;
    const lean = 0.03 + 0.1 * duck + 0.05 * a.move * Math.sign(fwd || 1) * (fwd > -0.5 ? 1 : -0.4);
    const bobX = Math.sin(a.phase) * 0.018 * a.move;
    const hip = v.hip.set(bobX, hipY, 0.03 * duck);
    const flinch = Math.max(0, 1 - (now - a.hitAt) / 0.18) * 0.06;
    const neck = v.neck.set(bobX * 0.4, h - 0.31, -lean + flinch);

    // Miednica i tors
    a.legYaw = damp(a.legYaw, speed > 0.5 ? clamp(wrapAngle(Math.atan2(-side, Math.abs(fwd) + 0.001)) * (fwd >= -0.2 ? 1 : -1), -0.9, 0.9) : 0, 10, dt);
    q.setFromAxisAngle(UP, a.legYaw * 0.6);
    this.putPart(set.pelvis, hip, q);
    dir.copy(neck).sub(hip);
    const tl = dir.length();
    q.setFromUnitVectors(UP, dir.normalize());
    q2.setFromAxisAngle(UP, dead ? a.fallRoll : 0);
    q.multiply(q2);
    m.compose(hip, q, scaleV.set(1, tl / 0.57, 1));
    m.premultiply(root);
    this.put(set.torso, m);

    // Głowa zgodna z hitboxem
    const headAt = v.head.set(bobX * 0.3, h - 0.16, -(0.06 + 0.1 * duck) + flinch * 1.4);
    q.setFromAxisAngle(RIGHT, dead ? -0.3 * fall : c.pitch * 0.75);
    this.putPart(set.head, headAt, q);

    // Nogi
    const stride = Math.min(0.36, speed * 0.072);
    const nx = speed > 0.1 ? side / speed : 0;
    const nz = speed > 0.1 ? -fwd / speed : -1;
    for (const s of [-1, 1] as const) {
      const ph = a.phase + (s > 0 ? Math.PI : 0);
      const sw = Math.cos(ph) * stride * a.move;
      const lift = Math.max(0, Math.sin(ph)) * 0.15 * a.move;
      const hj = p1.set(hip.x + s * 0.1, hip.y - 0.05, hip.z);
      const foot = v.foot.set(s * 0.12 + nx * sw, 0.05 + lift, nz * sw + (s < 0 ? -0.14 : 0.1) * Math.max(duck, 0.35 * (1 - a.move)));
      if (air) foot.set(s * 0.13, 0.2 + (s > 0 ? 0.1 : 0), s > 0 ? 0.1 : -0.15);
      if (dead) foot.set(s * (0.13 + 0.1 * fall), 0.06 + (s > 0 ? 0.12 * fall : 0), s > 0 ? -0.12 * fall : 0);
      this.limb2(set.thigh, set.shin, hj, foot, THIGH, SHIN, v.pole.set(s * 0.12, 0, -1));
    }

    // Broń i ręce
    const sy = h - 0.37;
    const id = c.arms.active;
    if (a.shots !== c.arms.shots) {
      if (c.arms.shots > a.shots) a.shotAt = now;
      a.shots = c.arms.shots;
    }
    const kick = Math.max(0, 1 - (now - a.shotAt) / 0.09) * 0.035;
    const pitch = dead ? 0 : c.pitch;
    const pts = this.hands.get(id)!;
    const gun = isGun(id);
    const pistolish = gun && GUNS[id].slot === 'secondary';
    const draw = clamp((now - c.arms.drawStart) / 0.35, 0, 1);
    let gx = 0.1;
    let gy = -0.13;
    let gz = -0.3;
    if (pistolish) [gx, gy, gz] = [0.02, -0.02, -0.47];
    else if (id === 'knife') [gx, gy, gz] = [0.16, -0.14, -0.4];
    else if (isNade(id)) [gx, gy, gz] = c.arms.nadeState === 1 ? [0.24, 0.16, 0.05] : [0.16, -0.18, -0.34];
    else if (id === 'c4') [gx, gy, gz] = [0.0, -0.3, -0.36];
    const wq = v.wq.setFromAxisAngle(RIGHT, pitch * 0.92 - (1 - draw) * 0.7);
    if (id === 'knife') wq.multiply(q2.setFromAxisAngle(RIGHT, 0.35));
    const wp = v.wp.set(gx, gy, gz + kick).applyQuaternion(q2.setFromAxisAngle(RIGHT, pitch * 0.92));
    wp.x += bobX;
    wp.y += sy - (1 - draw) * 0.12 + Math.sin(a.phase * 2) * 0.012 * a.move;
    wp.z += -lean;
    if (!dead) {
      m.compose(wp, wq, ONE);
      m.premultiply(root);
      a.muzzle.copy(pts.muzzle).applyMatrix4(m);
      a.eject.copy(pts.eject).applyMatrix4(m);
      if (!(isNade(id) && now - c.arms.nadeThrownAt < 0.4)) this.put(this.guns.get(id)!, m);
    }
    const reload = c.arms.reloadEnd > 0 ? clamp((now - c.arms.reloadStart) / (c.arms.reloadEnd - c.arms.reloadStart), 0, 1) : 0;
    for (const s of [-1, 1] as const) {
      const sh = p1.set(s * 0.2 + bobX, sy + 0.02, -lean * 0.9);
      const hand = v.foot;
      if (dead) hand.set(s * (0.3 + 0.28 * fall), sy - 0.35 + 0.5 * fall * (s > 0 ? 1 : 0.3), -0.18 + 0.1 * fall);
      else if (s > 0) hand.copy(pts.right).applyQuaternion(wq).add(wp).add(p2.set(0.02, -0.01, 0.03));
      else if (pts.left) {
        hand.copy(pts.left).applyQuaternion(wq).add(wp).add(p2.set(-0.01, -0.025, 0.02));
        if (reload > 0) {
          const k = Math.sin(clamp(reload * 1.2, 0, 1) * Math.PI);
          hand.lerp(p2.set(-0.12, sy - 0.42, -0.2), k * 0.8);
        }
      } else hand.set(-0.24, sy - 0.34 + Math.cos(a.phase) * 0.04 * a.move, -0.24 + Math.sin(a.phase) * 0.1 * a.move);
      this.limb2(set.uarm, set.farm, sh, hand, UARM, FARM, v.pole.set(s * 0.65, -1, 0.35));
    }
  }

  private putPart(mesh: InstancedMesh, at: Vector3, rot: Quaternion): void {
    m.compose(at, rot, ONE);
    m.premultiply(root);
    this.put(mesh, m);
  }

  /** Dwukostkowa IK z kierunkiem łokcia/kolana. */
  private limb2(upper: InstancedMesh, lower: InstancedMesh, a: Vector3, target: Vector3, la: number, lb: number, pole: Vector3): void {
    const d = ik.d.copy(target).sub(a);
    let len = d.length();
    const max = (la + lb) * 0.998;
    if (len > max) {
      d.multiplyScalar(max / len);
      len = max;
    }
    if (len < 0.05) d.set(0, -0.05, 0);
    const n = ik.n.copy(d).normalize();
    const proj = (la * la - lb * lb + len * len) / (2 * Math.max(0.05, len));
    const h = Math.sqrt(Math.max(0, la * la - proj * proj));
    const perp = ik.p.copy(pole).addScaledVector(n, -pole.dot(n)).normalize();
    const mid = ik.m.copy(a).addScaledVector(n, proj).addScaledVector(perp, h);
    const end = ik.e.copy(a).add(d);
    q.setFromUnitVectors(DOWN, ik.t.copy(mid).sub(a).normalize());
    this.putPart(upper, a, q);
    q.setFromUnitVectors(DOWN, ik.t.copy(end).sub(mid).normalize());
    this.putPart(lower, mid, q);
  }

  dispose(): void {
    this.scene.remove(this.marker);
  }
}

const RIGHT = new Vector3(1, 0, 0);
const scaleV = new Vector3();
const tmpColor = new Color();
const trace = createTrace();
const v = {
  hip: new Vector3(), neck: new Vector3(), head: new Vector3(), foot: new Vector3(), pole: new Vector3(), wp: new Vector3(), wq: new Quaternion(),
};
const ik = { d: new Vector3(), n: new Vector3(), p: new Vector3(), m: new Vector3(), e: new Vector3(), t: new Vector3() };
