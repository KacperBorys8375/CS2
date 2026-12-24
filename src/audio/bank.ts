/** Bank dźwięków liczony w wątkach roboczych, żeby wczytywanie mapy i shaderów nie czekało na syntezę. */
import { recipes, type SoundId } from './Synth';

export type SoundBank = Map<SoundId, Float32Array<ArrayBuffer>>;
type Reply = { id: SoundId; data: Float32Array<ArrayBuffer> } | null;

const THREADS = 2;

/** Bez wątków (stara przeglądarka, blokada CSP) liczymy w głównym, oddając sterowanie co kilkanaście milisekund. */
async function onMainThread(out: SoundBank, onProgress: (k: number) => void): Promise<void> {
  const list = recipes();
  let t = performance.now();
  for (let i = 0; i < list.length; i++) {
    if (!out.has(list[i][0])) out.set(list[i][0], list[i][1]() as Float32Array<ArrayBuffer>);
    if (performance.now() - t > 24) {
      onProgress(i / list.length);
      await new Promise((r) => setTimeout(r));
      t = performance.now();
    }
  }
}

function inWorker(part: number, out: SoundBank, onSound: () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./bank.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<Reply>) => {
      if (e.data) {
        out.set(e.data.id, e.data.data);
        onSound();
        return;
      }
      w.terminate();
      resolve();
    };
    w.onerror = (e) => {
      w.terminate();
      reject(new Error(e.message));
    };
    w.postMessage({ part, of: THREADS });
  });
}

export async function synthesizeBank(onProgress: (k: number) => void = () => {}): Promise<SoundBank> {
  const out: SoundBank = new Map();
  const total = recipes().length;
  try {
    await Promise.all(Array.from({ length: THREADS }, (_, i) => inWorker(i, out, () => onProgress(out.size / total))));
  } catch (e) {
    console.warn('Synteza w tle niedostępna, liczę w głównym wątku', e);
    await onMainThread(out, onProgress);
  }
  onProgress(1);
  return out;
}
