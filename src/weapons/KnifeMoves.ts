/**
 * Ruch noży w pierwszej osobie: dobycie, oglądanie, cięcia i pchnięcie zapisane jako krzywe przez klucze.
 * Dłoń zostaje w kadrze, a obraca się w niej sam nóż (`sp`, `kr`) — dzięki temu wirowanie nie wyrzuca ręki poza ekran.
 */
import { Euler, Quaternion, Vector3, type Group } from 'three';
import { clamp, smoothstep } from '../engine/math';
import type { ModelId } from './Skins';
import type { WeaponModel } from './WeaponModels';
import type { HandPose } from './models/Hands';
import { PIVOTS } from './models/Knives';

/**
 * Kanały ruchu, wszystkie jako odchyłki od spoczynku. x y z: dłoń w układzie kamery [m]; yaw pit rol: kierunek ostrza (w lewo,
 * w górę) i przechył wokół niego [rad]; sp: obrót noża na palcu w płaszczyźnie ostrza; kr: obrót noża wokół jego osi; kx ky kz: nóż
 * względem dłoni [m]; a, b: ostrze składane i druga połówka motylka (0 = otwarte); op, ix, th: otwarcie palców, wskazującego
 * i kciuka; ex ey ez: łokieć [m].
 */
const CHANNELS = ['x', 'y', 'z', 'yaw', 'pit', 'rol', 'sp', 'kr', 'kx', 'ky', 'kz', 'a', 'b', 'op', 'ix', 'th', 'ex', 'ey', 'ez'] as const;
type Channel = (typeof CHANNELS)[number];
const N = CHANNELS.length;
const C = Object.fromEntries(CHANNELS.map((c, i) => [c, i])) as Record<Channel, number>;

/** Klucze [czas, wartość, czas, wartość, …] w sekundach. */
type Keys = readonly number[];
type Shape = Partial<Record<Channel, Keys>>;
interface Track {
  c: number;
  k: Keys;
  /** Nachylenia w kluczach. */
  m: number[];
}
export interface Cue {
  at: number;
  id: string;
  gain: number;
  rate: number;
}
interface Move {
  dur: number;
  tracks: Track[];
  cues: readonly Cue[];
}

/** Nachylenia bez przestrzeleń: ruch zwalnia w ekstremach, a przez klucze pośrednie przechodzi płynnie. */
function slopes(k: Keys): number[] {
  const n = k.length / 2;
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((k[i * 2 + 3] - k[i * 2 + 1]) / Math.max(1e-6, k[i * 2 + 2] - k[i * 2]));
  const m: number[] = [0];
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]));
  m.push(0);
  return m;
}
function sample({ k, m }: Track, t: number): number {
  const n = k.length / 2;
  if (t <= k[0]) return k[1];
  if (t >= k[n * 2 - 2]) return k[n * 2 - 1];
  let i = 0;
  while (t > k[i * 2 + 2]) i++;
  const h = k[i * 2 + 2] - k[i * 2];
  const u = (t - k[i * 2]) / h, u2 = u * u, u3 = u2 * u;
  return k[i * 2 + 1] * (2 * u3 - 3 * u2 + 1) + m[i] * h * (u3 - 2 * u2 + u) + k[i * 2 + 3] * (3 * u2 - 2 * u3) + m[i + 1] * h * (u3 - u2);
}
const move = (dur: number, shape: Shape, cues: readonly (readonly [at: number, id: string, gain?: number, rate?: number])[] = []): Move => ({
  dur,
  tracks: (Object.keys(shape) as Channel[]).map((c) => ({ c: C[c], k: shape[c]!, m: slopes(shape[c]!) })),
  cues: cues.map(([at, id, gain = 0.5, rate = 1]) => ({ at, id, gain, rate })),
});

const TAU = Math.PI * 2;

// --- ustawienie spoczynkowe ------------------------------------------------------------------

/** Położenie chwytu w układzie kamery i kierunek ostrza: odchylenie w lewo, w górę, przechył wokół ostrza. */
interface Rest {
  at: [number, number, number];
  aim: [yaw: number, pitch: number, roll: number];
}
const STRAIGHT: Rest = { at: [0.152, -0.146, -0.37], aim: [0.62, 0.66, -0.12] };
/** Długie ostrza leżą niżej i bardziej z boku, żeby czubek nie wchodził na celownik. */
const LONG: Rest = { at: [0.172, -0.158, -0.38], aim: [0.62, 0.62, -0.1] };
const CLAW: Rest = { at: [0.158, -0.118, -0.37], aim: [1.9, 0.02, 2.3] };
const REST: Partial<Record<ModelId, Rest>> = {
  karambit: CLAW, talon: CLAW, knife: LONG, m9: LONG, bayonet: LONG, bowie: LONG, tanto: LONG, kris: LONG, kindjal: LONG, cleaver: { at: [0.184, -0.146, -0.39], aim: [0.6, 0.56, -0.14] }, kukri: { at: [0.196, -0.168, -0.38], aim: [0.52, 0.6, -0.16] },
};

// --- ruchy --------------------------------------------------------------------------------------

const PI = Math.PI;

/** Wejście i zejście: 0 → v między a i b, z powrotem między c i d. */
const hold = (v: number, a: number, b: number, c: number, d: number): Keys => [a, 0, b, v, c, v, d, 0];

/** Palce puszczają nóż między a i b (i drugi raz między c i d), kciuk lżej. */
const GRASP = (a: number, b: number, c = -1, d = -1, thumb = 0.8): Shape => {
  const k = (v: number): Keys => (c < 0 ? hold(v, a, a + 0.08, b - 0.02, b + 0.1) : [a, 0, a + 0.08, v, b - 0.02, v, b + 0.1, 0, c, 0, c + 0.08, v, d - 0.02, v, d + 0.1, 0]);
  return { op: k(1), ix: k(1), th: k(thumb) };
};

