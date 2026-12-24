/** Ekran startowy: agent na środku (rysuje go gra), pod nim karta gracza, po lewej skróty, po prawej ranga i wyzwania. */
import { MAPS, type Team } from '../map/MapData';
import { MODES, mapFor, seatsOf } from '../state/Modes';
import type { Profile } from '../state/Profile';
import { isRated } from '../state/Rating';
import { AGENTS } from '../weapons/Skins';
import { TEAM_NAME } from './Avatar';
import { goalsPanel } from './Goals';
import { levelBadge, xpBar } from './ProfilePage';
import { rankBadge, rankCard } from './RankCard';
import { rivalCard } from './RivalCard';
import type { SettingsStore } from './Settings';
import { ICON, el, plural, svg } from './dom';

export interface HomeActions {
  wire<T extends HTMLButtonElement>(b: T, fn: () => void): T;
  open(tab: 'main' | 'multi' | 'gear' | 'arsenal' | 'profile'): void;
  crates(): void;
  /** Przycisk „Graj” z bieżącymi ustawieniami. */
  go: HTMLButtonElement;
  plan: HTMLCanvasElement;
  /** Odśwież stronę po zmianie agenta albo strony. */
  redraw(): void;
}

export const sideOf = (t: Team | 'spec'): Team => (t === 'T' ? 'T' : 'CT');

export function homePage(store: SettingsStore, profile: Profile, act: HomeActions): HTMLElement {
  const s = store.data;
  const mode = MODES[s.mode];
  const map = mapFor(s.mode, s.map);
  const tile = (icon: string, title: string, text: string, fn: () => void, hot = false): HTMLElement =>
    act.wire(el('button', `ho-tile${hot ? ' hot' : ''}`, svg(icon), el('strong', '', title), el('span', '', text)), fn);

  const shot = el('canvas');
  shot.width = shot.height = 320;
  shot.getContext('2d')!.drawImage(act.plan, 0, 0, 320, 320);
  const side = s.team === 'spec' ? 'Obserwator' : TEAM_NAME[seatsOf(s.mode, s.team) ? s.team : 'CT'];
  const change = act.wire(el('button', 'btn small', 'Zmień'), () => act.open('main'));
  const play = el('section', 'ho-play', el('div', 'map-art', shot), el('div', 'ho-info', el('small', '', mode.name), el('strong', '', MAPS[map].name), el('span', '', side)), el('div', 'ho-go', act.go, change));

  const { crates } = profile;
  const left = el('div', 'ho-left', play,
    crates > 0
      ? tile(ICON.crate, `${crates} ${plural(crates, 'skrzynka', 'skrzynki', 'skrzynek')}`, 'Czeka na otwarcie', act.crates, true)
      : tile(ICON.star, 'Ekwipunek', 'Malowania, noże i rękawice', () => act.open('gear')),
    tile(ICON.target, 'Zestaw broni', 'Co pokaże sklep w meczu', () => act.open('arsenal')),
    tile(ICON.person, 'Graj ze znajomymi', 'Załóż pokój i wyślij link', () => act.open('multi')));

  const team = sideOf(s.team);
  const list = AGENTS[team];
  const turn = (d: number): void => {
    store.set('agents', { ...s.agents, [team]: (s.agents[team] + d + list.length) % list.length });
    act.redraw();
  };
  const arrow = (d: number, label: string): HTMLButtonElement => {
    const b = act.wire(el('button', `ho-turn${d < 0 ? ' back' : ''}`, svg(ICON.play)), () => turn(d));
    b.setAttribute('aria-label', label);
    return b;
  };
  const other: Team = team === 'T' ? 'CT' : 'T';
  const swap = act.wire(el('button', 'btn small', `Pokaż ${other}`), () => {
    store.set('team', other);
    act.redraw();
  });
  const { rank } = profile;
  const rated = profile.data.rating;
  const card = act.wire(el('button', 'ho-card', levelBadge(rank.level), el('div', '', el('strong', '', s.name), el('span', 'dim', rank.title), xpBar(rank.have, rank.need)), rankBadge(isRated(rated) ? rated.points : null)), () => act.open('profile'));
  const me = el('div', 'ho-me', el('div', 'ho-agent', arrow(-1, 'Poprzedni agent'), el('div', '', el('strong', '', list[s.agents[team]].name), el('span', 'dim', list[s.agents[team]].desc)), arrow(1, 'Następny agent'), swap), card);

  return el('main', 'm-home', left, me, el('div', 'm-prog ho-right', rankCard(profile), goalsPanel(profile), s.botMemory && rivalCard(profile)));
}
