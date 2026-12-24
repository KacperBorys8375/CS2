/** Pokój: lobby z wyborem stron, mecz z botami na wolnych miejscach i czat. */
import type { ItemId } from '../state/Economy';
import type { Team } from '../map/MapData';
import type { RadioOrder } from '../state/Radio';
import type { Combatant } from '../state/Combatant';
import { seatsOf } from '../state/Modes';
import type { Client, Host } from './Host';
import type { RoomInfo, RoomSetup, RoomState, RosterEntry, Side } from './messages';
import { ServerMatch, type ClientView } from './ServerMatch';
import { TICK, type NetCmd } from './wire';

const MAX_CLIENTS = 16;
/** Rozgrzewka: czas na dołączenie i sprawdzenie sterowania (s). */
const WARMUP = 25;
/** Tyle sekund po meczu pokój wraca do lobby. */
const END_TIME = 12;

interface Seat {
  client: Client;
  side: Side;
  slot: number | null;
  view: ClientView | null;
  /** Runda, w której gracz już walczył. Do jej końca nie dostanie drugiego żywego zawodnika. */
  spent: number;
}

export class Room {
  private seats: Seat[] = [];
  private match: ServerMatch | null = null;
  /** Rozłączeni w trakcie meczu: wrócą na swoje miejsce. */
  private readonly ghosts = new Map<string, { slot: number; spent: number }>();
  private endedAt = -1;
  emptySince = 0;

  constructor(
    readonly code: string,
    private readonly host: Host,
    private setup: RoomSetup,
  ) {}

  get open(): boolean {
    return this.setup.open;
  }
  /** Miejsca w drużynie zależą od trybu. */
  private size(side: Side): number {
    return side === 'spec' ? MAX_CLIENTS : seatsOf(this.setup.mode, side);
  }

  get clients(): Client[] {
    return this.seats.map((s) => s.client);
  }
  get full(): boolean {
    return this.seats.length >= MAX_CLIENTS;
  }
  get playing(): boolean {
    return this.match !== null;
  }
  /** Do testów i diagnostyki. */
  get current(): ServerMatch | null {
    return this.match;
  }

  info(): RoomInfo {
    return {
      code: this.code, host: this.seats[0]?.client.name ?? '', players: this.seats.filter((s) => s.side !== 'spec').length, max: this.size('T') + this.size('CT'),
      difficulty: this.setup.difficulty, mode: this.setup.mode, map: this.setup.map, playing: this.playing, score: this.match ? { ...this.match.score } : { T: 0, CT: 0 },
    };
  }

  private roster(): RosterEntry[] {
    return (this.match?.combatants ?? []).map((c) => ({
      name: c.name, human: c.human, ping: this.seats.find((s) => s.slot === c.id)?.client.ping ?? 0, loadout: c.loadout, pilot: c.pilot?.id ?? null,
    }));
  }

  private share(): void {
    const players = this.seats.map((s, i) => ({ id: s.client.id, name: s.client.name, side: s.side, host: i === 0, ping: s.client.ping }));
    const base: Omit<RoomState, 'you'> = {
      code: this.code, ...this.setup, playing: this.playing, players, roster: this.roster(),
    };
    for (const s of this.seats) s.client.tell({ t: 'room', room: { ...base, you: s.client.id } });
  }

  // --- skład -------------------------------------------------------------------------

  private count(side: Side): number {
    return this.seats.filter((s) => s.side === side).length;
  }

  private freeSide(): Side {
    const t = this.count('T');
    const ct = this.count('CT');
    const roomT = t < this.size('T');
    const roomCT = ct < this.size('CT');
    return !roomT && !roomCT ? 'spec' : roomCT && (ct <= t || !roomT) ? 'CT' : 'T';
  }

