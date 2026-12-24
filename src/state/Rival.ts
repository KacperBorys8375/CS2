/** Rywal: bot, który najbardziej dał się graczowi we znaki. Wraca w następnych meczach, trenuje i rozlicza każdy pojedynek. */
import type { Combatant } from './Combatant';
import { cleanHabits, type Habits } from './Habits';
import type { Match } from './Match';
import { GUNS, isGun } from '../weapons/WeaponDefs';

export type TraitId = 'hunter' | 'sniper' | 'fox' | 'ram';

interface Trait {
  name: string;
  desc: string;
  /** Zadziorność bota, 0–1. */
  nerve: number;
  greet: readonly string[];
  /** Zabił gracza. */
  won: readonly string[];
  /** Zginął od gracza. */
  lost: readonly string[];
}

export const TRAITS: Record<TraitId, Trait> = {
  hunter: {
    name: 'Łowca', desc: 'Gdy drużyna cię zauważy, rzuca wszystko i idzie po odwet', nerve: 0.85,
    greet: ['Długo czekałem na ten mecz.', 'Dziś szukam tylko ciebie.', 'Mamy coś do wyjaśnienia.'],
    won: ['Mówiłem, że cię znajdę.', 'Znowu ja.', 'Nie ma gdzie uciec.'],
    lost: ['Zaraz po ciebie wracam.', 'To nie koniec.', 'Zapamiętam to.'],
  },
  sniper: {
    name: 'Snajper', desc: 'Kupuje AWP, gdy tylko go stać, i pilnuje długich linii', nerve: 0.25,
    greet: ['Mam dla ciebie jeden nabój.', 'Nie wychylaj się dzisiaj.', 'Luneta wyczyszczona, możemy zaczynać.'],
    won: ['Jeden strzał wystarczył.', 'Widziałem cię z daleka.', 'Nie wychylaj się tak.'],
    lost: ['Miałem cię na muszce.', 'Ładny strzał. Ostatni.', 'Trzeba było zmienić pozycję.'],
  },
  fox: {
    name: 'Lis', desc: 'Zna Twoje ulubione miejsca i wrzuca tam granaty', nerve: 0.45,
    greet: ['Mam notatki z ostatniego meczu.', 'Ciekawe, czy znowu staniesz tam, gdzie zawsze.', 'Spokojnie, mam na dziś plan.'],
    won: ['Dokładnie tam, gdzie myślałem.', 'Ten kąt już znam.', 'Czytam cię jak mapę.'],
    lost: ['Ciekawe. Zanotowane.', 'Drugi raz się nie nabiorę.', 'Tego kąta nie znałem. Już znam.'],
  },
  ram: {
    name: 'Taran', desc: 'Wchodzi pierwszy i nie czeka na kolegów', nerve: 1,
    greet: ['Bez gadania. Zaczynamy.', 'Nie zdążysz się rozejrzeć.', 'Kto pierwszy, ten lepszy.'],
    won: ['Za wolno!', 'Z drogi!', 'Nawet nie zwolniłem.'],
    lost: ['Szczęście!', 'Jeszcze raz!', 'Dobra, teraz na poważnie.'],
  },
};
export const TRAIT_IDS = Object.keys(TRAITS) as TraitId[];

const EVEN = ['Jesteśmy kwita.', 'Odwet smakuje najlepiej.', 'Oddałem, co byłem winien.'];
const STREAK = ['I to już {n}. raz z rzędu.', '{n} razy z rzędu. Może czas na przerwę?', '{n}:0 od ostatniego razu.'];
const KNOWS = ['Znowu {p}? Dziś tam zajrzę.', '{p}: pamiętam, jak tam grasz.', '{p}? Szukaj nowego miejsca.'];

