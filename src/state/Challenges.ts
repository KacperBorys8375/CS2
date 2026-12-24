/** Wyzwania dzienne i tygodniowe. Czysta logika: zestaw wynika z daty, a postęp z kroków zgłaszanych przez profil. */
import type { Difficulty } from '../ai/Difficulty';
import { GUNS, isGun, type WeaponId } from '../weapons/WeaponDefs';
import type { MedalId } from './Medals';
import type { ModeId } from './Modes';

/** To, co gracz właśnie zrobił. */
export type Step =
  | { on: 'kill'; weapon: WeaponId | 'bomb' | 'fall'; head: boolean; wall: boolean }
  | { on: 'medal'; id: MedalId }
  | { on: 'damage'; n: number }
  | { on: 'assist' | 'round' | 'mvp' | 'bomb' | 'wave' }
  | { on: 'match'; mode: ModeId; won: boolean; difficulty: Difficulty };

export interface Challenge {
  text: string;
  /** Ile razy trzeba to zrobić. */
  n: number;
  /** Ile daje krok. */
  of: (s: Step) => number;
}

type Kill = Extract<Step, { on: 'kill' }>;
type Played = Extract<Step, { on: 'match' }>;
const kill = (n: number, text: string, ok: (k: Kill) => boolean = () => true): Challenge => ({ n, text, of: (s) => Number(s.on === 'kill' && ok(s)) });
const kind = (k: Kill): string => (isGun(k.weapon as WeaponId) ? GUNS[k.weapon as keyof typeof GUNS].kind : k.weapon);
const medal = (n: number, text: string, ...ids: MedalId[]): Challenge => ({ n, text, of: (s) => Number(s.on === 'medal' && ids.includes(s.id)) });
const damage = (n: number): Challenge => ({ n, text: `Zadaj ${n.toLocaleString('pl-PL')} obrażeń`, of: (s) => (s.on === 'damage' ? s.n : 0) });
const count = (on: Step['on'], n: number, text: string): Challenge => ({ n, text, of: (s) => Number(s.on === on) });
const played = (n: number, text: string, ok: (m: Played) => boolean): Challenge => ({ n, text, of: (s) => Number(s.on === 'match' && ok(s)) });
const nade = (k: Kill): boolean => k.weapon === 'he' || k.weapon === 'molotov';

/**
 * Z każdej grupy przypada jedno wyzwanie dziennie: broń, umiejętność i cel. Długości grup nie mają wspólnych dzielników,
 * więc ten sam zestaw wraca dopiero po 504 dniach. Postęp zapisuje się pod numerem miejsca, a nie wyzwania.
 */
const DAILY: readonly (readonly Challenge[])[] = [
  [
    kill(5, '5 headshotów z Desert Eagle', (k) => k.weapon === 'deagle' && k.head),
    kill(15, '15 zabójstw z karabinu', (k) => kind(k) === 'rifle'),
    kill(8, '8 zabójstw ze snajperki', (k) => kind(k) === 'sniper'),
    kill(12, '12 zabójstw z pistoletu maszynowego', (k) => kind(k) === 'smg'),
    kill(2, '2 zabójstwa nożem', (k) => k.weapon === 'knife'),
    kill(10, '10 zabójstw z pistoletu', (k) => kind(k) === 'pistol'),
    kill(6, '6 zabójstw ze strzelby', (k) => kind(k) === 'shotgun'),
    kill(3, '3 zabójstwa granatem lub ogniem', nade),
  ],
  [
    kill(10, '10 headshotów', (k) => k.head),
    medal(3, '3 podwójne zabójstwa lub lepsze', 'double'),
    count('assist', 5, '5 asyst'),
    damage(2000),
    count('mvp', 2, '2 razy najlepszy zawodnik rundy'),
    kill(1, 'Zabij rywala przez ścianę', (k) => k.wall),
    medal(1, 'Potrójne zabójstwo', 'triple'),
    kill(20, '20 zabójstw dowolną bronią'),
    kill(3, '3 headshoty z pistoletu', (k) => kind(k) === 'pistol' && k.head),
  ],
  [
    count('round', 8, 'Wygraj 8 rund'),
    played(1, 'Dograj mecz w Odbijaniu', (m) => m.mode === 'retake'),
    count('bomb', 3, 'Podłóż lub rozbrój bombę 3 razy'),
    count('wave', 5, 'Odeprzyj 5 fal w Przetrwaniu'),
    played(1, 'Wygraj mecz w dowolnym trybie', (m) => m.won),
    played(1, 'Dograj Deathmatch lub Wyścig zbrojeń', (m) => m.mode === 'deathmatch' || m.mode === 'armsrace'),
    played(1, 'Dograj mecz z Atutami', (m) => m.mode === 'perks'),
  ],
];
const WEEKLY: readonly (readonly Challenge[])[] = [
  [
    kill(40, '40 headshotów', (k) => k.head),
    kill(60, '60 zabójstw z karabinu', (k) => kind(k) === 'rifle'),
    kill(25, '25 zabójstw ze snajperki', (k) => kind(k) === 'sniper'),
    kill(40, '40 zabójstw z pistoletu maszynowego', (k) => kind(k) === 'smg'),
    kill(8, '8 zabójstw nożem lub Zeusem', (k) => k.weapon === 'knife' || k.weapon === 'zeus'),
  ],
  [
    medal(8, '8 potrójnych zabójstw lub lepszych', 'triple'),
    kill(120, '120 zabójstw'),
    count('mvp', 10, '10 razy najlepszy zawodnik rundy'),
    damage(12000),
    medal(1, 'Zdobądź medal „As”', 'ace'),
    count('assist', 25, '25 asyst'),
  ],
  [
    played(5, 'Wygraj 5 meczów', (m) => m.won),
    count('round', 40, 'Wygraj 40 rund'),
    count('bomb', 15, 'Podłóż lub rozbrój bombę 15 razy'),
    count('wave', 25, 'Odeprzyj 25 fal w Przetrwaniu'),
    played(2, 'Wygraj 2 mecze z botami Elita lub Global', (m) => m.won && (m.difficulty === 'hard' || m.difficulty === 'expert')),
    played(3, 'Wygraj 3 mecze w Skrzydłowych lub Pojedynku', (m) => m.won && (m.mode === 'wingman' || m.mode === 'duel')),
    played(3, 'Wygraj 3 mecze w Odbijaniu', (m) => m.won && m.mode === 'retake'),
  ],
];

