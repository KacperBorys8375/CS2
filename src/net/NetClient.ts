/** Połączenie z serwerem gry: pokoje, czat, pomiar opóźnienia i wznawianie po zerwaniu łącza. */
import type { ItemId } from '../state/Economy';
import { Reader } from './bytes';
import type { RadioOrder } from '../state/Radio';
import { DEFAULT_LOADOUT, type Loadout } from '../weapons/Skins';
import type { NetMatchInit, RoomInfo, RoomSetup, RoomState, RosterEntry, Side, ToClient, ToServer } from './messages';
import { MSG_SNAP, PROTOCOL } from './wire';

export type NetStatus = 'off' | 'connecting' | 'on' | 'failed';
export interface ChatLine {
  from: string;
  side: Side;
  team: boolean;
  text: string;
}

const PING_MS = 2000;
const OPEN_TIMEOUT = 6000;
const LIST_MS = 3000;
/** Przerwy między próbami wznowienia (ms); razem ok. 30 s — tyle, ile pusty pokój czeka na powrót. */
const RETRY = [300, 1000, 2000, 3000, 5000, 5000, 7000, 7000];
const TOKEN_KEY = 'piaskowiec.token';
const ROOM_KEY = 'piaskowiec.room';

/** Pokój sprzed odświeżenia strony. */
export function lastRoom(): string {
  try {
    return sessionStorage.getItem(ROOM_KEY) ?? '';
  } catch {
    return '';
  }
}
function keepRoom(code: string): void {
  try {
    sessionStorage.setItem(ROOM_KEY, code);
  } catch {
    // Bez sessionStorage po odświeżeniu trzeba wejść ponownie kodem.
  }
}

/** Żeton karty: po odświeżeniu strony wracamy na swoje miejsce, a druga karta to osobny gracz. */
const randomId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

function tabToken(): string {
  try {
    const old = sessionStorage.getItem(TOKEN_KEY);
    if (old) return old;
  } catch {
    // Bez sessionStorage żeton żyje do odświeżenia.
  }
  const t = randomId();
  try {
    sessionStorage.setItem(TOKEN_KEY, t);
  } catch {
    // Jak wyżej.
  }
  return t;
}

export class NetClient {
  status: NetStatus = 'off';
  rooms: RoomInfo[] = [];
  room: RoomState | null = null;
  readonly chat: ChatLine[] = [];
  error = '';
  /** Adresy dla znajomych, gdy gram na tym samym komputerze co serwer; null = wystarczy adres strony. */
  links: string[] | null = null;
  rtt = 0;
  /** Numer ostatniej wysłanej komendy; wspólny dla kolejnych meczów. */
  readonly count = { seq: 0 };
  /** Trwa wznawianie zerwanego połączenia. */
  retrying = false;

  onChange: () => void = () => {};
  onMatch: (init: NetMatchInit, roster: RosterEntry[]) => void = () => {};
  onBody: (id: number) => void = () => {};
  onSnapshot: (r: Reader) => void = () => {};
  onRoster: (r: RosterEntry[]) => void = () => {};
  onChat: (l: ChatLine) => void = () => {};
  /** Pokój przepadł: serwer zniknął albo nas nie wpuścił z powrotem. */
  onLost: () => void = () => {};

  private ws: WebSocket | null = null;
  private readonly token = tabToken();
  private readonly page = randomId();
  private name = '';
  private loadout: Loadout = DEFAULT_LOADOUT;
  private wanted = '';
  private tries = 0;
  private timer = 0;

  constructor() {
    window.setInterval(() => {
      if (this.status === 'on') this.say({ t: 'ping', at: performance.now(), rtt: this.rtt });
    }, PING_MS);
    window.setInterval(() => {
      if (this.status === 'on' && !this.room && this.watching && !document.hidden) this.say({ t: 'list' });
    }, LIST_MS);
  }

  /** Lista pokoi odświeża się tylko, gdy ktoś na nią patrzy. */
  watching = false;

  connect(name: string): void {
    this.name = name;
    if (this.status === 'connecting' || this.status === 'on') return;
    this.error = '';
    this.open();
  }

  private open(): void {
    this.status = 'connecting';
    this.onChange();
    const url = new URL('mp', document.baseURI);
    url.search = url.hash = '';
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    const late = window.setTimeout(() => ws.close(), OPEN_TIMEOUT);
    ws.onopen = () => {
      window.clearTimeout(late);
      this.hello();
    };
    ws.onmessage = (e: MessageEvent<string | ArrayBuffer>) => {
      if (this.ws !== ws) return;
      if (typeof e.data === 'string') this.take(JSON.parse(e.data) as ToClient);
      else {
        const r = new Reader(new Uint8Array(e.data));
        if (r.u8() === MSG_SNAP) this.onSnapshot(r);
      }
    };
    ws.onclose = () => {
      window.clearTimeout(late);
      if (this.ws === ws) this.dropped();
    };
  }

