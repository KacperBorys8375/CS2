/** Mecz: rundy MR12, bomba, ekonomia, obrażenia i tick wszystkich podsystemów. */
import { Vector3 } from 'three';
import { Rng, clamp, dirFromAngles, wrapAngle } from '../engine/math';
import { SOLID_PLAYER, SOLID_SIGHT, createTrace, type CollisionWorld } from '../physics/CollisionWorld';
import { HULL_RADIUS, PlayerMovement, U, createBody } from '../physics/PlayerMovement';
import { calloutAt, inRect, type MapDef, type SiteId, type Spawn, type Team } from '../map/MapData';
import type { NavGrid } from '../map/NavGrid';
import { GrenadeSystem } from '../weapons/Grenades';
import { hitPunch } from '../weapons/Recoil';
import { bestWeapon, landPenalty, maxSpeedOf, switchTo, updateWeapon } from '../weapons/WeaponSystem';
import { GUNS, GUN_SLOTS, NADES, NADE_LIMIT, NADE_ORDER, isGun, isNade, startPistol, type GunId, type NadeId } from '../weapons/WeaponDefs';
import { Perception } from '../ai/Perception';
import { BotDirector } from '../ai/BotDirector';
import { studies } from '../ai/Study';
import type { Difficulty } from '../ai/Difficulty';
import { Blast, BLAST_REACH, BLAST_SPEED, blastDamage } from './Blast';
import { blindness, createArms, createCmd, createCombatant, eyePos, freshGun, freshStats, ownedWeapons, type Combatant, type GunState, type UserCmd } from './Combatant';
import type { RadioLine, RadioOrder } from './Radio';
import {
  DEFUSE_REWARD, MAX_MONEY, OVERTIME_MONEY, PLANT_REWARD, START_MONEY, addMoney, denyReason, moneyRules, nadeCount, purchase, refund, settleRound, type ItemId,
  denyGift, giftable, priceFor,
} from './Economy';
import { EventBus, type RoundEndReason } from './Events';
import { hipTurn, strideRate } from './Gait';
import { MODES, type ModeDef, type ModeId } from './Modes';
import { KITS, dealKits, kitArms, planRetake, rollTier } from './Retake';
import { HEAL_DELAY, HEAL_STEP, WAVE_MONEY, WAVE_SLOTS, armFoe, foeDamage, rollFoe, waveOf, waveReward } from './Waves';
import {
  LEECH_HP, MARK_TIME, PERKS, PERK_CASH, RUSH_TIME, dealPerks, has, hasteOf, magOf, perkRound, type PerkId,
} from './Perks';
import type { Memory } from './Rival';
import { LADDER, dmArms, dmWeapon, raceArms, raceWeapon } from './Race';
import type { DamageInfo, SimContext } from './Sim';
import { DEFAULT_LOADOUT, rollLoadout, type Loadout } from '../weapons/Skins';

/** `warmup` — rozgrzewka przed pierwszą rundą: darmowa broń, odradzanie i nic się nie liczy. */
export type Phase = 'freeze' | 'live' | 'over' | 'matchEnd' | 'warmup';

export interface MatchConfig {
  playerTeam: Team | null;
  playerName: string;
  difficulty: Difficulty;
  /** Sprawność botów 0–3 dobrana do rangi gracza; zastępuje `difficulty` w ich zachowaniu. */
  skill?: number;
  /** Czego boty nauczyły się o graczu i kto jest jego rywalem. Mecz dopisuje tu nowe nawyki. */
  memory?: Memory;
  mode?: ModeId;
  loadout?: Loadout;
  seed?: number;
  teamSize?: number;
  freezeTime?: number;
  /** Długość rozgrzewki w sekundach; bez niej mecz zaczyna się od pierwszej rundy. */
  warmup?: number;
  /** Czas na prezentację drużyny przed połową i przerwa w połowie meczu. */
  ceremony?: boolean;
  /** `false` wyłącza ogień do swoich w trybie, który go ma. */
  friendlyFire?: boolean;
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

/** Co może leżeć na ziemi: broń, granat albo zestaw do rozbrajania. */
export type DropItem = GunId | NadeId | 'kit';

export interface Drop {
  id: number;
  item: DropItem;
  /** Stan broni; granaty i zestaw go nie mają. */
  gun: GunState | null;
  pos: Vector3;
  vel: Vector3;
  yaw: number;
  resting: boolean;
  owner: number;
  born: number;
  /** Kiedy coś ją ostatnio pchnęło; po kilku sekundach i tak nieruchomieje. */
  movedAt: number;
}

/** Tyle rzeczy można rozdać kolegom w jednej rundzie i z tak daleka rzucić im pod nogi. */
const GIFTS_PER_ROUND = 8;
const GIFT_REACH = 7;

export const BOMB_TIME = 40;
export const PLANT_TIME = 3.2;
export const DEFUSE_TIME = 10;
export const DEFUSE_KIT_TIME = 5;
export const BUY_TIME = 20;
const END_DELAY = 7;
/** Prezentacja drużyny przed pierwszą rundą połowy i tabela w przerwie meczu (s). */
export const INTRO_TIME = 6.5;
const HALF_BREAK = 6;
/** Tyle zostaje rozgrzewki, gdy gracz ją skróci. */
const WARMUP_CUT = 3;
/** W Przetrwaniu odpoczynek daje przerwa na zakupy, a na ziemi leży tylko świeża broń. */
const WAVE_END_DELAY = 3.5;
const WAVE_DROPS = 10;
/** Tyle rzeczy leży najwyżej na mapie: w zwykłej rundzie i tam, gdzie broń jest za darmo albo mapa nigdy się nie czyści. */
const MAX_DROPS = 80;
const FREE_DROPS = 24;
const BOMB_RADIUS = 1.7;
/** Część obrażeń, którą dostaje kolega z drużyny, i kara za jego śmierć (`ff_damage_reduction_*` i `cash_player_killed_teammate` z trybu turniejowego CS2). */
const MATE_BULLET = 0.33;
const MATE_HE = 0.85;
/** Seria trafień nie podrywa celownika wyżej niż na tyle stopni. */
const MAX_HIT_PUNCH = 7;
const MATE_OTHER = 0.4;
const MATE_KILL_FINE = 300;
/** Tak oślepiony strzelec dostaje znaczek przy zabójstwie. */
const BLIND_KILL = 0.7;
/** Tak oślepiona musi być ofiara, żeby asystę dostał ten, kto rzucił flasha. */
const FLASH_ASSIST = 0.4;
/** Prędkość upadku (m/s), od której boli — ok. 5,4 m wysokości. */
const SAFE_FALL = 580 * U;

const NAMES = ['Zenek', 'Wąski', 'Kowal', 'Siwy', 'Bolo', 'Ryba', 'Młody', 'Gruby', 'Cichy', 'Szpila', 'Lolek', 'Rudy'];

/** Zasady rozgrzewki: jak deathmatch, bez bomby i bez tego, co daje dany tryb. */
const warmupOf = (m: ModeDef): ModeDef => ({ ...m, bomb: false, respawn: 2.5, freeBuy: true, noShop: false, perks: false, friendly: false });

const tr = createTrace();
const v1 = new Vector3();
const v2 = new Vector3();
const dropExt = new Vector3(0.12, 0.05, 0.12);

export class Match implements SimContext {
  now = 0;
  /** Długość ticku, jakiej oczekuje pętla gry; mecz sieciowy narzuca krok serwera. */
  readonly step: number = 1 / 128;
  /** Mnożnik upływu czasu i przesunięcie kamery — korekty meczu sieciowego. */
  pace = 1;
  readonly viewOffset = new Vector3();
  /** Ułamek ticku z ostatnio narysowanej klatki. */
  viewAlpha = 1;
  readonly bus = new EventBus();
  rng: Rng;
  readonly combatants: Combatant[] = [];
  readonly grenades = new GrenadeSystem();
  readonly perception = new Perception();
  readonly world: CollisionWorld;
  readonly director: BotDirector;
  /** Zawodnik sterowany na tym komputerze. */
  human: Combatant | null = null;
  /** Rywal gracza z poprzednich meczów, zawsze po drugiej stronie. */
  rival: Combatant | null = null;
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
  /** Zasady meczu; w rozgrzewce obowiązuje zamiast nich `warm`. */
  readonly rules: ModeDef;
  private readonly warm: ModeDef;
  /** Strzelnica: cele stoją w miejscu. */
  stillTargets = false;
  private readonly freezeTime: number;
  /** Która dogrywka trwa; 0 = regulaminowy czas. */
  overtime = 0;
  private wasPlanted = false;
  private blast: Blast | null = null;
  /** Chwila wybuchu i zawodnicy, do których fala już dotarła. */
  private blastAt = 0;
  private readonly blasted = new Set<number>();
  /** Przetrwanie: ilu wrogów zostało w tej fali, razem z tymi, którzy dopiero wejdą. */
  foesLeft = 0;
  private foesQueued = 0;

