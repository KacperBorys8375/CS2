/**
 * Mecz sieciowy u gracza. Dla reszty gry wygląda jak zwykły `Match`, ale stan przychodzi z serwera:
 * własna postać jest przewidywana z wyprzedzeniem i korygowana, pozostali są odtwarzani z niewielkim opóźnieniem.
 */
import { Vector3 } from 'three';
import { Rng, clamp, wrapAngle } from '../engine/math';
import type { MapDef } from '../map/MapData';
import type { NavGrid } from '../map/NavGrid';
import { freshGun, type Combatant, type UserCmd } from '../state/Combatant';
import { denyGift, denyReason, unused, type ItemId } from '../state/Economy';
import type { GameEvents } from '../state/Events';
import { Match, type Drop } from '../state/Match';
import { HE_CLEAR, type Projectile } from '../weapons/Grenades';
import { isGun } from '../weapons/WeaponDefs';
import { bestWeapon, switchTo } from '../weapons/WeaponSystem';
import { Writer, type Reader } from './bytes';
import { MOTION, POS_SCALE, PUBLIC, SELF, YAW_FIELD, apply, readDelta } from './fields';
import {
  SNAP_EVERY, TICK, cmdSeed, readDrops, readEvent, readProjectiles, readWorld, readZones, writeCmd,
  type DropState, type EventName, type NetCmd, type ProjState, type WireEvent, type Zones,
} from './wire';
import type { NetMatchInit, RosterEntry } from './messages';

interface Frame {
  now: number;
  pub: Float64Array;
  drops: DropState[];
  projectiles: ProjState[];
  zones: Zones;
}

const PENDING_MAX = 96;
/** Dalej w przód nie zgadujemy ruchu innych zawodników (s): zdążą skręcić. */
const FORESEE_MAX = 0.2;
const SNAP_TIME = SNAP_EVERY * TICK;
/** Zwłoka odtwarzania pozostałych graczy: dwie migawki plus zapas na nierówne łącze. */
const DELAY_MIN = SNAP_TIME * 2;
const DELAY_MAX = 0.3;
/** Dalej niż tyle metrów między migawkami to odrodzenie, a nie bieg. */
const TELEPORT = 3;
/** Zdarzenia rundy obowiązują od razu; efekty innych graczy czekają, aż ich postać dojdzie do tej chwili. */
const AT_ONCE: ReadonlySet<EventName> = new Set<EventName>(['roundStart', 'roundLive', 'roundEnd', 'halfTime', 'matchEnd', 'bombPlanted', 'bombDefused', 'bombExploded']);

const v = new Vector3();
const w = new Vector3();

export class NetMatch extends Match {
  override readonly step = TICK;
  /** Wysyła gotową wiadomość do serwera. */
  onSend: (data: Uint8Array<ArrayBuffer>) => void = () => {};
  /** Pierwszy komplet stanu dotarł: wiadomo, gdzie stoję i dokąd patrzę. */
  onReady: () => void = () => {};
  /** Metry ostatniej korekty przewidywania — diagnostyka i testy. */
  correction = 0;
  /** Bieżąca zwłoka odtwarzania pozostałych (s). */
  delay = DELAY_MIN;

  protected readonly pub: Float64Array;
  private readonly own = new Float64Array(SELF.length);
  private frames: Frame[] = [];
  private latest: Frame | null = null;
  private fresh = false;
  private drops0: DropState[] = [];
  private proj0: ProjState[] = [];
  private zones0: Zones = { smokes: [], fires: [] };
  private queue: { at: number; e: WireEvent }[] = [];
  private urgent: WireEvent[] = [];
  private pending: NetCmd[] = [];
  private synced = false;
  private ack = 0;
  private depth = 1;
  /** O ile zegar moich komend wyprzedza serwer (s); zwykle zero, po zacięciu łącza kilka ticków. */
  private slip = 0;
  private buys: ItemId[] = [];
  private interp = -1;
  private interpPrev = -1;
  private offset = NaN;
  private jitter = 0;
  /** Zabici przeze mnie: giną od razu, choć ich odtwarzany obraz jest jeszcze sprzed strzału. */
  private readonly killedAt = new Map<number, number>();
  private readonly dropPool = new Map<number, Drop>();
  private readonly writer = new Writer();
  private readonly cmdRng = new Rng(1);

