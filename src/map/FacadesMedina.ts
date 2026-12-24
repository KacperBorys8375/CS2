/** Elewacje Medyny: malowana lamperia, okna i drzwi z łukiem w jasnej ramie, wykusze z drewnianą kratą i schodkowe blanki. */
import { blend, shade, type Run } from './Facades';

const DOORS = [0x3f7f8a, 0x5a7f5f, 0x8a5a3a, 0x9a7436];
const TEAL = 0x5a9298;

export function medinaFacade(r: Run): void {
  const { k0, mid, len, floor: fh, top: wh, tint, tex, place, rng } = r;
  const pale = blend(tint, 0xfff4de, 0.75);
  const stone = tex === 'sandstone';
  if (r.indoor) {
    // Wnętrza mają kafle do wysokości pasa: jasne tło, na którym widać sylwetkę.
    place(mid, fh, len, 1.05, 0.05, 'tile', blend(tint, 0xbfd6d2, 0.6), { solid: true });
    place(mid, fh + 1.05, len, 0.08, 0.07, 'trim', pale, { solid: true });
    return;
  }
  const height = wh - fh;
  if (stone) place(mid, fh, len, 0.42, 0.05, 'trim', shade(tint, 0.9), { solid: true });
  else {
    // Lamperia w barwie muru, tylko odrobinę ciemniejsza: tło nie może konkurować z postacią.
    place(mid, fh, len, 1.2, 0.04, 'plaster', shade(tint, 0.84), { solid: true });
    place(mid, fh + 1.2, len, 0.07, 0.06, 'paint', blend(TEAL, tint, 0.45), { solid: true });
  }
  place(mid, wh - 0.34, len, 0.36, 0.2, 'trim', pale);
  if (height > 5.4 && len >= 3) place(mid, wh - 0.86, len, 0.3, 0.05, 'tile', blend(TEAL, tint, 0.3));
  if (!stone && len >= 3) {
    const n = Math.floor(len / 1.6);
    for (let i = 0; i < n; i++) {
      const at = k0 + ((i + 0.5) * len) / n;
      place(at, wh, 0.84, 0.32, 0.36, 'trim', pale, { offset: -0.3, free: true });
      place(at, wh + 0.32, 0.42, 0.28, 0.36, 'trim', pale, { offset: -0.3, free: true });
    }
  }
  if (len < 3.4) return;
  const count = Math.max(1, Math.floor(len / 4.6));
  const step = len / count;
  for (let i = 0; i < count; i++) {
    const along = k0 + step * (i + 0.5) + rng.range(-0.25, 0.25);
    window(r, along, pale);
    const door = along + rng.pick([-0.5, 0.5]);
    if (rng.chance(0.26) && r.clear(door, 1.2) && door - k0 > 1 && r.k1 - door > 1) {
      const color = rng.pick(DOORS);
      place(door, fh, 1.8, 2.86, 0.07, 'trim', pale, { solid: true });
      place(door, fh, 1.16, 2, 0.1, 'planks', color, { fit: true, solid: true });
      arch(r, door, fh + 2, 1.16, 'planks', color, 0.1);
    }
  }
}

/** Schodkowy łuk nad otworem o szerokości `w`. */
function arch(r: Run, along: number, y: number, w: number, tex: 'planks' | 'glass', color: number, depth: number): void {
  for (const [q, k, h] of [[0, 0.88, 0.17], [0.17, 0.66, 0.15], [0.32, 0.34, 0.12]]) r.place(along, y + q, w * k, h, depth, tex, color, { fit: tex === 'glass' });
}

function window(r: Run, along: number, pale: number): void {
  const { floor: fh, top: wh, place, rng } = r;
  const low = wh - fh < 6.4;
  const y = fh + (low ? 2.75 : 3.6);
  if (y + 2.1 > wh - 0.8 || !r.clear(along, 1.2) || !rng.chance(0.78)) return;
  if (!low && rng.chance(0.24)) {
    // Wykusz z kratą.
    place(along, y - 0.1, 1.5, 0.14, 0.52, 'trim', pale);
    place(along, y + 0.04, 1.34, 1.5, 0.44, 'planks', 0x8a6242, { fit: true });
    for (const q of [-0.45, 0, 0.45]) place(along + q, y + 0.2, 0.05, 1.18, 0.48, 'bark', 0x6f4c32);
    place(along, y + 0.76, 1.36, 0.05, 0.48, 'bark', 0x6f4c32);
    place(along, y + 1.54, 1.56, 0.14, 0.54, 'trim', pale);
    return;
  }
  place(along, y - 0.12, 1.42, 1.98, 0.06, 'trim', pale);
  place(along, y - 0.14, 1.5, 0.1, 0.16, 'trim', pale);
  place(along, y, 0.86, 1.12, 0.09, 'glass', 0xffffff, { fit: true });
  arch(r, along, y + 1.12, 0.86, 'glass', 0xffffff, 0.09);
  if (rng.chance(0.55)) {
    for (let q = -1; q <= 1; q++) place(along + q * 0.24, y, 0.025, 1.3, 0.025, 'paint', 0x3a3632, { offset: 0.1, free: true });
    for (const q of [0.38, 0.8]) place(along, y + q, 0.88, 0.025, 0.025, 'paint', 0x3a3632, { offset: 0.1, free: true });
  }
}
