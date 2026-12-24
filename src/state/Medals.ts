/** Medale za serie zabójstw. Czysta logika: kiedy i jaki medal się należy. Rysuje je `ui/Medal`. */
import type { ModeDef } from './Modes';

export type MedalId = 'double' | 'triple' | 'quad' | 'ace' | 'spree' | 'rampage' | 'legend';

export interface MedalDef {
  name: string;
  desc: string;
  /** Siła medalu 2–5: barwa, wielkość i dźwięk. */
  tier: 2 | 3 | 4 | 5;
  /** Doświadczenie za medal; lepszy medal tej samej serii dopłaca różnicę. */
  xp: number;
}

export const MEDALS: Record<MedalId, MedalDef> = {
  double: { name: 'Podwójne zabójstwo', desc: 'Dwóch rywali w rundzie, a w trybach z odradzaniem szybko po sobie', tier: 2, xp: 5 },
  triple: { name: 'Potrójne zabójstwo', desc: 'Trzech rywali w jednej serii', tier: 3, xp: 15 },
  quad: { name: 'Poczwórne zabójstwo', desc: 'Czterech rywali w jednej serii', tier: 4, xp: 30 },
  ace: { name: 'As', desc: 'Cała drużyna rywali albo pięciu w jednej serii', tier: 5, xp: 60 },
  spree: { name: 'Pięć bez śmierci', desc: 'Pięć zabójstw w jednym życiu, w trybach z odradzaniem i w Przetrwaniu', tier: 3, xp: 15 },
  rampage: { name: 'Dziesięć bez śmierci', desc: 'Dziesięć zabójstw w jednym życiu', tier: 4, xp: 30 },
  legend: { name: 'Dwadzieścia bez śmierci', desc: 'Dwadzieścia zabójstw w jednym życiu', tier: 5, xp: 60 },
};
export const MEDAL_IDS = Object.keys(MEDALS) as MedalId[];
export type MedalCount = Partial<Record<MedalId, number>>;

/** Najwięcej tyle sekund między zabójstwami jednej serii, gdy rywale wracają do gry. */
export const CHAIN_GAP = 5;

export interface Award {
  id: MedalId;
  /** Słabszy medal tej samej serii, który ten zastępuje. */
  from: MedalId | null;
}

const LIFE: readonly [kills: number, id: MedalId][] = [[5, 'spree'], [10, 'rampage'], [20, 'legend']];

export class Streaks {
  private chain = 0;
  private last = -Infinity;
  private life = 0;
  private best: MedalId | null = null;
  private lifeBest: MedalId | null = null;
  /** Rywale wracają (odradzanie albo fale), więc serię wyznacza czas, a nie runda. */
  private readonly timed: boolean;

  constructor(mode: Pick<ModeDef, 'respawn' | 'waves'>) {
    this.timed = mode.respawn > 0 || mode.waves === true;
  }

  /** `foes` to liczebność drużyny rywali. Zwraca medale od najsłabszego. */
  kill(now: number, foes: number): Award[] {
    if (this.timed && now - this.last > CHAIN_GAP) this.cut();
    this.last = now;
    this.chain++;
    this.life++;
    const out: Award[] = [];
    const id = this.chainMedal(foes);
    if (id && id !== this.best) {
      out.push({ id, from: this.best });
      this.best = id;
    }
    const life = this.timed ? LIFE.find(([n]) => n === this.life)?.[1] : undefined;
    if (life) {
      out.push({ id: life, from: this.lifeBest });
      this.lifeBest = life;
    }
    return out.sort((a, b) => MEDALS[a.id].tier - MEDALS[b.id].tier);
  }

  died(): void {
    this.life = 0;
    this.lifeBest = null;
  }

  newRound(): void {
    if (!this.timed) this.cut();
  }

  private cut(): void {
    this.chain = 0;
    this.best = null;
  }

  private chainMedal(foes: number): MedalId | null {
    const n = this.chain;
    if (n >= 5 || (!this.timed && n === 4 && foes === 4)) return 'ace';
    return n === 4 ? 'quad' : n === 3 ? 'triple' : n === 2 ? 'double' : null;
  }
}
