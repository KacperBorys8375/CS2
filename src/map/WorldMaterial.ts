/** Materiał mapy: tablice tekstur, wypieczone światło pośrednie, słońce z dwoma mapami cieni i błyski wystrzałów. */
import { DoubleSide, FrontSide, GLSL3, Matrix4, ShaderMaterial, Vector2, Vector3, Vector4, type CubeTexture, type Texture } from 'three';
import { FOG_COLOR, FOG_DENSITY, SUN_COLOR, SUN_DIR } from '../engine/Atmosphere';
import { H_MIN, H_RANGE } from './LightVolume';
import { MAP_SIZE } from './MapData';
import { DETAIL_TILE, SURFACES, type SurfaceArrays, type SurfaceName } from './SurfaceBaker';
import { SWAY_MAX } from './WorldMesh';

export const FLASHES = 3;

/** Wspólne parametry światła — renderer podmienia je co klatkę dla wszystkich wariantów materiału naraz. */
export interface WorldUniforms {
  uLight: { value: Texture | null };
  uSunMap: { value: Texture | null };
  uSunMat: { value: Matrix4 };
  uDynMap: { value: Texture | null };
  uDynMat: { value: Matrix4 };
  uSky: { value: CubeTexture | null };
  /** Rzut z góry: w kanale czerwonym wysokość podłogi. */
  uVol: { value: Texture | null };
  /** Czas w sekundach: porusza tkaninami, liśćmi, pyłem i ptakami. */
  uTime: { value: number };
  uFlash: { value: Vector4[] };
  uFlashCol: { value: Vector3[] };
  uFlashN: { value: number };
}

export function createWorldUniforms(): WorldUniforms {
  return {
    uLight: { value: null }, uSunMap: { value: null }, uSunMat: { value: new Matrix4() }, uDynMap: { value: null }, uDynMat: { value: new Matrix4() },
    uSky: { value: null }, uVol: { value: null }, uTime: { value: 0 },
    uFlash: { value: Array.from({ length: FLASHES }, () => new Vector4()) },
    uFlashCol: { value: Array.from({ length: FLASHES }, () => new Vector3()) },
    uFlashN: { value: 0 },
  };
}

/**
 * Wiatr: przesunięcie punktu o podatności `k` metrów. Zależy tylko od położenia i czasu, więc rzeczy przyczepione do siebie (sznur i chorągiewka)
 * poruszają się razem, a podmuch przechodzi przez mapę falą.
 */
export const WIND_GLSL = /* glsl */ `
uniform float uTime;
vec3 wind(vec3 p, float k) {
  float t = uTime - dot(p.xz, vec2(0.11, 0.06)), g = 0.6 + 0.4 * sin(t * 0.43) * sin(t * 0.19 + 1.3);
  float a = sin(t * 1.9 + p.y * 0.8), b = sin(t * 4.7 - p.y * 4.5 + dot(p.xz, vec2(1.7, -1.1)));
  return k * g * vec3(0.3 + 0.5 * a + 0.17 * b, 0.12 * b, 0.17 + 0.3 * a - 0.14 * b);
}`;

/** Mikrodetal materiału: warstwa (0 ziarno, 1 pory, 2 rysy) i siła. */
const DETAIL: Record<SurfaceName, [number, number]> = {
  sand: [0, 1], sandstone: [1, 1], brick: [1, 0.9], plaster: [1, 0.6], concrete: [1, 0.9], tile: [1, 0.8], wood: [2, 1], planks: [2, 0.9],
  metal: [2, 0.8], container: [2, 0.8], cloth: [1, 0.35], glass: [2, 0.2], paint: [2, 0.7], bark: [1, 0.9], trim: [1, 0.85],
};
const NAMES = Object.keys(SURFACES) as SurfaceName[];
/** Mikrodetal każdej warstwy dla shadera: gęstość oraz rodzaj (część całkowita) i siła (połowa ułamka). */
const TRAITS = NAMES.map((n) => new Vector2(SURFACES[n].scale / DETAIL_TILE, DETAIL[n][0] + DETAIL[n][1] / 2));
/** Numer warstwy materiału jako liczba w shaderze. */
const is = (n: SurfaceName): string => `layer == ${SURFACES[n].layer.toFixed(1)}`;

