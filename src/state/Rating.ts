/**
 * Ranga: punkty za mecz z botami dobranymi do gracza. Liczba mówi wprost, z kim się gra: 0 to Rekrut, 10 000 Weteran,
 * 20 000 Elita, a 30 000 Global. Czysta logika; rysuje ją `ui/RankCard`.
 */
import type { Difficulty } from '../ai/Difficulty';
import type { ModeDef } from './Modes';

/** Tyle punktów dzieli dwa sąsiednie poziomy botów. */
export const LEVEL = 10_000;
/** Pierwsze mecze szukają poziomu gracza dużymi krokami; rangę widać dopiero po nich. */
export const PLACEMENT = 3;
const STEP = 700;
const STEP_PLACEMENT = 3200;

/** Fale nie mają wygranych, a strzelnica przeciwników, więc rangi nie zmieniają. */
export const ratedMode = (mode: Pick<ModeDef, 'id' | 'waves'>): boolean => !mode.waves && mode.id !== 'training';

export interface Rating {
  points: number;
  /** Rozegrane mecze rankingowe. */
  games: number;
  best: number;
  /** Najwyższa dywizja, za którą gracz dostał już skrzynkę. */
  top: number;
}
export const freshRating = (): Rating => ({ points: LEVEL, games: 0, best: 0, top: 0 });
export const isRated = (r: Rating): boolean => r.games >= PLACEMENT;

export const BANDS: readonly { from: number; name: string; color: string }[] = [
  { from: 0, name: 'Brąz', color: '#c08a5e' },
  { from: 5_000, name: 'Srebro', color: '#b9c6d2' },
  { from: 10_000, name: 'Złoto', color: '#eabe54' },
  { from: 15_000, name: 'Platyna', color: '#5fd0c0' },
  { from: 20_000, name: 'Diament', color: '#6aa8ff' },
  { from: 25_000, name: 'Mistrz', color: '#c98bff' },
  { from: 30_000, name: 'Legenda', color: '#ff6a55' },
];
export const bandOf = (points: number): number => BANDS.reduce((best, b, i) => (points >= b.from ? i : best), 0);

const ORDER: readonly Difficulty[] = ['easy', 'normal', 'hard', 'expert'];
/** Sprawność botów 0–3 dla tej rangi. */
export const skillOf = (points: number): number => Math.min(ORDER.length - 1, Math.max(0, points / LEVEL));
/** Poziom, który bot na pewno już przekroczył; od niego zależą nagrody i skład fal. */
export const difficultyOf = (skill: number): Difficulty => ORDER[Math.min(ORDER.length - 1, Math.floor(skill))];
/** Pierwszy mecz rankingowy zaczyna się tam, gdzie gracz grał dotąd. */
export const startPoints = (difficulty: Difficulty): number => ORDER.indexOf(difficulty) * LEVEL;

export interface Result {
  /** null = remis. */
  won: boolean | null;
  mine: number;
  theirs: number;
  /** Obrażenia gracza i średnia pozostałych. */
  damage: number;
  others: number;
}

const share = (a: number, b: number): number => (a + b > 0 ? a / (a + b) : 0.5);
/** Ocena meczu 0–1. Wynik waży połowę, więc wygrana zawsze dodaje, a przegrana zawsze odejmuje. */
export const scoreOf = (r: Result): number =>
  0.5 * (r.won === null ? 0.5 : Number(r.won)) + 0.15 * share(r.mine, r.theirs) + 0.35 * share(r.damage, r.others);

/** Dolicza mecz i zwraca zmianę punktów. */
export function rate(r: Rating, result: Result): number {
  const step = isRated(r) ? STEP : STEP_PLACEMENT;
  const before = r.points;
  r.points = Math.max(0, Math.round(before + step * 2 * (scoreOf(result) - 0.5)));
  r.games++;
  if (isRated(r)) r.best = Math.max(r.best, r.points);
  return r.points - before;
}

/** Ile nowych dywizji gracz właśnie osiągnął po raz pierwszy. Dywizja po meczach wstępnych jest punktem wyjścia, nie awansem. */
export function newBands(r: Rating): number {
  if (!isRated(r)) return 0;
  const band = bandOf(r.points);
  const n = r.games === PLACEMENT ? 0 : Math.max(0, band - r.top);
  r.top = Math.max(r.top, band);
  return n;
}

export function cleanRating(raw: unknown): Rating {
  const v = (raw ?? {}) as Partial<Record<keyof Rating, unknown>>;
  const n = (x: unknown, d: number): number => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.round(x) : d);
  return { points: n(v.points, LEVEL), games: n(v.games, 0), best: n(v.best, 0), top: Math.min(BANDS.length - 1, n(v.top, 0)) };
}
