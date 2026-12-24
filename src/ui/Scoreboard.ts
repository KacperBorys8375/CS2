/** Tabela wyników pod TAB, oś rund i ranking — wspólne z pauzą i ekranem końca meczu. */
import type { Team } from '../map/MapData';
import type { Combatant } from '../state/Combatant';
import type { Match } from '../state/Match';
import { TEAM_NAME, avatar, emblem, playerColor } from './Avatar';
import { ICON, el, setClass, svg } from './dom';
import { REASON, REASON_ICON } from './RoundEnd';
import { perksOf } from '../state/Perks';
import { PERK_ICON } from './PerkIcons';

const REFRESH_MS = 250;

export function rankOf(list: Combatant[]): Combatant[] {
  return [...list].sort((a, b) => b.stats.kills - a.stats.kills || b.stats.damage - a.stats.damage || a.stats.deaths - b.stats.deaths);
}

/** Liczba rund, przez którą dzieli się obrażenia (bieżąca liczy się od startu). */
export function roundsPlayed(match: Match): number {
  return match.history.length + (match.phase === 'live' ? 1 : 0);
}

export function adr(c: Combatant, rounds: number): number {
  return rounds > 0 ? Math.round(c.stats.damage / rounds) : 0;
}

export function hsRate(c: Combatant): string {
  return c.stats.kills > 0 ? `${Math.min(100, Math.round((c.stats.headshots / c.stats.kills) * 100))}%` : '–';
}

/** Wiersze jednej drużyny. `own` odsłania pieniądze, bombę i zestaw. */
export function teamTable(match: Match, team: Team, own: boolean, final = false): HTMLElement {
  const rounds = roundsPlayed(match);
  const online = match.combatants.some((c) => c.ping !== undefined);
  // Bez rund nie ma średniej na rundę ani gwiazdek; wyścig zbrojeń pokazuje za to poziom.
  const endless = match.mode.respawn > 0;
  const race = match.mode.id === 'armsrace';
  const cash = !final && !match.mode.freeBuy && !match.mode.noShop;
  const cell = (v: string, cls = ''): HTMLElement => el('td', cls, v);
  const body = el('tbody');
  for (const c of rankOf(match.team(team))) {
    const s = c.stats;
    const dead = !c.alive && !final;
    const stars = s.mvps > 0 ? el('td', 'mvp', svg(ICON.star), String(s.mvps)) : cell('', 'mvp');
    const name = el('td', 'name', el('div', '', avatar(c), el('span', 'nick', c.name), c === match.rival && svg(ICON.duel, 'ico rv'), dead && svg(ICON.skull), own && c.arms.c4 && svg(ICON.bomb, 'ico c4'), own && c.kit && svg(ICON.kit)));
    const row = el('tr', `${c === match.me ? 'me ' : ''}${dead ? 'dead' : ''}`, name,
      ...(cash ? [cell(own ? `$${c.money}` : '', 'cash')] : []), ...(race ? [cell(String(c.level + 1), 'k')] : []),
      cell(String(s.kills), 'k'), cell(String(s.deaths)), cell(String(s.assists)), cell(hsRate(c)), ...(endless ? [cell(String(Math.round(s.damage)))] : [cell(String(adr(c, rounds))), stars]), ...(online ? [cell(c.human ? `${c.ping ?? 0}` : 'BOT', c.human ? 'ping' : 'ping bot')] : []));
    if (own && !final) row.style.setProperty('--pc', playerColor(c));
    body.append(row);
  }
  const heads: [string, string][] = [['Z', 'Zabójstwa'], ['Ś', 'Śmierci'], ['A', 'Asysty'], ['HS%', 'Zabójstwa w głowę'], ...(endless ? [['OBR', 'Zadane obrażenia'] as [string, string]] : [['ADR', 'Średnie obrażenia na rundę'], ['MVP', 'Gwiazdki za rundy']] as [string, string][])];
  if (race) heads.unshift(['Poziom', 'Poziom wyścigu zbrojeń']);
  if (online) heads.push(['PING', 'Opóźnienie w milisekundach']);
  if (cash) heads.unshift([own ? 'Kasa' : '', '']);
  const alive = match.aliveCount(team);
  const head = el('tr', '', el('th', 'name', TEAM_NAME[team], !final && el('small', '', `${alive} / ${match.team(team).length} żywych`)), ...heads.map(([h, t]) => {
    const th = el('th', '', h);
    if (t) th.title = t;
    return th;
  }));
  return el('table', `team-table ${team.toLowerCase()}${final ? ' final' : ''}`, el('thead', '', head), body);
}

