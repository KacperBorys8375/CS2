/** Rytm kroku: wspólny dla rysowanych nóg i hitboxów, żeby kula trafiała w nogę tam, gdzie ją widać. */
import { clamp, lerp, smoothstep, wrapAngle } from '../engine/math';

/** Ułożenie jednej stopy w biegu względem ciała, wzdłuż kierunku ruchu. */
export interface Step {
  along: number;
  lift: number;
  heel: number;
  toe: number;
}

export const createStep = (): Step => ({ along: 0, lift: 0, heel: 0, toe: 0 });

/** Od truchtu (0) do pełnego biegu (1). */
export const runOf = (speed: number): number => smoothstep(1.4, 5, speed);

/** Kroki na sekundę (pełny cykl obu nóg). Bokiem i tyłem kroki są krótsze i szybsze. */
export const strideRate = (speed: number, fwd: number): number => (1.3 + 0.09 * speed) * lerp(1.14, 1, clamp(fwd, 0, 1));

/** Skręt miednicy ku kierunkowi ruchu `theta`, a przy cofaniu odwrotnie do niego. */
export const hipTurn = (theta: number, back: boolean, duck: number): number =>
  clamp(back ? wrapAngle(theta - Math.PI) : theta, -1.2, 1.2) * lerp(0.82, 0.6, duck);

/** Stopa w fazie `p` kroku; `fwd` to udział ruchu zgodnego z przodem miednicy. */
export function stepAt(p: number, speed: number, fwd: number, duck: number, out: Step): Step {
  const run = runOf(speed);
  const ahead = Math.max(0, fwd);
  // W biegu stopa ląduje bliżej ciała, a wybija się daleko za nim.
  const lead = lerp(0.47, 0.39, run);
  const duty = clamp(0.6 - 0.061 * speed, 0.26, 0.58) * lerp(0.92, 1, clamp(fwd, 0, 1));
  const travel = (speed / strideRate(speed, fwd)) * duty;
  out.lift = out.toe = 0;
  if (p < duty) {
    const u = p / duty;
    out.along = travel * (lead - u);
    // Przy biegu tyłem stopa ląduje na palcach.
    out.heel = smoothstep(0.45, 1, u) * lerp(0.5, 0.85, run) - (1 - smoothstep(0, 0.16, u)) * 0.16 * ahead;
  } else {
    const u = (p - duty) / (1 - duty);
    const b = (lead - 1) * travel, e = lead * travel, m = -travel * 0.75;
    const u2 = u * u, u3 = u2 * u;
    out.along = (2 * u3 - 3 * u2 + 1) * b + (u3 - 2 * u2 + u) * m + (3 * u2 - 2 * u3) * e + (u3 - u2) * m;
    out.lift = Math.sin(Math.PI * u ** 0.8) * (0.07 + 0.2 * run) * (1 - 0.45 * duck) * lerp(0.6, 1, ahead);
    out.heel = lerp(lerp(0.5, 0.85, run), -0.16 * ahead, smoothstep(0.1, 0.95, u)) + Math.sin(Math.PI * Math.min(1, u * 1.6)) * 0.5 * run * ahead;
    out.toe = Math.max(0, out.heel) * Math.sin(Math.PI * u) * 0.7;
  }
  out.heel *= lerp(0.55, 1, ahead);
  return out;
}

/** Ułożenie stóp na postoju: x, z, obrót i uniesienie pięty; z bronią długą bokiem, z krótką na wprost, w kucki na kolanie. */
const STANCE = [
  { bladed: [-0.12, -0.235, 0.1, 0], square: [-0.145, -0.18, 0.18, 0], kneel: [-0.14, -0.4, 0.08, 0] },
  { bladed: [0.15, 0.09, -0.62, 0.05], square: [0.15, -0.02, -0.38, 0.05], kneel: [0.125, 0.15, -0.1, 1.12] },
] as const;

/** `foot`: 0 — lewa, 1 — prawa. */
export function stance(foot: number, duck: number, square: number, out: number[]): void {
  const t = STANCE[foot];
  for (let i = 0; i < 4; i++) out[i] = lerp(lerp(t.bladed[i], t.square[i], square), t.kneel[i], duck);
}
