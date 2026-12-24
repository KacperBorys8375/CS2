/** Prawy dolny róg: lista broni rozwijana przy zmianie, granaty, bomba, zestaw i amunicja. */
import { activeGun, type Combatant } from '../state/Combatant';
import { GUNS, NADE_ORDER, isNade, weaponName, type WeaponId } from '../weapons/WeaponDefs';
import { magOf } from '../state/Perks';
import { ICON, el, setClass, setStyle, setText, svg } from './dom';
import { KNIVES, modelOf } from '../weapons/Skins';
import { weaponIcon } from './WeaponArt';
import type { WeaponIcons } from './WeaponIcons';

/** Jak długo (ms) lista zostaje rozwinięta po zmianie broni. */
const OPEN_MS = 2200;
const SLOTS = ['primary', 'secondary', 'knife'] as const;

export class WeaponPanel {
  readonly root: HTMLElement;
  private readonly rows = SLOTS.map(() => el('div', 'arm'));
  private readonly util = el('div', 'util');
  private readonly mag = el('b');
  private readonly reserve = el('span');
  private readonly level = el('i');
  private readonly ammo = el('div', 'ammo', el('span', 'mag', this.level), this.mag, el('em', '', '/'), this.reserve);
  private key = '';
  private openUntil = 0;

  constructor(private readonly icons: WeaponIcons) {
    this.root = el('div', 'arms', ...this.rows, this.util, this.ammo);
  }

  reset(): void {
    this.key = '';
  }

  update(c: Combatant, now: number): void {
    const a = c.arms;
    const g = activeGun(c);
    setClass(this.ammo, 'on', g !== null);
    if (g) {
      const size = magOf(c, GUNS[g.id]);
      setText(this.mag, String(g.ammo));
      setText(this.reserve, String(g.reserve));
      setStyle(this.level, 'transform', `scaleY(${(g.ammo / size).toFixed(3)})`);
      setClass(this.ammo, 'low', g.ammo <= Math.ceil(size * 0.2));
      setClass(this.ammo, 'reload', a.reloadEnd > 0);
    }
    setClass(this.root, 'open', now < this.openUntil);
    const n = a.nades;
    const key = `${c.id}|${a.active}|${a.primary?.id}|${a.secondary?.id}|${NADE_ORDER.map((k) => n[k]).join('')}|${a.taser?.ammo}|${c.loadout.knife}|${a.c4}|${c.kit}`;
    if (key === this.key) return;
    this.key = key;
    this.openUntil = now + OPEN_MS;
    this.build(c);
  }

  private build(c: Combatant): void {
    const a = c.arms;
    const ids: (WeaponId | null)[] = [a.primary?.id ?? null, a.secondary?.id ?? null, 'knife'];
    ids.forEach((id, i) => {
      const row = this.rows[i];
      setClass(row, 'none', id === null);
      setClass(row, 'on', id === a.active);
      // O ile wierszy ma zjechać aktywna broń, gdy reszta listy zniknie.
      setStyle(row, '--n', String(ids.slice(i + 1).filter(Boolean).length));
      const look = id && modelOf(id, c.loadout);
      if (id && look && row.dataset.id !== look) {
        row.dataset.id = look;
        row.replaceChildren(el('span', 'nm', id === 'knife' ? KNIVES[c.loadout.knife].name : weaponName(id)), weaponIcon(this.icons, look), el('kbd', '', String(i + 1)));
      }
    });
    const items: HTMLElement[] = [];
    if (a.taser) items.push(el('span', `u${a.active === a.taser.id ? ' on' : ''}`, weaponIcon(this.icons, a.taser.id)));
    for (const id of NADE_ORDER)
      for (let k = 0; k < a.nades[id]; k++) items.push(el('span', `u${a.active === id && k === 0 ? ' on' : ''}`, weaponIcon(this.icons, id)));
    if (a.c4) items.push(el('span', `u c4${a.active === 'c4' ? ' on' : ''}`, svg(ICON.bomb)));
    if (c.kit) items.push(el('span', 'u kit', svg(ICON.kit)));
    this.util.replaceChildren(...items);
    setClass(this.util, 'held', isNade(a.active) || a.active === 'c4' || a.active === a.taser?.id);
  }
}
