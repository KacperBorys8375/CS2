/** Taktyka drużynowa: strategie T, obrona i rotacje CT, retake, post-plant oraz obieg informacji. */
import { Vector3 } from 'three';
import type { Combatant, UserCmd } from '../state/Combatant';
import { createCmd } from '../state/Combatant';
import { HALF, type Match } from '../state/Match';
import type { SiteId, Spot, Team } from '../map/MapData';
import { inRect } from '../map/MapData';
import { SOLID_SIGHT } from '../physics/CollisionWorld';
import { GUNS } from '../weapons/WeaponDefs';
import { U } from '../physics/PlayerMovement';
import { Bot, type Order } from './Bot';
import { botBuy, planTeamBuy, type BuyPlan } from './BotBuy';

interface Strategy {
  name: string;
  site: SiteId;
  /** Trasy przydzielane kolejnym botom (cyklicznie). */
  routes: string[];
  /** Najpóźniejszy moment wejścia na site (s od startu rundy). */
  executeAt: [number, number];
  weight: number;
}

/** Indeks punktu trasy, na którym grupa czeka na sygnał do wejścia. */
const STAGING: Record<string, number> = { long: 3, short: 3, tunnels: 3, midB: 3, lower: 4 };

const STRATEGIES: Strategy[] = [
  { name: 'Rush B', site: 'B', routes: ['tunnels'], executeAt: [0, 0], weight: 1.1 },
  { name: 'Split A', site: 'A', routes: ['long', 'short', 'long', 'short', 'long'], executeAt: [22, 38], weight: 1.4 },
  { name: 'Long A', site: 'A', routes: ['long', 'long', 'long', 'long', 'short'], executeAt: [18, 34], weight: 1.0 },
  { name: 'Short A', site: 'A', routes: ['short', 'short', 'short', 'long', 'short'], executeAt: [12, 28], weight: 1.0 },
  { name: 'Split B', site: 'B', routes: ['tunnels', 'midB', 'tunnels', 'midB', 'tunnels'], executeAt: [24, 40], weight: 1.1 },
  { name: 'Tunele B', site: 'B', routes: ['tunnels', 'tunnels', 'lower', 'tunnels', 'tunnels'], executeAt: [16, 36], weight: 1.0 },
  { name: 'Default', site: 'A', routes: ['short', 'long', 'tunnels', 'short', 'long'], executeAt: [38, 52], weight: 0.9 },
];

const DEFENCE: Spot['area'][][] = [
  ['A', 'B', 'MID', 'B', 'A'],
  ['B', 'A', 'A', 'B', 'MID'],
  ['A', 'B', 'B', 'A', 'A'],
  ['MID', 'A', 'B', 'A', 'B'],
];

const v = new Vector3();
const e1 = new Vector3();

export class BotDirector {
  readonly bots = new Map<number, Bot>();
  strategy: Strategy = STRATEGIES[0];
  executing = false;
  stuckEvents = 0;
  /** Mapa zagrożenia per drużyna — koszt A* w miejscach, gdzie ginęli koledzy. */
  readonly danger: Record<Team, Float32Array>;
  private executeTime = 0;
  private thinkAt = 0;
  private plan: Record<Team, BuyPlan> = { T: 'pistol', CT: 'pistol' };
  private rotatedAt = 0;
  private switched = false;
  private defuser: Bot | null = null;
  /** CT odpuścili odbicie i chronią broń na następną rundę; decyzja zapada przy każdej zmianie składu. */
  private saving = false;
  private savingKey = '';
  private sightings: { site: Spot['area']; time: number; id: number }[] = [];
  private readonly idleCmd = createCmd();
  private readonly nadeUse = new Map<string, number>();
  private readonly spotOf = new Map<number, Spot>();
  private readonly homeArea = new Map<number, Spot['area']>();