const VERT = /* glsl */ `
in vec4 aTangent;
in vec3 aTint;
/** Warstwa materiału, sposób oświetlenia (1 = punktowe), podatność na wiatr. */
in vec4 aMat;
in vec2 aLight;
uniform sampler2D uLight;
uniform mat4 uSunMat, uDynMat;
out vec4 vUvLm;
out vec3 vW, vN, vTint, vSun, vDyn;
out vec4 vT, vBake;
/** Warstwa (ujemna = światło punktowe z vBake) i jej mikrodetal. */
flat out vec3 vMat;
#if TIER > 1
/* Uniform, a nie stała: tablicę stałych indeksowaną w shaderze Direct3D kopiuje dla każdego wierzchołka. */
uniform vec2 uTraits[${NAMES.length}];
#endif
invariant gl_Position;
${WIND_GLSL}
void main() {
  vec3 P = position; vN = normal;
  if (aMat.z > 0.0) { vec3 w = wind(position, aMat.z * ${(SWAY_MAX / 255).toFixed(6)}); P += w; vN = normalize(normal + vec3(w.x, 0.0, w.z) * 1.4); }
  vUvLm = vec4(uv, aLight); vW = P; vT = aTangent; vTint = aTint * 2.0; vMat = vec3(aMat.y > 0.5 ? -1.0 - aMat.x : aMat.x, 0.0, 0.0);
  #if TIER > 1
  vMat.yz = uTraits[int(aMat.x)];
  #endif
  vBake = aMat.y > 0.5 ? texelFetch(uLight, ivec2(aLight * vec2(textureSize(uLight, 0))), 0) : vec4(0.0);
  vec3 off = P + normal * 0.03;
  vSun = (uSunMat * vec4(off, 1.0)).xyz; vDyn = (uDynMat * vec4(off, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(P, 1.0);
}`;

/**
 * Miękkie cienie bez ziarna. Tu i niżej próbki wewnątrz warunków mają jawny poziom mipmapy: zwykłe `texture` potrzebuje pochodnych,
 * więc kompilator HLSL usuwa wtedy warunek i liczy obie gałęzie dla każdego piksela.
 */
export const SHADOW_GLSL = /* glsl */ `
/* Filtr namiotowy 3×3 w 4 próbkach, rozciągnięty k razy. */
float tent3(sampler2DShadow m, vec3 p, vec2 k) {
  vec2 sz = vec2(textureSize(m, 0)), t = 1.0 / sz, uv = p.xy * sz, b = floor(uv + 0.5), f = uv + 0.5 - b; b = (b - 0.5) * t;
  vec2 w0 = 3.0 - 2.0 * f, w1 = 1.0 + 2.0 * f, a = ((2.0 - f) / w0 - 1.0) * t * k, c = (f / w1 + 1.0) * t * k;
  return (w0.x * w0.y * textureLod(m, vec3(b + a, p.z), 0.0) + w1.x * w0.y * textureLod(m, vec3(b + vec2(c.x, a.y), p.z), 0.0)
        + w0.x * w1.y * textureLod(m, vec3(b + vec2(a.x, c.y), p.z), 0.0) + w1.x * w1.y * textureLod(m, vec3(b + c, p.z), 0.0)) * 0.0625;
}
/*
 * Większość ekranu leży w pełnym słońcu albo pełnym cieniu: cztery próbki z rogów filtra to rozstrzygają, a na brzegu cienia dokładamy środek.
 * fw to rozmiar piksela na mapie cienia: daleko filtr rośnie razem z nim, więc brzeg cienia nie układa się w schodki.
 * slope to nachylenie powierzchni względem słońca: im szerszy filtr, tym większy zapas głębi, bo inaczej ziemia cieniuje samą siebie w kratkę.
 */
float softShadow(sampler2DShadow m, vec3 p, vec2 fw, float slope) {
  vec2 sz = vec2(textureSize(m, 0)), k = clamp(fw * sz * 0.35, 1.0, 6.0), t = 1.95 * k / sz; p.z -= t.x * slope;
  float q = textureLod(m, vec3(p.xy + t, p.z), 0.0) + textureLod(m, vec3(p.xy - t, p.z), 0.0) + textureLod(m, vec3(p.x + t.x, p.y - t.y, p.z), 0.0) + textureLod(m, vec3(p.x - t.x, p.y + t.y, p.z), 0.0);
  return q <= 0.0 ? 0.0 : q >= 4.0 ? 1.0 : q * 0.1 + tent3(m, p, k) * 0.6;
}`;

