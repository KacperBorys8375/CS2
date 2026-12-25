/**
 * Stan zawodnika jako płaska tablica liczb. Przez sieć lecą tylko pola, które zmieniły się od poprzedniej
 * wiadomości (kanał jest niezawodny i uporządkowany, więc baza zawsze się zgadza).
 */
import { wrapAngle } from '../engine/math';
import type { SurfaceMat } from '../physics/CollisionWorld';
import { freshGun, type Combatant, type GunState } from '../state/Combatant';
import { GUNS, NADE_ORDER, isGun, type GunId, type GunSlot, type WeaponId } from '../weapons/WeaponDefs';
import type { Reader, Writer } from './bytes';

type Kind = 'u8' | 'u16' | 'i16' | 'f32' | 'f64';
const LIMIT: Partial<Record<Kind, [number, number]>> = { u8: [0, 255], u16: [0, 65535], i16: [-32768, 32767] };

export interface Field {
  kind: Kind;
  scale: number;
  get(c: Combatant): number;
  set(c: Combatant, v: number): void;
}

export const WEAPONS: readonly (WeaponId | 'bomb' | 'fall')[] = [...(Object.keys(GUNS) as GunId[]), 'knife', ...NADE_ORDER, 'c4', 'bomb', 'fall'];
export const MATS: readonly SurfaceMat[] = ['sand', 'concrete', 'brick', 'plaster', 'wood', 'metal', 'tile', 'cloth'];
export const weaponIndex = (w: WeaponId | 'bomb' | 'fall'): number => WEAPONS.indexOf(w);

const f = (kind: Kind, get: Field['get'], set: Field['set'], scale = 1): Field => ({ kind, scale, get, set });
const bits = (list: [(c: Combatant) => boolean, (c: Combatant, v: boolean) => unknown][]): Field =>
  f('u8', (c) => list.reduce((n, [g], i) => n | (g(c) ? 1 << i : 0), 0), (c, v) => list.forEach(([, s], i) => s(c, (v & (1 << i)) !== 0)));

const gun = (slot: GunSlot): Field[] => {
  const of = (c: Combatant): GunState | null => c.arms[slot];
  return [
    f('u8', (c) => (of(c) ? weaponIndex(of(c)!.id) + 1 : 0), (c, v) => {
      const id = v > 0 ? WEAPONS[v - 1] : null;
      if (id === null || !isGun(id as WeaponId)) c.arms[slot] = null;
      else if (of(c)?.id !== id) c.arms[slot] = freshGun(id as GunId);
    }),
    f('u8', (c) => of(c)?.skin ?? 0, (c, v) => of(c) && (of(c)!.skin = v)),
    f('u16', (c) => of(c)?.tune ?? 0, (c, v) => of(c) && (of(c)!.tune = v)),
    f('u8', (c) => of(c)?.ammo ?? 0, (c, v) => of(c) && (of(c)!.ammo = v)),
    f('u16', (c) => of(c)?.reserve ?? 0, (c, v) => of(c) && (of(c)!.reserve = v)),
  ];
};

const P = 500;
const A = 10000;

/** Pola interpolowane między migawkami (kolejność ma znaczenie: MOTION liczy się od początku PUBLIC). */
const MOTION_FIELDS: Field[] = [
  f('i16', (c) => c.body.pos.x, (c, v) => (c.body.pos.x = v), P),
  f('i16', (c) => c.body.pos.y, (c, v) => (c.body.pos.y = v), P),
  f('i16', (c) => c.body.pos.z, (c, v) => (c.body.pos.z = v), P),
  f('u8', (c) => c.body.height, (c, v) => (c.body.height = v), 120),
  f('u8', (c) => c.body.duck, (c, v) => (c.body.duck = v), 250),
  f('i16', (c) => c.pitch, (c, v) => (c.pitch = v), A),
  f('i16', (c) => wrapAngle(c.yaw), (c, v) => (c.yaw = v), A),
];
export const MOTION = MOTION_FIELDS.length;
export const YAW_FIELD = MOTION - 1;
export const POS_SCALE = P;

