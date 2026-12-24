/** Efekty w stałych pulach: ślady, cząsteczki, smugacze, łuski, wybuchy i wstrząsy kamery; dym i ogień rysują osobne klasy. Zero alokacji GPU w trakcie gry. */
import {
  AdditiveBlending, Color, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, InstancedMesh, Matrix4, Mesh,
  MeshLambertMaterial, NormalBlending, PlaneGeometry, Quaternion, ShaderMaterial, Vector3, type Scene, type Texture,
} from 'three';
import type { LightVolume } from '../map/LightVolume';
import type { MapDef } from '../map/MapData';
import { SOLID_BULLET, SOLID_SIGHT, createTrace, type SurfaceMat } from '../physics/CollisionWorld';
import { BLAST_REACH, BLAST_SPEED, type WavePoint } from '../state/Blast';
import type { Combatant } from '../state/Combatant';
import type { Match } from '../state/Match';
import type { Fire } from '../weapons/Fire';
import type { GunDef } from '../weapons/WeaponDefs';
import { FOG_COLOR, FOG_GLSL } from './Atmosphere';
import { FireRenderer, cellHash } from './FireRenderer';
import { CELL, DECAL, createDecals, createParticleAtlas } from './FxTextures';
import { Litter } from './Litter';
import { SUN_DIR, type GameRenderer } from './Renderer';
import { SMOKE_SIGMA, SmokeRenderer } from './SmokeRenderer';
import { clamp, lerp } from './math';

const rnd = (a: number, b: number): number => a + Math.random() * (b - a);
const pick = (a: readonly number[]): number => a[Math.floor(Math.random() * a.length)];
/** Ułamek światła, który dociera do oka z danego punktu przez dym. */
type Haze = ((x: number, y: number, z: number) => number) | null;

interface SpawnOpts {
  life: number;
  size: number;
  /** Pole atlasu cząsteczek. */
  cell: number;
  grow?: number;
  color: Color;
  alpha: number;
  grav?: number;
  drag?: number;
  /** Długość smugi wzdłuż prędkości; 0 = zwykły billboard. */
  streak?: number;
  spin?: number;
  /** Odbicie od podłoża na tej wysokości. */
  floor?: number;
  /** Stygnięcie: z wiekiem kolor schodzi w pomarańcz i czerwień. */
  cool?: number;
  /** Ułamek życia, przez który cząsteczka się pojawia. */
  fade?: number;
}

const STRIDE = 24;

/** Pula billboardów w jednym draw callu. */
class Pool {
  readonly mesh: Mesh;
  n = 0;
  private readonly d: Float32Array;
  private readonly pos: InstancedBufferAttribute;
  private readonly size: InstancedBufferAttribute;
  private readonly color: InstancedBufferAttribute;
  private readonly streak: InstancedBufferAttribute;
  private readonly all: [InstancedBufferAttribute, number][];
  private readonly geo = new InstancedBufferGeometry();
  readonly material: ShaderMaterial;
  private warm = true;

