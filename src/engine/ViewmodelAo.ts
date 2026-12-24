/**
 * Okluzja styku w pierwszej osobie: palce na łożu, mankiet na rękawicy, magazynek w gnieździe. Głębia rąk i broni idzie do małego bufora,
 * a z niej wychodzi maska, którą czytają materiały broni i dłoni. Świat jej nie używa, bo ma światło pośrednie wypieczone.
 */
import {
  Camera, DepthTexture, LinearFilter, Mesh, MeshBasicMaterial, NearestFilter, NoBlending, PlaneGeometry, RedFormat, Scene, ShaderMaterial, UnsignedIntType, Vector2,
  WebGLRenderTarget, type PerspectiveCamera, type WebGLRenderer,
} from 'three';
import { contact } from '../weapons/models/Materials';

/** Ile razy bufor jest mniejszy od obrazu: styk to miękka plama, więc trzecia część wystarcza. */
const SCALE = 3;

const VERT = 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }';

/**
 * Pary próbek po przeciwnych stronach piksela: na płaszczyźnie różnice głębi się znoszą, więc nie trzeba normalnych i pochylone ścianki nie ciemnieją.
 * Dwa promienie: wąski rysuje linię styku, szeroki przyciemnia przestrzeń między dłonią a bronią.
 */
const OCCLUSION = /* glsl */ `
uniform highp sampler2D tDepth; uniform vec2 uLens; uniform float uFocal;
float depthAt(ivec2 p) { return uLens.x / (uLens.y - texelFetch(tDepth, p, 0).r); }
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), size = textureSize(tDepth, 0);
  float d = depthAt(p);
  if (d > 1.6) { gl_FragColor = vec4(1.0); return; }
  float spin = (float((p.x & 3) + ((p.y & 3) << 2)) * 7.0 + float(p.y & 3) * 5.0) * 0.19635;
  float sum = 0.0;
  for (int i = 0; i < 8; i++) {
    float reach = (i < 4 ? 0.0075 : 0.026) * (0.4 + 0.6 * fract(float(i) * 0.618 + spin));
    float a = spin + float(i) * 0.7854 + (i < 4 ? 0.0 : 0.39);
    ivec2 o = ivec2(vec2(cos(a), sin(a)) * reach * uFocal / d);
    float n = (d - depthAt(clamp(p + o, ivec2(0), size - 1))) / reach, m = (d - depthAt(clamp(p - o, ivec2(0), size - 1))) / reach;
    // Coś dużo bliższego to inny przedmiot przed bronią, a nie styk.
    float near = 1.0 - smoothstep(2.0, 4.5, max(n, m));
    sum += clamp((n + m) * 0.5 - 0.06, 0.0, 1.0) * near * (i < 4 ? 0.9 : 1.1);
  }
  gl_FragColor = vec4(1.0 - min(sum * 0.24, 0.88));
}`;

/** Średnia z pola 4×4 — dokładnie tyle, ile powtarza się obrót próbek. */
const BLUR = /* glsl */ `
uniform sampler2D tSrc; uniform vec2 uTexel;
void main() {
  vec2 q = gl_FragCoord.xy;
  gl_FragColor = 0.25 * (texture2D(tSrc, (q + vec2(-1.0, -1.0)) * uTexel) + texture2D(tSrc, (q + vec2(1.0, -1.0)) * uTexel)
    + texture2D(tSrc, (q + vec2(-1.0, 1.0)) * uTexel) + texture2D(tSrc, (q + vec2(1.0, 1.0)) * uTexel));
}`;

export class ViewmodelAo {
  private readonly depth: WebGLRenderTarget;
  private readonly raw: WebGLRenderTarget;
  private readonly mask: WebGLRenderTarget;
  private readonly solid = new MeshBasicMaterial({ colorWrite: false });
  private readonly scene = new Scene();
  private readonly cam = new Camera();
  private readonly quad = new Mesh(new PlaneGeometry(2, 2));
  private readonly occlusion: ShaderMaterial;
  private readonly blur: ShaderMaterial;

  constructor() {
    const z = new DepthTexture(2, 2, UnsignedIntType);
    z.minFilter = z.magFilter = NearestFilter;
    this.depth = new WebGLRenderTarget(2, 2, { depthTexture: z, generateMipmaps: false });
    const o = { format: RedFormat, minFilter: LinearFilter, magFilter: LinearFilter, generateMipmaps: false, depthBuffer: false } as const;
    this.raw = new WebGLRenderTarget(2, 2, o);
    this.mask = new WebGLRenderTarget(2, 2, o);
    const mk = (fragmentShader: string, uniforms: Record<string, { value: unknown }>): ShaderMaterial =>
      new ShaderMaterial({ vertexShader: VERT, fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: NoBlending, toneMapped: false });
    this.occlusion = mk(OCCLUSION, { tDepth: { value: z }, uLens: { value: new Vector2() }, uFocal: { value: 0 } });
    this.blur = mk(BLUR, { tSrc: { value: this.raw.texture }, uTexel: { value: new Vector2() } });
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    this.scene.matrixWorldAutoUpdate = false;
  }

  /** Sama głębia brył z warstwy `layer`, bez szkła, celowników i błysku. */
  solids(r: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, layer: number): void {
    const { layers } = camera;
    const seen = layers.mask;
    layers.set(layer);
    scene.overrideMaterial = this.solid;
    r.render(scene, camera);
    scene.overrideMaterial = null;
    layers.mask = seen;
  }

  /** Liczy maskę dla bufora `w`×`h`. */
  render(r: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, layer: number, w: number, h: number): void {
    const sw = Math.ceil(w / SCALE), sh = Math.ceil(h / SCALE);
    if (this.depth.width !== sw || this.depth.height !== sh) for (const t of [this.depth, this.raw, this.mask]) t.setSize(sw, sh);
    const { near, far } = camera;
    r.setRenderTarget(this.depth);
    r.clearDepth();
    this.solids(r, scene, camera, layer);
    (this.occlusion.uniforms.uLens.value as Vector2).set((near * far) / (far - near), far / (far - near));
    this.occlusion.uniforms.uFocal.value = camera.projectionMatrix.elements[5] * sh * 0.5;
    (this.blur.uniforms.uTexel.value as Vector2).set(1 / sw, 1 / sh);
    for (const [m, to] of [[this.occlusion, this.raw], [this.blur, this.mask]] as const) {
      this.quad.material = m;
      r.setRenderTarget(to);
      r.render(this.scene, this.cam);
    }
    contact.use(this.mask.texture, sw * SCALE, sh * SCALE);
  }
}
