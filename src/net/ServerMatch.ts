/** Mecz na serwerze: komendy wielu graczy, cofanie przeciwników do chwili strzału i migawki stanu dla klientów. */
import { Rng, lerp, wrapAngle } from '../engine/math';
import type { MapDef } from '../map/MapData';
import type { NavGrid } from '../map/NavGrid';
import { createCmd, type Combatant, type UserCmd } from '../state/Combatant';
import type { ItemId } from '../state/Economy';
import { Match, type MatchConfig } from '../state/Match';
import { Writer } from './bytes';
import { PUBLIC, SELF, sample, writeDelta } from './fields';
import { nothingKnown, writeBlobs, writePublic, type Known } from './snapshot';
import { EVENT_NAMES, MSG_SNAP, PREDICTED, SNAP_EVERY, TICK, cmdSeed, writeEvent, type NetCmd } from './wire';

/** Tyle ticków komend może czekać; nadmiar oznacza zerwane łącze albo próbę przyspieszenia. */
const QUEUE_MAX = 48;
/** Powyżej tylu oczekujących komend serwer wykonuje po dwie na tick, żeby zjeść opóźnienie. */
const QUEUE_CATCH_UP = 5;
/** Ile ticków zaległości wolno odrobić po przestoju łącza. */
const CREDIT_MAX = 32;
/**
 * Po tylu tickach bez komend postać nie wisi w powietrzu, tylko staje. Nie wcześniej, niż kończy się zaległość do odrobienia:
 * wyhamowana za wcześnie i tak odrabiała potem cały bieg, a droga hamowania szarpała graczowi kamerą nawet o 30 cm.
 */
const STARVE_IDLE = CREDIT_MAX;
const HISTORY = 40;
/** Najdalsze cofnięcie przeciwników (s). */
const MAX_REWIND = 0.4;

interface Pilot {
  c: Combatant;
  queue: NetCmd[];
  last: UserCmd;
  ack: number;
  credit: number;
  starved: number;
  /** Najmniejszy zapas komend w bieżącym oknie — klient dostraja do niego swój zegar. */
  low: number;
  lowPrev: number;
  /**
   * Zegar gracza: idzie o krok na każdą wykonaną komendę, tak samo jak u niego. Gdyby broń liczyła czas serwera, komenda spóźniona
   * o jeden tick przesuwałaby strzał, a kula leciałaby inaczej, niż pokazał ekran.
   */
  time: number;
}

/** O tyle zegar gracza może się rozjechać z serwerem (s). */
const SLIP_MAX = 8 * TICK;

/** Broń nic nie odmierza, więc zegar gracza można bez śladu wyrównać. */
const atRest = ({ arms: a, planting, defusing }: Combatant, now: number): boolean =>
  a.nextAttack < now - 0.1 && a.readyAt < now - 0.1 && a.reloadEnd === 0 && a.burstLeft === 0 && a.nadeState === 0 && a.cockAt === 0 && planting === 0 && defusing === 0;

/** Postawa postaci w danej chwili: wszystko, od czego zależą jej hitboxy. */
interface Past {
  t: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  height: number;
  duck: number;
  yaw: number;
  pitch: number;
  stride: number;
  ground: boolean;
  alive: boolean;
}

const pastOf = (c: Combatant, t: number): Past => {
  const { pos, vel, height, duck, onGround } = c.body;
  return { t, x: pos.x, y: pos.y, z: pos.z, vx: vel.x, vy: vel.y, vz: vel.z, height, duck, yaw: c.yaw, pitch: c.pitch, stride: c.stride, ground: onGround, alive: c.alive };
};

const restore = (c: Combatant, p: Past): void => {
  c.body.pos.set(p.x, p.y, p.z);
  c.body.vel.set(p.vx, p.vy, p.vz);
  c.body.height = p.height;
  c.body.duck = p.duck;
  c.body.onGround = p.ground;
  c.yaw = p.yaw;
  c.pitch = p.pitch;
  c.stride = p.stride;
};

interface Recorded {
  bytes: Uint8Array;
  /** Zawodnik, którego komenda wywołała zdarzenie; -1 = nikt. */
  actor: number;
  predicted: boolean;
}

/** Co dany klient już wie — baza kompresji różnicowej. */
export interface ClientView extends Known {
  id: number | null;
  self: Float64Array;
}

export class ServerMatch extends Match {
  override readonly step = TICK;
  private readonly pilots = new Map<number, Pilot>();
  private readonly past: Past[][];
  private actor = -1;
  private events: Recorded[] = [];
  private readonly scratch = new Writer();
  private readonly out = new Writer();
  private readonly pub: Float64Array;
  private readonly own = new Float64Array(SELF.length);
  private ticks = 0;
  private readonly cmdRng = new Rng(1);

