/** Obrażenia gracza w bieżącej rundzie: komu ile zadał i od kogo ile dostał. Symulacja nie liczy trafień, więc zbiera je UI. */
import type { Combatant } from '../state/Combatant';
import type { GameEvents } from '../state/Events';
import { el, plural } from './dom';

export interface Hits {
  damage: number;
  hits: number;
}
const NONE: Hits = { damage: 0, hits: 0 };

export class DamageLog {
  private readonly dealt = new Map<number, Hits>();
  private readonly taken = new Map<number, Hits>();

  clear(): void {
    this.dealt.clear();
    this.taken.clear();
  }

  add(e: GameEvents['hurt'], me: Combatant): void {
    if (!e.attacker || e.attacker.team === e.victim.team) return;
    if (e.attacker === me) put(this.dealt, e.victim, e.damage);
    else if (e.victim === me) put(this.taken, e.attacker, e.damage);
  }

  /** Ile gracz zadał temu zawodnikowi i ile od niego dostał. */
  with(c: Combatant): { dealt: Hits; taken: Hits } {
    return { dealt: this.dealt.get(c.id) ?? NONE, taken: this.taken.get(c.id) ?? NONE };
  }

  /** Dwa wiersze karty śmierci: wymiana ognia z zabójcą. */
  render(killer: Combatant): HTMLElement {
    const { dealt, taken } = this.with(killer);
    return el('div', 'dmg', row('Otrzymane obrażenia', taken, 'taken'), row('Zadane obrażenia', dealt, 'dealt'));
  }
}

function put(map: Map<number, Hits>, who: Combatant, damage: number): void {
  const x = map.get(who.id);
  if (x) {
    x.damage += damage;
    x.hits++;
  } else map.set(who.id, { damage, hits: 1 });
}

function row(title: string, { damage, hits }: Hits, cls: string): HTMLElement {
  const bar = el('i');
  bar.style.transform = `scaleX(${Math.min(1, damage / 100).toFixed(2)})`;
  return el('div', `dmg-row ${cls}`, el('span', '', title), el('b', '', String(damage)), el('small', '', hits ? `w ${hits} ${plural(hits, 'trafieniu', 'trafieniach', 'trafieniach')}` : 'bez trafienia'), el('div', 'bar', bar));
}