/** Tyle wygranych pojedynków kończy serię. */
export const SERIES = 3;
/** Rywal trenuje po porażce i lekko odpuszcza po wygranej; liczone w poziomach trudności. */
const TRAIN = 0.12;
const EASE = 0.06;
const MAX_FORM = 0.6;
/** Tyle wspólnych zabójstw i śmierci musi mieć pojedynek, żeby się liczył. */
const MIN_CLASHES = 2;
const KEEP_BEATEN = 8;

export interface Rival {
  name: string;
  trait: TraitId;
  /** Wygrane pojedynki w bieżącej serii: gracza i rywala. */
  me: number;
  him: number;
  /** Zabójstwa od pierwszego spotkania. */
  kills: number;
  deaths: number;
  /** O ile poziomu trudności jest lepszy od kolegów. */
  form: number;
}

/** Wszystko, co boty pamiętają o graczu między meczami. */
export interface Memory {
  habits: Habits;
  rival: Rival | null;
  /** Pokonani rywale, od ostatniego. */
  beaten: { name: string; trait: TraitId; at: number }[];
}
export const freshMemory = (): Memory => ({ habits: {}, rival: null, beaten: [] });

const isTrait = (v: unknown): v is TraitId => TRAIT_IDS.includes(v as TraitId);
export function cleanMemory(raw: unknown): Memory {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Memory>;
  const n = (v: unknown, max = 1e6): number => (Number.isFinite(v) ? Math.min(max, Math.max(0, v as number)) : 0);
  const v = r.rival;
  return {
    habits: cleanHabits(r.habits),
    rival: v && typeof v === 'object' && typeof v.name === 'string' && isTrait(v.trait)
      ? { name: v.name.slice(0, 16), trait: v.trait, me: n(v.me, SERIES - 1), him: n(v.him, SERIES - 1), kills: n(v.kills), deaths: n(v.deaths), form: n(v.form, MAX_FORM) } : null,
    beaten: Array.isArray(r.beaten) ? r.beaten.filter((b) => b && typeof b.name === 'string' && isTrait(b.trait) && Number.isFinite(b.at)).slice(0, KEEP_BEATEN) : [],
  };
}

export interface Clash {
  /** Zabójstwa gracza i rywala w tym meczu. */
  me: number;
  him: number;
}
export interface Outcome extends Clash {
  rival: Rival;
  /** Kto wygrał pojedynek w tym meczu; null = remis albo za mało starć. */
  point: 'me' | 'him' | null;
  /** Seria dobiegła końca. */
  over: boolean;
  /** Rywal pojawił się dopiero po tym meczu. */
  fresh: boolean;
}

/** Rozlicza skończony mecz z rywalem i zapisuje wynik w pamięci. */
export function settle(memory: Memory, { me, him }: Clash, at: number): Outcome | null {
  const r = memory.rival;
  if (!r) return null;
  r.kills += me;
  r.deaths += him;
  const point = me + him < MIN_CLASHES || me === him ? null : me > him ? 'me' : 'him';
  if (point) {
    r[point]++;
    r.form = Math.min(MAX_FORM, Math.max(0, Math.round((r.form + (point === 'me' ? TRAIN : -EASE)) * 100) / 100));
  }
  const over = r.me >= SERIES || r.him >= SERIES;
  const rival = { ...r };
  if (r.me >= SERIES) {
    memory.beaten.unshift({ name: r.name, trait: r.trait, at });
    memory.beaten.length = Math.min(memory.beaten.length, KEEP_BEATEN);
    memory.rival = null;
  } else if (over) r.me = r.him = 0;
  return { me, him, rival, point, over, fresh: false };
}

interface Foe extends Clash {
  /** Ile razy zabił gracza ze snajperki. */
  scoped: number;
}

/** Liczy starcia w jednym meczu i podpowiada rywalowi, co powiedzieć. */
export class Feud {
  private readonly foes = new Map<Combatant, Foe>();
  private streak = 0;
  private owes = false;
  private lines = 0;
  private knewAt = -10;
  /** Rywal mówi do gracza. */
  onLine: (who: Combatant, text: string) => void = () => {};

