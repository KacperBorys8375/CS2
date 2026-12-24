/** Podłącza serwer gry do istniejącego serwera HTTP: gniazda pod ścieżką `…/mp` i zegar meczów. */
import type { IncomingMessage, Server } from 'node:http';
import { networkInterfaces } from 'node:os';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { buildMap } from '../src/map/MapData';
import { NavGrid } from '../src/map/NavGrid';
import { Host, type Conn } from '../src/net/Host';

const PING_MS = 10_000;
/** Najdłuższa poprawna wiadomość od klienta to tekst JSON; komendy mają kilkadziesiąt bajtów. */
const MAX_PAYLOAD = 4096;
/** Tyle połączeń naraz z jednego adresu: wystarczy na dom lub biuro, a jedna osoba nie zajmie całego serwera. */
const MAX_PER_IP = 24;

/** Adresy tego komputera w sieci lokalnej, bez kart wirtualnych. */
export function lanAddresses(): string[] {
  const out: string[] = [];
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (/vEthernet|docker|WSL|VirtualBox|VMware|Hyper-V|br-|veth/i.test(name)) continue;
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) out.push(a.address);
  }
  return out;
}

/** Adres należy do tej maszyny albo sieci prywatnej, czyli mógł tak wejść nasz serwer proxy. */
const isPrivate = (ip: string): boolean => /^(::1$|f[cd]|(::ffff:)?(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.))/i.test(ip);

/** Adres gracza. Nagłówkowi od proxy wierzymy tylko wtedy, gdy połączenie przyszło z sieci prywatnej: ostatni wpis dopisał nasz serwer proxy. */
function clientIp(req: IncomingMessage): string {
  const ip = req.socket.remoteAddress ?? '';
  const via = req.headers['x-forwarded-for'];
  return (isPrivate(ip) && typeof via === 'string' && via.split(',').pop()!.trim()) || ip;
}

/** Host, który gracz ma w pasku adresu; za proxy zna go tylko nagłówek. */
function shownHost(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-host'];
  return (typeof forwarded === 'string' && forwarded.split(',')[0].trim()) || (req.headers.host ?? '');
}

/** Strona z innej domeny nie może po cichu połączyć przeglądarki gracza z tym serwerem. */
function sameOrigin(req: IncomingMessage): boolean {
  const { origin } = req.headers;
  if (!origin) return false;
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    return false;
  }
  // Za odwrotnym proxy `Host` bywa wewnętrzny; przeglądarka nie pozwala stronie podrobić X-Forwarded-Host.
  const forwarded = req.headers['x-forwarded-host'];
  return host === req.headers.host || (typeof forwarded === 'string' && host === forwarded.split(',')[0].trim());
}

export interface Attached {
  host: Host;
  close(): void;
}

/** `exclusive` = nikt inny nie obsługuje gniazd na tym serwerze, więc obce próby od razu zamykamy. */
export function attach(server: Server, exclusive = false): Attached {
  const host = new Host((id) => {
    const map = buildMap(id);
    return { map, nav: new NavGrid(map) };
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_PAYLOAD, perMessageDeflate: false });

  /** Na localhost link z paska adresu nic nie da znajomym — podpowiadamy adres w sieci albo mówimy, że go nie ma. Przez tunel lub proxy adres w pasku jest już dobry. */
  const lan = (req: IncomingMessage): string[] | null => {
    const at = server.address();
    if (!/^(localhost|127\.[\d.]+|\[::1\])(:\d+)?$/i.test(shownHost(req)) || !at || typeof at === 'string') return null;
    if (at.address !== '::' && at.address !== '0.0.0.0') return [];
    return lanAddresses().map((ip) => `http://${ip}:${at.port}`);
  };

  const perIp = new Map<string, number>();
  const count = (ip: string, by: number): void => {
    const n = (perIp.get(ip) ?? 0) + by;
    if (n > 0) perIp.set(ip, n);
    else perIp.delete(ip);
  };

  const refuse = (socket: Duplex, status: string): void => {
    // Gniazdo zerwane przed odpowiedzią zgłasza błąd, a błąd bez słuchacza kończy cały proces.
    socket.on('error', () => socket.destroy());
    socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
  };
  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer): void => {
    const path = (req.url ?? '').split('?')[0];
    if (!path.endsWith('/mp')) {
      if (exclusive) socket.destroy();
      return;
    }
    if (!sameOrigin(req)) return refuse(socket, '403 Forbidden');
    const ip = clientIp(req);
    if ((perIp.get(ip) ?? 0) >= MAX_PER_IP) return refuse(socket, '429 Too Many Requests');
    wss.handleUpgrade(req, socket, head, (ws) => {
      req.socket.setNoDelay(true);
      count(ip, 1);
      ws.on('close', () => count(ip, -1));
      open(ws, lan(req));
    });
  };

  const alive = new WeakSet<WebSocket>();
  const open = (ws: WebSocket, links: string[] | null): void => {
    const conn: Conn = {
      links,
      send: (d) => ws.readyState === ws.OPEN && ws.send(d),
      close: () => ws.terminate(),
      get buffered() {
        return ws.bufferedAmount;
      },
    };
    // Musi być przed `connect`: odrzucony klient też może przysłać złą ramkę.
    ws.on('error', () => ws.terminate());
    const client = host.connect(conn);
    if (!client) return;
    alive.add(ws);
    ws.on('pong', () => alive.add(ws));
    ws.on('message', (data, isBinary) => {
      const b = data as Buffer;
      if (isBinary) host.binary(client, b);
      else host.text(client, b.toString('utf8'));
    });
    ws.on('close', () => host.disconnect(client));
  };

  server.on('upgrade', onUpgrade);
  const beat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.has(ws)) {
        ws.terminate();
        continue;
      }
      alive.delete(ws);
      ws.ping();
    }
  }, PING_MS);

  let last = performance.now();
  let timer: NodeJS.Timeout;
  const loop = (): void => {
    const t = performance.now();
    host.advance((t - last) / 1000);
    last = t;
    timer = setTimeout(loop, host.rooms.size ? 3 : 200);
  };
  timer = setTimeout(loop, 0);

  return {
    host,
    close() {
      clearTimeout(timer);
      clearInterval(beat);
      server.off('upgrade', onUpgrade);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}