/** Widoczne dla wszystkich: model, animacje, tabela wyników, HUD obserwowanego. */
export const PUBLIC: readonly Field[] = [
  ...MOTION_FIELDS,
  f('i16', (c) => c.body.vel.x, (c, v) => (c.body.vel.x = v), P),
  f('i16', (c) => c.body.vel.y, (c, v) => (c.body.vel.y = v), P),
  f('i16', (c) => c.body.vel.z, (c, v) => (c.body.vel.z = v), P),
  bits([
    [(c) => c.alive, (c, v) => (c.alive = v)],
    [(c) => c.body.onGround, (c, v) => (c.body.onGround = v)],
    [(c) => c.body.walking, (c, v) => (c.body.walking = v)],
    [(c) => c.helmet, (c, v) => (c.helmet = v)],
    [(c) => c.kit, (c, v) => (c.kit = v)],
    [(c) => c.arms.c4, (c, v) => (c.arms.c4 = v)],
    [(c) => c.arms.knifeStab, (c, v) => (c.arms.knifeStab = v)],
    [(c) => c.team === 'CT', (c, v) => (c.team = v ? 'CT' : 'T')],
  ]),
  f('u8', (c) => c.stride, (c, v) => (c.stride = v), 250),
  f('u16', (c) => c.hp, (c, v) => (c.hp = v)),
  f('u16', (c) => c.maxHp, (c, v) => (c.maxHp = v)),
  f('u8', (c) => c.armor, (c, v) => (c.armor = v)),
  f('u16', (c) => c.money, (c, v) => (c.money = v)),
  f('u8', (c) => weaponIndex(c.arms.active), (c, v) => (c.arms.active = (WEAPONS[v] ?? 'knife') as WeaponId)),
  ...gun('primary'),
  ...gun('secondary'),
  ...gun('taser'),
  bits([
    [(c) => c.arms.primary?.burst ?? false, (c, v) => c.arms.primary && (c.arms.primary.burst = v)],
    [(c) => c.arms.secondary?.burst ?? false, (c, v) => c.arms.secondary && (c.arms.secondary.burst = v)],
  ]),
  f('f32', (c) => c.arms.cockAt, (c, v) => (c.arms.cockAt = v)),
  ...NADE_ORDER.map((n) => f('u8', (c) => c.arms.nades[n], (c, v) => (c.arms.nades[n] = v))),
  f('f32', (c) => c.arms.drawStart, (c, v) => (c.arms.drawStart = v)),
  f('f32', (c) => c.arms.reloadStart, (c, v) => (c.arms.reloadStart = v)),
  f('f32', (c) => c.arms.reloadEnd, (c, v) => (c.arms.reloadEnd = v)),
  f('f32', (c) => c.arms.lastShot, (c, v) => (c.arms.lastShot = v)),
  f('u16', (c) => c.arms.shots & 65535, (c, v) => (c.arms.shots = v)),
  f('u8', (c) => c.arms.zoom, (c, v) => (c.arms.zoom = v)),
  f('u8', (c) => c.arms.nadeState, (c, v) => (c.arms.nadeState = v as 0 | 1)),
  f('u8', (c) => c.arms.nadePower, (c, v) => (c.arms.nadePower = v), 200),
  f('f32', (c) => c.arms.nadePullAt, (c, v) => (c.arms.nadePullAt = v)),
  f('f32', (c) => c.arms.nadeThrownAt, (c, v) => (c.arms.nadeThrownAt = v)),
  f('f32', (c) => c.arms.knifeSwing, (c, v) => (c.arms.knifeSwing = v)),
  f('i16', (c) => c.arms.punch.yaw, (c, v) => (c.arms.punch.yaw = v), 500),
  f('i16', (c) => c.arms.punch.pitch, (c, v) => (c.arms.punch.pitch = v), 500),
  f('u8', (c) => c.arms.recoilIndex, (c, v) => (c.arms.recoilIndex = v)),
  f('u16', (c) => c.arms.penalty, (c, v) => (c.arms.penalty = v), 60),
  f('f32', (c) => c.flashStart, (c, v) => (c.flashStart = v)),
  f('f32', (c) => c.flashUntil, (c, v) => (c.flashUntil = v)),
  f('u8', (c) => c.flashPower, (c, v) => (c.flashPower = v), 120),
  f('u16', (c) => c.planting, (c, v) => (c.planting = v), 4000),
  f('u16', (c) => c.defusing, (c, v) => (c.defusing = v), 4000),
  f('f32', (c) => c.spottedUntil, (c, v) => (c.spottedUntil = v)),
  f('i16', (c) => c.spottedPos.x, (c, v) => (c.spottedPos.x = v), 100),
  f('i16', (c) => c.spottedPos.y, (c, v) => (c.spottedPos.y = v), 100),
  f('i16', (c) => c.spottedPos.z, (c, v) => (c.spottedPos.z = v), 100),
  f('f32', (c) => c.diedAt, (c, v) => (c.diedAt = v)),
  f('i16', (c) => c.stats.kills, (c, v) => (c.stats.kills = v)),
  f('u8', (c) => c.stats.deaths, (c, v) => (c.stats.deaths = v)),
  f('u8', (c) => c.stats.assists, (c, v) => (c.stats.assists = v)),
  f('u16', (c) => c.stats.damage, (c, v) => (c.stats.damage = v)),
  f('u8', (c) => c.stats.headshots, (c, v) => (c.stats.headshots = v)),
  f('u8', (c) => c.stats.mvps, (c, v) => (c.stats.mvps = v)),
  f('u8', (c) => c.stats.plants, (c, v) => (c.stats.plants = v)),
  f('u8', (c) => c.stats.defuses, (c, v) => (c.stats.defuses = v)),
  f('f32', (c) => c.respawnAt, (c, v) => (c.respawnAt = v)),
  f('u8', (c) => c.level, (c, v) => (c.level = v)),
  f('u8', (c) => c.roundKills, (c, v) => (c.roundKills = v)),
  // Trzy numery kart; 255 = brak, a krótsza oferta to krótsza lista.
  ...[0, 1, 2].map((i) => f('u8', (c) => c.offer[i] ?? 255, (c, v) => {
    if (v < 255) c.offer[i] = v;
    else c.offer.length = Math.min(c.offer.length, i);
  })),
  f('u8', (c) => c.pick + 1, (c, v) => (c.pick = v - 1)),
  f('u16', (c) => c.perks, (c, v) => (c.perks = v)),
  f('i16', (c) => wrapAngle(c.spawnYaw), (c, v) => (c.spawnYaw = v), A),
  f('u16', (c) => c.roundDamage, (c, v) => (c.roundDamage = v)),
];

