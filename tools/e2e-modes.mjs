/**
 * Test trybów w prawdziwej przeglądarce (bez okna): każdy tryb uruchomiony z menu, przejęcie bota, wszystkie bronie w rękach, profil.
 * Użycie: node tools/e2e-modes.mjs [adres]   (wymaga `npm run dev`; E2E_SHOTS=katalog zapisuje zrzuty)
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch, sleep } from './cdp.mjs';

const [url = 'http://localhost:5173'] = process.argv.slice(2);
let failed = 0;
const check = (name, ok, extra = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'OK  ' : 'BŁĄD'} ${name}${extra ? ` — ${extra}` : ''}`);
};
const MODES = [
  ['Klasyczny 5 na 5', 'classic', 10], ['Odbijanie', 'retake', 8], ['Przetrwanie', 'survival', 11], ['Atuty', 'perks', 10], ['Skrzydłowi 2 na 2', 'wingman', 4], ['Pojedynek 1 na 1', 'duel', 2],
  ['Deathmatch', 'deathmatch', 10], ['Wyścig zbrojeń', 'armsrace', 8], ['Strzelnica', 'training', 0],
];

const shots = process.env.E2E_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const browser = await launch({ width: 1600, height: 900, timeout: 170000 });
try {
  const { send, js, until, errors } = browser;
  const shot = async (name) => {
    if (shots) await browser.shot(join(shots, `${name}.jpg`), 80);
  };
  const press = async (code, key) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', code, key });
    await sleep(60);
    await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key });
  };
  /** Klika przycisk po początku tekstu albo po nazwie w <strong>. */
  const click = (text) => js(`(()=>{const t=${JSON.stringify(text)};const b=[...document.querySelectorAll('button')].find(b=>b.offsetParent&&((b.querySelector('strong')?.textContent??b.textContent).trim()===t));if(!b)throw new Error('Brak przycisku '+t);b.click()})()`, true);

  await send('Page.addScriptToEvaluateOnNewDocument', { source: `if(!localStorage.getItem('strefa13.settings'))localStorage.setItem('strefa13.settings',JSON.stringify({quality:'medium',fullscreen:false,team:'CT',opening:false}))` });
  await send('Page.navigate', { url });
  check('menu wczytane', await until(`window.game?.state==='menu'&&[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Graj')&&!document.querySelector('.loading:not(.out)')`, 40000));

  // Kliknięcia z konsoli nie przejmują myszy; to sprawdza osobno e2e.mjs.
  await js('game.noLock=true');
  const only = process.env.E2E_MODES?.split(',');
  for (const [name, id, players] of MODES) {
    if (only && !only.includes(id)) continue;
    const t0 = Date.now();
    await click('GRAJ');
    await click(name);
    await click('Graj');
    const on = await until(`game.state==='playing'&&game.match.mode.id==='${id}'`, 20000);
    const n = await js('game.match.combatants.length');
    check(`tryb ${name}`, on && (players ? n === players : n > 1), `${n} zawodników, start po ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    if (!on) break;
    if (!(await js('!!game.world.views'))) check('  lista widoczności pasuje do mapy', false, 'uruchom node tools/bake-visible.mjs');
    if (id === 'retake') {
      check('  bomba już leży, trzy karty na ekranie', await until(`game.match.bomb.state==='planted'&&document.querySelectorAll('.offer.on .offer-card').length===3`, 3000));
      const other = (await js('game.match.human.pick')) === 1 ? 2 : 1;
      await press(`Digit${other + 1}`, String(other + 1));
      check('  cyfra zmienia kartę i broń w rękach', await until(`game.match.human.pick===${other}&&document.querySelectorAll('.offer-card')[${other}].classList.contains('on')`, 1500), await js('game.match.human.arms.active'));
      await sleep(500);
      await shot('karty');
    }
    if (id === 'perks') {
      check('  trzy karty atutów', await until(`document.querySelectorAll('.offer.on .offer-card.perk').length===3`, 3000));
      await sleep(400);
      await shot('atuty-karty');
      await press('Digit2', '2');
      check('  cyfra wybiera atut, karty znikają, znaczek zostaje', await until(`game.match.human.pick===1&&!document.querySelector('.offer.on')&&document.querySelectorAll('.perks.on .ico').length===1`, 1500));
      await js(`game.match.human.perks|=0x1b`);
      await sleep(300);
      await send('Input.dispatchKeyEvent', { type: 'keyDown', code: 'Tab', key: 'Tab' });
      await sleep(500);
      await shot('atuty-tabela');
      await send('Input.dispatchKeyEvent', { type: 'keyUp', code: 'Tab', key: 'Tab' });
    }
    await js(`(()=>{const m=game.match;if(m.phase==='freeze')m.phaseEnd=m.now+0.05})()`);
    check(`  czas płynie i boty się ruszają`, await until(`(()=>{const m=game.match;window.__p??=new Map();let moved=0;for(const c of m.combatants){if(c.human)continue;const o=__p.get(c);if(o&&c.body.pos.distanceTo(o)>0.8)moved++;if(!o)__p.set(c,c.body.pos.clone())}return m.phase==='live'&&(m.stillTargets||moved>=Math.min(2,m.combatants.length-1))})()`, 9000));
    await js('window.__p=undefined');
    await shot(id);

    if (id === 'classic') check('  bez kart atutów', !(await js(`!!document.querySelector('.offer.on')`)));
    if (id === 'survival') {
      const slay = `(()=>{const m=game.match;for(const c of m.team('T'))if(c.alive)m.damage(c,m.human,{amount:9999,group:'chest',armorPen:1,weapon:'ak47',dir:c.body.pos.clone().normalize()})})()`;
      check('  fala na pasku, wrogowie w grze', await until(`document.querySelector('.wave').textContent==='Fala 1'&&game.match.aliveCount('T')>0`, 6000), await js(`document.querySelector('.clock').textContent`));
      // Szef: przeskok do piątej fali.
      await js(`(()=>{const m=game.match;m.round=4;const t=setInterval(()=>{if(m.phase!=='live'||m.round>4){clearInterval(t);return}${slay}},120)})()`);
      check('  odparta fala daje przerwę i sklep', await until(`game.match.round===5&&game.match.phase==='freeze'&&game.match.canBuy(game.match.human)`, 40000));
      await shot('fala-przerwa');
      await js(`(()=>{const m=game.match;m.phaseEnd=m.now+0.05;m.human.hp=m.human.maxHp=5000})()`);
      check('  pasek szefa', await until(`!!document.querySelector('.boss.on')`, 8000));
      await sleep(1500);
      await shot('szef');
      await js(`(()=>{const m=game.match;m.score.CT=5;for(const c of m.team('CT'))m.damage(c,null,{amount:99999,group:'chest',armorPen:1,weapon:'fall',dir:c.body.pos.clone().normalize()})})()`);
      check('  podium drużyny', await until(`game.state==='podium'&&!!document.querySelector('.ceremony.on')`, 6000));
      await sleep(1800);
      await shot('podium');
      await press('Space', ' ');
      check('  po nim powtórka najlepszej akcji', await until(`game.state==='replay'&&game.match.pace>0&&!!document.querySelector('.replay.on')`, 6000), await js(`document.querySelector('.rp-card')?.innerText.replace(/\\s+/g,' ')??''`));
      await sleep(1800);
      await shot('powtorka');
      await press('Space', ' ');
      check('  koniec gry z rekordem', await until(`document.querySelector('.end-head h1')?.textContent==='Fala 5'`, 12000), await js(`document.querySelector('.end-head span')?.textContent??''`));
      await sleep(600);
      await shot('fale-koniec');
      // Prosto z ekranu końca do otwierania; wynik musi być zapisany, zanim taśma stanie.
      const loot = `JSON.parse(localStorage.getItem('strefa13.profile')).loot`;
      const before = await js(loot);
      await js(`document.querySelector('.end-crates').click()`);
      check('  skrzynki za szefa na ekranie końca', await until(`game.state==='menu'&&!!document.querySelector('.crate-deck')?.offsetParent`, 5000), `do otwarcia: ${before.plain + before.better}`);
      await sleep(800);
      await click('Otwórz zwykłą skrzynkę');
      const after = await js(loot);
      check('  otwarta skrzynka od razu zapisana', after.plain === before.plain - 1 && (after.owned.length === before.owned.length + 1 || after.parts > before.parts));
      await sleep(700);
      await shot('skrzynka-tasma');
      await click('Pomiń');
      check('  wynik na ekranie', await until(`!!document.querySelector('.crate-won')`, 2000), await js(`document.querySelector('.crate-won')?.textContent??''`));
      await sleep(900);
      await shot('skrzynka-wynik');
      await click('GRAJ');
    }

    if (id === 'classic') {
      // Śmierć, przejęcie bota klawiszem E i powrót do siebie w następnej rundzie.
      await js(`(()=>{const m=game.match,h=m.human;window.__me=h;m.damage(h,m.team('T')[0],{amount:900,group:'chest',armorPen:1,weapon:'ak47',dir:h.body.pos.clone().normalize()})})()`);
      check('  po śmierci oglądamy kolegę', await until(`game.mode==='spectate'&&game.target?.alive`, 9000));
      await press('KeyE', 'e');
      check('  klawisz E przejmuje bota', await until(`game.match.human!==__me&&game.match.human.alive&&game.mode==='play'`, 2000));
      await shot('przejecie');
    }
    if (id === 'training') {
      // Po zmianie broni gra czeka na puszczenie spustu, stąd klatka przerwy przed strzałem.
      // Każda broń trafia do ręki i strzela; błąd modelu albo dźwięku wyjdzie w konsoli.
      const bad = await js(`(async()=>{const m=game.match,h=m.human,out=[];const frames=async(n)=>{while(n--)await new Promise(requestAnimationFrame)};const {GUNS}=await import('/src/weapons/WeaponDefs.ts');const {freshGun}=await import('/src/state/Combatant.ts');const {switchTo}=await import('/src/weapons/WeaponSystem.ts');for(const id of Object.keys(GUNS)){const s=GUNS[id].slot;h.arms[s]=freshGun(id,h.loadout);h.arms.active='c4';switchTo(m,h,id);await frames(2);h.arms.readyAt=h.arms.nextAttack=m.now;const n=h.arms.shots;game.input.keys.add('Mouse0');const end=performance.now()+1500;while(h.arms.shots===n&&performance.now()<end)await new Promise(r=>setTimeout(r,16));game.input.keys.delete('Mouse0');if(h.arms.shots===n)out.push(id);await frames(4)}return out})()`);
      check('  każda broń palna strzela', bad.length === 0, bad.join(', '));
    }
    await js('game.toMenu()');
    await until(`game.state==='menu'`, 3000);
    await sleep(300);
  }

  if (!only) {
    const kept = await js(`JSON.parse(localStorage.getItem('strefa13.profile')??'{}').deaths??0`);
    check('profil zapisany', kept >= 1, `śmierci: ${kept}`);
  }
  await click('PROFIL');
  await sleep(300);
  await shot('profil');
  check('strona profilu', await js(`!!document.querySelector('.profile .pf-head')`));
  check('brak błędów w konsoli', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  failed++;
  console.error('BŁĄD', e.message);
} finally {
  await browser.close();
}
console.log(failed ? `Nieudane: ${failed}` : 'Wszystko działa.');
process.exit(failed ? 1 : 0);
