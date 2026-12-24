/**
 * Test serwera produkcyjnego: strona, /health i WebSocket. Na tym komputerze dodatkowo zachowanie za proxy z HTTPS i limity.
 * Użycie: node tools/check-server.mjs [adres]   Bez adresu uruchamia własny serwer z `dist-server` (najpierw `npm run build`).
 */
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { connect as dial } from 'node:net';
import { request as requestTls } from 'node:https';
import { WebSocket } from 'ws';
import { setTimeout as sleep } from 'node:timers/promises';

let failed = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'OK  ' : 'BŁĄD'} ${name}${extra ? ` — ${extra}` : ''}`);
};

const PORT = 8931;
const own = process.argv[2] ? null : spawn(process.execPath, ['dist-server/index.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
const base = new URL(process.argv[2] ?? `http://127.0.0.1:${PORT}`);
/** Serwer w internecie: podrobione nagłówki zatrzymałoby jego proxy, więc sprawdzamy tylko to, co widzi gracz. */
const remote = base.protocol === 'https:' || !/^(localhost|127\.|\[::1\])/.test(base.hostname);

/** `fetch` nie pozwala ustawić nagłówka Host, a o niego tu chodzi. */
const get = (path, headers = {}) => new Promise((res, rej) => {
  (base.protocol === 'https:' ? requestTls : request)(new URL(path, base), { headers }, (r) => {
    const parts = [];
    r.on('data', (d) => parts.push(d));
    r.on('end', () => res({ status: r.statusCode, headers: r.headers, body: Buffer.concat(parts) }));
  }).on('error', rej).end();
});
const open = [];
/** Gniazdo z nagłówkami takimi, jakie dochodzą od przeglądarki albo proxy. Zwraca numer błędu HTTP, gdy serwer odmówi. */
const connect = (headers) => new Promise((res) => {
  const ws = new WebSocket(new URL('/mp', base.href.replace('http', 'ws')), { headers });
  const seen = [];
  ws.on('message', (d, binary) => !binary && seen.push(JSON.parse(d.toString())));
  ws.on('open', () => {
    open.push(ws);
    res({
      say: (m) => ws.send(JSON.stringify(m)),
      hear: async (test, ms = 3000) => {
        for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) {
          const m = seen.find(test);
          if (m) return m;
        }
        return null;
      },
    });
  });
  ws.on('unexpected-response', (_, r) => {
    res(r.statusCode);
    ws.terminate();
  });
  ws.on('error', () => res(0));
});

try {
  let up = false;
  for (let i = 0; i < 100 && !up; i++) {
    up = await get('/health').then((r) => r.status === 200, () => false);
    if (!up) await sleep(200);
  }
  check('serwer odpowiada', up);
  if (!up) throw new Error('serwer nie wystartował');

  const page = await get('/');
  const script = /src="\.\/(assets\/[^"]+\.js)"/.exec(page.body.toString())?.[1];
  check('strona gry', page.status === 200 && !!script, script);
  const js = await get(`/${script}`, { 'accept-encoding': 'gzip' });
  check('skrypt skompresowany i do zapamiętania', js.headers['content-encoding'] === 'gzip' && /immutable/.test(js.headers['cache-control'] ?? ''), `${Math.round(js.body.length / 1024)} KB`);
  check('nieznana ścieżka to 404', (await get('/../package.json')).status === 404 && (await get('/dist-server/index.js')).status === 404);

  // Tak wygląda połączenie przez Coolify albo tunel: w pasku adresu jest domena z HTTPS, a do serwera dochodzi zwykłe HTTP.
  const viaProxy = { origin: 'https://gra.example.com', host: '10.0.0.5:8080', 'x-forwarded-host': 'gra.example.com', 'x-forwarded-for': '203.0.113.7' };
  const viaTunnel = remote ? { origin: base.origin } : { origin: 'https://nazwa.example.net', host: 'nazwa.example.net', 'x-forwarded-for': '203.0.113.8' };
  for (const [name, headers] of remote ? [['gracz', viaTunnel]] : [['proxy', viaProxy], ['tunel', viaTunnel]]) {
    const a = await connect(headers);
    check(`${name}: gniazdo otwarte`, typeof a === 'object', typeof a === 'object' ? '' : `HTTP ${a}`);
    if (typeof a !== 'object') continue;
    a.say({ t: 'hello', v: -1, name: 'Test', token: 'x' });
    const wrong = await a.hear((m) => m.t === 'error');
    check(`${name}: serwer rozmawia i pilnuje wersji`, /wersję/.test(wrong?.text ?? ''), wrong?.text);
  }
  check('obca strona nie może się podłączyć', (await connect({ ...viaTunnel, origin: 'https://zla.example.org' })) === 403);
  check('brak nagłówka Origin odrzucony', (await connect({ host: viaTunnel.host ?? base.host })) === 403);

  if (!remote) {
    // Kto zerwie połączenie w chwili odmowy, nie może wywrócić serwera.
    for (let i = 0; i < 40; i++) {
      await new Promise((done) => {
        const s = dial({ port: Number(base.port), host: '127.0.0.1', allowHalfOpen: true }, () => {
          s.write(`GET /mp HTTP/1.1\r\nHost: ${base.host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGVzdHRlc3R0ZXN0dGVzdA==\r\nSec-WebSocket-Version: 13\r\n\r\n`);
        });
        // Odmowa już przyszła, a gniazdo po stronie serwera jeszcze żyje.
        s.on('data', () => s.resetAndDestroy());
        s.on('error', () => {});
        s.on('close', done);
      });
    }
    check('zerwane próby nie wywracają serwera', (await get('/health')).status === 200);
    const crowd = [];
    for (let i = 0; i < 26; i++) crowd.push(await connect({ ...viaTunnel, 'x-forwarded-for': '203.0.113.99' }));
    check('limit połączeń z jednego adresu', crowd.filter((c) => typeof c === 'object').length === 24 && crowd[25] === 429);
    check('inny adres nadal wchodzi', typeof (await connect({ ...viaTunnel, 'x-forwarded-for': '203.0.113.100' })) === 'object');
  }
  const h = JSON.parse((await get('/health')).body.toString());
  check('/health liczy graczy', h.ok === true && h.players >= open.length, JSON.stringify(h));

  for (const ws of open) ws.terminate();
  if (own) {
    const bye = new Promise((r) => own.once('exit', (code) => r(code)));
    own.kill('SIGTERM');
    const code = await Promise.race([bye, sleep(4000).then(() => 'za długo')]);
    // Windows nie zna SIGTERM i po prostu zamyka proces.
    check('serwer kończy pracę na żądanie', process.platform === 'win32' ? code !== 'za długo' : code === 0, String(code));
  }
} catch (e) {
  check(e.message, false);
} finally {
  own?.kill();
}
console.log(failed ? `Nieudane: ${failed}` : 'Wszystko działa.');
process.exit(failed ? 1 : 0);
