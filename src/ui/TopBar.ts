/** Górny pasek: czas, wynik, liczba żywych i karty zawodników obu drużyn. */
import type { Team } from '../map/MapData';
import type { Combatant } from '../state/Combatant';
import type { Match } from '../state/Match';
import type { DamageLog } from './DamageLog';
import { avatar, playerColor } from './Avatar';
import { weaponIcon } from './WeaponArt';
import type { WeaponIcons } from './WeaponIcons';
import { ICON, clock, el, setClass, setStyle, setText, svg } from './dom';

interface Card {
  c: Combatant;
  /** Dla kogo zbudowano kartę: w sieci miejsce bota może zająć gracz, a po połowie zmieniają się strony. */
  name: string;
  team: Team;
  root: HTMLElement;
  bar: HTMLElement;
  /** W czasie zakupów: pieniądze i broń kolegi, żeby wiedzieć, kto może kupić, a komu brakuje. */
  buy: HTMLElement | null;
  buyKey: string;
}

const SIDES: Team[] = ['CT', 'T'];

export class TopBar {
  readonly root: HTMLElement;
  private readonly timer = el('div', 'timer');
  private readonly bomb = svg(ICON.bomb, 'ico timer-bomb');
  private readonly foes = svg(ICON.skull, 'ico timer-foes');
  private readonly clockBox = el('div', 'clock', this.foes, this.timer, this.bomb);
  private readonly wave = el('b', 'wave');
  private readonly score: Record<Team, HTMLElement> = { T: el('b', 't'), CT: el('b', 'ct') };
  /** Ilu żyje po obu stronach, jak „5 vs 5” pod zegarem. */
  private readonly alive = el('div', 'versus');
  private readonly side: Record<Team, HTMLElement> = { T: el('div', 'cards t'), CT: el('div', 'cards ct') };
  private cards: Card[] = [];
  private friendly: Team | null = null;
  private match: Match | null = null;

  constructor(private readonly icons: WeaponIcons) {
    this.root = el('div', 'top',
      this.side.CT, el('div', 'mid', this.clockBox, el('div', 'scores', this.score.CT, this.score.T, this.wave), this.alive), this.side.T);
  }

  /** Czy karty nadal opisują ten sam skład. */
  private fits(m: Match): boolean {
    if (this.match !== m || this.cards.length !== m.combatants.length || this.friendly !== (m.human?.team ?? null)) return false;
    for (const k of this.cards) if (k.name !== k.c.name || k.team !== k.c.team) return false;
    return true;
  }

  build(match: Match): void {
    if (this.fits(match)) {
      for (const { root } of this.cards) root.querySelector('.pc-dmg')?.remove();
      return;
    }
    this.match = match;
    this.friendly = match.human?.team ?? null;
    this.cards = [];
    for (const t of SIDES) {
      const list = match.team(t);
      // Gracz zawsze najbliżej zegara, po obu stronach lustrzanie.
      const { me } = match;
      list.sort((a, b) => Number(b === me) - Number(a === me) || a.id - b.id);
      if (t === 'CT') list.reverse();
      const box = this.side[t];
      box.replaceChildren();
      for (const c of list) {
        const bar = el('i');
        const known = this.friendly === null || this.friendly === t;
        const buy = this.friendly === t ? el('div', 'pc-buy') : null;
        const root = el('div', `pc${c === match.me ? ' me' : ''}${known ? '' : ' foe'}`, avatar(c), svg(ICON.skull, 'ico skull'), c === match.rival && svg(ICON.duel, 'ico rv'), known && el('div', 'pc-hp', bar), svg(ICON.bomb, 'ico pc-c4'), buy);
        root.style.setProperty('--pc', this.friendly === null ? `var(--${t.toLowerCase()})` : playerColor(c));
        box.append(root);
        this.cards.push({ c, name: c.name, team: c.team, root, bar, buy, buyKey: '' });
      }
    }
  }

  /** Ikona bomby mruga w rytm pikania, więc przyspiesza razem z nim. */
  beep(): void {
    this.bomb.animate([{ opacity: 1, transform: 'scale(1.14)' }, { opacity: 0.5, transform: 'scale(1)' }], { duration: 420, easing: 'ease-out' });
  }

  /** Pieniądze i broń drużyny pod kartami; wołane tylko przy otwartym sklepie. */
  updateBuy(): void {
    for (const card of this.cards) {
      const { c, buy } = card;
      if (!buy) continue;
      const gun = c.arms.primary?.id ?? c.arms.secondary?.id;
      const key = `${c.money}|${gun}`;
      if (key === card.buyKey) continue;
      card.buyKey = key;
      buy.replaceChildren(el('span', '', `$${c.money}`), ...(gun ? [weaponIcon(this.icons, gun)] : []));
    }
  }

  /** Po rundzie pod przeciwnikami: ile gracz im zadał i ile od nich dostał. */
  report(log: DamageLog): void {
    for (const { c, root } of this.cards) {
      if (this.friendly === null || c.team === this.friendly) continue;
      root.querySelector('.pc-dmg')?.remove();
      const { dealt, taken } = log.with(c);
      if (!dealt.hits && !taken.hits) continue;
      root.append(el('div', 'pc-dmg', el('span', dealt.hits ? 'dealt' : 'none', String(dealt.damage)), el('span', taken.hits ? 'taken' : 'none', String(taken.damage))));
    }
  }

  update(m: Match, target: Combatant | null): void {
    // W sieci gracz może w trakcie rundy zająć miejsce bota.
    if (!this.fits(m)) this.build(m);
    const planted = (m.bomb.state === 'planted' || m.bomb.state === 'exploded') && m.phase !== 'freeze';
    const { waves = false } = m.mode;
    setClass(this.root, 'waves', waves);
    setText(this.wave, waves ? `Fala ${m.round}` : '');
    const hunted = waves && m.phase !== 'freeze';
    setClass(this.clockBox, 'foes', hunted);
    const running = m.phase === 'live' || m.phase === 'freeze' || m.phase === 'warmup';
    const left = m.timeLeft;
    setClass(this.clockBox, 'planted', planted);
    setClass(this.clockBox, 'low', !planted && m.phase === 'live' && left < 11);
    setClass(this.clockBox, 'freeze', m.phase === 'freeze' || m.phase === 'warmup');
    // Po rozstrzygnięciu zegar zostaje na czasie, w którym runda się skończyła.
    if (hunted) setText(this.timer, String(m.foesLeft));
    else if (!planted && running) setText(this.timer, m.mode.id === 'training' ? '∞' : clock(left));
    for (const t of SIDES) setText(this.score[t], String(m.score[t]));
    setText(this.alive, waves || m.mode.respawn > 0 ? '' : `${m.aliveCount('CT')} na ${m.aliveCount('T')}`);
    for (const { c, root, bar } of this.cards) {
      setClass(root, 'dead', !c.alive);
      setClass(root, 'seen', c === target && c !== m.human);
      setClass(root, 'low', c.hp <= 25);
      setStyle(bar, 'transform', `scaleX(${c.hp / c.maxHp})`);
      setClass(root, 'c4', c.arms.c4 && this.friendly !== 'CT');
    }
  }
}
