/** Granaty: lot z odbiciami, HE, flash i dym blokujący widoczność. */
import { Vector3 } from 'three';
import { clamp, dirFromAngles } from '../engine/math';
import { SOLID_PLAYER, SOLID_SIGHT, createTrace, type CollisionWorld } from '../physics/CollisionWorld';
import { eyePos, type Combatant } from '../state/Combatant';
import type { SimContext } from '../state/Sim';
import { NADES, type NadeId } from './WeaponDefs';

export const NADE_GRAVITY = 8.4;
const THROW_SPEED = 17;
const RADIUS = 0.06;
const BOUNCE = 0.45;
export const SMOKE_RADIUS = 3.7;
export const SMOKE_TIME = 18;
const SMOKE_GROW = 0.9;
const SMOKE_FADE = 2.5;

export interface Projectile {
  id: number;
  kind: NadeId;
  owner: Combatant;
  pos: Vector3;
  prev: Vector3;
  vel: Vector3;
  born: number;
  resting: number;
}

export interface Smoke {
  id: number;
  pos: Vector3;
  start: number;
  end: number;
}

const ext = new Vector3(RADIUS, RADIUS, RADIUS);
const tr = createTrace();
const a = new Vector3();
const b = new Vector3();
const eye = new Vector3();
const look = new Vector3();

export class GrenadeSystem {
  projectiles: Projectile[] = [];
  smokes: Smoke[] = [];
  private nextId = 1;
  private now = 0;

  /** Prędkość początkowa rzutu; `power` 1 = pełny rzut, 0.35 = podrzut. */
  static throwVelocity(yaw: number, pitch: number, power: number, playerVel: Vector3, out: Vector3): Vector3 {
    // Jak w CS: rzut leci nieco powyżej celownika, tym bardziej im bliżej horyzontu.
    const p = pitch + (10 * Math.PI) / 180 * (1 - Math.abs(pitch) / (Math.PI / 2));
    dirFromAngles(yaw, p, out).multiplyScalar(THROW_SPEED * (0.3 + 0.7 * power));
    return out.addScaledVector(playerVel, 1.1);
  }

  throw(ctx: SimContext, who: Combatant, kind: NadeId, power: number): Projectile {
    eyePos(who, eye);
    dirFromAngles(who.yaw, who.pitch, look);
    b.copy(eye).addScaledVector(look, 0.4);
    if (power < 0.6) b.y -= 0.3;
    ctx.world.traceBox(eye, b, ext, SOLID_PLAYER, tr);
    const vel = GrenadeSystem.throwVelocity(who.yaw, who.pitch, power, who.body.vel, new Vector3());
    const p: Projectile = {
      id: this.nextId++,
      kind,
      owner: who,
      pos: tr.end.clone(),
      prev: tr.end.clone(),
      vel,
      born: ctx.now,
      resting: 0,
    };
    this.projectiles.push(p);
    ctx.bus.emit('nadeThrow', { who, nade: kind });
    return p;
  }

