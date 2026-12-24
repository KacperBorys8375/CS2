/** Automatyczny detal elewacji: cokoły, gzymsy, blanki, pilastry, okna, balkony, drzwi, instalacje i nawiany piasek. */
import type { RampDir } from '../physics/CollisionWorld';
import { SOLID_BULLET } from '../physics/CollisionWorld';
import { Rng } from '../engine/math';
import { medinaFacade } from './FacadesMedina';
import { portFacade } from './FacadesPort';
import type { Rect, Sign, TexName, Theme } from './MapData';

export interface FacadeCtx {
  theme: Theme;
  size: number;
  open: Uint8Array;
  floorH: Float32Array;
  floorTex: TexName[];
  wallH: Float32Array;
  wallTex: TexName[];
  wallTint: Int32Array;
  roofed: Rect[];
  /** Szyldy i napisy (współrzędne świata) — nic ich nie zasłania. */
  signs: Sign[];
  box: (x: number, y: number, z: number, sx: number, sy: number, sz: number, tex: TexName, o?: FacadeBox) => void;
  /** Klin nawianego piasku (tylko obraz). */
  drift: (x0: number, z0: number, x1: number, z1: number, y: number, h: number, dir: RampDir) => void;
  pot: (x: number, z: number, y: number, size: number, tint: number) => void;
}

interface FacadeBox {
  tint?: number;
  collide?: boolean;
  mask?: number;
  fit?: boolean;
  hide?: number;
}

/** Prosty odcinek ściany nad jednakową podłogą. */
export interface Run {
  /** Początek, koniec, środek i długość wzdłuż ściany. */
  k0: number;
  k1: number;
  mid: number;
  len: number;
  floor: number;
  top: number;
  tint: number;
  tex: TexName;
  indoor: boolean;
  /** Element na ścianie: położenie wzdłuż, wysokość dołu, wymiary, wysunięcie, materiał i kolor. */
  place(along: number, y: number, w: number, h: number, depth: number, t: TexName, color: number, o?: { offset?: number; fit?: boolean; solid?: boolean; free?: boolean }): void;
  /** Czy w tym miejscu nie wisi szyld. */
  clear(along: number, half: number): boolean;
  /** Punkt przed ścianą w odległości `out`, we współrzędnych autorskich. */
  at(along: number, out: number): [number, number];
  rng: Rng;
}

const SHUTTERS = [0x5d8596, 0x7a5a3a, 0x8c4334, 0x6f7f5a];
const CLAY = [0xb56a44, 0xc08a58, 0x8f5a3c, 0x5f7f86];
/** Ścianka przylegająca do muru jest niewidoczna — bity: +x, −x, +z, −z, góra, dół. */
const BACK = [8, 4, 2, 1];

