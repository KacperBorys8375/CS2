/** Pojedynczy bot: percepcja → decyzja → ta sama komenda wejścia, którą wysyła gracz. */
import { Vector3 } from 'three';
import { DEG, clamp, dirFromAngles, wrapAngle, yawTo } from '../engine/math';
import { SOLID_SIGHT } from '../physics/CollisionWorld';
import { activeGun, blindness, createCmd, eyePos, type Combatant, type UserCmd } from '../state/Combatant';
import type { Match } from '../state/Match';
import type { SiteId, Spot } from '../map/MapData';
import { headPos } from '../weapons/Ballistics';
import { predictThrow } from '../weapons/Grenades';
import { GUNS, NADES, isNade, type NadeId } from '../weapons/WeaponDefs';
import { bestWeapon, maxSpeedOf } from '../weapons/WeaponSystem';
import { DIFFICULTIES, type DifficultyDef } from './Difficulty';

export type Order =
  | { kind: 'idle' }
  | { kind: 'hold'; spot: Spot }
  | { kind: 'route'; points: Vector3[]; index: number; hold: number; site: SiteId }
  | { kind: 'plant'; pos: Vector3; site: SiteId }
  | { kind: 'defuse' }
  | { kind: 'goto'; pos: Vector3; look: Vector3 | null; quiet: boolean };

interface Contact {
  pos: Vector3;
  time: number;
  sure: boolean;
}

interface NadeTask {
  kind: NadeId;
  yaw: number;
  pitch: number;
  power: number;
  stage: 0 | 1 | 2;
  until: number;
}

const eye = new Vector3();
const v = new Vector3();
const w = new Vector3();
const look = new Vector3();
const eBuf = new Vector3();

export class Bot {
  readonly cmd: UserCmd = createCmd();
  readonly diff: DifficultyDef;
  order: Order = { kind: 'idle' };
  sniper = false;
  buyAt = 0;
  bought = false;
  /** Dotarł do bieżącego celu rozkazu. */
  arrived = false;

  private path: Vector3[] | null = null;
  private pathI = 0;
  private readonly pathGoal = new Vector3(1e9, 0, 0);
  private repathAt = 0;
  private readonly seed: number;

  target: Combatant | null = null;
  private reactAt = 0;
  private aimHead = false;
  private errYaw = 0;
  private errPitch = 0;
  private noisePhase: number;
  contact: Contact | null = null;

  private thinkAt = 0;
  private burstShots = 0;
  private burstLimit = 4;
  private burstPauseUntil = 0;
  private strafeDir = 0;
  private strafeUntil = 0;
  private crouchFight = false;
  private lookIndex = 0;
  private lookUntil = 0;
  private readonly lookAt = new Vector3();
  private hasLook = false;
  private scanAt = 0;
  private nade: NadeTask | null = null;
  private nadeCooldown = 0;
  private stuckTime = 0;
  private unstickUntil = 0;
  private unstickDir = 1;
  private jumpNow = false;
  private readonly lastPos = new Vector3();
  private lastPosAt = 0;

  constructor(
    readonly c: Combatant,
    private readonly match: Match,
  ) {
    this.diff = DIFFICULTIES[match.config.difficulty];
    this.seed = 1 + c.id * 7;
    this.noisePhase = c.id * 13.7;
  }

  reset(): void {
    this.order = { kind: 'idle' };
    this.arrived = false;
    this.path = null;
    this.pathGoal.set(1e9, 0, 0);
    this.repathAt = 0;
    this.target = null;
    this.contact = null;
    this.nade = null;
    this.nadeCooldown = 0;
    this.hasLook = false;
    this.strafeUntil = 0;
    this.burstPauseUntil = 0;
    this.stuckTime = 0;
    this.unstickUntil = 0;
    this.thinkAt = 0;
    this.lastPos.copy(this.c.body.pos);
    this.lastPosAt = this.match.now;
    Object.assign(this.cmd, createCmd());
    this.cmd.yaw = this.c.yaw;
  }

  setOrder(o: Order): void {
    this.order = o;
    this.arrived = false;
    this.lookIndex = 0;
    this.lookUntil = 0;
    this.repathAt = 0;
  }

  get busy(): boolean {
    return this.target !== null || this.nade !== null;
  }

