/** Scena menu głównego: Twój agent stoi na mapie z bronią z zestawu, a kamera patrzy na niego jak w menu CS2. */
import { PerspectiveCamera, Vector3, type PointLight } from 'three';
import type { MapDef, Team } from '../map/MapData';
import { createCombatant, freshGun, type Combatant } from '../state/Combatant';
import { agentOf, type Loadout } from '../weapons/Skins';
import { GUNS, type GunId } from '../weapons/WeaponDefs';
import type { CharacterRenderer } from './CharacterRenderer';
import { damp } from './math';

/** Co menu chce pokazać: strona, broń w rękach i miejsce postaci w ułamku szerokości ekranu. */
export interface VistaView {
  team: Team;
  gun: GunId;
  x: number;
  /** Bliższy kadr, od kolan w górę: widać szczegóły broni. */
  close: boolean;
}

const STAND = 1.8;
const FOV = 40;
/** Poza numerami zawodników z meczu, żeby postać nie dziedziczyła ich ruchu. */
const ID = 90;
const UP = new Vector3(0, 1, 0);
/** Lampy jak w studiu: ciepła z przodu i zimna kontra zza pleców. Położenie: w prawo od kamery, w górę, w stronę kamery. */
const LAMPS: { at: [number, number, number]; color: number; power: number }[] = [
  { at: [-1.7, 2.1, 1.9], color: 0xffe2bd, power: 7 },
  { at: [1.5, 2.4, -1.3], color: 0xa9ccff, power: 10 },
];

export class Vista {
  private ghost: Combatant | null = null;
  private view: VistaView | null = null;
  private key = '';
  private time = 0;
  private x = 0.5;
  private near = 0;
  private settled = false;
  private readonly at = new Vector3();
  /** Od postaci do kamery i w prawo na ekranie. */
  private readonly front = new Vector3();
  private readonly right = new Vector3();
  /** Położenie kursora od −1 do 1: kamera leciutko za nim idzie. */
  private readonly mouse = { x: 0, y: 0 };
  private readonly lean = { x: 0, y: 0 };

  constructor() {
    window.addEventListener('pointermove', (e) => {
      this.mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
      this.mouse.y = (e.clientY / window.innerHeight) * 2 - 1;
    });
  }

  get on(): boolean {
    return this.view !== null;
  }
  get fov(): number {
    return FOV;
  }

  show(view: VistaView | null, map: MapDef, loadout: Loadout): void {
    const was = this.view;
    this.view = view;
    if (!view) return;
    this.settled = was !== null;
    const spot = map.vista;
    this.at.copy(spot.pos);
    this.front.set(-Math.sin(spot.yaw), 0, -Math.cos(spot.yaw));
    this.right.crossVectors(UP, this.front);
    const look = `${map.id}${view.team}${agentOf({ id: 0, team: view.team, loadout })}`;
    const key = `${look}${view.gun}${loadout.guns[view.gun] ?? 0}|${loadout.tune[view.gun] ?? 0}`;
    if (key === this.key && this.ghost) return;
    // Zmiana samej broni: ta sama postać wyciąga nową. Inny agent albo mapa: stoi gotowy od pierwszej klatki.
    const same = this.ghost !== null && this.key.startsWith(look);
    this.key = key;
    const c = same ? this.ghost! : createCombatant(ID + agentOf({ id: 0, team: view.team, loadout }) + (view.team === 'T' ? 3 : 0), '', view.team, true, loadout);
    c.loadout = loadout;
    const gun = freshGun(view.gun, loadout);
    c.arms[GUNS[gun.id].slot] = gun;
    c.arms.active = gun.id;
    c.arms.drawStart = same ? this.time : -100;
    c.arms.readyAt = same ? this.time + GUNS[gun.id].draw : -100;
    c.body.pos.copy(this.at);
    c.body.onGround = true;
    c.prevPos.copy(this.at);
    c.yaw = spot.yaw - 0.3;
    c.pitch = -0.5;
    this.ghost = c;
  }

  film(cam: PerspectiveCamera, dt: number): void {
    const v = this.view!;
    const rate = this.settled ? 6 : 1e4;
    this.settled = true;
    this.time += dt;
    this.x = damp(this.x, v.x, rate, dt || 0.016);
    this.near = damp(this.near, v.close ? 1 : 0, rate, dt || 0.016);
    this.lean.x = damp(this.lean.x, this.mouse.x, 2.5, dt);
    this.lean.y = damp(this.lean.y, this.mouse.y, 2.5, dt);
    const dist = 4.2 - 1.15 * this.near;
    const aim = 0.8 + 0.32 * this.near;
    const off = (0.5 - this.x) * 2 * dist * Math.tan((FOV * Math.PI) / 360) * cam.aspect;
    const t = this.time;
    cam.position.copy(this.at).addScaledVector(this.front, dist).addScaledVector(this.right, off + Math.sin(t * 0.31) * 0.045 + this.lean.x * 0.09);
    cam.position.y += aim + 0.3 + Math.sin(t * 0.43) * 0.015 - this.lean.y * 0.04;
    look.copy(this.at).addScaledVector(this.right, off);
    look.y += aim;
    cam.lookAt(look);
  }

  /** Pożycza światła błysków z luf: w menu nikt nie strzela, a stała liczba świateł nie wymusza nowych shaderów. */
  light(lights: readonly PointLight[]): void {
    LAMPS.forEach(({ at: [x, y, z], color, power }, i) => {
      const l = lights[i];
      l.position.copy(this.at).addScaledVector(this.right, x).addScaledVector(this.front, z);
      l.position.y += y;
      l.color.setHex(color);
      l.intensity = power;
      l.distance = 4.5;
      l.updateMatrixWorld();
    });
  }

  draw(ch: CharacterRenderer, dt: number, each: (c: Combatant, pos: Vector3) => void): void {
    const c = this.ghost!;
    ch.draw(c, c.body.pos, STAND, this.time, dt);
    each(c, c.body.pos);
  }
}

const look = new Vector3();
