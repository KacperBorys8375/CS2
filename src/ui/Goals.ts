/** Wyzwania w menu: dzienne i tygodniowe z postępem, czasem do zmiany i nagrodą za komplet. */
import { SPANS, SPAN_IDS, leftOf, setFor, type Span } from '../state/Challenges';
import type { Profile } from '../state/Profile';
import { ICON, el, plural, svg } from './dom';

function until(ms: number): string {
  const min = Math.max(1, Math.ceil(ms / 60_000));
  const h = Math.floor(min / 60);
  const days = Math.floor(h / 24);
  return days > 0 ? `${days} ${plural(days, 'dzień', 'dni', 'dni')}` : h > 0 ? `${h} h ${min % 60} min` : `${min} min`;
}

export function goalsPanel(profile: Profile, now = Date.now()): HTMLElement {
  const block = (span: Span): HTMLElement => {
    const { have } = profile.challenges[span];
    const { name, xp, better } = SPANS[span];
    const set = setFor(span, now);
    const done = set.filter((c, i) => have[i] >= c.n).length;
    return el('div', `goals${done === set.length ? ' all' : ''}`,
      el('header', '', el('b', '', name), el('span', 'dim', `nowe za ${until(leftOf(span, now))}`)),
      ...set.map((c, i) => {
        const ok = have[i] >= c.n;
        const row = el('div', `goal${ok ? ' done' : ''}`, el('span', '', c.text), ok ? svg(ICON.check) : el('b', '', `${have[i].toLocaleString('pl-PL')} / ${c.n.toLocaleString('pl-PL')}`), el('i'));
        row.style.setProperty('--p', `${(have[i] / c.n) * 100}%`);
        return row;
      }),
      el('footer', '', svg(ICON.crate), done === set.length ? 'Komplet, skrzynka odebrana' : `Każde +${xp} PD, komplet: ${better ? 'lepsza skrzynka' : 'skrzynka'}`));
  };
  return el('section', 'm-goals', el('h3', '', 'Wyzwania'), ...SPAN_IDS.map(block));
}
