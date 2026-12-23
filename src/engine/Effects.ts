/** Efekty w stałych pulach: decale, cząsteczki, smugacze, łuski, dym, wybuchy i wstrząsy kamery. Zero alokacji GPU w trakcie gry. */
import {
  AdditiveBlending, Color, CylinderGeometry, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, InstancedMesh, Matrix4, Mesh,
  MeshBasicMaterial, MeshStandardMaterial, NormalBlending, PlaneGeometry, Quaternion, ShaderMaterial, Vector3, type Fog, type Scene, type Texture,
} from 'three';
import type { LightVolume } from '../map/LightVolume';
import type { MapDef } from '../map/MapData';
import { createDecalAtlas, createPuffTexture } from '../map/Textures';
import { SOLID_BULLET, createTrace, type SurfaceMat } from '../physics/CollisionWorld';
import type { Match } from '../state/Match';
import { GrenadeSystem, SMOKE_RADIUS } from '../weapons/Grenades';
import { SUN_DIR, type GameRenderer } from './Renderer';
import { clamp, lerp } from './math';

const rnd = (a: number, b: number): number => a + Math.random() * (b - a);

interface SpawnOpts {
  life: number;
  size: number;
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
}

const STRIDE = 20;

/** Pula billboardów w jednym draw callu. */
class Pool {
  readonly mesh: Mesh;
  n = 0;
  private readonly d: Float32Array;
  private readonly pos: InstancedBufferAttribute;
  private readonly size: InstancedBufferAttribute;
  private readonly color: InstancedBufferAttribute;
  private readonly streak: InstancedBufferAttribute;
  private readonly geo = new InstancedBufferGeometry();
  readonly material: ShaderMaterial;

