/** Wynik rundy w układzie CS2: wielki tytuł w barwie drużyny, a po chwili pasek najlepszego zawodnika i ciekawostka. */
import type { GameEvents, RoundEndReason } from '../state/Events';
import type { Match } from '../state/Match';
import { waveReward } from '../state/Waves';
import { TEAM_NAME, avatar } from './Avatar';
import { ICON, el, plural, svg } from './dom';

export const REASON: Record<RoundEndReason, string> = {
  elimination: 'Przeciwnicy wyeliminowani', bomb: 'Bomba wybuchła', defuse: 'Bomba rozbrojona', time: 'Czas minął',
};
export const REASON_ICON: Record<RoundEndReason, string> = {
  elimination: ICON.skull, bomb: ICON.blast, defuse: ICON.kit, time: ICON.clock,
};

export class RoundEnd {
  readonly root = el('div', 'win-panel');

  show(m: Match, e: GameEvents['roundEnd'], fact: string): void {
    const t = e.winner;
    const my = m.human?.team;
    const { waves } = m.rules;
    const { mvp } = e;
    const n = mvp?.roundKills ?? 0;
    const why = e.reason === 'bomb' ? 'za podłożenie bomby' : e.reason === 'defuse' ? 'za rozbrojenie bomby'
      : n >= 5 ? 'za wybicie całej drużyny' : n > 0 ? `za ${n} ${plural(n, 'zabójstwo', 'zabójstwa', 'zabójstw')}` : 'za obronę bombsite\'ów';
    const title = waves ? (t === 'CT' ? `Fala ${m.round} odparta` : `Fala ${m.round} was pokonała`) : `${TEAM_NAME[t]} wygrywają`;
    const note = waves ? (t === 'CT' ? `Każdy dostaje $${waveReward(m.round)}` : 'Nikt z obrońców nie przeżył') : fact;
    this.root.className = `win-panel on ${t.toLowerCase()}${my && my !== t ? ' lost' : ''}`;
    const head = el('div', 'win-title', el('b', '', title), el('i'));
    const strip = el('div', 'win-strip',
      !waves && mvp && avatar(mvp),
      !waves && mvp && el('div', 'win-mvp', el('span', '', svg(ICON.star), 'MVP rundy'), el('div', '', el('b', t.toLowerCase(), mvp.name), ` ${why}`)),
      el('div', 'win-why', el('span', '', svg(REASON_ICON[e.reason]), REASON[e.reason]), note && el('small', '', note)));
    this.root.replaceChildren(head, strip);
    head.animate([{ transform: 'scaleX(0)' }, { transform: 'none' }], { duration: 250, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1)' });
    (head.lastElementChild as HTMLElement).animate([{ opacity: 0.95 }, { opacity: 0 }], { duration: 420, delay: 90, easing: 'ease-out', fill: 'backwards' });
    strip.animate([{ opacity: 0, transform: 'translateY(-1.5em)' }, { opacity: 1, transform: 'none' }], { duration: 280, delay: 1000, easing: 'ease-out', fill: 'backwards' });
  }

  hide(): void {
    // Nie przez setClass: show() podmienia całą listę klas, więc jego pamięć podręczna by się pomyliła.
    this.root.classList.remove('on');
  }
}
