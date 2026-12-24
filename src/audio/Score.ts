/** Muzyka meczu: co ma teraz grać i od którego miejsca. Utwory zakupów i odliczania są zgrane z zegarem rundy. */
import type { Combatant } from '../state/Combatant';
import { INTRO_TIME, type Match } from '../state/Match';
import { cueLength, type CueId } from './Music';

export interface Cue {
  id: CueId;
  /** Zmiana klucza zaczyna utwór od nowa, nawet gdy to ten sam. */
  key: string;
  /** Miejsce w utworze w sekundach; -1 = od początku, gdy klucz się pojawi. */
  at: number;
}

/** Tyle trwa odliczanie końca rundy i wybuchu. */
export const COUNTDOWN = 10;
const DEATH_TIME = 5.5;

const cue = (id: CueId, key: string | number, at = -1): Cue => ({ id, key: `${id}${key}`, at });

/** Muzyka dla gracza `me` (null = widz). `deadFor` — ile sekund temu zginął. */
export function cueOf(m: Match, me: Combatant | null, deadFor: number): Cue | null {
  if (m.rules.id === 'training' || m.phase === 'warmup') return null;
  if (m.phase === 'matchEnd') return cue(m.winner === null || (me && me.team !== m.winner) ? 'defeat' : 'victory', '');
  if (m.phase === 'freeze') {
    if (m.introLeft > 0) return cue('intro', m.round, INTRO_TIME - m.introLeft);
    const at = cueLength('freeze') - m.timeLeft;
    return at >= 0 ? cue('freeze', m.round, at) : null;
  }
  if (m.phase === 'over') {
    const end = m.lastEnd;
    if (!end) return null;
    return cue(me && end.mvp === me ? 'mvp' : !me || end.winner === me.team ? 'win' : 'lose', m.round);
  }
  const planted = m.bomb.state === 'planted';
  const left = planted ? m.bomb.explodeAt - m.now : m.timeLeft;
  if (left <= COUNTDOWN) return cue('ten', `${m.round}${planted}`, COUNTDOWN - left);
  if (me && !me.alive && m.rules.respawn === 0 && deadFor < DEATH_TIME) return cue('death', m.round);
  if (planted) return cue('bomb', m.round, m.now - m.bomb.plantedAt);
  const since = m.now - m.liveStart;
  return m.rules.respawn === 0 && since < cueLength('action') ? cue('action', m.round, since) : null;
}

interface Playing {
  src: AudioBufferSourceNode;
  gain: GainNode;
}

/** Odtwarzacz: jeden utwór naraz, z krótkim przenikaniem. */
export class Score {
  private key = '';
  private now: Playing | null = null;

  constructor(
    private readonly ctx: AudioContext,
    private readonly out: AudioNode,
    private readonly buffer: (id: CueId) => AudioBuffer | undefined,
  ) {}

  /** Wołane co klatkę; dopóki klucz się nie zmieni, nic nie robi. */
  play(c: Cue | null): void {
    const key = c ? c.key : '';
    if (key === this.key || this.ctx.state !== 'running') return;
    this.key = key;
    const t = this.ctx.currentTime;
    if (this.now) {
      this.now.gain.gain.cancelScheduledValues(t);
      this.now.gain.gain.setTargetAtTime(0, t, 0.16);
      this.now.src.stop(t + 1);
      this.now = null;
    }
    const b = key ? this.buffer(c!.id) : undefined;
    if (!b) return;
    const loop = LOOPING.has(c!.id);
    const from = c!.at < 0 ? 0 : loop ? c!.at % b.duration : c!.at;
    if (from >= b.duration) return;
    const src = this.ctx.createBufferSource();
    src.buffer = b;
    src.loop = loop;
    const gain = this.ctx.createGain();
    // Od środka utworu wchodzimy łagodnie, od początku od razu z uderzeniem.
    gain.gain.value = from > 0.15 ? 0 : 1;
    if (from > 0.15) gain.gain.setTargetAtTime(1, t, 0.25);
    src.connect(gain).connect(this.out);
    src.onended = () => gain.disconnect();
    src.start(t, from);
    this.now = { src, gain };
  }

}

const LOOPING: ReadonlySet<CueId> = new Set<CueId>(['menu', 'bomb']);
