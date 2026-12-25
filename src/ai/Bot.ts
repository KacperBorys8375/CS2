/** Pojedynczy bot: percepcja → decyzja → ta sama komenda wejścia, którą wysyła gracz. */
import { Vector3 } from 'three';
import { DEG, clamp, dirFromAngles, wrapAngle, yawTo } from '../engine/math';
import { SOLID_PLAYER, SOLID_SIGHT, createTrace } from '../physics/CollisionWorld';
import { EYE_BELOW_TOP, HULL_RADIUS, STAND_HEIGHT } from '../physics/PlayerMovement';
import { activeGun, blindness, createCmd, eyePos, type Combatant, type UserCmd } from '../state/Combatant';
import type { Match } from '../state/Match';
import type { SiteId, Spot } from '../map/MapData';
import { headPos } from '../weapons/Hitboxes';
import { FIRE_DPS } from '../weapons/Fire';
import { predictThrow } from '../weapons/Grenades';
import { GUNS, NADES, isNade, type GunDef, type NadeId } from '../weapons/WeaponDefs';
import { bestWeapon } from '../weapons/WeaponSystem';
import { Aim } from './Aim';
import { gunWorth, rollTaste, type BuyTaste } from './BotBuy';
import { findCover } from './Cover';
import { DIFFICULTIES, mixDifficulty, type DifficultyDef } from './Difficulty';
import { ALLY_BONUS } from '../state/Waves';
import { NadeAim, nadeMiss, nadeTime, type NadeThrow } from './NadeAim';
import { Trigger, bestRange, maxRange, runRange } from './Trigger';

export type Order =
  | { kind: 'idle' }
  | { kind: 'hold'; spot: Spot }
  | { kind: 'route'; points: Vector3[]; index: number; hold: number; site: SiteId }
  | { kind: 'plant'; pos: Vector3; site: SiteId }
  | { kind: 'defuse' }
  /** `gather` — staje tyle metrów przed celem i czeka na kolegów; `pass` — mija cel bez zatrzymania. */
  | { kind: 'goto'; pos: Vector3; look: Vector3 | null; quiet: boolean; gather?: number; pass?: boolean }
  /** Idzie za graczem jako `slot`-ty z kolei. */
  | { kind: 'follow'; who: Combatant; slot: number }
  /** Wyuczony rzut: staje w miejscu, celuje i rzuca. */
  | { kind: 'lineup'; from: Vector3; nade: NadeThrow; to: Vector3 };

interface Contact {
  pos: Vector3;
  time: number;
  sure: boolean;
}

/** Co i dokąd rzucić; `fail` oddaje miejsce następnym, gdy rzut nie dojdzie do skutku. */
interface NadePlan {
  kind: NadeId;
  to: Vector3;
  fail: (() => void) | null;
  /** Ile razy szukał już kąta od nowa. */
  tries: number;
}

interface NadeTask extends NadeThrow, NadePlan {
  stage: 0 | 1 | 2;
  until: number;
}

interface Hide {
  pos: Vector3;
  why: 'reload' | 'hurt' | 'bolt' | 'nade';
  /** Kiedy najwcześniej wychyli się z powrotem i kiedy porzuca pomysł. */
  leaveAt: number;
  giveUp: number;
  there: boolean;
}

const eye = new Vector3();
const v = new Vector3();
const w = new Vector3();
const look = new Vector3();
const eBuf = new Vector3();
const dBuf = new Vector3();
const trace = createTrace();
const hull = new Vector3();

/** Człowiek nie zapomina od razu, gdzie zniknął wróg: tyle sekund trzyma tam celownik. */
const LINGER = 0.4;

export class Bot {
  readonly cmd: UserCmd = createCmd();
  readonly diff: DifficultyDef;
  order: Order = { kind: 'idle' };
  sniper = false;
  readonly taste: BuyTaste;
  buyAt = 0;
  bought = false;
  /** Dotarł do bieżącego celu rozkazu. */
  arrived = false;
  /** Czeka na kolegów przed celem (`gather`). */
  waiting = false;
  /** Do celu nie ma drogi — dowódca musi dać inny. */
  lost = false;
  /** Charakter: 0 = ostrożny, 1 = zadziorny. */
  nerve: number;
  /** Poziom trudności jako liczba 0–3. */
  readonly level: number;
  /** Miejsca, w których spodziewa się gracza po poprzednich rundach (wysokość oczu). */
  readonly marks: Vector3[] = [];
  /** Do tej chwili nie rusza z miejsca zbiórki (kolejność wejścia na bombsite). */
  goAt = 0;

  private readonly aim: Aim;
  private readonly trigger: Trigger;
  /** Wprawa: mnożnik czasu reakcji i błędu ręki. */
  private readonly skill: number;

  private path: Vector3[] | null = null;
  private pathI = 0;
  private readonly pathGoal = new Vector3(1e9, 0, 0);
  private readonly askGoal = new Vector3();
  private asking = false;
  /** Kiedy ostatni cel tego bota zginął. */
  private wonAt = -100;
  private repathAt = 0;
  private lineAt = 0;
  private readonly seed: number;

  target: Combatant | null = null;
  contact: Contact | null = null;
  private reactAt = 0;
  private aimHead = false;
  private rough = 1;
  private fighting = false;
  private zeus = false;
  private hurtAt = -10;

  private thinkAt = 0;
  private strafeDir = 0;
  private strafeUntil = 0;
  private crouchFight = false;
  private hide: Hide | null = null;
  private hideAt = 0;
  private preAimUntil = 0;
  /** Dobicie rannego albo odwet za kolegę: krótki wypad w miejsce kontaktu. */
  private readonly swingPos = new Vector3();
  private swingFrom = 0;
  private swingUntil = 0;

  private lookIndex = 0;
  private lookUntil = 0;
  private readonly lookAt = new Vector3();
  private hasLook = false;
  private scanAt = 0;
  private glanceUntil = 0;

  private readonly nadeAim = new NadeAim();
  private searching = false;
  /** Rzut, do którego szuka kąta. */
  private plan: NadePlan | null = null;
  /** Rzut, który czeka, aż bot schowa się za rogiem. */
  private later: NadePlan | null = null;
  private nade: NadeTask | null = null;
  private nadeCooldown = 0;
  private flashId = -1;
  private turnUntil = 0;
  private turnYaw = 0;

  private stuckTime = 0;
  /** Ile czasu od ostatniego pomiaru bot naprawdę próbował iść. */
  private walked = 0;
  private unstickUntil = 0;
  private unstickDir = 1;
  /** Do kiedy bot po próbie odklejenia się po prostu idzie nową trasą. */
  private unstickRest = 0;
  private jumpNow = false;
  /** Krótki ogień na pamięć w dym albo za róg. */
  private readonly spamAt = new Vector3();
  private spamUntil = 0;
  private readonly fleeTo = new Vector3();
  private fleeUntil = 0;
  /** Biegnie do zakrętu w ogniu, a nie od razu do bezpiecznego miejsca. */
  private fleeHop = false;
  /** Od kiedy stoi przed ogniem, który zagradza drogę. */
  private fireWait = 0;
  private readonly lastPos = new Vector3();
  private lastPosAt = 0;
  /** Broń z ziemi, po którą skręcił z drogi. */
  private fetchId = -1;
  private fetchUntil = 0;
  private fetchAt = 0;
  /** Towarzysz gracza: miejsce i kierunek, które obstawia na postoju. */
  private readonly post = new Vector3(1e9, 0, 0);
  private readonly postOf = new Vector3(1e9, 0, 0);
  private postYaw = 0;

  constructor(
    readonly c: Combatant,
    private readonly match: Match,
  ) {
    const { rng } = match;
    // Kopia, bo w Przetrwaniu sprawność rośnie z falą, a celowanie i spust trzymają ten sam obiekt.
    const level = match.config.skill ?? Object.keys(DIFFICULTIES).indexOf(match.config.difficulty);
    this.level = match.mode.waves && c.team === 'CT' ? level + ALLY_BONUS : level;
    this.diff = mixDifficulty(this.level);
    this.seed = 1 + c.id * 7;
    this.taste = rollTaste(rng);
    this.nerve = rng.next();
    this.skill = clamp(1 + rng.gauss() * 0.1, 0.82, 1.2);
    this.aim = new Aim(this.diff, rng, this.skill);
    this.trigger = new Trigger(c, this.diff, rng);
  }

  reset(): void {
    this.order = { kind: 'idle' };
    this.arrived = this.waiting = this.lost = false;
    this.goAt = 0;
    this.path = null;
    this.pathGoal.set(1e9, 0, 0);
    this.asking = false;
    this.match.director.paths.cancel(this.c.id);
    this.repathAt = this.lineAt = 0;
    this.target = null;
    this.contact = null;
    this.fighting = false;
    this.zeus = false;
    this.hurtAt = -10;
    this.hide = null;
    this.hideAt = 0;
    this.preAimUntil = 0;
    this.swingUntil = 0;
    this.searching = false;
    this.plan = this.later = null;
    this.nade = null;
    this.nadeCooldown = 0;
    this.turnUntil = 0;
    this.hasLook = false;
    this.glanceUntil = 0;
    this.strafeUntil = 0;
    this.stuckTime = 0;
    this.unstickUntil = this.unstickRest = 0;
    this.thinkAt = 0;
    this.spamUntil = 0;
    this.fleeUntil = 0;
    this.fireWait = 0;
    this.fetchId = -1;
    this.postOf.set(1e9, 0, 0);
    this.lastPos.copy(this.c.body.pos);
    this.lastPosAt = this.match.now;
    this.aim.rest();
    Object.assign(this.cmd, createCmd());
    this.cmd.yaw = this.c.yaw;
  }

  setOrder(o: Order): void {
    this.order = o;
    this.arrived = this.waiting = this.lost = false;
    this.lookIndex = 0;
    this.lookUntil = 0;
    this.repathAt = 0;
    this.swingUntil = 0;
  }

  /** Walczy, chowa się albo rzuca — nie przerywać błahostkami. */
  get busy(): boolean {
    return this.target !== null || this.nade !== null || this.searching || this.hide !== null;
  }

