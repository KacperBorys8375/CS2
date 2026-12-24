/**
 * Materiały mapy malowane shaderami na karcie graficznej do dwóch tablic tekstur:
 * kolor + maska barwienia oraz normalna + szorstkość + metaliczność. Kilkadziesiąt ms zamiast sekund na procesorze.
 */
import {
  ClampToEdgeWrapping, DataTexture, FloatType, GLSL3, HalfFloatType, LinearFilter, LinearMipmapLinearFilter, Mesh, NearestFilter, OrthographicCamera, PlaneGeometry,
  RGBAFormat, RepeatWrapping, SRGBColorSpace, Scene, ShaderMaterial, UnsignedByteType, WebGLArrayRenderTarget, WebGLRenderTarget,
  type Texture, type WebGLRenderer,
} from 'three';
import { Rng } from '../engine/math';

/** Warstwa tablicy: `scale` = bok kafla w metrach, `tint` = jak mocno działa kolor bryły. */
export const SURFACES = {
  sand: { layer: 0, scale: 4, tint: 0.25 },
  sandstone: { layer: 1, scale: 3.2, tint: 0.3 },
  brick: { layer: 2, scale: 2.4, tint: 0.3 },
  plaster: { layer: 3, scale: 5, tint: 0.35 },
  concrete: { layer: 4, scale: 4, tint: 0.3 },
  tile: { layer: 5, scale: 4, tint: 0.25 },
  wood: { layer: 6, scale: 1.2, tint: 0.5 },
  planks: { layer: 7, scale: 1.2, tint: 1 },
  metal: { layer: 8, scale: 1.5, tint: 1 },
  container: { layer: 9, scale: 2.4, tint: 1 },
  cloth: { layer: 10, scale: 0.6, tint: 1 },
  glass: { layer: 11, scale: 1.2, tint: 0.2 },
  paint: { layer: 12, scale: 1.6, tint: 1 },
  bark: { layer: 13, scale: 1, tint: 1 },
  trim: { layer: 14, scale: 2, tint: 0.3 },
} as const;
export type SurfaceName = keyof typeof SURFACES;
const LAYERS = Object.keys(SURFACES).length;

/** Warstwy mikrodetalu oglądanego z bliska: ziarno piasku, pory kamienia i tynku, włókna i rysy. */
const DETAILS = ['grains', 'pores', 'scratches'];
/** Bok kafla mikrodetalu w metrach. */
export const DETAIL_TILE = 0.8;

export interface SurfaceArrays {
  albedo: Texture;
  normal: Texture;
  /** Mikrodetal: normalna w RG, mnożnik jasności w B (0,5 = bez zmian). */
  detail: Texture;
  /** Plamy, zacieki, odcień i drobne poszarpanie w skali metrów, wspólne dla całej mapy. */
  macro: Texture;
  dispose(): void;
}

const COMMON = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2DArray;
in vec2 vUv;
/* Jedno wyjście i dwa przebiegi zamiast dwóch wyjść: shader z dwoma wyjściami ANGLE kompiluje dopiero przy rysowaniu, blokując kartę. */
out vec4 oCol;
uniform bool uMatter;
/* Zawsze 1. Liczba obrotów pętli zależna od uniformu powstrzymuje kompilator HLSL przed rozwijaniem szumu w tysiące instrukcji. */
uniform int uOne;

/* Losowość z tablicy 256×256: kilkanaście razy mniej instrukcji niż hasz całkowitoliczbowy, więc shadery kompilują się szybko. */
uniform sampler2D uRnd;
vec4 rnd4(ivec2 p, int s) { return texelFetch(uRnd, (p + ivec2(s * 37, s * 101)) & 255, 0); }
float h1(ivec2 p, int s) { return rnd4(p, s).x; }
vec2 h2(ivec2 p, int s) { return rnd4(p, s).xy; }
ivec2 wrap(ivec2 p, int per) { return ((p % per) + per) % per; }
ivec2 wrap2(ivec2 p, ivec2 per) { return ((p % per) + per) % per; }

/* Szum gradientowy okresowy: kafel łączy się bez szwu. */
float grad(ivec2 i, vec2 f, int s) { return dot(rnd4(i, s).zw, f); }
float noi(vec2 p, ivec2 per, int s) {
  vec2 fl = floor(p); ivec2 i = ivec2(fl); vec2 f = p - fl;
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = grad(wrap2(i, per), f, s), b = grad(wrap2(i + ivec2(1, 0), per), f - vec2(1, 0), s);
  float c = grad(wrap2(i + ivec2(0, 1), per), f - vec2(0, 1), s), d = grad(wrap2(i + ivec2(1, 1), per), f - vec2(1, 1), s);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 1.5;
}
/* Suma oktaw, wynik ok. -1..1. Wersja z różnym okresem w osiach (słoje, zacieki) liczona wprost. */
float fbm(vec2 uv, ivec2 per, int oct, int s) {
  float a = 0.5, r = 0.0; vec2 p = uv * vec2(per);
  for (int i = 0; i < oct * uOne; i++) { r += a * noi(p, per, s + i); p *= 2.0; per *= 2; a *= 0.5; }
  return r * 1.15;
}
/*
 * Zwykły szum czytamy z gotowej tablicy: warstwa = okres 1..14. Większe okresy to jej powtórzenia, obrócone macierzą całkowitą:
 * kafel nadal się domyka, a powtórki nie układają się w siatkę widoczną na ścianie.
 */
uniform sampler2DArray uN;
float fbm(vec2 uv, int per, int s) {
  vec2 off = vec2(float((s * 37) & 255), float((s * 101) & 255)) / 256.0;
  if (per < 15) return texture(uN, vec3(uv + off, float(per - 1)))[s & 3];
  int b = 11 + s % 4; float a = 0.35 + 0.43 * float(s % 7);
  vec2 m = round(float(per) / float(b) * vec2(cos(a), sin(a)));
  return texture(uN, vec3(vec2(m.x * uv.x - m.y * uv.y, m.y * uv.x + m.x * uv.y) + off, float(b - 1)))[s & 3];
}
/* Cienkie żyłki tam, gdzie szum przechodzi przez zero. */
float ridge(vec2 uv, int per, int s) { return 1.0 - abs(fbm(uv, per, s)) * 1.9; }
/* Komórki: x = odległość do najbliższego punktu, y = różnica do drugiego (krawędzie), z = los komórki. */
vec3 cell(vec2 uv, int per, int s, float jit) {
  vec2 p = uv * float(per); ivec2 i = ivec2(floor(p)); vec2 f = fract(p);
  float d1 = 9.0, d2 = 9.0, id = 0.0;
  for (int k = 0; k < 9 * uOne; k++) {
    int x = k % 3 - 1, y = k / 3 - 1;
    ivec2 c = ivec2(x, y); ivec2 w = wrap(i + c, per);
    vec4 q = rnd4(w, s); vec2 r = vec2(c) + 0.5 + (q.xy - 0.5) * jit - f; float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; id = fract(q.x * 7.31 + q.y * 3.77); } else if (d < d2) d2 = d;
  }
  d1 = sqrt(d1); d2 = sqrt(d2);
  return vec3(d1, d2 - d1, id);
}
vec3 S(float r, float g, float b) { return pow(vec3(r, g, b) / 255.0, vec3(2.2)); }
float sat(float x) { return clamp(x, 0.0, 1.0); }
/* Pęknięcia wzdłuż granic komórek, tylko w miejscach wskazanych maską; grubość zmienia się wzdłuż rysy. */
float crack(vec2 uv, int per, int s, float width, float mask) {
  vec2 w = uv + vec2(fbm(uv, per * 3, s + 3), fbm(uv, per * 3, s + 9)) * 0.055 + vec2(fbm(uv, per * 14, s + 4), fbm(uv, per * 14, s + 7)) * 0.012;
  float e = cell(w, per, s, 1.0).y, k = smoothstep(0.1, 0.45, fbm(uv, max(1, per / 2), s + 20) + mask);
  return (1.0 - smoothstep(0.0, width * (0.35 + 0.65 * k), e)) * smoothstep(0.0, 0.25, k);
}
/* Drobiny wielkości teksela: z bliska ziarno, z daleka same się uśredniają. Wynik -1..1. */
float speck(vec2 uv, float n, int s) { return rnd4(ivec2(uv * n), s).x * 2.0 - 1.0; }

