/** Sklep: klawisze 1–5 (kolumna, potem przedmiot), mysz przez wirtualny kursor, więc Pointer Lock nie jest zrywany. Broń w kolumnach pochodzi z zestawu wybranego w menu. */
import { keys } from '../engine/Keys';
import type { Combatant } from '../state/Combatant';
import { ARSENAL_ROWS, type Arsenal, type ArsenalCol } from '../state/Arsenal';
import { MAX_MONEY, SHOP, denyReason, lossBonus, moneyRules, priceFor, shopItem, unused, type ItemId, type ShopItem } from '../state/Economy';
import type { Match } from '../state/Match';
import { GUNS, NADES, NADE_ORDER, isGun, isNade, type GunId, type WeaponId } from '../weapons/WeaponDefs';
import { ICON, el, setClass, setStyle, setText, svg } from './dom';
import { KIND, fact, gunFacts } from './GunFacts';
import { weaponIcon } from './WeaponArt';
import type { WeaponIcons } from './WeaponIcons';

/** Kolumny jak w CS2: po najwyżej pięć pozycji, wybieranych cyframi 1–5. */
const CATS: { name: string; cls: string; of: ArsenalCol | readonly ItemId[] }[] = [
  { name: 'Wyposażenie', cls: 'gear', of: ['kevlar', 'helmet', 'zeus', 'kit'] },
  { name: 'Pistolety', cls: 'pistols', of: 'pistols' },
  { name: 'Broń średnia', cls: 'midtier', of: 'mid' },
  { name: 'Karabiny', cls: 'rifles', of: 'rifles' },
  { name: 'Granaty', cls: 'nades', of: ['flash', 'smoke', 'he', 'molotov', 'decoy'] },
];

/** Limit granatów z CS2. Symulacja ogranicza tylko liczbę każdego rodzaju, więc łączny pilnuje sklep. */
const MAX_NADES = 4;
const NADE_LIMIT = `Limit ${MAX_NADES} granatów`;
const REFRESH_MS = 100;

interface Card {
  item: ShopItem;
  root: HTMLButtonElement;
  price: HTMLElement;
  why: HTMLElement;
  /** Kropki na dole kafla: ile sztuk granatu już masz. */
  dots: HTMLElement;
  cat: number;
}

/** Odpowiednik broni po drugiej stronie. */
const TWIN: Partial<Record<ItemId, ItemId>> = {
  ak47: 'm4a4', m4a4: 'ak47', m4a1s: 'ak47', galil: 'famas', famas: 'galil', sg553: 'aug', aug: 'sg553', g3sg1: 'scar20', scar20: 'g3sg1',
  mac10: 'mp9', mp9: 'mac10', sawedoff: 'mag7', mag7: 'sawedoff', tec9: 'fiveseven', fiveseven: 'tec9', glock: 'usp', usp: 'glock', p2000: 'glock',
};
const ours = (id: ItemId, team: string): ShopItem | undefined => SHOP.find((s) => s.id === id && (s.team === 'both' || s.team === team));
/** Pierwszeństwo przy zakupie zestawu jednym klawiszem. */
const BEST: { rifle: GunId[]; light: GunId[] } = {
  rifle: ['ak47', 'm4a4', 'm4a1s', 'sg553', 'aug', 'galil', 'famas'],
  light: ['mac10', 'mp9', 'mp7', 'mp5sd', 'ump45', 'p90', 'bizon', 'xm1014', 'mag7', 'nova', 'sawedoff'],
};

export class BuyMenu {
  readonly root = el('div', 'buy');
  readonly cursor = el('div', 'vcursor');
  open = false;
  private readonly cols = el('div', 'buy-cols');
  private readonly money = el('b');
  private readonly bigMoney = el('b', 'buy-big');
  private readonly timeLabel = el('span');
  private readonly time = el('b');
  private readonly detail = el('footer', 'detail');
  private cards: Card[] = [];
  private catEls: HTMLElement[] = [];
  private nadeCount = el('small');
  private readonly later = el('span', 'later');
  private cat = -1;
  private match: Match | null = null;
  private me: Combatant | null = null;
  private team = '';
  private built: Arsenal | null = null;
  private cx = 0;
  private cy = 0;
  private hover: HTMLButtonElement | null = null;
  private shown: ItemId | null = null;
  private next = 0;
  /** Zakupy bieżącej rundy i poprzedniej rundy z zakupami. */
  private bought: { match: Match | null; round: number; list: ItemId[] } = { match: null, round: 0, list: [] };
  private last: ItemId[] = [];
  private readonly closeBtn = el('button', 'buy-act');
  private readonly againBtn = el('button', 'buy-act', '[F4] Powtórz zakup');
  onBuy: (ok: boolean) => void = () => {};
  onHover: () => void = () => {};
  onClose: () => void = () => {};

