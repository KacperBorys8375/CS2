/** Logika broni dla dowolnego zawodnika: strzelanie, odrzut, przeładowanie, zoom, nóż i granaty. */
import { Vector3 } from 'three';
import { DEG, clamp, dirFromAngles, wrapAngle } from '../engine/math';
import { U } from '../physics/PlayerMovement';
import { SOLID_BULLET, createTrace } from '../physics/CollisionWorld';
import { activeGun, eyePos, ownedWeapons, type Combatant, type UserCmd } from '../state/Combatant';
import { has, magOf } from '../state/Perks';
import type { SimContext } from '../state/Sim';
import { altMode, basePenalty, fireGun, inaccuracyOf, rayCombatant, type BodyHit } from './Ballistics';
import { TABLE, applyKick, stepPunch } from './Recoil';
import {
  DRAW_OTHER, GUNS, GUN_SLOTS, KNIFE_SPEED, NADE_ORDER, NADE_SPEED, isGun, isNade,
  type GunDef, type GunId, type NadeId, type WeaponId,
} from './WeaponDefs';

const eye = new Vector3();
const dir = new Vector3();
const end = new Vector3();
const tr = createTrace();

export function maxSpeedOf(c: Combatant): number {
  return gearSpeed(c) * c.haste;
}

/** Prędkość biegu z tym, co zawodnik trzyma w rękach. */
function gearSpeed(c: Combatant): number {
  const id = c.arms.active;
  if (isGun(id)) {
    const d = GUNS[id];
    const a = c.arms;
    const base = d.speedAlt && (a.zoom > 0 || a.cockAt > 0) ? d.speedAlt : d.speed;
    return base * (d.speedFire && a.recoilIndex > 0.5 ? d.speedFire : 1) * U;
  }
  return (isNade(id) ? NADE_SPEED : KNIFE_SPEED) * U;
}

export function currentInaccuracy(c: Combatant): number {
  const g = activeGun(c);
  if (!g) return 0;
  const def = GUNS[g.id];
  return inaccuracyOf(c, altMode(c, def) ? def.alt : def.acc, gearSpeed(c));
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
  const old = activeGun(c);
  if (old) old.nextAt = a.nextAttack;
  a.last = a.active;
  a.active = id;
  a.drawStart = ctx.now;
  const d = isGun(id) ? GUNS[id].draw : DRAW_OTHER;
  a.readyAt = ctx.now + d;
  // Każda broń ma własny zegar: schowanie jej nie skraca rygla ani zamachu nożem.
  a.nextAttack = Math.max(a.readyAt, activeGun(c)?.nextAt ?? 0, id === 'knife' ? a.knifeSwing + (a.knifeStab ? STAB : SLASH) : 0);
  a.reloadEnd = 0;
  a.reloadStart = 0;
  a.seated = false;
  a.zoom = 0;
  a.zoomResume = 0;
  a.nadeState = 0;
  a.burstLeft = 0;
  a.cockAt = 0;
  a.recoilIndex = 0;
  a.penalty = 0;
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
      // Klawisz 3 przełącza między nożem a paralizatorem.
      switchTo(ctx, c, a.active === 'knife' && a.taser ? a.taser.id : 'knife');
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
  if (g.ammo >= magOf(c, def) || g.reserve <= 0) return;
  a.zoom = 0;
  a.zoomResume = 0;
  a.burstLeft = 0;
  a.cockAt = 0;
  beginReload(ctx, c, def);
}

/** Odstęp między pchnięciami i między cięciami nożem. */
const STAB = 1;
const SLASH = 0.48;

/**
 * W której części przeładowania nowy magazynek siedzi w broni: zgrane z ruchem dłoni i stuknięciem.
 * Od tej chwili naboje są w środku, a resztę ruchu można przerwać zmianą broni.
 */
const SEATED: Partial<Record<GunId, number>> = { dualies: 0.7, cz75: 0.56, r8: 0.55 };
export const seatedAt = (def: GunDef): number => (def.shellReload ? 1 : (SEATED[def.id] ?? (def.kind === 'mg' ? 0.62 : 0.59)));

const reloadTime = (c: Combatant, def: GunDef): number => def.reload * (has(c, 'reload') ? 0.65 : 1);

/** Zegar przeładowania: całego magazynka albo jednego naboju. */
function beginReload(ctx: SimContext, c: Combatant, def: GunDef): void {
  c.arms.reloadStart = ctx.now;
  c.arms.reloadEnd = ctx.now + reloadTime(c, def);
  c.arms.seated = false;
  ctx.bus.emit('reload', { who: c, weapon: def.id });
}

