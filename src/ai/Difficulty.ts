/** Poziomy trudności: czas reakcji, prędkość celowania, błąd, kontrola odrzutu. */
export type Difficulty = 'easy' | 'normal' | 'hard' | 'expert';

export interface DifficultyDef {
  label: string;
  desc: string;
  reaction: number;
  /** Tempo naprowadzania (1/s) i maksymalna prędkość obrotu (rad/s). */
  turnRate: number;
  turnMax: number;
  /** Początkowy błąd celowania (stopnie) i czas jego wygaszania (s). */
  aimError: number;
  settle: number;
  jitter: number;
  headshot: number;
  recoilControl: number;
  /** Opóźnienie śledzenia ruchomego celu (s). */
  trackLag: number;
  strafe: number;
  hearing: number;
  nadeChance: number;
}

export const DIFFICULTIES: Record<Difficulty, DifficultyDef> = {
  easy: {
    label: 'Rekrut', desc: 'Wolna reakcja, dużo pudeł', reaction: 0.62, turnRate: 5, turnMax: 4, aimError: 4.2, settle: 0.85, jitter: 0.75,
    headshot: 0.06, recoilControl: 0.15, trackLag: 0.16, strafe: 0.15, hearing: 11, nadeChance: 0.25,
  },
  normal: {
    label: 'Weteran', desc: 'Uczciwa wymiana ognia', reaction: 0.42, turnRate: 7.5, turnMax: 6, aimError: 2.8, settle: 0.6, jitter: 0.48,
    headshot: 0.2, recoilControl: 0.42, trackLag: 0.11, strafe: 0.45, hearing: 16, nadeChance: 0.5,
  },
  hard: {
    label: 'Elita', desc: 'Szybkie flicki, granaty, rotacje', reaction: 0.29, turnRate: 10.5, turnMax: 9, aimError: 1.8, settle: 0.42, jitter: 0.3,
    headshot: 0.4, recoilControl: 0.68, trackLag: 0.07, strafe: 0.75, hearing: 21, nadeChance: 0.8,
  },
  expert: {
    label: 'Global', desc: 'Bez litości', reaction: 0.21, turnRate: 14, turnMax: 13, aimError: 1.1, settle: 0.3, jitter: 0.18,
    headshot: 0.6, recoilControl: 0.86, trackLag: 0.045, strafe: 0.9, hearing: 25, nadeChance: 1,
  },
};
