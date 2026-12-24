/** Ramka powtórki: kto, co zrobił, postęp i podpowiedź, jak ją pominąć. */
import type { Clip } from '../replay/Highlights';
import type { Combatant } from '../state/Combatant';
import { avatar } from './Avatar';
import { ICON, el, setClass, setStyle, svg } from './dom';

export class ReplayView {
  private readonly bar = el('i');
  private readonly card = el('div', 'rp-card');
  private readonly rush = el('span', 'rp-rush', svg(ICON.fast));
  private readonly black = el('div', 'rp-black');
  readonly root = el('div', 'replay',
    el('div', 'rp-band rp-top', el('span', 'rp-label', svg(ICON.film), 'Najlepsza akcja meczu'), this.rush),
    el('div', 'rp-band rp-bottom', this.card, el('span', 'rp-skip', el('kbd', '', 'Spacja'), 'pomiń'), el('div', 'rp-bar', this.bar)),
    this.black);

  show(clip: Clip, star: Combatant, own: boolean): void {
    this.card.replaceChildren(avatar(star), el('div', '', el('b', clip.team.toLowerCase(), own ? `${clip.name} (Ty)` : clip.name), el('strong', '', clip.title), el('span', '', clip.detail)));
    this.update(0, 1);
    this.root.classList.add('on');
    // Przejście przez czerń zasłania zmianę meczu na nagranie.
    this.black.animate([{ opacity: 1 }, { opacity: 1, offset: 0.25 }, { opacity: 0 }], { duration: 700, easing: 'ease-out' });
    this.card.animate([{ opacity: 0, transform: 'translateX(-2em)' }, { opacity: 1, transform: 'none' }], { duration: 450, delay: 350, easing: 'ease-out', fill: 'backwards' });
  }

  update(progress: number, pace: number): void {
    setStyle(this.bar, 'transform', `scaleX(${progress.toFixed(4)})`);
    setClass(this.rush, 'on', pace > 1.5);
  }

  hide(): void {
    this.root.classList.remove('on');
  }
}
