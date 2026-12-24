/** Karty do wyboru przed rundą; cyfra wybiera, a do startu rundy można zmienić zdanie. */
import type { Combatant } from '../state/Combatant';
import type { Match } from '../state/Match';
import { KITS } from '../state/Retake';
import { ICON, el, setClass, svg } from './dom';
import { weaponIcon } from './WeaponArt';
import type { WeaponIcons } from './WeaponIcons';

export class OfferPanel {
  readonly root = el('div', 'offer');
  private cards: HTMLElement[] = [];
  private key = '';

  constructor(private readonly icons: WeaponIcons) {}

  update(m: Match, c: Combatant | null): void {
    const on = c !== null && c.alive && m.phase === 'freeze' && c.offer.length > 0;
    setClass(this.root, 'on', on);
    if (!on) return;
    const key = `${m.round}:${c.team}:${c.offer.join()}`;
    if (key !== this.key) {
      this.key = key;
      this.cards = c.offer.map((id, i) => this.kit(id, i, c));
      this.root.replaceChildren(...this.cards);
    }
    this.cards.forEach((e, i) => setClass(e, 'on', i === c.pick));
  }

  /** Próba generalna: przykładowe karty, żeby przeglądarka narysowała panel raz przy wczytywaniu. */
  rehearse(c: Combatant): () => void {
    this.root.replaceChildren(...[0, 1, 8].map((id, i) => this.kit(id, i, c)));
    this.root.firstElementChild!.classList.add('on');
    return () => {
      this.root.replaceChildren();
      this.key = '';
    };
  }

  /** Numer karty pod klawiszem albo null, gdy klawisz nie należy do panelu. */
  pick(code: string, c: Combatant): number | null {
    if (!this.root.classList.contains('on')) return null;
    const i = Number(/^(?:Digit|Numpad)([1-9])$/.exec(code)?.[1] ?? 0) - 1;
    return c.offer[i] === undefined ? null : i;
  }

  private kit(id: number, i: number, c: Combatant): HTMLElement {
    const k = KITS[id];
    return el('div', 'offer-card',
      el('div', 'offer-head', el('kbd', '', String(i + 1)), el('b', '', k.name)),
      el('div', 'offer-guns', ...k.guns[c.team].map((g) => weaponIcon(this.icons, g))),
      el('div', 'offer-extra', svg(k.helmet ? ICON.helmet : ICON.armor), ...k.nades.map((n) => weaponIcon(this.icons, n))));
  }
}
