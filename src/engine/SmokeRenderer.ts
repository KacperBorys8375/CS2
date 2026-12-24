/**
 * Dym wolumetryczny. Każdy granat to instancjonowane „łupiny” — wycinki sfer wokół kamery rysowane od najdalszej,
 * które próbkują gęstość i światło z małej tekstury 3D. Łupiny przechodzą zwykły test głębi, więc dym sam układa się
 * wokół ścian i postaci, a liczba warstw kończy się tam, gdzie i tak nic już nie widać.
 */
import {
  Color, Data3DTexture, InstancedBufferGeometry, LinearFilter, Mesh, NormalBlending, PlaneGeometry, RGBAFormat, RepeatWrapping, ShaderMaterial, 
  Vector3, Vector4, type PerspectiveCamera, type PointLight, type Scene,
} from 'three';
import type { LightVolume } from '../map/LightVolume';
import { SOLID_SIGHT, type CollisionWorld } from '../physics/CollisionWorld';
import type { Match } from '../state/Match';
import { SMOKE_CELL, SMOKE_NX, SMOKE_NY, SMOKE_NZ, holeRadius, type SmokeHole, type SmokeVolume } from '../weapons/SmokeVolume';
import { FOG_COLOR, FOG_GLSL } from './Atmosphere';
import { SUN_DIR } from './Renderer';
import { Rng, clamp } from './math';

const MAX_SMOKES = 6;
const MAX_SHELLS = 28;
const SPACING = 0.36;
const MAX_HOLES = 8;
/** Pochłanianie na metr gęstego dymu. */
export const SMOKE_SIGMA = 3.4;
/** Za taką warstwą dymu nic już nie prześwituje. */
const HIDDEN = 1.9;
const COUNT = SMOKE_NX * SMOKE_NY * SMOKE_NZ;
/** Tyle promieni słońca na klatkę — reszta komórek poczeka. */
const SUN_RAYS = 90;
const NO_HOLES: SmokeHole[] = [];

const p = new Vector3();
const u = new Vector3();
const c4 = new Vector4();

interface Slot {
  mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  data: Uint8Array;
  tex: Data3DTexture;
  smoke: SmokeVolume | null;
  version: number;
  /** Gęstość wygładzona w czasie (symulacja odświeża ją skokowo). */
  shown: Float32Array;
  /** Czy komórka jest w słońcu (0/1), światło w dymie i otoczenia. */
  sunlit: Uint8Array;
  sun: Float32Array;
  amb: Float32Array;
  rays: number;
  lit: number;
  settled: boolean;
  /** Najdalsza odległość, z której dym jeszcze dociera do oka. */
  reach: number;
}

export class SmokeRenderer {
  private readonly slots: Slot[] = [];
  readonly noise = noiseTexture();
  private time = 0;
  private frame = 0;
  private warm = true;

  constructor(
    private readonly scene: Scene,
    private readonly world: CollisionWorld,
    private readonly volume: LightVolume,
    private readonly flashes: PointLight[],
  ) {
    for (let i = 0; i < MAX_SMOKES; i++) this.slots.push(this.createSlot());
  }

