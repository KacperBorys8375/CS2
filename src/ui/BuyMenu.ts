/** Sklep pod B: klawisze 1–5 (kategoria, potem przedmiot), mysz przez wirtualny kursor, więc Pointer Lock nie jest zrywany. */
import type { Combatant } from '../state/Combatant';
import { SHOP, denyReason, priceFor, type ItemId, type ShopCategory, type ShopItem } from '../state/Economy';
import type { Match } from '../state/Match';
import { GUNS, isGun, isNade } from '../weapons/WeaponDefs';
import { ICON, el, setClass, setStyle, setText, svg } from './dom';
import type { WeaponIcons } from './WeaponIcons';

const CATS: { id: ShopCategory; name: string }[] = [
  { id: 'pistols', name: 'Pistolety' },
  { id: 'smg', name: 'Pistolety maszynowe' },
  { id: 'rifles', name: 'Karabiny' },
  { id: 'gear', name: 'Wyposażenie' },
  { id: 'nades', name: 'Granaty' },
];

interface Card {
  item: ShopItem;
  root: HTMLButtonElement;
  price: HTMLElement;
  why: HTMLElement;
}

export class BuyMenu {
  readonly root = el('div', 'buy');
  readonly cursor = el('div', 'vcursor');
  open = false;
  private readonly cols = el('div', 'buy-cols');
  private readonly money = el('b');
  private readonly time = el('span');
  private cards: Card[] = [];
  private catEls: HTMLElement[] = [];
  private cat = -1;
  private match: Match | null = null;
  private me: Combatant | null = null;
  private team = '';
  private cx = 0;
  private cy = 0;
  private hover: Element | null = null;
  onBuy: (ok: boolean) => void = () => {};
  onHover: () => void = () => {};

  constructor(private readonly icons: WeaponIcons) {
    const auto = el('button', 'btn ghost', el('kbd', '', 'F'), 'Kup zestaw');
    auto.type = 'button';
    auto.addEventListener('click', () => this.autoBuy());
    this.root.append(
      el('div', 'buy-panel',
        el('header', '', el('h2', '', 'Sklep'), el('div', 'buy-money', svg(ICON.cart), this.money), this.time, el('div', 'grow'), auto, el('span', 'dim', el('kbd', '', 'B'), 'zamknij')),
        this.cols),
    );
  }

  show(match: Match, me: Combatant): void {
    this.match = match;
    this.me = me;
    if (this.team !== me.team) this.build();
    this.open = true;
    this.cat = -1;
    this.root.classList.add('on');
    this.cx = window.innerWidth / 2;
    this.cy = window.innerHeight / 2;
    this.moveCursor(0, 0);
    this.refresh();
  }

  hide(): void {
    this.open = false;
    this.root.classList.remove('on');
    this.cursor.classList.remove('on');
    this.hover?.classList.remove('hover');
    this.hover = null;
  }

  private build(): void {
    const me = this.me!;
    this.team = me.team;
    this.cards = [];
    this.catEls = [];
    this.cols.replaceChildren();
    CATS.forEach((cat, ci) => {
      const col = el('section', 'buy-col', el('h3', '', el('kbd', '', String(ci + 1)), cat.name));
      const items = SHOP.filter((s) => s.category === cat.id && (s.team === 'both' || s.team === me.team));
      items.forEach((item, i) => {
        const price = el('span', 'price');
        const why = el('span', 'why');
        const art = el('span', 'art');
        if (isGun(item.id) || isNade(item.id)) {
          const im = el('img');
          im.src = this.icons[item.id].photo;
          im.alt = '';
          im.draggable = false;
          if (isNade(item.id)) im.className = 'tall';
          art.append(im);
        } else art.append(svg(item.id === 'kit' ? ICON.kit : item.id === 'helmet' ? ICON.helmet : ICON.armor));
        const b = el('button', 'card', el('span', 'card-top', el('kbd', '', String(i + 1)), el('strong', '', item.name), price), art, el('span', 'desc', item.desc), why);
        b.type = 'button';
        b.addEventListener('click', () => this.buy(item.id));
        col.append(b);
        this.cards.push({ item, root: b, price, why });
      });
      this.cols.append(col);
      this.catEls.push(col);
    });
  }

