/** Profil gracza: doświadczenie, statystyki, osiągnięcia i ostatnie mecze. Zapis w localStorage, liczenie z szyny zdarzeń. */
import type { Difficulty } from '../ai/Difficulty';
import type { MapId } from '../map/MapData';
import type { Rng } from '../engine/math';
import type { Loadout } from '../weapons/Skins';
import { GUNS, isGun, type WeaponId } from '../weapons/WeaponDefs';
import { blindness, type Combatant } from './Combatant';
import { SPANS, advance, freshProgress, syncProgress, type Done, type Progress, type Step } from './Challenges';
import { cleanLoot, openCrate, owns, reward, startLoot, unlock, type CrateKind, type Drop, type Loot, type Reward } from './Crates';
import type { Match } from './Match';
import { cleanRating, difficultyOf, freshRating, newBands, rate, ratedMode, skillOf, startPoints, type Rating } from './Rating';
import { Feud, cleanMemory, freshMemory, type Clash, type Memory, type Outcome } from './Rival';
import { MEDALS, Streaks, type MedalCount, type MedalId } from './Medals';
import type { ModeId } from './Modes';
import { BOSS_EVERY } from './Waves';

export type FeatId =
  | 'first' | 'ace' | 'clutch' | 'knife' | 'zeus' | 'noscope' | 'smoke' | 'wall' | 'blind' | 'double' | 'defuse' | 'race' | 'clean' | 'global' | 'waves' | 'rival' | 'heads' | 'veteran';

export const FEATS: Record<FeatId, { name: string; desc: string }> = {
  first: { name: 'Pierwsza krew', desc: 'Zdobądź pierwsze zabójstwo' },
  ace: { name: 'As', desc: 'Zabij pięciu rywali w jednej rundzie' },
  clutch: { name: 'Zimna krew', desc: 'Wygraj rundę sam przeciw co najmniej trzem' },
  knife: { name: 'Cichociemny', desc: 'Zabij nożem' },
  zeus: { name: 'Porażający', desc: 'Zabij paralizatorem' },
  noscope: { name: 'Bez lunety', desc: 'Zabij ze snajperki bez przybliżenia' },
  smoke: { name: 'Przez mgłę', desc: 'Zabij przez dym' },
  wall: { name: 'Rentgen', desc: 'Zabij przez ścianę' },
  blind: { name: 'Na oślep', desc: 'Zabij, gdy oślepia cię flash' },
  double: { name: 'Dwa w jednym', desc: 'Zabij dwóch rywali jednym granatem' },
  defuse: { name: 'Ostatnia sekunda', desc: 'Rozbrój bombę na mniej niż 2 s przed wybuchem' },
  race: { name: 'Mistrz wyścigu', desc: 'Wygraj wyścig zbrojeń własnym nożem' },
  clean: { name: 'Do zera', desc: 'Wygraj mecz na rundy bez straty rundy' },
  global: { name: 'Bez litości', desc: 'Wygraj mecz z botami na poziomie Global' },
  waves: { name: 'Twierdza', desc: 'Odeprzyj 10 fal w Przetrwaniu' },
  rival: { name: 'Koniec sporu', desc: 'Wygraj serię pojedynków ze swoim rywalem' },
  heads: { name: 'Łowca głów', desc: 'Zdobądź 100 headshotów' },
  veteran: { name: 'Stary wyjadacz', desc: 'Zdobądź 500 zabójstw' },
};
export const FEAT_IDS = Object.keys(FEATS) as FeatId[];

export interface MatchRecord {
  at: number;
  mode: ModeId;
  map: MapId;
  /** null = remis albo mecz przerwany. */
  won: boolean | null;
  mine: number;
  theirs: number;
  kills: number;
  deaths: number;
  assists: number;
  /** Zmiana rangi, jeśli mecz się do niej liczył. */
  rating?: number;
}

export interface ProfileData {
  xp: number;
  matches: number;
  wins: number;
  rounds: number;
  kills: number;
  deaths: number;
  assists: number;
  headshots: number;
  damage: number;
  mvps: number;
  plants: number;
  defuses: number;
  bestKills: number;
  /** Rekord odpartych fal w Przetrwaniu. */
  bestWave: number;
  /** Zabójstwa z podziałem na broń. */
  guns: Partial<Record<WeaponId, number>>;
  feats: Partial<Record<FeatId, number>>;
  /** Medale za serie; w serii liczy się tylko najlepszy. */
  medals: MedalCount;
  recent: MatchRecord[];
  /** Punkty rangi. */
  rating: Rating;
  /** Postęp wyzwań z bieżącego dnia i tygodnia. */
  challenges: Progress;
  /** Skrzynki, części i odblokowany wygląd. */
  loot: Loot;
  /** Co boty pamiętają o graczu i kto jest jego rywalem. */
  memory: Memory;
}

