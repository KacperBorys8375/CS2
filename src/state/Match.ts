/** Mecz: rundy MR12, bomba, ekonomia, obrażenia i tick wszystkich podsystemów. */
import { Vector3 } from 'three';
import { Rng } from '../engine/math';
import { SOLID_PLAYER, SOLID_SIGHT, createTrace, type CollisionWorld } from '../physics/CollisionWorld';
import { HULL_RADIUS, PlayerMovement, U, createBody } from '../physics/PlayerMovement';
import { inRect, type MapDef, type SiteId, type Team } from '../map/MapData';
import type { NavGrid } from '../map/NavGrid';
import { GrenadeSystem } from '../weapons/Grenades';
import { bestWeapon, maxSpeedOf, switchTo, updateWeapon } from '../weapons/WeaponSystem';
import { GUNS, isGun, startPistol } from '../weapons/WeaponDefs';
import { Perception } from '../ai/Perception';
import { BotDirector } from '../ai/BotDirector';
import type { Difficulty } from '../ai/Difficulty';
import { createArms, createCmd, createCombatant, eyePos, freshGun, type Combatant, type GunState, type UserCmd } from './Combatant';
import {
  DEFUSE_REWARD, OVERTIME_MONEY, PLANT_REWARD, START_MONEY, addMoney, denyReason, purchase, settleRound, type ItemId,
} from './Economy';
import { EventBus, type RoundEndReason } from './Events';
import type { DamageInfo, SimContext } from './Sim';

export type Phase = 'freeze' | 'live' | 'over' | 'matchEnd';

export interface MatchConfig {
  playerTeam: Team | null;
  playerName: string;
  difficulty: Difficulty;
  seed?: number;
  teamSize?: number;
  freezeTime?: number;
}

export interface Bomb {
  state: 'carried' | 'dropped' | 'planted' | 'defused' | 'exploded';
  carrier: Combatant | null;
  pos: Vector3;
  site: SiteId | null;
  plantedAt: number;
  explodeAt: number;
  planter: Combatant | null;
  nextBeep: number;
  droppedAt: number;
}

export interface Drop {
  id: number;
  gun: GunState;
  pos: Vector3;
  vel: Vector3;
  yaw: number;
  resting: boolean;
  owner: number;
  born: number;
}

export const ROUND_TIME = 115;
export const BOMB_TIME = 40;
export const PLANT_TIME = 3.2;
export const DEFUSE_TIME = 10;
export const DEFUSE_KIT_TIME = 5;
export const BUY_TIME = 20;
const END_DELAY = 6;
export const HALF = 12;
export const OT_HALF = 3;
const BOMB_RADIUS = 1.7;

const NAMES = ['Zenek', 'Wąski', 'Kowal', 'Siwy', 'Bolo', 'Ryba', 'Młody', 'Gruby', 'Cichy', 'Szpila', 'Lolek', 'Rudy'];

const tr = createTrace();
const v1 = new Vector3();
const v2 = new Vector3();
const dropExt = new Vector3(0.12, 0.05, 0.12);

export class Match implements SimContext {
  now = 0;
  readonly bus = new EventBus();
  readonly rng: Rng;
  readonly combatants: Combatant[] = [];
  readonly grenades = new GrenadeSystem();
  readonly perception = new Perception();
  readonly world: CollisionWorld;
  readonly director: BotDirector;
  readonly human: Combatant | null = null;
  /** Komendy gracza wypełniane przez warstwę wejścia. */
  humanCmd: UserCmd = createCmd();

  phase: Phase = 'freeze';
  round = 1;
  score: Record<Team, number> = { T: 0, CT: 0 };
  history: { winner: Team; reason: RoundEndReason; swapped: boolean }[] = [];
  lossStreak: Record<Team, number> = { T: 1, CT: 1 };
  phaseEnd = 0;
  liveStart = 0;
  lastEnd: { winner: Team; reason: RoundEndReason; mvp: Combatant | null } | null = null;
  winner: Team | null = null;
  bomb: Bomb = {
    state: 'carried', carrier: null, pos: new Vector3(), site: null, plantedAt: 0, explodeAt: 0, planter: null, nextBeep: 0, droppedAt: 0,
  };
  drops: Drop[] = [];
  private dropId = 1;
  private readonly movement: PlayerMovement;
  private readonly freezeTime: number;
  private otIndex = 0;
  private wasPlanted = false;