  constructor(scene: Scene, readonly cap: number, map: Texture, private readonly additive: boolean, order: number, shade: number) {
    this.d = new Float32Array(cap * STRIDE);
    const quad = new PlaneGeometry(1, 1);
    this.geo.index = quad.index;
    this.geo.setAttribute('position', quad.getAttribute('position'));
    const attr = (name: string, k: number): InstancedBufferAttribute => {
      const a = new InstancedBufferAttribute(new Float32Array(cap * k), k);
      a.setUsage(DynamicDrawUsage);
      this.geo.setAttribute(name, a);
      return a;
    };
    this.pos = attr('iPos', 3);
    this.size = attr('iSize', 3);
    this.color = attr('iColor', 4);
    this.streak = attr('iStreak', 3);
    this.all = [[this.pos, 3], [this.size, 3], [this.color, 4], [this.streak, 3]];
    this.material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: additive ? AdditiveBlending : NormalBlending,
      uniforms: {
        map: { value: map },
        uSun: { value: new Vector3() },
        uFogColor: { value: FOG_COLOR },
        uShade: { value: shade },
      },
      vertexShader: `
        attribute vec3 iPos; attribute vec3 iSize; attribute vec4 iColor; attribute vec3 iStreak;
        uniform vec3 uSun; uniform float uShade;
        varying vec2 vUv; varying vec4 vColor; varying float vFog; varying float vLit;
        ${FOG_GLSL}
        void main() {
          vec2 c = position.xy;
          vUv = (vec2(mod(iSize.z, 4.0), floor(iSize.z / 4.0)) + 0.5 + c * 0.97) * 0.25;
          vec4 mv = viewMatrix * vec4(iPos, 1.0);
          vLit = 1.0;
          if (dot(iStreak, iStreak) > 1e-6) {
            vec3 tail = (viewMatrix * vec4(iPos - iStreak, 1.0)).xyz;
            vec3 side = normalize(cross(mv.xyz - tail, mv.xyz) + 1e-6);
            // Smuga nigdy nie jest cieńsza niż piksel, inaczej z daleka miga.
            side *= max(iSize.x, -mv.z * 0.0011);
            mv.xyz = mix(tail, mv.xyz, c.x + 0.5) + side * c.y;
          } else {
            float s = sin(iSize.y), k = cos(iSize.y);
            c = vec2(c.x * k - c.y * s, c.x * s + c.y * k);
            vLit = 1.0 + dot(c, uSun.xy) * uShade;
            mv.xy += c * iSize.x;
          }
          vColor = iColor;
          vColor.a *= smoothstep(0.12, 0.7, -mv.z);
          vFog = fogAt(-mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D map; uniform vec3 uFogColor;
        varying vec2 vUv; varying vec4 vColor; varying float vFog; varying float vLit;
        void main() {
          vec4 t = texture2D(map, vUv);
          float a = t.a * vColor.a;
          if (a < 0.004) discard;
          vec3 col = vColor.rgb * t.rgb * vLit;
          // Brzeg kuli ognia to już sadza. Półprzezroczysty pomarańcz na tle nieba robił się różowy.
          ${additive ? '' : 'col = mix(col, vec3(0.075, 0.062, 0.052), smoothstep(0.12, 0.5, vColor.r - vColor.b * 1.6) * (1.0 - smoothstep(0.5, 1.0, t.a)));'}
          ${additive ? 'a *= 1.0 - vFog;' : 'col = mix(col, uFogColor, vFog);'}
          gl_FragColor = vec4(col, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new Mesh(this.geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = order;
    scene.add(this.mesh);
  }

  spawn(p: Vector3, v: Vector3, o: SpawnOpts): void {
    let i = this.n;
    if (i >= this.cap) i = Math.floor(Math.random() * this.cap);
    else this.n++;
    const d = this.d;
    const k = i * STRIDE;
    d[k] = p.x; d[k + 1] = p.y; d[k + 2] = p.z;
    d[k + 3] = v.x; d[k + 4] = v.y; d[k + 5] = v.z;
    d[k + 6] = o.life; d[k + 7] = o.life;
    d[k + 8] = o.size; d[k + 9] = o.grow ?? 1;
    d[k + 10] = o.color.r; d[k + 11] = o.color.g; d[k + 12] = o.color.b; d[k + 13] = o.alpha;
    d[k + 14] = o.grav ?? 0; d[k + 15] = o.drag ?? 0;
    d[k + 16] = Math.random() * 6.28; d[k + 17] = o.spin ?? 0;
    d[k + 18] = o.streak ?? 0; d[k + 19] = o.floor ?? -1000;
    d[k + 20] = o.cell; d[k + 21] = o.cool ?? 0; d[k + 22] = o.fade ?? 0;
  }

  update(dt: number, haze: Haze): void {
    const d = this.d;
    for (let i = 0; i < this.n; ) {
      const k = i * STRIDE;
      d[k + 6] -= dt;
      if (d[k + 6] <= 0) {
        this.n--;
        if (i !== this.n) d.copyWithin(k, this.n * STRIDE, (this.n + 1) * STRIDE);
        continue;
      }
      const drag = Math.exp(-d[k + 15] * dt);
      d[k + 4] -= d[k + 14] * dt;
      d[k + 3] *= drag; d[k + 4] *= drag; d[k + 5] *= drag;
      d[k] += d[k + 3] * dt; d[k + 1] += d[k + 4] * dt; d[k + 2] += d[k + 5] * dt;
      d[k + 16] += d[k + 17] * dt;
      if (d[k + 1] < d[k + 19]) {
        d[k + 1] = d[k + 19];
        d[k + 4] = Math.abs(d[k + 4]) * 0.35;
        d[k + 3] *= 0.6; d[k + 5] *= 0.6;
        d[k + 17] *= 0.4;
      }
      const t = 1 - d[k + 6] / d[k + 7];
      const len = d[k + 18];
      const cool = d[k + 21] * t;
      // Ogień, który zasłania tło, stygnie w ciemną sadzę. Sama czerwień na niebie robiła się różowa.
      const soot = this.additive ? 0 : Math.min(1, cool * 1.7) ** 1.5;
      const fade = d[k + 22];
      let a = d[k + 13] * Math.min(1, (1 - t) * 1.6);
      if (fade > 0 && t < fade) a *= t / fade;
      if (haze) a *= haze(d[k], d[k + 1], d[k + 2]);
      this.pos.setXYZ(i, d[k], d[k + 1], d[k + 2]);
      this.size.setXYZ(i, d[k + 8] * lerp(1, d[k + 9], 1 - (1 - t) * (1 - t)), d[k + 16], d[k + 20]);
      this.color.setXYZW(i, lerp(d[k + 10] * (1 - cool * 0.45), 0.085, soot), lerp(d[k + 11] * (1 - cool * 0.6), 0.07, soot), lerp(d[k + 12] * (1 - Math.min(1, cool * 1.5)), 0.06, soot), a);
      if (len > 0) {
        const sp = Math.hypot(d[k + 3], d[k + 4], d[k + 5]) || 1;
        const m = (len > 0.9 ? Math.min(len, sp * (d[k + 7] - d[k + 6])) : Math.min(len, sp * 0.03)) / sp;
        this.streak.setXYZ(i, d[k + 3] * m, d[k + 4] * m, d[k + 5] * m);
      } else this.streak.setXYZ(i, 0, 0, 0);
      i++;
    }
    this.commit(this.n);
  }

  private commit(n: number): void {
    this.geo.instanceCount = n;
    // Pierwsza klatka rysuje pustą pulę, żeby shader skompilował się podczas wczytywania.
    this.mesh.visible = n > 0 || this.warm;
    this.warm = false;
    if (!n) return;
    for (const [a, k] of this.all) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * k);
      a.needsUpdate = true;
    }
  }

  clear(): void {
    this.n = 0;
    this.geo.instanceCount = 0;
    this.mesh.visible = false;
  }
}

const DUST: Record<SurfaceMat, number> = {
  // Pył w powietrzu jest bledszy niż powierzchnia, z której się wzbił.
  sand: 0xe0cda9, concrete: 0xc4beb2, brick: 0xd8c5a2, plaster: 0xe6dcc6, wood: 0xb4946c, metal: 0x9a9a9a, tile: 0xd8d0c0, cloth: 0xc4b89c,
};
/** Ile kurzu podnosi but na danym podłożu. */
const KICK: Partial<Record<SurfaceMat, number>> = { sand: 1, plaster: 0.45, brick: 0.4, concrete: 0.35, tile: 0.25 };
const col = (hex: number): Color => new Color(hex);
const C = {
  spark: col(0xffb85a).multiplyScalar(5),
  hot: col(0xffedc0).multiplyScalar(5),
  muzzle: col(0xffc878).multiplyScalar(3.4),
  fire: col(0xffb45a).multiplyScalar(2.6),
  /** Kula ognia bomby — kryjąca, więc na tle nieba zostaje pomarańczowa. */
  fireball: col(0xffa658).multiplyScalar(1.5),
  tracer: col(0xffd48a).multiplyScalar(3.4),
  smoke: col(0x3a3530),
  soot: col(0x2a2622),
  gun: col(0xc9c4ba),
  blood: col(0x8a120e),
  bloodDark: col(0x560908),
  pale: col(0xd9dde0),
  ember: col(0xff8a30).multiplyScalar(4),
  white: col(0xffffff).multiplyScalar(7),
  arc: col(0x6ea8ff).multiplyScalar(6),
  arcCore: col(0xd8e8ff).multiplyScalar(7),
};
const DUST_C = Object.fromEntries(Object.entries(DUST).map(([k, v]) => [k, col(v)])) as Record<SurfaceMat, Color>;

const DECALS = 320;

const p = new Vector3();
const v = new Vector3();
const q = new Quaternion();
const q2 = new Quaternion();
const m = new Matrix4();
const s = new Vector3();
const FWD = new Vector3(0, 0, 1);
const tr = createTrace();

/** Mnożniki barwy mosiądzu dla łusek. */
/** Wybuch bomby rozłożony na etapy: błysk, kula ognia, słup dymu. */
interface Blast {
  pos: Vector3;
  age: number;
  stage: number;
  /** Ściana pyłu biegnąca z falą uderzeniową i pierwszy punkt, do którego jeszcze nie doszła. */
  wave: readonly WavePoint[];
  next: number;
  felt: boolean;
}

export class Effects {
  private readonly alpha: Pool;
  private readonly glow: Pool;
  private readonly streaks: Pool;
  readonly smoke: SmokeRenderer;
  private readonly fire: FireRenderer;
  private readonly decals: InstancedMesh;
  private readonly cells: InstancedBufferAttribute;
  private decalI = 0;
  private decalN = 0;
  readonly litter: Litter;
  /** Fala uderzeniowa właśnie minęła kamerę; siła 0–1. */
  onWave: ((k: number) => void) | null = null;
  private readonly blasts: Blast[] = [];
  /** Ile komórek danego ognia ma już osmalenie. */
  private readonly charred = new Map<number, number>();
  private emit = 0;
  /** Rozgrzane lufy: ciepło 0..1 i chwila ostatniego strzału. */
  private readonly heat = new Map<Combatant, { k: number; at: number; puff: number }>();
  private trauma = 0;
  private time = 0;
  private match: Match | null = null;
  readonly shake = new Vector3();

  constructor(
    private readonly gr: GameRenderer,
    private readonly map: MapDef,
    private readonly volume: LightVolume,
  ) {
    const atlas = createParticleAtlas();
    this.litter = new Litter(gr.scene, map.collision, volume);
    this.smoke = new SmokeRenderer(gr.scene, map.collision, volume, gr.flashes);
    this.fire = new FireRenderer(gr.scene, this.smoke.noise);
    this.alpha = new Pool(gr.scene, 620, atlas, false, 6, 0.32);
    this.glow = new Pool(gr.scene, 200, atlas, true, 7, 0);
    this.streaks = new Pool(gr.scene, 420, atlas, true, 8, 0);

    const g = new PlaneGeometry(1, 1);
    this.cells = new InstancedBufferAttribute(new Float32Array(DECALS * 3), 3);
    this.cells.setUsage(DynamicDrawUsage);
    g.setAttribute('aCell', this.cells);
    const mat = new MeshLambertMaterial({ map: createDecals(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    volume.patch(mat, true);
    const lit = mat.onBeforeCompile.bind(mat);
    mat.onBeforeCompile = (sh, r) => {
      lit(sh, r);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aCell;\nvarying float vFade;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = (uv * 0.98 + 0.01) * 0.25 + aCell.xy;\nvFade = aCell.z;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vFade;')
        .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= vFade;');
    };
    mat.customProgramCacheKey = () => 'decal';
    this.decals = new InstancedMesh(g, mat, DECALS);
    this.decals.instanceMatrix.setUsage(DynamicDrawUsage);
    this.decals.frustumCulled = false;
    this.decals.receiveShadow = true;
    this.decals.count = 0;
    this.decals.renderOrder = 2;
    gr.scene.add(this.decals);

  }

  addShake(amount: number): void {
    this.trauma = Math.min(1.3, this.trauma + amount);
  }

  private light(x: number, z: number): number {
    return 0.42 + 0.58 * this.volume.sample(x, z).sky;
  }

  /** Barwa światła w punkcie: ciepłe słońce albo chłodniejszy cień. Mnoży kolory pyłu i dymu. */
  private tint(x: number, y: number, z: number, out: Color): Color {
    const l = this.light(x, z);
    o.set(x, y, z);
    return this.map.collision.clear(o, hz.copy(o).addScaledVector(SUN_DIR, 40), SOLID_SIGHT) ? out.setRGB(1.28 * l, 1.12 * l, 0.86 * l) : out.setRGB(0.66 * l, 0.65 * l, 0.66 * l);
  }

  // --- ślady ----------------------------------------------------------------

  private decal(pos: Vector3, n: Vector3, size: number, cell: number, alpha = 1): void {
    const i = this.decalI;
    this.decalI = (i + 1) % DECALS;
    this.decalN = Math.min(DECALS, this.decalN + 1);
    q.setFromUnitVectors(FWD, n);
    q2.setFromAxisAngle(FWD, Math.random() * 6.28);
    q.multiply(q2);
    m.compose(p.copy(pos).addScaledVector(n, 0.004 + (i % 8) * 0.0007), q, s.set(size, size, 1));
    this.decals.setMatrixAt(i, m);
    this.cells.setXYZ(i, (cell % 4) / 4, (cell >> 2) / 4, alpha);
    this.decals.count = this.decalN;
    this.decals.instanceMatrix.needsUpdate = true;
    this.cells.needsUpdate = true;
  }

  // --- trafienia ------------------------------------------------------------

  impact(pos: Vector3, n: Vector3, mat: SurfaceMat, exit: boolean): void {
    const far = this.gr.camera.position.distanceToSquared(pos) > 45 * 45;
    const metal = mat === 'metal';
    const wood = mat === 'wood';
    this.decal(pos, n, (metal ? 0.16 : wood ? 0.24 : 0.18) * rnd(0.85, 1.15) * (exit ? 1.35 : 1), pick(metal ? DECAL.metal : wood ? DECAL.wood : DECAL.stone));
    const dust = this.tint(pos.x + n.x * 0.2, pos.y + n.y * 0.2, pos.z + n.z * 0.2, tmpC).multiply(DUST_C[mat]);
    // Szybki stożek pyłu i wolny obłok, który zostaje przy ścianie.
    const cone = far ? 1 : metal ? 1 : 4;
    for (let i = 0; i < cone; i++) {
      v.copy(n).multiplyScalar(rnd(2.2, 5.5)).add(jitter(0.7));
      this.alpha.spawn(pos, v, { life: rnd(0.22, 0.45), size: rnd(0.05, 0.1), grow: rnd(3.5, 6), cell: pick(CELL.puff), color: dust, alpha: metal ? 0.2 : 0.6, drag: 7, spin: rnd(-1, 1) });
    }
    for (let i = 0; i < (far ? 1 : metal ? 1 : 3); i++) {
      v.copy(n).multiplyScalar(rnd(0.2, 0.9)).add(jitter(0.3));
      this.alpha.spawn(pos, v, { life: rnd(0.7, 1.5), size: rnd(0.12, 0.2), grow: rnd(2.5, 4), cell: pick(CELL.puff), color: dust, alpha: metal ? 0.14 : 0.3, drag: 2.4, spin: rnd(-0.6, 0.6), grav: -0.1, fade: 0.08 });
    }
    if (mat === 'sand' && !far) {
      const up = Math.max(0.35, n.y);
      for (let i = 0; i < 5; i++) {
        v.copy(n).multiplyScalar(rnd(2.6, 6.2) * up).add(jitter(0.35));
        this.alpha.spawn(pos, v, { life: rnd(0.3, 0.6), size: rnd(0.05, 0.09), grow: rnd(2.6, 4.4), cell: pick(CELL.puff), color: dust, alpha: 0.75, drag: 3.4, grav: 6, spin: rnd(-1, 1) });
      }
      for (let i = 0; i < 9; i++) {
        v.copy(n).multiplyScalar(rnd(1.8, 5) * up).add(jitter(0.9));
        this.alpha.spawn(pos, v, { life: rnd(0.4, 0.8), size: rnd(0.008, 0.02), cell: pick(CELL.chip), color: tmpC2.copy(dust).multiplyScalar(rnd(0.6, 0.9)), alpha: 1, grav: 9.8, spin: rnd(-9, 9), floor: pos.y - 0.01 });
      }
    }
    const sparks = metal ? (far ? 5 : 13) : mat === 'concrete' || mat === 'brick' || mat === 'tile' ? 3 : 0;
    for (let i = 0; i < sparks; i++) {
      v.copy(n).multiplyScalar(rnd(1.5, 7)).add(jitter(metal ? 3.6 : 2.2));
      this.streaks.spawn(pos, v, { life: rnd(0.1, metal ? 0.42 : 0.2), size: 0.012, cell: CELL.soft, color: C.spark, alpha: 1, grav: 12, streak: 0.36, cool: 0.8 });
    }
    if (metal) this.glow.spawn(p2.copy(pos).addScaledVector(n, 0.03), ZERO, { life: 0.05, size: rnd(0.22, 0.34), cell: pick(CELL.star), color: C.muzzle, alpha: 0.8 });
    if (far || metal) return;
    // Odłamki tynku albo drzazgi spadające na ziemię.
    const floor = this.map.groundAt(pos.x + n.x * 0.5, pos.z + n.z * 0.5) + 0.01;
    for (let i = 0; i < 6; i++) {
      v.copy(n).multiplyScalar(rnd(1, 3.6)).add(jitter(1.3));
      this.alpha.spawn(pos, v, {
        life: rnd(0.5, 1.1), size: wood ? rnd(0.04, 0.1) : rnd(0.014, 0.036), cell: wood ? CELL.splinter : pick(CELL.chip), color: tmpC2.copy(dust).multiplyScalar(rnd(0.6, 0.95)),
        alpha: 1, grav: 10, spin: rnd(-12, 12), floor: floor < pos.y ? floor : -1000,
      });
    }
  }

  /** Kula ześlizguje się po hełmie: snop iskier zamiast samej krwi. */
  helmet(pos: Vector3): void {
    this.glow.spawn(pos, ZERO, { life: 0.05, size: 0.3, cell: pick(CELL.star), color: C.muzzle, alpha: 0.9 });
    for (let i = 0; i < 9; i++) this.streaks.spawn(pos, v.copy(jitter(3.6)).setY(rnd(0.5, 4)), { life: rnd(0.12, 0.34), size: 0.011, cell: CELL.soft, color: C.spark, alpha: 1, grav: 12, streak: 0.3, cool: 0.8 });
  }

  blood(match: Match, pos: Vector3, dir: Vector3, head: boolean): void {
    const l = this.light(pos.x, pos.z);
    const mist = tmpC.copy(C.blood).multiplyScalar(0.5 + 0.7 * l);
    for (let i = 0; i < (head ? 7 : 4); i++) {
      v.copy(dir).multiplyScalar(rnd(0.3, 2.6)).add(jitter(0.6));
      this.alpha.spawn(pos, v, { life: rnd(0.22, 0.5), size: rnd(0.08, 0.16), grow: rnd(2.2, 3.8), cell: CELL.mist, color: mist, alpha: 0.75, drag: 4.5, grav: 1.4, spin: rnd(-2, 2) });
    }
    for (let i = 0; i < (head ? 3 : 2); i++) this.alpha.spawn(pos, v.copy(dir).multiplyScalar(rnd(0.2, 0.9)).add(jitter(0.25)), { life: rnd(0.25, 0.45), size: 0.12, grow: 2.6, cell: pick(CELL.puff), color: mist, alpha: 0.5, drag: 4 });
    const dark = tmpC2.copy(C.bloodDark).multiplyScalar(0.5 + 0.7 * l);
    for (let i = 0; i < (head ? 11 : 6); i++) {
      v.copy(dir).multiplyScalar(rnd(1, 5)).add(jitter(1.4));
      this.alpha.spawn(pos, v, { life: rnd(0.3, 0.6), size: rnd(0.012, 0.03), cell: CELL.soft, color: dark, alpha: 1, grav: 10 });
    }
    // Plama na ścianie za trafionym i krople na podłodze.
    p2.copy(pos).addScaledVector(dir, 3);
    p2.y -= 0.35;
    match.world.raycast(pos, p2, SOLID_BULLET, tr);
    if (tr.fraction < 1) this.decal(tr.end, tr.normal, rnd(0.45, 0.8) * (head ? 1.35 : 1) * (1 - tr.fraction * 0.3), pick(DECAL.blood), 1 - tr.fraction * 0.45);
    if (Math.random() < 0.5) {
      p3.copy(pos).addScaledVector(dir, rnd(0.2, 0.9));
      p2.copy(p3).setY(p3.y - 2.2);
      match.world.raycast(p3, p2, SOLID_BULLET, tr);
      if (tr.fraction < 1 && !tr.startSolid) this.decal(tr.end, tr.normal, rnd(0.25, 0.5), pick(DECAL.blood), 0.85);
    }
  }

  death(match: Match, pos: Vector3): void {
    p2.copy(pos).setY(pos.y - 1);
    p.copy(pos).setY(pos.y + 0.4);
    match.world.raycast(p, p2, SOLID_BULLET, tr);
    if (tr.fraction < 1) this.decal(tr.end, tr.normal, rnd(1.1, 1.5), DECAL.pool);
  }

  /** Błysk wylotowy i smugacz (~230 m/s). Smugacz leci co kilka strzałów, a broń z tłumikiem nie zostawia go wcale. */
  shot(muzzle: Vector3, to: Vector3, own: boolean, def: GunDef, shots: number, pellets?: readonly Vector3[]): void {
    if (def.kind === 'taser') return this.arc(muzzle, to, own, muzzle.distanceTo(to) < (def.range ?? 5) - 0.6);
    const big = def.kind === 'sniper' || def.kind === 'shotgun';
    const silenced = def.silenced ?? false;
    v.copy(to).sub(muzzle);
    const dist = v.length();
    v.normalize();
    const every = def.kind === 'sniper' ? 1 : own ? 4 : 3;
    if (dist > 4 && !silenced && !pellets && shots % every === 0) this.tracer(muzzle, v, dist, own, def.kind === 'sniper');
    if (pellets && !own) for (let i = 0; i < pellets.length; i += 4) {
      v.copy(pellets[i]).sub(muzzle);
      const d = v.length();
      if (d > 4) this.tracer(muzzle, v.normalize(), d, false, false);
    }
    v.copy(to).sub(muzzle).normalize();
    if (!silenced) {
      this.gr.flash(muzzle, big ? 9 : rnd(3.5, 5.5), big ? 11 : 7.5);
      if (!own) {
        const k = big ? 1.7 : def.kind === 'pistol' || def.kind === 'smg' ? 0.75 : 1;
        this.glow.spawn(muzzle, ZERO, { life: 0.05, size: rnd(0.4, 0.62) * k, cell: pick(CELL.star), color: C.muzzle, alpha: 1 });
        this.glow.spawn(p.copy(muzzle).addScaledVector(v, 0.05 * k), ZERO, { life: 0.055, size: rnd(0.6, 0.85) * k, cell: CELL.glare, color: C.fire, alpha: 0.55 });
        // Struga płomienia wzdłuż lufy — z boku błysk jest wydłużony.
        this.glow.spawn(p.copy(muzzle).addScaledVector(v, 0.24 * k), p2.copy(v).multiplyScalar(4), { life: 0.045, size: 0.17 * k, cell: CELL.jet, color: C.muzzle, alpha: 1, streak: 0.34 * k });
      }
    }
    const l = this.light(muzzle.x, muzzle.z);
    const wisps = big ? 6 : silenced ? 2 : 1;
    for (let i = 0; i < wisps; i++) {
      p2.copy(v).multiplyScalar(rnd(0.6, 2.8)).add(jitter(0.25));
      p2.y += 0.25;
      this.alpha.spawn(muzzle, p2, { life: rnd(0.35, 0.9), size: 0.06, grow: 5.5, cell: pick(CELL.puff), color: tmpC.copy(C.gun).multiplyScalar(l), alpha: own ? 0.09 : 0.17, drag: 3.5, spin: rnd(-1, 1) });
    }
  }

  /** Wyładowanie paralizatora: poszarpany łuk od wylotu do celu zamiast ognia i dymu. */
  private arc(from: Vector3, to: Vector3, own: boolean, hit: boolean): void {
    v.copy(to).sub(from);
    const len = v.length();
    const n = Math.max(3, Math.round(len / 0.24));
    for (let strand = 0; strand < 3; strand++) {
      p.copy(from);
      const life = 0.045 + strand * 0.035;
      for (let i = 1; i <= n; i++) {
        // Odchylenie rośnie ku środkowi łuku; oba końce są przypięte.
        const k = i / n;
        p2.copy(from).addScaledVector(v, k).add(jitter(0.13 * Math.sin(Math.PI * k) * Math.min(1, len / 2)));
        p3.copy(p2).sub(p);
        const seg = p3.length();
        this.streaks.spawn(p2, p3.divideScalar(0.03), { life, size: strand ? 0.005 : 0.009, cell: CELL.soft, color: strand ? C.arc : C.arcCore, alpha: hit ? 1 : 1.1 - k, streak: Math.min(0.89, seg), drag: 9 });
        p.copy(p2);
      }
    }
    this.gr.flash(from, 4, 6, 0x7fb4ff);
    if (!own) this.glow.spawn(from, ZERO, { life: 0.07, size: 0.42, cell: pick(CELL.star), color: C.arc, alpha: 1 });
    if (!hit) return;
    this.glow.spawn(to, ZERO, { life: 0.06, size: 0.3, cell: pick(CELL.star), color: C.arc, alpha: 0.9 });
    this.sparks(to, 7, 2.4);
  }

  /** Porażony przeciwnik: iskry skaczące po ciele i niebieski odblask. */
  shock(pos: Vector3): void {
    this.gr.flash(pos, 7, 6, 0x7fb4ff);
    for (let i = 0; i < 4; i++) {
      p3.copy(pos).add(jitter(0.42));
      p3.y -= rnd(0, 0.5);
      this.glow.spawn(p3, ZERO, { life: rnd(0.05, 0.28), size: rnd(0.16, 0.4), cell: pick(CELL.star), color: C.arc, alpha: 1, fade: rnd(0, 0.7) });
      this.sparks(p3, 8, 3.2);
    }
  }

  private sparks(pos: Vector3, n: number, speed: number): void {
    for (let i = 0; i < n; i++) {
      v.copy(jitter(1)).normalize().multiplyScalar(rnd(0.5, speed));
      this.streaks.spawn(pos, v, { life: rnd(0.08, 0.34), size: 0.009, cell: CELL.soft, color: i % 3 ? C.arc : C.arcCore, alpha: 1, grav: 7, streak: 0.12, drag: 1.5 });
    }
  }

  /** Udawany strzał granatu pozorującego: drobny błysk i kłębek dymu. */
  decoyPop(pos: Vector3): void {
    const c = p3.copy(pos).setY(pos.y + 0.1);
    this.gr.flash(c, 2.2, 5);
    this.glow.spawn(c, ZERO, { life: 0.05, size: rnd(0.26, 0.4), cell: pick(CELL.star), color: C.muzzle, alpha: 1 });
    this.glow.spawn(c, ZERO, { life: 0.05, size: 0.5, cell: CELL.glare, color: C.fire, alpha: 0.4 });
    const l = this.light(pos.x, pos.z);
    for (let i = 0; i < 4; i++) {
      p2.set(rnd(-0.35, 0.35), rnd(0.4, 1.3), rnd(-0.35, 0.35));
      this.alpha.spawn(c, p2, { life: rnd(0.6, 1.2), size: 0.13, grow: 4, cell: pick(CELL.puff), color: tmpC.copy(C.gun).multiplyScalar(l * rnd(0.55, 0.9)), alpha: 0.42, drag: 2.6, spin: rnd(-1, 1) });
    }
    for (let i = 0; i < 3; i++) this.streaks.spawn(c, v.copy(jitter(2.4)).setY(rnd(0.6, 2.4)), { life: rnd(0.08, 0.2), size: 0.009, cell: CELL.soft, color: C.spark, alpha: 1, grav: 10, streak: 0.12, cool: 0.8 });
  }

  private tracer(from: Vector3, dir: Vector3, dist: number, own: boolean, big: boolean): void {
    const sp = 230;
    p.copy(from).addScaledVector(dir, own ? 1.6 : 0.5);
    this.streaks.spawn(p, p2.copy(dir).multiplyScalar(sp), {
      life: Math.max(0.012, (dist - 1.6) / sp), size: big ? 0.03 : own ? 0.012 : 0.02, cell: CELL.soft, color: C.tracer, alpha: own ? 0.4 : 0.9, streak: big ? 12 : 6,
    });
  }

  /** Rozgrzewa lufę; po serii sączy się z niej dym. */
  warmBarrel(who: Combatant, def: GunDef, now: number): void {
    if (def.kind === 'taser') return;
    let h = this.heat.get(who);
    if (!h) this.heat.set(who, (h = { k: 0, at: 0, puff: 0 }));
    h.k = Math.min(1, h.k + (def.kind === 'sniper' || def.kind === 'shotgun' ? 0.62 : def.slot === 'secondary' ? 0.11 : 0.085));
    h.at = now;
  }

  /** Smużki z luf zaraz po serii. `muzzleOf` zwraca `null`, gdy lufy nie widać. */
  smoulder(dt: number, now: number, muzzleOf: (c: Combatant) => Vector3 | null): void {
    for (const [who, h] of this.heat) {
      h.k -= dt * 0.34;
      if (h.k <= 0 || !who.alive) {
        this.heat.delete(who);
        continue;
      }
      h.puff -= dt;
      if (h.k < 0.22 || now - h.at < 0.13 || h.puff > 0) continue;
      h.puff = 0.035;
      const at = muzzleOf(who);
      if (!at || at.distanceToSquared(this.gr.camera.position) > 14 * 14) continue;
      const l = this.light(at.x, at.z);
      v.set(rnd(-0.05, 0.05) + Math.sin(now * 2.3) * 0.05, rnd(0.28, 0.5), rnd(-0.05, 0.05));
      this.alpha.spawn(at, v, { life: rnd(0.6, 1.3), size: 0.018, grow: rnd(6, 10), cell: pick(CELL.puff), color: tmpC.copy(C.gun).multiplyScalar(l), alpha: 0.42 * h.k, drag: 0.7, spin: rnd(-1.5, 1.5), fade: 0.12 });
    }
  }

  /** Kurz spod butów; na twardym podłożu ledwo widoczny. */
  step(pos: Vector3, mat: SurfaceMat, speed: number): void {
    const k = KICK[mat];
    if (!k || this.gr.camera.position.distanceToSquared(pos) > 32 * 32) return;
    const dust = this.tint(pos.x, pos.y + 0.3, pos.z, tmpC).multiply(DUST_C[mat]).multiplyScalar(1.12);
    for (let i = 0; i < 3; i++) {
      p.copy(pos).add(jitter(0.12)).setY(pos.y + 0.05);
      this.alpha.spawn(p, v.set(rnd(-0.35, 0.35), rnd(0.12, 0.4), rnd(-0.35, 0.35)), { life: rnd(0.45, 0.95), size: rnd(0.1, 0.17), grow: rnd(2.8, 4.4), cell: pick(CELL.puff), color: dust, alpha: 0.34 * k * Math.min(1.4, speed), drag: 2.6, spin: rnd(-0.8, 0.8), fade: 0.1 });
    }
  }

  /** Lądowanie ze skoku rozrzuca kurz na boki. */
  thud(pos: Vector3, mat: SurfaceMat, speed: number): void {
    const k = KICK[mat];
    if (!k || speed < 3.4) return;
    const dust = this.tint(pos.x, pos.y + 0.3, pos.z, tmpC).multiply(DUST_C[mat]).multiplyScalar(0.92);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * 6.283 + rnd(-0.3, 0.3);
      p.copy(pos).setY(pos.y + 0.05);
      this.alpha.spawn(p, v.set(Math.cos(a), 0.14, Math.sin(a)).multiplyScalar(rnd(0.9, 1.9)), { life: rnd(0.4, 0.9), size: rnd(0.1, 0.17), grow: 3.4, cell: pick(CELL.puff), color: dust, alpha: 0.2 * k * Math.min(1.5, speed / 5), drag: 3.6, spin: rnd(-1, 1), fade: 0.06 });
    }
  }

  // --- wybuchy --------------------------------------------------------------

  explosion(pos: Vector3, big: boolean, wave: readonly WavePoint[] = []): void {
    const d = this.gr.camera.position.distanceTo(pos);
    this.addShake(big ? clamp(1.2 - d / 60, 0.2, 1) : clamp(0.95 - d / 17, 0, 0.8));
    p2.copy(pos).setY(pos.y - 1);
    p.copy(pos).setY(pos.y + 0.3);
    this.map.collision.raycast(p, p2, SOLID_BULLET, tr);
    if (tr.fraction < 1) this.decal(tr.end, tr.normal, big ? 9 : 2.8, pick(DECAL.scorch));
    if (big) {
      this.blasts.push({ pos: pos.clone(), age: 0, stage: 0, wave, next: 0, felt: false });
      return;
    }
    const l = this.tint(pos.x, pos.y + 0.8, pos.z, tint);
    const c = p3.copy(pos).setY(pos.y + 0.3);
    this.gr.flash(p.copy(c).setY(c.y + 0.6), 95, 18, 0xffa040);
    this.glow.spawn(c, ZERO, { life: 0.07, size: 4.2, cell: CELL.glare, color: C.hot, alpha: 1 });
    this.glow.spawn(c, ZERO, { life: 0.09, size: 2.4, grow: 1.5, cell: pick(CELL.star), color: C.hot, alpha: 0.9 });
    // Ogień granatu to ułamek sekundy: kłęby zapalają się i od razu gasną w sadzę.
    for (let i = 0; i < 14; i++) {
      v.copy(jitter(1)).normalize().multiplyScalar(rnd(3, 12));
      v.y = Math.abs(v.y) * 0.9 + 0.5;
      const o = { life: rnd(0.12, 0.3), size: rnd(0.8, 1.5), grow: 2.1, cell: pick(CELL.fire), drag: 7, cool: 1, spin: rnd(-3, 3) };
      if (i % 3) this.alpha.spawn(c, v, { ...o, color: C.fireball, alpha: 0.9 });
      else this.glow.spawn(c, v, { ...o, color: C.fire, alpha: 0.7 });
    }
    this.debris(c, pos.y, 34, 1);
    // Ciemny dym wystrzeliwuje szybko, gwałtownie hamuje i powoli się rozwiewa.
    for (let i = 0; i < 26; i++) {
      v.copy(jitter(1)).normalize().multiplyScalar(rnd(3, 15));
      v.y = Math.abs(v.y) * 1.1 + 0.8;
      const k = rnd(0.7, 2.6);
      this.alpha.spawn(c, v, { life: rnd(0.8, 1.9), size: rnd(1, 1.7), grow: rnd(2, 2.9), cell: pick(CELL.puff), color: tmpC.copy(C.smoke).multiply(l).multiplyScalar(k), alpha: 0.72, drag: 4.8, spin: rnd(-0.7, 0.7), grav: -0.5, fade: 0.03 });
    }
    // Ziemia wyrwana spod granatu: strugi piachu, które lecą w górę i opadają.
    const soil = tmpC.copy(DUST_C.sand).multiply(l).multiplyScalar(0.62);
    for (let i = 0; i < 9; i++) {
      const a = rnd(0, 6.283), tilt = rnd(0.15, 0.6), up = rnd(7, 12.5);
      for (let j = 0; j < 4; j++) {
        const s = up * (1 - j * 0.17);
        v.set(Math.cos(a) * tilt * s, s, Math.sin(a) * tilt * s);
        this.alpha.spawn(c, v, { life: rnd(0.55, 1.05), size: rnd(0.16, 0.3) * (1 + j * 0.35), grow: 3, cell: pick(CELL.puff), color: soil, alpha: 0.6 - j * 0.08, drag: 1.9, spin: rnd(-2, 2), grav: 11, fade: 0.04 });
      }
    }
    this.dustRing(pos, 22, 1.25, l);
  }

  /** Iskry i odłamki z wybuchu. */
  private debris(c: Vector3, floor: number, n: number, k: number): void {
    for (let i = 0; i < n; i++) {
      v.copy(jitter(1)).normalize().multiplyScalar(rnd(6, 20) * k);
      v.y = Math.abs(v.y);
      this.streaks.spawn(c, v, { life: rnd(0.2, 0.75), size: 0.02 * k, cell: CELL.soft, color: C.spark, alpha: 1, grav: 13, streak: 0.6, drag: 1.4, floor: floor + 0.02, cool: 0.7 });
    }
    for (let i = 0; i < n * 0.6; i++) {
      v.copy(jitter(1)).normalize().multiplyScalar(rnd(3, 11) * k);
      v.y = Math.abs(v.y) + 2;
      this.alpha.spawn(c, v, { life: rnd(0.8, 1.7), size: rnd(0.03, 0.08) * k, cell: pick(CELL.chip), color: C.soot, alpha: 1, grav: 13, drag: 0.6, floor: floor + 0.02, spin: rnd(-14, 14) });
    }
  }

  private dustRing(pos: Vector3, n: number, k: number, l: Color): void {
    const dust = tmpC.copy(DUST_C.sand).multiply(l).multiplyScalar(0.9);
    p.copy(pos).setY(pos.y + 0.12 * k);
    for (let i = 0; i < n; i++) {
      const a = ((i + Math.random()) / n) * 6.283;
      v.set(Math.cos(a), 0.09, Math.sin(a)).multiplyScalar(rnd(6, 11) * k);
      this.alpha.spawn(p, v, { life: rnd(0.6, 1.4) * Math.sqrt(k), size: rnd(0.35, 0.6) * k, grow: 3, cell: pick(CELL.puff), color: dust, alpha: 0.42, drag: 4.2, spin: rnd(-1, 1), fade: 0.05 });
    }
  }

  /** Czoło fali idzie po korytarzach i wzbija pył; gdy mija gracza, trzęsie kamerą i szumi mu w uszach. */
  private runWave(b: Blast): void {
    const front = b.age * BLAST_SPEED;
    const { position: eye } = this.gr.camera;
    for (; b.next < b.wave.length && b.wave[b.next].path <= front; b.next++) {
      const { pos, dx, dz, path } = b.wave[b.next];
      const k = 1 - path / BLAST_REACH;
      if (!b.felt && Math.hypot(eye.x - pos.x, eye.z - pos.z) < 2.6 && Math.abs(eye.y - pos.y) < 3) {
        b.felt = true;
        this.addShake(0.25 + 0.7 * k);
        this.onWave?.(k);
      }
      // Tuż przy bombie i tak widać tylko ogień.
      if (path < 5) continue;
      const dust = tmpC.copy(DUST_C.sand).multiply(this.tint(pos.x, pos.y + 1, pos.z, tint)).multiplyScalar(rnd(0.75, 0.95));
      for (let i = 0; i < 3; i++) {
        p.set(pos.x + rnd(-1, 1), pos.y + 0.3 + i * rnd(0.7, 1), pos.z + rnd(-1, 1));
        const s = rnd(8, 13) * (0.6 + 0.4 * k);
        v.set(dx * s, 0.3 + i * 0.5, dz * s);
        this.alpha.spawn(p, v, { life: rnd(0.6, 1.25), size: rnd(1.1, 1.9), grow: 2.5, cell: pick(CELL.puff), color: dust, alpha: (0.72 - i * 0.14) * (0.45 + 0.55 * k), drag: 3.2, spin: rnd(-1, 1), fade: 0.05 });
      }
    }
  }

  private updateBlasts(dt: number): void {
    for (let i = this.blasts.length - 1; i >= 0; i--) {
      const b = this.blasts[i];
      const l = this.tint(b.pos.x, b.pos.y + 3, b.pos.z, tint);
      if (b.stage === 0) {
        b.stage = 1;
        const c = p3.copy(b.pos).setY(b.pos.y + 1.2);
        this.gr.flash(p.copy(c).setY(c.y + 2), 1100, 85, 0xffb060);
        this.glow.spawn(c, ZERO, { life: 0.16, size: 36, cell: CELL.glare, color: C.white, alpha: 1 });
        for (let k = 0; k < 52; k++) {
          v.copy(jitter(1)).normalize().multiplyScalar(rnd(6, 42));
          v.y = Math.abs(v.y) * 1.3 + 2;
          const o = { life: rnd(0.4, 1), size: rnd(3.4, 7.2), grow: 2.4, cell: pick(CELL.fire), drag: 4.4, cool: 1, spin: rnd(-1.6, 1.6), grav: -2.5 };
          if (k % 4) this.alpha.spawn(c, v, { ...o, color: C.fireball, alpha: 0.9 });
          else this.glow.spawn(c, v, { ...o, life: rnd(0.14, 0.3), color: C.fire, alpha: 0.3 });
        }
        this.debris(c, b.pos.y, 60, 1.9);
        this.dustRing(b.pos, 38, 2.6, l);
      } else if (b.stage === 1 && b.age > 0.12) {
        // Druga fala: ciemny dym zwija się wokół stygnącej kuli.
        b.stage = 2;
        const c = p3.copy(b.pos).setY(b.pos.y + 1.4);
        for (let k = 0; k < 64; k++) {
          v.copy(jitter(1)).normalize().multiplyScalar(rnd(4, 30));
          v.y = Math.abs(v.y) * 1.5 + 2;
          this.alpha.spawn(c, v, { life: rnd(2.4, 5.5), size: rnd(2.6, 4.8), grow: rnd(2, 3), cell: pick(CELL.puff), color: tmpC.copy(C.smoke).multiply(l).multiplyScalar(rnd(0.7, 2.4)), alpha: 0.78, drag: 3.3, spin: rnd(-0.4, 0.4), grav: -0.9, fade: 0.05 });
        }
        this.gr.flash(p.copy(c).setY(c.y + 2), 400, 50, 0xff8030);
      } else if (b.stage === 2 && b.age > 0.5) {
        b.stage = 3;
        for (let k = 0; k < 26; k++) {
          p.copy(b.pos).add(jitter(2.4)).setY(b.pos.y + rnd(1, 7));
          v.set(rnd(-1.4, 1.4), rnd(6, 14), rnd(-1.4, 1.4));
          this.alpha.spawn(p, v, { life: rnd(3, 6), size: rnd(3, 5), grow: 2.3, cell: pick(CELL.puff), color: tmpC.copy(C.smoke).multiply(l).multiplyScalar(rnd(1.1, 2.6)), alpha: 0.6, drag: 1.1, spin: rnd(-0.3, 0.3), fade: 0.1 });
        }
      }
      b.age += dt;
      this.runWave(b);
      if (b.age > 1 && b.next >= b.wave.length) this.blasts.splice(i, 1);
    }
  }

  flashbang(pos: Vector3): void {
    const c = p3.copy(pos).setY(pos.y + 0.15);
    this.gr.flash(c, 420, 30, 0xffffff);
    this.glow.spawn(c, ZERO, { life: 0.1, size: 6, cell: CELL.glare, color: C.white, alpha: 1 });
    this.glow.spawn(c, ZERO, { life: 0.07, size: 2.6, cell: pick(CELL.star), color: C.white, alpha: 1 });
    for (let i = 0; i < 24; i++) {
      v.copy(jitter(1)).normalize().multiplyScalar(rnd(4, 13));
      this.streaks.spawn(c, v, { life: rnd(0.12, 0.38), size: 0.014, cell: CELL.soft, color: C.hot, alpha: 1, grav: 9, streak: 0.4, drag: 2 });
    }
    const l = this.light(pos.x, pos.z);
    for (let i = 0; i < 9; i++) this.alpha.spawn(c, v.copy(jitter(1.8)), { life: rnd(0.7, 1.6), size: 0.35, grow: 3, cell: pick(CELL.puff), color: tmpC.copy(C.pale).multiplyScalar(l), alpha: 0.38, drag: 3, spin: rnd(-1, 1) });
  }

  smokePop(pos: Vector3): void {
    const l = this.light(pos.x, pos.z);
    for (let i = 0; i < 12; i++) {
      v.copy(jitter(1)).normalize().multiplyScalar(rnd(2, 5));
      v.y = Math.abs(v.y) * 0.6;
      this.alpha.spawn(pos, v, { life: rnd(0.3, 0.6), size: 0.35, grow: 3, cell: pick(CELL.puff), color: tmpC.copy(C.pale).multiplyScalar(l * 0.85), alpha: 0.5, drag: 4, spin: rnd(-1, 1) });
    }
  }

  // --- ogień ----------------------------------------------------------------

  /** Rozbicie butelki: szkło, rozbryzg płonącej benzyny. */
  ignite(pos: Vector3): void {
    this.gr.flash(p.copy(pos).setY(pos.y + 0.7), 60, 12, 0xff9040);
    for (let i = 0; i < 9; i++) {
      v.copy(jitter(1)).normalize().multiplyScalar(rnd(2, 6));
      v.y = Math.abs(v.y) * 0.7;
      this.glow.spawn(p.copy(pos).setY(pos.y + 0.2), v, { life: rnd(0.18, 0.4), size: rnd(0.5, 1), grow: 2.2, cell: pick(CELL.fire), color: C.fire, alpha: 0.8, drag: 4, cool: 1, spin: rnd(-2, 2) });
    }
    this.glass(pos);
  }

  /** Butelka pękła w powietrzu albo w dymie. */
  fizzle(pos: Vector3): void {
    this.glass(pos);
    for (let i = 0; i < 5; i++) this.glow.spawn(pos, v.copy(jitter(1.5)), { life: rnd(0.1, 0.25), size: 0.4, grow: 1.6, cell: pick(CELL.fire), color: C.fire, alpha: 0.6, drag: 3, cool: 1 });
  }

  private glass(pos: Vector3): void {
    for (let i = 0; i < 12; i++) {
      v.copy(jitter(1)).normalize().multiplyScalar(rnd(1.5, 5));
      v.y = Math.abs(v.y) + 0.6;
      this.alpha.spawn(p.copy(pos).setY(pos.y + 0.08), v, { life: rnd(0.4, 0.9), size: rnd(0.015, 0.045), cell: pick(CELL.chip), color: tmpC.setRGB(0.62, 0.8, 0.6), alpha: 0.8, grav: 10, spin: rnd(-15, 15), floor: pos.y - 0.02 });
    }
  }

  /** Ogień zniknął z symulacji; zduszony dymem dogasa z kłębem pary. */
  douse(match: Match, id: number, pos: Vector3, smothered: boolean): void {
    this.charred.delete(id);
    const f = this.burning.get(id);
    this.burning.delete(id);
    if (!f || !smothered) return;
    this.fire.smother(f, match.now);
    const l = this.light(pos.x, pos.z);
    for (let i = 0; i < 10; i++) {
      p.copy(pos).add(jitter(2)).setY(pos.y + 0.2);
      this.alpha.spawn(p, v.set(rnd(-0.3, 0.3), rnd(0.6, 1.6), rnd(-0.3, 0.3)), { life: rnd(0.8, 1.6), size: 0.6, grow: 2.4, cell: pick(CELL.puff), color: tmpC.copy(C.gun).multiplyScalar(l * 0.8), alpha: 0.35, drag: 1, fade: 0.15 });
    }
  }
  private readonly burning = new Map<number, Fire>();

  private updateFire(dt: number, match: Match | null, haze: Haze): void {
    const fires = match ? match.grenades.fires : NO_FIRES;
    this.fire.update(dt, fires, match?.now ?? 0, haze);
    if (!match || !fires.length) return;
    let near: Fire | null = null;
    let best = 60 * 60;
    this.emit += dt;
    for (const f of fires) {
      this.burning.set(f.id, f);
      // Osmalenie pojawia się pod komórkami w miarę rozlewania.
      let done = this.charred.get(f.id) ?? 0;
      for (; done < f.cells.length; done++) {
        const c = f.cells[done];
        if (cellHash(c.x, c.z, 5) < 0.3) this.decal(p2.set(c.x, c.y, c.z), UP, rnd(1.8, 2.8), pick(DECAL.burn), 0.6);
      }
      this.charred.set(f.id, done);
      const d = f.pos.distanceToSquared(this.gr.camera.position);
      if (d < best) {
        best = d;
        near = f;
      }
    }
    if (this.emit > 0.05) {
      this.emit = 0;
      for (const f of fires) {
        if (!f.cells.length || f.end - match.now < 0.6) continue;
        const c = f.cells[Math.floor(Math.random() * f.cells.length)];
        const l = this.light(c.x, c.z);
        if (Math.random() < 0.55) {
          p.set(c.x, c.y + rnd(0.7, 1.3), c.z);
          this.alpha.spawn(p, v.set(rnd(-0.25, 0.25), rnd(1.1, 2), rnd(-0.25, 0.25)), { life: rnd(1, 2), size: rnd(0.45, 0.8), grow: 2.6, cell: pick(CELL.puff), color: tmpC.copy(C.soot).multiplyScalar(l * 1.4), alpha: 0.3, drag: 0.5, spin: rnd(-0.6, 0.6), fade: 0.25 });
        }
        p.set(c.x, c.y + rnd(0.2, 0.8), c.z);
        this.streaks.spawn(p, v.set(rnd(-0.7, 0.7), rnd(1.6, 3.6), rnd(-0.7, 0.7)), { life: rnd(0.4, 1), size: 0.014, cell: CELL.soft, color: C.ember, alpha: 1, grav: -1, streak: 0.12, drag: 0.8, cool: 0.6 });
      }
    }
    if (near) {
      // Migotanie: jedno światło z puli stoi nad najbliższym ogniskiem, chyba że właśnie coś mocniej błysnęło.
      const t = this.time;
      const k = clamp((match.now - near.start) / 0.4, 0, 1) * clamp((near.end - match.now) / 0.8, 0, 1);
      const want = (15 + 3.4 * Math.sin(t * 13.1) + 2.6 * Math.sin(t * 23.7 + 1) + 1.8 * Math.sin(t * 41)) * k;
      const lamp = this.gr.flashes[0];
      if (lamp.intensity < want) {
        lamp.position.set(near.pos.x + 0.25 * Math.sin(t * 7), near.pos.y + 1.1, near.pos.z + 0.25 * Math.cos(t * 9));
        lamp.color.setHex(0xff8a38);
        lamp.distance = 11;
        lamp.intensity = want;
      }
    }
  }

  // --- aktualizacja ---------------------------------------------------------

  private readonly haze = (x: number, y: number, z: number): number => {
    const gr = this.match!.grenades;
    return Math.exp(-SMOKE_SIGMA * gr.smokeThickness(this.gr.camera.position, hz.set(x, y, z), 2));
  };

  update(dt: number, match: Match | null): void {
    this.time += dt;
    this.match = match;
    const haze = match && match.grenades.smokes.length ? this.haze : null;
    (this.alpha.material.uniforms.uSun.value as Vector3).copy(SUN_DIR).transformDirection(this.gr.camera.matrixWorldInverse);
    this.updateBlasts(dt);
    this.updateFire(dt, match, haze);
    this.alpha.update(dt, haze);
    this.glow.update(dt, haze);
    this.streaks.update(dt, haze);
    if (match) this.litter.update(dt, match.now);
    this.smoke.update(dt, match, this.gr.camera);
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    const k = this.trauma * this.trauma * 0.05;
    const t = this.time * 34;
    this.shake.set(Math.sin(t * 1.13) + Math.sin(t * 2.3) * 0.5, Math.sin(t * 1.51 + 1) + Math.sin(t * 2.9) * 0.5, Math.sin(t * 0.97 + 2)).multiplyScalar(k);
  }

  clear(): void {
    this.alpha.clear();
    this.glow.clear();
    this.streaks.clear();
    this.smoke.clear();
    this.fire.clear();
    this.burning.clear();
    this.charred.clear();
    this.blasts.length = 0;
    this.litter.clear();
    this.heat.clear();
    this.decalI = this.decalN = 0;
    this.decals.count = 0;
    this.trauma = 0;
  }
}

const p2 = new Vector3();
const p3 = new Vector3();
const j = new Vector3();
const hz = new Vector3();
const ZERO = new Vector3();
const UP = new Vector3(0, 1, 0);
const NO_FIRES: readonly Fire[] = [];
const o = new Vector3();
const tint = new Color();
const tmpC = new Color();
const tmpC2 = new Color();
function jitter(k: number): Vector3 {
  return j.set(rnd(-k, k), rnd(-k, k), rnd(-k, k));
}
