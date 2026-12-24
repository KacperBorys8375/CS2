/** Wątek syntezy: liczy co n-ty dźwięk i odsyła próbki bez kopiowania. */
import { jobs } from './jobs';

self.onmessage = (e: MessageEvent<{ part: number; of: number }>): void => {
  const { part, of } = e.data;
  jobs().forEach(([id, make], i) => {
    if (i % of !== part) return;
    const sample = make();
    self.postMessage({ id, sample }, { transfer: sample.data.map((d) => d.buffer) });
  });
  self.postMessage(null);
};