  constructor(
    readonly map: MapDef,
    readonly nav: NavGrid,
    readonly config: MatchConfig,
  ) {
    this.world = map.collision;
    this.rng = new Rng(config.seed ?? (Math.random() * 2 ** 31) | 0);
    this.movement = new PlayerMovement(this.world);
    this.rules = MODES[config.mode ?? 'classic'];
    this.warm = warmupOf(this.rules);
    this.freezeTime = config.freezeTime ?? this.mode.freeze;
    const rival = studies(this) ? config.memory?.rival : null;
    const names = NAMES.filter((n) => n !== rival?.name).sort(() => this.rng.next() - 0.5);
    let id = 0;
    for (const team of ['T', 'CT'] as Team[]) {
      // Na strzelnicy gracz jest sam, a naprzeciw ma ruchome cele.
      const n = this.mode.id === 'training' && team === (config.playerTeam ?? 'CT') ? 1 : config.teamSize ?? (this.mode.waves && team === 'T' ? WAVE_SLOTS : this.mode.teamSize);
      for (let i = 0; i < n; i++) {
        const human = config.playerTeam === team && i === 0;
        const loadout = human ? (config.loadout ?? DEFAULT_LOADOUT) : rollLoadout(this.rng);
        const nemesis = rival && i === 0 && team !== config.playerTeam;
        const c = createCombatant(id++, human ? config.playerName : nemesis ? rival.name : names.pop() ?? `Bot ${id}`, team, human, loadout);
        if (nemesis) this.rival = c;
        this.combatants.push(c);
        if (human) this.human = c;
      }
    }
    this.director = new BotDirector(this);
  }

  get mode(): ModeDef {
    return this.phase === 'warmup' ? this.warm : this.rules;
  }

  get teamFire(): boolean {
    return this.mode.friendly === true && this.config.friendlyFire !== false;
  }

  /** Człowiek przejmuje miejsce bota razem z jego dobytkiem i statystykami. */
  protected seatHuman(c: Combatant, name: string): void {
    c.human = true;
    c.name = name;
    this.director.release(c);
  }

  /** Miejsce po graczu wraca do bota. */
  protected seatBot(c: Combatant): void {
    c.human = false;
    c.name = NAMES.find((n) => !this.combatants.some((o) => o.name === n)) ?? `Bot ${c.id}`;
    this.director.adopt(c);
  }

  /** Własny zawodnik gracza, także wtedy, gdy prowadzi on teraz ciało bota. */
  get me(): Combatant | null {
    return this.human?.pilot ?? this.human;
  }

  // --- przejmowanie botów ----------------------------------------------------

  /** Poległy gracz może dograć rundę ciałem żywego bota ze swojej drużyny. */
  canTakeOver(who: Combatant, bot: Combatant): boolean {
    return (
      this.mode.respawn === 0 && (this.phase === 'live' || this.phase === 'over') && !who.alive && bot.alive && !bot.human && bot.team === who.team
    );
  }

  /** Gracz lokalny przejmuje bota; w sieci to samo robi serwer na prośbę klienta. */
  takeOver(bot: Combatant): boolean {
    const me = this.human;
    if (!me || !this.canTakeOver(me, bot)) return false;
    this.possess(me, bot);
    this.human = bot;
    this.humanCmd = { ...createCmd(), yaw: bot.yaw, pitch: bot.pitch };
    return true;
  }

  protected possess(who: Combatant, bot: Combatant): void {
    const own = who.pilot ?? who;
    if (who.pilot) this.unpilot(who);
    bot.human = true;
    bot.pilot = own;
    // Spust trzymany w chwili przejęcia nie może od razu wystrzelić.
    bot.arms.triggerHeld = bot.arms.trigger2Held = true;
    // Bot mógł właśnie wyjąć zawleczkę, a człowiek jej nie trzyma: granat wraca do ręki.
    bot.arms.nadeState = 0;
    this.director.release(bot);
    this.bus.emit('takeOver', { who: own, bot });
  }

  /** Ciało wraca pod opiekę bota. */
  protected unpilot(body: Combatant): void {
    body.pilot = null;
    body.human = false;
    this.director.adopt(body);
  }

  start(): void {
    const { warmup = 0 } = this.config;
    if (warmup > 0 && this.rules.respawn === 0 && !this.rules.waves) this.startWarmup(warmup);
    else this.startRound(true);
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
    return this.mode.half + 1 + this.overtime * this.mode.otHalf;
  }
  get timeLeft(): number {
    return Math.max(0, this.phaseEnd - this.now);
  }

  /** Ile zostało z prezentacji drużyny; potem zaczynają się zakupy. */
  get introLeft(): number {
    const left = this.phase === 'freeze' && this.config.ceremony ? this.phaseEnd - this.now - this.freezeTime : 0;
    return left > 1e-6 ? left : 0;
  }
  /** Przerwa w połowie meczu: runda już rozstrzygnięta, a drużyny zaraz zmienią strony. */
  get halfBreak(): boolean {
    return this.phase === 'over' && this.config.ceremony === true && this.swapsAfter(this.round) && this.timeLeft < HALF_BREAK;
  }

  // --- rozgrzewka ------------------------------------------------------------

  private startWarmup(time: number): void {
    this.phase = 'warmup';
    this.round = 0;
    this.phaseEnd = this.now + time;
    this.liveStart = this.now;
    this.bomb = { ...this.bomb, state: 'carried', carrier: null, pos: new Vector3(0, -100, 0) };
    for (const c of this.combatants) c.alive = false;
    for (const c of this.combatants) {
      const s = this.safeSpawn(c);
      this.respawn(c, s.pos, s.yaw, true);
    }
    this.bus.emit('roundStart', { round: 0 });
    this.director.onRoundStart();
  }

  private endWarmup(): void {
    for (const c of this.combatants) {
      c.stats = freshStats();
      c.wish = { primary: null, secondary: null };
      c.respawnAt = 0;
      c.money = START_MONEY;
    }
    this.round = 1;
    this.startRound(true);
  }

  /** Gracz jest gotowy: rozgrzewka kończy się po krótkim odliczaniu. */
  skipWarmup(): void {
    if (this.phase === 'warmup') this.phaseEnd = Math.min(this.phaseEnd, this.now + WARMUP_CUT);
  }

  /** Od razu do zakupów, bez reszty prezentacji. */
  skipIntro(): void {
    const { introLeft } = this;
    this.phaseEnd -= introLeft;
    this.liveStart -= introLeft;
    this.director.hurry(introLeft);
  }

  // --- rundy ---------------------------------------------------------------

