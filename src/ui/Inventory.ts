/** Ekwipunek w menu głównym: skrzynki, lista broni, siatka malowań z miniaturami, obracany podgląd i ustawienia sztuki. Zmiany od razu trafiają do ustawień. */
import { Rng } from '../engine/math';
import { Studio, type Exhibit } from '../engine/Studio';
import type { GameRenderer } from '../engine/Renderer';
import type { Team } from '../map/MapData';
import { PRICES, itemOf, onlyOwned, type LootItem } from '../state/Crates';
import type { Profile } from '../state/Profile';
import { DEFAULT_LOADOUT, GLOVES, KNIFE_IDS, KNIVES, RARITIES, SEEDS, SKINS, WEARS, cleanLoadout, gloveKey, knifeKey, knifeModel, packTune, shuffleLoadout, skinFits, skinKey, unpackTune, type KnifeId, type Loadout, type ModelId, type Rarity, type Tune, type TuneKey } from '../weapons/Skins';
import { GUNS, type GunId } from '../weapons/WeaponDefs';
import { TEAM_NAME, emblem } from './Avatar';
import { CratePage } from './CratePage';
import { ICON, el, plural, setClass, setText, svg } from './dom';
import { SET_COUNT, type SettingsStore } from './Settings';
import type { WeaponIcons } from './WeaponIcons';

type Kind = (typeof GUNS)[GunId]['kind'];
type CatId = 'knives' | 'gloves' | 'pistols' | 'smgs' | 'heavy' | 'rifles' | 'snipers';
const CATS: { id: CatId; name: string; kinds?: Kind[] }[] = [
  { id: 'knives', name: 'Noże' },
  { id: 'gloves', name: 'Rękawice' },
  { id: 'pistols', name: 'Pistolety', kinds: ['pistol', 'taser'] },
  { id: 'smgs', name: 'Pistolety maszynowe', kinds: ['smg'] },
  { id: 'heavy', name: 'Ciężkie', kinds: ['shotgun', 'mg'] },
  { id: 'rifles', name: 'Karabiny', kinds: ['rifle'] },
  { id: 'snipers', name: 'Snajperskie', kinds: ['sniper'] },
];
const GROUPS: { team: Team | 'both'; name: string }[] = [{ team: 'T', name: TEAM_NAME.T }, { team: 'CT', name: TEAM_NAME.CT }, { team: 'both', name: 'Obie drużyny' }];

/** Kolejność kart; fabryczny wygląd jest zawsze pierwszy. */
const ORDERS: { name: string; by: (a: { name: string; rarity: number }, b: { name: string; rarity: number }) => number }[] = [
  { name: 'Od pospolitych', by: (a, b) => a.rarity - b.rarity },
  { name: 'Od legendarnych', by: (a, b) => b.rarity - a.rarity },
  { name: 'Alfabetycznie', by: (a, b) => a.name.localeCompare(b.name, 'pl') },
];
/** Ile miniatur trzymać w pamięci; każda zajmuje ok. 170 kB. */
const MAX_PHOTOS = 260;

/** Pozycja na liście po lewej: broń, nóż albo drużyna przy rękawicach. */
type Item = GunId | KnifeId | Team;
interface Card {
  skin: number;
  root: HTMLButtonElement;
  star: HTMLButtonElement;
  canvas: HTMLCanvasElement;
}