/** Ciche przeładowanie z CS2 (wrzesień 2026): przytrzymane R trwa prawie dwa razy dłużej, ale niemal go nie słychać. */
const QUIET_PACE = 1.915;
/** Zwykłe wciśnięcie klawisza jest krótsze, więc nie zwalnia przypadkiem. */
const QUIET_AFTER = 0.2;

/** Tempo widać po długości przeładowania, więc nie potrzebuje osobnego pola w stanie ani w sieci. */
export function quietReload(c: Combatant): boolean {
  const g = activeGun(c), a = c.arms;
  return g !== null && a.reloadEnd > 0 && a.reloadEnd - a.reloadStart > reloadTime(c, GUNS[g.id]) * 1.3;
}

function paceReload(ctx: SimContext, c: Combatant, def: GunDef, held: boolean): void {
  const a = c.arms;
  const quiet = quietReload(c);
  if (def.shellReload || held === quiet || (held && ctx.now - a.reloadStart < QUIET_AFTER)) return;
  // Postęp zostaje ten sam, zmienia się tylko tempo reszty.
  const done = (ctx.now - a.reloadStart) / (a.reloadEnd - a.reloadStart);
  const len = reloadTime(c, def) * (held ? QUIET_PACE : 1);
  a.reloadStart = ctx.now - done * len;
  a.reloadEnd = a.reloadStart + len;
  ctx.bus.emit('reloadPace', { who: c, quiet: held });
}

/** Kara celności rośnie od razu do wartości dla postawy, a opada wykładniczo. */
function settle(c: Combatant, def: GunDef, dt: number): void {
  const a = c.arms;
  const base = basePenalty(c, altMode(c, def) ? def.alt : def.acc);
  if (base >= a.penalty) {
    a.penalty = base;
    return;
  }
  // W długiej serii lufa uspokaja się wolniej (w Negevie odwrotnie).
  const r = def.recover;
  const k = Math.min(1, Math.max(0, (a.recoilIndex - r.from) / (r.to - r.from)));
  const low = !c.body.onGround || c.body.duck > 0.9;
  const time = low ? r.crouch + (r.crouchEnd - r.crouch) * k : r.stand + (r.standEnd - r.stand) * k;
  a.penalty = base + (a.penalty - base) * Math.exp((-Math.LN10 * dt) / time);
}

/** Po przerwie w ogniu wzór wraca do początku: po pół sekundy zostaje z niego jedna dziesiąta. */
const INDEX_DECAY = Math.LN10 * 2;