  protected startRound(resetGear: boolean): void {
    this.gifts.clear();
    if (this.human?.pilot) this.human = this.human.pilot;
    for (const c of this.combatants) if (c.pilot) this.unpilot(c);
    this.phase = 'freeze';
    const parade = this.config.ceremony && !this.rules.waves && this.rules.respawn === 0 && (this.round === 1 || this.swapsAfter(this.round - 1));
    this.phaseEnd = this.now + this.freezeTime + (parade ? INTRO_TIME : 0);
    this.liveStart = this.phaseEnd;
    this.lastEnd = null;
    this.wasPlanted = false;
    this.blast = null;
    this.grenades.clear();
    if (this.mode.waves) return this.startBreak(resetGear);
    this.drops.length = 0;
    this.perception.reset();
    const plan = this.mode.id === 'retake' ? planRetake(this.map, this.rng) : null;
    if (plan) this.dealCards();
    if (this.mode.perks) this.dealPerkCards();
    for (const team of ['T', 'CT'] as Team[]) {
      const spawns = plan?.places[team] ?? [...this.map.spawns[team]].sort(() => this.rng.next() - 0.5);
      this.team(team).forEach((c, i) => this.respawn(c, spawns[i % spawns.length].pos, spawns[i % spawns.length].yaw, resetGear));
    }
    if (plan) {
      // Zegar bomby rusza razem z rundą, w `goLive`.
      this.wasPlanted = true;
      this.bomb = { state: 'planted', carrier: null, pos: plan.bomb.clone(), site: plan.site, plantedAt: 0, explodeAt: Infinity, planter: null, nextBeep: Infinity, droppedAt: 0 };
      this.bus.emit('roundStart', { round: this.round });
      this.director.onRoundStart();
      return;
    }
    const ts = this.team('T');
    const carrier = this.mode.bomb ? ts[Math.floor(this.rng.next() * ts.length)] : null;
    if (carrier) carrier.arms.c4 = true;
    this.bomb = {
      state: 'carried', carrier, pos: carrier?.body.pos.clone() ?? new Vector3(0, -100, 0), site: null, plantedAt: 0, explodeAt: 0, planter: null, nextBeep: 0, droppedAt: 0,
    };
    this.bus.emit('roundStart', { round: this.round });
    this.director.onRoundStart();
  }

  /** Przerwa przed falą: żywi leczą się tam, gdzie stoją, a polegli wracają obok nich. */
  private startBreak(first: boolean): void {
    this.perception.reset();
    this.foesLeft = waveOf(this.round, this.config.difficulty).count;
    this.foesQueued = 0;
    const back: Combatant[] = [];
    if (first) {
      this.drops.length = 0;
      const spawns = [...this.map.spawns.CT].sort(() => this.rng.next() - 0.5);
      this.team('CT').forEach((c, i) => this.respawn(c, spawns[i % spawns.length].pos, spawns[i % spawns.length].yaw, true));
      for (const c of this.team('CT')) c.money = WAVE_MONEY;
      for (const c of this.team('T')) {
        c.alive = false;
        c.diedAt = -100;
        c.body.pos.set(0, -50, 0);
      }
    } else {
      const up = this.team('CT').filter((c) => c.alive);
      const mid = up.reduce((s, c) => s.add(c.body.pos), new Vector3()).divideScalar(up.length);
      const near = [...this.map.respawns].sort((a, b) => a.pos.distanceToSquared(mid) - b.pos.distanceToSquared(mid));
      for (const c of this.team('CT')) {
        if (c.alive) this.patchUp(c);
        else {
          const i = Math.max(0, near.findIndex((s) => this.combatants.every((o) => !o.alive || o.body.pos.distanceTo(s.pos) > 1.2)));
          this.respawn(c, near[i].pos, near[i].yaw, true);
          back.push(c);
        }
      }
    }
    this.bus.emit('roundStart', { round: this.round });
    for (const who of back) this.bus.emit('respawn', { who });
    this.director.onRoundStart();
  }

  /** Zdrowie i amunicja na nową falę, bez ruszania zawodnika z miejsca. */
  private patchUp(c: Combatant): void {
    c.hp = c.maxHp;
    c.spawnYaw = c.yaw;
    for (const s of GUN_SLOTS) {
      const g = c.arms[s];
      if (!g) continue;
      g.reserve = GUNS[g.id].reserve;
      if (s === 'taser') g.ammo = GUNS[g.id].mag;
    }
    c.damageFrom.clear();
    c.receipts.length = 0;
    c.roundKills = 0;
    c.roundDamage = 0;
  }

  /** Następny wróg wchodzi na wolne miejsce; szef zawsze pierwszy. */
  private sendFoe(c: Combatant, wave: ReturnType<typeof waveOf>): void {
    const kind = wave.boss && this.foesQueued === wave.count ? 'boss' : rollFoe(this.round, this.rng, this.team('T'));
    this.foesQueued--;
    const s = this.safeSpawn(c);
    this.respawn(c, s.pos, s.yaw, true);
    armFoe(c, kind, this.round, this.rng, this.now);
    this.bus.emit('respawn', { who: c });
    this.director.onRespawn(c, wave.skill);
  }

  private updateWave(): void {
    if (this.phase !== 'live') return;
    for (const c of this.team('CT')) {
      if (!c.alive || c.hp >= c.maxHp || this.now < c.healAt) continue;
      c.hp++;
      c.healAt = this.now + HEAL_STEP;
    }
    if (this.foesQueued <= 0) return;
    const wave = waveOf(this.round, this.config.difficulty);
    let out = this.aliveCount('T');
    for (const c of this.team('T')) {
      if (c.alive || this.now < c.respawnAt || out >= wave.alive || this.foesQueued <= 0) continue;
      this.sendFoe(c, wave);
      out++;
    }
  }

  /** Trzy karty wyposażenia dla każdego; pierwsza jest założona od razu, a boty wybierają same. */
  private dealCards(): void {
    const { rng } = this;
    const tier = rollTier(this.round, this.mode.half, rng);
    const taken = new Set<Team>();
    for (const c of this.combatants) {
      c.offer = dealKits(tier, rng);
      c.pick = 0;
      if (c.human || rng.chance(0.45)) continue;
      const i = rng.int(1, c.offer.length - 1);
      if (KITS[c.offer[i]].sniper) {
        if (taken.has(c.team)) continue;
        taken.add(c.team);
      }
      c.pick = i;
    }
  }

  /** Trzy atuty co drugą rundę. Boty wybierają od razu, człowiek ma czas do startu rundy. */
  private dealPerkCards(): void {
    for (const c of this.combatants) {
      c.offer = perkRound(this.round) ? dealPerks(c, this.rng) : [];
      c.pick = -1;
      if (c.human || !c.offer.length) continue;
      c.pick = this.rng.int(0, c.offer.length - 1);
      c.perks |= 1 << c.offer[c.pick];
    }
  }

  /** Korzyści z atutów na początek rundy; `only` ogranicza je do właśnie wybranego. */
  private perkGear(c: Combatant, only?: PerkId): void {
    const on = (id: PerkId): boolean => has(c, id) && (!only || only === id);
    if (on('tough')) c.maxHp = c.hp = 125;
    if (on('armor')) {
      c.armor = 100;
      c.helmet = true;
    }
    if (on('nades')) for (const n of ['flash', 'he'] as const) c.arms.nades[n] = Math.max(1, c.arms.nades[n]);
    if (on('cash')) this.pay(c, PERK_CASH);
    if (on('mag')) {
      for (const s of GUN_SLOTS) {
        const g = c.arms[s];
        if (g) g.ammo = magOf(c, GUNS[g.id]);
      }
    }
  }

  /** Czy zawodnik może teraz wziąć tę kartę. Atut wybiera się raz, zestaw broni można zmieniać do startu rundy. */
  protected canChoose(c: Combatant, i: number): boolean {
    return this.phase === 'freeze' && c.alive && c.offer[i] !== undefined && (this.mode.perks ? c.pick < 0 : c.pick !== i);
  }

  choose(c: Combatant, i: number): boolean {
    if (!this.canChoose(c, i)) return false;
    c.pick = i;
    if (this.mode.perks) {
      c.perks |= 1 << c.offer[i];
      this.perkGear(c, PERKS[c.offer[i]].id);
      return true;
    }
    this.modeGear(c);
    return true;
  }

