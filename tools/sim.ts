/** Narzędzie dev: rozgrywa mecze bot-vs-bot bez grafiki i drukuje statystyki balansu. */
import { buildMap } from '../src/map/MapData';
import { NavGrid } from '../src/map/NavGrid';
import { Match } from '../src/state/Match';
import type { Difficulty } from '../src/ai/Difficulty';
const map = buildMap();
const nav = new NavGrid(map);
const diff = (process.argv[2] ?? 'normal') as Difficulty;
const seeds = (process.argv[3] ?? '1,2').split(',').map(Number);
const limit = Number(process.argv[4] ?? 24);
let totT = 0;
let totCT = 0;
for (const seed of seeds) {
  const m = new Match(map, nav, { playerTeam: null, playerName: '', difficulty: diff, seed, freezeTime: 4 });
  const reasons: Record<string, number> = {};
  const weapons: Record<string, number> = {};
  const strat: Record<string, [number, number]> = {};
  let plants = 0, hs = 0, kills = 0, wb = 0, smokeK = 0, nades = 0, flashed = 0;
  let side = { T: 0, CT: 0 };
  let dur = 0;
  m.bus.on('roundEnd', (e) => {
    reasons[`${e.winner}:${e.reason}`] = (reasons[`${e.winner}:${e.reason}`] ?? 0) + 1;
    side[e.winner]++;
    if (e.winner === 'T') totT++;
    else totCT++;
    const s = (strat[m.director.strategy.name] ??= [0, 0]);
    s[e.winner === 'T' ? 0 : 1]++;
    dur += m.now - m.liveStart;
  });
  m.bus.on('bombPlanted', () => plants++);
  m.bus.on('nadeThrow', () => nades++);
  m.bus.on('flashed', () => flashed++);
  m.bus.on('kill', (e) => {
    kills++;
    if (e.headshot) hs++;
    if (e.wallbang) wb++;
    if (e.throughSmoke) smokeK++;
    weapons[e.weapon] = (weapons[e.weapon] ?? 0) + 1;
  });
  const stuck: Record<string, number> = {};
  m.director.stuckLog = (c) => {
    const o = m.director.bots.get(c.id)!.order;
    const k = `${Math.round(c.body.pos.x + 48)},${Math.round(c.body.pos.z + 48)} ${c.team} ${o.kind}`;
    stuck[k] = (stuck[k] ?? 0) + 1;
  };
  m.start();
  const t0 = performance.now();
  let ticks = 0;
  let worst = 0;
  while (m.phase !== 'matchEnd' && m.round <= limit) {
    const s = performance.now();
    m.tick(1 / 64);
    worst = Math.max(worst, performance.now() - s);
    ticks++;
  }
  const ms = performance.now() - t0;
  console.log(`seed ${seed} ${diff}: wynik T ${m.score.T} : ${m.score.CT} CT  rund ${m.history.length}  strony T/CT ${side.T}/${side.CT}`);
  console.log('  powody', JSON.stringify(reasons), 'podłożenia', plants, 'śr. czas rundy', (dur / m.history.length).toFixed(0) + 's');
  console.log(`  kille ${kills} hs ${((hs / kills) * 100).toFixed(0)}% wallbang ${wb} przez dym ${smokeK} granaty ${nades} oślepienia ${flashed}`, JSON.stringify(weapons));
  console.log('  strategie [T,CT]', JSON.stringify(strat), 'zacięcia', m.director.stuckEvents);
  console.log('  zacięcia:', Object.entries(stuck).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${k}×${n}`).join(' | '));
  console.log(`  ${ticks} ticków, ${(ms / ticks).toFixed(3)} ms/tick, najgorszy ${worst.toFixed(1)} ms`);
}
console.log(`SUMA stron: T ${totT} / CT ${totCT}`);