  constructor(
    readonly map: MapDef,
    readonly nav: NavGrid,
    readonly config: MatchConfig,
  ) {
    this.world = map.collision;
    this.rng = new Rng(config.seed ?? (Math.random() * 2 ** 31) | 0);
    this.movement = new PlayerMovement(this.world);
    this.freezeTime = config.freezeTime ?? 12;
    const size = config.teamSize ?? 5;
    const names = [...NAMES].sort(() => this.rng.next() - 0.5);
    let id = 0;
    for (const team of ['T', 'CT'] as Team[]) {
      for (let i = 0; i < size; i++) {
        const human = config.playerTeam === team && i === 0;
        const c = createCombatant(id++, human ? config.playerName : names.pop() ?? `Bot ${id}`, team, human);
        this.combatants.push(c);
        if (human) this.human = c;
      }
    }
    this.director = new BotDirector(this);
  }

  start(): void {
    this.startRound(true);
  }

  dispose(): void {
    this.bus.clear();
  }

  team(t: Team): Combatant[] {
    return this.combatants.filter((c) => c.team === t);
  }
  aliveCount(t: Team): number {
    let n = 0;
    for (const c of this.combatants) if (c.team === t && c.alive) n++;
    return n;
  }
  get roundsToWin(): number {
    return HALF + 1 + this.otIndex * OT_HALF;
  }
  get timeLeft(): number {
    return Math.max(0, this.phaseEnd - this.now);
  }

  // --- rundy ---------------------------------------------------------------

  private startRound(resetGear: boolean): void {
    this.phase = 'freeze';
    this.phaseEnd = this.now + this.freezeTime;
    this.liveStart = this.phaseEnd;
    this.lastEnd = null;
    this.wasPlanted = false;
    this.grenades.clear();
    this.drops.length = 0;
    this.perception.reset();
    for (const team of ['T', 'CT'] as Team[]) {
      const spawns = [...this.map.spawns[team]].sort(() => this.rng.next() - 0.5);
      this.team(team).forEach((c, i) => this.respawn(c, spawns[i % spawns.length].pos, spawns[i % spawns.length].yaw, resetGear));
    }
    const ts = this.team('T');
    const carrier = ts[Math.floor(this.rng.next() * ts.length)];
    carrier.arms.c4 = true;
    this.bomb = {
      state: 'carried', carrier, pos: carrier.body.pos.clone(), site: null, plantedAt: 0, explodeAt: 0, planter: null, nextBeep: 0, droppedAt: 0,
    };
    this.bus.emit('roundStart', { round: this.round });
    this.director.onRoundStart();
  }

  private respawn(c: Combatant, pos: Vector3, yaw: number, resetGear: boolean): void {
    const survived = c.alive && !resetGear;
    const old = c.arms;
    c.arms = createArms(c.team);
    if (survived) {
      c.arms.primary = old.primary;
      c.arms.secondary = old.secondary ?? freshGun(startPistol(c.team));
      c.arms.nades = old.nades;
      for (const g of [c.arms.primary, c.arms.secondary]) if (g) Object.assign(g, freshGun(g.id));
      c.arms.active = bestWeapon(c);
    } else {
      c.armor = 0;
      c.helmet = false;
      c.kit = false;
    }
    if (c.team === 'T') c.kit = false;
    c.arms.drawStart = this.now;
    c.arms.readyAt = this.now + 0.5;
    c.alive = true;
    c.hp = 100;
    c.body = createBody();
    c.body.pos.copy(pos);
    c.prevPos.copy(pos);
    c.prevHeight = c.body.height;
    c.yaw = yaw;
    c.pitch = 0;
    c.damageFrom.clear();
    c.roundKills = 0;
    c.roundDamage = 0;
    c.flashUntil = 0;
    c.planting = 0;
    c.defusing = 0;
    c.spottedUntil = 0;
  }

