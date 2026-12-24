/** Migawka stanu meczu: różnice względem tego, co odbiorca już wie. Używa jej serwer i nagranie do powtórki. */
import type { Match } from '../state/Match';
import type { Writer } from './bytes';
import { PUBLIC, writeDelta } from './fields';
import { writeDrops, writeProjectiles, writeWorld, writeZones } from './wire';

const BLOBS = [writeWorld, writeDrops, writeProjectiles, writeZones] as const;

/** Baza kompresji różnicowej jednego odbiorcy. */
export interface Known {
  pub: Float64Array;
  blobs: (Uint8Array | null)[];
}

export const nothingKnown = (seats: number): Known => ({ pub: new Float64Array(seats * PUBLIC.length), blobs: BLOBS.map(() => null) });

/** Pola wszystkich zawodników; `pub` to ich stan przepisany przez `sample`. */
export function writePublic(w: Writer, seats: number, pub: Float64Array, known: Known): void {
  for (let i = 0; i < seats; i++) writeDelta(w, PUBLIC, pub, known.pub, i * PUBLIC.length);
}

/** Stan rundy, przedmioty, granaty i dym: w całości, ale tylko gdy coś się zmieniło. */
export function writeBlobs(w: Writer, scratch: Writer, m: Match, known: Known): void {
  BLOBS.forEach((write, i) => {
    const s = scratch.reset();
    write(s, m);
    const bytes = s.peek();
    const same = known.blobs[i] !== null && equal(known.blobs[i]!, bytes);
    w.u8(same ? 0 : 1);
    if (same) return;
    w.raw(bytes);
    known.blobs[i] = bytes.slice();
  });
}

function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
