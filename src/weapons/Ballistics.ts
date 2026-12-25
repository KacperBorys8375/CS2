/** Hitscan: hitboxy (kapsuły), obrażenia zależne od dystansu i przestrzeliny przez cienkie materiały. */
import { Vector3 } from 'three';
import { dirFromAngles } from '../engine/math';
import { SOLID_BULLET, createTrace, type Brush } from '../physics/CollisionWorld';
import { JUMP_SPEED, U } from '../physics/PlayerMovement';
import { heldGun, type Combatant } from '../state/Combatant';
import { has } from '../state/Perks';
import type { HitGroup } from '../state/Events';
import type { SimContext } from '../state/Sim';
import type { Accuracy, GunDef } from './WeaponDefs';

export interface Hitbox {
  group: HitGroup;
  a: Vector3;
  b: Vector3;
  r: number;
}

const boxes: Hitbox[] = [
  { group: 'head', a: new Vector3(), b: new Vector3(), r: 0.135 },
  { group: 'chest', a: new Vector3(), b: new Vector3(), r: 0.17 },
  { group: 'chest', a: new Vector3(), b: new Vector3(), r: 0.1 },
  { group: 'stomach', a: new Vector3(), b: new Vector3(), r: 0.17 },
  { group: 'legs', a: new Vector3(), b: new Vector3(), r: 0.095 },
  { group: 'legs', a: new Vector3(), b: new Vector3(), r: 0.095 },
];

/** Położenie głowy: lekko przed osią ciała, zgodnie z modelem 3D. */
export function headPos(c: Combatant, out: Vector3): Vector3 {
  const f = 0.06 + 0.1 * c.body.duck;
  return out.set(
    c.body.pos.x - Math.sin(c.yaw) * f,
    c.body.pos.y + c.body.height - 0.16,
    c.body.pos.z - Math.cos(c.yaw) * f,
  );
}

/** Zwraca współdzieloną tablicę — nie przechowywać referencji. */
export function hitboxes(c: Combatant): readonly Hitbox[] {
  const { pos, height: h, duck } = c.body;
  const fx = -Math.sin(c.yaw);
  const fz = -Math.cos(c.yaw);
  const rx = Math.cos(c.yaw);
  const rz = -Math.sin(c.yaw);
  const set = (v: Vector3, right: number, up: number, fwd: number): void => {
    v.set(pos.x + rx * right + fx * fwd, pos.y + up, pos.z + rz * right + fz * fwd);
  };
  headPos(c, boxes[0].a);
  boxes[0].b.copy(boxes[0].a);
  boxes[0].b.y += 0.04;
  const lean = 0.03 + 0.08 * duck;
  const hip = h * 0.53 - 0.1 * duck;
  set(boxes[1].a, 0, h - 0.46, lean);
  set(boxes[1].b, 0, hip + 0.28, lean * 0.6);
  set(boxes[2].a, -0.2, h - 0.42, lean);
  set(boxes[2].b, 0.2, h - 0.42, lean);
  set(boxes[3].a, 0, hip + 0.14, 0);
  set(boxes[3].b, 0, hip, 0);
  const knee = 0.18 * duck;
  set(boxes[4].a, -0.11, hip - 0.08, knee);
  set(boxes[4].b, -0.12, 0.08, -0.05 * duck);
  set(boxes[5].a, 0.11, hip - 0.08, knee);
  set(boxes[5].b, 0.12, 0.08, -0.05 * duck);
  return boxes;
}

/** Przecięcie promienia z kapsułą; zwraca odległość lub -1. */
export function rayCapsule(o: Vector3, d: Vector3, a: Vector3, b: Vector3, r: number): number {
  const bax = b.x - a.x, bay = b.y - a.y, baz = b.z - a.z;
  const oax = o.x - a.x, oay = o.y - a.y, oaz = o.z - a.z;
  const baba = bax * bax + bay * bay + baz * baz;
  const bard = bax * d.x + bay * d.y + baz * d.z;
  const baoa = bax * oax + bay * oay + baz * oaz;
  const rdoa = d.x * oax + d.y * oay + d.z * oaz;
  const oaoa = oax * oax + oay * oay + oaz * oaz;
  if (baba > 1e-9) {
    const qa = baba - bard * bard;
    if (qa > 1e-9) {
      const qb = baba * rdoa - baoa * bard;
      const qc = baba * oaoa - baoa * baoa - r * r * baba;
      const h = qb * qb - qa * qc;
      if (h < 0) return -1;
      const t = (-qb - Math.sqrt(h)) / qa;
      const y = baoa + t * bard;
      if (y > 0 && y < baba) return t;
      return raySphere(o, d, y <= 0 ? a : b, r);
    }
    const t0 = raySphere(o, d, a, r);
    const t1 = raySphere(o, d, b, r);
    return t0 < 0 ? t1 : t1 < 0 ? t0 : Math.min(t0, t1);
  }
  return raySphere(o, d, a, r);
}

