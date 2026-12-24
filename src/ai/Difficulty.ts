/** Poziomy trudności: czas reakcji, sprawność ręki, kontrola odrzutu i rozwaga. */
export type Difficulty = 'easy' | 'normal' | 'hard' | 'expert';

export interface DifficultyDef {
  label: string;
  desc: string;
  /** Typowy czas reakcji na wroga, którego bot się nie spodziewał (s). */
  reaction: number;
  /** Spokojne rozglądanie się: tempo (1/s) i największa prędkość obrotu (rad/s). */
  turnRate: number;
  turnMax: number;
  /** Rzut celownikiem na cel trwa `moveBase + moveLog · log2(1 + kąt / rozmiar celu)` sekund (prawo Fittsa). */
  moveBase: number;
  moveLog: number;
  /** Błąd rzutu celownikiem jako część przebytego kąta. */
  flickError: number;
  /** Najmniejszy błąd ręki (stopnie), nawet przy drobnej poprawce. */
  steady: number;
  /** Przerwa między poprawkami (s): tyle trwa zauważenie, że celownik nie siedzi. */
  gap: number;
  /** Śledzenie ruchomego celu: opóźnienie (s) i część prędkości, którą ręka odtwarza. */
  trackLag: number;
  trackGain: number;
  /** Strzela, gdy celownik jest o tyle rozmiarów celu od środka. */
  sloppy: number;
  headshot: number;
  recoilControl: number;
  /** Jak często zatrzymuje się przed strzałem i pilnuje długości serii. */
  discipline: number;
  /** Skłonność do uników między seriami i chowania się za osłonę. */
  strafe: number;
  /** Szansa, że zauważy lecący flash i się odwróci. */
  dodge: number;
  hearing: number;
  nadeChance: number;
  /** Jak dobrze pamięta miejsca, z których gracz zabijał w poprzednich rundach i meczach. */
  memory: number;
}

export const DIFFICULTIES: Record<Difficulty, DifficultyDef> = {
  easy: {
    label: 'Rekrut', desc: 'Wolna reakcja, dużo pudeł',
    reaction: 0.62, turnRate: 9, turnMax: 4, moveBase: 0.2, moveLog: 0.075, flickError: 0.26, steady: 1.5, gap: 0.22, trackLag: 0.26, trackGain: 0.72,
    sloppy: 1.9, headshot: 0.06, recoilControl: 0.3, discipline: 0.35, strafe: 0.15, dodge: 0.1, hearing: 11, nadeChance: 0.35, memory: 0.25,
  },
  normal: {
    label: 'Weteran', desc: 'Uczciwa wymiana ognia',
    reaction: 0.42, turnRate: 13, turnMax: 6, moveBase: 0.14, moveLog: 0.056, flickError: 0.17, steady: 0.8, gap: 0.15, trackLag: 0.17, trackGain: 0.86,
    sloppy: 1.45, headshot: 0.2, recoilControl: 0.48, discipline: 0.7, strafe: 0.45, dodge: 0.35, hearing: 16, nadeChance: 0.6, memory: 0.5,
  },
  hard: {
    label: 'Elita', desc: 'Szybkie flicki, granaty, rotacje',
    reaction: 0.29, turnRate: 18, turnMax: 9, moveBase: 0.11, moveLog: 0.045, flickError: 0.1, steady: 0.45, gap: 0.1, trackLag: 0.1, trackGain: 0.94,
    sloppy: 1.2, headshot: 0.4, recoilControl: 0.7, discipline: 0.9, strafe: 0.75, dodge: 0.65, hearing: 21, nadeChance: 0.8, memory: 0.8,
  },
  expert: {
    label: 'Global', desc: 'Bez litości',
    reaction: 0.21, turnRate: 24, turnMax: 13, moveBase: 0.085, moveLog: 0.036, flickError: 0.06, steady: 0.26, gap: 0.07, trackLag: 0.06, trackGain: 1,
    sloppy: 1.05, headshot: 0.6, recoilControl: 0.87, discipline: 1, strafe: 0.9, dodge: 0.85, hearing: 25, nadeChance: 1, memory: 1,
  },
};

const LADDER = Object.values(DIFFICULTIES);
/** Poziom pośredni: 0 = Rekrut … 3 = Global. */
export function mixDifficulty(level: number): DifficultyDef {
  const i = Math.min(LADDER.length - 2, Math.max(0, Math.floor(level)));
  const [a, b] = [LADDER[i], LADDER[i + 1]];
  const t = Math.min(1, Math.max(0, level - i));
  const out: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(b)) if (typeof v === 'number') out[k] = (a[k as keyof DifficultyDef] as number) * (1 - t) + v * t;
  return out as unknown as DifficultyDef;
}
