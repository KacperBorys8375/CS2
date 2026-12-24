/** Wszystko, co trzeba policzyć przy wczytywaniu: odgłosy i muzyka. */
import { CUES, MUSIC_SR, renderCue, type CueId } from './Music';
import { SR, recipes, type SoundId } from './Synth';

/** Gotowy dźwięk: jeden kanał albo dwa. */
export interface Sample {
  rate: number;
  data: Float32Array<ArrayBuffer>[];
}
export const cueSound = (id: CueId): SoundId => `music_${id}`;

export function jobs(): [SoundId, () => Sample][] {
  return [
    // Najdłuższe na początku, żeby wątki kończyły razem.
    ...(Object.keys(CUES) as CueId[]).sort((a, b) => CUES[b].bars - CUES[a].bars).map((id): [SoundId, () => Sample] => [cueSound(id), () => ({ rate: MUSIC_SR, data: renderCue(id) as Float32Array<ArrayBuffer>[] })]),
    ...recipes().map(([id, make]): [SoundId, () => Sample] => [id, () => ({ rate: SR, data: [make() as Float32Array<ArrayBuffer>] })]),
  ];
}
