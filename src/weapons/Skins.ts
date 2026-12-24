/** Noże, malowania i rękawice: sam wygląd, bez wpływu na rozgrywkę. Tekstury malowań liczy shader z `models/Materials.ts`. */
import { Rng } from '../engine/math';
import type { Team } from '../map/MapData';
import { ALL_WEAPONS, GUNS, type GunId, type WeaponId } from './WeaponDefs';

export type KnifeId =
  | 'standard' | 'karambit' | 'butterfly' | 'm9' | 'bayonet' | 'flip' | 'gut' | 'huntsman' | 'falchion' | 'bowie' | 'talon' | 'stiletto' | 'kukri'
  | 'tanto' | 'kris' | 'kindjal' | 'navaja' | 'cleaver';

export const KNIVES: Record<KnifeId, { id: KnifeId; name: string; rarity: Rarity }> = {
  standard: { id: 'standard', name: 'Nóż bojowy', rarity: 0 },
  karambit: { id: 'karambit', name: 'Karambit', rarity: 6 },
  butterfly: { id: 'butterfly', name: 'Nóż motylkowy', rarity: 6 },
  m9: { id: 'm9', name: 'Bagnet M9', rarity: 5 },
  bayonet: { id: 'bayonet', name: 'Bagnet', rarity: 3 },
  flip: { id: 'flip', name: 'Nóż składany', rarity: 3 },
  gut: { id: 'gut', name: 'Nóż z hakiem', rarity: 3 },
  huntsman: { id: 'huntsman', name: 'Nóż myśliwski', rarity: 4 },
  falchion: { id: 'falchion', name: 'Falchion', rarity: 4 },
  bowie: { id: 'bowie', name: 'Nóż Bowie', rarity: 4 },
  talon: { id: 'talon', name: 'Szpon', rarity: 5 },
  stiletto: { id: 'stiletto', name: 'Stylet', rarity: 4 },
  kukri: { id: 'kukri', name: 'Kukri', rarity: 4 },
  tanto: { id: 'tanto', name: 'Tanto', rarity: 4 },
  kris: { id: 'kris', name: 'Kris', rarity: 5 },
  kindjal: { id: 'kindjal', name: 'Kindżał', rarity: 5 },
  navaja: { id: 'navaja', name: 'Navaja', rarity: 3 },
  cleaver: { id: 'cleaver', name: 'Tasak', rarity: 3 },
};
export const KNIFE_IDS = Object.keys(KNIVES) as KnifeId[];

/** Klucz modelu: broń albo konkretny nóż (zwykły nóż bojowy to po prostu `knife`). */
export type ModelId = WeaponId | Exclude<KnifeId, 'standard'>;
export const knifeModel = (id: KnifeId): ModelId => (id === 'standard' ? 'knife' : id);
export const ALL_MODELS: readonly ModelId[] = [...ALL_WEAPONS, ...KNIFE_IDS.filter((k) => k !== 'standard').map(knifeModel)];
export const isKnifeModel = (id: ModelId): boolean => id === 'knife' || id in KNIVES;

/** Rzadkość 0–6, od najczęstszej. Kolory jak poziomy w CS. */
export const RARITIES: readonly { name: string; color: string }[] = [
  { name: 'Pospolite', color: '#b0c3d9' },
  { name: 'Niezłe', color: '#5e98d9' },
  { name: 'Solidne', color: '#4b69ff' },
  { name: 'Rzadkie', color: '#8847ff' },
  { name: 'Cenne', color: '#d32ce6' },
  { name: 'Wybitne', color: '#eb4b4b' },
  { name: 'Legendarne', color: '#e4ae39' },
];
export type Rarity = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface SkinDef {
  /** Stały identyfikator do zapisu ustawień; pod tym samym kluczem `models/Paints.ts` trzyma wzór. */
  id: string;
  name: string;
  /** Na czym można użyć malowania. */
  on: 'all' | 'guns' | 'knives';
  rarity: Rarity;
}

