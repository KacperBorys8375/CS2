/** Elementy DOM z ikonami broni: sylwetka barwiona kolorem tekstu i kolorowa miniatura. */
import type { WeaponId } from '../weapons/WeaponDefs';
import { ICON, el, svg } from './dom';
import type { Combatant } from '../state/Combatant';
import { modelOf, type ModelId } from '../weapons/Skins';
import type { WeaponIcons } from './WeaponIcons';

export function weaponIcon(icons: WeaponIcons, id: ModelId, cls = 'wico'): HTMLElement {
  const i = icons[id];
  const e = el('span', cls);
  e.style.setProperty('--m', `url(${i.mask})`);
  e.style.aspectRatio = String(i.ratio);
  return e;
}

/** Ikona przyczyny śmierci: broń, wybuch bomby albo upadek. */
export function causeIcon(icons: WeaponIcons, id: WeaponId | 'bomb' | 'fall', by: Combatant | null = null): HTMLElement {
  return id === 'bomb' ? svg(ICON.blast) : id === 'fall' ? svg(ICON.fall) : weaponIcon(icons, by ? modelOf(id, by.loadout) : id);
}
