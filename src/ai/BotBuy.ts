/** Decyzje zakupowe botów: eco / force / full buy zależnie od kasy drużyny i upodobań zawodnika. */
import type { Combatant } from '../state/Combatant';
import type { Match } from '../state/Match';
import type { ItemId } from '../state/Economy';
import type { Team } from '../map/MapData';
import { GUNS, nadePrice, type GunId, type NadeId } from '../weapons/WeaponDefs';
import type { Rng } from '../engine/math';

export type BuyPlan = 'pistol' | 'eco' | 'force' | 'full';

/** Stałe upodobania bota — ta sama postać przez cały mecz kupuje podobnie. */
export interface BuyTaste {
  rifle: Record<Team, GunId>;
  /** Tańszy pistolet maszynowy albo strzelba na rundy bez pieniędzy. */
  light: Record<Team, GunId>;
  /** Lepszy pistolet. */
  sidearm: Record<Team, GunId>;
  /** Snajper woli czasem karabin samopowtarzalny. */
  autoSniper: boolean;
  /** Lubi paralizator. */
  zapper: boolean;
}

/** Losowanie z wagami. */
function weighted<T>(rng: Rng, list: readonly (readonly [T, number])[]): T {
  let r = rng.next() * list.reduce((s, [, k]) => s + k, 0);
  for (const [v, k] of list) if ((r -= k) < 0) return v;
  return list[0][0];
}

export function rollTaste(rng: Rng): BuyTaste {
  return {
    rifle: {
      T: weighted<GunId>(rng, [['ak47', 9], ['sg553', 1]]),
      CT: weighted<GunId>(rng, [['m4a1s', 5], ['m4a4', 4], ['aug', 1]]),
    },
    light: {
      T: weighted<GunId>(rng, [['mac10', 6], ['ump45', 2], ['mp7', 1], ['bizon', 0.7], ['mp5sd', 0.7], ['nova', 0.5], ['xm1014', 0.6], ['sawedoff', 0.4], ['negev', 0.25]]),
      CT: weighted<GunId>(rng, [['mp9', 6], ['ump45', 1.5], ['mp7', 1], ['bizon', 0.5], ['mp5sd', 0.8], ['nova', 0.4], ['xm1014', 0.6], ['mag7', 0.8], ['negev', 0.25]]),
    },
    sidearm: {
      T: weighted<GunId>(rng, [['tec9', 4], ['deagle', 4], ['p250', 2], ['cz75', 0.8], ['dualies', 0.7], ['r8', 0.4]]),
      CT: weighted<GunId>(rng, [['fiveseven', 4], ['deagle', 4], ['p250', 2], ['cz75', 0.8], ['dualies', 0.7], ['r8', 0.4]]),
    },
    autoSniper: rng.chance(0.1),
    zapper: rng.chance(0.2),
  };
}

/** Ile broń jest warta dla bota szukającego czegoś lepszego na ziemi. */
export function gunWorth(id: GunId, sniper: boolean): number {
  const d = GUNS[id];
  if (d.kind === 'sniper') return sniper ? d.price : id === 'ssg08' ? 1200 : 2600;
  if (d.kind === 'mg') return 1500;
  if (d.kind === 'shotgun') return 1000;
  return d.price;
}

export function planTeamBuy(match: Match, team: Team): BuyPlan {
  const list = match.team(team);
  const round = match.round;
  const { half } = match.mode;
  if (round === 1 || round === half + 1) return 'pistol';
  // Fale nie dają szansy na oszczędzanie.
  if (match.mode.waves) return list.every((c) => c.money >= 3550) ? 'full' : 'force';
  // Karabin z kevlarem; broń zachowana z poprzedniej rundy też się liczy.
  const rifle = team === 'T' ? 3350 : 3550;
  const ready = list.filter((c) => c.money >= rifle || (c.arms.primary !== null && gunWorth(c.arms.primary.id, true) >= 1800)).length;
  if (ready >= Math.ceil(list.length * 0.6)) return 'full';
  // Ostatnia runda połowy albo meczowa piłka rywala — nie ma po co oszczędzać.
  const enemy: Team = team === 'T' ? 'CT' : 'T';
  if (round === half || round === half * 2 || match.score[enemy] >= match.roundsToWin - 1) return 'force';
  const avg = list.reduce((s, c) => s + c.money, 0) / list.length;
  // Oszczędzanie ma sens tylko wtedy, gdy starczy na następną rundę; w małej drużynie częściej się ryzykuje.
  if (avg > 2300 && match.rng.chance(list.length <= 2 ? 0.6 : 0.45)) return 'force';
  return 'eco';
}