const skin = (id: string, name: string, rarity: Rarity, on: SkinDef['on'] = 'all'): SkinDef => ({ id, name, on, rarity });
/** Kolejność jest częścią protokołu sieciowego: numer w tablicy to numer malowania. Zero = fabryczne. Nowe dopisuj na końcu. */
export const SKINS: readonly SkinDef[] = [
  skin('none', 'Fabryczne', 0),
  skin('steppe', 'Suchy step', 0, 'guns'),
  skin('moss', 'Mech i kora', 0),
  skin('concrete', 'Szary blok', 0, 'guns'),
  skin('static', 'Zakłócenia', 1),
  skin('oxide', 'Rdzawy nalot', 1),
  skin('runway', 'Pas startowy', 1, 'guns'),
  skin('stonewash', 'Czarny otoczak', 1, 'knives'),
  skin('foam', 'Morska piana', 2),
  skin('comb', 'Plaster miodu', 2, 'guns'),
  skin('twill', 'Splot węglowy', 2),
  skin('contour', 'Poziomice', 2, 'guns'),
  skin('straw', 'Barwa odpuszczania', 2, 'knives'),
  skin('prowl', 'Kocie pręgi', 3),
  skin('layers', 'Sto warstw', 3),
  skin('board', 'Płyta główna', 3, 'guns'),
  skin('comic', 'Kadr z komiksu', 3, 'guns'),
  skin('frost', 'Szron na szybie', 3),
  skin('orbweaver', 'Krzyżak', 4),
  skin('temper', 'Plamy żaru', 4),
  skin('amethyst', 'Ametyst', 4),
  skin('cherry', 'Kwitnąca wiśnia', 4),
  skin('folk', 'Łowicka wycinanka', 4),
  skin('midnight', 'Neony po północy', 4, 'guns'),
  skin('aurora', 'Zorza polarna', 4),
  skin('dragon', 'Smocza łuska', 5),
  skin('vein', 'Złota żyła', 5),
  skin('voltage', 'Wyładowanie', 5),
  skin('sundown', 'Zachód słońca', 5),
  skin('nacre', 'Macica perłowa', 6),
  skin('nebula', 'Mgławica', 6),
  skin('bullion', 'Szczere złoto', 6),
  skin('slate', 'Mokry łupek', 0, 'guns'),
  skin('gunblue', 'Stara oksyda', 0),
  skin('coyote', 'Kojot', 0, 'guns'),
  skin('birch', 'Brzozowy zagajnik', 0),
  skin('undergrowth', 'Leśne poszycie', 1, 'guns'),
  skin('pixelwood', 'Cyfrowy bór', 1),
  skin('pixeldust', 'Cyfrowy pył', 1, 'guns'),
  skin('sandcoal', 'Piach i węgiel', 1, 'guns'),
  skin('shards', 'Odłamki', 1),
  skin('cobalt', 'Kobaltowa anoda', 2),
  skin('ember', 'Miedziana anoda', 2),
  skin('enamel', 'Spękana emalia', 2, 'guns'),
  skin('chips', 'Kuty karbon', 2),
  skin('lastlap', 'Ostatnie okrążenie', 2, 'guns'),
  skin('verdigris', 'Zielona patyna', 2),
  skin('python', 'Skóra pytona', 3),
  skin('raindrops', 'Krople w stali', 3),
  skin('carrara', 'Biały marmur', 3),
  skin('walnut', 'Orzech i mosiądz', 3, 'guns'),
  skin('banknote', 'Fałszywy banknot', 3, 'guns'),
  skin('fangs', 'Bursztynowe kły', 4),
  skin('inkpool', 'Tusz na wodzie', 4),
  skin('chapel', 'Gotycki witraż', 4),
  skin('nickel', 'Srebrny rytownik', 4),
  skin('eclipsesoot', 'Zaćmienie sadzowe', 4),
  skin('edo', 'Sztorm w Edo', 5),
  skin('magma', 'Stygnąca lawa', 5),
  skin('eclipsecarmine', 'Zaćmienie karminowe', 5),
  skin('eclipseazure', 'Zaćmienie szafirowe', 5),
  skin('rosegold', 'Różowe złoto', 5),
  skin('eclipseemerald', 'Zaćmienie szmaragdowe', 6),
  skin('hetman', 'Dar dla hetmana', 6, 'guns'),
];

/** Czy malowanie `k` wolno nałożyć na nóż (albo na broń palną). */
export const skinFits = (k: number, knife: boolean): boolean => SKINS[k] !== undefined && SKINS[k].on !== (knife ? 'guns' : 'knives');

export interface GloveDef {
  id: string;
  name: string;
  rarity: Rarity;
}
/** Kolejność także jest częścią protokołu. Zero = rękawice drużyny. Wygląd: `models/Gloves.ts`. */
export const GLOVES: readonly GloveDef[] = [
  { id: 'none', name: 'Standardowe', rarity: 0 },
  { id: 'dune', name: 'Taktyczne piaskowe', rarity: 1 },
  { id: 'ranger', name: 'Taktyczne leśne', rarity: 1 },
  { id: 'saddle', name: 'Skórzane siodlarskie', rarity: 2 },
  { id: 'wraps', name: 'Bandaże lniane', rarity: 2 },
  { id: 'rally', name: 'Rajdowe czerwone', rarity: 3 },
  { id: 'ink', name: 'Bandaże granatowe', rarity: 3 },
  { id: 'track', name: 'Torowe karbonowe', rarity: 4 },
  { id: 'lime', name: 'Sportowe limonkowe', rarity: 4 },
  { id: 'hydra', name: 'Łuska hydry', rarity: 5 },
  { id: 'royal', name: 'Królewska purpura', rarity: 6 },
  { id: 'patrol', name: 'Taktyczne antracytowe', rarity: 1 },
  { id: 'thicket', name: 'Taktyczne pikselowe', rarity: 1 },
  { id: 'mechanic', name: 'Warsztatowe z gumą', rarity: 2 },
  { id: 'arctic', name: 'Zimowe białe', rarity: 2 },
  { id: 'corduroy', name: 'Bandaże karmazynowe', rarity: 3 },
  { id: 'paddock', name: 'Torowe w szachownicę', rarity: 3 },
  { id: 'constrictor', name: 'Skóra pytona', rarity: 4 },
  { id: 'breaker', name: 'Wysoka fala', rarity: 5 },
  { id: 'tigress', name: 'Złota tygrysica', rarity: 6 },
];

