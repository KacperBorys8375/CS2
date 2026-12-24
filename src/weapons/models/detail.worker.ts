/** Wątek tablicy detali: dostaje obraz napisów, odsyła gotowe piksele bez kopiowania. */
import { detailPixels } from './Detail';

self.onmessage = (e: MessageEvent<Uint8ClampedArray>): void => {
  const data = detailPixels(e.data);
  self.postMessage(data, { transfer: [data.buffer] });
};
