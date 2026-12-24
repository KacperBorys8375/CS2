/** Obraz końcowy: bufor HDR z MSAA, poświata z kilku pomniejszeń, wyostrzenie i krzywa filmowa w jednym przebiegu. */
import {
  AddEquation, Camera, CustomBlending, LinearFilter, Mesh, NoBlending, OneFactor, PlaneGeometry, RGBFormat, Scene, ShaderMaterial, UnsignedInt101111Type,
  Vector2, WebGLRenderTarget, type Texture, type WebGLRenderer,
} from 'three';
import { TONEMAP_GLSL } from './Atmosphere';

const VERT = 'varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

const DOWN = /* glsl */ `
varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uKnee;
vec3 tap(vec2 o) { return min(texture2D(tSrc, vUv + o * uTexel).rgb, vec3(24.0)); }
void main() {
  vec3 c = (tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0))) * 0.25;
  /* Pierwszy stopień przepuszcza tylko to, co jaśniejsze od białej ściany w słońcu. */
  if (uKnee > 0.0) { float p = max(c.r, max(c.g, c.b)); c *= max(p - uKnee, 0.0) / max(p, 1e-4); }
  gl_FragColor = vec4(c, 1.0);
}`;

const UP = /* glsl */ `
varying vec2 vUv; uniform sampler2D tSrc; uniform vec2 uTexel; uniform float uGain;
vec3 tap(vec2 o) { return texture2D(tSrc, vUv + o * uTexel).rgb; }
void main() {
  vec3 c = tap(vec2(-1.0, 0.0)) + tap(vec2(1.0, 0.0)) + tap(vec2(0.0, -1.0)) + tap(vec2(0.0, 1.0));
  c = c * 2.0 + tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0));
  gl_FragColor = vec4(c / 12.0 * uGain, 1.0);
}`;

const FINAL = /* glsl */ `
varying vec2 vUv; uniform sampler2D tScene, tBloom; uniform vec2 uTexel; uniform float uSharp, uGrow, uBloom, uExposure, uTime;
${TONEMAP_GLSL}
/* Jasności ściśnięte do 0..1: bez tego jeden piksel nieba rozlewałby się przy powiększaniu na ciemną ścianę. */
vec3 tap(float x, float y) { vec3 c = textureLod(tScene, vec2(x, y), 0.0).rgb; return c / (1.0 + max(c.r, max(c.g, c.b))); }
/*
 * Powiększanie obrazu narysowanego w mniejszej rozdzielczości: krzywa Catmulla-Roma w pięciu próbkach i wyostrzenie na tych samych próbkach.
 * Wynik nie wychodzi poza zakres sąsiadów, więc krawędzie są ostre i nie mają obwódek.
 */
vec3 grow(vec2 uv) {
  vec2 p = uv / uTexel - 0.5, b = floor(p), f = p - b;
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f), w = w1 + w2;
  vec2 a = (b - 0.5) * uTexel, m = (b + 0.5 + w2 / w) * uTexel, z = (b + 2.5) * uTexel;
  vec3 c = tap(m.x, m.y), l = tap(a.x, m.y), r = tap(z.x, m.y), u = tap(m.x, a.y), d = tap(m.x, z.y);
  float kc = w.x * w.y, kl = w0.x * w.y, kr = w3.x * w.y, ku = w.x * w0.y, kd = w.x * w3.y;
  vec3 o = (c * kc + l * kl + r * kr + u * ku + d * kd) / (kc + kl + kr + ku + kd);
  o = clamp(o + (c * 4.0 - l - r - u - d) * uSharp * 0.5, min(c, min(min(l, r), min(u, d))), max(c, max(max(l, r), max(u, d))));
  return o / max(1.0 - max(o.r, max(o.g, o.b)), 0.01);
}
void main() {
  vec3 c;
  if (uGrow > 0.5) c = grow(vUv);
  else {
  c = textureLod(tScene, vUv, 0.0).rgb;
  /* Wyostrzenie z ograniczeniem do zakresu sąsiadów: przywraca detal po MSAA i skalowaniu bez obwódek. */
  vec3 a = textureLod(tScene, vUv + vec2(uTexel.x, 0.0), 0.0).rgb, b = textureLod(tScene, vUv - vec2(uTexel.x, 0.0), 0.0).rgb;
  vec3 d = textureLod(tScene, vUv + vec2(0.0, uTexel.y), 0.0).rgb, e = textureLod(tScene, vUv - vec2(0.0, uTexel.y), 0.0).rgb;
  vec3 lo = min(c, min(min(a, b), min(d, e))), hi = max(c, max(max(a, b), max(d, e)));
  c = clamp(c + (c * 4.0 - a - b - d - e) * uSharp, lo, hi);
  }
  #ifdef BLOOM
    c += texture2D(tBloom, vUv).rgb * uBloom;
  #endif
  c = psGrade(c * uExposure);
  vec2 q = vUv - 0.5; c *= 1.0 - dot(q, q) * 0.22;
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
  /* Rozsiew pół poziomu usuwa pasy na niebie. */
  gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy + uTime, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
}`;

