/**
 * To, co po walce zostaje na ziemi: łuski i wyrzucone magazynki. Leżą do końca rundy albo do wyczerpania puli.
 * Czysty wygląd — symulacja o nich nie wie, a w grze nie powstaje żaden nowy obiekt na karcie.
 */
import {
  BufferGeometry, DynamicDrawUsage, InstancedMesh, LatheGeometry, Matrix4, Mesh, MeshStandardMaterial, Quaternion, Vector2, Vector3, type Scene,
} from 'three';
import type { LightVolume } from '../map/LightVolume';
import { SOLID_BULLET, createTrace, type CollisionWorld, type SurfaceMat } from '../physics/CollisionWorld';
import type { Combatant } from '../state/Combatant';
import { GUNS, type GunId } from '../weapons/WeaponDefs';
import { worldMagazine } from '../weapons/WeaponModels';

export type LitterKind = 'brass' | 'hull' | 'mag';
type Shape = 'rifle' | 'pistol' | 'hull';

const rnd = (a: number, b: number): number => a + Math.random() * (b - a);

/** Profile łusek: [promień, wysokość] w metrach, od dna. */
const PROFILE: Record<Shape, readonly (readonly [number, number])[]> = {
  rifle: [[0, 0], [0.0057, 0], [0.0057, 0.0014], [0.0048, 0.002], [0.0056, 0.003], [0.0053, 0.028], [0.0038, 0.032], [0.0038, 0.039], [0.0031, 0.039], [0.0031, 0.02]],
  pistol: [[0, 0], [0.005, 0], [0.005, 0.0012], [0.0042, 0.0018], [0.0049, 0.0026], [0.0048, 0.019], [0.0041, 0.019], [0.0041, 0.008]],
  hull: [[0, 0], [0.0112, 0], [0.0112, 0.002], [0.0103, 0.0026], [0.0103, 0.058], [0.0092, 0.06], [0.0092, 0.03]],
};
const COUNT: Record<Shape, number> = { rifle: 120, pistol: 72, hull: 28 };
const MAGS = 14;

interface Piece {
  pos: Vector3;
  vel: Vector3;
  rot: Quaternion;
  axis: Vector3;
  spin: number;
  /** Połowa grubości, gdy leży. */
  half: number;
  scale: number;
  bounces: number;
  moving: boolean;
  kind: LitterKind;
}

interface Casings {
  mesh: InstancedMesh;
  pieces: Piece[];
  next: number;
}

/** Coś, co dopiero wypadnie: łuska po ruchu zamka albo magazynek w trakcie przeładowania. */
interface Pending {
  at: number;
  who: Combatant;
  weapon: GunId;
  /** Początek przeładowania; `-1` = łuska po strzale. */
  reload: number;
}

const piece = (kind: LitterKind): Piece => ({ pos: new Vector3(), vel: new Vector3(), rot: new Quaternion(), axis: new Vector3(1, 0, 0), spin: 0, half: 0.005, scale: 1, bounces: 0, moving: false, kind });

const tr = createTrace();
const to = new Vector3();
const m = new Matrix4();
const s = new Vector3();
const q = new Quaternion();
const FWD = new Vector3(0, 0, 1);
const UP = new Vector3(0, 1, 0);

export class Litter {
  private readonly casings = {} as Record<Shape, Casings>;
  private readonly mags: { mesh: Mesh; body: Piece }[] = [];
  private nextMag = 0;
  private readonly pending: Pending[] = [];
  /** Skąd wypadają łuski danego zawodnika; `null` = nie widać (własna broń pod lunetą). */
  ejectPort: (who: Combatant) => Vector3 | null = () => null;
  /** Strona, w którą wylatuje łuska: broń w lewej ręce wyrzuca ją w lewo. */
  ejectSide: (who: Combatant) => 1 | -1 = () => 1;
  onLand: ((pos: Vector3, kind: LitterKind, mat: SurfaceMat, bounce: number) => void) | null = null;