  constructor(private readonly match: Match) {
    this.danger = { T: new Float32Array(match.nav.walkable.length), CT: new Float32Array(match.nav.walkable.length) };
    for (const c of match.combatants) if (!c.human) this.bots.set(c.id, new Bot(c, match));
    const bus = match.bus;
    bus.on('footstep', ({ who, loud }) => {
      if (loud >= 1) this.noise(who, 1, 2);
    });
    bus.on('shot', ({ who, weapon }) => this.noise(who, GUNS[weapon].silenced ? 1.1 : 2.8, 2.5));
    bus.on('land', ({ who }) => this.noise(who, 1, 2));
    bus.on('reload', ({ who }) => this.noise(who, 0.6, 1.5));
    bus.on('plantStart', ({ who }) => this.noise(who, 1, 1));
    bus.on('defuseStart', ({ who }) => this.noise(who, 1.6, 0.6));
  }

  lastCommand(c: Combatant): UserCmd {
    return this.bots.get(c.id)?.cmd ?? this.idleCmd;
  }

  command(c: Combatant, dt: number): UserCmd {
    return this.bots.get(c.id)?.update(dt) ?? this.idleCmd;
  }

  private alive(team: Team): Bot[] {
    const out: Bot[] = [];
    for (const b of this.bots.values()) if (b.c.team === team && b.c.alive) out.push(b);
    return out;
  }

  // --- zdarzenia -----------------------------------------------------------------

  onRoundStart(): void {
    const { match } = this;
    const rng = match.rng;
    this.executing = false;
    this.switched = false;
    this.defuser = null;
    this.saving = false;
    this.savingKey = '';
    this.rotatedAt = 0;
    this.sightings = [];
    this.spotOf.clear();
    this.nadeUse.clear();
    this.homeArea.clear();
    for (const t of ['T', 'CT'] as Team[]) {
      const d = this.danger[t];
      for (let i = 0; i < d.length; i++) d[i] *= 0.45;
      this.plan[t] = planTeamBuy(match, t);
    }
    for (const b of this.bots.values()) {
      b.reset();
      b.bought = false;
      b.buyAt = match.now + rng.range(0.6, Math.min(6, Math.max(1, match.timeLeft - 1)));
      b.sniper = b.c.arms.primary?.id === 'awp';
    }
    for (const t of ['T', 'CT'] as Team[]) {
      // Jeden snajper na drużynę: ten, kogo na to stać.
      const list = this.alive(t);
      if (!list.some((b) => b.sniper)) {
        const rich = list.filter((b) => b.c.money >= 5750 && !b.c.arms.primary);
        if (rich.length && rng.chance(0.8)) rng.pick(rich).sniper = true;
      }
    }
    this.pickStrategy();
    this.assignDefence();
  }

  private pickStrategy(): void {
    const rng = this.match.rng;
    let sum = 0;
    for (const s of STRATEGIES) sum += s.weight;
    let r = rng.next() * sum;
    this.strategy = STRATEGIES[STRATEGIES.length - 1];
    for (const s of STRATEGIES) {
      r -= s.weight;
      if (r <= 0) {
        this.strategy = s;
        break;
      }
    }
    this.executeTime = rng.range(this.strategy.executeAt[0], this.strategy.executeAt[1]);
    const ts = this.alive('T').sort(() => rng.next() - 0.5);
    ts.forEach((b, i) => this.sendRoute(b, this.strategy.routes[i % this.strategy.routes.length], this.strategy.site));
  }

  private sendRoute(b: Bot, name: string, site: SiteId): void {
    const points = this.match.map.routes[name];
    b.setOrder({ kind: 'route', points, index: 0, hold: STAGING[name], site });
  }

  private assignDefence(): void {
    const rng = this.match.rng;
    const cts = this.alive('CT').sort(() => rng.next() - 0.5);
    const layout = rng.pick(DEFENCE);
    // Snajper dostaje pierwszeństwo do pozycji z długą linią strzału.
    cts.sort((a, b) => Number(b.sniper) - Number(a.sniper));
    cts.forEach((b, i) => {
      const area = layout[i % layout.length];
      this.homeArea.set(b.c.id, area);
      this.giveSpot(b, area, 'hold');
    });
  }