/* h w milimetrach nad najgłębszym miejscem. */
struct Surf { vec3 col; float h; float rough; float metal; float tint; };
/* Kamień albo cegła: e = odległość od krawędzi bloku w metrach, l = położenie 0..1, z = losy bloku. */
struct Block { float e; vec2 l; vec4 z; vec4 z2; };

/* Warstwa muru między y0 i y1 (ułamek kafla o boku T), podzielona na n bloków różnej długości. */
Block course(vec2 uv, float T, float y0, float y1, int r, int n, float jit, float rad, int s) {
  float x = uv.x * float(n) - h1(ivec2(r, 3), s); int c = int(floor(x));
  #define JOINT(k) (float(k) + jit * (h1(ivec2((((k) % n) + n) % n, r), s + 5) - 0.5))
  float a = JOINT(c), b = JOINT(c + 1);
  if (x < a) { c -= 1; b = a; a = JOINT(c); } else if (x >= b) { c += 1; a = b; b = JOINT(c + 1); }
  ivec2 id = ivec2(((c % n) + n) % n, r);
  vec2 size = vec2((b - a) / float(n), y1 - y0) * T, p = vec2((x - a) / float(n), uv.y - y0) * T;
  vec2 d = min(p, size - p), q = max(vec2(rad) - d, 0.0);
  return Block(min(d.x, d.y) < rad ? rad - length(q) : min(d.x, d.y), p / size, rnd4(id, s + 11), rnd4(id, s + 12));
}

/* Kamyki jednej wielkości, do połowy zagrzebane: x = wypukłość 0..1, y = los koloru. */
vec2 pebbles(vec2 uv, int per, int s, float keep) {
  vec2 w = uv + vec2(fbm(uv, per * 2, s + 5), fbm(uv, per * 2, s + 8)) * 0.42 / float(per);
  vec3 v = cell(w, per, s, 0.8);
  float r = 0.14 + 0.3 * fract(v.z * 71.0) * fract(v.z * 71.0), t = v.x / r;
  return vec2(step(1.0 - keep, v.z) * sat(1.35 * sqrt(max(0.0, 1.0 - t * t))), fract(v.z * 913.0));
}

/* Zadeptany piasek: rozmyte, na wpół zasypane odciski butów. Ujemne = wgłębienie, dodatnie = wypchnięty brzeg. */
float steps(vec2 uv, int per, int s) {
  vec2 p = uv * float(per) + vec2(fbm(uv, per * 2, s), fbm(uv, per * 2, s + 1)) * 0.3; ivec2 i = ivec2(floor(p)); float h = 0.0;
  for (int k = 0; k < 9 * uOne; k++) {
    ivec2 c = ivec2(k % 3 - 1, k / 3 - 1); vec4 q = rnd4(wrap(i + c, per), s);
    if (q.x > 0.5) continue;
    float a = q.y * 6.2832; vec2 f = fract(p) - vec2(c) - 0.5 - (q.xy - 0.4) * 0.5;
    f = vec2(cos(a) * f.x + sin(a) * f.y, cos(a) * f.y - sin(a) * f.x);
    /* Podeszwa i obcas. */
    float d = min(length(f * vec2(5.6, 3.1) - vec2(0.0, 0.25)), length(f * vec2(6.4, 5.4) + vec2(0.0, 0.95)) + 0.05);
    h += (smoothstep(1.15, 0.45, d) * -1.0 + smoothstep(0.45, 0.0, abs(d - 1.2)) * 0.4) * (0.15 + 0.85 * q.z * q.z);
  }
  return h;
}

/* Kruszywo i pył; duże plamy koloru dokłada dopiero materiał świata, żeby kafel się nie zdradzał. */
Surf sand(vec2 uv) {
  float lo = fbm(uv, 5, 1), mid = fbm(uv, 17, 2), hi = fbm(uv, 70, 3), fine = fbm(uv, 150, 6);
  float ripple = sin((uv.y * 41.0 + fbm(uv, 3, 7) * 3.2 + fbm(uv, 11, 9) * 0.8) * 6.2831853), rm = smoothstep(0.12, 0.45, fbm(uv, 3, 8));
  float st = steps(uv, 9, 41) * (1.0 - rm);
  vec3 c = mix(S(181., 162., 133.), S(203., 186., 158.), sat(0.5 + lo * 0.35 + mid * 0.5 + hi * 0.45));
  /* Grubsze ziarno zbiera się w dołkach i jest ciemniejsze od pyłu. */
  float coarse = smoothstep(0.02, 0.5, mid + hi * 0.8 - st * 0.35 + 0.05);
  c = mix(c, S(158., 139., 113.), coarse * 0.42);
  c *= 1.0 + fine * 0.2 + speck(uv, 1024.0, 21) * 0.085 + ripple * 0.022 * rm;
  float h = 12.0 + lo * 5.0 + mid * 4.5 + hi * 2.4 + fine * 1.1 + ripple * 1.7 * rm + st * 5.0 * (0.6 + mid);
  float dens = smoothstep(-0.25, 0.5, fbm(uv, 4, 31));
  for (int k = 0; k < 3; k++) {
    vec2 v = pebbles(uv, k == 0 ? 34 : k == 1 ? 78 : 150, 11 + k * 3, (k == 0 ? 0.045 : k == 1 ? 0.16 : 0.34) * (0.25 + dens));
    vec3 pc = v.y < 0.4 ? S(150., 133., 110.) : v.y < 0.75 ? S(181., 164., 139.) : v.y < 0.93 ? S(134., 122., 108.) : S(214., 204., 186.);
    c = mix(c, pc * (1.0 + fine * 0.3), smoothstep(0.05, 0.5, v.x) * 0.72);
    h += v.x * (k == 0 ? 7.0 : k == 1 ? 3.6 : 1.9);
  }
  return Surf(c, h, 0.96, 0.0, 1.0);
}

