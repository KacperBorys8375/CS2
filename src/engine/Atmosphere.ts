/** Wspólne ustawienia nieba, słońca, mgły i krzywej tonalnej — jedno źródło dla świata, postaci i wypiekania światła. */
import {
  BackSide, Color, CubeCamera, CustomToneMapping, FogExp2, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Mesh, RGBAFormat, Scene, ShaderChunk,
  ShaderMaterial, SphereGeometry, Vector3, WebGLCubeRenderTarget, type CubeTexture, type WebGLRenderer,
} from 'three';

export const SUN_DIR = new Vector3(0.52, 0.92, 0.38).normalize();
/** Irradiancja słońca w konwencji three.js (natężenie światła kierunkowego). */
export const SUN_COLOR = new Color(1, 0.93, 0.825).multiplyScalar(5);
export const FOG_COLOR = new Color(0.71, 0.75, 0.79);
export const FOG_DENSITY = 0.0052;
export const EXPOSURE = 1;
/** Jak mocno niebo oświetla scenę względem tego, jak jasno wygląda. Chłodniejsze od obrazu, żeby cień był wyraźnie niebieskawy obok ciepłego słońca. */
const SKY_LIGHT = new Color(0.8, 0.88, 1);

const ZENITH = new Color(0.12, 0.25, 0.52);
const MID = new Color(0.38, 0.55, 0.78);
const HORIZON = new Color(0.86, 0.86, 0.82);

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Luminancja nieba bez chmur i tarczy słońca — do wypiekania światła. */
export function skyRadiance(d: Vector3, out: Color): Color {
  const h = Math.max(d.y, 0);
  out.copy(HORIZON).lerp(MID, smooth(0, 0.28, h)).lerp(ZENITH, smooth(0.15, 0.95, h));
  const s = Math.max(d.dot(SUN_DIR), 0);
  const glow = s ** 6 * 0.7;
  out.r += glow;
  out.g += glow * 0.86;
  out.b += glow * 0.62;
  return out.multiply(SKY_LIGHT);
}

export const createFog = (): FogExp2 => new FogExp2(FOG_COLOR.getHex(), FOG_DENSITY);
/** Udział mgły dla odległości `z` w metrach — ten sam wzór co w materiałach three.js. */
export const FOG_GLSL = `float fogAt(float z) { float f = z * ${FOG_DENSITY}; return 1.0 - exp(-f * f); }`;

/**
 * Krzywa filmowa (Uchimura) z lekkim kontrastem i nasyceniem; bez pomarańczowego przebarwienia ACES.
 * Podmieniamy CustomToneMapping w three.js, więc ta sama krzywa działa w materiałach i w przebiegu końcowym.
 */
export const TONEMAP_GLSL = /* glsl */ `
vec3 psTone(vec3 x) {
  const float P = 1.0, a = 1.08, m = 0.24, l = 0.36, c = 1.17, b = 0.0;
  float l0 = ((P - m) * l) / a, S0 = m + l0, S1 = m + a * l0, C2 = (a * P) / (P - S1), CP = -C2 / P;
  vec3 w0 = 1.0 - smoothstep(0.0, m, x), w2 = step(m + l0, x), w1 = 1.0 - w0 - w2;
  vec3 T = m * pow(max(x, 0.0) / m, vec3(c)) + b, S = P - (P - S1) * exp(CP * (x - S0)), L = m + a * (x - m);
  return T * w0 + L * w1 + S * w2;
}
vec3 psGrade(vec3 c) {
  /* Bardzo jasne kolory bieleją zamiast przechodzić w czysty żółty albo czerwony. */
  float peak = max(c.r, max(c.g, c.b)); c = mix(c, vec3(peak), smoothstep(1.4, 9.0, peak) * 0.7);
  c = psTone(c);
  float g = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(g), c, 1.03);
  /* Chłodniejsze cienie, cieplejsze światła. */
  c *= mix(vec3(0.982, 0.998, 1.022), vec3(1.004, 1.0, 0.992), smoothstep(0.05, 0.6, g));
  return clamp(c, 0.0, 1.0);
}`;

export function installToneMapping(r: WebGLRenderer): void {
  if (!ShaderChunk.tonemapping_pars_fragment.includes('psGrade')) {
    ShaderChunk.tonemapping_pars_fragment = ShaderChunk.tonemapping_pars_fragment.replace(
      /vec3 CustomToneMapping\([^}]*\}/,
      `${TONEMAP_GLSL}\nvec3 CustomToneMapping( vec3 color ) { return psGrade(color * toneMappingExposure); }`,
    );
  }
  r.toneMapping = CustomToneMapping;
  r.toneMappingExposure = EXPOSURE;
}

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

