/**
 * Test całej gry w prawdziwej przeglądarce (bez okna): menu → mecz → sklep → strzelanie → ESC → powrót, plus pomiar FPS.
 * Użycie: node tools/e2e.mjs [adres] [low|medium|high] [szerokość] [wysokość] [sekundy pomiaru]
 * Nie wymaga dodatkowych paczek: steruje Chrome/Edge przez DevTools Protocol, na tymczasowym profilu.
 */
import { join } from 'node:path';
import { launch, sleep } from './cdp.mjs';

const [url = 'http://localhost:5173', quality = 'high', W = '1920', H = '1080', secs = '10'] = process.argv.slice(2);
let failed = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'OK  ' : 'BŁĄD'} ${name}${extra ? ` — ${extra}` : ''}`);
};

// E2E_UNCAPPED=1 zdejmuje limit odświeżania: wynik to prawdziwy koszt klatki, a nie zegar przeglądarki bez okna.
const browser = await launch({ width: +W, height: +H, uncapped: !!process.env.E2E_UNCAPPED });
try {
  const { send, js, until, errors } = browser;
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
    if (process.env.E2E_SHOTS) await browser.shot(join(process.env.E2E_SHOTS, `${name}.jpg`), 80);
  };

  await send('Page.addScriptToEvaluateOnNewDocument', { source: `if(!localStorage.getItem('strefa13.settings'))localStorage.setItem('strefa13.settings',JSON.stringify({quality:'${quality}',fullscreen:false,team:'CT',map:'${process.env.E2E_MAP ?? 'piaskowiec'}'}));(()=>{const o=Element.prototype.requestPointerLock;window.__lock=[];Element.prototype.requestPointerLock=function(a){const p=o.call(this,a);const t=performance.now();p?.then?.(()=>__lock.push('ok '+Math.round(performance.now()-t)),e=>__lock.push(e.name+': '+e.message));return p}})();` });
  const t0 = Date.now();
  await send('Page.navigate', { url });
  check('menu wczytane', await until(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Graj')&&!document.querySelector('.loading:not(.out)')`, 30000), `${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await shot('menu');
  const dev = await js(`typeof window.game?.play==='function'`); // bez trybu dev window.game to sam <canvas id="game">
  const gpu = await js(`(()=>{const g=document.createElement('canvas').getContext('webgl2');const e=g.getExtension('WEBGL_debug_renderer_info');return g.getParameter(e?e.UNMASKED_RENDERER_WEBGL:g.RENDERER)})()`);
  console.log(`     GPU: ${gpu}`);

  if (dev) check('lista widoczności pasuje do mapy', await js('!!game.world.views'), 'gdy nie: node tools/bake-visible.mjs');
  await clickText('Graj');
  check('mysz przejęta po „Graj”', await until(`document.pointerLockElement!==null`, 6000), await js(`__lock.join(', ')`));
  // Gdy menu pokazuje inną mapę niż wybrana, po „Graj” gra jeszcze ją wczytuje.
  if (dev) await until(`game.state==='playing'`, 8000);
  await sleep(700);
  if (dev) {
    // Rozgrzewka z darmową bronią, Enter ją kończy, a prezentację drużyny pomija Spacja.
    check('mecz zaczyna się rozgrzewką', await js(`game.match.phase==='warmup'&&game.match.canBuy(game.match.human)`));
    await shot('rozgrzewka');
    await tap('Enter', 'Enter');
    check('po rozgrzewce drużyna staje w rzędzie', await until(`document.querySelectorAll('.ceremony.on .cer-card').length===5&&!document.querySelector('.hud.on')`, 5000));
    await sleep(2500);
    await shot('prezentacja');
    await tap('Space', ' ');
    check('po prezentacji są zakupy pierwszej rundy', await until(`game.match.round===1&&game.match.phase==='freeze'&&!document.querySelector('.ceremony.on')&&!!document.querySelector('.hud.on')`, 1500), await js('game.match.timeLeft.toFixed(1)+" s"'));
  }
  await tap('KeyB', 'b');
  await sleep(300);
  check('sklep otwarty, mysz nadal przejęta', await js(`!!document.querySelector('.buy.on')&&document.pointerLockElement!==null`));
  await shot('sklep');
  if (dev) {
    // Kolumna i przedmiot z klawiatury, a potem najdłuższa klatka przy otwieraniu: postać obok listy nie może zaciąć obrazu.
    await js(`game.match.human.money=9000`);
    await tap('Digit4', '4');
    await tap('Digit2', '2');
    check('klawisze 4 i 2 kupują drugi karabin', await until(`game.match.human.arms.primary?.id===game.store.data.arsenal[game.match.human.team].rifles[1]`, 1500), await js('game.match.human.arms.primary?.id'));
    await tap('KeyB', 'b');
    await sleep(300);
    await js(`window.__gap=0;(()=>{let p=performance.now();const f=(t)=>{__gap=Math.max(__gap,t-p);p=t;if(!window.__stop)requestAnimationFrame(f)};requestAnimationFrame((t)=>{p=t;requestAnimationFrame(f)})})()`);
    await tap('KeyB', 'b');
    await sleep(700);
    const gap = await js('window.__stop=true,__gap');
    check('otwarcie sklepu bez zacięcia', gap < 90, `najdłuższa klatka ${gap.toFixed(0)} ms`);
    // Broń podniesiona po przeciwniku nie jest w ofercie, a sklep i tak musi się otworzyć.
    await tap('KeyB', 'b');
    await js(`(()=>{const h=game.match.human;h.arms.primary={...h.arms.primary,id:h.team==='CT'?'ak47':'m4a4'}})()`);
    await tap('KeyB', 'b');
    await sleep(300);
    const held = await js(`[document.querySelector('.buy.on .d-head b')?.textContent,!!document.querySelector('.buy.on'),game.match.phase,game.match.timeLeft?.toFixed(1),game.match.human.arms.active,game.match.human.arms.primary?.id].join(' | ')`);
    check('sklep z bronią przeciwnika w ręku', /^(AK-47|M4A4)/.test(held), held);
  }
  await tap('KeyB', 'b');

  if (dev) {
    // Dalej liczymy strzały na kliknięcie, więc w rękach ma być pistolet, a nie kupiony karabin.
    await tap('Digit2', '2');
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
  // Liczą się klatki narysowane: gdy karta ma zaległości, gra pomija wywołanie, a każdą swoją klatkę kończy znacznikiem w kolejce karty.
  const perf = await js(`new Promise((res)=>{const d=[],P=WebGL2RenderingContext.prototype,o=P.fenceSync;let l=performance.now();P.fenceSync=function(...a){const n=performance.now();d.push(n-l);l=n;return o.apply(this,a)};setTimeout(()=>{P.fenceSync=o;res(d.slice(1))},${+secs * 1000})})`);
  const s = [...perf.slice(5)].sort((a, b) => a - b);
  const avg = s.reduce((a, b) => a + b, 0) / s.length;
  const info = dev ? await js(`JSON.stringify({skala:+game.gr.resolutionScale.toFixed(2),sym:+(game.perf?.sim??0).toFixed?.(2),wywolania:game.gr.renderer.info.render.calls})`) : '';
  console.log(`     ${W}×${H} ${quality}: ${(1000 / avg).toFixed(1)} FPS, mediana ${s[s.length >> 1].toFixed(1)} ms, 99. centyl ${s[Math.floor(s.length * 0.99)].toFixed(1)} ms, najgorsza ${s[s.length - 1].toFixed(1)} ms ${info}`);
  if (dev) for (const l of await js('__long')) console.log('     długa klatka:', JSON.stringify(l));
  await shot('gra');

  if (dev) {
    // Dwie wygrane rundy: pasek wyniku ma się pokazać i zniknąć za każdym razem, a karty zabójstw wyzerować.
    for (let i = 0; i < 2; i++) {
      await js(`(()=>{const m=game.match;if(m.phase==='freeze')m.phaseEnd=m.now})()`);
      await until(`game.match.phase==='live'`, 2000);
      await js(`(()=>{const m=game.match,h=m.human,V=h.body.pos.constructor;h.hp=100;for(const c of m.combatants)if(c.team!==h.team&&c.alive)m.damage(c,h,{amount:500,group:'head',armorPen:1,weapon:'ak47',dir:new V(1,0,0)})})()`);
      const seen = await until(`!!document.querySelector('.win-panel.on')&&document.querySelectorAll('.kcard').length>0`, 2000);
      if (i === 0) await sleep(1500), await shot('runda');
      await js(`(()=>{const m=game.match;m.phaseEnd=m.now+0.2})()`);
      check(`runda ${i + 1}: wynik się pokazuje i znika w następnej`, seen && (await until(`game.match.phase==='freeze'&&!document.querySelector('.win-panel.on')&&!document.querySelector('.kcard')`, 3000)));
    }
  }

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
} catch (e) {
  failed++;
  console.error('BŁĄD', e.message);
} finally {
  await browser.close();
}
console.log(failed ? `Nieudane: ${failed}` : 'Wszystko działa.');
process.exit(failed ? 1 : 0);
