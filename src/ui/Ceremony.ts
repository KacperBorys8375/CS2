/** Napisy nad drużyną ustawioną w rzędzie: prezentacja przed połową i podium po meczu. */
import { shownName, type Combatant } from '../state/Combatant';
import type { Match } from '../state/Match';
import { TEAM_NAME, avatar, emblem, playerColor } from './Avatar';
import type { Accolade } from './Accolades';
import { el, setStyle, svg } from './dom';

/** Po czerni i rozjaśnieniu karty pojawiają się po kolei. */
const FIRST_CARD = 0.9;

export class Ceremony {
  private readonly head = el('header', 'cer-head');
  private readonly cards = el('div', 'cer-cards');
  private readonly black = el('div', 'cer-black');
  private readonly skip = el('span', 'cer-skip', el('kbd', '', 'Spacja'), 'pomiń');
  readonly root = el('div', 'ceremony', this.head, this.cards, this.skip, this.black);
  private list: HTMLElement[] = [];
  private fade: Animation | null = null;

  /** Prezentacja przed połową meczu. */
  intro(match: Match, team: readonly Combatant[], skippable: boolean): void {
    const side = team[0].team;
    const ot = match.round > match.rules.half * 2;
    const title = ot ? 'Dogrywka' : match.round === 1 ? 'Pierwsza połowa' : 'Druga połowa';
    this.show(side, title, `Grasz po stronie ${side === 'T' ? 'terrorystów' : 'antyterrorystów'}`, team.map((c) => [avatar(c), this.name(c, match)]), 1, skippable);
  }

  /** Podium: drużyna gracza, najlepsi w środku. */
  podium(match: Match, team: readonly Combatant[], accolades: ReadonlyMap<Combatant, Accolade>, stats: (c: Combatant) => [string, string][]): void {
    const side = team[0].team;
    const { winner, human } = match;
    const title = match.rules.waves ? `Fala ${match.round}` : !winner ? 'Remis' : human ? (winner === side ? 'Zwycięstwo' : 'Porażka') : `${TEAM_NAME[winner]} wygrywają`;
    const mine = side === 'T' ? match.score.T : match.score.CT, theirs = side === 'T' ? match.score.CT : match.score.T;
    this.show(side, title, match.rules.waves ? match.map.name : `${mine} : ${theirs} · ${match.map.name}`, team.map((c) => {
      const a = accolades.get(c);
      return [
        a ? el('div', 'cer-award', svg(a.icon), el('b', '', a.title), el('span', '', a.text)) : null,
        avatar(c), this.name(c, match), el('dl', '', ...stats(c).map(([k, v]) => el('div', '', el('dt', '', k), el('dd', '', v)))),
      ];
    }), 0.5, true);
    this.root.classList.add('podium');
    this.root.classList.toggle('lost', winner !== null && human !== null && winner !== side);
  }

  private name(c: Combatant, match: Match): HTMLElement {
    const b = el('b', 'cer-name', shownName(c), c === match.me && el('i', '', 'Ty'));
    b.style.color = playerColor(c);
    return b;
  }

  private show(side: 'T' | 'CT', title: string, sub: string, cards: (HTMLElement | null)[][], every: number, skippable: boolean): void {
    this.fade?.cancel();
    this.fade = null;
    this.root.className = `ceremony on ${side.toLowerCase()}`;
    this.head.replaceChildren(emblem(side), el('div', '', el('strong', '', title), el('span', '', sub)));
    this.skip.classList.toggle('none', !skippable);
    this.list = cards.map((parts) => el('div', 'cer-card', ...parts));
    this.cards.replaceChildren(...this.list);
    this.head.animate([{ opacity: 0, transform: 'translate(-50%, -1em)' }, { opacity: 1, transform: 'translate(-50%, 0)' }], { duration: 500, delay: 500, easing: 'ease-out', fill: 'backwards' });
    this.list.forEach((c, i) => c.animate([{ opacity: 0, filter: 'brightness(3)' }, { opacity: 1, filter: 'none' }], { duration: 350, delay: (FIRST_CARD + i * every) * 1000, easing: 'ease-out', fill: 'backwards' }));
    this.black.animate([{ opacity: 1 }, { opacity: 1, offset: 0.45 }, { opacity: 0 }], { duration: 900, easing: 'ease-in-out' });
  }

  /** Położenie karty nad głową w ułamkach ekranu. */
  readonly put = (i: number, x: number, y: number): void => {
    const c = this.list[i];
    if (c) setStyle(c, 'transform', `translate(${(x * window.innerWidth).toFixed(1)}px, ${(y * window.innerHeight).toFixed(1)}px) translate(-50%, -100%)`);
  };

  /** Ściemnienie tuż przed końcem; 0 = pełny obraz. */
  dim(k: number): void {
    setStyle(this.black, 'opacity', k.toFixed(2));
  }

  /** Chowa napisy, a czerń odsłania grę. */
  hide(): void {
    if (!this.root.classList.contains('on') || this.fade) return;
    this.root.classList.add('out');
    this.dim(0);
    this.fade = this.black.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 450, easing: 'ease-out' });
    this.fade.onfinish = () => {
      this.fade = null;
      this.root.classList.remove('on');
    };
  }
}