/* Granice warstw muru na kaflu 3,2 m; 1,2 m i 2,0 m wypadają na spoinie, bo tyle mają cokoły. */
const float ROW[9] = float[9](0.0, 0.1406, 0.2344, 0.375, 0.4844, 0.625, 0.775, 0.8688, 1.0);
Surf sandstone(vec2 uv) {
  float seam = smoothstep(0.0, 0.03, min(uv.y, 1.0 - uv.y));
  vec2 w = uv + (vec2(fbm(uv, 7, 51), fbm(uv, 7, 52)) * 0.0046 + vec2(fbm(uv, 33, 49), fbm(uv, 33, 50)) * 0.0022) * vec2(1.0, seam);
  int r = 0; for (int i = 1; i < 8; i++) if (w.y >= ROW[i]) r = i;
  Block b = course(w, 3.2, ROW[r], ROW[r + 1], r, 4 + int(h1(ivec2(r, 9), 5) * 2.99), 0.62, 0.016, 5);
  float mid = fbm(uv + b.z.xy, 15, 54), hi = fbm(uv, 60, 55), fine = fbm(uv, 160, 57), lo = fbm(uv, 4, 53);
  float strata = fbm(vec2(uv.x + b.z.y, uv.y + b.z.x + uv.x * (b.z2.x - 0.5) * 0.25), ivec2(4, 52), 3, 56);
  /* Obtłuczone krawędzie i narożniki odsłaniają jaśniejszy kamień. */
  float broken = smoothstep(0.16, 0.5, fbm(uv, 13, 60) + 0.1);
  float e = b.e - 0.0035 - 0.004 * hi - 0.03 * broken * smoothstep(-0.1, 0.45, mid + hi * 0.5);
  float body = smoothstep(-0.002, 0.007, e), dome = 1.0 - exp(-max(e, 0.0) / 0.011);
  float smear = smoothstep(0.16, 0.42, fbm(uv, 5, 58) + hi * 0.12) * smoothstep(0.05, 0.012, e);
  vec3 c = mix(S(203., 188., 163.), S(191., 174., 148.), b.z.x);
  c = mix(c, S(188., 178., 162.), smoothstep(0.55, 0.95, b.z.y) * 0.75); c = mix(c, S(186., 162., 132.), smoothstep(0.24, 0.04, b.z.y) * 0.6);
  c *= 0.93 + 0.13 * b.z2.x;
  c *= 1.0 + mid * 0.13 + strata * 0.13 + hi * 0.1 + fine * 0.13 + speck(uv, 1024.0, 22) * 0.045;
  /* Patyna i wykwity soli. */
  float patina = smoothstep(0.0, 0.55, fbm(uv, 6, 64) + (b.z2.y - 0.5) * 0.5 + mid * 0.2);
  c = mix(c, c * vec3(0.8, 0.775, 0.74), patina * 0.6);
  c = mix(c, S(216., 207., 190.), smoothstep(0.3, 0.6, fbm(uv, 5, 65) + hi * 0.15) * 0.38);
  float pit = smoothstep(0.3, 0.52, fbm(uv, 46, 59) + (b.z2.x - 0.5) * 0.22) * body;
  c *= 1.0 - 0.26 * pit;
  c = mix(c, c * 1.1 + 0.02, broken * smoothstep(0.045, 0.01, b.e) * body * 0.7);
  float lost = smoothstep(0.24, 0.46, fbm(uv, 9, 66)) * (1.0 - smear);
  vec3 mortar = mix(S(187., 173., 150.), S(142., 124., 100.), lost * 0.75) * (1.0 + hi * 0.16 + fine * 0.24 + speck(uv, 1024.0, 23) * 0.08);
  float shown = body * (1.0 - smear * 0.8);
  c = mix(mortar, c, shown);
  float tilt = dot(b.l - 0.5, b.z.xy - 0.5) * 7.0 + (b.z2.x - 0.5) * 5.0;
  float face = 11.0 + dome * 5.5 + tilt + mid * 3.4 + strata * 1.5 * (0.4 + b.z.x) + hi * 1.3 + fine * 0.65 - pit * 3.6;
  float h = mix(10.0 + hi * 1.6 + fine * 1.0 - lost * 6.0 + lo, face, shown);
  float k = crack(uv, 3, 63, 0.02, -0.2); h -= k * 6.0; c *= 1.0 - 0.45 * k;
  return Surf(c, h, 0.93, 0.0, 1.0);
}

Surf brick(vec2 uv) {
  float seam = smoothstep(0.0, 0.03, min(uv.y, 1.0 - uv.y));
  vec2 w = uv + vec2(fbm(uv, 24, 71), fbm(uv, 24, 72) * seam) * 0.0021;
  float row = floor(w.y * 28.0);
  Block b = course(w, 2.4, row / 28.0, (row + 1.0) / 28.0, int(row), 10, 0.14, 0.006, 7);
  float mid = fbm(uv + b.z.xy, 24, 75), hi = fbm(uv, 80, 76), fine = fbm(uv, 170, 79), lo = fbm(uv, 4, 77);
  float e = b.e - 0.0045 - 0.0025 * hi - 0.016 * smoothstep(0.15, 0.6, fbm(uv, 17, 70) + hi * 0.3);
  float body = smoothstep(-0.0015, 0.0045, e);
  vec3 c = mix(S(182., 155., 126.), S(199., 176., 147.), b.z.x);
  c = mix(c, S(169., 135., 108.), step(0.72, b.z.y) * 0.7); c = mix(c, S(138., 112., 92.), step(b.z.y, 0.07) * 0.65);
  c *= (0.88 + 0.2 * b.z2.x) * (1.0 + mid * 0.18 + hi * 0.14 + fine * 0.15 + speck(uv, 1024.0, 24) * 0.05);
  vec3 mortar = mix(S(190., 175., 150.), S(152., 134., 110.), smoothstep(0.0, 0.5, lo)) * (1.0 + hi * 0.2 + fine * 0.22);
  /* Resztki pobiały i zaprawa rozmazana po cegłach. */
  float lime = smoothstep(0.2, 0.5, fbm(uv, 4, 78) + hi * 0.22 + mid * 0.1);
  c = mix(mortar, c, body); c = mix(c, S(208., 194., 170.) * (1.0 + fine * 0.1), lime * 0.5);
  float gone = smoothstep(0.34, 0.5, fbm(uv, 7, 80)) * (1.0 - body);
  c *= 1.0 - 0.35 * gone;
  float h = mix(6.0 + hi * 1.2 + fine - gone * 4.0, 10.5 + (b.z2.x - 0.5) * 3.0 + dot(b.l - 0.5, b.z.xy - 0.5) * 2.0 + mid * 1.6 + hi + fine * 0.7, body);
  return Surf(c, h, 0.95, 0.0, 1.0);
}

Surf plaster(vec2 uv) {
  float lo = fbm(uv, 3, 81), mid = fbm(uv, 12, 82), hi = fbm(uv, 60, 83), fine = fbm(uv, 170, 80);
  float trowel = fbm(uv + vec2(mid, lo) * 0.05, 7, 84);
  /* Kilka warstw pobiały różnego wieku. */
  float coat = smoothstep(-0.05, 0.12, fbm(uv + vec2(hi, mid) * 0.006, 5, 89) + mid * 0.25);
  vec3 c = mix(S(207., 192., 167.), S(222., 209., 187.), sat(0.5 + trowel * 0.55 + mid * 0.35));
  c = mix(c, S(196., 183., 160.), (1.0 - coat) * 0.42);
  c *= 1.0 + hi * 0.05 + fine * 0.06 + speck(uv, 1024.0, 25) * 0.022;
  float h = 24.0 + trowel * 3.2 + mid * 1.6 + hi * 0.8 + fine * 0.45 + coat * 0.7;
  /* Włosowate rysy skurczowe i kilka głębszych pęknięć. */
  float hair = crack(uv, 9, 90, 0.018, -0.02), k = crack(uv, 3, 88, 0.014, 0.0);
  c *= 1.0 - 0.2 * hair; h -= hair * 0.8;
  c *= 1.0 - 0.42 * k; h -= k * 3.0;
  /* Drobne odpryski pobiały; duże ubytki aż do muru dokłada materiał świata. */
  float flake = smoothstep(0.3, 0.31, fbm(uv + vec2(mid, trowel) * 0.02, 7, 87) + hi * 0.07 + fine * 0.03 + k * 0.05);
  c = mix(c, S(186., 172., 149.) * (1.0 + hi * 0.14 + fine * 0.2 + speck(uv, 1024.0, 26) * 0.06), flake * 0.7);
  h -= flake * (1.8 - fine * 1.2);
  return Surf(c, h, 0.92, 0.0, 1.0 - flake * 0.35);
}