  constructor(
    scene: Scene,
    private readonly world: CollisionWorld,
    volume: LightVolume,
  ) {
    const brass = new MeshStandardMaterial({ color: 0xb8975a, metalness: 0.95, roughness: 0.3 });
    const plastic = new MeshStandardMaterial({ color: 0x8f1d14, metalness: 0, roughness: 0.5 });
    const gun = new MeshStandardMaterial({ vertexColors: true, metalness: 0.35, roughness: 0.55 });
    for (const mat of [brass, plastic, gun]) volume.patch(mat, true);
    for (const shape of Object.keys(PROFILE) as Shape[]) {
      const pts = PROFILE[shape].map(([r, y]) => new Vector2(r, y));
      const geo = new LatheGeometry(pts, 8).translate(0, -pts.reduce((a, p) => Math.max(a, p.y), 0) / 2, 0);
      const mesh = new InstancedMesh(geo, shape === 'hull' ? plastic : brass, COUNT[shape]);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.count = 0;
      scene.add(mesh);
      this.casings[shape] = { mesh, pieces: [], next: 0 };
    }
    // Pierwsza siatka jest prawdziwa, żeby rozgrzewka przy wczytywaniu zbudowała właściwy shader.
    const first = worldMagazine('ak47') ?? new BufferGeometry();
    for (let i = 0; i < MAGS; i++) {
      const mesh = new Mesh(first, gun);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      mesh.visible = false;
      scene.add(mesh);
      this.mags.push({ mesh, body: piece('mag') });
    }
  }

  /** Strzał: broń samoczynna wyrzuca łuskę od razu, powtarzalna dopiero przy ruchu zamka. Rewolwer trzyma je w bębenku. */
  shot(who: Combatant, weapon: GunId, now: number): void {
    const def = GUNS[weapon];
    if (def.kind === 'taser' || weapon === 'r8') return;
    const manual = !def.auto && (def.kind === 'sniper' || def.kind === 'shotgun');
    if (manual) this.pending.push({ at: now + (def.kind === 'shotgun' ? 0.46 : weapon === 'ssg08' ? 0.5 : 0.68), who, weapon, reload: -1 });
    else this.eject(who, weapon);
  }

  /** Przeładowanie: pusty magazynek spada, gdy dłoń go wyjmie. Naboje wkładane pojedynczo niczego nie zostawiają. */
  reload(who: Combatant, weapon: GunId): void {
    const def = GUNS[weapon];
    if (def.shellReload || def.kind === 'taser') return;
    const { reloadStart, reloadEnd } = who.arms;
    this.pending.push({ at: reloadStart + (reloadEnd - reloadStart) * (def.kind === 'mg' ? 0.3 : 0.26), who, weapon, reload: reloadStart });
  }

  private eject(who: Combatant, weapon: GunId): void {
    const port = this.ejectPort(who);
    if (!port) return;
    const def = GUNS[weapon];
    const shape: Shape = def.kind === 'shotgun' ? 'hull' : def.kind === 'pistol' || def.kind === 'smg' ? 'pistol' : 'rifle';
    const p = this.casing(shape);
    const cos = Math.cos(who.yaw), sin = Math.sin(who.yaw);
    const side = rnd(1.5, 2.6) * this.ejectSide(who), back = rnd(-0.2, 0.7);
    p.pos.copy(port);
    p.vel.set(cos * side + sin * back, rnd(1, 1.9), -sin * side + cos * back).add(who.body.vel);
    p.rot.setFromAxisAngle(FWD, 1.57);
    p.scale = weapon === 'awp' ? 1.4 : weapon === 'deagle' ? 1.2 : 0.9;
    p.half = PROFILE[shape][1][0] * p.scale;
  }

