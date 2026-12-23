/** Definicje arsenału. Prędkości w u/s jak w CS, celność w miliradianach, odrzut w stopniach. */
import type { Team } from '../map/MapData';

export type GunId = 'glock' | 'usp' | 'deagle' | 'mac10' | 'mp9' | 'ak47' | 'm4a4' | 'awp';
export type NadeId = 'he' | 'flash' | 'smoke';
export type WeaponId = GunId | NadeId | 'knife' | 'c4';
export type Slot = 'primary' | 'secondary' | 'knife' | 'nade' | 'c4';

export interface GunDef {
  id: GunId;
  name: string;
  slot: 'primary' | 'secondary';
  kind: 'pistol' | 'smg' | 'rifle' | 'sniper';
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
  inaccJump: number;
  inaccFire: number;
  /** Czas (s) wygaszenia 90% kary za ogień. */
  recovery: number;
  zoom?: { levels: number[]; inaccUnscoped: number };
  silenced?: boolean;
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
  glock: {
    id: 'glock', name: 'Glock-18', slot: 'secondary', kind: 'pistol', team: 'T',
    price: 200, killReward: 300, damage: 30, armorPen: 0.47, headMul: 4, rangeMod: 0.85,
    rpm: 400, auto: false, mag: 20, reserve: 120, reload: 2.2, draw: 0.75, speed: 240, penetration: 0.6,
    spread: 1.6, inaccStand: 5.2, inaccCrouch: 4.2, inaccMove: 15, inaccJump: 90, inaccFire: 13, recovery: 0.33,
    pattern: spray([[0, 0, 0], [3, 0.15, 1.5], [7, -0.35, 2.7], [12, 0.3, 3.4], [20, -0.1, 3.8]], 20),
  },
  usp: {
    id: 'usp', name: 'USP-S', slot: 'secondary', kind: 'pistol', team: 'CT',
    price: 200, killReward: 300, damage: 35, armorPen: 0.505, headMul: 4, rangeMod: 0.91,
    rpm: 353, auto: false, mag: 12, reserve: 24, reload: 2.1, draw: 0.75, speed: 240, penetration: 0.6,
    spread: 1.2, inaccStand: 3.9, inaccCrouch: 3.1, inaccMove: 16, inaccJump: 95, inaccFire: 16, recovery: 0.32,
    silenced: true,
    pattern: spray([[0, 0, 0], [3, -0.12, 1.7], [7, 0.3, 2.9], [12, -0.2, 3.7]], 12),
  },
  deagle: {
    id: 'deagle', name: 'Desert Eagle', slot: 'secondary', kind: 'pistol', team: 'both',
    price: 700, killReward: 300, damage: 53, armorPen: 0.932, headMul: 3.9, rangeMod: 0.85,
    rpm: 267, auto: false, mag: 7, reserve: 35, reload: 2.2, draw: 0.85, speed: 230, penetration: 1.4,
    spread: 1.5, inaccStand: 4.0, inaccCrouch: 3.1, inaccMove: 48, inaccJump: 180, inaccFire: 52, recovery: 0.55,
    pattern: spray([[0, 0, 0], [1, 0.1, 2.4], [3, -0.4, 5.2], [7, 0.5, 7.2]], 7),
  },
  mac10: {
    id: 'mac10', name: 'MAC-10', slot: 'primary', kind: 'smg', team: 'T',
    price: 1050, killReward: 600, damage: 29, armorPen: 0.575, headMul: 4, rangeMod: 0.8,
    rpm: 800, auto: true, mag: 30, reserve: 100, reload: 2.5, draw: 0.8, speed: 240, penetration: 0.6,
    spread: 1.4, inaccStand: 9.5, inaccCrouch: 7.5, inaccMove: 20, inaccJump: 60, inaccFire: 3.4, recovery: 0.32,
    pattern: spray([[0, 0, 0], [4, 0.2, 1.9], [9, -0.8, 3.7], [15, 0.7, 4.5], [22, -0.5, 4.7], [30, 0.6, 4.8]], 30),
  },
  mp9: {
    id: 'mp9', name: 'MP9', slot: 'primary', kind: 'smg', team: 'CT',
    price: 1250, killReward: 600, damage: 26, armorPen: 0.6, headMul: 4, rangeMod: 0.87,
    rpm: 857, auto: true, mag: 30, reserve: 120, reload: 2.1, draw: 0.8, speed: 240, penetration: 0.6,
    spread: 1.2, inaccStand: 8.2, inaccCrouch: 6.4, inaccMove: 19, inaccJump: 65, inaccFire: 3.1, recovery: 0.3,
    pattern: spray([[0, 0, 0], [4, -0.15, 1.7], [9, 0.9, 3.3], [15, -0.6, 4.1], [22, 0.6, 4.4], [30, -0.4, 4.5]], 30),
  },
  ak47: {
    id: 'ak47', name: 'AK-47', slot: 'primary', kind: 'rifle', team: 'T',
    price: 2700, killReward: 300, damage: 36, armorPen: 0.775, headMul: 4, rangeMod: 0.98,
    rpm: 600, auto: true, mag: 30, reserve: 90, reload: 2.4, draw: 0.9, speed: 215, penetration: 1.3,
    spread: 0.6, inaccStand: 4.6, inaccCrouch: 3.5, inaccMove: 150, inaccJump: 240, inaccFire: 5.4, recovery: 0.36,
    pattern: spray(
      [[0, 0, 0], [2, 0.05, 0.95], [5, -0.05, 3.1], [8, 0.35, 4.9], [11, -1.1, 5.6], [14, -1.9, 5.8], [18, 0.2, 6.1], [22, 2.0, 6.2], [26, 1.5, 6.3], [30, -0.5, 6.4]],
      30,
    ),
  },
  m4a4: {
    id: 'm4a4', name: 'M4A4', slot: 'primary', kind: 'rifle', team: 'CT',
    price: 3100, killReward: 300, damage: 33, armorPen: 0.7, headMul: 4, rangeMod: 0.97,
    rpm: 667, auto: true, mag: 30, reserve: 90, reload: 2.9, draw: 0.9, speed: 225, penetration: 1.2,
    spread: 0.6, inaccStand: 3.7, inaccCrouch: 2.8, inaccMove: 120, inaccJump: 210, inaccFire: 4.6, recovery: 0.32,
    pattern: spray(
      [[0, 0, 0], [2, 0, 0.7], [5, 0.15, 2.4], [9, -0.35, 4.3], [13, -1.5, 4.8], [17, -0.4, 5.0], [21, 1.5, 5.1], [25, 1.2, 5.2], [30, -0.2, 5.3]],
      30,
    ),
  },
  awp: {
    id: 'awp', name: 'AWP', slot: 'primary', kind: 'sniper', team: 'both',
    price: 4750, killReward: 100, damage: 115, armorPen: 0.975, headMul: 4, rangeMod: 0.99,
    rpm: 41, auto: false, mag: 5, reserve: 30, reload: 3.4, draw: 1.1, speed: 200, speedZoom: 100, penetration: 2.2,
    spread: 0.2, inaccStand: 1.6, inaccCrouch: 1.2, inaccMove: 170, inaccJump: 260, inaccFire: 40, recovery: 0.35,
    zoom: { levels: [40, 12], inaccUnscoped: 75 },
    pattern: spray([[0, 0, 0], [1, 0.3, 3.2], [5, 0, 4]], 5),
  },
};

export const NADES: Record<NadeId, { id: NadeId; name: string; price: number; max: number; fuse: number }> = {
  he: { id: 'he', name: 'Granat HE', price: 300, max: 1, fuse: 1.6 },
  flash: { id: 'flash', name: 'Flashbang', price: 200, max: 2, fuse: 1.5 },
  smoke: { id: 'smoke', name: 'Granat dymny', price: 300, max: 1, fuse: 1.4 },
};

export const NADE_ORDER: NadeId[] = ['he', 'flash', 'smoke'];
export const KNIFE_SPEED = 250;
export const NADE_SPEED = 245;
export const DRAW_OTHER = 0.55;

export function isGun(id: string): id is GunId {
  return id in GUNS;
}
export function isNade(id: string): id is NadeId {
  return id in NADES;
}
export function weaponName(id: WeaponId): string {
  if (isGun(id)) return GUNS[id].name;
  if (isNade(id)) return NADES[id].name;
  return id === 'knife' ? 'Nóż' : 'C4';
}
export function slotOf(id: WeaponId): Slot {
  if (isGun(id)) return GUNS[id].slot;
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
