/** Ekonomia w stylu CS: ceny, nagrody, bonus za przegrane i reguły zakupów. */
import type { Team } from '../map/MapData';
import { GUNS, NADES, NADE_LIMIT, NADE_ORDER, isGun, isNade, nadePrice, startPistol, type GunId, type NadeId } from '../weapons/WeaponDefs';
import { freshGun, heldGun, type Combatant, type GunState } from './Combatant';
import { magOf } from './Perks';
import type { RoundEndReason } from './Events';
import type { ModeId } from './Modes';

export const START_MONEY = 800;
export const OVERTIME_MONEY = 10000;
export const MAX_MONEY = 16000;
export const PLANT_REWARD = 300;
export const DEFUSE_REWARD = 300;
export const PLANT_LOSS_BONUS = 600;
/** Za każdego T, który zginął w rundzie, tyle dostaje na jej koniec każdy z CT — także po przegranej. */
export const CT_TEAM_REWARD = 50;
const LOSS_MAX = 4;
/** Tyle granatów można kupić w jednej rundzie, nawet jeśli wcześniejsze już poleciały. */
const NADES_PER_ROUND = 4;

/** Stawki trybu: wygrana, wygrana bombą, bonus za przegraną, jego wzrost i największa kasa. */
export interface MoneyRules {
  win: number;
  bombWin: number;
  loss: number;
  lossStep: number;
  max: number;
}
const CLASSIC_MONEY: MoneyRules = { win: 3250, bombWin: 3500, loss: 1400, lossStep: 500, max: MAX_MONEY };
const WINGMAN_MONEY: MoneyRules = { win: 2750, bombWin: 3000, loss: 2000, lossStep: 300, max: 8000 };
export const moneyRules = (mode: ModeId): MoneyRules => (mode === 'wingman' ? WINGMAN_MONEY : CLASSIC_MONEY);

export function lossBonus(streak: number, rules = CLASSIC_MONEY): number {
  return rules.loss + rules.lossStep * Math.min(LOSS_MAX, Math.max(0, streak));
}

export function winReward(reason: RoundEndReason, rules = CLASSIC_MONEY): number {
  return reason === 'bomb' || reason === 'defuse' ? rules.bombWin : rules.win;
}

export function addMoney(c: Combatant, amount: number, max = MAX_MONEY): void {
  c.money = Math.min(max, Math.max(0, c.money + amount));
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
  rules = CLASSIC_MONEY,
): Record<Team, number> {
  const loser: Team = winner === 'T' ? 'CT' : 'T';
  const lost = lossBonus(streaks[loser], rules);
  const fallen = CT_TEAM_REWARD * players.filter((c) => c.team === 'T' && !c.alive).length;
  for (const c of players) {
    if (c.team === 'CT') addMoney(c, fallen, rules.max);
    if (c.team === winner) addMoney(c, winReward(reason, rules), rules.max);
    else {
      // T, którzy przeżyli do końca czasu bez bomby, nie dostają nic.
      if (reason === 'time' && c.team === 'T' && c.alive) continue;
      addMoney(c, lost + (c.team === 'T' && bombPlanted ? PLANT_LOSS_BONUS : 0), rules.max);
    }
  }
  return {
    [winner]: Math.max(0, streaks[winner] - 1),
    [loser]: Math.min(LOSS_MAX, streaks[loser] + 1),
  } as Record<Team, number>;
}