const KEY = 'strefa13.profile';
const RECENT = 12;
const empty = (): ProfileData => ({
  xp: 0, matches: 0, wins: 0, rounds: 0, kills: 0, deaths: 0, assists: 0, headshots: 0, damage: 0, mvps: 0, plants: 0, defuses: 0, bestKills: 0, bestWave: 0, guns: {}, feats: {}, medals: {}, recent: [], rating: freshRating(), memory: freshMemory(), challenges: freshProgress(), loot: startLoot([], 1, 0),
});

const TITLES = ['Rekrut', 'Szeregowy', 'Kapral', 'Plutonowy', 'Sierżant', 'Chorąży', 'Porucznik', 'Kapitan', 'Major', 'Pułkownik', 'Generał'];
/** Doświadczenie na kolejny poziom rośnie łagodnie: pierwszy po jednym meczu, dalsze wolniej. */
const need = (level: number): number => 400 + level * 120;

export interface Rank {
  level: number;
  title: string;
  /** Postęp do następnego poziomu. */
  have: number;
  need: number;
}
export function rankFor(xp: number): Rank {
  let level = 1;
  let left = Math.max(0, xp);
  while (left >= need(level)) left -= need(level++);
  return { level, title: TITLES[Math.min(TITLES.length - 1, Math.floor((level - 1) / 3))], have: Math.floor(left), need: need(level) };
}

/** Trudniejsze boty dają więcej doświadczenia. */
const FACTOR: Record<Difficulty, number> = { easy: 0.6, normal: 1, hard: 1.4, expert: 1.8 };
const XP = { kill: 10, head: 5, assist: 4, bomb: 20, round: 12, mvp: 15, win: 120, match: 40, feat: 100 };

/** Tyle sekund od startu można wyjść z meczu rankingowego bez straty punktów. */
const LEAVE_FREE = 60;

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;

export class Profile {
  readonly data: ProfileData = empty();
  /** Zdobyte w bieżącym meczu. */
  gained = 0;
  /** Zmiana rangi po ostatnim meczu; null = mecz się nie liczył. */
  change: number | null = null;
  /** Skrzynki z ostatniego skończonego meczu. */
  earned: Reward[] = [];
  /** Pojedynek z rywalem w ostatnim skończonym meczu. */
  outcome: Outcome | null = null;
  /** Medale z bieżącego meczu. */
  medals: MedalCount = {};
  onFeat: (id: FeatId) => void = () => {};
  onMedal: (id: MedalId) => void = () => {};
  onChallenge: (done: Done) => void = () => {};
  /** Rywal odzywa się do gracza. */
  onRival: (who: Combatant, text: string) => void = () => {};
  /** Ubyło skrzynek do otwarcia. */
  onCrates: () => void = () => {};
  private match: Match | null = null;
  private factor = 1;
  private roundKills = 0;
  private streaks: Streaks | null = null;
  private feud: Feud | null = null;
  /** Ilu rywali żyło, gdy gracz został sam. */
  private alone = 0;
  private lastNade = { weapon: '', at: -10 };
  private base: Combatant['stats'] | null = null;
  /** Skrzynki za wyzwania skończone w tym meczu; należą się od razu, a ekran końca tylko je pokazuje. */
  private bonus: Reward[] = [];

  /** `worn` to wyposażenie i zestawy gracza: przy pierwszym uruchomieniu ze skrzynkami trafiają do kolekcji. */
  constructor(private readonly storage: Storage | null, worn: readonly (Loadout | null)[] = [], private readonly clock: () => number = Date.now) {
    let loot: Loot | null = null;
    try {
      const raw = JSON.parse(storage?.getItem(KEY) ?? '{}') as Record<string, unknown>;
      for (const k of Object.keys(this.data) as (keyof ProfileData)[]) {
        const v = raw[k];
        const d = this.data[k];
        if (typeof d === 'number' ? typeof v === 'number' && Number.isFinite(v) && v >= 0 : v !== null && typeof v === 'object' && Array.isArray(v) === Array.isArray(d))
          (this.data as unknown as Record<string, unknown>)[k] = v;
      }
      this.data.recent = this.data.recent.filter((r) => r && typeof r.at === 'number' && typeof r.mode === 'string').slice(0, RECENT);
      loot = cleanLoot(raw.loot);
      this.data.rating = cleanRating(raw.rating);
      this.data.memory = cleanMemory(raw.memory);
    } catch {
      // Uszkodzony zapis: zaczynamy od nowa.
    }
    syncProgress(this.data.challenges, clock());
    const { level } = this.rank, { featCount } = this;
    this.data.loot = loot ?? startLoot(worn, level, featCount);
    // Po częściowo uszkodzonym zapisie dorobek mógł zmaleć, a skrzynki za odrabiany nadal się należą.
    this.data.loot.level = Math.min(this.data.loot.level, level);
    this.data.loot.feats = Math.min(this.data.loot.feats, featCount);
    // Od razu, bo przy następnym uruchomieniu gracz może nosić już coś innego.
    if (!loot) this.save();
  }

