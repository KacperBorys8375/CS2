/** Kształt wiadomości: zdarzenia meczu, stan rundy, przedmioty na ziemi, granaty i komendy gracza. */
import { Vector3 } from 'three';
import type { Combatant, UserCmd } from '../state/Combatant';
import type { ItemId } from '../state/Economy';
import { SHOP } from '../state/Economy';
import type { GameEvents, HitGroup, RoundEndReason } from '../state/Events';
import type { Bomb, DropItem, Match, Phase } from '../state/Match';
import type { SiteId, Team } from '../map/MapData';
import { isGun, type NadeId, type WeaponId } from '../weapons/WeaponDefs';
import { RADIO_LINES } from '../state/Radio';
import type { Reader, Writer } from './bytes';
import { MATS, WEAPONS, weaponIndex } from './fields';

/** Podbij, gdy zmienia się zapis pola. Nowe zdarzenia, bronie i przedmioty zmieniają `PROTOCOL` same. */
const FORMAT = 11;
export const TICK_RATE = 64;
export const TICK = 1 / TICK_RATE;
/** Co ile ticków serwer wysyła stan. Przy każdym ticku przeciwników widać z opóźnieniem ok. 35 ms ponad łącze, a przy co drugim było to 66 ms. */
export const SNAP_EVERY = 1;
export const NAME_MAX = 14;

// --- zdarzenia ----------------------------------------------------------------

type Codec<T = unknown> = [write: (w: Writer, v: T) => void, read: (r: Reader, m: Match) => T];
const codec = <T>(write: (w: Writer, v: T) => void, read: (r: Reader, m: Match) => T): Codec<T> => [write, read];
const oneOf = <T extends string>(list: readonly T[]): Codec<T> => codec((w, v) => w.u8(Math.max(0, list.indexOf(v))), (r) => list[r.u8()] ?? list[0]);

const who = codec<Combatant | null>((w, v) => w.u8(v ? v.id + 1 : 0), (r, m) => m.combatants[r.u8() - 1] ?? null);
const vec = codec<Vector3>((w, v) => { w.f32(v.x); w.f32(v.y); w.f32(v.z); }, (r) => new Vector3(r.f32(), r.f32(), r.f32()));
const vecs = codec<Vector3[] | undefined>(
  (w, v) => { w.u8(v?.length ?? 0); v?.forEach((p) => vec[0](w, p)); },
  (r, m) => { const n = r.u8(); return n ? Array.from({ length: n }, () => vec[1](r, m)) : undefined; },
);
const bool = codec<boolean>((w, v) => w.u8(v ? 1 : 0), (r) => r.u8() !== 0);
const real = codec<number>((w, v) => w.f32(v), (r) => r.f32());
const int = codec<number>((w, v) => w.u32(v), (r) => r.u32());
const text = codec<string>((w, v) => w.str(v), (r) => r.str());
const weapon = codec<WeaponId | 'bomb' | 'fall'>((w, v) => w.u8(weaponIndex(v)), (r) => WEAPONS[r.u8()] ?? 'knife');
const KIT = 255;
const writeItem = (w: Writer, v: DropItem): void => w.u8(v === 'kit' ? KIT : weaponIndex(v));
const readItem = (r: Reader): DropItem => {
  const i = r.u8();
  return i === KIT ? 'kit' : (WEAPONS[i] ?? 'glock') as DropItem;
};
const item = codec<DropItem>(writeItem, readItem);
const mat = oneOf(MATS);
const team = oneOf<Team>(['T', 'CT']);
const teamOrNone = codec<Team | null>((w, v) => w.u8(v === null ? 0 : v === 'T' ? 1 : 2), (r) => ([null, 'T', 'CT'] as const)[r.u8()] ?? null);
const site = oneOf<SiteId>(['A', 'B']);
const group = oneOf<HitGroup>(['head', 'chest', 'stomach', 'legs']);
const REASONS: readonly RoundEndReason[] = ['elimination', 'bomb', 'defuse', 'time'];
const reason = oneOf(REASONS);
const line = oneOf(RADIO_LINES);
const knifeHit = oneOf(['none', 'wall', 'flesh'] as const);

