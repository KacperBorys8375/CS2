/** Lista zabójstw w prawym górnym rogu. */
import { shownName, type Combatant } from '../state/Combatant';
import type { GameEvents } from '../state/Events';
import { GUNS, isGun, isNade } from '../weapons/WeaponDefs';
import { ICON, el, svg } from './dom';
import { causeIcon } from './WeaponArt';
import type { WeaponIcons } from './WeaponIcons';

const MAX_ROWS = 6;
/** Czas wiersza w ms; własne zabójstwa i śmierć zostają półtora raza dłużej. */
const LIFE = 5000;

export class KillFeed {
  readonly root = el('div', 'feed');

  constructor(private readonly icons: WeaponIcons) {}

  clear(): void {
    this.root.replaceChildren();
  }

  add(e: GameEvents['kill'], me: Combatant | null, rival: Combatant | null = null): void {
    const row = el('div', 'kill');
    const name = (c: Combatant): HTMLElement => el('span', `n ${c.team.toLowerCase()}`, c === rival && svg(ICON.duel), shownName(c));
    const by = e.attacker && e.attacker !== e.victim ? e.attacker : null;
    const w = e.weapon;
    if (by) {
      if (e.blind) row.append(svg(ICON.blind));
      row.append(name(by));
      if (e.assist) row.append(el('span', 'plus', '+'), ...(e.flashAssist ? [svg(ICON.blind)] : []), name(e.assist));
      if (!by.body.onGround && isGun(w)) row.append(svg(ICON.air));
    }
    const cause = causeIcon(this.icons, w, e.attacker);
    if (w !== 'bomb' && w !== 'fall' && isNade(w)) cause.classList.add('nade');
    row.append(cause);
    if (by && isGun(w)) {
      if (GUNS[w].kind === 'sniper' && by.arms.zoom === 0 && by.arms.zoomResume === 0) row.append(svg(ICON.noscope));
      if (e.throughSmoke) row.append(svg(ICON.smoke));
      if (e.wallbang) row.append(svg(ICON.wall));
    }
    if (e.headshot) row.append(svg(ICON.head));
    row.append(name(e.victim));
    if (me && (by === me || e.assist === me)) row.classList.add('mine');
    if (me && e.victim === me) row.classList.add('lost');
    this.root.append(row);
    while (this.root.children.length > MAX_ROWS) this.root.firstElementChild!.remove();
    const life = row.classList.length > 1 ? LIFE * 1.5 : LIFE;
    window.setTimeout(() => row.classList.add('out'), life - 350);
    window.setTimeout(() => this.drop(row), life);
  }

  /** Po usunięciu wiersza pozostałe dojeżdżają do góry zamiast przeskakiwać. */
  private drop(row: HTMLElement): void {
    if (row.parentElement !== this.root) return;
    for (let r = row.nextElementSibling; r; r = r.nextElementSibling)
      r.animate([{ transform: 'translateY(2.375em)' }, { transform: 'none' }], { duration: 160, easing: 'ease-out' });
    row.remove();
  }
}