  constructor(private readonly icons: WeaponIcons, private readonly arsenal: () => Arsenal) {
    const act = (label: string, run: () => void): HTMLButtonElement => {
      const b = el('button', 'buy-act', label);
      b.type = 'button';
      b.addEventListener('click', run);
      return b;
    };
    this.closeBtn.type = this.againBtn.type = 'button';
    const name = (): void => setText(this.closeBtn, `[${keys.label('buy')}] Zamknij`);
    name();
    keys.onChange(name);
    this.closeBtn.addEventListener('click', () => this.onClose());
    this.againBtn.addEventListener('click', () => this.rebuy());
    this.root.append(
      el('div', 'buy-panel',
        el('header', '', this.money, el('span', 'buy-time', this.timeLabel, this.time), this.later),
        this.cols, this.detail),
      el('div', 'buy-foot', this.bigMoney, el('div', 'buy-keys', el('span', '', '[PPM] Zwrot'), act('[⌫] Oddaj wszystko', () => this.refundAll()), el('span', '', '[Ctrl + LPM] Dla kolegi'), this.againBtn, act('[F3] Kup zestaw', () => this.autoBuy()), this.closeBtn)),
    );
  }

  /** Co pokazać postaci w rękach: wskazaną broń albo tę, którą gracz naprawdę trzyma. */
  get held(): WeaponId {
    const id = this.shown;
    return id && (isGun(id) || isNade(id)) ? id : this.me!.arms.active;
  }

  /** Zakup jednym klawiszem bez otwierania sklepu. */
  quick(match: Match, me: Combatant, code: string): void {
    this.enter(match, me);
    this.key(code);
  }

  /** Przygotowuje ofertę i listę zakupów tej rundy. */
  private enter(match: Match, me: Combatant): void {
    this.match = match;
    this.me = me;
    if (this.team !== me.team || this.built !== this.arsenal()) this.build();
    const b = this.bought;
    if (b.match !== match || b.round !== match.round) {
      if (b.list.length) this.last = b.list;
      this.bought = { match, round: match.round, list: [] };
    }
    setClass(this.againBtn, 'off', this.last.length === 0);
  }

  show(match: Match, me: Combatant): void {
    this.enter(match, me);
    this.open = true;
    this.setCat(-1);
    this.root.classList.add('on');
    this.cx = window.innerWidth / 2;
    this.cy = window.innerHeight / 2;
    this.moveCursor(0, 0);
    this.shown = null;
    this.focus(me.arms.primary?.id ?? me.arms.secondary?.id ?? (me.team === 'T' ? 'ak47' : 'm4a4'));
    this.refresh(true);
  }

  hide(): void {
    this.open = false;
    this.root.classList.remove('on');
    setClass(this.cursor, 'on', false);
    this.hover?.classList.remove('hover');
    this.hover = null;
  }

  private build(): void {
    const me = this.me!;
    const own = this.arsenal();
    this.team = me.team;
    this.built = own;
    this.cards = [];
    this.catEls = [];
    this.cols.replaceChildren();
    CATS.forEach(({ name, cls, of }, ci) => {
      const ids: readonly ItemId[] = typeof of === 'string' ? own[me.team][of] : of;
      const items = ids.flatMap((id) => ours(id, me.team) ?? []).slice(0, ARSENAL_ROWS);
      const col = el('section', `buy-col ${cls}`, el('h3', '', el('i', '', String(ci + 1)), name, cls === 'nades' && this.nadeCount), ...items.map((item, k) => this.card(item, ci, String(k + 1))));
      this.cols.append(col);
      this.catEls.push(col);
    });
  }

  private card(item: ShopItem, cat: number, key: string): HTMLElement {
    const price = el('span', 'price');
    const why = el('span', 'why');
    const dots = el('span', 'dots');
    const b = el('button', `card ${CATS[cat].cls}`, el('i', 'key', key), el('strong', '', item.name), this.art(item.id), why, dots, price);
    b.type = 'button';
    b.dataset.item = item.id;
    b.addEventListener('click', (e) => (e.ctrlKey ? this.gift(item.id) : this.buy(item.id)));
    b.addEventListener('pointerenter', () => this.focus(item.id));
    this.cards.push({ item, root: b, price, why, dots, cat });
    return b;
  }

  private art(id: ItemId): HTMLElement {
    if (isGun(id) || isNade(id)) return el('span', 'art', weaponIcon(this.icons, id));
    return el('span', 'art', id === 'helmet' && svg(ICON.helmetOnly), svg(id === 'kit' ? ICON.kit : ICON.vest));
  }

  private nades(): number {
    const n = this.me!.arms.nades;
    return NADE_ORDER.reduce((s, id) => s + n[id], 0);
  }

