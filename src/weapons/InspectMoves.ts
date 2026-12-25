/** Oglądanie broni długiej: każdy rodzaj ma własny układ ruchu. Pistolety, Zeus i noże mają swoje animacje gdzie indziej. */
import { clamp, lerp, smoothstep } from '../engine/math';
import type { GunDef } from './WeaponDefs';

/** Chwila (0–1), obrót X, Y, Z (rad) i przesunięcie X, Y, Z (m) względem zwykłego trzymania. */
type Key = readonly [at: number, rx: number, ry: number, rz: number, x: number, y: number, z: number];

const REST = [0, 0, 0, 0, 0, 0] as const;

const LOOKS: Partial<Record<GunDef['kind'], readonly Key[]>> = {
  // Prawy bok, potem przerzut na lewy.
  rifle: [
    [0, ...REST], [0.15, 0.2, 0.62, 0.42, -0.03, 0.018, -0.03], [0.4, 0.22, 0.56, 0.46, -0.032, 0.02, -0.03],
    [0.54, 0.42, -0.12, -0.62, -0.055, 0.03, -0.03], [0.82, 0.4, -0.08, -0.56, -0.052, 0.03, -0.028], [1, ...REST],
  ],
  // Lekka i żwawa: lewy bok, lufa w górę, szybki obrót na prawy.
  smg: [
    [0, ...REST], [0.12, 0.34, -0.2, -0.68, -0.06, 0.03, -0.02], [0.33, 0.36, -0.14, -0.6, -0.058, 0.034, -0.02],
    [0.44, 0.62, 0.12, 0.05, -0.035, 0.005, 0.01], [0.56, 0.2, 0.74, 0.5, -0.03, 0.02, -0.02], [0.83, 0.18, 0.66, 0.42, -0.03, 0.02, -0.02], [1, ...REST],
  ],
  // Mocny przechył z prawej strony, potem spojrzenie wzdłuż lufy i lewy bok.
  shotgun: [
    [0, ...REST], [0.17, 0.3, 0.34, 0.78, -0.045, 0.03, -0.02], [0.42, 0.34, 0.26, 0.84, -0.045, 0.035, -0.02],
    [0.58, 0.5, 0.05, -0.12, -0.045, -0.005, -0.01], [0.7, 0.46, -0.16, -0.5, -0.05, 0.02, -0.02], [0.85, 0.44, -0.14, -0.46, -0.05, 0.02, -0.02], [1, ...REST],
  ],
  // Długa i ciężka: powolny przechył, żeby obejrzeć lunetę, a potem cały prawy bok.
  sniper: [
    [0, ...REST], [0.2, 0.26, -0.16, -0.5, -0.06, 0.012, -0.03], [0.46, 0.32, -0.1, -0.58, -0.062, 0.018, -0.03],
    [0.62, 0.16, 0.5, 0.3, -0.03, 0.008, -0.04], [0.86, 0.14, 0.44, 0.26, -0.03, 0.008, -0.04], [1, ...REST],
  ],
  // Karabin maszynowy trzeba najpierw podrzucić na rękach, a na końcu opada własnym ciężarem.
  mg: [
    [0, ...REST], [0.1, -0.06, 0, 0.04, 0, -0.03, 0.01], [0.24, 0.3, -0.12, -0.44, -0.05, 0.022, -0.01], [0.55, 0.28, -0.08, -0.38, -0.048, 0.012, -0.01],
    [0.7, 0.12, 0.4, 0.24, -0.02, 0.01, -0.03], [0.86, 0.1, 0.34, 0.2, -0.02, 0.002, -0.03], [0.94, -0.05, 0.02, 0, 0, -0.022, 0.005], [1, ...REST],
  ],
};

/** Ułożenie broni w chwili `t` (0–1): obrót X, Y, Z i przesunięcie X, Y, Z. */
export type Pose6 = [number, number, number, number, number, number];

/** Zapisuje ułożenie w `out`; false, gdy ten rodzaj broni ma animację gdzie indziej. */
export function inspectPose(kind: GunDef['kind'], t: number, out: Pose6): boolean {
  const keys = LOOKS[kind];
  if (!keys) return false;
  const at = clamp(t, 0, 1);
  let i = 0;
  while (i < keys.length - 2 && at >= keys[i + 1][0]) i++;
  const a = keys[i], b = keys[i + 1];
  const k = smoothstep(a[0], b[0], at);
  // Oddech: ręce nigdy nie stoją całkiem nieruchomo.
  const calm = smoothstep(0, 0.15, at) * (1 - smoothstep(0.85, 1, at)) * Math.sin(at * Math.PI * 5) * 0.022;
  for (let n = 0; n < 6; n++) out[n] = lerp(a[n + 1], b[n + 1], k) + (n === 1 || n === 2 ? calm : 0);
  return true;
}