  private giveSpot(b: Bot, area: Spot['area'], use: 'hold' | 'post'): void {
    const taken = new Set([...this.spotOf.entries()].filter(([id]) => id !== b.c.id && this.match.combatants[id].alive).map(([, s]) => s.id));
    let list = this.match.map.spots.filter((s) => s.area === area && s.use.includes(use) && !taken.has(s.id) && (b.sniper || !s.sniperOnly));
    if (b.sniper && list.some((s) => s.sniper)) list = list.filter((s) => s.sniper);
    if (!list.length) list = this.match.map.spots.filter((s) => s.area === area && s.use.includes(use) && !s.sniperOnly);
    if (use === 'post') {
      list.sort((p, q) => p.pos.distanceToSquared(b.c.body.pos) - q.pos.distanceToSquared(b.c.body.pos));
      list = list.slice(0, 3);
    }
    const s = this.match.rng.pick(list);
    this.spotOf.set(b.c.id, s);
    b.setOrder({ kind: 'hold', spot: s });
  }

  onBombPlanted(site: SiteId): void {
    for (const b of this.alive('T')) this.giveSpot(b, site, 'post');
    this.defuser = null;
    for (const b of this.alive('CT')) this.sendRetake(b);
    this.thinkAt = 0;
  }

  onHurt(victim: Combatant, attacker: Combatant | null): void {
    if (!attacker || attacker === victim) return;
    const b = this.bots.get(victim.id);
    if (b && !b.target) b.hear(attacker.body.pos, true, 1.2);
  }

  onKill(victim: Combatant, attacker: Combatant | null): void {
    const { nav } = this.match;
    const d = this.danger[victim.team];
    const i = nav.index(victim.body.pos.x, victim.body.pos.z);
    if (i >= 0) {
      const R = 8;
      for (let dz = -R; dz <= R; dz++)
        for (let dx = -R; dx <= R; dx++) {
          const j = i + dz * nav.w + dx;
          const r = Math.hypot(dx, dz);
          if (j >= 0 && j < d.length && r <= R) d[j] = Math.min(3, d[j] + 0.9 * (1 - r / R));
        }
    }
    if (attacker && attacker.team !== victim.team) {
      // Koledzy słyszą w radiu, skąd padł strzał.
      for (const b of this.alive(victim.team)) {
        if (!b.target && b.c.body.pos.distanceTo(victim.body.pos) < 26) b.hear(attacker.body.pos, false, 3);
      }
      if (victim.team === 'CT') this.report(attacker);
    }
  }

  onStuck(c: Combatant): void {
    this.stuckEvents++;
    this.stuckLog?.(c);
  }
  /** Hak diagnostyczny dla narzędzi (tools/sim.ts). */
  stuckLog: ((c: Combatant) => void) | null = null;

  private noise(who: Combatant, range: number, spread: number): void {
    const { match } = this;
    if (match.phase !== 'live') return;
    for (const b of this.bots.values()) {
      if (!b.c.alive || b.c.team === who.team || b.target) continue;
      const d = b.c.body.pos.distanceTo(who.body.pos);
      const hear = b.diff.hearing * range;
      if (d > hear) continue;
      b.hear(who.body.pos, false, spread * (0.4 + d / hear));
      if (who.team === 'T' && d < hear * 0.7) this.report(who);
    }
  }

  private areaOf(p: Vector3): Spot['area'] | null {
    if (inRect({ x0: 14, z0: -42, x1: 44, z1: 14 }, p.x, p.z)) return 'A';
    if (inRect({ x0: -42, z0: -40, x1: -12, z1: 24 }, p.x, p.z)) return 'B';
    if (inRect({ x0: -12, z0: -32, x1: 14, z1: 16 }, p.x, p.z)) return 'MID';
    return null;
  }