  private deny(id: ItemId): string | null {
    return denyReason(this.me!, id) ?? (isNade(id) && this.nades() >= MAX_NADES ? NADE_LIMIT : null);
  }

  /** Ctrl i kliknięcie: kupuje dla kolegi i rzuca mu rzecz pod nogi. */
  private gift(id: ItemId): void {
    this.react(id, this.match!.gift(this.me!, id));
  }

  private buy(id: ItemId): boolean {
    const ok = this.take(id);
    this.react(id, ok);
    return ok;
  }

  /** Odpowiedź karty na kliknięcie: dźwięk i drgnięcie. */
  private react(id: ItemId, ok: boolean): void {
    this.focus(id);
    this.onBuy(ok);
    const card = this.cards.find((c) => c.item.id === id);
    card?.root.animate(ok
      ? [{ transform: 'scale(0.96)' }, { transform: 'none' }]
      : [{ transform: 'translateX(-0.25em)' }, { transform: 'translateX(0.25em)' }, { transform: 'none' }], { duration: ok ? 120 : 160 });
    this.refresh(true);
  }

  private take(id: ItemId): boolean {
    if (this.deny(id) || !this.match!.buy(this.me!, id)) return false;
    this.bought.list.push(id);
    return true;
  }

  private canReturn(id: ItemId): boolean {
    return this.bought.list.includes(id) && !this.match!.mode.freeBuy && unused(this.me!, id);
  }

  /** Prawy przycisk na karcie: zwrot zakupu z tej rundy. */
  refund(): void {
    const id = this.hover?.dataset.item as ItemId | undefined;
    if (!id) return;
    const ok = this.canReturn(id) && this.match!.refund(this.me!, id);
    if (ok) this.bought.list.splice(this.bought.list.lastIndexOf(id), 1);
    this.onBuy(ok);
    this.refresh(true);
  }

  /** Oddaje wszystko, co kupione w tej rundzie i jeszcze nieużyte. */
  private refundAll(): void {
    let any = false;
    for (let i = this.bought.list.length - 1; i >= 0; i--) {
      const id = this.bought.list[i];
      if (!this.canReturn(id) || !this.match!.refund(this.me!, id)) continue;
      this.bought.list.splice(i, 1);
      any = true;
    }
    this.onBuy(any);
    this.refresh(true);
  }

  /** To samo co w ostatniej rundzie z zakupami; po zmianie stron z odpowiednikami drugiej drużyny. */
  private rebuy(): void {
    const c = this.me!;
    let any = false;
    for (const id of this.last) {
      const want = ours(id, c.team) ? id : TWIN[id];
      if (want && this.take(want)) any = true;
    }
    this.onBuy(any);
    this.refresh(true);
  }

  /** Rozsądny zestaw za posiadane pieniądze: pancerz, karabin, zestaw, granaty. */
  autoBuy(): void {
    const c = this.me!;
    const tryBuy = (id: ItemId): boolean => this.take(id);
    const before = c.money;
    const { rifles, mid } = this.arsenal()[c.team];
    const pick = (order: GunId[], from: GunId[], spare: number): GunId | undefined => order.find((id) => from.includes(id) && c.money >= GUNS[id].price + spare);
    const good = c.arms.primary && GUNS[c.arms.primary.id].kind !== 'smg';
    const armor = priceFor(c, 'helmet');
    const rifle = good ? undefined : pick(BEST.rifle, rifles, 650);
    const light = c.arms.primary ? undefined : pick(BEST.light, mid, 1000);
    if (rifle) tryBuy(rifle);
    else if (light) tryBuy(light);
    if (c.money >= armor) tryBuy('helmet');
    else tryBuy('kevlar');
    if (c.team === 'CT' && c.money >= 400) tryBuy('kit');
    if (c.arms.primary) for (const n of ['smoke', 'flash', 'he', 'flash'] as ItemId[]) tryBuy(n);
    this.onBuy(c.money < before);
    this.refresh(true);
  }

  key(code: string): boolean {
    if (code === 'KeyR' || code === 'F4') {
      this.rebuy();
      return true;
    }
    if (code === 'Backspace') {
      this.refundAll();
      return true;
    }
    if (code === 'KeyF' || code === 'F3') {
      this.autoBuy();
      return true;
    }
    const n = Number(/^(?:Digit|Numpad)([1-5])$/.exec(code)?.[1] ?? 0) - 1;
    // Pozostałe cyfry nic tu nie robią, ale nie mogą też zmienić broni pod otwartym sklepem.
    if (n < 0) return /^Digit\d$/.test(code);
    if (this.cat < 0) {
      if (n < CATS.length) {
        this.setCat(n);
        this.onHover();
      }
      return true;
    }
    const list = this.cards.filter((c) => c.cat === this.cat);
    if (list[n]) this.buy(list[n].item.id);
    this.setCat(-1);
    return true;
  }