const num = (get: Field['get'], set: Field['set']): Field => f('f64', get, set);

/** Pełna dokładność dla własnej postaci: przewidywanie u gracza startuje z identycznych liczb co na serwerze. */
export const SELF: readonly Field[] = [
  num((c) => c.body.pos.x, (c, v) => (c.body.pos.x = v)),
  num((c) => c.body.pos.y, (c, v) => (c.body.pos.y = v)),
  num((c) => c.body.pos.z, (c, v) => (c.body.pos.z = v)),
  num((c) => c.body.vel.x, (c, v) => (c.body.vel.x = v)),
  num((c) => c.body.vel.y, (c, v) => (c.body.vel.y = v)),
  num((c) => c.body.vel.z, (c, v) => (c.body.vel.z = v)),
  num((c) => c.body.duck, (c, v) => (c.body.duck = v)),
  num((c) => c.body.height, (c, v) => (c.body.height = v)),
  num((c) => c.body.stamina, (c, v) => (c.body.stamina = v)),
  num((c) => c.body.velModifier, (c, v) => (c.body.velModifier = v)),
  num((c) => c.body.duckSpeed, (c, v) => (c.body.duckSpeed = v)),
  bits([
    [(c) => c.body.jumpHeld, (c, v) => (c.body.jumpHeld = v)],
    [(c) => c.body.duckHeld, (c, v) => (c.body.duckHeld = v)],
    [(c) => c.arms.triggerHeld, (c, v) => (c.arms.triggerHeld = v)],
    [(c) => c.arms.trigger2Held, (c, v) => (c.arms.trigger2Held = v)],
    [(c) => c.arms.reloadHeld, (c, v) => (c.arms.reloadHeld = v)],
    [(c) => c.arms.seated, (c, v) => (c.arms.seated = v)],
  ]),
  num((c) => c.arms.primary?.nextAt ?? 0, (c, v) => c.arms.primary && (c.arms.primary.nextAt = v)),
  num((c) => c.arms.secondary?.nextAt ?? 0, (c, v) => c.arms.secondary && (c.arms.secondary.nextAt = v)),
  f('u8', (c) => Math.max(0, MATS.indexOf(c.body.groundMat)), (c, v) => (c.body.groundMat = MATS[v] ?? 'sand')),
  f('u8', (c) => weaponIndex(c.arms.last), (c, v) => (c.arms.last = (WEAPONS[v] ?? 'knife') as WeaponId)),
  num((c) => c.arms.drawStart, (c, v) => (c.arms.drawStart = v)),
  num((c) => c.arms.readyAt, (c, v) => (c.arms.readyAt = v)),
  num((c) => c.arms.nextAttack, (c, v) => (c.arms.nextAttack = v)),
  num((c) => c.arms.reloadStart, (c, v) => (c.arms.reloadStart = v)),
  num((c) => c.arms.reloadEnd, (c, v) => (c.arms.reloadEnd = v)),
  num((c) => c.arms.recoilIndex, (c, v) => (c.arms.recoilIndex = v)),
  num((c) => c.arms.punch.yaw, (c, v) => (c.arms.punch.yaw = v)),
  num((c) => c.arms.punch.pitch, (c, v) => (c.arms.punch.pitch = v)),
  num((c) => c.arms.punchVel.yaw, (c, v) => (c.arms.punchVel.yaw = v)),
  num((c) => c.arms.punchVel.pitch, (c, v) => (c.arms.punchVel.pitch = v)),
  num((c) => c.arms.penalty, (c, v) => (c.arms.penalty = v)),
  num((c) => c.arms.lastShot, (c, v) => (c.arms.lastShot = v)),
  num((c) => c.arms.burstLeft, (c, v) => (c.arms.burstLeft = v)),
  num((c) => c.arms.cockAt, (c, v) => (c.arms.cockAt = v)),
  num((c) => c.arms.taserAt, (c, v) => (c.arms.taserAt = v)),
  num((c) => c.arms.zoomResume, (c, v) => (c.arms.zoomResume = v)),
  num((c) => c.arms.nadePullAt, (c, v) => (c.arms.nadePullAt = v)),
  num((c) => c.arms.nadePower, (c, v) => (c.arms.nadePower = v)),
  num((c) => c.arms.nadeThrownAt, (c, v) => (c.arms.nadeThrownAt = v)),
  num((c) => c.arms.knifeSwing, (c, v) => (c.arms.knifeSwing = v)),
  num((c) => c.rushUntil, (c, v) => (c.rushUntil = v)),
  num((c) => c.planting, (c, v) => (c.planting = v)),
  num((c) => c.defusing, (c, v) => (c.defusing = v)),
  num((c) => c.stepDist, (c, v) => (c.stepDist = v)),
];

