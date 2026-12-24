/** Co ciekawego wydarzyło się w rundzie: jedno zdanie pod wynikiem, jak w CS2. */
import type { Combatant } from '../state/Combatant';
import type { GameEvents } from '../state/Events';
import type { Match } from '../state/Match';
import { plural } from './dom';

/** Tyle sekund ma seria, żeby warto było o niej wspomnieć. */
const BURST = 4;

export class RoundStory {
  private kills: { by: Combatant; at: number }[] = [];
  private alone: { who: Combatant; foes: number } | null = null;
  private trick = '';

  reset(): void {
    this.kills = [];
    this.alone = null;
    this.trick = '';
  }

  kill(match: Match, { victim, attacker, weapon, wallbang, throughSmoke, blind }: GameEvents['kill']): void {
    const mates = match.team(victim.team).filter((c) => c.alive && c !== victim);
    const foes = match.aliveCount(victim.team === 'T' ? 'CT' : 'T');
    if (mates.length === 1 && foes >= 2 && !this.alone) this.alone = { who: mates[0], foes };
    if (!attacker || attacker === victim || attacker.team === victim.team) return;
    this.kills.push({ by: attacker, at: match.now });
    const how = weapon === 'knife' ? 'zabójstwo nożem' : weapon === 'zeus' ? 'zabójstwo paralizatorem' : blind ? 'zabójstwo na oślep' : throughSmoke ? 'trafienie przez dym' : wallbang ? 'trafienie przez ścianę' : '';
    if (how) this.trick = `${attacker.name}: ${how}`;
  }

  tell(match: Match, { winner, reason }: GameEvents['roundEnd']): string {
    const won = match.team(winner);
    const { alone } = this;
    if (alone && alone.who.team === winner) return `${alone.who.name} zostaje sam przeciw ${alone.foes} i wygrywa`;
    if (reason === 'defuse') {
      const left = match.bomb.explodeAt - match.now;
      if (left > 0 && left < 5) return `Do wybuchu brakowało ${left.toFixed(1).replace('.', ',')} s`;
    }
    const best = this.burst(winner);
    if (best && best.n >= 3) return best.text;
    if (this.trick) return this.trick;
    if (won.length > 1 && won.every((c) => c.alive)) return 'Zwycięzcy nie stracili nikogo';
    const time = Math.round(match.now - match.liveStart);
    if (time > 3 && time < 25) return `Runda trwała tylko ${time} s`;
    if (best) return best.text;
    const top = match.combatants.reduce((a, b) => (b.roundDamage > a.roundDamage ? b : a));
    return top.roundDamage >= 120 ? `${top.name}: ${Math.round(top.roundDamage)} obrażeń w tej rundzie` : '';
  }

  /** Najgęstsza seria zabójstw jednego zawodnika zwycięzców. */
  private burst(team: string): { n: number; text: string } | null {
    let out: { n: number; text: string } | null = null;
    this.kills.forEach(({ by, at }, i) => {
      if (by.team !== team) return;
      const run = this.kills.slice(i).filter((k) => k.by === by && k.at - at <= BURST);
      const n = run.length;
      if (n < 2 || (out && out.n >= n)) return;
      const t = Math.max(1, Math.ceil(run[n - 1].at - at));
      out = { n, text: `${by.name}: ${n} ${plural(n, 'zabójstwo', 'zabójstwa', 'zabójstw')} w ${t} s` };
    });
    return out;
  }
}
