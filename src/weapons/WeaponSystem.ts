/** Logika broni dla dowolnego zawodnika: strzelanie, odrzut, przeładowanie, zoom, nóż i granaty. */
import { Vector3 } from 'three';
import { DEG, dirFromAngles, wrapAngle } from '../engine/math';
import { U } from '../physics/PlayerMovement';
import { SOLID_BULLET, createTrace } from '../physics/CollisionWorld';
import { activeGun, eyePos, ownedWeapons, type Combatant, type UserCmd } from '../state/Combatant';
import type { SimContext } from '../state/Sim';
import { fireBullet, inaccuracyOf, rayCombatant, type BodyHit } from './Ballistics';
import {
  DRAW_OTHER, GUNS, KNIFE_SPEED, NADE_ORDER, NADE_SPEED, isGun, isNade, recoilAt,
  type NadeId, type WeaponId,
} from './WeaponDefs';

const eye = new Vector3();
const dir = new Vector3();
const end = new Vector3();
const tr = createTrace();
const punch = { yaw: 0, pitch: 0 };

export function maxSpeedOf(c: Combatant): number {
  const id = c.arms.active;
  if (isGun(id)) {
    const d = GUNS[id];
    return (c.arms.zoom > 0 && d.speedZoom ? d.speedZoom : d.speed) * U;
  }
  return (isNade(id) ? NADE_SPEED : KNIFE_SPEED) * U;
}

export function currentInaccuracy(c: Combatant): number {
  const g = activeGun(c);
  return g ? inaccuracyOf(c, GUNS[g.id], GUNS[g.id].speed * U) : 0;
}

export function bestWeapon(c: Combatant): WeaponId {
  const a = c.arms;
  if (a.primary && a.primary.ammo + a.primary.reserve > 0) return a.primary.id;
  if (a.secondary && a.secondary.ammo + a.secondary.reserve > 0) return a.secondary.id;
  return a.primary?.id ?? a.secondary?.id ?? 'knife';
}

export function switchTo(ctx: SimContext, c: Combatant, id: WeaponId): boolean {
  const a = c.arms;
  if (a.active === id || !ownedWeapons(a).includes(id)) return false;
  a.last = a.active;
  a.active = id;
  a.drawStart = ctx.now;
  const d = isGun(id) ? GUNS[id].draw : DRAW_OTHER;
  a.readyAt = ctx.now + d;
  a.nextAttack = Math.max(a.readyAt, isGun(id) ? 0 : a.nextAttack);
  a.reloadEnd = 0;
  a.reloadStart = 0;
  a.zoom = 0;
  a.zoomResume = 0;
  a.nadeState = 0;
  a.recoilIndex = 0;
  a.punch.yaw = a.punch.pitch = 0;
  a.inaccFire = 0;
  a.triggerHeld = true;
  a.trigger2Held = true;
  ctx.bus.emit('draw', { who: c, weapon: id });
  return true;
}

function handleSelect(ctx: SimContext, c: Combatant, sel: NonNullable<UserCmd['select']>): void {
  const a = c.arms;
  switch (sel) {
    case 'primary':
      if (a.primary) switchTo(ctx, c, a.primary.id);
      return;
    case 'secondary':
      if (a.secondary) switchTo(ctx, c, a.secondary.id);
      return;
    case 'knife':
      switchTo(ctx, c, 'knife');
      return;
    case 'c4':
      switchTo(ctx, c, 'c4');
      return;
    case 'nade': {
      const have = NADE_ORDER.filter((n) => a.nades[n] > 0);
      if (!have.length) return;
      const i = have.indexOf(a.active as NadeId);
      switchTo(ctx, c, have[(i + 1) % have.length]);
      return;
    }
    case 'last':
      if (!switchTo(ctx, c, a.last)) switchTo(ctx, c, bestWeapon(c));
      return;
    case 'next':
    case 'prev': {
      const own = ownedWeapons(a);
      const i = own.indexOf(a.active);
      switchTo(ctx, c, own[(i + (sel === 'next' ? 1 : own.length - 1)) % own.length]);
      return;
    }
    default:
      switchTo(ctx, c, sel);
  }
}

export function startReload(ctx: SimContext, c: Combatant): void {
  const g = activeGun(c);
  const a = c.arms;
  if (!g || a.reloadEnd > 0 || ctx.now < a.readyAt) return;
  const def = GUNS[g.id];
  if (g.ammo >= def.mag || g.reserve <= 0) return;
  a.reloadStart = ctx.now;
  a.reloadEnd = ctx.now + def.reload;
  a.zoom = 0;
  a.zoomResume = 0;
  ctx.bus.emit('reload', { who: c, weapon: g.id });
}