  private report(enemy: Combatant): void {
    const area = this.areaOf(enemy.body.pos);
    if (!area) return;
    const s = this.sightings.find((x) => x.id === enemy.id);
    if (s) {
      s.site = area;
      s.time = this.match.now;
    } else this.sightings.push({ id: enemy.id, site: area, time: this.match.now });
  }

  // --- tick --------------------------------------------------------------------------

  update(_dt: number): void {
    const { match } = this;
    const now = match.now;
    if (match.phase === 'freeze' || match.buyTimeLeft > 0) {
      for (const b of this.bots.values()) {
        if (b.bought || !b.c.alive || now < b.buyAt) continue;
        b.bought = true;
        botBuy(match, b.c, this.plan[b.c.team], b.sniper);
        b.sniper = b.c.arms.primary?.id === 'awp';
      }
    }
    if (match.phase !== 'live' || now < this.thinkAt) return;
    this.thinkAt = now + 0.25;
    for (const c of match.combatants) if (c.team === 'T' && c.alive && c.spottedUntil > now + 1) this.report(c);
    this.shareIntel();
    if (match.bomb.state === 'planted') {
      this.updatePostPlant();
      this.updateRetake();
    } else {
      this.updateAttack();
      this.updateDefence();
    }
  }

  /** Meldunki: widziany wróg trafia do pamięci kolegów w pobliżu. */
  private shareIntel(): void {
    const { match } = this;
    for (const b of this.bots.values()) {
      if (!b.c.alive || b.busy || (b.contact && match.now - b.contact.time < 1)) continue;
      let best: Combatant | null = null;
      let bestD = 24;
      for (const e of match.combatants) {
        if (e.team === b.c.team || !e.alive || e.spottedUntil < match.now + 0.9) continue;
        const d = e.body.pos.distanceTo(b.c.body.pos);
        if (d < bestD) {
          bestD = d;
          best = e;
        }
      }
      if (best) b.hear(best.spottedPos, false, 1.5);
    }
  }

  // --- terroryści ------------------------------------------------------------------------

  private updateAttack(): void {
    const { match } = this;
    const rng = match.rng;
    const bots = this.alive('T');
    if (!bots.length) return;
    const t = match.now - match.liveStart;
    const bomb = match.bomb;
    const site = this.strategy.site;

    // Leżąca bomba: najbliższy bot biegnie po nią, reszta kontynuuje.
    if (bomb.state === 'dropped') {
      let near: Bot | null = null;
      let best = Infinity;
      for (const b of bots) {
        const d = b.c.body.pos.distanceTo(bomb.pos);
        if (d < best) {
          best = d;
          near = b;
        }
      }
      if (near && !(near.order.kind === 'goto' && near.order.pos.distanceTo(bomb.pos) < 0.5))
        near.setOrder({ kind: 'goto', pos: bomb.pos.clone(), look: null, quiet: false });
    }

    const routed = bots.filter((b) => b.order.kind === 'route');
    if (!this.executing) {
      const staged = routed.filter((b) => b.arrived);
      const contact = match.combatants.some((c) => c.team === 'T' && !c.alive);
      const all = routed.length > 0 && staged.length === routed.length;
      const late = match.timeLeft < 48;
      if (t > this.executeTime + 14 || late || (t > this.executeTime && (all || contact)) || (contact && staged.length >= 2 && t > this.executeTime * 0.6)) {
        this.executing = true;
      }
    }
    if (this.executing) this.throwSupport(bots);
    // Zmiana site’u, gdy atak się załamał, a czas pozwala.
    const carrier = bomb.carrier;
    if (this.executing && !this.switched && bots.length <= 3 && match.timeLeft > 50 && carrier && !carrier.human && rng.chance(0.03)) {
      const seen = this.enemiesNear(site);
      if (seen >= 2 && match.siteAt(carrier.body.pos) === null) {
        this.switched = true;
        const other: SiteId = site === 'A' ? 'B' : 'A';
        this.strategy = STRATEGIES.find((s) => s.site === other) ?? this.strategy;
        for (const b of bots) this.goSite(b, other);
        return;
      }
    }
    // Człowiek z bombą na innym bombsite’cie — drużyna idzie za nim.
    if (carrier?.human) {
      const area = this.areaOf(carrier.body.pos);
      const onSite = match.siteAt(carrier.body.pos);
      if (onSite && onSite !== site && (area === 'A' || area === 'B')) {
        this.strategy = { ...this.strategy, site: onSite };
        this.executing = true;
        for (const b of bots) this.goSite(b, onSite);
        return;
      }
    }

    for (const b of bots) {
      const o = b.order;
      const isCarrier = b.c.arms.c4;
      if (o.kind === 'route') {
        if (this.executing && o.hold < o.points.length - 1) {
          o.hold = o.points.length - 1;
          b.arrived = false;
        }
        const done = b.arrived && o.index >= o.points.length - 1;
        if (this.executing && (done || (isCarrier && this.nearSite(b, site)))) this.goSite(b, site);
      } else if (o.kind === 'goto' && bomb.state !== 'dropped') this.goSite(b, site);
      else if (isCarrier && o.kind !== 'plant') this.goSite(b, site);
      else if (o.kind === 'idle') this.goSite(b, site);
      else if (o.kind === 'plant' && !isCarrier) this.goSite(b, site);
    }
  }