export type ItemId = GunId | NadeId | 'kevlar' | 'helmet' | 'kit';
/** `mid` to broń średnia: pistolety maszynowe i strzelby. */
export type ShopCategory = 'gear' | 'pistols' | 'smg' | 'heavy' | 'rifles' | 'nades';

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
  { id: 'p2000', name: 'P2000', category: 'pistols', team: 'CT', desc: '13 naboi, celny w biegu' },
  { id: 'dualies', name: 'Dual Berettas', category: 'pistols', team: 'both', desc: 'Dwa pistolety, 30 naboi' },
  { id: 'p250', name: 'P250', category: 'pistols', team: 'both', desc: 'Tani, przebija pancerz' },
  { id: 'tec9', name: 'Tec-9', category: 'pistols', team: 'T', desc: 'Celny w biegu' },
  { id: 'fiveseven', name: 'Five-SeveN', category: 'pistols', team: 'CT', desc: '20 naboi, przebija pancerz' },
  { id: 'cz75', name: 'CZ75-Auto', category: 'pistols', team: 'both', desc: 'Ogień ciągły, tylko 12 naboi' },
  { id: 'deagle', name: 'Desert Eagle', category: 'pistols', team: 'both', desc: 'Headshot przez hełm' },
  { id: 'r8', name: 'R8 Revolver', category: 'pistols', team: 'both', desc: 'Przytrzymaj spust, by strzelić' },
  { id: 'mac10', name: 'MAC-10', category: 'smg', team: 'T', desc: 'Szybki, $600 za fraga' },
  { id: 'mp9', name: 'MP9', category: 'smg', team: 'CT', desc: 'Mobilny, $600 za fraga' },
  { id: 'mp7', name: 'MP7', category: 'smg', team: 'both', desc: 'Uniwersalny, $600 za fraga' },
  { id: 'mp5sd', name: 'MP5-SD', category: 'smg', team: 'both', desc: 'Tłumik, $600 za fraga' },
  { id: 'ump45', name: 'UMP-45', category: 'smg', team: 'both', desc: 'Mocny, $600 za fraga' },
  { id: 'bizon', name: 'PP-Bizon', category: 'smg', team: 'both', desc: '64 naboje, $600 za fraga' },
  { id: 'p90', name: 'P90', category: 'smg', team: 'both', desc: '50 naboi' },
  { id: 'nova', name: 'Nova', category: 'heavy', team: 'both', desc: 'Strzelba, $900 za fraga' },
  { id: 'sawedoff', name: 'Sawed-Off', category: 'heavy', team: 'T', desc: 'Obrzyn, zabójczy z bliska' },
  { id: 'mag7', name: 'MAG-7', category: 'heavy', team: 'CT', desc: 'Strzelba na magazynek' },
  { id: 'xm1014', name: 'XM1014', category: 'heavy', team: 'both', desc: 'Strzelba samopowtarzalna' },
  { id: 'negev', name: 'Negev', category: 'heavy', team: 'both', desc: '150 naboi, ogień zaporowy' },
  { id: 'm249', name: 'M249', category: 'heavy', team: 'both', desc: '100 naboi, ciężki' },
  { id: 'galil', name: 'Galil AR', category: 'rifles', team: 'T', desc: '35 naboi, tani karabin' },
  { id: 'famas', name: 'FAMAS', category: 'rifles', team: 'CT', desc: 'Tani karabin' },
  { id: 'ak47', name: 'AK-47', category: 'rifles', team: 'T', desc: 'Jeden strzał w głowę' },
  { id: 'm4a4', name: 'M4A4', category: 'rifles', team: 'CT', desc: 'Celny i szybkostrzelny' },
  { id: 'm4a1s', name: 'M4A1-S', category: 'rifles', team: 'CT', desc: 'Tłumik, 20 naboi' },
  { id: 'sg553', name: 'SG 553', category: 'rifles', team: 'T', desc: 'Celownik optyczny pod PPM' },
  { id: 'aug', name: 'AUG', category: 'rifles', team: 'CT', desc: 'Celownik optyczny pod PPM' },
  { id: 'ssg08', name: 'SSG 08', category: 'rifles', team: 'both', desc: 'Lekka, headshot zabija' },
  { id: 'awp', name: 'AWP', category: 'rifles', team: 'both', desc: 'Jeden strzał w tułów' },
  { id: 'g3sg1', name: 'G3SG1', category: 'rifles', team: 'T', desc: 'Snajperka samopowtarzalna' },
  { id: 'scar20', name: 'SCAR-20', category: 'rifles', team: 'CT', desc: 'Snajperka samopowtarzalna' },
  { id: 'kevlar', name: 'Kevlar', category: 'gear', team: 'both', desc: 'Pancerz 100' },
  { id: 'helmet', name: 'Kevlar + hełm', category: 'gear', team: 'both', desc: 'Pancerz i ochrona głowy' },
  { id: 'kit', name: 'Zestaw do rozbrajania', category: 'gear', team: 'CT', desc: 'Rozbrajanie 5 s zamiast 10 s' },
  { id: 'zeus', name: 'Zeus x27', category: 'gear', team: 'both', desc: 'Paralizator, zabija z bliska' },
  { id: 'he', name: 'Granat HE', category: 'nades', team: 'both', desc: 'Obrażenia obszarowe' },
  { id: 'flash', name: 'Flashbang', category: 'nades', team: 'both', desc: 'Oślepia (maks. 2)' },
  { id: 'smoke', name: 'Granat dymny', category: 'nades', team: 'both', desc: 'Zasłona dymna 18 s' },
  { id: 'molotov', name: 'Koktajl Mołotowa', category: 'nades', team: 'T', desc: 'Podpala teren na 7 s' },
  { id: 'molotov', name: 'Granat zapalający', category: 'nades', team: 'CT', desc: 'Rozlewa się od razu, pali 5,5 s' },
  { id: 'decoy', name: 'Granat pozorujący', category: 'nades', team: 'both', desc: 'Udaje strzały Twojej broni' },
];

/** Opis pozycji dla danej strony. Podniesiona broń przeciwnika nie jest w ofercie, ale też ma opis. */
export function shopItem(id: ItemId, team: Team): ShopItem {
  const same = SHOP.filter((s) => s.id === id);
  return same.find((s) => s.team === 'both' || s.team === team) ?? same[0];
}

export function priceFor(c: Combatant, id: ItemId): number {
  if (isGun(id)) return GUNS[id].price;
  if (isNade(id)) return nadePrice(id, c.team);
  if (id === 'kit') return 400;
  if (id === 'kevlar') return 650;
  // Hełm: sama dopłata, gdy pancerz jest nienaruszony.
  return c.armor >= 100 ? 350 : 1000;
}

