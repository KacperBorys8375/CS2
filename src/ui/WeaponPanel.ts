/** Stała lista broni z ich klawiszami w prawym dolnym rogu i amunicja tuż obok środka ekranu, jak w CS2. */
import { keys, type Action } from '../engine/Keys';
import { activeGun, type Combatant } from '../state/Combatant';
import { GUNS, NADE_ORDER, weaponName, type WeaponId } from '../weapons/WeaponDefs';
import { magOf } from '../state/Perks';
import { ICON, el, setClass, setStyle, setText, svg } from './dom';
import { KNIVES, modelOf } from '../weapons/Skins';
import { weaponIcon } from './WeaponArt';
import type { WeaponIcons } from './WeaponIcons';

/** Czynności, które wyciągają to, co leży w kolejnych wierszach. */
const ROW_KEYS: readonly Action[] = ['primary', 'secondary', 'knife', 'nades', 'c4'];

/** Jak długo (ms) lista jest jaśniejsza i ma podpis po zmianie broni. */
const OPEN_MS = 2200;

export class WeaponPanel {
  readonly root: HTMLElement;
  /** Broń główna, pistolet, nóż, granaty, bomba. */
  private readonly rows = Array.from({ length: 5 }, () => el('div', 'arm'));
  private readonly mag = el('b');
  private readonly reserve = el('span');
  /** Zapas liczy się w magazynkach, a przy strzelbach ładowanych po naboju — w nabojach. */
  private readonly spare = el('div', 'spare', this.reserve, svg(ICON.mag, 'ico'));
  private readonly level = el('i');
  readonly ammo = el('div', 'ammo', el('div', 'left', this.mag, el('span', 'rounds', this.level)), this.spare);
  private key = '';
  private openUntil = 0;

  constructor(private readonly icons: WeaponIcons) {
    keys.onChange(() => (this.key = ''));
    this.root = el('div', 'arms', ...this.rows);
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
      setClass(this.spare, 'shells', GUNS[g.id].shellReload !== undefined);
      setClass(this.spare, 'out', g.reserve === 0);
      setStyle(this.level, 'transform', `scaleX(${(g.ammo / size).toFixed(3)})`);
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
    const gun = (id: WeaponId, name: string): HTMLElement[] => [el('span', 'nm', name), weaponIcon(this.icons, modelOf(id, c.loadout))];
    const small = (id: WeaponId, on: boolean): HTMLElement => {
      const e = weaponIcon(this.icons, id);
      setClass(e, 'on', on);
      return e;
    };
    // Pod każdym granatem jego własny klawisz; czwórka przechodzi po kolei przez wszystkie.
    const nades = NADE_ORDER.flatMap((id) => Array.from({ length: a.nades[id] }, (_, k) => el('span', a.active === id && k === 0 ? 'nade on' : 'nade', small(id, a.active === id && k === 0), el('small', '', k ? '' : keys.label(id)))));
    const held = NADE_ORDER.find((id) => id === a.active);
    if (held) nades.unshift(el('span', 'nm', weaponName(held)));
    const knife = gun('knife', KNIVES[c.loadout.knife].name);
    if (a.taser) knife.unshift(small(a.taser.id, a.active === a.taser.id));
    const list: [items: HTMLElement[], on: boolean][] = [
      [a.primary ? gun(a.primary.id, weaponName(a.primary.id)) : [], a.active === a.primary?.id],
      [a.secondary ? gun(a.secondary.id, weaponName(a.secondary.id)) : [], a.active === a.secondary?.id],
      [knife, a.active === 'knife' || a.active === a.taser?.id],
      [nades, held !== undefined],
      [a.c4 ? [svg(ICON.bomb, 'ico c4')] : c.kit ? [svg(ICON.kit, 'ico kit')] : [], a.active === 'c4'],
    ];
    list.forEach(([items, on], i) => {
      const row = this.rows[i];
      setClass(row, 'none', items.length === 0);
      setClass(row, 'on', on);
      setClass(row, 'split', i === 3 || (i === 2 && a.taser !== null));
      // Zestaw do rozbrajania tylko się ma, nie wybiera się go klawiszem.
      row.replaceChildren(...items, el('kbd', '', i === 4 && !a.c4 ? '' : keys.label(ROW_KEYS[i])));
    });
  }
}
