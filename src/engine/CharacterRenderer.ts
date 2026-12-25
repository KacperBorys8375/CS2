/** Rysuje zawodników: jedna siatka ze skórą na postać (dwa poziomy szczegółów) i broń instancjonowana wspólnie dla wszystkich. */
import {
  BufferGeometry, Color, ConeGeometry, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh, Matrix4, MeshBasicMaterial, MeshStandardMaterial, Quaternion, SkinnedMesh, Sphere, Vector2, Vector3, Vector4,
  type Camera, type Material, type Scene,
} from 'three';
import type { LightVolume } from '../map/LightVolume';
import type { Team } from '../map/MapData';
import type { CollisionWorld } from '../physics/CollisionWorld';
import { heldGun, type Combatant, type GunState } from '../state/Combatant';
import { ALL_MODELS, agentOf, isKnifeModel, modelOf, unpackTune, type ModelId } from '../weapons/Skins';
import { holdKind } from '../weapons/Hitboxes';
import { GUNS, isGun, type WeaponId } from '../weapons/WeaponDefs';
import { pairSide } from '../weapons/SidearmMoves';
import { createWeaponModel, worldWeaponGeometry, type PropId } from '../weapons/WeaponModels';
import { paintFit, paintLayer, paintTones, patchWorldPaint, wearLevel, type Extent } from '../weapons/models/Paints';
import { buildTeam } from './character/outfit';
import { createAnim, solvePose, writeBones, type Anim, type Hold } from './character/pose';
import { Ragdoll } from './character/ragdoll';
import { B, ORIGIN, RigSkeleton } from './character/rig';
import { createCharacterMaterial, type CharacterMaterial } from './character/surface';
import type { MannequinParts } from './Mannequin';

/** Przetrwanie ma 4 obrońców i 7 wrogów. */
const CAP = 12;
/** Odległość (m, przy zwykłym polu widzenia), od której wchodzi uproszczony model. */
const LOD_FAR = 22;
const LOD_Q = [1, 0.5];
const TEAMS: Team[] = ['T', 'CT'];

interface Actor {
  mesh: SkinnedMesh;
  skeleton: RigSkeleton;
  anim: Anim | null;
  doll: Ragdoll;
  /** Ciało upada lub leży. */
  down: boolean;
  /** Pozycja leżącego ciała jest już wpisana i nie wymaga liczenia. */
  frozen: boolean;
  hit: Vector3;
  far: boolean;
  drawn: boolean;
  /** Czas gry ostatniego rysowania; po przerwie (widok z oczu) poza startuje od zera. */
  seen: number;
  muzzle: Vector3;
  eject: Vector3;
  /** To samo dla lewej sztuki z pary pistoletów. */
  muzzle2: Vector3;
  eject2: Vector3;
}

const m = new Matrix4();
const q = new Quaternion();
const p0 = new Vector3();
const size = new Vector3();
const ONE = new Vector3(1, 1, 1);
const UP = new Vector3(0, 1, 0);
const tmpColor = new Color();
const fit = new Vector4();
const tones = new Vector2();
/** Ile egzemplarzy jednego modelu mieści się naraz w świecie. */
const GUN_CAP = 24;
/** Malowanie sztuki i jej ustawienia (`Loadout.tune`). */
type Finish = Pick<GunState, 'skin' | 'tune'>;
const FACTORY: Finish = { skin: 0, tune: 0 };
const blade: Finish = { skin: 0, tune: 0 };
/** Wykończenie przedmiotu, który zawodnik ma w ręku. */
function heldFinish(c: Combatant, id: WeaponId): Finish {
  if (id !== 'knife') return heldGun(c.arms, id) ?? FACTORY;
  blade.skin = c.loadout.knifeSkin;
  blade.tune = c.loadout.tune.knife ?? 0;
  return blade;
}

