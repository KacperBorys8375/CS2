/** Broń i ręce w pierwszej osobie: w pełni proceduralne animacje na sprężynach. */
import { AdditiveBlending, Group, Matrix4, Mesh, MeshBasicMaterial, PlaneGeometry, Quaternion, Vector3, type Scene } from 'three';
import { DEG, clamp, damp, lerp, smoothstep } from '../engine/math';
import type { Team } from '../map/MapData';
import { createPuffTexture } from '../map/Textures';
import type { Combatant } from '../state/Combatant';
import { DRAW_OTHER, GUNS, isGun, isNade, type WeaponId } from './WeaponDefs';
import { createHand, createWeaponModel, type WeaponModel } from './WeaponModels';

export const SLEEVES: Record<Team, { sleeve: number; glove: number }> = {
  CT: { sleeve: 0x36516f, glove: 0x3a3e44 },
  T: { sleeve: 0x7a4f33, glove: 0x4a4238 },
};

interface Loaded {
  id: WeaponId;
  model: WeaponModel;
  root: Group;
}

class Spring {
  v = 0;
  x = 0;
  constructor(private readonly k: number, private readonly c: number) {}
  kick(a: number): void {
    this.v += a;
  }
  step(dt: number): number {
    // Podkroki — stabilność przy niskim FPS.
    const n = Math.ceil(dt / 0.008);
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (-this.k * this.x - this.c * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

const REST: Record<string, { pos: [number, number, number]; rot: [number, number, number] }> = {
  rifle: { pos: [0.118, -0.158, -0.36], rot: [0.012, 0.05, 0] },
  sniper: { pos: [0.122, -0.172, -0.34], rot: [0.012, 0.05, 0] },
  smg: { pos: [0.112, -0.15, -0.4], rot: [0.015, 0.05, 0] },
  pistol: { pos: [0.098, -0.128, -0.43], rot: [0.015, 0.05, 0] },
  knife: { pos: [0.13, -0.13, -0.31], rot: [0.55, 0.45, -0.25] },
  nade: { pos: [0.12, -0.125, -0.31], rot: [0.1, 0.1, -0.1] },
  c4: { pos: [0.02, -0.16, -0.34], rot: [0.62, 0, 0] },
};

const bump = (t: number, a: number, b: number, c: number, d: number): number => smoothstep(a, b, t) * (1 - smoothstep(c, d, t));

export class Viewmodel {
  /** Pozycje spoczynkowe — wystawione, żeby dało się je stroić z konsoli. */
  readonly rest = REST;
  readonly root = new Group();
  private readonly cache = new Map<WeaponId, Loaded>();
  private current: Loaded | null = null;
  private team: Team | null = null;
  private readonly right = new Group();
  private readonly left = new Group();
  private readonly flash: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private flashUntil = 0;

  private readonly kickZ = new Spring(420, 30);
  private readonly kickR = new Spring(330, 24);
  private readonly kickRoll = new Spring(260, 20);
  private readonly dip = new Spring(170, 17);
  private swayX = 0;
  private swayY = 0;
  private bobPhase = 0;
  private bobAmp = 0;
  private lastShots = -1;
  private shotAt = -10;
  private side = 1;
  private lastSwing = -10;
  private inspectAt = -10;
  private crouch = 0;
  private time = 0;

  constructor(scene: Scene) {
    scene.add(this.root);
    this.root.add(this.right, this.left);
    this.flash = new Mesh(
      new PlaneGeometry(0.22, 0.22),
      new MeshBasicMaterial({ map: createPuffTexture('flash'), transparent: true, blending: AdditiveBlending, depthWrite: false, depthTest: false }),
    );
    this.flash.visible = false;
    this.flash.renderOrder = 5;
    this.root.add(this.flash);
  }

  private setTeam(team: Team): void {
    if (this.team === team) return;
    this.team = team;
    const s = SLEEVES[team];
    this.right.clear();
    this.left.clear();
    this.right.add(createHand(1, s.glove, s.sleeve));
    this.left.add(createHand(-1, s.glove, s.sleeve));
  }

  private load(id: WeaponId): Loaded {
    let l = this.cache.get(id);
    if (!l) {
      const model = createWeaponModel(id);
      const root = new Group();
      root.add(model.body, model.mag, model.slide);
      l = { id, model, root };
      this.cache.set(id, l);
    }
    return l;
  }

  /** Buduje wszystkie modele z góry, żeby pierwsza zmiana broni nie przycięła gry. */
  preload(): void {
    for (const id of [...Object.keys(GUNS), 'knife', 'he', 'flash', 'smoke', 'c4'] as WeaponId[]) {
      const l = this.load(id);
      l.root.visible = false;
      this.root.add(l.root);
    }
  }

  inspect(): void {
    this.inspectAt = this.time;
  }
  land(speed: number): void {
    this.dip.kick(-Math.min(1.6, speed * 0.16));
  }
  jump(): void {
    this.dip.kick(-0.5);
  }

  /** Pozycja wylotu lufy w układzie kamery (punkt startu smugaczy). */
  muzzle(out: Vector3): Vector3 {
    if (!this.current) return out.set(0.1, -0.1, -0.6);
    return out.copy(this.current.model.muzzle).applyMatrix4(this.current.root.matrix).applyMatrix4(this.root.matrix);
  }
  ejectPort(out: Vector3): Vector3 {
    if (!this.current) return out.set(0.1, -0.1, -0.3);
    return out.copy(this.current.model.eject).applyMatrix4(this.current.root.matrix).applyMatrix4(this.root.matrix);
  }

  update(c: Combatant, now: number, dt: number, mouse: { x: number; y: number }, viewPunch: { yaw: number; pitch: number }): void {
    this.time = now;
    this.setTeam(c.team);
    const a = c.arms;
    const id = a.active;
    if (this.current?.id !== id) {
      if (this.current) this.current.root.visible = false;
      this.current = this.load(id);
      this.current.root.visible = true;
      if (!this.current.root.parent) this.root.add(this.current.root);
      this.lastShots = a.shots;
      this.inspectAt = -10;
    }
    const { model, root } = this.current;
    const gun = isGun(id) ? GUNS[id] : null;
    const kind = gun ? gun.kind : isNade(id) ? 'nade' : id;
    const rest = REST[kind];
    const pos = root.position.set(...rest.pos);
    let [rx, ry, rz] = rest.rot;
    this.root.visible = a.zoom === 0;

    // --- bujanie, bezwładność, oddech ---
    const speed = Math.hypot(c.body.vel.x, c.body.vel.z);
    const target = c.body.onGround ? clamp(speed / 6, 0, 1) : 0;
    this.bobAmp = damp(this.bobAmp, target, 9, dt);
    this.bobPhase += dt * (4.5 + speed * 1.05);
    const bs = Math.sin(this.bobPhase);
    const bc = Math.cos(this.bobPhase);
    pos.x += bs * 0.0085 * this.bobAmp;
    pos.y -= Math.abs(bc) * 0.0095 * this.bobAmp;
    pos.z += this.bobAmp * 0.012;
    rz += bs * 0.018 * this.bobAmp;
    rx -= Math.abs(bc) * 0.012 * this.bobAmp;
    pos.y += Math.sin(now * 1.55) * 0.0016;
    pos.x += Math.sin(now * 0.8) * 0.0011;
    this.swayX = damp(this.swayX, clamp(mouse.x * 0.0011, -0.055, 0.055), 11, dt);
    this.swayY = damp(this.swayY, clamp(mouse.y * 0.0011, -0.045, 0.045), 11, dt);
    pos.x -= this.swayX * 0.5;
    pos.y += this.swayY * 0.45;
    ry += this.swayX * 0.9;
    rx -= this.swayY * 0.8;
    rz -= this.swayX * 0.7;
    this.crouch = damp(this.crouch, c.body.duck, 10, dt);
    pos.x -= this.crouch * 0.008;
    pos.y += this.crouch * 0.006;
    rz += this.crouch * 0.045;
    const dip = this.dip.step(dt);
    pos.y += dip * 0.6;
    rx += dip * 0.9;
    if (!c.body.onGround) pos.y -= clamp(c.body.vel.y * 0.0022, -0.018, 0.018);

    // --- strzał ---
    if (gun && a.shots !== this.lastShots) {
      if (this.lastShots >= 0 && a.shots > this.lastShots) {
        const heavy = gun.kind === 'sniper' ? 2.5 : gun.id === 'deagle' ? 2.3 : gun.kind === 'pistol' ? 1.35 : gun.kind === 'smg' ? 0.7 : 1;
        this.kickZ.kick(0.72 * heavy);
        this.kickR.kick((gun.kind === 'pistol' ? 2.6 : 1.05) * heavy);
        this.side = -this.side;
        this.kickRoll.kick((Math.random() - 0.5) * 1.8 * heavy);
        this.shotAt = now;
        const scale = gun.silenced ? 0.35 : gun.kind === 'sniper' ? 1.6 : gun.id === 'deagle' ? 1.35 : gun.kind === 'pistol' ? 0.95 : 1.1;
        this.flash.scale.setScalar(scale * (0.8 + Math.random() * 0.5));
        this.flash.rotation.z = Math.random() * 7;
        this.flashUntil = now + 0.035;
      }
      this.lastShots = a.shots;
      this.inspectAt = -10;
    }
    pos.z += this.kickZ.step(dt) * 0.6;
    rx += this.kickR.step(dt) * 0.55;
    rz += this.kickRoll.step(dt) * 0.35;
    // Lufa faktycznie wskazuje tam, gdzie lecą kule (nadwyżka odrzutu ponad ruch kamery).
    rx += (a.punch.pitch - viewPunch.pitch) * DEG * 0.7;
    ry -= (a.punch.yaw - viewPunch.yaw) * DEG * 0.7;

    // --- domyślny układ rąk ---
    model.mag.position.set(0, 0, 0);
    model.mag.rotation.set(0, 0, 0);
    model.mag.visible = true;
    model.slide.position.set(0, 0, 0);
    model.slide.rotation.set(0, 0, 0);
    model.body.visible = true;
    rightHand(this.right, model, id);
    leftHand(this.left, model);
    this.left.visible = model.leftStyle !== 'none';
    const since = now - this.shotAt;
    if (gun && gun.kind !== 'sniper') {
      const k = since < 0.09 ? Math.sin(clamp(since / 0.09, 0, 1) * Math.PI) : 0;
      const g = a.primary?.id === id ? a.primary : a.secondary;
      const locked = gun.kind === 'pistol' && g?.ammo === 0 && a.reloadEnd === 0;
      model.slide.position.z = model.travel * (locked ? 0.9 : k);
    }

    // --- wyciąganie ---
    const drawLen = gun ? gun.draw : DRAW_OTHER;
    const dt01 = clamp((now - a.drawStart) / (drawLen * 0.75), 0, 1);
    if (dt01 < 1) {
      const e = 1 - Math.pow(1 - dt01, 3);
      const k = 1 - e;
      const over = Math.sin(dt01 * Math.PI) * 0.03;
      pos.y -= k * 0.24;
      pos.z += k * 0.06;
      rx -= k * 0.95 - over;
      rz += k * 0.5;
      ry += k * 0.35;
      if (gun && gun.kind !== 'pistol') model.slide.position.z = Math.max(model.slide.position.z, model.travel * bump(dt01, 0.55, 0.72, 0.8, 0.92));
    }

    // --- rygiel AWP po strzale ---
    if (gun?.kind === 'sniper' && since < 1.35 && since > 0.2) {
      const t = (since - 0.2) / 1.1;
      const lift = bump(t, 0.05, 0.2, 0.75, 0.92);
      const pull = bump(t, 0.22, 0.42, 0.5, 0.72);
      model.slide.rotation.z = lift * 0.95;
      model.slide.position.z = pull * model.travel;
      model.slide.position.y = lift * 0.012;
      rz += bump(t, 0.02, 0.2, 0.75, 0.98) * 0.16;
      rx += bump(t, 0.02, 0.2, 0.75, 0.98) * 0.05;
      const h = bump(t, 0.0, 0.15, 0.8, 1);
      this.right.position.lerp(v1.set(0.03, 0.045 + lift * 0.02, -0.01 + pull * model.travel), h);
    }

    // --- przeładowanie ---
    if (gun && a.reloadEnd > 0) {
      const t = clamp((now - a.reloadStart) / (a.reloadEnd - a.reloadStart), 0, 1);
      const tilt = bump(t, 0.03, 0.16, 0.8, 0.97);
      rz += tilt * (gun.kind === 'pistol' ? -0.35 : -0.42);
      rx += tilt * (gun.kind === 'pistol' ? 0.34 : 0.2);
      ry += tilt * 0.12;
      pos.y += tilt * 0.018;
      pos.x -= tilt * 0.02;
      const out = smoothstep(0.17, 0.34, t);
      const back = smoothstep(0.46, 0.63, t);
      const off = out * (1 - back);
      const seat = bump(t, 0.6, 0.64, 0.66, 0.72);
      model.mag.position.set(-0.05 * off, -0.3 * off + seat * 0.004, 0.06 * off);
      model.mag.rotation.x = off * 0.5;
      model.mag.visible = !(t > 0.36 && t < 0.45);
      this.dip.kick(seat * dt * 5);
      // Lewa ręka: chwyta magazynek, wyjmuje, wraca z nowym, potem odciąga zamek.
      const magHand = v1.set(-0.004, gun.kind === 'pistol' ? -0.13 : -0.135, gun.kind === 'pistol' ? 0.03 : -0.1).add(model.mag.position);
      const reach = bump(t, 0.05, 0.16, 0.68, 0.78);
      this.left.position.lerp(magHand, reach);
      const bolt = bump(t, 0.74, 0.81, 0.9, 0.98);
      const rack = bump(t, 0.8, 0.86, 0.89, 0.92);
      const boltAt = v2.set(gun.kind === 'pistol' ? 0 : 0.012, gun.kind === 'pistol' ? 0.055 : 0.075, gun.kind === 'pistol' ? 0.02 : -0.09);
      boltAt.z += rack * model.travel;
      this.left.position.lerp(boltAt, bolt * 0.9);
      model.slide.position.z = Math.max(model.slide.position.z, rack * model.travel);
      this.left.visible = true;
    }

    // --- nóż ---
    if (id === 'knife') {
      if (a.knifeSwing !== this.lastSwing) {
        this.lastSwing = a.knifeSwing;
        this.side = -this.side;
      }
      const t = (now - a.knifeSwing) / (a.knifeStab ? 0.55 : 0.36);
      if (t >= 0 && t < 1) {
        if (a.knifeStab) {
          const w = bump(t, 0, 0.22, 0.24, 0.4);
          const s = bump(t, 0.24, 0.4, 0.5, 1);
          pos.z += w * 0.08 - s * 0.25;
          pos.y += w * 0.03 + s * 0.035;
          pos.x -= s * 0.07;
          rx += w * 0.12 - s * 0.3;
          ry -= s * 0.1;
        } else {
          const s = Math.sin(smoothstep(0, 1, t) * Math.PI);
          const sweep = lerp(1, -1, smoothstep(0.05, 0.6, t)) * this.side;
          // Ręka jest na sztywno z nożem, więc tor cięcia robi pozycja, a obrót tylko go podkreśla.
          pos.x += sweep * 0.15 * s - 0.07 * s;
          pos.z -= s * 0.12;
          pos.y += s * 0.045 + this.side * sweep * 0.03 * s;
          ry -= sweep * 0.45 * s;
          rz += this.side * 0.4 * s;
          rx -= s * 0.12;
        }
      }
    }

    // --- granaty ---
    if (isNade(id)) {
      if (a.nadeState === 1) {
        const t = clamp((now - a.nadePullAt) / 0.32, 0, 1);
        const w = smoothstep(0.3, 1, t);
        this.left.visible = t < 0.95;
        this.left.position.set(-0.05 - w * 0.2, 0.0 - w * 0.12, 0.02);
        const low = a.nadePower < 0.5 ? 1 : 0;
        pos.y += w * (low ? -0.05 : 0.055);
        pos.z += w * 0.07;
        rx += w * (low ? -0.4 : 0.55);
        pos.x += w * 0.02 + Math.sin(now * 38) * 0.0006;
      }
      const th = (now - a.nadeThrownAt) / 0.4;
      if (th >= 0 && th < 1) {
        const s = smoothstep(0, 0.35, th);
        pos.z -= s * 0.22 - th * 0.1;
        pos.y += Math.sin(s * Math.PI) * 0.08 - th * 0.25;
        rx -= s * 1.1;
        model.body.visible = false;
      }
    }

    // --- C4 ---
    if (id === 'c4' && c.planting > 0) {
      const press = Math.abs(Math.sin(c.planting * 9));
      this.right.position.set(0.03 + Math.sin(c.planting * 5) * 0.02, 0.07 - press * 0.02, 0.035);
      this.right.rotation.set(-0.9, 0, -0.5);
      pos.y += 0.03;
      rx += 0.12;
    }
    if (c.defusing > 0) pos.y -= 0.2;

    // --- inspekcja (F) ---
    const it = (now - this.inspectAt) / 3.2;
    if (it >= 0 && it < 1 && a.reloadEnd === 0) {
      const k = bump(it, 0, 0.2, 0.8, 1);
      const roll = Math.sin(it * Math.PI * 2);
      ry += k * (0.75 + roll * 0.25);
      rz += k * (0.55 * roll + 0.15);
      rx += k * 0.28;
      pos.x -= k * 0.05;
      pos.y += k * 0.035;
      this.left.visible = this.left.visible && k < 0.15;
    }

    root.rotation.set(rx, ry, rz, 'YXZ');
    root.updateMatrix();
    this.root.updateMatrix();

    // Ręce są pozycjonowane w układzie broni.
    for (const h of [this.right, this.left]) {
      h.updateMatrix();
      m1.multiplyMatrices(root.matrix, h.matrix);
      m1.decompose(h.position, h.quaternion, h.scale);
    }
    this.flash.visible = now < this.flashUntil && a.zoom === 0;
    if (this.flash.visible) this.flash.position.copy(model.muzzle).applyMatrix4(root.matrix);
  }
}

const v1 = new Vector3();
const v2 = new Vector3();
const m1 = new Matrix4();
const q1 = new Quaternion();
const UNDER = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(new Vector3(0, 1, 0), new Vector3(0, 0, -1), new Vector3(-1, 0, 0)));
const YAW = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), 0.72);

function rightHand(h: Group, m: WeaponModel, id: WeaponId): void {
  h.position.copy(m.right);
  h.scale.setScalar(1);
  if (id === 'knife') h.rotation.set(-1.45, 0.25, 0);
  else if (isNade(id)) h.rotation.set(-0.15, 0.2, 0.1);
  else if (id === 'c4') h.rotation.set(-1.2, 0.5, 0.4);
  else h.rotation.set(-0.32, 0, 0);
}

function leftHand(h: Group, m: WeaponModel): void {
  h.position.copy(m.left);
  h.scale.setScalar(1);
  if (m.leftStyle === 'under') {
    h.quaternion.copy(q1.copy(YAW).multiply(UNDER));
    h.position.y -= 0.004;
  } else if (m.leftStyle === 'cup') h.rotation.set(-0.3, 0.45, 0);
  else h.rotation.set(-0.4, 0.5, 0.2);
}