  private createSlot(): Slot {
    const data = new Uint8Array(COUNT * 4);
    const tex = new Data3DTexture(data, SMOKE_NX, SMOKE_NY, SMOKE_NZ);
    tex.format = RGBAFormat;
    tex.minFilter = tex.magFilter = LinearFilter;
    tex.unpackAlignment = 1;
    tex.needsUpdate = true;
    const grid = new PlaneGeometry(1, 1, 10, 8);
    const geo = new InstancedBufferGeometry();
    geo.index = grid.index;
    geo.setAttribute('position', grid.getAttribute('position'));
    geo.instanceCount = 0;
    const mat = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: NormalBlending,
      uniforms: {
        uVol: { value: tex },
        uNoise: { value: this.noise },
        uOrigin: { value: new Vector3() },
        uInvSize: { value: new Vector3(1 / (SMOKE_NX * SMOKE_CELL), 1 / (SMOKE_NY * SMOKE_CELL), 1 / (SMOKE_NZ * SMOKE_CELL)) },
        uRect: { value: new Vector4() },
        uShells: { value: new Vector3() },
        uTime: { value: 0 },
        uSun: { value: SUN_DIR },
        uLamp: { value: 0 },
        uFogColor: { value: FOG_COLOR },
        uFlashPos: { value: this.flashes.map(() => new Vector4()) },
        uFlashCol: { value: this.flashes.map(() => new Color()) },
        uHoleN: { value: 0 },
        uHoleA: { value: Array.from({ length: MAX_HOLES }, () => new Vector4()) },
        uHoleB: { value: Array.from({ length: MAX_HOLES }, () => new Vector4()) },
      },
      vertexShader: `
        uniform vec4 uRect; uniform vec3 uShells;
        uniform vec4 uFlashPos[${this.flashes.length}]; uniform vec3 uFlashCol[${this.flashes.length}];
        varying vec3 vPos; varying vec3 vFlash; varying float vFog;
        ${FOG_GLSL}
        void main() {
          vec2 ndc = mix(uRect.xy, uRect.zw, position.xy + 0.5);
          float r = uShells.x + (uShells.z - 1.0 - float(gl_InstanceID)) * uShells.y;
          vec3 v = normalize(vec3(ndc.x / projectionMatrix[0][0], ndc.y / projectionMatrix[1][1], -1.0)) * r;
          vPos = cameraPosition + transpose(mat3(viewMatrix)) * v;
          vFlash = vec3(0.0);
          for (int i = 0; i < ${this.flashes.length}; i++) {
            vec3 d = uFlashPos[i].xyz - vPos;
            float w = max(uFlashPos[i].w, 0.01);
            float f = clamp(1.0 - dot(d, d) / (w * w), 0.0, 1.0);
            vFlash += uFlashCol[i] * f * f / (dot(d, d) + 0.8);
          }
          vFog = fogAt(-v.z);
          gl_Position = projectionMatrix * vec4(v, 1.0);
        }`,
      fragmentShader: `
        precision highp sampler3D;
        uniform sampler3D uVol, uNoise;
        uniform vec3 uOrigin, uInvSize, uShells, uSun, uFogColor;
        uniform float uTime, uLamp;
        uniform int uHoleN;
        uniform vec4 uHoleA[${MAX_HOLES}], uHoleB[${MAX_HOLES}];
        varying vec3 vPos; varying vec3 vFlash; varying float vFog;
        void main() {
          vec3 ray = normalize(vPos - cameraPosition);
          // Rozproszone przesunięcie próbki rozmywa granice między łupinami.
          vec3 h = fract(vec3(gl_FragCoord.xyx) * 0.1031);
          h += dot(h, h.yzx + 33.33);
          float grain = fract((h.x + h.y) * h.z) - 0.5;
          vec3 w = vPos + ray * grain * uShells.y * 0.3;
          vec4 a = texture(uNoise, w * 0.3 + vec3(uTime * 0.012, -uTime * 0.02, uTime * 0.009));
          vec4 s = texture(uVol, (w + (a.rgr - 0.5) * vec3(1.35, 0.9, 1.35) - uOrigin) * uInvSize);
          if (s.r < 0.02) discard;
          vec4 b = texture(uNoise, w * 0.95 + a.grg * 0.35 - vec3(0.0, uTime * 0.045, 0.0));
          float body = smoothstep(0.12, 0.92, s.r);
          float n = a.a * 0.62 + b.a * 0.38;
          float d = smoothstep(n * 0.8, n * 0.8 + 0.55, body);
          float rim = 0.0;
          for (int i = 0; i < uHoleN; i++) {
            vec3 o = w - uHoleA[i].xyz;
            float t = clamp(dot(o, uHoleB[i].xyz), 0.0, uHoleB[i].w);
            float r = uHoleA[i].w;
            float k = distance(o, uHoleB[i].xyz * t) + (b.a - 0.5) * 0.16;
            d *= smoothstep(r * 0.7, r * 1.25, k);
            rim = max(rim, 1.0 - smoothstep(r, r + 0.35, k));
          }
          if (d < 0.01) discard;
          float inv = 1.0 / max(s.r, 0.02);
          // Drobna rzeźba kłębów: strona szumu zwrócona do słońca jest jaśniejsza.
          float relief = (a.b - 0.5) * 1.05 + (b.b - 0.5) * 0.85;
          float sun = clamp(s.g * inv, 0.0, 1.0);
          float amb = clamp(s.b * inv, 0.0, 1.0);
          float glow = 1.0 + 0.9 * pow(max(dot(ray, uSun), 0.0), 6.0);
          vec3 light = vec3(1.0, 0.9, 0.74) * sun * glow * max(0.15, 1.0 + relief) * 0.92
            + vec3(0.7, 0.7, 0.71) * amb * (1.0 + relief * 0.4) * 0.52
            + vec3(1.0, 0.72, 0.42) * uLamp * 0.3
            + vFlash * 0.12;
          vec3 col = vec3(0.8, 0.78, 0.745) * light * (1.0 - 0.25 * rim);
          col = mix(col, uFogColor, vFog);
          gl_FragColor = vec4(col, 1.0 - exp(-${SMOKE_SIGMA.toFixed(1)} * d * uShells.y));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    const mesh = new Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    this.scene.add(mesh);
    return {
      mesh, data, tex, smoke: null, version: -1, shown: new Float32Array(COUNT), sunlit: new Uint8Array(COUNT), sun: new Float32Array(COUNT), amb: new Float32Array(COUNT),
      rays: 0, lit: -1, settled: true, reach: 100,
    };
  }

  update(dt: number, match: Match | null, cam: PerspectiveCamera): void {
    this.time += dt;
    this.frame++;
    const list = match ? match.grenades.smokes : [];
    for (const s of this.slots) {
      if (s.smoke && !list.includes(s.smoke)) s.smoke = null;
      s.mesh.visible = this.warm;
      s.mesh.geometry.instanceCount = 0;
    }
    this.warm = false;
    if (!match || !list.length) return;
    for (const sm of list) {
      let s = this.slots.find((x) => x.smoke === sm);
      if (!s) {
        s = this.slots.find((x) => x.smoke === null);
        if (!s) continue;
        this.assign(s, sm);
      }
      this.refresh(s, sm, dt);
      this.place(s, sm, match, cam);
    }
  }

  private assign(s: Slot, sm: SmokeVolume): void {
    s.smoke = sm;
    s.version = s.lit = -1;
    s.rays = 0;
    s.reach = 100;
    s.shown.fill(0);
    s.data.fill(0);
    s.settled = false;
    const un = s.mesh.material.uniforms;
    (un.uOrigin.value as Vector3).copy(sm.origin);
    un.uLamp.value = this.volume.sample(sm.pos.x, sm.pos.z).lamp;
    // Środek steruje kolejnością sortowania; wierzchołki i tak liczy shader.
    s.mesh.position.copy(sm.pos).setY(sm.pos.y + 1.4);
    s.mesh.updateMatrixWorld();
  }

  /** Światło i gęstość do tekstury 3D — tylko gdy coś się zmienia. */
  private refresh(s: Slot, sm: SmokeVolume, dt: number): void {
    if (s.version !== sm.version) {
      s.version = sm.version;
      s.settled = false;
    }
    if (s.settled) return;
    const rayEnd = Math.min(sm.count, s.rays + SUN_RAYS);
    for (; s.rays < rayEnd; s.rays++) {
      const i = sm.filled[s.rays];
      sm.centerOf(i, p);
      s.sunlit[i] = this.world.clear(p, u.copy(p).addScaledVector(SUN_DIR, 40), SOLID_SIGHT) ? 1 : 0;
      s.amb[i] = 0.25 + 0.75 * this.volume.sample(p.x, p.z).sky;
    }
    if (s.lit !== sm.version) {
      s.lit = sm.version;
      for (let n = 0; n < sm.count; n++) {
        const i = sm.filled[n];
        if (!s.sunlit[i]) {
          s.sun[i] = 0;
          continue;
        }
        const tau = sm.thickness(sm.centerOf(i, p), SUN_DIR, 6, 3, NO_HOLES, 0);
        // Drugi składnik udaje światło rozproszone wielokrotnie — cienie w dymie nie są czarne.
        s.sun[i] = 0.72 * Math.exp(-1.5 * tau) + 0.28 * Math.exp(-0.45 * tau);
      }
    }
    const k = 1 - Math.exp(-dt * 16);
    let moving = s.rays < sm.count;
    const base = sm.pos.y;
    for (let n = 0; n < sm.count; n++) {
      const i = sm.filled[n];
      const diff = sm.density[i] - s.shown[i];
      if (Math.abs(diff) > 0.004) {
        s.shown[i] += diff * k;
        moving = true;
      }
      const d = s.shown[i];
      const y = Math.floor(i / SMOKE_NX) % SMOKE_NY;
      const up = clamp((sm.origin.y + y * SMOKE_CELL - base) / 3.2, 0, 1);
      s.data[i * 4] = d * 255;
      s.data[i * 4 + 1] = d * s.sun[i] * 255;
      s.data[i * 4 + 2] = d * s.amb[i] * (0.55 + 0.45 * up) * 255;
    }
    s.settled = !moving;
    s.tex.needsUpdate = true;
  }

  /** Prostokąt na ekranie, zakres odległości i liczba łupin. */
  private place(s: Slot, sm: SmokeVolume, match: Match, cam: PerspectiveCamera): void {
    if (sm.hi[0] < 0) return;
    const un = s.mesh.material.uniforms;
    const pad = 0.35;
    const o = sm.origin;
    const x0 = o.x + sm.lo[0] * SMOKE_CELL - pad, x1 = o.x + (sm.hi[0] + 1) * SMOKE_CELL + pad;
    const y0 = o.y + sm.lo[1] * SMOKE_CELL - pad, y1 = o.y + (sm.hi[1] + 1) * SMOKE_CELL + pad;
    const z0 = o.z + sm.lo[2] * SMOKE_CELL - pad, z1 = o.z + (sm.hi[2] + 1) * SMOKE_CELL + pad;
    const e = cam.position;
    let nx0 = 1, ny0 = 1, nx1 = -1, ny1 = -1;
    let far = 0;
    let behind = 0;
    for (let k = 0; k < 8; k++) {
      p.set(k & 1 ? x1 : x0, k & 2 ? y1 : y0, k & 4 ? z1 : z0);
      far = Math.max(far, p.distanceTo(e));
      p.applyMatrix4(cam.matrixWorldInverse);
      if (p.z > -0.1) {
        behind++;
        continue;
      }
      p.applyMatrix4(cam.projectionMatrix);
      nx0 = Math.min(nx0, p.x); nx1 = Math.max(nx1, p.x);
      ny0 = Math.min(ny0, p.y); ny1 = Math.max(ny1, p.y);
    }
    if (behind === 8) return;
    if (behind) {
      nx0 = ny0 = -1;
      nx1 = ny1 = 1;
    }
    nx0 = Math.max(-1, nx0); ny0 = Math.max(-1, ny0);
    nx1 = Math.min(1, nx1); ny1 = Math.min(1, ny1);
    if (nx0 >= nx1 || ny0 >= ny1) return;
    const near = Math.max(0.12, sm.pocket(e), Math.hypot(Math.max(x0 - e.x, 0, e.x - x1), Math.max(y0 - e.y, 0, e.y - y1), Math.max(z0 - e.z, 0, e.z - z1)));

    const holes = this.setHoles(un, sm, match);
    if (holes) s.reach = 100;
    else if (s.reach > 99 || (this.frame + sm.id) % 3 === 0) s.reach = this.measureReach(s, sm, e);
    const end = Math.min(far, s.reach);
    if (end <= near) return;
    // Z daleka wystarczą rzadsze warstwy.
    const spacing = Math.max(SPACING * (1 + clamp((near - 18) / 40, 0, 0.8)), (end - near) / MAX_SHELLS);
    const count = clamp(Math.ceil((end - near) / spacing), 1, MAX_SHELLS);
    (un.uShells.value as Vector3).set(near + spacing * 0.5, spacing, count);
    (un.uRect.value as Vector4).set(nx0, ny0, nx1, ny1);
    un.uTime.value = this.time;
    for (let i = 0; i < this.flashes.length; i++) {
      const l = this.flashes[i];
      (un.uFlashPos.value as Vector4[])[i].set(l.position.x, l.position.y, l.position.z, l.distance);
      (un.uFlashCol.value as Color[])[i].copy(l.color).multiplyScalar(l.intensity);
    }
    s.mesh.geometry.instanceCount = count;
    s.mesh.visible = true;
  }

  private setHoles(un: ShaderMaterial['uniforms'], sm: SmokeVolume, match: Match): number {
    const { holes } = match.grenades;
    let n = 0;
    for (let i = holes.length - 1; i >= 0 && n < MAX_HOLES; i--) {
      const h = holes[i];
      const r = holeRadius(h, match.now);
      if (r <= 0.02) continue;
      // Pomija tunele mijające ten dym z daleka.
      p.copy(sm.pos).setY(sm.pos.y + 1.5).sub(h.from);
      const t = clamp(p.dot(h.dir), 0, h.len);
      if (p.addScaledVector(h.dir, -t).lengthSq() > 64) continue;
      (un.uHoleA.value as Vector4[])[n].copy(c4.set(h.from.x, h.from.y, h.from.z, r));
      (un.uHoleB.value as Vector4[])[n].copy(c4.set(h.dir.x, h.dir.y, h.dir.z, h.len));
      n++;
    }
    un.uHoleN.value = n;
    return n;
  }

  private measureReach(s: Slot, sm: SmokeVolume, e: Vector3): number {
    let r = 0;
    const skip = sm.pocket(e);
    for (let n = this.frame % 2; n < sm.count; n += 2) {
      const i = sm.filled[n];
      if (s.shown[i] < 0.03) continue;
      sm.centerOf(i, p);
      const d = p.distanceTo(e);
      if (d <= r) continue;
      u.copy(p).sub(e).divideScalar(d || 1);
      if (sm.thickness(e, u, d, HIDDEN, NO_HOLES, 0, skip) <= HIDDEN) r = d;
    }
    return r + SMOKE_CELL;
  }

  clear(): void {
    for (const s of this.slots) {
      s.smoke = null;
      s.mesh.visible = false;
    }
  }
}

/**
 * Kafelkowany szum 32³: R i G przesuwają próbki, A to kłęby (odwrócone komórki Worleya z domieszką szumu wartości),
 * B to pochodna A w kierunku słońca, gotowa do cieniowania.
 */
function noiseTexture(): Data3DTexture {
  const N = 32;
  const rng = new Rng(731);
  const value = (cells: number): Float32Array => {
    const g = new Float32Array(cells ** 3);
    for (let i = 0; i < g.length; i++) g[i] = rng.next();
    const out = new Float32Array(N ** 3);
    let o = 0;
    for (let z = 0; z < N; z++)
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
          const fx = (x / N) * cells, fy = (y / N) * cells, fz = (z / N) * cells;
          const ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
          const s = (t: number): number => t * t * (3 - 2 * t);
          const tx = s(fx - ix), ty = s(fy - iy), tz = s(fz - iz);
          let v = 0;
          for (let k = 0; k < 8; k++) {
            const ox = k & 1, oy = (k >> 1) & 1, oz = k >> 2;
            v += g[((ix + ox) % cells) + cells * (((iy + oy) % cells) + cells * ((iz + oz) % cells))] * (ox ? tx : 1 - tx) * (oy ? ty : 1 - ty) * (oz ? tz : 1 - tz);
          }
          out[o++] = v;
        }
    return out;
  };
  const worley = (cells: number): Float32Array => {
    const pts = Array.from({ length: cells ** 3 }, () => [rng.next(), rng.next(), rng.next()]);
    const out = new Float32Array(N ** 3);
    let o = 0;
    for (let z = 0; z < N; z++)
      for (let y = 0; y < N; y++)
        for (let x = 0; x < N; x++) {
          const fx = (x / N) * cells, fy = (y / N) * cells, fz = (z / N) * cells;
          const ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
          let best = 9;
          for (let dz = -1; dz <= 1; dz++)
            for (let dy = -1; dy <= 1; dy++)
              for (let dx = -1; dx <= 1; dx++) {
                const q = pts[((ix + dx + cells) % cells) + cells * (((iy + dy + cells) % cells) + cells * ((iz + dz + cells) % cells))];
                best = Math.min(best, (ix + dx + q[0] - fx) ** 2 + (iy + dy + q[1] - fy) ** 2 + (iz + dz + q[2] - fz) ** 2);
              }
          out[o++] = Math.min(1, Math.sqrt(best));
        }
    return out;
  };
  const r1 = value(4), r2 = value(8), g1 = value(4), g2 = value(8), w1 = worley(4), w2 = worley(8);
  const h = new Float32Array(N ** 3);
  for (let i = 0; i < h.length; i++) h[i] = clamp(w1[i] * 0.62 + w2[i] * 0.3 + r2[i] * 0.22 - 0.05, 0, 1);
  const at = (x: number, y: number, z: number): number => h[((x + N) % N) + N * (((y + N) % N) + N * ((z + N) % N))];
  const data = new Uint8Array(N ** 3 * 4);
  let o = 0;
  for (let z = 0; z < N; z++)
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const i = o / 4;
        const slope = (at(x + 1, y, z) - at(x - 1, y, z)) * SUN_DIR.x + (at(x, y + 1, z) - at(x, y - 1, z)) * SUN_DIR.y + (at(x, y, z + 1) - at(x, y, z - 1)) * SUN_DIR.z;
        data[o] = (r1[i] * 0.7 + r2[i] * 0.3) * 255;
        data[o + 1] = (g1[i] * 0.7 + g2[i] * 0.3) * 255;
        data[o + 2] = clamp(0.5 + slope * 1.6, 0, 1) * 255;
        data[o + 3] = h[i] * 255;
        o += 4;
      }
  const t = new Data3DTexture(data, N, N, N);
  t.format = RGBAFormat;
  t.minFilter = t.magFilter = LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