/** Przepisuje stan do tablicy w postaci, w jakiej pójdzie przez sieć (już zaokrąglonej). */
export function sample(fields: readonly Field[], c: Combatant, out: Float64Array, at: number): void {
  for (let i = 0; i < fields.length; i++) {
    const d = fields[i];
    let v = d.get(c);
    if (d.kind === 'f32') v = Math.fround(v);
    else if (d.kind !== 'f64') {
      const [lo, hi] = LIMIT[d.kind]!;
      // Dodanie zera zamienia -0 na 0, inaczej porównanie z bazą widziałoby zmianę.
      v = Math.min(hi, Math.max(lo, Math.round(v * d.scale))) + 0;
    }
    out[at + i] = v;
  }
}

export function apply(fields: readonly Field[], c: Combatant, src: Float64Array, at: number, from = 0): void {
  for (let i = from; i < fields.length; i++) fields[i].set(c, src[at + i] / fields[i].scale);
}

/** Zapisuje różnice względem `base` i uaktualnia bazę. */
export function writeDelta(w: Writer, fields: readonly Field[], cur: Float64Array, base: Float64Array, at: number): void {
  const groups = Math.ceil(fields.length / 8);
  let head = 0;
  const masks = maskBuf;
  for (let g = 0; g < groups; g++) {
    let m = 0;
    for (let b = 0; b < 8; b++) {
      const i = at + g * 8 + b;
      if (g * 8 + b < fields.length && !Object.is(cur[i], base[i])) m |= 1 << b;
    }
    masks[g] = m;
    if (m) head |= 1 << g;
  }
  w.u16(head);
  for (let g = 0; g < groups; g++) {
    if (!masks[g]) continue;
    w.u8(masks[g]);
    for (let b = 0; b < 8; b++) {
      if (!(masks[g] & (1 << b))) continue;
      const i = g * 8 + b;
      w[fields[i].kind](cur[at + i]);
      base[at + i] = cur[at + i];
    }
  }
}

export function readDelta(r: Reader, fields: readonly Field[], into: Float64Array, at: number): void {
  const head = r.u16();
  for (let g = 0; g < 16; g++) {
    if (!(head & (1 << g))) continue;
    const m = r.u8();
    for (let b = 0; b < 8; b++) {
      const i = g * 8 + b;
      if (m & (1 << b) && i < fields.length) into[at + i] = r[fields[i].kind]();
    }
  }
}
const maskBuf = new Uint8Array(16);
