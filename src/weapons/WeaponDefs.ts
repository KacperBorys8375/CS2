/** Definicje arsenału. Prędkości w u/s jak w CS, celność w miliradianach, odrzut z ziarna broni (`Recoil`). */
import type { Team } from '../map/MapData';
import { kickTable, pelletRing, type Kick, type RecoilSpec } from './Recoil';

export type GunId =
  | 'glock' | 'usp' | 'p2000' | 'dualies' | 'p250' | 'tec9' | 'fiveseven' | 'cz75' | 'deagle' | 'r8'
  | 'mac10' | 'mp9' | 'mp7' | 'mp5sd' | 'ump45' | 'p90' | 'bizon'
  | 'nova' | 'xm1014' | 'mag7' | 'sawedoff' | 'm249' | 'negev'
  | 'galil' | 'famas' | 'ak47' | 'm4a4' | 'm4a1s' | 'sg553' | 'aug' | 'ssg08' | 'awp' | 'g3sg1' | 'scar20'
  | 'zeus';
/** `molotov` to butelka u T i granat zapalający u CT; `decoy` udaje strzały. */
export type NadeId = 'he' | 'flash' | 'smoke' | 'molotov' | 'decoy';
export type WeaponId = GunId | NadeId | 'knife' | 'c4';
/** Miejsca na broń palną; paralizator dzieli klawisz 3 z nożem. */
export type GunSlot = 'primary' | 'secondary' | 'taser';
export const GUN_SLOTS: readonly GunSlot[] = ['primary', 'secondary', 'taser'];
export type Slot = 'primary' | 'secondary' | 'knife' | 'nade' | 'c4';

/** Celność jednego trybu ognia w miliradianach. */
export interface Accuracy {
  /** Rozrzut samej lufy: nie znika nigdy. */
  spread: number;
  stand: number;
  crouch: number;
  /** Pełna kara w biegu. */
  move: number;
  /** Stała kara w powietrzu oraz ta zależna od prędkości pionowej (największa tuż po wybiciu). */
  jump: number;
  leap: number;
  /** Ile z kary `leap` zostaje w najwyższym punkcie skoku. */
  apex: number;
  /** Kara za lądowanie na każdy u/s prędkości spadania. */
  land: number;
  /** Dodatek za każdy strzał. */
  fire: number;
}

export interface GunDef {
  id: GunId;
  name: string;
  slot: GunSlot;
  kind: 'pistol' | 'smg' | 'shotgun' | 'mg' | 'rifle' | 'sniper' | 'taser';
  team: Team | 'both';
  price: number;
  killReward: number;
  damage: number;
  /** Ułamek obrażeń przechodzący przez kevlar. */
  armorPen: number;
  headMul: number;
  /** Mnożnik obrażeń na każde 12,7 m. */
  rangeMod: number;
  /** Odstęp między strzałami (s) i ta sama wartość w strzałach na minutę. */
  cycle: number;
  rpm: number;
  auto: boolean;
  mag: number;
  /** Zapas: liczba pełnych magazynków, a przy ładowaniu po naboju — liczba nabojów. */
  reserve: number;
  reload: number;
  draw: number;
  speed: number;
  /** Prędkość z lunetą, a u rewolweru z napiętym kurkiem. */
  speedAlt?: number;
  /** Mnożnik prędkości podczas strzelania (Negev). */
  speedFire?: number;
  /** Moc przebijania: 1 = pistolet, 2 = karabin, 2,5 = snajperka. */
  penetration: number;
  /** Tryb podstawowy i drugi: z lunetą, w serii albo szybki strzał rewolweru. */
  acc: Accuracy;
  alt: Accuracy;
  /** Kopnięcia kolejnych strzałów serii w obu trybach. */
  kicks: readonly Kick[];
  altKicks: readonly Kick[];
  /**
   * Czas (s) wygaszenia 90% kary: na stojąco i w kucki, a w długiej serii odpowiednio `end`.
   * Przejście trwa od strzału `from` do `to`.
   */
  recover: { stand: number; crouch: number; standEnd: number; crouchEnd: number; from: number; to: number };
  /** Prędkość trafionego jako ułamek pełnej: po trafieniu w tułów lub głowę i w nogi. */
  tag: readonly [body: number, legs: number];
  /** `hold`: strzał nie wyrzuca z lunety. `optic`: `scope` = pełna luneta snajperska, `sight` = celownik optyczny karabinu. */
  zoom?: { levels: number[]; hold?: boolean; optic?: 'scope' | 'sight' };
  /** Rewolwer: spust trzeba przytrzymać tyle sekund, zanim padnie strzał; PPM strzela od razu, ale niecelnie, co `fan` sekund. */
  windup?: number;
  fan?: number;
  /** Seria pod PPM: liczba strzałów, odstęp między nimi i przerwa po serii (s). */
  burst?: { shots: number; gap: number; pause: number };
  /** Zasięg rażenia (m) i czas ładowania po strzale — paralizator. */
  range?: number;
  recharge?: number;
  silenced?: boolean;
  /** Śruciny: położenie każdej w wiązce, zawsze to samo (ułamki rozrzutu). */
  pellets?: readonly (readonly [number, number])[];
  /** Przeładowanie po jednym naboju; `reload` to wtedy czas na nabój. */
  shellReload?: boolean;
}