Surf concrete(vec2 uv) {
  float lo = fbm(uv, 4, 101), mid = fbm(uv, 13, 102), hi = fbm(uv, 70, 103), fine = fbm(uv, 170, 100);
  vec3 c = mix(S(164., 154., 137.), S(188., 178., 160.), sat(0.5 + lo * 0.4 + mid * 0.5));
  c *= 1.0 + hi * 0.12 + fine * 0.13 + speck(uv, 1024.0, 27) * 0.06;
  float h = 14.0 + mid * 1.8 + hi * 0.9 + fine * 0.7 + lo;
  /* Wytarta powierzchnia odsłania kruszywo. */
  float worn = smoothstep(0.06, 0.4, fbm(uv, 5, 107) + mid * 0.3);
  for (int q = 0; q < 2; q++) {
    vec2 v = pebbles(uv, q == 0 ? 90 : 170, 108 + q * 3, 0.5);
    c = mix(c, v.y < 0.5 ? S(138., 128., 114.) : S(200., 190., 172.), smoothstep(0.1, 0.6, v.x) * worn * 0.4); h += v.x * worn * 1.1;
  }
  /* Dylatacje co 2 m, wykruszone i pełne piasku. */
  vec2 g = 0.5 - abs(fract(uv * 2.0) - 0.5);
  float gd = min(g.x, g.y) * 2.0 - 0.0045 - hi * 0.003 - 0.018 * smoothstep(0.22, 0.5, fbm(uv, 16, 109)), seam = 1.0 - smoothstep(-0.001, 0.004, gd);
  float hole = pebbles(uv, 110, 104, 0.09).x, k = crack(uv, 3, 105, 0.013, 0.03), stain = smoothstep(0.08, 0.5, fbm(uv, 5, 106) + hi * 0.08);
  c = mix(c, c * vec3(0.79, 0.765, 0.73), stain * 0.6);
  c = mix(c, S(170., 150., 121.) * (1.0 + fine * 0.25), seam * 0.75);
  c *= (1.0 - 0.24 * hole) * (1.0 - 0.45 * k);
  h -= seam * 5.0 + hole * 1.8 + k * 4.0;
  return Surf(c, h, 0.9 - stain * 0.08, 0.0, 1.0);
}

/* Płyty dziedzińca: różne wymiary, wytarte środki, piasek w szczelinach. W kanale barwienia leży wysokość — sypie się na nią piasek. */
const float SLAB[7] = float[7](0.0, 0.17, 0.32, 0.5, 0.64, 0.845, 1.0);
Surf tile(vec2 uv) {
  float seam = smoothstep(0.0, 0.03, min(uv.y, 1.0 - uv.y));
  vec2 w = uv + (vec2(fbm(uv, 8, 111), fbm(uv, 8, 112)) * 0.0036 + vec2(fbm(uv, 30, 121), fbm(uv, 30, 122)) * 0.0012) * vec2(1.0, seam);
  int r = 0; for (int i = 1; i < 6; i++) if (w.y >= SLAB[i]) r = i;
  Block b = course(w, 4.0, SLAB[r], SLAB[r + 1], r, 4 + int(h1(ivec2(r, 9), 9) * 2.99), 0.6, 0.022, 9);
  float mid = fbm(uv + b.z.xy, 11, 115), hi = fbm(uv, 60, 116), fine = fbm(uv, 170, 120), lo = fbm(uv, 4, 117);
  float e = b.e - 0.006 - 0.003 * hi - 0.035 * smoothstep(0.24, 0.6, fbm(uv, 12, 123) + hi * 0.2);
  float body = smoothstep(-0.002, 0.006, e), dome = 1.0 - exp(-max(e, 0.0) / 0.014);
  vec3 c = mix(S(190., 176., 152.), S(171., 156., 131.), b.z.x);
  c = mix(c, S(172., 163., 148.), step(0.68, b.z.y) * 0.8); c = mix(c, S(177., 152., 122.), step(b.z.y, 0.14) * 0.6);
  c *= (0.89 + 0.18 * b.z2.x) * (1.0 + mid * 0.14 + hi * 0.09 + fine * 0.12 + speck(uv, 1024.0, 28) * 0.05);
  /* Brzegi płyt ciemnieją od brudu, środek jest wyślizgany butami. */
  float rub = smoothstep(0.01, 0.12, e + mid * 0.05);
  c *= 0.87 + 0.15 * rub;
  float pit = smoothstep(0.34, 0.55, fbm(uv, 44, 124)) * body;
  c *= 1.0 - 0.24 * pit;
  float dirt = smoothstep(0.0, 0.5, fbm(uv, 5, 118) + hi * 0.14 + (1.0 - rub) * 0.14);
  c = mix(c, S(166., 147., 119.) * (1.0 + fine * 0.2), dirt * 0.38);
  vec3 joint = S(163., 143., 114.) * (1.0 + hi * 0.16 + fine * 0.3 + speck(uv, 1024.0, 29) * 0.09);
  c = mix(joint, c, body);
  float k = crack(uv, 3, 119, 0.013, -0.02) * body;
  c *= 1.0 - 0.5 * k;
  float h = mix(9.0 + hi * 1.5 + fine * 1.4 + lo, 11.0 + dome * 4.5 + (b.z2.x - 0.5) * 3.5 + dot(b.l - 0.5, b.z.xy - 0.5) * 5.0 + mid * 2.0 + hi * 0.8 + fine * 0.5 - pit * 2.4 - k * 4.0, body);
  return Surf(c, h, mix(0.95, 0.76, body * rub * (1.0 - dirt * 0.8)), 0.0, sat(h / 20.0));
}

/* Zwietrzała deska wzdłuż x: włókna, rozstępy i sęki, które włókna omijają. Kolor zależy od głębokości wypłukania. */
vec3 board(vec2 p, float seed, vec3 grey, vec3 brown, out float h) {
  float bend = 0.0, knot = 0.0;
  for (int k = 0; k < 2; k++) {
    vec2 q = (p - vec2(fract(seed * 3.7 + float(k) * 0.53), fract(seed * 5.3 + float(k) * 0.41))) * vec2(7.0, 26.0); float d2 = dot(q, q);
    bend += q.y * exp(-d2 * 0.55) * 0.016; knot += exp(-d2 * 3.2);
  }
  vec2 g = vec2(p.x + seed, p.y - bend + seed * 0.7);
  float wave = fbm(g, 3, 131) * 0.012, wide = fbm(vec2(g.x, g.y + wave), ivec2(2, 38), 3, 132), thin = fbm(vec2(g.x, g.y + wave), ivec2(5, 150), 2, 133), blot = fbm(p + seed, 4, 134);
  float split = smoothstep(0.42, 0.56, fbm(vec2(g.x, g.y + wave), ivec2(3, 64), 2, 135));
  float weather = sat(0.62 + blot * 0.7 + wide * 0.25);
  vec3 c = mix(brown, grey, weather) * (1.0 + wide * 0.26 + thin * 0.24);
  c *= 1.0 - 0.55 * split; c = mix(c, brown * 0.5, sat(knot) * 0.7);
  h = wide * 1.3 + thin * 0.8 - split * 2.2 + knot * 0.8;
  return c;
}