const LEVELS = 5;

export class PostFx {
  target!: WebGLRenderTarget;
  private readonly chain: WebGLRenderTarget[] = [];
  private readonly scene = new Scene();
  private readonly cam = new Camera();
  private readonly quad = new Mesh(new PlaneGeometry(2, 2));
  private readonly down: ShaderMaterial;
  private readonly up: ShaderMaterial;
  private readonly final: ShaderMaterial;
  private samples = 4;
  private bloom = true;
  private w = 0;
  private h = 0;

  constructor(private readonly r: WebGLRenderer) {
    const mk = (fragmentShader: string, uniforms: Record<string, { value: unknown }>): ShaderMaterial =>
      new ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: NoBlending, toneMapped: false });
    this.down = mk(DOWN, { tSrc: { value: null }, uTexel: { value: new Vector2() }, uKnee: { value: 0 } });
    this.up = mk(UP, { tSrc: { value: null }, uTexel: { value: new Vector2() }, uGain: { value: 1 } });
    this.up.blending = CustomBlending;
    this.up.blendEquation = AddEquation;
    this.up.blendSrc = this.up.blendDst = OneFactor;
    this.final = mk(FINAL, {
      tScene: { value: null }, tBloom: { value: null }, uTexel: { value: new Vector2() }, uSharp: { value: 0.12 }, uGrow: { value: 0 }, uBloom: { value: 0.055 },
      uExposure: { value: 1 }, uTime: { value: 0 },
    });
    this.final.defines = { BLOOM: 1 };
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    this.scene.matrixWorldAutoUpdate = false;
  }

  configure(samples: number, bloom: boolean): void {
    if (samples === this.samples && bloom === this.bloom && this.target) return;
    this.samples = samples;
    this.bloom = bloom;
    this.final.defines = bloom ? { BLOOM: 1 } : {};
    this.final.needsUpdate = true;
    const { w, h } = this;
    this.w = 0;
    if (w) this.setSize(w, h);
  }

  setSize(w: number, h: number): void {
    w = Math.max(2, Math.round(w));
    h = Math.max(2, Math.round(h));
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;
    this.target?.dispose();
    for (const t of this.chain) t.dispose();
    this.chain.length = 0;
    // R11G11B10F: HDR w 4 bajtach na piksel, o połowę mniej przepustowości niż RGBA16F.
    const o = { format: RGBFormat, type: UnsignedInt101111Type, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false } as const;
    this.target = new WebGLRenderTarget(w, h, { ...o, samples: this.samples, depthBuffer: true, resolveDepthBuffer: false });
    if (this.bloom)
      for (let i = 0; i < LEVELS; i++) {
        const s = 4 << i;
        this.chain.push(new WebGLRenderTarget(Math.max(1, Math.round(w / s)), Math.max(1, Math.round(h / s)), { ...o, depthBuffer: false }));
      }
  }

  private pass(m: ShaderMaterial, src: Texture, sw: number, sh: number, to: WebGLRenderTarget | null): void {
    (m.uniforms.tSrc ?? m.uniforms.tScene).value = src;
    (m.uniforms.uTexel.value as Vector2).set(1 / sw, 1 / sh);
    this.quad.material = m;
    this.r.setRenderTarget(to);
    this.r.render(this.scene, this.cam);
  }

  present(time: number, exposure: number): void {
    const { chain } = this;
    if (this.bloom) {
      let src = this.target;
      for (const [i, t] of chain.entries()) {
        this.down.uniforms.uKnee.value = i === 0 ? 1.05 : 0;
        this.pass(this.down, src.texture, src.width, src.height, t);
        src = t;
      }
      this.up.uniforms.uGain.value = 0.85;
      for (let i = chain.length - 1; i > 0; i--) this.pass(this.up, chain[i].texture, chain[i].width, chain[i].height, chain[i - 1]);
      this.final.uniforms.tBloom.value = chain[0].texture;
    }
    this.final.uniforms.uTime.value = (time * 60) % 64;
    this.final.uniforms.uExposure.value = exposure;
    // Im niższa skala, tym mocniejsze wyostrzenie.
    this.pass(this.final, this.target.texture, this.w, this.h, null);
  }

  /** Wyostrzenie i sposób kopiowania na ekran: `grow` włącza dokładne powiększanie mniejszego obrazu. */
  finish(sharpness: number, grow: boolean): void {
    this.final.uniforms.uSharp.value = sharpness;
    this.final.uniforms.uGrow.value = grow ? 1 : 0;
  }
}
