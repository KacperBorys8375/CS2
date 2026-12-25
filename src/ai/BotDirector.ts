/** Taktyka drużynowa: strategie T, obrona i rotacje CT, retake, post-plant oraz obieg informacji. */
import { Vector3 } from 'three';
import type { Combatant, UserCmd } from '../state/Combatant';
import { BLAST_REACH } from '../state/Blast';
import { createCmd } from '../state/Combatant';
import type { Match } from '../state/Match';
import type { RadioOrder } from '../state/Radio';
import type { Area, SiteId, Spot, Strategy, Team } from '../map/MapData';
import { inRect } from '../map/MapData';
import { SOLID_SIGHT } from '../physics/CollisionWorld';
import { GUNS, type NadeId } from '../weapons/WeaponDefs';
import { quietReload } from '../weapons/WeaponSystem';
import { U } from '../physics/PlayerMovement';
import { Bot, type Order } from './Bot';
import { mixDifficulty } from './Difficulty';
import { Study, studies } from './Study';
import { botBuy, planTeamBuy, type BuyPlan } from './BotBuy';
import { Comms } from './Comms';
import { Orders } from './Orders';
import { PathFinder } from './PathFinder';

const v = new Vector3();
const e1 = new Vector3();
/** Odbicie bombsite’u zaczyna się wspólnie z tej odległości (metry trasy do bomby). */
const GATHER = 15;
/** Zwykły bieg z karabinem w ręku, m/s. */
const RUN = 215 * U;

function isSniper(c: Combatant): boolean {
  const g = c.arms.primary;
  return !!g && GUNS[g.id].kind === 'sniper';
}

export class BotDirector {
  readonly bots = new Map<number, Bot>();
  /** Zaczęte przeładowania, które za chwilę będzie słychać. */
  private readonly clicks: { who: Combatant; at: number }[] = [];
  strategy: Strategy;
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
  /** Kto już ucieka przed wybuchem. */
  private readonly fleeing = new Set<Bot>();
  /** CT odpuścili odbicie i chronią broń na następną rundę; decyzja zapada przy każdej zmianie składu. */
  private saving = false;
  private savingKey = '';
  private sightings: { site: Area; time: number; id: number }[] = [];
  private readonly idleCmd = createCmd();
  private readonly nadeUse = new Map<string, number>();
  private readonly spotOf = new Map<number, Spot>();
  private readonly homeArea = new Map<number, Area>();
  /** Trasy wszystkich botów liczone po kolei, w porcjach. */
  readonly paths: PathFinder;
  readonly comms: Comms;
  readonly orders: Orders;
  /** Boty, których ciała prowadzą teraz ludzie; wracają z tym samym charakterem. */
  private readonly shelf = new Map<number, Bot>();
  /** Przed wejściem: do kiedy najpóźniej lecą granaty; 0 = ta faza jeszcze się nie zaczęła. */
  private utilUntil = 0;
  /** Boty udające atak na drugi bombsite. */
  private readonly fakers = new Set<number>();
  private fakeSite: SiteId | null = null;
  private fakeAt = 0;
  /** Powodzenie planów w tej połowie: przegrane rzadziej wracają. */
  private readonly record = new Map<string, number>();
  private savingT = false;
  private saveKeyT = '';
  /** Odbicie: czy grupa już ruszyła. */
  private retake = false;
  /** Kiedy obrońca zmieni stanowisko. */
  private readonly shiftAt = new Map<number, number>();
  /** Tryby z odradzaniem: do kiedy bot pilnuje obecnego miejsca. */
  private readonly roamAt = new Map<number, number>();
  /** Co boty wiedzą o graczu z poprzednich rund i meczów; null = ten mecz niczego nie uczy. */
  readonly study: Study | null;
  /** Przetrwanie: kiedy wróg najpóźniej odświeży cel. */
  private readonly huntAt = new Map<number, number>();

  constructor(private readonly match: Match) {
    this.paths = new PathFinder(match.nav);
    this.comms = new Comms(match);
    this.orders = new Orders(match, this);
    this.strategy = match.map.tactics.strategies[0];
    this.danger = { T: new Float32Array(match.nav.walkable.length), CT: new Float32Array(match.nav.walkable.length) };
    for (const c of match.combatants) if (!c.human) this.bots.set(c.id, new Bot(c, match));
    this.study = studies(match) ? new Study(match, this, match.config.memory!) : null;
    for (const b of this.bots.values()) this.study?.shape(b);
    const bus = match.bus;
    bus.on('footstep', ({ who, loud }) => {
      if (loud >= 1) this.noise(who, 1, 2);
    });
    bus.on('shot', ({ who, weapon }) => this.noise(who, GUNS[weapon].silenced ? 1.1 : 2.8, 2.5));
    bus.on('decoyShot', ({ who, pos }) => this.noise(who, 2.4, 2.5, pos));
    bus.on('land', ({ who }) => this.noise(who, 1, 2));
    // Pierwszy głośny odgłos to wyjęcie magazynka, a do tego czasu wiadomo już, czy gracz przeładowuje po cichu.
    bus.on('reload', ({ who }) => this.clicks.push({ who, at: match.now + 0.4 }));
    bus.on('plantStart', ({ who }) => {
      this.noise(who, 1, 1);
      this.askCover(who);
    });
    bus.on('defuseStart', ({ who }) => {
      this.noise(who, 1.6, 0.6);
      this.askCover(who);
    });
    bus.on('bombDropped', ({ pos }) => {
      const near = this.alive('T').sort((p, q) => p.c.body.pos.distanceToSquared(pos) - q.c.body.pos.distanceToSquared(pos))[0];
      if (near) this.comms.say(near, 'bombDown', pos, 0.8);
    });
    bus.on('roundEnd', ({ winner }) => {
      const k = this.record.get(this.strategy.name) ?? 1;
      this.record.set(this.strategy.name, winner === 'T' ? Math.min(1.5, k * 1.15) : Math.max(0.45, k * 0.75));
    });
    bus.on('halfTime', () => this.record.clear());
  }

  private askCover(who: Combatant): void {
    const b = this.bots.get(who.id);
    if (b && this.match.aliveCount(who.team) > 1) this.comms.say(b, 'cover', null, 0.2);
  }

  /** Miejsce bota zajął człowiek. */
  release(c: Combatant): void {
    const b = this.bots.get(c.id);
    if (!b) return;
    this.bots.delete(c.id);
    this.shelf.set(c.id, b);
    this.orders.forget(c);
    this.paths.cancel(c.id);
    if (this.defuser === b) this.defuser = null;
    this.fleeing.delete(b);
    this.spotOf.delete(c.id);
    this.homeArea.delete(c.id);
  }

  /** Człowiek wyszedł z meczu — jego miejsce przejmuje bot i od razu dostaje zadanie. */
  adopt(c: Combatant): void {
    const { match } = this;
    const b = this.shelf.get(c.id) ?? new Bot(c, match);
    this.shelf.delete(c.id);
    this.bots.set(c.id, b);
    b.reset();
    b.bought = match.phase !== 'freeze';
    b.buyAt = match.now + 0.5;
    b.sniper = isSniper(c);
    if (!c.alive || match.phase === 'over') return;
    this.resume(b);
  }