  /** Dźwięk lub meldunek o wrogu. */
  hear(pos: Vector3, sure: boolean, spread = 1.5): void {
    const now = this.match.now;
    if (this.contact && this.contact.sure && !sure && now - this.contact.time < 1.2) return;
    const r = this.match.rng;
    if (!this.contact) this.contact = { pos: new Vector3(), time: 0, sure };
    this.contact.pos.set(pos.x + r.range(-spread, spread), pos.y, pos.z + r.range(-spread, spread));
    this.contact.time = now;
    this.contact.sure = sure;
    this.lookUntil = Math.min(this.lookUntil, now + 0.15);
  }

  // --- pętla ---------------------------------------------------------------

  update(dt: number): UserCmd {
    const { cmd, c, match } = this;
    const now = match.now;
    cmd.attack = false;
    cmd.attack2 = false;
    cmd.use = false;
    cmd.reload = false;
    cmd.jump = false;
    cmd.crouch = false;
    cmd.walk = false;
    cmd.select = null;
    cmd.forward = 0;
    cmd.side = 0;
    eyePos(c, eye);

    if (match.phase === 'freeze') {
      this.freezeLook(dt);
      return cmd;
    }
    if (now >= this.thinkAt) {
      this.thinkAt = now + 0.09 + match.rng.next() * 0.05;
      this.think();
    }
    const blind = blindness(c, now);
    if (blind > 0.45) {
      this.actBlind(dt);
      return cmd;
    }
    // Rozbrojenie na ostatniej prostej: lepiej dokończyć niż odwracać się do wroga.
    if (c.defusing > 0 && (match.defuseTime(c) - c.defusing < 1.3 || match.bomb.explodeAt - now < match.defuseTime(c) + 0.6)) {
      this.followOrder(dt);
      return cmd;
    }
    if (this.target && now >= this.reactAt && !(this.nade && this.nade.stage > 0)) {
      this.nade = null;
      this.fight(dt);
    } else if (this.nade) this.actNade(dt);
    else this.followOrder(dt);
    if (this.jumpNow) {
      cmd.jump = true;
      this.jumpNow = false;
    }
    return cmd;
  }

  private freezeLook(dt: number): void {
    const { c, match } = this;
    if (match.now > this.lookUntil) {
      this.lookUntil = match.now + match.rng.range(1.2, 3.5);
      const base = c.team === 'T' ? 0 : Math.PI;
      dirFromAngles(base + match.rng.range(-0.7, 0.7), 0, v);
      this.lookAt.copy(eye).addScaledVector(v, 10);
    }
    this.turnTo(this.lookAt, dt, 0.35);
    if (match.phaseEnd - match.now < 1.5 && c.arms.active !== bestWeapon(c)) this.cmd.select = 'primary';
  }

  // --- decyzje ---------------------------------------------------------------