  get rank(): Rank {
    return rankFor(this.data.xp);
  }

  private get featCount(): number {
    return FEAT_IDS.filter((id) => this.data.feats[id]).length;
  }

  /** Ustawienia botów na poziomie gracza. Pierwszy mecz zaczyna od poziomu, na którym grał dotąd. */
  fairBots(usual: Difficulty): { skill: number; difficulty: Difficulty } {
    const { rating } = this.data;
    if (rating.games === 0) rating.points = startPoints(usual);
    const skill = skillOf(rating.points);
    return { skill, difficulty: difficultyOf(skill) };
  }

  // --- skrzynki -------------------------------------------------------------------

  /** Ile skrzynek czeka na otwarcie. */
  get crates(): number {
    return this.data.loot.plain + this.data.loot.better;
  }
  readonly has = (id: string): boolean => owns(this.data.loot, id);

  /** Wynik jest zapisany, zanim gracz zobaczy animację, więc odświeżenie strony niczego nie zmienia. */
  openCrate(kind: CrateKind, rng: Rng): Drop | null {
    const drop = openCrate(this.data.loot, kind, rng);
    if (drop) {
      this.save();
      this.onCrates();
    }
    return drop;
  }
  unlock(id: string): boolean {
    const ok = unlock(this.data.loot, id);
    if (ok) this.save();
    return ok;
  }

  private save(): void {
    try {
      this.storage?.setItem(KEY, JSON.stringify(this.data));
    } catch {
      // Tryb prywatny: profil działa do zamknięcia karty.
    }
  }

  private give(xp: number): void {
    const n = Math.round(xp * this.factor);
    this.data.xp += n;
    this.gained += n;
  }

  private feat(id: FeatId): void {
    if (this.data.feats[id]) return;
    this.data.feats[id] = Date.now();
    this.data.xp += XP.feat;
    this.gained += XP.feat;
    this.onFeat(id);
    this.save();
  }

  private medal(id: MedalId, from: MedalId | null): void {
    for (const c of [this.medals, this.data.medals]) {
      c[id] = (c[id] ?? 0) + 1;
      if (from) c[from] = Math.max(0, (c[from] ?? 1) - 1);
    }
    this.give(MEDALS[id].xp - (from ? MEDALS[from].xp : 0));
  }

  /** Postęp po ewentualnej zmianie dnia: menu może stać otwarte przez północ. */
  get challenges(): Progress {
    syncProgress(this.data.challenges, this.clock());
    return this.data.challenges;
  }

  private step(step: Step): void {
    const done = advance(this.data.challenges, step, this.clock());
    for (const d of done) {
      const { xp, better } = SPANS[d.span];
      // Trudność botów niczego tu nie mnoży, bo cel jest ten sam dla wszystkich.
      this.data.xp += xp;
      this.gained += xp;
      if (d.all) {
        this.data.loot[better ? 'better' : 'plain']++;
        this.bonus.push({ why: 'challenge', better });
        this.onCrates();
      }
      this.onChallenge(d);
    }
    if (done.length) this.save();
  }

