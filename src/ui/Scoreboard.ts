/** Tabela wyników pod TAB oraz historia rund. */
import type { Team } from '../map/MapData';
import type { Combatant } from '../state/Combatant';
import { HALF, type Match } from '../state/Match';
import { ICON, el, svg } from './dom';
import { TEAM_NAME } from './Hud';

export function rankOf(list: Combatant[]): Combatant[] {
  return [...list].sort((a, b) => b.stats.kills - a.stats.kills || b.stats.damage - a.stats.damage || a.stats.deaths - b.stats.deaths);
}

export function teamTable(match: Match, team: Team, rounds: number, showMoney: boolean): HTMLElement {
  const body = el('tbody');
  for (const c of rankOf(match.team(team))) {
    const s = c.stats;
    const cell = (v: string, cls = ''): HTMLElement => el('td', cls, v);
    const name = el('td', 'name', c.alive ? '' : svg(ICON.skull), c.arms.c4 && showMoney ? svg(ICON.bomb) : '', c.name);
    const row = el('tr', `${c.human ? 'me ' : ''}${c.alive ? '' : 'dead'}`, name, cell(showMoney ? `$${c.money}` : '—', 'dim'), cell(String(s.kills), 'k'), cell(String(s.deaths)), cell(String(s.assists)),
      cell(s.kills > 0 ? `${Math.round((s.headshots / s.kills) * 100)}%` : '—', 'dim'), cell(rounds > 0 ? String(Math.round(s.damage / rounds)) : '—'), cell(s.mvps ? `★${s.mvps}` : '', 'mvp'));
    body.append(row);
  }
  const head = el('tr', '', el('th', 'name', TEAM_NAME[team]), ...['Kasa', 'Z', 'Ś', 'A', 'HS', 'ADR', 'MVP'].map((h) => el('th', '', h)));
  return el('table', `team-table ${team.toLowerCase()}`, el('thead', '', head), body);
}

export function historyStrip(match: Match): HTMLElement {
  const strip = el('div', 'history');
  const icon = { elimination: ICON.skull, bomb: ICON.bomb, defuse: ICON.kit, time: ICON.clock };
  const total = Math.max(HALF * 2, match.history.length);
  for (let i = 0; i < total; i++) {
    const h = match.history[i];
    // Kolor według obecnych barw drużyny, która wygrała tę rundę.
    const w = h ? (h.swapped ? (h.winner === 'T' ? 'CT' : 'T') : h.winner) : null;
    const cell = el('div', `r ${w ? w.toLowerCase() : ''}`, h ? svg(icon[h.reason]) : el('small', '', String(i + 1)));
    if (i === HALF) strip.append(el('div', 'half'));
    strip.append(cell);
  }
  return strip;
}

export class Scoreboard {
  readonly root = el('div', 'board');
  private next = 0;

  update(match: Match | null, on: boolean): void {
    this.root.classList.toggle('on', on && match !== null);
    if (!on || !match) {
      this.next = 0;
      return;
    }
    const t = performance.now();
    if (t < this.next) return;
    this.next = t + 250;
    const rounds = match.history.length + (match.phase === 'live' || match.phase === 'freeze' ? 1 : 0);
    const my = match.human?.team;
    this.root.replaceChildren(
      el('div', 'board-panel',
        el('header', '', el('span', 'dim', `de_piaskowiec · MR${HALF}`), el('div', 'big', el('b', 't', String(match.score.T)), el('i', '', ':'), el('b', 'ct', String(match.score.CT))), el('span', 'dim', `Runda ${match.round}`)),
        teamTable(match, 'CT', rounds, !my || my === 'CT'),
        historyStrip(match),
        teamTable(match, 'T', rounds, !my || my === 'T')),
    );
  }
}