function raySphere(o: Vector3, d: Vector3, c: Vector3, r: number): number {
  const x = o.x - c.x, y = o.y - c.y, z = o.z - c.z;
  const b = x * d.x + y * d.y + z * d.z;
  const h = b * b - (x * x + y * y + z * z - r * r);
  return h < 0 ? -1 : -b - Math.sqrt(h);
}

export interface BodyHit {
  t: number;
  group: HitGroup;
}

/** Trafienie w postać: głowa ma pierwszeństwo, gdy promień przechodzi przez nią i tors na podobnej głębokości. */
export function rayCombatant(o: Vector3, d: Vector3, c: Combatant, inflate = 0): BodyHit | null {
  const cx = c.body.pos.x - o.x;
  const cy = c.body.pos.y + c.body.height / 2 - o.y;
  const cz = c.body.pos.z - o.z;
  const along = cx * d.x + cy * d.y + cz * d.z;
  if (along < -1) return null;
  const px = cx - d.x * along, py = cy - d.y * along, pz = cz - d.z * along;
  if (px * px + py * py + pz * pz > 1.5) return null;
  let best = Infinity;
  let group: HitGroup = 'chest';
  for (const hb of hitboxes(c)) {
    const t = rayCapsule(o, d, hb.a, hb.b, hb.r + inflate);
    if (t < 0) continue;
    const bias = hb.group === 'head' ? t - 0.2 : t;
    if (bias < best) {
      best = bias;
      group = hb.group;
    }
  }
  if (best === Infinity) return null;
  return { t: Math.max(0, best), group };
}

const RANGE = 180;
const GROUP_MUL: Record<HitGroup, number> = { head: 4, chest: 1, stomach: 1.25, legs: 0.75 };
const origin = new Vector3();
const dir = new Vector3();
const end = new Vector3();
const tr = createTrace();
const aim = new Vector3();
const right = new Vector3();
const up = new Vector3();
/** Kto już oberwał od bieżącego pocisku (przebicie na wylot nie liczy go drugi raz). */
const hitIds: number[] = [];

/** Jeden strzał: pocisk albo wiązka śrucin. Zgłasza zdarzenie `shot` i przewierca dym. */
export function fireGun(
  ctx: SimContext,
  who: Combatant,
  def: GunDef,
  from: Vector3,
  yaw: number,
  pitch: number,
  inaccuracy: number,
  acc: Accuracy = def.acc,
): void {
  // Rozrzut: niezależne losowanie kary i bazowego rozrzutu, jednostajne po promieniu (jak w CS).
  dirFromAngles(yaw, pitch, aim);
  right.set(Math.cos(yaw), 0, -Math.sin(yaw));
  up.crossVectors(right, aim);
  const a1 = ctx.rng.next() * Math.PI * 2;
  const a2 = ctx.rng.next() * Math.PI * 2;
  const r1 = ctx.rng.next() * inaccuracy;
  const r2 = ctx.rng.next() * acc.spread * 0.001;
  const ix = Math.cos(a1) * r1;
  const iy = Math.sin(a1) * r1;
  const n = def.pellets?.length ?? 1;
  const to: Vector3[] = [];
  for (let i = 0; i < n; i++) {
    // Wiązka śrucin ma stały układ, a kara celności przesuwa ją w całości.
    const ring = def.pellets?.[i];
    const sx = ring ? ring[0] * acc.spread * 0.001 : Math.cos(a2) * r2;
    const sy = ring ? ring[1] * acc.spread * 0.001 : Math.sin(a2) * r2;
    dir.copy(aim).addScaledVector(right, ix + sx).addScaledVector(up, iy + sy).normalize();
    to.push(fireBullet(ctx, who, def, from));
  }
  // Dym otwieramy dopiero po policzeniu trafień, żeby pierwsza kula liczyła się jako strzał przez dym.
  for (const p of to) ctx.grenades.pierceSmoke(ctx.now, from, p);
  ctx.bus.emit('shot', { who, weapon: def.id, from: from.clone(), to: to[0], pellets: n > 1 ? to : undefined });
}

/** Co tyle metrów obrażenia maleją o `rangeMod`. */
const FALLOFF = 500 * U;
/** Kula przebije najwyżej tyle przeszkód i nie grubszą niż ta (m). */
const MAX_HOLES = 4;
const MAX_DEPTH = 90 * U;
/** Grubość ciała na drodze kuli. */
const BODY_DEPTH = 12 * U;

/** Ile obrażeń zabiera przeszkoda: stała część, cena za wejście i rosnąca z kwadratem grubości. `soft` — miękkość materiału. */
function toll(power: number, penetration: number, depth: number, soft: number): number {
  const d = depth / U;
  return power * 0.16 + (11.25 / penetration + (d * d) / 24) / soft;
}

