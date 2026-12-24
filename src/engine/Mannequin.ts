/**
 * Manekin poza światem gry: postać obok sklepu i portrety na górnym pasku.
 * Stoi wysoko nad mapą w tej samej scenie i w tych samych materiałach co zawodnicy, więc nie potrzebuje żadnego nowego shadera poza przyciemnieniem tła.
 */
import {
  Group, InstancedMesh, Matrix4, Mesh, PerspectiveCamera, PlaneGeometry, Quaternion, ShaderMaterial, SkinnedMesh, Sphere, Vector3, WebGLRenderTarget,
  type BufferGeometry, type Material, type PointLight, type Scene, type WebGLRenderer,
} from 'three';
import type { Team } from '../map/MapData';
import type { CollisionWorld } from '../physics/CollisionWorld';
import { freshGun, type Combatant, type GunState } from '../state/Combatant';
import { agentOf, modelOf, type ModelId } from '../weapons/Skins';
import { isGun, type WeaponId } from '../weapons/WeaponDefs';
import { VARIANTS } from './character/outfit';
import { createAnim, solvePose, writeBones, type Anim, type Hold } from './character/pose';
import { RigSkeleton } from './character/rig';
import { SUN_DIR } from './Atmosphere';
import { FRONT_LAYER, type Front, type GameRenderer } from './Renderer';
import { damp } from './math';

type Finish = Pick<GunState, 'skin' | 'tune'>;

/** Części, których manekin nie tworzy sam, tylko bierze od zawodników. */
export interface MannequinParts {
  material: Material;
  world: CollisionWorld;
  body(team: Team, variant: number): BufferGeometry;
  hold(id: ModelId): Hold;
  /** Nowa pula instancji modelu ze wspólną siatką. */
  gun(id: ModelId, cap: number): InstancedMesh;
  paint(id: ModelId, mesh: InstancedMesh, i: number, look: Finish): void;
}

const STAND = 1.8;
/** Nad dachami: nic nie zasłania słońca, a mapa światła jest tam pełna. */
const SPOT = new Vector3(0, 60, 0);
/** Kierunek od postaci do kamery: słońce świeci wtedy z przodu i z boku, jak lampa w studiu. */
const FACE = new Vector3(SUN_DIR.x, 0, SUN_DIR.z).normalize().applyAxisAngle(new Vector3(0, 1, 0), 1.05);
const FACE_YAW = Math.atan2(-FACE.x, -FACE.z);
const ONE = new Vector3(1, 1, 1);
const m = new Matrix4();
const q = new Quaternion();
const p = new Vector3();
const PORTRAIT = 112;

interface Lamp {
  /** Położenie względem postaci: w prawo od kamery, w górę, w stronę kamery. */
  at: [number, number, number];
  color: number;
  power: number;
}
/** Zimna kontra zza pleców i ciepłe wypełnienie od strony listy. */
const LAMPS: Lamp[] = [
  { at: [1.5, 2.3, -1.3], color: 0x9cc4ff, power: 9 },
  { at: [-1.9, 1.5, 1.6], color: 0xffd9a8, power: 2 },
];

export class Mannequin implements Front {
  private readonly camera = new PerspectiveCamera(20, 1, 0.5, 40);
  private readonly group = new Group();
  private readonly mesh: SkinnedMesh;
  private readonly skeleton = new RigSkeleton();
  private readonly veil: Mesh;
  private readonly guns = new Map<ModelId, InstancedMesh>();
  private readonly right = new Vector3().crossVectors(new Vector3(0, 1, 0), FACE);
  private anim: Anim | null = null;
  private who = '';
  private id: WeaponId | null = null;
  private drawAt = 0;
  private fade = 0;
  private now = 0;
  /** Środek postaci na ekranie w ułamku szerokości okna. */
  x = 0.81;