  /** Podpina się pod mecz gracza; strzelnica i oglądanie botów się nie liczą. */
  bind(match: Match): void {
    this.close();
    this.gained = 0;
    this.earned = [];
    this.bonus = [];
    this.change = null;
    this.medals = {};
    this.outcome = null;
    this.feud = null;
    if (match.mode.id === 'training') return;
    this.match = match;
    const { skill } = match.config;
    this.factor = skill === undefined ? FACTOR[match.config.difficulty] : FACTOR.easy + (skill / 3) * (FACTOR.expert - FACTOR.easy);
    this.roundKills = this.alone = 0;
    this.streaks = new Streaks(match.rules);
    this.base = null;
    if (match.director.study) {
      this.feud = new Feud(match);
      this.feud.onLine = (who, text) => this.onRival(who, text);
    }
    // W grze sieciowej gracz pojawia się dopiero z pierwszą migawką, a w trakcie meczu może mieć już dorobek.
    const player = (): Combatant | null => {
      // Rozgrzewka się nie liczy, a dorobek zeruje się dopiero po niej.
      if (match.phase === 'warmup') return null;
      if (match.me && !this.base) this.base = { ...match.me.stats };
      return match.human;
    };
    player();
    const { bus } = match;
    bus.on('kill', (e) => {
      const me = player();
      if (!me) return;
      if (e.victim === me) {
        this.data.deaths++;
        this.streaks?.died();
      }
      if (e.assist === me) {
        this.data.assists++;
        this.give(XP.assist);
        this.step({ on: 'assist' });
      }
      if (e.attacker === me && e.victim !== me && e.victim.team !== me.team) this.onKill(match, me, e);
      this.watchClutch(match, me);
    });
    bus.on('hurt', (e) => {
      const me = player();
      if (me && e.attacker === me && e.victim.team !== me.team && e.damage > 0) this.step({ on: 'damage', n: Math.round(e.damage) });
    });
    bus.on('roundStart', () => {
      this.roundKills = this.alone = 0;
      this.streaks?.newRound();
      player();
    });
    bus.on('roundEnd', ({ winner, mvp }) => {
      const me = match.human;
      if (!me) return;
      this.data.rounds++;
      if (winner === me.team) {
        this.give(XP.round);
        this.step({ on: match.mode.waves ? 'wave' : 'round' });
        if (this.alone >= 3 && me.alive) this.feat('clutch');
      }
      if (mvp && (mvp === me || mvp === match.me)) {
        this.data.mvps++;
        this.give(XP.mvp);
        this.step({ on: 'mvp' });
      }
      this.save();
    });
    bus.on('bombPlanted', ({ who }) => {
      if (who !== match.human) return;
      this.data.plants++;
      this.give(XP.bomb);
      this.step({ on: 'bomb' });
    });
    bus.on('bombDefused', ({ who }) => {
      if (who !== match.human) return;
      this.data.defuses++;
      this.give(XP.bomb);
      this.step({ on: 'bomb' });
      if (match.bomb.explodeAt - match.now < 2) this.feat('defuse');
    });
    bus.on('matchEnd', ({ winner }) => this.finish(match, winner === null ? null : winner === match.human?.team, winner !== null, true));
  }

  private onKill(match: Match, me: Combatant, e: { weapon: WeaponId | 'bomb' | 'fall'; headshot: boolean; wallbang: boolean; throughSmoke: boolean }): void {
    const { data } = this;
    const w = e.weapon;
    data.kills++;
    this.roundKills++;
    this.give(XP.kill + (e.headshot ? XP.head : 0));
    const won = this.streaks?.kill(match.now, match.team(me.team === 'T' ? 'CT' : 'T').length) ?? [];
    for (const { id, from } of won) {
      this.medal(id, from);
      this.step({ on: 'medal', id });
    }
    this.step({ on: 'kill', weapon: w, head: e.headshot, wall: e.wallbang });
    if (won.length) this.onMedal(won[won.length - 1].id);
    if (w !== 'bomb' && w !== 'fall') data.guns[w] = (data.guns[w] ?? 0) + 1;
    if (e.headshot) data.headshots++;
    this.feat('first');
    if (this.roundKills >= 5 && match.mode.respawn === 0 && !match.mode.waves) this.feat('ace');
    if (w === 'knife') this.feat('knife');
    if (w === 'zeus') this.feat('zeus');
    if (isGun(w) && GUNS[w].kind === 'sniper' && me.arms.zoom === 0 && me.arms.zoomResume === 0) this.feat('noscope');
    if (e.throughSmoke) this.feat('smoke');
    if (e.wallbang) this.feat('wall');
    if (blindness(me, match.now) > 0.35) this.feat('blind');
    if (w === 'he') {
      if (this.lastNade.weapon === w && match.now - this.lastNade.at < 0.05) this.feat('double');
      this.lastNade = { weapon: w, at: match.now };
    }
    if (data.headshots >= 100) this.feat('heads');
    if (data.kills >= 500) this.feat('veteran');
  }

  /** Zapamiętuje, przeciw ilu gracz został sam. */
  private watchClutch(match: Match, me: Combatant): void {
    if (this.alone || match.mode.respawn > 0 || match.mode.waves || !me.alive || match.aliveCount(me.team) !== 1) return;
    this.alone = match.aliveCount(me.team === 'T' ? 'CT' : 'T');
  }

