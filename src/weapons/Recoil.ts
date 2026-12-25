/**
 * Odrzut jak w CS2. Każda broń ma ziarno, z którego powstaje stała tablica kopnięć (kierunek i siła).
 * Strzał nie przestawia lufy od razu: nadaje jej prędkość, a lufa wychyla się i wraca jak na sprężynie.
 * Wzór serii jest więc zawsze ten sam, ale zależy też od tempa ognia i przerw między strzałami.
 */
import { DEG } from '../engine/math';
import type { HitGroup } from '../state/Events';

/** Opis odrzutu jednego trybu ognia: kąt i siła kopnięcia oraz ich wahania. */
export interface RecoilSpec {
  seed: number;
  /** Kierunek kopnięcia w stopniach od pionu (dodatni w prawo) i jego wahanie. */
  angle?: number;
  sway: number;
  power: number;
  powerVar?: number;
}

export interface Kick {
  angle: number;
  power: number;
}

export interface Punch {
  yaw: number;
  pitch: number;
}

/** Długość tablicy; dłuższa seria zaczyna ją od nowa. */
export const TABLE = 64;
/** Kule odchylają się dwa razy mocniej, niż wynika z samej tablicy. */
const SCALE = 2;
/** Jak bardzo kolejne kopnięcie w serii odchodzi od poprzedniego. */
const VARIANCE = 0.55;
/** Pierwsze strzały serii kopią słabiej. */
const SOFT_SHOTS = 4;
const SOFT_FACTOR = 0.75;
/** Powrót lufy: hamowanie prędkości oraz wykładnicze i stałe ściąganie do środka. */
const VEL_DECAY = 4.5;
const PULL_EXP = 8;
const PULL_LIN = 18 * SCALE;
/** Jaką część odrzutu pokazuje kamera; reszta to lot kul powyżej środka ekranu. */
export const VIEW_SHARE = 0.45;
/** Dodatkowe krótkie szarpnięcie samej kamery na jednostkę siły kopnięcia (stopnie) i tempo jego zaniku. */
export const VIEW_JOLT = 0.055;
export const VIEW_JOLT_DECAY = 18;

/** Klasyczny generator liczb losowych z mieszaniem: te same ziarna dają te same wzory co w CS. */
function stream(seed: number): (lo: number, hi: number) => number {
  const M = 2147483647;
  const next = (v: number): number => {
    const r = 16807 * (v % 127773) - 2836 * Math.floor(v / 127773);
    return r < 0 ? r + M : r;
  };
  let id = Math.max(1, Math.abs(seed));
  const mix: number[] = [];
  for (let j = 39; j >= 0; j--) {
    id = next(id);
    if (j < 32) mix[j] = id;
  }
  let last = mix[0];
  return (lo, hi) => {
    id = next(id);
    const j = Math.floor(last / 67108864);
    last = mix[j];
    mix[j] = id;
    return lo + Math.min(1 - 1.2e-7, last / M) * (hi - lo);
  };
}

/** Tablica kopnięć. Broń samoczynna ma płynnie zmieniający się kierunek, pozostałe losują każdy strzał osobno. */
export function kickTable(spec: RecoilSpec, auto: boolean): Kick[] {
  const rnd = stream(spec.seed);
  const out: Kick[] = [];
  let angle = 0;
  let power = 0;
  for (let i = 0; i < TABLE; i++) {
    const a = (spec.angle ?? 0) + rnd(-spec.sway, spec.sway);
    const p = spec.power + rnd(-(spec.powerVar ?? 0), spec.powerVar ?? 0);
    if (auto && i > 0) {
      angle += (a - angle) * VARIANCE;
      power += (p - power) * VARIANCE;
    } else {
      angle = a;
      power = p;
    }
    const soft = auto && i < SOFT_SHOTS ? SOFT_FACTOR + (1 - SOFT_FACTOR) * (i / SOFT_SHOTS) : 1;
    out.push({ angle, power: power * soft });
  }
  return out;
}

/** Strzał nadaje lufie prędkość w kierunku z tablicy. `scale` osłabia odrzut (atut). */
export function applyKick(vel: Punch, k: Kick, scale = 1): void {
  const v = k.power * SCALE * scale;
  vel.yaw += Math.sin(k.angle * DEG) * v;
  vel.pitch += Math.cos(k.angle * DEG) * v;
}

/** O ile stopni trafienie podrywa celownik. Kamizelka i hełm przed tym chronią, dlatego bez nich pierwszy celny strzał zwykle wygrywa pojedynek. */
export function hitPunch(group: HitGroup, armored: boolean, damage: number): number {
  if (group === 'legs') return 0;
  if (group === 'head') return armored ? Math.min(3, damage * 0.08) : Math.min(6, damage * 0.2);
  return armored ? 0 : Math.min(4, damage * 0.1);
}

/** Ruch lufy w jednym kroku symulacji. */
export function stepPunch(punch: Punch, vel: Punch, dt: number): void {
  let f = Math.exp(-PULL_EXP * dt);
  const len = Math.hypot(punch.yaw, punch.pitch) * f;
  f = len > PULL_LIN * dt ? f * (1 - (PULL_LIN * dt) / len) : 0;
  const slow = Math.exp(-VEL_DECAY * dt);
  const share = 0.5 * dt * (1 + slow);
  punch.yaw = punch.yaw * f + vel.yaw * share;
  punch.pitch = punch.pitch * f + vel.pitch * share;
  vel.yaw *= slow;
  vel.pitch *= slow;
  if (Math.abs(vel.yaw) + Math.abs(vel.pitch) < 1e-4) vel.yaw = vel.pitch = 0;
}

/** Stały układ śrucin w wiązce: ułamki rozrzutu w prawo i w górę. */
export function pelletRing(count: number, seed: number): [number, number][] {
  const rnd = stream(seed);
  return Array.from({ length: count }, () => {
    const a = rnd(0, Math.PI * 2);
    const r = rnd(0, 1);
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
}

/** Miejsca, w które polecą kolejne kule serii bez poprawiania celownika (stopnie, dodatnie w prawo i w górę). */
export function sprayPath(table: readonly Kick[], cycle: number, shots: number, tick = 1 / 64): Punch[] {
  const punch = { yaw: 0, pitch: 0 };
  const vel = { yaw: 0, pitch: 0 };
  const out: Punch[] = [];
  let next = 0;
  for (let t = 0; out.length < shots; t += tick) {
    stepPunch(punch, vel, tick);
    if (t + 1e-9 < next) continue;
    out.push({ ...punch });
    applyKick(vel, table[(out.length - 1) % TABLE]);
    next += cycle;
  }
  return out;
}
