/** Szuka najlepszej akcji meczu: ocenia serie zabójstw i rozbrojenia, a zwycięską wycina z nagrania. */
import type { Difficulty } from '../ai/Difficulty';
import type { RosterEntry } from '../net/messages';
import { shownName, type Combatant } from '../state/Combatant';
import type { GameEvents } from '../state/Events';
import type { Match } from '../state/Match';
import { plural } from '../state/text';
import { MEDALS, type MedalId } from '../state/Medals';
import type { ModeId } from '../state/Modes';
import { GUNS, isGun, type WeaponId } from '../weapons/WeaponDefs';
import { Tape, type Snap } from './Tape';

export interface Beat {
  at: number;
  kind: 'kill' | 'defuse';
  points: number;
  weapon: WeaponId | 'bomb' | 'fall';
  headshot: boolean;
  /** Co było w tym niezwykłego; pierwsza cecha trafia do tytułu akcji. */
  trait: string;
}

export interface Clip {
  mode: ModeId;
  difficulty: Difficulty;
  roster: RosterEntry[];
  snaps: Snap[];
  from: number;
  to: number;
  beats: Beat[];
  /** Numer zawodnika, którego oczami oglądamy akcję. */
  star: number;
  name: string;
  team: 'T' | 'CT';
  title: string;
  detail: string;
  score: number;
}

/** Dłuższa przerwa między zabójstwami to już dwie osobne akcje. */
const GAP = 12;
/** Tyle sekund meczu mieści się w jednej akcji. Gdy rywale wracają do gry, akcja nie ma naturalnego końca, więc jest krótsza. */
const SPAN = 26;
const SPAN_ENDLESS = 13;
const LEAD = 3;
const TAIL = 1.7;
const STILL = 0.9;
/** Zwykłe pojedyncze zabójstwo nie jest warte powtórki. */
const MIN_SCORE = 2.4;
/** Człowiek woli oglądać siebie i znajomych niż boty. */
const HUMAN = 1.35;

interface Act {
  who: Combatant;
  beats: Beat[];
  /** Ilu rywali żyło, gdy został sam z drużyny; 0 = nie był sam. */
  alone: number;
  won: boolean;
  judged: boolean;
}

export class Highlights {
  best: Clip | null = null;
  readonly tape: Tape;
  private readonly acts = new Map<number, Act>();
  private readonly span: number;

  constructor(private readonly match: Match) {
    this.tape = new Tape(match);
    this.span = match.rules.respawn || match.rules.waves ? SPAN_ENDLESS : SPAN;
    const { bus } = match;
    bus.on('kill', (e) => this.kill(e));
    bus.on('bombDefused', ({ who }) => {
      const left = match.bomb.explodeAt - match.now;
      const foes = match.team(who.team === 'T' ? 'CT' : 'T').filter((c) => c.alive).length;
      const close = left < 2;
      this.add(who, {
        at: match.now, kind: 'defuse', points: 1.3 + (close ? 1.6 : left < 5 ? 0.6 : 0) + (foes ? 1.6 : 0), weapon: 'knife', headshot: false,
        trait: close ? 'Rozbrojenie w ostatniej chwili' : foes ? 'Rozbrojenie pod nosem wroga' : '',
      });
    });
    bus.on('roundEnd', ({ winner }) => {
      for (const a of this.acts.values()) if (a.who.team === winner && (a.alone >= 2 || match.now - a.beats[a.beats.length - 1].at < 1.5)) {
        a.won = true;
        a.judged = false;
      }
    });
    const close = (): void => {
      for (const a of this.acts.values()) this.judge(a);
      this.acts.clear();
    };
    bus.on('roundStart', () => {
      close();
      this.tape.reset();
    });
    bus.on('matchEnd', () => {
      // Mecz potrafi skończyć się w tej samej chwili co ostatnie zabójstwo.
      this.tape.update(true);
      close();
    });
  }

  private kill({ victim, attacker, weapon, headshot, wallbang, throughSmoke, blind }: GameEvents['kill']): void {
    const { match } = this;
    if (!attacker || attacker === victim || attacker.team === victim.team || match.phase === 'warmup') return;
    const gun = weapon !== 'bomb' && weapon !== 'fall' && isGun(weapon) ? GUNS[weapon] : null;
    const noscope = gun?.kind === 'sniper' && attacker.arms.zoom === 0;
    const far = attacker.body.pos.distanceTo(victim.body.pos) > 38;
    const extra: [boolean, number, string][] = [
      [weapon === 'knife', 1.4, 'Nożem'], [weapon === 'zeus', 0.9, 'Paralizatorem'], [blind, 0.9, 'Na oślep'], [noscope, 0.8, 'Bez lunety'],
      [throughSmoke, 0.7, 'Przez dym'], [wallbang, 0.7, 'Przez ścianę'], [!attacker.body.onGround && gun !== null, 0.7, 'W locie'], [far && headshot, 0.4, 'Z drugiego końca mapy'],
    ];
    const on = extra.filter(([yes]) => yes);
    // Ginący wróg jest już policzony jako martwy, dlatego plus jeden.
    const foes = match.team(victim.team).filter((c) => c.alive && c !== victim).length + 1;
    const alone = match.mode.respawn === 0 && !match.mode.waves && match.mode.teamSize > 1 && !match.team(attacker.team).some((c) => c.alive && c !== attacker);
    const act = this.add(attacker, { at: match.now, kind: 'kill', points: 1 + (headshot ? 0.25 : 0) + on.reduce((s, [, p]) => s + p, 0), weapon, headshot, trait: on[0]?.[2] ?? '' });
    if (alone && foes >= 2) act.alone = Math.max(act.alone, foes);
  }