  private respawn(c: Combatant, pos: Vector3, yaw: number, resetGear: boolean): void {
    const survived = c.alive && !resetGear;
    const old = c.arms;
    c.arms = createArms(c.team, c.loadout);
    if (survived) {
      c.arms.primary = old.primary;
      c.arms.secondary = old.secondary ?? freshGun(startPistol(c.team, c.loadout), c.loadout);
      c.arms.nades = old.nades;
      c.arms.taser = old.taser;
      for (const s of GUN_SLOTS) {
        const g = c.arms[s];
        if (g) {
          g.ammo = magOf(c, GUNS[g.id]);
          g.reserve = GUNS[g.id].reserve;
        }
      }
      c.arms.active = bestWeapon(c);
    } else {
      c.armor = 0;
      c.helmet = false;
      c.kit = false;
    }
    if (c.team === 'T') c.kit = false;
    c.arms.drawStart = this.now;
    c.arms.readyAt = this.now + 0.5;
    this.modeGear(c);
    c.alive = true;
    c.respawnAt = 0;
    c.maxHp = c.hp = 100;
    c.stood = false;
    c.rushUntil = 0;
    if (this.mode.perks) this.perkGear(c);
    c.body = createBody();
    c.body.pos.copy(pos);
    c.prevPos.copy(pos);
    c.prevHeight = c.body.height;
    c.yaw = c.spawnYaw = yaw;
    c.pitch = 0;
    c.damageFrom.clear();
    c.receipts.length = 0;
    c.roundKills = 0;
    c.roundDamage = 0;
    c.flashUntil = 0;
    c.planting = 0;
    c.defusing = 0;
    c.spottedUntil = 0;
  }

  // --- tryby z odradzaniem -----------------------------------------------------

  /** Wyposażenie narzucone przez tryb gry. */
  private modeGear(c: Combatant): void {
    const { id } = this.mode;
    if (this.mode.freeBuy) c.money = MAX_MONEY;
    if (this.phase === 'warmup') this.freeArms(c);
    else if (id === 'retake') kitArms(c, KITS[c.offer[c.pick]], this.now);
    else if (id === 'armsrace') {
      raceArms(c, this.now);
      c.armor = 100;
      c.helmet = true;
    } else if (id === 'deathmatch') this.freeArms(c);
    else if (id === 'training') {
      if (c.human) {
        dmArms(c, this.now);
        this.refill(c);
      } else {
        c.arms.secondary = null;
        c.arms.active = 'knife';
      }
      if (!c.human) c.armor = c.id % 2 ? 100 : 0;
      c.helmet = c.armor > 0 && c.id % 4 > 1;
    }
  }

  /** Darmowy zestaw: bot losuje broń, człowiek dostaje ostatnio wybraną. */
  private freeArms(c: Combatant): void {
    if (!c.human) c.wish = { primary: dmWeapon((l) => this.rng.pick(l as GunId[])), secondary: null };
    if (c.wish.primary && GUNS[c.wish.primary].slot === 'secondary') c.wish = { primary: null, secondary: c.wish.primary };
    dmArms(c, this.now);
  }

  /** Najbezpieczniejszy punkt odrodzenia: daleko od wrogów i poza ich wzrokiem. */
  private safeSpawn(c: Combatant): Spawn {
    const list = this.mode.id === 'training' && c.human ? this.map.spawns[c.team] : this.map.respawns;
    let best = list[0];
    let bestScore = -Infinity;
    for (const s of list) {
      let score = this.rng.range(0, 9);
      v2.copy(s.pos).setY(s.pos.y + 1.5);
      for (const o of this.combatants) {
        if (o === c || !o.alive) continue;
        const d = o.body.pos.distanceTo(s.pos);
        if (d < 1.2) score -= 500;
        if (o.team === c.team || this.mode.id === 'training') continue;
        score -= Math.max(0, 30 - d);
        // Fala ma szybko dojść do obrońców.
        if (this.mode.waves) score -= Math.max(0, d - 36) * 0.6;
        if (d < 45 && this.world.clear(eyePos(o, v1), v2, SOLID_SIGHT)) score -= 40;
      }
      if (score > bestScore) {
        bestScore = score;
        best = s;
      }
    }
    return best;
  }

  private updateRespawns(): void {
    for (const c of this.combatants) {
      if (c.alive || c.respawnAt === 0 || this.now < c.respawnAt) continue;
      const s = this.safeSpawn(c);
      this.respawn(c, s.pos, s.yaw, true);
      this.bus.emit('respawn', { who: c });
      this.director.onRespawn(c);
    }
  }

  /** Strzelnica: amunicja i granaty się nie kończą. */
  private refill(c: Combatant): void {
    const a = c.arms;
    for (const s of GUN_SLOTS) {
      const g = a[s];
      if (g) g.reserve = GUNS[g.id].reserve;
    }
    if (a.taser && a.taser.ammo === 0) a.taserAt = Math.min(a.taserAt, this.now + 1);
    for (const n of NADE_ORDER) if (a.nades[n] === 0) a.nades[n] = 1;
    c.hp = 100;
  }

  /** Punktacja trybów bez rund; zwraca true, gdy mecz się skończył. */
  private scoreKill(victim: Combatant, attacker: Combatant | null, weapon: DamageInfo['weapon']): void {
    const { mode } = this;
    victim.respawnAt = this.now + mode.respawn;
    // Jeden wybuch może zabić dwóch, a mecz kończy się tylko raz.
    if (this.phase === 'warmup' || this.phase === 'matchEnd') return;
    if (!attacker || attacker === victim || attacker.team === victim.team) return;
    if (mode.id === 'deathmatch') {
      this.score[attacker.team]++;
      if (mode.target && this.score[attacker.team] >= mode.target) this.finishMatch(attacker.team);
    } else if (mode.id === 'armsrace') {
      const need = raceWeapon(attacker.level);
      if (weapon === 'knife' && need !== 'knife') {
        // Nóż upokarza: ofiara traci poziom, a napastnik awansuje.
        if (victim.level > 0) this.setLevel(victim, victim.level - 1);
        this.setLevel(attacker, attacker.level + 1);
      } else if (weapon === need) {
        if (attacker.level >= LADDER.length - 1) {
          this.lastEnd = { winner: attacker.team, reason: 'elimination', mvp: attacker };
          attacker.level = LADDER.length;
          this.finishMatch(attacker.team);
        } else this.setLevel(attacker, attacker.level + 1);
      }
      for (const t of ['T', 'CT'] as Team[]) this.score[t] = Math.max(...this.team(t).map((c) => c.level));
    }
  }

  private setLevel(c: Combatant, level: number): void {
    const up = level > c.level;
    c.level = level;
    if (c.alive) raceArms(c, this.now);
    this.bus.emit('level', { who: c, level, up });
  }

  private finishMatch(winner: Team | null): void {
    this.winner = winner;
    this.phase = 'matchEnd';
    this.phaseEnd = Infinity;
    this.bus.emit('matchEnd', { winner });
  }

  private endRound(winner: Team, reason: RoundEndReason): void {
    if (this.phase !== 'live') return;
    this.phase = 'over';
    this.score[winner]++;
    const pause = this.config.ceremony && this.swapsAfter(this.round) && Math.max(this.score.T, this.score.CT) < this.roundsToWin;
    this.phaseEnd = this.now + (this.mode.waves ? WAVE_END_DELAY : END_DELAY + (pause ? HALF_BREAK : 0));
    this.history.push({ winner, reason, swapped: false });
    let mvp: Combatant | null = null;
    if (reason === 'bomb') mvp = this.bomb.planter;
    if (reason !== 'defuse' && !mvp) {
      for (const c of this.team(winner)) {
        if (!mvp || c.roundKills > mvp.roundKills || (c.roundKills === mvp.roundKills && c.roundDamage > mvp.roundDamage)) mvp = c;
      }
    }
    if (reason === 'defuse') mvp = this.bomb.carrier;
    // Bot prowadzony przez gracza gra na jego konto.
    mvp = mvp?.pilot ?? mvp;
    if (mvp) mvp.stats.mvps++;
    if (this.mode.waves) for (const c of this.team('CT')) addMoney(c, winner === 'CT' ? waveReward(this.round) : 0);
    else this.lossStreak = settleRound(this.combatants, winner, reason, this.wasPlanted, this.lossStreak, moneyRules(this.mode.id));
    this.lastEnd = { winner, reason, mvp };
    this.bus.emit('roundEnd', { winner, reason, mvp });
  }

  /** Czy po tej rundzie drużyny zamieniają się stronami. */
  swapsAfter(round: number): boolean {
    const { half, otHalf, waves } = this.rules;
    const ot = round - half * 2;
    return !waves && (round === half || (ot > 0 && otHalf > 0 && ot % otHalf === 0 && ot % (otHalf * 2) !== 0));
  }