  private dropped(): void {
    this.ws = null;
    const back = this.room?.code ?? this.wanted;
    if (back && this.tries < RETRY.length) {
      this.wanted = back;
      this.retrying = true;
      this.status = 'connecting';
      this.timer = window.setTimeout(() => this.open(), RETRY[this.tries++]);
      this.onChange();
      return;
    }
    this.fail('Serwer gry nie odpowiada');
  }

  private fail(text: string): void {
    const had = this.room !== null || this.retrying;
    this.reset();
    this.status = 'failed';
    this.error = text;
    if (had) this.onLost();
    this.onChange();
  }

  private reset(): void {
    window.clearTimeout(this.timer);
    this.room = null;
    this.rooms = [];
    this.wanted = '';
    this.retrying = false;
    this.tries = 0;
  }

  private take(m: ToClient): void {
    switch (m.t) {
      case 'hello':
        this.status = 'on';
        this.links = m.links;
        this.say({ t: 'ping', at: performance.now(), rtt: this.rtt });
        if (this.wanted) this.say({ t: 'join', code: this.wanted });
        break;
      case 'rooms':
        this.rooms = m.list;
        break;
      case 'room': {
        if (m.room?.code !== this.room?.code) this.chat.length = 0;
        // Wyjście z własnej woli czyści `room` od razu, więc tu trafia tylko pokój zamknięty przez serwer.
        const closed = this.room !== null && m.room === null;
        this.room = m.room;
        this.error = '';
        if (closed) this.onLost();
        keepRoom(m.room?.code ?? '');
        if (m.room) {
          this.wanted = '';
          this.retrying = false;
          this.tries = 0;
          this.onRoster(m.room.roster);
        }
        break;
      }
      case 'match':
        this.onMatch(m.init, m.roster);
        break;
      case 'body':
        this.onBody(m.you);
        return;
      case 'chat':
        this.chat.push(m);
        if (this.chat.length > 60) this.chat.shift();
        this.onChat(m);
        break;
      case 'pong': {
        const d = performance.now() - m.at;
        this.rtt = this.rtt === 0 ? d : this.rtt + (d - this.rtt) * 0.3;
        return;
      }
      case 'error':
        this.error = m.text;
        // Pokój zniknął, zanim zdążyliśmy wrócić.
        if (this.wanted) {
          keepRoom('');
          const had = this.retrying;
          this.wanted = '';
          this.retrying = false;
          this.room = null;
          if (had) this.onLost();
        }
        break;
    }
    this.onChange();
  }

  private say(m: ToServer): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  /** Komenda ruchu. Gdy łącze stoi, nie dokładamy — i tak dotarłaby za późno. */
  command = (b: Uint8Array<ArrayBuffer>): void => {
    if (this.ws?.readyState === WebSocket.OPEN && this.ws.bufferedAmount < 16_384) this.ws.send(b);
  };

  private hello(): void {
    this.say({ t: 'hello', v: PROTOCOL, name: this.name, token: this.token, page: this.page, loadout: this.loadout });
  }

  // --- pokoje -------------------------------------------------------------------

  rename(name: string): void {
    this.name = name;
    if (this.status === 'on' && !this.room) this.hello();
  }
  /** Zestaw z ekwipunku; w trwającym meczu obowiązuje od następnego odrodzenia. */
  equip(loadout: Loadout): void {
    if (loadout === this.loadout) return;
    this.loadout = loadout;
    if (this.status === 'on') this.say({ t: 'loadout', loadout });
  }
  takeOver(id: number): void {
    this.say({ t: 'takeover', id });
  }
  order(order: RadioOrder): void {
    this.say({ t: 'order', order });
  }
  gift(item: ItemId): void {
    this.say({ t: 'gift', item });
  }
  refund(item: ItemId): void {
    this.say({ t: 'refund', item });
  }
  choose(card: number): void {
    this.say({ t: 'choose', card });
  }
  point(): void {
    this.say({ t: 'point' });
  }
  ready(): void {
    this.say({ t: 'ready' });
  }
  create(setup: RoomSetup): void {
    this.say({ t: 'create', ...setup });
  }
  /** Działa też przed połączeniem: pokój z linku otwieramy zaraz po powitaniu. */
  join(code: string): void {
    this.error = '';
    if (this.status === 'on') this.say({ t: 'join', code });
    else this.wanted = code;
  }
  leave(): void {
    this.say({ t: 'leave' });
    keepRoom('');
    this.reset();
    // Przerwane wznawianie: bez tego każde następne połączenie czekałoby na to, którego już nie ma.
    if (!this.ws) this.status = 'off';
    this.onChange();
  }
  side(side: Side): void {
    this.say({ t: 'side', side });
  }
  configure(setup: Partial<RoomSetup>): void {
    if (!this.room) return;
    const { difficulty, open, mode, map } = this.room;
    this.say({ t: 'set', difficulty, open, mode, map, ...setup });
  }
  start(): void {
    this.say({ t: 'start' });
  }
  write(text: string, team: boolean): void {
    if (text.trim()) this.say({ t: 'chat', text: text.trim().slice(0, 120), team });
  }

  get me(): RoomState['players'][number] | undefined {
    return this.room?.players.find((p) => p.id === this.room!.you);
  }
}
