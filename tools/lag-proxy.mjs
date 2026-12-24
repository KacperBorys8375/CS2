/**
 * Udaje łącze internetowe: przekazuje połączenia do serwera gry z opóźnieniem i wahaniami, zachowując kolejność jak TCP.
 * Użycie: node tools/lag-proxy.mjs [port] [port serwera] [opóźnienie w jedną stronę ms] [wahania ms]
 */
import { connect, createServer } from 'node:net';

const [port = 8090, target = 8080, delay = 45, jitter = 15] = process.argv.slice(2).map(Number);
const lag = (from, to) => {
  // Kolejka zamiast osobnych zegarów: porcje danych nie mogą się wyprzedzać.
  const queue = [];
  const pump = () => {
    while (queue.length && queue[0].at <= performance.now()) queue.shift().fn();
    if (queue.length) setTimeout(pump, Math.max(1, queue[0].at - performance.now()));
  };
  const later = (fn) => {
    const at = Math.max(queue.at(-1)?.at ?? 0, performance.now() + delay + Math.random() * jitter);
    if (queue.push({ at, fn }) === 1) setTimeout(pump, at - performance.now());
  };
  from.on('data', (d) => later(() => to.writable && to.write(d)));
  from.on('end', () => later(() => to.end()));
  from.on('error', () => to.destroy());
};
createServer((a) => {
  const b = connect(target, 'localhost');
  a.setNoDelay(true);
  b.setNoDelay(true);
  lag(a, b);
  lag(b, a);
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port} → ${target}, ${delay}–${delay + jitter} ms w każdą stronę`));
