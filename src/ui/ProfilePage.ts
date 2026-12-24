/** Strona profilu: poziom, statystyki, ulubione bronie, osiągnięcia i ostatnie mecze. */
import { MAPS } from '../map/MapData';
import { MODES } from '../state/Modes';
import { FEATS, FEAT_IDS, type Profile } from '../state/Profile';
import { weaponName, type WeaponId } from '../weapons/WeaponDefs';
import { MEDALS, MEDAL_IDS } from '../state/Medals';
import { ICON, el, plural, svg } from './dom';
import { medalIcon } from './Medal';
import { isRated } from '../state/Rating';
import { rankBadge, rankDelta } from './RankCard';
import { habitsPanel, rivalCard } from './RivalCard';
import { weaponIcon } from './WeaponArt';
import type { WeaponIcons } from './WeaponIcons';

const ratio = (a: number, b: number): string => (b ? (a / b).toFixed(2).replace('.', ',') : String(a));
const share = (a: number, b: number): string => (b ? `${Math.round((a / b) * 100)}%` : '0%');
const day = new Intl.DateTimeFormat('pl-PL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Tarcza z numerem poziomu; ta sama przy nicku i na stronie profilu. */
export function levelBadge(level: number, cls = ''): HTMLElement {
  return el('span', `lvl ${cls}`, String(level));
}

export function xpBar(have: number, need: number): HTMLElement {
  const bar = el('span', 'xp-bar', el('i'));
  bar.style.setProperty('--p', `${Math.round((have / need) * 100)}%`);
  return bar;
}

export function profilePage(profile: Profile, name: string, icons: WeaponIcons, wipe: HTMLElement): HTMLElement {
  const d = profile.data;
  const r = profile.rank;
  const tile = (value: string, label: string): HTMLElement => el('div', 'pf-stat', el('b', '', value), el('span', '', label));
  const guns = (Object.entries(d.guns) as [WeaponId, number][]).filter(([id]) => icons[id]).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const top = guns[0]?.[1] ?? 1;
  const got = FEAT_IDS.filter((id) => d.feats[id]).length;
  return el('main', 'm-panel profile',
    el('header', 'pf-head', levelBadge(r.level, 'big'),
      el('div', '', el('strong', '', name), el('span', 'dim', `${r.title}, poziom ${r.level}`)), rankBadge(isRated(d.rating) ? d.rating.points : null, 'big'),
      el('div', 'pf-xp', xpBar(r.have, r.need), el('span', 'dim', `${r.have} / ${r.need} PD do następnego poziomu`))),
    el('div', 'pf-stats',
      tile(String(d.matches), plural(d.matches, 'mecz', 'mecze', 'meczów')), tile(share(d.wins, d.matches), 'wygranych'), tile(ratio(d.kills, d.deaths), 'zabójstw na śmierć'),
      tile(share(d.headshots, d.kills), 'headshotów'), tile(String(d.kills), plural(d.kills, 'zabójstwo', 'zabójstwa', 'zabójstw')), tile(String(d.bestKills), 'rekord zabójstw w meczu'), tile(String(d.bestWave), 'rekord fal w Przetrwaniu'),
      tile(String(d.mvps), 'razy najlepszy w rundzie'), tile(`${d.plants} / ${d.defuses}`, 'bomby podłożone / rozbrojone')),
    el('div', 'pf-cols',
      el('section', '', el('h3', '', 'Ulubione bronie'), ...(guns.length ? guns.map(([id, n]) => {
        const row = el('div', 'pf-gun', weaponIcon(icons, id), el('span', '', weaponName(id)), el('b', '', String(n)));
        row.style.setProperty('--p', `${Math.round((n / top) * 100)}%`);
        return row;
      }) : [el('p', 'dim', 'Pojawią się po pierwszych zabójstwach.')])),
      el('section', '', el('h3', '', 'Ostatnie mecze'), ...(d.recent.length ? d.recent.slice(0, 8).map((m) =>
        el('div', `pf-match${m.won === null ? '' : m.won ? ' won' : ' lost'}`, el('b', '', MODES[m.mode]?.waves ? String(m.mine) : `${m.mine}:${m.theirs}`),
          el('span', '', `${MODES[m.mode]?.name ?? ''}, ${MAPS[m.map]?.name ?? ''}`), m.rating === undefined ? el('span') : rankDelta(m.rating), el('span', 'kda', `${m.kills} / ${m.deaths} / ${m.assists}`), el('span', 'dim', day.format(m.at))))
        : [el('p', 'dim', 'Zagraj mecz, a pojawi się tutaj.')]))),
    el('div', 'pf-cols pf-rival', rivalCard(profile), habitsPanel(profile, wipe)),
    el('section', 'pf-medals', el('h3', '', 'Medale za serie'), el('div', '', ...MEDAL_IDS.map((id) => {
      const e = el('div', d.medals[id] ? 'on' : '', medalIcon(id), el('b', '', String(d.medals[id] ?? 0)), el('span', 'dim', MEDALS[id].name));
      e.title = MEDALS[id].desc;
      return e;
    }))),
    el('section', 'pf-feats', el('h3', '', `Osiągnięcia ${got} z ${FEAT_IDS.length}, za każde skrzynka`), el('div', '', ...FEAT_IDS.map((id) =>
      el('div', `feat${d.feats[id] ? ' on' : ''}`, svg(ICON.star), el('div', '', el('b', '', FEATS[id].name), el('span', 'dim', FEATS[id].desc)))))),
  );
}