  /** `ended` = mecz dograny do końca, także zremisowany; tylko taki wydaje skrzynki. */
  private finish(match: Match, won: boolean | null, whole: boolean, ended = false): void {
    if (this.match !== match) return;
    this.match = null;
    const me = match.me;
    if (!me || !this.base) return;
    const s = me.stats;
    const { data } = this;
    const mine = match.score[me.team];
    const theirs = match.score[me.team === 'T' ? 'CT' : 'T'];
    // Mecz porzucony przed pierwszym rozstrzygnięciem nie trafia do historii.
    if (!whole && mine + theirs === 0 && s.kills + s.deaths === 0) return;
    const kills = s.kills - this.base.kills;
    if (match.mode.waves) {
      // Fale zawsze kończą się porażką, więc za wygraną uchodzi pokonanie pierwszego szefa.
      if (whole) won = mine >= BOSS_EVERY;
      data.bestWave = Math.max(data.bestWave, mine);
      if (mine >= 10) this.feat('waves');
    }
    data.matches++;
    data.damage += Math.max(0, Math.round(s.damage - this.base.damage));
    data.bestKills = Math.max(data.bestKills, kills);
    if (whole) this.give(XP.match);
    if (won) {
      data.wins++;
      this.give(XP.win);
      if (match.mode.respawn === 0 && !match.mode.waves && theirs === 0) this.feat('clean');
      if (match.config.difficulty === 'expert') this.feat('global');
      if (match.mode.id === 'armsrace' && me.level > 0 && match.combatants.every((c) => c === me || c.level < me.level)) this.feat('race');
    }
    if (match.config.skill !== undefined && ratedMode(match.mode)) this.rerank(match, me, won, ended, mine, theirs);
    data.recent.unshift({
      at: Date.now(), mode: match.mode.id, map: match.map.id, won, mine, theirs, kills, deaths: s.deaths - this.base.deaths, assists: s.assists - this.base.assists,
      ...(this.change !== null && { rating: this.change }),
    });
    data.recent.length = Math.min(data.recent.length, RECENT);
    if (ended) this.step({ on: 'match', mode: match.mode.id, won: won === true, difficulty: match.config.difficulty });
    if (ended) this.settle();
    // Poziomy i osiągnięcia z meczu przerwanego czekają na następny dograny.
    if (ended) this.earned = reward(data.loot, this.rank.level, this.featCount, match.mode.waves ? Math.floor(mine / BOSS_EVERY) : Number(won === true)).concat(this.bonus);
    this.save();
  }

  /** Bilans z rywalem w trwającym meczu. */
  get clash(): Clash {
    return this.feud?.clash ?? { me: 0, him: 0 };
  }

  /** Wynik pojedynku z rywalem; za wygraną serię należy się lepsza skrzynka. */
  private settle(): void {
    this.outcome = this.feud?.finish(this.data.memory, this.clock()) ?? null;
    if (!this.outcome?.over || this.outcome.point !== 'me') return;
    this.data.loot.better++;
    this.bonus.push({ why: 'rival', better: true });
    this.feat('rival');
  }

  /** Boty zapominają wszystko, czego nauczyły się o graczu. Rywal zostaje. */
  forget(): void {
    this.data.memory.habits = {};
    this.save();
  }

  /** Czy wyjście z tego meczu odbierze teraz punkty rangi. */
  leaveCosts(match: Match): boolean {
    return match.config.skill !== undefined && ratedMode(match.mode) && match.score.T + match.score.CT > 0 && match.now >= LEAVE_FREE && match.phase !== 'matchEnd';
  }

  /** Wyjście z rozpoczętego meczu liczy się jak przegrana, ale nie w pierwszej minucie. */
  private rerank(match: Match, me: Combatant, won: boolean | null, ended: boolean, mine: number, theirs: number): void {
    if (!ended && !this.leaveCosts(match)) return;
    const rest = match.combatants.filter((c) => c !== me);
    const { rating, loot } = this.data;
    this.change = rate(rating, {
      won: ended ? won : false, mine, theirs, damage: me.stats.damage, others: rest.reduce((sum, c) => sum + c.stats.damage, 0) / Math.max(1, rest.length),
    });
    for (let i = newBands(rating); i > 0; i--) {
      loot.better++;
      this.bonus.push({ why: 'rank', better: true });
    }
  }

  /** Gracz wyszedł przed końcem: liczymy to, co już zagrał. */
  close(): void {
    if (this.match) this.finish(this.match, null, false);
  }
}
