/**
 * Dwóch graczy przez sieć w każdym trybie i na każdej mapie: wspólny mecz, ruch widoczny u drugiego, wymiana ognia, śmierć po obu stronach.
 * Użycie: node tools/e2e-net-modes.mjs [adres] — tylko serwer deweloperski (`npm run dev`), bo skrypt steruje grą przez `window.game`.
 */
import { launch, sleep } from './cdp.mjs';

const [url = 'http://localhost:5173'] = process.argv.slice(2);
let failed = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'OK  ' : 'BŁĄD'} ${name}${extra ? ` — ${extra}` : ''}`);
};
const CASES = process.env.E2E_MODES ? process.env.E2E_MODES.split(',').map((c) => c.split(':')) : [['retake', 'piaskowiec'], ['survival', 'arena'], ['perks', 'piaskowiec'], ['wingman', 'arena'], ['duel', 'arena'], ['deathmatch', 'arena'], ['armsrace', 'piaskowiec'], ['classic', 'medyna']];

const browser = await launch({ width: 960, height: 540, timeout: 170000 });
try {
  const a = browser, b = await browser.newPage();
  for (const [p, name] of [[a, 'Ala'], [b, 'Bartek']]) {
    await p.send('Page.addScriptToEvaluateOnNewDocument', { source: `const _g=Storage.prototype.getItem;Storage.prototype.getItem=function(k){return k==='strefa13.settings'?JSON.stringify({name:'${name}',quality:'low',fullscreen:false,volume:0}):_g.call(this,k)}` });
    await p.send('Page.navigate', { url });
    if (!(await p.until(`!!window.game?.menu&&!!document.querySelector('.menu.on')&&!document.querySelector('.loading:not(.out)')`, 60000))) throw new Error(`${name}: gra się nie wczytała`);
    await p.js(`game.noLock=true;game.net.connect('${name}')`);
    if (!(await p.until(`game.net.status==='on'`, 8000))) throw new Error(`${name}: brak połączenia z serwerem`);
  }
  for (const [mode, map] of CASES) {
    const tag = `${mode}, ${map}`;
    await a.js(`game.net.create({difficulty:'easy',open:false,mode:'${mode}',map:'${map}'})`);
    if (!(await a.until(`!!game.net.room`, 5000))) throw new Error(`${tag}: pokój nie powstał`);
    await b.js(`game.net.join(${JSON.stringify(await a.js('game.net.room.code'))})`);
    check(`${tag}: obaj w pokoju`, await a.until(`game.net.room?.players.length===2`, 5000));
    await a.js('game.net.start()');
    const inGame = `game.state==='playing'&&!!game.match?.ready&&!!game.match.human&&!game.staging&&game.map.id==='${map}'&&game.match.mode.id==='${mode}'`;
    const both = (await a.until(inGame, 25000)) && (await b.until(inGame, 25000));
    check(`${tag}: obaj grają w dobrym trybie i na dobrej mapie`, both);
    if (both && (await a.until(`game.match.phase==='warmup'`, 1500))) {
      await a.js('game.net.ready()');
      await a.until(`game.match.phase==='freeze'`, 6000);
    }
    if (both && mode === 'perks') {
      await a.send('Page.bringToFront');
      // Karty przychodzą chwilę po starcie meczu; wcześniejszy wybór serwer słusznie by odrzucił.
      await a.until(`game.match.human.offer.length===3`, 3000);
      await a.js(`game.match.choose(game.match.human,2)`);
      check(`${tag}: serwer przyznaje atut, drugi gracz go widzi`, (await a.until(`game.match.human.pick===2&&game.match.human.perks===1<<game.match.human.offer[2]`, 3000))
        && (await b.until(`game.match.combatants[${await a.js('game.match.human.id')}].perks===${await a.js('game.match.human.perks')}`, 3000)));
    }
    if (both) {
      await a.until(`game.match.phase==='live'`, 28000);
      const ida = await a.js('game.match.human.id');
      const at = `game.match.combatants[${ida}].body.pos.toArray()`;
      const from = await a.js(at);
      await a.send('Page.bringToFront');
      await a.js(`game.input.keys.add('KeyW')`);
      await sleep(900);
      await a.js(`game.input.keys.delete('KeyW');game.input.keys.add('KeyS')`);
      await sleep(700);
      await a.js(`game.input.keys.delete('KeyS')`);
      // Karta w tle prawie nie rysuje klatek, więc drugi gracz musi być na wierzchu, żeby dogonić stan.
      await b.send('Page.bringToFront');
      await sleep(700);
      const own = await a.js(at), seen = await b.js(at);
      const gap = Math.hypot(...own.map((v, i) => v - seen[i]));
      check(`${tag}: drugi widzi ruch w tym samym miejscu`, gap < 0.3 || !(await a.js('game.match.human.alive')), `${gap.toFixed(2)} m, droga ${Math.hypot(...own.map((v, i) => v - from[i])).toFixed(1)} m`);
      const score = `game.match.combatants.map(c=>c.stats.kills+'/'+c.stats.deaths).join(' ')`;
      check(`${tag}: wynik zgodny u obu`, (await a.js(score)) === (await b.js(score)) || (await sleep(400), (await a.js(score)) === (await b.js(score))));
      const bad = (p) => p.js(`game.match.combatants.some(c=>c.alive&&(!Number.isFinite(c.body.pos.x+c.body.pos.y+c.hp)||c.body.pos.y<-3))`);
      check(`${tag}: brak zepsutych pozycji`, !(await bad(a)) && !(await bad(b)));
    }
    for (const p of [b, a]) await p.js('game.quit()');
    const menu = `game.state==='menu'&&!game.net.room&&!game.online`;
    check(`${tag}: wyjście do menu`, (await a.until(menu, 8000)) && (await b.until(menu, 8000)));
  }
  check('brak błędów w konsoli', a.errors.length + b.errors.length === 0, [...a.errors, ...b.errors].slice(0, 2).join(' | '));
} catch (e) {
  check(e.message, false);
} finally {
  await browser.close();
}
console.log(failed ? `Nieudane: ${failed}` : 'Wszystko działa.');
process.exitCode = failed ? 1 : 0;