Surf crate(vec2 uv) {
  float g; vec3 grey = S(163., 153., 138.), brown = S(139., 117., 92.);
  float fr = 0.115; vec2 q = min(uv, 1.0 - uv); float m = min(q.x, q.y);
  float hi = fbm(uv, 70, 141), lo = fbm(uv, 4, 142), fine = fbm(uv, 160, 144);
  float fray = hi * 0.0016 + fine * 0.0012;
  float px = uv.x * 6.0, id = floor(px), fx = fract(px); vec4 z = rnd4(ivec2(int(id), 5), 143);
  float d = (uv.x - uv.y) * 0.7071, bw = 0.06 + fray;
  bool frame = m <= fr + fray, brace = !frame && abs(d) < bw, vert = q.x <= fr + fray;
  float a = vert ? uv.y : uv.x, bb = vert ? q.x : q.y, sd = vert ? step(0.5, uv.x) * 0.4 + 0.1 : step(0.5, uv.y) * 0.4 + 0.3;
  /* Najpierw wybór deski (rama, zastrzał albo wypełnienie), potem jedno malowanie: trzy wywołania potrajały czas kompilacji. */
  vec3 c = board(frame ? vec2(a, bb + sd) : brace ? vec2((uv.x + uv.y) * 0.7071, d + 0.5) : uv.yx + vec2(0.0, id * 0.017), frame ? sd * 2.3 : brace ? 0.77 : z.x + id * 0.31, grey, brown, g);
  float h;
  if (frame) {
    /* Pionowe deski na wierzchu poziomych, każda bita dwoma gwoździami. */
    float e = smoothstep(0.0, 0.007, min(fr + fray - bb, bb + 0.004)); c *= (0.94 + 0.14 * fract(sd * 7.7)) * (0.8 + 0.2 * e);
    h = (vert ? 40.0 : 34.0) + e * 3.0 + g;
    if (!vert) c *= 0.68 + 0.32 * smoothstep(0.0, 0.014, q.x - fr);
    vec2 n1 = vec2(fr * 0.32, fr * 0.68), n2 = n1.yx; float nd = min(length(q - n1), length(q - n2));
    nd = min(nd, min(length(q - vec2(fr * 0.5, 0.36)), length(q - vec2(0.36, fr * 0.5))));
    /* Rdzawy zaciek pod gwoździem. */
    float nail = smoothstep(0.0062, 0.0042, nd); c = mix(c, c * vec3(0.7, 0.58, 0.48), smoothstep(0.022, 0.004, nd) * 0.6);
    c = mix(c, S(92., 78., 68.), nail); h -= nail * 1.5;
  } else if (brace) {
    float e = smoothstep(0.0, 0.006, bw - abs(d));
    c *= 0.78 + 0.22 * e; h = 22.0 + e * 3.0 + g;
  } else {
    float gd = min(fx, 1.0 - fx) / 6.0 + fray - 0.0035 - 0.002 * z.z, gap = smoothstep(-0.001, 0.0045, gd);
    h = mix(0.0, 8.0 + (z.z - 0.5) * 3.0 + g, gap);
    c *= (0.82 + 0.26 * z.y) * (0.3 + 0.7 * gap) * (0.66 + 0.34 * smoothstep(0.0, 0.035, min(abs(d) - bw, m - fr)));
  }
  c *= 1.0 + hi * 0.08 + fine * 0.1; c *= 1.0 - 0.2 * smoothstep(0.1, 0.5, fbm(uv, 5, 145));
  c = mix(c, S(186., 166., 134.), smoothstep(0.3, 0.0, uv.y + lo * 0.2) * 0.28);
  c = mix(c, grey * 1.18, smoothstep(0.012, 0.002, m + fray * 2.0) * 0.4);
  return Surf(c, h, 0.88, 0.0, 0.5);
}

/* Malowane deski: farba spłowiała i popękana wzdłuż słojów, odłazi przy szczelinach. */
Surf planks(vec2 uv) {
  float px = uv.x * 6.0, id = floor(px), fx = fract(px), g; vec4 z = rnd4(ivec2(int(id), 9), 154);
  float by = min(abs(uv.y - 0.16), abs(uv.y - 0.84)); bool bar = by < 0.055;
  vec3 wood = board(bar ? uv + vec2(0.0, 0.3) : uv.yx + vec2(0.0, id * 0.021), bar ? 0.63 : z.x + id * 0.41, S(160., 146., 126.), S(136., 108., 80.), g);
  float hi = fbm(uv, 70, 151), lo = fbm(uv, 4, 152), fine = fbm(uv, 160, 155);
  float gd = min(fx, 1.0 - fx) / 6.0 + hi * 0.0025 - 0.0035, gap = smoothstep(-0.001, 0.0045, gd);
  float edge = smoothstep(0.02, 0.0, gd) * 0.12;
  float worn = smoothstep(0.235, 0.27, fbm(vec2(uv.x + z.y, uv.y), ivec2(16, 4), 5, 153) * 0.75 + lo * 0.22 + hi * 0.1 + edge + g * 0.02);
  float check = smoothstep(0.35, 0.6, fbm(vec2(uv.x, uv.y + z.x), ivec2(70, 9), 3, 156));
  float v = 0.63 + 0.12 * (z.z - 0.5) + lo * 0.1 + fine * 0.05 + g * 0.012 - check * 0.08;
  vec3 c = mix(vec3(v), wood, worn);
  float h = mix(1.0, 9.0 + (z.y - 0.5) * 2.0 + g + (1.0 - worn) * 0.9 - check * 0.6 * (1.0 - worn), gap);
  /* Poprzeczki. */
  if (bar) { float e = smoothstep(0.0, 0.006, 0.055 - by); c = mix(vec3(v * 1.02), wood, worn) * (0.82 + 0.18 * e); h = 24.0 + e * 2.0 + g * 0.6; gap = 1.0; }
  else c *= 0.72 + 0.28 * smoothstep(0.0, 0.022, by - 0.055);
  c *= (0.32 + 0.68 * gap) * (1.0 + hi * 0.05);
  return Surf(c, h, mix(0.72, 0.9, worn), 0.0, 1.0 - worn);
}