/** Klucze rzeczy w kolekcji i w ulubionych; malowanie ma sam identyfikator. */
export const skinKey = (k: number): string => SKINS[k].id;
export const gloveKey = (k: number): string => `g:${GLOVES[k].id}`;
export const knifeKey = (id: KnifeId): string => `k:${id}`;

/** Stan broni, od najlepszego: przetarcia, rysy i zmatowienie. */
export const WEARS: readonly string[] = ['Fabrycznie nowy', 'Mało używany', 'Używany', 'Mocno zużyty', 'Zniszczony'];
/** Ile jest ułożeń wzoru. */
export const SEEDS = 256;

/** Co gracz ustawia na sztuce niezależnie od malowania: stan (numer w `WEARS`), ułożenie wzoru i licznik zabójstw. */
export interface Tune {
  wear: number;
  seed: number;
  count: boolean;
}
/** W zapisie i w sieci ustawienia sztuki są jedną liczbą; zero to ustawienia domyślne. */
export const packTune = (t: Tune): number => t.wear | (t.count ? 8 : 0) | (t.seed << 4);
export const unpackTune = (n: number): Tune => ({ wear: n & 7, seed: n >> 4, count: hasCounter(n) });
/** Czy sztuka ma licznik zabójstw. */
export const hasCounter = (n: number): boolean => (n & 8) !== 0;
/** Wspólne ustawienia mają wszystkie noże, bo i malowanie mają wspólne. */
export type TuneKey = GunId | 'knife';

/** Wyposażenie zawodnika. Numery odnoszą się do `SKINS` i `GLOVES`, a `tune` do `packTune`. */
export interface Loadout {
  knife: KnifeId;
  knifeSkin: number;
  gloves: number;
  guns: Partial<Record<GunId, number>>;
  tune: Partial<Record<TuneKey, number>>;
  /** CT zaczyna rundę z P2000 zamiast USP-S. */
  p2000?: true;
  /** Wybrany agent (numer w `AGENTS`); boty go nie mają i dostają strój z numeru zawodnika. */
  agents?: Record<Team, number>;
}

/** Agenci, czyli stroje postaci. Kolejność jest ta sama co w `character/outfit.ts`. */
export const AGENTS: Record<Team, readonly { name: string; desc: string }[]> = {
  T: [{ name: 'Szafran', desc: 'Arafatka i koszula w kratę' }, { name: 'Cień', desc: 'Kominiarka i jasna kamizelka' }, { name: 'Karawana', desc: 'Brodacz z plecakiem' }],
  CT: [{ name: 'Taran', desc: 'Szturmowiec w hełmie i masce' }, { name: 'Iskra', desc: 'Agentka ze słuchawkami' }, { name: 'Sowa', desc: 'Zwiadowca z noktowizorem' }],
};
export const agentOf = (c: { id: number; team: Team; loadout: Loadout }): number => c.loadout.agents?.[c.team] ?? c.id % AGENTS[c.team].length;

/** Którym modelem i malowaniem narysować broń `id` u danego właściciela. */
export const modelOf = (id: WeaponId, l: Loadout): ModelId => (id === 'knife' ? knifeModel(l.knife) : id);

export const DEFAULT_LOADOUT: Loadout = { knife: 'standard', knifeSkin: 0, gloves: 0, guns: {}, tune: {} };

const index = (v: unknown, max: number): number => (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < max ? v : 0);
const skinIndex = (v: unknown, knife: boolean): number => {
  const k = index(v, SKINS.length);
  return skinFits(k, knife) ? k : 0;
};
const cleanTune = (v: unknown, knife: boolean): number => {
  const n = index(v, SEEDS << 4);
  // Na nożu nie ma licznika.
  return (n & 7) < WEARS.length ? (knife ? n & ~8 : n) : 0;
};
const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;

