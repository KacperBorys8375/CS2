/**
 * Narzędzie dev: rozgrywa mecze bot-vs-bot bez grafiki i drukuje statystyki balansu.
 * Użycie: tsx tools/sim.ts <poziom> <ziarna> <rund albo sekund> <tryb> <mapa>, np. `normal 1,2,3 24 wingman arena`.
 * `SIM_BRIEF=1` zostawia same podsumowania.
 */
import { Vector3 } from 'three';
import { buildMap, type MapId } from '../src/map/MapData';
import { SOLID_PLAYER, createTrace } from '../src/physics/CollisionWorld';
import { HULL_RADIUS, STAND_HEIGHT } from '../src/physics/PlayerMovement';
import { NavGrid } from '../src/map/NavGrid';
import { Match } from '../src/state/Match';
import { MODES, mapFor, type ModeId } from '../src/state/Modes';
import type { Difficulty } from '../src/ai/Difficulty';

const diff = (process.argv[2] ?? 'normal') as Difficulty;
const seeds = (process.argv[3] ?? '1,2').split(',').map(Number);
const mode = (process.argv[5] ?? 'classic') as ModeId;
const def = MODES[mode];
/** Rundy albo, w trybach z odradzaniem, sekundy. */
const limit = Number(process.argv[4] ?? (def.respawn > 0 ? 240 : def.half * 2));
const map = buildMap(mapFor(mode, process.argv[6] as MapId | undefined));
const nav = new NavGrid(map);
// Punkt odrodzenia w bryle więzi zawodnika na dobre — mapę trzeba poprawić, a statystyki liczymy bez niego.
const hull = new Vector3(HULL_RADIUS, STAND_HEIGHT / 2, HULL_RADIUS);
const body = new Vector3();
map.respawns = map.respawns.filter((s) => {
  body.copy(s.pos).setY(s.pos.y + STAND_HEIGHT / 2 + 0.03);
  if (!map.collision.traceBox(body, body, hull, SOLID_PLAYER, createTrace()).startSolid) return true;
  console.warn(`UWAGA: punkt odrodzenia w bryle: ${(s.pos.x + 48).toFixed(1)}, ${(s.pos.z + 48).toFixed(1)}`);
  return false;
});
const brief = !!process.env.SIM_BRIEF;
const log = (...a: unknown[]): void => {
  if (!brief) console.log(...a);
};

type Count = Record<string, number>;
const inc = (o: Count, k: string, n = 1): void => {
  o[k] = (o[k] ?? 0) + n;
};
const top = (o: Count, n = 12): string => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => `${k} ${v}`).join(', ');

const sum = {
  T: 0, CT: 0, reasons: {} as Count, stuck: 0, plants: 0, kills: 0, hs: 0, rounds: 0, dur: 0, ticks: 0, cpu: 0, ai: 0, slow: 0, worst: 0, still: 0, live: 0,
  radio: {} as Count, guns: {} as Count, weapons: {} as Count, nades: {} as Count, first: 0,
};

