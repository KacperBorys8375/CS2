/**
 * Dwóch graczy w dwóch kartach: pokój → link → mecz → ruch, strzał i czat widoczne u drugiego → odświeżenie strony → wyjście.
 * Użycie: node tools/e2e-net.mjs [adres] [low|medium|high] — adres serwera deweloperskiego (`npm run dev`) albo produkcyjnego.
 */
import { join } from 'node:path';
import { launch, sleep } from './cdp.mjs';

const [url = 'http://localhost:5173', quality = 'low'] = process.argv.slice(2);
let failed = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'OK  ' : 'BŁĄD'} ${name}${extra ? ` — ${extra}` : ''}`);
};

/** Malowanie, stan, ułożenie wzoru i licznik pistoletu: drugi gracz ma zobaczyć dokładnie to samo. */
const LOADOUT = { knife: 'karambit', knifeSkin: 0, gloves: 2, guns: { usp: 5, glock: 5 }, tune: { usp: 1243, glock: 1243 } };

/** Karta z imieniem i pomocnikami klikania; żeton w sessionStorage jest osobny dla każdej. */
async function player(page, name) {
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `const _g=Storage.prototype.getItem;Storage.prototype.getItem=function(k){return k==='strefa13.settings'?JSON.stringify({name:'${name}',loadout:${JSON.stringify(LOADOUT)},quality:'${quality}',fullscreen:false,xhStyle:'static'}):_g.call(this,k)}` });
  const mouse = (type, x, y, button = 'none', buttons = 0) => page.send('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount: button === 'none' ? 0 : 1 });
  const find = (t) => `[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(t)}&&b.offsetParent&&!b.disabled)`;
  const p = {
    ...page, name, mouse,
    key: (code, k, down) => page.send('Input.dispatchKeyEvent', { type: down ? 'keyDown' : 'keyUp', code, key: k, ...(down && k.length === 1 ? { text: k } : {}) }),
    sees: (t, ms = 8000) => page.until(`!!${find(t)}`, ms),
    async click(t) {
      if (!(await p.sees(t))) throw new Error(`${name}: brak przycisku „${t}”`);
      const at = await page.js(`(()=>{const r=${find(t)}.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
      await mouse('mousePressed', at[0], at[1], 'left', 1);
      await mouse('mouseReleased', at[0], at[1], 'left', 0);
    },
    async open(u) {
      await page.send('Page.navigate', { url: u });
      if (!(await page.until(`document.querySelector('.menu.on')!==null&&!document.querySelector('.loading:not(.out)')`, 60000))) throw new Error(`${name}: gra się nie wczytała`);
    },
  };
  return p;
}