/** Cięcie z prawej na lewo (wnętrze dłoni do góry, krawędź w lewo), powrotne na odlew i pchnięcie. */
const SLASH_A = move(0.48, {
  x: [0, 0, 0.055, 0.05, 0.12, -0.11, 0.19, -0.29, 0.26, -0.33, 0.36, -0.14, 0.48, 0], y: [0, 0, 0.055, 0.05, 0.12, 0.075, 0.19, 0.02, 0.27, -0.09, 0.37, -0.12, 0.48, 0], z: [0, 0, 0.055, 0, 0.12, -0.12, 0.19, -0.06, 0.48, 0],
  yaw: [0, 0, 0.055, -0.85, 0.12, -0.05, 0.19, 0.45, 0.27, 0.4, 0.48, 0], pit: [0, 0, 0.055, 0, 0.12, -0.15, 0.19, -0.4, 0.3, -0.5, 0.48, 0], rol: [0, 0, 0.055, -1.5, 0.19, -1.6, 0.27, -1.3, 0.48, 0],
  ex: hold(-0.05, 0.05, 0.18, 0.3, 0.48), ey: hold(-0.1, 0, 0.1, 0.3, 0.48),
});
const SLASH_B = move(0.48, {
  x: [0, 0, 0.08, -0.21, 0.145, -0.09, 0.21, 0.09, 0.28, 0.14, 0.48, 0], y: [0, 0, 0.08, 0.025, 0.145, 0.06, 0.21, 0.02, 0.28, -0.08, 0.37, -0.11, 0.48, 0], z: [0, 0, 0.08, -0.05, 0.145, -0.13, 0.21, -0.05, 0.48, 0],
  yaw: [0, 0, 0.08, 0.6, 0.145, 0.2, 0.21, -0.45, 0.28, -0.6, 0.48, 0], pit: [0, 0, 0.08, -0.42, 0.145, -0.2, 0.21, -0.05, 0.3, -0.1, 0.48, 0], rol: [0, 0, 0.08, 1.65, 0.21, 1.5, 0.29, 1.2, 0.48, 0],
  ey: hold(-0.12, 0, 0.08, 0.26, 0.48),
});
const STAB = move(0.8, {
  x: [0, 0, 0.1, 0.03, 0.19, -0.09, 0.36, -0.085, 0.8, 0], y: [0, 0, 0.1, 0.01, 0.19, 0.04, 0.36, 0.03, 0.8, 0], z: [0, 0, 0.1, 0.075, 0.19, -0.17, 0.32, -0.16, 0.8, 0],
  yaw: [0, 0, 0.1, -0.25, 0.19, -0.08, 0.36, -0.06, 0.8, 0], pit: [0, 0, 0.1, -0.2, 0.19, -0.4, 0.36, -0.36, 0.8, 0], rol: [0, 0, 0.1, -0.5, 0.19, -0.9, 0.36, -0.85, 0.8, 0],
  ey: hold(-0.12, 0, 0.16, 0.4, 0.8), ez: hold(-0.1, 0.1, 0.19, 0.4, 0.8),
});
/** Chwyt odwrotny: sierp z góry w lewo, podcięcie hakiem do góry i cios od góry pazurem. */
const CLAW_A = move(0.48, {
  x: [0, 0, 0.05, 0.05, 0.12, -0.08, 0.2, -0.25, 0.28, -0.27, 0.48, 0], y: [0, 0, 0.05, 0.11, 0.12, 0.09, 0.2, -0.01, 0.28, -0.05, 0.48, 0], z: [0, 0, 0.05, 0, 0.12, -0.12, 0.2, -0.08, 0.48, 0],
  yaw: [0, 0, 0.05, -0.75, 0.12, -0.5, 0.2, 0.1, 0.28, 0.2, 0.48, 0], pit: [0, 0, 0.05, 0.55, 0.12, 0.2, 0.2, -0.4, 0.28, -0.4, 0.48, 0], rol: [0, 0, 0.05, 0.2, 0.2, 0.2, 0.48, 0],
  ey: hold(-0.1, 0, 0.1, 0.28, 0.48),
});
const CLAW_B = move(0.48, {
  x: [0, 0, 0.08, -0.18, 0.145, -0.08, 0.22, 0.05, 0.48, 0], y: [0, 0, 0.08, -0.035, 0.145, 0.05, 0.22, 0.13, 0.31, 0.1, 0.48, 0], z: [0, 0, 0.08, -0.04, 0.145, -0.13, 0.22, -0.08, 0.48, 0],
  yaw: [0, 0, 0.08, -0.1, 0.145, -0.55, 0.22, -0.5, 0.48, 0], pit: [0, 0, 0.08, -0.4, 0.145, 0.1, 0.22, 0.65, 0.31, 0.6, 0.48, 0], rol: hold(-0.25, 0, 0.1, 0.26, 0.48),
  ey: hold(-0.1, 0, 0.1, 0.28, 0.48),
});
const CLAW_STAB = move(0.82, {
  x: [0, 0, 0.11, -0.03, 0.2, -0.1, 0.36, -0.11, 0.82, 0], y: [0, 0, 0.11, 0.15, 0.2, 0.06, 0.36, 0.03, 0.82, 0], z: [0, 0, 0.11, 0.01, 0.2, -0.15, 0.36, -0.13, 0.82, 0],
  yaw: [0, 0, 0.11, -0.45, 0.2, -0.8, 0.36, -0.75, 0.82, 0], pit: [0, 0, 0.11, 0.25, 0.2, -0.5, 0.36, -0.62, 0.82, 0], rol: [0, 0, 0.2, 0.3, 0.36, 0.3, 0.82, 0],
  ey: hold(-0.08, 0, 0.16, 0.4, 0.82),
});

/** Wejście dłoni w kadr od dołu — wspólne dla wszystkich dobyć. */
const RISE: Shape = { x: [0, 0.05, 0.22, 0], y: [0, -0.2, 0.17, 0.012, 0.32, 0], z: [0, 0.07, 0.24, 0], pit: [0, -0.5, 0.2, 0.06, 0.36, 0] };
/** To samo dla noży kręconych na palcu: dłoń bliżej środka i dalej od oka, żeby całe koło młynka było w kadrze. */
const SWOOP: Shape = { ...RISE, x: [0, 0.03, 0.18, -0.075, 0.5, -0.065, 0.9, 0], y: [0, -0.2, 0.18, 0.04, 0.5, 0.035, 0.9, 0], z: [0, 0, 0.18, -0.09, 0.5, -0.08, 0.9, 0] };
/** Dłoń bliżej środka kadru na czas oglądania. */
const near = (end: number, x = -0.085, y = 0.05, z = -0.02): Shape => ({ x: hold(x, 0, 0.45, end - 0.6, end), y: hold(y, 0, 0.45, end - 0.6, end), z: hold(z, 0, 0.45, end - 0.6, end) });