/* Rdza ma trzy barwy: ciemny strup, pomarańczowy nalot i brunatny brzeg. */
vec3 rustColor(vec2 uv, float k) {
  float n = fbm(uv, 40, 165), f = fbm(uv, 150, 166);
  return mix(mix(S(104., 74., 56.), S(134., 98., 72.), sat(0.5 + n * 1.3)), S(80., 62., 52.), smoothstep(0.35, 0.8, k + n * 0.4)) * (1.0 + f * 0.35);
}
Surf metalCrate(vec2 uv) {
  vec2 q = min(uv, 1.0 - uv); float m = min(q.x, q.y);
  float lo = fbm(uv, 4, 161), mid = fbm(uv, 14, 160), hi = fbm(uv, 70, 162), fine = fbm(uv, 160, 167);
  float frame = smoothstep(0.085, 0.078, m), panel = smoothstep(0.13, 0.142, m);
  float ribs = panel * smoothstep(0.35, 0.6, abs(fract(uv.x * 5.0) - 0.5) * 2.0);
  float h = 20.0 + frame * 10.0 + ribs * 7.0 + hi * 0.15;
  /* Wgniecenia: szerokie i płytkie. */
  h -= panel * 11.0 * smoothstep(0.02, 0.7, fbm(uv, ivec2(4), 2, 168)) + panel * 3.0 * smoothstep(0.1, 0.6, fbm(uv, ivec2(9), 2, 169));
  vec2 bc = vec2(0.042, (floor(uv.y * 8.0) + 0.5) / 8.0), bd = vec2((floor(uv.x * 8.0) + 0.5) / 8.0, 0.042);
  float nd = min(length(vec2(q.x - bc.x, uv.y - bc.y)), length(vec2(uv.x - bd.x, q.y - bd.y))), bolt = smoothstep(0.0125, 0.0095, nd);
  h += bolt * 4.0;
  float edge = smoothstep(0.016, 0.0, abs(m - 0.083)) + smoothstep(0.014, 0.0, m);
  float worn = sat(smoothstep(0.05, 0.4, edge * (0.45 + mid + hi * 0.8)) * 0.8 + smoothstep(0.97, 0.995, ridge(uv + lo * 0.04, 7, 163)) * smoothstep(0.1, 0.4, mid) * 0.4);
  /* Rdza zaczyna się na krawędziach i śrubach, a potem ścieka w dół. */
  float src = 0.17 * smoothstep(0.03, 0.0, abs(m - 0.09)) + 0.2 * smoothstep(0.05, 0.0, m) + 0.16 * smoothstep(0.03, 0.01, nd);
  float rk = fbm(uv, 7, 164) * 0.75 + hi * 0.22 + src, rust = smoothstep(0.4, 0.5, rk);
  float run = smoothstep(0.1, 0.55, fbm(vec2(uv.x, uv.y + lo * 0.02), ivec2(44, 2), 4, 170)) * (smoothstep(0.42, 0.0, 1.0 - uv.y) * 0.7 + 0.25 * smoothstep(0.0, 0.3, lo));
  vec3 c = vec3(0.6 + lo * 0.1 + mid * 0.05 + hi * 0.03 + fine * 0.03);
  c = mix(c, vec3(0.7), smoothstep(0.0, 0.5, fbm(uv, 3, 171)) * 0.3);
  c *= 1.0 - 0.3 * smoothstep(0.022, 0.0, abs(m - 0.135)) - 0.25 * smoothstep(0.022, 0.011, nd) * (1.0 - bolt);
  c = mix(c, c * vec3(0.72, 0.53, 0.4), max(run * 0.75, smoothstep(0.24, 0.42, rk) * 0.6));
  c = mix(c, S(133., 128., 120.), worn); c = mix(c, rustColor(uv, rk), rust);
  c = mix(c, S(178., 160., 131.), smoothstep(0.25, 0.0, uv.y + lo * 0.2) * 0.35);
  h -= rust * (0.6 - hi * 0.8) - worn * -0.2;
  return Surf(c, h, mix(mix(0.62, 0.46, worn), 0.92, rust), worn * 0.7 * (1.0 - rust), (1.0 - worn) * (1.0 - rust) * (1.0 - run * 0.3));
}

Surf container(vec2 uv) {
  float r = abs(fract(uv.x * 9.0) - 0.5) * 2.0, rib = smoothstep(0.3, 0.55, r);
  float lo = fbm(uv, 4, 171), mid = fbm(uv, 12, 177), hi = fbm(uv, 80, 172), fine = fbm(uv, 160, 178);
  float h = 6.0 + rib * 24.0 + hi * 0.15 - 8.0 * smoothstep(0.05, 0.7, fbm(uv, ivec2(4), 2, 179));
  float streak = smoothstep(0.08, 0.5, fbm(vec2(uv.x, uv.y + lo * 0.02), ivec2(40, 2), 4, 173));
  float rk = fbm(uv, 6, 174) * 0.8 + hi * 0.2 + streak * 0.08 + 0.05 * smoothstep(0.2, 0.0, abs(r - 0.42)), rust = smoothstep(0.56, 0.66, rk);
  vec3 c = vec3(0.59 + lo * 0.08 + mid * 0.05 + hi * 0.03 + fine * 0.03);
  c = mix(c, vec3(0.68), smoothstep(0.0, 0.5, fbm(uv, 3, 176)) * 0.28);
  c = mix(c, c * vec3(0.76, 0.62, 0.5), streak * 0.6 * smoothstep(-0.1, 0.35, lo));
  /* Przebarwienia i drobne ogniska; duże zacieki dokłada materiał świata, żeby nie powtarzały się co kafel. */
  c = mix(c, c * vec3(0.74, 0.56, 0.44), smoothstep(0.34, 0.6, rk) * 0.6);
  c = mix(c, rustColor(uv, rk), rust); h -= rust * (0.6 - hi);
  float dust = smoothstep(0.0, 0.6, fbm(uv, 3, 175)); c = mix(c, S(182., 164., 134.), dust * 0.17);
  return Surf(c, h, mix(0.6, 0.92, rust), 0.0, (1.0 - rust) * (1.0 - dust * 0.2));
}

Surf burlap(vec2 uv) {
  vec2 p = uv * 44.0; vec2 f = fract(p) - 0.5; ivec2 i = ivec2(floor(p));
  bool over = ((i.x + i.y) & 1) == 0; float t = over ? 1.0 - 4.0 * f.y * f.y : 1.0 - 4.0 * f.x * f.x;
  float th = h1(wrap(over ? ivec2(0, i.y) : ivec2(i.x, 1), 44), 181), lo = fbm(uv, 3, 182), hi = fbm(uv, 60, 183);
  vec3 c = vec3(0.63 + 0.12 * (th - 0.5) + lo * 0.16 + hi * 0.1) * (0.76 + 0.24 * sat(t + 0.2)) * vec3(1.0, 0.985, 0.96);
  return Surf(c, 5.0 + t * 0.9 + lo * 4.0 + hi * 0.5, 0.96, 0.0, 1.0);
}

/* Okno: spękana farba na ramie, szyba w głębi, za nią zasłona. Metaliczność szyby niesie informację „tu jest szkło”. */
Surf window_(vec2 uv) {
  vec2 q = min(uv, 1.0 - uv); float m = min(q.x, q.y), hi = fbm(uv, 50, 193);
  float bars = min(abs(uv.x - 0.5), min(abs(uv.y - 0.36), abs(uv.y - 0.68)));
  float rim = max(smoothstep(0.077, 0.073, m), smoothstep(0.024, 0.02, bars)), g;
  vec3 wc = board(q.x < q.y ? uv.yx : uv, 0.4, S(158., 145., 126.), S(118., 96., 74.), g);
  wc = mix(S(172., 164., 148.) * (1.0 + hi * 0.1), wc, smoothstep(0.0, 0.2, fbm(uv, 12, 194) + hi * 0.3));
  float ed = min(m - 0.075, bars - 0.022), dirt = sat(0.3 + fbm(uv, 4, 191) * 0.8 + fbm(uv, 60, 192) * 0.4 + 0.7 * smoothstep(0.035, 0.0, ed) + 0.3 * smoothstep(0.4, 0.0, uv.y));
  vec3 gc = mix(S(26., 30., 33.), S(139., 129., 112.), dirt * 0.34);
  wc *= 0.7 + 0.3 * smoothstep(0.0, 0.008, max(0.077 - m, 0.024 - bars));
  return Surf(mix(gc, wc, rim), rim * 26.0 + g * rim, mix(0.1 + dirt * 0.3, 0.86, rim), 0.0, 0.0);
}

Surf paint(vec2 uv) {
  float lo = fbm(uv, 3, 201), mid = fbm(uv, 12, 205), hi = fbm(uv, 80, 202);
  float dust = smoothstep(-0.1, 0.6, fbm(uv, 4, 204) + mid * 0.2);
  float rk = fbm(uv, 7, 206) + hi * 0.25, rust = smoothstep(0.5, 0.6, rk);
  vec3 c = vec3(0.6 + lo * 0.07 + mid * 0.04 + hi * 0.03); c = mix(c, S(182., 164., 134.), dust * 0.12);
  c = mix(c, c * vec3(0.72, 0.54, 0.42), smoothstep(0.3, 0.52, rk) * 0.6);
  c = mix(c, rustColor(uv, rk), rust);
  return Surf(c, 5.0 + hi * 0.12 + lo * 1.5, mix(mix(0.46, 0.82, dust), 0.92, rust), 0.0, (1.0 - dust * 0.14) * (1.0 - rust));
}

