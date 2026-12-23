/** Decyzje zakupowe botów: eco / force / full buy zależnie od kasy drużyny. */
import type { Combatant } from '../state/Combatant';
import type { Match } from '../state/Match';
import { HALF } from '../state/Match';
import type { ItemId } from '../state/Economy';
import type { Team } from '../map/MapData';

export type BuyPlan = 'pistol' | 'eco' | 'force' | 'full';

export function planTeamBuy(match: Match, team: Team): BuyPlan {
  const list = match.team(team);
  const round = match.round;
  if (round === 1 || round === HALF + 1) return 'pistol';
  const rifle = team === 'T' ? 3700 : 4100;
  const ready = list.filter((c) => c.money >= rifle || c.arms.primary).length;
  if (ready >= Math.ceil(list.length * 0.6)) return 'full';
  // Ostatnia runda połowy albo meczowa piłka rywala — nie ma po co oszczędzać.
  const enemy: Team = team === 'T' ? 'CT' : 'T';
  if (round === HALF || round === HALF * 2 || match.score[enemy] >= match.roundsToWin - 1) return 'force';
  const avg = list.reduce((s, c) => s + c.money, 0) / list.length;
  if (avg > 2300 && match.rng.chance(0.45)) return 'force';
  return 'eco';
}

export function botBuy(match: Match, c: Combatant, plan: BuyPlan, sniper: boolean): void {
  const rng = match.rng;
  const buy = (id: ItemId): boolean => match.buy(c, id);
  const rifle: ItemId = c.team === 'T' ? 'ak47' : 'm4a4';
  const smg: ItemId = c.team === 'T' ? 'mac10' : 'mp9';
  const nades = (keep: number): void => {
    const order: ItemId[] = rng.chance(0.5) ? ['smoke', 'flash', 'he', 'flash'] : ['flash', 'smoke', 'flash', 'he'];
    for (const n of order) if (c.money - 300 >= keep) buy(n);
  };

  if (plan === 'pistol') {
    if (rng.chance(0.6)) buy('kevlar');
    else if (c.team === 'CT' && rng.chance(0.5)) {
      buy('kit');
      buy('flash');
    } else if (rng.chance(0.4)) buy('deagle');
    else {
      buy('smoke');
      buy('flash');
    }
    return;
  }
  if (plan === 'eco') {
    if (c.money >= 5500 && !c.arms.primary) buy(rifle);
    else if (c.money > 2900 && rng.chance(0.5)) buy('deagle');
    if (c.arms.primary && c.money > 2500) buy('helmet');
    return;
  }
  if (plan === 'force') {
    if (!c.arms.primary) {
      if (c.money >= 3700) buy(rifle);
      else if (c.money >= 1900) buy(smg);
      else if (c.money >= 1350) buy('deagle');
    }
    buy(c.money >= 1000 ? 'helmet' : 'kevlar');
    if (c.team === 'CT' && c.money > 600) buy('kit');
    nades(0);
    return;
  }
  // full buy
  if (!c.arms.primary || (c.arms.primary.id !== rifle && c.arms.primary.id !== 'awp' && c.money > 4500)) {
    if (sniper && c.money >= 5750) buy('awp');
    else if (c.money >= 3350) buy(rifle);
    else if (c.money >= 1700) buy(smg);
  }
  buy(c.money >= 1000 || c.armor >= 100 ? 'helmet' : 'kevlar');
  if (c.team === 'CT') buy('kit');
  nades(200);
  if (c.money > 3500 && c.arms.secondary?.id !== 'deagle' && rng.chance(0.4)) buy('deagle');
}