  add(client: Client): void {
    const ghost = client.token ? this.ghosts.get(client.token) : undefined;
    this.ghosts.delete(client.token);
    const own = ghost && this.match?.combatants[ghost.slot];
    // Strona z postaci, bo drużyny mogły się w tym czasie zamienić.
    const seat: Seat = { client, side: own?.team ?? this.freeSide(), slot: null, view: null, spent: ghost?.spent ?? 0 };
    if (this.count(seat.side) >= this.size(seat.side)) seat.side = this.freeSide();
    client.room = this;
    this.seats.push(seat);
    if (this.match) {
      // Własną postać, którą chwilowo prowadził bot, wolno odzyskać w każdej chwili.
      if (own && !own.human && own.team === seat.side) this.sit(seat, own);
      else if (!this.trySeat(seat)) this.watch(seat);
    }
    this.share();
  }

  remove(client: Client, dropped: boolean): void {
    const i = this.seats.findIndex((s) => s.client === client);
    if (i < 0) return;
    const [seat] = this.seats.splice(i, 1);
    client.room = null;
    if (seat.slot !== null && this.match) {
      const own = this.match.leave(this.match.combatants[seat.slot]);
      if (dropped && client.token) this.ghosts.set(client.token, { slot: own.id, spent: this.match.round });
    }
    if (!this.seats.length) this.emptySince = this.host.time;
    this.share();
  }

  setSide(client: Client, side: Side): void {
    const seat = this.seats.find((s) => s.client === client);
    if (!seat || seat.side === side) return;
    if (this.count(side) >= this.size(side)) {
      client.tell({ t: 'error', text: 'Ta drużyna jest pełna' });
      return;
    }
    seat.side = side;
    if (this.match) {
      if (seat.slot !== null) {
        this.match.leave(this.match.combatants[seat.slot]);
        seat.slot = null;
      }
      if (!this.trySeat(seat)) this.watch(seat);
    }
    this.share();
  }

  configure(client: Client, setup: RoomSetup): void {
    if (this.seats[0]?.client !== client) return;
    this.setup = this.match ? { ...this.setup, open: setup.open } : setup;
    // Po zmianie trybu na mniejszy nadmiar graczy trafia na widownię.
    for (const side of ['T', 'CT'] as Side[]) {
      for (const s of this.seats.filter((x) => x.side === side).slice(this.size(side))) s.side = this.freeSide();
    }
    this.share();
  }

  setLoadout(client: Client): void {
    const seat = this.seats.find((s) => s.client === client);
    if (!this.match || !seat || seat.slot === null) return;
    const c = this.match.combatants[seat.slot];
    (c.pilot ?? c).loadout = client.loadout;
    this.share();
  }

  /** Poległy gracz prosi o ciało bota. */
  takeOver(client: Client, id: number): void {
    const seat = this.seats.find((s) => s.client === client);
    if (!this.match || !seat || seat.slot === null) return;
    if (this.match.requestBody(this.match.combatants[seat.slot], id)) this.share();
  }

  private bodyOf(client: Client): Combatant | null {
    const slot = this.seats.find((s) => s.client === client)?.slot ?? null;
    return slot === null ? null : (this.match?.combatants[slot] ?? null);
  }
  order(client: Client, order: RadioOrder): void {
    const c = this.bodyOf(client);
    if (c) this.match!.order(c, order);
  }
  gift(client: Client, item: ItemId): void {
    const c = this.bodyOf(client);
    if (c) this.match!.gift(c, item);
  }
  refund(client: Client, item: ItemId): void {
    const c = this.bodyOf(client);
    if (c) this.match!.refund(c, item);
  }
  choose(client: Client, card: number): void {
    const c = this.bodyOf(client);
    if (c) this.match!.choose(c, card);
  }
  ready(client: Client): void {
    if (this.seats[0]?.client === client) this.match?.skipWarmup();
  }

  point(client: Client): void {
    const c = this.bodyOf(client);
    if (c) this.match!.point(c);
  }

  /** Migawki własnego stanu liczymy od zera, bo dotyczą już innego zawodnika. */
  private moveBody(from: number, to: number): void {
    const seat = this.seats.find((s) => s.slot === from);
    if (!seat?.view) return;
    seat.slot = to;
    seat.view.id = to;
    seat.view.self.fill(0);
    seat.client.tell({ t: 'body', you: to });
  }

