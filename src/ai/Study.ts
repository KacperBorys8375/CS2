/**
 * Pamięć botów o graczu w trakcie meczu: zapisują, skąd zabija, a w następnych rundach zaglądają tam, wrzucają granaty
 * i ustawiają pod to plan. Wiedzą tylko to, co wynika z poprzednich rund; czy gracz tam jest, muszą sprawdzić sami.
 * Tu mieszka też rywal: jego charakter i pościg po odwet.
 */
import { Vector3 } from 'three';
import { calloutAt, type Area, type SiteId } from '../map/MapData';
import { SOLID_SIGHT } from '../physics/CollisionWorld';
import type { Combatant } from '../state/Combatant';
import { fade, habitKey, note, sure, type Haunt } from '../state/Habits';
import type { Match } from '../state/Match';
import { TRAITS, type Memory } from '../state/Rival';
import { isGun, type NadeId } from '../weapons/WeaponDefs';
import type { Bot } from './Bot';
import type { BotDirector } from './BotDirector';
import { mixDifficulty } from './Difficulty';

/** Najwyżej tyle miejsc trzyma w głowie jeden bot. */
const MARKS = 5;
/** Śmierć gracza zdradza jego miejsce słabiej niż jego celny strzał. */
const DEATH_WEIGHT = 0.7;
const NADES_PER_ROUND = 2;
/** Pościg: tyle trwa, z tak daleka rusza i tyle odpoczywa. */
const HUNT_TIME = 7;
const HUNT_RANGE = 42;
const HUNT_REST = 9;

const from = new Vector3();
const to = new Vector3();

export class Study {
  /** Rywal na tropie; dowódca nie daje mu wtedy innych zadań. */
  hunter: Bot | null = null;
  /** Miejsce, o którym rywal powie graczowi na początku rundy; pusty napis = nic pewnego. */
  hint = '';
  private known: Haunt[] = [];
  private thrown = 0;
  private readonly used = new Set<Haunt>();
  private huntUntil = 0;
  private restUntil = 0;
  /** Rywal zginął od gracza i jeszcze nie oddał. */
  private angry = false;
  private readonly prey = new Vector3();

  constructor(private readonly match: Match, private readonly director: BotDirector, private readonly memory: Memory) {
    const { bus } = match;
    bus.on('kill', ({ victim, attacker, weapon }) => {
      const me = match.human;
      if (!me || !attacker || attacker.team === victim.team || match.phase !== 'live') return;
      // Granat i bomba nie mówią, gdzie stał rzucający.
      if (attacker === me && weapon !== 'bomb' && weapon !== 'fall' && isGun(weapon)) this.note(me, 1);
      else if (victim === me) this.note(me, DEATH_WEIGHT);
      if (victim === match.rival && attacker === me) this.angry = true;
      else if (victim === me && attacker === match.rival) this.angry = false;
    });
    bus.on('roundEnd', () => {
      const me = match.human;
      if (me) for (const t of ['live', 'post'] as const) fade(memory.habits, habitKey(match.map.id, me.team, t));
    });
  }

  private get time(): 'live' | 'post' {
    return this.match.bomb.state === 'planted' ? 'post' : 'live';
  }

  private note(me: Combatant, w: number): void {
    const { map } = this.match;
    const p = me.body.pos;
    note(this.memory.habits, habitKey(map.id, me.team, this.time), p, calloutAt(map, p.x, p.z), w);
  }

  /** Charakter rywala: nerwy, forma i to, w czym jest dobry. */
  shape(b: Bot): void {
    const r = this.memory.rival;
    if (!r || b.c !== this.match.rival) return;
    b.nerve = TRAITS[r.trait].nerve;
    Object.assign(b.diff, mixDifficulty(Math.min(3, b.level + r.form)));
    b.diff.memory = 1;
    if (r.trait === 'fox') b.diff.nadeChance = Math.min(1, b.diff.nadeChance * 1.6);
  }

  /** Czy rywal ma pierwszeństwo do snajperki. */
  sniper(b: Bot): boolean {
    return b.c === this.match.rival && this.memory.rival?.trait === 'sniper';
  }

  private foes(): Bot[] {
    const me = this.match.human;
    return me ? this.director.alive(me.team === 'T' ? 'CT' : 'T') : [];
  }

  /** Początek rundy albo chwila po podłożeniu bomby: każdy bot przypomina sobie część tego, co wie drużyna. */
  recall(fresh: boolean): void {
    const { match } = this;
    const { rng } = match;
    this.hunter = null;
    if (fresh) {
      this.thrown = 0;
      this.used.clear();
      this.restUntil = 0;
      this.hint = '';
    }
    const me = match.human;
    this.known = me ? [...(this.memory.habits[habitKey(match.map.id, me.team, this.time)] ?? [])].sort((a, b) => b.w - a.w).slice(0, 10) : [];
    for (const b of this.foes()) {
      b.marks.length = 0;
      for (const h of this.known) if (b.marks.length < MARKS && rng.chance(sure(h) * b.diff.memory)) b.marks.push(new Vector3(h.x, h.y + 1.5, h.z));
    }
    const top = this.known[0];
    if (fresh && top?.name && sure(top) > 0.55) this.hint = top.name;
  }