  /** Bot wraca do taktyki drużyny: po rozkazie gracza albo po przejęciu miejsca w trakcie rundy. */
  resume(b: Bot): void {
    const { match } = this;
    const { bomb } = match;
    if (match.mode.respawn > 0) return this.roam(b);
    if (match.mode.waves) return b.c.team === 'T' ? this.hunt(b) : this.guard(b);
    if (b.c.team === 'T') {
      if (bomb.state === 'planted' && bomb.site) this.giveSpot(b, bomb.site, 'post');
      else if (this.executing && this.nearSite(b, this.strategy.site)) this.goSite(b, this.strategy.site);
      else this.joinRoute(b, this.strategy.routes, this.strategy.site);
    } else if (bomb.state === 'planted') this.sendRetake(b);
    else {
      let area = this.homeArea.get(b.c.id);
      if (!area) this.homeArea.set(b.c.id, (area = match.rng.pick(match.rng.pick(match.map.tactics.defence))));
      this.giveSpot(b, area, 'hold');
    }
  }

  /** Rozkaz gracza przez radio. */
  onOrder(who: Combatant, order: RadioOrder): void {
    this.orders.order(who, order);
  }

  /** Gracz pokazał drużynie miejsce. */
  onPoint(who: Combatant, pos: Vector3, enemy: boolean): void {
    this.orders.point(who, pos, enemy);
  }

  /** Meldunek gracza o wrogu: trafia do pamięci drużyny tak samo jak meldunek bota. */
  tip(who: Combatant, pos: Vector3): void {
    for (const b of this.alive(who.team)) if (!b.target && b.c.body.pos.distanceTo(pos) < 40) b.hear(pos, false, 1);
    if (who.team !== 'CT') return;
    const foe = this.match.combatants.find((e) => e.team === 'T' && e.alive && e.body.pos.distanceTo(pos) < 6);
    if (foe) this.report(foe, pos);
  }

  /** Gracz zmienia cel ataku: trasy zaczynają się tam, gdzie boty teraz stoją. */
  redirect(site: SiteId): void {
    const { match } = this;
    const list = match.map.tactics.strategies.filter((s) => s.site === site);
    if (!list.length) return;
    const early = match.phase === 'freeze' || match.now - match.liveStart < 4;
    this.strategy = match.rng.pick(list);
    this.switched = true;
    this.executing = !early;
    for (const b of this.alive('T')) this.joinRoute(b, this.strategy.routes, site);
  }

  /** Gracz przesuwa obronę na wskazany bombsite; przy licznej drużynie ktoś zostaje na drugim. */
  shiftDefence(site: SiteId): void {
    const { match } = this;
    const bots = this.alive('CT');
    const c = match.map.plantSpots[site][0];
    bots.sort((p, q) => p.c.body.pos.distanceToSquared(c) - q.c.body.pos.distanceToSquared(c));
    const stay = match.map.siteIds.length > 1 && match.aliveCount('CT') >= 4 ? 1 : 0;
    bots.forEach((b, i) => {
      if (i >= bots.length - stay) return;
      this.homeArea.set(b.c.id, site);
      if (!(b.order.kind === 'hold' && b.order.spot.area === site)) this.giveSpot(b, site, 'hold');
    });
  }

  /** Dołącza do jednej z tras w miejscu, z którego do celu jest najbliżej. */
  private joinRoute(b: Bot, names: string[], site: SiteId): void {
    const { match } = this;
    const p = b.c.body.pos;
    let best = Infinity;
    let name = names[0];
    let index = 0;
    for (const n of new Set(names)) {
      const pts = match.map.routes[n];
      let rest = 0;
      for (let i = pts.length - 1; i >= 0; i--) {
        if (i < pts.length - 1) rest += pts[i].distanceTo(pts[i + 1]);
        const d = rest + p.distanceTo(pts[i]) * 1.2 + match.rng.range(0, 3);
        if (d < best) [best, name, index] = [d, n, i];
      }
    }
    const points = match.map.routes[name];
    const stage = match.map.tactics.staging[name] ?? points.length - 1;
    b.setOrder({ kind: 'route', points, index, hold: this.executing ? points.length - 1 : Math.max(index, stage), site });
  }

  private humansIn(team: Team): Combatant[] {
    return this.match.combatants.filter((c) => c.human && c.alive && c.team === team);
  }

  lastCommand(c: Combatant): UserCmd {
    return this.bots.get(c.id)?.cmd ?? this.idleCmd;
  }

  command(c: Combatant, dt: number): UserCmd {
    const cmd = this.bots.get(c.id)?.update(dt) ?? this.idleCmd;
    // Bot prosi o przeładowanie co tick, a przytrzymany klawisz oznacza ciche i dwa razy wolniejsze.
    if (c.arms.reloadEnd > 0) cmd.reload = false;
    return cmd;
  }

  alive(team: Team): Bot[] {
    const out: Bot[] = [];
    for (const b of this.bots.values()) if (b.c.team === team && b.c.alive) out.push(b);
    return out;
  }

  // --- zdarzenia -----------------------------------------------------------------

  /** Prezentację pominięto: zakupy planowane po niej też mają być wcześniej. */
  hurry(sec: number): void {
    for (const b of this.bots.values()) b.buyAt -= sec;
  }

  onRoundStart(): void {
    const { match } = this;
    const rng = match.rng;
    this.executing = false;
    this.switched = false;
    this.defuser = null;
    this.fleeing.clear();
    this.saving = false;
    this.savingKey = '';
    this.rotatedAt = 0;
    this.utilUntil = 0;
    this.fakers.clear();
    this.fakeSite = null;
    this.savingT = false;
    this.saveKeyT = '';
    this.retake = false;
    this.ceded = null;
    this.cedeKey = '';
    this.shiftAt.clear();
    this.sightings = [];
    this.spotOf.clear();
    this.nadeUse.clear();
    this.homeArea.clear();
    this.paths.clear();
    this.comms.reset();
    this.orders.reset();
    for (const t of ['T', 'CT'] as Team[]) {
      const d = this.danger[t];
      for (let i = 0; i < d.length; i++) d[i] *= 0.45;
      this.plan[t] = planTeamBuy(match, t);
    }
    for (const b of this.bots.values()) {
      b.reset();
      b.bought = false;
      b.buyAt = match.now + match.introLeft + rng.range(0.6, Math.min(6, Math.max(1, match.timeLeft - match.introLeft - 1)));
      b.sniper = isSniper(b.c);
    }
    if (match.mode.respawn > 0) {
      for (const b of this.bots.values()) this.roam(b);
      return;
    }
    if (match.mode.waves) {
      this.executing = true;
      for (const b of this.alive('CT')) this.guard(b);
      return;
    }
    for (const t of ['T', 'CT'] as Team[]) {
      // Jeden snajper na drużynę: ten, kogo na to stać.
      const list = this.alive(t);
      if (!list.some((b) => b.sniper)) {
        const rich = list.filter((b) => b.c.money >= 5750 && !b.c.arms.primary);
        const poor = list.filter((b) => b.c.money >= 2350 && b.c.money < 4400 && !b.c.arms.primary);
        const ace = rich.find((b) => this.study?.sniper(b));
        if (ace) ace.sniper = true;
        else if (rich.length) {
          if (rng.chance(list.length === 1 ? 0.3 : 0.8)) rng.pick(rich).sniper = true;
        } else if (poor.length && this.plan[t] === 'force' && rng.chance(0.4)) rng.pick(poor).sniper = true;
      }
    }
    this.bombSeen = false;
    this.study?.recall(true);
    if (match.bomb.state === 'planted' && match.bomb.site) return this.onBombPlanted(match.bomb.site);
    this.pickStrategy();
    this.assignDefence();
  }

  /** Zawodnik wrócił do gry w trybie z odradzaniem. */
  onRespawn(c: Combatant, skill?: number): void {
    const b = this.bots.get(c.id);
    if (!b) return;
    b.reset();
    b.bought = true;
    b.sniper = isSniper(c);
    if (skill !== undefined) Object.assign(b.diff, mixDifficulty(skill));
    this.resume(b);
  }