  constructor(map: MapDef, nav: NavGrid, config: Omit<MatchConfig, 'playerTeam' | 'playerName'>) {
    super(map, nav, { ...config, playerTeam: null, playerName: '' });
    this.pub = new Float64Array(this.combatants.length * PUBLIC.length);
    this.past = this.combatants.map(() => []);
    for (const type of EVENT_NAMES) {
      this.bus.on(type, (e) => {
        this.scratch.reset();
        writeEvent(this.scratch, type, e);
        this.events.push({ bytes: this.scratch.done(), actor: this.actor, predicted: PREDICTED.has(type) });
      });
    }
  }

  // --- gracze ------------------------------------------------------------------

  join(c: Combatant, name: string): void {
    this.seatHuman(c, name);
    this.pilots.set(c.id, { c, queue: [], last: { ...createCmd(), yaw: c.yaw }, ack: 0, credit: 4, starved: 0, low: 9, lowPrev: 1, time: this.now });
  }

  /** Zwalnia miejsce gracza i oddaje je botom; zwraca jego własnego zawodnika. */
  leave(c: Combatant): Combatant {
    const own = c.pilot ?? c;
    if (c.pilot) this.unpilot(c);
    this.pilots.delete(own.id);
    if (own.human) this.seatBot(own);
    return own;
  }

  /** Gracz prowadzi odtąd inne ciało: przejął bota albo wraca do siebie. */
  onBody: (from: number, to: number) => void = () => {};

  private movePilot(from: Combatant, to: Combatant): void {
    const p = this.pilots.get(from.id);
    if (!p) return;
    this.pilots.delete(from.id);
    p.c = to;
    p.queue.length = 0;
    p.last = { ...createCmd(), yaw: to.yaw, pitch: to.pitch };
    this.pilots.set(to.id, p);
    this.onBody(from.id, to.id);
  }

  protected override possess(who: Combatant, bot: Combatant): void {
    const own = who.pilot ?? who;
    super.possess(who, bot);
    this.movePilot(own, bot);
  }

  protected override unpilot(body: Combatant): void {
    const own = body.pilot!;
    super.unpilot(body);
    this.movePilot(body, own);
  }

  /** Prośba gracza prowadzącego `from` o ciało bota. */
  requestBody(from: Combatant, id: number): boolean {
    const bot = this.combatants[id];
    if (!bot || !this.pilots.has(from.id) || !this.canTakeOver(from, bot)) return false;
    this.possess(from, bot);
    return true;
  }

  push(id: number, cmd: NetCmd): void {
    const p = this.pilots.get(id);
    if (!p || cmd.body !== id) return;
    const newest = p.queue.length ? p.queue[p.queue.length - 1].seq : p.ack;
    if (cmd.seq <= newest) return;
    p.queue.push(cmd);
    if (p.queue.length > QUEUE_MAX) {
      // Zaległości nie do odrobienia: porzucamy najstarsze, klient dostanie poprawkę pozycji.
      const lost = p.queue.splice(0, p.queue.length - QUEUE_CATCH_UP);
      p.ack = lost.at(-1)!.seq;
      p.time += lost.length * TICK;
    }
  }

  protected override usingNow(c: Combatant): boolean {
    return this.pilots.get(c.id)?.last.use ?? super.usingNow(c);
  }

  /** Ile komend wykonać w tym ticku. Średnio nie więcej niż jedna na tick, więc nie da się przyspieszyć. */
  private take(p: Pilot): number {
    p.credit = Math.min(CREDIT_MAX, p.credit + 1);
    const n = Math.min(p.queue.length > QUEUE_CATCH_UP ? 2 : 1, p.queue.length, p.credit);
    p.credit -= n;
    return n;
  }

  private settle(p: Pilot, n: number): void {
    p.starved = n ? 0 : p.starved + 1;
    p.low = Math.min(p.low, n ? p.queue.length : 0);
    if (this.ticks % 32 === 0) {
      p.lowPrev = p.low;
      p.low = 9;
    }
  }

  protected override act(c: Combatant, dt: number, frozen: boolean): void {
    const p = this.pilots.get(c.id);
    if (!p) {
      super.act(c, dt, frozen);
      return;
    }
    const n = this.take(p);
    this.actor = c.id;
    for (let i = 0; i < n && c.alive; i++) {
      const net = p.queue.shift()!;
      p.ack = net.seq;
      p.last = net.cmd;
      for (const id of net.buys) this.buy(c, id as ItemId);
      this.execute(p, net, dt, frozen);
    }
    this.actor = -1;
    this.settle(p, n);
    if (!n && p.starved > STARVE_IDLE && c.alive) {
      this.runCommand(c, { ...createCmd(), yaw: c.yaw, pitch: c.pitch, crouch: p.last.crouch }, dt, frozen);
      p.time = this.now;
    }
  }