  private add(who: Combatant, beat: Beat): Act {
    let a = this.acts.get(who.id);
    if (a && beat.at - a.beats[a.beats.length - 1].at > GAP) {
      this.judge(a);
      a = undefined;
    }
    if (!a) this.acts.set(who.id, (a = { who, beats: [], alone: 0, won: false, judged: false }));
    a.beats.push(beat);
    a.beats = a.beats.filter((b) => beat.at - b.at < this.span);
    a.judged = false;
    return a;
  }

  /** Wołać po każdym ticku meczu. */
  update(): void {
    const { now } = this.match;
    this.tape.update();
    let keep = now - LEAD - 1;
    for (const [id, a] of this.acts) {
      const last = a.beats[a.beats.length - 1].at;
      if (!a.judged && now >= last + TAIL) this.judge(a);
      if (now - last > GAP) this.acts.delete(id);
      else keep = Math.min(keep, a.beats[0].at - LEAD);
    }
    this.tape.trim(keep);
  }

  private judge(a: Act): void {
    if (a.judged) return;
    a.judged = true;
    const { match } = this;
    const score = rate(a.beats, a.won ? a.alone : 0, a.won) * (a.who.human ? HUMAN : 1);
    // Przy remisie zostaje późniejsza akcja: rozstrzygnęła więcej.
    if (score < MIN_SCORE || (this.best && score < this.best.score)) return;
    const from = Math.max(this.tape.start, a.beats[0].at - LEAD);
    const last = a.beats[a.beats.length - 1].at;
    // Po końcu nagrania obraz stoi, ale trafiony musi mieć czas upaść.
    const to = Math.max(last + STILL, Math.min(match.now, last + TAIL));
    const snaps = this.tape.cut(from, to);
    if (!snaps.length) return;
    const foes = match.team(a.who.team === 'T' ? 'CT' : 'T').length;
    this.best = {
      mode: match.mode.id, difficulty: match.config.difficulty, snaps, from, to, score,
      beats: a.beats.slice(),
      roster: match.combatants.map((c) => ({ name: shownName(c), human: c.human, ping: 0, loadout: c.loadout, pilot: null })),
      star: a.who.id, name: shownName(a.who), team: a.who.team,
      ...describe(a.beats, a.won ? a.alone : 0, foes, match.mode.waves ? `fala ${match.round}` : match.mode.respawn ? '' : `runda ${match.round}`),
    };
  }
}

/** Ocena akcji: każde kolejne zabójstwo jest warte więcej, a szybkie podnosi wynik. */
export function rate(beats: readonly Beat[], alone: number, won: boolean): number {
  const kills = beats.filter((b) => b.kind === 'kill').length;
  let s = beats.reduce((n, b) => n + b.points, 0) + 0.9 * Math.max(0, kills - 1) ** 1.3;
  for (let i = 1; i < beats.length; i++) if (beats[i].at - beats[i - 1].at < 2.5) s += 0.4;
  return s + (alone >= 2 ? alone * 0.9 : 0) + (won ? 0.6 : 0);
}

const MANY: readonly MedalId[] = ['double', 'triple', 'quad'];
export const medalOf = (kills: number, foes: number): MedalId | null => (kills >= 5 || (kills === 4 && foes === 4) ? 'ace' : (MANY[kills - 2] ?? null));

/** Tytuł i podpis powtórki. */
export function describe(beats: readonly Beat[], alone: number, foes: number, when: string): { title: string; detail: string } {
  const kills = beats.filter((b) => b.kind === 'kill');
  const trait = beats.find((b) => b.trait)?.trait ?? '';
  const medal = medalOf(kills.length, foes);
  const defuse = beats.find((b) => b.kind === 'defuse');
  const title = alone >= 2 ? `Sam na ${alone > 4 ? 'pięciu' : ['dwóch', 'trzech', 'czterech'][alone - 2]}`
    : kills.length > 5 ? `${kills.length} zabójstw z rzędu` : medal ? MEDALS[medal].name : trait || (defuse ? 'Rozbrojenie bomby' : 'Zabójstwo');
  const guns = [...new Set(kills.map((k) => (k.weapon === 'knife' ? 'nóż' : k.weapon !== 'bomb' && k.weapon !== 'fall' && isGun(k.weapon) ? GUNS[k.weapon].name : 'granat')))];
  const heads = kills.filter((k) => k.headshot).length;
  const arms = guns.length > 2 ? `${guns.length} ${plural(guns.length, 'broń', 'bronie', 'broni')}` : guns.join(' i ');
  const parts = [arms, heads > 0 && (heads === kills.length && heads > 1 ? 'same headshoty' : heads === 1 ? 'headshot' : `${heads} ${plural(heads, 'headshot', 'headshoty', 'headshotów')}`), trait && trait !== title && trait.toLowerCase(), when];
  return { title, detail: parts.filter(Boolean).join(', ') };
}