  private think(): void {
    const { match, c } = this;
    const now = match.now;
    let best: Combatant | null = null;
    let bestScore = Infinity;
    for (const e of match.combatants) {
      if (e.team === c.team || !e.alive) continue;
      const s = match.perception.get(c, e);
      if (!s.visible) continue;
      const d = e.body.pos.distanceTo(c.body.pos);
      const ang = Math.abs(wrapAngle(yawTo(e.body.pos.x - c.body.pos.x, e.body.pos.z - c.body.pos.z) - this.cmd.yaw));
      const score = d * (e === this.target ? 0.55 : 1) + ang * 7 - (e.defusing > 0 || e.planting > 0 ? 12 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    if (best) {
      if (best !== this.target) this.acquire(best);
      if (!this.contact) this.contact = { pos: new Vector3(), time: 0, sure: true };
      this.contact.pos.copy(best.body.pos);
      this.contact.time = now;
      this.contact.sure = true;
    } else if (this.target) {
      const s = match.perception.get(c, this.target);
      // Krótka pamięć: przez chwilę trzymamy celownik tam, gdzie zniknął.
      if (!this.target.alive || now - s.lastSeen > 0.35) {
        this.target = null;
        this.burstShots = 0;
      }
    }
    if (this.contact && now - this.contact.time > 7) this.contact = null;

    if (!this.target && !this.nade) this.housekeeping();
  }

  private acquire(e: Combatant): void {
    const { match, c, diff } = this;
    const now = match.now;
    const r = match.rng;
    const ang = Math.abs(wrapAngle(yawTo(e.body.pos.x - c.body.pos.x, e.body.pos.z - c.body.pos.z) - this.cmd.yaw));
    const expected =
      this.contact !== null && now - this.contact.time < 4 && this.contact.pos.distanceTo(e.body.pos) < 4.5;
    const chained = this.target !== null;
    let react = diff.reaction * r.range(0.8, 1.35);
    react *= expected ? 0.7 : 1;
    react *= chained ? 0.6 : 1;
    // Trzymanie kąta: cel wchodzi prosto w celownik nieruchomego obrońcy.
    const holding = this.arrived && ang < 0.24;
    if (holding) react *= 0.58;
    react += Math.min(0.2, ang * 0.12);
    this.target = e;
    this.reactAt = now + react;
    const amp = diff.aimError * DEG * r.range(0.6, 1.4) * (expected ? 0.75 : 1) * (holding ? 0.5 : 1);
    const dir = r.next() * Math.PI * 2;
    this.errYaw = Math.cos(dir) * amp;
    this.errPitch = Math.sin(dir) * amp * 0.65;
    const g = activeGun(c);
    const headBonus = g && (g.id === 'ak47' || g.id === 'deagle' || GUNS[g.id].kind === 'pistol') ? 0.12 : 0;
    this.aimHead = g?.id !== 'awp' && r.chance(diff.headshot + headBonus);
    this.burstShots = c.arms.shots;
    this.burstLimit = this.pickBurst(e.body.pos.distanceTo(c.body.pos));
    this.crouchFight = r.chance(0.22) && !!g && GUNS[g.id].kind === 'rifle';
    this.strafeUntil = 0;
  }

  /** Przeładowanie, wybór broni i podnoszenie lepszego sprzętu poza walką. */
  private housekeeping(): void {
    const { match, c, cmd } = this;
    const a = c.arms;
    if (c.planting > 0 || c.defusing > 0) return;
    const danger = this.contact && match.now - this.contact.time < 2.5;
    const g = activeGun(c);
    if (g) {
      const def = GUNS[g.id];
      if (!danger && g.ammo < def.mag * 0.55 && g.reserve > 0) cmd.reload = true;
      else if (g.ammo === 0) cmd.reload = true;
    }
    const best = bestWeapon(c);
    const g2 = match.now - match.liveStart < 7 && !danger && this.order.kind !== 'plant';
    if (g2 && a.active !== 'knife' && (this.order.kind === 'route' || this.order.kind === 'hold') && !this.arrived) cmd.select = 'knife';
    else if (!g2 && a.active !== best && !isNade(a.active) && a.active !== 'c4') cmd.select = best === a.primary?.id ? 'primary' : 'secondary';
    const di = match.dropInReach(c);
    if (di >= 0) {
      const d = match.drops[di];
      const slot = GUNS[d.gun.id].slot;
      const mine = a[slot];
      if (mine && GUNS[d.gun.id].price > GUNS[mine.id].price + 300 && slot === 'primary') cmd.use = true;
    }
  }

  // --- walka -------------------------------------------------------------------

  private pickBurst(dist: number): number {
    const r = this.match.rng;
    const g = activeGun(this.c);
    if (!g) return 1;
    const def = GUNS[g.id];
    if (!def.auto) return dist < 12 ? 6 : 2;
    if (dist < 8) return r.int(10, 18);
    if (dist < 17) return r.int(5, 9);
    if (dist < 28) return r.int(3, 5);
    return r.int(1, 3);
  }

  private fight(dt: number): void {
    const { match, c, cmd, diff } = this;
    const t = this.target!;
    const now = match.now;
    const r = match.rng;
    const g = activeGun(c);
    const sight = match.perception.get(c, t);
    const dist = t.body.pos.distanceTo(c.body.pos);

    // Punkt celowania
    if ((this.aimHead && sight.head) || !sight.body) headPos(t, v);
    else v.set(t.body.pos.x, t.body.pos.y + t.body.height * 0.62, t.body.pos.z);
    v.x -= t.body.vel.x * diff.trackLag;
    v.z -= t.body.vel.z * diff.trackLag;
    if (!sight.visible && this.contact) {
      v.x = this.contact.pos.x;
      v.z = this.contact.pos.z;
    }
    const k = Math.exp(-dt / diff.settle);
    this.errYaw *= k;
    this.errPitch *= k;
    this.noisePhase += dt;
    const jit = diff.jitter * DEG * (1 + Math.min(1, t.body.vel.length() / 5));
    const nx = Math.sin(this.noisePhase * 2.7) * 0.6 + Math.sin(this.noisePhase * 6.1 + 2) * 0.4;
    const ny = Math.sin(this.noisePhase * 3.3 + 1) * 0.6 + Math.sin(this.noisePhase * 5.3) * 0.4;
    const punch = c.arms.punch;
    const wantYaw = yawTo(v.x - eye.x, v.z - eye.z) + this.errYaw + nx * jit + punch.yaw * DEG * diff.recoilControl;
    const wantPitch =
      Math.atan2(v.y - eye.y, Math.hypot(v.x - eye.x, v.z - eye.z)) + this.errPitch + ny * jit * 0.7 - punch.pitch * DEG * diff.recoilControl;
    const off = this.steer(wantYaw, wantPitch, dt, 1);

    if (!g) {
      // Nóż/granat/C4 w ręce: szybka zmiana na broń, albo atak nożem z bliska.
      if (c.arms.active === 'knife' && dist < 1.7 && !c.arms.primary && !c.arms.secondary) cmd.attack = true;
      else cmd.select = c.arms.primary ? 'primary' : 'secondary';
      this.combatMove(dist, dt, false);
      return;
    }
    const def = GUNS[g.id];
    if (g.ammo === 0) {
      if (def.slot === 'primary' && c.arms.secondary && c.arms.secondary.ammo > 0 && dist < 18) cmd.select = 'secondary';
      else cmd.reload = true;
      this.combatMove(dist, dt, false);
      return;
    }
    if (def.zoom && c.arms.zoom === 0 && c.arms.zoomResume === 0 && dist > 7) cmd.attack2 = Math.floor(now * 12) % 2 === 0;

    const paused = now < this.burstPauseUntil;
    const fired = c.arms.shots - this.burstShots;
    if (!paused && fired >= this.burstLimit) {
      this.burstShots = c.arms.shots;
      this.burstLimit = this.pickBurst(dist);
      const long = dist > 17 ? r.range(0.24, 0.45) : r.range(0.12, 0.3);
      this.burstPauseUntil = now + (def.auto ? long : dist > 14 ? r.range(0.2, 0.4) : 0.05);
      if (r.chance(diff.strafe)) {
        this.strafeDir = r.chance(0.5) ? 1 : -1;
        this.strafeUntil = now + r.range(0.22, 0.5);
      }
    }
    const speed = Math.hypot(c.body.vel.x, c.body.vel.z);
    const steadyLimit = def.kind === 'smg' || dist < 5 ? 0.9 : def.kind === 'pistol' ? 0.6 : 0.4;
    const steady = speed < maxSpeedOf(c) * steadyLimit || diff.reaction > 0.55;
    const angSize = Math.atan2(0.24, dist);
    const scoped = !def.zoom || c.arms.zoom > 0 || dist < 7;
    const smokeClear = sight.visible || now - sight.lastSeen < 0.25;
    if (!paused && steady && scoped && smokeClear && off < Math.max(angSize * 1.3, 0.7 * DEG)) {
      cmd.attack = def.auto ? true : !c.arms.triggerHeld;
    }
    this.combatMove(dist, dt, paused || now < this.strafeUntil);
  }

  private combatMove(dist: number, _dt: number, mayStrafe: boolean): void {
    const { match, c, cmd } = this;
    const now = match.now;
    const g = activeGun(c);
    const kind = g ? GUNS[g.id].kind : 'pistol';
    const reloading = c.arms.reloadEnd > 0 || !g || g.ammo === 0;
    if (reloading && dist < 25) {
      if (now > this.strafeUntil) {
        this.strafeDir = match.rng.chance(0.5) ? 1 : -1;
        this.strafeUntil = now + match.rng.range(0.4, 0.8);
      }
      this.strafe(this.strafeDir, 1);
      return;
    }
    if (kind === 'smg' && dist > 7 && dist < 22) {
      // SMG skraca dystans.
      this.moveTowards(this.target!.body.pos, 1);
      return;
    }
    if (mayStrafe && now < this.strafeUntil) {
      this.strafe(this.strafeDir, 1);
      return;
    }
    if (kind === 'smg' || (kind === 'pistol' && dist < 9)) {
      if (now > this.strafeUntil + 0.05) {
        this.strafeDir = -this.strafeDir || 1;
        this.strafeUntil = now + match.rng.range(0.35, 0.7);
      }
      this.strafe(this.strafeDir, 0.8);
      return;
    }
    this.brake();
    if (this.crouchFight && dist > 6 && Math.hypot(c.body.vel.x, c.body.vel.z) < 1.5) {
      // Kucanie tylko, gdy nie zasłoni nam celu niska osłona.
      v.set(c.body.pos.x, c.body.pos.y + 1.17, c.body.pos.z);
      headPos(this.target!, w);
      if (match.world.clear(v, w, SOLID_SIGHT)) cmd.crouch = true;
      else this.crouchFight = false;
    }
  }

  private actBlind(dt: number): void {
    const { match, c, cmd } = this;
    // Oślepiony: cofa się i czasem strzela na pamięć.
    if (this.contact && match.now - this.contact.time < 1.5 && match.rng.chance(0.4)) {
      const g = activeGun(c);
      if (g && GUNS[g.id].auto && g.ammo > 6) cmd.attack = true;
    }
    this.steer(this.cmd.yaw + Math.sin(match.now * 3) * 0.02, 0, dt, 0.3);
    if (this.order.kind === 'defuse' && c.defusing > 0) cmd.use = true;
    else this.strafe(c.id % 2 ? 1 : -1, 0.6);
  }

  // --- granaty -------------------------------------------------------------------

  canNade(kind: NadeId): boolean {
    return !this.nade && !this.target && this.match.now > this.nadeCooldown && this.c.arms.nades[kind] > 0 && this.c.body.onGround;
  }

  /** Szuka kąta rzutu przez symulację lotu; zwraca true, gdy znalazł. */
  requestNade(kind: NadeId, to: Vector3): boolean {
    if (!this.canNade(kind)) return false;
    const { c, match } = this;
    eyePos(c, eBuf);
    const yaw = yawTo(to.x - eBuf.x, to.z - eBuf.z);
    const time = kind === 'smoke' ? 4 : NADES[kind].fuse;
    let best = 2.6;
    let pick: { pitch: number; power: number } | null = null;
    for (const power of [1, 0.62, 0.3]) {
      for (let pitch = -0.15; pitch <= 1.05; pitch += 0.09) {
        predictThrow(match.world, eBuf, yaw, pitch, power, time, v);
        const err = Math.hypot(v.x - to.x, v.z - to.z) + Math.abs(v.y - to.y) * (kind === 'flash' ? 0.1 : 0.6);
        if (err < best) {
          best = err;
          pick = { pitch, power };
        }
      }
    }
    this.nadeCooldown = match.now + 4;
    if (!pick) return false;
    this.nade = { kind, yaw, pitch: pick.pitch, power: pick.power, stage: 0, until: match.now + 3.5 };
    return true;
  }

  private actNade(dt: number): void {
    const { match, c, cmd } = this;
    const n = this.nade!;
    if (match.now > n.until) {
      this.nade = null;
      return;
    }
    this.brake();
    const off = this.steer(n.yaw, n.pitch, dt, 1);
    const speed = Math.hypot(c.body.vel.x, c.body.vel.z);
    if (n.stage === 0) {
      if (c.arms.active !== n.kind) {
        cmd.select = n.kind;
        return;
      }
      if (match.now >= c.arms.readyAt && off < 2.5 * DEG && speed < 0.4) n.stage = 1;
      return;
    }
    if (n.stage === 1) {
      if (n.power > 0.5) cmd.attack = true;
      if (n.power < 0.9) cmd.attack2 = true;
      if (c.arms.nadeState === 1 && match.now - c.arms.nadePullAt > 0.38 && off < 1.5 * DEG) {
        cmd.attack = cmd.attack2 = false;
        n.stage = 2;
        n.until = match.now + 0.7;
      }
      return;
    }
    if (c.arms.active !== n.kind) this.nade = null;
  }

  // --- wykonywanie rozkazów ----------------------------------------------------------

  private followOrder(dt: number): void {
    const { match, c, cmd } = this;
    const o = this.order;
    const now = match.now;
    switch (o.kind) {
      case 'idle':
        this.brake();
        this.watch([], dt);
        return;
      case 'hold': {
        const d = Math.hypot(o.spot.pos.x - c.body.pos.x, o.spot.pos.z - c.body.pos.z);
        if (!this.arrived && d < 0.5) {
          this.arrived = true;
          this.lookUntil = 0;
        }
        if (this.arrived && d > 1.6) this.arrived = false;
        if (this.arrived) {
          this.brake();
          cmd.crouch = o.spot.crouch;
          this.watch(o.spot.look, dt);
          const g = activeGun(c);
          if (g && GUNS[g.id].zoom && c.arms.zoom === 0 && c.arms.reloadEnd === 0 && now >= c.arms.readyAt)
            cmd.attack2 = Math.floor(now * 8) % 2 === 0;
        } else this.travel(o.spot.pos, dt, false);
        return;
      }
      case 'route': {
        const p = o.points[Math.min(o.index, o.points.length - 1)];
        const d = Math.hypot(p.x - c.body.pos.x, p.z - c.body.pos.z);
        if (d < (o.index === o.points.length - 1 ? 1.4 : 2.2)) {
          if (o.index < o.hold) o.index++;
          else this.arrived = true;
        } else if (d > 4) this.arrived = false;
        if (this.arrived) {
          this.brake();
          cmd.crouch = c.id % 3 === 0;
          const next = o.points[Math.min(o.index + 1, o.points.length - 1)];
          w.copy(next);
          w.y += 1.5;
          this.watch([w], dt);
        } else this.travel(p, dt, false);
        return;
      }
      case 'plant': {
        const site = match.siteAt(c.body.pos);
        const d = Math.hypot(o.pos.x - c.body.pos.x, o.pos.z - c.body.pos.z);
        if (c.planting > 0 || (site && d < 0.7)) {
          cmd.use = true;
          this.brake();
          this.steer(this.cmd.yaw, -0.6, dt, 0.5);
        } else this.travel(o.pos, dt, false);
        return;
      }
      case 'defuse': {
        const b = match.bomb.pos;
        const d = Math.hypot(b.x - c.body.pos.x, b.z - c.body.pos.z);
        if (d < 1.1 || (c.defusing > 0 && d < 1.6)) {
          this.brake();
          if (match.canDefuse(c)) cmd.use = true;
          v.copy(b);
          this.turnTo(v, dt, 0.6);
        } else this.travel(b, dt, d < 14);
        return;
      }
      case 'goto': {
        const d = Math.hypot(o.pos.x - c.body.pos.x, o.pos.z - c.body.pos.z);
        if (d < 0.8) this.arrived = true;
        else if (d > 2) this.arrived = false;
        if (this.arrived) {
          this.brake();
          this.watch(o.look ? [o.look] : [], dt);
        } else this.travel(o.pos, dt, o.quiet);
        return;
      }
    }
  }

  /** Pilnowanie kątów: rozglądanie się między punktami, reakcja na dźwięki. */
  private watch(points: Vector3[], dt: number): void {
    const { match } = this;
    const now = match.now;
    if (now > this.lookUntil) {
      this.lookUntil = now + match.rng.range(1.6, 4.2);
      const ct = this.contact;
      if (ct && now - ct.time < 5) {
        w.set(ct.pos.x, ct.pos.y + 1.45, ct.pos.z);
        if (match.world.clear(eye, w, SOLID_SIGHT) || points.length === 0) this.lookAt.copy(w);
        else {
          let best = points[0];
          for (const p of points) if (p.distanceToSquared(w) < best.distanceToSquared(w)) best = p;
          this.lookAt.copy(best);
        }
      } else if (points.length) {
        if (match.rng.chance(0.55)) this.lookIndex = 0;
        else this.lookIndex = (this.lookIndex + 1) % points.length;
        this.lookAt.copy(points[this.lookIndex]);
      } else {
        dirFromAngles(this.cmd.yaw + match.rng.range(-1.3, 1.3), 0, v);
        this.lookAt.copy(eye).addScaledVector(v, 8);
      }
      this.lookAt.x += match.rng.range(-0.25, 0.25);
      this.lookAt.z += match.rng.range(-0.25, 0.25);
      this.hasLook = true;
    }
    if (this.hasLook) this.turnTo(this.lookAt, dt, 0.7);
  }

  // --- ruch ------------------------------------------------------------------------------

  private travel(goal: Vector3, dt: number, quiet: boolean): void {
    const { match, c, cmd } = this;
    const now = match.now;
    if (!this.path || this.pathGoal.distanceToSquared(goal) > 0.5 || now > this.repathAt) {
      if (now >= this.repathAt || this.pathGoal.distanceToSquared(goal) > 0.5) {
        this.path = match.nav.findPath(c.body.pos, goal, this.seed, match.director.danger[c.team]);
        this.pathGoal.copy(goal);
        this.pathI = Math.min(1, (this.path?.length ?? 1) - 1);
        this.repathAt = now + 6 + match.rng.next() * 3;
      }
    }
    if (!this.path || !this.path.length) {
      this.brake();
      this.repathAt = Math.min(this.repathAt, now + 1);
      return;
    }
    while (this.pathI < this.path.length - 1) {
      const p = this.path[this.pathI];
      const d = Math.hypot(p.x - c.body.pos.x, p.z - c.body.pos.z);
      if (d < 0.45) this.pathI++;
      else break;
    }
    const wp = this.path[this.pathI];
    // Spadł z krawędzi albo został zepchnięty poziom niżej — stara ścieżka jest nieaktualna.
    if (Math.abs(wp.y - c.body.pos.y) > 0.9 && Math.hypot(wp.x - c.body.pos.x, wp.z - c.body.pos.z) < 1.6 && c.body.onGround)
      this.repathAt = Math.min(this.repathAt, now + 0.1);
    this.moveTowards(wp, 1);
    if (quiet || (this.contact && this.contact.time > now - 3 && this.contact.pos.distanceTo(c.body.pos) < 16 && c.id % 2 === 0)) cmd.walk = true;
    this.travelLook(dt);
    this.checkStuck();
  }

  /** Patrzy w głąb trasy, a po drodze sprawdza typowe pozycje przeciwnika. */
  private travelLook(dt: number): void {
    const { match, c } = this;
    const now = match.now;
    if (now > this.scanAt) {
      this.scanAt = now + match.rng.range(0.35, 0.65);
      const ct = this.contact;
      this.hasLook = false;
      if (ct && now - ct.time < 3.5 && ct.pos.distanceTo(c.body.pos) < 32) {
        this.lookAt.set(ct.pos.x, ct.pos.y + 1.45, ct.pos.z);
        this.hasLook = match.world.clear(eye, this.lookAt, SOLID_SIGHT) || ct.pos.distanceTo(c.body.pos) < 12;
      }
      if (!this.hasLook) {
        const use = c.team === 'T' ? 'hold' : 'post';
        const want = c.team === 'CT' && match.bomb.state !== 'planted' ? null : use;
        if (want) {
          let bestD = 26;
          const start = match.rng.int(0, match.map.spots.length - 1);
          let rays = 0;
          for (let i = 0; i < match.map.spots.length && rays < 5; i++) {
            const s = match.map.spots[(start + i) % match.map.spots.length];
            if (!s.use.includes(want)) continue;
            const d = s.pos.distanceTo(c.body.pos);
            if (d > bestD || d < 3) continue;
            v.set(s.pos.x, s.pos.y + 1.5, s.pos.z);
            const ahead = (v.x - eye.x) * c.body.vel.x + (v.z - eye.z) * c.body.vel.z;
            if (ahead < 0) continue;
            rays++;
            if (match.world.clear(eye, v, SOLID_SIGHT)) {
              bestD = d;
              this.lookAt.copy(v);
              this.hasLook = true;
            }
          }
        }
      }
    }
    if (this.hasLook) {
      this.turnTo(this.lookAt, dt, 0.8);
      return;
    }
    const path = this.path!;
    let i = this.pathI;
    let left = 7;
    look.copy(c.body.pos);
    while (i < path.length) {
      const d = look.distanceTo(path[i]);
      if (d >= left) {
        look.lerp(path[i], left / d);
        left = 0;
        break;
      }
      left -= d;
      look.copy(path[i]);
      i++;
    }
    if (look.distanceToSquared(c.body.pos) < 1) return;
    look.y += 1.5;
    this.turnTo(look, dt, 0.65);
  }

  private moveTowards(p: Vector3, scale: number): void {
    const c = this.c;
    let dx = p.x - c.body.pos.x;
    let dz = p.z - c.body.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.05) return;
    dx /= d;
    dz /= d;
    // Omijanie kolegów z drużyny.
    for (const o of this.match.combatants) {
      if (o === c || !o.alive || o.team !== c.team) continue;
      const ox = o.body.pos.x - c.body.pos.x;
      const oz = o.body.pos.z - c.body.pos.z;
      const od = Math.hypot(ox, oz);
      if (od > 1.5 || od < 0.01 || (ox * dx + oz * dz) / od < 0.3) continue;
      // Kolega po stronie (-dz, dx) → odbijamy w przeciwną.
      const side = Math.sign(dx * oz - dz * ox) || (c.id % 2 ? 1 : -1);
      const k = (1.5 - od) * 0.7 * -side;
      const px = -dz * k;
      const pz = dx * k;
      dx += px;
      dz += pz;
    }
    const now = this.match.now;
    if (now < this.unstickUntil) {
      const tx = dx;
      dx = dx * 0.35 - dz * this.unstickDir;
      dz = dz * 0.35 + tx * this.unstickDir;
    }
    this.applyWish(dx, dz, scale);
  }

  private applyWish(wx: number, wz: number, scale: number): void {
    const yaw = this.cmd.yaw;
    const l = Math.hypot(wx, wz) || 1;
    wx /= l;
    wz /= l;
    this.cmd.forward = (wx * -Math.sin(yaw) + wz * -Math.cos(yaw)) * scale;
    this.cmd.side = (wx * Math.cos(yaw) + wz * -Math.sin(yaw)) * scale;
  }

  private strafe(dir: number, scale: number): void {
    const { c, match } = this;
    const yaw = this.cmd.yaw;
    const rx = Math.cos(yaw) * dir;
    const rz = -Math.sin(yaw) * dir;
    const p = c.body.pos;
    if (match.nav.lineWalkable(p.x, p.z, p.x + rx * 1.1, p.z + rz * 1.1, 0)) this.applyWish(rx, rz, scale);
    else if (match.nav.lineWalkable(p.x, p.z, p.x - rx * 1.1, p.z - rz * 1.1, 0)) {
      this.strafeDir = -dir;
      this.applyWish(-rx, -rz, scale);
    } else this.brake();
  }

  /** Counter-strafe: aktywne hamowanie zamiast ślizgu na tarciu. */
  private brake(): void {
    const vel = this.c.body.vel;
    const sp = Math.hypot(vel.x, vel.z);
    if (sp > 1.1) this.applyWish(-vel.x, -vel.z, 1);
  }

  private checkStuck(): void {
    const { c, match } = this;
    const now = match.now;
    if (now - this.lastPosAt < 0.5) return;
    const moved = Math.hypot(c.body.pos.x - this.lastPos.x, c.body.pos.z - this.lastPos.z);
    this.stuckTime = moved < 0.45 && now - this.lastPosAt < 1 ? this.stuckTime + (now - this.lastPosAt) : 0;
    this.lastPos.copy(c.body.pos);
    this.lastPosAt = now;
    if (this.stuckTime > 0.9) {
      this.unstickDir = match.rng.chance(0.5) ? 1 : -1;
      this.unstickUntil = now + 0.45;
      this.jumpNow = this.stuckTime > 1.4;
      this.path = null;
      this.repathAt = 0;
      match.director.onStuck(c);
    }
  }

  // --- celowanie ----------------------------------------------------------------------------

  private turnTo(p: Vector3, dt: number, scale: number): number {
    const dx = p.x - eye.x;
    const dz = p.z - eye.z;
    return this.steer(yawTo(dx, dz), Math.atan2(p.y - eye.y, Math.hypot(dx, dz)), dt, scale);
  }

  /** Obrót z ograniczoną prędkością; zwraca pozostały błąd kątowy. */
  private steer(yaw: number, pitch: number, dt: number, scale: number): number {
    const { cmd, diff } = this;
    const dy = wrapAngle(yaw - cmd.yaw);
    const dp = pitch - cmd.pitch;
    const k = 1 - Math.exp(-diff.turnRate * (0.4 + 0.6 * scale) * dt);
    const max = diff.turnMax * (0.4 + 0.6 * scale) * dt;
    cmd.yaw = wrapAngle(cmd.yaw + clamp(dy * k + Math.sign(dy) * Math.min(Math.abs(dy), 0.15 * dt), -max, max));
    cmd.pitch = clamp(cmd.pitch + clamp(dp * k, -max, max), -1.4, 1.4);
    return Math.hypot(wrapAngle(yaw - cmd.yaw), pitch - cmd.pitch);
  }
}
