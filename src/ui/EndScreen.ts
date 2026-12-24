/** Koniec meczu: wynik, wyróżnienia i pełna tabela. */
import type { Combatant } from '../state/Combatant';
import type { Reward } from '../state/Crates';
import type { Clip } from '../replay/Highlights';
import type { Match } from '../state/Match';
import type { Profile } from '../state/Profile';
import { TEAM_NAME, avatar } from './Avatar';
import { ICON, el, plural, svg } from './dom';
import { medalRow } from './Medal';
import { levelBadge, xpBar } from './ProfilePage';
import { rankChange } from './RankCard';
import { rivalResult } from './RivalCard';
import { adr, boardBody, hsRate, rankOf, roundsPlayed } from './Scoreboard';

export class EndScreen {
  readonly root = el('div', 'end');

  constructor(private readonly profile: Profile) {}

  show(match: Match, online: boolean, again: () => void, menu: () => void, click: () => void, crates: () => void, play: { clip: Clip; watch: () => void } | null = null): void {
    const w = match.winner;
    const rounds = match.mode.respawn === 0;
    const my = match.human?.team;
    const btn = (t: string, cls: string, fn: () => void): HTMLElement => {
      const b = el('button', `btn ${cls}`, t);
      b.type = 'button';
      b.addEventListener('click', () => {
        click();
        fn();
      });
      return b;
    };
    this.root.replaceChildren(
      el('div', `end-panel win-${w?.toLowerCase() ?? 'draw'}`,
        el('header', 'end-head',
          el('div', '', el('h1', '', match.mode.waves ? `Fala ${match.round}` : !w ? 'Remis' : my ? (w === my ? 'Zwycięstwo' : 'Porażka') : `${TEAM_NAME[w]} wygrywają`), el('span', '', match.mode.waves ? this.waveNote(match) : rounds ? `${match.map.name} · ${match.history.length} ${plural(match.history.length, 'runda', 'rundy', 'rund')}` : `${match.map.name} · ${match.mode.name}`)),
          rankChange(this.profile),
          el('div', 'end-medals', ...medalRow(this.profile.medals)),
          !match.mode.waves && el('div', 'end-score', el('b', 'ct', String(match.score.CT)), el('i', '', ':'), el('b', 't', String(match.score.T)))),
        rivalResult(this.profile.outcome),
        el('div', 'awards', ...awards(match).slice(0, play ? 4 : 5), play && this.play(play.clip, btn('', 'award watch', play.watch))),
        el('div', 'board-panel', boardBody(match, true)),
        el('footer', '', this.progress(), this.crates(match, btn('Otwórz', 'end-crates', crates)), btn(online ? 'Wyjdź z pokoju' : 'Menu główne', '', menu), btn(online ? 'Wróć do pokoju' : 'Zagraj ponownie', 'go', again))),
    );
    this.root.classList.add('on');
  }

  /** Najlepsza akcja meczu: kafelek, który ją odtwarza. */
  private play(clip: Clip, b: HTMLElement): HTMLElement {
    b.append(svg(ICON.film), el('div', '', el('small', '', 'Najlepsza akcja'), el('b', clip.team.toLowerCase(), clip.name), el('span', '', clip.title)));
    return b;
  }

  private waveNote(match: Match): string {
    const n = match.score.CT;
    const best = this.profile.data.bestWave;
    return `${match.map.name} · ${n} ${plural(n, 'odparta fala', 'odparte fale', 'odpartych fal')} · ${n > 0 && n >= best ? 'Twój nowy rekord' : `Twój rekord: ${best}`}`;
  }

  /** Doświadczenie z tego meczu i postęp poziomu. */
  private progress(): HTMLElement | false {
    if (!this.profile.gained) return false;
    const r = this.profile.rank;
    return el('div', 'end-xp', levelBadge(r.level), el('b', '', `+${this.profile.gained} PD`), xpBar(r.have, r.need));
  }

  /** Skrzynki za ten mecz: za co i przycisk, który prowadzi prosto do otwierania. */
  private crates(match: Match, open: HTMLElement): HTMLElement | false {
    const { earned } = this.profile;
    if (!earned.length) return false;
    const n = (why: Reward['why']): number => earned.filter((r) => r.why === why).length;
    const levels = n('level'), feats = n('feat'), sets = n('challenge'), ranks = n('rank'), duels = n('rival');
    const why = [
      n('win') && (match.mode.waves ? `${n('win')} ${plural(n('win'), 'pokonanego szefa', 'pokonanych szefów', 'pokonanych szefów')}` : 'wygraną'), levels && (levels === 1 ? 'awans' : `${levels} ${plural(levels, 'awans', 'awanse', 'awansów')}`),
      feats && (feats === 1 ? 'osiągnięcie' : `${feats} ${plural(feats, 'osiągnięcie', 'osiągnięcia', 'osiągnięć')}`),
      sets && 'komplet wyzwań', ranks && 'nową rangę', duels && 'serię z rywalem',
    ].filter((t) => typeof t === 'string');
    open.prepend(svg(ICON.crate), el('span', '', el('b', '', `${earned.length} ${plural(earned.length, 'skrzynka', 'skrzynki', 'skrzynek')}`), el('small', '', `za ${new Intl.ListFormat('pl').format(why)}`)));
    return open;
  }

  hide(): void {
    this.root.classList.remove('on');
  }
}

/** Do pięciu wyróżnień, każde dla innego zawodnika. */
function awards(match: Match): HTMLElement[] {
  const rounds = roundsPlayed(match);
  // Bez rund średnia na rundę nic nie mówi, więc podajemy sumę obrażeń.
  const dealt = (c: Combatant): string => (match.mode.respawn ? `${Math.round(c.stats.damage)} obrażeń` : `ADR ${adr(c, rounds)}`);
  const taken = new Set<Combatant>();
  const out: HTMLElement[] = [];
  const give = (title: string, icon: string, score: (c: Combatant) => number, text: (c: Combatant) => string, min = 1): void => {
    const best = rankOf(match.mode.waves ? match.team('CT') : match.combatants).filter((c) => !taken.has(c)).reduce<Combatant | null>((a, c) => (score(c) >= min && (!a || score(c) > score(a)) ? c : a), null);
    if (!best) return;
    taken.add(best);
    out.push(el('div', `award${out.length ? '' : ' first'}`, avatar(best), el('div', '', el('small', '', svg(icon), title), el('b', best.team.toLowerCase(), best.name), el('span', '', text(best)))));
  };
  const count = (n: number, one: string, few: string, many: string): string => `${n} ${plural(n, one, few, many)}`;
  give('Gracz meczu', ICON.star, (c) => c.stats.kills * 100 + c.stats.damage / 100, (c) => `${count(c.stats.kills, 'zabójstwo', 'zabójstwa', 'zabójstw')}, ${dealt(c)}`);
  give('Najwięcej obrażeń', ICON.blast, (c) => c.stats.damage, dealt);
  give('Najcelniejszy', ICON.head, (c) => (c.stats.kills >= 5 ? c.stats.headshots / c.stats.kills : 0), (c) => `${hsRate(c)} headshotów`, 0.01);
  give('Wsparcie', ICON.person, (c) => c.stats.assists, (c) => count(c.stats.assists, 'asysta', 'asysty', 'asyst'));
  give('Saper', ICON.bomb, (c) => c.stats.plants + c.stats.defuses, (c) => [c.stats.plants && `podłożone: ${c.stats.plants}`, c.stats.defuses && `rozbrojone: ${c.stats.defuses}`].filter(Boolean).join(', '));
  return out;
}