  constructor(private readonly match: Match) {
    const { bus } = match;
    bus.on('kill', ({ victim, attacker, weapon }) => {
      const me = match.human;
      if (!me || !attacker || attacker.team === victim.team || match.phase === 'warmup') return;
      if (attacker === me && !victim.human) {
        this.of(victim).me++;
        if (victim === match.rival) this.fell(victim);
      } else if (victim === me && !attacker.human) {
        const foe = this.of(attacker);
        foe.him++;
        if (weapon !== 'bomb' && weapon !== 'fall' && isGun(weapon) && GUNS[weapon].kind === 'sniper') foe.scoped++;
        if (attacker === match.rival) this.beat(attacker);
      }
    });
    bus.on('roundLive', ({ round }) => {
      const r = match.rival;
      if (!r?.alive) return;
      if (round === 1) return this.say(r, TRAITS[match.config.memory!.rival!.trait].greet);
      const place = match.director.study?.hint;
      if (!place || round - this.knewAt < 4) return;
      this.knewAt = round;
      this.say(r, KNOWS, { p: place });
    });
  }

  /** Bilans z rywalem w tym meczu. */
  get clash(): Clash {
    const f = this.match.rival && this.foes.get(this.match.rival);
    return { me: f?.me ?? 0, him: f?.him ?? 0 };
  }

  private of(c: Combatant): Foe {
    let f = this.foes.get(c);
    if (!f) this.foes.set(c, (f = { me: 0, him: 0, scoped: 0 }));
    return f;
  }

  private fell(r: Combatant): void {
    this.streak = 0;
    this.owes = true;
    // Co druga śmierć zostaje bez komentarza, bo gadatliwy rywal szybko się nudzi.
    if (this.of(r).me % 2 === 1) this.say(r, TRAITS[this.trait].lost);
  }

  private beat(r: Combatant): void {
    this.streak++;
    if (this.owes) this.say(r, EVEN);
    else if (this.streak >= 3) this.say(r, STREAK, { n: String(this.streak) });
    else if (this.of(r).him % 2 === 1) this.say(r, TRAITS[this.trait].won);
    this.owes = false;
  }

  private get trait(): TraitId {
    return this.match.config.memory!.rival!.trait;
  }

  private say(who: Combatant, list: readonly string[], put: Record<string, string> = {}): void {
    // Kolejne teksty po kolei, zaczynając od innego w każdym meczu.
    const text = list[(this.lines++ + Math.floor(this.match.config.memory!.rival!.kills)) % list.length];
    this.onLine(who, text.replace(/\{(\w)\}/g, (_, k: string) => put[k] ?? ''));
  }

  /** Mecz dobiegł końca: rozlicza rywala albo wybiera pierwszego. */
  finish(memory: Memory, at: number): Outcome | null {
    if (this.match.rival) return settle(memory, this.clash, at);
    if (memory.rival) return null;
    let best: [Combatant, Foe] | null = null;
    // Najbardziej boli ten, kto najczęściej zabijał.
    const pain = (f: Foe): number => f.him * 2 + f.me;
    for (const e of this.foes) if (e[1].him > 0 && e[1].me + e[1].him >= MIN_CLASHES && (!best || pain(e[1]) > pain(best[1]))) best = e;
    if (!best) return null;
    const [c, f] = best;
    const rest = TRAIT_IDS.filter((t) => t !== 'sniper');
    const last = memory.beaten[0]?.trait;
    const free = rest.filter((t) => t !== last);
    const rival: Rival = {
      name: c.name, trait: f.scoped * 2 > f.him ? 'sniper' : free[(f.me + f.him + c.name.length) % free.length], me: 0, him: 0, kills: f.me, deaths: f.him, form: TRAIN,
    };
    memory.rival = rival;
    return { me: f.me, him: f.him, rival: { ...rival }, point: null, over: false, fresh: true };
  }
}
