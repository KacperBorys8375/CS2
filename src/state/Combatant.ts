/** Stan zawodnika — wspólny dla gracza i botów. */
import { Vector3 } from 'three';
import type { Team } from '../map/MapData';
import { createBody, eyeHeight, STAND_HEIGHT, type MoveBody, type MoveCmd } from '../physics/PlayerMovement';
import { GUNS, NADE_ORDER, startPistol, type GunId, type NadeId, type Slot, type WeaponId } from '../weapons/WeaponDefs';

export interface UserCmd extends MoveCmd {
  pitch: number;
  attack: boolean;
  attack2: boolean;
  reload: boolean;
  use: boolean;
  /** Jednorazowe żądanie zmiany broni. */
  select: Slot | NadeId | 'last' | 'next' | 'prev' | null;
  drop: boolean;
}

export function createCmd(): UserCmd {
  return {
    forward: 0, side: 0, yaw: 0, pitch: 0, jump: false, crouch: false, walk: false,
    attack: false, attack2: false, reload: false, use: false, select: null, drop: false,
  };
}

export interface GunState {
  id: GunId;
  ammo: number;
  reserve: number;
}

export interface Arms {
  primary: GunState | null;
  secondary: GunState | null;
  nades: Record<NadeId, number>;
  c4: boolean;
  active: WeaponId;
  last: WeaponId;
  drawStart: number;
  readyAt: number;
  nextAttack: number;
  reloadStart: number;
  reloadEnd: number;
  recoilIndex: number;
  /** Aktualny odrzut broni w stopniach — kule lecą dokładnie w ten punkt. */
  punch: { yaw: number; pitch: number };
  inaccFire: number;
  lastShot: number;
  shots: number;
  zoom: number;
  zoomResume: number;
  triggerHeld: boolean;
  trigger2Held: boolean;
  reloadHeld: boolean;
  /** Granat: 0 = brak, 1 = zawleczka wyciągnięta. */
  nadeState: 0 | 1;
  nadePullAt: number;
  nadePower: number;
  nadeThrownAt: number;
  knifeSwing: number;
  knifeStab: boolean;
}

export interface Stats {
  kills: number;
  deaths: number;
  assists: number;
  damage: number;
  headshots: number;
  mvps: number;
  plants: number;
  defuses: number;
}

export interface Combatant {
  readonly id: number;
  name: string;
  team: Team;
  human: boolean;
  body: MoveBody;
  prevPos: Vector3;
  prevHeight: number;
  yaw: number;
  pitch: number;
  hp: number;
  armor: number;
  helmet: boolean;
  kit: boolean;
  money: number;
  alive: boolean;
  arms: Arms;
  stats: Stats;
  /** Obrażenia zadane przez innych w tej rundzie: id → suma. */
  damageFrom: Map<number, number>;
  roundKills: number;
  roundDamage: number;
  flashUntil: number;
  flashStart: number;
  flashPower: number;
  planting: number;
  defusing: number;
  stepDist: number;
  /** Do kiedy zawodnik jest widoczny na radarze przeciwników. */
  spottedUntil: number;
  spottedPos: Vector3;
  diedAt: number;
}

export function createArms(team: Team): Arms {
  const pistol = startPistol(team);
  return {
    primary: null,
    secondary: freshGun(pistol),
    nades: { he: 0, flash: 0, smoke: 0 },
    c4: false,
    active: pistol,
    last: 'knife',
    drawStart: -10,
    readyAt: 0,
    nextAttack: 0,
    reloadStart: 0,
    reloadEnd: 0,
    recoilIndex: 0,
    punch: { yaw: 0, pitch: 0 },
    inaccFire: 0,
    lastShot: -10,
    shots: 0,
    zoom: 0,
    zoomResume: 0,
    triggerHeld: false,
    trigger2Held: false,
    reloadHeld: false,
    nadeState: 0,
    nadePullAt: 0,
    nadePower: 1,
    nadeThrownAt: -10,
    knifeSwing: -10,
    knifeStab: false,
  };
}

export function freshGun(id: GunId): GunState {
  return { id, ammo: GUNS[id].mag, reserve: GUNS[id].reserve };
}

export function createCombatant(id: number, name: string, team: Team, human: boolean): Combatant {
  return {
    id,
    name,
    team,
    human,
    body: createBody(),
    prevPos: new Vector3(),
    prevHeight: STAND_HEIGHT,
    yaw: 0,
    pitch: 0,
    hp: 100,
    armor: 0,
    helmet: false,
    kit: false,
    money: 800,
    alive: true,
    arms: createArms(team),
    stats: { kills: 0, deaths: 0, assists: 0, damage: 0, headshots: 0, mvps: 0, plants: 0, defuses: 0 },
    damageFrom: new Map(),
    roundKills: 0,
    roundDamage: 0,
    flashUntil: 0,
    flashStart: 0,
    flashPower: 0,
    planting: 0,
    defusing: 0,
    stepDist: 0,
    spottedUntil: 0,
    spottedPos: new Vector3(),
    diedAt: 0,
  };
}

export function eyePos(c: Combatant, out: Vector3): Vector3 {
  return out.set(c.body.pos.x, c.body.pos.y + eyeHeight(c.body), c.body.pos.z);
}

export function activeGun(c: Combatant): GunState | null {
  const a = c.arms;
  if (a.primary && a.active === a.primary.id) return a.primary;
  if (a.secondary && a.active === a.secondary.id) return a.secondary;
  return null;
}

/** Lista posiadanych broni w kolejności slotów (przewijanie kółkiem). */
export function ownedWeapons(a: Arms): WeaponId[] {
  const out: WeaponId[] = [];
  if (a.primary) out.push(a.primary.id);
  if (a.secondary) out.push(a.secondary.id);
  out.push('knife');
  for (const n of NADE_ORDER) if (a.nades[n] > 0) out.push(n);
  if (a.c4) out.push('c4');
  return out;
}

/** Siła oślepienia 0..1 w danej chwili. */
export function blindness(c: Combatant, now: number): number {
  if (now >= c.flashUntil) return 0;
  const total = c.flashUntil - c.flashStart;
  const left = (c.flashUntil - now) / total;
  return Math.min(1, left * 1.8) * c.flashPower;
}
