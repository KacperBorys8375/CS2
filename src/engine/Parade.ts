/**
 * Drużyna w rzędzie przed kamerą: prezentacja przed połową meczu i podium po nim.
 * Postacie to ci sami zawodnicy co w meczu, tylko ustawieni w miejscu z mapy i z bronią z ekwipunku; symulacja o nich nie wie.
 */
import { PerspectiveCamera, Vector3 } from 'three';
import type { MapDef, Team } from '../map/MapData';
import { freshGun, type Combatant } from '../state/Combatant';
import type { GunId } from '../weapons/WeaponDefs';
import type { CharacterRenderer } from './CharacterRenderer';
import { clamp, smoothstep } from './math';

/** Odstęp między zawodnikami (m). */
const GAP = 1.02;
const STAND = 1.8;
const FOV = 44;
/** Od środka rzędu na boki: gracz stoi w środku, a najlepsi najbliżej niego. */
const ORDER = [0, 1, -1, 2, -2, 3, -3];
const GUNS_OF: Record<Team, GunId[]> = { T: ['ak47', 'galil', 'awp', 'sg553', 'mac10'], CT: ['m4a4', 'm4a1s', 'awp', 'aug', 'mp9'] };
/** Skręt ciała i pochylenie broni, żeby rząd nie stał jak pod sznurek. */
const STANCE: [number, number][] = [[-0.3, -0.5], [-0.5, -0.42], [0.06, -0.55], [-0.62, -0.5], [0.2, -0.45]];

interface Member {
  who: Combatant;
  ghost: Combatant;
  pos: Vector3;
}

export class Parade {
  private members: Member[] = [];
  private time = 0;
  private span = 1;
  private readonly front = new Vector3();
  private readonly right = new Vector3();
  private readonly at = new Vector3();

  get on(): boolean {
    return this.members.length > 0;
  }

  /** `team` w kolejności od środka rzędu. */
  begin(map: MapDef, team: readonly Combatant[], span: number): void {
    const side = team[0]?.team ?? 'CT';
    const spot = map.parade[side];
    this.time = 0;
    this.span = span;
    this.at.copy(spot.pos);
    this.front.set(-Math.sin(spot.yaw), 0, -Math.cos(spot.yaw));
    this.right.set(-this.front.z, 0, this.front.x);
    const n = Math.min(team.length, ORDER.length);
    // Parzysta liczba osób: rząd przesuwa się o pół miejsca, żeby stał na środku kadru.
    const shift = n % 2 ? 0 : -0.5;
    this.members = team.slice(0, n).map((who, i) => {
      const place = ORDER[i] + shift;
      const pos = this.at.clone().addScaledVector(this.right, place * GAP).addScaledVector(this.front, -Math.abs(place) * 0.16);
      return { who, pos, ghost: this.stand(who, i, pos, spot.yaw) };
    });
  }

  private stand(c: Combatant, i: number, pos: Vector3, yaw: number): Combatant {
    const [turn, pitch] = STANCE[i % STANCE.length];
    const gun = freshGun(GUNS_OF[c.team][i % 5], c.loadout);
    const arms = Object.assign(Object.create(c.arms) as Combatant['arms'], {
      active: gun.id, primary: gun, drawStart: -100, drawEnd: -100, reloadEnd: 0, punch: { yaw: 0, pitch: 0 }, shots: 0, nadeState: 0, nadeThrownAt: -100, knifeSwing: -100, cockAt: 0, zoom: 0, c4: false,
    });
    const body = Object.assign(Object.create(c.body) as Combatant['body'], { pos, vel: new Vector3(), duck: 0, height: STAND, onGround: true });
    return Object.assign(Object.create(c) as Combatant, { yaw: yaw + turn, pitch, arms, body, prevPos: pos, alive: true, planting: 0, defusing: 0 });
  }

  end(): void {
    this.members = [];
  }

  /** Jazda kamery: z boku, blisko pierwszego w rzędzie, na wprost całej drużyny. */
  film(cam: PerspectiveCamera, dt: number): void {
    this.time += dt;
    const k = smoothstep(0, 1, clamp(this.time / (this.span * 0.72), 0, 1));
    const drift = this.time / this.span;
    const wide = this.members.length > 3 ? 1 : 0.82;
    cam.position.copy(this.at)
      .addScaledVector(this.right, (-2.5 + 2.5 * k + 0.25 * drift) * wide)
      .addScaledVector(this.front, (2.6 + 2.95 * k - 0.2 * drift) * wide);
    cam.position.y = this.at.y + 1.5 - 0.22 * k;
    look.copy(this.at).addScaledVector(this.right, (-0.55 + 0.55 * k) * wide);
    look.y = this.at.y + 1.46 - 0.2 * k;
    cam.lookAt(look);
  }

  get fov(): number {
    return FOV;
  }

  draw(ch: CharacterRenderer, now: number, dt: number, each: (c: Combatant, pos: Vector3) => void): void {
    for (const { ghost, pos } of this.members) {
      ch.draw(ghost, pos, STAND, now, dt);
      each(ghost, pos);
    }
  }

  /** Miejsce nad głową na ekranie (0–1) dla karty z imieniem. */
  heads(cam: PerspectiveCamera, put: (i: number, x: number, y: number) => void): void {
    this.members.forEach(({ pos }, i) => {
      head.copy(pos).setY(pos.y + STAND + 0.13).project(cam);
      put(i, head.x * 0.5 + 0.5, 0.5 - head.y * 0.5);
    });
  }

  get team(): Combatant[] {
    return this.members.map((m) => m.who);
  }
}

const look = new Vector3();
const head = new Vector3();