  private nearSite(b: Bot, site: SiteId): boolean {
    const r = this.match.map.sites[site];
    const p = b.c.body.pos;
    return p.x > r.x0 - 9 && p.x < r.x1 + 9 && p.z > r.z0 - 9 && p.z < r.z1 + 9;
  }

  private goSite(b: Bot, site: SiteId): void {
    const spots = this.match.map.plantSpots[site];
    if (b.c.arms.c4) {
      if (b.order.kind === 'plant' && b.order.site === site) return;
      b.setOrder({ kind: 'plant', pos: this.match.rng.pick(spots), site });
    } else this.giveSpot(b, site, 'post');
  }

  private enemiesNear(site: SiteId): number {
    let n = 0;
    const c = this.match.map.plantSpots[site][0];
    for (const e of this.match.combatants)
      if (e.team === 'CT' && e.alive && e.spottedUntil > this.match.now - 6 && e.spottedPos.distanceTo(c) < 22) n++;
    return n;
  }

  /** Granaty wspierające wejście: rzuca najbliższy bot, który je ma. */
  private throwSupport(bots: Bot[]): void {
    const { match } = this;
    for (const n of match.map.nades) {
      if ((this.nadeUse.get(n.id) ?? 0) >= 2) continue;
      for (const b of bots) {
        if (b.c.body.pos.distanceTo(n.from) > 4.5 || !match.rng.chance(0.6 * b.diff.nadeChance)) continue;
        const kind = b.canNade('smoke') && match.rng.chance(0.5) ? 'smoke' : b.canNade('flash') ? 'flash' : b.canNade('he') ? 'he' : null;
        if (kind && b.requestNade(kind, n.to)) {
          this.nadeUse.set(n.id, (this.nadeUse.get(n.id) ?? 0) + 1);
          break;
        }
      }
    }
  }

