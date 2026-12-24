/** Rozkazy dla botów pod Z: cyfra wybiera, drugie Z zamyka. */
import type { MapDef } from '../map/MapData';
import { RADIO_ORDERS, type RadioOrder } from '../state/Radio';
import { el, setClass } from './dom';

const NAME: Record<RadioOrder, string> = {
  follow: 'Za mną', goA: 'Idziemy na A', goB: 'Idziemy na B', hold: 'Trzymajcie pozycje', spread: 'Gramy swoje', drop: 'Rzućcie mi broń',
};

export class RadioMenu {
  readonly root = el('div', 'radio-menu');
  open = false;
  private readonly rows = RADIO_ORDERS.map((id, i) => el('div', 'tr-key', el('kbd', '', String(i + 1)), NAME[id]));
  onOrder: (o: RadioOrder) => void = () => {};

  constructor(private readonly map: MapDef) {
    this.root.append(el('b', '', 'Rozkaz dla botów'), ...this.rows);
  }

  private usable(o: RadioOrder): boolean {
    return o !== 'goB' || this.map.siteIds.length > 1;
  }

  toggle(on = !this.open): void {
    this.open = on;
    setClass(this.root, 'on', on);
    RADIO_ORDERS.forEach((o, i) => setClass(this.rows[i], 'none', !this.usable(o)));
  }

  /** Zwraca true, gdy klawisz należał do menu. */
  key(code: string): boolean {
    const m = /^(?:Digit|Numpad)([1-9])$/.exec(code);
    if (!m) return false;
    const o = RADIO_ORDERS[Number(m[1]) - 1];
    this.toggle(false);
    if (o && this.usable(o)) this.onOrder(o);
    return true;
  }
}