  /** `count` = numer ostatniej komendy tego połączenia. Musi rosnąć także po zmianie meczu, bo stary mecz wysyła komendy, dopóki nie przyjdzie nowy. */
  constructor(map: MapDef, nav: NavGrid, init: NetMatchInit, private readonly count: { seq: number } = { seq: 0 }, private readonly clock: () => number = () => performance.now() / 1000) {
    super(map, nav, { playerTeam: null, playerName: '', difficulty: init.difficulty, mode: init.mode, seed: 1, ceremony: true });
    this.pub = new Float64Array(this.combatants.length * PUBLIC.length);
    this.human = init.you === null ? null : (this.combatants[init.you] ?? null);
    if (this.human) this.human.human = true;
    this.grenades.remote = true;
    // Losowość u klienta dotyczy tylko efektów i przewidywania; ziarno podmienia każda komenda.
    this.rng = this.cmdRng;
  }

  get ready(): boolean {
    return this.latest !== null;
  }

  /** Stan pojawi się z pierwszą migawką. */
  override start(): void {}

  /** Imiona i opóźnienia; boty i ludzie zmieniają się miejscami w trakcie meczu. */
  setRoster(list: readonly RosterEntry[]): void {
    list.forEach((r, i) => {
      const c = this.combatants[i];
      if (!c) return;
      c.name = r.name;
      c.human = r.human;
      c.ping = r.human ? r.ping : undefined;
      c.loadout = r.loadout;
      c.pilot = r.pilot === null ? null : (this.combatants[r.pilot] ?? null);
    });
  }

  /** Serwer przełączył nas na inne ciało: następna migawka przyniesie jego pełny stan. */
  switchBody(id: number): void {
    const next = this.combatants[id];
    if (!next || next === this.human) return;
    this.human = next;
    next.human = true;
    this.own.fill(0);
    this.pending.length = 0;
    this.buys.length = 0;
    this.synced = false;
    this.fresh = false;
    this.viewOffset.set(0, 0, 0);
  }

  // --- odbiór ------------------------------------------------------------------

  /** Migawka z serwera (bez bajtu rodzaju). Różnice trzeba czytać wszystkie i po kolei. */
  receive(r: Reader): void {
    const now = r.f64();
    this.ack = r.u32();
    this.depth = r.u8();
    this.slip = r.i8() * TICK;
    r.u8();
    for (let i = 0; i < this.combatants.length; i++) readDelta(r, PUBLIC, this.pub, i * PUBLIC.length);
    if (this.human) readDelta(r, SELF, this.own, 0);
    if (r.u8()) readWorld(r, this);
    if (r.u8()) this.drops0 = readDrops(r);
    if (r.u8()) this.proj0 = readProjectiles(r);
    if (r.u8()) this.zones0 = readZones(r);
    const frame: Frame = { now, pub: this.pub.slice(), drops: this.drops0, projectiles: this.proj0, zones: this.zones0 };
    this.latest = frame;
    this.frames.push(frame);
    if (this.frames.length > 64) this.frames.splice(0, this.frames.length - 32);
    this.fresh = true;
    for (let n = r.u16(); n > 0; n--) this.sort(readEvent(r, this), now);
    this.measure(now);
  }

  private sort(e: WireEvent, now: number): void {
    if (e.type === 'roundStart') this.newRound();
    if (AT_ONCE.has(e.type) || this.aboutMe(e)) this.urgent.push(e);
    else {
      this.queue.push({ at: now, e });
      // Karta w tle nie rysuje klatek: stare efekty nie mogą się potem odegrać wszystkie naraz.
      if (this.queue.length > 400) this.queue.splice(0, 200);
    }
  }

  private aboutMe({ type, data }: WireEvent): boolean {
    const me = this.human;
    if (!me) return false;
    if (type === 'hurt' || type === 'kill') {
      const d = data as GameEvents['hurt'];
      return d.victim === me || d.attacker === me;
    }
    return 'who' in data && data.who === me;
  }

  /** Nowa runda: wszyscy stoją już na spawnach, więc stare klatki i efekty są nieważne. */
  private newRound(): void {
    this.queue.length = 0;
    this.frames = this.latest ? [this.latest] : [];
    this.interp = this.latest?.now ?? 0;
    this.killedAt.clear();
    this.dropPool.clear();
    this.grenades.clear();
    this.viewOffset.set(0, 0, 0);
  }