  protected override idle(c: Combatant): void {
    const p = this.pilots.get(c.id);
    if (!p) return;
    const n = this.take(p);
    for (let i = 0; i < n; i++) {
      const net = p.queue.shift()!;
      p.ack = net.seq;
      p.last = net.cmd;
    }
    p.time = this.now;
    this.settle(p, n);
  }

  private execute(p: Pilot, net: NetCmd, dt: number, frozen: boolean): void {
    const { c } = p;
    const { rng, now } = this;
    p.time += dt;
    if (Math.abs(p.time - now) > SLIP_MAX || (p.time !== now && atRest(c, p.time))) p.time = now;
    this.cmdRng.reseed(cmdSeed(c.id, net.seq));
    this.rng = this.cmdRng;
    // Dalsze strzały serii padają już po puszczeniu spustu, a też mają trafić w to, co widać.
    const saved = net.cmd.attack || net.cmd.attack2 || c.arms.burstLeft > 0 ? this.rewind(c, net.view) : null;
    this.now = p.time;
    this.runCommand(c, net.cmd, dt, frozen);
    this.now = now;
    if (saved) {
      for (const s of saved) restore(s.c, s.p);
    }
    this.rng = rng;
  }

  /** Ustawia innych tam, gdzie strzelający widział ich na swoim ekranie; kolegów tylko wtedy, gdy można ich trafić. */
  private rewind(shooter: Combatant, view: number): { c: Combatant; p: Past }[] {
    const t = Math.min(this.now, Math.max(this.now - MAX_REWIND, view));
    const saved: { c: Combatant; p: Past }[] = [];
    for (const c of this.combatants) {
      if (c === shooter || !c.alive || (c.team === shooter.team && !this.teamFire)) continue;
      const list = this.past[c.id];
      let i = list.length - 1;
      while (i > 0 && list[i].t > t) i--;
      const a = list[i];
      if (!a || !a.alive || a.t > t) continue;
      const now = pastOf(c, this.now);
      const b = list[i + 1] ?? now;
      const k = b.t > a.t ? Math.min(1, (t - a.t) / (b.t - a.t)) : 0;
      saved.push({ c, p: now });
      restore(c, {
        ...a, x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), z: lerp(a.z, b.z, k), height: lerp(a.height, b.height, k), duck: lerp(a.duck, b.duck, k),
        yaw: a.yaw + wrapAngle(b.yaw - a.yaw) * k, pitch: lerp(a.pitch, b.pitch, k), stride: (a.stride + ((b.stride - a.stride + 1) % 1) * k) % 1,
      });
    }
    return saved;
  }

  protected override startRound(resetGear: boolean): void {
    // Po odrodzeniu nie wolno cofać nikogo na miejsce z poprzedniej rundy.
    for (const l of this.past ?? []) l.length = 0;
    super.startRound(resetGear);
  }

  // --- tick i migawki --------------------------------------------------------------

  override tick(dt: number): void {
    this.ticks++;
    super.tick(dt);
    if (this.phase === 'matchEnd') for (const p of this.pilots.values()) this.idle(p.c);
    for (const c of this.combatants) {
      const l = this.past[c.id];
      l.push(pastOf(c, this.now));
      if (l.length > HISTORY) l.shift();
    }
  }

  get snapshotDue(): boolean {
    return this.ticks % SNAP_EVERY === 0;
  }

  createView(id: number | null): ClientView {
    return { id, self: new Float64Array(SELF.length), ...nothingKnown(this.combatants.length) };
  }

  /** Wspólna część migawki; wołać raz przed `encode` dla wszystkich klientów. */
  capture(): void {
    this.combatants.forEach((c, i) => sample(PUBLIC, c, this.pub, i * PUBLIC.length));
  }

  /** Migawka dla jednego klienta: tylko to, co się dla niego zmieniło. */
  encode(v: ClientView): Uint8Array<ArrayBuffer> {
    const w = this.out.reset();
    const p = v.id === null ? undefined : this.pilots.get(v.id);
    w.u8(MSG_SNAP);
    w.f64(this.now);
    w.u32(p?.ack ?? 0);
    w.u8(p ? Math.min(p.low, p.lowPrev, 9) : 1);
    w.i8(p ? Math.round((p.time - this.now) / TICK) : 0);
    w.u8(v.id === null ? 0 : v.id + 1);
    writePublic(w, this.combatants.length, this.pub, v);
    if (v.id !== null) {
      sample(SELF, this.combatants[v.id], this.own, 0);
      writeDelta(w, SELF, this.own, v.self, 0);
    }
    writeBlobs(w, this.scratch, this, v);
    const list = this.events.filter((e) => !(e.predicted && e.actor >= 0 && e.actor === v.id));
    w.u16(list.length);
    for (const e of list) w.raw(e.bytes);
    return w.done();
  }

  /** Po rozesłaniu migawek zdarzenia są nieaktualne. */
  flush(): void {
    this.events = [];
  }
}