type Shape = { [K in keyof GameEvents]: { [P in keyof Required<GameEvents[K]>]: Codec<never> } };
const c = <T>(x: Codec<T>): Codec<never> => x as unknown as Codec<never>;

/** Kompilator pilnuje, żeby każde nowe zdarzenie i pole miało tu swój zapis. */
const EVENTS: Shape = {
  shot: { who: c(who), weapon: c(weapon), from: c(vec), to: c(vec), pellets: c(vecs) },
  impact: { pos: c(vec), normal: c(vec), mat: c(mat), exit: c(bool) },
  blood: { pos: c(vec), dir: c(vec), head: c(bool) },
  hurt: { victim: c(who), attacker: c(who), damage: c(int), group: c(group), armorHit: c(bool), weapon: c(weapon) },
  kill: {
    victim: c(who), attacker: c(who), assist: c(who), flashAssist: c(bool), weapon: c(weapon), headshot: c(bool), wallbang: c(bool), throughSmoke: c(bool), blind: c(bool), dir: c(vec),
  },
  knife: { who: c(who), stab: c(bool), hit: c(knifeHit) },
  dryFire: { who: c(who) },
  reload: { who: c(who), weapon: c(weapon) },
  reloadPace: { who: c(who), quiet: c(bool) },
  draw: { who: c(who), weapon: c(weapon) },
  zoom: { who: c(who) },
  fireMode: { who: c(who), burst: c(bool) },
  cock: { who: c(who) },
  nadePin: { who: c(who) },
  nadeThrow: { who: c(who), nade: c(weapon) },
  nadeBounce: { pos: c(vec), nade: c(weapon) },
  decoyShot: { pos: c(vec), who: c(who), weapon: c(weapon) },
  decoyEnd: { pos: c(vec) },
  explosion: { pos: c(vec), big: c(bool) },
  flashbang: { pos: c(vec) },
  flashed: { who: c(who), amount: c(real) },
  smoke: { pos: c(vec), id: c(int) },
  fire: { pos: c(vec), id: c(int), who: c(who) },
  fireOut: { id: c(int), pos: c(vec), smothered: c(bool) },
  fireFizzle: { pos: c(vec) },
  footstep: { who: c(who), mat: c(mat), loud: c(real) },
  jump: { who: c(who) },
  land: { who: c(who), speed: c(real), mat: c(mat) },
  plantStart: { who: c(who) },
  bombPlanted: { who: c(who), site: c(site), pos: c(vec) },
  bombBeep: { pos: c(vec), urgency: c(real) },
  bombArmed: { pos: c(vec) },
  defuseStart: { who: c(who) },
  bombDefused: { who: c(who) },
  bombExploded: { pos: c(vec) },
  bombDropped: { pos: c(vec) },
  bombPicked: { who: c(who) },
  pickup: { who: c(who), item: c(item) },
  buy: { who: c(who), item: c(text) },
  respawn: { who: c(who) },
  takeOver: { who: c(who), bot: c(who) },
  level: { who: c(who), level: c(int), up: c(bool) },
  radio: { who: c(who), line: c(line), place: c(text) },
  point: { who: c(who), pos: c(vec), enemy: c(bool) },
  roundStart: { round: c(int) },
  roundLive: { round: c(int) },
  roundEnd: { winner: c(team), reason: c(reason), mvp: c(who) },
  halfTime: {},
  matchEnd: { winner: c(teamOrNone) },
};
export type EventName = keyof GameEvents;
export const EVENT_NAMES = Object.keys(EVENTS) as EventName[];
const FIELDS = EVENT_NAMES.map((t) => Object.entries(EVENTS[t]) as unknown as [string, Codec][]);