  /** Różnica zegarów i nierówność dostaw — z nich wynika bezpieczna zwłoka odtwarzania. */
  private measure(now: number): void {
    const o = now - this.clock();
    if (Number.isNaN(this.offset) || Math.abs(o - this.offset) > 1) {
      this.offset = o;
      this.jitter = 0;
      return;
    }
    const d = o - this.offset;
    this.offset += d * 0.05;
    this.jitter += (Math.abs(d) - this.jitter) * (Math.abs(d) > this.jitter ? 0.2 : 0.02);
    this.delay = clamp(DELAY_MIN + this.jitter * 2, DELAY_MIN, DELAY_MAX);
  }

  // --- tick ----------------------------------------------------------------------

  override tick(dt: number): void {
    if (!this.latest) return;
    if (this.fresh) this.reconcile();
    this.command(dt);
    this.advance(dt);
    this.grenades.mirror(this, this.current.zones.smokes, this.current.zones.fires);
    this.viewOffset.multiplyScalar(Math.exp(-dt * 14));
    // Serwer mówi, ile komend ma w zapasie; pilnujemy, żeby zawsze czekała co najmniej jedna.
    this.pace = this.depth === 0 ? 1.04 : this.depth > 2 ? 0.97 : 1;
  }

  /** Przyjmuje stan własnej postaci z serwera i powtarza na nim komendy, których serwer jeszcze nie widział. */
  private reconcile(): void {
    this.fresh = false;
    const { latest: f, human: me } = this;
    if (!f) return;
    this.pending = this.pending.filter((p) => p.seq > this.ack);
    if (me) {
      const wasAlive = me.alive;
      const at = me.id * PUBLIC.length;
      v.copy(me.body.pos);
      apply(PUBLIC, me, f.pub, at, MOTION);
      if (!this.synced) {
        me.yaw = f.pub[at + YAW_FIELD] / PUBLIC[YAW_FIELD].scale;
        me.pitch = f.pub[at + YAW_FIELD - 1] / PUBLIC[YAW_FIELD - 1].scale;
      }
      const { yaw, pitch } = me;
      apply(SELF, me, this.own, 0);
      // Paragony prowadzi serwer; tu narastałyby przy każdym odtworzeniu zakupów.
      me.receipts.length = 0;
      if (me.alive) {
        this.bus.muted = true;
        for (const p of this.pending) this.predict(me, p, true);
        // Zakup kliknięty przed chwilą jedzie dopiero z następną komendą.
        for (const id of this.buys) super.buy(me, id);
        this.bus.muted = false;
        this.correction = v.distanceTo(me.body.pos);
        if (wasAlive && this.correction < 1.5) this.viewOffset.add(v.sub(me.body.pos));
        else this.viewOffset.set(0, 0, 0);
      }
      me.yaw = yaw;
      me.pitch = pitch;
      this.now = this.execTime(this.pending.length - 1);
    }
    if (!this.synced) {
      this.synced = true;
      this.onReady();
    }
    const list = this.urgent;
    this.urgent = [];
    for (const e of list) this.deliver(e);
  }

  /** Czas na zegarze moich komend, w którym serwer wykona `i`-tą oczekującą. */
  private execTime(i: number): number {
    return this.latest!.now + this.slip + (i + 1) * TICK;
  }

  /** Gdzie zawodnik będzie na serwerze po `ahead` sekundach od ostatniej migawki. Na ekranie widać go z opóźnieniem, więc odpychanie od tamtego miejsca szarpało obrazem. */
  private foresee(c: Combatant, ahead: number, out: Vector3): Vector3 {
    const { pub } = this.latest!;
    const at = c.id * PUBLIC.length;
    const t = Math.min(ahead, FORESEE_MAX) / POS_SCALE;
    return out.set(pub[at] / POS_SCALE + pub[at + MOTION] * t, pub[at + 1] / POS_SCALE, pub[at + 2] / POS_SCALE + pub[at + MOTION + 2] * t);
  }

  private predict(me: Combatant, p: NetCmd, again: boolean): void {
    const i = this.pending.indexOf(p);
    this.now = this.execTime(i);
    this.cmdRng.reseed(cmdSeed(me.id, p.seq));
    me.prevPos.copy(me.body.pos);
    me.prevHeight = me.body.height;
    if (again) for (const id of p.buys) super.buy(me, id);
    const holes = this.grenades.holes.length;
    this.runCommand(me, p.cmd, TICK, this.phase === 'freeze' && this.now - this.slip < this.phaseEnd);
    if (again) this.grenades.holes.length = Math.min(holes, this.grenades.holes.length);
    for (const o of this.combatants) if (o !== me && o.alive) this.pushApart(me, o, false, this.foresee(o, (i + 1) * TICK, w));
  }

