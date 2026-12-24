/** Karty zabójstw z bieżącej rundy: wachlarz na środku dołu ekranu, z obrazkiem tego, jak padł przeciwnik. */
import type { GameEvents } from '../state/Events';
import { isGun, isNade } from '../weapons/WeaponDefs';
import { ICON, el, replay, setStyle, svg } from './dom';

/** Kąt między sąsiednimi kartami w stopniach i liczba kart, które mieszczą się w wachlarzu. */
const STEP = 6;
const MOST = 5;

type Kill = Pick<GameEvents['kill'], 'weapon' | 'headshot'>;

/** Obrazek przyczyny: głowa, wybuch, ogień, ostrze, prąd albo zwykła czaszka. */
export function killPip({ weapon, headshot }: Kill): { icon: string; cls: string } {
  if (headshot) return { icon: ICON.head, cls: 'hs' };
  if (weapon === 'he' || weapon === 'bomb') return { icon: ICON.blast, cls: 'hot' };
  if (weapon === 'molotov') return { icon: ICON.flame, cls: 'hot' };
  if (weapon === 'zeus') return { icon: ICON.bolt, cls: 'zap' };
  if (weapon !== 'fall' && !isGun(weapon) && !isNade(weapon)) return { icon: ICON.blade, cls: '' };
  return { icon: ICON.skull, cls: '' };
}

export class KillCards {
  readonly root = el('div', 'kills');
  private readonly fan = el('div', 'fan');
  private count = 0;

  constructor() {
    this.root.append(this.fan);
  }

  clear(): void {
    this.count = 0;
    this.fan.replaceChildren();
    setStyle(this.fan, 'transform', 'none');
  }

  add(e: Kill, rival = false): void {
    this.count++;
    const { icon, cls } = killPip(e);
    let card: HTMLElement;
    if (this.count > MOST) {
      // Szósta i dalsze: ostatnia karta zmienia się w licznik.
      card = this.fan.lastElementChild as HTMLElement;
      card.className = 'kcard many';
      card.replaceChildren(el('b', '', String(this.count)), svg(icon, 'ico pip'));
    } else {
      const i = this.count - 1;
      card = el('div', `kcard ${rival ? 'rv' : cls}`, svg(rival ? ICON.duel : icon), svg(icon, 'ico pip'));
      card.style.setProperty('--turn', `${i * STEP}deg`);
      this.fan.append(card);
      setStyle(this.fan, 'transform', `rotate(${(-i * STEP) / 2}deg)`);
    }
    const flash = el('i');
    card.append(flash);
    replay(card, [{ opacity: 0, translate: '0 1.5em', scale: '1.25' }, { opacity: 1, translate: '0 -0.25em', scale: '1.06', offset: 0.6 }, { opacity: 1, translate: '0 0', scale: '1' }], 260);
    flash.animate([{ opacity: 0.9 }, { opacity: 0 }], { duration: 700, easing: 'ease-out' }).onfinish = () => flash.remove();
  }
}
