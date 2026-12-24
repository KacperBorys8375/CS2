/** Przetrwanie: skład kolejnych fal, uzbrojenie wrogów i trudność rosnąca z numerem fali. */
import type { Rng } from '../engine/math';
import type { Difficulty } from '../ai/Difficulty';
import { GUNS, type GunId, type NadeId } from '../weapons/WeaponDefs';
import { createArms, freshGun, type Combatant } from './Combatant';

/** Tylu wrogów żyje najwyżej naraz. */
export const WAVE_SLOTS = 7;
/** Co która fala przychodzi z szefem. */
export const BOSS_EVERY = 5;
/** Wróg z takim zdrowiem ma własny pasek na ekranie. */
export const BOSS_HP = 350;

export type FoeKind = 'grunt' | 'runner' | 'heavy' | 'sniper' | 'boss';

interface FoeDef {
  name: string;
  hp: number;
  /** Mnożnik prędkości biegu. */
  speed: number;
  armor: number;
  helmet: boolean;
}
export const FOES: Record<FoeKind, FoeDef> = {
  grunt: { name: 'Najemnik', hp: 100, speed: 1, armor: 0, helmet: false },
  runner: { name: 'Nożownik', hp: 60, speed: 1.2, armor: 0, helmet: false },
  heavy: { name: 'Osiłek', hp: 220, speed: 0.88, armor: 100, helmet: true },
  sniper: { name: 'Snajper', hp: 80, speed: 1, armor: 0, helmet: false },
  boss: { name: 'Szef', hp: 420, speed: 0.95, armor: 100, helmet: true },
};

export interface Wave {
  /** Wrogowie w całej fali i najwyżej tylu naraz na mapie. */
  count: number;
  alive: number;
  /** Sprawność botów: 0 = Rekrut, 1 = Weteran, 2 = Elita, 3 = Global; ułamki między nimi. */
  skill: number;
  boss: boolean;
}

const START: Record<Difficulty, number> = { easy: 0, normal: 0.2, hard: 0.7, expert: 1.3 };
/** Pieniądze na pierwszą falę: pistolet z pancerzem albo tani pistolet maszynowy. */
export const WAVE_MONEY = 2000;
/** Boty po stronie graczy są o tyle sprawniejsze od wybranego poziomu, bo walczą z przewagą liczebną wroga. */
export const ALLY_BONUS = 0.8;

export function waveOf(n: number, difficulty: Difficulty): Wave {
  return {
    count: Math.min(42, 4 + Math.round(n * 1.8)),
    alive: Math.min(WAVE_SLOTS, 2 + Math.ceil(n / 2)),
    skill: Math.min(3, START[difficulty] + (n - 1) * 0.1),
    boss: n % BOSS_EVERY === 0,
  };
}

/** Obrońca, który uniknie trafień przez tyle sekund, zaczyna odzyskiwać zdrowie: punkt co `HEAL_STEP`. */
export const HEAL_DELAY = 4.5;
export const HEAL_STEP = 0.07;
/** Część obrażeń, jaką zadają wrogowie: na początku wybaczają błędy, od szesnastej fali biją z pełną siłą. */
export const foeDamage = (n: number, difficulty: Difficulty): number => Math.min(1, 0.44 + n * 0.035) * (difficulty === 'easy' ? 0.75 : 1);

/** Premia za odpartą falę; reszta pieniędzy pochodzi z zabójstw. */
export const waveReward = (n: number): number => Math.min(3000, 900 + n * 150);

/** Kto wchodzi następny. `out` to wrogowie obecni na mapie: snajper jest zawsze najwyżej jeden. */
export function rollFoe(n: number, rng: Rng, out: readonly Combatant[]): FoeKind {
  const r = rng.next();
  if (n >= 2 && r < 0.2) return 'runner';
  if (n >= 4 && r < 0.2 + Math.min(0.2, 0.05 + n * 0.01)) return 'heavy';
  if (n >= 6 && r > 0.88 && !out.some((c) => c.alive && c.name === FOES.sniper.name)) return 'sniper';
  return 'grunt';
}

const PISTOLS: readonly GunId[] = ['glock', 'glock', 'p250', 'tec9', 'dualies'];
const LIGHT: readonly GunId[] = ['mac10', 'mac10', 'ump45', 'bizon', 'nova', 'tec9', 'galil'];
const RIFLES: readonly GunId[] = ['ak47', 'ak47', 'galil', 'sg553', 'mac10', 'xm1014'];

function gruntGun(n: number, rng: Rng): GunId {
  // Kolejne pule wchodzą stopniowo, żeby jedna fala nie zmieniała wszystkiego naraz.
  const tier = n + rng.range(-1.5, 1.5);
  return rng.pick(tier < 3 ? PISTOLS : tier < 7 ? LIGHT : RIFLES);
}

/** Zamienia zawodnika w wroga danego rodzaju, z bronią na miarę numeru fali. */
export function armFoe(c: Combatant, kind: FoeKind, n: number, rng: Rng, now: number): void {
  const d = FOES[kind];
  const a = (c.arms = createArms(c.team, c.loadout));
  // Pierwsze fale to rozgrzewka: wrogowie padają szybciej. Od dziewiątej są coraz twardsi.
  const tough = kind === 'boss' ? 1 : Math.min(1, 0.55 + n * 0.09) + Math.min(0.6, Math.max(0, n - 8) * 0.05);
  c.name = d.name;
  c.maxHp = c.hp = Math.round(kind === 'boss' ? Math.min(1500, d.hp + (n / BOSS_EVERY - 1) * 200) : d.hp * tough);
  c.haste = d.speed;
  c.armor = kind === 'grunt' && n >= 6 ? 100 : d.armor;
  c.helmet = d.helmet || (kind === 'grunt' && n >= 9);
  const give = (id: GunId): void => {
    a[GUNS[id].slot] = freshGun(id, c.loadout);
    a.active = id;
  };
  if (kind === 'runner') {
    a.secondary = null;
    a.active = 'knife';
  } else if (kind === 'heavy') give(rng.pick<GunId>(n < 8 ? ['nova', 'xm1014'] : ['xm1014', 'negev']));
  else if (kind === 'sniper') give(n < 9 ? 'ssg08' : 'awp');
  else if (kind === 'boss') give(n < 10 ? 'negev' : rng.pick<GunId>(['negev', 'm249']));
  else {
    give(gruntGun(n, rng));
    const nades: NadeId[] = ['flash', 'he', 'molotov', 'smoke'];
    if (rng.chance(Math.min(0.5, n * 0.05))) a.nades[rng.pick(nades)] = 1;
  }
  a.last = 'knife';
  a.drawStart = now;
  a.readyAt = now + 0.5;
}