Surf bark(vec2 uv) {
  float n = fbm(uv, 8, 211); vec2 p = vec2(uv.x * 6.0, uv.y * 5.0 + n * 0.3); float row = floor(p.y);
  float fx = fract(p.x + 0.5 * mod(row, 2.0)) - 0.5, fy = fract(p.y);
  float sc = sat(1.0 - abs(fx) * 1.7 - fy * 0.55), hi = fbm(uv, ivec2(70, 14), 4, 212);
  vec3 c = mix(vec3(0.26, 0.225, 0.19), vec3(0.66, 0.61, 0.54), sat(sc + hi * 0.6));
  return Surf(c, sc * 16.0 + hi * 5.0, 0.95, 0.0, 1.0);
}

Surf trim(vec2 uv) {
  float lo = fbm(uv, 4, 221), mid = fbm(uv, 14, 222), hi = fbm(uv, 60, 223), fine = fbm(uv, 150, 225);
  vec3 c = mix(S(201., 188., 165.), S(220., 208., 187.), sat(0.5 + lo * 0.5 + mid * 0.5)) * (1.0 + hi * 0.08 + fine * 0.12 + speck(uv, 1024.0, 30) * 0.035);
  float pit = smoothstep(0.4, 0.58, fbm(uv, 40, 224)), chip = smoothstep(0.4, 0.47, fbm(uv, 9, 226) + hi * 0.12), k = crack(uv, 4, 227, 0.016, -0.08);
  c = mix(c, c * vec3(0.8, 0.775, 0.74), smoothstep(0.05, 0.5, fbm(uv, 5, 228) + mid * 0.2) * 0.55);
  c = mix(c, S(186., 168., 140.) * (1.0 + fine * 0.2), chip * 0.6); c *= (1.0 - 0.22 * pit) * (1.0 - 0.45 * k);
  return Surf(c, 12.0 + mid * 1.8 + hi * 0.9 + fine * 0.6 - pit * 2.2 - chip * 2.5 - k * 3.0, 0.92, 0.0, 1.0);
}

/* --- mikrodetal: kafel 0,8 m, teksel poniżej milimetra --- */
Surf grains(vec2 uv) {
  float n = fbm(uv, 40, 301), f = fbm(uv, 120, 302); vec3 a = cell(uv, 150, 303, 1.0), b = cell(uv, 330, 304, 1.0);
  float big = smoothstep(0.5, 0.12, a.x) * step(0.55, a.z), sm = smoothstep(0.55, 0.1, b.x);
  float v = 0.5 + n * 0.1 + f * 0.1 + (b.z - 0.5) * 0.34 * sm + (fract(a.z * 37.0) - 0.45) * 0.5 * big;
  return Surf(vec3(v), 2.0 + n * 0.9 + f * 0.4 + sm * 0.55 + big * 1.5, 1.0, 0.0, 1.0);
}
Surf pores(vec2 uv) {
  float n = fbm(uv, 30, 311), f = fbm(uv, 110, 312); vec3 a = cell(uv + vec2(f, n) * 0.003, 95, 313, 1.0);
  float hole = smoothstep(0.3, 0.12, a.x) * step(0.8, a.z), g = speck(uv, 1024.0, 314);
  return Surf(vec3(0.5 + n * 0.13 + f * 0.13 + g * 0.035 - hole * 0.17), 2.0 + n * 0.8 + f * 0.55 + g * 0.05 - hole * 1.1, 1.0, 0.0, 1.0);
}
Surf scratches(vec2 uv) {
  float n = fbm(uv, 26, 321), f = fbm(uv, 120, 322), g = speck(uv, 1024.0, 323), l = 0.0;
  for (int i = 0; i < 3 * uOne; i++) { vec2 m = i == 0 ? vec2(5.0, 1.0) : i == 1 ? vec2(-3.0, 4.0) : vec2(2.0, -7.0);
    float x = dot(uv, m) * 9.0 + n * 0.12, id = floor(x); vec4 q = rnd4(ivec2(int(id), i), 324); float along = fract(dot(uv, vec2(-m.y, m.x)) + q.x);
    l += step(0.5, q.y) * smoothstep(0.03, 0.0, abs(fract(x) - 0.5)) * smoothstep(0.0, 0.05, along) * smoothstep(0.1 + q.z * 0.35, 0.05, along); }
  return Surf(vec3(0.5 + n * 0.08 + f * 0.09 + g * 0.03 + l * 0.12), 2.0 + n * 0.25 + f * 0.22 - l * 0.25, 1.0, 0.0, 1.0);
}
`;

const PAINTER: Record<SurfaceName, string> = {
  sand: 'sand', sandstone: 'sandstone', brick: 'brick', plaster: 'plaster', concrete: 'concrete', tile: 'tile', wood: 'crate', planks: 'planks',
  metal: 'metalCrate', container: 'container', cloth: 'burlap', glass: 'window_', paint: 'paint', bark: 'bark', trim: 'trim',
};

const VERT = /* glsl */ `
out vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** Tablica szumu: warstwa p ma okres p+1 komórek na kafel i cztery niezależne ziarna w kanałach. */
const NOISE = /* glsl */ `
precision highp float; precision highp int;
in vec2 vUv; out vec4 o;
uniform sampler2D uRnd; uniform int uPer;
vec2 g(ivec2 p, int s) { return texelFetch(uRnd, (p + ivec2(s * 37, s * 101)) & 255, 0).zw; }
void main() {
  vec4 r = vec4(0.0); float a = 0.5; int per = uPer;
  for (int i = 0; i < 9; i++) {
    if (per > 170) break;
    vec2 p = vUv * float(per), fl = floor(p), f = p - fl, u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    ivec2 q0 = ivec2(fl) % per, q1 = (q0 + 1) % per;
    for (int c = 0; c < 4; c++) {
      int s = c * 9 + i + uPer * 40;
      r[c] += a * mix(mix(dot(g(q0, s), f), dot(g(ivec2(q1.x, q0.y), s), f - vec2(1, 0)), u.x),
                      mix(dot(g(ivec2(q0.x, q1.y), s), f - vec2(0, 1)), dot(g(q1, s), f - vec2(1, 1)), u.x), u.y);
    }
    per *= 2; a *= 0.5;
  }
  o = r * 1.725;
}`;

/** Tyle milimetrów wysokości mieści się w zakresie 0..1; pilnuje dokładności bufora i siły cieniowania szczelin. */
const DEPTH = 40;