export function nadeCount(c: Combatant): number {
  return NADE_ORDER.reduce((n, k) => n + c.arms.nades[k], 0);
}

/** null = można kupić, inaczej powód odmowy. */
export function denyReason(c: Combatant, id: ItemId): string | null {
  if (!SHOP.some((s) => s.id === id && (s.team === 'both' || s.team === c.team))) return 'Niedostępne dla tej drużyny';
  const a = c.arms;
  if (isGun(id)) {
    if (heldGun(a, id)) return 'Już posiadasz';
  } else if (isNade(id)) {
    if (a.nades[id] >= NADES[id].max) return 'Maksymalna liczba';
    if (nadeCount(c) >= NADE_LIMIT) return `Limit ${NADE_LIMIT} granatów`;
    if (c.receipts.filter((r) => isNade(r.id)).length >= NADES_PER_ROUND) return `Limit ${NADES_PER_ROUND} granatów na rundę`;
  } else if (id === 'kevlar') {
    if (c.armor >= 100) return 'Już posiadasz';
  } else if (id === 'helmet') {
    if (c.helmet && c.armor >= 100) return 'Już posiadasz';
  } else if (c.kit) return 'Już posiadasz';
  if (c.money < priceFor(c, id)) return 'Za mało pieniędzy';
  return null;
}

/** Czy rzecz jest nadal nieużywana, czyli czy sklep przyjmie ją z powrotem. */
export function unused(c: Combatant, id: ItemId): boolean {
  if (isGun(id)) {
    const g = heldGun(c.arms, id);
    return g !== null && g.ammo === magOf(c, GUNS[id]) && g.reserve === GUNS[id].reserve;
  }
  if (isNade(id)) return c.arms.nades[id] > 0;
  if (id === 'kit') return c.kit;
  return c.armor >= 100 && (id === 'kevlar' || c.helmet);
}

/** Oddaje ostatni taki zakup z tej rundy za pełną cenę. */
export function refund(c: Combatant, id: ItemId): boolean {
  let i = c.receipts.length - 1;
  while (i >= 0 && c.receipts[i].id !== id) i--;
  if (i < 0 || !unused(c, id)) return false;
  const [r] = c.receipts.splice(i, 1);
  const a = c.arms;
  if (isGun(id)) {
    const slot = GUNS[id].slot;
    a[slot] = null;
    // Bez pistoletu nikt nie zostaje: wraca startowy.
    if (slot === 'secondary') a[slot] = freshGun(startPistol(c.team, c.loadout), c.loadout);
  } else if (isNade(id)) a.nades[id]--;
  else if (id === 'kit') c.kit = false;
  else {
    c.armor = r.armor;
    c.helmet = r.helmet;
    // Hełm dokupiony do oddawanej kamizelki wraca razem z nią.
    const h = id === 'kevlar' ? c.receipts.findIndex((x, k) => k >= i && x.id === 'helmet') : -1;
    if (h >= 0) addMoney(c, c.receipts.splice(h, 1)[0].price);
  }
  addMoney(c, r.price);
  return true;
}

/** Rzeczy, które można kupić dla kolegi: wszystko, co da się rzucić na ziemię. */
export function giftable(id: ItemId): id is GunId | NadeId {
  return isGun(id) ? GUNS[id].slot !== 'taser' : isNade(id);
}

/** Dlaczego nie można kupić tego dla kolegi; własny ekwipunek nie ma tu znaczenia. */
export function denyGift(c: Combatant, id: ItemId): string | null {
  if (!giftable(id) || !SHOP.some((s) => s.id === id && (s.team === 'both' || s.team === c.team))) return 'Niedostępne dla tej drużyny';
  return c.money < priceFor(c, id) ? 'Za mało pieniędzy' : null;
}

/** Realizuje zakup; zwraca broń, którą trzeba upuścić (zastąpioną), albo null. */
export function purchase(c: Combatant, id: ItemId): { ok: boolean; replaced: GunState | null } {
  if (denyReason(c, id)) return { ok: false, replaced: null };
  const price = priceFor(c, id);
  c.receipts.push({ id, price, armor: c.armor, helmet: c.helmet });
  c.money -= price;
  let replaced: GunState | null = null;
  const a = c.arms;
  if (isGun(id)) {
    const slot = GUNS[id].slot;
    replaced = a[slot];
    const g = (a[slot] = freshGun(id, c.loadout));
    g.ammo = magOf(c, GUNS[id]);
    if (replaced && slot === 'secondary' && replaced.id === startPistol(c.team, c.loadout)) replaced = null;
  } else if (isNade(id)) a.nades[id]++;
  else if (id === 'kit') c.kit = true;
  else {
    c.armor = 100;
    if (id === 'helmet') c.helmet = true;
  }
  return { ok: true, replaced };
}
