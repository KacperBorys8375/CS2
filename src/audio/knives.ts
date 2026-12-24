/** Odgłosy dobycia noży: z czego się składają i kiedy padają, zgrane z ruchem z `weapons/KnifeMoves.ts`. */
import type { KnifeId } from '../weapons/Skins';
import type { SoundId } from './Synth';

/** [próbka, chwila od początku dobycia, głośność, wysokość] */
type Hit = readonly [id: SoundId, at: number, gain: number, rate: number];
const OUT: Hit = ['knifedraw', 0, 1, 1];
const RUSTLE: Hit = ['cloth', 0, 0.8, 1.1];

export const KNIFE_DRAW: Record<KnifeId, readonly Hit[]> = {
  standard: [OUT],
  bayonet: [['knifedraw', 0, 1, 1.05], ['knifecatch', 0.36, 0.4, 1.1]],
  m9: [['knifedraw', 0, 1, 0.92], ['swing', 0.1, 0.35, 1.2], ['knifecatch', 0.42, 0.75, 1]],
  huntsman: [['knifedraw', 0, 0.9, 0.96], ['swing', 0.16, 0.35, 1.35], ['knifecatch', 0.4, 0.7, 1.08]],
  bowie: [['knifedraw', 0, 1.1, 0.8]],
  kukri: [['knifedraw', 0, 1, 0.86], ['swing', 0.12, 0.6, 0.85]],
  gut: [RUSTLE, ['knifespin', 0.02, 0.6, 1.25], ['knifecatch', 0.5, 0.6, 1.12]],
  karambit: [RUSTLE, ['knifespin', 0.05, 1, 1.12], ['knifecatch', 0.66, 0.8, 1.05]],
  talon: [RUSTLE, ['knifespin', 0.05, 0.9, 0.98], ['knifecatch', 0.66, 0.8, 0.96]],
  butterfly: [RUSTLE, ['flap', 0.25, 0.8, 1], ['flap', 0.36, 0.7, 1.08], ['flap', 0.46, 0.75, 0.95], ['flap', 0.62, 0.8, 1.04], ['flap', 0.73, 1.1, 0.98]],
  flip: [RUSTLE, ['knifesnap', 0.25, 1.1, 1]],
  falchion: [RUSTLE, ['knifesnap', 0.29, 1.1, 0.86], ['flap', 0.44, 0.35, 0.8]],
  stiletto: [RUSTLE, ['knifesnap', 0.3, 1.35, 1.14]],
  tanto: [['knifedraw', 0, 1, 1.12], ['swing', 0.16, 0.5, 1.2]],
  kris: [['knifedraw', 0, 1, 0.9], ['cloth', 0.2, 0.5, 1.25]],
  kindjal: [['knifedraw', 0, 1, 0.96], ['knifespin', 0.08, 0.55, 1.05], ['knifecatch', 0.55, 0.8, 0.92]],
  navaja: [RUSTLE, ['knifesnap', 0.23, 0.5, 1.5], ['knifesnap', 0.37, 0.5, 1.56], ['knifesnap', 0.51, 0.5, 1.62], ['knifesnap', 0.65, 1, 1.05]],
  cleaver: [['knifedraw', 0, 1.1, 0.74], ['swing', 0.2, 0.7, 0.78]],
};
