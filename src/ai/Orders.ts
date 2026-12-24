/** Rozkazy gracza przez radio: kto je wykonuje, jak długo i co robi potem. */
import type { Vector3 } from 'three';
import type { Combatant } from '../state/Combatant';
import type { Match } from '../state/Match';
import type { RadioOrder } from '../state/Radio';
import type { SiteId, Spot, Team } from '../map/MapData';
import { SOLID_SIGHT } from '../physics/CollisionWorld';
import type { Bot } from './Bot';
import type { BotDirector } from './BotDirector';

/** Tyle sekund boty idą za graczem i pilnują wskazanej pozycji. */
export const FOLLOW_TIME = 40;
const HOLD_TIME: [number, number] = [15, 20];
const CHECK_TIME = 11;
const FOLLOWERS = 3;
const CRUMB = 0.6;
const CRUMBS = 48;

interface Task {
  kind: 'follow' | 'hold' | 'check';
  who: Combatant;
  until: number;
  /** Sprawdzane miejsce i chwila dojścia. */
  pos: Vector3 | null;
  there: number;
}

interface Trail {
  pts: Vector3[];
  movedAt: number;
}

export class Orders {
  /** Zadania botów od gracza: id bota → zadanie. */
  private readonly tasks = new Map<number, Task>();
  private readonly trails = new Map<number, Trail>();
  /** Bombsite wskazany przez gracza obrońcom. */
  readonly site: Partial<Record<Team, SiteId>> = {};

  constructor(
    private readonly match: Match,
    private readonly director: BotDirector,
  ) {}

  /** Przetrwanie: boty bez rozkazu trzymają się gracza do końca fali. */
  escort(b: Bot, who: Combatant): void {
    const used = new Set([...this.tasks].flatMap(([id, t]) => (t.kind === 'follow' && t.who === who ? [this.slotOf(id)] : [])));
    let slot = 0;
    while (used.has(slot)) slot++;
    this.tasks.set(b.c.id, { kind: 'follow', who, until: Infinity, pos: null, there: 0 });
    b.setOrder({ kind: 'follow', who, slot });
  }

  private slotOf(id: number): number {
    const o = this.director.bots.get(id)?.order;
    return o?.kind === 'follow' ? o.slot : -1;
  }

  reset(): void {
    this.tasks.clear();
    this.trails.clear();
    this.site.T = this.site.CT = undefined;
  }

  has(b: Bot): boolean {
    return this.tasks.has(b.c.id);
  }

  forget(c: Combatant): void {
    this.tasks.delete(c.id);
  }

  /** Podłożona bomba unieważnia wcześniejsze rozkazy. */
  onPlanted(): void {
    this.tasks.clear();
    this.site.T = this.site.CT = undefined;
  }

  /** Boty, które mogą porzucić swoje zajęcie, od najbliższego. */
  private free(who: Combatant): Bot[] {
    const { bomb } = this.match;
    return this.director
      .alive(who.team)
      .filter((b) => !b.c.arms.c4 && b.c.planting === 0 && b.c.defusing === 0 && b.order.kind !== 'defuse' && !(bomb.state === 'dropped' && b.order.kind === 'goto' && b.order.pos.distanceTo(bomb.pos) < 0.5))
      .sort((p, q) => p.c.body.pos.distanceToSquared(who.body.pos) - q.c.body.pos.distanceToSquared(who.body.pos));
  }

