/** Granaty: lot z odbiciami, HE, flash, dym i ogień. Kształt dymu i ognia liczą SmokeVolume i Fire. */
import { Vector3 } from 'three';
import { clamp, dirFromAngles } from '../engine/math';
import { GRAVITY, JUMP_SPEED, U } from '../physics/PlayerMovement';
import { SOLID_PLAYER, SOLID_SIGHT, createTrace, type CollisionWorld } from '../physics/CollisionWorld';
import { eyePos, type Combatant } from '../state/Combatant';
import type { SimContext } from '../state/Sim';
import { FireSystem, type Fire } from './Fire';
import { HOLE_TIME, POCKET, SmokeVolume, type SmokeHole } from './SmokeVolume';
import { GUNS, NADES, startPistol, type GunId, type NadeId } from './WeaponDefs';

/** Jak w CS2: granat spada 0,4 raza wolniej niż gracz, a pełny rzut ma 675 jednostek na sekundę. */
export const NADE_GRAVITY = 320 * U;
const THROW_SPEED = 675 * U;
/** Rzut przejmuje więcej niż całą prędkość rzucającego — stąd siła rzutu z rozbiegu i z wyskoku. */
const RUN_THROW = 1.25;
const RADIUS = 0.06;
const BOUNCE = 0.45;
/** Tyle metrów gęstego dymu całkowicie zasłania widok. */
export const SMOKE_OPAQUE = 1.1;
/** Tyle sekund granat pozorujący udaje strzelaninę. */
const DECOY_TIME = 15;
/** Promień, w którym HE wymiata dym. */
export const HE_CLEAR = 240 * U;
const HE_DAMAGE = 99;
const HE_RADIUS = 350 * U;
/** Kąt od błysku (stopnie), ile trwa pełna biel i całe oślepienie z bliska. */
const FLASH_TABLE: readonly [number, number, number][] = [[53, 1.88, 4.87], [72, 0.45, 3.4], [101, 0.08, 1.95], [181, 0.08, 0.95]];
/** Od tylu metrów flash zaczyna słabnąć i na takiej odległości przestaje działać. */
const FLASH_NEAR = 6;
const FLASH_FAR = 70;
/** Butelka pęknięta w locie leje płonącą benzynę na ziemię, jeśli ta jest najwyżej tyle metrów niżej. */
const AIR_SPILL = 7;
/** Przez tyle sekund po wybiciu rzut z wyskoku wychodzi zawsze tak samo. */
const JUMP_THROW = 0.12;
const MAX_HOLES = 24;
/** Która część wzrostu jest odsłonięta i jaki ułamek obrażeń HE wtedy dochodzi. */
const EXPOSED: readonly [number, number][] = [[0.6, 1], [0.89, 0.7], [0.12, 0.5]];

export interface Projectile {
  id: number;
  kind: NadeId;
  owner: Combatant;
  pos: Vector3;
  prev: Vector3;
  vel: Vector3;
  born: number;
  resting: number;
  /** Granat pozorujący: którą broń udaje, kiedy następny strzał i ile zostało w serii. */
  decoy?: { gun: GunId; nextAt: number; left: number; end: number };
}

interface Zone {
  id: number;
  owner: number;
  x: number;
  y: number;
  z: number;
  start: number;
}

const ext = new Vector3(RADIUS, RADIUS, RADIUS);
const tr = createTrace();
const a = new Vector3();
const b = new Vector3();
const eye = new Vector3();
const look = new Vector3();

export class GrenadeSystem {
  projectiles: Projectile[] = [];
  readonly smokes: SmokeVolume[] = [];
  /** Świeże tunele po kulach w dymie. */
  readonly holes: SmokeHole[] = [];
  /** Mecz sieciowy u gracza: granaty rzuca serwer, tu powstają tylko dźwięki i obraz. */
  remote = false;
  private readonly fire = new FireSystem();
  private nextId = 1;
  private now = 0;

  get fires(): readonly Fire[] {
    return this.fire.fires;
  }