  private nextRound(): void {
    if (this.mode.waves) {
      if (this.lastEnd?.winner === 'T' || this.round >= 250) return this.finishMatch(this.lastEnd?.winner ?? 'T');
      this.round++;
      return this.startRound(false);
    }
    if (Math.max(this.score.T, this.score.CT) >= this.roundsToWin) {
      this.finishMatch(this.score.T > this.score.CT ? 'T' : 'CT');
      return;
    }
    const played = this.round;
    this.round++;
    const { half, otHalf } = this.rules;
    const regular = half * 2;
    if (played >= regular && (played - regular) % (otHalf * 2) === 0) {
      // Remis po pełnej liczbie rund — kolejna dogrywka (bez zmiany stron na jej starcie).
      this.overtime++;
      this.resetGearAll(OVERTIME_MONEY);
      this.startRound(true);
      return;
    }
    const swap = this.swapsAfter(played);
    if (swap) {
      for (const c of this.combatants) c.team = c.team === 'T' ? 'CT' : 'T';
      this.score = { T: this.score.CT, CT: this.score.T };
      for (const h of this.history) h.swapped = !h.swapped;
      this.resetGearAll(played >= regular ? OVERTIME_MONEY : START_MONEY);
      this.bus.emit('halfTime', {});
    }
    this.startRound(swap);
  }

  /** Nagroda dla zawodnika, a gdy jego ciałem kieruje gracz, dla tego gracza. */
  private pay(c: Combatant, amount: number): void {
    addMoney(c.pilot ?? c, amount, moneyRules(this.mode.id).max);
  }

  private resetGearAll(money: number): void {
    this.lossStreak = { T: 1, CT: 1 };
    const { max } = moneyRules(this.rules.id);
    for (const c of this.combatants) c.money = Math.min(max, money);
  }

  // --- tick ----------------------------------------------------------------

  tick(dt: number): void {
    this.now += dt;
    if (this.phase === 'matchEnd') return;
    if (this.now >= this.phaseEnd) {
      if (this.phase === 'warmup') this.endWarmup();
      else if (this.phase === 'freeze') this.goLive();
      else if (this.phase === 'over') {
        this.nextRound();
        if (this.winner) return;
      } else if (this.mode.respawn > 0) {
        const { T, CT } = this.score;
        this.finishMatch(T === CT ? null : T > CT ? 'T' : 'CT');
        return;
      } else if (this.bomb.state !== 'planted') this.endRound('CT', 'time');
    }

    this.perception.update(this, dt > 0.012 ? 2 : 1);
    this.director.update(dt);

    const frozen = this.phase === 'freeze';
    // Najpierw ludzie: strzelają do tego, co widzieli na ekranie, a nie do botów przesuniętych już o krok dalej.
    for (const c of this.combatants) if (c.human) this.turn(c, dt, frozen);
    for (const c of this.combatants) if (!c.human) this.turn(c, dt, frozen);

    if (this.mode.respawn > 0) this.updateRespawns();
    if (this.mode.waves) this.updateWave();
    if (this.mode.id === 'training') for (const c of this.combatants) if (c.human && c.alive) this.refill(c);
    this.separate();
    this.grenades.update(this, dt);
    this.updateDrops(dt);
    this.updateBomb();
    this.checkElimination();
  }

  private turn(c: Combatant, dt: number, frozen: boolean): void {
    c.prevPos.copy(c.body.pos);
    c.prevHeight = c.body.height;
    if (c.alive) this.act(c, dt, frozen);
    else this.idle(c);
  }

  private goLive(): void {
    const b = this.bomb;
    this.phase = 'live';
    this.liveStart = this.now;
    // Kto nie zdążył wybrać, dostaje pierwszy atut z brzegu.
    if (this.mode.perks) {
      for (const c of this.combatants) {
        if (c.pick >= 0 || !c.offer.length) continue;
        c.pick = 0;
        c.perks |= 1 << c.offer[0];
        this.perkGear(c, PERKS[c.offer[0]].id);
      }
    }
    if (this.mode.waves) {
      this.foesQueued = this.foesLeft;
      this.team('T').forEach((c, i) => (c.respawnAt = this.now + 0.3 + i * 0.8));
    }
    if (b.state === 'planted') {
      b.plantedAt = this.now;
      b.explodeAt = this.now + BOMB_TIME;
      b.nextBeep = this.now + 0.4;
      this.phaseEnd = Infinity;
    } else this.phaseEnd = this.now + this.mode.roundTime;
    this.bus.emit('roundLive', { round: this.round });
  }

  /** Tick martwego zawodnika. */
  protected idle(_c: Combatant): void {}

  /** Ruch i akcje jednego zawodnika w tym ticku. */
  protected act(c: Combatant, dt: number, frozen: boolean): void {
    if (!c.human) {
      this.runCommand(c, this.director.command(c, dt), dt, frozen);
      return;
    }
    this.runCommand(c, this.humanCmd, dt, frozen);
    // Jednorazowe żądania gracza zużywamy po jednym ticku.
    this.humanCmd.select = null;
    this.humanCmd.drop = false;
  }

  /** Wykonuje jedną komendę. Ten sam kod liczy serwer i przewidujący klient. */
  protected runCommand(c: Combatant, cmd: UserCmd, dt: number, frozen: boolean): void {
    c.yaw = cmd.yaw;
    c.pitch = cmd.pitch;
    this.moveCombatant(c, cmd, dt, frozen);
    // Upadek mógł zabić.
    if (!c.alive) return;
    updateWeapon(this, c, cmd, dt, frozen);
    this.updateBombActions(c, cmd, dt);
    if (cmd.use) this.tryPickup(c);
  }

  /** Czy zawodnik nadal trzyma klawisz użycia. */
  protected usingNow(c: Combatant): boolean {
    return c.human ? this.humanCmd.use : this.director.lastCommand(c).use;
  }

  private moveCombatant(c: Combatant, cmd: UserCmd, dt: number, frozen: boolean): void {
    // Przerwa między falami to czas na zakupy i zajęcie pozycji.
    if (this.mode.waves) frozen = false;
    const locked = frozen || c.planting > 0 || c.defusing > 0;
    const move = locked
      ? { ...cmd, forward: 0, side: 0, jump: false, crouch: frozen ? cmd.crouch : true }
      : cmd;
    if (this.mode.perks) c.haste = hasteOf(c, this.now);
    const max = maxSpeedOf(c);
    const ev = this.movement.step(c.body, move, max, dt);
    if (ev.jumped) this.bus.emit('jump', { who: c });
    if (ev.landed > 2.2) {
      landPenalty(c, ev.landed);
      this.bus.emit('land', { who: c, speed: ev.landed, mat: c.body.groundMat });
      if (ev.landed > SAFE_FALL) {
        this.damage(c, null, {
          amount: (ev.landed - SAFE_FALL) * 8.9, group: 'legs', armorPen: 1, weapon: 'fall', dir: new Vector3(0, -1, 0),
        });
      }
    }
    if (c.body.onGround) {
      const sp = Math.hypot(c.body.vel.x, c.body.vel.z);
      if (sp > 0.3) {
        const theta = wrapAngle(Math.atan2(-c.body.vel.x, -c.body.vel.z) - c.yaw);
        const fwd = Math.cos(theta - hipTurn(theta, Math.abs(theta) > 1.65, c.body.duck));
        c.stride = (c.stride + strideRate(sp, fwd) * dt) % 1;
      }
      c.stepDist += sp * dt;
      const loud = sp > 145 * U ? 1 : 0.1;
      if (c.stepDist > (loud === 1 ? 2.05 : 1.5) && sp > 0.7) {
        c.stepDist = 0;
        this.bus.emit('footstep', { who: c, mat: c.body.groundMat, loud: has(c, 'quiet') ? 0.1 : loud });
      }
    }
  }

  /** Koledzy rozsuwają się miękko, więc nikt nie blokuje się w przejściu. Przeciwnik jest jak ściana: zatrzymuje się na nim ten, kto idzie. */
  private separate(): void {
    const list = this.combatants;
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) this.pushApart(list[i], list[j], true);
  }