  order(who: Combatant, order: RadioOrder): void {
    const { match, director } = this;
    if (match.mode.respawn > 0 || match.phase === 'over' || match.phase === 'matchEnd' || order === 'drop') return;
    const all = director.alive(who.team);
    if (!all.length) return;
    const near = this.free(who);
    const planted = match.bomb.state === 'planted';
    if (order === 'follow') {
      const team = near.slice(0, FOLLOWERS);
      if (!team.length) return director.comms.reply(all[0], 'negative');
      this.release(who.team);
      team.forEach((b, slot) => {
        this.tasks.set(b.c.id, { kind: 'follow', who, until: match.now + FOLLOW_TIME, pos: null, there: 0 });
        b.setOrder({ kind: 'follow', who, slot });
      });
      return director.comms.reply(team[0], 'roger');
    }
    if (order === 'goA' || order === 'goB') {
      const site: SiteId = order === 'goA' ? 'A' : 'B';
      if (!match.map.siteIds.includes(site)) return;
      if (planted) return director.comms.reply(all[0], match.bomb.site === site ? 'roger' : 'negative');
      this.tasks.clear();
      if (match.mode.waves) for (const b of all) this.tasks.set(b.c.id, { kind: 'hold', who, until: match.now + FOLLOW_TIME, pos: null, there: 0 });
      if (who.team === 'T') director.redirect(site);
      else {
        this.site.CT = site;
        director.shiftDefence(site);
      }
      return director.comms.reply(near[0] ?? all[0], 'roger');
    }
    if (order === 'hold') {
      // Przy tykającej bombie obrońcy nie mają na co czekać.
      if (planted && who.team === 'CT') return director.comms.reply(all[0], 'negative');
      this.release(who.team);
      const until = match.now + match.rng.range(...HOLD_TIME);
      for (const b of near) {
        this.tasks.set(b.c.id, { kind: 'hold', who, until, pos: null, there: 0 });
        b.setOrder({ kind: 'hold', spot: this.holdSpot(b) });
      }
      return director.comms.reply(near[0] ?? all[0], near.length ? 'roger' : 'negative');
    }
    // „Gramy swoje”.
    this.release(who.team);
    this.site[who.team] = undefined;
    director.comms.reply(near[0] ?? all[0], 'roger');
  }

  /** Pozycja w pobliżu: wolne stanowisko z mapy albo miejsce, w którym bot właśnie stoi. */
  holdSpot(b: Bot): Spot {
    const here = b.c.body.pos;
    const taken = new Set<string>();
    for (const o of this.director.alive(b.c.team)) if (o !== b && o.order.kind === 'hold') taken.add(o.order.spot.id);
    let best: Spot | null = null;
    let bestD = 13;
    for (const s of this.match.map.spots) {
      const d = s.pos.distanceTo(here);
      if (d < bestD && !taken.has(s.id) && (b.sniper || !s.sniperOnly)) {
        best = s;
        bestD = d;
      }
    }
    if (best) return best;
    const { nav, world, rng } = this.match;
    const i = nav.nearest(here.x, here.z, here.y);
    const pos = i >= 0 ? nav.centerOf(i, here.clone()) : here.clone();
    // Bez stanowiska w pobliżu: patrzy tam, gdzie najdalej widać.
    const eye = pos.clone().setY(pos.y + 1.6);
    const look: Vector3[] = [];
    const start = rng.range(0, Math.PI * 2);
    for (const reach of [26, 16, 9, 4]) {
      for (let k = 0; k < 8 && look.length < 3; k++) {
        const a = start + (k * Math.PI) / 4;
        const p = eye.clone();
        p.x += Math.cos(a) * reach;
        p.z += Math.sin(a) * reach;
        if (world.clear(eye, p, SOLID_SIGHT)) look.push(p);
      }
      if (look.length) break;
    }
    return { id: `rozkaz${b.c.id}`, area: this.director.areaOf(pos) ?? 'MID', use: ['hold'], pos, look, crouch: rng.chance(0.4), sniper: false, sniperOnly: false };
  }

  /** Gracz wskazał miejsce. */
  point(who: Combatant, pos: Vector3, enemy: boolean): void {
    const { match, director } = this;
    if (match.phase !== 'live' || match.mode.respawn > 0) return;
    if (enemy) return director.tip(who, pos);
    const near = this.free(who).filter((b) => !b.busy && !this.tasks.has(b.c.id) && b.c.body.pos.distanceTo(pos) < 34);
    const eye = pos.clone();
    let sent = 0;
    for (const b of near.slice(0, 2)) {
      const from = b.c.body.pos.clone().setY(b.c.body.pos.y + 1.6);
      // Kto widzi to miejsce, tylko przymierza; w innym razie idzie sprawdzić.
      if (match.world.clear(from, eye.copy(pos).lerp(from, 0.05), SOLID_SIGHT) && (b.arrived || sent > 0)) b.glance(pos, 4);
      else {
        const i = match.nav.nearest(pos.x, pos.z, pos.y);
        if (i < 0) continue;
        const to = match.nav.centerOf(i, pos.clone());
        this.tasks.set(b.c.id, { kind: 'check', who, until: match.now + CHECK_TIME, pos: to, there: 0 });
        b.setOrder({ kind: 'goto', pos: to, look: null, quiet: false });
      }
      sent++;
    }
    if (sent) director.comms.reply(near[0], 'roger');
  }

