/** Meldunki botów: krótko, rzadko i tylko o tym, co nadawca naprawdę widzi albo wie. */
import type { Vector3 } from 'three';
import { calloutAt, type Team } from '../map/MapData';
import type { Combatant } from '../state/Combatant';
import type { Match } from '../state/Match';
import type { RadioLine } from '../state/Radio';
import type { Bot } from './Bot';

/** Odstęp między meldunkami drużyny, powtórka tego samego i limit na rundę. */
export const TEAM_GAP = 4;
export const SAME_GAP = 12;
export const PER_ROUND = 7;

interface Pending {
  bot: Bot;
  line: RadioLine;
  at: Vector3 | null;
  time: number;
  /** Odpowiedź na rozkaz — poza limitami. */
  reply: boolean;
}

export class Comms {
  private readonly lastAt: Record<Team, number> = { T: -100, CT: -100 };
  private readonly count: Record<Team, number> = { T: 0, CT: 0 };
  private readonly said = new Map<string, number>();
  private queue: Pending[] = [];

  constructor(private readonly match: Match) {}

  reset(): void {
    this.queue.length = 0;
    this.said.clear();
    this.count.T = this.count.CT = 0;
  }

  /** Meldunek z ludzkim opóźnieniem; `false`, gdy limit nie pozwala. */
  say(bot: Bot, line: RadioLine, at: Vector3 | null = null, delay = 0.4): boolean {
    const { match } = this;
    const { team } = bot.c;
    const now = match.now;
    if (match.phase !== 'live' || match.mode.respawn > 0 || match.team(team).length < 2) return false;
    if (this.count[team] >= PER_ROUND || now - this.lastAt[team] < TEAM_GAP || this.queue.some((q) => !q.reply && q.bot.c.team === team)) return false;
    // „Wróg” i „kilku wrogów” w tym samym miejscu to ta sama wiadomość.
    const key = `${team}:${line === 'enemies' ? 'enemy' : line}:${at ? calloutAt(match.map, at.x, at.z) : ''}`;
    if (now - (this.said.get(key) ?? -100) < SAME_GAP) return false;
    this.said.set(key, now);
    this.queue.push({ bot, line, at: at?.clone() ?? null, time: now + delay + match.rng.range(0, 0.3), reply: false });
    return true;
  }

  /** Potwierdzenie albo odmowa po rozkazie gracza. */
  reply(bot: Bot, line: 'roger' | 'negative'): void {
    if (this.queue.some((q) => q.reply && q.bot.c.team === bot.c.team)) return;
    this.queue.push({ bot, line, at: null, time: this.match.now + this.match.rng.range(0.4, 0.8), reply: true });
  }

  update(): void {
    if (!this.queue.length) return;
    const { match } = this;
    const { now } = match;
    this.queue = this.queue.filter((q) => {
      if (now < q.time) return true;
      const { c } = q.bot;
      // Poległy już nic nie powie.
      if (!c.alive || c.human || match.phase === 'over') return false;
      if (!q.reply) {
        this.lastAt[c.team] = now;
        this.count[c.team]++;
      }
      match.radio(c, q.line, q.at ?? undefined);
      return false;
    });
  }

  /** Bot widzi wroga (`seen` — ilu naraz). */
  spotted(bot: Bot, e: Combatant, seen: number): void {
    if (e.arms.c4 && this.say(bot, 'bombSeen', e.body.pos, 0.6)) return;
    this.say(bot, seen > 1 ? 'enemies' : 'enemy', e.body.pos, 0.6);
  }
}
