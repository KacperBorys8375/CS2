/** Zestaw broni w menu, jak „Loadout” w CS2: po prawej pięć miejsc w każdej kolumnie sklepu, po lewej broń, którą można tam wstawić, w środku agent. */
import type { Team } from '../map/MapData';
import { ARSENAL_COLS, DEFAULT_ARSENAL, arsenalPool, equip, fitsSlot, type ArsenalCol } from '../state/Arsenal';
import { AGENTS } from '../weapons/Skins';
import { GUNS, type GunId } from '../weapons/WeaponDefs';
import { TEAM_NAME, agentPhoto, emblem } from './Avatar';
import { KIND, gunFacts } from './GunFacts';
import { el } from './dom';
import type { SettingsStore } from './Settings';
import { weaponIcon } from './WeaponArt';
import type { WeaponIcons } from './WeaponIcons';

const COL_NAME: Record<ArsenalCol, string> = { pistols: 'Pistolety', mid: 'Broń średnia', rifles: 'Karabiny' };

export interface ArsenalActions {
  wire<T extends HTMLButtonElement>(b: T, fn: () => void): T;
  /** Pokaż na agencie tę broń. */
  hold(team: Team, gun: GunId): void;
  /** Otwórz malowania tej broni. */
  paint(gun: GunId): void;
}

export class ArsenalPage {
  readonly root = el('main', 'm-arsenal');
  private team: Team = 'CT';
  private col: ArsenalCol = 'rifles';
  private row = 0;
  private readonly facts = el('footer', 'ar-facts');
  private seen: GunId | null = null;

  constructor(private readonly store: SettingsStore, private readonly icons: WeaponIcons, private readonly act: ArsenalActions) {}

  open(): void {
    this.team = this.store.data.team === 'T' ? 'T' : 'CT';
    this.render();
  }

  private get gun(): GunId {
    return this.store.data.arsenal[this.team][this.col][this.row];
  }

  private select(col: ArsenalCol, row: number): void {
    this.col = col;
    this.row = row;
    this.render();
  }

  private put(col: ArsenalCol, row: number, id: GunId): void {
    if (!fitsSlot(this.team, col, row, id)) return;
    this.store.set('arsenal', equip(this.store.data.arsenal, this.team, col, row, id));
    this.select(col, row);
  }

  /** Podgląd pod kursorem: liczby i broń w rękach agenta. */
  private show(id: GunId): void {
    if (this.seen === id) return;
    this.seen = id;
    this.act.hold(this.team, id);
    const g = GUNS[id];
    this.facts.replaceChildren(
      el('div', 'ar-name', el('small', '', KIND[g.kind]), el('strong', '', g.name), this.act.wire(el('button', 'btn small', 'Malowania'), () => this.act.paint(id))),
      el('div', 'ar-stats', ...gunFacts(id)));
  }

  /** Przeciąganie działa w obie strony: z listy na miejsce i między miejscami. */
  private drag(e: HTMLElement, id: GunId): void {
    e.draggable = true;
    e.addEventListener('dragstart', (ev) => {
      ev.dataTransfer!.setData('text/plain', id);
      ev.dataTransfer!.effectAllowed = 'move';
      this.root.classList.add('dragging');
    });
    e.addEventListener('dragend', () => this.root.classList.remove('dragging'));
  }

  private render(): void {
    const { team } = this;
    const { arsenal, agents } = this.store.data;
    const own = arsenal[team];
    const sides = (['T', 'CT'] as const).map((t) => this.act.wire(el('button', `ar-side ${t.toLowerCase()}${t === team ? ' on' : ''}`, emblem(t), el('span', '', TEAM_NAME[t])), () => {
      this.team = t;
      this.render();
    }));
    const people = AGENTS[team].map(({ name, desc }, i) => {
      const photo = el('img');
      photo.src = agentPhoto(team, i);
      photo.alt = '';
      photo.draggable = false;
      const b = el('button', `ar-agent${agents[team] === i ? ' on' : ''}`, photo, el('span', '', name));
      b.title = desc;
      return this.act.wire(b, () => {
        this.store.set('agents', { ...agents, [team]: i });
        this.render();
      });
    });
    const list = arsenalPool(team, this.col).filter((id) => fitsSlot(team, this.col, this.row, id)).map((id) => {
      const at = own[this.col].indexOf(id);
      const b = el('button', `ar-item${id === this.gun ? ' on' : ''}${at >= 0 ? ' used' : ''}`, el('span', 'ar-art', weaponIcon(this.icons, id)), el('b', '', GUNS[id].name),
        el('small', '', at < 0 ? `$${GUNS[id].price}` : at === this.row ? 'Na tym miejscu' : `Miejsce ${at + 1}, zamieni się`));
      b.addEventListener('pointerenter', () => this.show(id));
      this.drag(b, id);
      return this.act.wire(b, () => this.put(this.col, this.row, id));
    });
    const reset = this.act.wire(el('button', 'btn small', 'Domyślny zestaw'), () => {
      this.store.set('arsenal', { ...arsenal, [team]: DEFAULT_ARSENAL[team] });
      this.render();
    });
    const cols = ARSENAL_COLS.map((col, ci) => el('section', '', el('h3', '', el('i', '', String(ci + 2)), COL_NAME[col]), ...own[col].map((id, row) => {
      const b = el('button', `ar-slot${col === this.col && row === this.row ? ' on' : ''}`, el('i', '', String(row + 1)), el('strong', '', GUNS[id].name), el('span', 'ar-art', weaponIcon(this.icons, id)), el('small', '', `$${GUNS[id].price}`));
      b.addEventListener('pointerenter', () => this.show(id));
      b.addEventListener('dragover', (e) => {
        e.preventDefault();
        b.classList.add('over');
      });
      b.addEventListener('dragleave', () => b.classList.remove('over'));
      b.addEventListener('drop', (e) => {
        e.preventDefault();
        b.classList.remove('over');
        this.root.classList.remove('dragging');
        this.put(col, row, e.dataTransfer!.getData('text/plain') as GunId);
      });
      this.drag(b, id);
      return this.act.wire(b, () => this.select(col, row));
    })));
    const pool = el('div', 'ar-pool', ...list);
    this.root.replaceChildren(
      el('nav', 'sub ar-top', el('div', 'ar-sides', ...sides), el('div', 'ar-agents', el('span', 'dim', 'Agent'), ...people)),
      el('div', 'ar-cols',
        el('section', 'ar-list', el('header', '', el('b', '', this.col === 'pistols' && this.row === 0 ? 'Pistolet startowy' : COL_NAME[this.col]), el('span', 'dim', `miejsce ${this.row + 1}`)), pool),
        el('div', 'ar-mid', this.facts),
        el('div', 'ar-slots', el('div', '', ...cols), el('p', 'dim', 'Kliknij miejsce i wybierz broń z listy albo ją przeciągnij. Sklep pokaże tylko ten zestaw.', reset))));
    pool.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
    this.seen = null;
    this.show(this.gun);
  }
}
