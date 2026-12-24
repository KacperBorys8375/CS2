/** Serwer gry niezależny od transportu: klienci, pokoje i zegar. Gniazda podłącza `server/attach.ts`, testy — pamięć. */
import type { ItemId } from '../state/Economy';
import { DIFFICULTIES, type Difficulty } from '../ai/Difficulty';
import { RADIO_ORDERS, type RadioOrder } from '../state/Radio';
import type { MapDef, MapId } from '../map/MapData';
import type { NavGrid } from '../map/NavGrid';
import { Reader } from './bytes';
import { NET_MODES, mapFor, type ModeId } from '../state/Modes';
import { DEFAULT_LOADOUT, cleanLoadout, type Loadout } from '../weapons/Skins';
import type { RoomInfo, RoomSetup, Side, ToClient } from './messages';
import { Room } from './Room';
import { MSG_CMD, NAME_MAX, PROTOCOL, TICK, readCmd } from './wire';

export interface Conn {
  send(data: string | Uint8Array): void;
  close(): void;
  /** Bajty czekające na wysłanie. */
  readonly buffered: number;
  /** Adresy serwera w sieci lokalnej do zaproszeń; null = klient sam zna właściwy adres. */
  readonly links?: string[] | null;
}

export interface World {
  map: MapDef;
  nav: NavGrid;
}

const MAX_CLIENTS = 200;
const MAX_ROOMS = 40;
const MAX_TEXT = 2048;
/** Tyle zaległych bajtów oznacza, że klient nie nadąża — rozłączamy, a on wróci i dostanie świeży stan. */
const MAX_BUFFER = 1_000_000;
const MAX_LOAD = 500;
const EMPTY_ROOM_TIME = 45;
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** Po dłuższym przestoju procesu nie nadrabiamy wszystkiego naraz. */
const MAX_CATCH_UP = 0.25;

export class Client {
  name = 'Gracz';
  token = '';
  page = '';
  loadout: Loadout = DEFAULT_LOADOUT;
  ready = false;
  room: Room | null = null;
  ping = 0;
  chatAt = -10;
  /** Limit wiadomości sterujących: żetony odnawiają się z czasem. */
  tokens = 30;
  /** Komendy od ostatniego sprawdzenia: uczciwy klient wysyła ich ok. 64 na sekundę. */
  load = 0;
  closed = false;

  constructor(
    readonly id: number,
    readonly conn: Conn,
  ) {}

  tell(m: ToClient): void {
    if (!this.closed) this.conn.send(JSON.stringify(m));
  }
  binary(b: Uint8Array): void {
    if (this.closed) return;
    if (this.conn.buffered > MAX_BUFFER) this.conn.close();
    else this.conn.send(b);
  }
}

export class Host {
  readonly rooms = new Map<string, Room>();
  private readonly clients = new Set<Client>();
  private nextId = 1;
  private acc = 0;
  /** Czas pracy serwera w sekundach. */
  time = 0;
  private readonly built = new Map<MapId, World>();
  private slow = 0;

  /** Mecze zaczynają się rozgrzewką i prezentacją drużyn. */
  opening = true;

  constructor(private readonly makeWorld: (id: MapId) => World, private readonly random: () => number = Math.random) {}

  /** Każda mapa jest wspólna dla pokoi i powstaje dopiero przy pierwszym użyciu. */
  world(id: MapId): World {
    let w = this.built.get(id);
    if (!w) this.built.set(id, (w = this.makeWorld(id)));
    return w;
  }
  get clientCount(): number {
    return this.clients.size;
  }

  // --- połączenia ----------------------------------------------------------------

  connect(conn: Conn): Client | null {
    if (this.clients.size >= MAX_CLIENTS) {
      conn.close();
      return null;
    }
    const c = new Client(this.nextId++, conn);
    this.clients.add(c);
    return c;
  }

