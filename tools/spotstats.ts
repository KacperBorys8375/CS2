/** Narzędzie dev: skuteczność pozycji obronnych (fragi / śmierci bota stojącego na spocie). */
import { buildMap } from '../src/map/MapData';
import { NavGrid } from '../src/map/NavGrid';
import { Match } from '../src/state/Match';
const map = buildMap();
const nav = new NavGrid(map);
const stats: Record<string, [number, number]> = {};
let first = { T: 0, CT: 0 };
const by: Record<string, number> = {};
for (const seed of (process.argv[2] ?? '21,22').split(',').map(Number)) {
  const m = new Match(map, nav, { playerTeam: null, playerName: '', difficulty: 'normal', seed, freezeTime: 4 });
  let fk = false;
  m.bus.on('roundStart', () => (fk = false));
  const key = (id: number): string => {
    const b = m.director.bots.get(id)!;
    return b.order.kind === 'hold' ? `${b.c.team} ${b.order.spot.id}${b.arrived ? '' : ' (w drodze)'}` : `${b.c.team} ${b.order.kind}`;
  };
  m.bus.on('kill', (e) => {
    if (m.phase !== 'live') return;
    if (!fk && e.attacker) first[e.attacker.team]++;
    fk = true;
    (stats[key(e.victim.id)] ??= [0, 0])[1]++;
    if (e.attacker) (stats[key(e.attacker.id)] ??= [0, 0])[0]++;
    const st = m.bomb.state === 'planted' ? 'po podłożeniu' : 'przed';
    if (e.attacker) by[`${e.attacker.team} ${st}`] = (by[`${e.attacker.team} ${st}`] ?? 0) + 1;
  });
  m.start();
  while (m.phase !== 'matchEnd' && m.round <= 24) m.tick(1 / 64);
}
console.log(JSON.stringify({ first, by, stats }));