interface Set {
  draw: Move;
  show: Move;
}
/** Regulaminowy: prosty wyrzut z pochwy, oględziny obu płazów. */
const STANDARD: Set = {
  draw: move(0.5, { ...RISE, yaw: [0, -0.7, 0.24, 0.12, 0.4, 0], rol: [0, 0.9, 0.24, -0.12, 0.42, 0] }),
  show: move(4.2, {
    ...near(4.2), yaw: [0, 0, 0.5, 0.5, 1.6, 0.62, 2.2, 0.8, 3.4, 0.65, 4.2, 0], pit: [0, 0, 0.5, -0.1, 1.6, 0, 2.2, -0.3, 3.4, -0.2, 4.2, 0], rol: [0, 0, 0.5, 0.35, 1.6, -0.05, 2.2, 2.75, 3.4, 2.4, 4.2, 0],
  }),
};
/** Bagnet M9: podrzut z pełnym obrotem i chwyt. */
const M9: Set = {
  draw: move(0.62, { ...RISE, yaw: [0, -0.3, 0.3, 0.15, 0.55, 0], sp: [0.06, TAU, 0.42, 0], kx: hold(-0.014, 0, 0.06, 0.34, 0.46), ky: hold(0.02, 0.05, 0.2, 0.3, 0.42), ...GRASP(0, 0.44) }),
  show: move(4.6, {
    ...near(4.6), y: [0, 0, 0.45, 0.05, 0.66, 0.03, 0.78, 0.065, 1.16, 0.05, 1.24, 0.03, 1.45, 0.05, 4, 0.05, 4.6, 0],
    yaw: [0, 0, 0.5, 0.45, 2.2, 0.55, 2.8, 0.8, 3.8, 0.65, 4.6, 0], pit: [0, 0, 0.5, -0.3, 1.3, -0.3, 1.8, 0, 2.2, 0, 2.8, -0.3, 3.8, -0.2, 4.6, 0], rol: [0, 0, 0.5, 0.1, 1.4, 0.1, 1.9, 0.35, 2.2, 0.2, 2.8, 2.75, 3.8, 2.4, 4.6, 0],
    ky: [0.7, 0, 0.96, 0.13, 1.22, 0], sp: [0.72, 0, 1.2, -TAU, 4.6, -TAU], ...GRASP(0.72, 1.2),
  }, [[0.72, 'swing', 0.3, 1.3], [1.21, 'knifecatch', 0.5]]),
};
/** Bagnet: rękojeść toczy się w palcach, potem ostrze staje pionowo. */
const BAYONET: Set = {
  draw: move(0.55, { ...RISE, pit: [0, 0.5, 0.2, 0.55, 0.45, 0], yaw: [0, -0.5, 0.24, -0.25, 0.48, 0], kr: [0.06, -PI, 0.4, 0], op: hold(0.45, -0.1, 0, 0.3, 0.42), th: hold(0.3, -0.1, 0, 0.3, 0.42) }),
  show: move(4.4, {
    ...near(4.4), yaw: [0, 0, 0.5, 0.6, 1.8, 0.5, 2.3, 0.1, 3.6, 0.25, 4.4, 0], pit: [0, 0, 0.5, -0.2, 1.8, -0.15, 2.3, 0.55, 3.6, 0.5, 4.4, 0], rol: [0, 0, 0.5, 0.2, 1.8, 0.1, 2.3, 0.6, 3.6, -0.6, 4.4, 0],
    kr: [0.55, 0, 1.75, TAU, 4.4, TAU], op: hold(0.4, 0.45, 0.65, 1.6, 1.85), ix: hold(0.25, 0.45, 0.65, 1.6, 1.85), th: hold(0.3, 0.45, 0.65, 1.6, 1.85),
  }),
};
/** Nóż z hakiem: młynek na palcu wskazującym. */
const GUT: Set = {
  draw: move(0.65, { ...RISE, yaw: [0, -0.3, 0.3, 0.1, 0.5, 0], sp: [0.02, -TAU * 1.5, 0.48, 0], kx: hold(-0.014, -0.1, 0, 0.4, 0.5), ...GRASP(-0.1, 0.5) }),
  show: move(4.4, {
    ...near(4.4, -0.08, 0.04, -0.06), yaw: [0, 0, 0.5, 0.6, 1.9, 0.55, 2.5, 0.8, 3.7, 0.65, 4.4, 0], pit: [0, 0, 0.5, -0.3, 1.9, -0.2, 2.5, -0.3, 3.7, -0.1, 4.4, 0], rol: [0, 0, 0.5, 0.15, 2, 0.15, 2.5, 2.75, 3.7, 2.4, 4.4, 0],
    sp: [0.6, 0, 1.15, -TAU, 1.7, -TAU * 3, 4.4, -TAU * 3], kx: hold(-0.014, 0.5, 0.65, 1.65, 1.8), ...GRASP(0.55, 1.72),
  }, [[0.7, 'knifespin', 0.35, 0.9]]),
};
/** Myśliwski: przerzut do chwytu odwrotnego i z powrotem. */
const HUNTSMAN: Set = {
  draw: move(0.6, { ...RISE, yaw: [0, -0.2, 0.25, 0.1, 0.5, 0], sp: [0.16, -PI, 0.4, 0], kx: hold(-0.014, 0.1, 0.18, 0.34, 0.44), ky: hold(0.025, 0.16, 0.26, 0.3, 0.4), ...GRASP(0.14, 0.42) }),
  show: move(4.6, {
    ...near(4.6), yaw: [0, 0, 0.5, 0.55, 2.4, 0.75, 3, 0.5, 3.9, 0.6, 4.6, 0], pit: [0, 0, 0.5, -0.2, 2.4, -0.25, 3, 0.05, 3.9, -0.05, 4.6, 0], rol: [0, 0, 0.5, 0.2, 1.6, -0.25, 2.4, 0.3, 3, 0.4, 3.9, -0.15, 4.6, 0],
    sp: [0.62, 0, 0.88, PI, 2.42, PI, 2.7, TAU, 4.6, TAU], ky: [0.6, 0, 0.75, 0.035, 0.9, 0, 2.4, 0, 2.56, 0.05, 2.72, 0], kx: [0.55, 0, 0.64, -0.014, 0.84, -0.014, 0.94, 0, 2.36, 0, 2.44, -0.014, 2.66, -0.014, 2.76, 0],
    ...GRASP(0.6, 0.88, 2.4, 2.7),
  }, [[0.62, 'swing', 0.25, 1.4], [0.89, 'knifecatch', 0.45], [2.42, 'swing', 0.25, 1.4], [2.71, 'knifecatch', 0.5]]),
};
/** Bowie: ciężki, wychodzi wolno i długo pokazuje szeroki płaz. */
const BOWIE: Set = {
  draw: move(0.75, { ...RISE, y: [0, -0.28, 0.28, 0.03, 0.5, -0.008, 0.7, 0], pit: [0, -0.7, 0.3, 0.28, 0.55, -0.05, 0.75, 0], yaw: [0, 0.5, 0.3, 0.1, 0.6, 0], rol: [0, -0.6, 0.35, 0.15, 0.65, 0] }),
  show: move(4.8, {
    ...near(4.8, -0.08, 0.02, -0.05), yaw: [0, 0, 0.55, 0.2, 2, 0.35, 2.7, 0.8, 4, 0.6, 4.8, 0], pit: [0, 0, 0.55, 0.45, 2, 0.35, 2.7, -0.35, 4, -0.2, 4.8, 0], rol: [0, 0, 0.55, 0.75, 2, -0.45, 2.7, 2.7, 4, 2.3, 4.8, 0],
  }),
};
/** Kukri: zamach znad ramienia; przy oglądaniu próbny cios. */
const KUKRI: Set = {
  draw: move(0.65, { x: [0, 0.16, 0.22, 0.03, 0.36, -0.015, 0.6, 0], y: [0, -0.16, 0.14, 0.09, 0.3, -0.02, 0.6, 0], z: [0, 0.06, 0.24, -0.03, 0.55, 0], yaw: [0, -1.1, 0.14, -0.7, 0.3, 0.15, 0.6, 0], pit: [0, 0.6, 0.14, 0.65, 0.3, -0.3, 0.6, 0] }),
  show: move(4.6, {
    ...near(4.6), y: [0, 0, 0.45, 0.05, 1.9, 0.05, 2.15, 0.1, 2.3, 0, 2.6, 0.045, 4, 0.05, 4.6, 0],
    yaw: [0, 0, 0.5, 0.55, 1.8, 0.45, 2.15, 0.1, 2.3, 0.4, 2.9, 0.75, 3.9, 0.6, 4.6, 0], pit: [0, 0, 0.5, -0.15, 1.8, 0, 2.15, 0.65, 2.3, -0.55, 2.9, -0.35, 3.9, -0.2, 4.6, 0], rol: [0, 0, 0.5, 0.35, 1.8, -0.1, 2.3, 0, 2.9, 2.75, 3.9, 2.4, 4.6, 0],
  }, [[2.17, 'swing', 0.5, 0.9]]),
};
/** Karambit: młynek na palcu w obie strony. */
const KARAMBIT: Set = {
  draw: move(0.95, {
    ...SWOOP, sp: [0, TAU * 1.35, 0.62, 0], kx: hold(0.012, -0.1, 0, 0.5, 0.7), op: hold(1, -0.1, 0, 0.5, 0.72), th: hold(1, -0.1, 0, 0.5, 0.74),
  }),
  show: move(5.4, {
    ...near(5.4, -0.08, 0.035, -0.09), yaw: [0, 0, 0.5, -0.2, 3.5, -0.25, 4, -0.35, 4.7, -0.1, 5.4, 0], pit: [0, 0, 3.5, 0, 4, 0.25, 4.7, 0.1, 5.4, 0], rol: [0, 0, 0.5, -0.3, 3.5, -0.2, 4, 0.45, 4.7, -0.1, 5.4, 0],
    sp: [0.6, 0, 1.1, -TAU, 2.05, -TAU * 4, 2.3, -TAU * 4.12, 3.35, -TAU * 2, 5.4, -TAU * 2], kx: hold(0.012, 0.5, 0.7, 3.25, 3.5), op: hold(1, 0.45, 0.65, 3.2, 3.45), th: hold(1, 0.45, 0.65, 3.25, 3.5),
  }, [[0.75, 'knifespin', 0.5, 1], [2.4, 'knifespin', 0.45, 1.08], [3.4, 'knifecatch', 0.5, 1.1]]),
};
/** Szpon: zwisa z palca jak wahadło, po czym wraca do dłoni pełnym obrotem. */
const TALON: Set = {
  draw: move(0.95, {
    ...SWOOP, sp: [0, -TAU * 0.9, 0.5, 0.35, 0.66, 0], kx: hold(0.012, -0.1, 0, 0.55, 0.72), op: hold(1, -0.1, 0, 0.52, 0.72), th: hold(1, -0.1, 0, 0.52, 0.74),
  }),
  show: move(5.2, {
    ...near(5.2, -0.08, 0.06, -0.09), yaw: [0, 0, 0.5, -0.15, 3.3, -0.2, 3.8, -0.35, 4.5, -0.1, 5.2, 0], pit: [0, 0, 3.3, 0, 3.8, 0.25, 4.5, 0.1, 5.2, 0], rol: [0, 0, 0.5, -0.3, 3.3, -0.2, 3.8, 0.45, 4.5, -0.1, 5.2, 0],
    sp: [0.6, 0, 0.95, 1.95, 1.3, 0.85, 1.65, 1.65, 1.95, 1.15, 2.15, 1.45, 2.6, -TAU * 0.6, 3.15, -TAU * 2, 5.2, -TAU * 2], kx: hold(0.012, 0.5, 0.7, 3.05, 3.3), op: hold(1, 0.45, 0.65, 3, 3.25), th: hold(1, 0.45, 0.65, 3.05, 3.3),
  }, [[2.3, 'knifespin', 0.5, 0.92], [3.2, 'knifecatch', 0.5]]),
};
/** Motylek: przy dobyciu rozkłada się z dodatkowym zamachem, przy oglądaniu składa się, wachluje i robi pełny młynek. */
const BUTTERFLY: Set = {
  draw: move(1.05, {
    ...RISE, a: [0.08, PI, 0.24, 0.15, 0.3, 0, 0.4, 1.9, 0.47, 2.2, 0.62, 0], b: [0.08, PI, 0.22, 2.4, 0.34, 1, 0.44, 2.6, 0.54, 1.9, 0.74, 0],
    rol: [0, 0.3, 0.16, 0.5, 0.3, -0.35, 0.46, 0.35, 0.62, -0.2, 0.85, 0], op: hold(1, -0.1, 0, 0.7, 0.86), ix: hold(1, -0.1, 0, 0.7, 0.86),
  }),
  show: move(5.4, {
    ...near(5.4, -0.09, 0.05, -0.05), yaw: [0, 0, 0.5, 0.45, 3.4, 0.4, 4, 0.7, 4.7, 0.6, 5.4, 0], pit: [0, 0, 0.5, -0.1, 3.4, -0.1, 4, -0.25, 4.7, -0.1, 5.4, 0],
    rol: [0, 0, 0.5, 0.1, 0.8, 0.4, 1.05, -0.3, 1.35, 0.4, 1.6, -0.25, 2.1, 0.2, 2.5, -0.3, 2.8, 0.35, 3.1, -0.2, 3.4, 0.1, 4, 0.5, 4.7, -0.1, 5.4, 0],
    a: [0.65, 0, 1, PI, 1.15, PI, 1.45, 0, 2.45, 0, 2.7, 2.5, 2.95, 0], b: [0.5, 0, 0.8, PI, 1.25, PI, 1.62, 0, 1.75, 0, 2, 2.2, 2.3, 0, 2.5, 0, 2.75, PI, 2.9, 2, 3.15, 0],
    sp: [1.7, 0, 2.35, -TAU, 5.4, -TAU], kx: hold(-0.012, 1.6, 1.75, 2.25, 2.4), op: hold(1, 0.3, 0.5, 3.1, 3.35), ix: hold(1, 0.3, 0.5, 3.1, 3.35), th: hold(0.5, 1.6, 1.75, 2.2, 2.4),
  }, [[0.8, 'flap', 0.45], [1, 'flap', 0.5, 0.94], [1.46, 'flap', 0.45, 1.06], [1.63, 'flap', 0.5], [2.3, 'flap', 0.4, 1.04], [2.72, 'flap', 0.4, 0.96], [2.96, 'flap', 0.45, 1.05], [3.16, 'flap', 0.55]]),
};
/** Składany: zadarty czubek chowa się w rękojeści dopiero przy głębszym złożeniu. */
const CLOSED = -3.24;
/** Ostrze wyskakuje od strzepnięcia nadgarstka. */
const FLIP: Set = {
  draw: move(0.7, { ...RISE, pit: [0, -0.5, 0.16, 0.3, 0.27, -0.16, 0.5, 0], a: [0.17, CLOSED, 0.27, 0], ...GRASP(-0.1, 0.42, -1, -1, 0) }),
  show: move(4.6, {
    ...near(4.6), yaw: [0, 0, 0.5, 0.5, 2.3, 0.5, 2.9, 0.8, 3.9, 0.65, 4.6, 0], pit: [0, 0, 0.5, -0.1, 0.92, -0.1, 1.02, 0.12, 1.14, -0.2, 1.5, -0.1, 1.85, 0.12, 1.97, -0.2, 2.3, 0, 2.9, -0.3, 3.9, -0.2, 4.6, 0],
    rol: [0, 0, 0.5, 0.3, 2.3, 0.1, 2.9, 2.75, 3.9, 2.4, 4.6, 0], a: [0.6, 0, 0.88, CLOSED, 1.02, CLOSED, 1.12, 0, 1.4, 0, 1.68, CLOSED, 1.85, CLOSED, 1.95, 0], ...GRASP(0.5, 2.05, -1, -1, 0),
  }, [[0.86, 'knifefold', 0.45, 0.9], [1.1, 'knifesnap', 0.5], [1.66, 'knifefold', 0.45, 0.9], [1.93, 'knifesnap', 0.5, 1.04]]),
};
/** Falchion: ciężkie ostrze opada i odbija się na zawiasie; przy oglądaniu składany z młynkiem. */
const FALCHION: Set = {
  draw: move(0.8, { ...RISE, yaw: [0, -0.5, 0.22, 0.2, 0.36, -0.08, 0.6, 0], a: [0.14, -PI, 0.3, 0, 0.36, -0.5, 0.44, 0, 0.48, -0.14, 0.53, 0], ...GRASP(-0.1, 0.56, -1, -1, 0) }),
  show: move(4.8, {
    ...near(4.8, -0.085, 0.045, -0.05), yaw: [0, 0, 0.5, 0.55, 2.5, 0.5, 3.1, 0.8, 4.1, 0.65, 4.8, 0], pit: [0, 0, 0.5, -0.3, 2.5, -0.2, 3.1, -0.3, 4.1, -0.15, 4.8, 0], rol: [0, 0, 0.5, 0.15, 2.5, 0.15, 3.1, 2.75, 4.1, 2.4, 4.8, 0],
    a: [0.6, 0, 1, -PI, 1.55, -PI, 1.9, 0, 1.96, -0.45, 2.04, 0], sp: [1.05, 0, 1.75, -TAU, 4.8, -TAU], kx: hold(-0.012, 0.95, 1.08, 1.6, 1.8), ...GRASP(0.5, 2.1, -1, -1, 0), th: hold(0.6, 0.95, 1.08, 1.65, 1.85),
  }, [[0.98, 'knifefold', 0.45, 0.85], [1.1, 'swing', 0.25, 1.3], [1.9, 'knifesnap', 0.5, 0.9]]),
};
/** Stylet: sprężyna wyrzuca ostrze w ułamku sekundy, ręką aż szarpie. */
const STILETTO: Set = {
  draw: move(0.7, { ...RISE, a: [0.3, -PI, 0.36, 0], pit: [0, -0.5, 0.2, 0.06, 0.31, 0.02, 0.37, -0.14, 0.55, 0], rol: [0, 0.5, 0.2, 0.2, 0.5, 0], ix: hold(1, -0.1, 0, 0.38, 0.52), op: hold(0.7, -0.1, 0, 0.38, 0.54) }),
  show: move(4.6, {
    ...near(4.6), yaw: [0, 0, 0.5, 0.5, 2.3, 0.5, 2.9, 0.8, 3.9, 0.65, 4.6, 0], pit: [0, 0, 0.5, -0.1, 1.72, 0, 1.78, -0.2, 2.1, -0.02, 2.9, -0.3, 3.9, -0.2, 4.6, 0], rol: [0, 0, 0.5, 0.35, 1.2, 0.5, 2.3, 0.1, 2.9, 2.75, 3.9, 2.4, 4.6, 0],
    a: [0.6, 0, 1, -PI, 1.7, -PI, 1.755, 0], ix: hold(1, 0.4, 0.6, 1.76, 1.95), op: hold(0.7, 0.4, 0.6, 1.76, 1.95),
  }, [[0.98, 'knifefold', 0.45, 1.05], [1.7, 'knifesnap', 0.7, 1.12]]),
};
/** Tanto: płynne dobycie zza lewego boku; przy oglądaniu powolny pokaz sztychu i strzepnięcie na koniec. */
const TANTO: Set = {
  draw: move(0.62, {
    x: [0, -0.2, 0.14, -0.13, 0.3, 0.03, 0.6, 0], y: [0, -0.12, 0.14, 0.03, 0.3, 0.02, 0.6, 0], z: [0, 0, 0.2, -0.05, 0.55, 0],
    yaw: [0, -1.2, 0.14, -0.9, 0.3, 0.3, 0.6, 0], pit: [0, -0.5, 0.14, -0.45, 0.32, -0.1, 0.6, 0], rol: [0, -1.4, 0.2, -1.1, 0.34, -0.2, 0.6, 0], ey: hold(-0.08, 0, 0.12, 0.3, 0.6),
  }),
  show: move(4.8, {
    ...near(4.8, -0.09, 0.055, -0.05), yaw: [0, 0, 0.55, 0.85, 1.9, 0.7, 2.6, 0.2, 3.35, 0.25, 3.5, -0.25, 3.8, 0.15, 4.8, 0], pit: [0, 0, 0.55, -0.55, 1.9, -0.5, 2.6, 0.35, 3.35, 0.4, 3.5, -0.4, 3.8, 0, 4.8, 0],
    rol: [0, 0, 0.55, 1.35, 1.2, 1.1, 1.9, 1.5, 2.6, -0.35, 3.35, -0.2, 3.5, -1.2, 3.8, -0.2, 4.8, 0],
  }, [[3.38, 'swing', 0.5, 1.15]]),
};
/** Kris: wychodzi wężowym ruchem, potem obraca się wokół własnej osi, żeby fala ostrza przebiegła przez światło. */
const KRIS: Set = {
  draw: move(0.78, { ...RISE, x: [0, 0.05, 0.16, -0.03, 0.34, 0.02, 0.52, -0.006, 0.74, 0], yaw: [0, -0.6, 0.18, 0.35, 0.36, -0.22, 0.54, 0.1, 0.76, 0], rol: [0, 1.2, 0.18, -0.7, 0.36, 0.45, 0.54, -0.18, 0.76, 0] }),
  show: move(5, {
    ...near(5, -0.085, 0.045, -0.05), yaw: [0, 0, 0.5, 0.15, 0.95, 0.45, 1.4, 0.05, 1.85, 0.4, 2.3, 0.1, 3, 0.7, 4.2, 0.6, 5, 0], pit: [0, 0, 0.5, 0.4, 2.3, 0.45, 3, -0.3, 4.2, -0.2, 5, 0], rol: [0, 0, 0.5, 0.3, 0.95, -0.4, 1.4, 0.4, 1.85, -0.3, 2.3, 0.2, 3, 0.4, 4.2, 0.1, 5, 0],
    kr: [2.5, 0, 3.9, TAU, 5, TAU], op: hold(0.4, 2.35, 2.6, 3.75, 4), ix: hold(0.25, 2.35, 2.6, 3.75, 4), th: hold(0.3, 2.35, 2.6, 3.75, 4),
  }),
};
/** Kindżał: dwa pełne obroty w powietrzu przy dobyciu, przy oglądaniu młynek na palcu i wysoki podrzut. */
const KINDJAL: Set = {
  draw: move(0.8, { ...SWOOP, x: [0, 0.03, 0.18, -0.06, 0.45, -0.05, 0.78, 0], y: [0, -0.2, 0.18, 0.02, 0.45, 0.02, 0.78, 0], z: [0, 0, 0.18, -0.09, 0.45, -0.08, 0.78, 0], sp: [0.04, TAU * 2, 0.54, 0], kx: hold(-0.014, 0, 0.06, 0.46, 0.58), ky: hold(0.03, 0.05, 0.22, 0.36, 0.54), ...GRASP(0, 0.56) }),
  show: move(5, {
    ...near(5, -0.085, 0.04, -0.09), y: [0, 0, 0.45, 0.04, 1.86, 0.02, 1.98, 0.055, 2.6, 0.03, 2.68, 0.015, 2.9, 0.04, 4.4, 0.04, 5, 0],
    yaw: [0, 0, 0.5, 0.5, 2.7, 0.5, 3.3, 0.8, 4.2, 0.65, 5, 0], pit: [0, 0, 0.5, -0.25, 2.7, -0.25, 3.3, -0.3, 4.2, -0.15, 5, 0], rol: [0, 0, 0.5, 0.15, 2.7, 0.15, 3.3, 2.75, 4.2, 2.4, 5, 0],
    sp: [0.6, 0, 1.2, TAU, 1.7, TAU * 2, 1.92, TAU * 2, 2.64, TAU * 4, 5, TAU * 4], ky: [1.9, 0, 2.27, 0.14, 2.66, 0], kx: hold(-0.014, 0.5, 0.65, 2.5, 2.7), ...GRASP(0.55, 1.75, 1.88, 2.64),
  }, [[0.7, 'knifespin', 0.35, 0.95], [1.94, 'swing', 0.35, 1.2], [2.65, 'knifecatch', 0.55, 0.92]]),
};
/** Navaja: ostrze wychodzi na zapadce, ząb po zębie, i tak samo wolno się otwiera przy oglądaniu. */
const NAVAJA: Set = {
  draw: move(0.95, {
    ...RISE, a: [0.14, -PI, 0.24, -2.35, 0.3, -2.35, 0.38, -1.55, 0.44, -1.55, 0.52, -0.75, 0.57, -0.75, 0.66, 0], rol: [0, 0.5, 0.24, 0.3, 0.6, 0.2, 0.9, 0], yaw: [0, -0.3, 0.3, 0.1, 0.66, -0.05, 0.9, 0], ...GRASP(-0.1, 0.72, -1, -1, 0), th: hold(0.7, -0.1, 0.08, 0.6, 0.8),
  }),
  show: move(5, {
    ...near(5, -0.085, 0.045, -0.04), yaw: [0, 0, 0.5, 0.5, 2.9, 0.45, 3.4, 0.8, 4.3, 0.65, 5, 0], pit: [0, 0, 0.5, -0.1, 2.9, 0, 3.4, -0.3, 4.3, -0.15, 5, 0], rol: [0, 0, 0.5, 0.45, 2.9, 0.3, 3.4, 2.75, 4.3, 2.4, 5, 0],
    a: [0.6, 0, 1.05, -PI, 1.5, -PI, 1.68, -2.35, 1.86, -2.35, 2.02, -1.55, 2.2, -1.55, 2.36, -0.75, 2.52, -0.75, 2.66, 0], ...GRASP(0.5, 2.7, -1, -1, 0), th: hold(0.7, 0.5, 0.65, 2.6, 2.85),
  }, [[1.03, 'knifefold', 0.45, 0.95], [1.67, 'knifesnap', 0.28, 1.5], [2.01, 'knifesnap', 0.28, 1.56], [2.35, 'knifesnap', 0.28, 1.62], [2.65, 'knifesnap', 0.5, 1.08]]),
};
/** Tasak: ciężkie uderzenie z góry przy dobyciu; oglądany raz przekręca się na palcu i kończy dwoma próbnymi cięciami. */
const CLEAVER: Set = {
  draw: move(0.72, { x: [0, 0.1, 0.2, -0.01, 0.4, 0, 0.7, 0], y: [0, -0.18, 0.2, 0.075, 0.34, -0.03, 0.44, 0.006, 0.7, 0], z: [0, 0.03, 0.2, -0.02, 0.34, -0.06, 0.7, 0], pit: [0, -0.2, 0.2, 0.5, 0.34, -0.35, 0.44, 0.05, 0.7, 0], yaw: [0, -0.5, 0.2, -0.15, 0.34, 0.1, 0.7, 0] }),
  show: move(4.9, {
    ...near(4.9, -0.075, 0.035, -0.09), y: [0, 0, 0.45, 0.035, 2.5, 0.035, 2.68, 0.085, 2.8, 0.005, 2.95, 0.03, 3.12, 0.085, 3.24, 0.005, 3.45, 0.035, 4.3, 0.035, 4.9, 0],
    yaw: [0, 0, 0.5, 0.55, 1.9, 0.5, 2.68, 0.2, 3.24, 0.25, 3.8, 0.75, 4.3, 0.65, 4.9, 0], pit: [0, 0, 0.5, -0.25, 1.9, -0.2, 2.5, -0.1, 2.68, 0.35, 2.8, -0.5, 2.95, -0.1, 3.12, 0.35, 3.24, -0.5, 3.6, -0.25, 4.3, -0.15, 4.9, 0],
    rol: [0, 0, 0.5, 0.2, 2.4, 0.1, 3.3, 0, 3.8, 2.7, 4.3, 2.4, 4.9, 0], sp: [0.7, 0, 1.75, -TAU, 4.9, -TAU], kx: hold(-0.016, 0.6, 0.75, 1.65, 1.85), ...GRASP(0.62, 1.76),
  }, [[0.85, 'swing', 0.3, 0.75], [1.76, 'knifecatch', 0.5, 0.85], [2.7, 'swing', 0.45, 0.85], [3.14, 'swing', 0.45, 0.9]]),
};
const SETS: Partial<Record<ModelId, Set>> = {
  knife: STANDARD, m9: M9, bayonet: BAYONET, gut: GUT, huntsman: HUNTSMAN, bowie: BOWIE, kukri: KUKRI,
  karambit: KARAMBIT, talon: TALON, butterfly: BUTTERFLY, flip: FLIP, falchion: FALCHION, stiletto: STILETTO,
  tanto: TANTO, kris: KRIS, kindjal: KINDJAL, navaja: NAVAJA, cleaver: CLEAVER,
};

