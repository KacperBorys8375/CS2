/** Jak daleko niosą się dźwięki: te same zasięgi co w CS2, w jednostkach gry. Za zasięgiem jest zupełna cisza. */
import { clamp } from '../engine/math';
import { U } from '../physics/PlayerMovement';

/** Pełna głośność do `full`, zero od `reach`; `pow` to kształt spadku między nimi. */
export type Range = readonly [full: number, reach: number, pow: number];

export const RANGES = {
  /** Bieg, drabina: połowa głośności przy 400 jednostkach. */
  step: [117, 1100, 2],
  land: [37, 1100, 1.75],
  /** Skok z chodu; w biegu niesie się jak krok. */
  hop: [40, 494, 4.6],
  /** Przeładowanie, podniesienie i wyciągnięcie broni, zawleczka, rzut. */
  mech: [60, 1100, 4.6],
  hush: [30, 500, 4],
  scope: [40, 597, 3],
  /** Ostatnie naboje w magazynku. */
  low: [60, 1100, 3.2],
  shot: [260, 3300, 1.6],
  /** Huk z daleka: słychać go po drugiej stronie mapy. */
  far: [900, 5200, 1.3],
  silenced: [120, 1500, 2.4],
  zeus: [120, 2420, 2.4],
  he: [420, 5200, 1.6],
  flash: [300, 2740, 1.7],
  smoke: [120, 2090, 2.4],
  bounce: [80, 1700, 2.6],
  fire: [90, 1200, 2.2],
  beep: [150, 1300, 1.6],
  plant: [80, 1100, 2.4],
  planted: [500, 4100, 1.4],
  armed: [400, 3000, 1.4],
  defuse: [100, 2000, 2],
  bomb: [2500, 12000, 1],
  death: [90, 1400, 2.2],
  hit: [80, 1500, 2.6],
  ricochet: [100, 1400, 2.4],
  near: [40, 420, 2],
  ambient: [500, 2400, 1],
} as const satisfies Record<string, Range>;
export type RangeId = keyof typeof RANGES;

/** Głośność 0–1 w odległości `m` metrów. */
export function loudness(range: Range, m: number): number {
  const [full, reach, pow] = range;
  return clamp(1 - (m / U - full) / (reach - full), 0, 1) ** pow;
}
