/** Atuty: co drugą rundę każdy wybiera jedno z trzech ulepszeń, które zostaje do końca meczu. */
import type { Rng } from '../engine/math';
import type { GunDef } from '../weapons/WeaponDefs';
import type { Combatant } from './Combatant';

export type PerkId =
  | 'sprint' | 'reload' | 'recoil' | 'mag' | 'tough' | 'leech' | 'armor' | 'hands' | 'nades' | 'cash' | 'rush' | 'quiet' | 'mark' | 'stand' | 'steady';

export interface Perk {
  id: PerkId;
  name: string;
  desc: string;
}

/** Numer na liście to bit w `Combatant.perks` i numer karty w sieci: nowe atuty dopisuj na końcu, najwyżej 16. */
export const PERKS: readonly Perk[] = [
  { id: 'sprint', name: 'Lekkie nogi', desc: 'Biegasz o 7% szybciej' },
  { id: 'reload', name: 'Zwinne dłonie', desc: 'Przeładowanie trwa o 35% krócej' },
  { id: 'recoil', name: 'Pewny chwyt', desc: 'Odrzut mniejszy o 25%' },
  { id: 'mag', name: 'Pojemny magazynek', desc: '30% więcej naboi w magazynku' },
  { id: 'tough', name: 'Twardziel', desc: '25 punktów zdrowia więcej' },
  { id: 'leech', name: 'Drugi oddech', desc: 'Każde zabójstwo leczy 35 zdrowia' },
  { id: 'armor', name: 'Własne płyty', desc: 'Kevlar z hełmem za darmo w każdej rundzie' },
  { id: 'hands', name: 'Złote ręce', desc: 'Podkładasz i rozbrajasz o 40% szybciej' },
  { id: 'nades', name: 'Pirotechnik', desc: 'Co rundę darmowy flash i HE, a HE rani o 35% mocniej' },
  { id: 'cash', name: 'Hojny sponsor', desc: '$1000 na początku każdej rundy' },
  { id: 'rush', name: 'Adrenalina', desc: 'Po zabójstwie przez 5 s biegasz o 18% szybciej' },
  { id: 'quiet', name: 'Kocie kroki', desc: 'Wrogowie nie słyszą, jak biegasz' },
  { id: 'mark', name: 'Namiar', desc: 'Kto Cię trafi, przez 4 s jest na radarze drużyny' },
  { id: 'stand', name: 'Ostatnia szansa', desc: 'Raz na rundę przeżywasz śmiertelny strzał' },
  { id: 'steady', name: 'Strzał w biegu', desc: 'Kara za ruch przy strzelaniu mniejsza o 35%' },
];
const BIT = Object.fromEntries(PERKS.map((p, i) => [p.id, 1 << i])) as Record<PerkId, number>;

export const has = (c: Combatant, id: PerkId): boolean => (c.perks & BIT[id]) !== 0;
export const perksOf = (c: Combatant): Perk[] => PERKS.filter((p) => has(c, p.id));

/** Wybór przypada na rundy nieparzyste: pierwszą, trzecią i tak dalej. */
export const perkRound = (round: number): boolean => round % 2 === 1;

/** Trzy różne atuty, których zawodnik jeszcze nie ma. */
export function dealPerks(c: Combatant, rng: Rng): number[] {
  const left = PERKS.flatMap((p, i) => (has(c, p.id) ? [] : [i]));
  while (left.length > 3) left.splice(rng.int(0, left.length - 1), 1);
  return left;
}

export const RUSH_TIME = 5;
export const MARK_TIME = 4;
export const LEECH_HP = 35;
export const PERK_CASH = 1000;

/** Mnożnik prędkości biegu; liczony tak samo na serwerze i w przewidywaniu u gracza. */
export const hasteOf = (c: Combatant, now: number): number => (has(c, 'sprint') ? 1.07 : 1) * (has(c, 'rush') && now < c.rushUntil ? 1.18 : 1);

/** Pojemność magazynka w rękach tego zawodnika. Bęben rewolweru i paralizator mają stałą. */
export const magOf = (c: Combatant, def: GunDef): number => (def.mag > 1 && def.id !== 'r8' && has(c, 'mag') ? Math.ceil(def.mag * 1.3) : def.mag);
