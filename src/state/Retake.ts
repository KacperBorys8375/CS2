/** Odbijanie: bomba tyka od pierwszej sekundy. Karty wyposażenia zamiast sklepu i rozstawienie obu drużyn. */
import type { Vector3 } from 'three';
import { yawTo, type Rng } from '../engine/math';
import type { MapDef, SiteId, Spawn, Spot, Team } from '../map/MapData';
import { SOLID_SIGHT } from '../physics/CollisionWorld';
import { GUNS, startPistol, type GunId, type NadeId } from '../weapons/WeaponDefs';
import { createArms, freshGun, type Combatant } from './Combatant';

export type Tier = 'pistol' | 'light' | 'full';

/** Karta: komplet broni i granatów na jedną rundę. */
export interface Kit {
  tier: Tier;
  name: string;
  guns: Record<Team, readonly GunId[]>;
  nades: readonly NadeId[];
  helmet: boolean;
  /** Najwyżej jeden bot w drużynie bierze taką kartę. */
  sniper?: boolean;
}

const both = (...ids: GunId[]): Kit['guns'] => ({ T: ids, CT: ids });
const sides = (T: GunId[], CT: GunId[]): Kit['guns'] => ({ T, CT });

/** Pierwsza karta każdej puli jest zawsze w ofercie. Numery idą przez sieć, więc nowe karty dopisuj na końcu. */
export const KITS: readonly Kit[] = [
  { tier: 'pistol', name: 'Pistolet startowy', guns: sides(['glock'], ['usp']), nades: ['flash', 'smoke'], helmet: false },
  { tier: 'pistol', name: 'Szybki ogień', guns: sides(['tec9'], ['fiveseven']), nades: ['flash'], helmet: false },
  { tier: 'pistol', name: 'Jeden strzał', guns: both('deagle'), nades: [], helmet: false },
  { tier: 'pistol', name: 'Dwie lufy', guns: both('dualies'), nades: ['he'], helmet: false },
  { tier: 'light', name: 'Szturm z bliska', guns: sides(['mac10', 'tec9'], ['mp9', 'fiveseven']), nades: ['flash', 'smoke'], helmet: true },
  { tier: 'light', name: 'Tani karabin', guns: sides(['galil', 'glock'], ['famas', 'usp']), nades: ['he'], helmet: true },
  { tier: 'light', name: 'Lekki snajper', guns: both('ssg08', 'p250'), nades: ['flash'], helmet: true, sniper: true },
  { tier: 'light', name: 'Strzelba', guns: both('xm1014', 'p250'), nades: ['flash', 'flash'], helmet: true },
  { tier: 'full', name: 'Karabin', guns: sides(['ak47', 'glock'], ['m4a1s', 'usp']), nades: ['flash', 'smoke', 'he'], helmet: true },
  { tier: 'full', name: 'Ogień i Deagle', guns: sides(['ak47', 'deagle'], ['m4a4', 'deagle']), nades: ['molotov'], helmet: true },
  { tier: 'full', name: 'Snajper', guns: both('awp', 'p250'), nades: ['flash'], helmet: true, sniper: true },
  { tier: 'full', name: 'Karabin z optyką', guns: sides(['sg553', 'glock'], ['aug', 'usp']), nades: ['molotov', 'flash'], helmet: true },
  { tier: 'full', name: 'Ściana ognia', guns: both('negev', 'p250'), nades: ['he', 'smoke'], helmet: true },
];

/** Połowę otwiera runda pistoletowa, później przeważają karabiny. */
export function rollTier(round: number, half: number, rng: Rng): Tier {
  if (round === 1 || round === half + 1) return 'pistol';
  return rng.chance(0.25) ? 'light' : 'full';
}

/** Trzy karty z puli: podstawowa i dwie losowe. */
export function dealKits(tier: Tier, rng: Rng): number[] {
  const [first, ...rest] = KITS.flatMap((k, i) => (k.tier === tier ? [i] : []));
  while (rest.length > 2) rest.splice(rng.int(0, rest.length - 1), 1);
  return [first, ...rest];
}

/** Wręcza zawartość karty. Każdy CT ma zestaw do rozbrajania, bo na bombę zostaje mało czasu. */
export function kitArms(c: Combatant, kit: Kit, now: number): void {
  c.arms = createArms(c.team, c.loadout);
  for (const id of kit.guns[c.team]) c.arms[GUNS[id].slot] = freshGun(id === 'usp' ? startPistol('CT', c.loadout) : id, c.loadout);
  for (const n of kit.nades) c.arms.nades[n]++;
  const { primary, secondary } = c.arms;
  c.arms.active = (primary ?? secondary)!.id;
  c.arms.last = primary && secondary ? secondary.id : 'knife';
  c.arms.drawStart = now;
  c.arms.readyAt = now + 0.5;
  c.armor = 100;
  c.helmet = kit.helmet;
  c.kit = c.team === 'CT';
}

export interface RetakePlan {
  site: SiteId;
  bomb: Vector3;
  places: Record<Team, Spawn[]>;
}

/** Losuje bombsite, miejsce bomby, stanowiska T przy niej i strony, z których dobiegają CT. */
export function planRetake(map: MapDef, rng: Rng): RetakePlan {
  const site = rng.pick(map.siteIds);
  const mix = <T>(list: readonly T[]): T[] => list.map((v) => ({ v, k: rng.next() })).sort((a, b) => a.k - b.k).map(({ v }) => v);
  // Zwykle dwójkami z dwóch stron, czasem wszyscy razem.
  const [one, two] = mix(map.retakes[site] ?? []);
  const a = mix(one);
  const b = !two || rng.chance(0.25) ? a : mix(two);
  const CT = a.map((s, i) => (i % 2 ? b[i] : s));
  // Nikt nie zaczyna rundy na celowniku: stanowiska widzące start CT idą na koniec listy.
  const eye = (p: Vector3): Vector3 => p.clone().setY(p.y + 1.6);
  const seen = (s: Spot): number => Number(CT.some((c) => map.collision.clear(eye(s.pos), eye(c.pos), SOLID_SIGHT)));
  const posts = mix(map.spots.filter((s) => s.area === site && s.use.includes('post') && !s.sniperOnly).map((s) => ({ s, seen: seen(s) }))).sort((p, q) => p.seen - q.seen);
  return {
    site,
    bomb: rng.pick(map.plantSpots[site]),
    places: {
      T: posts.map(({ s }) => ({ pos: s.pos, yaw: s.look[0] ? yawTo(s.look[0].x - s.pos.x, s.look[0].z - s.pos.z) : 0 })),
      CT,
    },
  };
}