/** `frozen` — faza zakupów: można zmieniać broń i przeładować, ale nie strzelać. */
export function updateWeapon(ctx: SimContext, c: Combatant, cmd: UserCmd, dt: number, frozen: boolean): void {
  const a = c.arms;
  const busy = c.planting > 0 || c.defusing > 0;
  // Gracz może zmianą broni anulować odbezpieczony granat; bot kończy rzut.
  if (cmd.select && !busy && (a.nadeState === 0 || c.human)) handleSelect(ctx, c, cmd.select);
  if (cmd.drop && !busy) dropActive(ctx, c);

  const g = activeGun(c);
  if (g) {
    const def = GUNS[g.id];
    const cycle = 60 / def.rpm;
    // Wygaszanie odrzutu i kary za ogień.
    if (ctx.now - a.lastShot > cycle * 1.12) a.recoilIndex = Math.max(0, a.recoilIndex - (3 + a.recoilIndex * 5.5) * dt);
    a.inaccFire *= Math.exp((-2.3 * dt) / def.recovery);
    recoilAt(def, a.recoilIndex, a.punch);

    if (a.reloadEnd > 0 && ctx.now >= a.reloadEnd) {
      const need = Math.min(def.mag - g.ammo, g.reserve);
      g.ammo += need;
      g.reserve -= need;
      a.reloadEnd = 0;
      a.reloadStart = 0;
    }
    if (a.zoomResume > 0 && ctx.now >= a.nextAttack - 0.12 && a.reloadEnd === 0) {
      a.zoom = a.zoomResume;
      a.zoomResume = 0;
      ctx.bus.emit('zoom', { who: c });
    }

    if (cmd.reload && !a.reloadHeld && !busy) startReload(ctx, c);

    if (def.zoom && cmd.attack2 && !a.trigger2Held && ctx.now >= a.readyAt && a.reloadEnd === 0 && !busy) {
      if (a.zoomResume > 0) a.zoomResume = (a.zoomResume + 1) % (def.zoom.levels.length + 1);
      else a.zoom = (a.zoom + 1) % (def.zoom.levels.length + 1);
      ctx.bus.emit('zoom', { who: c });
    }

    const canFire = !frozen && !busy && ctx.now >= a.readyAt && ctx.now >= a.nextAttack && a.reloadEnd === 0;
    if (cmd.attack && canFire && (def.auto || !a.triggerHeld)) {
      if (g.ammo > 0) shoot(ctx, c);
      else {
        ctx.bus.emit('dryFire', { who: c });
        a.nextAttack = ctx.now + 0.25;
        if (g.reserve > 0) startReload(ctx, c);
        else if (!c.human) switchTo(ctx, c, bestWeapon(c));
      }
    }
  } else if (a.active === 'knife') {
    a.punch.yaw = a.punch.pitch = 0;
    if ((cmd.attack || cmd.attack2) && !frozen && !busy && ctx.now >= a.readyAt && ctx.now >= a.nextAttack)
      knife(ctx, c, !cmd.attack);
  } else if (isNade(a.active)) {
    a.punch.yaw = a.punch.pitch = 0;
    updateNade(ctx, c, cmd, frozen || busy);
  }
  a.triggerHeld = cmd.attack;
  a.trigger2Held = cmd.attack2;
  a.reloadHeld = cmd.reload;
}

function shoot(ctx: SimContext, c: Combatant): void {
  const a = c.arms;
  const g = activeGun(c)!;
  const def = GUNS[g.id];
  g.ammo--;
  recoilAt(def, a.recoilIndex, punch);
  eyePos(c, eye);
  const inacc = inaccuracyOf(c, def, def.speed * U);
  fireBullet(ctx, c, def, eye, c.yaw - punch.yaw * DEG, c.pitch + punch.pitch * DEG, inacc);
  a.recoilIndex = Math.min(def.pattern.length - 1 + 0.001, a.recoilIndex + 1);
  if (a.recoilIndex >= def.pattern.length - 1) a.recoilIndex = def.pattern.length - 3;
  recoilAt(def, a.recoilIndex, a.punch);
  a.inaccFire = Math.min(def.inaccFire * 4.5, a.inaccFire + def.inaccFire);
  a.lastShot = ctx.now;
  a.nextAttack = ctx.now + 60 / def.rpm;
  a.shots++;
  if (def.zoom && a.zoom > 0) {
    a.zoomResume = a.zoom;
    a.zoom = 0;
  }
}

