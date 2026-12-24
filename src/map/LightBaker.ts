/**
 * Wypiekanie światła pośredniego na karcie graficznej przy wczytywaniu mapy.
 * Niebo: ~100 kierunków, każdy z własną mapą głębi całej mapy, sumowane w atlasie światła.
 * Odbicia: promienie słońca rozrzucone po mapie stają się małymi lampami w kolorze powierzchni; tak samo liczone są lampy w tunelach.
 */
import {
  AddEquation, BufferAttribute, BufferGeometry, Camera, Color, CustomBlending, DepthTexture, DoubleSide, DstAlphaFactor, GLSL3, HalfFloatType, LessEqualCompare,
  LinearFilter, Matrix4, Mesh, OneFactor, OrthographicCamera, PerspectiveCamera, PlaneGeometry, Points, RGBAFormat, Scene, ShaderMaterial,
  UnsignedIntType, Vector3, WebGLRenderTarget, type WebGLRenderer,
} from 'three';
import { SOLID_SIGHT, createTrace } from '../physics/CollisionWorld';
import type { MapDef } from './MapData';
import type { WorldMesh } from './WorldMesh';

/** Oświetlenie sceny; słońce i niebo w tych samych jednostkach co światła three.js. */
export interface SunSky {
  sunDir: Vector3;
  sunColor: Color;
  skyColor: (dir: Vector3, out: Color) => Color;
}

const VERT = /* glsl */ `
#ifdef POINT
  in vec3 aPos; in vec3 aNor;
  out vec3 vP; out vec3 vN;
  void main() { vP = aPos; vN = aNor; gl_Position = vec4(position.xy, 0.0, 1.0); gl_PointSize = 1.0; }
#else
  in vec3 aC0, aC1, aC2, aC3, aNor; in vec2 aSt;
  flat out vec3 vC0, vC1, vC2, vC3, vN; out vec2 vSt;
  void main() { vC0 = aC0; vC1 = aC1; vC2 = aC2; vC3 = aC3; vN = aNor; vSt = aSt; gl_Position = vec4(position.xy, 0.0, 1.0); }
#endif`;

const SURF = /* glsl */ `
precision highp float;
precision highp sampler2DShadow;
out vec4 o;
#ifdef POINT
  in vec3 vP; in vec3 vN;
  vec3 surfP() { return vP; }
  vec3 surfN() { return normalize(vN); }
#else
  flat in vec3 vC0, vC1, vC2, vC3, vN; in vec2 vSt;
  vec3 surfP() { vec2 s = clamp(vSt, 0.0, 1.0); return mix(mix(vC0, vC1, s.x), mix(vC3, vC2, s.x), s.y); }
  vec3 surfN() { return vN; }
#endif
uniform sampler2DShadow uDepth;
uniform mat4 uMat;`;

const SKY = /* glsl */ `${SURF}
uniform vec3 uDir, uRad;
uniform float uW;
void main() {
  vec3 N = surfN(); float c = dot(N, uDir);
  if (c <= 0.0) discard;
  vec3 q = (uMat * vec4(surfP() + N * 0.05, 1.0)).xyz * 0.5 + 0.5;
  float v = texture(uDepth, vec3(q.xy, q.z - 0.0006));
  o = vec4(uRad * (c * v), c * v * uW);
}`;

/** Drugie odbicie nieba: boki rzeczy stojących w cieniu dostają światło od ziemi. Blending mnoży je przez widoczność nieba z kanału alfa. */
const FILL = /* glsl */ `${SURF}
uniform vec3 uFill;
void main() { o = vec4(uFill * (1.0 - surfN().y), 0.0); }`;

const LAMP = /* glsl */ `${SURF}
uniform vec3 uPos, uNor, uRad;
uniform float uArea;
void main() {
  vec3 P = surfP(), N = surfN(), d = uPos - P; float r2 = dot(d, d); vec3 L = d / sqrt(r2 + 1e-6);
  float c = dot(N, L) * max(dot(uNor, -L), 0.0);
  if (c <= 0.0 || r2 > 900.0) discard;
  vec4 q = uMat * vec4(P + N * 0.05, 1.0);
  vec3 s = q.xyz / q.w; float e = max(abs(s.x), abs(s.y));
  if (q.w <= 0.0 || e >= 1.0) discard;
  float v = texture(uDepth, vec3(s.xy, s.z - 0.0004) * 0.5 + 0.5);
  o = vec4(uRad * (c * v * uArea / (3.14159 * r2 + uArea) * smoothstep(1.0, 0.7, e)), 0.0);
}`;

