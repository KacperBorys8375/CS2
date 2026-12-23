/**
 * Test całej gry w prawdziwej przeglądarce (bez okna): menu → mecz → sklep → strzelanie → ESC → powrót, plus pomiar FPS.
 * Użycie: node tools/e2e.mjs [adres] [low|medium|high] [szerokość] [wysokość] [sekundy pomiaru]
 * Nie wymaga dodatkowych paczek: steruje Chrome/Edge przez DevTools Protocol, na tymczasowym profilu.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const [url = 'http://localhost:5173', quality = 'high', W = '1920', H = '1080', secs = '10'] = process.argv.slice(2);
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
  '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0', `--window-size=${W},${H}`,
  // E2E_UNCAPPED=1 zdejmuje limit odświeżania: wynik to prawdziwy koszt klatki, a nie zegar przeglądarki bez okna.
  ...(process.env.E2E_UNCAPPED ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
  '--no-first-run', '--no-default-browser-check', '--mute-audio', '--enable-gpu', 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const watchdog = setTimeout(() => { console.error('Przekroczony czas testu'); chrome.kill(); process.exit(2); }, 110000);

let failed = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'OK  ' : 'BŁĄD'} ${name}${extra ? ` — ${extra}` : ''}`);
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
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const wait = new Map();
  const errors = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { wait.get(m.id)?.(m); wait.delete(m.id); }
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
  const key = async (code, k, down) => send('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp', code, key: k });
  const tap = async (code, k, ms = 60) => { await key(code, k, true); await sleep(ms); await key(code, k, false); };
  const mouse = (type, x, y, button = 'none', buttons = 0) => send('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount: button === 'none' ? 0 : 1 });
  const clickText = async (text) => {
    const p = await js(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(text)}&&b.offsetParent);if(!b)return null;const r=b.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
    if (!p) throw new Error(`Brak przycisku „${text}”`);
    await mouse('mousePressed', p[0], p[1], 'left', 1);
    await mouse('mouseReleased', p[0], p[1], 'left', 0);
  };
  const shot = async (name) => {
    if (!process.env.E2E_SHOTS) return;
    const m = await send('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
    writeFileSync(join(process.env.E2E_SHOTS, `${name}.jpg`), Buffer.from(m.result.data, 'base64'));
  };

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.bringToFront');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await send('Emulation.setDeviceMetricsOverride', { width: +W, height: +H, deviceScaleFactor: 1, mobile: false });
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `if(!localStorage.getItem('strefa13.settings'))localStorage.setItem('strefa13.settings',JSON.stringify({quality:'${quality}',fullscreen:false,team:'CT'}));(()=>{const o=Element.prototype.requestPointerLock;window.__lock=[];Element.prototype.requestPointerLock=function(a){const p=o.call(this,a);const t=performance.now();p?.then?.(()=>__lock.push('ok '+Math.round(performance.now()-t)),e=>__lock.push(e.name+': '+e.message));return p}})();` });
  const t0 = Date.now();
  await send('Page.navigate', { url });
  check('menu wczytane', await until(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Graj')`, 30000), `${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await shot('menu');
  const dev = await js(`typeof window.game?.play==='function'`); // bez trybu dev window.game to sam <canvas id="game">
  const gpu = await js(`(()=>{const g=document.createElement('canvas').getContext('webgl2');const e=g.getExtension('WEBGL_debug_renderer_info');return g.getParameter(e?e.UNMASKED_RENDERER_WEBGL:g.RENDERER)})()`);
  console.log(`     GPU: ${gpu}`);

  await clickText('Graj');
  check('mysz przejęta po „Graj”', await until(`document.pointerLockElement!==null`, 6000), await js(`__lock.join(', ')`));
  await sleep(700);
  await tap('KeyB', 'b');
  await sleep(300);
  check('sklep otwarty, mysz nadal przejęta', await js(`!!document.querySelector('.buy.on')&&document.pointerLockElement!==null`));
  await shot('sklep');
  await tap('KeyB', 'b');

  if (dev) {
    await js(`game.match.phaseEnd=game.match.now+0.2`);
    await sleep(500);
    const p0 = await js(`game.match.human.body.pos.toArray()`);
    const y0 = await js('game.yaw');
    await key('KeyW', 'w', true);
    for (let i = 0; i < 20; i++) { await mouse('mouseMoved', 600 + i * 8, 400); await sleep(30); }
    await key('KeyW', 'w', false);
    const p1 = await js(`game.match.human.body.pos.toArray()`);
    check('chodzenie', Math.hypot(p1[0] - p0[0], p1[2] - p0[2]) > 0.8, `${Math.hypot(p1[0] - p0[0], p1[2] - p0[2]).toFixed(1)} m`);
    check('rozglądanie myszą', Math.abs((await js('game.yaw')) - y0) > 0.02);
    // Podsłuch na wyjściu miksera: okno 0,7 s czytane raz po strzale, więc nie gubi piku, gdy strona ma zajęty wątek.
    await js(`(()=>{const a=game.audio,n=window.__an=a.ctx.createAnalyser();n.fftSize=32768;a.master.connect(n);window.__peak=()=>{const b=new Float32Array(32768);n.getFloatTimeDomainData(b);let m=0;for(const v of b)m=Math.max(m,Math.abs(v));return m}})()`);
    const a0 = await js(`game.match.human.arms.shots`);
    const peaks = [];
    for (let i = 0; i < 5; i++) {
      await mouse('mousePressed', 700, 400, 'left', 1);
      await sleep(60);
      await mouse('mouseReleased', 700, 400, 'left', 0);
      await sleep(400);
      peaks.push(await js('__peak()'));
    }
    const shots = (await js(`game.match.human.arms.shots`)) - a0;
    check('jeden strzał na kliknięcie', shots === 5, `${shots} z 5`);
    check('każdy strzał słychać na wyjściu', peaks.every((p) => p > 0.15), `szczyty ${peaks.map((p) => p.toFixed(2)).join(', ')}`);
  }

  // Długie klatki zapisujemy razem z tym, co się wtedy działo — łatwiej znaleźć przyczynę przycięcia.
  if (dev) await js(`(()=>{const g=game,f=g.frame.bind(g),b=g.match.bus,e=b.emit.bind(b);let ev=[];window.__long=[];b.emit=(t,x)=>{ev.push(t);e(t,x)};const r=g.gr.renderer;let last=performance.now();g.frame=(dt)=>{const p0=r.info.programs.length,x0=r.info.memory.textures,t=performance.now();f(dt);const n=performance.now();if(n-t>40||t-last>60)__long.push({js:Math.round(n-t),przerwa:Math.round(t-last),programy:p0+'→'+r.info.programs.length,tekstury:x0+'→'+r.info.memory.textures,zdarzenia:[...new Set(ev)].join(',')});last=n;ev=[]}})()`);
  // Pomiar płynności w trakcie prawdziwej walki botów.
  const perf = await js(`new Promise((res)=>{const d=[];let l=performance.now();const end=l+${+secs * 1000};const f=(t)=>{const n=performance.now();d.push(n-l);l=n;n<end?requestAnimationFrame(f):res(d)};requestAnimationFrame(f)})`);
  const s = [...perf.slice(5)].sort((a, b) => a - b);
  const avg = s.reduce((a, b) => a + b, 0) / s.length;
  const info = dev ? await js(`JSON.stringify({skala:+game.gr.resolutionScale.toFixed(2),sym:+(game.perf?.sim??0).toFixed?.(2),wywolania:game.gr.renderer.info.render.calls})`) : '';
  console.log(`     ${W}×${H} ${quality}: ${(1000 / avg).toFixed(1)} FPS, mediana ${s[s.length >> 1].toFixed(1)} ms, 99. centyl ${s[Math.floor(s.length * 0.99)].toFixed(1)} ms, najgorsza ${s[s.length - 1].toFixed(1)} ms ${info}`);
  if (dev) for (const l of await js('__long')) console.log('     długa klatka:', JSON.stringify(l));
  await shot('gra');

  // ESC: przeglądarka oddaje mysz, gra ma się zatrzymać i dać wznowić.
  await js('document.exitPointerLock()');
  await sleep(400);
  check('ESC pauzuje grę', await js(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Wznów'&&b.offsetParent)`));
  if (dev) {
    const n0 = await js('game.match.now');
    await sleep(400);
    check('symulacja stoi w pauzie', (await js('game.match.now')) === n0);
  }
  await shot('pauza');
  await clickText('Wznów');
  check('powrót z pauzy przejmuje mysz', await until(`document.pointerLockElement!==null`, 6000));
  if (dev) check('gra znów działa', await until(`game.state==='playing'`, 3000));
  await sleep(500);
  await js('document.exitPointerLock()');
  await sleep(400);
  await clickText('Zakończ mecz i wróć do menu');
  check('powrót do menu', await until(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Graj'&&b.offsetParent)`, 5000));
  check('brak błędów w konsoli', errors.length === 0, errors.slice(0, 3).join(' | '));
  ws.close();
} catch (e) {
  failed++;
  console.error('BŁĄD', e.message);
} finally {
  clearTimeout(watchdog);
  const gone = new Promise((r) => chrome.once('exit', r));
  chrome.kill();
  await Promise.race([gone, sleep(3000)]);
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* profil zniknie z katalogu tymczasowego */ }
}
console.log(failed ? `Nieudane: ${failed}` : 'Wszystko działa.');
process.exit(failed ? 1 : 0);