export type Span = 'daily' | 'weekly';
export const SPANS: Record<Span, { name: string; xp: number; better: boolean }> = {
  daily: { name: 'Dzisiaj', xp: 150, better: false },
  weekly: { name: 'W tym tygodniu', xp: 500, better: true },
};
export const SPAN_IDS: readonly Span[] = ['daily', 'weekly'];

const DAY = 86_400_000;
/** Numer doby w czasie gracza, liczony z daty, więc zmiana czasu niczego nie przesuwa. */
const dayOf = (t: number): number => {
  const d = new Date(t);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY;
};
/** Tydzień zaczyna się w poniedziałek; doba 0 była czwartkiem. */
const weekOf = (day: number): number => Math.floor((day + 3) / 7);
const numberOf = (span: Span, t: number): number => (span === 'daily' ? dayOf(t) : weekOf(dayOf(t)));

export function setFor(span: Span, t: number): Challenge[] {
  // Przesunięcie rozdziela podobne wyzwania z obu pul, które wypadałyby w tym samym czasie.
  const n = numberOf(span, t) + (span === 'weekly' ? 2 : 0);
  return (span === 'daily' ? DAILY : WEEKLY).map((g) => g[n % g.length]);
}

/** Ile milisekund do nowego zestawu. */
export function leftOf(span: Span, t: number): number {
  const d = new Date(t);
  const days = span === 'daily' ? 1 : 7 - ((dayOf(t) + 3) % 7);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime() - t;
}

interface Track {
  /** Numer doby albo tygodnia, którego dotyczy postęp. */
  at: number;
  have: number[];
}
export type Progress = Record<Span, Track>;
export const freshProgress = (): Progress => ({ daily: { at: 0, have: [0, 0, 0] }, weekly: { at: 0, have: [0, 0, 0] } });

/** Zapis z innego dnia, tygodnia albo uszkodzony zaczyna się od zera. Nieskończone wyzwania po prostu przepadają, bez kary. */
export function syncProgress(p: Progress, t: number): void {
  for (const span of SPAN_IDS) {
    const at = numberOf(span, t);
    const old = p[span];
    if (old?.at === at && Array.isArray(old.have) && old.have.length === 3 && old.have.every((v) => Number.isFinite(v) && v >= 0)) continue;
    p[span] = { at, have: [0, 0, 0] };
  }
}

export interface Done {
  span: Span;
  challenge: Challenge;
  /** Ostatnie z trzech: należy się skrzynka. */
  all: boolean;
}

/** Dolicza krok do wszystkich pasujących wyzwań i zwraca te, które właśnie się skończyły. */
export function advance(p: Progress, step: Step, t: number): Done[] {
  syncProgress(p, t);
  const out: Done[] = [];
  for (const span of SPAN_IDS) {
    const set = setFor(span, t);
    const { have } = p[span];
    set.forEach((challenge, i) => {
      if (have[i] >= challenge.n) return;
      have[i] = Math.min(challenge.n, have[i] + challenge.of(step));
      if (have[i] >= challenge.n) out.push({ span, challenge, all: set.every((c, k) => have[k] >= c.n) });
    });
  }
  return out;
}