interface Emitter {
  pos: Vector3;
  nor: Vector3;
  rad: Color;
  area: number;
}

export class LightBaker {
  private readonly depthScene = new Scene();
  private readonly atlasScene = new Scene();
  private readonly flat = new Camera();
  private readonly chartGeo: BufferGeometry;
  private readonly pointGeo: BufferGeometry;

  constructor(private readonly r: WebGLRenderer, private readonly world: WorldMesh, geometry: BufferGeometry, private readonly size: number) {
    const mesh = new Mesh(geometry, new ShaderMaterial({
      vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'void main() { gl_FragColor = vec4(1.0); }', side: DoubleSide, colorWrite: false,
    }));
    mesh.frustumCulled = false;
    this.depthScene.add(mesh);
    this.chartGeo = this.charts();
    this.pointGeo = this.dots(geometry);
  }

  private charts(): BufferGeometry {
    const cs = this.world.charts;
    const n = cs.length * 4;
    const pos = new Float32Array(n * 3);
    const c = [0, 1, 2, 3].map(() => new Float32Array(n * 3));
    const nor = new Float32Array(n * 3);
    const st = new Float32Array(n * 2);
    const idx: number[] = [];
    const s = this.size;
    cs.forEach((ch, i) => {
      // Prostokąt z marginesem 1 teksela; położenie i tak jest przycinane do ściany.
      const g = 1;
      const xs = [ch.x - g, ch.x + ch.tw + g], ys = [ch.y - g, ch.y + ch.th + g];
      const S = (x: number): number => (x - ch.x - 0.5) / (ch.tw - 1), T = (y: number): number => (y - ch.y - 0.5) / (ch.th - 1);
      for (let k = 0; k < 4; k++) {
        const v = i * 4 + k;
        const x = xs[k === 1 || k === 2 ? 1 : 0], y = ys[k >= 2 ? 1 : 0];
        pos.set([(x / s) * 2 - 1, (y / s) * 2 - 1, 0], v * 3);
        for (let q = 0; q < 4; q++) c[q].set(ch.p[q].toArray(), v * 3);
        nor.set(ch.n.toArray(), v * 3);
        st.set([S(x), T(y)], v * 2);
      }
      const b = i * 4;
      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    });
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    c.forEach((a, q) => geo.setAttribute(`aC${q}`, new BufferAttribute(a, 3)));
    geo.setAttribute('aNor', new BufferAttribute(nor, 3));
    geo.setAttribute('aSt', new BufferAttribute(st, 2));
    geo.setIndex(idx);
    return geo;
  }

  private dots(world: BufferGeometry): BufferGeometry {
    const ids = this.world.points;
    const p = world.getAttribute('position'), n = world.getAttribute('normal');
    const pos = new Float32Array(ids.length * 3), wp = new Float32Array(ids.length * 3), wn = new Float32Array(ids.length * 3);
    ids.forEach((v, i) => {
      pos.set([(((i % this.size) + 0.5) / this.size) * 2 - 1, ((Math.floor(i / this.size) + 0.5) / this.size) * 2 - 1, 0], i * 3);
      wp.set([p.getX(v), p.getY(v), p.getZ(v)], i * 3);
      wn.set([n.getX(v), n.getY(v), n.getZ(v)], i * 3);
    });
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    geo.setAttribute('aPos', new BufferAttribute(wp, 3));
    geo.setAttribute('aNor', new BufferAttribute(wn, 3));
    return geo;
  }

  /** Dwa materiały (prostokąty i punkty) ze wspólnymi parametrami. */
  private accum(fragmentShader: string, uniforms: Record<string, { value: unknown }>): ShaderMaterial[] {
    return [false, true].map((point) => new ShaderMaterial({
      glslVersion: GLSL3, vertexShader: VERT, fragmentShader, uniforms, defines: point ? { POINT: 1 } : {}, depthTest: false, depthWrite: false,
      blending: CustomBlending, blendEquation: AddEquation, blendSrc: OneFactor, blendDst: OneFactor, blendSrcAlpha: OneFactor, blendDstAlpha: OneFactor,
      side: DoubleSide, toneMapped: false,
    }));
  }

  private depthTarget(size: number): WebGLRenderTarget {
    const d = new DepthTexture(size, size, UnsignedIntType);
    d.compareFunction = LessEqualCompare;
    d.minFilter = d.magFilter = LinearFilter;
    return new WebGLRenderTarget(size, size, { depthTexture: d, generateMipmaps: false });
  }

