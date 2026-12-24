/** Wątek syntezy: liczy co n-ty dźwięk i odsyła próbki bez kopiowania. */
import { recipes } from './Synth';

self.onmessage = (e: MessageEvent<{ part: number; of: number }>): void => {
  const { part, of } = e.data;
  recipes().forEach(([id, make], i) => {
    if (i % of !== part) return;
    const data = make() as Float32Array<ArrayBuffer>;
    self.postMessage({ id, data }, { transfer: [data.buffer] });
  });
  self.postMessage(null);
};
