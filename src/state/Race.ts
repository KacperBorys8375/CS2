/** Wyścig zbrojeń: kolejność broni. Frag bronią z bieżącego poziomu awansuje, ostatni poziom to nóż. */
import { GUNS, startPistol, type GunId, type WeaponId } from '../weapons/WeaponDefs';
import { createArms, freshGun, type Combatant } from './Combatant';

export const LADDER: readonly (GunId | 'knife')[] = [
  'mp9', 'mac10', 'mp7', 'ump45', 'p90', 'nova', 'xm1014', 'galil', 'famas', 'ak47', 'm4a1s', 'aug', 'awp', 'negev', 'deagle', 'fiveseven', 'knife',
];

export const raceWeapon = (level: number): GunId | 'knife' => LADDER[Math.min(LADDER.length - 1, Math.max(0, level))];

/** Wręcza broń z poziomu zawodnika; obok zawsze zostaje nóż. */
export function raceArms(c: Combatant, now: number): void {
  const id = raceWeapon(c.level);
  const old = c.arms;
  c.arms = createArms(c.team, c.loadout);
  c.arms.secondary = null;
  if (id !== 'knife') c.arms[GUNS[id].slot] = freshGun(id, c.loadout);
  c.arms.active = id;
  c.arms.last = 'knife';
  // Licznik strzałów i spusty przechodzą dalej: przytrzymany spust nie wystrzeli od razu z nowej broni.
  c.arms.shots = old.shots;
  c.arms.triggerHeld = c.arms.trigger2Held = true;
  c.arms.drawStart = now;
  c.arms.readyAt = now + 0.45;
}

/** Pule broni botów w deathmatchu: to, co zwykle nosi się na serwerach. */
const POOL: readonly GunId[] = ['ak47', 'ak47', 'm4a4', 'm4a1s', 'm4a1s', 'awp', 'galil', 'famas', 'aug', 'sg553', 'mp9', 'mac10', 'p90', 'ssg08', 'deagle'];
export function dmWeapon(pick: (list: readonly GunId[]) => GunId): GunId {
  return pick(POOL);
}

/** Zestaw po odrodzeniu w deathmatchu: ostatnio wybrana broń, pełny pancerz i komplet granatów odłamkowych. */
export function dmArms(c: Combatant, now: number): void {
  c.arms = createArms(c.team, c.loadout);
  const { secondary } = c.wish;
  const primary = c.wish.primary ?? (secondary ? null : c.team === 'T' ? 'ak47' : 'm4a1s');
  if (secondary) c.arms.secondary = freshGun(secondary, c.loadout);
  if (primary) c.arms.primary = freshGun(primary, c.loadout);
  const best: WeaponId = c.arms.primary?.id ?? c.arms.secondary?.id ?? startPistol(c.team, c.loadout);
  c.arms.active = best;
  c.arms.last = 'knife';
  c.arms.drawStart = now;
  c.arms.readyAt = now + 0.45;
  c.armor = 100;
  c.helmet = true;
}
