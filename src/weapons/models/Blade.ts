/**
 * Głownie noży. Przekrój jest rozpięty między linią grzbietu a linią ostrza, więc płaz, zbrocze, szlif i krawędź tnąca
 * to osobne płaszczyzny pod prawdziwym kątem — każda łapie światło inaczej.
 */
import { BufferAttribute, BufferGeometry } from 'three';
import type { Kit, P } from './Kit';
import type { Surf } from './Materials';

/** Punkt linii [f, y]; trzecia liczba 1 oznacza ostry narożnik, bez niej krzywa jest gładka. */
export type Pt = readonly [number, number] | readonly [number, number, number];

/** Punkt krzywej Catmulla-Roma na odcinku `i`; narożnik urywa gładkość. */
function spline(p: readonly Pt[], i: number, t: number, closed: boolean, out: [number, number]): void {
  const n = p.length;
  const at = (k: number): Pt => p[closed ? (k + n) % n : Math.min(n - 1, Math.max(0, k))];
  const b = at(i), c = at(i + 1);
  const a = b[2] ? b : at(i - 1), d = c[2] ? c : at(i + 2);
  for (let j = 0; j < 2; j++) {
    const m0 = a === b ? c[j] - b[j] : (c[j] - a[j]) / 2;
    const m1 = c === d ? c[j] - b[j] : (d[j] - b[j]) / 2;
    const t2 = t * t, t3 = t2 * t;
    out[j] = b[j] * (2 * t3 - 3 * t2 + 1) + m0 * (t3 - 2 * t2 + t) + c[j] * (3 * t2 - 2 * t3) + m1 * (t3 - t2);
  }
}

/** Zamknięty obrys z gładkimi krzywymi między narożnikami — do `Kit.prof`. */
export function outline(p: readonly Pt[], steps = 4): P[] {
  const out: P[] = [];
  const q: [number, number] = [0, 0];
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    const n = a[2] && b[2] ? 1 : steps;
    for (let k = 0; k < n; k++) {
      spline(p, i, k / n, true, q);
      out.push(k === 0 && a[2] ? [q[0], q[1]] : [q[0], q[1], -1]);
    }
  }
  return out;
}

/** Przekrój głowni: punkt grzbietu, punkt ostrza i zmiany właściwości, które obowiązują od tego miejsca. */
export interface Row {
  s: readonly [number, number];
  e: readonly [number, number];
  /** Załamanie linii: 's' grzbietu, 'e' ostrza, 'se' obu. */
  c?: 's' | 'e' | 'se';
  /** Gdzie od grzbietu (0) do ostrza (1) zaczyna się szlif. */
  g?: number;
  /** 0 = nieostrzona nasada, 1 = pełny szlif. */
  k?: number;
  /** Mnożnik grubości. */
  t?: number;
  /** Szerokość fałszywego ostrza na grzbiecie, ułamek szerokości. */
  w?: number;
  /** Głębokość zbrocza 0..1. */
  d?: number;
}
export interface Steel {
  flat: Surf;
  grind: Surf;
  edge: Surf;
  spine: Surf;
  groove: Surf;
}
export interface BladeOpts {
  /** Grubość przy grzbiecie. */
  t: number;
  steel: Steel;
  /** Położenie zbrocza między grzbietem a ostrzem. */
  fuller?: readonly [number, number];
  /** Głębokość zbrocza w metrach. */
  depth?: number;
  /** Szerokość krawędzi tnącej w metrach. */
  edge?: number;
  steps?: number;
}

type Num = 'g' | 'k' | 't' | 'w' | 'd';
const BASE: Record<Num, number> = { g: 0.5, k: 1, t: 1, w: 0, d: 0 };
const smooth = (t: number): number => t * t * (3 - 2 * t);

interface Station {
  /** Punkty kolumn od grzbietu do ostrza: [f, y, połowa grubości]. */
  p: [number, number, number][];
  /** Początek nowego gładkiego odcinka: normalne nie sięgają poza niego. */
  cut: boolean;
}

