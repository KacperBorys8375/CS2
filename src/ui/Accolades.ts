/** Wyróżnienia po meczu: na podium i na kafelkach nad tabelą. */
import type { Combatant } from '../state/Combatant';
import type { Match } from '../state/Match';
import { ICON, plural } from './dom';
import { adr, hsRate, rankOf, roundsPlayed } from './Scoreboard';

export interface Accolade {
  title: string;
  icon: string;
  text: string;
}

const count = (n: number, one: string, few: string, many: string): string => `${n} ${plural(n, one, few, many)}`;

/** Najwyżej jedno wyróżnienie na zawodnika, od najważniejszego. */
export function accolades(match: Match, among: Combatant[]): Map<Combatant, Accolade> {
  const rounds = roundsPlayed(match);
  // Bez rund średnia na rundę nic nie mówi, więc podajemy sumę obrażeń.
  const dealt = (c: Combatant): string => (match.rules.respawn ? `${Math.round(c.stats.damage)} obrażeń` : `ADR ${adr(c, rounds)}`);
  const out = new Map<Combatant, Accolade>();
  const list = rankOf(among);
  const give = (title: string, icon: string, score: (c: Combatant) => number, text: (c: Combatant) => string, min = 1): void => {
    const best = list.filter((c) => !out.has(c)).reduce<Combatant | null>((a, c) => (score(c) >= min && (!a || score(c) > score(a)) ? c : a), null);
    if (best) out.set(best, { title, icon, text: text(best) });
  };
  give('Gracz meczu', ICON.star, (c) => c.stats.kills * 100 + c.stats.damage / 100, (c) => `${count(c.stats.kills, 'zabójstwo', 'zabójstwa', 'zabójstw')}, ${dealt(c)}`);
  give('Najwięcej obrażeń', ICON.blast, (c) => c.stats.damage, dealt);
  give('Najcelniejszy', ICON.head, (c) => (c.stats.kills >= 5 ? c.stats.headshots / c.stats.kills : 0), (c) => `${hsRate(c)} headshotów`, 0.01);
  give('Wsparcie', ICON.person, (c) => c.stats.assists, (c) => count(c.stats.assists, 'asysta', 'asysty', 'asyst'));
  give('Saper', ICON.bomb, (c) => c.stats.plants + c.stats.defuses, (c) => [c.stats.plants && `podłożone: ${c.stats.plants}`, c.stats.defuses && `rozbrojone: ${c.stats.defuses}`].filter(Boolean).join(', '));
  give('Bohater rund', ICON.star, (c) => c.stats.mvps, (c) => `${c.stats.mvps}× najlepszy w rundzie`);
  give('Twardziel', ICON.armor, (c) => 1000 - c.stats.deaths, (c) => (c.stats.deaths ? `tylko ${count(c.stats.deaths, 'śmierć', 'śmierci', 'śmierci')}` : 'ani razu nie zginął'));
  return out;
}