  disconnect(c: Client): void {
    if (c.closed) return;
    c.closed = true;
    c.room?.remove(c, true);
    this.clients.delete(c);
  }

  binary(c: Client, data: Uint8Array): void {
    if (c.closed) return;
    if (++c.load > MAX_LOAD) {
      c.conn.close();
      return;
    }
    try {
      const r = new Reader(data);
      if (r.u8() !== MSG_CMD) throw new RangeError('Nieznana wiadomość');
      const cmd = readCmd(r);
      c.room?.command(c, cmd);
    } catch {
      c.conn.close();
    }
  }

  text(c: Client, data: string): void {
    if (c.closed || data.length > MAX_TEXT || --c.tokens < 0) return;
    let m: Record<string, unknown>;
    try {
      const v: unknown = JSON.parse(data);
      if (typeof v !== 'object' || v === null) return;
      m = v as Record<string, unknown>;
    } catch {
      return;
    }
    if (m.t === 'hello') {
      if (m.v !== PROTOCOL) {
        c.tell({ t: 'error', text: 'Serwer ma inną wersję gry. Odśwież stronę.' });
        return;
      }
      c.name = cleanName(m.name);
      c.token = typeof m.token === 'string' ? m.token.slice(0, 64) : '';
      c.page = typeof m.page === 'string' ? m.page.slice(0, 64) : '';
      this.replace(c);
      c.loadout = cleanLoadout(m.loadout);
      c.ready = true;
      c.tell({ t: 'hello', name: c.name, links: c.conn.links ?? null });
      this.sendList(c);
      return;
    }
    if (!c.ready) return;
    switch (m.t) {
      case 'list':
        this.sendList(c);
        break;
      case 'create':
        this.create(c, roomSetup(m));
        break;
      case 'join':
        this.join(c, typeof m.code === 'string' ? m.code.toUpperCase().trim() : '');
        break;
      case 'leave':
        c.room?.remove(c, false);
        c.tell({ t: 'room', room: null });
        this.sendList(c);
        break;
      case 'side':
        if (m.side === 'T' || m.side === 'CT' || m.side === 'spec') c.room?.setSide(c, m.side as Side);
        break;
      case 'set':
        c.room?.configure(c, roomSetup(m));
        break;
      case 'loadout':
        c.loadout = cleanLoadout(m.loadout);
        c.room?.setLoadout(c);
        break;
      case 'takeover':
        if (typeof m.id === 'number') c.room?.takeOver(c, m.id);
        break;
      case 'order':
        if (RADIO_ORDERS.includes(m.order as RadioOrder)) c.room?.order(c, m.order as RadioOrder);
        break;
      case 'gift':
        if (typeof m.item === 'string') c.room?.gift(c, m.item as ItemId);
        break;
      case 'refund':
        if (typeof m.item === 'string') c.room?.refund(c, m.item as ItemId);
        break;
      case 'choose':
        if (typeof m.card === 'number') c.room?.choose(c, m.card);
        break;
      case 'point':
        c.room?.point(c);
        break;
      case 'ready':
        c.room?.ready(c);
        break;
      case 'start':
        c.room?.start(c);
        break;
      case 'chat':
        if (typeof m.text === 'string' && this.time - c.chatAt > 0.7) {
          c.chatAt = this.time;
          c.room?.chat(c, cleanText(m.text, 120), m.team === true);
        }
        break;
      case 'ping':
        if (typeof m.rtt === 'number' && Number.isFinite(m.rtt)) c.ping = Math.min(999, Math.max(0, Math.round(m.rtt)));
        if (typeof m.at === 'number') c.tell({ t: 'pong', at: m.at });
        break;
    }
  }

  /** Ta sama strona połączyła się drugi raz, więc poprzednie łącze padło, choć serwer jeszcze o tym nie wie. */
  private replace(c: Client): void {
    if (!c.page) return;
    for (const o of this.clients) {
      if (o === c || o.page !== c.page || o.token !== c.token) continue;
      this.disconnect(o);
      o.conn.close();
    }
  }