/** Lot pocisku w kierunku `dir`; zwraca punkt, w którym się zatrzymał. */
function fireBullet(ctx: SimContext, who: Combatant, def: GunDef, from: Vector3): Vector3 {
  origin.copy(from);
  let travelled = 0;
  let power = def.damage;
  let holes = 0;
  let wallbang = false;
  let ignore: Brush | null = null;
  hitIds.length = 0;
  const reach = def.range ?? RANGE;
  end.copy(origin).addScaledVector(dir, reach);

  for (let leg = 0; leg < 5; leg++) {
    ctx.world.raycast(origin, end, SOLID_BULLET, tr, ignore);
    const wallT = origin.distanceTo(tr.end);
    let victim: Combatant | null = null;
    let hit: BodyHit | null = null;
    for (const c of ctx.combatants) {
      if (!c.alive || c === who || (c.team === who.team && !ctx.teamFire) || hitIds.includes(c.id)) continue;
      const h = rayCombatant(origin, dir, c);
      if (h && h.t < wallT && h.t < reach && (!hit || h.t < hit.t)) {
        hit = h;
        victim = c;
      }
    }
    if (victim && hit) {
      hitIds.push(victim.id);
      const dist = travelled + hit.t;
      const pos = origin.clone().addScaledVector(dir, hit.t);
      const mul = hit.group === 'head' ? def.headMul : GROUP_MUL[hit.group];
      power *= Math.pow(def.rangeMod, hit.t / FALLOFF);
      if (def.kind !== 'taser') ctx.bus.emit('blood', { pos, dir: dir.clone(), head: hit.group === 'head' });
      ctx.damage(victim, who, {
        amount: power * mul,
        group: hit.group,
        armorPen: def.armorPen,
        weapon: def.id,
        dir: dir.clone(),
        tag: def.tag[hit.group === 'legs' ? 1 : 0],
        wallbang,
        throughSmoke: ctx.grenades.smokeBlocks(from, pos),
      });
      // Elektroda paralizatora zostaje w ciele.
      power = def.kind === 'taser' ? 0 : power - toll(power, def.penetration, BODY_DEPTH, 0.9);
      if (power < 1 || ++holes > MAX_HOLES) {
        end.copy(pos);
        break;
      }
      // Dalszy lot liczymy od ciała, żeby nie policzyć dwa razy tej samej drogi.
      travelled = dist;
      origin.copy(pos);
      continue;
    }
    if (tr.fraction >= 1 || !tr.brush) {
      end.copy(tr.end);
      break;
    }
    let brush: Brush = tr.brush;
    end.copy(tr.end);
    if (def.kind === 'taser') break;
    ctx.bus.emit('impact', { pos: tr.end.clone(), normal: tr.normal.clone(), mat: brush.mat, exit: false });
    if (brush.penetration <= 0 || def.penetration <= 0) break;
    power *= Math.pow(def.rangeMod, wallT / FALLOFF);
    travelled += wallT;
    origin.copy(tr.end);
    // Skrzynia dosunięta do muru: za nią kula trafia od razu w następną bryłę i musi przebić także ją.
    for (let next: Brush | null = brush; next && power >= 1; next = ctx.world.brushAt(origin, SOLID_BULLET)) {
      brush = next;
      const thick = ctx.world.thickness(brush, origin, dir);
      const hard = brush.penetration <= 0 || thick > MAX_DEPTH || ++holes > MAX_HOLES;
      power = hard ? 0 : power - toll(power, def.penetration, thick, 1.65 / brush.penetration);
      travelled += thick;
      origin.addScaledVector(dir, thick + 0.01);
    }
    if (power < 1) break;
    wallbang = true;
    ctx.bus.emit('impact', { pos: origin.clone(), normal: dir.clone(), mat: brush.mat, exit: true });
    ignore = brush;
    end.copy(origin).addScaledVector(dir, reach - travelled);
  }
  return end.clone();
}

/** Drugi tryb broni: z lunetą albo w serii. */
export function altMode(c: Combatant, def: GunDef): boolean {
  if (def.zoom) return c.arms.zoom > 0;
  return def.burst !== undefined && (heldGun(c.arms, def.id)?.burst ?? false);
}

/** Kara, do której dąży `arms.penalty`: zależy od postawy, a w powietrzu jest największa. */
export function basePenalty(c: Combatant, acc: Accuracy): number {
  if (!c.body.onGround) return acc.stand + acc.jump;
  return c.body.duck > 0.9 ? acc.crouch : acc.stand;
}

/** Aktualna niecelność w radianach (używana przez pociski i dynamiczny celownik). */
export function inaccuracyOf(c: Combatant, acc: Accuracy, maxSpeed: number): number {
  let v = Math.max(c.arms.penalty, basePenalty(c, acc));
  // Do 34% prędkości strzela się celnie; w biegu kara rośnie niemal skokowo, w chodzie liniowo.
  const speed = Math.hypot(c.body.vel.x, c.body.vel.z);
  const r = Math.min(1, Math.max(0, (speed / maxSpeed - 0.34) / 0.61));
  if (r > 0) v += acc.move * (c.body.walking ? r : Math.pow(r, 0.25)) * (has(c, 'steady') ? 0.65 : 1);
  if (!c.body.onGround) {
    // W szczycie skoku lufa prawie stoi — stąd słynne strzały ze Scouta w locie.
    const k = (Math.sqrt(Math.abs(c.body.vel.y) / JUMP_SPEED) - 0.25) / 0.75;
    v += acc.apex + (acc.leap - acc.apex) * Math.min(2, Math.max(0, k));
  }
  return Math.min(1000, v) * 0.001;
}