export class Inventory {
  readonly root = el('main', 'm-gear');
  private readonly studio: Studio;
  private cat: CatId = 'rifles';
  /** Otwarta jest zakładka skrzynek, a nie kategoria. */
  private inCrates = false;
  private readonly crates: CratePage;
  /** Ostatnio oglądana pozycja w każdej kategorii. */
  private readonly picked: Partial<Record<CatId, Item>> = { rifles: 'ak47' };
  /** Ostatnio oglądana broń: na niej widać malowania ze skrzynek. */
  private gun: GunId = 'ak47';
  /** Zablokowany nóż i zablokowany wygląd na podglądzie; nie są założone ani zapisane. */
  private peekKnife: KnifeId | null = null;
  private peek: number | null = null;
  private rows: { id: Item; root: HTMLButtonElement; note: HTMLElement }[] = [];
  private cards: Card[] = [];
  /** Gotowe miniatury; znikają razem z zamknięciem ekranu. */
  private readonly photos = new Map<string, HTMLCanvasElement>();
  private isOpen = false;
  private before: Loadout | null = null;
  private readonly tabs = el('nav', 'sub gear-tabs');
  private readonly list = el('div', 'gear-list');
  private readonly grid = el('div', 'gear-grid');
  private readonly stage = el('div', 'gear-stage');
  private readonly mid = el('div', 'gear-mid');
  private readonly side = el('div', 'gear-side');
  private readonly cols = el('div', 'gear-cols');
  private readonly foot: HTMLElement;
  /** Zakup oglądanych rzeczy zablokowanych; zastępuje ustawienia sztuki. */
  private readonly locks = el('div', 'gear-locks');
  /** Filtr i kolejność siatki; pusty zbiór rzadkości przepuszcza wszystko. */
  private readonly shownRarities = new Set<number>();
  private onlyStars = false;
  private onlyMine = false;
  private order = 0;
  private readonly chips: HTMLButtonElement[];
  private readonly orderBtn: HTMLButtonElement;
  private readonly found = el('span', 'dim');
  private readonly clearBtn: HTMLButtonElement;
  /** Ustawienia sztuki pod podglądem: stan, wzór i licznik. */
  private readonly tuning = el('div', 'gear-tune');
  private readonly wear = this.range('Stan', WEARS.length - 1, (v) => this.slide({ wear: v }));
  private readonly seed = this.range('Wzór', SEEDS - 1, (v) => this.slide({ seed: v }));
  private readonly dice: HTMLButtonElement;
  private readonly counter = el('button', 'switch', el('i'));
  private readonly kills = el('span');
  private readonly countBox: HTMLElement;
  /** Wartość z przesuwanego suwaka; do zapisu trafia dopiero po puszczeniu. */
  private sliding: number | null = null;
  private readonly setBtns: HTMLButtonElement[];
  private readonly name = el('strong');
  private readonly skin = el('b');
  private readonly rarity = el('span');
  private readonly undo: HTMLButtonElement;
  private readonly seen: IntersectionObserver;
  private readonly fit = (): void => this.measure();

