/** Typowana szyna zdarzeń: symulacja emituje, a grafika, dźwięk i HUD tylko słuchają. */
import type { Vector3 } from 'three';
import type { SurfaceMat } from '../physics/CollisionWorld';
import type { SiteId, Team } from '../map/MapData';
import type { GunId, NadeId, WeaponId } from '../weapons/WeaponDefs';
import type { Combatant } from './Combatant';
import type { DropItem } from './Match';
import type { RadioLine } from './Radio';

export type HitGroup = 'head' | 'chest' | 'stomach' | 'legs';
export type RoundEndReason = 'elimination' | 'bomb' | 'defuse' | 'time';

export interface GameEvents {
  /** `pellets` — punkty trafień wszystkich śrucin strzelby (`to` to pierwsza z nich). */
  shot: { who: Combatant; weapon: GunId; from: Vector3; to: Vector3; pellets?: Vector3[] };
  impact: { pos: Vector3; normal: Vector3; mat: SurfaceMat; exit: boolean };
  blood: { pos: Vector3; dir: Vector3; head: boolean };
  hurt: { victim: Combatant; attacker: Combatant | null; damage: number; group: HitGroup; armorHit: boolean; weapon: WeaponId | 'bomb' | 'fall' };
  kill: { victim: Combatant; attacker: Combatant | null; assist: Combatant | null; /** Asysta za oślepienie, a nie za obrażenia. */ flashAssist: boolean; weapon: WeaponId | 'bomb' | 'fall'; headshot: boolean; wallbang: boolean; throughSmoke: boolean; blind: boolean; dir: Vector3 };
  knife: { who: Combatant; stab: boolean; hit: 'none' | 'wall' | 'flesh' };
  dryFire: { who: Combatant };
  reload: { who: Combatant; weapon: GunId };
  /** Przejście na ciche przeładowanie albo z powrotem. */
  reloadPace: { who: Combatant; quiet: boolean };
  draw: { who: Combatant; weapon: WeaponId };
  zoom: { who: Combatant };
  /** Przełączenie trybu ognia (seria albo pojedynczy). */
  fireMode: { who: Combatant; burst: boolean };
  /** Rewolwer: spust zaczął się cofać. */
  cock: { who: Combatant };
  nadePin: { who: Combatant };
  nadeThrow: { who: Combatant; nade: NadeId };
  nadeBounce: { pos: Vector3; nade: NadeId };
  /** Fałszywy strzał granatu pozorującego. */
  decoyShot: { pos: Vector3; who: Combatant; weapon: GunId };
  /** Granat pozorujący wypalił się małym wybuchem. */
  decoyEnd: { pos: Vector3 };
  explosion: { pos: Vector3; big: boolean };
  flashbang: { pos: Vector3 };
  flashed: { who: Combatant; amount: number };
  smoke: { pos: Vector3; id: number };
  /** Płonąca plama: rozlanie i zgaszenie (`smothered` = zdusił ją dym). Komórki ognia: `grenades.fires`. */
  fire: { pos: Vector3; id: number; who: Combatant };
  fireOut: { id: number; pos: Vector3; smothered: boolean };
  /** Butelka rozprysła się w powietrzu i nie zapaliła podłogi. */
  fireFizzle: { pos: Vector3 };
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
  pickup: { who: Combatant; item: DropItem };
  buy: { who: Combatant; item: string };
  /** Powrót do gry w trybach z odradzaniem. */
  respawn: { who: Combatant };
  /** Poległy gracz `who` przejmuje bota. */
  takeOver: { who: Combatant; bot: Combatant };
  /** Wyścig zbrojeń: nowy poziom (`up` = awans, inaczej degradacja nożem). */
  level: { who: Combatant; level: number; up: boolean };
  /** Meldunek przez radio, dla drużyny nadawcy. */
  radio: { who: Combatant; line: RadioLine; place: string };
  /** Znacznik w świecie pokazany drużynie środkowym przyciskiem. */
  point: { who: Combatant; pos: Vector3; enemy: boolean };
  roundStart: { round: number };
  roundLive: { round: number };
  roundEnd: { winner: Team; reason: RoundEndReason; mvp: Combatant | null };
  halfTime: Record<string, never>;
  matchEnd: { winner: Team | null };
}

type Handler<K extends keyof GameEvents> = (e: GameEvents[K]) => void;

export class EventBus {
  private readonly map = new Map<keyof GameEvents, Handler<never>[]>();
  /** Powtórne liczenie komend u klienta sieciowego nie może drugi raz odtworzyć dźwięków i efektów. */
  muted = false;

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
    if (this.muted) return;
    const list = this.map.get(type) as Handler<K>[] | undefined;
    if (list) for (const fn of list) fn(e);
  }

  clear(): void {
    this.map.clear();
  }
}