  private buy(id: ItemId): boolean {
    const ok = this.match!.buy(this.me!, id);
    this.onBuy(ok);
    this.refresh();
    return ok;
  }

  /** Rozsądny zestaw za posiadane pieniądze: pancerz, karabin, zestaw, granaty. */
  autoBuy(): void {
    const c = this.me!;
    const m = this.match!;
    const tryBuy = (id: ItemId): boolean => !denyReason(c, id) && m.buy(c, id);
    const before = c.money;
    const rifle: ItemId = c.team === 'T' ? 'ak47' : 'm4a4';
    const smg: ItemId = c.team === 'T' ? 'mac10' : 'mp9';
    const good = c.arms.primary && GUNS[c.arms.primary.id].kind !== 'smg';
    const armor = priceFor(c, 'helmet');
    if (!good && c.money >= GUNS[rifle as 'ak47'].price + 650) tryBuy(rifle);
    else if (!c.arms.primary && c.money >= GUNS[smg as 'mp9'].price + 1000) tryBuy(smg);
    if (c.money >= armor) tryBuy('helmet');
    else tryBuy('kevlar');
    if (c.team === 'CT' && c.money >= 400) tryBuy('kit');
    if (c.arms.primary) for (const n of ['smoke', 'flash', 'he', 'flash'] as ItemId[]) tryBuy(n);
    this.onBuy(c.money < before);
    this.refresh();
  }

  key(code: string): boolean {
    if (code === 'KeyF') {
      this.autoBuy();
      return true;
    }
    const m = /^(?:Digit|Numpad)([1-9])$/.exec(code);
    if (!m) return false;
    const n = Number(m[1]) - 1;
    if (this.cat < 0) {
      if (n < CATS.length) this.setCat(n);
      return true;
    }
    const list = this.cards.filter((c) => c.item.category === CATS[this.cat].id);
    if (list[n]) this.buy(list[n].item.id);
    this.setCat(-1);
    return true;
  }

  private setCat(i: number): void {
    this.cat = i;
    this.catEls.forEach((e, k) => {
      e.classList.toggle('active', k === i);
      e.classList.toggle('muted', i >= 0 && k !== i);
    });
    this.onHover();
  }

  moveCursor(dx: number, dy: number): void {
    this.cx = Math.max(2, Math.min(window.innerWidth - 2, this.cx + dx));
    this.cy = Math.max(2, Math.min(window.innerHeight - 2, this.cy + dy));
    const locked = document.pointerLockElement !== null;
    this.cursor.classList.toggle('on', this.open && locked);
    if (!locked) return;
    this.cursor.style.transform = `translate(${this.cx}px,${this.cy}px)`;
    const h = document.elementFromPoint(this.cx, this.cy)?.closest('button') ?? null;
    if (h !== this.hover) {
      this.hover?.classList.remove('hover');
      h?.classList.add('hover');
      this.hover = h;
      if (h) this.onHover();
    }
  }

  click(): void {
    if (document.pointerLockElement) (this.hover as HTMLButtonElement | null)?.click();
  }

  refresh(): void {
    const c = this.me;
    if (!c || !this.open) return;
    setText(this.money, `$${c.money}`);
    setText(this.time, `Pozostało ${Math.ceil(this.match!.buyTimeLeft)} s`);
    for (const card of this.cards) {
      const why = denyReason(c, card.item.id);
      const owned = why === 'Już posiadasz' || why === 'Maksymalna liczba';
      setText(card.price, `$${priceFor(c, card.item.id)}`);
      setText(card.why, why ?? '');
      setClass(card.root, 'owned', owned);
      setClass(card.root, 'denied', why !== null && !owned);
      setStyle(card.root, 'cursor', why ? 'default' : 'pointer');
    }
  }
}