  private setCat(i: number): void {
    this.cat = i;
    this.catEls.forEach((e, k) => {
      setClass(e, 'active', k === i);
      setClass(e, 'muted', i >= 0 && k !== i);
    });
  }

  moveCursor(dx: number, dy: number): void {
    const locked = document.pointerLockElement !== null;
    setClass(this.cursor, 'on', this.open && locked);
    if (!locked || (dx === 0 && dy === 0 && this.hover)) return;
    this.cx = Math.max(2, Math.min(window.innerWidth - 2, this.cx + dx));
    this.cy = Math.max(2, Math.min(window.innerHeight - 2, this.cy + dy));
    setStyle(this.cursor, 'transform', `translate(${this.cx}px,${this.cy}px)`);
    const h = document.elementFromPoint(this.cx, this.cy)?.closest('button') ?? null;
    if (h !== this.hover) {
      this.hover?.classList.remove('hover');
      h?.classList.add('hover');
      this.hover = h;
      if (h) {
        this.onHover();
        if (h.dataset.item) this.focus(h.dataset.item as ItemId);
      }
    }
  }

  /** Kliknięcie własnym kursorem; z Ctrl rzecz trafia do kolegi. */
  click(ctrlKey: boolean): void {
    if (document.pointerLockElement) this.hover?.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey }));
  }

  /** Pasek pod listą: nazwa, opis i liczby porównawcze broni. */
  private focus(id: ItemId): void {
    const { me } = this;
    if (this.shown === id || !me) return;
    this.shown = id;
    const item = shopItem(id, me.team);
    const body: HTMLElement[] = [];
    if (isGun(id)) body.push(...gunFacts(id));
    else if (isNade(id)) body.push(fact('Można nieść', String(NADES[id].max)), fact('Wszystkich granatów', `maks. ${MAX_NADES}`));
    else if (id === 'kit') body.push(fact('Bez zestawu', '10 s'), fact('Z zestawem', '5 s'));
    else body.push(fact('Pancerz', '100'), fact('Ochrona głowy', id === 'helmet' ? 'tak' : 'nie'));
    this.detail.replaceChildren(
      el('div', 'd-head', el('b', '', item.name), el('span', '', `${isGun(id) ? KIND[GUNS[id].kind] : isNade(id) ? 'Granat' : 'Wyposażenie'}. ${item.desc}`)), ...body);
  }

  /** Ile pieniędzy zostanie co najmniej na następną rundę, czyli po przegranej i bez zabójstw. */
  private nextRound(c: Combatant): string {
    const m = this.match!;
    if (m.mode.freeBuy || !m.mode.bomb || m.phase === 'warmup' || m.swapsAfter(m.round)) return '';
    const rules = moneyRules(m.mode.id);
    return `Następna runda: min. $${Math.min(rules.max, MAX_MONEY, c.money + lossBonus(m.lossStreak[c.team], rules))}`;
  }

  refresh(force = false): void {
    const c = this.me;
    if (!c || !this.open) return;
    const t = performance.now();
    if (!force && t < this.next) return;
    this.next = t + REFRESH_MS;
    const free = this.match!.mode.freeBuy;
    setText(this.money, free ? 'Wszystko za darmo' : `$${c.money}`);
    setText(this.bigMoney, free ? '' : `$${c.money}`);
    const left = Math.ceil(this.match!.buyTimeLeft);
    setText(this.timeLabel, Number.isFinite(left) ? 'Pozostały czas zakupów' : 'Kupujesz, kiedy chcesz');
    setText(this.time, Number.isFinite(left) ? `${String(Math.floor(left / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}` : '');
    setClass(this.time, 'low', left <= 5);
    const total = this.nades();
    setText(this.nadeCount, `${total}/${MAX_NADES}`);
    setClass(this.nadeCount, 'full', total >= MAX_NADES);
    setText(this.later, this.nextRound(c));
    for (const card of this.cards) {
      const id = card.item.id;
      const why = this.deny(id);
      const owned = why === 'Już posiadasz' || why === 'Maksymalna liczba';
      const poor = why === 'Za mało pieniędzy';
      setText(card.price, free ? '' : `$${priceFor(c, id)}`);
      const back = this.canReturn(id);
      setClass(card.root, 'back', back);
      setText(card.why, back ? 'PPM: zwrot' : owned ? (isNade(id) ? '' : 'Posiadasz') : poor || !why ? '' : why);
      const n = isNade(id) ? c.arms.nades[id] : 0;
      if (card.dots.childElementCount !== n) card.dots.replaceChildren(...Array.from({ length: n }, () => el('i')));
      setClass(card.root, 'owned', owned);
      setClass(card.root, 'denied', why !== null && !owned);
      setClass(card.root, 'poor', poor);
    }
  }
}
