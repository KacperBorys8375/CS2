/** Definicje arsenału. Prędkości w u/s jak w CS, celność w miliradianach, odrzut w stopniach. */
import type { Team } from '../map/MapData';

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
  rpm: number;
  auto: boolean;
  mag: number;
  reserve: number;
  reload: number;
  draw: number;
  speed: number;
  speedZoom?: number;
  /** Zdolność przebijania (skala tłumienia drewna itp.). */
  penetration: number;
  spread: number;
  inaccStand: number;
  inaccCrouch: number;
  inaccMove: number;
  /** Kara tuż po wybiciu; w szczycie skoku zostaje z niej `airApex` (domyślnie 0,35). */
  inaccJump: number;
  airApex?: number;
  inaccFire: number;
  /** Czas (s) wygaszenia 90% kary za ogień. */
  recovery: number;
  /** Prędkość trafionego jako ułamek pełnej (spowolnienie po trafieniu). */
  tag: number;
  /**
   * `inaccUnscoped` — kara bez lunety. `inaccScoped` — mnożnik rozrzutu z lunetą (celowniki karabinów).
   * `hold`: strzał nie wyrzuca z lunety. `optic`: `scope` = pełna luneta snajperska, `sight` = celownik optyczny karabinu.
   */
  zoom?: { levels: number[]; inaccUnscoped: number; inaccScoped?: number; hold?: boolean; optic?: 'scope' | 'sight'; rpm?: number };
  /** Rewolwer: spust trzeba przytrzymać tyle sekund, zanim padnie strzał; PPM strzela od razu, ale niecelnie. */
  windup?: number;
  fan?: { rpm: number; inacc: number };
  /** Seria pod PPM: liczba strzałów, odstęp między nimi i przerwa po serii (s). */
  burst?: { shots: number; gap: number; pause: number };
  /** Zasięg rażenia (m) i czas ładowania po strzale — paralizator. */
  range?: number;
  recharge?: number;
  silenced?: boolean;
  /** Liczba śrucin na strzał (strzelby). */
  pellets?: number;
  /** Przeładowanie po jednym naboju; `reload` to wtedy czas na nabój. */
  shellReload?: boolean;
  /** Skumulowany odrzut [yaw°, pitch°] po kolejnych strzałach. */
  pattern: [number, number][];
}

/** Wygładzony wzorzec z kilku punktów kontrolnych [strzał, yaw, pitch]. */
function spray(points: [number, number, number][], n: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    let k = 0;
    while (k < points.length - 2 && points[k + 1][0] <= i) k++;
    const p0 = points[Math.max(0, k - 1)];
    const p1 = points[k];
    const p2 = points[k + 1];
    const p3 = points[Math.min(points.length - 1, k + 2)];
    const t = Math.min(1, Math.max(0, (i - p1[0]) / (p2[0] - p1[0])));
    const h = (a: number, b: number, c: number, d: number): number =>
      0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
    out.push([h(p0[1], p1[1], p2[1], p3[1]), h(p0[2], p1[2], p2[2], p3[2])]);
  }
  out[0] = [0, 0];
  return out;
}

