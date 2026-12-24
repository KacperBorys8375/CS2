/** Serwer produkcyjny (`npm start`): zbudowana gra z katalogu `dist` i mecze sieciowe na jednym porcie. */
import { readFileSync, readdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { attach, lanAddresses } from './attach';

const ROOT = fileURLToPath(new URL('../dist/', import.meta.url));
const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? '0.0.0.0';
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json',
};

interface Asset {
  body: Buffer;
  gz: Buffer;
  headers: Record<string, string>;
}

/** Cała gra to kilka plików, więc trzymamy je w pamięci — żądanie nigdy nie sięga do dysku. */
function loadAssets(): Map<string, Asset> {
  const out = new Map<string, Asset>();
  for (const f of readdirSync(ROOT, { recursive: true, withFileTypes: true })) {
    if (!f.isFile()) continue;
    const path = join(f.parentPath, f.name);
    const body = readFileSync(path);
    const url = `/${relative(ROOT, path).replace(/\\/g, '/')}`;
    out.set(url, {
      body,
      gz: gzipSync(body),
      headers: {
        'Content-Type': TYPES[extname(f.name)] ?? 'application/octet-stream',
        // Nazwy w assets/ zawierają skrót treści, więc mogą leżeć w pamięci przeglądarki bez końca.
        'Cache-Control': url.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        Vary: 'Accept-Encoding',
      },
    });
  }
  return out;
}

let assets: Map<string, Asset>;
try {
  assets = loadAssets();
  if (!assets.has('/index.html')) throw new Error('brak index.html');
} catch {
  console.error('Nie ma zbudowanej gry. Uruchom najpierw: npm run build');
  process.exit(1);
}

const server = createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD' }).end();
    return;
  }
  const path = (req.url ?? '/').split('?')[0];
  // Dla Dockera i Coolify: czy proces żyje i ile się na nim dzieje.
  if (path === '/health') {
    const body = JSON.stringify({ ok: true, players: game.host.clientCount, rooms: game.host.rooms.size, uptime: Math.round(process.uptime()) });
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(req.method === 'HEAD' ? undefined : body);
    return;
  }
  const a = assets.get(path === '/' ? '/index.html' : path);
  if (!a) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Nie ma takiej strony');
    return;
  }
  const gzip = /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? ''));
  const body = gzip ? a.gz : a.body;
  res.writeHead(200, { ...a.headers, ...(gzip ? { 'Content-Encoding': 'gzip' } : {}), 'Content-Length': body.length });
  res.end(req.method === 'HEAD' ? undefined : body);
});

const game = attach(server, true);
server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} jest zajęty. Ustaw inny w zmiennej PORT.` : e.message);
  process.exit(1);
});
server.listen(PORT, HOST, () => {
  console.log(`PIASKOWIEC działa: http://localhost:${PORT}`);
  if (HOST === '0.0.0.0' || HOST === '::') for (const ip of lanAddresses()) console.log(`W sieci lokalnej:  http://${ip}:${PORT}`);
});

const stop = (): void => {
  game.close();
  server.close(() => process.exit(0));
  server.closeAllConnections();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
