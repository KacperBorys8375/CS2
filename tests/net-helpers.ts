/** Sieć w pamięci: serwer, klienci i łącze z opóźnieniem na wirtualnym zegarze. */
import { Rng } from '../src/engine/math';
import { Host, type Client, type Conn } from '../src/net/Host';
import { NetMatch } from '../src/net/NetMatch';
import type { ServerMatch } from '../src/net/ServerMatch';
import { Reader } from '../src/net/bytes';
import type { RoomState, ToClient, ToServer } from '../src/net/messages';
import { MSG_SNAP, PROTOCOL, TICK } from '../src/net/wire';
import { DEFAULT_LOADOUT } from '../src/weapons/Skins';
import { map, nav } from './helpers';

export interface Link {
  /** Opóźnienie w jedną stronę i losowy dodatek (s). */
  lag: number;
  jitter: number;
}

export class FakeClient {
  match: NetMatch | null = null;
  room: RoomState | null = null;
  readonly log: ToClient[] = [];
  bytes = 0;
  closed = false;
  acc = 0;
  readonly count = { seq: 0 };
  /** Prawdziwy klient milczy — test sam wysyła komendy. */
  mute = false;
  before: (m: NetMatch) => void = () => {};
  private client: Client | null = null;
  /** Pokój, do którego klient chce wrócić po powitaniu. */
  private wanted = '';
  private readonly down: { at: number; d: string | Uint8Array }[] = [];
  private readonly up: { at: number; d: string | Uint8Array }[] = [];
  private lastDown = 0;
  private lastUp = 0;

  constructor(readonly net: Net, readonly name: string, public link: Link, readonly token = name, private readonly version = PROTOCOL) {
    this.open();
  }

  private open(): void {
    const { net } = this;
    const self = this;
    let client: Client | null = null;
    const conn: Conn = {
      buffered: 0,
      send(d) {
        if (client && self.client !== client) return;
        self.bytes += d.length;
        self.lastDown = Math.max(self.lastDown, net.time + self.delay());
        self.down.push({ at: self.lastDown, d: typeof d === 'string' ? d : d.slice() });
      },
      close() {
        if (client && self.client !== client) net.host.disconnect(client);
        else self.drop();
      },
    };
    this.closed = false;
    this.client = client = net.host.connect(conn);
    this.say({ t: 'hello', v: this.version, name: this.name, token: this.token, page: this.token + this.name, loadout: DEFAULT_LOADOUT });
  }

  /** Ta sama strona łączy się ponownie, a jej mecz cały czas tyka. `noticed` = serwer wie, że stare łącze padło. */
  back(noticed: boolean): void {
    this.wanted = this.room!.code;
    if (noticed) this.drop();
    this.client = null;
    this.up.length = this.down.length = 0;
    this.open();
  }

  private delay(): number {
    return this.link.lag + this.net.rng.next() * this.link.jitter;
  }

  drop(): void {
    this.closed = true;
    if (this.client) this.net.host.disconnect(this.client);
    this.client = null;
  }

  say(m: ToServer): void {
    this.send(JSON.stringify(m));
  }
  send(d: string | Uint8Array): void {
    this.lastUp = Math.max(this.lastUp, this.net.time + this.delay());
    this.up.push({ at: this.lastUp, d });
  }

  pump(time: number): void {
    while (this.up.length && this.up[0].at <= time) {
      const { d } = this.up.shift()!;
      if (!this.client) continue;
      if (typeof d === 'string') this.net.host.text(this.client, d);
      else this.net.host.binary(this.client, d);
    }
    while (this.down.length && this.down[0].at <= time) this.take(this.down.shift()!.d);
  }

  private take(d: string | Uint8Array): void {
    if (typeof d !== 'string') {
      const r = new Reader(d);
      if (r.u8() !== MSG_SNAP) throw new Error('zła wiadomość');
      this.match!.receive(r);
      if (r.left !== 0) throw new Error(`Niedoczytana migawka: ${r.left} B`);
      return;
    }
    const m = JSON.parse(d) as ToClient;
    this.log.push(m);
    if (m.t === 'hello' && this.wanted) {
      this.say({ t: 'join', code: this.wanted });
      this.wanted = '';
    }
    if (m.t === 'room') {
      this.room = m.room;
      if (m.room) this.match?.setRoster(m.room.roster);
    }
    if (m.t === 'body') this.match!.switchBody(m.you);
    if (m.t === 'match') {
      this.match = new NetMatch(map, nav, m.init, this.count, () => this.net.time);
      this.match.setRoster(m.roster);
      this.match.onSend = (b) => this.mute || this.send(b);
      this.acc = 0;
    }
  }

  frame(dt: number): void {
    const m = this.match;
    if (!m) return;
    this.acc += dt * m.pace;
    while (this.acc >= m.step) {
      this.acc -= m.step;
      if (m.ready) this.before(m);
      m.tick(m.step);
    }
    m.viewAlpha = this.acc / m.step;
  }
}

export class Net {
  time = 0;
  readonly rng = new Rng(7);
  readonly host: Host;
  readonly clients: FakeClient[] = [];

  constructor(seed = 3, opening = false) {
    const r = new Rng(seed);
    this.host = new Host(() => ({ map, nav }), () => r.next());
    this.host.opening = opening;
  }

  join(name: string, link: Link = { lag: 0.05, jitter: 0 }, token = name): FakeClient {
    const c = new FakeClient(this, name, link, token);
    this.clients.push(c);
    return c;
  }

  /** Zegary serwera i klientów są celowo rozjechane: klatka klienta trwa 1/60 s, serwer budzi się co 5 ms. */
  run(seconds: number, each: () => void = () => {}): void {
    const h = 0.005;
    const end = this.time + seconds;
    let next = this.time;
    while (this.time < end - 1e-9) {
      this.time += h;
      for (const c of this.clients) c.pump(this.time);
      this.host.advance(h);
      if (this.time >= next) {
        next += 1 / 60;
        for (const c of this.clients) c.frame(1 / 60);
        each();
      }
    }
  }

  get server(): ServerMatch {
    return [...this.host.rooms.values()][0].current!;
  }
}

export { TICK };
