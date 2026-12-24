/** Skrzynki, części i kolekcja wyglądu: nagrody za granie. Czysta logika bez DOM, a losowość podaje wołający. */
import type { Rng } from '../engine/math';
import { GLOVES, KNIFE_IDS, KNIVES, SKINS, gloveKey, knifeKey, skinKey, starterLoadout, type KnifeId, type Loadout, type Rarity } from '../weapons/Skins';
import type { GunId } from '../weapons/WeaponDefs';

/** Rzecz do odblokowania. `id` to stały klucz do zapisu, a numery w tablicach mogą się zmieniać. */
export type LootItem = { id: string; name: string; rarity: Rarity } & ({ kind: 'skin' | 'gloves'; n: number } | { kind: 'knife'; n: KnifeId });

/** Cała pula. Wygląd fabryczny, standardowy nóż i standardowe rękawice ma każdy, więc ich tu nie ma. */
export const ITEMS: readonly LootItem[] = [
  ...SKINS.map((s, n): LootItem => ({ id: skinKey(n), name: s.name, rarity: s.rarity, kind: 'skin', n })).slice(1),
  ...KNIFE_IDS.filter((n) => n !== 'standard').map((n): LootItem => ({ id: knifeKey(n), name: KNIVES[n].name, rarity: KNIVES[n].rarity, kind: 'knife', n })),
  ...GLOVES.map((g, n): LootItem => ({ id: gloveKey(n), name: g.name, rarity: g.rarity, kind: 'gloves', n })).slice(1),
];
const BY_ID = new Map(ITEMS.map((i) => [i.id, i]));
export const itemOf = (id: string): LootItem | undefined => BY_ID.get(id);

/** Od tej rzadkości („Cenne”) zaczynają się lepsze trafienia. */
export const GOOD: Rarity = 4;
/** Najdalej co która skrzynka daje rzadkość co najmniej `GOOD`. */
export const PITY = 10;
/** Co który poziom daje lepszą skrzynkę. */
export const BETTER_EVERY = 5;
/** Najwięcej skrzynek za to, co gracz zdobył przed ich pojawieniem się. */
export const RETRO_MAX = 20;

/** Wszystko według rzadkości 0–6: szansa w procentach, części za duplikat i cena w częściach. */
const ODDS = [34, 26, 17, 11, 7, 3, 2];
export const PARTS: readonly number[] = [10, 15, 25, 40, 80, 150, 300];
export const PRICES: readonly number[] = [40, 60, 100, 160, 300, 500, 800];

/** Szanse w procentach; `sure` = skrzynka z gwarancją (lepsza albo dziesiąta z rzędu bez szczęścia). */
export function chances(sure: boolean): number[] {
  const p = ODDS.map((v, r) => (sure && r < GOOD ? 0 : v));
  const sum = p.reduce((a, b) => a + b);
  return p.map((v) => (v / sum) * 100);
}

/** Losowa rzecz z puli: najpierw rzadkość, potem po równo w jej obrębie. */
export function rollItem(rng: Rng, sure: boolean): LootItem {
  const p = chances(sure);
  let at = rng.next() * 100, r = 0;
  while (r < p.length - 1 && (at -= p[r]) >= 0) r++;
  return rng.pick(ITEMS.filter((i) => i.rarity === r));
}

export interface Loot {
  /** Klucze odblokowanych rzeczy. */
  owned: string[];
  /** Nieotwarte skrzynki. */
  plain: number;
  better: number;
  parts: number;
  /** Ile ostatnich skrzynek z rzędu nie dało rzadkości co najmniej `GOOD`. */
  dry: number;
  /** Poziom i liczba osiągnięć, za które skrzynki już wydano. */
  level: number;
  feats: number;
}

const wornKeys = (l: Loadout): string[] => [knifeKey(l.knife), skinKey(l.knifeSkin), gloveKey(l.gloves), ...Object.values(l.guns).map(skinKey)].filter((id) => BY_ID.has(id));