export const GUNS: Record<GunId, GunDef> = {
  p2000: {
    id: 'p2000', name: 'P2000', slot: 'secondary', kind: 'pistol', team: 'CT',
    price: 200, killReward: 300, damage: 35, armorPen: 0.505, headMul: 4, rangeMod: 0.91,
    rpm: 352, auto: false, mag: 13, reserve: 52, reload: 2.27, draw: 1, speed: 240, penetration: 0.8,
    spread: 2, inaccStand: 4.9, inaccCrouch: 3.7, inaccMove: 14, inaccJump: 130, inaccFire: 25, recovery: 0.35, tag: 0.5,
    pattern: spray([[0, 0, 0], [3, 0.4, 2.2], [7, -0.6, 3.6], [13, 0.5, 4.2]], 13),
  },
  dualies: {
    id: 'dualies', name: 'Dual Berettas', slot: 'secondary', kind: 'pistol', team: 'both',
    price: 300, killReward: 300, damage: 38, armorPen: 0.575, headMul: 4, rangeMod: 0.79,
    rpm: 500, auto: false, mag: 30, reserve: 120, reload: 3.77, draw: 1.1, speed: 240, penetration: 0.8,
    spread: 2, inaccStand: 8, inaccCrouch: 6, inaccMove: 16, inaccJump: 135, inaccFire: 14, recovery: 0.45, tag: 0.5,
    pattern: spray([[0, 0, 0], [4, -0.6, 1.6], [10, 0.8, 3], [18, -0.8, 3.8], [30, 0.6, 4.2]], 30),
  },
  cz75: {
    id: 'cz75', name: 'CZ75-Auto', slot: 'secondary', kind: 'pistol', team: 'both',
    price: 500, killReward: 100, damage: 31, armorPen: 0.777, headMul: 4, rangeMod: 0.85,
    rpm: 600, auto: true, mag: 12, reserve: 12, reload: 2.83, draw: 1.75, speed: 240, penetration: 0.8,
    spread: 3, inaccStand: 9.5, inaccCrouch: 7.1, inaccMove: 14, inaccJump: 140, inaccFire: 18, recovery: 0.4, tag: 0.5,
    pattern: spray([[0, 0, 0], [2, 0.3, 2], [5, -0.6, 5], [8, 0.8, 6.8], [12, -0.6, 7.6]], 12),
  },
  r8: {
    id: 'r8', name: 'R8 Revolver', slot: 'secondary', kind: 'pistol', team: 'both',
    price: 600, killReward: 300, damage: 86, armorPen: 0.932, headMul: 4, rangeMod: 0.94,
    rpm: 150, auto: false, mag: 8, reserve: 8, reload: 2.27, draw: 1, speed: 220, penetration: 1.4,
    spread: 0.5, inaccStand: 2.2, inaccCrouch: 1.7, inaccMove: 42, inaccJump: 170, inaccFire: 30, recovery: 0.5, tag: 0.4,
    windup: 0.2, fan: { rpm: 150, inacc: 68 },
    pattern: spray([[0, 0, 0], [1, 0.4, 4.6], [8, 0, 5.6]], 8),
  },
  mp7: {
    id: 'mp7', name: 'MP7', slot: 'primary', kind: 'smg', team: 'both',
    price: 1500, killReward: 600, damage: 29, armorPen: 0.625, headMul: 4, rangeMod: 0.85,
    rpm: 750, auto: true, mag: 30, reserve: 120, reload: 3.13, draw: 1, speed: 220, penetration: 0.8,
    spread: 0.6, inaccStand: 9.2, inaccCrouch: 6.9, inaccMove: 30, inaccJump: 85, inaccFire: 3.4, recovery: 0.36, tag: 0.55,
    pattern: spray([[0, 0, 0], [3, -0.2, 1.1], [7, 0.4, 3.4], [12, 1.4, 5], [18, -1, 5.6], [24, 1.2, 6], [30, -0.4, 6.2]], 30),
  },
  mp5sd: {
    id: 'mp5sd', name: 'MP5-SD', slot: 'primary', kind: 'smg', team: 'both',
    price: 1500, killReward: 600, damage: 27, armorPen: 0.625, headMul: 4, rangeMod: 0.85,
    rpm: 750, auto: true, mag: 30, reserve: 120, reload: 2.97, draw: 1, speed: 235, penetration: 0.8,
    spread: 0.6, inaccStand: 9, inaccCrouch: 6.7, inaccMove: 24, inaccJump: 75, inaccFire: 3.1, recovery: 0.34, tag: 0.55,
    silenced: true,
    pattern: spray([[0, 0, 0], [3, 0.2, 1], [7, -0.5, 3], [12, 0.9, 4.4], [18, -1.2, 5], [24, 0.6, 5.4], [30, 1.2, 5.6]], 30),
  },
  bizon: {
    id: 'bizon', name: 'PP-Bizon', slot: 'primary', kind: 'smg', team: 'both',
    price: 1400, killReward: 600, damage: 27, armorPen: 0.575, headMul: 4, rangeMod: 0.8,
    rpm: 750, auto: true, mag: 64, reserve: 120, reload: 2.43, draw: 1, speed: 240, penetration: 0.8,
    spread: 1, inaccStand: 10, inaccCrouch: 7.6, inaccMove: 29, inaccJump: 80, inaccFire: 2.9, recovery: 0.37, tag: 0.55,
    pattern: spray([[0, 0, 0], [4, 0.3, 1.2], [9, -0.7, 3.4], [16, 1, 5], [25, -1.3, 5.6], [36, 1.4, 6], [50, -1, 6.2], [64, 0.8, 6.4]], 64),
  },
  xm1014: {
    id: 'xm1014', name: 'XM1014', slot: 'primary', kind: 'shotgun', team: 'both',
    price: 2000, killReward: 900, damage: 20, armorPen: 0.8, headMul: 4, rangeMod: 0.7,
    rpm: 171, auto: true, mag: 7, reserve: 32, reload: 0.5, draw: 1, speed: 215, penetration: 0.4,
    spread: 38, inaccStand: 7, inaccCrouch: 5.3, inaccMove: 34, inaccJump: 78, inaccFire: 8, recovery: 0.5, tag: 0.45,
    pellets: 6, shellReload: true,
    pattern: spray([[0, 0, 0], [1, 0.3, 3], [4, -0.6, 5.6], [7, 0.4, 6.4]], 7),
  },
  mag7: {
    id: 'mag7', name: 'MAG-7', slot: 'primary', kind: 'shotgun', team: 'CT',
    price: 1300, killReward: 900, damage: 30, armorPen: 0.75, headMul: 4, rangeMod: 0.45,
    rpm: 71, auto: false, mag: 5, reserve: 32, reload: 2.47, draw: 1, speed: 225, penetration: 0.4,
    spread: 40, inaccStand: 8, inaccCrouch: 6, inaccMove: 34, inaccJump: 78, inaccFire: 10, recovery: 0.46, tag: 0.45,
    pellets: 8,
    pattern: spray([[0, 0, 0], [1, -0.3, 5], [5, 0, 6]], 5),
  },
  sawedoff: {
    id: 'sawedoff', name: 'Sawed-Off', slot: 'primary', kind: 'shotgun', team: 'T',
    price: 1100, killReward: 900, damage: 32, armorPen: 0.75, headMul: 4, rangeMod: 0.45,
    rpm: 71, auto: false, mag: 7, reserve: 32, reload: 0.5, draw: 1, speed: 210, penetration: 0.4,
    spread: 62, inaccStand: 8, inaccCrouch: 6, inaccMove: 34, inaccJump: 78, inaccFire: 10, recovery: 0.46, tag: 0.45,
    pellets: 8, shellReload: true,
    pattern: spray([[0, 0, 0], [1, 0.4, 5.4], [7, 0, 6.4]], 7),
  },
  m249: {
    id: 'm249', name: 'M249', slot: 'primary', kind: 'mg', team: 'both',
    price: 5200, killReward: 300, damage: 32, armorPen: 0.8, headMul: 4, rangeMod: 0.97,
    rpm: 750, auto: true, mag: 100, reserve: 200, reload: 5.7, draw: 1.2, speed: 195, penetration: 2,
    spread: 2, inaccStand: 6.8, inaccCrouch: 5.1, inaccMove: 135, inaccJump: 230, inaccFire: 3.8, recovery: 0.55, tag: 0.4,
    pattern: spray([[0, 0, 0], [3, 0.3, 1.4], [8, -0.9, 5.2], [14, 1.8, 7.2], [22, -2.4, 7.8], [32, 2.4, 8.2], [44, -1.8, 8.4], [58, 2, 8.6], [76, -2, 8.6], [100, 1.4, 8.8]], 100),
  },
  negev: {
    id: 'negev', name: 'Negev', slot: 'primary', kind: 'mg', team: 'both',
    price: 1700, killReward: 300, damage: 35, armorPen: 0.71, headMul: 4, rangeMod: 0.97,
    rpm: 800, auto: true, mag: 150, reserve: 300, reload: 5.7, draw: 1.2, speed: 150, penetration: 2,
    spread: 2, inaccStand: 9, inaccCrouch: 6.5, inaccMove: 150, inaccJump: 230, inaccFire: 2.2, recovery: 0.6, tag: 0.35,
    // Najpierw mocno kopie, potem trzyma się prawie w miejscu — jak w oryginale.
    pattern: spray([[0, 0, 0], [3, -0.4, 2.4], [7, 1, 6.6], [12, -0.8, 9], [18, 0.3, 9.6], [40, -0.3, 9.7], [90, 0.3, 9.7], [150, -0.2, 9.7]], 150),
  },
  sg553: {
    id: 'sg553', name: 'SG 553', slot: 'primary', kind: 'rifle', team: 'T',
    price: 3000, killReward: 300, damage: 30, armorPen: 1, headMul: 4, rangeMod: 0.98,
    rpm: 545, auto: true, mag: 30, reserve: 90, reload: 2.77, draw: 1, speed: 210, speedZoom: 150, penetration: 1.3,
    spread: 0.6, inaccStand: 5.9, inaccCrouch: 4.4, inaccMove: 150, inaccJump: 230, inaccFire: 6.6, recovery: 0.4, tag: 0.45,
    zoom: { levels: [45], inaccUnscoped: 0, inaccScoped: 0.55, hold: true, optic: 'sight' },
    pattern: spray([[0, 0, 0], [2, -0.4, 1.2], [4, -1.4, 3.4], [7, -2.8, 6.4], [10, -3.6, 8.2], [14, -2.2, 9], [18, 0.6, 9.4], [22, 2, 9.4], [26, 0.6, 9.8], [30, -1, 9.8]], 30),
  },
  aug: {
    id: 'aug', name: 'AUG', slot: 'primary', kind: 'rifle', team: 'CT',
    price: 3300, killReward: 300, damage: 28, armorPen: 0.9, headMul: 4, rangeMod: 0.98,
    rpm: 600, auto: true, mag: 30, reserve: 90, reload: 3.77, draw: 1, speed: 220, speedZoom: 150, penetration: 1.3,
    spread: 0.5, inaccStand: 5.1, inaccCrouch: 3.8, inaccMove: 135, inaccJump: 220, inaccFire: 6, recovery: 0.38, tag: 0.45,
    zoom: { levels: [45], inaccUnscoped: 0, inaccScoped: 0.55, hold: true, optic: 'sight' },
    pattern: spray([[0, 0, 0], [2, 0.2, 0.9], [5, 0.9, 3.8], [8, 0.2, 6], [11, -1.4, 7], [15, -2, 7.4], [19, 0.6, 7.8], [23, 2.4, 7.8], [27, 1.4, 8.2], [30, 0, 8.4]], 30),
  },
  g3sg1: {
    id: 'g3sg1', name: 'G3SG1', slot: 'primary', kind: 'sniper', team: 'T',
    price: 5000, killReward: 300, damage: 80, armorPen: 0.825, headMul: 4, rangeMod: 0.98,
    rpm: 240, auto: true, mag: 20, reserve: 80, reload: 4.67, draw: 1.2, speed: 215, speedZoom: 120, penetration: 2,
    spread: 0.3, inaccStand: 3.4, inaccCrouch: 2.6, inaccMove: 150, inaccJump: 240, inaccFire: 14, recovery: 0.5, tag: 0.4,
    zoom: { levels: [40, 15], inaccUnscoped: 60, hold: true },
    pattern: spray([[0, 0, 0], [2, 0.4, 2], [6, -0.8, 4.2], [12, 1, 5.4], [20, -0.6, 6]], 20),
  },
  scar20: {
    id: 'scar20', name: 'SCAR-20', slot: 'primary', kind: 'sniper', team: 'CT',
    price: 5000, killReward: 300, damage: 80, armorPen: 0.825, headMul: 4, rangeMod: 0.98,
    rpm: 240, auto: true, mag: 20, reserve: 80, reload: 3.07, draw: 1.2, speed: 215, speedZoom: 120, penetration: 2,
    spread: 0.3, inaccStand: 3.4, inaccCrouch: 2.6, inaccMove: 150, inaccJump: 240, inaccFire: 14, recovery: 0.5, tag: 0.4,
    zoom: { levels: [40, 15], inaccUnscoped: 60, hold: true },
    pattern: spray([[0, 0, 0], [2, -0.4, 2], [6, 0.8, 4.1], [12, -1, 5.2], [20, 0.6, 5.8]], 20),
  },
  zeus: {
    id: 'zeus', name: 'Zeus x27', slot: 'taser', kind: 'taser', team: 'both',
    price: 200, killReward: 100, damage: 500, armorPen: 1, headMul: 1, rangeMod: 1,
    rpm: 60, auto: false, mag: 1, reserve: 0, reload: 1, draw: 0.8, speed: 230, penetration: 0,
    spread: 2, inaccStand: 2, inaccCrouch: 2, inaccMove: 4, inaccJump: 20, inaccFire: 0, recovery: 0.3, tag: 0.2,
    range: 4.6, recharge: 30,
    pattern: spray([[0, 0, 0], [1, 0, 1]], 2),
  },
  glock: {
    id: 'glock', name: 'Glock-18', slot: 'secondary', kind: 'pistol', team: 'T',
    price: 200, killReward: 300, damage: 30, armorPen: 0.47, headMul: 4, rangeMod: 0.85,
    rpm: 400, auto: false, mag: 20, reserve: 120, reload: 2.27, draw: 0.8, speed: 240, penetration: 0.6,
    spread: 2, inaccStand: 5.6, inaccCrouch: 4.2, inaccMove: 12, inaccJump: 90, inaccFire: 32, recovery: 0.33, tag: 0.65,
    burst: { shots: 3, gap: 0.05, pause: 0.5 },
    pattern: spray([[0, 0, 0], [3, 0.2, 2.1], [7, -0.45, 3.9], [12, 0.4, 4.8], [20, -0.2, 5.3]], 20),
  },
  usp: {
    id: 'usp', name: 'USP-S', slot: 'secondary', kind: 'pistol', team: 'CT',
    price: 200, killReward: 300, damage: 35, armorPen: 0.505, headMul: 4, rangeMod: 0.91,
    rpm: 353, auto: false, mag: 12, reserve: 24, reload: 2.17, draw: 0.8, speed: 240, penetration: 0.6,
    spread: 1.5, inaccStand: 4.9, inaccCrouch: 3.7, inaccMove: 13.9, inaccJump: 96, inaccFire: 38, recovery: 0.35, tag: 0.65,
    silenced: true,
    pattern: spray([[0, 0, 0], [3, -0.2, 2.3], [7, 0.4, 4], [12, -0.3, 5]], 12),
  },
  deagle: {
    id: 'deagle', name: 'Desert Eagle', slot: 'secondary', kind: 'pistol', team: 'both',
    price: 700, killReward: 300, damage: 53, armorPen: 0.932, headMul: 3.9, rangeMod: 0.85,
    rpm: 267, auto: false, mag: 7, reserve: 35, reload: 2.2, draw: 1, speed: 230, penetration: 1.6,
    spread: 2, inaccStand: 4.2, inaccCrouch: 3.2, inaccMove: 48, inaccJump: 230, inaccFire: 72, recovery: 0.66, tag: 0.4,
    pattern: spray([[0, 0, 0], [1, 0.15, 3.1], [3, -0.6, 6.6], [7, 0.7, 8.8]], 7),
  },
  p250: {
    id: 'p250', name: 'P250', slot: 'secondary', kind: 'pistol', team: 'both',
    price: 300, killReward: 300, damage: 38, armorPen: 0.64, headMul: 4, rangeMod: 0.9,
    rpm: 400, auto: false, mag: 13, reserve: 26, reload: 2.2, draw: 0.8, speed: 240, penetration: 0.8,
    spread: 2, inaccStand: 7.5, inaccCrouch: 5.7, inaccMove: 13.4, inaccJump: 97, inaccFire: 40, recovery: 0.345, tag: 0.55,
    pattern: spray([[0, 0, 0], [3, 0.3, 2.6], [7, -0.45, 4.7], [13, 0.3, 5.6]], 13),
  },
  tec9: {
    id: 'tec9', name: 'Tec-9', slot: 'secondary', kind: 'pistol', team: 'T',
    price: 500, killReward: 300, damage: 33, armorPen: 0.906, headMul: 4, rangeMod: 0.83,
    rpm: 500, auto: false, mag: 18, reserve: 90, reload: 2.5, draw: 0.8, speed: 240, penetration: 0.8,
    spread: 2, inaccStand: 8.6, inaccCrouch: 6.8, inaccMove: 9, inaccJump: 80, inaccFire: 32, recovery: 0.36, tag: 0.55,
    pattern: spray([[0, 0, 0], [3, 0.3, 2.4], [8, -0.6, 4.7], [18, 0.5, 5.8]], 18),
  },
  fiveseven: {
    id: 'fiveseven', name: 'Five-SeveN', slot: 'secondary', kind: 'pistol', team: 'CT',
    price: 500, killReward: 300, damage: 32, armorPen: 0.9115, headMul: 4, rangeMod: 0.81,
    rpm: 400, auto: false, mag: 20, reserve: 100, reload: 2.27, draw: 0.8, speed: 240, penetration: 0.8,
    spread: 2, inaccStand: 7.6, inaccCrouch: 5.9, inaccMove: 10.5, inaccJump: 92, inaccFire: 25, recovery: 0.3, tag: 0.55,
    pattern: spray([[0, 0, 0], [3, -0.2, 2.1], [8, 0.4, 3.9], [20, -0.3, 5]], 20),
  },
  mac10: {
    id: 'mac10', name: 'MAC-10', slot: 'primary', kind: 'smg', team: 'T',
    price: 1050, killReward: 600, damage: 29, armorPen: 0.575, headMul: 4, rangeMod: 0.8,
    rpm: 800, auto: true, mag: 30, reserve: 100, reload: 2.57, draw: 0.95, speed: 240, penetration: 0.6,
    spread: 0.6, inaccStand: 12.4, inaccCrouch: 9.4, inaccMove: 21, inaccJump: 60, inaccFire: 3.4, recovery: 0.42, tag: 0.55,
    pattern: spray([[0, 0, 0], [2, 0.1, 0.9], [5, -0.4, 3.4], [9, -1.6, 6.2], [13, 0.6, 7.6], [17, 2.4, 8], [22, -0.9, 8.4], [26, -2.2, 8.5], [30, 0.4, 8.7]], 30),
  },
  mp9: {
    id: 'mp9', name: 'MP9', slot: 'primary', kind: 'smg', team: 'CT',
    price: 1250, killReward: 600, damage: 26, armorPen: 0.6, headMul: 4, rangeMod: 0.87,
    rpm: 857, auto: true, mag: 30, reserve: 120, reload: 2.13, draw: 1, speed: 240, penetration: 0.6,
    spread: 0.6, inaccStand: 9.2, inaccCrouch: 6.9, inaccMove: 20, inaccJump: 65, inaccFire: 3.1, recovery: 0.36, tag: 0.55,
    pattern: spray([[0, 0, 0], [2, -0.1, 0.9], [5, 0.3, 3], [9, 1.7, 5.4], [13, 0.4, 6.7], [18, -2.1, 7.3], [23, 0.2, 7.7], [30, 1.6, 7.8]], 30),
  },
  ump45: {
    id: 'ump45', name: 'UMP-45', slot: 'primary', kind: 'smg', team: 'both',
    price: 1200, killReward: 600, damage: 35, armorPen: 0.65, headMul: 4, rangeMod: 0.75,
    rpm: 666, auto: true, mag: 25, reserve: 100, reload: 3.5, draw: 0.95, speed: 230, penetration: 0.8,
    spread: 1, inaccStand: 8.9, inaccCrouch: 6.7, inaccMove: 28, inaccJump: 80, inaccFire: 3.9, recovery: 0.38, tag: 0.5,
    pattern: spray([[0, 0, 0], [2, 0.3, 0.8], [4, 0.6, 3], [6, 1.2, 5.6], [9, 0.8, 8], [12, -1.1, 8.8], [16, -1.3, 9.4], [19, 0.6, 9.5], [22, -0.9, 9.2], [25, 0.8, 9.1]], 25),
  },
  p90: {
    id: 'p90', name: 'P90', slot: 'primary', kind: 'smg', team: 'both',
    price: 2350, killReward: 300, damage: 26, armorPen: 0.69, headMul: 4, rangeMod: 0.86,
    rpm: 857, auto: true, mag: 50, reserve: 100, reload: 3.37, draw: 1, speed: 230, penetration: 0.8,
    spread: 1, inaccStand: 8.9, inaccCrouch: 6.7, inaccMove: 32, inaccJump: 80, inaccFire: 2.9, recovery: 0.37, tag: 0.55,
    pattern: spray([[0, 0, 0], [3, 0.2, 1.1], [7, 0.5, 3.5], [12, -1.1, 5.6], [18, 0.9, 6.4], [25, 2, 6.8], [33, -1.4, 7], [41, 1.2, 7.1], [50, -0.6, 7.2]], 50),
  },
  nova: {
    id: 'nova', name: 'Nova', slot: 'primary', kind: 'shotgun', team: 'both',
    price: 1050, killReward: 900, damage: 26, armorPen: 0.5, headMul: 4, rangeMod: 0.7,
    rpm: 68, auto: false, mag: 8, reserve: 32, reload: 0.5, draw: 1, speed: 220, penetration: 0.4,
    spread: 40, inaccStand: 7, inaccCrouch: 5.3, inaccMove: 36, inaccJump: 78, inaccFire: 9.7, recovery: 0.46, tag: 0.45,
    pellets: 9, shellReload: true,
    pattern: spray([[0, 0, 0], [1, 0.3, 4.6], [8, 0, 6]], 8),
  },
  galil: {
    id: 'galil', name: 'Galil AR', slot: 'primary', kind: 'rifle', team: 'T',
    price: 1800, killReward: 300, damage: 30, armorPen: 0.775, headMul: 4, rangeMod: 0.98,
    rpm: 666, auto: true, mag: 35, reserve: 90, reload: 3.03, draw: 1, speed: 215, penetration: 1.1,
    spread: 0.6, inaccStand: 6.9, inaccCrouch: 5.2, inaccMove: 130, inaccJump: 215, inaccFire: 6.8, recovery: 0.37, tag: 0.5,
    pattern: spray(
      [[0, 0, 0], [2, -0.1, 0.5], [4, -1, 1.9], [6, -1.1, 4.2], [8, -2, 5.7], [10, -0.6, 6.7], [13, 3, 6.3], [16, 4, 6.6], [19, 1.8, 7.4], [22, -1.6, 7.1], [26, -3, 7.2], [30, 1.2, 7.1], [34, 3.6, 6.8]],
      35,
    ),
  },
  famas: {
    id: 'famas', name: 'FAMAS', slot: 'primary', kind: 'rifle', team: 'CT',
    price: 1950, killReward: 300, damage: 30, armorPen: 0.7, headMul: 4, rangeMod: 0.96,
    rpm: 666, auto: true, mag: 25, reserve: 90, reload: 3.33, draw: 1, speed: 220, penetration: 1.1,
    spread: 0.6, inaccStand: 6.6, inaccCrouch: 5, inaccMove: 118, inaccJump: 210, inaccFire: 6.4, recovery: 0.36, tag: 0.5,
    burst: { shots: 3, gap: 0.075, pause: 0.55 },
    pattern: spray(
      [[0, 0, 0], [2, 0.2, 0.5], [4, 0.5, 2], [6, -0.2, 4], [8, -0.8, 5.4], [11, 1.9, 6.2], [14, -0.2, 6.9], [18, -2.5, 7], [21, -0.9, 7.2], [24, -2.8, 6.6]],
      25,
    ),
  },
  ak47: {
    id: 'ak47', name: 'AK-47', slot: 'primary', kind: 'rifle', team: 'T',
    price: 2700, killReward: 300, damage: 36, armorPen: 0.775, headMul: 4, rangeMod: 0.98,
    rpm: 600, auto: true, mag: 30, reserve: 90, reload: 2.43, draw: 1, speed: 215, penetration: 1.3,
    spread: 0.6, inaccStand: 6.4, inaccCrouch: 4.8, inaccMove: 175, inaccJump: 245, inaccFire: 7.8, recovery: 0.37, tag: 0.45,
    pattern: spray(
      [[0, 0, 0], [1, 0.1, 0.4], [2, 0, 1.4], [3, 0.1, 2.9], [5, -0.5, 6], [7, -1.5, 8.6], [8, -0.7, 9.1], [10, 2.5, 9.2], [14, 4.1, 9.9], [16, 1.2, 10.3], [19, -2.6, 10.4], [22, -1.6, 10.8], [25, -2.3, 10.9], [27, 0.4, 10.6], [29, 3.3, 10.1]],
      30,
    ),
  },
  m4a4: {
    id: 'm4a4', name: 'M4A4', slot: 'primary', kind: 'rifle', team: 'CT',
    price: 2900, killReward: 300, damage: 33, armorPen: 0.7, headMul: 4, rangeMod: 0.97,
    rpm: 667, auto: true, mag: 30, reserve: 90, reload: 3.07, draw: 1.1, speed: 225, penetration: 1.2,
    spread: 0.6, inaccStand: 4.9, inaccCrouch: 3.7, inaccMove: 137, inaccJump: 215, inaccFire: 7, recovery: 0.34, tag: 0.5,
    pattern: spray(
      [[0, 0, 0], [2, -0.1, 0.8], [4, 0.2, 2.7], [6, 0.6, 5.1], [8, -0.8, 6.6], [10, -1.8, 7.4], [12, 0.7, 7.8], [15, 3.3, 7.7], [18, 4, 7.7], [20, 2, 7.8], [22, 0.3, 8.2], [25, -0.5, 8.4], [29, -1, 8.8]],
      30,
    ),
  },
  m4a1s: {
    id: 'm4a1s', name: 'M4A1-S', slot: 'primary', kind: 'rifle', team: 'CT',
    price: 2900, killReward: 300, damage: 38, armorPen: 0.7, headMul: 4, rangeMod: 0.94,
    rpm: 600, auto: true, mag: 20, reserve: 80, reload: 3.07, draw: 1.1, speed: 225, penetration: 1.2,
    spread: 0.5, inaccStand: 4.6, inaccCrouch: 3.4, inaccMove: 122, inaccJump: 208, inaccFire: 6.3, recovery: 0.32, tag: 0.5,
    silenced: true,
    pattern: spray(
      [[0, 0, 0], [2, -0.1, 0.5], [4, 0, 2.1], [6, 0.5, 4.3], [8, -0.6, 5.6], [9, -1.5, 5.9], [11, -0.6, 6.6], [14, 2.6, 6.4], [17, 3.3, 6.7], [19, 3, 6.7]],
      20,
    ),
  },
  ssg08: {
    id: 'ssg08', name: 'SSG 08', slot: 'primary', kind: 'sniper', team: 'both',
    price: 1700, killReward: 300, damage: 88, armorPen: 0.85, headMul: 4, rangeMod: 0.98,
    rpm: 48, auto: false, mag: 10, reserve: 90, reload: 3.7, draw: 1.2, speed: 230, speedZoom: 230, penetration: 1.6,
    spread: 0.3, inaccStand: 2.9, inaccCrouch: 2.3, inaccMove: 123, inaccJump: 95, airApex: 0.04, inaccFire: 23, recovery: 0.35, tag: 0.4,
    zoom: { levels: [40, 15], inaccUnscoped: 29 },
    pattern: spray([[0, 0, 0], [1, 0.3, 3], [10, 0, 4]], 10),
  },
  awp: {
    id: 'awp', name: 'AWP', slot: 'primary', kind: 'sniper', team: 'both',
    price: 4750, killReward: 100, damage: 115, armorPen: 0.975, headMul: 4, rangeMod: 0.99,
    rpm: 41, auto: false, mag: 5, reserve: 30, reload: 3.67, draw: 1.25, speed: 200, speedZoom: 100, penetration: 2.2,
    spread: 0.2, inaccStand: 2, inaccCrouch: 1.5, inaccMove: 176, inaccJump: 260, inaccFire: 54, recovery: 0.35, tag: 0.35,
    zoom: { levels: [40, 12], inaccUnscoped: 78 },
    pattern: spray([[0, 0, 0], [1, 0.4, 4.2], [5, 0, 5]], 5),
  },
};

export const NADES: Record<NadeId, { id: NadeId; name: string; price: number; max: number; fuse: number }> = {
  he: { id: 'he', name: 'Granat HE', price: 300, max: 1, fuse: 1.6 },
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
export function slotOf(id: WeaponId): Slot {
  if (isGun(id)) return GUNS[id].slot === 'taser' ? 'knife' : (GUNS[id].slot as 'primary' | 'secondary');
  if (isNade(id)) return 'nade';
  return id;
}
export function startPistol(team: Team): GunId {
  return team === 'T' ? 'glock' : 'usp';
}

/** Interpolowany odrzut dla ułamkowego indeksu strzału; poza wzorcem kołysze się na boki. */
export function recoilAt(def: GunDef, index: number, out: { yaw: number; pitch: number }): void {
  const p = def.pattern;
  const i = Math.min(p.length - 1, Math.max(0, index));
  const i0 = Math.floor(i);
  const i1 = Math.min(p.length - 1, i0 + 1);
  const t = i - i0;
  out.yaw = p[i0][0] + (p[i1][0] - p[i0][0]) * t;
  out.pitch = p[i0][1] + (p[i1][1] - p[i0][1]) * t;
}
