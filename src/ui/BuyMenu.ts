/** Sklep pod B: klawisze 1–6 (kategoria, potem przedmiot), mysz przez wirtualny kursor, więc Pointer Lock nie jest zrywany. */
import type { Combatant } from '../state/Combatant';
import { SHOP, denyReason, priceFor, unused, type ItemId, type ShopCategory, type ShopItem } from '../state/Economy';
import type { Match } from '../state/Match';
import { GUNS, NADES, NADE_ORDER, isGun, isNade, type GunDef } from '../weapons/WeaponDefs';
import { avatar } from './Avatar';
import { ICON, el, setClass, setStyle, setText, svg } from './dom';
import { weaponIcon } from './WeaponArt';
import type { WeaponIcons } from './WeaponIcons';

const CATS: { id: ShopCategory; name: string }[] = [
  { id: 'gear', name: 'Wyposażenie' },
  { id: 'pistols', name: 'Pistolety' },
  { id: 'smg', name: 'Pistolety masz.' },
  { id: 'heavy', name: 'Ciężka broń' },
  { id: 'rifles', name: 'Karabiny' },
  { id: 'nades', name: 'Granaty' },
];

const KIND: Record<GunDef['kind'], string> = {
  pistol: 'Pistolet', smg: 'Pistolet maszynowy', shotgun: 'Strzelba', mg: 'Karabin maszynowy', rifle: 'Karabin', sniper: 'Karabin snajperski', taser: 'Paralizator',
};

/** Limit granatów z CS2. Symulacja ogranicza tylko liczbę każdego rodzaju, więc łączny pilnuje sklep. */
const MAX_NADES = 4;
const NADE_LIMIT = `Limit ${MAX_NADES} granatów`;
const REFRESH_MS = 100;

/** Celność 0–1 z rozrzutu na stojąco; snajperki liczone z lunetą. */
const accuracy = (g: GunDef): number => Math.max(0.08, 1 - (g.inaccStand + g.spread) / 12);

const STATS: { name: string; value: (g: GunDef) => number; text: (g: GunDef) => string }[] = [
  { name: 'Obrażenia', value: (g) => (g.damage * (g.pellets ?? 1)) / 120, text: (g) => (g.pellets ? `${g.pellets} × ${g.damage}` : String(g.damage)) },
  { name: 'Szybkostrzelność', value: (g) => g.rpm / 900, text: (g) => String(g.rpm) },
  { name: 'Celność', value: accuracy, text: (g) => String(Math.round(accuracy(g) * 100)) },
  { name: 'Mobilność', value: (g) => (g.speed - 180) / 65, text: (g) => String(g.speed) },
  { name: 'Przebijanie pancerza', value: (g) => g.armorPen, text: (g) => `${Math.round(g.armorPen * 100)}%` },
];

interface Card {
  item: ShopItem;
  root: HTMLButtonElement;
  price: HTMLElement;
  why: HTMLElement;
  count: HTMLElement;
}

/** Odpowiednik broni po drugiej stronie. */
const TWIN: Partial<Record<ItemId, ItemId>> = {
  ak47: 'm4a4', m4a4: 'ak47', m4a1s: 'ak47', galil: 'famas', famas: 'galil', sg553: 'aug', aug: 'sg553', g3sg1: 'scar20', scar20: 'g3sg1',
  mac10: 'mp9', mp9: 'mac10', sawedoff: 'mag7', mag7: 'sawedoff', tec9: 'fiveseven', fiveseven: 'tec9',
};

export class BuyMenu {
  readonly root = el('div', 'buy');
  readonly cursor = el('div', 'vcursor');
  open = false;
  private readonly cols = el('div', 'buy-cols');
  private readonly money = el('b');
  private readonly time = el('b');
  private readonly mates = el('div', 'mates');
  private readonly detail = el('aside', 'detail');
  private cards: Card[] = [];
  private catEls: HTMLElement[] = [];
  private nadeCount = el('span', 'limit');
  private cat = -1;
  private match: Match | null = null;
  private me: Combatant | null = null;
  private team = '';
  private cx = 0;
  private cy = 0;
  private hover: HTMLButtonElement | null = null;
  private shown: ItemId | null = null;
  private matesKey = '';
  private next = 0;
  /** Zakupy bieżącej rundy i poprzedniej rundy z zakupami. */
  private bought: { match: Match | null; round: number; list: ItemId[] } = { match: null, round: 0, list: [] };
  private last: ItemId[] = [];
  private readonly againBtn = el('button', 'btn small', el('kbd', '', 'R'), 'Powtórz zakup');
  onBuy: (ok: boolean) => void = () => {};
  onHover: () => void = () => {};

