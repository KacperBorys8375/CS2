/**
 * Fasada modeli broni: fabryki z katalogu `models/`, pamięć podręczna geometrii i wersja uproszczona do świata.
 * Osie: −Z = przód broni, +Y = góra, +X = prawa strona; jednostki to metry.
 */
import { Box3, BufferGeometry, Group, Mesh, Vector3, type Material, type MeshStandardMaterial } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { isGun } from './WeaponDefs';
import { isKnifeModel, type ModelId } from './Skins';
import type { Team } from '../map/MapData';
import { solveHands, solveItem, unpackHands, type HandSet, type PartGeo } from './models/Grips';
import { HAND_POSES } from './models/HandPoses';
import { HandRig, RELAXED } from './models/Hands';
import type { Kit, Place } from './models/Kit';
import { glassMaterial, glowMaterial, gunMaterial } from './models/Materials';
import { ZONE, type Extent } from './models/Paints';
import { clearMaterial } from './models/Clear';
import { bizon, mp5sd, mp7 } from './models/Compact';
import { decoy } from './models/Decoy';
import { c4, flash, he, kit, molotov, smoke } from './models/Gear';
import { KNIFE_FACTORY } from './models/Knives';
import { awp, nova, ssg08 } from './models/Longs';
import { m249, negev } from './models/Machine';
import { aug, g3sg1, scar20, sg553 } from './models/Scoped';
import { mag7, sawedoff, xm1014 } from './models/Shotguns';
import { ak47, famas, galil, m4a1s, m4a4 } from './models/Rifles';
import { deagle, fiveseven, glock, p250, tec9, usp } from './models/Pistols';
import { ZEUS_BAR, cz75, dualies, p2000, r8, zeus } from './models/Sidearms';
import { mac10, mp9, p90, ump45 } from './models/Smgs';
import type { GripSpec, HoldSpec, ReloadStyle, Spec } from './models/Spec';

export interface WeaponModel {
  /** Części ruchome osobno — na potrzeby animacji viewmodelu. */
  body: Group;
  mag: Group;
  slide: Group;
  /** Rączka napinania albo zawleczka; pusta, gdy broń jej nie ma. */
  extra: Group;
  glass: Group;
  muzzle: Vector3;
  eject: Vector3;
  /** Chwyt prawej ręki i podparcie lewej (układ broni). */
  right: Vector3;
  left: Vector3;
  leftStyle: 'under' | 'cup' | 'none';
  /** Przesunięcie suwadła/zamka przy strzale. */
  travel: number;
  grip: GripSpec;
  hold: HoldSpec | null;
  trigger: [number, number];
  magGrab: [number, number];
  magTilt: number;
  handle: [number, number, number];
  reload: ReloadStyle;
  action: 'auto' | 'bolt' | 'pump';
  /** Karabiny maszynowe: taśma (dziecko grupy `mag`), liczba nabojów w siatce, wylot skrzynki i zawias pokrywy. */
  belt: Mesh | null;
  beltRounds: number;
  beltExit: [number, number];
  hinge: [number, number];
  /** Części dodatkowe i ich miejsce spoczynkowe; widoczna w spoczynku jest najwyżej pierwsza. */
  aux: Group[];
  auxShown: boolean;
  auxAt: Place | null;
  screen: Place | null;
  twin: boolean;
  /** Rozpiętość wzdłuż lufy — do ułożenia malowania. */
  extent: Extent;
}

/** Wszystko, co może leżeć na ziemi; zestawu nikt nie trzyma w dłoniach. */
export type PropId = ModelId | 'kit';

const FACTORY: Record<PropId, (lod: boolean) => Spec> = {
  glock, usp, p250, tec9, fiveseven, deagle, mac10, mp9, ump45, p90, nova, galil, famas, ak47, m4a4, m4a1s, ssg08, awp, he, flash, smoke, molotov, c4, kit, ...KNIFE_FACTORY,
  p2000, dualies, cz75, r8, zeus, decoy, mp7, mp5sd, bizon,
  xm1014, mag7, sawedoff, m249, negev, sg553, aug, g3sg1, scar20,
};