  // --- przetrwanie ---------------------------------------------------------------

  /** Obrońca trzyma się najbliższego gracza, a bez graczy zajmuje stanowisko w pobliżu. */
  private guard(b: Bot): void {
    let lead: Combatant | null = null;
    for (const c of this.humansIn('CT')) if (!lead || c.body.pos.distanceTo(b.c.body.pos) < lead.body.pos.distanceTo(b.c.body.pos)) lead = c;
    if (lead) this.orders.escort(b, lead);
    else if (b.order.kind !== 'hold' || b.lost) b.setOrder({ kind: 'hold', spot: this.orders.holdSpot(b) });
  }

  /** Wróg idzie na najbliższego obrońcę; snajper zostaje w dogodnym miejscu z widokiem na okolicę. */
  private hunt(b: Bot): void {
    const { match } = this;
    const { rng } = match;
    let prey: Combatant | null = null;
    let best = Infinity;
    for (const c of match.combatants) {
      if (c.team === b.c.team || !c.alive) continue;
      // Stały dodatek na parę rozdziela falę między obrońców.
      const d = c.body.pos.distanceTo(b.c.body.pos) + ((b.c.id * 7 + c.id * 13) % 10);
      if (d < best) [best, prey] = [d, c];
    }
    if (!prey) return;
    const to = prey.body.pos;
    if (b.sniper) {
      this.huntAt.set(b.c.id, match.now + rng.range(10, 15));
      const list = match.map.spots.filter((s) => s.pos.distanceTo(to) > 14 && s.pos.distanceTo(to) < 42 && s.sniper);
      if (list.length) return b.setOrder({ kind: 'hold', spot: rng.pick(list) });
    } else this.huntAt.set(b.c.id, match.now + rng.range(2.5, 4));
    const i = match.nav.nearest(to.x, to.z, to.y);
    if (i >= 0) b.setOrder({ kind: 'goto', pos: match.nav.centerOf(i, new Vector3()), look: null, quiet: false });
  }

  private updateWaves(): void {
    const { match } = this;
    const { now } = match;
    for (const b of this.bots.values()) {
      if (!b.c.alive || b.busy) continue;
      if (b.c.team === 'CT') {
        const lonely = b.order.kind === 'hold' && !this.orders.has(b) && this.humansIn('CT').length > 0;
        if (b.order.kind === 'idle' || b.lost || lonely) this.guard(b);
      } else if (b.lost || b.order.kind === 'idle' || now > (this.huntAt.get(b.c.id) ?? 0) || (b.order.kind === 'goto' && b.arrived)) this.hunt(b);
    }
    // Ostatnich nikt nie musi szukać po kątach.
    if (match.phase !== 'live' || match.foesLeft > 3 || now - match.liveStart < 15) return;
    for (const c of match.combatants) {
      if (c.team !== 'T' || !c.alive) continue;
      c.spottedUntil = Math.max(c.spottedUntil, now + 0.6);
      c.spottedPos.copy(c.body.pos);
    }
  }

  /** Tryby bez bomby: krąży między stanowiskami, chętnie tam, gdzie ostatnio widziano wroga. */
  private roam(b: Bot): void {
    const { match } = this;
    const { rng } = match;
    const from = b.c.body.pos;
    this.roamAt.set(b.c.id, match.now + rng.range(9, 14));
    if (b.contact && match.now - b.contact.time < 6 && !b.sniper && rng.chance(0.6)) {
      const i = match.nav.nearest(b.contact.pos.x, b.contact.pos.z, b.contact.pos.y);
      if (i >= 0) return b.setOrder({ kind: 'goto', pos: match.nav.centerOf(i, new Vector3()), look: null, quiet: false });
    }
    let best: Spot | null = null;
    let bestScore = Infinity;
    const { x0, x1, z0, z1 } = match.map.bounds;
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    for (let i = 0; i < 7; i++) {
      const s = rng.pick(match.map.spots);
      if (s.sniperOnly && !b.sniper) continue;
      // Środek mapy i średni dystans: strzelanina ma się kręcić, a nie rozchodzić po kątach.
      const score = Math.abs(s.pos.distanceTo(from) - 20) + Math.hypot(s.pos.x - cx, s.pos.z - cz) * 0.5 + rng.range(0, 14);
      if (score < bestScore) {
        bestScore = score;
        best = s;
      }
    }
    if (!best) return;
    // Snajper przysiada na chwilę, reszta mija punkt i biegnie dalej.
    if (b.sniper && rng.chance(0.6)) b.setOrder({ kind: 'hold', spot: best });
    else b.setOrder({ kind: 'goto', pos: best.pos.clone(), look: best.look[0] ?? null, quiet: false, pass: true });
  }

  private updateRoam(): void {
    const { match } = this;
    for (const b of this.bots.values()) {
      if (!b.c.alive || b.busy) continue;
      const until = this.roamAt.get(b.c.id) ?? 0;
      const passing = b.order.kind === 'goto';
      if (b.lost || match.now > until || (passing && (b.arrived || b.left < 3))) this.roam(b);
      // Po dojściu snajper stoi tylko chwilę.
      else if (b.arrived && until > match.now + 4) this.roamAt.set(b.c.id, match.now + match.rng.range(1, 3));
    }
  }

  private pickStrategy(): void {
    const rng = this.match.rng;
    const { strategies } = this.match.map.tactics;
    const lean = this.study && { A: this.study.lean('A'), B: this.study.lean('B') };
    const weight = (s: Strategy) => (this.plan.T === 'full' ? (s.full ?? s.weight) : s.weight) * (this.record.get(s.name) ?? 1) * (lean?.[s.site] ?? 1);
    let sum = 0;
    for (const s of strategies) sum += weight(s);
    let r = rng.next() * sum;
    this.strategy = strategies[strategies.length - 1];
    for (const s of strategies) {
      r -= weight(s);
      if (r <= 0) {
        this.strategy = s;
        break;
      }
    }
    // Plany są pisane pod rundę 5 na 5; krótsza runda przyspiesza wszystko.
    this.executeTime = rng.range(this.strategy.executeAt[0], this.strategy.executeAt[1]) * Math.min(1, this.match.mode.roundTime / 115);
    const ts = this.alive('T').sort(() => rng.next() - 0.5);
    ts.forEach((b, i) => this.sendRoute(b, this.strategy.routes[i % this.strategy.routes.length], this.strategy.site));
    this.planFake(ts);
  }

  /** Jeden lub dwóch hałasuje na drugim bombsite’cie, a reszta wchodzi chwilę później. */
  private planFake(ts: Bot[]): void {
    const { match, strategy } = this;
    const { rng } = match;
    if (ts.length < 4 || strategy.executeAt[1] < 10 || !rng.chance(0.2)) return;
    const others = match.map.tactics.strategies.filter((s) => s.site !== strategy.site);
    if (!others.length) return;
    const other = rng.pick(others);
    this.fakeSite = other.site;
    this.fakeAt = this.executeTime - rng.range(5, 9);
    for (const b of ts.filter((x) => !x.c.arms.c4).slice(0, rng.chance(0.5) ? 1 : 2)) {
      this.fakers.add(b.c.id);
      this.sendRoute(b, rng.pick(other.routes), other.site);
    }
  }

  private sendRoute(b: Bot, name: string, site: SiteId): void {
    const points = this.match.map.routes[name];
    b.setOrder({ kind: 'route', points, index: 0, hold: this.match.map.tactics.staging[name], site });
  }