  private casing(shape: Shape): Piece {
    const c = this.casings[shape];
    const p = (c.pieces[c.next] ??= piece(shape === 'hull' ? 'hull' : 'brass'));
    c.next = (c.next + 1) % COUNT[shape];
    p.bounces = 0;
    p.moving = true;
    p.axis.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).normalize();
    p.spin = rnd(14, 32);
    return p;
  }

  /** Przedmiot wypuszczony z rąk przy pasie. */
  private letGo(p: Piece, who: Combatant, spread: number): void {
    const fx = -Math.sin(who.yaw), fz = -Math.cos(who.yaw);
    p.pos.copy(who.body.pos);
    p.pos.x += fx * 0.34 + rnd(-spread, spread);
    p.pos.y += who.body.height * 0.58;
    p.pos.z += fz * 0.34 + rnd(-spread, spread);
    p.vel.set(fx * 0.3 + rnd(-0.3, 0.3), rnd(-0.4, 0.1), fz * 0.3 + rnd(-0.3, 0.3)).addScaledVector(who.body.vel, 0.8);
  }

  private empty(who: Combatant, weapon: GunId): void {
    if (weapon === 'r8') {
      for (let i = 0; i < GUNS.r8.mag - who.arms.secondary!.ammo; i++) {
        const p = this.casing('pistol');
        p.scale = 1.4;
        p.half = PROFILE.pistol[1][0] * p.scale;
        this.letGo(p, who, 0.03);
      }
      return;
    }
    const geo = worldMagazine(weapon);
    if (!geo) return;
    for (let i = 0; i < (weapon === 'dualies' ? 2 : 1); i++) {
      const { mesh, body } = this.mags[this.nextMag];
      this.nextMag = (this.nextMag + 1) % MAGS;
      mesh.geometry = geo;
      mesh.visible = true;
      this.letGo(body, who, 0.05);
      body.rot.setFromAxisAngle(UP, who.yaw);
      body.axis.set(rnd(-1, 1), rnd(-0.3, 0.3), rnd(-1, 1)).normalize();
      body.spin = rnd(2, 6);
      body.half = geo.boundingBox!.max.x;
      body.bounces = 0;
      body.moving = true;
    }
  }

  update(dt: number, now: number): void {
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const e = this.pending[i];
      if (now < e.at) continue;
      this.pending.splice(i, 1);
      if (!e.who.alive) continue;
      if (e.reload < 0) this.eject(e.who, e.weapon);
      // Przerwane przeładowanie zostawia magazynek w broni.
      else if (e.who.arms.reloadStart === e.reload && e.who.arms.reloadEnd > 0) this.empty(e.who, e.weapon);
    }
    if (dt <= 0) return;
    for (const { mesh, pieces } of Object.values(this.casings)) {
      let dirty = false;
      for (let i = 0; i < pieces.length; i++) {
        const p = pieces[i];
        if (!p.moving) continue;
        this.move(p, dt);
        mesh.setMatrixAt(i, m.compose(p.pos, p.rot, s.setScalar(p.scale)));
        dirty = true;
      }
      mesh.count = pieces.length;
      mesh.visible = pieces.length > 0;
      if (dirty) mesh.instanceMatrix.needsUpdate = true;
    }
    for (const { mesh, body } of this.mags) {
      if (!body.moving) continue;
      this.move(body, dt);
      mesh.matrix.compose(body.pos, body.rot, s.setScalar(1));
      mesh.matrixWorldNeedsUpdate = true;
    }
  }

  private move(p: Piece, dt: number): void {
    p.vel.y -= 9.8 * dt;
    to.copy(p.pos).addScaledVector(p.vel, dt);
    // Promień wyprzedza środek o połowę grubości, żeby nic nie wchodziło w podłogę.
    const step = to.distanceTo(p.pos);
    if (step > 1e-5) to.addScaledVector(s.copy(p.vel).normalize(), p.half);
    this.world.raycast(p.pos, to, SOLID_BULLET, tr);
    p.rot.premultiply(q.setFromAxisAngle(p.axis, p.spin * dt));
    if (tr.startSolid) {
      p.moving = false;
      return;
    }
    if (tr.fraction >= 1) {
      p.pos.addScaledVector(p.vel, dt);
      return;
    }
    const vn = p.vel.dot(tr.normal);
    p.pos.copy(tr.end).addScaledVector(tr.normal, p.half);
    p.vel.addScaledVector(tr.normal, -(p.kind === 'mag' ? 1.18 : 1.38) * vn).multiplyScalar(p.kind === 'mag' ? 0.5 : 0.62);
    p.spin *= 0.55;
    if (tr.brush && vn < -0.5) this.onLand?.(p.pos, p.kind, tr.brush.mat, p.bounces);
    p.bounces++;
    if (tr.normal.y > 0.6 && (p.bounces > 5 || p.vel.lengthSq() < 0.2)) this.settle(p);
  }

  /** Układa przedmiot płasko na podłożu: łuskę na boku, magazynek na płazie. */
  private settle(p: Piece): void {
    p.moving = false;
    p.rot.setFromAxisAngle(FWD, 1.5708).premultiply(q.setFromAxisAngle(UP, Math.random() * 6.283)).premultiply(q.setFromUnitVectors(UP, tr.normal));
  }

  clear(): void {
    this.pending.length = 0;
    for (const c of Object.values(this.casings)) {
      c.pieces.length = c.next = c.mesh.count = 0;
      c.mesh.visible = false;
    }
    for (const { mesh, body } of this.mags) mesh.visible = body.moving = false;
  }
}