type Row = Omit<GunDef, 'rpm' | 'alt' | 'kicks' | 'altKicks' | 'recover' | 'pellets' | 'id'> & {
  alt?: Partial<Accuracy>;
  recoil: RecoilSpec;
  altRecoil?: Partial<RecoilSpec>;
  recover: [stand: number, crouch: number, standEnd?: number, crouchEnd?: number];
  /** Strzały, między którymi rośnie czas uspokajania lufy. */
  ramp?: [number, number];
  pellets?: [count: number, seed: number];
};

function build(id: GunId, r: Row): GunDef {
  const [stand, crouch, standEnd = stand, crouchEnd = crouch] = r.recover;
  const [from, to] = r.ramp ?? [2, 5];
  const { recoil, altRecoil, ...rest } = r;
  const kicks = kickTable(recoil, r.auto);
  return {
    ...rest,
    id,
    rpm: Math.round(60 / r.cycle),
    alt: { ...r.acc, ...r.alt },
    kicks,
    altKicks: altRecoil ? kickTable({ ...recoil, ...altRecoil }, r.auto) : kicks,
    recover: { stand, crouch, standEnd, crouchEnd, from, to },
    pellets: r.pellets ? pelletRing(...r.pellets) : undefined,
  };
}

/** Kolejność: rozrzut, stojąc, w kucki, bieg, skok, wybicie, lądowanie, strzał, szczyt skoku. */
const acc = (spread: number, stand: number, crouch: number, move: number, jump: number, leap: number, land: number, fire: number, apex = 0): Accuracy =>
  ({ spread, stand, crouch, move, jump, leap, apex, land, fire });

const PISTOL_TAG = [0.5, 0.65] as const;
const HEAVY_TAG = [0.4, 0.55] as const;
/** Pistolety maszynowe spowalniają trafionego najmocniej ze wszystkich broni. */
const SMG_TAG = [0.2, 0.2] as const;
const SHOTGUN_TAG = [0.4, 0.45] as const;