function knife(ctx: SimContext, c: Combatant, stab: boolean): void {
  const a = c.arms;
  const chained = ctx.now - a.knifeSwing < 0.8;
  a.knifeSwing = ctx.now;
  a.knifeStab = stab;
  a.nextAttack = ctx.now + (stab ? 1.0 : 0.48);
  eyePos(c, eye);
  dirFromAngles(c.yaw, c.pitch, dir);
  const range = stab ? 1.35 : 1.6;
  end.copy(eye).addScaledVector(dir, range);
  ctx.world.raycast(eye, end, SOLID_BULLET, tr);
  const wallT = range * tr.fraction;
  let best: BodyHit | null = null;
  let victim: Combatant | null = null;
  for (const o of ctx.combatants) {
    if (!o.alive || o.team === c.team) continue;
    const h = rayCombatant(eye, dir, o, 0.18);
    if (h && h.t < wallT + 0.1 && h.t < range && (!best || h.t < best.t)) {
      best = h;
      victim = o;
    }
  }
  if (victim) {
    const back = Math.abs(wrapAngle(victim.yaw - c.yaw)) < Math.PI / 3;
    const amount = stab ? (back ? 180 : 65) : back ? 90 : chained ? 25 : 40;
    const pos = eye.clone().addScaledVector(dir, best!.t);
    ctx.bus.emit('blood', { pos, dir: dir.clone(), head: false });
    ctx.bus.emit('knife', { who: c, stab, hit: 'flesh' });
    ctx.damage(victim, c, { amount, group: 'chest', armorPen: 0.85, weapon: 'knife', dir: dir.clone() });
  } else if (tr.fraction < 1) {
    ctx.bus.emit('impact', { pos: tr.end.clone(), normal: tr.normal.clone(), mat: tr.brush!.mat, exit: false });
    ctx.bus.emit('knife', { who: c, stab, hit: 'wall' });
  } else ctx.bus.emit('knife', { who: c, stab, hit: 'none' });
}

function updateNade(ctx: SimContext, c: Combatant, cmd: UserCmd, blocked: boolean): void {
  const a = c.arms;
  const kind = a.active as NadeId;
  if (a.nadeThrownAt > a.drawStart) {
    // Po rzucie ręka wraca, potem automatyczna zmiana broni.
    if (ctx.now - a.nadeThrownAt > 0.4) {
      a.nadeThrownAt = -10;
      if (a.nades[kind] > 0) {
        a.drawStart = ctx.now;
        a.readyAt = ctx.now + DRAW_OTHER;
      } else {
        const last = a.last;
        const back = !isNade(last) && ownedWeapons(a).includes(last) ? last : bestWeapon(c);
        switchTo(ctx, c, back);
      }
    }
    return;
  }
  if (blocked) {
    a.nadeState = 0;
    return;
  }
  const held = cmd.attack || cmd.attack2;
  if (a.nadeState === 0) {
    if (held && ctx.now >= a.readyAt && !a.triggerHeld && !a.trigger2Held) {
      a.nadeState = 1;
      a.nadePullAt = ctx.now;
      a.nadePower = cmd.attack ? 1 : 0.3;
      ctx.bus.emit('nadePin', { who: c });
    }
    return;
  }
  if (held) {
    const target = cmd.attack && cmd.attack2 ? 0.62 : cmd.attack ? 1 : 0.3;
    a.nadePower = target;
    return;
  }
  if (ctx.now - a.nadePullAt < 0.32) return;
  a.nadeState = 0;
  a.nades[kind]--;
  a.nadeThrownAt = ctx.now;
  ctx.grenades.throw(ctx, c, kind, a.nadePower);
}

function dropActive(ctx: SimContext, c: Combatant): void {
  const a = c.arms;
  if (a.active === 'c4') {
    ctx.dropBomb(c);
    return;
  }
  const g = activeGun(c);
  if (!g) return;
  if (a.primary === g) a.primary = null;
  else a.secondary = null;
  ctx.dropGun(c, g);
  a.active = 'knife';
  switchTo(ctx, c, bestWeapon(c));
  if (a.last === g.id) a.last = 'knife';
}