export async function bakeSurfaces(r: WebGLRenderer, size: number, anisotropy: number): Promise<SurfaceArrays> {
  const scene = new Scene();
  const cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new Mesh(new PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  scene.add(quad);
  const mk = (frag: string, uniforms: Record<string, { value: unknown }>): ShaderMaterial =>
    new ShaderMaterial({ glslVersion: GLSL3, vertexShader: VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, toneMapped: false });

  const half = { type: HalfFloatType, format: RGBAFormat, minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false, wrapS: RepeatWrapping, wrapT: RepeatWrapping };
  const color = new WebGLRenderTarget(size, size, half), matter = new WebGLRenderTarget(size, size, half);
  const opt = {
    format: RGBAFormat, type: UnsignedByteType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter,
    wrapS: RepeatWrapping, wrapT: RepeatWrapping, anisotropy, depthBuffer: false,
  };
  const albedo = new WebGLArrayRenderTarget(size, size, LAYERS, { ...opt, colorSpace: SRGBColorSpace });
  const normal = new WebGLArrayRenderTarget(size, size, LAYERS, opt);
  const detail = new WebGLArrayRenderTarget(size, size, DETAILS.length, { ...opt, anisotropy: 2 });
  albedo.texture.wrapR = normal.texture.wrapR = detail.texture.wrapR = ClampToEdgeWrapping;
  const macro = new WebGLRenderTarget(512, 512, { ...opt, anisotropy: 1 });

  const uCol = { value: color.texture };
  const uMat = { value: matter.texture };
  const uMatter = { value: false };
  const uRelief = { value: 1 };
  const uDetail = { value: 0 };
  const rng = new Rng(9001);
  const table = new Float32Array(256 * 256 * 4);
  for (let i = 0; i < table.length; i += 4) {
    const a = rng.next() * Math.PI * 2;
    table.set([rng.next(), rng.next(), Math.cos(a), Math.sin(a)], i);
  }
  const rnd = new DataTexture(table, 256, 256, RGBAFormat, FloatType);
  rnd.needsUpdate = true;
  const noise = new WebGLArrayRenderTarget(512, 512, 14, {
    type: HalfFloatType, format: RGBAFormat, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter,
    wrapS: RepeatWrapping, wrapT: RepeatWrapping, depthBuffer: false,
  });
  const uPer = { value: 1 };
  const makeNoise = mk(NOISE, { uRnd: { value: rnd }, uPer });
  const names = Object.keys(SURFACES) as SurfaceName[];
  const painter = (fn: string): ShaderMaterial =>
    mk(`${COMMON}\nvoid main() { Surf s = ${fn}(vUv); oCol = uMatter ? vec4(s.h / ${DEPTH.toFixed(1)}, s.rough, s.metal, 1.0) : vec4(max(s.col, 0.0), s.tint); }`, { uMatter, uOne: { value: 1 }, uRnd: { value: rnd }, uN: { value: noise.texture } });
  const paint = names.map((n) => painter(PAINTER[n]));
  const HEAD = 'precision highp float;\nin vec2 vUv;\nout vec4 o;\nuniform sampler2D uCol, uMat;\nuniform float uRelief, uDetail;\n';
  // Szczeliny przyciemniamy w kolorze według tego, ile nieba widać znad sąsiednich tekseli; wypukłe krawędzie są wytarte i jaśniejsze.
  const finCol = mk(
    `${HEAD}void main() {
      ivec2 sz = textureSize(uMat, 0); ivec2 p = ivec2(gl_FragCoord.xy);
      float h = texelFetch(uMat, p, 0).r, occ = 0.0, bump = 0.0, k = uRelief * float(sz.x);
      for (int i = 0; i < 8; i++) {
        float a = float(i) * 0.7854 + 0.3, top = 0.0; vec2 d = vec2(cos(a), sin(a));
        for (int j = 0; j < 4; j++) {
          float r = float(j * j * 2 + 1) * float(sz.x) / 1024.0 + 0.5; ivec2 q = (p + ivec2(round(d * r)) + sz) % sz;
          float t = (texelFetch(uMat, q, 0).r - h) * k / r; top = max(top, t); if (j == 1) bump -= t;
        }
        occ += top / sqrt(1.0 + top * top);
      }
      vec4 c = texelFetch(uCol, p, 0);
      o = vec4(c.rgb * (1.0 - clamp(occ / 8.0 * 0.85, 0.0, 0.5)) * (1.0 + clamp(bump / 8.0, 0.0, 0.25) * 0.4), c.a);
    }`,
    { uCol, uMat, uRelief },
  );
  const finNor = mk(
    `${HEAD}void main() {
      ivec2 sz = textureSize(uMat, 0); ivec2 p = ivec2(gl_FragCoord.xy);
      #define H(x, y) texelFetch(uMat, (p + ivec2(x, y) + sz) % sz, 0).r
      float dx = (H(1, 0) - H(-1, 0)) * 2.0 + H(1, 1) - H(-1, 1) + H(1, -1) - H(-1, -1);
      float dy = (H(0, 1) - H(0, -1)) * 2.0 + H(1, 1) - H(1, -1) + H(-1, 1) - H(-1, -1);
      vec3 n = normalize(vec3(-dx, -dy, 8.0 / (uRelief * float(sz.x))));
      vec4 m = texelFetch(uMat, p, 0);
      o = vec4(n.xy * 0.5 + 0.5, uDetail > 0.5 ? texelFetch(uCol, p, 0).r : m.g, m.b);
    }`,
    { uCol, uMat, uRelief, uDetail },
  );
  const paintDetail = DETAILS.map((n) => painter(n));
  // R i B: plamy i odcień, G: pionowe zacieki, A: poszarpane brzegi.
  const paintMacro = mk(`${COMMON}\nvoid main() {
    float a = fbm(vUv, 4, 401), b = fbm(vUv, 9, 402); vec2 w = vUv + vec2(b, a) * 0.004;
    float st = fbm(vec2(w.x, w.y), ivec2(90, 3), 4, 403) + fbm(vec2(w.x, w.y), ivec2(24, 4), 3, 404) * 0.6;
    oCol = clamp(vec4(a * 0.8 + 0.5, st * 0.75 + 0.5, fbm(vUv, 5, 405) * 0.8 + 0.5, fbm(vUv, 30, 406) * 0.8 + 0.5), 0.0, 1.0); }`, { uOne: { value: 1 }, uRnd: { value: rnd }, uN: { value: noise.texture } });

  // Kompilacja wszystkich malarzy naraz, w wątkach sterownika.
  const warm = new Scene();
  const all = [makeNoise, ...paint, ...paintDetail, paintMacro, finCol, finNor];
  for (const m of all) {
    const q = new Mesh(quad.geometry, m);
    q.frustumCulled = false;
    warm.add(q);
  }
  r.setRenderTarget(color);
  await r.compileAsync(warm, cam);

  const auto = r.autoClear;
  r.autoClear = false;
  const pass = (m: ShaderMaterial, rt: WebGLRenderTarget | WebGLArrayRenderTarget, layer = 0): void => {
    quad.material = m;
    r.setRenderTarget(rt, layer);
    r.render(scene, cam);
  };
  const both = (m: ShaderMaterial): void => {
    uMatter.value = false;
    pass(m, color);
    uMatter.value = true;
    pass(m, matter);
  };
  // Mipmapy tablicy liczymy raz, po ostatniej warstwie.
  albedo.texture.generateMipmaps = normal.texture.generateMipmaps = false;
  for (let p = 0; p < 14; p++) {
    uPer.value = p + 1;
    noise.texture.generateMipmaps = p === 13;
    pass(makeNoise, noise, p);
  }
  for (const [i, name] of names.entries()) {
    const { layer, scale } = SURFACES[name];
    uRelief.value = DEPTH / 1000 / scale;
    both(paint[i]);
    if (i === names.length - 1) albedo.texture.generateMipmaps = normal.texture.generateMipmaps = true;
    pass(finCol, albedo, layer);
    pass(finNor, normal, layer);
  }
  uRelief.value = DEPTH / 1000 / DETAIL_TILE;
  uDetail.value = 1;
  detail.texture.generateMipmaps = false;
  for (const [i, m] of paintDetail.entries()) {
    both(m);
    detail.texture.generateMipmaps = i === DETAILS.length - 1;
    pass(finNor, detail, i);
  }
  pass(paintMacro, macro);
  r.setRenderTarget(null);
  r.autoClear = auto;
  for (const m of all) m.dispose();
  color.dispose();
  matter.dispose();
  rnd.dispose();
  noise.dispose();
  quad.geometry.dispose();
  return {
    albedo: albedo.texture, normal: normal.texture, detail: detail.texture, macro: macro.texture,
    dispose: () => {
      for (const t of [albedo, normal, detail, macro]) t.dispose();
    },
  };
}