/** Liczby odpowiadają parametrom broni z CS2 (stan z grudnia 2026). */
const ROWS: Record<GunId, Row> = {
  p2000: {
    name: 'P2000', slot: 'secondary', kind: 'pistol', team: 'CT',
    price: 200, killReward: 300, damage: 35, armorPen: 0.505, headMul: 4, rangeMod: 0.91,
    cycle: 0.17, auto: false, mag: 13, reserve: 4, reload: 2.267, draw: 1, speed: 240, penetration: 1, tag: PISTOL_TAG,
    acc: acc(2, 4.9, 3.68, 13, 94.48, 96.6, 0.191, 50),
    recoil: { seed: 5426, sway: 0, power: 26 }, recover: [0.3495, 0.2913], ramp: [3, 10],
  },
  dualies: {
    name: 'Dual Berettas', slot: 'secondary', kind: 'pistol', team: 'both',
    price: 300, killReward: 300, damage: 38, armorPen: 0.575, headMul: 4, rangeMod: 0.79,
    cycle: 0.12, auto: false, mag: 30, reserve: 2, reload: 3.767, draw: 1, speed: 240, penetration: 1, tag: PISTOL_TAG,
    acc: acc(2, 7, 5.25, 17.85, 158.42, 95.86, 0.255, 11.16),
    recoil: { seed: 24563, sway: 20, power: 27, powerVar: 4 }, recover: [0.525, 0.4375], ramp: [3, 10],
  },
  cz75: {
    name: 'CZ75-Auto', slot: 'secondary', kind: 'pistol', team: 'both',
    price: 500, killReward: 300, damage: 31, armorPen: 0.7765, headMul: 4, rangeMod: 0.85,
    cycle: 0.1, auto: true, mag: 12, reserve: 2, reload: 2.733, draw: 1.833, speed: 240, penetration: 1, tag: PISTOL_TAG,
    acc: acc(3, 10.43, 7.6, 13.41, 92.96, 96.62, 0.19, 35),
    recoil: { seed: 9788, sway: 120, power: 31, powerVar: 6 }, recover: [0.2425, 0.2275, 0.3454, 0.2878], ramp: [3, 10],
  },
  r8: {
    name: 'R8 Revolver', slot: 'secondary', kind: 'pistol', team: 'both',
    price: 600, killReward: 300, damage: 86, armorPen: 0.932, headMul: 4, rangeMod: 0.94,
    cycle: 0.5, auto: false, mag: 8, reserve: 2, reload: 2.267, draw: 1.167, speed: 220, speedAlt: 180, penetration: 2, tag: [0.4, 0.4],
    acc: acc(0.52, 2, 1, 6.5, 53.23, 18.65, 0.13, 50),
    alt: { spread: 68, stand: 12, crouch: 5, move: 36, land: 0.15, fire: 55 },
    recoil: { seed: 12345, sway: 40, power: 20 }, altRecoil: { angle: 3, sway: 50, power: 45, powerVar: 6 },
    recover: [0.9, 0.7, 0.8112, 0.4499], ramp: [3, 10],
    windup: 0.2, fan: 0.4,
  },
  mp7: {
    name: 'MP7', slot: 'primary', kind: 'smg', team: 'both',
    price: 1400, killReward: 600, damage: 30, armorPen: 0.625, headMul: 4, rangeMod: 0.87,
    cycle: 0.08, auto: true, mag: 30, reserve: 3, reload: 3.167, draw: 1, speed: 220, penetration: 1, tag: SMG_TAG,
    acc: acc(0.6, 10, 8.5, 19.86, 59.6, 55.41, 0.115, 2.18),
    recoil: { seed: 61649, sway: 70, power: 16, powerVar: 1 }, recover: [0.4375, 0.3125],
  },
  mp5sd: {
    name: 'MP5-SD', slot: 'primary', kind: 'smg', team: 'both',
    price: 1400, killReward: 600, damage: 28, armorPen: 0.625, headMul: 4, rangeMod: 0.87,
    cycle: 0.08, auto: true, mag: 30, reserve: 3, reload: 2.967, draw: 1, speed: 235, penetration: 1, tag: SMG_TAG,
    acc: acc(0.6, 10, 8.5, 30, 59.6, 55.41, 0.115, 2.18),
    recoil: { seed: 61649, sway: 70, power: 16, powerVar: 1 }, recover: [0.4375, 0.3125],
    silenced: true,
  },
  bizon: {
    name: 'PP-Bizon', slot: 'primary', kind: 'smg', team: 'both',
    price: 1300, killReward: 600, damage: 27, armorPen: 0.63, headMul: 4, rangeMod: 0.8,
    cycle: 0.08, auto: true, mag: 64, reserve: 2, reload: 2.433, draw: 1.1, speed: 240, penetration: 1, tag: SMG_TAG,
    acc: acc(1, 14, 10.5, 27.57, 33.47, 45.9, 0.08, 2.88),
    recoil: { seed: 36387, sway: 70, power: 18, powerVar: 1 }, recover: [0.3316, 0.2368],
  },
  xm1014: {
    name: 'XM1014', slot: 'primary', kind: 'shotgun', team: 'both',
    price: 2000, killReward: 600, damage: 20, armorPen: 0.8, headMul: 4, rangeMod: 0.7,
    cycle: 0.35, auto: true, mag: 7, reserve: 32, reload: 0.6, draw: 1, speed: 215, penetration: 1, tag: SHOTGUN_TAG,
    acc: acc(38, 7, 5.25, 36.03, 130.83, 100.38, 0.232, 8.83),
    recoil: { seed: 24862, sway: 20, power: 80, powerVar: 20 }, recover: [0.5066, 0.3618],
    pellets: [6, 817955], shellReload: true,
  },
  mag7: {
    name: 'MAG-7', slot: 'primary', kind: 'shotgun', team: 'CT',
    price: 1300, killReward: 900, damage: 30, armorPen: 0.75, headMul: 4, rangeMod: 0.45,
    cycle: 0.85, auto: false, mag: 5, reserve: 3, reload: 2.5, draw: 1, speed: 225, penetration: 1, tag: SHOTGUN_TAG, range: 35.5,
    acc: acc(40, 7, 5.25, 15.99, 50.09, 52.64, 0.103, 11.19),
    recoil: { seed: 12518, sway: 20, power: 165, powerVar: 25 }, recover: [0.3997, 0.2855],
    pellets: [8, 19899236],
  },
  sawedoff: {
    name: 'Sawed-Off', slot: 'primary', kind: 'shotgun', team: 'T',
    price: 1100, killReward: 900, damage: 32, armorPen: 0.75, headMul: 4, rangeMod: 0.45,
    cycle: 0.85, auto: false, mag: 7, reserve: 32, reload: 0.467, draw: 1, speed: 210, penetration: 1, tag: SHOTGUN_TAG, range: 35.5,
    acc: acc(62, 7, 5.25, 16.8, 57.7, 50.12, 0.108, 9.72),
    recoil: { seed: 1089, sway: 20, power: 143, powerVar: 22 }, recover: [0.4605, 0.3289],
    pellets: [8, 9571223], shellReload: true,
  },
  m249: {
    name: 'M249', slot: 'primary', kind: 'mg', team: 'both',
    price: 5200, killReward: 300, damage: 32, armorPen: 0.8, headMul: 4, rangeMod: 0.97,
    cycle: 0.08, auto: true, mag: 100, reserve: 2, reload: 5.7, draw: 1.1, speed: 195, penetration: 2, tag: HEAVY_TAG,
    acc: acc(2, 7.7, 5.34, 156.25, 279.47, 118.27, 0.398, 3.56),
    recoil: { seed: 50310, sway: 50, power: 25, powerVar: 2 }, recover: [0.8289, 0.5921],
  },
  negev: {
    name: 'Negev', slot: 'primary', kind: 'mg', team: 'both',
    price: 1700, killReward: 300, damage: 35, armorPen: 0.71, headMul: 4, rangeMod: 0.97,
    cycle: 0.075, auto: true, mag: 150, reserve: 2, reload: 5.7, draw: 1.1, speed: 150, speedFire: 0.5, penetration: 2, tag: HEAVY_TAG,
    acc: acc(2, 10.17, 7.63, 159.14, 292.23, 116.29, 0.409, 30),
    // Im dłuższa seria, tym celniej: po dziewiątym strzale kara gaśnie błyskawicznie.
    recoil: { seed: 57966, sway: 0, power: 20, powerVar: 2 }, recover: [0.3, 0.25, 0.1, 0.08], ramp: [9, 12],
  },
  sg553: {
    name: 'SG 553', slot: 'primary', kind: 'rifle', team: 'T',
    price: 3000, killReward: 300, damage: 30, armorPen: 1, headMul: 4, rangeMod: 0.98,
    cycle: 0.11, auto: true, mag: 30, reserve: 3, reload: 2.767, draw: 1, speed: 210, speedAlt: 150, penetration: 2, tag: HEAVY_TAG,
    acc: acc(0.6, 5.81, 3.81, 136.01, 109, 78.79, 0.188, 7.95),
    alt: { spread: 0.3, stand: 3.81, crouch: 3.05, fire: 9.2 },
    recoil: { seed: 43500, sway: 60, power: 28, powerVar: 2 }, altRecoil: { power: 19 }, recover: [0.4529, 0.3792],
    zoom: { levels: [45], hold: true, optic: 'sight' },
  },
  aug: {
    name: 'AUG', slot: 'primary', kind: 'rifle', team: 'CT',
    price: 3300, killReward: 300, damage: 28, armorPen: 0.9, headMul: 4, rangeMod: 0.98,
    cycle: 0.1, auto: true, mag: 30, reserve: 3, reload: 3.2, draw: 1.167, speed: 220, speedAlt: 150, penetration: 2, tag: HEAVY_TAG,
    acc: acc(0.5, 4.9, 3.68, 135.45, 105.99, 101.56, 0.208, 7.29),
    alt: { spread: 0.3, stand: 3.68, crouch: 3.11, move: 105.45 },
    recoil: { seed: 24204, sway: 60, power: 24 }, altRecoil: { power: 16 }, recover: [0.4297, 0.3055],
    zoom: { levels: [45], hold: true, optic: 'sight' },
  },
  g3sg1: {
    name: 'G3SG1', slot: 'primary', kind: 'sniper', team: 'T',
    price: 5000, killReward: 300, damage: 80, armorPen: 0.825, headMul: 4, rangeMod: 0.98,
    cycle: 0.25, auto: true, mag: 20, reserve: 2, reload: 4.667, draw: 1, speed: 215, speedAlt: 120, penetration: 2.5, tag: PISTOL_TAG,
    acc: acc(0.3, 25.8, 19.35, 150.48, 153.77, 107.69, 0.262, 18.61),
    alt: { stand: 2, crouch: 1.5 },
    recoil: { seed: 29908, sway: 30, power: 30, powerVar: 4 }, recover: [0.5443, 0.3888],
    zoom: { levels: [40, 15], hold: true },
  },
  scar20: {
    name: 'SCAR-20', slot: 'primary', kind: 'sniper', team: 'CT',
    price: 5000, killReward: 300, damage: 80, armorPen: 0.825, headMul: 4, rangeMod: 0.98,
    cycle: 0.25, auto: true, mag: 20, reserve: 2, reload: 3.067, draw: 1, speed: 215, speedAlt: 120, penetration: 2.5, tag: [0.35, 0.4],
    acc: acc(0.3, 25.8, 19.35, 150.48, 153.77, 107.69, 0.262, 18.61),
    alt: { stand: 2, crouch: 1.5 },
    recoil: { seed: 19364, sway: 30, power: 31, powerVar: 4 }, recover: [0.5443, 0.3888],
    zoom: { levels: [40, 15], hold: true },
  },
  zeus: {
    name: 'Zeus x27', slot: 'taser', kind: 'taser', team: 'both',
    price: 200, killReward: 100, damage: 500, armorPen: 1, headMul: 1, rangeMod: 1,
    cycle: 0.15, auto: false, mag: 1, reserve: 0, reload: 1, draw: 1, speed: 230, penetration: 0, tag: PISTOL_TAG,
    acc: acc(0, 6, 5, 13, 10, 0, 0.1, 50),
    recoil: { seed: 687, sway: 0, power: 0 }, recover: [0.3, 0.3],
    range: 4.2, recharge: 30,
  },
  glock: {
    name: 'Glock-18', slot: 'secondary', kind: 'pistol', team: 'T',
    price: 200, killReward: 300, damage: 30, armorPen: 0.47, headMul: 4, rangeMod: 0.85,
    cycle: 0.15, auto: false, mag: 20, reserve: 3, reload: 2.267, draw: 1, speed: 240, penetration: 1, tag: PISTOL_TAG,
    acc: acc(2, 5.6, 4.2, 10, 87.87, 96.62, 0.185, 56),
    alt: { spread: 15, crouch: 3, move: 12.95, fire: 45 },
    recoil: { seed: 4484, sway: 20, power: 18 }, altRecoil: { power: 30, powerVar: 5 }, recover: [0.2, 0.2, 0.33, 0.33], ramp: [0, 5],
    burst: { shots: 3, gap: 0.05, pause: 0.5 },
  },
  usp: {
    name: 'USP-S', slot: 'secondary', kind: 'pistol', team: 'CT',
    price: 200, killReward: 300, damage: 35, armorPen: 0.505, headMul: 4, rangeMod: 0.91,
    cycle: 0.17, auto: false, mag: 12, reserve: 2, reload: 2.2, draw: 1, speed: 240, penetration: 1, tag: PISTOL_TAG,
    acc: acc(1.5, 4.9, 3.68, 13.87, 94.48, 96.6, 0.198, 52),
    recoil: { seed: 5426, sway: 0, power: 23 }, recover: [0.3495, 0.2913], ramp: [3, 10],
    silenced: true,
  },
  deagle: {
    name: 'Desert Eagle', slot: 'secondary', kind: 'pistol', team: 'both',
    price: 700, killReward: 300, damage: 53, armorPen: 0.932, headMul: 3.9, rangeMod: 0.85,
    cycle: 0.225, auto: false, mag: 7, reserve: 3, reload: 2.2, draw: 1, speed: 230, penetration: 2, tag: HEAVY_TAG,
    acc: acc(2, 4.2, 2.18, 48.1, 40.55, 548.82, 0.043, 72.23, 331.55),
    recoil: { seed: 1454, sway: 60, power: 48.2, powerVar: 18 }, recover: [0.8112, 0.4499], ramp: [3, 10],
  },
  p250: {
    name: 'P250', slot: 'secondary', kind: 'pistol', team: 'both',
    price: 300, killReward: 300, damage: 38, armorPen: 0.64, headMul: 4, rangeMod: 0.9,
    cycle: 0.15, auto: false, mag: 13, reserve: 3, reload: 2.267, draw: 1, speed: 240, penetration: 1, tag: PISTOL_TAG,
    acc: acc(2, 9.1, 6.83, 20, 92.96, 96.62, 0.19, 52.45),
    recoil: { seed: 9788, sway: 10, power: 26, powerVar: 3 }, recover: [0.3454, 0.2878], ramp: [3, 10],
  },
  tec9: {
    name: 'Tec-9', slot: 'secondary', kind: 'pistol', team: 'T',
    price: 500, killReward: 300, damage: 33, armorPen: 0.906, headMul: 4, rangeMod: 0.79,
    cycle: 0.12, auto: false, mag: 18, reserve: 3, reload: 2.567, draw: 1, speed: 240, penetration: 1, tag: PISTOL_TAG,
    acc: acc(2, 4.9, 3.68, 3.81, 79.78, 71.17, 0.211, 45),
    recoil: { seed: 789, sway: 60, power: 23, powerVar: 3 }, recover: [0.391, 0.315], ramp: [3, 10],
  },
  fiveseven: {
    name: 'Five-SeveN', slot: 'secondary', kind: 'pistol', team: 'CT',
    price: 500, killReward: 300, damage: 32, armorPen: 0.9115, headMul: 4, rangeMod: 0.81,
    cycle: 0.15, auto: false, mag: 20, reserve: 2, reload: 2.267, draw: 1, speed: 240, penetration: 1, tag: PISTOL_TAG,
    acc: acc(2, 9.1, 6.83, 40, 89.7, 99.88, 0.19, 25),
    recoil: { seed: 33244, sway: 5, power: 25, powerVar: 4 }, recover: [0.2, 0.2, 0.5, 0.5], ramp: [0, 5],
  },
  mac10: {
    name: 'MAC-10', slot: 'primary', kind: 'smg', team: 'T',
    price: 1050, killReward: 600, damage: 29, armorPen: 0.575, headMul: 4, rangeMod: 0.8,
    cycle: 0.075, auto: true, mag: 30, reserve: 3, reload: 2.567, draw: 1, speed: 240, penetration: 1, tag: SMG_TAG,
    acc: acc(0.6, 13.3, 9.98, 13.99, 33.3, 34.99, 0.069, 4.76),
    recoil: { seed: 34079, sway: 70, power: 18, powerVar: 1 }, recover: [0.3997, 0.2855],
  },
  mp9: {
    name: 'MP9', slot: 'primary', kind: 'smg', team: 'CT',
    price: 1250, killReward: 600, damage: 26, armorPen: 0.6, headMul: 4, rangeMod: 0.87,
    cycle: 0.07, auto: true, mag: 30, reserve: 2, reload: 2.133, draw: 1.2, speed: 240, penetration: 1, tag: SMG_TAG,
    acc: acc(0.6, 9, 8, 29.04, 50, 37.28, 0.056, 3.7),
    recoil: { seed: 50729, sway: 70, power: 21, powerVar: 1 }, recover: [0.2579, 0.1842],
  },
  ump45: {
    name: 'UMP-45', slot: 'primary', kind: 'smg', team: 'both',
    price: 1200, killReward: 600, damage: 35, armorPen: 0.65, headMul: 4, rangeMod: 0.75,
    cycle: 0.09, auto: true, mag: 25, reserve: 3, reload: 3.467, draw: 1, speed: 230, penetration: 1, tag: SMG_TAG,
    acc: acc(1, 13.43, 10.07, 28.76, 37.25, 47.21, 0.085, 3.42),
    recoil: { seed: 59299, sway: 40, power: 23, powerVar: 1 }, recover: [0.35, 0.25],
  },
  p90: {
    name: 'P90', slot: 'primary', kind: 'smg', team: 'both',
    price: 2350, killReward: 300, damage: 26, armorPen: 0.69, headMul: 4, rangeMod: 0.86,
    cycle: 0.07, auto: true, mag: 50, reserve: 2, reload: 3.367, draw: 1, speed: 230, penetration: 1, tag: SMG_TAG,
    acc: acc(1, 13.65, 10.24, 31, 90.08, 104.6, 0.082, 2.85),
    recoil: { seed: 6213, sway: 70, power: 16, powerVar: 1 }, recover: [0.3721, 0.2658],
  },
  nova: {
    name: 'Nova', slot: 'primary', kind: 'shotgun', team: 'both',
    price: 1050, killReward: 900, damage: 26, armorPen: 0.5, headMul: 4, rangeMod: 0.7,
    cycle: 0.88, auto: false, mag: 8, reserve: 32, reload: 0.467, draw: 1, speed: 220, penetration: 1, tag: SHOTGUN_TAG,
    acc: acc(40, 7, 5.25, 36.75, 126.31, 109.7, 0.236, 9.72),
    recoil: { seed: 7763, sway: 20, power: 143, powerVar: 22 }, recover: [0.4605, 0.3289],
    pellets: [9, 17514], shellReload: true,
  },
  galil: {
    name: 'Galil AR', slot: 'primary', kind: 'rifle', team: 'T',
    price: 1800, killReward: 300, damage: 30, armorPen: 0.775, headMul: 4, rangeMod: 0.98,
    cycle: 0.09, auto: true, mag: 35, reserve: 4, reload: 3.033, draw: 1.1, speed: 215, penetration: 2, tag: HEAVY_TAG,
    acc: acc(0.6, 8.77, 6.58, 123.56, 149.78, 105.39, 0.256, 7),
    recoil: { seed: 51191, sway: 70, power: 21, powerVar: 1 }, recover: [0.3, 0.15, 0.5, 0.47],
  },
  famas: {
    name: 'FAMAS', slot: 'primary', kind: 'rifle', team: 'CT',
    price: 1950, killReward: 300, damage: 30, armorPen: 0.7, headMul: 4, rangeMod: 0.96,
    cycle: 0.09, auto: true, mag: 25, reserve: 4, reload: 3.3, draw: 1, speed: 220, penetration: 2, tag: HEAVY_TAG,
    acc: acc(0.6, 7.59, 5.5, 99.34, 110.39, 94.77, 0.205, 6.05),
    alt: { stand: 3.69, crouch: 3.25, fire: 3.35 },
    recoil: { seed: 39623, sway: 60, power: 20, powerVar: 1 }, altRecoil: { sway: 50 }, recover: [0.25, 0.12, 0.5, 0.48],
    burst: { shots: 3, gap: 0.075, pause: 0.55 },
  },
  ak47: {
    name: 'AK-47', slot: 'primary', kind: 'rifle', team: 'T',
    price: 2700, killReward: 300, damage: 36, armorPen: 0.775, headMul: 4, rangeMod: 0.98,
    cycle: 0.1, auto: true, mag: 30, reserve: 3, reload: 2.467, draw: 1, speed: 215, penetration: 2, tag: HEAVY_TAG,
    acc: acc(0.6, 6.41, 4.81, 175.06, 140.76, 100.94, 0.242, 7.8),
    recoil: { seed: 223, sway: 70, power: 30 }, recover: [0.368, 0.3053, 0.506, 0.4197],
  },
  m4a4: {
    name: 'M4A4', slot: 'primary', kind: 'rifle', team: 'CT',
    price: 2900, killReward: 300, damage: 33, armorPen: 0.7, headMul: 4, rangeMod: 0.97,
    cycle: 0.09, auto: true, mag: 30, reserve: 4, reload: 3.067, draw: 1.133, speed: 225, penetration: 2, tag: HEAVY_TAG,
    acc: acc(0.6, 4.9, 4.1, 137.88, 97.27, 94.41, 0.192, 7),
    recoil: { seed: 38965, sway: 70, power: 23 }, recover: [0.3389, 0.2421, 0.466, 0.3329],
  },
  m4a1s: {
    name: 'M4A1-S', slot: 'primary', kind: 'rifle', team: 'CT',
    price: 2900, killReward: 300, damage: 38, armorPen: 0.7, headMul: 3.475, rangeMod: 0.94,
    cycle: 0.1, auto: true, mag: 20, reserve: 3, reload: 3.067, draw: 1.133, speed: 225, penetration: 2, tag: [0.4, 0.4],
    acc: acc(0.5, 4.9, 4.1, 122, 99.7, 96.77, 0.197, 7),
    recoil: { seed: 38965, sway: 65, power: 21 }, recover: [0.3389, 0.2421, 0.466, 0.3329],
    silenced: true,
  },
  ssg08: {
    name: 'SSG 08', slot: 'primary', kind: 'sniper', team: 'both',
    price: 1700, killReward: 300, damage: 88, armorPen: 0.85, headMul: 4, rangeMod: 0.98,
    cycle: 1.25, auto: false, mag: 10, reserve: 2, reload: 3.7, draw: 1, speed: 230, speedAlt: 230, penetration: 2.5, tag: [0.35, 0.4],
    acc: acc(0.28, 31.7, 23.78, 123.45, 5.72, 208.72, 0.215, 22.92),
    alt: { spread: 0.23, stand: 3, crouch: 2.8 },
    recoil: { seed: 1278, sway: 20, power: 33, powerVar: 15 }, altRecoil: { power: 25, powerVar: 2 }, recover: [0.1421, 0.0558],
    zoom: { levels: [40, 15] },
  },
  awp: {
    name: 'AWP', slot: 'primary', kind: 'sniper', team: 'both',
    price: 4750, killReward: 100, damage: 115, armorPen: 0.975, headMul: 4, rangeMod: 0.99,
    cycle: 1.455, auto: false, mag: 5, reserve: 2, reload: 3.667, draw: 1.267, speed: 200, speedAlt: 100, penetration: 2.5, tag: [0.35, 0.4],
    acc: acc(0.2, 80.8, 60.6, 176.48, 133.83, 172.86, 0.307, 53.85),
    alt: { stand: 2, crouch: 1.5, land: 0.1 },
    recoil: { seed: 4100, sway: 20, power: 78, powerVar: 15 }, altRecoil: { power: 25, powerVar: 2 }, recover: [0.3454, 0.2467],
    zoom: { levels: [40, 10] },
  },
};