  private command(dt: number): void {
    const me = this.human;
    if (!me) {
      this.now = this.interp < 0 ? this.latest!.now : this.interp + dt;
      return;
    }
    const h = this.humanCmd;
    const cmd: UserCmd = { ...h, yaw: Math.fround(wrapAngle(h.yaw)), pitch: Math.fround(h.pitch) };
    h.select = null;
    h.drop = false;
    const net: NetCmd = { seq: ++this.count.seq, body: me.id, cmd, buys: this.buys, view: this.interpPrev + (this.interp - this.interpPrev) * this.viewAlpha };
    this.buys = [];
    this.pending.push(net);
    if (this.pending.length > PENDING_MAX) this.pending.shift();
    this.writer.reset();
    writeCmd(this.writer, net);
    this.onSend(this.writer.done());
    if (me.alive) this.predict(me, net, false);
    else this.now = this.execTime(this.pending.length - 1);
  }

  // --- pozostali zawodnicy --------------------------------------------------------

  private get current(): Frame {
    return this.frames[0] ?? this.latest!;
  }

  /** Chwila meczu, którą powinno być teraz widać. */
  protected get target(): number {
    return this.offset + this.clock() - this.delay;
  }

  /** Porzuca zebrane zdarzenia: obraz przeskakuje do chwili, przed którą zaszły. */
  protected forget(): void {
    this.queue.length = this.urgent.length = 0;
  }

  private advance(dt: number): void {
    const { target } = this;
    this.interpPrev = this.interp;
    if (this.interp < 0 || Math.abs(target - this.interp) > 0.35) this.interp = target;
    else this.interp += dt * (1 + clamp((target - this.interp) * 2, -0.12, 0.12));
    this.interp = Math.min(this.interp, this.latest!.now);
    if (this.interpPrev < 0) this.interpPrev = this.interp;
    while (this.frames.length > 1 && this.frames[1].now <= this.interp) this.frames.shift();
    const a = this.current;
    const b = this.frames[1] ?? a;
    const k = b.now > a.now ? clamp((this.interp - a.now) / (b.now - a.now), 0, 1) : 0;
    for (const c of this.combatants) if (c !== this.human) this.replay(c, a, b, k);
    if (this.bomb.state === 'carried' && this.bomb.carrier) this.bomb.pos.copy(this.bomb.carrier.body.pos);
    this.mirrorDrops(a);
    this.mirrorProjectiles(a, b, k);
    while (this.queue.length && this.queue[0].at <= this.interp) this.deliver(this.queue.shift()!.e);
  }

  private replay(c: Combatant, a: Frame, b: Frame, k: number): void {
    const at = c.id * PUBLIC.length;
    c.prevPos.copy(c.body.pos);
    c.prevHeight = c.body.height;
    const wasAlive = c.alive;
    apply(PUBLIC, c, a.pub, at, MOTION);
    const jump = Math.hypot(b.pub[at] - a.pub[at], b.pub[at + 1] - a.pub[at + 1], b.pub[at + 2] - a.pub[at + 2]) / POS_SCALE > TELEPORT;
    for (let i = 0; i < MOTION; i++) {
      const s = PUBLIC[i].scale;
      const p = a.pub[at + i] / s;
      const q = b.pub[at + i] / s;
      const t = jump ? 0 : k;
      PUBLIC[i].set(c, i === YAW_FIELD ? wrapAngle(p + wrapAngle(q - p) * t) : p + (q - p) * t);
    }
    const killed = this.killedAt.get(c.id);
    if (killed !== undefined) {
      if (a.now >= killed) this.killedAt.delete(c.id);
      else c.alive = false;
    }
    if (c.prevPos.distanceTo(c.body.pos) > 1 || (c.alive && !wasAlive)) {
      c.prevPos.copy(c.body.pos);
      c.prevHeight = c.body.height;
    }
  }

  private mirrorDrops(f: Frame): void {
    this.drops.length = 0;
    for (const d of f.drops) {
      let o = this.dropPool.get(d.id);
      if (!o || o.item !== d.item) {
        o = { id: d.id, item: d.item, gun: isGun(d.item) ? freshGun(d.item) : null, pos: new Vector3(), vel: new Vector3(), yaw: d.yaw, resting: true, owner: -1, born: 0, movedAt: 0 };
        this.dropPool.set(d.id, o);
      }
      if (o.gun) {
        o.gun.skin = d.skin;
        o.gun.tune = d.tune;
        o.gun.ammo = d.ammo;
        o.gun.reserve = d.reserve;
      }
      o.pos.set(d.x, d.y, d.z);
      this.drops.push(o);
    }
  }