  async bake(map: MapDef, light: SunSky, skyRays: number, yieldTask: (k: number) => Promise<void>): Promise<WebGLRenderTarget> {
    const { r } = this;
    const half = { type: HalfFloatType, format: RGBAFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, generateMipmaps: false };
    const out = new WebGLRenderTarget(this.size, this.size, half);
    // Odbicia zmieniają się łagodnie, więc liczymy je w połowie rozdzielczości.
    const soft = new WebGLRenderTarget(this.size / 2, this.size / 2, half);
    const auto = r.autoClear;
    const shadow = r.shadowMap.enabled;
    r.autoClear = false;
    r.shadowMap.enabled = false;
    r.setClearColor(0x000000, 0);
    for (const t of [out, soft]) {
      r.setRenderTarget(t);
      r.clear();
    }
    const quads = new Mesh(this.chartGeo);
    const dots = new Points(this.pointGeo);
    quads.frustumCulled = dots.frustumCulled = false;
    this.atlasScene.add(quads, dots);
    const add = (m: ShaderMaterial[], target: WebGLRenderTarget, withDots: boolean): void => {
      [quads.material, dots.material] = m as [never, never];
      dots.visible = withDots;
      r.setRenderTarget(target);
      r.render(this.atlasScene, this.flat);
    };

    // --- niebo ---
    const sky = this.depthTarget(2048);
    const ortho = new OrthographicCamera(-72, 72, 72, -72, 1, 260);
    const su = { uDepth: { value: sky.depthTexture }, uMat: { value: new Matrix4() }, uDir: { value: new Vector3() }, uRad: { value: new Color() }, uW: { value: 0 } };
    const skyMat = this.accum(SKY, su);
    const dOmega = (2 * Math.PI) / skyRays;
    const c = new Color(), ground = new Color(0, 0, 0);
    for (let i = 0; i < skyRays; i++) {
      const y = (i + 0.5) / skyRays, a = i * 2.399963, q = Math.sqrt(1 - y * y);
      const d = su.uDir.value.set(Math.cos(a) * q, y, Math.sin(a) * q);
      ortho.position.copy(d).multiplyScalar(130);
      ortho.lookAt(0, 0, 0);
      ortho.updateMatrixWorld();
      su.uMat.value.multiplyMatrices(ortho.projectionMatrix, ortho.matrixWorldInverse);
      su.uRad.value.copy(light.skyColor(d, c)).multiplyScalar(dOmega);
      ground.add(c.multiplyScalar(dOmega * y));
      su.uW.value = dOmega / Math.PI;
      r.setRenderTarget(sky);
      r.clear();
      r.render(this.depthScene, ortho);
      add(skyMat, out, true);
      if (i % 6 === 5) await yieldTask((0.6 * i) / skyRays);
    }

    // --- odbicia słońca i lampy ---
    const near = this.depthTarget(384);
    const persp = new PerspectiveCamera(162, 1, 0.04, 60);
    const lu = {
      uDepth: { value: near.depthTexture }, uMat: { value: new Matrix4() }, uPos: { value: new Vector3() }, uNor: { value: new Vector3() },
      uRad: { value: new Color() }, uArea: { value: 1 },
    };
    const lampMat = this.accum(LAMP, lu);
    const list = [...sunBounces(map, light), ...lamps(map)];
    for (const [i, e] of list.entries()) {
      persp.position.copy(e.pos).addScaledVector(e.nor, 0.06);
      persp.up.set(0, Math.abs(e.nor.y) > 0.9 ? 0 : 1, Math.abs(e.nor.y) > 0.9 ? 1 : 0);
      persp.lookAt(e.pos.x + e.nor.x, e.pos.y + e.nor.y, e.pos.z + e.nor.z);
      persp.updateMatrixWorld();
      lu.uMat.value.multiplyMatrices(persp.projectionMatrix, persp.matrixWorldInverse);
      lu.uPos.value.copy(e.pos);
      lu.uNor.value.copy(e.nor);
      lu.uRad.value.copy(e.rad);
      lu.uArea.value = e.area;
      r.setRenderTarget(near);
      r.clear();
      r.render(this.depthScene, persp);
      add(lampMat, soft, false);
      dots.visible = true;
      quads.visible = false;
      dots.material = lampMat[1] as never;
      r.setRenderTarget(out);
      r.render(this.atlasScene, this.flat);
      quads.visible = true;
      if (i % 24 === 23) await yieldTask(0.6 + (0.4 * i) / list.length);
    }

    // Dołożenie odbić do atlasu nieba (punkty mają je już policzone wprost).
    const mix = new ShaderMaterial({
      glslVersion: GLSL3, uniforms: { t: { value: soft.texture }, skip: { value: (Math.ceil(this.world.points.length / this.size) + 0.5) / this.size } },
      vertexShader: 'out vec2 v; void main() { v = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: 'precision highp float; in vec2 v; out vec4 o; uniform sampler2D t; uniform float skip; void main() { o = vec4((v.y < skip ? vec3(0.0) : texture(t, v).rgb) + vec3(0.13, 0.12, 0.105), 0.0); }',
      blending: CustomBlending, blendSrc: OneFactor, blendDst: OneFactor, depthTest: false, depthWrite: false, toneMapped: false,
    });
    const full = new Mesh(new PlaneGeometry(2, 2), mix);
    full.frustumCulled = false;
    const s = new Scene();
    s.add(full);
    r.setRenderTarget(out);
    r.render(s, this.flat);

    // --- światło od zacienionej ziemi ---
    const fillMat = this.accum(FILL, { uFill: { value: ground.multiply(new Color(0.5, 0.43, 0.34)) }, uDepth: { value: null }, uMat: { value: new Matrix4() } });
    for (const m of fillMat) m.blendSrc = DstAlphaFactor;
    add(fillMat, out, true);

    r.setRenderTarget(null);
    r.autoClear = auto;
    r.shadowMap.enabled = shadow;
    for (const m of [...skyMat, ...lampMat, ...fillMat, mix]) m.dispose();
    for (const t of [sky, near]) {
      t.depthTexture?.dispose();
      t.dispose();
    }
    soft.dispose();
    this.chartGeo.dispose();
    this.pointGeo.dispose();
    full.geometry.dispose();
    ((this.depthScene.children[0] as Mesh).material as ShaderMaterial).dispose();
    return out;
  }
}