  /** `both` = false: ustępuje tylko `p` (przewidywanie u klienta, gdzie inni są odtwarzani z serwera, a `at` to ich przewidywane miejsce). */
  protected pushApart(p: Combatant, q: Combatant, both: boolean, at: Vector3 = q.body.pos): void {
    if (!p.alive || !q.alive || Math.abs(p.body.pos.y - at.y) > 1.3) return;
    const min = HULL_RADIUS * 2 - 0.06;
    let dx = at.x - p.body.pos.x;
    let dz = at.z - p.body.pos.z;
    const d = Math.hypot(dx, dz);
    if (d >= min) return;
    if (d < 1e-4) {
      dx = 1;
      dz = 0;
    } else {
      dx /= d;
      dz /= d;
    }
    if (p.team !== q.team) {
      const { vel } = p.body;
      const { vel: other } = q.body;
      const mine = Math.max(0, vel.x * dx + vel.z * dz);
      const theirs = Math.max(0, -other.x * dx - other.z * dz);
      const share = mine + theirs > 0.3 ? mine / (mine + theirs) : 0.5;
      const back = Math.min(0.12, min - d);
      if (share > 0) {
        this.movement.nudge(p.body, -dx * back * share, -dz * back * share);
        vel.x -= dx * mine;
        vel.z -= dz * mine;
      }
      if (both && share < 1) {
        this.movement.nudge(q.body, dx * back * (1 - share), dz * back * (1 - share));
        other.x += dx * theirs;
        other.z += dz * theirs;
      }
      return;
    }
    const push = Math.min(0.05, (min - d) * 0.5);
    this.movement.nudge(p.body, -dx * push, -dz * push);
    if (both) this.movement.nudge(q.body, dx * push, dz * push);
  }

  // --- bomba ---------------------------------------------------------------

  siteAt(p: Vector3): SiteId | null {
    return this.map.siteIds.find((s) => inRect(this.map.sites[s], p.x, p.z)) ?? null;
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
    return (c.kit ? DEFUSE_KIT_TIME : DEFUSE_TIME) * (has(c, 'hands') ? 0.6 : 1);
  }
  plantTime(c: Combatant): number {
    return PLANT_TIME * (has(c, 'hands') ? 0.6 : 1);
  }

  private updateBombActions(c: Combatant, cmd: UserCmd, dt: number): void {
    const wantsPlant = cmd.use || (cmd.attack && c.arms.active === 'c4');
    if (wantsPlant && this.canPlant(c)) {
      if (c.arms.active !== 'c4') switchTo(this, c, 'c4');
      if (c.planting === 0) this.bus.emit('plantStart', { who: c });
      c.planting += dt;
      if (c.planting >= this.plantTime(c)) this.plant(c);
      return;
    }
    if (c.planting > 0) {
      c.planting = 0;
      if (c.arms.active === 'c4') switchTo(this, c, bestWeapon(c));
    }
    if (cmd.use && this.canDefuse(c)) {
      if (c.defusing === 0) this.bus.emit('defuseStart', { who: c });
      c.defusing += dt;
      if (c.defusing >= this.defuseTime(c)) this.defused(c);
      return;
    }
    c.defusing = 0;
  }

  protected defused(c: Combatant): void {
    c.defusing = 0;
    this.bomb.state = 'defused';
    this.bomb.carrier = c;
    (c.pilot ?? c).stats.defuses++;
    this.pay(c, DEFUSE_REWARD);
    this.bus.emit('bombDefused', { who: c });
    this.endRound('CT', 'defuse');
  }

  protected plant(c: Combatant): void {
    const site = this.siteAt(c.body.pos)!;
    c.planting = 0;
    c.arms.c4 = false;
    switchTo(this, c, bestWeapon(c));
    (c.pilot ?? c).stats.plants++;
    this.pay(c, PLANT_REWARD);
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
    if (b.state === 'exploded') return this.spreadBlast();
    if (b.state !== 'planted') return;
    if (this.now >= b.explodeAt) {
      this.explodeBomb();
      return;
    }
    if (this.now >= b.nextBeep) {
      const left = b.explodeAt - this.now;
      const k = left / BOMB_TIME;
      this.bus.emit('bombBeep', { pos: b.pos.clone(), urgency: 1 - k });
      // Rytm zmierzony w CS: od jednego sygnału na sekundę do prawie ośmiu tuż przed wybuchem.
      const gap = left < 1 ? Infinity : Math.exp(-(1 - k) * (0.244 + 1.764 * (1 - k))) / 1.049;
      if (left < 1) this.bus.emit('bombArmed', { pos: b.pos.clone() });
      b.nextBeep = this.now + gap;
    }
  }

  private explodeBomb(): void {
    const b = this.bomb;
    b.state = 'exploded';
    this.grenades.blowSmoke(this, b.pos, 14);
    this.bus.emit('bombExploded', { pos: b.pos.clone() });
    this.bus.emit('explosion', { pos: b.pos.clone(), big: true });
    const over = this.phase === 'over';
    if (!over) this.endRound('T', 'bomb');
    this.blastAt = this.now;
    this.blasted.clear();
    this.spreadBlast();
  }

  /** Droga fali od podłożonej bomby; liczona raz, przy pierwszym pytaniu. */
  blastField(): Blast {
    if (!this.blast || !this.blast.from.equals(this.bomb.pos)) this.blast = new Blast(this.nav, this.bomb.pos.clone());
    return this.blast;
  }

  /** Ile zdrowia zabrałby zawodnikowi wybuch w miejscu, w którym teraz stoi. */
  blastHurt(c: Combatant): number {
    const { state } = this.bomb;
    return state === 'planted' || state === 'exploded' ? Math.floor(blastDamage(this.blastField().pathTo(c.body.pos))) : 0;
  }