  private mirrorProjectiles(a: Frame, b: Frame, k: number): void {
    const old = this.grenades.projectiles;
    this.grenades.projectiles = a.projectiles.map((s): Projectile => {
      const n = b.projectiles.find((x) => x.id === s.id) ?? s;
      const p = old.find((x) => x.id === s.id);
      const pos = new Vector3(s.x + (n.x - s.x) * k, s.y + (n.y - s.y) * k, s.z + (n.z - s.z) * k);
      return {
        id: s.id, kind: s.kind, owner: this.combatants[s.owner] ?? this.combatants[0], pos, prev: p ? p.pos : pos.clone(), vel: new Vector3(),
        born: s.born, resting: s.resting ? 1 : 0,
      };
    });
  }

  // --- zdarzenia ---------------------------------------------------------------------

  private deliver(e: WireEvent): void {
    const me = this.human;
    if (e.type === 'kill') {
      const { victim } = e.data as GameEvents['kill'];
      if (victim !== me && this.latest) {
        victim.alive = false;
        this.killedAt.set(victim.id, this.latest.now);
      }
    } else if (e.type === 'roundStart') {
      this.drops.length = 0;
      // Między falami gracz zostaje tam, gdzie stał, i dalej się rozgląda.
      if (me && !this.mode.waves) me.yaw = me.spawnYaw;
      for (const c of this.combatants) if (c !== me) this.replay(c, this.latest!, this.latest!, 0);
    } else if (e.type === 'respawn') {
      const { who } = e.data as GameEvents['respawn'];
      this.killedAt.delete(who.id);
      if (who === me) me.yaw = me.spawnYaw;
    } else if (e.type === 'explosion') {
      const { pos, big } = e.data as GameEvents['explosion'];
      this.grenades.blowSmoke(this, pos, big ? 14 : HE_CLEAR);
    } else if (e.type === 'shot') {
      const { from, to, pellets } = e.data as GameEvents['shot'];
      for (const p of pellets ?? [to]) this.grenades.pierceSmoke(this.now, from, p);
    }
    this.bus.emit(e.type, e.data as never);
  }

  // --- to, o czym decyduje serwer -------------------------------------------------------

  /** Zakup widać od razu; serwer dostaje go razem z najbliższą komendą i potwierdza albo cofa. */
  override buy(c: Combatant, id: ItemId): boolean {
    if (c !== this.human || !this.canBuy(c) || denyReason(c, id)) return false;
    if (!super.buy(c, id)) return false;
    this.buys.push(id);
    return true;
  }

  /** Prezent dla kolegi kładzie na ziemi serwer. */
  onGift: (id: ItemId) => void = () => {};
  override gift(c: Combatant, id: ItemId): boolean {
    if (c !== this.human || this.mode.freeBuy || !this.canBuy(c) || denyGift(c, id)) return false;
    this.onGift(id);
    return true;
  }

  /** Zwrot rozstrzyga serwer; wynik przychodzi w migawce. */
  onRefund: (id: ItemId) => void = () => {};
  override refund(c: Combatant, id: ItemId): boolean {
    if (c !== this.human || this.mode.freeBuy || !this.canBuy(c) || !unused(c, id)) return false;
    this.onRefund(id);
    return true;
  }

  /** Kartę zakłada serwer; tu tylko prośba. */
  onChoose: (i: number) => void = () => {};
  override choose(c: Combatant, i: number): boolean {
    if (c !== this.human || !this.canChoose(c, i)) return false;
    this.onChoose(i);
    return true;
  }

  override damage(): void {}
  override drop(): null {
    return null;
  }
  override dropBomb(c: Combatant): void {
    if (!c.arms.c4) return;
    c.arms.c4 = false;
    if (c.arms.active === 'c4' && c.alive) switchTo(this, c, bestWeapon(c));
  }
  protected override tryPickup(): void {}
  protected override plant(c: Combatant): void {
    c.planting = Math.max(0.01, c.planting - TICK);
  }
  protected override defused(c: Combatant): void {
    c.defusing -= TICK;
  }
}