export function weaponMaterials(): Record<'metal' | 'poly' | 'wood', MeshStandardMaterial> {
  const m = gunMaterial();
  return { metal: m, poly: m, wood: m };
}

interface Built {
  spec: Spec;
  geo: PartGeo;
  belt: BufferGeometry | null;
  clear: BufferGeometry | null;
  aux: (BufferGeometry | null)[];
  extent: Extent;
}
const cache = new Map<ModelId, Built>();

function build(id: ModelId): Built {
  let b = cache.get(id);
  if (!b) {
    const spec = FACTORY[id](false);
    const g = (k: Kit): BufferGeometry | null => k.build();
    const geo: PartGeo = { body: g(spec.body), mag: g(spec.mag), slide: g(spec.slide), extra: g(spec.extra), glass: g(spec.glass) };
    const box = new Box3();
    for (const p of [geo.body, geo.slide]) if (p) box.union((p.computeBoundingBox(), p.boundingBox!));
    // Na nożu wzór mierzy samo ostrze: zaczyna się przy jelcu, czyli w zerze układu.
    b = { spec, geo, belt: spec.belt?.build() ?? null, clear: spec.clear?.build() ?? null, aux: (spec.aux ?? []).map(g), extent: isKnifeModel(id) ? { from: 0, len: Math.max(0.05, -box.min.z), zones: ZONE.blade } : { from: -box.max.z, len: box.max.z - box.min.z, zones: mainZones([geo.body, geo.slide]) } };
    cache.set(id, b);
  }
  return b;
}

/** Strefy malowania, które zajmują co najmniej czwartą część malowanej powierzchni broni. */
function mainZones(list: readonly (BufferGeometry | null)[]): number {
  const area = [0, 0];
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  for (const g of list) {
    if (!g) continue;
    const p = g.getAttribute('position'), s = g.getAttribute('surf'), ix = g.index!;
    for (let i = 0; i < ix.count; i += 3) {
      const k = ix.getX(i), zone = Math.round(s.getW(k) * 255) >> 3;
      if (!(zone & (ZONE.body | ZONE.grip))) continue;
      a.fromBufferAttribute(p, k);
      b.fromBufferAttribute(p, ix.getX(i + 1)).sub(a);
      c.fromBufferAttribute(p, ix.getX(i + 2)).sub(a);
      area[zone & ZONE.body ? 0 : 1] += b.cross(c).length();
    }
  }
  const min = (area[0] + area[1]) * 0.25;
  return (area[0] > min ? ZONE.body : 0) | (area[1] > min ? ZONE.grip : 0);
}

const v = (f: number, y: number, x = 0): Vector3 => new Vector3(x, y, -f);

