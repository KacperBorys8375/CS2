/** Elewacje portowe: ceglane magazyny z oknami przemysłowymi, hale z blachy falistej i betonowe mury. */
import { shade, type Run } from './Facades';

const RUST = [0x7d8f98, 0x9a6a4c, 0x6f8a6a, 0xb08a3c];
const STEEL = 0x4a4a48;

export function portFacade(r: Run): void {
  if (r.indoor) hall(r);
  else if (r.tex === 'container') sheet(r);
  else if (r.tex === 'brick') brick(r);
  else concrete(r);
}

/** Wnętrze hali: betonowy cokół, żółty pas ostrzegawczy, korytko z kablami i słupy konstrukcji. */
function hall(r: Run): void {
  const { mid, len, floor: f, k0, k1, place } = r;
  place(mid, f, len, 0.5, 0.06, 'concrete', 0xb8b2a4, { solid: true });
  if (len < 3) return;
  place(mid, f + 1.15, len, 0.1, 0.02, 'paint', 0xc9992e);
  place(mid, f + 3.05, len, 0.09, 0.16, 'metal', 0x8a8c88);
  for (let k = k0 + 1.4; k < k1 - 0.5; k += 4) {
    if (!r.clear(k, 0.5)) continue;
    place(k, f, 0.24, 4.9, 0.2, 'paint', 0x5f6f74, { solid: true });
    place(k, f, 0.4, 0.14, 0.3, 'paint', STEEL);
  }
  for (let k = k0 + 3.4; k < k1 - 1.6; k += 4)
    if (r.rng.chance(0.4) && r.clear(k, 0.6)) {
      place(k, f + 1.3, 0.6, 0.8, 0.2, 'metal', 0x9aa08e, { fit: true, solid: true });
      place(k, f + 2.1, 0.06, 0.95, 0.06, 'paint', STEEL);
    }
}

/** Blacha falista na stalowej ramie, na górze pas okien. */
function sheet(r: Run): void {
  const { mid, len, floor: f, top, k0, k1, tint, place } = r;
  const dark = shade(tint, 0.62);
  place(mid, f, len, 0.6, 0.08, 'concrete', 0xc4bdae, { solid: true });
  place(mid, top - 0.3, len, 0.34, 0.16, 'paint', dark);
  if (len < 2) return;
  const n = Math.max(1, Math.round(len / 3.4));
  const step = len / n;
  for (let i = 0; i <= n; i++) {
    const k = Math.min(k1 - 0.1, Math.max(k0 + 0.1, k0 + i * step));
    if (r.clear(k, 0.2)) place(k, f, 0.2, top - f - 0.2, 0.12, 'paint', dark, { solid: true });
  }
  for (let i = 0; i < n; i++) {
    const a = k0 + (i + 0.5) * step;
    if (top - f > 5 && step > 2.2 && r.clear(a, 1)) {
      for (const s of [-0.62, 0.62]) place(a + s, top - 1.7, 1.18, 1.05, 0.05, 'glass', 0xffffff, { fit: true });
      place(a, top - 1.8, 2.6, 0.1, 0.12, 'paint', dark);
    }
    if (r.rng.chance(0.3) && r.clear(a, 1.4) && step > 2.8) gate(r, a, 2.4, 2.7);
    else if (r.rng.chance(0.3) && r.clear(a, 0.6)) vent(r, a);
  }
}

/** Ceglany magazyn: pilastry, wysokie okna w stalowych ramach, bramy rolowane i rury. */
function brick(r: Run): void {
  const { mid, len, floor: f, top, k0, tint, place } = r;
  const height = top - f;
  place(mid, f, len, 0.7, 0.07, 'concrete', 0xbfb7a6, { solid: true });
  place(mid, f + 0.7, len, 0.08, 0.11, 'trim', 0xd8d0c0, { solid: true });
  place(mid, top - 0.34, len, 0.36, 0.18, 'concrete', 0xc8c0b0);
  place(mid, top - 0.62, len, 0.14, 0.1, 'brick', shade(tint, 0.9));
  if (len < 3) return;
  const n = Math.max(1, Math.round(len / 4));
  const step = len / n;
  for (let i = 1; i < n; i++)
    if (r.clear(k0 + i * step, 0.4)) place(k0 + i * step, f, 0.5, height - 0.4, 0.14, 'brick', shade(tint, 0.96), { solid: true });
  for (let i = 0; i < n; i++) {
    const a = k0 + (i + 0.5) * step;
    const y = f + 2.35;
    const door = r.rng.chance(0.3) && r.clear(a, 1.5);
    if (door) gate(r, a, 2.3, 2.6);
    else if (height > 5 && r.clear(a, 1.3)) {
      // Okno przemysłowe: cztery kwatery, parapet i nadproże.
      const h = Math.min(2.5, height - 3.5) / 2;
      for (const s of [-0.56, 0.56]) for (const q of [0, 1]) place(a + s, y + q * h, 1.08, h - 0.05, 0.04, 'glass', 0xffffff, { fit: true });
      for (const s of [-1.14, 0, 1.14]) place(a + s, y - 0.03, 0.07, h * 2 + 0.06, 0.09, 'paint', STEEL);
      place(a, y - 0.14, 2.6, 0.12, 0.2, 'concrete', 0xd0c8b8);
      place(a, y + h * 2, 2.6, 0.24, 0.1, 'trim', 0xd8d0c0);
    }
    if (!door && r.rng.chance(0.35) && r.clear(a + 0.4, 0.7)) vent(r, a + 0.4);
    if (r.rng.chance(0.35) && r.clear(a - step * 0.42, 0.3)) {
      place(a - step * 0.42, f + 0.1, 0.12, height - 0.5, 0.13, 'paint', 0x6a7472);
      for (const q of [0.9, 2.8]) place(a - step * 0.42, f + q, 0.2, 0.05, 0.15, 'paint', STEEL);
    }
  }
}

function concrete(r: Run): void {
  const { mid, len, floor: f, top, k0, place } = r;
  place(mid, f, len, 0.3, 0.05, 'concrete', 0xa8a294, { solid: true });
  place(mid, top - 0.2, len, 0.22, 0.12, 'concrete', 0xd8d2c4);
  if (len < 3) return;
  const n = Math.max(1, Math.round(len / 3));
  for (let i = 0; i <= n; i++) {
    const k = k0 + (i * len) / n;
    if (k > k0 + 0.3 && k < r.k1 - 0.3 && r.clear(k, 0.2)) place(k, f + 0.3, 0.16, top - f - 0.5, 0.05, 'trim', 0xc4bcac);
  }
}

/** Brama rolowana z ramą i pasem ostrzegawczym. */
function gate(r: Run, a: number, w: number, h: number): void {
  const { floor: f, place } = r;
  place(a, f, w, h, 0.08, 'container', r.rng.pick(RUST), { solid: true });
  for (const s of [-1, 1]) place(a + s * (w / 2 + 0.09), f, 0.18, h + 0.1, 0.15, 'paint', 0xb98a2c, { solid: true });
  place(a, f + h, w + 0.36, 0.34, 0.26, 'paint', 0x5a6264, { solid: true });
  place(a, f + 0.02, w - 0.1, 0.1, 0.11, 'paint', STEEL);
}

function vent(r: Run, a: number): void {
  r.place(a, r.floor + 1.5, 0.55, 0.75, 0.22, 'metal', r.rng.pick([0xc9992e, 0x9aa08e, 0x7d8f98]), { fit: true, solid: true });
  r.place(a, r.floor + 2.25, 0.06, Math.max(0.2, r.top - r.floor - 2.8), 0.06, 'paint', STEEL);
}