/** Skutki własnych komend gracz widzi od razu z przewidywania, więc serwer mu ich nie odsyła. */
export const PREDICTED: ReadonlySet<EventName> = new Set<EventName>([
  'shot', 'impact', 'blood', 'knife', 'dryFire', 'reload', 'reloadPace', 'draw', 'zoom', 'fireMode', 'cock', 'nadePin', 'nadeThrow', 'footstep', 'jump', 'land', 'plantStart', 'defuseStart', 'buy',
]);

export interface WireEvent {
  type: EventName;
  data: GameEvents[EventName];
}

export function writeEvent(w: Writer, type: EventName, e: object): void {
  const i = EVENT_NAMES.indexOf(type);
  w.u8(i);
  for (const [k, cd] of FIELDS[i]) cd[0](w, (e as Record<string, unknown>)[k]);
}

export function readEvent(r: Reader, m: Match): WireEvent {
  const i = r.u8();
  const type = EVENT_NAMES[i];
  if (!type) throw new RangeError('Nieznane zdarzenie');
  const data: Record<string, unknown> = {};
  for (const [k, cd] of FIELDS[i]) data[k] = cd[1](r, m);
  return { type, data: data as unknown as GameEvents[EventName] };
}

// --- stan rundy ------------------------------------------------------------------

const PHASES: readonly Phase[] = ['freeze', 'live', 'over', 'matchEnd', 'warmup'];
const BOMB_STATES: readonly Bomb['state'][] = ['carried', 'dropped', 'planted', 'defused', 'exploded'];

export function writeWorld(w: Writer, m: Match): void {
  w.u8(PHASES.indexOf(m.phase));
  w.f64(m.phaseEnd);
  w.f64(m.liveStart);
  w.u8(m.round);
  w.u16(m.score.T);
  w.u16(m.score.CT);
  w.u8(m.lossStreak.T);
  w.u8(m.lossStreak.CT);
  w.u8(m.overtime);
  teamOrNone[0](w, m.winner);
  w.u8(m.lastEnd ? 1 : 0);
  if (m.lastEnd) {
    team[0](w, m.lastEnd.winner);
    reason[0](w, m.lastEnd.reason);
    who[0](w, m.lastEnd.mvp);
  }
  const b = m.bomb;
  w.u8(BOMB_STATES.indexOf(b.state));
  who[0](w, b.carrier);
  who[0](w, b.planter);
  // Niesiona bomba idzie za właścicielem — nie ma po co wysyłać jej pozycji co klatkę.
  if (b.state !== 'carried') vec[0](w, b.pos);
  w.u8(b.site === null ? 0 : b.site === 'A' ? 1 : 2);
  w.f64(b.plantedAt);
  w.f64(b.explodeAt);
  w.f64(b.droppedAt);
  w.u8(m.foesLeft);
  w.u8(m.history.length);
  for (const h of m.history) w.u8((h.winner === 'CT' ? 1 : 0) | (h.swapped ? 2 : 0) | (REASONS.indexOf(h.reason) << 2));
}

export function readWorld(r: Reader, m: Match): void {
  m.phase = PHASES[r.u8()] ?? 'live';
  m.phaseEnd = r.f64();
  m.liveStart = r.f64();
  m.round = r.u8();
  m.score.T = r.u16();
  m.score.CT = r.u16();
  m.lossStreak.T = r.u8();
  m.lossStreak.CT = r.u8();
  m.overtime = r.u8();
  m.winner = teamOrNone[1](r, m);
  m.lastEnd = r.u8() ? { winner: team[1](r, m), reason: reason[1](r, m), mvp: who[1](r, m) } : null;
  const b = m.bomb;
  b.state = BOMB_STATES[r.u8()] ?? 'carried';
  b.carrier = who[1](r, m);
  b.planter = who[1](r, m);
  if (b.state !== 'carried') b.pos.copy(vec[1](r, m));
  b.site = ([null, 'A', 'B'] as const)[r.u8()] ?? null;
  b.plantedAt = r.f64();
  b.explodeAt = r.f64();
  b.droppedAt = r.f64();
  m.foesLeft = r.u8();
  m.history = Array.from({ length: r.u8() }, () => {
    const v = r.u8();
    return { winner: v & 1 ? 'CT' : 'T', swapped: (v & 2) !== 0, reason: REASONS[v >> 2] ?? 'elimination' };
  });
}