  private sendList(c: Client): void {
    const list: RoomInfo[] = [];
    for (const r of this.rooms.values()) if (r.open && r.clients.length) list.push(r.info());
    c.tell({ t: 'rooms', list: list.slice(0, 50) });
  }

  private create(c: Client, setup: RoomSetup): void {
    if (this.rooms.size >= MAX_ROOMS && !this.dropEmpty()) {
      c.tell({ t: 'error', text: 'Serwer jest pełny. Spróbuj za chwilę.' });
      return;
    }
    c.room?.remove(c, false);
    let code: string;
    do code = Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(this.random() * CODE_CHARS.length)]).join('');
    while (this.rooms.has(code));
    const room = new Room(code, this, setup);
    this.rooms.set(code, room);
    room.add(c);
  }

  /** Zwalnia miejsce po pokoju, który najdłużej stoi pusty. */
  private dropEmpty(): boolean {
    const [oldest] = [...this.rooms.values()].filter((r) => !r.clients.length).sort((a, b) => a.emptySince - b.emptySince);
    if (!oldest) return false;
    oldest.dispose();
    return this.rooms.delete(oldest.code);
  }

  private join(c: Client, code: string): void {
    const room = this.rooms.get(code);
    if (!room) {
      c.tell({ t: 'error', text: `Nie ma pokoju ${cleanText(code, 8) || 'o tym kodzie'}` });
      return;
    }
    if (room === c.room) return;
    if (room.full) {
      c.tell({ t: 'error', text: 'Pokój jest pełny' });
      return;
    }
    c.room?.remove(c, false);
    room.add(c);
  }

  /** Błąd w jednym meczu zamyka tylko ten pokój, a nie cały serwer. */
  private guard(r: Room): void {
    try {
      r.tick();
    } catch (e) {
      console.error(`Pokój ${r.code}:`, e);
      for (const c of r.clients) {
        c.room = null;
        c.tell({ t: 'room', room: null });
        c.tell({ t: 'error', text: 'Mecz przerwał błąd serwera' });
      }
      r.dispose();
      this.rooms.delete(r.code);
    }
  }

  // --- zegar ------------------------------------------------------------------------

  /** Wołać często z czasem, który minął; wykonuje tyle ticków, ile trzeba. */
  advance(dt: number): void {
    this.time += dt;
    this.acc = Math.min(MAX_CATCH_UP, this.acc + dt);
    while (this.acc >= TICK) {
      this.acc -= TICK;
      for (const r of this.rooms.values()) this.guard(r);
    }
    this.slow += dt;
    if (this.slow < 1) return;
    this.slow = 0;
    for (const c of this.clients) {
      c.tokens = Math.min(30, c.tokens + 6);
      c.load = 0;
    }
    for (const [code, r] of this.rooms) {
      r.everySecond();
      if (!r.clients.length && this.time - r.emptySince > EMPTY_ROOM_TIME) {
        r.dispose();
        this.rooms.delete(code);
      }
    }
  }
}

function difficulty(v: unknown): Difficulty {
  return typeof v === 'string' && Object.hasOwn(DIFFICULTIES, v) ? (v as Difficulty) : 'normal';
}

function roomSetup(m: Record<string, unknown>): RoomSetup {
  const mode = NET_MODES.includes(m.mode as ModeId) ? (m.mode as ModeId) : 'classic';
  return { difficulty: difficulty(m.difficulty), open: m.open !== false, mode, map: mapFor(mode, m.map as MapId) };
}

/** Tekst od gracza: bez znaków sterujących i nadmiaru spacji. */
function cleanText(v: string, max: number): string {
  return Array.from(v.replace(/[\p{C}\p{Z}]+/gu, ' ').trim()).slice(0, max).join('');
}
function cleanName(v: unknown): string {
  return (typeof v === 'string' && cleanText(v, NAME_MAX)) || 'Gracz';
}
