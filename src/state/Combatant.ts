/** Stan zawodnika — wspólny dla gracza i botów. */
import { Vector3 } from 'three';
import type { Team } from '../map/MapData';
import { createBody, eyeHeight, STAND_HEIGHT, type MoveBody, type MoveCmd } from '../physics/PlayerMovement';
import { DEFAULT_LOADOUT, type Loadout } from '../weapons/Skins';
import { GUNS, GUN_SLOTS, NADE_ORDER, startPistol, type GunId, type NadeId, type Slot, type WeaponId } from '../weapons/WeaponDefs';
import type { Punch } from '../weapons/Recoil';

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
  /** Numer malowania z `SKINS`; idzie razem z bronią, także po podniesieniu z ziemi. */
  skin: number;
  /** Stan, ułożenie wzoru i licznik tej sztuki — jak `Loadout.tune`. */
  tune: number;
  /** Tryb serii (Glock, FAMAS). */
  burst: boolean;
  /** Kiedy ta sztuka może znów strzelić; zapamiętane przy schowaniu, żeby zmiana broni nie skracała rygla. */
  nextAt: number;
}

export interface Arms {
  primary: GunState | null;
  secondary: GunState | null;
  taser: GunState | null;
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
  /** Aktualne wychylenie lufy w stopniach (kule lecą dokładnie w ten punkt) i jego prędkość. */
  punch: Punch;
  punchVel: Punch;
  /** Kara celności w miliradianach: postawa, skok, lądowanie i ogień. Spada z czasem do wartości dla postawy. */
  penalty: number;
  lastShot: number;
  shots: number;
  zoom: number;
  zoomResume: number;
  /** Ile strzałów zostało z rozpoczętej serii. */
  burstLeft: number;
  /** Kiedy zaczęto ściągać spust rewolweru; 0 = nie jest ściągany. */
  cockAt: number;
  /** Kiedy paralizator znów będzie naładowany. */
  taserAt: number;
  /** Świeży magazynek już siedzi, trwa tylko koniec ruchu: zmiana broni go nie wyrzuci. */
  seated: boolean;
  /** Czy to wciśnięcie spustu już coś zrobiło. Dopóki nie, czeka na gotowość broni i zadziała od razu, gdy ta nadejdzie. */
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
  /** Opóźnienie gracza sieciowego w ms; brak = bot albo gra lokalna. */
  ping?: number;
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
  loadout: Loadout;
  money: number;
  /** Zakupy tej rundy, które można jeszcze oddać. */
  receipts: Receipt[];
  alive: boolean;
  arms: Arms;
  stats: Stats;
  /** Obrażenia zadane przez innych w tej rundzie: id → suma. */
  damageFrom: Map<number, number>;
  roundKills: number;
  roundDamage: number;
  flashUntil: number;
  /** Kto oślepił; liczy się do asysty. */
  flashedBy: Combatant | null;
  flashStart: number;
  flashPower: number;
  planting: number;
  defusing: number;
  stepDist: number;
  /** Faza kroku 0..1: według niej ruszają się nogi modelu i ich hitboxy. */
  stride: number;
  /** Do kiedy zawodnik jest widoczny na radarze przeciwników. */
  spottedUntil: number;
  spottedPos: Vector3;
  diedAt: number;
  /** Tryby z odradzaniem: kiedy zawodnik wraca do gry; 0 = nie czeka. */
  respawnAt: number;
  /** Wyścig zbrojeń: poziom broni. */
  level: number;
  /** Deathmatch: broń wybrana w sklepie, wraca po każdym odrodzeniu. */
  wish: { primary: GunId | null; secondary: GunId | null };
  maxHp: number;
  /** Mnożnik prędkości biegu. */
  haste: number;
  /** Zdobyte atuty: bity według kolejności w `PERKS`. */
  perks: number;
  /** Adrenalina: do tej chwili bieg jest szybszy. */
  rushUntil: number;
  /** Ostatnia szansa zużyta w tej rundzie. */
  stood: boolean;
  /** Od tej chwili zdrowie samo wraca (Przetrwanie). */
  healAt: number;
  /** Karty do wyboru przed rundą (numery zależą od trybu) i ta wybrana; -1 = nie ma z czego wybierać. */
  offer: number[];
  pick: number;
  /** Dokąd patrzył przy ostatnim odrodzeniu. */
  spawnYaw: number;
  /** Ciało bota prowadzone przez poległego gracza: jego własny zawodnik. */
  pilot: Combatant | null;
}

