/**
 * Fala uderzeniowa bomby, jak w CS2 od lipca 2026: rozchodzi się po mapie z ograniczoną prędkością,
 * skręca w korytarze i słabnie z długością drogi, a przez ściany nie przechodzi. Pancerz przed nią nie chroni.
 */
import { Vector3 } from 'three';
import { NAV_CELL, type NavGrid } from '../map/NavGrid';

/** Metry drogi na sekundę. */
export const BLAST_SPEED = 32;
/** Do tylu metrów drogi zabija zdrowego gracza, a dalej słabnie do zera. */
export const BLAST_LETHAL = 22;
export const BLAST_REACH = 42;
const CENTER = 255;
/** Koszt kroku prosto i na ukos; 5 jednostek to jedna komórka. */
const STRAIGHT = 5;
const DIAGONAL = 7;
const LIMIT = Math.ceil((BLAST_REACH / NAV_CELL) * STRAIGHT);
const FAR = 65535;

export function blastDamage(path: number): number {
  if (path >= BLAST_REACH) return 0;
  if (path <= BLAST_LETHAL) return CENTER - (CENTER - 100) * (path / BLAST_LETHAL);
  return (100 * (BLAST_REACH - path)) / (BLAST_REACH - BLAST_LETHAL);
}

/** Miejsce, przez które przechodzi czoło fali: kierunek poziomy i droga od bomby w metrach. */
export interface WavePoint {
  pos: Vector3;
  dx: number;
  dz: number;
  path: number;
}
/** Co ile komórek siatki pokazujemy falę (2,5 m). */
const WAVE_GAP = 5;

export class Blast {
  /** Droga fali od bomby do każdej komórki siatki. */
  private readonly cost: Uint16Array;

  constructor(private readonly nav: NavGrid, readonly from: Vector3) {
    const { w, h, walkable } = nav;
    const cost = (this.cost = new Uint16Array(w * h).fill(FAR));
    const start = nav.nearest(from.x, from.z, from.y);
    if (start < 0) return;
    // Kolejka kubełkowa: koszty są małymi liczbami całkowitymi, więc kopiec nie jest potrzebny.
    const buckets: number[][] = Array.from({ length: DIAGONAL + 1 }, () => []);
    cost[start] = 0;
    buckets[0].push(start);
    let left = 1;
    for (let c = 0; left > 0 && c <= LIMIT; c++) {
      const b = buckets[c % buckets.length];
      while (b.length) {
        const i = b.pop()!;
        left--;
        if (cost[i] !== c) continue;
        const x = i % w;
        const z = (i - x) / w;
        for (let dz = -1; dz <= 1; dz++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const nz = z + dz;
            if ((!dx && !dz) || nx < 0 || nz < 0 || nx >= w || nz >= h) continue;
            const j = nz * w + nx;
            if (!walkable[j] || (dx && dz && (!walkable[z * w + nx] || !walkable[nz * w + x]))) continue;
            const n = c + (dx && dz ? DIAGONAL : STRAIGHT);
            if (n >= cost[j]) continue;
            cost[j] = n;
            buckets[n % buckets.length].push(j);
            left++;
          }
        }
      }
    }
  }

  /** Punkty na drodze fali od najbliższych; tylko dla obrazu. */
  wave(): WavePoint[] {
    const { cost, nav: { w, h } } = this;
    const at = (x: number, z: number, or: number): number => (x < 0 || z < 0 || x >= w || z >= h || cost[z * w + x] === FAR ? or : cost[z * w + x]);
    const out: WavePoint[] = [];
    for (let z = 0; z < h; z += WAVE_GAP) {
      // Co drugi rząd przesunięty o pół odstępu, żeby pył nie układał się w kratę.
      for (let x = (z / WAVE_GAP) % 2 ? 2 : 0; x < w; x += WAVE_GAP) {
        const i = z * w + x, c = cost[i], path = (c / STRAIGHT) * NAV_CELL;
        if (c === FAR || path > BLAST_REACH) continue;
        const dx = at(x + 2, z, c) - at(x - 2, z, c), dz = at(x, z + 2, c) - at(x, z - 2, c);
        const len = Math.hypot(dx, dz) || 1;
        out.push({ pos: this.nav.centerOf(i, new Vector3()), dx: dx / len, dz: dz / len, path });
      }
    }
    return out.sort((a, b) => a.path - b.path);
  }

  /** Najlepsze schronienie przed tą falą dla kogoś, kto stoi w `from` i zdąży przebiec `reach` metrów. */
  refuge(from: Vector3, reach: number, out: Vector3): Vector3 {
    const { nav, cost } = this;
    // Ta sama siatka policzona od uciekającego daje mu prawdziwą długość drogi, a nie linię prostą.
    const way = new Blast(nav, from).cost;
    let best = Infinity;
    out.copy(from);
    for (let z = 0; z < nav.h; z += 2)
      for (let x = z % 4 ? 1 : 0; x < nav.w; x += 2) {
        const i = z * nav.w + x;
        const run = way[i] === FAR ? Infinity : (way[i] / STRAIGHT) * NAV_CELL;
        if (run > reach) continue;
        const score = run + 2 * (cost[i] === FAR ? 0 : blastDamage((cost[i] / STRAIGHT) * NAV_CELL));
        if (score >= best) continue;
        best = score;
        nav.centerOf(i, out);
      }
    return out;
  }

  /** Metry drogi fali do tego miejsca; `Infinity`, gdy nie dociera. */
  pathTo(p: Vector3): number {
    const i = this.nav.nearest(p.x, p.z, p.y);
    return i < 0 || this.cost[i] === FAR ? Infinity : (this.cost[i] / STRAIGHT) * NAV_CELL;
  }
}