  private assignDefence(): void {
    const rng = this.match.rng;
    const cts = this.alive('CT').sort(() => rng.next() - 0.5);
    const { defence } = this.match.map.tactics;
    let layout = rng.pick(defence);
    // Strona, na którą gracz zwykle chodzi, dostaje więcej obrońców.
    const side = this.study?.expected();
    const crowd = (l: Area[]): number => l.slice(0, cts.length).filter((a) => a === side).length;
    if (side) for (const l of defence) if (crowd(l) > crowd(layout)) layout = l;
    // Snajper dostaje pierwszeństwo do pozycji z długą linią strzału.
    cts.sort((a, b) => Number(b.sniper) - Number(a.sniper));
    cts.forEach((b, i) => {
      const area = layout[i % layout.length];
      this.homeArea.set(b.c.id, area);
      this.giveSpot(b, area, 'hold');
    });
    // Czasem ktoś od razu zajmuje kąt na trasie rywala i wraca, gdy nikt nie przyszedł.
    const bold = cts.find((b) => !b.sniper && b.nerve > 0.45);
    if (bold && cts.length > 3 && rng.chance(0.3)) {
      this.prowl(bold, false);
      this.shiftAt.set(bold.c.id, this.match.phaseEnd + rng.range(16, 24));
    }
  }

  private giveSpot(b: Bot, area: Area, use: 'hold' | 'post'): void {
    const taken = new Set([...this.spotOf.entries()].filter(([id]) => id !== b.c.id && this.match.combatants[id].alive).map(([, s]) => s.id));
    let list = this.match.map.spots.filter((s) => s.area === area && s.use.includes(use) && !taken.has(s.id) && (b.sniper || !s.sniperOnly));
    if (b.sniper && list.some((s) => s.sniper)) list = list.filter((s) => s.sniper);
    if (!list.length) list = this.match.map.spots.filter((s) => s.area === area && s.use.includes(use) && !s.sniperOnly);
    if (use === 'post') {
      list.sort((p, q) => p.pos.distanceToSquared(b.c.body.pos) - q.pos.distanceToSquared(b.c.body.pos));
      list = list.slice(0, 4);
    }
    if (!list.length) list = this.match.map.spots.filter((s) => s.use.includes(use) && !taken.has(s.id) && !s.sniperOnly);
    if (!list.length) list = this.match.map.spots;
    const s = this.pickSpot(list, b, use);
    this.spotOf.set(b.c.id, s);
    b.setOrder({ kind: 'hold', spot: s });
  }

  /** Krzyżowy ogień: stanowisko z dala od kolegów, patrzące z innej strony; przy bombie takie, z którego ją widać. */
  private pickSpot(list: Spot[], b: Bot, use: 'hold' | 'post'): Spot {
    const { match } = this;
    const { rng, bomb } = match;
    const planted = use === 'post' && bomb.state === 'planted';
    let best = list[0];
    let bestScore = -Infinity;
    for (const s of list) {
      let score = rng.next();
      let near = 14;
      for (const [id, o] of this.spotOf) {
        const mate = match.combatants[id];
        if (id === b.c.id || !mate.alive || mate.team !== b.c.team || o.area !== s.area) continue;
        near = Math.min(near, o.pos.distanceTo(s.pos));
        if (planted) {
          const turn = Math.atan2(o.pos.z - bomb.pos.z, o.pos.x - bomb.pos.x) - Math.atan2(s.pos.z - bomb.pos.z, s.pos.x - bomb.pos.x);
          score += (1 - Math.cos(turn)) * 0.25;
        }
      }
      score += near * 0.05;
      if (planted) {
        const d = s.pos.distanceTo(bomb.pos);
        if (d < 4) score -= 0.6;
        if (d < 24 && match.world.clear(v.copy(s.pos).setY(s.pos.y + 1.6), e1.copy(bomb.pos).setY(bomb.pos.y + 0.7), SOLID_SIGHT)) score += 0.7;
      }
      if (score > bestScore) [bestScore, best] = [score, s];
    }
    return best;
  }

  onBombPlanted(site: SiteId): void {
    this.orders.onPlanted();
    this.study?.recall(false);
    for (const b of this.alive('T')) this.giveSpot(b, site, 'post');
    this.defuser = null;
    for (const b of this.alive('CT')) this.sendRetake(b);
    this.thinkAt = 0;
  }