export function blade(kit: Kit, rows: readonly Row[], o: BladeOpts): void {
  const lod = kit.lod;
  const steps = lod ? 2 : (o.steps ?? 6);
  const n = rows.length;
  // Właściwości obowiązują do następnej zmiany.
  const val = {} as Record<Num, number[]>;
  for (const key of Object.keys(BASE) as Num[]) {
    let v = BASE[key];
    val[key] = rows.map((r) => (v = r[key] ?? v));
  }
  const S: Pt[] = rows.map((r) => (r.c?.includes('s') ? [r.s[0], r.s[1], 1] : r.s));
  const E: Pt[] = rows.map((r) => (r.c?.includes('e') ? [r.e[0], r.e[1], 1] : r.e));
  const s: [number, number] = [0, 0], e: [number, number] = [0, 0];
  const [fa, fb] = o.fuller ?? [0.3, 0.3];
  const groove = !lod && o.fuller !== undefined;
  const list: Station[] = [];
  const add = (i: number, t: number, cut: boolean): void => {
    spline(S, i, t, false, s);
    spline(E, i, t, false, e);
    const at = (key: Num): number => val[key][i] + (val[key][i + 1] - val[key][i]) * smooth(t);
    const len = Math.max(1e-5, Math.hypot(e[0] - s[0], e[1] - s[1]));
    const h = (o.t / 2) * at('t');
    const k = at('k');
    const w = at('w');
    const micro = Math.min(0.3, (o.edge ?? 0.0016) / len);
    const chamfer = Math.min(0.2, 0.0005 / len);
    const g = Math.min(1 - micro, 1 - chamfer + (at('g') - 1 + chamfer) * k);
    const top = Math.min(g, Math.max(w, chamfer));
    const cols: [number, number][] = lod
      ? [[0, h], [g, h], [1, h * (1 - k)]]
      : [[0, w > chamfer ? h + (h * 0.22 - h) * Math.min(1, (w - chamfer) / 0.08) : Math.max(0, h - 0.00035)], [top, h]];
    if (groove) {
      const deep = at('d');
      const dep = Math.min(h * 0.75, (o.depth ?? 0.0009) * deep);
      // Końce zbrocza zwężają się do zera, więc płytki rowek nie zostawia plamy innego koloru.
      const mid = (fa + fb) / 2, half = ((fb - fa) / 2) * Math.sqrt(deep);
      const a = Math.max(top, Math.min(g, mid - half)), b = Math.max(a, Math.min(g, mid + half));
      cols.push([a, h], [a + (b - a) * 0.22, h - dep], [a + (b - a) * 0.78, h - dep], [b, h]);
    }
    if (!lod) cols.push([g, h], [Math.max(g, 1 - micro), h + (0.0004 - h) * k], [1, (h - 0.0004) * (1 - k)]);
    list.push({ p: cols.map(([q, x]) => [s[0] + (e[0] - s[0]) * q, s[1] + (e[1] - s[1]) * q, Math.max(0, x)]), cut });
  };
  for (let i = 0; i < n - 1; i++) {
    const straight = S[i][2] && S[i + 1][2] && E[i][2] && E[i + 1][2] && (Object.keys(BASE) as Num[]).every((key) => val[key][i] === val[key][i + 1]);
    const m = straight ? 1 : steps;
    if (i > 0 && rows[i].c) {
      add(i - 1, 1, false);
      add(i, 0, true);
    } else add(i, 0, i === 0);
    for (let q = 1; q < m; q++) add(i, q / m, false);
  }
  add(n - 2, 1, false);

  const cols = list[0].p.length;
  const strip = (surf: Surf, wear: number, from: number, to: number): void => {
    const pos: number[] = [], nor: number[] = [], idx: number[] = [];
    // Kierunek wzdłuż głowni w kolumnie `c`; przy końcach gładkiego odcinka różnica jednostronna.
    const along = (i: number, c: number): [number, number, number] => {
      const a = list[i].cut || i === 0 ? i : i - 1;
      const b = i === list.length - 1 || list[i + 1].cut ? i : i + 1;
      const p = list[a].p[c], q = list[b].p[c];
      return [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
    };
    for (const side of [1, -1]) {
      for (let c = from; c < to; c++) {
        const base = pos.length / 3;
        for (let i = 0; i < list.length; i++) {
          const a = list[i].p[c], b = list[i].p[c + 1];
          let ax = b[0] - a[0], ay = b[1] - a[1], az = b[2] - a[2];
          if (Math.hypot(ax, ay) < 1e-6) {
            // Czubek i nieużywane kolumny: kierunek w poprzek z sąsiedniego przekroju.
            const q = list[Math.max(0, i - 1)].p;
            [ax, ay, az] = [q[c + 1][0] - q[c][0], q[c + 1][1] - q[c][1], q[c + 1][2] - q[c][2]];
          }
          for (const k of [c, c + 1]) {
            const p = list[i].p[k];
            const [tf, ty, tx] = along(i, k);
            // Iloczyn wektorowy (wzdłuż × w poprzek), zwrócony na zewnątrz.
            let nf = ty * az - tx * ay, ny = tx * ax - tf * az, nx = tf * ay - ty * ax;
            const l = Math.hypot(nf, ny, nx) || 1;
            const sg = nx < 0 ? -1 : 1;
            nf *= sg / l;
            ny *= sg / l;
            nx = l === 1 && nx === 0 ? 1 : (nx * sg) / l;
            pos.push(side * p[2], p[1], -p[0]);
            nor.push(side * nx, ny, -nf);
          }
        }
        for (let i = 0; i < list.length - 1; i++) {
          if (list[i + 1].cut) continue;
          const a = base + i * 2;
          if (side > 0) idx.push(a, a + 1, a + 3, a, a + 3, a + 2);
          else idx.push(a, a + 3, a + 1, a, a + 2, a + 3);
        }
      }
    }
    emit(kit, pos, nor, idx, surf, wear);
  };
  const { flat, grind, edge, spine, groove: dark } = o.steel;
  if (lod) {
    strip(flat, 0.5, 0, 1);
    strip(grind, 0.5, 1, 2);
  } else {
    strip(grind, 0.5, 0, 1);
    if (groove) {
      strip(flat, 0.5, 1, 2);
      strip(dark, 0.42, 2, 5);
      strip(flat, 0.5, 5, 6);
    } else strip(flat, 0.5, 1, 2);
    strip(grind, 0.5, cols - 3, cols - 2);
    strip(edge, 0.5, cols - 2, cols - 1);
  }
  // Grzbiet, spód nieostrzonej nasady i denko.
  const pos: number[] = [], nor: number[] = [], idx: number[] = [];
  for (const [c, up] of [[0, 1], [cols - 1, -1]] as const) {
    const base = pos.length / 3;
    for (let i = 0; i < list.length; i++) {
      const a = list[i].cut || i === 0 ? i : i - 1;
      const b = i === list.length - 1 || list[i + 1].cut ? i : i + 1;
      const p = list[i].p[c];
      const tf = list[b].p[c][0] - list[a].p[c][0], ty = list[b].p[c][1] - list[a].p[c][1];
      const l = Math.hypot(tf, ty) || 1;
      for (const x of [p[2], -p[2]]) {
        pos.push(x, p[1], -p[0]);
        nor.push(0, (up * tf) / l, (up * ty) / l);
      }
    }
    for (let i = 0; i < list.length - 1; i++) {
      if (list[i + 1].cut || (list[i].p[c][2] < 1e-6 && list[i + 1].p[c][2] < 1e-6)) continue;
      const a = base + i * 2;
      if (up > 0) idx.push(a, a + 2, a + 3, a, a + 3, a + 1);
      else idx.push(a, a + 3, a + 2, a, a + 1, a + 3);
    }
  }
  const base = pos.length / 3;
  for (const p of list[0].p)
    for (const x of [p[2], -p[2]]) {
      pos.push(x, p[1], -p[0]);
      nor.push(0, 0, 1);
    }
  for (let c = 0; c < cols - 1; c++) idx.push(base + c * 2, base + c * 2 + 1, base + c * 2 + 3, base + c * 2, base + c * 2 + 3, base + c * 2 + 2);
  emit(kit, pos, nor, idx, spine, 0.5);
}

function emit(kit: Kit, pos: number[], nor: number[], idx: number[], s: Surf, wear: number): void {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3));
  g.setIndex(idx);
  kit.raw(g, s, wear);
}