/** Malowanie nieba z chmurami — drogie, więc robimy je raz do mapy sześciennej. */
const PAINT = /* glsl */ `
varying vec3 vDir;
uniform vec3 uSun, uHorizon, uZenith, uMid;
float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { float v = 0.0, a = 0.5; for (int i = 0; i < 7; i++) { v += a * noise(p); p = mat2(1.62, 1.18, -1.18, 1.62) * p + 3.7; a *= 0.5; } return v; }
float dens(vec2 p) {
  vec2 w = vec2(fbm(p * 0.7 + 9.0), fbm(p * 0.7 + 21.0));
  float cumulus = smoothstep(0.52, 0.8, fbm(p + w * 0.9));
  return cumulus;
}
void main() {
  vec3 d = normalize(vDir); float h = max(d.y, 0.0);
  vec3 c = mix(uHorizon, uMid, smoothstep(0.0, 0.28, h)); c = mix(c, uZenith, smoothstep(0.15, 0.95, h));
  float s = max(dot(d, uSun), 0.0);
  c += vec3(1.0, 0.86, 0.62) * (pow(s, 6.0) * 0.16 + pow(s, 60.0) * 0.5 + pow(s, 600.0) * 1.6);
  vec2 uv = d.xz / (d.y + 0.16) * 1.15 + vec2(3.1, 7.7);
  float n = dens(uv);
  if (n > 0.0) {
    /* Cień własny chmury: gęstość krok w stronę słońca. */
    float sh = dens(uv + uSun.xz * 0.12) * 0.6 + dens(uv + uSun.xz * 0.3) * 0.4;
    vec3 lit = mix(vec3(1.5, 1.42, 1.3), vec3(0.62, 0.68, 0.8), sh * 0.75 + n * 0.12);
    lit += vec3(1.0, 0.9, 0.7) * pow(s, 14.0) * 0.9 * (1.0 - n * 0.6);
    c = mix(c, lit, n * 0.92 * smoothstep(0.03, 0.24, h));
  }
  /* Wysokie, cienkie smugi. */
  float ci = smoothstep(0.45, 0.95, fbm(vec2(uv.x * 0.5 + uv.y * 0.2, uv.y * 1.9) + 40.0)) * 0.35 * smoothstep(0.08, 0.4, h);
  c = mix(c, vec3(1.15, 1.13, 1.1), ci * (1.0 - n));
  /* Pas zamglenia przy horyzoncie. */
  c = mix(c, uHorizon * 0.92, exp(-h * 16.0) * 0.8);
  gl_FragColor = vec4(c, 1.0);
}`;

/** Gotowe niebo: odczyt mapy sześciennej plus ostra tarcza słońca. */
const SHOW = /* glsl */ `
varying vec3 vDir;
uniform samplerCube uSky;
uniform vec3 uSun;
void main() {
  vec3 d = normalize(vDir);
  vec3 c = textureCube(uSky, vec3(d.x, max(d.y, -0.02), d.z)).rgb;
  c += vec3(1.0, 0.94, 0.82) * smoothstep(0.99935, 0.9997, dot(d, uSun)) * 26.0;
  gl_FragColor = vec4(c, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export interface Sky {
  mesh: Mesh;
  cube: CubeTexture;
}

export function createSky(r: WebGLRenderer, size: number): Sky {
  const target = new WebGLCubeRenderTarget(size, {
    type: HalfFloatType, format: RGBAFormat, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter,
  });
  const geo = new SphereGeometry(300, 32, 20);
  const paint = new ShaderMaterial({
    side: BackSide, depthWrite: false, depthTest: false, vertexShader: SKY_VERT, fragmentShader: PAINT, toneMapped: false,
    uniforms: { uSun: { value: SUN_DIR }, uHorizon: { value: HORIZON }, uZenith: { value: ZENITH }, uMid: { value: MID } },
  });
  const src = new Mesh(geo, paint);
  src.frustumCulled = false;
  const scene = new Scene();
  scene.add(src);
  const cam = new CubeCamera(1, 1000, target);
  const auto = r.autoClear;
  r.autoClear = true;
  cam.update(r, scene);
  r.autoClear = auto;
  paint.dispose();
  const mesh = new Mesh(geo, new ShaderMaterial({
    side: BackSide, depthWrite: false, vertexShader: SKY_VERT, fragmentShader: SHOW,
    uniforms: { uSky: { value: target.texture }, uSun: { value: SUN_DIR } },
  }));
  mesh.frustumCulled = false;
  // Po bryłach mapy: rysuje się tylko tam, gdzie naprawdę widać niebo.
  mesh.renderOrder = 5;
  return { mesh, cube: target.texture };
}