const FRAG = /* glsl */ `
precision highp sampler2DArray;
precision highp sampler2DShadow;
in vec4 vUvLm;
in vec3 vW, vN, vTint, vSun, vDyn;
in vec4 vT, vBake;
flat in vec3 vMat;
out highp vec4 pc_col;
#define gl_FragColor pc_col
#define vUv vUvLm.xy
uniform sampler2DArray uAlb, uNrm, uDet;
uniform sampler2D uLight, uMacro, uVol;
uniform sampler2DShadow uSunMap, uDynMap;
uniform samplerCube uSky;
uniform vec3 uSunDir, uSunCol, uFogCol;
uniform float uFogDen, uTime;
uniform vec4 uFlash[${FLASHES}];
uniform vec3 uFlashCol[${FLASHES}];
uniform int uFlashN;
#ifdef DECAL
  uniform sampler2D uDecal;
#endif
${SHADOW_GLSL}
void main() {
  vec3 Ng = normalize(vN), N = Ng;
  float layer = vMat.x < 0.0 ? -1.0 - vMat.x : vMat.x;
  float rough, metal;
  vec3 alb;
  float alpha = 1.0;
  vec2 gx = dFdx(vW.xz) * 0.25, gy = dFdy(vW.xz) * 0.25;
  vec2 mp = abs(Ng.y) > 0.5 ? vW.xz : vec2(vW.x + vW.z, vW.y);
  vec4 mac = texture(uMacro, mp * 0.021), mac2 = texture(uMacro, mp * 0.094 + 0.37);
  vec3 V = cameraPosition - vW; float dist = length(V); V /= dist;
  #ifdef DECAL
    vec4 a = texture(uDecal, vUv); if (a.a < 0.02) discard;
    alpha = a.a; alb = a.rgb * vTint; rough = 0.9; metal = 0.0;
  #else
    /*
     * Plamy w skali mapy: piasek przełączają na drugi, przesunięty wariant kafla, a z tynku odsłaniają cegły. Dzięki temu kamienie
     * i ubytki nie układają się w siatkę. Decyduje cały kwadrat 2×2 pikseli: inaczej na granicy psułyby się mipmapy.
     */
    vec2 uv = vUv;
    float spot = mac2.b * 0.62 + mac2.a * 0.26 + mac.a * 0.12, bare = 0.0;
    #if TIER > 0
    vec2 odd = mod(floor(gl_FragCoord.xy), 2.0); float spotQ = spot - dFdx(spot) * odd.x - dFdy(spot) * odd.y;
    if (${is('sand')} && spotQ > 0.5) uv += vec2(0.37, 0.58);
    if (${is('plaster')}) {
      bare = spot - 0.69;
      if (spotQ > 0.69) { uv *= ${(SURFACES.plaster.scale / SURFACES.brick.scale).toFixed(4)}; layer = ${SURFACES.brick.layer.toFixed(1)}; }
    }
    #endif
    vec4 a = texture(uAlb, vec3(uv, layer)), nm = texture(uNrm, vec3(uv, layer));
    /* Brzeg ubytku: jasny pas podkładu, a w środku cegły w cieniu grubości tynku. */
    if (bare > -0.014 && bare != 0.0) {
      if (bare > 0.0) a *= vec4(vec3(0.5 + 0.45 * smoothstep(0.0, 0.02, bare)), 0.25);
      else a = mix(a, vec4(0.44, 0.37, 0.275, 0.5) * (0.8 + mac2.r * 0.4), 0.85 * smoothstep(-0.014, -0.01, bare));
    }
    /* W kanale barwienia bruku leży wysokość: piasek zasypuje najpierw szczeliny. */
    float stone = ${is('tile')} ? a.a : 0.55;
    alb = a.rgb * mix(vec3(1.0), vTint, ${is('tile')} ? 1.0 : a.a); rough = nm.z; metal = nm.w;
    vec2 nx = nm.xy * 2.0 - 1.0;
    #if TIER > 1
      vec2 px = fwidth(vUv);
      if (dist < 6.0) {
        vec3 dt = textureLod(uDet, vec3(vUv * vMat.y, floor(vMat.z)), log2(max(px.x, px.y) * vMat.y * 780.0)).xyz; float k = fract(vMat.z) * 2.0 * smoothstep(6.0, 3.5, dist);
        nx += (dt.xy * 2.0 - 1.0) * k; alb *= 1.0 + (dt.z - 0.5) * 1.7 * k;
      }
    #endif
    vec3 T = normalize(vT.xyz), B = cross(Ng, T) * (vT.w < 0.0 ? -1.0 : 1.0);
  #endif
  vec4 lm = vMat.x < 0.0 ? vBake : textureLod(uLight, vUvLm.zw, 0.0);
  alb *= 0.74 + 0.3 * mac.r + 0.22 * mac2.r; alb *= mix(vec3(1.035, 1.0, 0.95), vec3(0.965, 1.0, 1.045), mac.b);

  #ifndef DECAL
  if (abs(vW.x) < 48.0 && abs(vW.z) < 48.0) {
    vec4 vol = textureLod(uVol, (vW.xz + Ng.xz * 0.4) / ${MAP_SIZE.toFixed(1)} + 0.5, 0.0);
    float hh = vW.y - (vol.r * ${H_RANGE.toFixed(1)} + ${H_MIN.toFixed(1)}), wall = 1.0 - vol.b;
    if (Ng.y > 0.7) {
      if (hh < 0.3 && ${is('sand')}) {
        /* Ubite, ciemniejsze ścieżki na środku i jasny, nawiany piasek pod ścianami. */
        float trod = smoothstep(0.42, 0.62, mac2.r * 0.55 + mac.r * 0.25 + mac.a * 0.2 - wall * 0.35);
        alb *= mix(vec3(1.05, 1.045, 1.035), vec3(0.87, 0.85, 0.82), trod); nx *= 1.0 - 0.25 * trod;
        #if TIER > 1
          /* Smugi piasku pełznące po ziemi w podmuchach. */
          vec2 wd = vec2(dot(vW.xz, vec2(0.87, 0.49)), dot(vW.xz, vec2(-0.49, 0.87)));
          float snake = textureLod(uMacro, vec2(wd.y * 0.052 + mac2.r * 0.03, wd.x * 0.03 - uTime * 0.075), 1.0 + dist * 0.04).g, gust = smoothstep(-0.1, 0.9, sin(uTime * 0.21 - wd.x * 0.035));
          alb += alb * smoothstep(0.55, 0.8, snake) * gust * 0.16 * min(1.0, lm.a * 1.6);
        #endif
      }
      /* Nawiany piasek na bruku i betonie, gęstszy przy ścianach. */
      if (hh < 0.3 && (${is('concrete')} || ${is('tile')})) {
        float lv = (mac.r - 0.5) * 0.9 + (mac2.r - 0.5) * 1.1 + (mac2.a - 0.5) * 0.35 + wall * 0.95 + 0.06;
        float w = smoothstep(stone - 0.16, stone + 0.12, lv + 0.27) * min(1.0, lm.a * 3.0);
        vec3 sd = textureGrad(uAlb, vec3(vW.xz * 0.25, 0.0), gx, gy).rgb;
        alb = mix(alb, sd, w * 0.9); rough = mix(rough, 0.95, w); nx *= 1.0 - 0.7 * w;
      }
    } else {
      /* Kapilarna wilgoć i rozbryzgany piasek przy ziemi, nad nimi pas wykwitów soli. */
      float damp = hh + (mac2.r - 0.5) * 1.5 + (mac2.a - 0.5) * 0.5, g = smoothstep(0.95, 0.1, damp), porous = ${is('planks')} || metal > 0.05 || rough < 0.7 ? 0.4 : 1.0;
      alb *= mix(vec3(1.0), vec3(0.74, 0.69, 0.62), g * porous);
      alb = mix(alb, vec3(0.62, 0.565, 0.47), smoothstep(0.34, 0.0, abs(damp - 1.05)) * 0.22 * porous);
      alb = mix(alb, vec3(0.47, 0.385, 0.27), smoothstep(0.32, 0.0, hh + (mac2.a - 0.5) * 0.45) * 0.5);
      /* Zacieki spod gzymsów i parapetów. */
      float st = textureLod(uMacro, vec2((vW.x + vW.z) * 0.085, vW.y * 0.045 + mac.r * 0.1), dist * 0.05).g;
      alb *= mix(vec3(1.0), vec3(0.7, 0.665, 0.62), smoothstep(0.52, 0.95, st) * smoothstep(0.42, 0.72, mac2.r) * 0.6 * (1.0 - g));
      if (${is('container')}) {
        /* Zacieki rdzy na blasze; do gołego metalu farba odpadła tylko w pojedynczych miejscach. */
        float rot = spot + (st - 0.5) * 0.22 + (a.g - 0.35) * 0.3;
        alb = mix(alb, alb * vec3(0.72, 0.52, 0.4), smoothstep(0.58, 0.86, rot) * smoothstep(0.35, 0.7, st));
        alb = mix(alb, vec3(0.17, 0.085, 0.048) * (0.5 + mac2.r), smoothstep(0.83, 0.88, rot) * 0.85);
      }
    }
  }
  #endif
  #ifndef DECAL
    N = normalize(T * nx.x + B * nx.y + Ng * sqrt(max(0.04, 1.0 - dot(nx, nx))));
  #endif
  /* Światło pośrednie pada głównie z góry — stąd faktura widoczna także w cieniu. */
  float up = 1.0 + 0.55 * dot(N - Ng, normalize(vec3(uSunDir.x * 0.4, 1.0, uSunDir.z * 0.4) + Ng * 0.6));
  vec3 E = lm.rgb * clamp(up, 0.35, 1.7);

  #if !defined(DECAL) && TIER > 0
  if (${is('glass')} && rough < 0.6) {
    /* Za szybą ciemny pokój: zasłony i ościeże przesuwają się względem ramy przy ruchu. */
    vec2 room = vUv - vec2(dot(V, T), dot(V, B)) / max(dot(V, Ng), 0.25) * 0.16;
    float drape = smoothstep(0.3, 0.24, min(room.x, 1.0 - room.x) + (mac.r - 0.5) * 0.3) * smoothstep(-0.05, 0.05, room.y);
    vec3 inside = vec3(0.012, 0.013, 0.015) + vec3(0.34, 0.3, 0.24) * drape * (0.12 + 0.045 * sin(room.x * 61.0 + mac.r * 9.0)) * step(abs(room.y - 0.5), 0.5);
    alb = mix(alb * 0.6, alb * 0.35 + inside, 0.75);
  }
  #endif
  vec2 sunPx = fwidth(vSun.xy);
  float ndl = dot(N, uSunDir), ngl = dot(Ng, uSunDir), sh = 0.0;
  vec3 spec = vec3(0.0);
  vec3 F0 = mix(vec3(0.04), alb, metal);
  if (ndl > 0.0 && ngl > 0.0) {
    sh = softShadow(uSunMap, vec3(vSun.xy, vSun.z - 0.0002), sunPx, min(sqrt(1.0 - ngl * ngl) / ngl, 4.0));
    if (sh > 0.0 && vDyn.x > 0.0 && vDyn.x < 1.0 && vDyn.y > 0.0 && vDyn.y < 1.0 && vDyn.z < 1.0) sh *= tent3(uDynMap, vec3(vDyn.xy, vDyn.z - 0.0012), vec2(1.0));
    sh *= smoothstep(0.0, 0.08, ngl);
    if (rough < 0.8 && sh > 0.0) {
      vec3 H = normalize(V + uSunDir); float nh = max(dot(N, H), 0.0), a2 = rough * rough; a2 *= a2;
      float d = nh * nh * (a2 - 1.0) + 1.0, k = rough * rough * 0.5, nv = max(dot(N, V), 0.05);
      spec += (F0 + (1.0 - F0) * pow(1.0 - max(dot(V, H), 0.0), 5.0)) * (a2 / (3.14159 * d * d) * 0.25 / ((nv * (1.0 - k) + k) * (ndl * (1.0 - k) + k))) * uSunCol * ndl * sh;
    }
    E += uSunCol * ndl * sh;
  }
  #ifndef DECAL
  if (rough < 0.75) {
    vec3 R = reflect(-V, N); float fr = pow(1.0 - max(dot(N, V), 0.0), 5.0) * (1.0 - rough);
    spec += textureLod(uSky, vec3(R.x, abs(R.y), R.z), rough * 7.0).rgb * (R.y < 0.0 ? 0.45 : 0.9) * (F0 + (1.0 - F0) * fr) * min(1.0, lm.a * 1.4);
  }
  #endif
  for (int i = 0; i < uFlashN; i++) {
    vec3 L = uFlash[i].xyz - vW; float d = length(L), r = d / uFlash[i].w;
    if (r < 1.0) { float w = 1.0 - r * r * r * r; E += uFlashCol[i] * (w * w / max(pow(d, 1.8), 0.05) * max(dot(N, L / d), 0.0)); }
  }
  vec3 c = alb * (1.0 - metal) * E * 0.31831 + spec;
  float fg = 1.0 - exp(-dist * dist * uFogDen * uFogDen);
  vec3 fc = uFogCol * (1.0 + 0.5 * pow(max(dot(-V, uSunDir), 0.0), 6.0));
  gl_FragColor = vec4(mix(c, fc, fg), alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/**
 * Podstawia tekstury powierzchni; po zmianie jakości materiał dostaje nowy komplet.
 * `tier`: 0 — podstawowe malowanie, 1 — ubytki tynku, warianty piasku i wnętrza za oknami, 2 — także mikrodetal i piasek niesiony wiatrem.
 */
export function useSurfaces(m: ShaderMaterial, surf: SurfaceArrays, tier: number): void {
  m.uniforms.uAlb.value = surf.albedo;
  m.uniforms.uNrm.value = surf.normal;
  m.uniforms.uDet.value = surf.detail;
  m.uniforms.uMacro.value = surf.macro;
  if (m.defines.TIER === tier) return;
  m.defines.TIER = tier;
  m.needsUpdate = true;
}

export function createWorldMaterial(u: WorldUniforms, surf: SurfaceArrays, tier: number, decal: Texture | null = null): ShaderMaterial {
  const m = new ShaderMaterial({
    // Cień rzucają obie strony ścianek: bryły bez niewidocznych tylnych ścian przepuszczały słońce przy krawędziach budynków.
    glslVersion: GLSL3, vertexShader: VERT, fragmentShader: FRAG, side: FrontSide, shadowSide: DoubleSide,
    defines: decal ? { DECAL: true } : {},
    uniforms: {
      ...u, uAlb: { value: null }, uNrm: { value: null }, uDet: { value: null }, uMacro: { value: null }, uDecal: { value: decal },
      uTraits: { value: TRAITS }, uSunDir: { value: SUN_DIR }, uSunCol: { value: SUN_COLOR }, uFogCol: { value: FOG_COLOR }, uFogDen: { value: FOG_DENSITY },
    },
    transparent: decal !== null, depthWrite: decal === null, polygonOffset: decal !== null, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  useSurfaces(m, surf, tier);
  return m;
}

/** Sama głębia: rysowana przed kolorem, więc drogi shader liczy każdy piksel ekranu tylko raz. */
export function createDepthMaterial(u: WorldUniforms): ShaderMaterial {
  return new ShaderMaterial({
    glslVersion: GLSL3, uniforms: { uTime: u.uTime },
    vertexShader: `in vec4 aMat;
      invariant gl_Position;
      ${WIND_GLSL}
      void main() {
        vec3 P = position;
        if (aMat.z > 0.0) { vec3 w = wind(position, aMat.z * ${(SWAY_MAX / 255).toFixed(6)}); P += w; }
        gl_Position = projectionMatrix * modelViewMatrix * vec4(P, 1.0);
      }`,
    fragmentShader: 'out highp vec4 o;\nvoid main() { o = vec4(0.0); }', colorWrite: false, side: FrontSide,
  });
}