  /** Jaka część nawyków gracza przypada na obszar i ile w ogóle o nim wiadomo (0–1). */
  private share(area: Area): { part: number; trust: number } {
    let all = 0;
    let here = 0;
    for (const h of this.known) {
      const a = this.director.areaOf(from.set(h.x, h.y, h.z));
      if (!a) continue;
      all += sure(h);
      if (a === area) here += sure(h);
    }
    return { part: all ? here / all : 0, trust: Math.min(1, all / 2) };
  }

  private get sharp(): number {
    const list = this.foes();
    return list.length ? Math.max(...list.map((b) => b.diff.memory)) : 0;
  }

  /** Mnożnik chęci ataku na `site`: gdy gracz zwykle go broni, terroryści częściej wybierają drugi. */
  lean(site: SiteId): number {
    if (this.match.human?.team !== 'CT' || this.match.map.siteIds.length < 2) return 1;
    const { part, trust } = this.share(site);
    const other = this.share(site === 'A' ? 'B' : 'A').part;
    return 1 + 0.6 * (other - part) * trust * this.sharp;
  }

  /** Strona, którą gracz zwykle atakuje; obrona staje tam gęściej. null = nie wiadomo. */
  expected(): Area | null {
    if (this.match.human?.team !== 'T') return null;
    for (const a of ['A', 'B'] as const) {
      const { part, trust } = this.share(a);
      if (part > 0.6 && this.match.rng.chance(trust * this.sharp * 0.7)) return a;
    }
    return null;
  }

  tick(throwAt: (b: Bot, kind: NadeId, to: Vector3) => boolean): void {
    if (this.match.phase !== 'live') return;
    this.probe(throwAt);
    this.chase();
  }

  /** Granat w ulubione miejsce gracza, zanim ktoś się tam wychyli. Kto widzi, że nikogo nie ma, nie rzuca. */
  private probe(throwAt: (b: Bot, kind: NadeId, to: Vector3) => boolean): void {
    const { match } = this;
    const { rng } = match;
    if (this.thrown >= NADES_PER_ROUND || match.now - match.liveStart < 5) return;
    for (const b of this.foes()) {
      if (b.busy || b.c.defusing > 0 || b.c.planting > 0) continue;
      const here = b.c.body.pos;
      for (const h of this.known) {
        const d = Math.hypot(h.x - here.x, h.z - here.z);
        if (d < 9 || d > 26 || this.used.has(h) || sure(h) < 0.4 || !b.marks.some((m) => Math.hypot(m.x - h.x, m.z - h.z) < 0.5)) continue;
        if (!rng.chance(0.2 * b.diff.nadeChance * sure(h))) continue;
        to.set(h.x, h.y, h.z);
        from.copy(here).setY(here.y + 1.6);
        if (match.world.clear(from, to.setY(h.y + 1.4), SOLID_SIGHT)) continue;
        to.setY(h.y);
        const kind = (['molotov', 'he', 'flash'] as const).find((k) => b.canNade(k) && (k !== 'molotov' || !match.grenades.fireAt(to, 2)));
        if (!kind || !throwAt(b, kind, to.clone())) continue;
        this.used.add(h);
        this.thrown++;
        return;
      }
    }
  }

  /** Rywal, któremu gracz zalazł za skórę, rusza za nim, gdy tylko ktoś z drużyny go zobaczy. */
  private chase(): void {
    const { match, director } = this;
    const { now, human: me, rival } = match;
    const b = rival && !rival.human ? director.bots.get(rival.id) : undefined;
    if (!me || !b) return;
    const seen = me.alive && me.spottedUntil > now;
    if (this.hunter) {
      if (!b.c.alive) this.hunter = null;
      else if (!me.alive || now > this.huntUntil || b.lost || (b.arrived && !seen && !b.busy)) {
        this.hunter = null;
        this.restUntil = now + HUNT_REST;
        director.resume(b);
      } else if (seen && !b.busy && me.spottedPos.distanceTo(this.prey) > 3) this.track(b, me);
      return;
    }
    const eager = this.memory.rival?.trait === 'hunter' || this.angry;
    if (!eager || !seen || !b.c.alive || b.busy || b.c.arms.c4 || b.sniper || b.c.hp < 35 || now < this.restUntil || match.bomb.state === 'planted') return;
    if (director.orders.has(b) || me.spottedPos.distanceTo(b.c.body.pos) > HUNT_RANGE) return;
    this.hunter = b;
    this.huntUntil = now + HUNT_TIME;
    this.track(b, me);
  }

  private track(b: Bot, me: Combatant): void {
    this.prey.copy(me.spottedPos);
    const { nav } = this.match;
    const i = nav.nearest(this.prey.x, this.prey.z, this.prey.y);
    if (i >= 0) b.setOrder({ kind: 'goto', pos: nav.centerOf(i, new Vector3()), look: null, quiet: false });
  }
}

/** Czy w tym meczu boty mają się uczyć gracza: tylko rundy z bombą, w których dowodzi taktyka drużyny. */
export const studies = (match: Match): boolean => match.config.memory !== undefined && match.config.playerTeam !== null && match.rules.bomb;