/** `frozen` — faza zakupów: można zmieniać broń i przeładować, ale nie strzelać. */
export function updateWeapon(ctx: SimContext, c: Combatant, cmd: UserCmd, dt: number, frozen: boolean): void {
  const a = c.arms;
  const busy = c.planting > 0 || c.defusing > 0;
  stepPunch(a.punch, a.punchVel, dt);
  // Gracz może zmianą broni anulować odbezpieczony granat; bot kończy rzut.
  if (cmd.select && !busy && (a.nadeState === 0 || c.human)) handleSelect(ctx, c, cmd.select);
  if (cmd.drop && !busy) dropActive(ctx, c);

  // Paralizator ładuje się także schowany.
  if (a.taser && a.taser.ammo === 0 && ctx.now >= a.taserAt) a.taser.ammo = 1;

  const g = activeGun(c);
  if (g) {
    const def = GUNS[g.id];
    if (ctx.now > a.lastShot + def.cycle * 1.1) a.recoilIndex *= Math.exp(-INDEX_DECAY * dt);
    settle(c, def, dt);

    const mag = magOf(c, def);
    if (a.reloadEnd > 0 && !a.seated && ctx.now >= a.reloadStart + (a.reloadEnd - a.reloadStart) * seatedAt(def)) {
      // Magazynek wymienia się w całości: naboje, które w nim zostały, przepadają.
      g.ammo = def.shellReload ? g.ammo + 1 : mag;
      g.reserve--;
      a.seated = true;
    }
    if (a.reloadEnd > 0 && ctx.now >= a.reloadEnd) {
      a.reloadEnd = 0;
      a.reloadStart = 0;
      a.seated = false;
      if (def.shellReload && g.ammo < mag && g.reserve > 0 && !cmd.attack) beginReload(ctx, c, def);
    }
    if (a.zoomResume > 0 && ctx.now >= a.nextAttack - 0.12 && a.reloadEnd === 0) {
      a.zoom = a.zoomResume;
      a.zoomResume = 0;
      ctx.bus.emit('zoom', { who: c });
    }

    // Pusta broń przeładowuje się sama, gdy palec schodzi ze spustu.
    const spent = g.ammo === 0 && !cmd.attack && !cmd.attack2 && a.burstLeft === 0 && ctx.now >= a.nextAttack;
    if (((cmd.reload && !a.reloadHeld) || spent) && !busy) startReload(ctx, c);
    if (a.reloadEnd > 0) paceReload(ctx, c, def, cmd.reload && a.reloadHeld);

    if (def.zoom && cmd.attack2 && !a.trigger2Held && ctx.now >= a.readyAt && a.reloadEnd === 0 && !busy) {
      if (a.zoomResume > 0) a.zoomResume = (a.zoomResume + 1) % (def.zoom.levels.length + 1);
      else a.zoom = (a.zoom + 1) % (def.zoom.levels.length + 1);
      a.trigger2Held = true;
      ctx.bus.emit('zoom', { who: c });
    } else if (def.burst && cmd.attack2 && !a.trigger2Held && ctx.now >= a.readyAt && a.burstLeft === 0) {
      g.burst = !g.burst;
      a.trigger2Held = true;
      ctx.bus.emit('fireMode', { who: c, burst: g.burst });
    }

    // Ładowanie po jednym naboju można w każdej chwili przerwać strzałem.
    const loading = a.reloadEnd > 0 && !(def.shellReload && g.ammo > 0);
    const canFire = !frozen && !busy && ctx.now >= a.readyAt && ctx.now >= a.nextAttack && !loading;
    const pressed = def.windup ? pullTrigger(ctx, c, def, cmd, canFire) : cmd.attack && (def.auto || !a.triggerHeld);
    if (a.burstLeft > 0) {
      if (frozen || busy || g.ammo <= 0) a.burstLeft = 0;
      else if (ctx.now >= a.nextAttack) burstShot(ctx, c, def);
    } else if (pressed && canFire) {
      a.triggerHeld = cmd.attack;
      a.trigger2Held = cmd.attack2;
      a.reloadEnd = 0;
      a.reloadStart = 0;
      a.seated = false;
      if (g.ammo > 0) {
        if (g.burst && def.burst) {
          a.burstLeft = def.burst.shots;
          burstShot(ctx, c, def);
        } else shoot(ctx, c, def.fan !== undefined && !cmd.attack);
      } else {
        ctx.bus.emit('dryFire', { who: c });
        a.nextAttack = ctx.now + 0.25;
        if (g.reserve > 0) startReload(ctx, c);
        else if (!c.human) switchTo(ctx, c, bestWeapon(c));
      }
    }
  } else if (a.active === 'knife') {
    if ((cmd.attack || cmd.attack2) && !frozen && !busy && ctx.now >= a.readyAt && ctx.now >= a.nextAttack)
      knife(ctx, c, !cmd.attack);
  } else if (isNade(a.active)) {
    updateNade(ctx, c, cmd, dt, frozen || busy);
  }
  // Puszczony przycisk zeruje znacznik, a wciśnięcie, które jeszcze nic nie zrobiło, czeka dalej.
  a.triggerHeld &&= cmd.attack;
  a.trigger2Held &&= cmd.attack2;
  a.reloadHeld = cmd.reload;
}

/** Rewolwer: strzał pada dopiero po dociągnięciu spustu; PPM strzela od razu, ale niecelnie. */
function pullTrigger(ctx: SimContext, c: Combatant, def: GunDef, cmd: UserCmd, canFire: boolean): boolean {
  const a = c.arms;
  if (cmd.attack2 && !cmd.attack && def.fan) {
    a.cockAt = 0;
    return !a.trigger2Held;
  }
  if (!cmd.attack || !canFire) {
    a.cockAt = 0;
    return false;
  }
  if (a.cockAt === 0) {
    a.cockAt = ctx.now;
    ctx.bus.emit('cock', { who: c });
    return false;
  }
  if (ctx.now - a.cockAt < def.windup!) return false;
  a.cockAt = 0;
  return true;
}

function burstShot(ctx: SimContext, c: Combatant, def: GunDef): void {
  const a = c.arms;
  shoot(ctx, c);
  a.burstLeft--;
  a.nextAttack = ctx.now + (a.burstLeft > 0 ? def.burst!.gap : def.burst!.pause);
}

