/** Otwieranie skrzynek w ekwipunku: taśma z miniaturami, wynik i jawna tabela szans. Podest z podglądem 3D należy do `Inventory`. */
import { Rng } from '../engine/math';
import type { Exhibit, Studio } from '../engine/Studio';
import { BETTER_EVERY, GOOD, ITEMS, PARTS, PITY, PRICES, chances, isSure, rollItem, type CrateKind, type Drop, type LootItem } from '../state/Crates';
import type { Profile } from '../state/Profile';
import { RARITIES } from '../weapons/Skins';
import { ICON, el, plural, setClass, setText, svg } from './dom';

/** Taśma: pola po obu stronach znacznika, ile pól przejeżdża i jak długo (ms). */
const SIDE = 6;
const SPIN = 32;
const TIME = 5000;
/** Szerokość pola razem z odstępem, w em. */
const PITCH = 10.5;
/** Najkrótsza przerwa między tyknięciami taśmy (ms). */
const TICK = 55;

const KINDS: Record<CrateKind, { name: string; one: string; desc: string }> = {
  plain: { name: 'Zwykła', one: 'zwykłą skrzynkę', desc: 'Każda rzadkość' },
  better: { name: 'Lepsza', one: 'lepszą skrzynkę', desc: `${RARITIES[GOOD].name} albo wyżej` },
};
const KIND_IDS = Object.keys(KINDS) as CrateKind[];
const WHAT: Record<LootItem['kind'], string> = { skin: 'Malowanie', knife: 'Nóż', gloves: 'Rękawice' };
const pct = new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 1 });
const crates = (n: number): string => `${n} ${plural(n, 'skrzynka', 'skrzynki', 'skrzynek')}`;
const partsOf = (n: number): string => `${n} ${plural(n, 'część', 'części', 'części')}`;

/** Czego strona potrzebuje od ekwipunku. */
export interface CrateHost {
  exhibit(item: LootItem): Exhibit;
  /** Na czym rzecz wyląduje, np. „na AK-47”; puste przy nożach i rękawicach. */
  where(item: LootItem): string;
  worn(item: LootItem): boolean;
  wear(item: LootItem): void;
  btn(text: string, cls: string, fn: () => void, ...more: (Node | string)[]): HTMLButtonElement;
  sound(id: string, gain: number): void;
}

export class CratePage {
  readonly info = el('div', 'gear-list crate-info');
  readonly odds = el('div', 'gear-side crate-odds');
  readonly deck: HTMLElement;
  private state: 'idle' | 'spin' | 'done' = 'idle';
  private kind: CrateKind = 'plain';
  private drop: Drop | null = null;
  private cells: HTMLElement[] = [];
  private raf = 0;
  /** Początek losowania i ile pól taśma już przejechała. */
  private from = 0;
  private at = 0;
  private ticked = 0;
  private readonly rng = new Rng(Math.floor(Math.random() * 2 ** 31));
  private readonly strip = el('div', 'crate-strip');
  private readonly card = el('div', 'crate-card');
  private readonly main: HTMLButtonElement;
  private readonly wear: HTMLButtonElement;
  private readonly kinds: Record<CrateKind, { root: HTMLButtonElement; count: HTMLElement }>;
  private readonly wallet = el('div', 'crate-wallet');

  constructor(private readonly studio: Studio, private readonly profile: Profile, private readonly host: CrateHost) {
    const kind = (id: CrateKind): { root: HTMLButtonElement; count: HTMLElement } => {
      const count = el('strong');
      return { root: host.btn('', `gear-row crate-kind ${id}`, () => this.choose(id), svg(ICON.crate, 'ico crate-ico'), el('b', '', KINDS[id].name), el('small', '', KINDS[id].desc), count), count };
    };
    this.kinds = { plain: kind('plain'), better: kind('better') };
    this.main = host.btn('', 'go', () => (this.state === 'spin' ? this.finish() : this.open()));
    this.wear = host.btn('', '', () => {
      host.wear(this.drop!.item);
      this.refresh();
    });
    this.card.setAttribute('aria-live', 'polite');
    this.strip.style.setProperty('--w', `${PITCH}em`);
    const belt = el('div', 'crate-belt', this.strip);
    belt.addEventListener('click', () => this.state === 'spin' && this.finish());
    this.deck = el('div', 'crate-deck', belt, el('div', 'crate-bar', this.card, this.wear, this.main));
    this.info.append(
      el('h3', '', 'Skrzynki'), ...KIND_IDS.map((id) => this.kinds[id].root), this.wallet,
      el('h3', '', 'Skąd się biorą'),
      el('ul', 'crate-how', ...['Wygrany mecz: 1', 'Każdy szef pokonany w Przetrwaniu: 1', `Awans na poziom: 1, co ${BETTER_EVERY}. poziom lepsza`, 'Osiągnięcie: 1', 'Komplet wyzwań dnia: 1, a tygodnia: lepsza', 'Nowa ranga: lepsza'].map((t) => el('li', '', t))),
      el('p', 'dim', 'Mecz trzeba dograć do końca. Strzelnica się nie liczy.'));
  }