  private endRound(winner: Team, reason: RoundEndReason): void {
    if (this.phase !== 'live') return;
    this.phase = 'over';
    this.phaseEnd = this.now + END_DELAY;
    this.score[winner]++;
    this.history.push({ winner, reason, swapped: false });
    let mvp: Combatant | null = null;
    if (reason === 'bomb') mvp = this.bomb.planter;
    if (reason !== 'defuse' && !mvp) {
      for (const c of this.team(winner)) {
        if (!mvp || c.roundKills > mvp.roundKills || (c.roundKills === mvp.roundKills && c.roundDamage > mvp.roundDamage)) mvp = c;
      }
    }
    if (reason === 'defuse') mvp = this.bomb.carrier;
    if (mvp) mvp.stats.mvps++;
    this.lossStreak = settleRound(this.combatants, winner, reason, this.wasPlanted, this.lossStreak);
    this.lastEnd = { winner, reason, mvp };
    this.bus.emit('roundEnd', { winner, reason, mvp });
  }

  private nextRound(): void {
    if (Math.max(this.score.T, this.score.CT) >= this.roundsToWin) {
      this.winner = this.score.T > this.score.CT ? 'T' : 'CT';
      this.phase = 'matchEnd';
      this.phaseEnd = Infinity;
      this.bus.emit('matchEnd', { winner: this.winner });
      return;
    }
    const played = this.round;
    this.round++;
    const regular = HALF * 2;
    let swap = played === HALF;
    let money = START_MONEY;
    if (played >= regular) {
      const ot = played - regular;
      if (ot % (OT_HALF * 2) === 0) {
        // Remis po pełnej liczbie rund — kolejna dogrywka (bez zmiany stron na jej starcie).
        this.otIndex++;
        money = OVERTIME_MONEY;
        this.resetGearAll(money);
        this.startRound(true);
        return;
      }
      if (ot % OT_HALF === 0) {
        swap = true;
        money = OVERTIME_MONEY;
      }
    }
    if (swap) {
      for (const c of this.combatants) c.team = c.team === 'T' ? 'CT' : 'T';
      this.score = { T: this.score.CT, CT: this.score.T };
      for (const h of this.history) h.swapped = !h.swapped;
      this.resetGearAll(money);
      this.bus.emit('halfTime', {});
    }
    this.startRound(swap);
  }

  private resetGearAll(money: number): void {
    this.lossStreak = { T: 1, CT: 1 };
    for (const c of this.combatants) c.money = money;
  }

  // --- tick ----------------------------------------------------------------

  tick(dt: number): void {
    this.now += dt;
    if (this.phase === 'matchEnd') return;
    if (this.now >= this.phaseEnd) {
      if (this.phase === 'freeze') {
        this.phase = 'live';
        this.phaseEnd = this.now + ROUND_TIME;
        this.liveStart = this.now;
        this.bus.emit('roundLive', { round: this.round });
      } else if (this.phase === 'over') {
        this.nextRound();
        if (this.winner) return;
      } else if (this.bomb.state !== 'planted') this.endRound('CT', 'time');
    }

    this.perception.update(this, dt > 0.012 ? 2 : 1);
    this.director.update(dt);

    const frozen = this.phase === 'freeze';
    for (const c of this.combatants) {
      c.prevPos.copy(c.body.pos);
      c.prevHeight = c.body.height;
      if (!c.alive) continue;
      const cmd = c.human ? this.humanCmd : this.director.command(c, dt);
      c.yaw = cmd.yaw;
      c.pitch = cmd.pitch;
      this.moveCombatant(c, cmd, dt, frozen);
      updateWeapon(this, c, cmd, dt, frozen);
      this.updateBombActions(c, cmd, dt);
      if (cmd.use) this.tryPickup(c);
    }
    // Jednorazowe żądania gracza zużywamy po jednym ticku.
    this.humanCmd.select = null;
    this.humanCmd.drop = false;

    this.separate();
    this.grenades.update(this, dt);
    this.updateDrops(dt);
    this.updateBomb();
    this.checkElimination();
  }

  private moveCombatant(c: Combatant, cmd: UserCmd, dt: number, frozen: boolean): void {
    const locked = frozen || c.planting > 0 || c.defusing > 0;
    const move = locked
      ? { ...cmd, forward: 0, side: 0, jump: false, crouch: frozen ? cmd.crouch : true }
      : cmd;
    const max = maxSpeedOf(c);
    const ev = this.movement.step(c.body, move, max, dt);
    if (ev.jumped) this.bus.emit('jump', { who: c });
    if (ev.landed > 2.2) {
      this.bus.emit('land', { who: c, speed: ev.landed, mat: c.body.groundMat });
      if (ev.landed > 13) {
        this.damage(c, null, {
          amount: (ev.landed - 13) * 9, group: 'legs', armorPen: 1, weapon: 'fall', dir: new Vector3(0, -1, 0),
        });
      }
    }
    if (c.body.onGround) {
      const sp = Math.hypot(c.body.vel.x, c.body.vel.z);
      c.stepDist += sp * dt;
      const loud = sp > 145 * U ? 1 : 0.1;
      if (c.stepDist > (loud === 1 ? 2.05 : 1.5) && sp > 0.7) {
        c.stepDist = 0;
        this.bus.emit('footstep', { who: c, mat: c.body.groundMat, loud });
      }
    }
  }

