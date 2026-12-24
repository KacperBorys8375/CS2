/**
 * Opis logiczny mapy: kolizje, strefy, wiedza botów i lista prymitywów wizualnych, oraz rejestr map.
 * Nic tu nie dotyka DOM ani WebGL, więc symulacje meczów działają też w Node.
 * Mapy budują pliki w `maps/` narzędziami z `MapKit`.
 */
import type { Vector3 } from 'three';
import type { CollisionWorld, RampDir } from '../physics/CollisionWorld';
import type { NadeId } from '../weapons/WeaponDefs';
import { buildArena } from './maps/arena';
import { buildMedyna } from './maps/medyna';
import { buildPiaskowiec } from './maps/piaskowiec';

export { MAP_SIZE } from './MapKit';

export type TexName =
  | 'sand'
  | 'sandstone'
  | 'brick'
  | 'plaster'
  | 'concrete'
  | 'tile'
  | 'wood'
  | 'planks'
  | 'metal'
  | 'container'
  | 'cloth'
  | 'glass'
  | 'trim'
  | 'paint'
  | 'bark';

export interface VisBox {
  center: Vector3;
  half: Vector3;
  yaw: number;
  tex: TexName;
  tint: number;
  /** Tekstura rozciągnięta na ścianę (skrzynie) zamiast mapowania światowego. */
  fit?: boolean;
  /** Niewidoczne ścianki (bity: +x, −x, +z, −z, góra, dół). */
  hide?: number;
}

export interface VisRamp {
  min: Vector3;
  max: Vector3;
  dir: RampDir;
  tex: TexName;
  tint: number;
}

export interface VisCylinder {
  base: Vector3;
  radius: number;
  height: number;
  tex: TexName;
  tint: number;
}

export type PropKind =
  | 'truck' | 'palm' | 'awning' | 'sandbags' | 'lamp' | 'wire' | 'arch'
  // Drobny detal z PropMeshes.ts.
  | 'well' | 'pot' | 'bush' | 'pallet' | 'stall' | 'cart' | 'bench' | 'laundry' | 'cable' | 'banner' | 'rubble' | 'tires' | 'forklift' | 'bollard' | 'railing' | 'ladder' | 'pipe' | 'cone'
  | 'ship';
export interface VisProp {
  kind: PropKind;
  pos: Vector3;
  yaw: number;
  size: Vector3;
  tint: number;
  tex?: TexName;
}

/**
 * `spray` — farba na ścianie, `floor` — oznaczenie na podłodze, `board` — szyld z tłem, `stripes` — ukośne pasy, `line` — malowana linia,
 * `rug` — dywan, `poster` — plakat. Zabrudzenia: `stain` — olej, `leak` — zaciek na murze, `tracks` — ślady opon; ich `text` to numer wariantu.
 */
export type SignStyle = 'spray' | 'floor' | 'board' | 'stripes' | 'line' | 'rug' | 'poster' | 'stain' | 'leak' | 'tracks';
export interface Sign {
  text: string;
  pos: Vector3;
  yaw: number;
  width: number;
  height: number;
  /** Leży na podłodze. */
  flat?: boolean;
  style?: SignStyle;
  color?: number;
  back?: number;
}

export type Team = 'T' | 'CT';
export type SiteId = 'A' | 'B';