const browser = await launch({ width: 1280, height: 720, timeout: 150000 });
let shots = process.env.E2E_SHOTS;
const shot = async (p, n) => shots && p.shot(join(shots, `${n}.jpg`), 80);
try {
  const a = await player(browser, 'Ala');
  const b = await player(await browser.newPage(), 'Bartek');
  await a.open(url);
  await a.click('MULTIPLAYER');
  check('serwer odpowiada', await a.sees('Załóż pokój'));
  await shot(a, 'net-lista');
  await a.click('Załóż pokój');
  check('pokój założony', await a.until(`/^[A-Z0-9]{4}$/.test(document.querySelector('.mp-code b')?.textContent??'')`));
  const code = await a.js(`document.querySelector('.mp-code b').textContent`);
  await b.open(`${url}?pokoj=${code}`);
  check('link prowadzi prosto do pokoju', await b.until(`document.querySelector('.mp-code b')?.textContent===${JSON.stringify(code)}`), code);
  check('obaj widzą obu', await a.until(`document.querySelectorAll('.mp-player .nick').length===2`));
  const dev = await a.js(`typeof window.game?.play==='function'`);
  // Mysz może przejąć tylko karta na wierzchu, więc Bartek gra bez niej (tryb testowy, tylko dev).
  if (dev) await b.js('game.noLock=true');
  await a.send('Page.bringToFront');
  await shot(a, 'net-lobby');
  await a.click('Zacznij mecz');
  check('gospodarz od razu gra', await a.until(`document.pointerLockElement!==null&&!document.querySelector('.menu.on')`, 8000));
  check('drugi gracz też jest w meczu', dev ? await b.until(`game.state==='playing'&&game.match.ready`) : await b.sees('Graj'));

  if (dev) {
    const pos = (id) => `(()=>{const c=game.match.combatants[${id}];return c.body.pos.toArray()})()`;
    const ida = await a.js('game.match.human.id');
    const idb = await b.js('game.match.human.id');
    check('gracze są w różnych drużynach', (await a.js('game.match.human.team')) !== (await b.js('game.match.human.team')));
    // Gospodarz kończy rozgrzewkę, potem idzie prezentacja drużyny.
    await a.until(`game.match.phase==='warmup'`, 3000);
    await a.key('Enter', 'Enter', true);
    await a.key('Enter', 'Enter', false);
    check('gospodarz kończy rozgrzewkę, obaj widzą prezentację', (await a.until(`!!document.querySelector('.ceremony.on')`, 6000)) && (await a.until(`!document.querySelector('.ceremony.on')&&game.match.phase==='freeze'`, 9000)));
    // Sklep otwiera się z pierwszym stanem z serwera, ok. 0,1 s po dołączeniu.
    await a.until('game.match.canBuy(game.match.human)', 3000);
    check('zakup w sieci', await a.js(`game.match.buy(game.match.human,'kevlar')`));
    await sleep(500);
    check('serwer potwierdził zakup', (await a.js('game.match.human.armor')) === 100 && (await a.js('game.match.human.money')) === 150);
    const pistol = await b.js(`(()=>{const c=game.match.combatants[${ida}];return [c.arms.secondary?.skin,c.arms.secondary?.tune,c.loadout.knife,c.loadout.gloves].join()})()`);
    check('drugi gracz widzi skin, stan i licznik', pistol === '5,1243,karambit,2', pistol);
    check('faza zakupów się kończy', await a.until(`game.match.phase==='live'`, 15000));
    const p0 = await b.js(pos(ida));
    await a.js(`(()=>{window.__worst=0;window.__bump=0;let near=-9;const m=game.match,lag=()=>game.net.rtt/1000+m.delay,t=m.tick.bind(m);m.tick=(d)=>{t(d);const h=m.human;if(m.combatants.some(c=>c!==h&&c.alive&&c.body.pos.distanceTo(h.body.pos)<1.3+6*lag()))near=m.now;if(m.now-near>.4+lag())__worst=Math.max(__worst,m.correction);else __bump=Math.max(__bump,m.correction)}})()`);
    await a.key('KeyW', 'w', true);
    await sleep(1200);
    await a.key('KeyW', 'w', false);
    // Wolne łącze i wyhamowanie: przy 120 ms drugi gracz widzi postać w miejscu dopiero po ok. 0,65 s.
    await sleep(700);
    const own = await a.js(pos(ida));
    const seen = await b.js(pos(ida));
    check('ruch Ali widać u Bartka', Math.hypot(seen[0] - p0[0], seen[2] - p0[2]) > 1, `${Math.hypot(seen[0] - p0[0], seen[2] - p0[2]).toFixed(1)} m`);
    check('obaj widzą ją w tym samym miejscu', Math.hypot(own[0] - seen[0], own[1] - seen[1], own[2] - seen[2]) < 0.02, `różnica ${(1000 * Math.hypot(own[0] - seen[0], own[1] - seen[1], own[2] - seen[2])).toFixed(1)} mm`);
    // Gdy ktoś stoi tuż obok i popycha gracza, korekta jest większa, bo innych widzimy z opóźnieniem.
    const [worst, bump] = await a.js('[__worst,__bump]');
    check('przewidywanie bez szarpnięć', worst < 0.01 && bump < 0.5, `najgorsza ${(1000 * worst).toFixed(2)} mm, przy popychaniu ${(1000 * bump).toFixed(0)} mm`);
    await b.js(`window.__heard=0;game.match.bus.on('shot',e=>{if(e.who.id===${ida})__heard++})`);
    for (let i = 0; i < 3; i++) {
      await a.mouse('mousePressed', 640, 360, 'left', 1);
      await sleep(70);
      await a.mouse('mouseReleased', 640, 360, 'left', 0);
      await sleep(350);
    }
    await sleep(300);
    check('strzały Ali słychać u Bartka', (await b.js('__heard')) === 3, `${await b.js('__heard')} z 3`);
    await shot(a, 'net-gra');

    await a.key('KeyY', 'y', true);
    await a.key('KeyY', 'y', false);
    await sleep(250);
    await a.send('Input.insertText', { text: 'cześć <b>' });
    await a.send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'Enter', key: 'Enter', text: '\r', windowsVirtualKeyCode: 13 });
    check('czat dochodzi do drugiego gracza', await b.until(`document.querySelector('.chat-game .chat-lines')?.textContent.includes('Ala: cześć <b>')`, 4000));
    check('po czacie sterowanie wraca', await a.until(`game.input.active&&document.pointerLockElement!==null`, 2000));
    await shot(b, 'net-czat');

    await a.js('document.exitPointerLock()');
    await sleep(400);
    const n0 = await a.js('game.match.now');
    await sleep(500);
    check('pauza nie zatrzymuje meczu', (await a.js('game.match.now')) - n0 > 0.3);
    await shot(a, 'net-pauza');
    console.log(`     opóźnienie ${Math.round(await b.js('game.net.rtt'))} ms, odtwarzanie ${Math.round(1000 * (await b.js('game.match.delay')))} ms wstecz`);

    await b.open(url);
    check('po odświeżeniu strony wraca na swoje miejsce', await b.until(`game.match.human?.id===${idb}`, 8000));
  }
  check('brak błędów w konsoli', a.errors.length + b.errors.length === 0, [...a.errors, ...b.errors].slice(0, 3).join(' | '));
  if (!dev) await a.js('document.exitPointerLock()');
  await a.click('Wyjdź z pokoju');
  check('wyjście prowadzi do listy pokoi', await a.sees('Załóż pokój'));
  check('pokój z drugim graczem nadal jest na liście', await a.until(`!!document.querySelector('.mp-row')`, 5000));
} catch (e) {
  failed++;
  console.error('BŁĄD', e.message);
} finally {
  await browser.close();
}
console.log(failed ? `Nieudane: ${failed}` : 'Wszystko działa.');
process.exit(failed ? 1 : 0);