  constructor(private readonly icons: WeaponIcons) {
    const auto = el('button', 'btn small', el('kbd', '', 'F'), 'Kup zestaw');
    auto.type = 'button';
    auto.addEventListener('click', () => this.autoBuy());
    this.againBtn.type = 'button';
    this.againBtn.addEventListener('click', () => this.rebuy());
    this.root.append(
      el('div', 'buy-panel',
        el('header', '',
          el('div', 'buy-money', this.money),
          el('div', 'buy-time', 'Pozostały czas zakupów', this.time),
          el('div', 'buy-keys', this.againBtn, auto, el('span', '', el('kbd', '', 'B'), 'Zamknij'))),
        el('div', 'buy-main', el('aside', 'team-loadout', el('h3', '', 'Twoja drużyna'), this.mates), this.cols, this.detail)),
    );
  }

  show(match: Match, me: Combatant): void {
    this.match = match;
    this.me = me;
    if (this.team !== me.team) this.build();
    const b = this.bought;
    if (b.match !== match || b.round !== match.round) {
      if (b.list.length) this.last = b.list;
      this.bought = { match, round: match.round, list: [] };
    }
    setClass(this.againBtn, 'off', this.last.length === 0);
    this.open = true;
    this.setCat(-1);
    this.root.classList.add('on');
    this.cx = window.innerWidth / 2;
    this.cy = window.innerHeight / 2;
    this.moveCursor(0, 0);
    this.focus(me.arms.primary?.id ?? (me.team === 'T' ? 'ak47' : 'm4a4'));
    this.refresh(true);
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
      const col = el('section', 'buy-col', el('h3', '', el('kbd', '', String(ci + 1)), cat.name, cat.id === 'nades' && this.nadeCount));
      const items = SHOP.filter((s) => s.category === cat.id && (s.team === 'both' || s.team === me.team));
      items.forEach((item, i) => {
        const price = el('span', 'price');
        const why = el('span', 'why');
        const count = el('span', 'count');
        const b = el('button', `card ${cat.id}`, el('kbd', '', String(i + 1)), count, this.art(item.id), el('span', 'card-foot', el('strong', '', item.name), price), why);
        b.type = 'button';
        b.dataset.item = item.id;
        b.addEventListener('click', () => this.buy(item.id));
        b.addEventListener('pointerenter', () => this.focus(item.id));
        col.append(b);
        this.cards.push({ item, root: b, price, why, count });
      });
      this.cols.append(col);
      this.catEls.push(col);
    });
  }

  private art(id: ItemId): HTMLElement {
    const box = el('span', 'art');
    if (isGun(id) || isNade(id)) {
      const im = el('img');
      im.src = this.icons[id].photo;
      im.alt = '';
      im.draggable = false;
      if (isNade(id)) im.className = 'tall';
      box.append(im);
    } else if (id === 'helmet') box.append(svg(ICON.armor), svg(ICON.helmetOnly));
    else box.append(svg(id === 'kit' ? ICON.kit : ICON.armor));
    return box;
  }

  private nades(): number {
    const n = this.me!.arms.nades;
    return NADE_ORDER.reduce((s, id) => s + n[id], 0);
  }

  private deny(id: ItemId): string | null {
    return denyReason(this.me!, id) ?? (isNade(id) && this.nades() >= MAX_NADES ? NADE_LIMIT : null);
  }

  private buy(id: ItemId): boolean {
    const ok = this.take(id);
    this.focus(id);
    this.onBuy(ok);
    const card = this.cards.find((c) => c.item.id === id);
    card?.root.animate(ok
      ? [{ transform: 'scale(0.96)' }, { transform: 'none' }]
      : [{ transform: 'translateX(-0.25em)' }, { transform: 'translateX(0.25em)' }, { transform: 'none' }], { duration: ok ? 120 : 160 });
    this.refresh(true);
    return ok;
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

  /** To samo co w ostatniej rundzie z zakupami; po zmianie stron z odpowiednikami drugiej drużyny. */
  private rebuy(): void {
    const c = this.me!;
    let any = false;
    for (const id of this.last) {
      const ours = SHOP.some((s) => s.id === id && (s.team === 'both' || s.team === c.team));
      const want = ours ? id : TWIN[id];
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
    this.refresh(true);
  }

  key(code: string): boolean {
    if (code === 'KeyR') {
      this.rebuy();
      return true;
    }
    if (code === 'KeyF') {
      this.autoBuy();
      return true;
    }
    const m = /^(?:Digit|Numpad)([1-9])$/.exec(code);
    if (!m) return false;
    const n = Number(m[1]) - 1;
    if (this.cat < 0) {
      if (n < CATS.length) {
        this.setCat(n);
        this.onHover();
      }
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

  click(): void {
    if (document.pointerLockElement) this.hover?.click();
  }

  /** Panel szczegółów: miniatura, opis i paski porównawcze broni. */
  private focus(id: ItemId): void {
    if (this.shown === id) return;
    this.shown = id;
    const item = SHOP.find((s) => s.id === id)!;
    const fact = (k: string, v: string): HTMLElement => el('div', 'fact', el('span', '', k), el('b', '', v));
    const body = el('div', 'stats');
    if (isGun(id)) {
      const g = GUNS[id];
      for (const s of STATS) {
        const bar = el('i');
        bar.style.transform = `scaleX(${Math.max(0.08, Math.min(1, s.value(g))).toFixed(2)})`;
        body.append(el('div', 'stat-row', el('span', '', s.name), el('b', '', s.text(g)), el('div', 'bar', bar)));
      }
      body.append(fact('Magazynek', `${g.mag} / ${g.reserve}`), fact('Nagroda za zabójstwo', `$${g.killReward}`));
    } else if (isNade(id)) body.append(fact('Można nieść', String(NADES[id].max)), fact('Wszystkich granatów', `maks. ${MAX_NADES}`));
    else if (id === 'kit') body.append(fact('Bez zestawu', '10 s'), fact('Z zestawem', '5 s'));
    else body.append(fact('Pancerz', '100'), fact('Ochrona głowy', id === 'helmet' ? 'tak' : 'nie'));
    this.detail.replaceChildren(
      this.art(id),
      el('div', 'd-head', el('b', '', item.name), el('span', '', isGun(id) ? KIND[GUNS[id].kind] : isNade(id) ? 'Granat' : 'Wyposażenie')),
      el('p', '', item.desc), body);
  }

  refresh(force = false): void {
    const c = this.me;
    if (!c || !this.open) return;
    const t = performance.now();
    if (!force && t < this.next) return;
    this.next = t + REFRESH_MS;
    setText(this.money, `$${c.money}`);
    const left = Math.ceil(this.match!.buyTimeLeft);
    setText(this.time, Number.isFinite(left) ? `${left} s` : 'bez limitu');
    setClass(this.time, 'low', left <= 5);
    const total = this.nades();
    setText(this.nadeCount, `${total} / ${MAX_NADES}`);
    setClass(this.nadeCount, 'full', total >= MAX_NADES);
    for (const card of this.cards) {
      const id = card.item.id;
      const why = this.deny(id);
      const owned = why === 'Już posiadasz' || why === 'Maksymalna liczba';
      const poor = why === 'Za mało pieniędzy';
      setText(card.price, `$${priceFor(c, id)}`);
      const back = this.canReturn(id);
      setClass(card.root, 'back', back);
      setText(card.why, back ? 'PPM: zwrot' : owned ? 'Posiadasz' : poor || !why ? '' : why);
      const n = isNade(id) ? c.arms.nades[id] : 0;
      setText(card.count, n > 0 ? `${n}/${NADES[id as 'he'].max}` : '');
      setClass(card.root, 'owned', owned);
      setClass(card.root, 'denied', why !== null && !owned);
      setClass(card.root, 'poor', poor);
    }
    this.refreshMates(c);
  }

  /** Co mają koledzy — pomaga zdecydować, kto kupuje AWP albo komu brakuje pieniędzy. */
  private refreshMates(me: Combatant): void {
    const list = this.match!.team(me.team);
    let key = '';
    for (const c of list) key += `${c.id}:${c.money}:${c.arms.primary?.id}:${c.arms.secondary?.id}:${c.armor}:${c.helmet}:${c.kit}:${c.arms.c4}:${NADE_ORDER.map((n) => c.arms.nades[n]).join('')}|`;
    if (key === this.matesKey) return;
    this.matesKey = key;
    this.mates.replaceChildren(...list.map((c) => {
      const a = c.arms;
      const gun = a.primary?.id ?? a.secondary?.id;
      const extra = el('span', 'extra', c.armor > 0 && svg(c.helmet ? ICON.helmet : ICON.armor), c.kit && svg(ICON.kit), a.c4 && svg(ICON.bomb));
      for (const n of NADE_ORDER) for (let k = 0; k < a.nades[n]; k++) extra.append(weaponIcon(this.icons, n));
      return el('div', `mate${c === this.match?.human ? ' me' : ''}`, avatar(c),
        el('div', 'mate-top', el('b', '', c.name), el('span', 'price', `$${c.money}`)),
        el('div', 'mate-gear', gun && weaponIcon(this.icons, gun), extra));
    }));
  }
}