  /** Prędkość początkowa rzutu; `power` 1 = pełny rzut, 0.5 = oba przyciski, 0 = podrzut. */
  static throwVelocity(yaw: number, pitch: number, power: number, playerVel: Vector3, out: Vector3): Vector3 {
    // Jak w CS: rzut leci nieco powyżej celownika, tym bardziej im bliżej horyzontu.
    const p = pitch + (10 * Math.PI) / 180 * (1 - Math.abs(pitch) / (Math.PI / 2));
    dirFromAngles(yaw, p, out).multiplyScalar(THROW_SPEED * (0.3 + 0.7 * power));
    return out.addScaledVector(playerVel, RUN_THROW);
  }

  throw(ctx: SimContext, who: Combatant, kind: NadeId, power: number): Projectile {
    steady(who);
    release(ctx.world, eye, who.yaw, who.pitch, power);
    const vel = GrenadeSystem.throwVelocity(who.yaw, who.pitch, power, pace, new Vector3());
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
    if (!this.remote) this.projectiles.push(p);
    ctx.bus.emit('nadeThrow', { who, nade: kind });
    return p;
  }

  update(ctx: SimContext, dt: number): void {
    this.now = ctx.now;
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.prev.copy(p.pos);
      const hit = stepNade(ctx.world, p.pos, p.vel, dt);
      if (p.kind === 'molotov' ? grounded : p.kind === 'smoke' && ctx.now - p.born > 0.2 && this.fire.at(p.pos) !== null) {
        // Butelka pęka o ziemię, a dym rzucony w ogień wybucha od razu i go dusi.
        this.projectiles.splice(i, 1);
        this.detonate(ctx, p);
        continue;
      }
      if (hit > 1.2) ctx.bus.emit('nadeBounce', { pos: p.pos.clone(), nade: p.kind });
      p.resting = p.vel.lengthSq() < 0.05 ? p.resting + dt : 0;
      const age = ctx.now - p.born;
      const fuse = NADES[p.kind].fuse;
      if (p.kind === 'decoy') {
        if (age > fuse && (p.resting > 0.1 || age > 5) && this.pretend(ctx, p)) this.projectiles.splice(i, 1);
      } else if (p.kind === 'smoke' ? age > fuse && (p.resting > 0.1 || age > 4) : age > fuse) {
        this.projectiles.splice(i, 1);
        this.detonate(ctx, p);
      }
    }
    for (let i = this.smokes.length - 1; i >= 0; i--) {
      if (this.smokes[i].end <= ctx.now) this.smokes.splice(i, 1);
      else this.smokes[i].update(ctx.now, ctx.world);
    }
    while (this.holes.length && ctx.now - this.holes[0].at > HOLE_TIME) this.holes.shift();
    this.fire.update(ctx, this.smoked);
  }

  /** Dym i ogień z listy serwera. Oba rozlewają się powtarzalnie, więc wystarczy znać miejsce i chwilę zapłonu. */
  mirror(ctx: SimContext, smokes: readonly Zone[], fires: readonly Zone[]): void {
    this.now = ctx.now;
    for (let i = this.smokes.length - 1; i >= 0; i--) if (!smokes.some((s) => s.id === this.smokes[i].id)) this.smokes.splice(i, 1);
    for (const s of smokes) if (!this.smokes.some((o) => o.id === s.id)) this.smokes.push(new SmokeVolume(s.id, new Vector3(s.x, s.y, s.z), s.start, ctx.world));
    for (const s of this.smokes) s.update(ctx.now, ctx.world);
    while (this.holes.length && ctx.now - this.holes[0].at > HOLE_TIME) this.holes.shift();
    const { bus } = ctx;
    const was = bus.muted;
    bus.muted = true;
    for (let i = this.fire.fires.length - 1; i >= 0; i--) if (!fires.some((f) => f.id === this.fire.fires[i].id)) this.fire.fires.splice(i, 1);
    for (const f of fires) {
      if (this.fire.fires.some((o) => o.id === f.id)) continue;
      this.fire.ignite(ctx, ctx.combatants[f.owner], f.id, new Vector3(f.x, f.y, f.z), f.start);
    }
    this.fire.update(ctx, this.smoked);
    bus.muted = was;
  }

  private readonly smoked = (p: Vector3): boolean => this.smokes.length > 0 && this.smokeDensityAt(p) > 0.3;

  /** Ogień pod stopami w danym punkcie (z zapasem `pad` metrów). */
  fireAt(p: Vector3, pad = 0): Fire | null {
    return this.fire.fires.length ? this.fire.at(p, pad) : null;
  }

  private detonate(ctx: SimContext, p: Projectile): void {
    if (p.kind === 'he') this.explode(ctx, p);
    else if (p.kind === 'flash') this.flash(ctx, p);
    else if (p.kind === 'molotov') this.shatter(ctx, p);
    else {
      this.smokes.push(new SmokeVolume(p.id, p.pos.clone(), ctx.now, ctx.world));
      ctx.bus.emit('smoke', { pos: p.pos.clone(), id: p.id });
    }
  }

  /** Udaje strzały broni właściciela; zwraca true, gdy granat się wypalił. */
  private pretend(ctx: SimContext, p: Projectile): boolean {
    const d = (p.decoy ??= {
      gun: p.owner.arms.primary?.id ?? p.owner.arms.secondary?.id ?? startPistol(p.owner.team, p.owner.loadout), nextAt: ctx.now, left: 0, end: ctx.now + DECOY_TIME,
    });
    if (ctx.now >= d.end) {
      ctx.bus.emit('decoyEnd', { pos: p.pos.clone() });
      this.hurtAround(ctx, p, 5, 3);
      return true;
    }
    if (ctx.now < d.nextAt) return false;
    const def = GUNS[d.gun];
    if (d.left <= 0) d.left = def.auto ? 2 + Math.floor(ctx.rng.next() * 6) : 1 + Math.floor(ctx.rng.next() * 3);
    ctx.bus.emit('decoyShot', { pos: p.pos.clone(), who: p.owner, weapon: d.gun });
    d.left--;
    d.nextAt = ctx.now + (d.left > 0 ? (60 / def.rpm) * (def.auto ? 1 : ctx.rng.range(1.2, 2)) : ctx.rng.range(0.8, 2.6));
    return false;
  }

  private shatter(ctx: SimContext, p: Projectile): void {
    b.copy(p.pos);
    b.y -= AIR_SPILL;
    ctx.world.raycast(p.pos, b, SOLID_PLAYER, tr);
    const floor = tr.startSolid ? p.pos : tr.fraction < 1 && tr.normal.y > 0.7 ? tr.end : null;
    const high = floor !== null && p.pos.y - floor.y > 1.2;
    // Za wysoko nad ziemią albo w dymie nie ma się co zapalić. Pęknięcie w powietrzu słychać tam, gdzie butelka była.
    if (!floor || high || this.smokeDensityAt(a.copy(floor).setY(floor.y + 0.35)) > 0.3) ctx.bus.emit('fireFizzle', { pos: p.pos.clone() });
    if (floor && this.smokeDensityAt(a.copy(floor).setY(floor.y + 0.35)) <= 0.3) this.fire.ignite(ctx, p.owner, p.id, floor);
  }

  /** Wybuch rozwiewa dym w promieniu `r`. */
  blowSmoke(ctx: SimContext, at: Vector3, r: number): void {
    for (const s of this.smokes) s.blow(ctx.world, at, r, ctx.now);
  }

  /** Kula zostawia w dymie krótkotrwały tunel. */
  pierceSmoke(now: number, from: Vector3, to: Vector3): void {
    if (!this.smokes.length) return;
    a.copy(to).sub(from);
    const len = a.length();
    if (len < 0.1) return;
    a.divideScalar(len);
    for (const s of this.smokes) {
      if (s.thickness(from, a, len, 0.05, NO_HOLES, now) <= 0.05) continue;
      if (this.holes.length >= MAX_HOLES) this.holes.shift();
      this.holes.push({ from: from.clone(), dir: a.clone(), len, at: now });
      return;
    }
  }

  private explode(ctx: SimContext, p: Projectile): void {
    this.blowSmoke(ctx, p.pos, HE_CLEAR);
    ctx.bus.emit('explosion', { pos: p.pos.clone(), big: false });
    this.hurtAround(ctx, p, HE_DAMAGE, HE_RADIUS);
  }

  /** Obrażenia obszarowe: `peak` w środku, malejące równo do zera na odległości `reach` metrów. */
  private hurtAround(ctx: SimContext, p: Projectile, peak: number, reach: number): void {
    a.copy(p.pos);
    a.y += 0.15;
    for (const c of ctx.combatants) {
      if (!c.alive || (c.team === p.owner.team && c !== p.owner && !ctx.teamFire)) continue;
      const { pos, height } = c.body;
      const d = a.distanceTo(b.set(pos.x, pos.y + height * 0.6, pos.z));
      if (d >= reach) continue;
      // Osłona chroni tyle, ile zakrywa: tułów za skrzynią zostawia odłamkom tylko głowę albo nogi.
      let vis = 0;
      for (const [part, share] of EXPOSED) {
        if (ctx.world.clear(a, eye.set(pos.x, pos.y + height * part, pos.z), SOLID_SIGHT)) vis = Math.max(vis, share);
      }
      if (!vis) continue;
      const dmg = peak * (1 - d / reach) * vis;
      if (dmg < 1) continue;
      ctx.damage(c, p.owner, {
        amount: dmg,
        group: 'chest',
        armorPen: 0.575,
        weapon: p.kind,
        tag: 0.6,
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
      if (d > FLASH_FAR || !ctx.world.clear(a, eye, SOLID_SIGHT) || this.smokeBlocks(eye, a)) continue;
      b.copy(a).sub(eye).normalize();
      dirFromAngles(c.yaw, c.pitch, look);
      const ang = (Math.acos(clamp(b.dot(look), -1, 1)) * 180) / Math.PI;
      const [, full, total] = FLASH_TABLE.find((r) => ang < r[0])!;
      const fall = clamp((FLASH_FAR - d) / (FLASH_FAR - FLASH_NEAR), 0, 1);
      const dur = total * fall;
      if (dur < 0.15 || ctx.now + dur < c.flashUntil) continue;
      c.flashStart = ctx.now;
      c.flashUntil = ctx.now + dur;
      c.flashedBy = p.owner;
      // Nachylenie zaniku: biel trzyma się przez `full` sekund, potem równo gaśnie. Z daleka od razu jest słabsza.
      c.flashPower = (total / (total - full)) * Math.min(1, fall * 1.6);
      ctx.bus.emit('flashed', { who: c, amount: Math.min(1, dur / 2.6) });
    }
  }

  /** Metry gęstego dymu między okiem `from` a celem, liczone do `limit`. Kolejność ma znaczenie: ze środka chmury widać kawałek dalej. */
  smokeThickness(from: Vector3, to: Vector3, limit = Infinity): number {
    if (this.smokes.length === 0) return 0;
    ray.copy(to).sub(from);
    const len = ray.length();
    if (len < 1e-4) return 0;
    ray.divideScalar(len);
    let sum = 0;
    for (const s of this.smokes) {
      const near = s.pocket(from);
      // Prześwit działa tylko na parę kroków. Bez tej granicy ze środka chmury widać by było ludzi stojących już poza nią.
      sum += s.thickness(from, ray, len, limit - sum, this.holes, this.now, len < near + 1 ? near : 0);
      if (sum > limit) break;
    }
    return sum;
  }

  smokeBlocks(from: Vector3, to: Vector3): boolean {
    return this.smokes.length > 0 && this.smokeThickness(from, to, SMOKE_OPAQUE) > SMOKE_OPAQUE;
  }

  /** Jak bardzo oko stojące w środku dymu widzi otoczenie: 0 wcale, 1 na kilka kroków. */
  smokePocketAt(p: Vector3): number {
    let k = 0;
    for (const s of this.smokes) k = Math.max(k, s.pocket(p) / POCKET);
    return k;
  }

  /** Czy punkt jest wewnątrz dymu; 0..1. */
  smokeDensityAt(p: Vector3): number {
    let d = 0;
    for (const s of this.smokes) d = Math.max(d, s.sample(p));
    return d;
  }

  clear(): void {
    this.projectiles.length = 0;
    this.smokes.length = 0;
    this.holes.length = 0;
    this.fire.clear();
  }
}

const pace = new Vector3();
/**
 * Skąd i z jaką prędkością własną rzuca zawodnik (wynik w `eye` i `pace`). Tuż po wybiciu liczy się chwila oderwania od ziemi,
 * a nie dokładny moment puszczenia przycisku. Dzięki temu rzut z wyskoku da się powtórzyć, jak w CS2.
 */
function steady(who: Combatant): void {
  const { vel, onGround } = who.body;
  eyePos(who, eye);
  pace.copy(vel);
  const t = (JUMP_SPEED - vel.y) / GRAVITY;
  if (onGround || t < -0.001 || t > JUMP_THROW) return;
  eye.y -= JUMP_SPEED * t - (GRAVITY * t * t) / 2;
  pace.y = JUMP_SPEED;
}

/** Miejsce, w którym granat opuszcza rękę (wynik w `tr.end`); im słabszy rzut, tym niżej. */
function release(world: CollisionWorld, from: Vector3, yaw: number, pitch: number, power: number): void {
  dirFromAngles(yaw, pitch, look);
  b.copy(from).addScaledVector(look, 16 * U);
  b.y -= 12 * U * (1 - power);
  world.traceBox(from, b, ext, SOLID_PLAYER, tr);
}

/** Czy w ostatnim kroku granat dotknął podłoża (a nie ściany). */
let grounded = false;

/** Jeden krok lotu; zwraca siłę uderzenia (0 = brak odbicia). */
function stepNade(world: CollisionWorld, pos: Vector3, vel: Vector3, dt: number): number {
  let impact = 0;
  grounded = false;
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
      grounded = true;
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
/** Symuluje rzut bez efektów — używane przez boty do szukania kąta. Zwraca punkt po `time` s albo miejsce pęknięcia butelki. */
export function predictThrow(
  world: CollisionWorld,
  from: Vector3,
  yaw: number,
  pitch: number,
  power: number,
  time: number,
  out: Vector3,
  shatters = false,
): Vector3 {
  release(world, from, yaw, pitch, power);
  simPos.copy(tr.end);
  GrenadeSystem.throwVelocity(yaw, pitch, power, ZERO, simVel);
  const dt = 1 / 32;
  for (let t = 0; t < time; t += dt) {
    stepNade(world, simPos, simVel, dt);
    if (simVel.lengthSq() < 0.01 || (shatters && grounded)) break;
  }
  return out.copy(simPos);
}

/** Tor rzutu, jaki wyszedłby w tej chwili z ręki; zwraca liczbę zapisanych punktów. Ostatni to miejsce wybuchu. */
export function previewThrow(world: CollisionWorld, who: Combatant, kind: NadeId, power: number, out: Vector3[]): number {
  steady(who);
  release(world, eye, who.yaw, who.pitch, power);
  simPos.copy(tr.end);
  GrenadeSystem.throwVelocity(who.yaw, who.pitch, power, pace, simVel);
  const { fuse } = NADES[kind];
  const rolls = kind === 'smoke' || kind === 'decoy';
  let n = 0;
  let gap = 0;
  out[n++].copy(simPos);
  for (let t = 0; t < (rolls ? 5 : fuse); t += PREVIEW_STEP) {
    a.copy(simPos);
    stepNade(world, simPos, simVel, PREVIEW_STEP);
    gap += a.distanceTo(simPos);
    if ((kind === 'molotov' && grounded) || (rolls && t > fuse && simVel.lengthSq() < 0.05)) break;
    if (gap >= 0.32 && n < out.length - 1) {
      out[n++].copy(simPos);
      gap = 0;
    }
  }
  out[n++].copy(simPos);
  return n;
}
/** Ten sam krok co w meczu lokalnym, żeby odbicia wyszły identycznie. */
const PREVIEW_STEP = 1 / 128;
const ZERO = new Vector3();
const ray = new Vector3();
const NO_HOLES: SmokeHole[] = [];