  constructor(
    private readonly store: SettingsStore,
    private readonly icons: WeaponIcons,
    gr: GameRenderer,
    private readonly sound: { click(): void; hover(): void; play(id: string, gain: number): void },
    /** Zabójstwa z danej broni, skrzynki i kolekcja gracza. */
    private readonly profile: Profile,
  ) {
    this.studio = new Studio(gr);
    this.crates = new CratePage(this.studio, profile, {
      exhibit: (i) => this.exhibitOf(i),
      where: (i) => (i.kind !== 'skin' ? '' : SKINS[i.n].on === 'knives' ? 'na nóż' : `na ${GUNS[this.gun].name}`),
      worn: (i) => JSON.stringify(this.with(i)) === JSON.stringify(this.loadout),
      wear: (i) => this.save(this.with(i)),
      btn: (...a) => this.btn(...a),
      sound: (id, gain) => sound.play(id, gain),
    });
    this.undo = this.btn('Cofnij', '', () => {
      if (this.before) this.save(this.before);
      this.before = this.peek = this.peekKnife = null;
      this.refresh(true);
      this.tabs.querySelector<HTMLElement>('.on')?.focus();
    });
    this.chips = [
      this.chip('Moje', '#e9eced', () => (this.onlyMine = !this.onlyMine), el('b', '', 'Moje')),
      this.chip('Ulubione', '#ffd24a', () => (this.onlyStars = !this.onlyStars), svg(ICON.star)),
      ...RARITIES.map(({ name, color }, k) => this.chip(name, color, () => this.shownRarities.delete(k) || this.shownRarities.add(k), el('i'))),
    ];
    this.orderBtn = this.btn(ORDERS[0].name, 'gear-order', () => {
      this.order = (this.order + 1) % ORDERS.length;
      setText(this.orderBtn, ORDERS[this.order].name);
      this.fillGrid();
      this.refresh(true);
    });
    this.orderBtn.title = 'Zmień kolejność';
    this.clearBtn = this.btn('Pokaż wszystko', 'gear-clear', () => {
      this.shownRarities.clear();
      this.onlyStars = this.onlyMine = false;
      this.fillGrid();
      this.refresh(true);
    });
    this.dice = this.btn('', 'gear-dice', () => this.setTune({ seed: Math.floor(Math.random() * SEEDS) }), svg(ICON.dice), 'Losuj');
    this.counter.type = 'button';
    this.counter.setAttribute('role', 'switch');
    this.counter.setAttribute('aria-label', 'Licznik zabójstw na broni');
    this.counter.addEventListener('click', () => {
      this.sound.click();
      this.setTune({ count: !this.tune.count });
      if (this.tune.count) this.studio.showLeft();
    });
    this.countBox = el('div', 'gear-opt gear-count', el('div', '', el('b', '', 'Licznik zabójstw'), this.kills), this.counter);
    this.tuning.append(
      el('div', 'gear-opt', el('div', '', el('b', '', 'Stan'), this.wear.out), this.wear.input),
      el('div', 'gear-opt', el('div', '', el('b', '', 'Wzór'), this.seed.out), el('div', 'gear-seed', this.seed.input, this.dice)),
      this.countBox,
    );
    this.setBtns = Array.from({ length: SET_COUNT }, (_, k) => this.btn(String(k + 1), '', () => this.useSet(k)));
    this.setBtns.forEach((b, k) => b.setAttribute('aria-label', `Zestaw ${k + 1}`));
    this.stage.tabIndex = 0;
    this.stage.setAttribute('role', 'img');
    this.stage.append(el('div', 'gear-name', this.name, el('span', 'gear-skin', this.skin, this.rarity)), el('p', 'gear-hint', 'Przeciągnij, żeby obrócić. Kółko przybliża, podwójne kliknięcie przywraca widok.'), el('p', 'gear-wait', 'Ustawiam światła…'));
    this.side.append(el('div', 'gear-filter', el('div', '', ...this.chips, this.orderBtn), el('div', '', this.found, this.clearBtn)), this.grid);
    this.foot = el('footer', 'm-bottom',
      el('div', 'gear-sets', el('span', '', 'Zestaw'), el('div', 'seg', ...this.setBtns), el('span', '', 'Zmiany zapisują się w wybranym zestawie i działają od następnego meczu.')),
      el('div', 'gear-all', this.undo, this.btn('Fabryczne', '', () => this.replace(DEFAULT_LOADOUT)), this.btn('Losuj wszystko', '', () => this.replace(shuffleLoadout(new Rng(Math.floor(Math.random() * 2 ** 31)), this.loadout, profile.has)))));
    this.root.append(this.tabs, this.cols, this.foot);
    this.seen = new IntersectionObserver((list) => {
      for (const { target, isIntersecting } of list) {
        const card = this.cards.find((c) => c.root === target);
        if (!card) continue;
        if (isIntersecting && !card.canvas.dataset.asked) {
          card.canvas.dataset.asked = '1';
          this.studio.photo(this.exhibit(card.skin), this.color(card.skin), card.canvas);
        } else if (!isIntersecting && card.canvas.dataset.asked && !card.canvas.classList.contains('ready')) {
          delete card.canvas.dataset.asked;
          this.studio.skip(card.canvas);
        }
      }
    }, { root: this.grid, rootMargin: '80px' });
    this.bindStage();
    this.list.addEventListener('keydown', (e) => this.arrows(e, this.rows.map((r) => r.root)));
    this.grid.addEventListener('keydown', (e) => this.arrows(e, this.cards.map((c) => c.root)));
    this.tabs.addEventListener('keydown', (e) => this.arrows(e, [...this.tabs.querySelectorAll('button')]));
  }

  open(): void {
    if (this.isOpen) return;
    this.isOpen = true;
    this.before = null;
    window.addEventListener('resize', this.fit);
    this.stage.classList.remove('ready');
    void this.studio.open().then(() => this.stage.classList.add('ready'));
    if (this.inCrates) this.showCrates();
    else this.showCat(this.cat);
    // Wymiary znane dopiero po wstawieniu do dokumentu.
    requestAnimationFrame(this.fit);
  }