  constructor(private readonly gr: GameRenderer, private readonly parts: MannequinParts) {
    this.skeleton.computeBoneTexture();
    this.mesh = new SkinnedMesh(parts.body('CT', 0), parts.material);
    this.mesh.bind(this.skeleton, new Matrix4());
    this.mesh.matrixAutoUpdate = false;
    this.mesh.receiveShadow = true;
    this.mesh.boundingSphere = new Sphere(new Vector3(SPOT.x, SPOT.y + 0.9, SPOT.z), 1.6);
    const dim = new ShaderMaterial({
      transparent: true, depthWrite: false, toneMapped: false,
      uniforms: { uFade: { value: 0 }, uX: { value: 0.8 }, uAspect: { value: 1.7 } },
      vertexShader: 'varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4(position.xy, 0.9999, 1.0); }',
      // Tło gaśnie do ciemnej szarości, a za postacią zostaje słaba poświata, żeby ciemny mundur się od niego odcinał.
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform float uFade, uX, uAspect;
        void main() {
          vec2 d = (vUv - vec2(uX, 0.52)) * vec2(uAspect, 0.62);
          float glow = exp(-dot(d, d) * 9.0);
          gl_FragColor = vec4(mix(vec3(0.010, 0.011, 0.013), vec3(0.075, 0.078, 0.082), glow), uFade * mix(0.92, 0.87, glow));
        }`,
    });
    this.veil = new Mesh(new PlaneGeometry(2, 2), dim);
    this.veil.frustumCulled = false;
    this.group.add(this.veil, this.mesh);
    this.group.traverse((o) => o.layers.set(FRONT_LAYER));
    gr.scene.add(this.group);
    this.camera.layers.set(FRONT_LAYER);
  }

  get open(): boolean {
    return this.gr.front === this;
  }

  set open(on: boolean) {
    if (on === this.open) return;
    this.gr.front = on ? this : null;
    this.fade = 0;
    this.id = null;
  }

  /** Ustawia postać zawodnika z podaną rzeczą w rękach. */
  update(c: Combatant, item: WeaponId, dt: number): void {
    this.now += dt;
    this.fade = damp(this.fade, 1, 16, dt);
    this.wear(c.team, agentOf(c));
    this.pose(c, item, dt, -0.3, -0.5);
  }

  private wear(team: Team, variant: number): void {
    this.mesh.geometry = this.parts.body(team, variant);
    const key = `${team}${variant}`;
    if (key === this.who) return;
    this.who = key;
    this.anim = null;
  }

  private pose(c: Combatant, item: WeaponId, dt: number, turn: number, pitch: number): void {
    if (item !== this.id) {
      this.id = item;
      this.drawAt = this.now;
    }
    const yaw = FACE_YAW + turn;
    // Ten sam zawodnik, ale stoi spokojnie i trzyma wskazaną rzecz; prawdziwego stanu nic tu nie zmienia.
    const arms = Object.assign(Object.create(c.arms) as Combatant['arms'], {
      active: item, drawStart: this.drawAt, reloadEnd: 0, punch: { yaw: 0, pitch: 0 }, shots: 0, nadeState: 0, nadeThrownAt: -100, knifeSwing: -100, cockAt: 0, zoom: 0,
    });
    const body = Object.assign(Object.create(c.body) as Combatant['body'], { pos: SPOT, vel: p.set(0, 0, 0), duck: 0, onGround: true });
    const ghost = Object.assign(Object.create(c) as Combatant, { yaw, pitch, arms, body, planting: 0, defusing: 0 });
    const id = modelOf(item, c.loadout);
    const hold = this.parts.hold(id);
    const settle = this.anim === null;
    this.anim ??= createAnim(ghost);
    // Pierwsza klatka od razu w gotowej pozie, bez dojeżdżania.
    for (let i = settle ? 40 : 1; i > 0; i--) solvePose(this.anim, ghost, hold, SPOT, STAND, settle ? this.now + 1 : this.now, settle ? 0.05 : dt, this.parts.world);
    writeBones(this.anim.p, this.anim.q, SPOT, yaw, this.skeleton.boneMatrices as Float32Array);
    this.skeleton.dirty = true;
    this.arm(id, hold, yaw, item === 'knife' ? { skin: c.loadout.knifeSkin, tune: c.loadout.tune.knife ?? 0 } : isGun(item) ? freshGun(item, c.loadout) : { skin: 0, tune: 0 });
  }

  private arm(id: ModelId, hold: Hold, yaw: number, look: Finish): void {
    for (const g of this.guns.values()) g.visible = false;
    let gun = this.guns.get(id);
    if (!gun) {
      gun = this.parts.gun(id, 2);
      gun.castShadow = false;
      gun.layers.set(FRONT_LAYER);
      this.guns.set(id, gun);
      this.group.add(gun);
    }
    const a = this.anim!;
    gun.visible = a.weaponShown;
    gun.count = hold.dual ? 2 : 1;
    const put = (i: number, at: Vector3, rot: Quaternion): void => {
      q.setFromAxisAngle(UP, yaw);
      m.compose(p.copy(at).applyQuaternion(q).add(SPOT), q.multiply(rot), ONE);
      gun.setMatrixAt(i, m);
      this.parts.paint(id, gun, i, look);
    };
    put(0, a.wp, a.wq);
    if (hold.dual) put(1, a.wp2, a.wq2);
    gun.instanceMatrix.needsUpdate = true;
  }

  /** Kamera na całą sylwetkę: stopy tuż pod dolną krawędzią, jak w sklepie CS2. */
  private frame(): void {
    const { camera: c } = this;
    const { width: w, height: h } = this.gr.canvas;
    c.aspect = w / h;
    c.setViewOffset(w, h, (0.5 - this.x) * w, 0, w, h);
    this.look(5.75, 1.05, 0.93);
    const u = (this.veil.material as ShaderMaterial).uniforms;
    u.uFade.value = this.fade;
    u.uX.value = this.x;
    u.uAspect.value = c.aspect;
  }

  private look(dist: number, eye: number, target: number): void {
    const { camera: c } = this;
    c.position.copy(SPOT).addScaledVector(FACE, dist);
    c.position.y = SPOT.y + eye;
    c.lookAt(SPOT.x, SPOT.y + target, SPOT.z);
    c.updateMatrixWorld();
  }

  draw(r: WebGLRenderer, scene: Scene): void {
    this.frame();
    this.render(r, scene);
  }

  private render(r: WebGLRenderer, scene: Scene): void {
    // Dwa światła z puli błysków na chwilę stają się lampami; ich liczba w scenie się nie zmienia, więc shadery też nie.
    const used = this.gr.flashes.slice(0, LAMPS.length);
    const was = used.map((l) => ({ at: l.position.clone(), i: l.intensity, d: l.distance, c: l.color.getHex() }));
    used.forEach((l, i) => this.lamp(l, LAMPS[i]));
    r.render(scene, this.camera);
    used.forEach((l, i) => {
      l.position.copy(was[i].at);
      l.intensity = was[i].i;
      l.distance = was[i].d;
      l.color.setHex(was[i].c);
      l.updateMatrixWorld();
    });
  }

  private lamp(l: PointLight, { at: [x, y, z], color, power }: Lamp): void {
    l.position.copy(SPOT).addScaledVector(this.right, x).addScaledVector(FACE, z);
    l.position.y += y;
    l.color.setHex(color);
    l.intensity = power;
    l.distance = 9;
    l.updateMatrixWorld();
  }

  /** Portrety wszystkich strojów na przezroczystym tle, jeden raz przy wczytywaniu. */
  portraits(sample: Record<Team, Combatant>, url: (w: number, h: number, rgba: Uint8Array) => string): Record<Team, string[]> {
    const { renderer: r, scene } = this.gr;
    const big = PORTRAIT * 2;
    const rt = new WebGLRenderTarget(big, big, { samples: 4 });
    const px = new Uint8Array(big * big * 4);
    const out: Record<Team, string[]> = { T: [], CT: [] };
    const prev = r.getRenderTarget();
    this.veil.visible = false;
    this.camera.aspect = 1;
    this.camera.clearViewOffset();
    this.look(2.15, 1.72, 1.6);
    for (const t of ['T', 'CT'] as const)
      for (let v = 0; v < VARIANTS; v++) {
        this.wear(t, v);
        this.pose(sample[t], 'knife', 0.016, -0.42, 0);
        scene.updateMatrixWorld();
        r.setRenderTarget(rt);
        r.setClearColor(0x000000, 0);
        r.clear();
        this.render(r, scene);
        r.readRenderTargetPixels(rt, 0, 0, big, big, px);
        out[t].push(url(PORTRAIT, PORTRAIT, develop(px, big)));
      }
    r.setRenderTarget(prev);
    rt.dispose();
    this.veil.visible = true;
    this.anim = null;
    this.who = '';
    return out;
  }
}

const UP = new Vector3(0, 1, 0);

/** Obraz liniowy z karty: dwa razy mniejszy, odwrócony i z krzywą zbliżoną do tej z gry. */
function develop(px: Uint8Array, big: number): Uint8Array {
  const n = big / 2;
  const out = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      let a = 0;
      const rgb = [0, 0, 0];
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const i = ((big - 1 - (y * 2 + dy)) * big + x * 2 + dx) * 4;
        a += px[i + 3];
        for (let k = 0; k < 3; k++) rgb[k] += px[i + k];
      }
      const o = (y * n + x) * 4;
      if (a > 0) for (let k = 0; k < 3; k++) out[o + k] = 255 * Math.min(1, (rgb[k] / a) * 0.92) ** (1 / 2.2);
      out[o + 3] = a / 4;
    }
  return out;
}
