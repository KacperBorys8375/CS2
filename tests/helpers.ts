/** Wspólne narzędzia testów: jedna mapa, mecz z botami na smyczy i ustawianie zawodników. */
import { Vector3 } from 'three';
import { buildMap } from '../src/map/MapData';
import { NavGrid } from '../src/map/NavGrid';
import { Match, type MatchConfig } from '../src/state/Match';
import { createCmd, eyePos, freshGun, type Combatant, type UserCmd } from '../src/state/Combatant';
import { headPos } from '../src/weapons/Ballistics';
import type { GunId } from '../src/weapons/WeaponDefs';

export const DT = 1 / 64;
export const map = buildMap();
export const nav = new NavGrid(map);

export type Script = Map<number, Partial<UserCmd>>;

/** Mecz, w którym boty wykonują tylko komendy wpisane do `script` (id → komenda). */
export function puppetMatch(cfg: Partial<MatchConfig> = {}): { m: Match; script: Script } {
  const m = new Match(map, nav, { playerTeam: null, playerName: '', difficulty: 'normal', seed: 7, teamSize: 1, freezeTime: 0.1, ...cfg });
  const script: Script = new Map();
  m.director.command = (c) => ({ ...createCmd(), yaw: c.yaw, pitch: c.pitch, ...script.get(c.id) });
  m.start();
  return { m, script };
}

export function run(m: Match, sec: number): void {
  for (let i = Math.round(sec / DT); i > 0; i--) m.tick(DT);
}
export function runUntil(m: Match, sec: number, done: () => boolean): boolean {
  for (let i = Math.round(sec / DT); i > 0; i--) {
    m.tick(DT);
    if (done()) return true;
  }
  return false;
}

/** Współrzędne autorskie (0..96), jak w MapData. */
export function place(c: Combatant, x: number, z: number, yaw = 0, y = 0): void {
  c.body.pos.set(x - 48, y + 0.01, z - 48);
  c.prevPos.copy(c.body.pos);
  c.body.vel.set(0, 0, 0);
  c.yaw = yaw;
  c.pitch = 0;
}

export function arm(m: Match, c: Combatant, id: GunId): void {
  const g = freshGun(id);
  c.arms.primary = null;
  if (['glock', 'usp', 'deagle'].includes(id)) c.arms.secondary = g;
  else c.arms.primary = g;
  Object.assign(c.arms, { active: id, readyAt: m.now, nextAttack: m.now, recoilIndex: 0, inaccFire: 0, zoom: 0, triggerHeld: false });
}

const a = new Vector3();
const b = new Vector3();
/** Celuje w głowę albo tułów. */
export function aimAt(c: Combatant, t: Combatant, part: 'head' | 'chest' = 'head'): { yaw: number; pitch: number } {
  eyePos(c, a);
  if (part === 'head') headPos(t, b).y += 0.02;
  else b.set(t.body.pos.x, t.body.pos.y + 1.3, t.body.pos.z);
  b.sub(a);
  return { yaw: Math.atan2(-b.x, -b.z), pitch: Math.atan2(b.y, Math.hypot(b.x, b.z)) };
}