  /** Oddaje całą pamięć karty: miniatury i sceny powstaną od nowa przy następnym wejściu. */
  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    window.removeEventListener('resize', this.fit);
    if (this.inCrates) this.crates.leave();
    this.studio.close();
    this.seen.disconnect();
    this.cards = [];
    this.grid.replaceChildren();
    this.photos.clear();
  }

  // --- stan -----------------------------------------------------------------------

  private get loadout(): Loadout {
    return this.store.data.loadout;
  }
  private get item(): Item {
    const { cat } = this;
    if (cat === 'knives') return this.peekKnife ?? this.loadout.knife;
    return this.picked[cat] ?? (cat === 'gloves' ? (this.store.data.team === 'T' ? 'T' : 'CT') : this.items(cat)[0]);
  }
  private items(cat: CatId): GunId[] {
    const kinds = CATS.find((c) => c.id === cat)!.kinds ?? [];
    return GROUPS.flatMap(({ team }) => (Object.keys(GUNS) as GunId[]).filter((id) => kinds.includes(GUNS[id].kind) && GUNS[id].team === team));
  }
  private get model(): ModelId {
    return this.cat === 'knives' ? knifeModel(this.item as KnifeId) : (this.item as GunId);
  }
  private equipped(id: Item = this.item): number {
    return this.cat === 'gloves' ? this.loadout.gloves : this.cat === 'knives' ? this.loadout.knifeSkin : (this.loadout.guns[id as GunId] ?? 0);
  }
  private rank(k: number): Rarity {
    return (this.cat === 'gloves' ? GLOVES : SKINS)[k].rarity;
  }
  /** Fabryczny wygląd nie ma rzadkości, więc dostaje neutralny szary. */
  private color(k: number): string {
    return k === 0 ? '#8b939b' : RARITIES[this.rank(k)].color;
  }
  /** Loadout z założoną rzeczą ze skrzynki. */
  private with(i: LootItem): Loadout {
    const l = this.loadout;
    if (i.kind === 'knife') return { ...l, knife: i.n };
    if (i.kind === 'gloves') return { ...l, gloves: i.n };
    return SKINS[i.n].on === 'knives' ? { ...l, knifeSkin: i.n } : { ...l, guns: { ...l.guns, [this.gun]: i.n } };
  }
  private exhibitOf(i: LootItem): Exhibit {
    if (i.kind === 'gloves') return { gloves: i.n, team: this.store.data.team === 'T' ? 'T' : 'CT' };
    if (i.kind === 'knife') return { model: knifeModel(i.n), skin: 0 };
    return { model: SKINS[i.n].on === 'knives' ? knifeModel(this.loadout.knife) : this.gun, skin: i.n };
  }
  private exhibit(k: number): Exhibit {
    return this.cat === 'gloves' ? { gloves: k, team: this.item as Team } : { model: this.model, skin: k };
  }
  private get tuneKey(): TuneKey {
    return this.cat === 'knives' ? 'knife' : (this.item as GunId);
  }
  private get tune(): Tune {
    return unpackTune(this.sliding ?? this.loadout.tune[this.tuneKey] ?? 0);
  }
  /** Zmienia ustawienia oglądanej sztuki i zapisuje je. */
  private setTune(part: Partial<Tune>): void {
    const n = packTune({ ...this.tune, ...part });
    this.sliding = null;
    this.before = null;
    this.save({ ...this.loadout, tune: { ...this.loadout.tune, [this.tuneKey]: n } });
    this.refresh(true);
  }
  /** Podgląd w trakcie przesuwania suwaka. */
  private slide(part: Partial<Tune>): void {
    this.sliding = packTune({ ...this.tune, ...part });
    this.refresh(true);
  }
  private key(k: number): string {
    return this.cat === 'gloves' ? gloveKey(k) : skinKey(k);
  }
  private toggleStar(k: number): void {
    const key = this.key(k), { stars } = this.store.data;
    this.store.set('stars', stars.includes(key) ? stars.filter((s) => s !== key) : [...stars, key]);
    if (this.onlyStars) this.fillGrid();
    this.refresh(true);
  }
  /** Odkłada używany zestaw i bierze inny; nieużywany jeszcze zaczyna od kopii obecnego. */
  private useSet(k: number): void {
    const { set, sets, loadout } = this.store.data;
    if (k === set) return;
    const all = Array.from({ length: SET_COUNT }, (_, i) => (i === set ? loadout : (sets[i] ?? null)));
    this.store.set('sets', all);
    this.store.set('set', k);
    this.replace(all[k] ?? loadout);
    this.before = null;
    this.undo.hidden = true;
  }

  /** Zablokowanej rzeczy nie da się założyć żadną drogą, także zestawem ani cofnięciem. */
  private save(l: Loadout): void {
    this.store.set('loadout', onlyOwned(cleanLoadout(l), this.profile.has));
  }
  private equip(k: number): void {
    this.sliding = null;
    if (!this.profile.has(this.key(k))) {
      this.peek = k;
      this.refresh(true);
      return;
    }
    this.peek = null;
    const l = this.loadout;
    this.before = null;
    this.save(this.cat === 'gloves' ? { ...l, gloves: k } : this.cat === 'knives' ? { ...l, knifeSkin: k } : { ...l, guns: { ...l.guns, [this.item]: k } });
    this.refresh(true);
  }
  private replace(l: Loadout): void {
    this.before = this.loadout;
    this.peek = this.peekKnife = null;
    this.save(l);
    // Losowanie mogło zmienić nóż, a z nim miniatury.
    if (this.cat === 'knives') this.fillGrid();
    this.refresh(true);
  }

  // --- budowa ---------------------------------------------------------------------

  private btn(text: string, cls: string, fn: () => void, ...more: (Node | string)[]): HTMLButtonElement {
    const b = el('button', `btn ${cls}`, text, ...more);
    b.type = 'button';
    b.addEventListener('click', () => {
      this.sound.click();
      fn();
    });
    b.addEventListener('pointerenter', () => this.sound.hover());
    return b;
  }

  /** Znacznik filtra nad siatką. */
  private chip(name: string, color: string, flip: () => void, mark: HTMLElement): HTMLButtonElement {
    const b = this.btn('', 'gear-chip', () => {
      flip();
      this.fillGrid();
      this.refresh(true);
    }, mark);
    b.title = name;
    b.setAttribute('aria-label', name);
    b.style.setProperty('--c', color);
    return b;
  }

  private range(label: string, max: number, move: (v: number) => void): { input: HTMLInputElement; out: HTMLElement } {
    const input = el('input', 'range');
    input.type = 'range';
    input.max = String(max);
    input.setAttribute('aria-label', label);
    input.addEventListener('input', () => move(Number(input.value)));
    input.addEventListener('change', () => this.setTune({}));
    return { input, out: el('span') };
  }

  /** Zakładki i układ kolumn: skrzynki dzielą podest z resztą ekwipunku. */
  private frame(crates: boolean): void {
    const focus = this.tabs.contains(document.activeElement);
    if (this.inCrates && !crates) this.crates.leave();
    this.inCrates = crates;
    this.sliding = this.peek = this.peekKnife = null;
    this.tabs.replaceChildren(
      this.btn('Skrzynki', `tab${crates ? ' on' : ''}`, () => this.showCrates()),
      ...CATS.map((c) => this.btn(c.name, `tab${!crates && c.id === this.cat ? ' on' : ''}`, () => this.showCat(c.id))));
    if (focus) this.tabs.querySelector<HTMLElement>('.on')!.focus();
    setClass(this.root, 'crates', crates);
    this.foot.hidden = crates;
    this.mid.replaceChildren(this.stage, ...(crates ? [this.crates.deck] : [this.tuning, this.locks]));
    this.cols.replaceChildren(...(crates ? [this.crates.info, this.mid, this.crates.odds] : [this.list, this.mid, this.side]));
    this.measure();
  }

  /** Otwiera malowania podanej broni. */
  showGun(id: GunId): void {
    const cat = CATS.find((c) => c.kinds?.includes(GUNS[id].kind))!.id;
    this.picked[cat] = this.gun = id;
    this.showCat(cat);
  }

  showCrates(): void {
    if (!this.isOpen) return;
    this.seen.disconnect();
    if (this.inCrates) this.crates.leave();
    this.studio.skip();
    this.frame(true);
    this.crates.enter();
    this.measure();
  }

  private showCat(cat: CatId): void {
    this.cat = cat;
    this.frame(false);
    this.rows = [];
    const row = (id: Item, name: string, art: HTMLElement): HTMLElement => {
      const note = el('small');
      const root = this.btn('', 'gear-row', () => this.pick(id), art, el('b', '', name), note);
      this.rows.push({ id, root, note });
      return root;
    };
    const icon = (id: ModelId): HTMLElement => {
      const i = el('span', 'gear-ico');
      i.style.setProperty('--m', `url(${this.icons[id].mask})`);
      return i;
    };
    if (cat === 'knives') this.list.replaceChildren(...KNIFE_IDS.map((id) => {
      const r = row(id, KNIVES[id].name, icon(knifeModel(id)));
      r.append(svg(ICON.lock, 'ico gear-lock'));
      return r;
    }));
    else if (cat === 'gloves') {
      this.list.replaceChildren(el('h3', '', 'Podgląd na rękawie'), row('T', TEAM_NAME.T, emblem('T')), row('CT', TEAM_NAME.CT, emblem('CT')),
        el('p', 'dim', 'Rękawice nosisz w obu drużynach. Standardowe zmieniają się razem z mundurem.'));
    } else {
      const ids = this.items(cat);
      this.list.replaceChildren(...GROUPS.flatMap(({ team, name }) => {
        const mine = ids.filter((id) => GUNS[id].team === team);
        return mine.length ? [el('h3', team === 'both' ? '' : team.toLowerCase(), name), ...mine.map((id) => row(id, GUNS[id].name, icon(id)))] : [];
      }));
    }
    this.list.scrollTop = 0;
    this.fillGrid();
    this.refresh(false);
  }

  private pick(id: Item): void {
    if (id === this.item) return;
    this.sliding = this.peek = this.peekKnife = null;
    if (this.cat === 'knives') {
      if (this.profile.has(knifeKey(id as KnifeId))) {
        this.before = null;
        this.save({ ...this.loadout, knife: id as KnifeId });
      } else this.peekKnife = id as KnifeId;
    } else this.picked[this.cat] = id;
    this.fillGrid();
    this.refresh(false);
  }

  private fillGrid(): void {
    this.seen.disconnect();
    this.studio.skip();
    const gloves = this.cat === 'gloves';
    const defs = gloves ? GLOVES : SKINS;
    const all = defs.map((_, k) => k).filter((k) => k > 0 && (gloves || skinFits(k, this.cat === 'knives')));
    const { stars } = this.store.data;
    const mine = all.filter((k) => this.profile.has(this.key(k)));
    const hits = (this.onlyMine ? mine : all).filter((k) => (!this.shownRarities.size || this.shownRarities.has(defs[k].rarity)) && (!this.onlyStars || stars.includes(this.key(k))));
    const list = [0, ...hits.sort((a, b) => ORDERS[this.order].by(defs[a], defs[b]))];
    const filtered = this.onlyMine || this.onlyStars || this.shownRarities.size > 0;
    this.chips.forEach((b, i) => {
      const on = i === 0 ? this.onlyMine : i === 1 ? this.onlyStars : this.shownRarities.has(i - 2);
      setClass(b, 'on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    setText(this.found, !filtered ? `Masz ${mine.length} z ${all.length} ${gloves ? 'par' : 'malowań'}` : hits.length ? `Pasuje ${hits.length} z ${all.length}` : this.onlyStars && !stars.length ? 'Gwiazdka na karcie dodaje do ulubionych' : 'Nic nie pasuje do filtra');
    this.clearBtn.hidden = !filtered;
    for (const c of this.cards) if (!c.canvas.classList.contains('ready')) delete c.canvas.dataset.asked;
    this.cards = list.map((k) => {
      const key = gloves ? `g${k}${k === 0 ? this.item : ''}` : `${this.model}${k}`;
      let canvas = this.photos.get(key);
      if (!canvas) this.photos.set(key, (canvas = el('canvas')));
      const root = this.btn('', 'gear-card', () => this.equip(k), canvas, el('b', '', (gloves ? GLOVES : SKINS)[k].name), el('small', '', k === 0 ? 'Bez malowania' : RARITIES[this.rank(k)].name));
      if (gloves && k === 0) root.lastElementChild!.textContent = 'Z munduru';
      root.style.setProperty('--c', this.color(k));
      const star = this.btn('', 'gear-star', () => this.toggleStar(k), svg(ICON.star));
      star.hidden = k === 0;
      star.setAttribute('aria-label', `Ulubione: ${defs[k].name}`);
      root.append(svg(ICON.lock, 'ico gear-lock'));
      return { skin: k, root, star, canvas };
    });
    this.grid.replaceChildren(...this.cards.map((c) => el('div', 'gear-cell', c.root, c.star)));
    const used = new Set(this.cards.map((c) => c.canvas));
    for (const [key, canvas] of this.photos) if (this.photos.size > MAX_PHOTOS && !used.has(canvas)) this.photos.delete(key);
    // Założone malowanie ma być od razu widoczne.
    this.grid.scrollTop = 0;
    const at = this.cards.find((c) => c.skin === (this.peek ?? this.equipped()))?.root;
    if (at && at.offsetTop + at.offsetHeight > this.grid.clientHeight) this.grid.scrollTop = at.offsetTop - this.grid.clientHeight / 2;
    for (const c of this.cards) this.seen.observe(c.root);
  }

  /** Odświeża zaznaczenia, podpisy i podgląd bez przebudowy list, więc fokus klawiatury zostaje na miejscu. */
  private refresh(keep: boolean): void {
    const worn = this.equipped(), k = this.peek ?? worn, { item } = this, { has } = this.profile;
    const blades = this.cat === 'knives';
    if (this.cat !== 'gloves' && !blades) this.gun = item as GunId;
    for (const { id, root, note } of this.rows) {
      const on = id === item, s = this.equipped(id);
      const locked = blades && !has(knifeKey(id as KnifeId));
      setClass(root, 'on', on);
      setClass(root, 'locked', locked);
      root.setAttribute('aria-pressed', String(on));
      if (this.cat === 'gloves') continue;
      // Malowanie jest wspólne dla wszystkich noży, więc podpis ma tylko założony.
      const mine = !blades || id === this.loadout.knife;
      setText(note, locked ? RARITIES[KNIVES[id as KnifeId].rarity].name : !mine ? '' : s === 0 ? 'Fabryczne' : SKINS[s].name);
      const painted = s > 0 && mine;
      root.style.setProperty('--c', painted ? this.color(s) : 'transparent');
      setClass(root, 'painted', painted);
    }
    const { stars, set } = this.store.data;
    for (const c of this.cards) {
      const liked = stars.includes(this.key(c.skin)), locked = !has(this.key(c.skin));
      setClass(c.root, 'on', c.skin === worn);
      setClass(c.root, 'locked', locked);
      setClass(c.root, 'peek', c.skin === this.peek);
      c.root.title = locked ? 'Zablokowane' : '';
      c.root.setAttribute('aria-pressed', String(c.skin === worn));
      setClass(c.star, 'on', liked);
      c.star.setAttribute('aria-pressed', String(liked));
    }
    this.setBtns.forEach((b, i) => {
      setClass(b, 'on', i === set);
      b.setAttribute('aria-pressed', String(i === set));
    });
    const title = this.cat === 'gloves' ? 'Rękawice' : blades ? KNIVES[item as KnifeId].name : GUNS[item as GunId].name;
    const label = (this.cat === 'gloves' ? GLOVES : SKINS)[k].name;
    setText(this.name, title);
    setText(this.skin, label);
    setText(this.rarity, k === 0 ? '' : RARITIES[this.rank(k)].name);
    this.stage.style.setProperty('--c', this.color(k));
    this.stage.setAttribute('aria-label', `Podgląd: ${title}, ${label}. Strzałki obracają, plus i minus przybliżają.`);
    this.undo.hidden = !this.before;
    const what = this.exhibit(k);
    this.fillLocks();
    this.tuning.hidden = 'gloves' in what || !this.locks.hidden;
    if (!('gloves' in what)) {
      const { tune } = this, gun = blades ? null : (item as GunId), kills = gun ? (this.profile.data.guns[gun] ?? 0) : 0;
      this.showRange(this.wear, tune.wear, WEARS[tune.wear]);
      // Fabryczny wygląd nie ma wzoru do przesuwania.
      this.showRange(this.seed, tune.seed, k === 0 ? 'bez malowania' : tune.seed === 0 ? 'podstawowy' : `nr ${tune.seed}`);
      this.seed.input.disabled = this.dice.disabled = k === 0;
      this.countBox.hidden = !gun;
      setText(this.kills, `${kills} ${plural(kills, 'zabójstwo', 'zabójstwa', 'zabójstw')}`);
      setClass(this.counter, 'on', tune.count);
      this.counter.setAttribute('aria-checked', String(tune.count));
      Object.assign(what, { tune: packTune(tune), kills });
    }
    this.studio.show(what, k === 0 ? '#5d6670' : this.color(k), keep);
    // Pasek ustawień znika przy rękawicach, więc podgląd zmienia rozmiar.
    this.measure();
  }

  /** Pasek z ceną pod podglądem, osobno za nóż i za malowanie, jeśli oba są zablokowane. */
  private fillLocks(): void {
    const { peekKnife, peek } = this, { parts } = this.profile.data.loot;
    const keys = [peekKnife && knifeKey(peekKnife), peek !== null && this.key(peek)];
    const rows = keys.map((key) => key && itemOf(key)).filter((i) => !!i).map((i) => {
      const price = PRICES[i.rarity], lack = price - parts;
      const buy = this.btn(`Odblokuj za ${price} części`, 'gear-unlock', () => {
        if (!this.profile.unlock(i.id)) return;
        this.sound.play('buy', 0.7);
        // Kupiona rzecz od razu ląduje na broni, na której gracz ją oglądał.
        if (i.kind === 'knife') {
          this.peekKnife = null;
          this.save({ ...this.loadout, knife: i.n });
        } else this.equip(i.n);
        this.fillGrid();
        this.refresh(true);
        this.stage.focus();
      });
      buy.disabled = lack > 0;
      return el('div', '', svg(ICON.lock), el('div', '', el('b', '', i.name), el('small', '', lack > 0 ? `Masz ${parts}, brakuje ${lack}. Może też wypaść ze skrzynki.` : `Masz ${parts} ${plural(parts, 'część', 'części', 'części')}. Może też wypaść ze skrzynki.`)), buy);
    });
    this.locks.replaceChildren(...rows);
    this.locks.hidden = !rows.length;
  }

  private showRange({ input, out }: { input: HTMLInputElement; out: HTMLElement }, v: number, text: string): void {
    if (Number(input.value) !== v) input.value = String(v);
    input.style.setProperty('--p', `${(v / Number(input.max)) * 100}%`);
    input.setAttribute('aria-valuetext', text);
    setText(out, text);
  }

  // --- obsługa podglądu i klawiatury ------------------------------------------------

  private measure(): void {
    const b = this.stage.getBoundingClientRect();
    if (!b.width) return;
    Object.assign(this.studio.rect, { x: (b.left + b.width / 2) / innerWidth, y: (b.top + b.height / 2) / innerHeight, w: b.width / innerWidth, h: b.height / innerHeight });
  }

  private bindStage(): void {
    const s = this.stage;
    let dragged = 0;
    s.addEventListener('pointerdown', (e) => {
      s.setPointerCapture(e.pointerId);
      s.classList.add('drag');
      dragged = 0;
    });
    s.addEventListener('pointermove', (e) => {
      if (!s.hasPointerCapture(e.pointerId)) return;
      this.studio.rotate(e.movementX, e.movementY);
      dragged += Math.abs(e.movementX) + Math.abs(e.movementY);
    });
    s.addEventListener('click', () => this.inCrates && dragged < 5 && this.crates.tap());
    s.addEventListener('lostpointercapture', () => s.classList.remove('drag'));
    s.addEventListener('dblclick', () => this.studio.reset());
    s.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.studio.zoomBy(Math.exp(-e.deltaY * 0.0012));
    }, { passive: false });
    s.addEventListener('keydown', (e) => {
      const d = { ArrowLeft: [-7, 0], ArrowRight: [7, 0], ArrowUp: [0, -7], ArrowDown: [0, 7] }[e.key];
      if (d) this.studio.rotate(d[0], d[1]);
      else if (e.key === '+' || e.key === '=') this.studio.zoomBy(1.15);
      else if (e.key === '-') this.studio.zoomBy(1 / 1.15);
      else if (e.key === 'Home') this.studio.reset();
      else return;
      e.preventDefault();
    });
  }

  /** Strzałki przenoszą fokus po widocznym układzie przycisków. */
  private arrows(e: KeyboardEvent, all: HTMLElement[]): void {
    const i = all.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    const cols = Math.max(1, all.filter((b) => b.offsetTop === all[0].offsetTop).length);
    const to = { ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: i - cols, ArrowDown: i + cols, Home: 0, End: all.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    all[to]?.focus();
  }
}