  enter(): void {
    const { loot } = this.profile.data;
    if (!loot[this.kind]) this.kind = loot.better ? 'better' : 'plain';
    this.fill();
    // Wyjście w trakcie losowania niczego nie zabiera: po powrocie wynik czeka na podeście.
    if (this.drop) {
      this.swap(SIDE, this.drop.item);
      this.reveal();
    } else this.idle();
  }
  leave(): void {
    cancelAnimationFrame(this.raf);
    this.studio.skip();
    if (this.state === 'done') this.drop = null;
    this.strip.replaceChildren();
    this.cells = [];
  }

  // --- taśma ----------------------------------------------------------------------

  private cell(item: LootItem, now = false): HTMLElement {
    const canvas = el('canvas');
    const c = el('div', 'crate-cell', canvas);
    c.style.setProperty('--c', RARITIES[item.rarity].color);
    this.studio.photo(this.host.exhibit(item), RARITIES[item.rarity].color, canvas, now);
    return c;
  }
  private swap(k: number, item: LootItem): void {
    const c = this.cell(item, true);
    this.cells[k].replaceWith(c);
    this.cells[k] = c;
  }
  /** Dokłada pola, aż taśmy starczy na następne losowanie. Przypadkowe rzeczy mają te same szanse co prawdziwe, więc obraz nie oszukuje. */
  private fill(): void {
    const sure = isSure(this.profile.data.loot, this.kind);
    while (this.cells.length < SIDE * 2 + SPIN + 1) {
      const c = this.cell(rollItem(this.rng, sure));
      this.cells.push(c);
      this.strip.append(c);
    }
    this.place(SIDE);
  }
  /** Ustawia taśmę tak, że pod znacznikiem jest pole numer `at` (także między polami). */
  private place(at: number): void {
    this.strip.style.transform = `translateX(${-(at + 0.5) * PITCH}em)`;
  }

  // --- przebieg -------------------------------------------------------------------

  private choose(kind: CrateKind): void {
    if (this.state === 'spin' || (kind === this.kind && this.state === 'idle')) return;
    this.kind = kind;
    this.leave();
    this.fill();
    this.idle();
  }

  private idle(): void {
    this.state = 'idle';
    this.drop = null;
    this.chest(false);
    this.refresh();
  }

  /** Kliknięcie skrzyni na podeście działa jak główny przycisk. */
  tap(): void {
    if (this.state === 'idle' && this.profile.crates) this.main.click();
  }
  private chest(open: boolean, keep = false): void {
    this.studio.show({ crate: this.kind, open }, this.kind === 'better' ? RARITIES[GOOD].color : '#5d6670', keep);
  }