/** Ułożenie przedmiotów na plecach w układzie pozy bazowej. */
const BACK_C4 = { at: new Vector3(0, 1.3, 0.178), rot: new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2) };
/** Wariant T z plecakiem niesie bombę na nim, a nie w nim. */
const PACK_VARIANT = 2;
const PACK_C4 = { at: new Vector3(0, 1.3, 0.262), rot: BACK_C4.rot };
const BACK_GUN = {
  at: new Vector3(0.06, 1.38, 0.235),
  rot: new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(new Vector3(0, 0, 1), new Vector3(0.86, -0.5, 0).normalize(), new Vector3(0.5, 0.86, 0).normalize())),
};

/** Drugi pistolet z pary leży obok pierwszego, lekko obrócony. */
const PAIR_ON_GROUND = new Matrix4().makeRotationX(0.7).setPosition(0.006, 0.02, 0.15);

/**
 * Broń u innych i na ziemi nie ma tekstur, więc bez tego wygląda jak z jednego kawałka plastiku. Spód i zagłębienia są ciemniejsze,
 * oksyda ma przetarcia i odciski, a drewno (ciepły kolor) nie błyszczy jak metal.
 */
function patchWorldSteel(mat: MeshStandardMaterial): void {
  const prev = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey();
  mat.onBeforeCompile = (sh, r) => {
    prev.call(mat, sh, r);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSteel;\nvarying float vUnder;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSteel = position;\nvUnder = normal.y;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vSteel;
        varying float vUnder;
        float steelHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
        float steelNoise(vec3 x) {
          vec3 i = floor(x), f = fract(x);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(steelHash(i), steelHash(i + vec3(1, 0, 0)), f.x), mix(steelHash(i + vec3(0, 1, 0)), steelHash(i + vec3(1, 1, 0)), f.x), f.y),
            mix(mix(steelHash(i + vec3(0, 0, 1)), steelHash(i + vec3(1, 0, 1)), f.x), mix(steelHash(i + vec3(0, 1, 1)), steelHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
        }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float steelN = steelNoise(vSteel * vec3(60.0, 60.0, 24.0)), steelF = steelNoise(vSteel * vec3(240.0, 240.0, 70.0));
        float steelWood = smoothstep(0.06, 0.2, (diffuseColor.r - diffuseColor.b) / max(diffuseColor.r, 0.02) - 0.25);
        diffuseColor.rgb *= mix(0.42, 1.0, smoothstep(-0.9, 0.5, vUnder)) * (0.68 + 0.4 * steelN + 0.16 * steelF);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(0.34 + 0.3 * steelN + 0.12 * steelF, 0.62, steelWood);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = mix(0.55, 0.0, steelWood);`);
  };
  mat.customProgramCacheKey = () => `${key}-stal`;
}

export class CharacterRenderer {
  private readonly group = new Group();
  private readonly skins: CharacterMaterial;
  /** [drużyna][poziom szczegółów][wariant] */
  private readonly bodies = {} as Record<Team, BufferGeometry[][]>;
  private readonly actors: Actor[] = [];
  private readonly byId = new Map<number, Actor>();
  private readonly guns = new Map<PropId, InstancedMesh>();
  private readonly holds = new Map<ModelId, Hold>();
  private readonly extents = new Map<ModelId, Extent>();
  private readonly marker: InstancedMesh;
  private readonly counts = new Map<InstancedMesh, number>();
  private readonly gunMat: MeshStandardMaterial;
  /** Kamera z ostatniego rysowania — wybór poziomu szczegółów. */
  private readonly eye = new Vector3(0, 1e4, 0);
  private zoom = 1;

  constructor(
    private readonly scene: Scene,
    volume: LightVolume,
    private readonly world: CollisionWorld,
  ) {
    this.skins = createCharacterMaterial(volume);
    for (const t of TEAMS) this.bodies[t] = LOD_Q.map((d) => buildTeam(t, d));
    const watch = (_r: unknown, _s: unknown, cam: Camera): void => {
      this.eye.setFromMatrixPosition(cam.matrixWorld);
      this.zoom = cam.projectionMatrix.elements[5] / 1.33;
    };
    for (let i = 0; i < CAP; i++) {
      const skeleton = new RigSkeleton();
      skeleton.computeBoneTexture();
      const mesh = new SkinnedMesh(this.bodies.T[0][0], this.skins.material);
      mesh.bind(skeleton, new Matrix4());
      mesh.matrixAutoUpdate = false;
      mesh.castShadow = mesh.receiveShadow = true;
      mesh.boundingSphere = new Sphere(new Vector3(), 1.4);
      mesh.visible = false;
      mesh.onBeforeRender = watch;
      this.group.add(mesh);
      this.actors.push({ mesh, skeleton, anim: null, doll: new Ragdoll(world), down: false, frozen: false, hit: new Vector3(), far: false, drawn: false, seen: -10, muzzle: new Vector3(), eject: new Vector3(), muzzle2: new Vector3(), eject2: new Vector3() });
    }

    this.gunMat = new MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.35 });
    volume.patch(this.gunMat, true);
    patchWorldSteel(this.gunMat);
    patchWorldPaint(this.gunMat);
    for (const id of ALL_MODELS) {
      this.extents.set(id, createWeaponModel(id).extent);
      const mesh = this.gunPool(id, GUN_CAP);
      this.guns.set(id, mesh);
      this.group.add(mesh);
      this.holds.set(id, holdOf(id, mesh.geometry));
    }
    const kit = this.gunPool('kit', GUN_CAP);
    this.guns.set('kit', kit);
    this.group.add(kit);
    const cone = new ConeGeometry(0.09, 0.14, 4).rotateX(Math.PI);
    this.marker = new InstancedMesh(cone, new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, depthTest: false, fog: false }), CAP);
    this.marker.frustumCulled = false;
    this.marker.renderOrder = 20;
    this.group.add(this.marker);
    scene.add(this.group);
  }

  /** Pula instancji broni. Siatka jest wspólna, ale numery malowań należą do tej puli. */
  private gunPool(id: PropId, cap: number): InstancedMesh {
    const src = worldWeaponGeometry(id);
    const geo = new BufferGeometry();
    for (const [name, a] of Object.entries(src.attributes)) geo.setAttribute(name, a);
    geo.setIndex(src.index);
    for (const name of ['aPaint', 'aTone']) geo.setAttribute(name, new InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(DynamicDrawUsage));
    return this.instanced(geo, this.gunMat, cap);
  }

  /** Części dla manekina, który stoi poza światem (sklep, portrety). */
  get parts(): MannequinParts {
    return {
      material: this.skins.material, world: this.world,
      body: (team, variant) => this.bodies[team][0][variant],
      hold: (id) => this.holds.get(id)!,
      gun: (id, cap) => this.gunPool(id, cap),
      paint: (id, mesh, i, look) => this.paint(id, mesh, i, look),
    };
  }

  private instanced(g: BufferGeometry, mat: MeshStandardMaterial, cap: number): InstancedMesh {
    const im = new InstancedMesh(g, mat, cap);
    im.instanceMatrix.setUsage(DynamicDrawUsage);
    im.castShadow = true;
    im.receiveShadow = true;
    im.frustumCulled = false;
    im.count = 0;
    return im;
  }

  begin(): void {
    this.counts.clear();
    for (const a of this.actors) a.drawn = false;
  }

  /** Dokłada instancję i zwraca jej numer (−1, gdy pula jest pełna). */
  private put(mesh: InstancedMesh, mat: Matrix4): number {
    const i = this.counts.get(mesh) ?? 0;
    if (i >= mesh.instanceMatrix.count) return -1;
    mesh.setMatrixAt(i, mat);
    this.counts.set(mesh, i + 1);
    return i;
  }

  private flush(mesh: InstancedMesh): void {
    const n = this.counts.get(mesh) ?? 0;
    mesh.count = n;
    mesh.visible = n > 0;
    if (n) mesh.instanceMatrix.needsUpdate = true;
  }

  end(): void {
    this.flush(this.marker);
    for (const mesh of this.guns.values()) this.flush(mesh);
    for (const a of this.actors) a.mesh.visible = a.drawn;
  }

  /** Broń leżąca na ziemi, granat w locie albo podłożona bomba. */
  putWeapon(id: PropId, mat: Matrix4, look = FACTORY): void {
    const mesh = this.guns.get(id)!;
    if (id === 'kit') return void this.put(mesh, mat);
    this.paint(id, mesh, this.put(mesh, mat), look);
    if (this.holds.get(id)!.dual) this.paint(id, mesh, this.put(mesh, m.multiplyMatrices(mat, PAIR_ON_GROUND)), look);
  }
  /** Malowanie sztuki numer `i`; bufor idzie na kartę tylko wtedy, gdy coś się zmieniło. */
  private paint(id: ModelId, mesh: InstancedMesh, i: number, { skin, tune }: Finish): void {
    if (i < 0) return;
    const a = mesh.geometry.getAttribute('aPaint') as InstancedBufferAttribute, t = mesh.geometry.getAttribute('aTone') as InstancedBufferAttribute;
    if (skin === 0) {
      if (t.getX(i) === 0) return;
      t.setX(i, 0);
      t.needsUpdate = true;
      return;
    }
    const layer = paintLayer(skin), e = this.extents.get(id)!, wear = wearLevel(tune);
    paintFit(layer, e, unpackTune(tune).seed, fit);
    if (t.getX(i) === skin && t.getW(i) === wear && a.getX(i) === Math.fround(fit.x) && a.getZ(i) === Math.fround(fit.z)) return;
    paintTones(layer, e, isKnifeModel(id), tones);
    a.setXYZW(i, fit.x, fit.y, fit.z, fit.w);
    t.setXYZW(i, skin, tones.x, tones.y, wear);
    a.needsUpdate = t.needsUpdate = true;
  }

  /** Znacznik widoczny przez ściany. `dist` — odległość od kamery: z daleka rośnie, żeby na ekranie miał stałą wielkość. */
  putMarker(pos: Vector3, color: number, bob: number, dist = 0): void {
    const i = this.counts.get(this.marker) ?? 0;
    if (i >= CAP) return;
    const k = Math.min(5, Math.max(1, dist / 9));
    m.compose(p0.copy(pos).setY(pos.y + bob + (k - 1) * 0.07), q.identity(), size.setScalar(k));
    this.marker.setColorAt(i, tmpColor.setHex(color));
    if (this.marker.instanceColor) this.marker.instanceColor.needsUpdate = true;
    this.put(this.marker, m);
  }

  onDeath(c: Combatant, hit: Vector3): void {
    this.actor(c).hit.copy(hit);
  }

  reset(): void {
    this.byId.clear();
    for (const a of this.actors) {
      a.anim = null;
      a.down = a.frozen = false;
    }
  }

  /** Miejsca, w których postać dotyka ziemi: kostki stojącej albo środek leżącej. Zwraca ich liczbę. */
  touches(c: Combatant, pos: Vector3, out: Vector3[]): number {
    const a = this.actor(c);
    if (!c.alive) {
      out[0].copy(a.doll.center);
      return 1;
    }
    q.setFromAxisAngle(UP, c.yaw);
    out[0].copy(a.anim!.p[B.footL]).applyQuaternion(q).add(pos);
    out[1].copy(a.anim!.p[B.footR]).applyQuaternion(q).add(pos);
    return 2;
  }

  muzzle(c: Combatant): Vector3 {
    const a = this.actor(c);
    return this.leftFires(a, c) ? a.muzzle2 : a.muzzle;
  }
  eject(c: Combatant): Vector3 {
    const a = this.actor(c);
    return this.leftFires(a, c) ? a.eject2 : a.eject;
  }
  /** Czy strzela lewa sztuka z pary. W grze sieciowej licznik strzałów bywa już zwiększony, gdy przychodzi zdarzenie. */
  private leftFires(a: Actor, c: Combatant): boolean {
    if (!this.holds.get(modelOf(c.arms.active, c.loadout))!.dual) return false;
    const n = c.arms.shots;
    return pairSide(a.anim && n > a.anim.shots ? n - 1 : n) < 0;
  }

  /** Ciało ugina się zależnie od tego, w co i z której strony trafiła kula. */
  hurt(c: Combatant, from: Combatant | null, group: string, now: number): void {
    const a = this.actor(c).anim!;
    a.hitAt = now;
    a.hitPart = group === 'head' ? 'head' : group === 'legs' ? 'legs' : 'body';
    const turn = from && from !== c ? Math.atan2(c.body.pos.x - from.body.pos.x, c.body.pos.z - from.body.pos.z) - c.yaw : Math.random() * 6.28;
    a.hitFront = Math.cos(turn);
    a.hitSide = Math.sin(turn) + (Math.random() - 0.5) * 0.7;
  }

  private actor(c: Combatant): Actor {
    let a = this.byId.get(c.id);
    if (!a) {
      a = this.actors[this.byId.size % CAP];
      this.byId.set(c.id, a);
      a.anim = createAnim(c);
      a.down = a.frozen = false;
      a.hit.set(0, 0, 0);
      a.muzzle.copy(c.body.pos).setY(c.body.pos.y + 1.4);
      a.eject.copy(a.muzzle);
    }
    return a;
  }

  /** Układa na ziemi ciała, które leżały już przed początkiem obrazu. */
  settle(list: readonly Combatant[], now: number): void {
    for (const c of list) for (let i = 0; i < 90 && !this.actor(c).frozen; i++) this.draw(c, c.body.pos, c.body.height, now, 1 / 45);
  }

  draw(c: Combatant, pos: Vector3, height: number, now: number, dt: number): void {
    const a = this.actor(c);
    const anim = a.anim!;
    a.drawn = true;
    const at = a.down ? a.doll.center : pos;
    const d = at.distanceTo(this.eye) / this.zoom;
    a.far = d > (a.far ? LOD_FAR - 1.5 : LOD_FAR);
    a.mesh.geometry = this.bodies[c.team][a.far ? 1 : 0][agentOf(c)];
    const bones = a.skeleton.boneMatrices as Float32Array;
    const stale = now - a.seen > 0.25;
    if (stale) anim.fresh = true;
    a.seen = now;

    if (c.alive) {
      // Odrodzenie w trakcie meczu: poza nie może dojeżdżać z miejsca, gdzie leżało ciało.
      if (a.down) anim.fresh = true;
      a.down = a.frozen = false;
      const id = modelOf(c.arms.active, c.loadout);
      const hold = this.holds.get(id)!;
      solvePose(anim, c, hold, pos, height, now, dt, this.world);
      writeBones(anim.p, anim.q, pos, c.yaw, bones);
      a.skeleton.dirty = true;
      a.mesh.boundingSphere!.center.set(pos.x, pos.y + 0.9, pos.z);
      this.props(a, anim, c, hold, pos);
      return;
    }
    if (!a.down) {
      // Upadek zaczyna się dokładnie z ostatniej pozy (własna postać mogła nie być dotąd rysowana).
      solvePose(anim, c, this.holds.get(modelOf(c.arms.active, c.loadout))!, pos, height, now, stale ? 0.5 : 0, this.world);
      a.doll.start(anim, pos, c.yaw, c.body.vel, a.hit);
      a.down = true;
      a.frozen = false;
    }
    if (a.frozen) return;
    a.doll.update(dt);
    writeBones(a.doll.p, a.doll.q, null, 0, bones);
    a.skeleton.dirty = true;
    a.mesh.boundingSphere!.center.copy(a.doll.center);
    a.frozen = a.doll.settled;
  }

  /** Broń w rękach i na plecach oraz punkty wylotu lufy i łusek. */
  private props(a: Actor, anim: Anim, c: Combatant, hold: Hold, pos: Vector3): void {
    q.setFromAxisAngle(UP, c.yaw);
    p0.copy(anim.wp).applyQuaternion(q).add(pos);
    q.multiply(anim.wq);
    m.compose(p0, q, ONE);
    a.muzzle.copy(hold.muzzle).applyMatrix4(m);
    a.eject.copy(hold.eject).applyMatrix4(m);
    if (anim.slung) {
      if (c.arms.primary) this.back(c.arms.primary.id, BACK_GUN, anim, pos, c.yaw, c.arms.primary);
    } else if (anim.weaponShown) {
      const id = modelOf(c.arms.active, c.loadout);
      const mesh = this.guns.get(id)!;
      const look = heldFinish(c, c.arms.active);
      this.paint(id, mesh, this.put(mesh, m), look);
      if (hold.dual) {
        q.setFromAxisAngle(UP, c.yaw);
        p0.copy(anim.wp2).applyQuaternion(q).add(pos);
        this.paint(id, mesh, this.put(mesh, m.compose(p0, q.multiply(anim.wq2), ONE)), look);
        a.muzzle2.copy(hold.muzzle).applyMatrix4(m);
        a.eject2.copy(hold.eject).applyMatrix4(m);
      }
    }
    if (c.arms.c4 && c.arms.active !== 'c4') this.back('c4', agentOf(c) === PACK_VARIANT ? PACK_C4 : BACK_C4, anim, pos, c.yaw);
  }

  private back(id: ModelId, slot: { at: Vector3; rot: Quaternion }, anim: Anim, pos: Vector3, yaw: number, look = FACTORY): void {
    q.setFromAxisAngle(UP, yaw);
    p0.copy(slot.at).sub(ORIGIN[B.chest]).applyQuaternion(anim.q[B.chest]).add(anim.p[B.chest]).applyQuaternion(q).add(pos);
    q.multiply(anim.q[B.chest]).multiply(slot.rot);
    this.putWeapon(id, m.compose(p0, q, ONE), look);
  }

  dispose(): void {
    this.scene.remove(this.group);
    for (const t of TEAMS) for (const lod of this.bodies[t]) for (const g of lod) g.dispose();
    for (const a of this.actors) a.skeleton.dispose();
    for (const mesh of this.guns.values()) {
      mesh.geometry.dispose();
      mesh.dispose();
    }
    this.gunMat.dispose();
    this.marker.geometry.dispose();
    (this.marker.material as Material).dispose();
    this.skins.dispose();
  }
}

/** Opis chwytu broni: punkty z modelu i koniec kolby zmierzony na siatce. */
function holdOf(id: ModelId, geo: BufferGeometry): Hold {
  const w = createWeaponModel(id);
  const p = geo.getAttribute('position');
  let back = -1;
  for (let i = 0; i < p.count; i++) back = Math.max(back, p.getZ(i));
  let lo = 1, hi = -1;
  for (let i = 0; i < p.count; i++)
    if (p.getZ(i) > back - 0.02) {
      lo = Math.min(lo, p.getY(i));
      hi = Math.max(hi, p.getY(i));
    }
  const def = isGun(id) ? GUNS[id] : null;
  const kind = isKnifeModel(id) ? 'knife' : holdKind(id as WeaponId);
  return {
    kind, right: w.right.clone(), left: w.leftStyle === 'none' ? null : w.left.clone(), under: w.leftStyle === 'under', muzzle: w.muzzle.clone(), eject: w.eject.clone(),
    buttY: (lo + hi) / 2, buttZ: back, shell: def?.shellReload ?? false, claw: w.grip.ring !== undefined, dual: w.twin,
  };
}
