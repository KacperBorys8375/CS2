/** Typowana szyna zdarzeń: symulacja emituje, a grafika, dźwięk i HUD tylko słuchają. */
import type { Vector3 } from 'three';
import type { SurfaceMat } from '../physics/CollisionWorld';
import type { SiteId, Team } from '../map/MapData';
import type { GunId, NadeId, WeaponId } from '../weapons/WeaponDefs';
import type { Combatant } from './Combatant';

export type HitGroup = 'head' | 'chest' | 'stomach' | 'legs';
export type RoundEndReason = 'elimination' | 'bomb' | 'defuse' | 'time';

export interface GameEvents {
  shot: { who: Combatant; weapon: GunId; from: Vector3; to: Vector3 };
  impact: { pos: Vector3; normal: Vector3; mat: SurfaceMat; exit: boolean };
  blood: { pos: Vector3; dir: Vector3; head: boolean };
  hurt: { victim: Combatant; attacker: Combatant | null; damage: number; group: HitGroup; armorHit: boolean; weapon: WeaponId | 'bomb' | 'fall' };
  kill: { victim: Combatant; attacker: Combatant | null; assist: Combatant | null; weapon: WeaponId | 'bomb' | 'fall'; headshot: boolean; wallbang: boolean; throughSmoke: boolean; blind: boolean; dir: Vector3 };
  knife: { who: Combatant; stab: boolean; hit: 'none' | 'wall' | 'flesh' };
  dryFire: { who: Combatant };
  reload: { who: Combatant; weapon: GunId };
  draw: { who: Combatant; weapon: WeaponId };
  zoom: { who: Combatant };
  nadePin: { who: Combatant };
  nadeThrow: { who: Combatant; nade: NadeId };
  nadeBounce: { pos: Vector3; nade: NadeId };
  explosion: { pos: Vector3; big: boolean };
  flashbang: { pos: Vector3 };
  flashed: { who: Combatant; amount: number };
  smoke: { pos: Vector3; id: number };
  footstep: { who: Combatant; mat: SurfaceMat; loud: number };
  jump: { who: Combatant };
  land: { who: Combatant; speed: number; mat: SurfaceMat };
  plantStart: { who: Combatant };
  bombPlanted: { who: Combatant; site: SiteId; pos: Vector3 };
  bombBeep: { pos: Vector3; urgency: number };
  bombArmed: { pos: Vector3 };
  defuseStart: { who: Combatant };
  bombDefused: { who: Combatant };
  bombExploded: { pos: Vector3 };
  bombDropped: { pos: Vector3 };
  bombPicked: { who: Combatant };
  pickup: { who: Combatant; weapon: WeaponId };
  buy: { who: Combatant; item: string };
  roundStart: { round: number };
  roundLive: { round: number };
  roundEnd: { winner: Team; reason: RoundEndReason; mvp: Combatant | null };
  halfTime: Record<string, never>;
  matchEnd: { winner: Team | null };
}

type Handler<K extends keyof GameEvents> = (e: GameEvents[K]) => void;

export class EventBus {
  private readonly map = new Map<keyof GameEvents, Handler<never>[]>();

  on<K extends keyof GameEvents>(type: K, fn: Handler<K>): () => void {
    let list = this.map.get(type);
    if (!list) this.map.set(type, (list = []));
    list.push(fn as Handler<never>);
    return () => {
      const l = this.map.get(type);
      const i = l ? l.indexOf(fn as Handler<never>) : -1;
      if (l && i >= 0) l.splice(i, 1);
    };
  }

  emit<K extends keyof GameEvents>(type: K, e: GameEvents[K]): void {
    const list = this.map.get(type) as Handler<K>[] | undefined;
    if (list) for (const fn of list) fn(e);
  }

  clear(): void {
    this.map.clear();
  }
}
