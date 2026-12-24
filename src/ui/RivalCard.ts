/** Rywal w interfejsie: karta w menu, wynik pojedynku po meczu i lista tego, co boty wiedzą o graczu. */
import { MAPS, MAP_IDS, type Team } from '../map/MapData';
import { famous } from '../state/Habits';
import type { Profile } from '../state/Profile';
import { SERIES, TRAITS, type Outcome, type Rival } from '../state/Rival';
import { ICON, el, plural, svg } from './dom';

const pips = (n: number, cls: string): HTMLElement => el('span', `rv-pips ${cls}`, ...Array.from({ length: SERIES }, (_, i) => el('i', i < n ? 'on' : '')));

/** Stan serii: wygrane gracza po lewej, rywala po prawej. */
function series(r: Rival): HTMLElement {
  const box = el('span', 'rv-series', pips(r.me, 'me'), el('b', '', `${r.me} : ${r.him}`), pips(r.him, 'him'));
  box.title = `Seria do ${SERIES} wygranych pojedynków`;
  return box;
}

export const rivalTitle = (r: Rival): string => `${r.name}, ${TRAITS[r.trait].name.toLowerCase()}`;

export function rivalCard(profile: Profile): HTMLElement {
  const { rival, beaten } = profile.data.memory;
  const card = rival
    ? el('div', 'rv-card', el('div', 'rv-top', svg(ICON.duel), el('div', '', el('strong', '', rival.name), el('span', 'dim', TRAITS[rival.trait].name)), series(rival)),
      el('span', 'dim', `${TRAITS[rival.trait].desc}.`),
      el('span', 'dim', `Od początku: Ty ${rival.kills}, ${rival.name} ${rival.deaths}`))
    : el('div', 'rv-card none', el('div', 'rv-top', svg(ICON.duel), el('div', '', el('strong', '', beaten.length ? `${beaten[0].name} pokonany` : 'Jeszcze nikt'),
      el('span', 'dim', 'Następnym rywalem zostanie bot, który najbardziej da Ci się we znaki'))));
  return el('section', '', el('h3', '', 'Rywal'), card);
}

const HEAD: Record<'me' | 'him', string> = { me: 'Pojedynek wygrany', him: 'Pojedynek przegrany' };

/** Pasek na ekranie końca meczu. */
export function rivalResult(o: Outcome | null): HTMLElement | false {
  if (!o) return false;
  const { rival, me, him, point, over } = o;
  const [title, text] = o.fresh
    ? [`Masz rywala: ${rivalTitle(rival)}`, `${him} ${plural(him, 'raz', 'razy', 'razy')} cię zabił i wróci w następnym meczu. ${TRAITS[rival.trait].desc}.`]
    : over && point === 'me' ? [`${rival.name} pokonany`, 'Seria jest Twoja, a z nią lepsza skrzynka.']
      : over ? ['Seria przegrana', `${rival.name} był lepszy. Zaczynacie od nowa.`]
        : [point ? HEAD[point] : 'Pojedynek bez zwycięzcy', `${rivalTitle(rival)}. ${point === 'me' ? 'Weźmie się za trening i następnym razem będzie lepszy.' : `Do końca serii: ${SERIES - Math.max(rival.me, rival.him)}.`}`];
  return el('div', `end-rival${point ? ` ${point}` : ''}`, svg(ICON.duel), el('div', '', el('b', '', title), el('span', '', text)),
    el('span', 'rv-score', `Ty ${me} : ${him} ${rival.name}`), !o.fresh && series(rival));
}

const SIDE: Record<Team, string> = { CT: 'jako antyterrorysta', T: 'jako terrorysta' };
const level = (s: number): string => (s > 0.75 ? 'na pamięć' : s > 0.5 ? 'dobrze' : 'słabo');

/** Czego boty nauczyły się o graczu, z możliwością wymazania. */
export function habitsPanel(profile: Profile, wipe: HTMLElement): HTMLElement {
  const { habits } = profile.data.memory;
  const blocks = MAP_IDS.flatMap((map) => (['CT', 'T'] as const).map((team) => {
    const list = famous(habits, map, team).slice(0, 4);
    return list.length > 0 && el('div', 'pf-habit', el('b', '', MAPS[map].name), el('span', 'dim', SIDE[team]), ...list.map((h) => {
      const row = el('span', 'pf-place', el('span', '', h.name), el('small', 'dim', level(h.sure)));
      row.style.setProperty('--p', `${Math.round(h.sure * 100)}%`);
      return row;
    }));
  })).filter((b) => b !== false);
  return el('section', 'pf-habits', el('h3', '', 'Boty znają Twoje miejsca'),
    blocks.length ? el('div', '', ...blocks) : el('p', 'dim', 'Jeszcze nic o Tobie nie wiedzą. Uczą się z meczów z bombą: skąd zabijasz i gdzie giniesz.'),
    blocks.length > 0 && el('footer', '', el('span', 'dim', 'Zaglądają tam i rzucają granaty. Miejsca, z których przestaniesz korzystać, z czasem zapomną.'), wipe));
}