/** Kolekcja na start. Zostaje wszystko, co gracz nosi albo ma w zestawach, a za dotychczasowy dorobek dostaje skrzynki wstecz. */
export function startLoot(worn: readonly (Loadout | null)[], level: number, feats: number): Loot {
  const better = Math.min(RETRO_MAX, Math.floor(level / BETTER_EVERY));
  return {
    owned: [...new Set([starterLoadout(), ...worn].flatMap((l) => (l ? wornKeys(l) : [])))],
    plain: Math.min(RETRO_MAX, level - 1 + feats) - better, better, parts: 0, dry: 0, level, feats,
  };
}

/** Sprawdza zapis; null = kolekcji jeszcze nie ma albo nie da się jej odczytać. */
export function cleanLoot(raw: unknown): Loot | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (!Array.isArray(r.owned)) return null;
  const n = (v: unknown): number => (Number.isSafeInteger(v) && (v as number) > 0 ? (v as number) : 0);
  return {
    owned: [...new Set(r.owned as string[])].filter((id) => BY_ID.has(id)),
    plain: n(r.plain), better: n(r.better), parts: n(r.parts), dry: n(r.dry), level: Math.max(1, n(r.level)), feats: n(r.feats),
  };
}

/** Czy wolno założyć rzecz o tym kluczu; tego, czego nie ma w puli, nie trzeba odblokowywać. */
export const owns = (loot: Loot, id: string): boolean => !BY_ID.has(id) || loot.owned.includes(id);

/** Wyposażenie bez rzeczy zablokowanych: w ich miejsce wchodzą fabryczne. */
export function onlyOwned(l: Loadout, has: (id: string) => boolean): Loadout {
  return {
    ...l,
    knife: has(knifeKey(l.knife)) ? l.knife : 'standard',
    knifeSkin: has(skinKey(l.knifeSkin)) ? l.knifeSkin : 0,
    gloves: has(gloveKey(l.gloves)) ? l.gloves : 0,
    guns: Object.fromEntries((Object.entries(l.guns) as [GunId, number][]).filter(([, k]) => has(skinKey(k)))),
  };
}

export interface Drop {
  item: LootItem;
  /** Nowa rzecz; duplikat zamienia się w `parts`. */
  fresh: boolean;
  parts: number;
}

export type CrateKind = 'plain' | 'better';
/** Czy następna skrzynka tego rodzaju na pewno da rzadkość co najmniej `GOOD`. */
export const isSure = (loot: Loot, kind: CrateKind): boolean => kind === 'better' || loot.dry >= PITY - 1;

/** Otwiera skrzynkę i od razu dopisuje wynik do kolekcji; null = nie ma czego otworzyć. */
export function openCrate(loot: Loot, kind: CrateKind, rng: Rng): Drop | null {
  if (loot[kind] < 1) return null;
  const item = rollItem(rng, isSure(loot, kind));
  loot[kind]--;
  loot.dry = item.rarity >= GOOD ? 0 : loot.dry + 1;
  const fresh = !loot.owned.includes(item.id);
  const parts = fresh ? 0 : PARTS[item.rarity];
  if (fresh) loot.owned.push(item.id);
  loot.parts += parts;
  return { item, fresh, parts };
}

/** Odblokowuje wybraną rzecz za części. */
export function unlock(loot: Loot, id: string): boolean {
  const item = BY_ID.get(id);
  if (!item || loot.owned.includes(id) || loot.parts < PRICES[item.rarity]) return false;
  loot.parts -= PRICES[item.rarity];
  loot.owned.push(id);
  return true;
}

export interface Reward {
  why: 'win' | 'level' | 'feat' | 'challenge' | 'rank' | 'rival';
  better: boolean;
}

/** Wydaje skrzynki po skończonym meczu: za wygrane (w Przetrwaniu za każdego pokonanego szefa) oraz za poziomy i osiągnięcia, których jeszcze nie nagrodzono. */
export function reward(loot: Loot, level: number, feats: number, wins: number): Reward[] {
  const out = Array.from({ length: wins }, (): Reward => ({ why: 'win', better: false }));
  while (loot.level < level) out.push({ why: 'level', better: ++loot.level % BETTER_EVERY === 0 });
  while (loot.feats < feats) {
    loot.feats++;
    out.push({ why: 'feat', better: false });
  }
  for (const r of out) loot[r.better ? 'better' : 'plain']++;
  return out;
}