// --- przedmioty i granaty ------------------------------------------------------------

/** `ammo` −1 oznacza rzecz bez stanu broni: granat albo zestaw. */
export interface DropState { id: number; item: DropItem; skin: number; tune: number; ammo: number; reserve: number; x: number; y: number; z: number; yaw: number }
export interface ProjState { id: number; kind: NadeId; owner: number; x: number; y: number; z: number; resting: boolean; born: number }
export interface ZoneState { id: number; owner: number; x: number; y: number; z: number; start: number }
export interface Zones { smokes: ZoneState[]; fires: ZoneState[] }

export function writeDrops(w: Writer, m: Match): void {
  w.u8(Math.min(255, m.drops.length));
  for (const d of m.drops.slice(-255)) {
    w.u16(d.id & 65535);
    writeItem(w, d.item);
    if (d.gun) {
      w.u8(d.gun.skin);
      w.u16(d.gun.tune);
      w.u8(d.gun.ammo);
      w.u16(d.gun.reserve);
    }
    w.f32(d.pos.x);
    w.f32(d.pos.y);
    w.f32(d.pos.z);
    w.f32(d.yaw);
  }
}
export function readDrops(r: Reader): DropState[] {
  return Array.from({ length: r.u8() }, () => {
    const id = r.u16(), what = readItem(r);
    const gun = isGun(what) ? { skin: r.u8(), tune: r.u16(), ammo: r.u8(), reserve: r.u16() } : { skin: 0, tune: 0, ammo: -1, reserve: 0 };
    return { id, item: what, ...gun, x: r.f32(), y: r.f32(), z: r.f32(), yaw: r.f32() };
  });
}

export function writeProjectiles(w: Writer, m: Match): void {
  const list = m.grenades.projectiles;
  w.u8(list.length);
  for (const p of list) {
    w.u16(p.id & 65535);
    w.u8(weaponIndex(p.kind));
    w.u8(p.owner.id);
    w.f32(p.pos.x);
    w.f32(p.pos.y);
    w.f32(p.pos.z);
    w.u8(p.resting > 0 ? 1 : 0);
    w.f32(p.born);
  }
}
export function readProjectiles(r: Reader): ProjState[] {
  return Array.from({ length: r.u8() }, () => ({
    id: r.u16(), kind: WEAPONS[r.u8()] as NadeId, owner: r.u8(), x: r.f32(), y: r.f32(), z: r.f32(), resting: r.u8() !== 0, born: r.f32(),
  }));
}

export function writeZones(w: Writer, m: Match): void {
  const put = (id: number, owner: number, p: Vector3, start: number): void => {
    w.u32(id);
    w.u8(owner);
    w.f64(p.x);
    w.f64(p.y);
    w.f64(p.z);
    w.f64(start);
  };
  w.u8(m.grenades.smokes.length);
  for (const s of m.grenades.smokes) put(s.id, 0, s.pos, s.start);
  w.u8(m.grenades.fires.length);
  for (const f of m.grenades.fires) put(f.id, f.owner.id, f.pos, f.start);
}
export function readZones(r: Reader): Zones {
  const list = (): ZoneState[] => Array.from({ length: r.u8() }, () => ({ id: r.u32(), owner: r.u8(), x: r.f64(), y: r.f64(), z: r.f64(), start: r.f64() }));
  return { smokes: list(), fires: list() };
}

// --- komendy gracza --------------------------------------------------------------------