// --- odtwarzanie --------------------------------------------------------------------------------

/** Chwila zetknięcia ostrza z celem, licząc od początku ciosu [s]. */
const HIT_AT = 0.11;
/** Palce wyprostowane, gdy nóż wiruje obok nich. */
const FLAT: HandPose = { f: [[6, 14, 8, 6], [4, 12, 8, 1], [6, 14, 8, -4], [10, 18, 10, -10]], t: [-22, 26, 4, 6] };
/** Łokieć w spoczynku: przedramię wchodzi w kadr z dołu i z prawej. */
const ELBOW = new Vector3(0.2, -0.36, -0.06);
const X = new Vector3(1, 0, 0);
const Z = new Vector3(0, 0, 1);
const euler = new Euler(0, 0, 0, 'YXZ');
const q0 = new Quaternion();
const q1 = new Quaternion();
const v0 = new Vector3();

/** Obrót `q` wokół punktu [f, y] dołożony do ułożenia części `g`. */
function turn(g: Group, [f, y]: readonly [number, number], q: Quaternion): void {
  // p' = P + Q·(c − q·c), gdzie c to oś obrotu w układzie części.
  v0.set(0, y, -f).applyQuaternion(q).negate();
  v0.y += y;
  v0.z -= f;
  g.position.add(v0.applyQuaternion(g.quaternion));
  g.quaternion.multiply(q);
}