export function decorateFacades(c: FacadeCtx): void {
  const N = c.size;
  const O = N / 2;
  const rng = new Rng(1337);
  const isRoofed = (x: number, z: number): boolean => c.roofed.some((r) => x - O > r.x0 && x - O < r.x1 && z - O > r.z0 && z - O < r.z1);

  // dir: 0 = ściana po stronie -z, 1 = +z, 2 = -x, 3 = +x
  for (let dir = 0; dir < 4; dir++) {
    const vertical = dir >= 2;
    for (let line = 1; line < N - 1; line++) {
      let start = -1;
      let key = '';
      let wall = 0;
      let floor = 0;
      for (let k = 0; k <= N; k++) {
        let next = '';
        let wi = 0;
        let fi = 0;
        if (k < N) {
          const x = vertical ? line : k;
          const z = vertical ? k : line;
          fi = z * N + x;
          wi = (z + (dir === 0 ? -1 : dir === 1 ? 1 : 0)) * N + x + (dir === 2 ? -1 : dir === 3 ? 1 : 0);
          if (c.open[fi] && !c.open[wi]) next = `${c.floorH[fi]}|${c.wallH[wi]}|${c.wallTint[wi]}|${c.wallTex[wi]}|${isRoofed(x + 0.5, z + 0.5) ? 1 : 0}`;
        }
        if (next === key) continue;
        if (key) emitRun(dir, line, start, k, wall, floor, key.endsWith('1'));
        key = next;
        start = k;
        wall = wi;
        floor = fi;
      }
    }
  }

  function emitRun(dir: number, line: number, k0: number, k1: number, wall: number, floor: number, indoor: boolean): void {
    const vertical = dir >= 2;
    const face = dir === 0 || dir === 2 ? line : line + 1;
    const sgn = dir === 0 || dir === 2 ? 1 : -1; // kierunek od ściany do wnętrza
    const hide = BACK[dir];
    const run: Run = {
      k0, k1, mid: (k0 + k1) / 2, len: k1 - k0, floor: c.floorH[floor], top: c.wallH[wall], tint: c.wallTint[wall], tex: c.wallTex[wall], indoor, rng,
      place(along, y, w, h, depth, t, color, o = {}) {
        const d = face + sgn * (depth / 2 + (o.offset ?? 0));
        const opt: FacadeBox = { tint: color, fit: o.fit, collide: !!o.solid, mask: SOLID_BULLET, hide: o.free ? 0 : hide };
        if (vertical) c.box(d, y, along, depth, h, w, t, opt);
        else c.box(along, y, d, w, h, depth, t, opt);
      },
      clear: (along, half) => !c.signs.some((s) => {
        if (s.flat) return false;
        const a = (vertical ? s.pos.z : s.pos.x) + O, d = (vertical ? s.pos.x : s.pos.z) + O;
        return Math.abs(d - face) < 0.4 && Math.abs(a - along) < s.width / 2 + half;
      }),
      at: (along, out) => (vertical ? [face + sgn * out, along] : [along, face + sgn * out]),
    };
    // Niski murek albo nabrzeże: bez okien i gzymsów.
    if (run.top - run.floor < 1.5) return;
    if (c.theme === 'port') portFacade(run);
    else if (c.theme === 'medina') medinaFacade(run);
    else townFacade(run);
    if (!indoor && c.floorTex[floor] === 'sand') drifts(dir, face, sgn, k0, k1, run.floor);
  }

  function townFacade(r: Run): void {
    const { k0, mid, len, floor: fh, top: wh, tint, tex, place } = r;
    // Gzymsy i obramowania są kremowe, niezależnie od koloru tynku.
    const pale = blend(tint, 0xf2e6c8, 0.7);
    place(mid, wh - 0.36, len, 0.38, 0.2, 'trim', pale);
    if (r.indoor) {
      place(mid, fh, len, 0.4, 0.05, 'concrete', 0xc9b28a, { solid: true });
      if (len >= 4) {
        place(mid, fh + 2.45, len, 0.045, 0.05, 'paint', 0x5f594e);
        for (let k = k0 + 1; k < r.k1; k += 2.2) place(k, fh + 2.41, 0.07, 0.12, 0.06, 'paint', 0x3d3933);
      }
      return;
    }
    const height = wh - fh;
    const stone = tex === 'sandstone';
    if (stone) place(mid, fh, len, 0.42, 0.05, 'trim', shade(tint, 0.9), { solid: true });
    else {
      // Podmurówka z ciosów: trzy warstwy wyrównane do siatki tekstury.
      place(mid, fh, len, 1.2, 0.06, 'sandstone', blend(tint, 0xe6d2a8, 0.7), { solid: true });
      place(mid, fh + 1.2, len, 0.09, 0.1, 'trim', pale, { solid: true });
    }
    place(mid, wh - 0.52, len, 0.16, 0.1, 'trim', pale);
    if (height > 6 && len >= 2) place(mid, fh + 3.22, len, 0.12, 0.075, 'trim', pale);
    if (stone && len >= 3) {
      const n = Math.floor(len / 1.5);
      for (let i = 0; i < n; i++) place(k0 + ((i + 0.5) * len) / n, wh, 0.78, 0.55, 0.42, 'sandstone', pale, { offset: -0.34, free: true });
    } else if (!stone && len >= 5 && rng.chance(0.6)) {
      const n = Math.floor(len / 1.05);
      for (let i = 0; i < n; i++) place(k0 + ((i + 0.5) * len) / n, wh - 1.05, 0.15, 0.15, 0.36, 'bark', 0xa07a55);
    }
    if (len < 3.4) return;
    const count = Math.max(1, Math.floor(len / 4.2));
    const step = len / count;
    for (let i = 0; i < count; i++) {
      const along = k0 + step * (i + 0.5) + rng.range(-0.3, 0.3);
      bay(r, along, pale);
      if (i === 0) continue;
      const edge = k0 + step * i;
      if (!r.clear(edge, 0.4)) continue;
      if (stone && i % 2 === 0) place(edge, fh, 0.62, height - 0.5, 0.11, 'trim', shade(tint, 0.98), { solid: true });
      else if (rng.chance(0.2)) {
        place(edge, fh + 0.1, 0.1, height - 0.7, 0.11, 'paint', 0x8a8374);
        for (const y of [0.8, 2.9, 5]) if (fh + y < wh - 0.8) place(edge, fh + y, 0.17, 0.04, 0.13, 'paint', 0x6d675c);
      }
    }
  }

  /** Jedno przęsło: okno albo balkon na piętrze, na dole czasem drzwi lub instalacje. */
  function bay(r: Run, along: number, pale: number): void {
    const { floor: fh, top: wh, place } = r;
    const height = wh - fh;
    // Na niższych ścianach okna siedzą niżej, nad podmurówką.
    const low = height < 6.2;
    const upper = fh + (low ? 2.62 : 3.7);
    const free = r.clear(along, 1.35);
    if (upper + (low ? 1.5 : 1.9) < wh - 0.6 && free && rng.chance(low ? 0.7 : 0.78)) {
      const color = rng.pick(SHUTTERS);
      const balcony = height > 6.4 && rng.chance(0.22);
      const y = balcony ? upper - 0.36 : upper;
      const h = balcony ? 2 : low ? 1.25 : 1.45;
      place(along, y, 1.15, h, 0.04, 'glass', 0xffffff, { fit: true });
      for (const s of [-1, 1]) place(along + s * 0.64, y - 0.05, 0.14, h + 0.1, 0.1, 'trim', pale);
      place(along, y + h, 1.62, 0.17, 0.15, 'trim', pale);
      if (balcony) {
        place(along, y - 0.12, 2.3, 0.13, 0.85, 'trim', pale);
        for (const s of [-0.8, 0.8]) place(along + s, y - 0.4, 0.14, 0.28, 0.5, 'trim', pale);
        for (const [yy, w] of [[0.9, 2.26], [0.08, 2.26]]) place(along, y + yy, w, 0.045, 0.045, 'paint', 0x2f2c29, { offset: 0.78, free: true });
        for (let q = -5; q <= 5; q++) place(along + q * 0.22, y + 0.1, 0.022, 0.82, 0.022, 'paint', 0x2f2c29, { offset: 0.79, free: true });
        for (const s of [-1.12, 1.12]) place(along + s, y + 0.9, 0.045, 0.045, 0.8, 'paint', 0x2f2c29);
        if (rng.chance(0.6)) c.pot(...r.at(along + rng.pick([-0.75, 0.75]), 0.5), y + 0.01, 0.42, rng.pick(CLAY));
      } else {
        place(along, upper - 0.13, 1.62, 0.13, 0.22, 'trim', pale);
        if (rng.chance(0.75)) for (const s of [-1, 1]) place(along + s * 0.99, upper, 0.56, h, 0.08, 'planks', color, { fit: true });
        else if (rng.chance(0.5)) {
          // Krata w oknie.
          for (let q = -2; q <= 2; q++) place(along + q * 0.24, upper, 0.025, h, 0.025, 'paint', 0x2f2c29, { offset: 0.1, free: true });
          place(along, upper + h / 2, 1.16, 0.03, 0.03, 'paint', 0x2f2c29, { offset: 0.1, free: true });
        }
        if (rng.chance(0.2)) c.pot(...r.at(along + rng.pick([-0.3, 0.3]), 0.14), upper, 0.24, rng.pick(CLAY));
      }
    }
    if (rng.chance(0.24) && r.clear(along + 0.9, 1.1) && r.clear(along, 1.3)) {
      const at = along + 0.9;
      place(at, fh, 1.25, 2.25, 0.1, 'planks', rng.pick(SHUTTERS), { fit: true, solid: true });
      for (const s of [-1, 1]) place(at + s * 0.74, fh, 0.24, 2.3, 0.15, 'trim', pale, { solid: true });
      place(at, fh + 2.3, 1.95, 0.26, 0.19, 'trim', pale);
    } else if (rng.chance(0.2) && fh + 3 < wh && !low && r.clear(along + 1.1, 0.7)) {
      place(along + 1.1, fh + 2.5, 0.92, 0.6, 0.42, 'metal', 0xd4d1c6, { fit: true, solid: true });
      place(along + 1.1 + 0.52, fh + 1.3, 0.04, 1.3, 0.05, 'paint', 0x4a463f);
    } else if (rng.chance(0.16) && r.clear(along - 0.9, 0.5)) {
      place(along - 0.9, fh + 1.45, 0.5, 0.7, 0.2, 'metal', 0x9aa08e, { fit: true, solid: true });
      place(along - 0.9, fh + 2.15, 0.05, wh - fh - 2.7, 0.06, 'paint', 0x5a554c);
    }
  }

  function drifts(dir: number, face: number, sgn: number, k0: number, k1: number, fh: number): void {
    const vertical = dir >= 2;
    const up = (['-z', '+z', '-x', '+x'] as RampDir[])[dir];
    for (let k = k0; k < k1 - 0.4; ) {
      const w = Math.min(k1 - k, rng.range(1.2, 3.4));
      const out = rng.range(0.4, 0.95);
      const h = rng.range(0.03, 0.09);
      const a = face, b = face + sgn * out;
      const lo = Math.min(a, b), hi = Math.max(a, b);
      if (vertical) c.drift(lo, k, hi, k + w, fh, h, up);
      else c.drift(k, lo, k + w, hi, fh, h, up);
      k += w * rng.range(0.8, 1.5);
    }
  }
}

/** Mieszanka dwóch kolorów; `k` = udział drugiego. */
export function blend(a: number, b: number, k: number): number {
  const ch = (s: number): number => Math.round(((a >> s) & 255) * (1 - k) + ((b >> s) & 255) * k);
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}

export function shade(hex: number, k: number): number {
  const ch = (s: number): number => Math.min(255, Math.round(((hex >> s) & 255) * k));
  return (ch(16) << 16) | (ch(8) << 8) | ch(0);
}