  /** Koniec rozkazów drużyny: każdy wraca do własnej taktyki. */
  private release(team: Team): void {
    for (const id of [...this.tasks.keys()]) {
      const c = this.match.combatants[id];
      if (c.team !== team) continue;
      this.tasks.delete(id);
      const b = this.director.bots.get(id);
      if (b && c.alive) this.director.resume(b);
    }
  }

  // --- ślad gracza ---------------------------------------------------------------

  /** Co tick: okruszki za prowadzącymi. */
  tick(): void {
    if (!this.tasks.size) {
      if (this.trails.size) this.trails.clear();
      return;
    }
    const { now } = this.match;
    for (const t of this.tasks.values()) {
      if (t.kind !== 'follow') continue;
      let s = this.trails.get(t.who.id);
      const p = t.who.body.pos;
      if (!s) this.trails.set(t.who.id, (s = { pts: [p.clone()], movedAt: now }));
      if (s.pts[s.pts.length - 1].distanceToSquared(p) < CRUMB * CRUMB) continue;
      s.movedAt = now;
      if (!t.who.body.onGround) continue;
      if (s.pts.length < CRUMBS) s.pts.push(p.clone());
      else s.pts.push(s.pts.shift()!.copy(p));
    }
  }

  /** Od ilu sekund prowadzący stoi. */
  stillFor(who: Combatant): number {
    const s = this.trails.get(who.id);
    return s ? this.match.now - s.movedAt : 0;
  }

  /** Punkt na śladzie gracza `back` metrów za nim. */
  trail(who: Combatant, back: number, out: Vector3): Vector3 {
    const pts = this.trails.get(who.id)?.pts;
    out.copy(who.body.pos);
    if (!pts) return out;
    let left = back;
    for (let i = pts.length - 1; i >= 0; i--) {
      const d = out.distanceTo(pts[i]);
      if (d >= left) return out.lerp(pts[i], left / Math.max(d, 1e-3));
      left -= d;
      out.copy(pts[i]);
    }
    return out;
  }

  /** Miejsca zajęte na postoju przez innych towarzyszy tego samego gracza. */
  posts(b: Bot): Vector3[] {
    const mine = this.tasks.get(b.c.id);
    const out: Vector3[] = [];
    for (const [id, t] of this.tasks) {
      const o = this.director.bots.get(id);
      if (o && o !== b && t.kind === 'follow' && t.who === mine?.who) out.push(o.postPos);
    }
    return out;
  }

  /** Kilka razy na sekundę: koniec czasu, śmierć prowadzącego, sprawdzone miejsca. */
  update(): void {
    const { match, director } = this;
    const { now } = match;
    for (const [id, t] of this.tasks) {
      const b = director.bots.get(id);
      if (!b || !b.c.alive) {
        this.tasks.delete(id);
        continue;
      }
      let done = now > t.until || (t.kind === 'follow' && (!t.who.alive || t.who.team !== b.c.team));
      if (t.kind === 'check' && !b.busy) {
        if (b.arrived && t.there === 0) t.there = now;
        // Chwila rozejrzenia się i meldunek.
        if (t.there > 0 && now - t.there > 1.8) {
          if (!b.contact || now - b.contact.time > 4) director.comms.say(b, 'clear', t.pos);
          done = true;
        }
        if (b.lost) done = true;
      }
      if (!done || (b.busy && now < t.until + 4)) continue;
      this.tasks.delete(id);
      director.resume(b);
    }
  }
}