/** Zestaw na pierwsze uruchomienie: od razu widać, że broń można ozdobić. */
export function starterLoadout(): Loadout {
  const k = (id: string): number => SKINS.findIndex((s) => s.id === id);
  return { knife: 'karambit', knifeSkin: k('sundown'), gloves: 0, guns: { ak47: k('folk'), m4a4: k('midnight'), m4a1s: k('frost'), awp: k('dragon'), deagle: k('bullion'), glock: k('oxide'), usp: k('orbweaver') }, tune: {} };
}

export function cleanAgents(raw: unknown): Record<Team, number> {
  const a = record(raw);
  return { T: index(a.T, AGENTS.T.length), CT: index(a.CT, AGENTS.CT.length) };
}

/** Sprawdza wyposażenie z zapisu albo z sieci: nieznane wartości zastępuje fabrycznymi. */
export function cleanLoadout(raw: unknown): Loadout {
  const r = record(raw), g = record(r.guns), u = record(r.tune);
  const guns: Loadout['guns'] = {}, tune: Loadout['tune'] = {};
  for (const id of Object.keys(GUNS) as GunId[]) {
    const k = skinIndex(g[id], false), t = cleanTune(u[id], false);
    if (k > 0) guns[id] = k;
    if (t > 0) tune[id] = t;
  }
  const blade = cleanTune(u.knife, true);
  if (blade > 0) tune.knife = blade;
  return {
    knife: KNIFE_IDS.includes(r.knife as KnifeId) ? (r.knife as KnifeId) : 'standard',
    knifeSkin: skinIndex(r.knifeSkin, true),
    gloves: index(r.gloves, GLOVES.length),
    guns,
    tune,
    ...(r.p2000 === true && { p2000: true as const }),
    ...(typeof r.agents === 'object' && r.agents !== null && { agents: cleanAgents(r.agents) }),
  };
}

/** Szanse losowania według rzadkości. */
const ODDS = [30, 26, 18, 12, 8, 4, 2];
function rollSkin(rng: Rng, knife: boolean): number {
  let sum = 0;
  for (let i = 1; i < SKINS.length; i++) if (skinFits(i, knife)) sum += ODDS[SKINS[i].rarity];
  let at = rng.next() * sum;
  for (let i = 1; i < SKINS.length; i++)
    if (skinFits(i, knife) && (at -= ODDS[SKINS[i].rarity]) < 0) return i;
  return 0;
}

/** Losowy stan i ułożenie wzoru każdej sztuki; najczęściej broń nosi ślady lekkiego używania. */
function rollTune(rng: Rng): Loadout['tune'] {
  const tune: Loadout['tune'] = {};
  for (const id of [...Object.keys(GUNS), 'knife'] as TuneKey[]) {
    const n = packTune({ wear: Math.floor(rng.next() * rng.next() * WEARS.length * 1.3) % WEARS.length, seed: rng.int(0, SEEDS - 1), count: false });
    if (n > 0) tune[id] = n;
  }
  return tune;
}

/** Wyposażenie bota: część ma coś ładnego, reszta gra fabrycznymi. */
export function rollLoadout(rng: Rng): Loadout {
  const first = rng.next();
  const knife: KnifeId = first < 0.45 ? 'standard' : KNIFE_IDS[1 + Math.floor(rng.next() * (KNIFE_IDS.length - 1))];
  const guns: Loadout['guns'] = {};
  for (const id of Object.keys(GUNS) as GunId[]) if (rng.chance(0.4)) guns[id] = rollSkin(rng, false);
  // Własny generator: stan broni nie może zużywać losowości, z której korzysta mecz.
  const tune = rollTune(new Rng(Math.floor(first * 2 ** 31)));
  return {
    knife,
    knifeSkin: rng.chance(0.35) ? rollSkin(rng, true) : 0,
    gloves: rng.chance(0.4) ? rng.int(1, GLOVES.length - 1) : 0,
    guns,
    tune,
  };
}

/** Losowe wyposażenie z tego, co gracz ma (`has`) — przycisk „Losuj wszystko”. Stan i liczniki zostają, jak ustawił je gracz. */
export function shuffleLoadout(rng: Rng, old: Loadout = DEFAULT_LOADOUT, has: (key: string) => boolean = () => true): Loadout {
  const skins = SKINS.map((_, i) => i).filter((i) => i > 0 && has(skinKey(i)));
  const any = (knife: boolean): number => rng.pick(skins.filter((i) => skinFits(i, knife))) ?? 0;
  const guns: Loadout['guns'] = {};
  for (const id of Object.keys(GUNS) as GunId[]) guns[id] = any(false);
  return {
    knife: rng.pick(KNIFE_IDS.filter((id) => has(knifeKey(id)))) ?? 'standard',
    knifeSkin: any(true),
    gloves: rng.pick(GLOVES.map((_, i) => i).filter((i) => i > 0 && has(gloveKey(i)))) ?? 0,
    guns, tune: old.tune,
  };
}