/** Geometria jest współdzielona między wywołaniami; grupy są nowe za każdym razem. */
export function createWeaponModel(id: ModelId): WeaponModel {
  const { spec: s, geo, belt: beltGeo, clear, aux, extent } = build(id);
  const part = (g: BufferGeometry | null, mat: Material): Group => {
    const out = new Group();
    if (g) out.add(new Mesh(g, mat));
    return out;
  };
  const gun = gunMaterial();
  const mag = part(geo.mag, gun);
  const belt = beltGeo && new Mesh(beltGeo.clone(), gun);
  if (belt) mag.add(belt);
  if (clear) mag.add(new Mesh(clear, clearMaterial()));
  const lit = s.glow ? glowMaterial() : gun;
  const more = aux.map((g, i) => {
    const out = part(g, lit);
    for (let n = 1; g && n < (s.copies?.[i] ?? 1); n++) out.add(new Mesh(g, lit));
    out.visible = i === 0 && s.auxShown === true;
    return out;
  });
  if (s.auxAt) placeGroup(more[0], s.auxAt);
  const slide = part(geo.slide, lit), extra = part(geo.extra, lit);
  if (s.screen) {
    placeGroup(slide, s.screen);
    slide.position.x = ZEUS_BAR.x0;
    extra.visible = false;
  }
  return {
    body: part(geo.body, gun), mag, slide, extra, glass: part(geo.glass, glassMaterial()),
    muzzle: v(...s.muzzle), eject: v(...s.eject),
    right: v(s.grip.f, s.grip.y), left: s.hold ? v(s.hold.f, s.hold.y) : v(0, -0.05, -0.1),
    leftStyle: !s.hold ? 'none' : s.hold.type === 'under' ? 'under' : 'cup',
    travel: s.travel, grip: s.grip, hold: s.hold, trigger: s.trigger, magGrab: s.magGrab, magTilt: s.magTilt, handle: s.handle, reload: s.reload, extent,
    action: s.action ?? (s.reload === 'bolt' ? 'bolt' : s.reload === 'shell' ? 'pump' : 'auto'),
    belt, beltRounds: s.beltRounds ?? 0, beltExit: s.beltExit ?? [0, 0], hinge: s.hinge ?? [0, 0],
    aux: more, auxShown: s.auxShown === true, auxAt: s.auxAt ?? null, screen: s.screen ?? null, twin: s.twin === true,
  };
}

/** Ustawia część w miejscu podanym w układzie autorskim. */
export function placeGroup(g: Group, p: Place): void {
  g.position.set(p.x ?? 0, p.y ?? 0, -(p.f ?? 0));
  g.rotation.set(p.pitch ?? 0, -(p.yaw ?? 0), -(p.roll ?? 0));
}

/** Dłonie dopasowane do broni: wynik `fitHands` zapisany w `HandPoses.ts`, bo samo liczenie trwa za długo na start gry. */
export const weaponHands = (id: ModelId): HandSet => unpackHands(HAND_POSES[id]!);

/** Układa dłonie na modelu od zera. Używa tego tylko `tools/bake-hands.mjs` i test zgodności. */
export function fitHands(id: ModelId): HandSet {
  const b = build(id);
  return isGun(id) ? solveHands(b.spec, b.geo, b.aux[0]) : solveItem(isKnifeModel(id) ? 'knife' : id === 'c4' ? id : 'nade', b.spec, b.geo);
}

/** Pojedyncza dłoń w swobodnej pozie. */
export function createHand(side: 1 | -1, team: Team): Group {
  const rig = new HandRig(side, team);
  rig.setPose(RELAXED);
  return rig.group;
}

/** Jedna scalona, uproszczona siatka na broń — do modeli zewnętrznych i przedmiotów na ziemi (instancing). */
const worldCache = new Map<PropId, BufferGeometry>();
export function worldWeaponGeometry(id: PropId): BufferGeometry {
  let g = worldCache.get(id);
  if (!g) {
    const s = FACTORY[id](true);
    // Nabój strzelby pojawia się tylko w dłoni przy ładowaniu.
    const list = [s.body, ...(s.reload === 'shell' ? [] : [s.mag]), s.slide, s.extra, ...(s.belt ? [s.belt] : [])].map((k) => k.build()).filter((x) => x !== null);
    g = mergeGeometries(list, false)!;
    worldCache.set(id, g);
    magazine(id, s);
  }
  return g;
}

/** Sam magazynek (skrzynka z taśmą, bęben) wyśrodkowany w zerze — do wyrzucenia na ziemię. */
const magCache = new Map<PropId, BufferGeometry | null>();
function magazine(id: PropId, s: Spec): BufferGeometry | null {
  const g = s.mag.build();
  g?.center().computeBoundingBox();
  magCache.set(id, g);
  return g;
}
export const worldMagazine = (id: ModelId): BufferGeometry | null => magCache.get(id) ?? magazine(id, FACTORY[id](true));

export function disposeGroup(g: Group): void {
  g.traverse((o) => {
    if (o instanceof Mesh) (o.geometry as BufferGeometry).dispose();
  });
}