  onHurt(victim: Combatant, attacker: Combatant | null): void {
    if (!attacker || attacker === victim) return;
    const b = this.bots.get(victim.id);
    if (attacker.team === victim.team) {
      if (b && attacker.human) this.comms.say(b, 'mateFire', null, 0.2);
      return;
    }
    b?.hurt(attacker.body.pos);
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
      this.trade(victim, attacker);
      const foe = this.bots.get(attacker.id);
      if (foe && this.match.aliveCount(victim.team) === 1 && this.match.aliveCount(attacker.team) > 1) this.comms.say(foe, 'lastOne', null, 0.7);
    }
  }

  /** Odwet: najbliższy kolega wychyla się na strzelca, zanim ten zdąży zmienić pozycję. */
  private trade(victim: Combatant, attacker: Combatant): void {
    const { match } = this;
    if (match.mode.respawn > 0) return;
    const pushing = victim.team === 'T' ? this.executing || match.bomb.state === 'planted' : this.retake;
    let sent = 0;
    for (const b of this.alive(victim.team).sort((p, q) => p.c.body.pos.distanceToSquared(victim.body.pos) - q.c.body.pos.distanceToSquared(victim.body.pos))) {
      if (sent >= (pushing ? 2 : 1) || b.c.body.pos.distanceTo(victim.body.pos) > 13) return;
      if (b.busy || b.sniper || b.c.hp < 30 || this.orders.has(b) || !match.rng.chance((pushing ? 0.42 : 0.15) + 0.3 * b.nerve)) continue;
      b.swing(attacker.body.pos, 2.4, sent * 0.4 + 0.15);
      sent++;
    }
  }

  onStuck(c: Combatant): void {
    this.stuckEvents++;
    this.stuckLog?.(c);
  }
  /** Hak diagnostyczny dla narzędzi (tools/sim.ts). */
  stuckLog: ((c: Combatant) => void) | null = null;

  /** `at` — skąd dobiega dźwięk, gdy nie od samego zawodnika (granat pozorujący). */
  private noise(who: Combatant, range: number, spread: number, at = who.body.pos): void {
    const { match } = this;
    if (match.phase !== 'live' && match.phase !== 'warmup') return;
    for (const b of this.bots.values()) {
      if (!b.c.alive || b.c.team === who.team || b.target) continue;
      const d = b.c.body.pos.distanceTo(at);
      const hear = b.diff.hearing * range;
      if (d > hear) continue;
      b.hear(at, false, spread * (0.4 + d / hear));
      if (who.team === 'T' && d < hear * 0.7) this.report(who, at);
    }
  }

  areaOf(p: Vector3): Area | null {
    const { areas } = this.match.map.tactics;
    for (const a of ['A', 'B', 'MID'] as const) if (areas[a] && inRect(areas[a], p.x, p.z)) return a;
    return null;
  }

  private report(enemy: Combatant, at = enemy.body.pos): void {
    const area = this.areaOf(at);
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
    while (this.clicks.length && now >= this.clicks[0].at) {
      const { who } = this.clicks.shift()!;
      if (who.alive && !quietReload(who)) this.noise(who, 0.6, 1.5);
    }
    this.paths.step();
    this.orders.tick();
    this.comms.update();
    if (match.mode.respawn === 0 && (match.phase === 'freeze' || match.buyTimeLeft > 0)) {
      for (const b of this.bots.values()) {
        if (b.bought || !b.c.alive || now < b.buyAt) continue;
        b.bought = true;
        botBuy(match, b.c, this.plan[b.c.team], b.sniper, b.taste);
        b.sniper = isSniper(b.c);
      }
    }
    const rest = match.mode.waves && match.phase === 'freeze';
    if ((match.phase !== 'live' && match.phase !== 'warmup' && !rest) || now < this.thinkAt) return;
    this.thinkAt = now + 0.25;
    for (const c of match.combatants) if (c.team === 'T' && c.alive && c.spottedUntil > now + 1) this.report(c);
    this.shareIntel();
    this.orders.update();
    this.study?.tick(this.toHaunt);
    if (match.mode.respawn > 0) {
      this.updateRoam();
      return;
    }
    if (match.mode.waves) return this.updateWaves();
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
    const bots = this.free('T');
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

    if (this.saveT(bots)) return;
    this.updateFake(bots, t);
    const routed = bots.filter((b) => b.order.kind === 'route' && !this.fakers.has(b.c.id));
    if (!this.executing) {
      const staged = routed.filter((b) => b.arrived);
      const contact = match.combatants.some((c) => c.team === 'T' && !c.alive);
      const all = routed.length > 0 && staged.length === routed.length;
      const late = match.timeLeft < Math.min(48, match.mode.roundTime * 0.42);
      if (this.utilUntil > 0) {
        // Granaty przed wejściem: chwila na dym i flash, potem wszyscy naraz.
        if (match.now < this.utilUntil && !late) this.softenSite(staged, site);
        if (match.now > this.utilUntil || late || (match.now > this.utilUntil - 1.8 && !staged.some((b) => b.busy))) this.breach(routed);
      } else if (t > this.executeTime + 14 || late || (t > this.executeTime && (all || contact)) || (contact && staged.length >= 2 && t > this.executeTime * 0.6)) {
        if (late || this.strategy.executeAt[1] < 5 || !staged.length) this.breach(routed);
        else this.utilUntil = match.now + 3;
      }
    }
    if (this.executing) {
      this.throwSupport(bots, 'T', site);
      this.burnCorners(bots, site);
    }
    // Zmiana site’u, gdy atak się załamał, a czas pozwala.
    const carrier = bomb.carrier;
    if (this.executing && !this.switched && match.map.siteIds.length > 1 && bots.length <= 3 && match.timeLeft > 50 && carrier && !carrier.human && rng.chance(0.03)) {
      const seen = this.enemiesNear(site);
      if (seen >= 2 && match.siteAt(carrier.body.pos) === null) {
        this.switched = true;
        const other = this.match.map.siteIds.find((s) => s !== site) ?? site;
        this.strategy = match.map.tactics.strategies.find((s) => s.site === other) ?? this.strategy;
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
      this.flushOut(b);
      if (this.fakers.has(b.c.id)) continue;
      if (b.lost) {
        this.goSite(b, site);
        continue;
      }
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

  /** Wejście: przodem najbliższy z karabinem, za nim kolejni w odstępie na odwet, na końcu snajper i bomba. */
  private breach(routed: Bot[]): void {
    const { match } = this;
    this.executing = true;
    const rank = (b: Bot): number => {
      const o = b.order;
      const next = o.kind === 'route' ? o.points[Math.min(o.index + 1, o.points.length - 1)] : b.c.body.pos;
      return b.c.body.pos.distanceTo(next) + (b.c.arms.c4 ? 30 : 0) + (b.sniper ? 15 : 0) - b.nerve * 3;
    };
    routed.sort((p, q) => rank(p) - rank(q)).forEach((b, i) => (b.goAt = match.now + i * 0.3));
  }

  /** Dymy i flashe z miejsca zbiórki na bombsite. */
  private softenSite(staged: Bot[], site: SiteId): void {
    const { match } = this;
    const goal = match.map.plantSpots[site][0];
    for (const n of match.map.nades) {
      if (n.team === 'CT' || (n.site ?? site) !== site || n.to.distanceTo(goal) > 22 || (this.nadeUse.get(n.id) ?? 0) >= (n.kind ? 1 : 2)) continue;
      for (const b of staged) {
        const d = b.c.body.pos.distanceTo(n.to);
        if (b.busy || d < 9 || d > 32 || !match.rng.chance(0.5 * b.diff.nadeChance)) continue;
        const kind = n.kind ? (b.canNade(n.kind) ? n.kind : null) : b.canNade('smoke') ? 'smoke' : this.flashOrHe(b);
        if (kind && this.throwCounted(b, kind, n.to, n.id)) break;
      }
    }
  }

  /** Pozorowany atak: hałas i granaty na drugim bombsite’cie, potem powrót do właściwego. */
  private updateFake(bots: Bot[], t: number): void {
    if (!this.fakers.size || !this.fakeSite) return;
    const { match, fakeSite } = this;
    for (const b of bots) {
      if (!this.fakers.has(b.c.id)) continue;
      const o = b.order;
      if (this.executing && t > this.executeTime + 5 && !b.busy) {
        this.fakers.delete(b.c.id);
        this.joinRoute(b, this.strategy.routes, this.strategy.site);
        continue;
      }
      if (t < this.fakeAt || o.kind !== 'route') continue;
      if (o.hold < o.points.length - 2) {
        o.hold = o.points.length - 2;
        b.arrived = false;
      }
      const to = match.map.plantSpots[fakeSite][0];
      if (b.busy || b.c.body.pos.distanceTo(to) > 34 || !match.rng.chance(0.4)) continue;
      const kind = (['decoy', 'flash', 'smoke', 'he'] as const).find((k) => b.canNade(k));
      if (kind) b.throwAt(kind, to);
    }
  }

  /** Beznadziejna końcówka bez bomby: lepiej donieść karabin do następnej rundy. */
  private saveT(bots: Bot[]): boolean {
    const { match } = this;
    const ct = match.aliveCount('CT');
    const key = `T${bots.length}:${ct}`;
    if (key !== this.saveKeyT) {
      this.saveKeyT = key;
      const decisive = match.score.CT >= match.roundsToWin - 1 || match.round === match.mode.half;
      const worth = bots.some((b) => b.c.arms.primary && GUNS[b.c.arms.primary.id].price > 2500);
      this.savingT = !decisive && worth && ct - bots.length >= 3 && match.aliveCount('T') === bots.length && (this.savingT || match.rng.chance(0.55));
      if (this.savingT) this.comms.say(bots[0], 'save');
    }
    if (!this.savingT) return false;
    for (const b of bots) {
      if (b.order.kind === 'goto' && !b.lost) continue;
      const home = match.rng.pick(match.map.spawns.T).pos;
      b.setOrder({ kind: 'goto', pos: home.clone(), look: null, quiet: true });
    }
    return true;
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

  /** Granaty z opisu mapy: rzuca stojący blisko bot, który ma właściwy. T przy wejściu na `site`, CT gdy rywale na niego napierają. */
  private throwSupport(bots: Bot[], team: Team, site: SiteId): void {
    const { match } = this;
    for (const n of match.map.nades) {
      if ((n.team ?? 'T') !== team || (n.site ?? site) !== site || (this.nadeUse.get(n.id) ?? 0) >= (n.kind ? 1 : 2)) continue;
      for (const b of bots) {
        if (b.c.body.pos.distanceTo(n.from) > 4.5 || !match.rng.chance(0.6 * b.diff.nadeChance)) continue;
        const kind = n.kind ? (b.canNade(n.kind) ? n.kind : null) : b.canNade('smoke') && match.rng.chance(0.5) ? 'smoke' : this.flashOrHe(b);
        if (kind && this.throwCounted(b, kind, n.to, n.id)) break;
      }
    }
  }

  /** Pierwsze sekundy rundy: obrońca rzuca na trasę, którą może iść rywal. Miejsce zna z mapy, nie z podglądu. */
  private openers(bots: Bot[]): void {
    const { match } = this;
    const { rng, map } = match;
    const t = match.now - match.liveStart;
    if (t < 4 || t > 20 || (this.nadeUse.get('open') ?? 0) >= 3) return;
    for (const b of bots) {
      if (b.busy || !b.arrived || !rng.chance(0.09 * b.diff.nadeChance)) continue;
      const here = b.c.body.pos;
      const lanes: Vector3[] = [];
      for (const s of map.tactics.strategies)
        for (const r of s.routes) {
          const p = map.routes[r][map.tactics.staging[r] ?? 1];
          const d = p.distanceTo(here);
          if (d > 11 && d < 30) lanes.push(p);
        }
      const kind = (['smoke', 'he', 'molotov', 'flash'] as const).find((k) => b.canNade(k) && rng.chance(0.6));
      if (lanes.length && kind && this.throwCounted(b, kind, rng.pick(lanes), 'open')) return;
    }
  }

  /** Atakujący wie o obrońcy za rogiem: flash albo HE, zanim ktoś wyjdzie. */
  private flushOut(b: Bot): void {
    const { match } = this;
    const ct = b.contact;
    if (!ct || b.busy) return;
    const age = match.now - ct.time;
    const d = ct.pos.distanceTo(b.c.body.pos);
    if (age < 0.4 || age > 4 || d < 8 || d > 27 || !match.rng.chance(0.12 * b.diff.nadeChance)) return;
    const kind = this.flashOrHe(b, age < 1.5) ?? (b.canNade('molotov') && !match.grenades.fireAt(ct.pos, 2) ? 'molotov' : null);
    // Za własnym flashem się wychodzi, inaczej rywal zdąży odzyskać wzrok.
    if (kind && b.throwAt(kind, ct.pos) && kind === 'flash' && d < 20 && match.rng.chance(0.3 + 0.5 * b.nerve)) b.swing(ct.pos, 3, 2.5);
  }

  /** Rzut z limitem na rundę; nieudane szukanie kąta oddaje miejsce następnym. */
  private throwCounted(b: Bot, kind: NadeId, to: Vector3, key: string): boolean {
    const { nadeUse } = this;
    if (!b.throwAt(kind, to, () => nadeUse.set(key, (nadeUse.get(key) ?? 1) - 1))) return false;
    nadeUse.set(key, (nadeUse.get(key) ?? 0) + 1);
    return true;
  }

  private readonly toHaunt = (b: Bot, kind: NadeId, to: Vector3): boolean => b.throwAt(kind, to);

  /** Boty, którymi rządzi plan drużyny: bez rozkazów gracza i bez rywala na tropie. */
  private free(team: Team): Bot[] {
    return this.alive(team).filter((b) => !this.orders.has(b) && b !== this.study?.hunter);
  }

  /** `fresh` — miejsce wroga jest pewne; HE rzucony po starym śladzie zwykle wybucha w pustym miejscu. */
  private flashOrHe(b: Bot, fresh = true): 'flash' | 'he' | null {
    const he = fresh && b.canNade('he');
    if (he && (!b.canNade('flash') || this.match.rng.chance(0.4))) return 'he';
    return b.canNade('flash') ? 'flash' : null;
  }

  /** Koktajl w typową pozycję obrońcy tuż przed wejściem na bombsite. */
  private burnCorners(bots: Bot[], site: SiteId): void {
    const { match } = this;
    if ((this.nadeUse.get('fire') ?? 0) >= 2) return;
    for (const b of bots) {
      if (b.busy || !b.canNade('molotov') || !match.rng.chance(0.35 * b.diff.nadeChance)) continue;
      const here = b.c.body.pos;
      const spots = match.map.spots.filter((s) => {
        const d = s.pos.distanceTo(here);
        return s.area === site && s.use.includes('hold') && d > 8 && d < 21 && !match.grenades.fireAt(s.pos, 1.5);
      });
      if (spots.length && this.throwCounted(b, 'molotov', match.rng.pick(spots).pos, 'fire')) return;
    }
  }

  private updatePostPlant(): void {
    const { match } = this;
    const defusing = match.combatants.find((c) => c.team === 'CT' && c.defusing > 0);
    const bots = this.free('T');
    const left = match.bomb.explodeAt - match.now;
    const at = v.copy(match.bomb.pos).setY(match.bomb.pos.y + 0.8).clone();
    for (const b of bots) {
      if (!defusing && (this.fleeing.has(b) || left < this.escapeTime(b))) {
        // Kto akurat walczy, dokończy i dopiero pobiegnie; na stanowisko już nie wraca.
        if (!b.busy) this.runAway(b);
        continue;
      }
      if (defusing && !b.busy && match.defuseTime(defusing) - defusing.defusing > 1.6 && this.delayDefuse(b)) continue;
      if (defusing && b.c.body.pos.distanceTo(match.bomb.pos) < 32) {
        // Kto widzi bombę ze swojego stanowiska, strzela stamtąd; reszta musi podejść.
        if (!b.target && match.world.clear(e1.copy(b.c.body.pos).setY(b.c.body.pos.y + 1.6), at, SOLID_SIGHT)) {
          b.hear(defusing.body.pos, true, 0.3);
          b.glance(at, 1.5);
        } else if (b.order.kind !== 'goto' && !b.target) {
          b.setOrder({ kind: 'goto', pos: match.bomb.pos.clone(), look: match.bomb.pos.clone(), quiet: false });
          b.hear(defusing.body.pos, true, 0.5);
        }
      } else if (!defusing && (b.order.kind !== 'hold' || b.lost || this.stale(b, 9, 16))) this.giveSpot(b, match.bomb.site!, 'post');
    }
  }

  /** Czy bot stoi już dość długo i pora zmienić stanowisko; w małych trybach dzieje się to znacznie częściej. */
  private stale(b: Bot, min: number, max: number): boolean {
    const { match } = this;
    if (b.busy || !b.arrived || (b.contact && match.now - b.contact.time < 3)) return false;
    const at = this.shiftAt.get(b.c.id);
    if (at === undefined) {
      const k = match.mode.teamSize <= 2 ? 1 : 2.4;
      this.shiftAt.set(b.c.id, match.now + match.rng.range(min * k, max * k));
      return false;
    }
    if (match.now < at) return false;
    this.shiftAt.delete(b.c.id);
    return true;
  }

  /** Słychać rozbrajanie: ogień na bombę, a w ostateczności HE. */
  private delayDefuse(b: Bot): boolean {
    const { match } = this;
    const at = match.bomb.pos;
    if (match.grenades.fireAt(at, 0.4) || b.c.body.pos.distanceTo(at) > 24) return false;
    const doused = match.grenades.smokeDensityAt(v.copy(at).setY(at.y + 0.35)) > 0.3;
    if (!doused && b.throwAt('molotov', at)) return true;
    return match.rng.chance(0.4 * b.diff.nadeChance) && b.throwAt('he', at);
  }

  // --- antyterroryści ---------------------------------------------------------------------

  /** Bombsite oddany atakującym: obrońcy cofają się i odbijają go razem, zamiast ginąć po jednym. */
  private ceded: SiteId | null = null;
  private cededUntil = 0;
  /** Decyzja zapada raz na każdą liczebność, a nie co tick. */
  private cedeKey = '';

  private shouldCede(hot: SiteId, attackers: number, bots: Bot[]): boolean {
    const { match } = this;
    const near = bots.filter((b) => this.areaOf(b.c.body.pos) === hot);
    const key = `${hot}${attackers}:${near.length}`;
    if (key === this.cedeKey) return false;
    this.cedeKey = key;
    // Z graczem na bombsite'cie nikt go nie zostawia, a na małej mapie nie ma dokąd się cofnąć.
    if (match.map.siteIds.length < 2 || this.humansIn('CT').some((c) => this.areaOf(c.body.pos) === hot)) return false;
    // Oddany bombsite to zwykle przegrana runda, więc doświadczony obrońca wycofuje się dopiero sam na czterech.
    const { discipline } = (near[0] ?? bots[0]).diff;
    return attackers - near.length >= (near.length && discipline > 0.5 ? 3 : 2) && match.rng.chance(0.32 - 0.1 * discipline);
  }

  private cede(site: SiteId, bots: Bot[]): void {
    const { match } = this;
    this.ceded = site;
    this.cededUntil = match.now + match.rng.range(16, 24);
    this.retake = false;
    const look = match.map.plantSpots[site][0].clone();
    look.y += 1.5;
    for (const b of bots) {
      if (b.c.body.pos.distanceTo(look) > 24) this.sendRetake(b, site);
      else b.setOrder({ kind: 'goto', pos: match.map.spawns.CT[b.c.id % match.map.spawns.CT.length].pos.clone(), look, quiet: false });
    }
  }

  private updateDefence(): void {
    const { match } = this;
    const now = match.now;
    const bots = this.free('CT');
    if (!bots.length) return;
    this.sightings = this.sightings.filter((s) => now - s.time < 9 && match.combatants[s.id].alive);
    const small = match.mode.teamSize <= 2;
    const count: Record<Area, number> = { A: 0, B: 0, MID: 0 };
    for (const s of this.sightings) count[s.site]++;
    this.openers(bots);

    for (const b of bots) {
      // Granat w stronę podchodzących rywali.
      const ct = b.contact;
      if (ct && !b.busy && b.arrived && now - ct.time < 1.5) {
        const d = ct.pos.distanceTo(b.c.body.pos);
        if (d > 9 && d < 27 && match.rng.chance(0.3 * b.diff.nadeChance)) {
          // Kilku rywali naraz zatrzymuje ogień, pojedynczego — HE albo flash.
          const push = this.sightings.filter((s) => now - s.time < 3).length >= 2;
          const kind =
            push && b.canNade('molotov') && !match.grenades.fireAt(ct.pos, 2) ? 'molotov'
            : b.canNade('he') ? 'he'
            : b.canNade('flash') ? 'flash'
            : b.canNade('smoke') ? 'smoke'
            : b.canNade('molotov') ? 'molotov'
            : null;
          if (kind) b.throwAt(kind, ct.pos);
        }
      }
      const o = b.order;
      if (this.ceded && o.kind === 'goto' && !b.lost) continue;
      if (o.kind === 'goto' && !b.lost) {
        // Wypad: po dojściu chwila nasłuchu i z powrotem.
        const until = this.shiftAt.get(b.c.id) ?? 0;
        if (b.arrived && until > now + 3.6) this.shiftAt.set(b.c.id, now + match.rng.range(1.5, 3.5));
        if (now < until) continue;
        this.shiftAt.delete(b.c.id);
        if (small && this.prowl(b, true)) continue;
      }
      if (o.kind !== 'hold' || b.lost) this.giveSpot(b, this.homeArea.get(b.c.id) ?? 'MID', 'hold');
      else if (this.stale(b, 8, 14)) {
        // Zmiana stanowiska; w małej drużynie coraz częściej wyjście na spotkanie rywala.
        const age = (now - match.liveStart) / match.mode.roundTime;
        const alone = bots.length === 1;
        if (small && (alone || !bots.some((x) => x !== b && x.order.kind === 'goto')) && match.rng.chance(alone ? 0.35 + age : age * 0.5) && this.prowl(b, true)) continue;
        this.giveSpot(b, small ? match.rng.pick(match.rng.pick(match.map.tactics.defence)) : (this.homeArea.get(b.c.id) ?? 'MID'), 'hold');
      }
      if (match.bomb.state === 'dropped' && !this.bombSeen && !b.busy) this.lookForBomb(b);
    }

    // Rotacja: przewaga wrogów po jednej stronie ściąga obrońców z pozostałych stref.
    // Gracz wskazał bombsite: drużyna trzyma się rozkazu, póki nie ma wyraźnego ataku gdzie indziej.
    const ordered = this.orders.site.CT;
    if (ordered && count[ordered === 'A' ? 'B' : 'A'] < 3) return;
    const hot: SiteId | null = count.A >= 2 && count.A > count.B ? 'A' : count.B >= 2 && count.B > count.A ? 'B' : null;
    if (this.ceded) {
      if (now < this.cededUntil && match.bomb.state !== 'dropped') return;
      this.ceded = null;
      for (const b of bots) if (b.order.kind === 'goto') this.giveSpot(b, this.homeArea.get(b.c.id) ?? 'MID', 'hold');
    }
    if (hot) this.throwSupport(bots, 'CT', hot);
    if (hot && count[hot] >= 3 && this.shouldCede(hot, count[hot], bots)) return this.cede(hot, bots);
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

  /** Wypad na trasę rywala: zadziorne zajęcie kąta na początku rundy albo szukanie go w małych trybach. */
  private prowl(b: Bot, hunt: boolean): boolean {
    const { match } = this;
    const { rng } = match;
    const { strategies, staging } = match.map.tactics;
    const area = this.homeArea.get(b.c.id);
    const list = strategies.filter((s) => hunt || s.site === area);
    if (!list.length) return false;
    const name = rng.pick(rng.pick(list).routes);
    const points = match.map.routes[name];
    const stage = staging[name] ?? 1;
    // Im później, tym dalej w stronę rywala.
    const age = (match.now - match.liveStart) / match.mode.roundTime;
    const i = Math.max(1, Math.min(points.length - 1, stage + 1 - (hunt ? Math.round(age * 2 + rng.next()) : 0)));
    const to = points[Math.max(0, i - 1)].clone();
    to.y += 1.5;
    this.shiftAt.set(b.c.id, match.now + (hunt ? rng.range(10, 15) : rng.range(14, 22)));
    b.setOrder({ kind: 'goto', pos: points[i].clone(), look: to, quiet: hunt && rng.chance(0.4) });
    return true;
  }

  private bombSeen = false;
  /** Upuszczona bomba w polu widzenia: warto powiedzieć reszcie. */
  private lookForBomb(b: Bot): void {
    const { match } = this;
    const p = b.c.body.pos;
    const q = match.bomb.pos;
    const d = q.distanceTo(p);
    if (d > 32 || (-Math.sin(b.c.yaw) * (q.x - p.x) - Math.cos(b.c.yaw) * (q.z - p.z)) / d < 0.6) return;
    if (match.world.clear(e1.copy(p).setY(p.y + 1.6), v.copy(q).setY(q.y + 0.25), SOLID_SIGHT)) this.bombSeen = this.comms.say(b, 'bombDown', q);
  }

  private sendRetake(b: Bot, site = this.match.bomb.site!): void {
    const spots = this.match.map.plantSpots[site];
    const p = this.match.rng.pick(spots).clone();
    const look = this.match.rng.pick(this.match.map.spots.filter((s) => s.area === site && s.use.includes('post'))).pos.clone();
    look.y += 1.5;
    this.fleeing.delete(b);
    b.setOrder({ kind: 'goto', pos: p, look, quiet: false, gather: this.retake ? undefined : GATHER } satisfies Order);
  }

  /** Odbijamy razem: kto pierwszy, czeka przed bombsite’em, aż dojdzie reszta albo skończy się zapas czasu. */
  private gather(bots: Bot[], left: number): void {
    const { match } = this;
    if (this.retake) return;
    const at = match.bomb.pos;
    let ready = 0;
    let fight = false;
    let need = Infinity;
    for (const b of bots) {
      const d = b.c.body.pos.distanceTo(at);
      if (b.waiting || d < 11) ready++;
      if (b.target && d < 22) fight = true;
      need = Math.min(need, match.defuseTime(b.c));
    }
    const spare = left - need - 5;
    const human = this.humansIn('CT').some((c) => c.body.pos.distanceTo(at) < 14);
    if (ready < bots.length && spare > 8 && !fight && !human && !(ready >= 3 && spare < 16)) return;
    this.retake = true;
    for (const b of bots) if (b.order.kind === 'goto') b.order.gather = undefined;
  }

  private updateRetake(): void {
    const { match } = this;
    const bots = this.free('CT');
    if (!bots.length) return;
    const b0 = match.bomb;
    const left = b0.explodeAt - match.now;
    this.gather(bots, left);
    const humanDefusing = this.humansIn('CT').some((c) => c.defusing > 0);

    if (humanDefusing) {
      if (this.defuser) {
        this.sendRetake(this.defuser);
        this.defuser = null;
      }
    } else if (!this.defuser || this.defuser.c.defusing === 0) {
      // Rozbraja ten, kto skończy najszybciej. Zmiana w biegu tylko wtedy, gdy ktoś ma wyraźnie bliżej.
      const old = this.defuser?.c.alive && bots.includes(this.defuser) ? this.defuser : null;
      let best = old ? this.defuseNeed(old) - 1.5 : Infinity;
      this.defuser = old;
      for (const b of bots) {
        const need = this.defuseNeed(b);
        if (need >= best) continue;
        best = need;
        this.defuser = b;
      }
      if (old && this.defuser !== old && old.order.kind === 'defuse') this.sendRetake(old);
    }
    const alone = match.aliveCount('T') === 0;
    if (this.shouldSave(bots)) {
      for (const b of bots) if (b.c.defusing === 0) this.runAway(b);
      return;
    }
    const hopeless = !humanDefusing && !match.mode.noShop && this.defuser !== null && this.defuser.c.defusing === 0 && left < this.defuseNeed(this.defuser) - 0.3;
    for (const b of bots) {
      const d = b.c.body.pos.distanceTo(b0.pos);
      // Nikt już nie zdąży: ratujemy sprzęt. Dopóki jest szansa, reszta osłania rozbrajającego.
      if (hopeless && b.c.defusing === 0) {
        this.runAway(b);
        continue;
      }
      // Zwrot akcji: jednak jest po co wracać.
      if (this.fleeing.has(b)) this.sendRetake(b);
      if (b === this.defuser) {
        const quiet = alone || left < match.defuseTime(b.c) + 7 || !b.contact || match.now - b.contact.time > 2.2;
        if (d < 14 && quiet && this.retake) {
          if (b.order.kind !== 'defuse') b.setOrder({ kind: 'defuse' });
        } else if (b.order.kind !== 'goto' && b.order.kind !== 'defuse') this.sendRetake(b);
        else if (b.order.kind === 'defuse' && !quiet && b.c.defusing === 0) this.sendRetake(b);
      } else if (b.order.kind === 'goto' && b.arrived && this.retake) this.giveSpot(b, b0.site!, 'post');
      else if (b.lost || (b.order.kind !== 'goto' && !(b.order.kind === 'hold' && b.order.spot.area === b0.site && this.retake))) this.sendRetake(b);
      // W odbijaniu granaty są darmowe i nic nie przechodzi do następnej rundy, więc lecą na wejście.
      if (!b.busy && d > 10 && d < (match.mode.noShop ? 32 : 26) && match.rng.chance((match.mode.noShop ? 0.5 : 0.09) * b.diff.nadeChance)) {
        v.copy(b0.pos);
        e1.copy(b.c.body.pos);
        e1.y += 1.6;
        const kind = this.flashOrHe(b);
        const hidden = !match.world.clear(e1, v.setY(v.y + 1), SOLID_SIGHT);
        if (kind && hidden) b.throwAt(kind, b0.pos);
        // Dym na bombę osłania rozbrojenie i gasi ogień rywali.
        else if (b !== this.defuser && b.canNade('smoke')) b.throwAt('smoke', b0.pos);
        else if (b.canNade('molotov')) {
          const post = match.map.spots.filter((s) => s.area === b0.site && s.use.includes('post') && s.pos.distanceTo(b0.pos) > 6);
          if (post.length) b.throwAt('molotov', match.rng.pick(post).pos);
        }
      }
    }
  }

  /** Przegrana przewaga liczebna + droga broń = „save”. Nigdy, gdy walczy z nimi gracz albo runda decyduje o meczu lub połowie. */
  private shouldSave(bots: Bot[]): boolean {
    const { match } = this;
    // Bez sklepu broń i tak przepada z końcem rundy.
    if (match.mode.noShop) return false;
    const t = match.aliveCount('T');
    const key = `${bots.length}:${t}`;
    if (key === this.savingKey) return this.saving;
    this.savingKey = key;
    const behind = t - bots.length;
    const decisive = match.score.T >= match.roundsToWin - 1 || match.round === match.mode.half;
    const worth = bots.some((b) => b.c.arms.primary && GUNS[b.c.arms.primary.id].price > 2000);
    if (decisive || !worth || behind < 2 || this.humansIn('CT').length) this.saving = false;
    else if (!this.saving && match.rng.chance(behind >= 3 ? 0.85 : 0.5)) {
      this.saving = true;
      this.comms.say(bots[0], 'save');
    }
    return this.saving;
  }

  /** Ile metrów drogi ma stąd do bomby; dalej, niż sięga fala, liczy się przybliżenie. */
  private wayToBomb(b: Bot): number {
    const path = this.match.blastField().pathTo(b.c.body.pos);
    return Number.isFinite(path) ? path : Math.max(BLAST_REACH, b.c.body.pos.distanceTo(this.match.bomb.pos) * 1.2);
  }

  /** Za ile sekund skończyłby rozbrajać, gdyby teraz do niego ruszył. */
  private defuseNeed(b: Bot): number {
    return this.match.defuseTime(b.c) - b.c.defusing + Math.max(0, this.wayToBomb(b) - 1) / RUN;
  }

  /** Ile sekund przed wybuchem trzeba ruszyć, żeby fala już nie sięgnęła. */
  private escapeTime(b: Bot): number {
    return Math.max(0, BLAST_REACH - this.wayToBomb(b)) / RUN + 2;
  }

  /** Ucieczka tam, gdzie fala bomby nie dochodzi albo dociera najsłabsza. */
  private runAway(b: Bot): void {
    if (this.fleeing.has(b) && b.order.kind === 'goto') return;
    this.fleeing.add(b);
    const { match } = this;
    const { bomb } = match;
    const to = match.blastField().refuge(b.c.body.pos, Math.max(8, (bomb.explodeAt - match.now) * RUN), new Vector3());
    // Schowany ogląda się na bombsite, z którego może ktoś wybiec.
    b.setOrder({ kind: 'goto', pos: to, look: bomb.pos.clone().setY(bomb.pos.y + 1.5), quiet: false });
  }
}
