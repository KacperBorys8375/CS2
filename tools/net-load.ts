/** Koszt ticku serwera: pokoje samych botów z jednym obserwatorem. Użycie: npx tsx tools/net-load.ts [pokoje] [sekundy] */
import { buildMap } from '../src/map/MapData';
import { NavGrid } from '../src/map/NavGrid';
import { Host } from '../src/net/Host';
import { PROTOCOL, TICK } from '../src/net/wire';

const rooms = Number(process.argv[2] ?? 1);
const seconds = Number(process.argv[3] ?? 120);
const map = buildMap();
const nav = new NavGrid(map);
const host = new Host(() => ({ map, nav }));
let bytes = 0;
for (let i = 0; i < rooms; i++) {
  const c = host.connect({ send: (d) => (bytes += d.length), close: () => {}, buffered: 0 })!;
  const say = (m: object): void => host.text(c, JSON.stringify(m));
  say({ t: 'hello', v: PROTOCOL, name: `O${i}`, token: '' });
  say({ t: 'create', difficulty: 'hard', open: true });
  say({ t: 'side', side: 'spec' });
  say({ t: 'start' });
}
const times: number[] = [];
const slow: string[] = [];
for (let i = 0; i < seconds / TICK; i++) {
  const t = performance.now();
  host.advance(TICK);
  const ms = performance.now() - t;
  times.push(ms);
  if (ms > 8 && slow.length < 12) {
    const m = [...host.rooms.values()][0].current;
    slow.push(`${ms.toFixed(1)} ms przy ${(i * TICK).toFixed(1)} s (runda ${m?.round}, ${m?.phase})`);
  }
}
times.sort((a, b) => a - b);
const at = (q: number): string => times[Math.min(times.length - 1, Math.floor(times.length * q))].toFixed(2);
console.log(`${rooms} pokoi, ${seconds} s gry: mediana ${at(0.5)} ms, p99 ${at(0.99)} ms, najgorszy ${at(1)} ms; ${Math.round((bytes * 8) / seconds / rooms / 1000)} kb/s na klienta`);
for (const s of slow) console.log('  ', s);