/** `fan` — szybki, niecelny strzał rewolweru spod prawego przycisku. */
function shoot(ctx: SimContext, c: Combatant, fan = false): void {
  const a = c.arms;
  const g = activeGun(c)!;
  const def = GUNS[g.id];
  const alt = fan || altMode(c, def);
  const acc = alt ? def.alt : def.acc;
  g.ammo--;
  eyePos(c, eye);
  fireGun(ctx, c, def, eye, c.yaw - a.punch.yaw * DEG, c.pitch + a.punch.pitch * DEG, inaccuracyOf(c, acc, gearSpeed(c)), acc);
  applyKick(a.punchVel, (alt ? def.altKicks : def.kicks)[Math.floor(a.recoilIndex) % TABLE], has(c, 'recoil') ? 0.75 : 1);
  a.recoilIndex++;
  a.penalty = Math.min(2000, a.penalty + acc.fire);
  a.lastShot = ctx.now;
  // Odstęp liczymy od chwili, w której strzał był należny, a nie od końca kroku: inaczej broń strzelałaby wolniej.
  const due = ctx.now - a.nextAttack < STEP_SLACK ? a.nextAttack : ctx.now;
  a.nextAttack = due + (fan ? def.fan! : def.cycle);
  a.shots++;
  if (def.recharge) a.taserAt = ctx.now + def.recharge;
  if (def.zoom && !def.zoom.hold && a.zoom > 0) {
    a.zoomResume = a.zoom;
    a.zoom = 0;
  }
}

/** Najdłuższy krok symulacji z małym zapasem. */
const STEP_SLACK = 1 / 60;

/** Lądowanie rozchwiewa celownik proporcjonalnie do prędkości upadku; kara gaśnie jak po strzale. */
export function landPenalty(c: Combatant, fall: number): void {
  const g = activeGun(c);
  if (!g) return;
  const def = GUNS[g.id];
  c.arms.penalty = Math.min(2000, c.arms.penalty + (fall / U) * (altMode(c, def) ? def.alt : def.acc).land);
}

function knife(ctx: SimContext, c: Combatant, stab: boolean): void {
  const a = c.arms;
  const chained = ctx.now - a.knifeSwing < 0.8;
  a.knifeSwing = ctx.now;
  a.knifeStab = stab;
  a.nextAttack = ctx.now + (stab ? STAB : SLASH);
  eyePos(c, eye);
  dirFromAngles(c.yaw, c.pitch, dir);
  const range = stab ? 1.35 : 1.6;
  end.copy(eye).addScaledVector(dir, range);
  ctx.world.raycast(eye, end, SOLID_BULLET, tr);
  const wallT = range * tr.fraction;
  let best: BodyHit | null = null;
  let victim: Combatant | null = null;
  for (const o of ctx.combatants) {
    if (!o.alive || o === c || (o.team === c.team && !ctx.teamFire)) continue;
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
    ctx.damage(victim, c, { amount, group: 'chest', armorPen: 0.85, weapon: 'knife', dir: dir.clone(), tag: 0.5 });
  } else if (tr.fraction < 1) {
    ctx.bus.emit('impact', { pos: tr.end.clone(), normal: tr.normal.clone(), mat: tr.brush!.mat, exit: false });
    ctx.bus.emit('knife', { who: c, stab, hit: 'wall' });
  } else ctx.bus.emit('knife', { who: c, stab, hit: 'none' });
}

/** O tyle na sekundę siła rzutu zbliża się do tej z wciśniętych przycisków; dzięki temu puszczenie ich niejednocześnie nie psuje rzutu. */
const POWER_RATE = 1.3;
const nadePower = (cmd: UserCmd): number => (cmd.attack && cmd.attack2 ? 0.5 : cmd.attack ? 1 : 0);

function updateNade(ctx: SimContext, c: Combatant, cmd: UserCmd, dt: number, blocked: boolean): void {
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
      a.triggerHeld = cmd.attack;
      a.trigger2Held = cmd.attack2;
      a.nadePullAt = ctx.now;
      a.nadePower = nadePower(cmd);
      ctx.bus.emit('nadePin', { who: c });
    }
    return;
  }
  if (held) {
    a.nadePower += clamp(nadePower(cmd) - a.nadePower, -POWER_RATE * dt, POWER_RATE * dt);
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
  if (isNade(a.active)) {
    const kind = a.active;
    if (a.nadeState !== 0 || a.nades[kind] === 0) return;
    a.nades[kind]--;
    ctx.drop(c, kind);
    if (a.nades[kind] === 0) switchTo(ctx, c, bestWeapon(c));
    return;
  }
  const g = activeGun(c);
  if (!g) return;
  for (const s of GUN_SLOTS) if (a[s] === g) a[s] = null;
  ctx.dropGun(c, g);
  a.active = 'knife';
  // Gdy nóż już zostaje w ręku, `switchTo` niczego nie sprząta po wyrzuconej broni.
  a.zoom = a.zoomResume = a.reloadStart = a.reloadEnd = a.burstLeft = 0;
  a.seated = false;
  switchTo(ctx, c, bestWeapon(c));
  if (a.last === g.id) a.last = 'knife';
}