/** Oś rund: ikona powodu w rzędzie zwycięzcy, przerwa w połowie i przed dogrywkami. */
export function historyStrip(match: Match, final = false): HTMLElement {
  const played = match.history.length;
  const { half, otHalf } = match.mode;
  const regular = half * 2;
  const total = played < regular || !otHalf ? regular : Math.max(regular, Math.ceil((played - regular) / otHalf) * otHalf + regular);
  const strip = el('div', 'history');
  for (let i = 0; i < total; i++) {
    if (i > 0 && (i < regular ? i === half : (i - regular) % otHalf === 0)) strip.append(el('div', 'half'));
    const h = match.history[i];
    // Kolor według obecnych barw drużyny, która wygrała tę rundę.
    const w = h ? (h.swapped ? (h.winner === 'T' ? 'CT' : 'T') : h.winner) : null;
    const now = !final && i === match.round - 1 && !h;
    const mark = (t: Team): HTMLElement => (h && w === t ? svg(REASON_ICON[h.reason], `ico ${t.toLowerCase()}`) : el('i', h ? 'lost' : ''));
    const cell = el('div', `r${now ? ' now' : ''}`, mark('CT'), el('small', '', String(i + 1)), mark('T'));
    if (h) cell.title = `Runda ${i + 1}: ${REASON[h.reason]}`;
    strip.append(cell);
  }
  return strip;
}

/** Treść tabeli: drużyny z wynikami po bokach i oś rund pośrodku. */
export function boardBody(match: Match, final = false): HTMLElement {
  const my = match.human?.team;
  const side = (t: Team): HTMLElement =>
    el('div', `side ${t.toLowerCase()}`, el('div', 'side-score', emblem(t), el('b', '', String(match.score[t]))), teamTable(match, t, !my || my === t, final));
  // Wrogowie w falach wchodzą i giną bez końca, więc ich wyniki nic nie mówią.
  if (match.mode.waves) return el('div', 'board-body', side('CT'));
  // Własne atuty z opisami: na ekranie gry są tylko ich znaczki.
  const mine = match.mode.perks && match.human ? perksOf(match.human) : [];
  const perks = mine.length > 0 && el('div', 'board-perks', ...mine.map((p) => el('div', '', svg(PERK_ICON[p.id]), el('b', '', p.name), el('span', '', p.desc))));
  if (perks) return el('div', 'board-body', side('CT'), historyStrip(match), side('T'), perks);
  return el('div', 'board-body', side('CT'), match.mode.respawn > 0 ? el('div', 'board-gap') : historyStrip(match, final), side('T'));
}

export class Scoreboard {
  readonly root = el('div', 'board');
  private next = 0;
  private key = '';

  update(match: Match | null, on: boolean): void {
    setClass(this.root, 'on', on && match !== null);
    if (!on || !match) {
      this.next = 0;
      this.key = '';
      return;
    }
    const t = performance.now();
    if (t < this.next) return;
    this.next = t + REFRESH_MS;
    let key = `${match.round}${match.phase}${match.halfBreak ? 1 : 0}${match.history.length}/${match.human?.perks}`;
    for (const c of match.combatants) key += `|${c.alive ? 1 : 0}${c.money}.${c.stats.kills}.${c.stats.assists}.${c.stats.damage}.${c.arms.c4 ? 1 : 0}${c.kit ? 1 : 0}${c.name}${c.ping ?? ''}`;
    if (key === this.key) return;
    this.key = key;
    this.root.replaceChildren(
      el('div', 'board-panel',
        el('header', '', el('b', '', match.halfBreak ? 'Przerwa' : match.phase === 'warmup' ? 'Rozgrzewka' : match.map.name), el('span', '', match.halfBreak ? 'Za chwilę zmiana stron' : match.rules.respawn > 0 || match.mode.waves ? match.mode.name : `${match.mode.name} · do ${match.roundsToWin} wygranych`), !match.mode.respawn && el('span', 'right', `Runda ${match.round}`)),
        boardBody(match)),
    );
  }
}