  private open(): void {
    const { loot } = this.profile.data;
    if (!loot[this.kind]) this.kind = this.kind === 'plain' ? 'better' : 'plain';
    const drop = this.profile.openCrate(this.kind, this.rng);
    if (!drop) return;
    const was = this.state;
    this.state = 'spin';
    this.drop = drop;
    for (const c of this.cells) c.classList.remove('won');
    // Pole wyniku jest jeszcze za krawędzią taśmy, więc podmiany nie widać.
    this.swap(SIDE + SPIN, drop.item);
    // Obrócona ręką skrzynia zostaje, jak stoi; po poprzedniej rzeczy wjeżdża nowa.
    this.chest(true, was === 'idle');
    this.host.sound('ui_crate', 0.8);
    this.refresh();
    this.from = performance.now();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) this.finish();
    else this.raf = requestAnimationFrame(this.step);
  }

  private readonly step = (now: number): void => {
    const t = Math.max(0, now - this.from) / TIME;
    if (t >= 1) return this.finish();
    const at = (1 - (1 - t) ** 3) * SPIN, cell = Math.round(at);
    if (cell !== Math.round(this.at) && now - this.ticked > TICK) {
      this.ticked = now;
      this.host.sound('ui_hover', 0.55);
    }
    this.at = at;
    this.place(SIDE + at);
    this.raf = requestAnimationFrame(this.step);
  };

  private finish(): void {
    cancelAnimationFrame(this.raf);
    // Wynik zostaje pod znacznikiem, a to, co przejechało, robi miejsce następnym polom.
    for (const c of this.cells.splice(0, SPIN)) c.remove();
    this.at = 0;
    this.fill();
    if (this.drop!.item.rarity >= GOOD) this.host.sound('win', 0.45);
    else this.host.sound('ui_ping', 0.7);
    this.reveal();
  }

  private reveal(): void {
    const { item } = this.drop!;
    this.state = 'done';
    this.cells[SIDE].classList.add('won');
    this.studio.show(this.host.exhibit(item), RARITIES[item.rarity].color, false);
    this.refresh();
  }

  // --- wygląd ---------------------------------------------------------------------

  private refresh(): void {
    const { loot } = this.profile.data, { state, drop, kind } = this;
    const total = this.profile.crates, spin = state === 'spin';
    for (const id of KIND_IDS) {
      const { root, count } = this.kinds[id];
      setClass(root, 'on', id === kind);
      root.setAttribute('aria-pressed', String(id === kind));
      root.disabled = spin;
      setText(count, String(loot[id]));
      root.setAttribute('aria-label', `${KINDS[id].name}, do otwarcia: ${loot[id]}`);
    }
    setText(this.main, spin ? 'Pomiń' : state === 'done' ? 'Otwórz następną' : `Otwórz ${KINDS[kind].one}`);
    this.main.disabled = false;
    this.main.hidden = !spin && !total;
    this.wear.hidden = state !== 'done';
    // Do końca animacji liczby zostają stare, żeby nie zdradziły wyniku.
    if (spin) {
      this.card.replaceChildren(el('span', 'dim', 'Kliknij taśmę, żeby pominąć animację.'));
      return;
    }
    if (drop) {
      const { item } = drop, worn = this.host.worn(item);
      setText(this.wear, worn ? 'Założone' : ['Załóż', this.host.where(item)].filter(Boolean).join(' '));
      this.wear.disabled = worn;
      const box = el('div', 'crate-won', el('strong', '', item.name),
        el('span', '', el('b', '', RARITIES[item.rarity].name), WHAT[item.kind], drop.fresh ? el('em', 'fresh', 'Nowe') : el('em', '', `Już masz, więc +${partsOf(drop.parts)}`)));
      box.style.setProperty('--c', RARITIES[item.rarity].color);
      this.card.replaceChildren(box);
    } else {
      this.card.replaceChildren(el('span', 'dim', total ? 'Wynik zapisuje się od razu po otwarciu.' : 'Nie masz skrzynek. Wygraj mecz, awansuj albo zdobądź osiągnięcie.'));
    }
    const mine = loot.owned.length;
    const bar = el('span', 'xp-bar', el('i'));
    bar.style.setProperty('--p', `${(mine / ITEMS.length) * 100}%`);
    this.wallet.replaceChildren(
      el('h3', '', 'Części'), el('p', '', el('strong', '', String(loot.parts)), el('span', 'dim', 'Dostajesz je za duplikaty. Odblokujesz za nie wybraną rzecz w zakładkach z bronią, nożami i rękawicami.')),
      el('h3', '', `Kolekcja: ${mine} z ${ITEMS.length}`), bar);
    this.table();
  }

  private table(): void {
    const { loot } = this.profile.data;
    const plain = chances(false), better = chances(true);
    const rows = RARITIES.map(({ name, color }, r) => {
      const all = ITEMS.filter((i) => i.rarity === r);
      const tr = el('tr', '', el('th', '', el('i'), name), el('td', '', `${pct.format(plain[r])}%`), el('td', better[r] ? '' : 'none', better[r] ? `${pct.format(better[r])}%` : '0%'),
        el('td', '', `${all.filter((i) => loot.owned.includes(i.id)).length} z ${all.length}`), el('td', '', `+${PARTS[r]}`), el('td', '', String(PRICES[r])));
      tr.style.setProperty('--c', color);
      return tr;
    });
    const left = PITY - loot.dry;
    this.odds.replaceChildren(
      el('h3', '', 'Szanse w skrzynkach'),
      el('table', '', el('thead', '', el('tr', '', ...['Rzadkość', 'Zwykła', 'Lepsza', 'Masz', 'Duplikat', 'Cena'].map((t) => el('th', '', t)))), el('tbody', '', ...rows)),
      el('p', 'dim', 'Duplikat i cena są w częściach. W obrębie rzadkości każda rzecz ma tę samą szansę.'),
      el('p', '', `Najdalej co ${PITY}. skrzynka daje rzadkość ${RARITIES[GOOD].name} lub wyższą. `, el('b', '', left <= 1 ? 'Następna ma to zapewnione.' : `Najpóźniej za ${crates(left)}.`)));
  }
}