  /** Dźwięk lub meldunek o wrogu. */
  hear(pos: Vector3, sure: boolean, spread = 1.5): void {
    const now = this.match.now;
    if (this.contact && this.contact.sure && !sure && now - this.contact.time < 1.2) return;
    const r = this.match.rng;
    if (!this.contact) this.contact = { pos: new Vector3(), time: 0, sure };
    this.contact.pos.set(pos.x + r.range(-spread, spread), pos.y, pos.z + r.range(-spread, spread));
    this.contact.time = now;
    this.contact.sure = sure;
    this.lookUntil = Math.min(this.lookUntil, now + 0.15);
  }

  /** Oberwał od `from`. */
  hurt(from: Vector3): void {
    const { match, c } = this;
    this.hurtAt = match.now;
    // Pod ogniem nie ma czasu na celowanie granatem.
    this.dropNade();
    if (this.target) return;
    this.hear(from, true, 1.2);
    // Na otwartym terenie, bez widocznego wroga: najpierw za osłonę.
    if (c.hp < 65 && !this.hide && match.now > this.hideAt && !this.arrived && !c.planting && !c.defusing && match.rng.chance(0.3 + 0.4 * this.diff.strafe - 0.3 * this.nerve)) this.takeCover('hurt', from);
  }

  /** Wypad na wskazane miejsce: odwet albo dobicie. */
  swing(pos: Vector3, sec: number, delay = 0): void {
    if (this.c.planting > 0 || this.c.defusing > 0) return;
    this.swingPos.copy(pos);
    this.swingFrom = this.match.now + delay;
    this.swingUntil = this.swingFrom + sec;
  }

  /** Spogląda przez chwilę na wskazany punkt. */
  glance(at: Vector3, sec: number): void {
    this.lookAt.copy(at);
    this.hasLook = true;
    this.lookUntil = this.glanceUntil = this.scanAt = this.match.now + sec;
  }

