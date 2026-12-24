/** Nagranie meczu do powtórki: te same migawki, które serwer wysyła graczom, trzymane w pamięci przez kilkadziesiąt sekund. */
import type { Match } from '../state/Match';
import { Writer } from '../net/bytes';
import { PUBLIC, sample } from '../net/fields';
import { nothingKnown, writeBlobs, writePublic, type Known } from '../net/snapshot';
import { EVENT_NAMES, writeEvent, type EventName } from '../net/wire';

export interface Snap {
  at: number;
  bytes: Uint8Array;
  /** Pełny stan: od takiej migawki można zacząć odtwarzanie. */
  key: boolean;
}

/** Klatka nagrania co jeden tick sieci. */
const EVERY = 1 / 64;
/** Co tyle sekund pełny stan. */
const KEY_EVERY = 2;

/** Powtórka nie ma rund, sklepu ani radia, więc tych zdarzeń nie nagrywamy. */
const SKIP: ReadonlySet<EventName> = new Set<EventName>(['roundStart', 'roundLive', 'roundEnd', 'halfTime', 'matchEnd', 'radio', 'point', 'buy', 'level', 'takeOver']);

export class Tape {
  private snaps: Snap[] = [];
  private known: Known;
  private keyAt = -Infinity;
  private nextAt = -Infinity;
  private events: Uint8Array[] = [];
  private readonly pub: Float64Array;
  private readonly out = new Writer();
  private readonly scratch = new Writer();

  constructor(private readonly match: Match) {
    this.pub = new Float64Array(match.combatants.length * PUBLIC.length);
    this.known = nothingKnown(match.combatants.length);
    for (const type of EVENT_NAMES) {
      if (SKIP.has(type)) continue;
      match.bus.on(type, (e) => {
        this.scratch.reset();
        writeEvent(this.scratch, type, e);
        this.events.push(this.scratch.done());
      });
    }
  }

  /** Nowa runda to skok wszystkich na start: stare klatki do niczego się nie przydadzą. */
  reset(): void {
    this.snaps = [];
    this.events.length = 0;
    this.keyAt = this.nextAt = -Infinity;
  }

  /** Wołać po każdym ticku meczu; `last` zapisuje klatkę od razu, bo następnej już nie będzie. */
  update(last = false): void {
    const m = this.match;
    // Zegar meczu sieciowego potrafi cofnąć się o ułamek ticku.
    if (m.now < this.nextAt && !(last && this.events.length)) return;
    this.nextAt = Math.max(this.nextAt + EVERY, m.now + EVERY / 2);
    const key = m.now - this.keyAt >= KEY_EVERY;
    if (key) {
      this.keyAt = m.now;
      this.known = nothingKnown(m.combatants.length);
    }
    m.combatants.forEach((c, i) => sample(PUBLIC, c, this.pub, i * PUBLIC.length));
    // Nagłówek jak w migawce serwera; powtórka nie ma własnej postaci ani komend.
    const w = this.out.reset();
    w.f64(m.now);
    w.u32(0);
    w.u8(1);
    w.i8(0);
    w.u8(0);
    writePublic(w, m.combatants.length, this.pub, this.known);
    writeBlobs(w, this.scratch, m, this.known);
    w.u16(this.events.length);
    for (const e of this.events) w.raw(e);
    this.events.length = 0;
    this.snaps.push({ at: m.now, bytes: w.done(), key });
  }

  /** Fragment od pełnego stanu sprzed `from` do `to`. */
  cut(from: number, to: number): Snap[] {
    let a = 0;
    for (let i = 0; i < this.snaps.length && this.snaps[i].at <= from; i++) if (this.snaps[i].key) a = i;
    let b = this.snaps.length;
    while (b > a && this.snaps[b - 1].at > to + EVERY) b--;
    return this.snaps.slice(a, b);
  }

  /** Zapomina wszystko, co nie jest potrzebne do odtworzenia meczu od chwili `t`. */
  trim(t: number): void {
    let a = 0;
    for (let i = 0; i < this.snaps.length && this.snaps[i].at <= t; i++) if (this.snaps[i].key) a = i;
    if (a > 0) this.snaps.splice(0, a);
  }

  get start(): number {
    return this.snaps[0]?.at ?? this.match.now;
  }

  get size(): number {
    return this.snaps.reduce((n, s) => n + s.bytes.length, 0);
  }
}