export interface NetCmd {
  seq: number;
  /** Zawodnik, dla którego jest komenda; po przejęciu bota stare komendy są nieważne. */
  body: number;
  cmd: UserCmd;
  buys: ItemId[];
  /** Czas serwera, w którym gracz widział przeciwników — do cofania ich przy strzale. */
  view: number;
}

const SELECTS: readonly UserCmd['select'][] = [null, 'primary', 'secondary', 'knife', 'nade', 'c4', 'he', 'flash', 'smoke', 'molotov', 'decoy', 'last', 'next', 'prev'];
const ITEMS: readonly ItemId[] = [...new Set(SHOP.map((s) => s.id))];

/** Odcisk formatu: przy innym kodzie na serwerze gracz dostaje prośbę o odświeżenie strony zamiast błędów w meczu. */
export const PROTOCOL = ((): number => {
  const shape = JSON.stringify([FORMAT, Object.entries(EVENTS).map(([k, v]) => [k, Object.keys(v)]), WEAPONS, MATS, RADIO_LINES, SELECTS, ITEMS]);
  let h = 0x811c9dc5;
  for (let i = 0; i < shape.length; i++) h = Math.imul(h ^ shape.charCodeAt(i), 0x01000193);
  return h >>> 0;
})();
const MAX_BUYS = 12;
export const PITCH_LIMIT = (89 * Math.PI) / 180;

export const MSG_CMD = 1;
export const MSG_SNAP = 2;

export function writeCmd(w: Writer, n: NetCmd): void {
  const k = n.cmd;
  w.u8(MSG_CMD);
  w.u32(n.seq);
  w.u8(n.body);
  w.u8((k.jump ? 1 : 0) | (k.crouch ? 2 : 0) | (k.walk ? 4 : 0) | (k.attack ? 8 : 0) | (k.attack2 ? 16 : 0) | (k.reload ? 32 : 0) | (k.use ? 64 : 0) | (k.drop ? 128 : 0));
  w.u8(k.forward + 1 + (k.side + 1) * 3);
  w.f32(k.yaw);
  w.f32(k.pitch);
  w.f64(n.view);
  w.u8(Math.max(0, SELECTS.indexOf(k.select)));
  w.u8(n.buys.length);
  for (const id of n.buys) w.u8(ITEMS.indexOf(id));
}

/** Dane od gracza: wszystko, co nie jest poprawną komendą, rzuca wyjątek. */
export function readCmd(r: Reader): NetCmd {
  const seq = r.u32();
  const body = r.u8();
  const b = r.u8();
  const move = r.u8();
  const yaw = r.f32();
  const pitch = r.f32();
  const view = r.f64();
  const select = SELECTS[r.u8()];
  const n = r.u8();
  if (move > 8 || !Number.isFinite(yaw) || Math.abs(yaw) > 10 || !Number.isFinite(pitch) || !Number.isFinite(view) || select === undefined || n > MAX_BUYS) {
    throw new RangeError('Zła komenda');
  }
  const buys = Array.from({ length: n }, () => ITEMS[r.u8()]);
  if (buys.some((x) => x === undefined)) throw new RangeError('Zły zakup');
  return {
    seq, body,
    view,
    buys,
    cmd: {
      forward: (move % 3) - 1,
      side: Math.floor(move / 3) - 1,
      yaw,
      pitch: Math.min(PITCH_LIMIT, Math.max(-PITCH_LIMIT, pitch)),
      jump: (b & 1) !== 0, crouch: (b & 2) !== 0, walk: (b & 4) !== 0, attack: (b & 8) !== 0,
      attack2: (b & 16) !== 0, reload: (b & 32) !== 0, use: (b & 64) !== 0, drop: (b & 128) !== 0,
      select,
    },
  };
}

/** Ziarno losowości komendy: serwer i gracz losują ten sam rozrzut, więc przewidziany ślad pocisku się zgadza. */
export const cmdSeed = (id: number, seq: number): number => (Math.imul(seq + 1, 2654435761) ^ Math.imul(id + 1, 974711)) | 0;