export class KnifeMoves {
  private readonly out = new Float32Array(N);
  private readonly from = new Float32Array(N);
  readonly elbow = new Vector3();
  private readonly parts: Group[] = [];
  private current: Move | null = null;
  private startedAt = -10;
  private changedAt = -10;
  private fade = 0.1;
  private lastT = 0;
  private lastSwing = -10;
  private side = 1;
  private struck = false;
  private stallAt = 0;
  private stall = 0;
  private shake = 0;
  private fresh = true;
  /** Odgłosy zgrane z ruchem — podpina je gra. */
  cue: ((c: Cue) => void) | null = null;

  /** Zmiana noża albo oglądanego gracza: bez przejścia ze starej pozy. */
  reset(): void {
    this.fresh = true;
    this.current = null;
    this.out.fill(0);
  }

  inspectLength(id: ModelId): number {
    return (SETS[id] ?? STANDARD).show.dur;
  }

  /** Opór przy trafieniu: ostrze na chwilę grzęźnie w połowie ruchu i drży. */
  hit(kind: 'none' | 'wall' | 'flesh'): void {
    this.stall = kind === 'wall' ? 0.08 : kind === 'flesh' ? 0.05 : 0;
    this.shake = kind === 'wall' ? 0.09 : kind === 'flesh' ? 0.04 : 0;
    this.struck = true;
  }