export interface Rect {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export interface Spawn {
  pos: Vector3;
  yaw: number;
}

export interface Spot {
  id: string;
  area: 'A' | 'B' | 'MID';
  /** hold = obrona CT, post = pilnowanie podłożonej bomby przez T. */
  use: ('hold' | 'post')[];
  pos: Vector3;
  look: Vector3[];
  crouch: boolean;
  /** Długa linia strzału — priorytet dla AWP. */
  sniper: boolean;
  /** Pozycja tylko dla snajpera. */
  sniperOnly: boolean;
}

export interface Callout extends Rect {
  name: string;
}

export type Area = Spot['area'];

/** Plan ataku T. */
export interface Strategy {
  name: string;
  site: SiteId;
  /** Trasy przydzielane kolejnym botom (cyklicznie). */
  routes: string[];
  /** Najpóźniejszy moment wejścia na site (s od startu rundy). */
  executeAt: [number, number];
  weight: number;
  /** Waga w rundzie z pełnym zakupem (domyślnie taka sama). */
  full?: number;
}

/** Wiedza taktyczna botów o mapie. */
export interface Tactics {
  strategies: Strategy[];
  /** Indeks punktu trasy, na którym grupa czeka na sygnał do wejścia. */
  staging: Record<string, number>;
  /** Układy obrony CT: obszar kolejnych zawodników. */
  defence: Area[][];
  /** Prostokąty obszarów (współrzędne świata) — skąd dobiega hałas i gdzie jest gorąco. */
  areas: Partial<Record<Area, Rect>>;
}

/** Granat taktyczny bota: stojąc blisko `from`, rzuca w `to`. Bez `kind` wybiera to, co ma. */
export interface NadeSpot {
  id: string;
  from: Vector3;
  to: Vector3;
  kind?: NadeId;
  /** Domyślnie T przy wejściu; CT rzucają, gdy rywale napierają na bombsite `site`. */
  team?: Team;
  site?: SiteId;
}

/** Rzut do nauki na strzelnicy: stań w `from`, spójrz (yaw, pitch) i rzuć. Siła `power`: 1 — lewy przycisk, 0,3 — prawy (podrzut), 0,62 — oba naraz. */
export interface Lineup {
  name: string;
  kind: NadeId;
  from: Vector3;
  yaw: number;
  pitch: number;
  power: number;
  /** Tu granat się zatrzyma albo pęknie. */
  target: Vector3;
  site: SiteId;
  /** Na co patrzeć i po co ten rzut. */
  tip: string;
}

/** Ujęcie kamery w menu: skąd, dokąd, na co patrzy na początku i na końcu — [x, y, z] we współrzędnych planu. */
export type CameraShot = [number[], number[], number[], number[]];

/** Otoczenie poza grywalnym terenem i styl elewacji. */
export type Theme = 'town' | 'port' | 'medina';

export type MapId = 'piaskowiec' | 'arena' | 'medyna';
export const MAPS: Record<MapId, { id: MapId; name: string; desc: string }> = {
  piaskowiec: { id: 'piaskowiec', name: 'Piaskowiec', desc: 'Pełna mapa 5 na 5: dwa bombsite’y, mid, long, short i tunele' },
  medyna: { id: 'medyna', name: 'Medyna', desc: 'Pełna mapa 5 na 5: rampa i pałac na A, apartamenty i kładka na B, snajperskie okno na midzie' },
  arena: { id: 'arena', name: 'Arena', desc: 'Mała mapa z jednym bombsite’em: pojedynki, 2 na 2 i szybkie tryby' },
};
export const MAP_IDS = Object.keys(MAPS) as MapId[];

export interface MapDef {
  id: MapId;
  name: string;
  theme: Theme;
  /** Bombsite’y w użyciu; mała mapa ma tylko A (pole `sites.B` leży wtedy poza planszą). */
  siteIds: readonly SiteId[];
  tactics: Tactics;
  collision: CollisionWorld;
  boxes: VisBox[];
  ramps: VisRamp[];
  cylinders: VisCylinder[];
  props: VisProp[];
  signs: Sign[];
  spawns: Record<Team, Spawn[]>;
  /** Rozrzucone miejsca odradzania dla trybów, w których wraca się do gry w trakcie rundy. */
  respawns: Spawn[];
  /** Miejsce, w którym drużyna staje w rzędzie na prezentacji i podium: środek rzędu i strona, w którą patrzy. */
  parade: Record<Team, Spawn>;
  /** Miejsce agenta na ekranie startowym; kamera stoi przed nim i widzi to, co za plecami. */
  vista: Spawn;
  /** Odbijanie: miejsca startu CT przy każdym bombsite’cie, w grupach po cztery — każda grupa to inna strona natarcia. */
  retakes: Partial<Record<SiteId, Spawn[][]>>;
  buyZones: Record<Team, Rect>;
  sites: Record<SiteId, Rect>;
  plantSpots: Record<SiteId, Vector3[]>;
  spots: Spot[];
  callouts: Callout[];
  routes: Record<string, Vector3[]>;
  /** Granaty taktyczne botów. */
  nades: NadeSpot[];
  /** Popularne rzuty do nauki. */
  lineups: Lineup[];
  shots: CameraShot[];
  roofed: Rect[];
  bounds: Rect;
  /** Obrys grywalnego terenu — tyle pokazuje pełny radar. */
  view: Rect;
  /** Wysokość podłogi z uwzględnieniem ramp i schodów. */
  groundAt(x: number, z: number): number;
  isOpen(x: number, z: number): boolean;
}

const BUILD: Record<MapId, () => MapDef> = { piaskowiec: buildPiaskowiec, medyna: buildMedyna, arena: buildArena };
/** Buduje mapę o podanym identyfikatorze. */
export function buildMap(id: MapId = 'piaskowiec'): MapDef {
  return BUILD[id]();
}

/** Nazwa lokalizacji do HUD-u i komunikatów. */
export function calloutAt(map: MapDef, x: number, z: number): string {
  for (const c of map.callouts) if (x >= c.x0 && x < c.x1 && z >= c.z0 && z < c.z1) return c.name;
  return '';
}

export function inRect(r: Rect, x: number, z: number): boolean {
  return x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1;
}