  /** Długość reszty bieżącej trasy w metrach (Infinity, gdy trasy jeszcze nie ma). */
  get left(): number {
    const { path } = this;
    if (!path || !path.length) return Infinity;
    const p = this.c.body.pos;
    let d = Math.hypot(path[this.pathI].x - p.x, path[this.pathI].z - p.z);
    for (let i = this.pathI + 1; i < path.length; i++) d += Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z);
    return d;
  }

  // --- pętla ---------------------------------------------------------------

  update(dt: number): UserCmd {
    const { cmd, c, match } = this;
    const now = match.now;
    cmd.attack = false;
    cmd.attack2 = false;
    cmd.use = false;
    cmd.reload = false;
    cmd.jump = false;
    cmd.crouch = false;
    cmd.walk = false;
    cmd.select = null;
    cmd.forward = 0;
    cmd.side = 0;
    eyePos(c, eye);

    if (match.phase === 'freeze' && !match.mode.waves) {
      this.freezeLook(dt);
      return cmd;
    }
    if (match.mode.id === 'training') {
      this.actTarget(dt);
      return cmd;
    }
    if (now >= this.thinkAt) {
      this.thinkAt = now + 0.09 + match.rng.next() * 0.05;
      this.think();
    }
    const seeing = this.target !== null && now >= this.reactAt;
    if (!seeing && this.fighting) {
      this.fighting = false;
      this.aim.rest();
    }
    if (this.searching) this.findThrow();
    if (this.later && this.hide?.why !== 'nade') {
      this.later.fail?.();
      this.later = null;
    }
    if (blindness(c, now) > 0.45) {
      this.actBlind(dt);
      this.dodgeFire();
      return cmd;
    }
    // Rozbrojenie na ostatniej prostej: lepiej dokończyć niż odwracać się do wroga.
    if (c.defusing > 0 && (match.defuseTime(c) - c.defusing < 1.3 || match.bomb.explodeAt - now < match.defuseTime(c) + 0.6)) {
      this.followOrder(dt);
      this.dodgeFire();
      return cmd;
    }
    if (now < this.turnUntil && !(seeing && this.target!.body.pos.distanceTo(c.body.pos) < 7)) {
      this.aim.look(cmd, this.turnYaw, 0, dt, 1);
      this.strafe(this.strafeDir || 1, 0.7);
    } else if (this.nade && this.nade.stage > 0) this.actNade(dt);
    else if (this.hide && !this.cornered(seeing)) this.actHide(dt, seeing);
    else if (seeing) {
      this.dropNade();
      this.searching = false;
      this.fight(dt);
    } else if (this.nade || this.searching) this.actNade(dt);
    else if (now < this.spamUntil && !this.target) this.actSpam(dt);
    else this.followOrder(dt);
    this.dodgeFire();
    if (cmd.attack && match.teamFire && !this.nade && this.mateAhead()) cmd.attack = false;
    if (this.jumpNow) {
      cmd.jump = true;
      this.jumpNow = false;
    }
    return cmd;
  }

  /** Czy na linii strzału stoi kolega: bot puszcza wtedy spust, zamiast strzelać mu w plecy. */
  private mateAhead(): boolean {
    const { match, c, cmd } = this;
    const p = c.arms.punch;
    eyePos(c, eBuf);
    dirFromAngles(cmd.yaw - p.yaw * DEG, cmd.pitch + p.pitch * DEG, dBuf);
    const reach = this.target ? this.target.body.pos.distanceTo(c.body.pos) + 1.5 : 30;
    for (const m of match.combatants) {
      if (m === c || !m.alive || m.team !== c.team) continue;
      v.set(m.body.pos.x, m.body.pos.y + m.body.height * 0.6, m.body.pos.z).sub(eBuf);
      const along = v.dot(dBuf);
      if (along < 0.2 || along > reach) continue;
      const side = Math.hypot(v.x - dBuf.x * along, v.z - dBuf.z * along);
      if (side < 0.42 + along * 0.02 && Math.abs(v.y - dBuf.y * along) < 1.1) return true;
    }
    return false;
  }

  /** Strzelnica: ruchomy cel. Jedni stoją, drudzy tańczą na boki, reszta biega po mapie. */
  private actTarget(dt: number): void {
    const { match, c } = this;
    if (match.stillTargets) {
      this.brake();
      return;
    }
    const kind = c.id % 3;
    if (kind === 0 || !this.arrived) {
      this.followOrder(dt);
      return;
    }
    if (match.now > this.strafeUntil) {
      this.strafeDir = -this.strafeDir || 1;
      this.strafeUntil = match.now + match.rng.range(0.35, 1.1);
    }
    if (kind === 1) this.strafe(this.strafeDir, 1);
    else {
      this.brake();
      this.cmd.crouch = this.strafeDir > 0;
    }
  }

  // --- ogień -----------------------------------------------------------------

  /** Ostatnie słowo o ruchu: ucieczka z płomieni i zatrzymanie się przed nimi. */
  private dodgeFire(): void {
    const { match, c, cmd } = this;
    const gr = match.grenades;
    if (!gr.fires.length) {
      this.fireWait = 0;
      return;
    }
    const now = match.now;
    const here = gr.fireAt(c.body.pos, 0.1);
    if (here && (here.owner === c || here.owner.team !== c.team || match.teamFire)) {
      // Rozbrojenie kończymy w ogniu tylko wtedy, gdy starczy na to zdrowia.
      const left = c.defusing > 0 ? match.defuseTime(c) - c.defusing : c.planting > 0 ? match.plantTime(c) - c.planting : Infinity;
      if (left * FIRE_DPS < c.hp - 12) return;
      const there = Math.hypot(this.fleeTo.x - c.body.pos.x, this.fleeTo.z - c.body.pos.z) < 0.4;
      if (now > this.fleeUntil || there || (!this.fleeHop && gr.fireAt(this.fleeTo, 0.2))) this.findExit();
      cmd.use = false;
      cmd.crouch = false;
      cmd.walk = false;
      this.applyWish(this.fleeTo.x - c.body.pos.x, this.fleeTo.z - c.body.pos.z, 1);
      this.dropNade();
      return;
    }
    if (here || (!cmd.forward && !cmd.side)) return;
    const yaw = cmd.yaw;
    const wx = -Math.sin(yaw) * cmd.forward + Math.cos(yaw) * cmd.side;
    const wz = -Math.cos(yaw) * cmd.forward - Math.sin(yaw) * cmd.side;
    const l = Math.hypot(wx, wz);
    for (let d = 0.6; d < 1.5; d += 0.7) {
      v.set(c.body.pos.x + (wx / l) * d, c.body.pos.y, c.body.pos.z + (wz / l) * d);
      const f = gr.fireAt(v, 0.25);
      if (!f) continue;
      cmd.forward = cmd.side = 0;
      this.brake();
      this.stuckTime = 0;
      this.lastPosAt = now;
      this.repathAt = Math.min(this.repathAt, now + 1);
      if (!this.fireWait) this.fireWait = now;
      // Dym na ogień otwiera przejście szybciej niż czekanie.
      else if (now - this.fireWait > 0.6 && f.end - now > 2.5 && this.canNade('smoke') && match.rng.chance(0.02)) this.throwAt('smoke', f.pos);
      return;
    }
    this.fireWait = 0;
  }

  /** Najkrótsza droga z płomieni, najlepiej nie w stronę wroga. */
  private findExit(): void {
    const { match, c } = this;
    const p = c.body.pos;
    let best = Infinity;
    this.fleeUntil = match.now + 0.8;
    this.fleeHop = false;
    this.fleeTo.copy(p);
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2;
      const dx = Math.cos(ang);
      const dz = Math.sin(ang);
      const toFoe = this.contact ? (this.contact.pos.x - p.x) * dx + (this.contact.pos.z - p.z) * dz : 0;
      for (let d = 0.6; d < 5; d += 0.5) {
        v.set(p.x + dx * d, p.y, p.z + dz * d);
        if (!match.nav.lineWalkable(p.x, p.z, v.x, v.z, 0)) break;
        if (match.grenades.fireAt(v, 0.35)) continue;
        const score = d + (toFoe > 0 ? 1 : 0);
        if (score < best) {
          best = score;
          this.fleeTo.copy(v);
        }
        break;
      }
    }
    // Na wprost sam ogień: wyjście jest za rogiem, a droga do niego prowadzi przez płomienie.
    if (best === Infinity) this.fleeHop = match.nav.wayOut(p, (x, y, z) => !match.grenades.fireAt(v.set(x, y, z), 0.35), this.fleeTo);
  }

  private freezeLook(dt: number): void {
    const { c, match } = this;
    if (match.now > this.lookUntil) {
      this.lookUntil = match.now + match.rng.range(1.2, 3.5);
      const base = c.team === 'T' ? 0 : Math.PI;
      dirFromAngles(base + match.rng.range(-0.7, 0.7), 0, v);
      this.lookAt.copy(eye).addScaledVector(v, 10);
    }
    this.turnTo(this.lookAt, dt, 0.35);
    // Trasa liczy się jeszcze przed startem, żeby wszyscy ruszyli równo.
    const goal = this.goalOf();
    if (goal && !this.path) this.ask(goal);
    if (match.phaseEnd - match.now < 1.5 && c.arms.active !== bestWeapon(c)) this.cmd.select = 'primary';
  }

  private goalOf(): Vector3 | null {
    const o = this.order;
    return o.kind === 'hold' ? o.spot.pos : o.kind === 'route' ? o.points[o.index] : o.kind === 'goto' || o.kind === 'plant' ? o.pos : null;
  }

  // --- decyzje ---------------------------------------------------------------

  private think(): void {
    const { match, c } = this;
    const now = match.now;
    const { comms } = match.director;
    let best: Combatant | null = null;
    let bestScore = Infinity;
    let seen = 0;
    for (const e of match.combatants) {
      if (e.team === c.team || !e.alive) continue;
      const s = match.perception.get(c, e);
      if (!s.visible) continue;
      seen++;
      const d = e.body.pos.distanceTo(c.body.pos);
      const ang = Math.abs(wrapAngle(yawTo(e.body.pos.x - c.body.pos.x, e.body.pos.z - c.body.pos.z) - this.cmd.yaw));
      const score = d * (e === this.target ? 0.55 : 1) + ang * 7 - (e.defusing > 0 || e.planting > 0 ? 12 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    if (best) {
      if (best !== this.target) this.acquire(best);
      if (!this.contact) this.contact = { pos: new Vector3(), time: 0, sure: true };
      this.contact.pos.copy(best.body.pos);
      this.contact.time = now;
      this.contact.sure = true;
      if (now >= this.reactAt) comms.spotted(this, best, seen);
    } else if (this.target) {
      const s = match.perception.get(c, this.target);
      // Krótka pamięć: przez chwilę trzymamy celownik tam, gdzie zniknął.
      if (!this.target.alive || now - s.lastSeen > LINGER) this.lose(this.target);
    }
    if (this.contact && now - this.contact.time > 7) this.contact = null;
    if (match.grenades.projectiles.length) this.watchFlash();

    if (!this.target && !this.nade && !this.searching) this.housekeeping();
  }

  /** Cel zginął albo zniknął z oczu. */
  private lose(t: Combatant): void {
    const { match, c } = this;
    const r = match.rng;
    this.target = null;
    // Walka zniosła go z trasy.
    this.repathAt = Math.min(this.repathAt, match.now);
    if (!t.alive) this.wonAt = match.now;
    if (!t.alive || !this.contact) return;
    if (this.maybeSpam()) return;
    if (this.sniper || c.hp < 30 || this.hide) return;
    // Ranny wróg za rogiem kusi: zadziorny bot idzie go dobić, czasem najpierw z flashem.
    const hurt = t.damageFrom.get(c.id) ?? 0;
    if (hurt > 50 && r.chance(0.2 + 0.6 * this.nerve)) {
      const d = this.contact.pos.distanceTo(c.body.pos);
      if (d > 7 && d < 22 && r.chance(this.diff.nadeChance * 0.4) && this.throwAt('flash', this.contact.pos)) this.swing(this.contact.pos, 3, 1.9);
      else this.swing(this.contact.pos, 2.6);
    } else this.preAimUntil = match.now + 2;
  }

  /** Wróg zniknął: czasem krótka seria w ostatnie znane miejsce, nigdy cały magazynek. Karabin maszynowy przygniata dłużej. */
  private maybeSpam(): boolean {
    const { match, c, diff } = this;
    const g = activeGun(c);
    if (!this.contact || !g || !GUNS[g.id].auto || g.ammo < 10) return false;
    const mg = GUNS[g.id].kind === 'mg';
    if (!match.rng.chance(mg ? 0.8 : 0.25 + 0.35 * diff.strafe)) return false;
    w.set(this.contact.pos.x, this.contact.pos.y + 1.2, this.contact.pos.z);
    const smoke = match.grenades.smokeBlocks(eye, w);
    if (!mg && !smoke) return false;
    if (smoke && !match.world.clear(eye, w, SOLID_SIGHT)) return false;
    this.spamAt.copy(w);
    this.spamUntil = match.now + (mg ? match.rng.range(0.8, 2) : match.rng.range(0.4, 1));
    return true;
  }

  private actSpam(dt: number): void {
    const { c, cmd, diff } = this;
    const punch = c.arms.punch;
    const yaw = yawTo(this.spamAt.x - eye.x, this.spamAt.z - eye.z) + punch.yaw * DEG * diff.recoilControl;
    const pitch = Math.atan2(this.spamAt.y - eye.y, Math.hypot(this.spamAt.x - eye.x, this.spamAt.z - eye.z)) - punch.pitch * DEG * diff.recoilControl;
    const off = this.aim.look(cmd, yaw, pitch, dt, 1);
    this.brake();
    if (off < 3 * DEG && c.arms.reloadEnd === 0) cmd.attack = true;
  }

  private acquire(e: Combatant): void {
    const { match, c, diff } = this;
    const now = match.now;
    const r = match.rng;
    const dist = e.body.pos.distanceTo(c.body.pos);
    const ang = Math.abs(wrapAngle(yawTo(e.body.pos.x - c.body.pos.x, e.body.pos.z - c.body.pos.z) - this.cmd.yaw));
    const ct = this.contact;
    const expected = ct !== null && now - ct.time < 4 && ct.pos.distanceTo(e.body.pos) < 4.5;
    let react = diff.reaction * this.skill * Math.exp(clamp(r.gauss(), -1.6, 2.2) * 0.2);
    // Gracz tam, gdzie zwykle: mniejsze zaskoczenie, ale celownik nadal trzeba przenieść.
    const haunt = !expected && this.marks.some((m) => Math.hypot(m.x - e.body.pos.x, m.z - e.body.pos.z) < 3);
    if (expected) react *= 0.72;
    else if (haunt) react *= 0.86;
    // Przerzut na drugiego przeciwnika w trakcie walki.
    if (this.target !== null) react *= 0.65;
    // Trzymanie kąta: cel wchodzi prosto w celownik nieruchomego obrońcy.
    const holding = this.arrived && ang < 0.24;
    if (holding) react -= Math.min(0.5 * react, 0.19);
    // Kto biegnie, ma głowę zajętą drogą.
    else if (!this.arrived && Math.hypot(c.body.vel.x, c.body.vel.z) > 2.5) react *= 1.15;
    // Obrońca czeka z celownikiem na kącie; biegnący musi się zatrzymać i dopiero celuje.
    this.rough = holding ? 0.5 : this.arrived ? 1.1 : expected ? 1.7 : haunt ? 2 : 2.3;
    // Kątem oka i z daleka zauważa się później.
    react += Math.min(0.24, Math.max(0, ang - 0.15) * 0.16) + clamp((dist - 25) * 0.004, 0, 0.12);
    // Zaskoczony przy przeładowaniu, z granatem albo nożem w ręce.
    if (c.arms.reloadEnd > 0 || this.nade || c.arms.active === 'knife') react += 0.08;
    this.target = e;
    this.reactAt = now + react;
    this.fighting = false;
    const g = activeGun(c);
    const def = g ? GUNS[g.id] : null;
    const headBonus = def && (def.id === 'ak47' || def.id === 'deagle' || def.kind === 'pistol') ? 0.12 : 0;
    this.aimHead = def?.id !== 'awp' && !def?.pellets && def?.kind !== 'mg' && r.chance((diff.headshot + headBonus) * (dist > 30 ? 0.6 : 1));
    this.crouchFight = !!def && (def.kind === 'rifle' || def.kind === 'mg') && r.chance(def.kind === 'mg' ? 0.8 : 0.24);
    // Paralizator: gdy nie ma czym strzelać albo ofiara nie patrzy.
    const away = Math.abs(wrapAngle(yawTo(c.body.pos.x - e.body.pos.x, c.body.pos.z - e.body.pos.z) - e.yaw)) > 1.4;
    this.zeus = (c.arms.taser?.ammo ?? 0) > 0 && r.chance(c.arms.primary ? (away ? 0.35 : 0.05) : 0.8);
    this.strafeUntil = 0;
  }

  /** Nadlatuje flash: kto go zauważy, odwraca się. O własnym wiadomo zawsze, o rzucanym przez kolegę zwykle. */
  private watchFlash(): void {
    const { match, c, diff } = this;
    for (const p of match.grenades.projectiles) {
      if (p.kind !== 'flash' || p.id <= this.flashId) continue;
      const left = p.born + NADES.flash.fuse - match.now;
      const ours = p.owner.team === c.team;
      if (left > (ours ? 0.95 : 0.75) || p.pos.distanceToSquared(c.body.pos) > 625) continue;
      const yaw = yawTo(p.pos.x - eye.x, p.pos.z - eye.z);
      if (Math.abs(wrapAngle(yaw - this.cmd.yaw)) > 1.5 || !match.world.clear(eye, p.pos, SOLID_SIGHT)) continue;
      this.flashId = p.id;
      if (c.planting > 0 || c.defusing > 0) return;
      if (p.owner !== c && !match.rng.chance(ours ? 0.7 + 0.3 * diff.dodge : diff.dodge)) return;
      this.turnUntil = match.now + left + 0.06;
      this.turnYaw = yaw + Math.PI * (match.rng.chance(0.5) ? 0.8 : -0.8);
      this.strafeDir = match.rng.chance(0.5) ? 1 : -1;
      return;
    }
  }

  /** Przeładowanie, wybór broni i podnoszenie lepszego sprzętu poza walką. */
  private housekeeping(): void {
    const { match, c, cmd } = this;
    const a = c.arms;
    const now = match.now;
    if (c.planting > 0 || c.defusing > 0) return;
    const age = this.contact ? now - this.contact.time : Infinity;
    const g = activeGun(c);
    if (g && a.reloadEnd === 0 && g.reserve > 0) {
      const def = GUNS[g.id];
      const part = g.ammo / def.mag;
      // Pełny magazynek kusi dopiero w spokoju; przy wrogu za rogiem przeładowuje się za osłoną.
      if (g.ammo === 0 || (age > 5 ? part < (def.shellReload ? 0.8 : g.reserve > 1 ? 0.55 : 0.3) : age > 2.5 && part < 0.35)) cmd.reload = true;
      else if (part < 0.25 && !this.hide && now > this.hideAt && !this.takeCover('reload', this.contact!.pos)) cmd.reload = true;
      // Odruch po zabójstwie: słabszy gracz przeładowuje niemal zawsze, lepszy dopiero, gdy brakuje naboi.
      else if (this.contact && this.wonAt >= this.contact.time - 0.1 && now - this.wonAt > 0.9 && part < 0.75 - 0.4 * this.diff.discipline) cmd.reload = true;
    }
    const best = bestWeapon(c);
    const start = now - match.liveStart < 7 && match.mode.respawn === 0 && !match.mode.waves && age > 2.5 && this.order.kind !== 'plant';
    const near = this.contact !== null && age < 4 && this.contact.pos.distanceTo(c.body.pos) < 7;
    if (start && a.active !== 'knife' && a.active !== 'zeus' && (this.order.kind === 'route' || this.order.kind === 'hold') && !this.arrived) cmd.select = 'knife';
    else if (!start && a.taser && a.taser.ammo > 0 && !a.primary && near && this.arrived) {
      // Zasadzka z paralizatorem za rogiem.
      if (a.active !== 'zeus') cmd.select = 'knife';
    } else if (!start && a.active !== best && a.active !== 'c4' && !(isNade(a.active) && (a.nadeState !== 0 || now - a.nadeThrownAt < 0.5))) cmd.select = best === a.primary?.id ? 'primary' : best === a.secondary?.id ? 'secondary' : null;
    // Luneta w biegu tylko spowalnia.
    if (a.zoom > 0 && !this.arrived && !cmd.select) this.trigger.setup(cmd, Infinity, now);
    if (match.drops.length) this.scavenge(age);
  }

  /** Lepsza broń na ziemi: podnosi ją po drodze, a w spokoju skręca po nią kilka metrów. */
  private scavenge(age: number): void {
    const { match, c, cmd } = this;
    const own = c.arms.primary ? gunWorth(c.arms.primary.id, this.sniper) : 0;
    const di = match.dropInReach(c);
    if (di >= 0) {
      const { gun } = match.drops[di];
      if (gun && GUNS[gun.id].slot === 'primary' && c.arms.primary && gunWorth(gun.id, this.sniper) > own + 300 && (gun.reserve > 0 || gun.ammo > 10)) cmd.use = true;
    }
    const now = match.now;
    if (now < this.fetchAt || age < 4 || this.sniper || match.mode.respawn > 0 || (match.mode.waves && this.c.team === 'T')) return;
    this.fetchAt = now + 1.5;
    if (this.order.kind === 'plant' || this.order.kind === 'defuse') return;
    let best = 9;
    for (const d of match.drops) {
      if (!d.resting) continue;
      const spare = d.item === 'kit' && c.team === 'CT' && !c.kit;
      if (!spare && (!d.gun || GUNS[d.gun.id].slot !== 'primary' || gunWorth(d.gun.id, false) < own + 700)) continue;
      const dist = d.pos.distanceTo(c.body.pos);
      if (dist > best || Math.abs(d.pos.y - c.body.pos.y) > 1.2 || !match.nav.lineWalkable(c.body.pos.x, c.body.pos.z, d.pos.x, d.pos.z, 0)) continue;
      best = dist;
      this.fetchId = d.id;
      this.fetchUntil = now + 3.5;
    }
  }

  // --- osłona ----------------------------------------------------------------

  /** Cofa się za najbliższy róg; `false`, gdy nie ma dokąd. */
  private takeCover(why: Hide['why'], from: Vector3): boolean {
    const { match, c } = this;
    const now = match.now;
    if (c.planting > 0 || c.defusing > 0) return false;
    this.hideAt = now + 1.4;
    const pos = new Vector3();
    if (!findCover(match, c.body.pos, from, why === 'bolt' ? 2.1 : why === 'hurt' ? 6.1 : 4.5, pos)) return false;
    const r = match.rng;
    const rest = why === 'nade' ? 0 : why === 'bolt' ? r.range(0.3, 0.8) : why === 'hurt' ? r.range(0.8, 2.6) * (1.3 - 0.6 * this.nerve) : r.range(0.05, 0.4);
    this.hide = { pos, why, leaveAt: now + 0.5 + rest, giveUp: now + 6.5, there: false };
    return true;
  }

  /** Wróg wszedł na głowę: koniec chowania, trzeba strzelać. */
  private cornered(seeing: boolean): boolean {
    if (!seeing) return false;
    const { c } = this;
    const h = this.hide!;
    const g = activeGun(c);
    const ready = !!g && g.ammo > 0 && (c.arms.reloadEnd === 0 || !!GUNS[g.id].shellReload);
    if (!ready || !this.match.perception.get(c, this.target!).visible) return false;
    if (!h.there && this.target!.body.pos.distanceTo(c.body.pos) > 6) return false;
    this.hide = null;
    this.hideAt = this.match.now + 2.5;
    return true;
  }

  private actHide(dt: number, seeing: boolean): void {
    const { match, c, cmd } = this;
    const h = this.hide!;
    const now = match.now;
    const g = activeGun(c);
    const d = Math.hypot(h.pos.x - c.body.pos.x, h.pos.z - c.body.pos.z);
    if (seeing) {
      const t = this.target!;
      this.face(t.body.pos.x, t.body.pos.y + t.body.height * 0.66, t.body.pos.z, 0.2 / Math.max(1, t.body.pos.distanceTo(c.body.pos)), dt);
    } else if (this.contact) {
      w.set(this.contact.pos.x, this.contact.pos.y + 1.45, this.contact.pos.z);
      this.turnTo(w, dt, 0.8);
    }
    if (g && g.reserve > 0 && c.arms.reloadEnd === 0 && g.ammo < GUNS[g.id].mag * (h.there ? 0.7 : 0.12)) cmd.reload = true;
    if (!g && !this.nade) cmd.select = c.arms.primary ? 'primary' : 'secondary';
    if (d > 0.35) this.moveTowards(h.pos, 1);
    else {
      h.there = true;
      this.brake();
    }
    if (h.why === 'nade' && h.there) {
      this.hide = null;
      this.hideAt = now + 1.8;
      if (this.later) this.seek(this.later);
      this.later = null;
      return;
    }
    if (now > h.giveUp || (h.there && now > h.leaveAt && c.arms.reloadEnd === 0 && (!g || g.ammo > 0))) {
      // Wychylenie: celownik czeka już tam, gdzie był wróg.
      this.hide = null;
      this.hideAt = now + 1.8;
      this.preAimUntil = now + 2.5;
      this.repathAt = Math.min(this.repathAt, now);
    }
  }

  // --- walka -------------------------------------------------------------------

  /** Prowadzi celownik bojowy na punkt; zwraca kąt do celu. */
  private face(x: number, y: number, z: number, size: number, dt: number): number {
    const { c, match } = this;
    if (!this.fighting) {
      this.fighting = true;
      this.aim.engage(this.rough);
      this.trigger.begin(this.target!.body.pos.distanceTo(c.body.pos));
    }
    const dx = x - eye.x;
    const dz = z - eye.z;
    return this.aim.track(this.cmd, yawTo(dx, dz), Math.atan2(y - eye.y, Math.hypot(dx, dz)), size, c.arms.punch, match.now, dt);
  }

  private fight(dt: number): void {
    const { match, c, cmd, diff } = this;
    const t = this.target!;
    const now = match.now;
    const sight = match.perception.get(c, t);
    const dist = t.body.pos.distanceTo(c.body.pos);

    // Punkt celowania: głowa, a w długiej serii i przy zasłoniętej głowie — tułów.
    const head = (this.aimHead && sight.head && c.arms.recoilIndex < 4) || !sight.body;
    if (head) headPos(t, v);
    else v.set(t.body.pos.x, t.body.pos.y + t.body.height * 0.66, t.body.pos.z);
    if (!sight.visible && this.contact) {
      v.x = this.contact.pos.x;
      v.z = this.contact.pos.z;
    }
    const size = Math.atan2(head ? 0.13 : 0.2, dist);
    const off = this.face(v.x, v.y, v.z, size, dt);

    if (!this.readyWeapon(dist)) {
      this.combatMove(dist, null);
      return;
    }
    const g = activeGun(c);
    if (!g) {
      this.knifeFight(dist, off);
      return;
    }
    const def = GUNS[g.id];
    if (now > this.hideAt && dist > 5 && this.wantsCover(def, g.ammo, dist, off, size) && this.takeCover(g.ammo < 4 ? 'reload' : c.arms.shots > 0 && def.kind === 'sniper' && !def.auto ? 'bolt' : 'hurt', t.body.pos)) return;
    if (g.ammo === 0) cmd.reload = true;
    else if (!this.trigger.setup(cmd, dist, now)) this.trigger.pull(cmd, dist, off, size, sight.visible || now - sight.lastSeen < 0.2, now);
    if (this.trigger.ended && match.rng.chance(diff.strafe)) {
      this.strafeDir = match.rng.chance(0.5) ? 1 : -1;
      this.strafeUntil = now + match.rng.range(0.18, 0.42);
      this.trigger.hold(this.strafeUntil);
    }
    this.combatMove(dist, def);
  }

  /** Czy w tej chwili rozsądniej się cofnąć niż strzelać dalej. */
  private wantsCover(def: GunDef, ammo: number, dist: number, off: number, size: number): boolean {
    const { match, c, diff } = this;
    const r = match.rng;
    if (ammo === 0) return true;
    // Snajper z ryglem: strzał, krok za róg, powrót.
    if (def.kind === 'sniper' && !def.auto) {
      if (c.arms.nextAttack - match.now < 0.6 || dist < 12) return false;
      this.hideAt = match.now + 0.7;
      return r.chance(0.15 + 0.6 * diff.strafe);
    }
    if (match.now - this.hurtAt > 0.3 || c.hp > 50 || dist < 7 || off < size * 1.6) return false;
    this.hideAt = match.now + 0.4;
    return r.chance((0.25 + 0.5 * diff.strafe) * (1.25 - 0.7 * this.nerve));
  }

  /** Dba, by w ręce było coś, czym da się walczyć; `false` = trwa zmiana broni. */
  private readyWeapon(dist: number): boolean {
    const { c, cmd, match } = this;
    const a = c.arms;
    const t = this.target!;
    if (this.zeus) {
      if (!a.taser || a.taser.ammo === 0 || dist > 8 || Math.abs(t.body.pos.y - c.body.pos.y) > 1.2) this.zeus = false;
      else if (a.active === 'zeus') return true;
      else {
        // Pierwsze naciśnięcie wyciąga nóż, drugie paralizator.
        cmd.select = 'knife';
        return false;
      }
    }
    const p = a.primary;
    const s = a.secondary;
    const pick = p && p.ammo + p.reserve > 0 ? 'primary' : s && s.ammo + s.reserve > 0 ? 'secondary' : null;
    if (!pick) {
      if (a.active !== 'knife') cmd.select = 'knife';
      return a.active === 'knife';
    }
    const g = activeGun(c);
    if (!g || g.id === 'zeus') {
      cmd.select = pick;
      return false;
    }
    const def = GUNS[g.id];
    if (def.slot === 'primary' && s && s.ammo > 0) {
      // Pusty magazynek z bliska: pistolet jest szybszy niż przeładowanie. Snajper w zwarciu też go wyciąga.
      const bolt = def.kind === 'sniper' && !def.auto && dist < 7 && a.nextAttack - match.now > 0.5;
      if (((g.ammo === 0 || (a.reloadEnd > 0 && !def.shellReload && a.reloadEnd - match.now > 0.8)) && dist < 18) || bolt) {
        cmd.select = 'secondary';
        return false;
      }
    } else if (def.slot === 'secondary' && p && p.ammo > 0 && (g.ammo === 0 || (GUNS[p.id].kind !== 'sniper' && a.shots === 0))) {
      cmd.select = 'primary';
      return false;
    }
    return true;
  }

  private knifeFight(dist: number, off: number): void {
    const { cmd, c, match } = this;
    this.chase();
    if (dist > 1.75 || off > 0.35) return;
    const t = this.target!;
    const back = Math.abs(wrapAngle(t.yaw - c.yaw)) < 1;
    if (dist < 1.4 && (back || t.hp <= 55)) cmd.attack2 = true;
    else if (match.now >= c.arms.nextAttack) cmd.attack = true;
  }

  /** Biegiem do celu: na wprost, a gdy coś stoi na drodze — trasą. */
  private chase(): void {
    const { c, match } = this;
    const p = c.body.pos;
    const q = this.target!.body.pos;
    if (match.nav.lineWalkable(p.x, p.z, q.x, q.z, 0) || q.distanceToSquared(p) < 2.5) this.moveTowards(q, 1);
    else this.walkPath(q, 6);
  }

  /** `def` = null, gdy trwa zmiana broni. */
  private combatMove(dist: number, def: GunDef | null): void {
    const { match, c, cmd } = this;
    const now = match.now;
    const r = match.rng;
    const a = c.arms;
    if (this.zeus || def?.kind === 'taser') return this.chase();
    if (!def || (a.reloadEnd > 0 && !def.shellReload)) {
      if (now > this.strafeUntil) {
        this.strafeDir = r.chance(0.5) ? 1 : -1;
        this.strafeUntil = now + r.range(0.35, 0.8);
      }
      return this.strafe(this.strafeDir, 1);
    }
    const far = bestRange(def);
    if (dist > far + 1 && dist < maxRange(def) + 14 && c.hp > 25) {
      // Pistolet maszynowy i strzelba skracają dystans, omijając prostą linię ognia.
      const p = c.body.pos;
      const q = this.target!.body.pos;
      const k = 1.6 / dist;
      if (match.nav.lineWalkable(p.x, p.z, p.x + (q.x - p.x) * k, p.z + (q.z - p.z) * k, 0)) {
        if (now > this.strafeUntil) {
          this.strafeDir = -this.strafeDir || 1;
          this.strafeUntil = now + r.range(0.3, 0.6);
        }
        const dx = (q.x - p.x) / dist;
        const dz = (q.z - p.z) / dist;
        return this.applyWish(dx - dz * 0.45 * this.strafeDir, dz + dx * 0.45 * this.strafeDir, 1);
      }
    }
    if (dist < runRange(def)) {
      if (now > this.strafeUntil + 0.05) {
        this.strafeDir = -this.strafeDir || 1;
        this.strafeUntil = now + r.range(0.3, 0.7);
      }
      return this.strafe(this.strafeDir, 1);
    }
    if (now < this.strafeUntil) return this.strafe(this.strafeDir, 1);
    this.brake();
    if (this.crouchFight && dist > 5 && Math.hypot(c.body.vel.x, c.body.vel.z) < 1.5) {
      // Kucanie tylko, gdy nie zasłoni nam celu niska osłona.
      v.set(c.body.pos.x, c.body.pos.y + 1.17, c.body.pos.z);
      headPos(this.target!, w);
      if (match.world.clear(v, w, SOLID_SIGHT)) cmd.crouch = true;
      else this.crouchFight = false;
    }
  }

  private actBlind(dt: number): void {
    const { match, c, cmd } = this;
    this.dropNade();
    this.searching = false;
    // Oślepiony: cofa się i czasem strzela na pamięć.
    if (this.contact && match.now - this.contact.time < 1.2 && c.id % 3 !== 0) {
      const g = activeGun(c);
      if (g && GUNS[g.id].auto && g.ammo > 6) cmd.attack = true;
    }
    this.aim.look(cmd, cmd.yaw + Math.sin(match.now * 3) * 0.02, 0, dt, 0.3);
    if (this.order.kind === 'defuse' && c.defusing > 0) cmd.use = true;
    else {
      // Strona wybrana raz: stała, wymuszana co tick, przy ścianie zmieniała się tam i z powrotem, a bot drżał.
      if (match.now > this.strafeUntil) {
        this.strafeDir = match.rng.chance(0.5) ? 1 : -1;
        this.strafeUntil = match.now + match.rng.range(0.5, 1);
      }
      this.strafe(this.strafeDir, 0.6);
    }
  }

  // --- granaty -------------------------------------------------------------------

  canNade(kind: NadeId): boolean {
    const { c, order: o } = this;
    if (c.planting > 0 || c.defusing > 0 || (o.kind === 'plant' && o.pos.distanceToSquared(c.body.pos) < 9)) return false;
    return !this.nade && !this.searching && !this.later && !this.target && this.match.now > this.nadeCooldown && c.arms.nades[kind] > 0 && c.body.onGround;
  }

  /** Rezygnuje z rzutu, jeśli zawleczka jeszcze siedzi. */
  private dropNade(): void {
    if (!this.nade || this.nade.stage > 0) return;
    this.nade.fail?.();
    this.nade = null;
  }

  /** Czy flash w tym miejscu oślepiłby gracza albo kilku kolegów. */
  private wouldBlindMates(to: Vector3): boolean {
    const { match, c } = this;
    let bots = 0;
    for (const m of match.combatants) {
      if (m === c || m.team !== c.team || !m.alive || m.body.pos.distanceToSquared(to) > 900) continue;
      const yaw = yawTo(to.x - m.body.pos.x, to.z - m.body.pos.z);
      if (Math.abs(wrapAngle(yaw - m.yaw)) > 1.1 || !match.world.clear(eyePos(m, eBuf), w.set(to.x, to.y + 1.5, to.z), SOLID_SIGHT)) continue;
      if (m.human || ++bots >= 2) return true;
    }
    return false;
  }

  /** Zaczyna szukać kąta rzutu; `true` = szuka, a wynik przyjdzie po kilku tickach (`fail`, gdy się nie da). */
  throwAt(kind: NadeId, to: Vector3, fail: (() => void) | null = null): boolean {
    if (!this.canNade(kind)) return false;
    const { c, match } = this;
    // Nie pod własne nogi.
    if ((kind === 'molotov' || kind === 'he') && to.distanceTo(c.body.pos) < 5.5) return false;
    if (to.distanceToSquared(c.body.pos) > 36 * 36) return false;
    // Ani pod nogi kolegów, gdy ogień rani też swoich.
    if (match.teamFire && (kind === 'molotov' || kind === 'he') && match.combatants.some((m) => m.team === c.team && m.alive && m.body.pos.distanceToSquared(to) < 20)) return false;
    if (kind === 'flash' && this.wouldBlindMates(to)) return false;
    const plan: NadePlan = { kind, to: to.clone(), fail, tries: 0 };
    const ct = this.contact;
    if (ct && match.now - ct.time < 3) {
      // Nie na oczach wroga: najpierw za róg, a rzut dopiero stamtąd.
      w.set(ct.pos.x, ct.pos.y + 1.45, ct.pos.z);
      eyePos(c, eBuf);
      if (match.world.clear(eBuf, w, SOLID_SIGHT) && !match.grenades.smokeBlocks(eBuf, w)) {
        this.nadeCooldown = match.now + 1.2;
        if (this.hide || match.now < this.hideAt || !this.takeCover('nade', ct.pos)) return false;
        this.later = plan;
        return true;
      }
    }
    this.seek(plan);
    return true;
  }

  /** Kąt liczymy dla postawy stojącej: do rzutu bot i tak wstaje. */
  private seek(plan: NadePlan): void {
    const { pos } = this.c.body;
    this.nadeAim.begin(plan.kind, eBuf.set(pos.x, pos.y + STAND_HEIGHT - EYE_BELOW_TOP, pos.z), plan.to);
    this.plan = plan;
    this.searching = true;
    this.nadeCooldown = this.match.now + 4;
  }

  private findThrow(): void {
    const r = this.nadeAim.step(this.match.world);
    if (r === null) return;
    this.searching = false;
    const plan = this.plan!;
    if (r) this.nade = { ...plan, ...r, stage: 0, until: this.match.now + 3.5 };
    else plan.fail?.();
    this.plan = null;
  }

  /** Ostatnie spojrzenie przed wyjęciem zawleczki: czy stąd, gdzie naprawdę stoi, granat doleci. */
  private flies(n: NadeTask): boolean {
    const { world } = this.match;
    eyePos(this.c, eBuf);
    predictThrow(world, eBuf, n.yaw, n.pitch, n.power, nadeTime(n.kind), v, n.kind === 'molotov');
    return nadeMiss(world, n.kind, v, n.to, eBuf) < 2.8;
  }

  private actNade(dt: number): void {
    const { match, c, cmd } = this;
    this.brake();
    const n = this.nade;
    if (!n) return;
    if (match.now > n.until) {
      this.dropNade();
      this.nade = null;
      return;
    }
    const off = this.aim.look(cmd, n.yaw, n.pitch, dt, 1);
    const speed = Math.hypot(c.body.vel.x, c.body.vel.z);
    if (n.stage === 0) {
      if (c.arms.active !== n.kind) {
        cmd.select = n.kind;
        return;
      }
      if (match.now < c.arms.readyAt || off > 2.5 * DEG || speed > 0.1 || c.body.duck > 0.01) return;
      if (this.flies(n)) n.stage = 1;
      else if (n.tries < 2) {
        this.nade = null;
        this.seek({ kind: n.kind, to: n.to, fail: n.fail, tries: n.tries + 1 });
      } else this.dropNade();
      return;
    }
    if (n.stage === 1) {
      if (n.power > 0.25) cmd.attack = true;
      if (n.power < 0.75) cmd.attack2 = true;
      if (c.arms.nadeState === 1 && match.now - c.arms.nadePullAt > 0.38 && off < 1.2 * DEG) {
        cmd.attack = cmd.attack2 = false;
        n.stage = 2;
        n.until = match.now + 0.7;
      }
      return;
    }
    if (c.arms.active !== n.kind) this.nade = null;
  }

  /** Rzut z `Lineup`: na miejscu sprawdza, czy naprawdę doleci, a jak nie — szuka własnego kąta. */
  private lineupThrow(o: Extract<Order, { kind: 'lineup' }>): void {
    const { nade } = o;
    const { pos } = this.c.body;
    predictThrow(this.match.world, eBuf.set(pos.x, pos.y + STAND_HEIGHT - EYE_BELOW_TOP, pos.z), nade.yaw, nade.pitch, nade.power, nadeTime(nade.kind), v, nade.kind === 'molotov');
    if (Math.hypot(v.x - o.to.x, v.z - o.to.z) < 2.5) this.nade = { ...nade, to: o.to.clone(), fail: null, tries: 0, stage: 0, until: this.match.now + 4 };
    else this.throwAt(nade.kind, o.to);
  }

  // --- wykonywanie rozkazów ----------------------------------------------------------

  private followOrder(dt: number): void {
    const { match, c, cmd } = this;
    const o = this.order;
    const now = match.now;
    if (o.kind !== 'plant' && o.kind !== 'defuse') {
      if (now < this.swingUntil && now >= this.swingFrom) {
        if (this.swingPos.distanceToSquared(c.body.pos) < 5) this.swingUntil = 0;
        this.preAimUntil = now + 0.5;
        this.travel(this.swingPos, dt, false);
        return;
      }
      if (this.fetchId >= 0 && this.fetch(dt)) return;
    }
    switch (o.kind) {
      case 'idle':
        this.brake();
        this.watch([], dt);
        return;
      case 'hold': {
        const d = Math.hypot(o.spot.pos.x - c.body.pos.x, o.spot.pos.z - c.body.pos.z);
        if (!this.arrived && d < 0.5) {
          this.arrived = true;
          this.lookUntil = Math.min(this.lookUntil, this.glanceUntil);
        }
        if (this.arrived && d > 1.9) this.arrived = false;
        if (this.arrived) {
          this.standStill();
          cmd.crouch = o.spot.crouch && !cmd.forward && !cmd.side;
          this.watch(o.spot.look, dt);
          const g = activeGun(c);
          const zoom = g && GUNS[g.id].zoom;
          // Luneta w gotowości; celownik karabinu tylko przy długiej linii strzału.
          if (zoom && c.arms.zoom === 0 && c.arms.reloadEnd === 0 && now >= c.arms.readyAt && (GUNS[g.id].kind === 'sniper' || o.spot.sniper)) cmd.attack2 = !c.arms.trigger2Held;
        } else this.travel(o.spot.pos, dt, false);
        return;
      }
      case 'route': {
        const end = o.points.length - 1;
        const p = o.points[Math.min(o.index, end)];
        const d = Math.hypot(p.x - c.body.pos.x, p.z - c.body.pos.z);
        if (d < (o.index === end ? 1.4 : 2.2)) {
          if (o.index < o.hold && now >= this.goAt) o.index++;
          else this.arrived = true;
        } else if (d > 5) this.arrived = false;
        // Ciasna zbiórka: kto nie mieści się przy punkcie, staje za kolegami.
        else if (o.index === o.hold && !this.arrived && this.crowded()) this.arrived = true;
        if (this.arrived) {
          this.standStill();
          cmd.crouch = c.id % 3 === 0 && !cmd.forward && !cmd.side;
          w.copy(o.points[Math.min(o.index + 1, end)]);
          w.y += 1.5;
          this.watch([w], dt);
        } else {
          // Ostatni odcinek przed zbiórką cicho, żeby nie zdradzić kierunku ataku.
          const sneak = o.index === o.hold && o.hold < end && d < 9 && this.nerve < 0.75 && now - match.liveStart > 8;
          this.travel(p, dt, sneak);
        }
        return;
      }
      case 'plant': {
        const site = match.siteAt(c.body.pos);
        const d = Math.hypot(o.pos.x - c.body.pos.x, o.pos.z - c.body.pos.z);
        if (c.planting > 0 || (site && d < 0.7)) {
          cmd.use = true;
          this.brake();
          this.aim.look(cmd, cmd.yaw, -0.6, dt, 0.5);
        } else this.travel(o.pos, dt, false);
        return;
      }
      case 'defuse': {
        const b = match.bomb.pos;
        const d = Math.hypot(b.x - c.body.pos.x, b.z - c.body.pos.z);
        if (d < 1.1 || (c.defusing > 0 && d < 1.6)) {
          this.brake();
          if (match.canDefuse(c)) cmd.use = true;
          v.copy(b);
          this.turnTo(v, dt, 0.6);
        } else this.travel(b, dt, d < 14 && match.bomb.explodeAt - now > match.defuseTime(c) + 6);
        return;
      }
      case 'goto': {
        const d = Math.hypot(o.pos.x - c.body.pos.x, o.pos.z - c.body.pos.z);
        if (d < (o.pass ? 1.6 : 0.8)) this.arrived = true;
        else if (d > 2) this.arrived = false;
        this.waiting = o.gather !== undefined && !this.arrived && this.left < o.gather;
        if ((this.arrived && !o.pass) || this.waiting) {
          this.standStill();
          if (this.waiting && this.path) {
            w.copy(this.path[Math.min(this.pathI + 1, this.path.length - 1)]);
            w.y += 1.5;
            this.watch([w], dt);
          } else this.watch(o.look ? [o.look] : [], dt);
        } else this.travel(o.pos, dt, o.quiet);
        return;
      }
      case 'follow':
        this.follow(o.who, o.slot, dt);
        return;
      case 'lineup': {
        const d = Math.hypot(o.from.x - c.body.pos.x, o.from.z - c.body.pos.z);
        if (!this.arrived && d < 0.25) {
          this.arrived = true;
          this.lineupThrow(o);
        } else if (this.arrived) this.standStill();
        else if (d < 1.2) {
          this.applyWish(o.from.x - c.body.pos.x, o.from.z - c.body.pos.z, d < 0.5 ? 0.4 : 0.8);
          this.travelLook(dt);
          this.checkStuck(dt);
        } else this.travel(o.from, dt, false);
      }
    }
  }

  /** Czy obok stoi już kolega, który dotarł na miejsce. */
  private crowded(): boolean {
    const { match, c } = this;
    for (const b of match.director.bots.values())
      if (b !== this && b.arrived && b.c.alive && b.c.team === c.team && b.c.body.pos.distanceToSquared(c.body.pos) < 2.2) return true;
    return false;
  }

  /** Zejście z drogi po lepszą broń. */
  private fetch(dt: number): boolean {
    const { match, c } = this;
    const d = match.drops.find((x) => x.id === this.fetchId);
    const age = this.contact ? match.now - this.contact.time : Infinity;
    if (!d || match.now > this.fetchUntil || age < 2) {
      this.fetchId = -1;
      this.fetchAt = match.now + 6;
      return false;
    }
    if (d.pos.distanceTo(c.body.pos) < 1.4) {
      this.turnTo(d.pos, dt, 1);
      // Zestaw podnosi się sam, a klawisz mógłby zabrać broń leżącą obok.
      if (d.gun) this.cmd.use = true;
    } else this.turnTo(d.pos, dt, 0.6);
    this.moveTowards(d.pos, 1);
    return true;
  }

  /** Postój: hamuje i schodzi z drogi człowiekowi, który chce tędy przejść. */
  private standStill(): void {
    this.brake();
    const { c, match } = this;
    if (c.planting > 0 || c.defusing > 0) return;
    for (const o of match.combatants) {
      if (!o.human || !o.alive || o.team !== c.team) continue;
      const dx = c.body.pos.x - o.body.pos.x;
      const dz = c.body.pos.z - o.body.pos.z;
      const d = Math.hypot(dx, dz);
      const sp = Math.hypot(o.body.vel.x, o.body.vel.z);
      if (d > 1.7 || d < 0.01 || sp < 0.8 || (o.body.vel.x * dx + o.body.vel.z * dz) / (d * sp) < 0.5) continue;
      const side = o.body.vel.x * dz - o.body.vel.z * dx > 0 ? 1 : -1;
      const nx = (-o.body.vel.z / sp) * side;
      const nz = (o.body.vel.x / sp) * side;
      const p = c.body.pos;
      const k = match.nav.lineWalkable(p.x, p.z, p.x + nx * 0.9, p.z + nz * 0.9, 0) ? 1 : -1;
      this.applyWish(nx * k, nz * k, 1);
      return;
    }
  }

  /** Idzie śladem gracza w odstępie; na postoju obstawia inny kierunek niż on. */
  private follow(who: Combatant, slot: number, dt: number): void {
    const { match, c, cmd } = this;
    const { orders } = match.director;
    const now = match.now;
    const p = c.body.pos;
    const lead = who.body.pos;
    const sp = Math.hypot(who.body.vel.x, who.body.vel.z);
    const dLead = Math.hypot(lead.x - p.x, lead.z - p.z);
    this.arrived = false;
    if (orders.stillFor(who) > 1.1 && dLead < 7) {
      if (this.postOf.distanceToSquared(lead) > 4) this.pickPost(who, slot);
      const d = Math.hypot(this.post.x - p.x, this.post.z - p.z);
      if (d > 0.5) this.walkPath(this.post, 0.3);
      else {
        this.arrived = true;
        this.standStill();
      }
      dirFromAngles(this.postYaw, 0, v);
      w.copy(eye).addScaledVector(v, 9);
      this.watch([w], dt);
      cmd.walk = true;
      return;
    }
    this.postOf.set(1e9, 0, 0);
    const back = 2.4 + slot * 1.9;
    orders.trail(who, back, v);
    const goal = look.copy(v);
    const d = Math.hypot(goal.x - p.x, goal.z - p.z);
    if (dLead < 1.5 && sp > 0.8) this.standStill();
    else if (d > 0.7 && dLead > back * 0.7) {
      if (match.nav.lineWalkable(p.x, p.z, goal.x, goal.z, 1)) {
        this.path = null;
        this.pathGoal.set(1e9, 0, 0);
        this.moveTowards(goal, 1);
      } else this.walkPath(goal, 5);
      this.checkStuck(dt);
    } else this.brake();
    if (dLead < back + 3 && (who.body.walking || who.body.duck > 0.5)) cmd.walk = true;
    // Każdy patrzy gdzie indziej: pierwszy w głąb, dalsi na boki i czasem za siebie.
    const ct = this.contact;
    if (ct && now - ct.time < 4) {
      w.set(ct.pos.x, ct.pos.y + 1.45, ct.pos.z);
      this.turnTo(w, dt, 0.8);
      return;
    }
    if (now > this.scanAt) {
      this.scanAt = now + match.rng.range(0.9, 1.9);
      const side = slot % 2 ? -1 : 1;
      const behind = slot > 0 && match.rng.chance(0.25);
      this.postYaw = who.yaw + side * (behind ? 2.6 : slot === 0 ? match.rng.range(0.35, 0.8) : match.rng.range(0.7, 1.5));
    }
    this.aim.look(cmd, this.postYaw, 0, dt, 0.5);
  }

  /** Miejsce obok stojącego gracza: poza jego celownikiem, nie w przejściu, z własnym kierunkiem do pilnowania. */
  private pickPost(who: Combatant, slot: number): void {
    const { match, c } = this;
    const { nav, world, rng } = match;
    const lead = who.body.pos;
    this.postOf.copy(lead);
    const taken = match.director.orders.posts(this);
    let best = -Infinity;
    this.post.copy(c.body.pos);
    for (let i = 0; i < 14; i++) {
      const rel = 0.9 + (i / 13) * (Math.PI * 2 - 1.8);
      const r = 1.9 + (i % 3) * 0.8;
      const x = lead.x - Math.sin(who.yaw + rel) * r;
      const z = lead.z - Math.cos(who.yaw + rel) * r;
      const k = nav.index(x, z);
      if (k < 0 || !nav.walkable[k] || Math.abs(nav.height[k] - lead.y) > 1 || !nav.lineWalkable(lead.x, lead.z, x, z, 0)) continue;
      let score = Math.min(3, nav.clearance[k]) * 0.6 - Math.hypot(x - c.body.pos.x, z - c.body.pos.z) * 0.25 + rng.range(0, 0.5);
      for (const t of taken) score -= Math.max(0, 2.2 - Math.hypot(t.x - x, t.z - z)) * 2;
      if (score <= best) continue;
      best = score;
      this.post.set(x, nav.height[k], z);
    }
    // Najdłuższa linia wzroku po swojej stronie.
    const want = who.yaw + [Math.PI, 1.7, -1.7][slot % 3];
    let far = -1;
    eBuf.set(this.post.x, this.post.y + 1.6, this.post.z);
    for (let i = -2; i <= 2; i++) {
      const yaw = want + i * 0.28;
      dirFromAngles(yaw, 0, v);
      w.copy(eBuf).addScaledVector(v, 30);
      const d = world.raycast(eBuf, w, SOLID_SIGHT, trace).fraction;
      if (d <= far) continue;
      far = d;
      this.postYaw = yaw;
    }
  }

  /** Miejsce, które towarzysz gracza zajął na postoju. */
  get postPos(): Vector3 {
    return this.post;
  }

  /** Najbliższe widoczne miejsce, w którym lubi stawać gracz; trafia do `lookAt`. `ahead` = tylko przed sobą, na drodze. */
  private findMark(range: number, ahead: boolean): boolean {
    const { c, match } = this;
    let best = range;
    let found = false;
    for (const m of this.marks) {
      const d = m.distanceTo(eye);
      if (d > best || d < 3 || (ahead && (m.x - eye.x) * c.body.vel.x + (m.z - eye.z) * c.body.vel.z < 0) || !match.world.clear(eye, m, SOLID_SIGHT)) continue;
      best = d;
      this.lookAt.copy(m);
      found = true;
    }
    return found;
  }

  /** Pilnowanie kątów: rozglądanie się między punktami, reakcja na dźwięki. */
  private watch(points: Vector3[], dt: number): void {
    const { match } = this;
    const now = match.now;
    if (now > this.lookUntil) {
      this.lookUntil = now + match.rng.range(1.6, 4.2);
      const ct = this.contact;
      if (ct && now - ct.time < 5) {
        w.set(ct.pos.x, ct.pos.y + 1.45, ct.pos.z);
        if (points.length === 0 || match.world.clear(eye, w, SOLID_SIGHT)) this.lookAt.copy(w);
        else {
          let best = points[0];
          for (const p of points) if (p.distanceToSquared(w) < best.distanceToSquared(w)) best = p;
          this.lookAt.copy(best);
        }
      } else if (this.marks.length && match.rng.chance(0.35) && this.findMark(45, false)) {
        // Spogląda tam, skąd gracz zwykle strzela.
      } else if (points.length) {
        if (match.rng.chance(0.55)) this.lookIndex = 0;
        else this.lookIndex = (this.lookIndex + 1) % points.length;
        this.lookAt.copy(points[this.lookIndex]);
      } else {
        dirFromAngles(this.cmd.yaw + match.rng.range(-1.3, 1.3), 0, v);
        this.lookAt.copy(eye).addScaledVector(v, 8);
      }
      this.lookAt.x += match.rng.range(-0.25, 0.25);
      this.lookAt.z += match.rng.range(-0.25, 0.25);
      if (!ct || now - ct.time >= 5) this.avoidWall();
      this.hasLook = true;
    }
    if (this.hasLook) this.turnTo(this.lookAt, dt, 0.7);
  }

  /** Punkt za ścianą tuż przed nosem niczego nie pilnuje: lepiej patrzeć tam, gdzie w tę stronę widać najdalej. */
  private avoidWall(): void {
    const { world } = this.match;
    const yaw = yawTo(this.lookAt.x - eye.x, this.lookAt.z - eye.z);
    if (world.raycast(eye, this.lookAt, SOLID_SIGHT, trace).fraction >= 1 || trace.end.distanceToSquared(eye) > 16) return;
    let far = 0;
    for (let i = -4; i <= 4; i++) {
      dirFromAngles(yaw + i * 0.3, 0, v);
      w.copy(eye).addScaledVector(v, 30);
      const f = world.raycast(eye, w, SOLID_SIGHT, trace).fraction * (1 - 0.06 * Math.abs(i));
      if (f <= far) continue;
      far = f;
      this.lookAt.copy(trace.end);
    }
  }

  // --- ruch ------------------------------------------------------------------------------

  private readonly onPath = (path: Vector3[] | null): void => {
    const { match, c } = this;
    this.asking = false;
    this.pathGoal.copy(this.askGoal);
    if (!path) {
      this.path = null;
      this.lost = true;
      this.repathAt = match.now + 1.5;
      return;
    }
    this.path = path;
    this.repathAt = match.now + 7 + match.rng.next() * 4;
    this.pathI = Math.min(1, path.length - 1);
    // W czasie liczenia bot zdążył przejść kawałek.
    const p = c.body.pos;
    while (this.pathI < Math.min(3, path.length - 1) && match.nav.lineWalkable(p.x, p.z, path[this.pathI + 1].x, path[this.pathI + 1].z, 2)) this.pathI++;
  };

  private ask(goal: Vector3): void {
    if (this.asking && this.askGoal.distanceToSquared(goal) < 0.5) return;
    this.asking = true;
    this.askGoal.copy(goal);
    const { director } = this.match;
    director.paths.request(this.c.id, this.c.body.pos, goal, this.seed, director.danger[this.c.team], this.onPath);
  }

  /** Krok po trasie do celu; `slack` — o ile (m²) cel może się przesunąć bez liczenia od nowa. */
  private walkPath(goal: Vector3, slack: number): boolean {
    const { match, c } = this;
    const now = match.now;
    if (now >= this.repathAt || this.pathGoal.distanceToSquared(goal) > slack) this.ask(goal);
    const { path } = this;
    if (!path || !path.length) {
      this.brake();
      return false;
    }
    while (this.pathI < path.length - 1) {
      const p = path[this.pathI];
      if (Math.hypot(p.x - c.body.pos.x, p.z - c.body.pos.z) >= 0.45) break;
      this.pathI++;
    }
    const wp = path[this.pathI];
    // Spadł z krawędzi albo został zepchnięty poziom niżej — stara ścieżka jest nieaktualna.
    if (Math.abs(wp.y - c.body.pos.y) > 0.9 && Math.hypot(wp.x - c.body.pos.x, wp.z - c.body.pos.z) < 1.6 && c.body.onGround)
      this.repathAt = Math.min(this.repathAt, now + 0.1);
    // Zepchnięty za róg nie dojdzie do punktu na wprost.
    if (now > this.lineAt) {
      const clear = match.nav.lineWalkable(c.body.pos.x, c.body.pos.z, wp.x, wp.z, 0);
      this.lineAt = now + (clear ? 0.25 : 1.2);
      if (!clear) this.repathAt = Math.min(this.repathAt, now);
    }
    this.moveTowards(wp, 1);
    return true;
  }

  private travel(goal: Vector3, dt: number, quiet: boolean): void {
    const { match, c, cmd } = this;
    const now = match.now;
    if (!this.walkPath(goal, 0.5)) {
      this.watch([], dt);
      return;
    }
    const ct = this.contact;
    if (quiet || (ct && ct.time > now - 3 && now >= this.swingUntil && match.mode.respawn === 0 && ct.pos.distanceTo(c.body.pos) < 16 && this.nerve < 0.5)) cmd.walk = true;
    this.travelLook(dt);
    this.checkStuck(dt);
  }

  /** Patrzy w głąb trasy, a po drodze sprawdza typowe pozycje przeciwnika. */
  private travelLook(dt: number): void {
    const { match, c } = this;
    const now = match.now;
    if (now > this.scanAt) {
      this.scanAt = now + match.rng.range(0.35, 0.65);
      const ct = this.contact;
      this.hasLook = false;
      if (ct && now - ct.time < 3.5 && ct.pos.distanceTo(c.body.pos) < 32) {
        this.lookAt.set(ct.pos.x, ct.pos.y + 1.45, ct.pos.z);
        this.hasLook = now < this.preAimUntil || ct.pos.distanceTo(c.body.pos) < 12 || match.world.clear(eye, this.lookAt, SOLID_SIGHT);
      }
      if (!this.hasLook && this.marks.length && match.rng.chance(0.7)) this.hasLook = this.findMark(32, true);
      if (!this.hasLook) {
        const use = c.team === 'T' ? 'hold' : 'post';
        const want = c.team === 'CT' && match.bomb.state !== 'planted' && match.mode.respawn === 0 ? null : use;
        if (want) {
          let bestD = 26;
          const { spots } = match.map;
          const start = match.rng.int(0, spots.length - 1);
          let rays = 0;
          for (let i = 0; i < spots.length && rays < 4; i++) {
            const s = spots[(start + i) % spots.length];
            if (!s.use.includes(want)) continue;
            const d = s.pos.distanceTo(c.body.pos);
            if (d > bestD || d < 3) continue;
            v.set(s.pos.x, s.pos.y + 1.5, s.pos.z);
            if ((v.x - eye.x) * c.body.vel.x + (v.z - eye.z) * c.body.vel.z < 0) continue;
            rays++;
            if (match.world.clear(eye, v, SOLID_SIGHT)) {
              bestD = d;
              this.lookAt.copy(v);
              this.hasLook = true;
            }
          }
        }
      }
    }
    if (this.hasLook) {
      this.turnTo(this.lookAt, dt, 0.8);
      return;
    }
    const { path } = this;
    if (!path) return;
    let i = this.pathI;
    let left = 7;
    look.copy(c.body.pos);
    while (i < path.length) {
      const d = look.distanceTo(path[i]);
      if (d >= left) {
        look.lerp(path[i], left / d);
        left = 0;
        break;
      }
      left -= d;
      look.copy(path[i]);
      i++;
    }
    if (look.distanceToSquared(c.body.pos) < 1) return;
    look.y += 1.5;
    this.turnTo(look, dt, 0.65);
  }

  private moveTowards(p: Vector3, scale: number): void {
    const c = this.c;
    let dx = p.x - c.body.pos.x;
    let dz = p.z - c.body.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.05) return;
    dx /= d;
    dz /= d;
    // Omijanie kolegów z drużyny.
    for (const o of this.match.combatants) {
      if (o === c || !o.alive || o.team !== c.team) continue;
      const ox = o.body.pos.x - c.body.pos.x;
      const oz = o.body.pos.z - c.body.pos.z;
      if (Math.abs(ox) > 1.5 || Math.abs(oz) > 1.5) continue;
      const od = Math.hypot(ox, oz);
      if (od > 1.5 || od < 0.01 || (ox * dx + oz * dz) / od < 0.3) continue;
      // Kolega po stronie (-dz, dx) → odbijamy w przeciwną.
      const side = Math.sign(dx * oz - dz * ox) || (c.id % 2 ? 1 : -1);
      const k = (1.5 - od) * 0.7 * -side;
      const px = -dz * k;
      const pz = dx * k;
      dx += px;
      dz += pz;
    }
    const now = this.match.now;
    if (now < this.unstickUntil) {
      const tx = dx;
      dx = dx * 0.35 - dz * this.unstickDir;
      dz = dz * 0.35 + tx * this.unstickDir;
    }
    this.applyWish(dx, dz, scale);
  }

  private applyWish(wx: number, wz: number, scale: number): void {
    const yaw = this.cmd.yaw;
    const l = Math.hypot(wx, wz) || 1;
    wx /= l;
    wz /= l;
    this.cmd.forward = (wx * -Math.sin(yaw) + wz * -Math.cos(yaw)) * scale;
    this.cmd.side = (wx * Math.cos(yaw) + wz * -Math.sin(yaw)) * scale;
  }

  private strafe(dir: number, scale: number): void {
    const { c, match } = this;
    const yaw = this.cmd.yaw;
    const rx = Math.cos(yaw) * dir;
    const rz = -Math.sin(yaw) * dir;
    const p = c.body.pos;
    if (match.nav.lineWalkable(p.x, p.z, p.x + rx * 1.1, p.z + rz * 1.1, 0)) this.applyWish(rx, rz, scale);
    else if (match.nav.lineWalkable(p.x, p.z, p.x - rx * 1.1, p.z - rz * 1.1, 0)) {
      this.strafeDir = -dir;
      this.applyWish(-rx, -rz, scale);
    } else this.brake();
  }

  /** Counter-strafe: aktywne hamowanie zamiast ślizgu na tarciu. */
  private brake(): void {
    const vel = this.c.body.vel;
    const sp = Math.hypot(vel.x, vel.z);
    if (sp > 1.1) this.applyWish(-vel.x, -vel.z, 1);
  }

  private checkStuck(dt: number): void {
    const { c, match } = this;
    const now = match.now;
    this.walked += dt;
    const span = now - this.lastPosAt;
    if (span < 0.5) return;
    // Postój w strzelaninie to nie zacięcie: bez tego bot zaraz po niej gubił trasę i skakał w miejscu.
    const tried = this.walked > span * 0.7;
    this.walked = 0;
    const moved = Math.hypot(c.body.pos.x - this.lastPos.x, c.body.pos.z - this.lastPos.z);
    this.stuckTime = tried && moved < 0.45 && span < 1 ? this.stuckTime + span : 0;
    this.lastPos.copy(c.body.pos);
    this.lastPosAt = now;
    if (now < this.unstickRest) return;
    if (this.stuckTime > 0.9) {
      this.unstickRest = now + 1.4;
      this.unstickDir = this.freeSide();
      this.unstickUntil = now + 0.45;
      this.jumpNow = this.stuckTime > 1.4;
      this.path = null;
      this.repathAt = 0;
      // Uparcie nie może dojść w to samo miejsce: tyle musi wystarczyć.
      if (this.stuckTime > 2.4) this.lost = true;
      match.director.onStuck(c);
    } else if (this.stuckTime > 0 && moved < 0.15) {
      // Zaczepił barkiem o róg: krok w wolną stronę wystarczy, trasa jest dobra.
      this.unstickDir = this.freeSide();
      this.unstickUntil = now + 0.25;
    }
  }

  /** Strona, którą da się obejść przeszkodę przed bokiem: 1 albo −1, a gdy obie są równie dobre, losowa. */
  private freeSide(): number {
    const { c, match, path } = this;
    const luck = match.rng.chance(0.5) ? 1 : -1;
    const wp = path?.[this.pathI];
    if (!wp) return luck;
    const { pos, height } = c.body;
    const l = Math.hypot(wp.x - pos.x, wp.z - pos.z) || 1;
    const dx = (wp.x - pos.x) / l, dz = (wp.z - pos.z) / l;
    hull.set(HULL_RADIUS, height / 2, HULL_RADIUS);
    const room = (dir: number): number => {
      v.set(pos.x, pos.y + height / 2 + 0.05, pos.z);
      w.set(v.x - dz * dir * 0.6, v.y, v.z + dx * dir * 0.6);
      const side = match.map.collision.traceBox(v, w, hull, SOLID_PLAYER, trace).fraction;
      v.lerp(w, side);
      w.set(v.x + dx * 0.8, v.y, v.z + dz * 0.8);
      return side * 0.2 + match.map.collision.traceBox(v, w, hull, SOLID_PLAYER, trace).fraction;
    };
    const a = room(1), b = room(-1);
    return Math.abs(a - b) < 0.05 ? luck : a > b ? 1 : -1;
  }

  // --- celowanie ----------------------------------------------------------------------------

  private turnTo(p: Vector3, dt: number, scale: number): number {
    const dx = p.x - eye.x;
    const dz = p.z - eye.z;
    return this.aim.look(this.cmd, yawTo(dx, dz), Math.atan2(p.y - eye.y, Math.hypot(dx, dz)), dt, scale);
  }
}