  update(ctx: SimContext, dt: number): void {
    this.now = ctx.now;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.prev.copy(p.pos);
      const hit = stepNade(ctx.world, p.pos, p.vel, dt);
      if (hit > 1.2) ctx.bus.emit('nadeBounce', { pos: p.pos.clone(), nade: p.kind });
      p.resting = p.vel.lengthSq() < 0.05 ? p.resting + dt : 0;
      const age = ctx.now - p.born;
      const fuse = NADES[p.kind].fuse;
      if (p.kind === 'smoke' ? age > fuse && (p.resting > 0.1 || age > 4) : age > fuse) {
        this.projectiles.splice(i, 1);
        this.detonate(ctx, p);
      }
    }
    for (let i = this.smokes.length - 1; i >= 0; i--) if (this.smokes[i].end <= ctx.now) this.smokes.splice(i, 1);
  }

  private detonate(ctx: SimContext, p: Projectile): void {
    if (p.kind === 'he') this.explode(ctx, p);
    else if (p.kind === 'flash') this.flash(ctx, p);
    else {
      const s: Smoke = { id: p.id, pos: p.pos.clone(), start: ctx.now, end: ctx.now + SMOKE_TIME };
      this.smokes.push(s);
      ctx.bus.emit('smoke', { pos: s.pos.clone(), id: s.id });
    }
  }

  private explode(ctx: SimContext, p: Projectile): void {
    ctx.bus.emit('explosion', { pos: p.pos.clone(), big: false });
    a.copy(p.pos);
    a.y += 0.15;
    for (const c of ctx.combatants) {
      if (!c.alive || (c.team === p.owner.team && c !== p.owner)) continue;
      b.set(c.body.pos.x, c.body.pos.y + c.body.height * 0.6, c.body.pos.z);
      const d = a.distanceTo(b);
      if (d > 9) continue;
      let vis = ctx.world.clear(a, b, SOLID_SIGHT) ? 1 : 0;
      if (!vis) {
        eyePos(c, b);
        vis = ctx.world.clear(a, b, SOLID_SIGHT) ? 0.7 : 0;
      }
      if (!vis) continue;
      const dmg = 98 * Math.exp(-(d * d) / (2 * 3.1 * 3.1)) * vis;
      if (dmg < 1) continue;
      ctx.damage(c, p.owner, {
        amount: dmg,
        group: 'chest',
        armorPen: 0.6,
        weapon: 'he',
        dir: b.clone().sub(a).normalize(),
      });
    }
  }

  private flash(ctx: SimContext, p: Projectile): void {
    ctx.bus.emit('flashbang', { pos: p.pos.clone() });
    a.copy(p.pos);
    a.y += 0.1;
    for (const c of ctx.combatants) {
      if (!c.alive) continue;
      eyePos(c, eye);
      const d = a.distanceTo(eye);
      if (d > 40 || !ctx.world.clear(a, eye, SOLID_SIGHT) || this.smokeBlocks(a, eye)) continue;
      b.copy(a).sub(eye).normalize();
      dirFromAngles(c.yaw, c.pitch, look);
      const ang = (Math.acos(clamp(b.dot(look), -1, 1)) * 180) / Math.PI;
      let dur: number;
      let power: number;
      if (ang < 53) [dur, power] = [4.6, 1];
      else if (ang < 72) [dur, power] = [3.2, 0.95];
      else if (ang < 101) [dur, power] = [1.8, 0.7];
      else [dur, power] = [0.7, 0.35];
      const fall = clamp(1.15 - d / 36, 0, 1);
      dur *= fall;
      power *= Math.min(1, fall * 1.4);
      if (dur < 0.15 || ctx.now + dur < c.flashUntil) continue;
      c.flashStart = ctx.now;
      c.flashUntil = ctx.now + dur;
      c.flashPower = power;
      ctx.bus.emit('flashed', { who: c, amount: power * Math.min(1, dur / 2) });
    }
  }

  static smokeScale(s: Smoke, now: number): number {
    const t = now - s.start;
    const grow = clamp(t / SMOKE_GROW, 0, 1);
    const fade = clamp((s.end - now) / SMOKE_FADE, 0, 1);
    return (1 - (1 - grow) * (1 - grow)) * (0.35 + 0.65 * fade);
  }

  /** Czy dym zasłania odcinek (cięciwa przez kulę dłuższa niż ~1 m). */
  smokeBlocks(from: Vector3, to: Vector3): boolean {
    if (this.smokes.length === 0) return false;
    const dx = to.x - from.x, dy = to.y - from.y, dz = to.z - from.z;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 1e-4) return false;
    let total = 0;
    for (const s of this.smokes) {
      const r = SMOKE_RADIUS * GrenadeSystem.smokeScale(s, this.now);
      const ox = from.x - s.pos.x, oy = from.y - (s.pos.y + 1.2), oz = from.z - s.pos.z;
      const bq = (ox * dx + oy * dy + oz * dz) / len;
      const h = bq * bq - (ox * ox + oy * oy + oz * oz - r * r);
      if (h <= 0) continue;
      const sq = Math.sqrt(h);
      total += Math.max(0, Math.min(len, -bq + sq) - Math.max(0, -bq - sq));
    }
    return total > 1.1;
  }

  /** Czy punkt jest wewnątrz dymu; 0..1. */
  smokeDensityAt(p: Vector3): number {
    let d = 0;
    for (const s of this.smokes) {
      const r = SMOKE_RADIUS * GrenadeSystem.smokeScale(s, this.now);
      const dist = Math.hypot(p.x - s.pos.x, p.y - s.pos.y - 1.2, p.z - s.pos.z);
      d = Math.max(d, clamp((r - dist) / 0.9, 0, 1));
    }
    return d;
  }

  clear(): void {
    this.projectiles.length = 0;
    this.smokes.length = 0;
  }
}

/** Jeden krok lotu; zwraca siłę uderzenia (0 = brak odbicia). */
function stepNade(world: CollisionWorld, pos: Vector3, vel: Vector3, dt: number): number {
  let impact = 0;
  vel.y -= NADE_GRAVITY * dt;
  let left = dt;
  for (let i = 0; i < 3 && left > 1e-5; i++) {
    b.copy(pos).addScaledVector(vel, left);
    world.traceBox(pos, b, ext, SOLID_PLAYER, tr);
    if (tr.allSolid) {
      vel.set(0, 0, 0);
      return 0;
    }
    pos.copy(tr.end);
    if (tr.fraction >= 1) break;
    left *= 1 - tr.fraction;
    const vn = vel.dot(tr.normal);
    impact = Math.max(impact, -vn);
    vel.addScaledVector(tr.normal, -(1 + BOUNCE) * vn);
    if (tr.normal.y > 0.7) {
      // Tarcie przy odbiciu i zatrzymanie na ziemi.
      vel.x *= 0.72;
      vel.z *= 0.72;
      if (Math.abs(vel.y) < 0.6) vel.y = 0;
      if (vel.lengthSq() < 0.16) vel.set(0, 0, 0);
    } else vel.multiplyScalar(0.85);
  }
  return impact;
}

const simPos = new Vector3();
const simVel = new Vector3();
/** Symuluje rzut bez efektów — używane przez boty do szukania kąta. Zwraca punkt po `time` s. */
export function predictThrow(
  world: CollisionWorld,
  from: Vector3,
  yaw: number,
  pitch: number,
  power: number,
  time: number,
  out: Vector3,
): Vector3 {
  dirFromAngles(yaw, pitch, look);
  simPos.copy(from).addScaledVector(look, 0.4);
  GrenadeSystem.throwVelocity(yaw, pitch, power, ZERO, simVel);
  const dt = 1 / 32;
  for (let t = 0; t < time; t += dt) {
    stepNade(world, simPos, simVel, dt);
    if (simVel.lengthSq() < 0.01) break;
  }
  return out.copy(simPos);
}
const ZERO = new Vector3();
