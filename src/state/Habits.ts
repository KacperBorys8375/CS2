/**
 * Nawyki gracza, których uczą się boty: skąd zabija i gdzie ginie, osobno dla mapy, strony i czasu przed bombą albo po niej.
 * To wiedza, jaką miałby żywy przeciwnik — nigdy nie mówi, gdzie gracz stoi teraz.
 */
import type { Vector3 } from 'three';
import type { MapId, Team } from '../map/MapData';

export interface Haunt {
  x: number;
  y: number;
  z: number;
  /** Ile razy gracz się tu przydał, z zapominaniem. */
  w: number;
  /** Nazwa miejsca na mapie. */
  name: string;
}
/** `live` — przed podłożeniem bomby, `post` — po nim. */
export type HabitTime = 'live' | 'post';
export type Habits = Record<string, Haunt[]>;

/** Tyle metrów dzieli miejsca, które boty uważają za osobne. */
const MERGE = 3;
const MAX_W = 8;
const MAX_HAUNTS = 20;
/** Runda bez użycia miejsca: tyle z pamięci zostaje. Po meczu bez niego zostaje mniej niż trzecia część. */
const FADE = 0.95;
const FORGET = 0.2;

export const habitKey = (map: MapId, team: Team, time: HabitTime): string => `${map}:${team}:${time}`;

/** Pewność, że gracz tam wróci, 0–1: po jednym razie ok. 0,3, po trzech 0,6. */
export const sure = (h: Haunt): number => 1 - Math.exp(-h.w / 3);

/** Gracz zabił stąd albo tu zginął. */
export function note(habits: Habits, key: string, pos: Vector3, name: string, w = 1): void {
  const list = (habits[key] ??= []);
  const near = list.find((h) => Math.hypot(h.x - pos.x, h.z - pos.z) < MERGE && Math.abs(h.y - pos.y) < 1.5);
  if (near) {
    // Miejsce przesuwa się tam, gdzie gracz staje najczęściej.
    const k = w / (near.w + w);
    near.x = round(near.x + (pos.x - near.x) * k);
    near.y = round(near.y + (pos.y - near.y) * k);
    near.z = round(near.z + (pos.z - near.z) * k);
    near.w = Math.min(MAX_W, near.w + w);
    if (name) near.name = name;
    return;
  }
  list.push({ x: round(pos.x), y: round(pos.y), z: round(pos.z), w, name });
  if (list.length > MAX_HAUNTS) list.splice(list.reduce((min, h, i) => (h.w < list[min].w ? i : min), 0), 1);
}

/** Minęła runda: nieużywane miejsca blakną. */
export function fade(habits: Habits, key: string): void {
  const list = habits[key];
  if (!list) return;
  for (const h of list) h.w = Math.round(h.w * FADE * 1000) / 1000;
  habits[key] = list.filter((h) => h.w >= FORGET);
}

/** Najmocniejsze nawyki na mapie, do pokazania graczowi. Miejsca o tej samej nazwie liczą się razem. */
export function famous(habits: Habits, map: MapId, team: Team): { name: string; sure: number }[] {
  const by = new Map<string, number>();
  for (const time of ['live', 'post'] as const)
    for (const h of habits[habitKey(map, team, time)] ?? []) if (h.name) by.set(h.name, Math.max(by.get(h.name) ?? 0, sure(h)));
  return [...by].map(([name, s]) => ({ name, sure: s })).sort((a, b) => b.sure - a.sure);
}

export function cleanHabits(raw: unknown): Habits {
  const out: Habits = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, list] of Object.entries(raw)) {
    if (!/^[a-z]+:(T|CT):(live|post)$/.test(key) || !Array.isArray(list)) continue;
    out[key] = list
      .filter((h) => h && [h.x, h.y, h.z, h.w].every(Number.isFinite) && h.w > 0)
      .slice(0, MAX_HAUNTS)
      .map((h) => ({ x: h.x, y: h.y, z: h.z, w: Math.min(MAX_W, h.w), name: typeof h.name === 'string' ? h.name.slice(0, 24) : '' }));
  }
  return out;
}

const round = (v: number): number => Math.round(v * 100) / 100;