  constructor(scene: Scene, readonly cap: number, map: Texture, additive: boolean, order: number, shade: number) {
    this.d = new Float32Array(cap * STRIDE);
    const quad = new PlaneGeometry(1, 1);
    this.geo.index = quad.index;
    this.geo.setAttribute('position', quad.getAttribute('position'));
    this.geo.setAttribute('uv', quad.getAttribute('uv'));
    const attr = (name: string, k: number): InstancedBufferAttribute => {
      const a = new InstancedBufferAttribute(new Float32Array(cap * k), k);
      a.setUsage(DynamicDrawUsage);
      this.geo.setAttribute(name, a);
      return a;
    };
    this.pos = attr('iPos', 3);
    this.size = attr('iSize', 2);
    this.color = attr('iColor', 4);
    this.streak = attr('iStreak', 3);
    const fog = scene.fog as Fog;
    this.material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: additive ? AdditiveBlending : NormalBlending,
      uniforms: {
        map: { value: map },
        uSun: { value: new Vector3() },
        uFogColor: { value: fog.color },
        uFog: { value: [fog.near, fog.far] },
        uShade: { value: shade },
      },
      vertexShader: `
        attribute vec3 iPos; attribute vec2 iSize; attribute vec4 iColor; attribute vec3 iStreak;
        uniform vec3 uSun; uniform vec2 uFog; uniform float uShade;
        varying vec2 vUv; varying vec4 vColor; varying float vFog; varying float vLit;
        void main() {
          vUv = uv;
          vec4 mv = viewMatrix * vec4(iPos, 1.0);
          vec2 c = position.xy;
          vLit = 1.0;
          if (dot(iStreak, iStreak) > 1e-6) {
            vec3 tail = (viewMatrix * vec4(iPos - iStreak, 1.0)).xyz;
            vec3 side = normalize(cross(mv.xyz - tail, mv.xyz) + 1e-6) * iSize.x;
            mv.xyz = mix(tail, mv.xyz, c.x + 0.5) + side * c.y;
          } else {
            float s = sin(iSize.y), k = cos(iSize.y);
            c = vec2(c.x * k - c.y * s, c.x * s + c.y * k);
            vLit = 1.0 + dot(c, uSun.xy) * uShade;
            mv.xy += c * iSize.x;
          }
          vColor = iColor;
          vColor.a *= smoothstep(0.12, 0.7, -mv.z);
          vFog = smoothstep(uFog.x, uFog.y, -mv.z);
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
  }

  update(dt: number): void {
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
      }
      const t = 1 - d[k + 6] / d[k + 7];
      const len = d[k + 18];
      this.write(
        i, d[k], d[k + 1], d[k + 2], d[k + 8] * lerp(1, d[k + 9], 1 - (1 - t) * (1 - t)), d[k + 16],
        d[k + 10], d[k + 11], d[k + 12], d[k + 13] * Math.min(1, (1 - t) * 1.6),
      );
      if (len > 0) {
        const sp = Math.hypot(d[k + 3], d[k + 4], d[k + 5]) || 1;
        const m = (len > 0.9 ? Math.min(len, sp * (d[k + 7] - d[k + 6])) : Math.min(len, sp * 0.03)) / sp;
        this.streak.setXYZ(i, d[k + 3] * m, d[k + 4] * m, d[k + 5] * m);
      } else this.streak.setXYZ(i, 0, 0, 0);
      i++;
    }
    this.commit(this.n);
  }

  write(i: number, x: number, y: number, z: number, size: number, rot: number, r: number, g: number, b: number, a: number): void {
    this.pos.setXYZ(i, x, y, z);
    this.size.setXY(i, size, rot);
    this.color.setXYZW(i, r, g, b, a);
  }

  commit(n: number): void {
    this.geo.instanceCount = n;
    this.mesh.visible = n > 0;
    if (!n) return;
    for (const [a, k] of [[this.pos, 3], [this.size, 2], [this.color, 4], [this.streak, 3]] as [InstancedBufferAttribute, number][]) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, n * k);
      a.needsUpdate = true;
    }
  }

  clear(): void {
    this.n = 0;
    this.commit(0);
  }
}

const DUST: Record<SurfaceMat, number> = {
  sand: 0xd8b983, concrete: 0xb9b2a4, brick: 0xb0785a, plaster: 0xe2d3b4, wood: 0xa87c4c, metal: 0x9a9a9a, tile: 0xcfc4ae, cloth: 0xb7a98a,
};
const col = (hex: number): Color => new Color(hex);
const C = {
  spark: col(0xffc46a).multiplyScalar(3.4),
  hot: col(0xfff1c8).multiplyScalar(4),
  fire: col(0xff8a2a).multiplyScalar(2.4),
  tracer: col(0xffdc96).multiplyScalar(2.6),
  smoke: col(0x4a443e),
  gun: col(0xc9c4ba),
  blood: col(0x8a1410),
  bloodDark: col(0x5c0c0a),
  water: col(0xd9dde0),
};
const DUST_C = Object.fromEntries(Object.entries(DUST).map(([k, v]) => [k, col(v)])) as Record<SurfaceMat, Color>;

const DECALS = 256;
const SHELLS = 40;
const PUFFS = 44;

const p = new Vector3();
const v = new Vector3();
const q = new Quaternion();
const q2 = new Quaternion();
const m = new Matrix4();
const s = new Vector3();
const FWD = new Vector3(0, 0, 1);
const tr = createTrace();

interface Shell {
  pos: Vector3;
  vel: Vector3;
  rot: Quaternion;
  axis: Vector3;
  spin: number;
  floor: number;
  life: number;
  scale: number;
  bounces: number;
}

export class Effects {
  private readonly alpha: Pool;
  private readonly glow: Pool;
  private readonly streaks: Pool;
  private readonly clouds: Pool;
  private readonly decals: InstancedMesh;
  private readonly cells: InstancedBufferAttribute;
  private decalI = 0;
  private decalN = 0;
  private readonly shellMesh: InstancedMesh;
  private readonly shells: Shell[] = [];
  private readonly puffs: { o: Vector3; r: number; w: number; a: number }[] = [];
  private readonly order: { i: number; d: number; x: number; y: number; z: number; r: number; a: number; w: number; l: number }[] = [];
  private trauma = 0;
  private time = 0;
  readonly shake = new Vector3();
  onShellBounce: ((pos: Vector3) => void) | null = null;

  constructor(
    private readonly gr: GameRenderer,
    private readonly map: MapDef,
    private readonly volume: LightVolume,
  ) {
    const soft = createPuffTexture('soft');
    const smoke = createPuffTexture('smoke');
    this.clouds = new Pool(gr.scene, PUFFS * 6, smoke, false, 4, 0.42);
    this.alpha = new Pool(gr.scene, 420, smoke, false, 5, 0.3);
    this.glow = new Pool(gr.scene, 160, createPuffTexture('flash'), true, 6, 0);
    this.streaks = new Pool(gr.scene, 420, soft, true, 7, 0);

    const g = new PlaneGeometry(1, 1);
    this.cells = new InstancedBufferAttribute(new Float32Array(DECALS * 3), 3);
    this.cells.setUsage(DynamicDrawUsage);
    g.setAttribute('aCell', this.cells);
    const mat = new MeshBasicMaterial({ map: createDecalAtlas(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 aCell;\nvarying float vShade;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvMapUv = uv * 0.5 + aCell.xy;\nvShade = aCell.z;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vShade;')
        .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= vShade;');
    };
    this.decals = new InstancedMesh(g, mat, DECALS);
    this.decals.instanceMatrix.setUsage(DynamicDrawUsage);
    this.decals.frustumCulled = false;
    this.decals.count = 0;
    this.decals.renderOrder = 2;
    gr.scene.add(this.decals);

    const brass = new MeshStandardMaterial({ color: 0xd9a441, metalness: 0.9, roughness: 0.32 });
    volume.patch(brass, true);
    this.shellMesh = new InstancedMesh(new CylinderGeometry(0.0055, 0.006, 0.032, 7), brass, SHELLS);
    this.shellMesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.shellMesh.frustumCulled = false;
    this.shellMesh.count = 0;
    gr.scene.add(this.shellMesh);

    // Kłęby dymu rozłożone równomiernie w kuli (spirala Fibonacciego), gęściej przy powierzchni.
    for (let i = 0; i < PUFFS; i++) {
      const t = (i + 0.5) / PUFFS;
      const y = 1 - 2 * t;
      const r = Math.sqrt(1 - y * y);
      const a = i * 2.39996;
      const k = i % 3 === 0 ? 0.32 : 0.72;
      this.puffs.push({ o: new Vector3(Math.cos(a) * r * k, y * k * 0.72, Math.sin(a) * r * k), r: rnd(0.95, 1.25), w: rnd(-0.22, 0.22), a: rnd(0, 6) });
    }
    for (let i = 0; i < PUFFS * 6; i++) this.order.push({ i, d: 0, x: 0, y: 0, z: 0, r: 0, a: 0, w: 0, l: 1 });
  }

  addShake(amount: number): void {
    this.trauma = Math.min(1.3, this.trauma + amount);
  }

  private light(x: number, z: number): number {
    return 0.42 + 0.58 * this.volume.sample(x, z).sky;
  }

  // --- decale ---------------------------------------------------------------

  private decal(pos: Vector3, n: Vector3, size: number, cx: number, cy: number, shade = 1): void {
    const i = this.decalI;
    this.decalI = (i + 1) % DECALS;
    this.decalN = Math.min(DECALS, this.decalN + 1);
    q.setFromUnitVectors(FWD, n);
    q2.setFromAxisAngle(FWD, Math.random() * 6.28);
    q.multiply(q2);
    m.compose(p.copy(pos).addScaledVector(n, 0.004 + (i % 8) * 0.0007), q, s.set(size, size, 1));
    this.decals.setMatrixAt(i, m);
    this.cells.setXYZ(i, cx, cy, shade * this.light(pos.x + n.x * 0.4, pos.z + n.z * 0.4));
    this.decals.count = this.decalN;
    this.decals.instanceMatrix.needsUpdate = true;
    this.cells.needsUpdate = true;
  }

  // --- trafienia ------------------------------------------------------------

  impact(pos: Vector3, n: Vector3, mat: SurfaceMat, exit: boolean): void {
    const far = this.gr.camera.position.distanceToSquared(pos) > 45 * 45;
    if (mat === 'metal') this.decal(pos, n, exit ? 0.15 : 0.12, 0, 0);
    else if (mat === 'wood') this.decal(pos, n, exit ? 0.2 : 0.15, 0.5, 0.5);
    else this.decal(pos, n, exit ? 0.22 : 0.17, 0, 0.5);
    const l = this.light(pos.x + n.x * 0.4, pos.z + n.z * 0.4);
    const dust = tmpC.copy(DUST_C[mat]).multiplyScalar(l);
    const metal = mat === 'metal';
    const puffs = far ? 2 : metal ? 2 : 5;
    for (let i = 0; i < puffs; i++) {
      v.copy(n).multiplyScalar(rnd(0.5, 2.4)).add(jitter(0.55));
      this.alpha.spawn(pos, v, { life: rnd(0.35, 0.85), size: rnd(0.07, 0.16), grow: rnd(3, 5), color: dust, alpha: metal ? 0.25 : 0.5, drag: 3.2, spin: rnd(-1, 1), grav: -0.12 });
    }
    const hard = metal ? 12 : mat === 'concrete' || mat === 'brick' || mat === 'tile' ? 5 : 1;
    for (let i = 0; i < (far ? 3 : hard); i++) {
      v.copy(n).multiplyScalar(rnd(1.5, 6)).add(jitter(metal ? 3.4 : 2.2));
      this.streaks.spawn(pos, v, { life: rnd(0.12, metal ? 0.42 : 0.24), size: 0.013, color: C.spark, alpha: 1, grav: 11, streak: 0.32 });
    }
    if (!far) {
      // Odłamki tynku i drzazgi.
      for (let i = 0; i < 4; i++) {
        v.copy(n).multiplyScalar(rnd(1, 3.2)).add(jitter(1.3));
        this.alpha.spawn(pos, v, { life: rnd(0.4, 0.8), size: rnd(0.012, 0.03), color: tmpC2.copy(dust).multiplyScalar(0.7), alpha: 1, grav: 10, spin: 8 });
      }
      if (metal) this.glow.spawn(pos, ZERO, { life: 0.06, size: 0.24, color: C.hot, alpha: 0.7 });
    }
  }

  blood(match: Match, pos: Vector3, dir: Vector3, head: boolean): void {
    for (let i = 0; i < (head ? 9 : 6); i++) {
      v.copy(dir).multiplyScalar(rnd(0.3, 2.2)).add(jitter(0.8));
      this.alpha.spawn(pos, v, { life: rnd(0.25, 0.55), size: rnd(0.05, 0.12), grow: rnd(2.2, 3.6), color: C.blood, alpha: 0.6, drag: 3.5, grav: 2, spin: rnd(-2, 2) });
    }
    for (let i = 0; i < (head ? 10 : 6); i++) {
      v.copy(dir).multiplyScalar(rnd(1, 4.5)).add(jitter(1.5));
      this.alpha.spawn(pos, v, { life: rnd(0.3, 0.6), size: rnd(0.012, 0.028), color: C.bloodDark, alpha: 1, grav: 10 });
    }
    p2.copy(pos).addScaledVector(dir, 2.6);
    p2.y -= 0.5;
    match.world.raycast(pos, p2, SOLID_BULLET, tr);
    if (tr.fraction < 1) this.decal(tr.end, tr.normal, rnd(0.35, 0.6) * (head ? 1.3 : 1), 0.5, 0);
  }

  death(match: Match, pos: Vector3): void {
    p2.copy(pos).setY(pos.y - 1);
    p.copy(pos).setY(pos.y + 0.4);
    match.world.raycast(p, p2, SOLID_BULLET, tr);
    if (tr.fraction < 1) this.decal(tr.end, tr.normal, rnd(0.8, 1.1), 0.5, 0, 0.8);
  }

  /** Smugacz lecący z prędkością ~230 m/s i błysk wylotowy. */
  shot(muzzle: Vector3, to: Vector3, own: boolean, silenced: boolean, big: boolean): void {
    v.copy(to).sub(muzzle);
    const dist = v.length();
    v.normalize();
    if (dist > 3 && (!silenced || Math.random() < 0.35)) {
      const sp = 230;
      p.copy(muzzle).addScaledVector(v, own ? 1.4 : 0.4);
      this.streaks.spawn(p, p2.copy(v).multiplyScalar(sp), { life: Math.max(0.012, (dist - 1.4) / sp), size: big ? 0.05 : own ? 0.022 : 0.032, color: C.tracer, alpha: own ? 0.75 : 1, streak: big ? 14 : 7 });
    }
    if (!silenced) {
      this.gr.flash(muzzle, big ? 26 : 15, big ? 13 : 9.5);
      if (!own) {
        this.glow.spawn(muzzle, ZERO, { life: 0.045, size: big ? 0.95 : rnd(0.4, 0.62), color: C.hot, alpha: 1 });
        this.glow.spawn(p.copy(muzzle).addScaledVector(v, 0.16), ZERO, { life: 0.04, size: big ? 0.6 : 0.3, color: C.fire, alpha: 1 });
      }
    }
    const l = this.light(muzzle.x, muzzle.z);
    for (let i = 0; i < (big ? 6 : 1); i++) {
      p2.copy(v).multiplyScalar(rnd(0.6, 2.4)).add(jitter(0.25));
      p2.y += 0.25;
      this.alpha.spawn(muzzle, p2, { life: rnd(0.35, 0.8), size: 0.06, grow: 5, color: tmpC.copy(C.gun).multiplyScalar(l), alpha: own ? 0.1 : 0.17, drag: 3.5, spin: rnd(-1, 1) });
    }
  }

  shell(pos: Vector3, right: Vector3, vel: Vector3, rifle: boolean, own: boolean): void {
    let sh: Shell;
    if (this.shells.length >= SHELLS) sh = this.shells.shift()!;
    else sh = { pos: new Vector3(), vel: new Vector3(), rot: new Quaternion(), axis: new Vector3(), spin: 0, floor: 0, life: 0, scale: 1, bounces: 0 };
    sh.pos.copy(pos);
    sh.vel.copy(right).multiplyScalar(rnd(1.6, 2.6)).add(vel);
    sh.vel.y += rnd(1.1, 2);
    sh.rot.setFromAxisAngle(FWD, 1.57);
    sh.axis.copy(jitter(1)).normalize();
    sh.spin = rnd(14, 30);
    sh.floor = this.map.groundAt(pos.x + right.x * 0.7, pos.z + right.z * 0.7) + 0.006;
    if (sh.floor > pos.y) sh.floor = pos.y - 1.5;
    sh.life = 5;
    sh.scale = (rifle ? 1.15 : 0.75) * (own ? 0.62 : 1);
    sh.bounces = 0;
    this.shells.push(sh);
  }

  explosion(pos: Vector3, big: boolean): void {
    const k = big ? 3.2 : 1;
    const l = this.light(pos.x, pos.z);
    p.copy(pos).setY(pos.y + 0.3 * k);
    const c = p.clone();
    this.gr.flash(p3.copy(c).setY(c.y + 0.6 * k), big ? 700 : 95, big ? 60 : 18, 0xffa040);
    this.glow.spawn(c, ZERO, { life: big ? 0.3 : 0.1, size: 4 * k, grow: 1.25, color: C.hot, alpha: 0.7 });
    for (let i = 0; i < (big ? 46 : 18); i++) {
      v.copy(jitter(1)).normalize().multiplyScalar(rnd(1, 7.5) * k);
      v.y = Math.abs(v.y) * (big ? 1.5 : 0.9);
      const hot = Math.random();
      this.streaks.spawn(p3.copy(c).addScaledVector(v, 0.03), v, { life: rnd(0.18, 0.46) * (big ? 2.2 : 1), size: rnd(0.8, 1.7) * k, grow: rnd(1.4, 2.1), color: tmpC.copy(C.fire).lerp(C.hot, hot * hot * 0.35).multiplyScalar(0.34), alpha: 0.85, drag: 5.5 });
    }
    for (let i = 0; i < (big ? 70 : 34); i++) {
      v.copy(jitter(1)).normalize().multiplyScalar(rnd(5, 19) * (big ? 1.8 : 1));
      v.y = Math.abs(v.y);
      this.streaks.spawn(c, v, { life: rnd(0.25, 0.8), size: 0.022 * (big ? 2 : 1), color: C.spark, alpha: 1, grav: 12, streak: 0.6, drag: 1.2, floor: pos.y + 0.02 });
    }
    for (let i = 0; i < (big ? 60 : 20); i++) {
      v.copy(jitter(1)).normalize().multiplyScalar(rnd(0.6, 3.4) * k);
      v.y = Math.abs(v.y) * (big ? 1.8 : 0.8) + 0.5;
      this.alpha.spawn(p3.copy(c).addScaledVector(v, 0.12), v, { life: rnd(1.1, 2.6) * (big ? 2.4 : 1), size: rnd(0.6, 1.15) * k, grow: rnd(2.4, 3.6), color: tmpC.copy(C.smoke).multiplyScalar(l * rnd(0.8, 1.6)), alpha: 0.5, drag: 2.4, spin: rnd(-0.6, 0.6), grav: -0.35 });
    }
    const ring = big ? 40 : 18;
    for (let i = 0; i < ring; i++) {
      const a = (i / ring) * 6.283;
      v.set(Math.cos(a), 0.12, Math.sin(a)).multiplyScalar(rnd(4.5, 7) * k);
      this.alpha.spawn(p3.copy(pos).setY(pos.y + 0.12), v, { life: rnd(0.5, 1.1) * (big ? 2 : 1), size: rnd(0.35, 0.6) * k, grow: 2.8, color: tmpC.copy(DUST_C.sand).multiplyScalar(l * 0.95), alpha: 0.42, drag: 4.5, spin: rnd(-1, 1) });
    }
    p2.copy(pos).setY(pos.y - 1);
    p.copy(pos).setY(pos.y + 0.3);
    const sm = this.map.collision;
    sm.raycast(p, p2, SOLID_BULLET, tr);
    if (tr.fraction < 1) this.decal(tr.end, tr.normal, big ? 7 : 2.1, 0.5, 0, 0.02);
    const d = this.gr.camera.position.distanceTo(pos);
    this.addShake(big ? clamp(1.5 - d / 70, 0.25, 1.3) : clamp(0.95 - d / 17, 0, 0.8));
  }

  flashbang(pos: Vector3): void {
    p.copy(pos).setY(pos.y + 0.15);
    const c = p.clone();
    this.gr.flash(c, 420, 30, 0xffffff);
    this.glow.spawn(c, ZERO, { life: 0.12, size: 5, color: tmpC.setRGB(6, 6, 6.6), alpha: 1 });
    for (let i = 0; i < 26; i++) {
      v.copy(jitter(1)).normalize().multiplyScalar(rnd(3, 11));
      this.streaks.spawn(c, v, { life: rnd(0.15, 0.4), size: 0.018, color: C.hot, alpha: 1, grav: 9, streak: 0.4 });
    }
    for (let i = 0; i < 8; i++) this.alpha.spawn(c, v.copy(jitter(0.9)), { life: rnd(0.6, 1.2), size: 0.35, grow: 2.6, color: C.water, alpha: 0.3, drag: 2, spin: rnd(-1, 1) });
  }

  smokePop(pos: Vector3): void {
    const l = this.light(pos.x, pos.z);
    for (let i = 0; i < 16; i++) {
      v.copy(jitter(1)).normalize().multiplyScalar(rnd(2, 5));
      v.y = Math.abs(v.y) * 0.6;
      this.alpha.spawn(pos, v, { life: rnd(0.5, 1), size: 0.4, grow: 3, color: tmpC.copy(C.water).multiplyScalar(l), alpha: 0.5, drag: 3, spin: rnd(-1, 1) });
    }
  }

  // --- aktualizacja ---------------------------------------------------------

  update(dt: number, match: Match | null): void {
    this.time += dt;
    const sun = v.copy(SUN_DIR).transformDirection(this.gr.camera.matrixWorldInverse);
    for (const pool of [this.alpha, this.clouds]) (pool.material.uniforms.uSun.value as Vector3).copy(sun);
    this.alpha.update(dt);
    this.glow.update(dt);
    this.streaks.update(dt);
    this.updateShells(dt);
    this.updateClouds(match);
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    const k = this.trauma * this.trauma * 0.05;
    const t = this.time * 34;
    this.shake.set(Math.sin(t * 1.13) + Math.sin(t * 2.3) * 0.5, Math.sin(t * 1.51 + 1) + Math.sin(t * 2.9) * 0.5, Math.sin(t * 0.97 + 2)).multiplyScalar(k);
  }

  private updateShells(dt: number): void {
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const sh = this.shells[i];
      sh.life -= dt;
      if (sh.life <= 0) {
        this.shells.splice(i, 1);
        continue;
      }
      if (sh.bounces < 3) {
        sh.vel.y -= 11 * dt;
        sh.pos.addScaledVector(sh.vel, dt);
        q.setFromAxisAngle(sh.axis, sh.spin * dt);
        sh.rot.premultiply(q);
        if (sh.pos.y < sh.floor) {
          sh.pos.y = sh.floor;
          sh.vel.set(sh.vel.x * 0.5, Math.abs(sh.vel.y) * 0.35, sh.vel.z * 0.5);
          sh.spin *= 0.5;
          if (sh.bounces === 0) this.onShellBounce?.(sh.pos);
          sh.bounces++;
          if (sh.bounces === 3) sh.rot.setFromAxisAngle(FWD, 1.57).premultiply(q.setFromAxisAngle(UP, Math.random() * 6));
        }
      }
    }
    for (let i = 0; i < this.shells.length; i++) {
      const sh = this.shells[i];
      this.shellMesh.setMatrixAt(i, m.compose(sh.pos, sh.rot, s.setScalar(sh.scale)));
    }
    this.shellMesh.count = this.shells.length;
    this.shellMesh.visible = this.shells.length > 0;
    this.shellMesh.instanceMatrix.needsUpdate = true;
  }

  private updateClouds(match: Match | null): void {
    const list = match ? match.grenades.smokes : [];
    let n = 0;
    const cam = this.gr.camera.position;
    for (let k = 0; k < list.length && k < 6; k++) {
      const sm = list[k];
      const now = match!.now;
      const sc = GrenadeSystem.smokeScale(sm, now);
      const fade = clamp((sm.end - now) / 2.5, 0, 1);
      const l = this.light(sm.pos.x, sm.pos.z);
      for (let i = 0; i < PUFFS; i++) {
        const pf = this.puffs[i];
        const o = this.order[n];
        const a = pf.w * 0.35 * this.time;
        const cs = Math.cos(a);
        const sn = Math.sin(a);
        const R = SMOKE_RADIUS * sc;
        const size = SMOKE_RADIUS * pf.r * (0.35 + 0.65 * sc);
        o.x = sm.pos.x + (pf.o.x * cs - pf.o.z * sn) * R;
        o.z = sm.pos.z + (pf.o.x * sn + pf.o.z * cs) * R;
        o.y = Math.max(sm.pos.y + size * 0.16, sm.pos.y + 1.45 * sc + pf.o.y * R);
        o.r = size;
        o.a = fade * 0.93;
        o.w = pf.a + this.time * pf.w;
        o.l = l * (0.8 + 0.2 * clamp((o.y - sm.pos.y) / 3, 0, 1));
        o.d = (o.x - cam.x) ** 2 + (o.y - cam.y) ** 2 + (o.z - cam.z) ** 2;
        n++;
      }
    }
    if (n) {
      for (let i = n; i < this.order.length; i++) this.order[i].d = -1;
      this.order.sort((a, b) => b.d - a.d);
      for (let i = 0; i < n; i++) {
        const o = this.order[i];
        this.clouds.write(i, o.x, o.y, o.z, o.r, o.w, 0.75 * o.l, 0.74 * o.l, 0.72 * o.l, o.a);
      }
    }
    this.clouds.commit(n);
  }

  clear(): void {
    this.alpha.clear();
    this.glow.clear();
    this.streaks.clear();
    this.shells.length = 0;
    this.decalI = this.decalN = 0;
    this.decals.count = 0;
    this.trauma = 0;
  }
}

const p2 = new Vector3();
const p3 = new Vector3();
const j = new Vector3();
const ZERO = new Vector3();
const UP = new Vector3(0, 1, 0);
const tmpC = new Color();
const tmpC2 = new Color();
function jitter(k: number): Vector3 {
  return j.set(rnd(-k, k), rnd(-k, k), rnd(-k, k));
}