  /** Miękkie rozpychanie postaci — nikt nie blokuje się na koledze w przejściu. */
  private separate(): void {
    const list = this.combatants;
    const min = HULL_RADIUS * 2 - 0.06;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!p.alive) continue;
      for (let j = i + 1; j < list.length; j++) {
        const q = list[j];
        if (!q.alive || Math.abs(p.body.pos.y - q.body.pos.y) > 1.3) continue;
        let dx = q.body.pos.x - p.body.pos.x;
        let dz = q.body.pos.z - p.body.pos.z;
        const d = Math.hypot(dx, dz);
        if (d >= min) continue;
        if (d < 1e-4) {
          dx = 1;
          dz = 0;
        } else {
          dx /= d;
          dz /= d;
        }
        const push = Math.min(0.05, (min - d) * 0.5);
        this.movement.nudge(p.body, -dx * push, -dz * push);
        this.movement.nudge(q.body, dx * push, dz * push);
      }
    }
  }

  // --- bomba ---------------------------------------------------------------

  siteAt(p: Vector3): SiteId | null {
    if (inRect(this.map.sites.A, p.x, p.z)) return 'A';
    if (inRect(this.map.sites.B, p.x, p.z)) return 'B';
    return null;
  }

  canPlant(c: Combatant): boolean {
    return (
      this.phase === 'live' && c.alive && c.arms.c4 && this.bomb.state === 'carried' && c.body.onGround && this.siteAt(c.body.pos) !== null
    );
  }

  canDefuse(c: Combatant): boolean {
    if (this.bomb.state !== 'planted' || c.team !== 'CT' || !c.alive || this.phase !== 'live') return false;
    return this.nearBomb(c);
  }

  private nearBomb(c: Combatant): boolean {
    const b = this.bomb.pos;
    if (Math.hypot(b.x - c.body.pos.x, b.z - c.body.pos.z) > BOMB_RADIUS || Math.abs(b.y - c.body.pos.y) > 1.2) return false;
    eyePos(c, v1);
    v2.copy(b);
    v2.y += 0.2;
    return this.world.clear(v1, v2, SOLID_SIGHT);
  }

  defuseTime(c: Combatant): number {
    return c.kit ? DEFUSE_KIT_TIME : DEFUSE_TIME;
  }

  private updateBombActions(c: Combatant, cmd: UserCmd, dt: number): void {
    const wantsPlant = cmd.use || (cmd.attack && c.arms.active === 'c4');
    if (wantsPlant && this.canPlant(c)) {
      if (c.arms.active !== 'c4') switchTo(this, c, 'c4');
      if (c.planting === 0) this.bus.emit('plantStart', { who: c });
      c.planting += dt;
      if (c.planting >= PLANT_TIME) this.plant(c);
      return;
    }
    if (c.planting > 0) {
      c.planting = 0;
      if (c.arms.active === 'c4') switchTo(this, c, bestWeapon(c));
    }
    if (cmd.use && this.canDefuse(c)) {
      if (c.defusing === 0) this.bus.emit('defuseStart', { who: c });
      c.defusing += dt;
      if (c.defusing >= this.defuseTime(c)) {
        c.defusing = 0;
        this.bomb.state = 'defused';
        this.bomb.carrier = c;
        c.stats.defuses++;
        addMoney(c, DEFUSE_REWARD);
        this.bus.emit('bombDefused', { who: c });
        this.endRound('CT', 'defuse');
      }
      return;
    }
    c.defusing = 0;
  }

  private plant(c: Combatant): void {
    const site = this.siteAt(c.body.pos)!;
    c.planting = 0;
    c.arms.c4 = false;
    switchTo(this, c, bestWeapon(c));
    c.stats.plants++;
    addMoney(c, PLANT_REWARD);
    const b = this.bomb;
    b.state = 'planted';
    b.carrier = null;
    b.planter = c;
    b.site = site;
    b.pos.copy(c.body.pos);
    b.pos.x -= Math.sin(c.yaw) * 0.35;
    b.pos.z -= Math.cos(c.yaw) * 0.35;
    if (!this.world.clear(eyePos(c, v1), v2.copy(b.pos).setY(b.pos.y + 0.2))) b.pos.copy(c.body.pos);
    b.plantedAt = this.now;
    b.explodeAt = this.now + BOMB_TIME;
    b.nextBeep = this.now + 1;
    this.phaseEnd = Infinity;
    this.wasPlanted = true;
    this.bus.emit('bombPlanted', { who: c, site, pos: b.pos.clone() });
    this.director.onBombPlanted(site);
  }

  private updateBomb(): void {
    const b = this.bomb;
    if (b.state === 'carried' && b.carrier) {
      b.pos.copy(b.carrier.body.pos);
      return;
    }
    if (b.state === 'dropped') {
      for (const c of this.combatants) {
        if (!c.alive || c.team !== 'T' || this.phase === 'over') continue;
        if (this.now - b.droppedAt < 1 && c === b.planter) continue;
        if (Math.hypot(c.body.pos.x - b.pos.x, c.body.pos.z - b.pos.z) < 0.9 && Math.abs(c.body.pos.y - b.pos.y) < 1.4) {
          b.state = 'carried';
          b.carrier = c;
          b.planter = null;
          c.arms.c4 = true;
          this.bus.emit('bombPicked', { who: c });
          return;
        }
      }
      return;
    }
    if (b.state !== 'planted') return;
    if (this.now >= b.explodeAt) {
      this.explodeBomb();
      return;
    }
    if (this.now >= b.nextBeep) {
      const left = b.explodeAt - this.now;
      const k = left / BOMB_TIME;
      this.bus.emit('bombBeep', { pos: b.pos.clone(), urgency: 1 - k });
      const gap = left < 1 ? Infinity : 0.12 + 0.95 * Math.pow(k, 0.9);
      if (left < 1) this.bus.emit('bombArmed', { pos: b.pos.clone() });
      b.nextBeep = this.now + gap;
    }
  }

  private explodeBomb(): void {
    const b = this.bomb;
    b.state = 'exploded';
    this.bus.emit('bombExploded', { pos: b.pos.clone() });
    this.bus.emit('explosion', { pos: b.pos.clone(), big: true });
    const over = this.phase === 'over';
    if (!over) this.endRound('T', 'bomb');
    for (const c of this.combatants) {
      if (!c.alive) continue;
      const d = c.body.pos.distanceTo(b.pos);
      const dmg = 500 * Math.exp(-(d * d) / (2 * 10 * 10));
      if (dmg > 1) {
        this.damage(c, null, {
          amount: dmg, group: 'chest', armorPen: 0.6, weapon: 'bomb', dir: v1.copy(c.body.pos).sub(b.pos).normalize().clone(),
        });
      }
    }
  }

  dropBomb(c: Combatant): void {
    if (!c.arms.c4) return;
    c.arms.c4 = false;
    if (c.arms.active === 'c4' && c.alive) switchTo(this, c, bestWeapon(c));
    const b = this.bomb;
    b.state = 'dropped';
    b.carrier = null;
    b.planter = c; // blokuje natychmiastowe podniesienie przez upuszczającego
    b.droppedAt = this.now;
    v1.copy(c.body.pos);
    v1.y += 0.6;
    const throwDist = c.alive ? 1.6 : 0.2;
    v2.set(v1.x - Math.sin(c.yaw) * throwDist, v1.y, v1.z - Math.cos(c.yaw) * throwDist);
    this.world.traceBox(v1, v2, dropExt, SOLID_PLAYER, tr);
    v1.copy(tr.end);
    v2.copy(v1);
    v2.y -= 12;
    this.world.traceBox(v1, v2, dropExt, SOLID_PLAYER, tr);
    b.pos.copy(tr.end);
    b.pos.y -= dropExt.y;
    this.bus.emit('bombDropped', { pos: b.pos.clone() });
  }

  // --- broń na ziemi ---------------------------------------------------------

  dropGun(c: Combatant, gun: GunState): void {
    const d: Drop = {
      id: this.dropId++,
      gun,
      pos: eyePos(c, new Vector3()),
      vel: new Vector3(-Math.sin(c.yaw) * 3.2 + c.body.vel.x * 0.5, 1.6, -Math.cos(c.yaw) * 3.2 + c.body.vel.z * 0.5),
      yaw: c.yaw + this.rng.range(-0.8, 0.8),
      resting: false,
      owner: c.id,
      born: this.now,
    };
    d.pos.y -= 0.4;
    this.drops.push(d);
  }

  private updateDrops(dt: number): void {
    for (const d of this.drops) {
      if (d.resting) continue;
      d.vel.y -= 14 * dt;
      v1.copy(d.pos).addScaledVector(d.vel, dt);
      this.world.traceBox(d.pos, v1, dropExt, SOLID_PLAYER, tr);
      d.pos.copy(tr.end);
      if (tr.fraction < 1) {
        const vn = d.vel.dot(tr.normal);
        d.vel.addScaledVector(tr.normal, -1.25 * vn).multiplyScalar(0.6);
        if (tr.normal.y > 0.7 && d.vel.length() < 0.7) d.resting = true;
      }
      if (this.now - d.born > 5) d.resting = true;
    }
    for (const c of this.combatants) {
      if (!c.alive) continue;
      for (let i = this.drops.length - 1; i >= 0; i--) {
        const d = this.drops[i];
        if (d.owner === c.id && this.now - d.born < 1.2) continue;
        if (Math.abs(d.pos.x - c.body.pos.x) > 0.8 || Math.abs(d.pos.z - c.body.pos.z) > 0.8 || Math.abs(d.pos.y - c.body.pos.y) > 1.5) continue;
        const slot = GUNS[d.gun.id].slot;
        if (c.arms[slot]) continue;
        this.takeDrop(c, i);
      }
    }
  }

  /** Najbliższa broń, na którą patrzy zawodnik (podpowiedź HUD i klawisz E). */
  dropInReach(c: Combatant): number {
    let best = -1;
    let bestD = 2.1;
    for (let i = 0; i < this.drops.length; i++) {
      const d = this.drops[i];
      const dx = d.pos.x - c.body.pos.x;
      const dz = d.pos.z - c.body.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > bestD || Math.abs(d.pos.y - c.body.pos.y) > 1.6) continue;
      if (dist > 0.9 && (dx * -Math.sin(c.yaw) + dz * -Math.cos(c.yaw)) / dist < 0.75) continue;
      best = i;
      bestD = dist;
    }
    return best;
  }

  private useHeld = new Set<number>();
  private tryPickup(c: Combatant): void {
    if (this.useHeld.has(c.id) || c.planting > 0 || c.defusing > 0) return;
    this.useHeld.add(c.id);
    const i = this.dropInReach(c);
    if (i < 0) return;
    const slot = GUNS[this.drops[i].gun.id].slot;
    const old = c.arms[slot];
    if (old) {
      c.arms[slot] = null;
      this.dropGun(c, old);
    }
    this.takeDrop(c, i);
  }

  private takeDrop(c: Combatant, i: number): void {
    const d = this.drops[i];
    this.drops.splice(i, 1);
    const slot = GUNS[d.gun.id].slot;
    c.arms[slot] = d.gun;
    this.bus.emit('pickup', { who: c, weapon: d.gun.id });
    const act = c.arms.active;
    const upgrade = slot === 'primary' || !isGun(act);
    if ((!isGun(act) && act !== 'knife' && act !== 'c4') || c.planting > 0) return;
    if (upgrade || (isGun(act) && act !== c.arms.primary?.id && act !== c.arms.secondary?.id)) switchTo(this, c, d.gun.id);
  }

  // --- zakupy ----------------------------------------------------------------

  inBuyZone(c: Combatant): boolean {
    return inRect(this.map.buyZones[c.team], c.body.pos.x, c.body.pos.z);
  }
  get buyTimeLeft(): number {
    if (this.phase === 'freeze') return this.phaseEnd - this.now + BUY_TIME;
    if (this.phase === 'live') return Math.max(0, this.liveStart + BUY_TIME - this.now);
    return 0;
  }
  canBuy(c: Combatant): boolean {
    return c.alive && this.buyTimeLeft > 0 && this.inBuyZone(c);
  }
  buy(c: Combatant, id: ItemId): boolean {
    if (!this.canBuy(c) || denyReason(c, id)) return false;
    const { ok, replaced } = purchase(c, id);
    if (!ok) return false;
    if (replaced) this.dropGun(c, replaced);
    if (isGun(id)) {
      const act = c.arms.active;
      if (GUNS[id].slot === 'primary' || act !== c.arms.primary?.id) {
        c.arms.active = 'knife';
        switchTo(this, c, id);
      }
    }
    this.bus.emit('buy', { who: c, item: id });
    return true;
  }

  // --- obrażenia ---------------------------------------------------------------

  damage(victim: Combatant, attacker: Combatant | null, info: DamageInfo): void {
    if (!victim.alive) return;
    if (this.phase === 'freeze') return;
    let dmg = info.amount;
    let armorHit = false;
    const covered = victim.armor > 0 && info.group !== 'legs' && (info.group !== 'head' || victim.helmet);
    if (covered && info.weapon !== 'fall') {
      armorHit = true;
      const through = dmg * info.armorPen;
      let cost = (dmg - through) * 0.5;
      if (cost > victim.armor) {
        cost = victim.armor;
        dmg -= cost * 2;
      } else dmg = through;
      victim.armor = Math.max(0, Math.round(victim.armor - cost));
      if (victim.armor === 0) victim.helmet = false;
    }
    dmg = Math.max(1, Math.floor(dmg));
    const dealt = Math.min(victim.hp, dmg);
    victim.hp -= dealt;
    if (attacker && attacker !== victim) {
      attacker.stats.damage += dealt;
      attacker.roundDamage += dealt;
      victim.damageFrom.set(attacker.id, (victim.damageFrom.get(attacker.id) ?? 0) + dealt);
    }
    if (info.weapon !== 'fall') victim.body.velModifier = Math.min(victim.body.velModifier, dmg > 40 ? 0.45 : 0.62);
    this.bus.emit('hurt', { victim, attacker, damage: dealt, group: info.group, armorHit, weapon: info.weapon });
    this.director.onHurt(victim, attacker);
    if (victim.hp <= 0) this.kill(victim, attacker, info);
  }

  private kill(victim: Combatant, attacker: Combatant | null, info: DamageInfo): void {
    victim.alive = false;
    victim.hp = 0;
    victim.diedAt = this.now;
    victim.stats.deaths++;
    victim.planting = 0;
    victim.defusing = 0;
    let assist: Combatant | null = null;
    for (const [id, dmg] of victim.damageFrom) {
      if (dmg >= 41 && id !== attacker?.id) assist = this.combatants[id];
    }
    if (assist) assist.stats.assists++;
    if (attacker && attacker !== victim) {
      if (attacker.team !== victim.team) {
        attacker.stats.kills++;
        attacker.roundKills++;
        if (info.group === 'head') attacker.stats.headshots++;
        const w = info.weapon;
        addMoney(attacker, w === 'knife' ? 1500 : w !== 'bomb' && w !== 'fall' && isGun(w) ? GUNS[w].killReward : 300);
      } else attacker.stats.kills--;
    }
    const a = victim.arms;
    if (a.primary) this.dropGun(victim, a.primary);
    else if (a.secondary && a.secondary.id !== startPistol(victim.team)) this.dropGun(victim, a.secondary);
    a.primary = null;
    a.secondary = null;
    a.zoom = 0;
    this.dropBomb(victim);
    victim.kit = false;
    this.bus.emit('kill', {
      victim, attacker, assist, weapon: info.weapon,
      headshot: info.group === 'head',
      wallbang: info.wallbang ?? false,
      throughSmoke: info.throughSmoke ?? false,
      blind: attacker ? attacker.flashUntil - this.now > 0.8 && attacker.flashPower > 0.6 : false,
      dir: info.dir,
    });
    this.director.onKill(victim, attacker);
  }

  private checkElimination(): void {
    for (const id of this.useHeld) {
      const c = this.combatants[id];
      const held = c.human ? this.humanCmd.use : this.director.lastCommand(c).use;
      if (!held || !c.alive) this.useHeld.delete(id);
    }
    if (this.phase !== 'live') return;
    const t = this.aliveCount('T');
    const ct = this.aliveCount('CT');
    const planted = this.bomb.state === 'planted';
    if (ct === 0) this.endRound('T', 'elimination');
    else if (t === 0 && !planted) this.endRound('CT', 'elimination');
  }
}