  /** Wybiera ruch i zostawia w `out` bieżące wartości kanałów. Zwraca, czy trwa atak. */
  private play(id: ModelId, now: number, drawAt: number, swing: number, stab: boolean, inspectAt: number): void {
    const set = SETS[id] ?? STANDARD;
    const claw = REST[id] === CLAW;
    if (swing !== this.lastSwing) {
      this.lastSwing = swing;
      this.side = -this.side;
    }
    let next: Move | null = null;
    let at = 0;
    const attack = stab ? (claw ? CLAW_STAB : STAB) : this.side < 0 ? (claw ? CLAW_A : SLASH_A) : claw ? CLAW_B : SLASH_B;
    if (now - swing < attack.dur + this.stall && now >= swing) {
      next = attack;
      at = swing;
    } else if (swing <= drawAt && now - drawAt < set.draw.dur && now >= drawAt) {
      next = set.draw;
      at = drawAt;
    } else if (now - inspectAt < set.show.dur && now >= inspectAt) {
      next = set.show;
      at = inspectAt;
    }
    if (next !== this.current || (next && at !== this.startedAt)) {
      this.from.set(this.out);
      // Obroty na palcu wygaszamy krótszą drogą.
      for (const c of [C.sp, C.kr]) this.from[c] -= Math.round(this.from[c] / TAU) * TAU;
      this.fade = next === attack ? 0.05 : next === set.draw ? 0 : 0.16;
      if (this.fresh) this.fade = 0;
      this.changedAt = now;
      this.current = next;
      this.startedAt = at;
      this.lastT = 0;
      if (next !== attack) this.stall = 0;
    }
    this.fresh = false;
    const { out, from } = this;
    out.fill(0);
    if (next) {
      let t = now - at;
      if (this.struck) {
        // Przez sieć wieść o trafieniu przychodzi chwilę po zamachu.
        this.stallAt = Math.max(HIT_AT, t);
        this.struck = false;
      }
      const since = t - this.stallAt;
      if (this.stall > 0 && next === attack && since > 0) t = this.stallAt + Math.max(0.12 * Math.min(this.stall, since), since - this.stall);
      for (const tr of next.tracks) out[tr.c] = sample(tr, t);
      if (this.stall > 0 && next === attack && since > 0) {
        const s = this.shake * Math.exp(-since * 16) * Math.sin(since * 75);
        out[C.pit] += s;
        out[C.z] += Math.abs(s) * 0.2;
      }
      if (this.cue) for (const c of next.cues) if (this.lastT < c.at && t >= c.at && t - c.at < 0.1) this.cue(c);
      this.lastT = t;
    }
    const w = this.fade > 0 ? smoothstep(0, this.fade, now - this.changedAt) : 1;
    if (w < 1 && now >= this.changedAt) for (let i = 0; i < N; i++) out[i] = from[i] + (out[i] - from[i]) * w;
  }

