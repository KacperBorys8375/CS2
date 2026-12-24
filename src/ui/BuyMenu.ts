/** Sklep pod B: klawisze 1–5 (kolumna, potem przedmiot), mysz przez wirtualny kursor, więc Pointer Lock nie jest zrywany. */
import type { Combatant } from '../state/Combatant';
import { SHOP, denyReason, priceFor, unused, type ItemId, type ShopCategory, type ShopItem } from '../state/Economy';
import type { Match } from '../state/Match';
import { GUNS, NADES, NADE_ORDER, isGun, isNade, type GunDef, type WeaponId } from '../weapons/WeaponDefs';
import { ICON, el, setClass, setStyle, setText, svg } from './dom';
import { weaponIcon } from './WeaponArt';
import type { WeaponIcons } from './WeaponIcons';

/** Kolumny jak w CS2; broń średnia ma dwa rzędy kafli obok siebie. */
const CATS: { name: string; of: ShopCategory[] }[] = [
  { name: 'Wyposażenie', of: ['gear'] },
  { name: 'Pistolety', of: ['pistols'] },
  { name: 'Broń średnia', of: ['smg', 'heavy'] },
  { name: 'Karabiny', of: ['rifles'] },
  { name: 'Granaty', of: ['nades'] },
];
/** Kolejność na liście. Osobno od `SHOP`, bo tamta jest częścią protokołu sieci. */
const ORDER: ItemId[] = ['galil', 'famas', 'ak47', 'm4a4', 'm4a1s', 'ssg08', 'sg553', 'aug', 'awp', 'g3sg1', 'scar20', 'flash', 'smoke', 'he', 'molotov', 'decoy'];
/** Klawisze kolejnych przedmiotów w kolumnie; w broni średniej jest ich więcej niż cyfr. */
const KEYS: readonly [code: string, label: string][] = [
  ...Array.from({ length: 9 }, (_, i): [string, string] => [`Digit${i + 1}`, String(i + 1)]), ['Digit0', '0'], ['Minus', '-'], ['Equal', '='],
];

const KIND: Record<GunDef['kind'], string> = {
  pistol: 'Pistolet', smg: 'Pistolet maszynowy', shotgun: 'Strzelba', mg: 'Karabin maszynowy', rifle: 'Karabin', sniper: 'Karabin snajperski', taser: 'Paralizator',
};

/** Limit granatów z CS2. Symulacja ogranicza tylko liczbę każdego rodzaju, więc łączny pilnuje sklep. */
const MAX_NADES = 4;
const NADE_LIMIT = `Limit ${MAX_NADES} granatów`;
const REFRESH_MS = 100;

/** Celność 0–1 z rozrzutu na stojąco; snajperki liczone z lunetą. */
const accuracy = (g: GunDef): number => {
  const a = g.kind === 'sniper' ? g.alt : g.acc;
  return Math.max(0.08, 1 - (a.stand + a.spread) / 18);
};