  private updatePostPlant(): void {
    const { match } = this;
    const defusing = match.combatants.find((c) => c.team === 'CT' && c.defusing > 0);
    const bots = this.alive('T');
    const left = match.bomb.explodeAt - match.now;
    for (const b of bots) {
      if (left < 6.5 && !b.busy && !defusing) {
        // Ucieczka przed wybuchem.
        if (b.order.kind !== 'goto') {
          const away = match.map.spawns.T[b.c.id % 5].pos;
          b.setOrder({ kind: 'goto', pos: away.clone(), look: null, quiet: false });
        }
        continue;
      }
      if (defusing && b.c.body.pos.distanceTo(match.bomb.pos) < 32) {
        if (b.order.kind !== 'goto' && !b.target) {
          b.setOrder({ kind: 'goto', pos: match.bomb.pos.clone(), look: match.bomb.pos.clone(), quiet: false });
          b.hear(defusing.body.pos, true, 0.5);
        }
      } else if (b.order.kind !== 'hold' && !defusing) this.giveSpot(b, match.bomb.site!, 'post');
    }
  }

  // --- antyterroryści ---------------------------------------------------------------------

  private updateDefence(): void {
    const { match } = this;
    const now = match.now;
    const bots = this.alive('CT');
    if (!bots.length) return;
    this.sightings = this.sightings.filter((s) => now - s.time < 9 && match.combatants[s.id].alive);
    const count: Record<Spot['area'], number> = { A: 0, B: 0, MID: 0 };
    for (const s of this.sightings) count[s.site]++;

    for (const b of bots) {
      // Granat w stronę podchodzących rywali.
      const ct = b.contact;
      if (ct && !b.busy && b.arrived && now - ct.time < 1.5) {
        const d = ct.pos.distanceTo(b.c.body.pos);
        if (d > 9 && d < 27 && match.rng.chance(0.3 * b.diff.nadeChance)) {
          const kind = b.canNade('he') ? 'he' : b.canNade('flash') ? 'flash' : b.canNade('smoke') ? 'smoke' : null;
          if (kind) b.requestNade(kind, ct.pos);
        }
      }
      if (b.order.kind === 'defuse' || b.order.kind === 'idle' || b.order.kind === 'goto') this.giveSpot(b, this.homeArea.get(b.c.id) ?? 'MID', 'hold');
    }

    // Rotacja: przewaga wrogów po jednej stronie ściąga obrońców z pozostałych stref.
    const hot: SiteId | null = count.A >= 2 && count.A > count.B ? 'A' : count.B >= 2 && count.B > count.A ? 'B' : null;
    if (hot && now - this.rotatedAt > 2) {
      const away = bots.filter((b) => b.order.kind === 'hold' && b.order.spot.area !== hot && !b.busy);
      const anchor = count[hot] >= 4 ? 0 : 1;
      if (away.length > anchor) {
        this.rotatedAt = now;
        away.sort((p, q) => Number(q.order.kind === 'hold' && q.order.spot.area === 'MID') - Number(p.order.kind === 'hold' && p.order.spot.area === 'MID'));
        // Przy wyraźnym ataku (3+) rotują dwaj naraz.
        const send = Math.min(away.length - anchor, count[hot] >= 3 ? 2 : 1);
        for (let i = 0; i < send; i++) this.giveSpot(away[i], hot, 'hold');
      }
    } else if (!hot && this.rotatedAt && now - this.rotatedAt > 14) {
      this.rotatedAt = 0;
      for (const b of bots) {
        const home = this.homeArea.get(b.c.id) ?? 'MID';
        if (b.order.kind === 'hold' && b.order.spot.area !== home && !b.busy) this.giveSpot(b, home, 'hold');
      }
    }
  }

  private sendRetake(b: Bot): void {
    const site = this.match.bomb.site!;
    const spots = this.match.map.plantSpots[site];
    const p = this.match.rng.pick(spots).clone();
    const look = this.match.rng.pick(this.match.map.spots.filter((s) => s.area === site && s.use.includes('post'))).pos.clone();
    look.y += 1.5;
    b.setOrder({ kind: 'goto', pos: p, look, quiet: false } satisfies Order);
  }