  // --- mecz ----------------------------------------------------------------------------

  start(client: Client): void {
    if (this.match || this.seats[0]?.client !== client) return;
    const { map, nav } = this.host.world(this.setup.map);
    this.match = new ServerMatch(map, nav, { difficulty: this.setup.difficulty, mode: this.setup.mode, ...(this.host.opening && { warmup: WARMUP, ceremony: true }) });
    this.match.onBody = (from, to) => this.moveBody(from, to);
    this.ghosts.clear();
    this.endedAt = -1;
    for (const s of this.seats) {
      s.slot = null;
      s.spent = 0;
      if (s.side === 'spec') continue;
      const c = this.match.combatants.find((o) => o.team === s.side && !o.human);
      if (c) {
        this.match.join(c, s.client.name);
        c.loadout = s.client.loadout;
        s.slot = c.id;
        s.spent = 1;
      }
    }
    this.match.start();
    this.match.flush();
    for (const s of this.seats) this.introduce(s);
    this.share();
  }

  private trySeat(seat: Seat): boolean {
    const m = this.match;
    if (!m || seat.side === 'spec' || seat.slot !== null) return false;
    const spent = m.mode.respawn === 0 && seat.spent === m.round && m.phase !== 'freeze';
    const bots = m.team(seat.side as Team).filter((c) => !c.human && (!spent || !c.alive));
    const c = bots.find((o) => o.alive) ?? bots[0];
    if (!c) return false;
    this.sit(seat, c);
    return true;
  }

  private sit(seat: Seat, c: Combatant): void {
    const m = this.match!;
    m.join(c, seat.client.name);
    c.loadout = seat.client.loadout;
    seat.slot = c.id;
    if (c.alive) seat.spent = m.round;
    this.introduce(seat);
  }

  private watch(seat: Seat): void {
    seat.slot = null;
    this.introduce(seat);
  }

  /** Zaczyna klientowi mecz od zera: nowa baza kompresji, więc najbliższa migawka zawiera cały stan. */
  private introduce(seat: Seat): void {
    seat.view = this.match!.createView(seat.slot);
    seat.client.tell({ t: 'match', init: { you: seat.slot, difficulty: this.setup.difficulty, mode: this.setup.mode, map: this.setup.map }, roster: this.roster() });
  }

  command(client: Client, cmd: NetCmd): void {
    const seat = this.seats.find((s) => s.client === client);
    if (seat && seat.slot !== null) this.match?.push(seat.slot, cmd);
  }

  tick(): void {
    const m = this.match;
    if (!m || !this.seats.length) return;
    const round = m.round;
    m.tick(TICK);
    if (m.round !== round) this.onRound(m);
    if (m.snapshotDue) {
      m.capture();
      for (const s of this.seats) if (s.view) s.client.binary(m.encode(s.view));
      m.flush();
    }
    if (m.phase === 'matchEnd') {
      if (this.endedAt < 0) this.endedAt = m.now;
      else if (m.now - this.endedAt > END_TIME) this.finish();
    }
  }

  private onRound(m: ServerMatch): void {
    for (const s of this.seats) {
      // Po zamianie stron miejsce gracza należy już do drugiej drużyny.
      if (s.slot !== null) {
        s.side = m.combatants[s.slot].team;
        s.spent = m.round;
      }
    }
    for (const s of this.seats) if (s.slot === null) this.trySeat(s);
    this.share();
  }

  private finish(): void {
    this.match?.dispose();
    this.match = null;
    this.ghosts.clear();
    for (const s of this.seats) {
      s.slot = null;
      s.view = null;
    }
    this.share();
  }

  everySecond(): void {
    if (this.seats.length) this.share();
  }

  chat(client: Client, text: string, team: boolean): void {
    const from = this.seats.find((s) => s.client === client);
    if (!from || !text) return;
    for (const s of this.seats) {
      if (team && s.side !== from.side) continue;
      s.client.tell({ t: 'chat', from: client.name, side: from.side, team, text });
    }
  }

  dispose(): void {
    this.match?.dispose();
    this.match = null;
  }
}