const STATS: { name: string; value: (g: GunDef) => number; text: (g: GunDef) => string }[] = [
  { name: 'Obrażenia', value: (g) => (g.damage * (g.pellets?.length ?? 1)) / 120, text: (g) => (g.pellets ? `${g.pellets.length} × ${g.damage}` : String(g.damage)) },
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
  /** Kropki na dole kafla: ile sztuk granatu już masz. */
  dots: HTMLElement;
  cat: number;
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
  private readonly bigMoney = el('b', 'buy-big');
  private readonly timeLabel = el('span');
  private readonly time = el('b');
  private readonly detail = el('footer', 'detail');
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
  private next = 0;
  /** Zakupy bieżącej rundy i poprzedniej rundy z zakupami. */
  private bought: { match: Match | null; round: number; list: ItemId[] } = { match: null, round: 0, list: [] };
  private last: ItemId[] = [];
  private readonly againBtn = el('button', 'buy-act', '[F4] Powtórz zakup');
  onBuy: (ok: boolean) => void = () => {};
  onHover: () => void = () => {};
  onClose: () => void = () => {};

  constructor(private readonly icons: WeaponIcons) {
    const act = (label: string, run: () => void): HTMLButtonElement => {
      const b = el('button', 'buy-act', label);
      b.type = 'button';
      b.addEventListener('click', run);
      return b;
    };
    this.againBtn.type = 'button';
    this.againBtn.addEventListener('click', () => this.rebuy());
    this.root.append(
      el('div', 'buy-panel',
        el('header', '', this.money, el('span', 'buy-time', this.timeLabel, this.time), this.nadeCount),
        this.cols, this.detail),
      el('div', 'buy-foot', this.bigMoney, el('div', 'buy-keys', el('span', '', '[PPM] Zwrot'), this.againBtn, act('[F3] Kup zestaw', () => this.autoBuy()), act('[B] Zamknij', () => this.onClose()))),
    );
  }

  /** Co pokazać postaci w rękach: wskazaną broń albo tę, którą gracz naprawdę trzyma. */
  get held(): WeaponId {
    const id = this.shown;
    return id && (isGun(id) || isNade(id)) ? id : this.me!.arms.active;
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
    this.shown = null;
    this.focus(me.arms.primary?.id ?? me.arms.secondary?.id ?? (me.team === 'T' ? 'ak47' : 'm4a4'));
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
      let n = 0;
      const lists = cat.of.map((of) => {
        const items = SHOP.filter((s) => s.category === of && (s.team === 'both' || s.team === me.team)).sort((a, b) => ORDER.indexOf(a.id) - ORDER.indexOf(b.id));
        return el('div', 'buy-list', ...items.map((item) => this.card(item, ci, KEYS[n++][1])));
      });
      const col = el('section', `buy-col${lists.length > 1 ? ' wide' : ''}`, el('h3', '', el('i', '', String(ci + 1)), cat.name), el('div', 'buy-lists', ...lists));
      this.cols.append(col);
      this.catEls.push(col);
    });
  }

  private card(item: ShopItem, cat: number, key: string): HTMLElement {
    const price = el('span', 'price');
    const why = el('span', 'why');
    const dots = el('span', 'dots');
    const b = el('button', `card ${item.category}`, el('i', 'key', key), el('strong', '', item.name), this.art(item.id), why, dots, price);
    b.type = 'button';
    b.dataset.item = item.id;
    b.addEventListener('click', () => this.buy(item.id));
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
    if (code === 'KeyR' || code === 'F4') {
      this.rebuy();
      return true;
    }
    if (code === 'KeyF' || code === 'F3') {
      this.autoBuy();
      return true;
    }
    const n = KEYS.findIndex(([c]) => c === code.replace('Numpad', 'Digit').replace('DigitSubtract', 'Minus'));
    if (n < 0) return false;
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

  click(): void {
    if (document.pointerLockElement) this.hover?.click();
  }

  /** Pasek pod listą: nazwa, opis i liczby porównawcze broni. */
  private focus(id: ItemId): void {
    if (this.shown === id) return;
    this.shown = id;
    const item = SHOP.find((s) => s.id === id && (s.team === 'both' || s.team === this.team))!;
    const fact = (k: string, v: string): HTMLElement => el('div', 'fact', el('span', '', k), el('b', '', v));
    const body: HTMLElement[] = [];
    if (isGun(id)) {
      const g = GUNS[id];
      for (const s of STATS) {
        const bar = el('i');
        bar.style.transform = `scaleX(${Math.max(0.08, Math.min(1, s.value(g))).toFixed(2)})`;
        const f = fact(s.name, s.text(g));
        f.append(el('div', 'bar', bar));
        body.push(f);
      }
      body.push(fact('Magazynek', String(g.mag)), fact(g.shellReload ? 'Zapas nabojów' : 'Zapasowe magazynki', String(g.reserve)), fact('Za zabójstwo', `$${g.killReward}`));
    } else if (isNade(id)) body.push(fact('Można nieść', String(NADES[id].max)), fact('Wszystkich granatów', `maks. ${MAX_NADES}`));
    else if (id === 'kit') body.push(fact('Bez zestawu', '10 s'), fact('Z zestawem', '5 s'));
    else body.push(fact('Pancerz', '100'), fact('Ochrona głowy', id === 'helmet' ? 'tak' : 'nie'));
    this.detail.replaceChildren(
      el('div', 'd-head', el('b', '', item.name), el('span', '', `${isGun(id) ? KIND[GUNS[id].kind] : isNade(id) ? 'Granat' : 'Wyposażenie'}. ${item.desc}`)), ...body);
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
    setText(this.nadeCount, `Granaty ${total} / ${MAX_NADES}`);
    setClass(this.nadeCount, 'full', total >= MAX_NADES);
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