/** Imię w komunikatach: bot prowadzony przez poległego gracza gra pod jego nazwą. */
export const shownName = (c: Combatant): string => c.pilot?.name ?? c.name;

export function createArms(team: Team, loadout: Loadout = DEFAULT_LOADOUT): Arms {
  const pistol = startPistol(team, loadout);
  return {
    primary: null,
    secondary: freshGun(pistol, loadout),
    taser: null,
    nades: { he: 0, flash: 0, smoke: 0, molotov: 0, decoy: 0 },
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
    punchVel: { yaw: 0, pitch: 0 },
    penalty: 0,
    lastShot: -10,
    shots: 0,
    zoom: 0,
    zoomResume: 0,
    burstLeft: 0,
    cockAt: 0,
    taserAt: 0,
    seated: false,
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

/** Paragon: ile zapłacono i jaki pancerz był przed zakupem. */
export interface Receipt {
  id: string;
  price: number;
  armor: number;
  helmet: boolean;
}

export function freshGun(id: GunId, loadout: Loadout = DEFAULT_LOADOUT): GunState {
  return { id, ammo: GUNS[id].mag, reserve: GUNS[id].reserve, skin: loadout.guns[id] ?? 0, tune: loadout.tune[id] ?? 0, burst: false, nextAt: 0 };
}

export const freshStats = (): Stats => ({ kills: 0, deaths: 0, assists: 0, damage: 0, headshots: 0, mvps: 0, plants: 0, defuses: 0 });

export function createCombatant(id: number, name: string, team: Team, human: boolean, loadout: Loadout = DEFAULT_LOADOUT): Combatant {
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
    loadout,
    money: 800,
    alive: true,
    arms: createArms(team, loadout),
    stats: freshStats(),
    damageFrom: new Map(),
    receipts: [],
    roundKills: 0,
    roundDamage: 0,
    flashUntil: 0,
    flashedBy: null,
    flashStart: 0,
    flashPower: 0,
    planting: 0,
    defusing: 0,
    stepDist: 0,
    stride: 0,
    spottedUntil: 0,
    spottedPos: new Vector3(),
    diedAt: 0,
    respawnAt: 0,
    level: 0,
    wish: { primary: null, secondary: null },
    maxHp: 100,
    haste: 1,
    perks: 0,
    rushUntil: 0,
    stood: false,
    healAt: 0,
    offer: [],
    pick: -1,
    spawnYaw: 0,
    pilot: null,
  };
}

export function eyePos(c: Combatant, out: Vector3): Vector3 {
  return out.set(c.body.pos.x, c.body.pos.y + eyeHeight(c.body), c.body.pos.z);
}

export function activeGun(c: Combatant): GunState | null {
  return heldGun(c.arms, c.arms.active);
}

export function heldGun(a: Arms, id: WeaponId): GunState | null {
  for (const s of GUN_SLOTS) if (a[s]?.id === id) return a[s];
  return null;
}

/** Lista posiadanych broni w kolejności slotów (przewijanie kółkiem). */
export function ownedWeapons(a: Arms): WeaponId[] {
  const out: WeaponId[] = [];
  if (a.primary) out.push(a.primary.id);
  if (a.secondary) out.push(a.secondary.id);
  out.push('knife');
  if (a.taser) out.push(a.taser.id);
  for (const n of NADE_ORDER) if (a.nades[n] > 0) out.push(n);
  if (a.c4) out.push('c4');
  return out;
}

/** Siła oślepienia 0..1 w danej chwili. */
export function blindness(c: Combatant, now: number): number {
  if (now >= c.flashUntil) return 0;
  const total = c.flashUntil - c.flashStart;
  const left = (c.flashUntil - now) / total;
  return Math.min(1, left * c.flashPower);
}