export function botBuy(match: Match, c: Combatant, plan: BuyPlan, sniper: boolean, taste: BuyTaste): void {
  const rng = match.rng;
  const { team } = c;
  const buy = (id: ItemId): boolean => match.buy(c, id);
  const rifle = taste.rifle[team];
  const cheapRifle: GunId = team === 'T' ? 'galil' : 'famas';
  const sidearm = taste.sidearm[team];
  const price = (id: GunId): number => GUNS[id].price;
  const armor = (): void => {
    // Lekko nadgryziony pancerz jeszcze posłuży, gdy brakuje pieniędzy na granaty.
    if (c.armor >= 70 && c.helmet && c.money < 2500) return;
    if (c.helmet) buy('kevlar');
    else if (!(c.money >= 1000 && buy('helmet'))) buy('kevlar');
  };
  const nades = (keep: number): void => {
    const order: ItemId[] = rng.pick([
      ['smoke', 'molotov', 'flash', 'flash', 'he'],
      ['flash', 'smoke', 'flash', 'molotov', 'he'],
      ['he', 'smoke', 'molotov', 'flash', 'flash'],
      ['smoke', 'flash', 'molotov', 'he', 'decoy'],
    ] as ItemId[][]);
    for (const n of order) if (c.money - nadePrice(n as NadeId, team) >= keep) buy(n);
  };
  const upgradePistol = (keep: number): void => {
    if (c.arms.secondary && price(c.arms.secondary.id) > 200) return;
    if (c.money - price(sidearm) >= keep) buy(sidearm);
    else if (c.money - 300 >= keep) buy('p250');
  };
  const zap = (keep: number): void => {
    if (taste.zapper && c.money - 200 >= keep) buy('zeus');
  };

  if (plan === 'pistol') {
    const r = rng.next();
    if (r < 0.52) buy('kevlar');
    else if (r < 0.64) {
      buy(rng.chance(0.75) ? 'p250' : 'dualies');
      buy('flash');
      buy('flash');
    } else if (r < 0.76) {
      buy(price(sidearm) <= 500 ? sidearm : team === 'T' ? 'tec9' : 'fiveseven');
      buy('smoke');
    } else if (r < 0.84) buy(sidearm === 'r8' ? 'r8' : 'deagle');
    else if (team === 'CT' && r < 0.93) {
      buy('kit');
      buy('flash');
      buy('flash');
    } else {
      buy('smoke');
      buy('flash');
      buy('flash');
      buy('decoy');
    }
    return;
  }
  if (plan === 'eco') {
    if (c.money >= 5500 && !c.arms.primary) buy(rifle);
    else if (c.money > 2400 && rng.chance(0.4)) buy(sidearm);
    else if (c.money > 1700 && rng.chance(0.4)) buy('p250');
    else if (c.money > 700 && rng.chance(0.15)) buy('zeus');
    if (c.arms.primary && c.money > 2500) armor();
    return;
  }
  const light = taste.light[team];
  if (plan === 'force') {
    if (!c.arms.primary) {
      if (c.money >= price(rifle) + 1000) buy(rifle);
      else if (sniper && c.money >= 2350) buy('ssg08');
      else if (c.money >= price(cheapRifle) + 650) buy(cheapRifle);
      else if (c.money >= price(light) + 650) buy(light);
      else if (c.money >= 1700) buy(team === 'T' ? 'mac10' : 'ump45');
      else if (c.money >= 1150) buy(sidearm);
      else if (c.money >= 950) buy('p250');
    }
    armor();
    if (team === 'CT' && c.money > 600) buy('kit');
    zap(300);
    nades(0);
    return;
  }
  // full buy
  const own = c.arms.primary?.id;
  const good = own !== undefined && gunWorth(own, sniper) >= 2700;
  if (!own || (!good && c.money > 4500)) {
    const auto: GunId = team === 'T' ? 'g3sg1' : 'scar20';
    if (sniper && taste.autoSniper && c.money >= 7500) buy(auto);
    else if (sniper && c.money >= 5400) buy('awp');
    // Bogaty zawodnik czasem kupuje coś dla zabawy.
    else if (!own && c.money >= 9000 && rng.chance(0.05)) buy(rng.chance(0.6) ? 'p90' : 'm249');
    else if (c.money >= price(rifle) + 650) buy(rifle);
    else if (rifle !== (team === 'T' ? 'ak47' : 'm4a1s') && c.money >= price(team === 'T' ? 'ak47' : 'm4a1s') + 650) buy(team === 'T' ? 'ak47' : 'm4a1s');
    else if (sniper && c.money >= 2350) buy('ssg08');
    else if (!own && c.money >= price(cheapRifle) + 650) buy(cheapRifle);
    else if (!own && c.money >= price(light) + 400) buy(light);
  }
  armor();
  if (team === 'CT') buy('kit');
  nades(200);
  zap(400);
  if (rng.chance(0.6)) upgradePistol(sniper ? 0 : 1500);
}