/** Przybliżona odbijalność materiałów: do koloru odbitego światła wystarczy. */
const ALBEDO: Record<string, [number, number, number]> = {
  sand: [0.56, 0.42, 0.26], brick: [0.52, 0.38, 0.25], plaster: [0.6, 0.46, 0.3], concrete: [0.42, 0.37, 0.29], tile: [0.55, 0.46, 0.34],
  wood: [0.32, 0.2, 0.1], metal: [0.2, 0.2, 0.18], cloth: [0.4, 0.32, 0.2],
};

function sunBounces(map: MapDef, light: SunSky): Emitter[] {
  const out: Emitter[] = [];
  const tr = createTrace();
  const { sunDir } = light;
  const step = 3.1;
  const from = new Vector3();
  const to = new Vector3();
  for (let z = map.bounds.z0; z < map.bounds.z1; z += step)
    for (let x = map.bounds.x0; x < map.bounds.x1; x += step) {
      // Siatka z rozrzutem na płaszczyźnie podłogi, rzutowana pod słońce.
      const s = Math.sin(x * 12.9 + z * 78.2) * 43758.5, q = Math.sin(x * 39.3 + z * 11.1) * 24634.6;
      to.set(x + (s - Math.floor(s)) * step, 0, z + (q - Math.floor(q)) * step);
      from.copy(to).addScaledVector(sunDir, 28);
      to.addScaledVector(sunDir, -2);
      map.collision.raycast(from, to, SOLID_SIGHT, tr);
      if (tr.fraction >= 1 || tr.startSolid || tr.end.y > 6.4) continue;
      const alb = ALBEDO[tr.brush?.mat ?? 'sand'] ?? ALBEDO.concrete;
      const area = step * step * sunDir.y;
      // Radiosity × pole; tynk i piasek odbijają drugi raz, stąd zapas 1,25.
      const cos = Math.max(0.05, tr.normal.dot(sunDir));
      const rad = light.sunColor.clone().multiply(new Color(...alb)).multiplyScalar(cos * 1.25);
      out.push({ pos: tr.end.clone(), nor: tr.normal.clone(), rad, area: area / cos });
    }
  return out;
}

/** Świetlówka i plama światła na podłodze pod nią, od której jaśnieje sufit. */
function lamps(map: MapDef): Emitter[] {
  const out: Emitter[] = [];
  for (const p of map.props) {
    if (p.kind !== 'lamp') continue;
    out.push({ pos: p.pos.clone().add(new Vector3(0, -0.12, 0)), nor: new Vector3(0, -1, 0), rad: new Color(1, 0.87, 0.7).multiplyScalar(190), area: 0.5 });
    const floor = map.groundAt(p.pos.x, p.pos.z);
    out.push({ pos: new Vector3(p.pos.x, floor + 0.02, p.pos.z), nor: new Vector3(0, 1, 0), rad: new Color(1, 0.84, 0.66).multiplyScalar(2.2), area: 14 });
  }
  return out;
}