  /** Czoło fali dociera do kolejnych zawodników. */
  private spreadBlast(): void {
    const front = (this.now - this.blastAt) * BLAST_SPEED;
    if (front > BLAST_REACH + BLAST_SPEED) return;
    const field = this.blastField();
    // Fala zmiata też broń i granaty leżące na ziemi.
    for (const d of this.drops) {
      const key = -1 - d.id;
      if (this.blasted.has(key)) continue;
      const path = field.pathTo(d.pos);
      if (path > front) continue;
      this.blasted.add(key);
      const push = 9 * (1 - path / BLAST_REACH);
      if (push < 0.5) continue;
      v1.copy(d.pos).sub(this.bomb.pos).setY(0).normalize();
      d.vel.addScaledVector(v1, push).setY(d.vel.y + push * 0.45);
      d.resting = false;
      d.movedAt = this.now;
    }
    for (const c of this.combatants) {
      if (!c.alive || this.blasted.has(c.id)) continue;
      const path = field.pathTo(c.body.pos);
      if (path > front) continue;
      this.blasted.add(c.id);
      const amount = blastDamage(path);
      if (amount < 1) continue;
      this.damage(c, null, { amount, group: 'chest', armorPen: 1, weapon: 'bomb', dir: v1.copy(c.body.pos).sub(this.bomb.pos).setY(0.4).normalize().clone() });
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

  // --- radio -------------------------------------------------------------------

  private readonly orderAt = new Map<number, number>();
  private readonly pointAt = new Map<number, number>();

  /** Meldunek dla drużyny; `at` to miejsce, o którym mowa (domyślnie bez nazwy). */
  radio(who: Combatant, line: RadioLine, at?: Vector3): void {
    this.bus.emit('radio', { who, line, place: at ? calloutAt(this.map, at.x, at.z) : '' });
  }

  private mayTalk(who: Combatant, last: Map<number, number>, gap: number): boolean {
    if (!who.alive || !who.human || this.now < (last.get(who.id) ?? 0)) return false;
    last.set(who.id, this.now + gap);
    return true;
  }

  /** Rozkaz gracza dla botów z jego drużyny. */
  order(who: Combatant, order: RadioOrder): boolean {
    if (!this.mayTalk(who, this.orderAt, 0.8)) return false;
    this.radio(who, order);
    if (order === 'drop') this.handOver(who);
    else this.director.onOrder(who, order);
    return true;
  }

  /** Znacznik w miejscu, na które patrzy gracz; boty traktują go jak meldunek o wrogu. */
  point(who: Combatant): boolean {
    if (!this.mayTalk(who, this.pointAt, 0.35)) return false;
    eyePos(who, v1);
    v2.copy(v1).addScaledVector(dirFromAngles(who.yaw, who.pitch, v2), 90);
    this.world.raycast(v1, v2, SOLID_SIGHT, tr);
    const pos = tr.end.clone();
    let enemy = false;
    for (const e of this.combatants) {
      if (e.team === who.team || !e.alive || e.spottedUntil <= this.now) continue;
      const d = v2.copy(e.body.pos).setY(e.body.pos.y + 1).sub(v1);
      const len = d.length();
      if (len > pos.distanceTo(v1) + 1 || Math.acos(Math.min(1, d.dot(dirFromAngles(who.yaw, who.pitch, new Vector3())) / len)) > 0.05) continue;
      pos.copy(e.body.pos).setY(e.body.pos.y + 1.2);
      enemy = true;
      break;
    }
    this.bus.emit('point', { who, pos, enemy });
    this.director.onPoint(who, pos, enemy);
    return true;
  }

  /** Najbogatszy bot kupuje karabin i rzuca go proszącemu pod nogi. */
  private handOver(who: Combatant): void {
    const id: GunId = who.team === 'T' ? 'ak47' : 'm4a4';
    const { price } = GUNS[id];
    const rich = this.team(who.team)
      .filter((c) => !c.human && c.alive && this.canBuy(c) && c.money >= price + (c.arms.primary ? 0 : price))
      .sort((a, b) => b.money - a.money)[0];
    if (!rich || !this.canBuy(who)) {
      const any = this.team(who.team).find((c) => !c.human && c.alive);
      if (any) this.radio(any, 'negative');
      return;
    }
    rich.money -= price;
    // Rzut od darczyńcy, ale zawsze pod nogi proszącego: przez tłok na spawnie broń nie może przepaść.
    this.dropGun(who, freshGun(id, rich.loadout));
    this.radio(rich, 'roger');
  }

  // --- broń na ziemi ---------------------------------------------------------

  dropGun(c: Combatant, gun: GunState): void {
    this.drop(c, gun.id, gun);
  }

  /** Rzuca rzecz przed zawodnika; po śmierci rzeczy rozsypują się na boki. */
  drop(c: Combatant, item: DropItem, gun: GunState | null = null): Drop | null {
    const { waves, respawn, freeBuy } = this.mode;
    if (this.drops.length >= (waves ? WAVE_DROPS : respawn > 0 || freeBuy ? FREE_DROPS : MAX_DROPS)) this.drops.shift();
    const yaw = c.alive ? c.yaw : c.yaw + this.rng.range(-1.6, 1.6);
    const push = c.alive ? 3.2 : this.rng.range(0.8, 2.2);
    const d: Drop = {
      id: this.dropId++,
      item,
      gun,
      pos: eyePos(c, new Vector3()),
      vel: new Vector3(-Math.sin(yaw) * push + c.body.vel.x * 0.5, 1.6, -Math.cos(yaw) * push + c.body.vel.z * 0.5),
      yaw: c.yaw + this.rng.range(-0.8, 0.8),
      resting: false,
      owner: c.id,
      born: this.now,
      movedAt: this.now,
    };
    d.pos.y -= 0.4;
    this.drops.push(d);
    return d;
  }

  protected updateDrops(dt: number): void {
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
      if (this.now - d.movedAt > 5) d.resting = true;
    }
    for (const c of this.combatants) {
      if (!c.alive || (this.mode.waves && c.team === 'T')) continue;
      for (let i = this.drops.length - 1; i >= 0; i--) {
        const d = this.drops[i];
        if (d.owner === c.id && this.now - d.born < 1.2) continue;
        if (Math.abs(d.pos.x - c.body.pos.x) > 0.8 || Math.abs(d.pos.z - c.body.pos.z) > 0.8 || Math.abs(d.pos.y - c.body.pos.y) > 1.5) continue;
        if (d.gun ? c.arms[GUNS[d.gun.id].slot] : !this.fits(c, d.item)) continue;
        this.drops.splice(i, 1);
        this.takeDrop(c, d);
      }
    }
  }

  /** Czy zawodnik ma miejsce na granat albo zestaw. */
  private fits(c: Combatant, item: DropItem): boolean {
    if (item === 'kit') return c.team === 'CT' && !c.kit;
    return isNade(item) ? c.arms.nades[item] < NADES[item].max && nadeCount(c) < NADE_LIMIT : true;
  }

  /** Najbliższa rzecz, na którą patrzy zawodnik i którą może wziąć (podpowiedź HUD i klawisz E). */
  dropInReach(c: Combatant): number {
    let best = -1;
    let bestD = 2.1;
    for (let i = 0; i < this.drops.length; i++) {
      const d = this.drops[i];
      const dx = d.pos.x - c.body.pos.x;
      const dz = d.pos.z - c.body.pos.z;
      const dist = Math.hypot(dx, dz);
      if (dist > bestD || Math.abs(d.pos.y - c.body.pos.y) > 1.6 || !this.fits(c, d.item)) continue;
      if (dist > 0.9 && (dx * -Math.sin(c.yaw) + dz * -Math.cos(c.yaw)) / dist < 0.75) continue;
      best = i;
      bestD = dist;
    }
    return best;
  }

  /** Ile rzeczy kto rozdał w tej rundzie. */
  private readonly gifts = new Map<number, number>();
  private useHeld = new Set<number>();
  protected tryPickup(c: Combatant): void {
    if (this.useHeld.has(c.id) || c.planting > 0 || c.defusing > 0) return;
    this.useHeld.add(c.id);
    const i = this.dropInReach(c);
    if (i < 0) return;
    // Najpierw zabieramy, potem odkładamy: odłożona broń może wypchnąć z ziemi najstarszą rzecz.
    const [d] = this.drops.splice(i, 1);
    const { gun } = d;
    const slot = gun && GUNS[gun.id].slot;
    const old = slot && c.arms[slot];
    if (old) {
      c.arms[slot] = null;
      this.dropGun(c, old);
    }
    this.takeDrop(c, d);
  }

  private takeDrop(c: Combatant, { item, gun, owner, born }: Drop): void {
    const giver = this.combatants[owner];
    if (gun && !c.human && giver?.human && giver.alive && giver.team === c.team && this.now - born < 8) this.radio(c, 'thanks');
    this.bus.emit('pickup', { who: c, item });
    if (item === 'kit') c.kit = true;
    else if (isNade(item)) c.arms.nades[item]++;
    if (!gun) return;
    const slot = GUNS[gun.id].slot;
    c.arms[slot] = gun;
    if (slot === 'taser') return;
    const act = c.arms.active;
    const upgrade = slot === 'primary' || !isGun(act);
    if ((!isGun(act) && act !== 'knife' && act !== 'c4') || c.planting > 0) return;
    if (upgrade || (isGun(act) && act !== c.arms.primary?.id && act !== c.arms.secondary?.id)) switchTo(this, c, gun.id);
  }

  // --- zakupy ----------------------------------------------------------------

  inBuyZone(c: Combatant): boolean {
    if (this.mode.freeBuy || this.mode.waves) return true;
    return inRect(this.map.buyZones[c.team], c.body.pos.x, c.body.pos.z);
  }
  get buyTimeLeft(): number {
    if (this.mode.noShop || this.introLeft > 0) return 0;
    if (this.mode.freeBuy) return this.phase === 'freeze' || this.phase === 'live' || this.phase === 'warmup' ? Infinity : 0;
    if (this.phase === 'freeze') return this.phaseEnd - this.now + (this.mode.waves ? 0 : BUY_TIME);
    if (this.phase === 'live' && !this.mode.waves) return Math.max(0, this.liveStart + BUY_TIME - this.now);
    return 0;
  }
  canBuy(c: Combatant): boolean {
    return c.alive && this.buyTimeLeft > 0 && this.inBuyZone(c);
  }
  buy(c: Combatant, id: ItemId): boolean {
    if (!this.canBuy(c) || denyReason(c, id)) return false;
    const { ok, replaced } = purchase(c, id);
    if (!ok) return false;
    if (replaced && !this.mode.freeBuy) this.dropGun(c, replaced);
    if (this.mode.freeBuy) {
      c.money = MAX_MONEY;
      if (isGun(id) && GUNS[id].slot !== 'taser') c.wish[GUNS[id].slot as 'primary' | 'secondary'] = id;
    }
    if (isGun(id)) {
      const act = c.arms.active;
      if (GUNS[id].slot === 'primary' || (GUNS[id].slot === 'secondary' && act !== c.arms.primary?.id)) {
        c.arms.active = 'knife';
        switchTo(this, c, id);
      }
    }
    this.bus.emit('buy', { who: c, item: id });
    return true;
  }

  /** Zakup dla kolegi: rzecz leci do tego, na którego patrzy kupujący, albo po prostu przed niego. */
  gift(c: Combatant, id: ItemId): boolean {
    const given = this.gifts.get(c.id) ?? 0;
    if (this.mode.freeBuy || !this.canBuy(c) || given >= GIFTS_PER_ROUND || !giftable(id) || denyGift(c, id)) return false;
    this.gifts.set(c.id, given + 1);
    c.money -= priceFor(c, id);
    const d = this.drop(c, id, isGun(id) ? freshGun(id, c.loadout) : null);
    let best = 0.8;
    for (const mate of this.team(c.team)) {
      if (mate === c || !mate.alive) continue;
      const dx = mate.body.pos.x - c.body.pos.x, dz = mate.body.pos.z - c.body.pos.z;
      const dist = Math.hypot(dx, dz);
      const facing = (dx * -Math.sin(c.yaw) + dz * -Math.cos(c.yaw)) / (dist || 1);
      if (dist > GIFT_REACH || facing < best) continue;
      best = facing;
      // Rzut trwa ok. 0,55 s, więc taka prędkość kładzie rzecz pod nogami kolegi.
      const speed = clamp(dist / 0.55, 2, 12) / (dist || 1);
      d?.vel.set(dx * speed, 1.6, dz * speed);
    }
    this.bus.emit('buy', { who: c, item: id });
    return true;
  }

  /** Zwrot nieużywanej rzeczy kupionej w tej rundzie. */
  refund(c: Combatant, id: ItemId): boolean {
    if (this.mode.freeBuy || !this.canBuy(c) || !refund(c, id)) return false;
    if (!ownedWeapons(c.arms).includes(c.arms.active)) {
      c.arms.active = 'knife';
      switchTo(this, c, bestWeapon(c));
    }
    return true;
  }

  // --- obrażenia ---------------------------------------------------------------

  damage(victim: Combatant, attacker: Combatant | null, info: DamageInfo): void {
    if (!victim.alive) return;
    if (this.phase === 'freeze') return;
    let dmg = info.amount;
    if (this.mode.waves && attacker?.team === 'T') dmg *= foeDamage(this.round, this.config.difficulty);
    const mate = attacker !== null && attacker !== victim && attacker.team === victim.team;
    if (mate) dmg *= info.weapon === 'he' ? MATE_HE : info.weapon !== 'bomb' && info.weapon !== 'fall' && isGun(info.weapon) ? MATE_BULLET : MATE_OTHER;
    victim.healAt = this.now + HEAL_DELAY;
    if (attacker && info.weapon === 'he' && has(attacker, 'nades')) dmg *= 1.35;
    if (attacker && attacker.team !== victim.team && has(victim, 'mark')) {
      attacker.spottedUntil = Math.max(attacker.spottedUntil, this.now + MARK_TIME);
      attacker.spottedPos.copy(attacker.body.pos);
    }
    let armorHit = false;
    const covered = victim.armor > 0 && info.group !== 'legs' && (info.group !== 'head' || victim.helmet);
    if (covered && info.weapon !== 'fall' && info.weapon !== 'bomb') {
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
    let dealt = Math.min(victim.hp, dmg);
    // Wybuch bomby i upadek zabijają mimo wszystko.
    if (dealt >= victim.hp && victim.hp > 1 && !victim.stood && has(victim, 'stand') && info.weapon !== 'bomb' && info.weapon !== 'fall') {
      victim.stood = true;
      dealt = victim.hp - 1;
    }
    victim.hp -= dealt;
    if (attacker && attacker !== victim && !mate) {
      (attacker.pilot ?? attacker).stats.damage += dealt;
      attacker.roundDamage += dealt;
      victim.damageFrom.set(attacker.id, (victim.damageFrom.get(attacker.id) ?? 0) + dealt);
    }
    if (info.tag !== undefined) victim.body.velModifier = Math.min(victim.body.velModifier, info.tag);
    if (info.weapon !== 'bomb' && info.weapon !== 'fall' && isGun(info.weapon)) {
      const { punch } = victim.arms;
      punch.pitch = Math.max(punch.pitch, Math.min(MAX_HIT_PUNCH, punch.pitch + hitPunch(info.group, armorHit, dealt)));
    }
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
    // Zasługi idą na konto człowieka, także gdy walczył ciałem bota.
    const killer = attacker && (attacker.pilot ?? attacker);
    let assist: Combatant | null = null;
    for (const [id, dmg] of victim.damageFrom) {
      const c = this.combatants[id];
      if (dmg >= 41 && (c.pilot ?? c) !== killer) assist = c.pilot ?? c;
    }
    // Kto oślepił ofiarę koledze, ma asystę, o ile nikt nie zasłużył na nią obrażeniami.
    const by = victim.flashedBy && (victim.flashedBy.pilot ?? victim.flashedBy);
    const flashAssist = !assist && by !== null && attacker !== null && by !== killer && by.team === attacker.team && by.team !== victim.team && blindness(victim, this.now) >= FLASH_ASSIST;
    if (flashAssist) assist = by;
    if (assist) assist.stats.assists++;
    if (attacker && attacker !== victim) {
      if (attacker.team !== victim.team) {
        const credit = attacker.pilot ?? attacker;
        credit.stats.kills++;
        attacker.roundKills++;
        if (attacker.alive && has(attacker, 'leech')) attacker.hp = Math.min(attacker.maxHp, attacker.hp + LEECH_HP);
        if (has(attacker, 'rush')) attacker.rushUntil = this.now + RUSH_TIME;
        if (info.group === 'head') credit.stats.headshots++;
        const w = info.weapon;
        this.pay(attacker, w === 'knife' ? 1500 : w !== 'bomb' && w !== 'fall' && isGun(w) ? GUNS[w].killReward : 300);
      } else {
        (attacker.pilot ?? attacker).stats.kills--;
        this.pay(attacker, -MATE_KILL_FINE);
      }
    }
    const a = victim.arms;
    if (this.mode.respawn > 0) {
      // Bez zbierania z ziemi: każdy wraca z własną bronią, a mapa nie zarasta złomem.
    } else {
      const gun = a.primary ?? a.secondary;
      if (gun) this.dropGun(victim, gun);
      if (!this.mode.waves) {
        for (const n of NADE_ORDER) for (let i = a.nades[n]; i > 0; i--) this.drop(victim, n);
        if (victim.kit) this.drop(victim, 'kit');
      }
    }
    for (const n of NADE_ORDER) a.nades[n] = 0;
    a.primary = null;
    a.secondary = null;
    a.taser = null;
    a.zoom = 0;
    this.dropBomb(victim);
    victim.kit = false;
    this.bus.emit('kill', {
      victim, attacker, assist, flashAssist, weapon: info.weapon,
      headshot: info.group === 'head',
      wallbang: info.wallbang ?? false,
      throughSmoke: info.throughSmoke ?? false,
      blind: attacker !== null && blindness(attacker, this.now) >= BLIND_KILL,
      dir: info.dir,
    });
    this.director.onKill(victim, attacker);
    if (this.mode.respawn > 0) this.scoreKill(victim, attacker, info.weapon);
    if (this.mode.waves && victim.team === 'T') {
      this.foesLeft--;
      victim.respawnAt = this.now + this.rng.range(1, 2.5);
    }
  }

  private checkElimination(): void {
    for (const id of this.useHeld) {
      const c = this.combatants[id];
      if (!this.usingNow(c) || !c.alive) this.useHeld.delete(id);
    }
    if (this.phase !== 'live' || this.mode.respawn > 0) return;
    const t = this.aliveCount('T');
    const ct = this.aliveCount('CT');
    const planted = this.bomb.state === 'planted';
    if (ct === 0) this.endRound('T', 'elimination');
    else if (this.mode.waves ? this.foesLeft <= 0 : t === 0 && !planted) this.endRound('CT', 'elimination');
  }
}