  private updateRetake(): void {
    const { match } = this;
    const bots = this.alive('CT');
    if (!bots.length) return;
    const b0 = match.bomb;
    const left = b0.explodeAt - match.now;
    const humanDefusing = match.human?.alive && match.human.team === 'CT' && match.human.defusing > 0;

    if (humanDefusing) {
      if (this.defuser) {
        this.sendRetake(this.defuser);
        this.defuser = null;
      }
    } else if (!this.defuser || !this.defuser.c.alive) {
      let best = Infinity;
      this.defuser = null;
      for (const b of bots) {
        const d = b.c.body.pos.distanceTo(b0.pos) - (b.c.kit ? 8 : 0);
        if (d < best) {
          best = d;
          this.defuser = b;
        }
      }
    }
    const alone = match.aliveCount('T') === 0;
    if (this.shouldSave(bots)) {
      for (const b of bots) {
        if (b.c.defusing > 0) continue;
        if (b.order.kind !== 'goto' || b.order.pos.distanceTo(b0.pos) < 20) this.runAway(b);
      }
      return;
    }
    for (const b of bots) {
      const d = b.c.body.pos.distanceTo(b0.pos);
      const need = match.defuseTime(b.c) - b.c.defusing + Math.max(0, d - 1) / (225 * U);
      if (left < need - 0.3 && b.c.defusing === 0) {
        // Nie ma szans zdążyć — ratujemy sprzęt.
        if (d < 32 && b.order.kind !== 'goto') this.runAway(b);
        else if (b.order.kind === 'defuse') this.runAway(b);
        else if (b.order.kind === 'goto' && b.order.pos.distanceTo(b0.pos) < 20) this.runAway(b);
        continue;
      }
      if (b === this.defuser) {
        const quiet = alone || left < match.defuseTime(b.c) + 7 || !b.contact || match.now - b.contact.time > 2.2;
        if (d < 14 && quiet) {
          if (b.order.kind !== 'defuse') b.setOrder({ kind: 'defuse' });
        } else if (b.order.kind !== 'goto' && b.order.kind !== 'defuse') this.sendRetake(b);
        else if (b.order.kind === 'defuse' && !quiet && b.c.defusing === 0) this.sendRetake(b);
      } else if (b.order.kind !== 'goto') this.sendRetake(b);
      if (!b.busy && d > 10 && d < 26 && match.rng.chance(0.05 * b.diff.nadeChance)) {
        v.copy(b0.pos);
        e1.copy(b.c.body.pos);
        e1.y += 1.6;
        const kind = b.canNade('flash') ? 'flash' : b.canNade('he') ? 'he' : null;
        if (kind && !match.world.clear(e1, v.setY(v.y + 1), SOLID_SIGHT)) b.requestNade(kind, b0.pos);
      }
    }
  }

  /** Przegrana przewaga liczebna + droga broń = „save”. Nigdy, gdy walczy z nimi gracz albo runda decyduje o meczu lub połowie. */
  private shouldSave(bots: Bot[]): boolean {
    const { match } = this;
    const t = match.aliveCount('T');
    const key = `${bots.length}:${t}`;
    if (key === this.savingKey) return this.saving;
    this.savingKey = key;
    const behind = t - bots.length;
    const decisive = match.score.T >= match.roundsToWin - 1 || match.round === HALF;
    const worth = bots.some((b) => b.c.arms.primary && GUNS[b.c.arms.primary.id].price > 2000);
    if (decisive || !worth || behind < 2 || match.human?.alive && match.human.team === 'CT') this.saving = false;
    else this.saving ||= match.rng.chance(behind >= 3 ? 0.85 : 0.5);
    return this.saving;
  }

  private runAway(b: Bot): void {
    const p = this.match.map.spawns.CT[b.c.id % 5].pos;
    const far = p.distanceTo(this.match.bomb.pos) > 25 ? p : this.match.map.spawns.T[b.c.id % 5].pos;
    b.setOrder({ kind: 'goto', pos: far.clone(), look: null, quiet: false });
  }
}