for (const seed of seeds) {
  const m = new Match(map, nav, { playerTeam: null, playerName: '', difficulty: diff, seed, freezeTime: 4, mode });
  const reasons: Count = {};
  const weapons: Count = {};
  const strat: Record<string, [number, number]> = {};
  const thrown: Count = {};
  const guns: Count = {};
  const radio: Count = {};
  const stuck: Count = {};
  let plants = 0, hs = 0, kills = 0, wb = 0, smokeK = 0, flashed = 0, burnt = 0, smothered = 0, dur = 0, first = 0, firstOf = 0;
  const side = { T: 0, CT: 0 };
  m.bus.on('roundEnd', (e) => {
    inc(reasons, `${e.winner}:${e.reason}`);
    side[e.winner]++;
    const s = (strat[m.director.strategy.name] ??= [0, 0]);
    s[e.winner === 'T' ? 0 : 1]++;
    dur += m.now - m.liveStart;
  });
  m.bus.on('bombPlanted', () => plants++);
  m.bus.on('nadeThrow', (e) => inc(thrown, e.nade));
  m.bus.on('hurt', (e) => {
    if (e.weapon === 'molotov') burnt += e.damage;
  });
  m.bus.on('fireOut', (e) => {
    if (e.smothered) smothered++;
  });
  m.bus.on('roundLive', () => {
    for (const c of m.combatants) inc(guns, c.arms.primary?.id ?? c.arms.secondary?.id ?? 'knife');
  });
  m.bus.on('radio', (e) => inc(radio, e.line));
  m.bus.on('flashed', () => flashed++);
  m.bus.on('kill', (e) => {
    kills++;
    if (firstOf !== m.round) {
      firstOf = m.round;
      first += m.now - m.liveStart;
    }
    if (e.headshot) hs++;
    if (e.wallbang) wb++;
    if (e.throughSmoke) smokeK++;
    inc(weapons, e.weapon);
  });
  m.director.stuckLog = (c) => {
    const o = m.director.bots.get(c.id)!.order;
    inc(stuck, `${Math.round(c.body.pos.x + 48)},${Math.round(c.body.pos.z + 48)} ${c.team} ${o.kind}`);
  };
  // Czas samych botów: decyzje drużyny, percepcja i komendy.
  let ai = 0;
  const d = m.director;
  const command = d.command.bind(d);
  const update = d.update.bind(d);
  d.command = (c, dt) => {
    const s = performance.now();
    const r = command(c, dt);
    ai += performance.now() - s;
    return r;
  };
  d.update = (dt) => {
    const s = performance.now();
    update(dt);
    ai += performance.now() - s;
  };
  m.start();
  const cpu0 = process.cpuUsage();
  let ticks = 0, worst = 0, slow = 0, still = 0, live = 0;
  const done = (): boolean => m.phase === 'matchEnd' || (def.respawn > 0 ? m.now > limit : m.round > limit);
  while (!done()) {
    const s = performance.now();
    m.tick(1 / 64);
    const t = performance.now() - s;
    worst = Math.max(worst, t);
    if (t > 4) slow++;
    ticks++;
    if (ticks % 32 || m.phase !== 'live') continue;
    for (const c of m.combatants) {
      if (!c.alive) continue;
      live++;
      if (Math.hypot(c.body.vel.x, c.body.vel.z) < 0.3 && !c.planting && !c.defusing) still++;
    }
  }
  const use = process.cpuUsage(cpu0);
  const ms = (use.user + use.system) / 1000;
  const n = Math.max(1, m.history.length);
  log(`seed ${seed} ${diff} ${mode}: wynik T ${m.score.T} : ${m.score.CT} CT  rund ${m.history.length}  strony T/CT ${side.T}/${side.CT}`);
  log(`  powody ${top(reasons)}; podłożenia ${plants}, śr. czas rundy ${(dur / n).toFixed(0)} s`);
  log(`  zabójstwa ${kills}, hs ${((hs / kills) * 100).toFixed(0)}%, przez ścianę ${wb}, przez dym ${smokeK}, oślepienia ${flashed}, obrażenia od ognia ${burnt.toFixed(0)}, zgaszone dymem ${smothered}`);
  log(`  broń: ${top(guns, 20)}`);
  log(`  zabójstwa bronią: ${top(weapons, 20)}`);
  log(`  granaty: ${top(thrown)}; radio: ${top(radio)}`);
  log('  strategie [T,CT]', JSON.stringify(strat));
  log(`  zacięcia ${d.stuckEvents}: ${Object.entries(stuck).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k}×${v}`).join(' | ')}`);
  log(`  ${ticks} ticków, ${(ms / ticks).toFixed(3)} ms/tick (boty ${(ai / ticks).toFixed(3)}), najgorszy ${worst.toFixed(1)} ms, powyżej 4 ms: ${slow}, bez ruchu ${((still / Math.max(1, live)) * 100).toFixed(0)}% czasu`);
  sum.T += side.T;
  sum.CT += side.CT;
  sum.stuck += d.stuckEvents;
  sum.plants += plants;
  sum.kills += kills;
  sum.hs += hs;
  sum.rounds += m.history.length;
  sum.dur += dur;
  sum.first += first;
  sum.ticks += ticks;
  sum.cpu += ms;
  sum.ai += ai;
  sum.slow += slow;
  sum.worst = Math.max(sum.worst, worst);
  sum.still += still;
  sum.live += live;
  for (const [to, from] of [[sum.reasons, reasons], [sum.radio, radio], [sum.guns, guns], [sum.weapons, weapons], [sum.nades, thrown]]) for (const k in from) inc(to, k, from[k]);
}
const r = Math.max(1, sum.rounds);
console.log(`SUMA ${diff} ${mode} [${seeds.join(',')}]: T ${sum.T} / CT ${sum.CT} = ${((sum.T / r) * 100).toFixed(1)}% T; ${top(sum.reasons)}`);
console.log(`  podłożenia ${((sum.plants / r) * 100).toFixed(0)}%, runda ${(sum.dur / r).toFixed(0)} s, pierwszy frag ${(sum.first / Math.max(sum.rounds, seeds.length)).toFixed(0)} s, fragi ${sum.kills}, hs ${((sum.hs / Math.max(1, sum.kills)) * 100).toFixed(0)}%, zacięcia ${sum.stuck}, bez ruchu ${((sum.still / Math.max(1, sum.live)) * 100).toFixed(0)}%`);
console.log(`  ${(sum.cpu / sum.ticks).toFixed(3)} ms/tick CPU, boty ${(sum.ai / sum.ticks).toFixed(4)} ms, najgorszy ${sum.worst.toFixed(1)} ms, >4 ms: ${sum.slow} z ${sum.ticks}`);
console.log(`  granaty ${top(sum.nades)}; radio ${top(sum.radio, 20)}`);
console.log(`  broń ${top(sum.guns, 36)}`);
console.log(`  zabójstwa bronią ${top(sum.weapons, 36)}`);
