/**
 * Liczy listę widoczności map (src/map/views): które kawałki da się zobaczyć z każdego miejsca. Gra nie wysyła na kartę reszty.
 * Użycie: node tools/bake-visible.mjs [mapa | all]. Potrzebne po każdej zmianie brył mapy; trwa kilka minut na mapę.
 * Uruchamia własny serwer bez odświeżania, więc w tym czasie można dalej zmieniać kod.
 * CHECK=1 niczego nie liczy, tylko sprawdza zapisaną listę losowymi spojrzeniami (ok. pół minuty na mapę).
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { launch } from './cdp.mjs';

const [want = 'all'] = process.argv.slice(2);
const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), logLevel: 'error', server: { port: 5199, hmr: false, watch: null } });
await server.listen();
const url = server.resolvedUrls.local[0].replace(/\/$/, '');
const LOOKS = 3000;
for (const map of want === 'all' ? ['piaskowiec', 'medyna', 'arena'] : [want]) {
  const b = await launch({ width: 480, height: 270, uncapped: true, timeout: 1200000 });
  try {
    await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('strefa13.settings',JSON.stringify({quality:'low',fullscreen:false}))` });
    await b.send('Page.navigate', { url: `${url}/?mapa=${map}` });
    if (!(await b.until(`!!window.game?.menu&&!!document.querySelector('.menu.on')&&!document.querySelector('.loading:not(.out)')`, 90000))) throw new Error('Gra się nie wczytała');
    // Gra w tle stoi, żeby nie zabierała karty.
    const n = await b.js(`import('/tools/visible-page.js').then((m)=>{game.frame=()=>{};window.V=new m.Baker(game);return V.points.length})`);
    if (process.env.CHECK) {
      await b.js('V.recall()');
      console.log(map, await b.js('V.stats()'), await b.js(`V.check(${LOOKS},7,false)`));
      continue;
    }
    const t = Date.now(), PART = 2000;
    for (let i = 0; i < n; i += PART) {
      await b.js(`V.look(${i},${i + PART})`);
      if ((i / PART) % 5 === 0) console.log(`${map}: ${i}/${n} punktów, ${((Date.now() - t) / 1000).toFixed(0)} s`);
    }
    await b.js('V.join()');
    console.log(map, await b.js('V.stats()'));
    for (let k = 0; k < 4; k++) console.log('poprawki', await b.js(`V.check(${LOOKS},${100 + k},true)`));
    console.log('kontrola', await b.js(`V.check(${LOOKS},7,false)`));
    const text = await b.js('V.pack()');
    writeFileSync(new URL(`../src/map/views/${map}.ts`, import.meta.url), `/** Plik generowany: node tools/bake-visible.mjs. Nie poprawiać ręcznie — układ opisuje \`ViewSets\`. */
import type { PackedViews } from '../ViewSets';

export const VIEWS: PackedViews = ${text};
`);
    console.log(`${map}: zapisano ${(text.length / 1024).toFixed(0)} kB po ${((Date.now() - t) / 1000).toFixed(0)} s`);
  } finally {
    await b.close();
  }
}
await server.close();
process.exit(0);
