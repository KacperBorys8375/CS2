/** Mały sterownik Chrome/Edge przez DevTools Protocol — bez dodatkowych paczek, na tymczasowym profilu. */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Uruchamia przeglądarkę bez okna. `uncapped` zdejmuje limit odświeżania, więc wynik to prawdziwy koszt klatki. */
export async function launch({ width = 1920, height = 1080, uncapped = false, timeout = 110000 } = {}) {
  const exe = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].find((p) => p && existsSync(p));
  if (!exe) throw new Error('Nie znaleziono Chrome ani Edge — ustaw CHROME_PATH.');
  const profile = mkdtempSync(join(tmpdir(), 'piaskowiec-e2e-'));
  const chrome = spawn(exe, [
    '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0', `--window-size=${width},${height}`,
    ...(uncapped ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
    ...(process.env.CDP_ARGS?.split('|') ?? []), '--no-first-run', '--no-default-browser-check', '--mute-audio', '--enable-gpu', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const watchdog = setTimeout(() => { console.error('Przekroczony czas testu'); chrome.kill(); process.exit(2); }, timeout);
  const close = async () => {
    clearTimeout(watchdog);
    const gone = new Promise((r) => chrome.once('exit', r));
    chrome.kill();
    await Promise.race([gone, sleep(3000)]);
    await sleep(300);
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* profil zniknie z katalogu tymczasowego */ }
  };
  try {
    const port = await new Promise((res, rej) => {
      let buf = '';
      chrome.stderr.on('data', (d) => {
        buf += d;
        const m = buf.match(/ws:\/\/127\.0\.0\.1:(\d+)\//);
        if (m) res(m[1]);
      });
      chrome.on('exit', () => rej(new Error('Przeglądarka zakończyła się przed startem')));
    });
    const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page');
    const first = await attach(page, width, height);
    /** Kolejna karta tej samej przeglądarki; emulacja fokusu sprawia, że żadna nie jest „w tle”. */
    const newPage = async () => attach(await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json(), width, height);
    return { ...first, newPage, close: async () => { first.detach(); await close(); } };
  } catch (e) {
    await close();
    throw e;
  }
}

async function attach(page, width, height) {
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const wait = new Map();
  const errors = [];
  const hooks = new Map();
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { wait.get(m.id)?.(m); wait.delete(m.id); }
    hooks.get(m.method)?.(m.params);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  };
  const send = (method, params = {}) => new Promise((r) => { wait.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  const js = async (expression, gesture = false) => {
    const m = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: gesture });
    if (m.result?.exceptionDetails) throw new Error(m.result.exceptionDetails.exception?.description ?? 'błąd JS');
    return m.result?.result?.value;
  };
  const until = async (expr, ms = 15000) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await js(expr)) return true;
    return false;
  };
  const shot = async (file, quality = 85) => {
    const m = await send('Page.captureScreenshot', { format: 'jpeg', quality });
    writeFileSync(file, Buffer.from(m.result.data, 'base64'));
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.bringToFront');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  /** Nasłuch zdarzenia przeglądarki, np. `Tracing.dataCollected`. */
  const on = (method, fn) => hooks.set(method, fn);
  return { send, js, until, shot, on, errors, detach: () => ws.close() };
}
