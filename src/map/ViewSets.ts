/**
 * Lista widoczności: dla każdego miejsca, w którym może być oko, wiadomo, które kawałki mapy w ogóle da się zobaczyć. Reszty nie wysyłamy na kartę.
 * Listy liczy raz `tools/bake-visible.mjs`; po zmianie brył mapy trzeba go uruchomić ponownie. Nieaktualna lista jest pomijana i gra rysuje całą mapę.
 */
import type { MapId } from './MapData';

export interface PackedViews {
  /** Odcisk podziału mapy na kawałki: inny znaczy, że mapa zmieniła się po policzeniu listy. */
  sign: number;
  pieces: number;
  /** Bok pola w poziomie (m); w pionie pole ma zawsze 1 m. */
  cell: number;
  origin: [number, number, number];
  size: [number, number, number];
  data: string;
}

export const VIEWS: Record<MapId, () => Promise<{ VIEWS: PackedViews }>> = {
  piaskowiec: () => import('./views/piaskowiec'),
  medyna: () => import('./views/medyna'),
  arena: () => import('./views/arena'),
};

const NONE = 0xffff;

/** Odcisk z liczby trójkątów każdego kawałka (FNV-1a). */
export function signOf(counts: readonly number[]): number {
  let h = 0x811c9dc5;
  for (const n of counts) for (let s = 0; s < 24; s += 8) h = Math.imul(h ^ ((n >>> s) & 255), 0x01000193);
  return h >>> 0;
}

const pipe = async (bytes: Uint8Array<ArrayBuffer>, through: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> =>
  new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(through)).arrayBuffer());

export class ViewSets {
  private readonly words: number;

  /** `cells` — numer listy dla każdego pola, `bits` — listy po kolei, jeden bit na kawałek. */
  constructor(private readonly p: Omit<PackedViews, 'data'>, private readonly cells: Uint16Array, private readonly bits: Uint32Array) {
    this.words = Math.ceil(p.pieces / 32);
  }

  get count(): number {
    return this.bits.length / this.words;
  }

  /** Numer listy dla punktu świata albo -1, gdy punkt leży poza policzonym obszarem. */
  at(x: number, y: number, z: number): number {
    const { origin: o, size: s, cell } = this.p;
    const cx = Math.floor(x / cell) - o[0], cy = Math.floor(y) - o[1], cz = Math.floor(z / cell) - o[2];
    if (cx < 0 || cy < 0 || cz < 0 || cx >= s[0] || cy >= s[1] || cz >= s[2]) return -1;
    const set = this.cells[(cy * s[2] + cz) * s[0] + cx];
    return set === NONE ? -1 : set;
  }

  has(set: number, piece: number): boolean {
    return ((this.bits[set * this.words + (piece >> 5)] >>> (piece & 31)) & 1) === 1;
  }

  async pack(): Promise<PackedViews> {
    const raw = new Uint8Array(this.cells.byteLength + this.bits.byteLength);
    raw.set(new Uint8Array(this.cells.buffer, this.cells.byteOffset, this.cells.byteLength));
    raw.set(new Uint8Array(this.bits.buffer, this.bits.byteOffset, this.bits.byteLength), this.cells.byteLength);
    let s = '';
    for (const b of await pipe(raw, new CompressionStream('deflate-raw'))) s += String.fromCharCode(b);
    return { ...this.p, data: btoa(s) };
  }

  static async unpack(p: PackedViews): Promise<ViewSets> {
    const raw = await pipe(Uint8Array.from(atob(p.data), (c) => c.charCodeAt(0)), new DecompressionStream('deflate-raw'));
    const n = p.size[0] * p.size[1] * p.size[2] * 2;
    return new ViewSets(p, new Uint16Array(raw.slice(0, n).buffer), new Uint32Array(raw.slice(n).buffer));
  }
}
