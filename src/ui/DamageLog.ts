/** Obrażenia gracza w bieżącej rundzie: komu ile zadał i od kogo ile dostał. Symulacja nie liczy trafień, więc zbiera je UI. */
import type { Combatant } from '../state/Combatant';
import type { GameEvents } from '../state/Events';
import { el, plural } from './dom';

interface Entry {
  who: Combatant;
  damage: number;
  hits: number;
}

export class DamageLog {
  private readonly given = new Map<number, Entry>();
  private readonly taken = new Map<number, Entry>();

  clear(): void {
    this.given.clear();
    this.taken.clear();
  }

  add(e: GameEvents['hurt'], me: Combatant): void {
    if (!e.attacker || e.attacker === e.victim) return;
    if (e.attacker === me) put(this.given, e.victim, e.damage);
    else if (e.victim === me) put(this.taken, e.attacker, e.damage);
  }

  render(): HTMLElement {
    return el('div', 'dmg', column('Zadane', this.given), column('Otrzymane', this.taken));
  }
}

function put(map: Map<number, Entry>, who: Combatant, damage: number): void {
  const x = map.get(who.id);
  if (x) {
    x.damage += damage;
    x.hits++;
  } else map.set(who.id, { who, damage, hits: 1 });
}

function column(title: string, map: Map<number, Entry>): HTMLElement {
  const list = [...map.values()].sort((a, b) => b.damage - a.damage).slice(0, 5);
  const box = el('section', '', el('h4', '', title));
  for (const x of list)
    box.append(el('div', 'dmg-row', el('span', `nm ${x.who.team.toLowerCase()}`, x.who.name), el('b', '', String(x.damage)), el('small', '', `${x.hits} ${plural(x.hits, 'trafienie', 'trafienia', 'trafień')}`)));
  if (!list.length) box.append(el('div', 'dmg-row none', 'Brak'));
  return box;
}
