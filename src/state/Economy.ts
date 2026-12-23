/** Ekonomia w stylu CS: ceny, nagrody, bonus za przegrane i reguły zakupów. */
import type { Team } from '../map/MapData';
import { GUNS, NADES, isGun, isNade, startPistol, type GunId, type NadeId } from '../weapons/WeaponDefs';
import { freshGun, type Combatant, type GunState } from './Combatant';
import type { RoundEndReason } from './Events';

export const START_MONEY = 800;
export const OVERTIME_MONEY = 10000;
export const MAX_MONEY = 16000;
export const PLANT_REWARD = 300;
export const DEFUSE_REWARD = 300;
export const PLANT_LOSS_BONUS = 800;
const LOSS_BASE = 1400;
const LOSS_STEP = 500;
const LOSS_MAX = 4;

export function lossBonus(streak: number): number {
  return LOSS_BASE + LOSS_STEP * Math.min(LOSS_MAX, Math.max(0, streak));
}

export function winReward(reason: RoundEndReason): number {
  return reason === 'bomb' || reason === 'defuse' ? 3500 : 3250;
}

export function addMoney(c: Combatant, amount: number): void {
  c.money = Math.min(MAX_MONEY, Math.max(0, c.money + amount));
}

/**
 * Wypłaty końca rundy. `streaks` to licznik przegranych z rzędu (przed aktualizacją).
 * Zwraca nowy stan liczników.
 */
export function settleRound(
  players: Combatant[],
  winner: Team,
  reason: RoundEndReason,
  bombPlanted: boolean,
  streaks: Record<Team, number>,
): Record<Team, number> {
  const loser: Team = winner === 'T' ? 'CT' : 'T';
  const lost = lossBonus(streaks[loser]);
  for (const c of players) {
    if (c.team === winner) addMoney(c, winReward(reason));
    else {
      // T, którzy przeżyli do końca czasu bez bomby, nie dostają nic.
      if (reason === 'time' && c.team === 'T' && c.alive) continue;
      addMoney(c, lost + (c.team === 'T' && bombPlanted ? PLANT_LOSS_BONUS : 0));
    }
  }
  return {
    [winner]: Math.max(0, streaks[winner] - 1),
    [loser]: Math.min(LOSS_MAX, streaks[loser] + 1),
  } as Record<Team, number>;
}

export type ItemId = GunId | NadeId | 'kevlar' | 'helmet' | 'kit';
export type ShopCategory = 'pistols' | 'smg' | 'rifles' | 'gear' | 'nades';

export interface ShopItem {
  id: ItemId;
  name: string;
  category: ShopCategory;
  team: Team | 'both';
  desc: string;
}

export const SHOP: ShopItem[] = [
  { id: 'glock', name: 'Glock-18', category: 'pistols', team: 'T', desc: '20 naboi, celny w biegu' },
  { id: 'usp', name: 'USP-S', category: 'pistols', team: 'CT', desc: 'Tłumik, precyzyjny pierwszy strzał' },
  { id: 'deagle', name: 'Desert Eagle', category: 'pistols', team: 'both', desc: 'Headshot przez hełm' },
  { id: 'mac10', name: 'MAC-10', category: 'smg', team: 'T', desc: 'Szybki, $600 za fraga' },
  { id: 'mp9', name: 'MP9', category: 'smg', team: 'CT', desc: 'Mobilny, $600 za fraga' },
  { id: 'ak47', name: 'AK-47', category: 'rifles', team: 'T', desc: 'Jeden strzał w głowę' },
  { id: 'm4a4', name: 'M4A4', category: 'rifles', team: 'CT', desc: 'Celny i szybkostrzelny' },
  { id: 'awp', name: 'AWP', category: 'rifles', team: 'both', desc: 'Jeden strzał w tułów' },
  { id: 'kevlar', name: 'Kevlar', category: 'gear', team: 'both', desc: 'Pancerz 100' },
  { id: 'helmet', name: 'Kevlar + hełm', category: 'gear', team: 'both', desc: 'Pancerz i ochrona głowy' },
  { id: 'kit', name: 'Zestaw do rozbrajania', category: 'gear', team: 'CT', desc: 'Rozbrajanie 5 s zamiast 10 s' },
  { id: 'he', name: 'Granat HE', category: 'nades', team: 'both', desc: 'Obrażenia obszarowe' },
  { id: 'flash', name: 'Flashbang', category: 'nades', team: 'both', desc: 'Oślepia (maks. 2)' },
  { id: 'smoke', name: 'Granat dymny', category: 'nades', team: 'both', desc: 'Zasłona dymna 18 s' },
];

export function priceFor(c: Combatant, id: ItemId): number {
  if (isGun(id)) return GUNS[id].price;
  if (isNade(id)) return NADES[id].price;
  if (id === 'kit') return 400;
  if (id === 'kevlar') return 650;
  // Hełm: sama dopłata, gdy pancerz jest nienaruszony.
  return c.armor >= 100 ? 350 : 1000;
}

/** null = można kupić, inaczej powód odmowy. */
export function denyReason(c: Combatant, id: ItemId): string | null {
  const item = SHOP.find((s) => s.id === id);
  if (!item || (item.team !== 'both' && item.team !== c.team)) return 'Niedostępne dla tej drużyny';
  const a = c.arms;
  if (isGun(id)) {
    if (a.primary?.id === id || a.secondary?.id === id) return 'Już posiadasz';
  } else if (isNade(id)) {
    if (a.nades[id] >= NADES[id].max) return 'Maksymalna liczba';
  } else if (id === 'kevlar') {
    if (c.armor >= 100) return 'Już posiadasz';
  } else if (id === 'helmet') {
    if (c.helmet && c.armor >= 100) return 'Już posiadasz';
  } else if (c.kit) return 'Już posiadasz';
  if (c.money < priceFor(c, id)) return 'Za mało pieniędzy';
  return null;
}

/** Realizuje zakup; zwraca broń, którą trzeba upuścić (zastąpioną), albo null. */
export function purchase(c: Combatant, id: ItemId): { ok: boolean; replaced: GunState | null } {
  if (denyReason(c, id)) return { ok: false, replaced: null };
  c.money -= priceFor(c, id);
  let replaced: GunState | null = null;
  const a = c.arms;
  if (isGun(id)) {
    const slot = GUNS[id].slot;
    replaced = a[slot];
    a[slot] = freshGun(id);
    if (replaced && slot === 'secondary' && replaced.id === startPistol(c.team)) replaced = null;
  } else if (isNade(id)) a.nades[id]++;
  else if (id === 'kit') c.kit = true;
  else {
    c.armor = 100;
    if (id === 'helmet') c.helmet = true;
  }
  return { ok: true, replaced };
}
