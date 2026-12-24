/** Odgłosy mechaniki poszczególnych broni w chwilach zgranych z animacją przeładowania w viewmodelu. */
import type { GunId } from '../weapons/WeaponDefs';
import type { SoundId } from './Synth';

/** Ułamek czasu przeładowania, dźwięk, tempo odtwarzania i głośność. */
export type FoleyStep = readonly [at: number, id: SoundId, rate?: number, gain?: number];

/** Broń, której obsługa nie pasuje do wzoru „magazynek — magazynek — zamek". */
export const RELOAD_FOLEY: Partial<Record<GunId, readonly FoleyStep[]>> = {
  dualies: [[0.08, 'magout', 1.2], [0.15, 'magout', 1.1], [0.25, 'cloth', 1], [0.42, 'cloth', 0.95], [0.502, 'magin', 1.2], [0.682, 'magin', 1.1], [0.822, 'slide', 1.2], [0.866, 'slide', 1.08]],
  cz75: [[0.09, 'magout', 1.08], [0.24, 'magout', 1.35, 0.6], [0.548, 'magin', 1.08], [0.8, 'slide', 1.02]],
  r8: [[0.09, 'cyl_open', 1], [0.255, 'cases', 1], [0.53, 'loader', 1], [0.775, 'cyl_close', 1]],
  mp5sd: [[0.11, 'boltback', 1], [0.26, 'magout', 1.05], [0.57, 'magin', 1.04], [0.79, 'slap', 1]],
};
