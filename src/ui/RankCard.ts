/** Ranga: tabliczka z punktami, karta w menu i zmiana po meczu. */
import type { Profile } from '../state/Profile';
import { BANDS, PLACEMENT, bandOf, isRated } from '../state/Rating';
import { el, plural } from './dom';

const signed = (n: number): string => `${n < 0 ? '−' : '+'}${Math.abs(n).toLocaleString('pl-PL')}`;

/** Tabliczka w barwie rangi; bez punktów, dopóki trwają mecze wstępne. */
export function rankBadge(points: number | null, cls = ''): HTMLElement {
  const text = points === null ? '– – –' : points.toLocaleString('pl-PL', { useGrouping: 'always' } as unknown as Intl.NumberFormatOptions);
  const [head, ...rest] = points === null ? [text] : text.split(/\s/);
  const badge = el('span', `rk-badge ${cls}`, el('i'), el('b', '', head, rest.length > 0 && el('small', '', rest.join(' '))));
  badge.style.setProperty('--rk', points === null ? '#8b949c' : BANDS[bandOf(points)].color);
  return badge;
}

export function rankDelta(n: number): HTMLElement {
  return el('span', `rk-delta${n < 0 ? ' down' : ''}`, signed(n));
}

/** Karta w menu: tabliczka, droga do następnej rangi i ostatni mecz. */
export function rankCard(profile: Profile): HTMLElement {
  const r = profile.data.rating;
  const ready = isRated(r);
  const band = bandOf(r.points);
  const next = BANDS[band + 1];
  const last = profile.data.recent.find((m) => m.rating !== undefined)?.rating;
  const left = PLACEMENT - r.games;
  const from = BANDS[band].from;
  const bar = el('span', 'xp-bar rk-bar', el('i'));
  bar.style.setProperty('--p', `${ready ? (next ? ((r.points - from) / (next.from - from)) * 100 : 100) : (r.games / PLACEMENT) * 100}%`);
  const card = el('div', 'rk-card',
    el('div', 'rk-top', rankBadge(ready ? r.points : null), el('div', '', el('strong', '', ready ? BANDS[band].name : 'Bez rangi'),
      el('span', 'dim', ready ? `Rekord ${r.best.toLocaleString('pl-PL')}` : r.games ? `Jeszcze ${left} ${plural(left, 'mecz wstępny', 'mecze wstępne', 'meczów wstępnych')}` : `${PLACEMENT} mecze wstępne`)),
      ready && last !== undefined && rankDelta(last)),
    bar,
    el('span', 'dim', !ready ? 'Graj z botami „Dobrane”, a poznasz rangę' : next ? `${next.name} od ${next.from.toLocaleString('pl-PL')}` : 'Najwyższa ranga'));
  card.style.setProperty('--rk', ready ? BANDS[band].color : '#8b949c');
  return el('section', '', el('h3', '', 'Ranga'), card);
}

/** Zmiana rangi na ekranie końca. */
export function rankChange(profile: Profile): HTMLElement | false {
  const { change } = profile;
  if (change === null) return false;
  const r = profile.data.rating;
  const ready = isRated(r);
  const band = bandOf(r.points);
  const was = bandOf(r.points - change);
  const first = r.games === PLACEMENT;
  return el('div', 'end-rank', rankBadge(ready ? r.points : null),
    el('div', '', el('small', '', !ready ? `Mecz wstępny ${r.games} z ${PLACEMENT}` : first ? 'Twoja ranga' : band > was ? 'Awans' : band < was ? 'Spadek' : 'Ranga'),
      el('span', '', ready && el('b', '', BANDS[band].name), ready && !first && rankDelta(change))));
}