  /** Ustawia dłoń z nożem (`root`), części noża i palce. `pos` i `rot` niosą kołysanie z `Viewmodel`. */
  apply(id: ModelId, model: WeaponModel, root: Group, pos: Vector3, rot: Euler, pose: HandPose, now: number, drawAt: number, swing: number, stab: boolean, inspectAt: number): void {
    this.play(id, now, drawAt, swing, stab, inspectAt);
    const o = this.out;
    const rest = REST[id] ?? STRAIGHT;
    q0.setFromEuler(rot).multiply(q1.setFromEuler(euler.set(rest.aim[1] + o[C.pit], rest.aim[0] + o[C.yaw], rest.aim[2] + o[C.rol])));
    root.quaternion.copy(q0);
    this.elbow.set(ELBOW.x + o[C.ex], ELBOW.y + o[C.ey], ELBOW.z + o[C.ez]);
    // Dłoń jest punktem stałym: obroty idą wokół chwytu, a nie wokół jelca.
    v0.copy(model.right).applyQuaternion(q0);
    root.position.set(pos.x + rest.at[0] + o[C.x] - v0.x, pos.y + rest.at[1] + o[C.y] - v0.y, pos.z + rest.at[2] + o[C.z] - v0.z);

    // Nóż względem dłoni.
    const ring = model.grip.ring;
    const spin = q1.setFromAxisAngle(X, o[C.sp]).multiply(q0.setFromAxisAngle(Z, o[C.kr]));
    const { parts } = this;
    parts[0] = model.body;
    parts[1] = model.slide;
    parts[2] = model.extra;
    for (const g of parts) {
      g.position.set(o[C.kx], o[C.ky], o[C.kz]);
      g.quaternion.identity();
      turn(g, ring ?? HUB, spin);
    }
    const a = o[C.a], b = o[C.b];
    if (id === 'butterfly') {
      q0.setFromAxisAngle(X, a);
      turn(model.slide, PIVOTS.butterfly, q0);
      turn(model.extra, PIVOTS.butterfly, q0);
      turn(model.extra, PIVOTS.butterflyBite, q0.setFromAxisAngle(X, b));
    } else if (id === 'flip' || id === 'falchion' || id === 'stiletto' || id === 'navaja') turn(model.slide, PIVOTS[id], q0.setFromAxisAngle(X, a));

    // Palce: w pierścieniu wskazujący zawsze zostaje zagięty.
    const open = clamp(o[C.op], 0, 1), index = ring ? 0 : clamp(o[C.ix], 0, 1), thumb = clamp(o[C.th], 0, 1);
    for (let i = 0; i < 4; i++) {
      const w = i === 0 ? index : open;
      if (w > 0) for (let j = 0; j < 4; j++) pose.f[i][j] += (FLAT.f[i][j] - pose.f[i][j]) * w;
    }
    if (thumb > 0) for (let j = 0; j < 4; j++) pose.t[j] += (FLAT.t[j] - pose.t[j]) * thumb;
  }
}
/** Środek obrotu noża bez pierścienia: między kciukiem a palcem wskazującym. */
const HUB: readonly [number, number] = [-0.034, 0];
