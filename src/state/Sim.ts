/** Kontekst symulacji przekazywany podsystemom (broń, granaty, AI) — bez zależności cyklicznych. */
import type { Rng } from '../engine/math';
import type { CollisionWorld } from '../physics/CollisionWorld';
import type { GrenadeSystem } from '../weapons/Grenades';
import type { WeaponId } from '../weapons/WeaponDefs';
import type { MapDef } from '../map/MapData';
import type { Combatant, GunState } from './Combatant';
import type { EventBus, HitGroup } from './Events';
import type { DropItem } from './Match';
import type { Vector3 } from 'three';

export interface DamageInfo {
  amount: number;
  group: HitGroup;
  armorPen: number;
  weapon: WeaponId | 'bomb' | 'fall';
  dir: Vector3;
  /** Do jakiej części prędkości zwalnia trafiony; brak = bez spowolnienia. */
  tag?: number;
  wallbang?: boolean;
  throughSmoke?: boolean;
  blind?: boolean;
}

export interface SimContext {
  now: number;
  readonly map: MapDef;
  readonly world: CollisionWorld;
  readonly rng: Rng;
  readonly bus: EventBus;
  readonly combatants: Combatant[];
  readonly grenades: GrenadeSystem;
  /** Czy broń rani też swoich. */
  readonly teamFire: boolean;
  damage(victim: Combatant, attacker: Combatant | null, info: DamageInfo): void;
  dropGun(c: Combatant, gun: GunState): void;
  drop(c: Combatant, item: DropItem): void;
  dropBomb(c: Combatant): void;
}