export const GUNS = Object.fromEntries((Object.keys(ROWS) as GunId[]).map((id) => [id, build(id, ROWS[id])])) as Record<GunId, GunDef>;

export const NADES: Record<NadeId, { id: NadeId; name: string; price: number; max: number; fuse: number }> = {
  he: { id: 'he', name: 'Granat HE', price: 300, max: 1, fuse: 1.5 },
  flash: { id: 'flash', name: 'Flashbang', price: 200, max: 2, fuse: 1.5 },
  smoke: { id: 'smoke', name: 'Granat dymny', price: 300, max: 1, fuse: 1.4 },
  /** Cena dla CT; T płacą mniej — patrz `nadePrice`. `fuse` to najdłuższy lot przed rozprysłem. */
  molotov: { id: 'molotov', name: 'Granat zapalający', price: 500, max: 1, fuse: 2 },
  /** `fuse` to czas od rzutu do pierwszego fałszywego strzału. */
  decoy: { id: 'decoy', name: 'Granat pozorujący', price: 50, max: 1, fuse: 1.6 },
};
/** Ile granatów łącznie można nieść. */
export const NADE_LIMIT = 4;

export const NADE_ORDER: NadeId[] = ['he', 'flash', 'smoke', 'molotov', 'decoy'];
export const ALL_WEAPONS: WeaponId[] = [...(Object.keys(GUNS) as GunId[]), 'knife', ...NADE_ORDER, 'c4'];
export const KNIFE_SPEED = 250;
export const NADE_SPEED = 245;
export const DRAW_OTHER = 0.55;

