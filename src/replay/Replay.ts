/** Powtórka: mecz sieciowy bez gracza, w którym serwer zastępuje nagranie, a zegar przyspiesza i zwalnia. */
import { clamp, lerp, wrapAngle } from '../engine/math';
import type { MapDef } from '../map/MapData';
import type { NavGrid } from '../map/NavGrid';
import { Reader } from '../net/bytes';
import { NetMatch } from '../net/NetMatch';
import { TICK } from '../net/wire';
import type { Combatant } from '../state/Combatant';
import type { Beat, Clip } from './Highlights';

const SLOW = 0.35;
const FAST = 6;
/** Zwolnienie przy ostatnim zabójstwie: od tylu sekund przed nim do tylu po nim. */
const SLOW_FROM = 0.3;
const SLOW_TO = 0.5;
/** Przestój dłuższy niż tyle sekund przewijamy, zostawiając po obu stronach trochę normalnego tempa. */
const DULL = 3.6;
const AFTER = 1.1;
const BEFORE = 1.8;

/** Tempo odtwarzania w danej chwili meczu. */
export function speedAt(t: number, beats: readonly Beat[]): number {
  const last = beats[beats.length - 1];
  if (last.kind === 'kill' && t > last.at - SLOW_FROM && t < last.at + SLOW_TO) return SLOW;
  for (let i = 1; i < beats.length; i++) {
    const a = beats[i - 1].at;
    const b = beats[i].at;
    if (b - a > DULL && t > a + AFTER && t < b - BEFORE) return FAST;
  }
  return 1;
}

/** Ile potrwa powtórka na zegarze widza (s). */
export function duration(c: Pick<Clip, 'from' | 'to' | 'beats'>): number {
  let s = 0;
  for (let t = c.from; t < c.to; t += 0.05) s += 0.05 / speedAt(t, c.beats);
  return s;
}

export class Replay extends NetMatch {
  readonly star: Combatant;
  done = false;
  private t: number;
  private next = 0;
  private yaw0 = 0;
  private pitch0 = 0;

  constructor(map: MapDef, nav: NavGrid, readonly clip: Clip) {
    super(map, nav, { you: null, difficulty: clip.difficulty, mode: clip.mode, map: map.id }, undefined, () => 0);
    this.setRoster(clip.roster);
    this.star = this.combatants[clip.star];
    this.t = clip.from;
    this.feed(clip.from);
    // To, co zaszło przed początkiem wycinka, ma być widać, ale nie słychać.
    this.forget();
    super.tick(0);
    for (const c of this.combatants) {
      c.prevPos.copy(c.body.pos);
      c.prevHeight = c.body.height;
    }
    this.yaw0 = this.star.yaw;
    this.pitch0 = this.star.pitch;
  }

  protected override get target(): number {
    return this.t;
  }

  /** Postęp 0–1. */
  get progress(): number {
    return clamp((this.t - this.clip.from) / (this.clip.to - this.clip.from), 0, 1);
  }

  private feed(until: number): void {
    const { snaps } = this.clip;
    while (this.next < snaps.length && snaps[this.next].at <= until) {
      const s = snaps[this.next++];
      // Pełny stan zapisany jest jako różnica od zera.
      if (s.key) this.pub.fill(0);
      this.receive(new Reader(s.bytes));
    }
  }

  override tick(dt: number): void {
    const s = this.star;
    this.yaw0 = s.yaw;
    this.pitch0 = s.pitch;
    if (this.done) {
      for (const c of this.combatants) c.prevPos.copy(c.body.pos);
      return;
    }
    this.t += dt;
    this.feed(this.t + TICK * 2);
    super.tick(dt);
    // Zmiana tempa jest płynna, ale szybka: ok. ćwierć sekundy.
    this.pace = lerp(this.pace0, speedAt(this.t, this.clip.beats), 1 - Math.exp((-dt / this.pace0) * 14));
    this.pace0 = this.pace;
    this.done = this.t >= this.clip.to;
  }
  private pace0 = 1;

  /** Kąty patrzenia zawodnika między tickami; w zwolnieniu tick trwa kilka klatek. */
  look(alpha: number): { yaw: number; pitch: number } {
    const s = this.star;
    return { yaw: this.yaw0 + wrapAngle(s.yaw - this.yaw0) * alpha, pitch: lerp(this.pitch0, s.pitch, alpha) };
  }
}