export function nadePrice(id: NadeId, team: Team): number {
  return id === 'molotov' && team === 'T' ? 400 : NADES[id].price;
}
/** Granat zapalający nazywa się inaczej po każdej stronie. */
export function nadeName(id: NadeId, team: Team): string {
  return id === 'molotov' && team === 'T' ? 'Koktajl Mołotowa' : NADES[id].name;
}

export function isGun(id: string): id is GunId {
  return id in GUNS;
}
export function isNade(id: string): id is NadeId {
  return id in NADES;
}
export function weaponName(id: WeaponId, team: Team = 'CT'): string {
  if (isGun(id)) return GUNS[id].name;
  if (isNade(id)) return nadeName(id, team);
  return id === 'knife' ? 'Nóż' : 'C4';
}
/** Nazwa rzeczy leżącej na ziemi. */
export function itemName(id: GunId | NadeId | 'kit', team: Team): string {
  return id === 'kit' ? 'Zestaw do rozbrajania' : weaponName(id, team);
}
export function slotOf(id: WeaponId): Slot {
  if (isGun(id)) return GUNS[id].slot === 'taser' ? 'knife' : (GUNS[id].slot as 'primary' | 'secondary');
  if (isNade(id)) return 'nade';
  return id;
}
/** Pistolet na początek rundy; CT może w zestawie zamienić USP-S na P2000. */
export function startPistol(team: Team, l?: { p2000?: boolean }): GunId {
  return team === 'T' ? 'glock' : l?.p2000 ? 'p2000' : 'usp';
}
