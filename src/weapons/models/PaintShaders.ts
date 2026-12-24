/** Malarze wzorów: każda funkcja GLSL zwraca barwę liniową i maskę wykończenia (0 = powłoka A, 1 = powłoka B). Wszystkie łączą się bez szwu. */

/** Szum fraktalny w czterech kanałach: R i G = duże plamy, B = średnie, A = drobne ziarno. */
export const NOISE = /* glsl */ `
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 o;
vec4 rnd(ivec2 p, int s) {
  uvec3 v = uvec3(p.x, p.y, s) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec4(vec3(v), float(v.x ^ v.y)) / 4294967295.0;
}
vec2 dir(ivec2 p, int per, int s) { float a = rnd(((p % per) + per) % per, s).x * 6.2831853; return vec2(cos(a), sin(a)); }
float noi(vec2 p, int per, int s) {
  vec2 fl = floor(p); ivec2 i = ivec2(fl); vec2 f = p - fl, u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(dot(dir(i, per, s), f), dot(dir(i + ivec2(1, 0), per, s), f - vec2(1, 0)), u.x),
    mix(dot(dir(i + ivec2(0, 1), per, s), f - vec2(0, 1)), dot(dir(i + ivec2(1, 1), per, s), f - vec2(1, 1)), u.x), u.y) * 1.5;
}
float fbm(int per, int oct, int s) {
  float a = 0.62, r = 0.0;
  for (int i = 0; i < oct; i++) { r += a * noi(vUv * float(per), per, s + i); per *= 2; a *= 0.5; }
  return r;
}
void main() { o = vec4(fbm(3, 6, 1), fbm(3, 6, 20), fbm(9, 4, 40), fbm(36, 2, 60)); }`;

const COMMON = /* glsl */ `
precision highp float;
precision highp int;
in vec2 vUv;
out vec4 o;
uniform sampler2D uN;
/* Paleta, parametry malarza i bok teksela. */
uniform vec3 uC[5];
uniform vec4 uP;
uniform float uPx;
const float TAU = 6.2831853;
vec4 rnd(ivec2 p, int s) {
  uvec3 v = uvec3(p.x, p.y, s) * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y; v ^= v >> 16u; v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return vec4(vec3(v), float(v.x ^ v.y)) / 4294967295.0;
}
ivec2 wrap(ivec2 p, int per) { return ((p % per) + per) % per; }
uniform float uLod;
vec4 n(vec2 p) { return textureLod(uN, p, uLod); }
/* Szum bez drobnych oktaw: gładkie krawędzie plam. */
vec4 ns(vec2 p, float l) { return textureLod(uN, p, l); }
float sat(float x) { return clamp(x, 0.0, 1.0); }
/* Krawędź szerokości dwóch tekseli; d w jednostkach uv * k. */
float st(float d, float k) { return smoothstep(-1.0, 1.0, d / (uPx * k)); }
float aa(float d) { return smoothstep(-1.0, 1.0, d / max(fwidth(d), 1e-5)); }
vec3 ramp(float t) {
  t = sat(t) * 4.0;
  vec3 c = mix(uC[0], uC[1], smoothstep(0.0, 1.0, t));
  c = mix(c, uC[2], smoothstep(1.0, 2.0, t));
  c = mix(c, uC[3], smoothstep(2.0, 3.0, t));
  return mix(c, uC[4], smoothstep(3.0, 4.0, t));
}
/* Komórki: xy = wektor od najbliższego punktu, z = różnica do drugiego; id komórki przez out. */
vec3 cell(vec2 uv, int per, int s, float jit, out ivec2 id) {
  vec2 p = uv * float(per); ivec2 i = ivec2(floor(p)); vec2 f = fract(p), best = vec2(0); float d1 = 9.0, d2 = 9.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 c = ivec2(x, y), w = wrap(i + c, per);
    vec2 r = f - vec2(c) - 0.5 - (rnd(w, s).xy - 0.5) * jit; float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; best = r; id = w; } else if (d < d2) d2 = d;
  }
  return vec3(best, sqrt(d2) - sqrt(d1));
}
/* Komórki z prawdziwą odległością od granicy (w komórkach): a, b = najbliższa i sąsiednia, q = wektor od środka. */
float cell2(vec2 uv, int per, int s, float jit, out ivec2 a, out ivec2 b, out vec2 q) {
  vec2 p = uv * float(per); ivec2 i = ivec2(floor(p)); vec2 f = fract(p), q2 = vec2(0); float d1 = 9.0, d2 = 9.0; a = b = ivec2(0); q = vec2(0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    ivec2 c = ivec2(x, y), w = wrap(i + c, per); vec2 r = f - vec2(c) - 0.5 - (rnd(w, s).xy - 0.5) * jit; float d = dot(r, r);
    if (d < d1) { d2 = d1; q2 = q; b = a; d1 = d; q = r; a = w; } else if (d < d2) { d2 = d; q2 = r; b = w; }
  }
  return (d2 - d1) / (2.0 * max(length(q2 - q), 1e-4));
}
vec2 turn(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(p.x * c + p.y * s, p.y * c - p.x * s); }
/* Zachodzące łuski skierowane w stronę +v: x = przesunięcie w bok, y = odległość od środka 0..1, z = los. */
vec3 shingle(vec2 uv, int per) {
  vec2 p = uv * float(per) * 2.0; int r0 = int(floor((p.y - 1.0) * 2.0));
  for (int k = 0; k < 6; k++) {
    int r = r0 + k; float sh = float(((r % 2) + 2) % 2);
    float cx = floor((p.x - sh) * 0.5 + 0.5) * 2.0 + sh;
    vec2 q = p - vec2(cx, float(r) * 0.5); float d = length(q);
    if (d < 1.0) return vec3(q.x, d, rnd(wrap(ivec2(int(cx), r), per * 4) % ivec2(per * 2, per * 4), 9).x);
  }
  return vec3(0.0, 1.0, 0.5);
}
`;

const P = {
  /** Plamy kamuflażu; p.x = rozciągnięcie wzdłuż broni, p.y = gładkość, p.z = postrzępienie. */
  camo: `
  vec2 w = uv + ns(uv * 3.0, 2.0).rg * uP.z, s = vec2(1.0, uP.x);
  float a = ns(w * s, uP.y).r, b = ns(vec2(w.y * uP.x + 0.37, w.x + 0.11), uP.y).g, c = ns(w * s + vec2(0.53, 0.29), uP.y).g;
  vec3 col = mix(uC[0], uC[1], aa(a - 0.02));
  col = mix(col, uC[2], aa(b - 0.13));
  col = mix(col, uC[3], aa(c - 0.24));
  col = mix(col, uC[4], aa(ns(w.yx * s.yx + 0.77, uP.y).r - 0.42));
  return vec4(col * (1.0 + n(uv * 2.0).a * 0.22), 0.0);`,
  /** Cyfrowe piksele z przesuniętymi wierszami. */
  static: `
  float k = 64.0; vec4 g = rnd(ivec2(int(floor(uv.y * 16.0)), 1), 5);
  vec2 q = uv; if (g.x > 0.72) q.x += (g.y - 0.5) * 0.4;
  ivec2 id = wrap(ivec2(floor(q * k)), 64); vec2 c = (vec2(id) + 0.5) / k; vec4 h = rnd(id, 3) - 0.5;
  vec4 a = ns(c * vec2(1, 2), 2.0), b = ns(c * vec2(1, 2) + vec2(0.43, 0.17), 2.0);
  vec3 col = uC[0];
  if (a.r + h.x * 0.2 > 0.0) col = uC[1];
  if (b.g + h.y * 0.2 > 0.12) col = uC[2];
  if (a.g + h.z * 0.2 > 0.28) col = uC[3];
  float hot = step(0.72, g.x) * step(0.9, h.w + 0.5 + a.b * 0.2); col = mix(col, uC[4], hot);
  return vec4(col * (1.0 + h.w * 0.1), hot);`,
  /** Łuszcząca się powłoka z ogniskami rdzy. */
  oxide: `
  vec4 a = n(uv), b = n(uv.yx * 2.0 + 0.3); float v = a.r + b.b * 0.55 + a.a * 0.16 - uP.x;
  vec3 paint = uC[0] * (1.0 + b.r * 0.25 + a.a * 0.1);
  vec3 rust = mix(uC[2], uC[3], smoothstep(-0.4, 0.5, b.g + a.a * 0.8)); rust = mix(rust, uC[1], smoothstep(0.1, 0.6, a.b + b.a * 0.7));
  float k = smoothstep(-0.02, 0.03, v), rim = smoothstep(-0.13, -0.01, v) * (1.0 - k);
  /* Drobne wykwity poza głównymi ogniskami. */
  float dots = smoothstep(0.42, 0.5, b.b + a.a * 0.45);
  vec3 col = mix(paint * mix(vec3(1), uC[4], rim * 0.75), rust, max(k, dots));
  return vec4(col, max(k, dots));`,
  /** Asfalt ze skośnymi znakami. */
  runway: `
  float s = fract(uv.x + uv.y), d = fract((uv.x - uv.y) * 5.0);
  float grit = n(uv * 3.0).a; vec3 col = uC[0] * (1.0 + grit * 0.5 + n(uv).b * 0.2);
  #define BAND(a, b) (st(s - a, 1.4) * st(b - s, 1.4))
  float worn = smoothstep(-0.75, -0.3, n(uv * 2.0).b + grit * 0.6);
  float hz = BAND(0.5, 0.8); col = mix(col, mix(uC[1], uC[2], st(abs(d - 0.5) - 0.25, 7.0)), hz * worn);
  float wl = BAND(0.43, 0.47) + BAND(0.83, 0.845) + BAND(0.1, 0.112); col = mix(col, uC[3], wl * worn);
  return vec4(col, max(hz, wl) * worn);`,
  /** Ciemna stal po bębnowaniu z kamieniami. */
  stonewash: `
  float a = n(vec2(uv.x * 2.0 + uv.y, uv.y * 9.0)).b, b = n(vec2(uv.x * 7.0 - uv.y * 3.0, uv.y * 2.0 + uv.x) + 0.4).b, c = n(vec2(uv.y * 8.0 + uv.x * 5.0, uv.x * 2.0) + 0.7).b;
  float s = max(max(smoothstep(0.22, 0.6, a), smoothstep(0.26, 0.62, b)), smoothstep(0.3, 0.62, c));
  s = max(s * 0.7, smoothstep(0.3, 0.7, n(uv * 3.0).a) * 0.5);
  return vec4(mix(uC[0] * (1.0 + n(uv).r * 0.4), uC[1], s * 0.75), s);`,
  /** Fale seigaiha: zachodzące koła z pierścieniami. */
  foam: `
  vec3 q = shingle(uv, 7); float t = q.y * 4.0, f = abs(fract(t) - 0.5);
  float ring = st(0.5 - f - 0.27, 56.0), rim = st(q.y - 0.93, 14.0);
  vec3 sea = mix(uC[0], uC[1], sat(0.5 + ns(uv, 2.0).r * 1.2) * 0.7 + q.z * 0.3);
  vec3 col = mix(sea, uC[2], ring * step(q.y, 0.93) * smoothstep(0.1, 0.35, q.y));
  return vec4(mix(col, uC[3], rim), max(rim, ring * 0.6));`,
  /** Plaster miodu: woskowe ścianki, część komórek pełna. */
  comb: `
  vec2 p = uv * vec2(12.0, 14.0); float r = floor(p.y); vec2 best = vec2(9); ivec2 id = ivec2(0);
  for (int k = 0; k < 2; k++) { float y = r + float(k), sh = mod(y, 2.0) * 0.5; float x = floor(p.x - sh + 0.5) + sh;
    vec2 q = vec2(p.x - x, (p.y - y) * 0.857); if (dot(q, q) < dot(best, best)) { best = q; id = ivec2(int(floor(x)), int(y)); } }
  vec2 a = abs(best); float d = max(a.x, a.x * 0.5 + a.y * 0.866); id = ivec2(((id.x % 12) + 12) % 12, id.y % 14);
  vec4 h = rnd(id, 4); float full = step(0.3, h.x + ns(uv, 3.0).r * 0.8);
  float wall = st(d - 0.43, 13.0), lip = st(d - 0.37, 13.0) * (1.0 - wall);
  vec3 honey = mix(uC[1], uC[2], sat(h.y * 0.6 + (0.4 - d) * 0.9 + best.y * 0.7));
  vec3 col = mix(uC[0] * (0.6 + h.z * 0.5), honey, full); col = mix(col, col * 0.55, lip); col = mix(col, uC[3], wall);
  return vec4(col, full * (1.0 - wall));`,
  /** Splot węglowy 2/2; p.x = nitek na kafel. */
  twill: `
  vec2 p = uv * uP.x; ivec2 i = ivec2(floor(p)); vec2 f = fract(p) - 0.5; bool warp = (((i.x + i.y) % 4) + 4) % 4 < 2;
  float across = warp ? f.x : f.y, along = warp ? f.y : f.x;
  float tow = 1.0 - pow(abs(across) * 2.0, 3.0) * 0.75, fib = n(warp ? vec2(uv.x * 12.0, uv.y * 2.0) : vec2(uv.y * 12.0, uv.x * 2.0)).a;
  float lit = (warp ? 0.34 : 1.0) * tow * (0.85 + 0.3 * along) * (1.0 + fib * 0.35);
  vec3 col = mix(uC[0], uC[1], lit);
  /* Barwna nitka co kilka splotów. */
  float t = step(0.5, uP.y) * (warp && i.x % 16 == 3 ? 1.0 : 0.0); col = mix(col, uC[2] * (0.4 + 0.6 * tow), t);
  return vec4(col, warp ? 0.0 : 1.0);`,
  /** Mapa warstwicowa. */
  contour: `
  float h = ns(uv, 2.5).r * 11.0 + 40.0, i = floor(h), w = fwidth(h), f = abs(fract(h + 0.5) - 0.5);
  float major = mod(floor(h + 0.5), 5.0) < 0.5 ? 1.0 : 0.0, ln = 1.0 - smoothstep(0.0, 1.0, (f - mix(0.035, 0.085, major)) / max(w, 1e-4) * 0.7);
  vec3 col = mix(uC[0], uC[1], sat((h - 36.0) / 8.0)) * (1.0 + n(uv * 2.0).a * 0.12);
  vec2 g = abs(fract(uv * 4.0 + 0.5) - 0.5); float grid = 1.0 - st(min(g.x, g.y) - 0.006, 4.0);
  col = mix(col, uC[3], grid * 0.35);
  return vec4(mix(col, mix(uC[2], uC[4], major), ln * 0.9), ln);`,
  /** Barwy nalotowe wzdłuż ostrza (układ rozpięty). */
  straw: `
  float t = uv.x * 0.98 - 0.1 + ns(uv * vec2(1, 2), 2.0).r * 0.09 + (uv.y - 0.5) * 0.5;
  float grind = n(vec2(uv.x * 14.0, uv.y)).a;
  return vec4(ramp(1.0 - t) * (1.0 + grind * 0.22), sat(0.5 + grind));`,
  /** Tygrysie pręgi zwężające się ku końcom. */
  prowl: `
  vec4 a = ns(uv, 2.0); float s = uv.x * 7.0 + a.r * 0.85 + sin(uv.y * TAU) * 0.3; float i = floor(s), f = abs(fract(s) - 0.5) * 2.0;
  float h = rnd(ivec2(int(mod(i, 7.0)), 0), 8).x, y = fract(uv.y + h), lens = sin(y * TAU * 0.5);
  float w = 0.52 * pow(lens, 0.6) + ns(uv * vec2(3, 1) + 0.3, 1.0).g * 0.55 - 0.03;
  /* Rozwidlenia: jaśniejszy środek szerokich pręg. */
  float split = smoothstep(0.42, 0.58, w) * (1.0 - smoothstep(0.1, 0.2, f)) * smoothstep(0.1, 0.3, ns(uv * vec2(4, 2), 1.0).r);
  float str = aa(w - f) * (1.0 - split);
  vec3 fur = mix(uC[0], uC[2], smoothstep(0.25, 0.95, abs(uv.y - 0.5) * 2.0 + a.g * 0.5)); fur *= 1.0 + n(vec2(uv.x * 3.0, uv.y * 9.0)).a * 0.35;
  return vec4(mix(fur, uC[1], str), str);`,
  /** Skuwane warstwy dwóch stali. */
  layers: `
  vec2 w = uv + ns(uv * vec2(2, 1), 2.0).rg * vec2(0.05, 0.09); vec4 a = ns(w * vec2(1, 2), 1.5);
  float h = uv.y * 20.0 + a.r * 5.0 + a.b * 0.8, l = 0.5 + 0.5 * sin(h * TAU), fine = 0.5 + 0.5 * sin(h * TAU * 3.0 + 1.0);
  float k = smoothstep(0.28, 0.72, l * 0.8 + fine * 0.2 + n(uv * 2.0).a * 0.12);
  return vec4(mix(uC[0], uC[1], k) * (1.0 + n(vec2(uv.x * 2.0, uv.y * 10.0)).a * 0.12), 1.0 - k);`,
  /** Laminat z miedzianymi ścieżkami, przelotkami i układami. */
  board: `
  float k = 40.0; vec3 col = uC[0] * (1.0 + n(uv).r * 0.18); float gold = 0.0, tr = 0.0;
  for (int l = 0; l < 2; l++) {
    vec2 q = l == 0 ? uv : uv.yx; float y = q.y * k, r = floor(y), fy = fract(y) - 0.5; vec4 hr = rnd(ivec2(int(r), l), 11);
    float x = q.x * 5.0 + hr.x, i = floor(x), fx = fract(x); vec4 h = rnd(ivec2(int(mod(i, 5.0)), int(r)), 12 + l);
    if (h.x < (l == 0 ? 0.62 : 0.34)) {
      float a = 0.06 + h.y * 0.3, b = 0.94 - h.z * 0.3, sc = k / 5.0;
      tr = max(tr, st(0.15 - abs(fy), k) * step(a, fx) * step(fx, b));
      float da = length(vec2((fx - a) * sc, fy)), db = length(vec2((fx - b) * sc, fy)), dd = min(da, db);
      gold = max(gold, st(0.4 - dd, k)); if (dd < 0.17) { gold = 0.0; tr = -1.0; }
    }
  }
  col = mix(col, uC[1], max(tr, 0.0)); if (tr < -0.5) col = uC[4];
  col = mix(col, uC[2], gold);
  /* Układy scalone. */
  vec2 p = uv * 3.0; ivec2 ci = ivec2(floor(p)); vec4 h = rnd(wrap(ci, 3), 30); vec2 q = abs(fract(p) - 0.5 - (h.xy - 0.5) * 0.25), hs = mix(vec2(0.24, 0.13), vec2(0.15, 0.15), step(0.6, h.w));
  if (h.z < 0.6) {
    float pins = step(0.5, fract(fract(p).x * 24.0)) * step(q.x, hs.x - 0.015) * step(q.y, hs.y + 0.045) * step(hs.y, q.y);
    if (pins > 0.0) { col = uC[3]; gold = 1.0; }
    float in_ = st(min(hs.x - q.x, hs.y - q.y), 3.0); col = mix(col, uC[4], in_); gold *= 1.0 - in_;
    float mk = st(0.012 - abs(q.y - hs.y * 0.35), 3.0) * step(q.x, hs.x * 0.7) * in_; col = mix(col, uC[3] * 0.5, mk);
  }
  return vec4(col, gold);`,
  /** Raster drukarski z grubym konturem tuszu. */
  comic: `
  float h = ns(uv, 2.6).r + 0.08 * (abs(fract((uv.x + uv.y) * 6.0) - 0.5) + abs(fract((uv.x - uv.y) * 6.0) - 0.5) - 0.5), g = ns(uv.yx + 0.4, 3.0).g;
  vec2 p = vec2(uv.x + uv.y, uv.x - uv.y) * 22.0, f = fract(p) - 0.5; float d = length(f);
  float ra = 0.08 + 0.42 * sat(0.5 + g * 1.3), rb = 0.08 + 0.42 * sat(0.5 - g * 1.3);
  vec3 A = mix(uC[0], uC[1], st(ra - d, 31.0)), B = mix(uC[2], uC[4], st(rb - d, 31.0));
  float z = ns(uv + 0.31, 2.6).g; vec3 col = mix(A, B, aa(h)); col = mix(col, uC[1], aa(z - 0.36) * 0.95);
  float w = 0.03 + 0.02 * g, ink = max(aa(w - abs(h)), aa(w * 0.8 - abs(z - 0.36)));
  /* Kreski ruchu. */
  float sp = st(0.09 - abs(fract((uv.x * 2.0 - uv.y * 6.0) * 4.0) - 0.5), 25.0) * step(0.36, -h); ink = max(ink, sp);
  return vec4(mix(col, uC[3], ink), ink);`,
  /** Lodowe gwiazdy na oszronionym szkle. */
  frost: `
  vec4 a = n(uv); vec3 col = mix(uC[0], uC[1], sat(0.45 + a.r * 0.9 + a.b * 0.3)); float ice = 0.0;
  for (int l = 0; l < 3; l++) {
    int per = 3 + l * 2; ivec2 id; vec3 c = cell(uv + n(uv * 2.0).rg * 0.004, per, 50 + l, 0.7, id); vec4 h = rnd(id, 60 + l);
    float r = length(c.xy) / (0.5 + h.x * 0.12), an = atan(c.y, c.x) + h.y * TAU; an = abs(mod(an, TAU / 6.0) - TAU / 12.0);
    vec2 q = r * vec2(cos(an), sin(an)); float px = uPx * float(per) * 2.2;
    float arm = smoothstep(px, 0.0, q.y - 0.02 * (1.2 - r)), br = 9.0;
    /* Pióra odchodzące pod kątem 60 stopni. */
    float t = q.x - q.y * 0.577, k = abs(fract(t * br) - 0.5) / br, len = 0.34 * (1.0 - t) * smoothstep(0.02, 0.2, t);
    float fe = smoothstep(px + 0.008, 0.004, 0.0555 - k) * step(q.y, len);
    ice = max(ice, max(arm, fe * 0.85) * smoothstep(1.0, 0.85, r) * (0.95 - 0.2 * float(l)));
  }
  float rime = smoothstep(0.15, 0.75, a.b + a.a * 0.7); ice = max(ice, rime * 0.45);
  return vec4(mix(col, uC[2], ice), ice);`,
  /** Pajęczyny krzyżaka. */
  web: `
  ivec2 id; vec3 c = cell(uv, 4, 70, 0.8, id); vec4 h = rnd(id, 71); float R = length(c.xy), k = 10.0 + floor(h.x * 3.0);
  float s = (atan(c.y, c.x) / TAU + h.y) * k, fs = fract(s) - 0.5, spoke = (0.5 - abs(fs)) * TAU / k * R;
  float rr = R * (1.0 + 0.24 * (1.0 - 4.0 * fs * fs)) + (rnd(ivec2(int(floor(mod(s, k))), id.x + id.y * 4), 72).x - 0.5) * 0.012;
  float t = rr * 9.5, ring = abs(fract(t) - 0.5) / 9.5, w = 0.0095, px = uPx * 4.0;
  float ln = max(max(smoothstep(px, -px, spoke - w * 1.15), smoothstep(px, -px, ring - w * 0.8) * step(0.5, t)), smoothstep(px, -px, c.z * 0.5 - w));
  ln = max(ln, smoothstep(px, -px, R - 0.028));
  vec4 a = n(uv); vec3 col = mix(uC[0], uC[1], smoothstep(-0.25, 0.6, a.r + a.b * 0.4)); col *= 1.0 - 0.35 * smoothstep(0.06, 0.0, spoke) - 0.2 * smoothstep(0.03, 0.0, ring) + a.a * 0.1;
  return vec4(mix(col, uC[2], ln), ln);`,
  /** Stal hartowana plamami: kolejne barwy tlenku. */
  temper: `
  vec4 a = n(uv + n(uv * 2.0).rg * 0.025), b = n(uv.yx + 0.21); float t = 0.46 + a.r * 0.72 + b.g * 0.36 + a.b * 0.13;
  vec3 col = ramp(t); float rim = exp(-pow((t - 0.5) * 15.0, 2.0)); col = mix(col, uC[1] * 1.15, rim * 0.35);
  /* Drobne chłodne żyłki na granicach plam. */
  float v = 1.0 - smoothstep(0.0, 0.05, abs(b.r)); col = mix(col, uC[4], v * 0.3);
  return vec4(col * (1.0 + a.a * 0.16), sat(t));`,
  /** Oszlifowany kryształ. */
  gem: `
  ivec2 id; vec3 c = cell(uv, 7, 80, 0.85, id); vec4 h = rnd(id, 81); float k = 5.0 + floor(h.x * 2.0), a = (atan(c.y, c.x) / TAU + h.y) * k, i = floor(mod(a, k)), fa = fract(a);
  float g = rnd(ivec2(int(i), id.x + id.y * 7), 82).x, R = length(c.xy), tbl = 0.13 + h.z * 0.09;
  float lv = g * 0.8 + 0.1; if (R * cos((fa - 0.5) * TAU / k) < tbl) lv = 0.35 + h.w * 0.6;
  vec3 col = mix(uC[0], uC[1], smoothstep(0.0, 0.55, lv)); col = mix(col, uC[2], smoothstep(0.55, 1.0, lv)); col *= 0.85 + 0.35 * sat(R * 1.6);
  float px = uPx * 7.0, e = min(min(fa, 1.0 - fa) * TAU / k * R, abs(R * cos((fa - 0.5) * TAU / k) - tbl)); if (R * cos((fa - 0.5) * TAU / k) < tbl) e = tbl - R * cos((fa - 0.5) * TAU / k);
  float ln = max(smoothstep(px * 1.6, 0.0, e) * 0.5, smoothstep(px * 2.0, 0.0, c.z * 0.5 - 0.004));
  return vec4(mix(col, uC[3], ln * 0.7), lv);`,
  /** Gałęzie i kwiaty wiśni na lace. */
  cherry: `
  vec4 a = ns(uv, 3.0); vec3 col = uC[0] * (1.0 + a.g * 0.5); float mk = 0.0;
  float b = abs(a.r + ns(uv * 2.0, 3.0).b * 0.18), bw = 0.018 + 0.022 * sat(0.5 + a.g * 2.0); float br = aa(bw - b); col = mix(col, uC[4] * (1.0 + n(uv * vec2(3)).a * 0.5 + (b / bw - 0.5) * -0.5), br);
  for (int l = 0; l < 3; l++) {
    int per = l == 0 ? 11 : l == 1 ? 7 : 5; ivec2 id; vec3 c = cell(uv, per, 90 + l, 0.6, id); vec4 h = rnd(id, 95 + l);
    float near = 0.16 - abs(ns((vec2(id) + 0.5) / float(per), 3.0).r) + 0.12 * h.x; if (h.y > (l == 0 ? 0.5 : 0.62) + near) continue;
    float rad = 0.43 - 0.1 * h.z, R = length(c.xy) / rad, an = atan(c.y, c.x) + h.w * TAU, k = float(per) / rad;
    float pt = abs(cos(an * 2.5)), edge = 0.56 + 0.44 * pow(pt, 0.55) - 0.11 * smoothstep(0.975, 1.0, pt);
    if (l == 0) { edge = 0.55 + 0.3 * pt; }
    float in_ = st(edge - R, k); if (in_ <= 0.0) { col *= 1.0 - 0.35 * smoothstep(0.18, 0.0, R - edge); continue; }
    vec3 pc = mix(uC[2], uC[1], smoothstep(0.1, 0.75, R)) * (0.86 + 0.14 * h.x); pc *= 1.0 - 0.3 * smoothstep(0.3, 0.0, pt) * smoothstep(0.15, 0.5, R); pc = mix(pc, vec3(1.0), 0.25 * smoothstep(0.7, 1.0, R / edge));
    float sa = abs(fract(an / TAU * 10.0) - 0.5), sm = st(0.35 - R, k) * st(0.07 - sa * R * 2.0, k) + st(0.045 - length(vec2(R - 0.36, sa * R * 0.63)), k); pc = mix(pc, uC[3], sat(sm)); pc = mix(pc, uC[2] * 0.6, st(0.09 - R, k));
    col = mix(col, pc, in_); mk = mix(mk, 1.0, in_);
  }
  return vec4(col, mk);`,
  /** Wycinanka: rozety z ząbkowanych krążków i liście. */
  folk: `
  vec3 col = uC[0]; const vec3 W = vec3(0.86, 0.84, 0.78), B = vec3(0.03, 0.16, 0.5); float mk = 0.0;
  for (int l = 0; l < 3; l++) {
    /* Trzy siatki: wielkie rozety, mniejsze w środkach oczek i kropki. */
    float per = l == 2 ? 6.0 : 3.0; vec2 p = uv * per + (l == 1 ? 0.5 : 0.0), i = floor(p), q = fract(p) - 0.5; float R = length(q), an = atan(q.y, q.x), S = l == 0 ? 0.47 : l == 1 ? 0.27 : 0.07; vec4 h = rnd(ivec2(mod(i, per)), 100 + l); int v = int(h.x * 3.0);
    if (l == 2 && (mod(i.x + i.y, 2.0) < 0.5)) continue;
    float r = R / S, k = per / S;
    vec3 a = v == 0 ? uC[1] : v == 1 ? uC[4] : B, b = v == 0 ? uC[3] : v == 1 ? uC[1] : uC[3], c = v == 0 ? uC[4] : v == 1 ? uC[3] : uC[1];
    #define RING(rad, cnt, amp, cc) { float e = rad * (1.0 + amp * cos(an * cnt)); float f = st(e - r, k); col = mix(col, cc, f); mk = max(mk, f); }
    if (l < 2) {
      float lf = abs(cos(an * 4.0 + (l == 1 ? 0.785 : 0.0))); float e = 0.55 + 0.45 * pow(lf, 3.0); float f = st(e - r, k); col = mix(col, uC[2], f); mk = max(mk, f);
      col = mix(col, uC[2] * 0.35, st(0.02 - abs(sin(an * 4.0 + (l == 1 ? 0.785 : 0.0) + 1.5708)) * r * 0.25, k) * f * step(0.6, r));
    }
    if (l < 2) { RING(0.74, 14.0, 0.06, W) RING(0.69, 14.0, 0.07, a) RING(0.53, 10.0, 0.09, W) RING(0.48, 10.0, 0.1, b) RING(0.35, 8.0, 0.12, uC[0]) RING(0.31, 8.0, 0.14, c) RING(0.16, 6.0, 0.1, W) }
    RING((l == 2 ? 0.9 : 0.1), 5.0, 0.12, (l == 2 ? a : a))
    if (l == 2) RING(0.45, 5.0, 0.12, b)
  }
  return vec4(col, mk);`,
  /** Świecące ścieżki Trucheta. */
  neon: `
  float per = 5.0; vec2 p = uv * per, f = fract(p); ivec2 id = wrap(ivec2(floor(p)), int(per)); vec4 h = rnd(id, 110);
  if (h.x > 0.5) f.x = 1.0 - f.x; if (dot(f, f) > dot(1.0 - f, 1.0 - f)) f = 1.0 - f;
  float R = length(f), hue = sat(0.5 + ns(uv, 3.0).r * 1.7), px = uPx * per; vec3 a = mix(uC[1], uC[2], smoothstep(0.35, 0.65, hue)), col = uC[0] * (1.0 + n(uv).r * 0.5); float g = 0.0;
  vec2 gr = abs(fract(uv * 20.0) - 0.5); col += uC[0] * 0.9 * (1.0 - st(min(gr.x, gr.y) - 0.03, 20.0));
  for (int l = 0; l < 3; l++) {
    float d = abs(R - (0.32 + 0.18 * float(l))), core = 1.0 - smoothstep(-px, px, d - 0.016), halo = exp(-d * 26.0) * 0.32; vec3 c = l == 1 ? mix(uC[3], a, 0.25) : a;
    float dim = l == 1 ? 1.0 : 0.8; col += c * halo * dim; col = mix(col, mix(c, vec3(1), 0.35) * dim, core); g = max(g, max(core, halo * 1.2) * dim);
  }
  return vec4(col, g);`,
  /** Zorza rozpięta na długości broni. */
  aurora: `
  float w = ns(uv * vec2(1, 1), 2.5).r, t = uv.x + (uv.y - 0.5) * 0.45 + w * 0.12; vec3 col = ramp(t);
  float cur = n(vec2(uv.x * 5.0 + w * 0.6, uv.y * 0.6)).b, ray = n(vec2(uv.x * 16.0 + w, uv.y * 0.5)).b; col *= 0.72 + 0.7 * smoothstep(-0.35, 0.6, cur) + ray * 0.22;
  ivec2 id; vec3 c = cell(uv, 26, 120, 0.9, id); float s = step(0.86, rnd(id, 121).x) * smoothstep(0.16, 0.0, length(c.xy)); col = mix(col, vec3(0.9), s);
  return vec4(col, s);`,
  /** Łuski: p.x = liczba na kafel, p.y = siła złotego brzegu. */
  scales: `
  vec3 q = shingle(vec2(uv.y, 1.0 - uv.x), int(uP.x)); float px = uPx * uP.x * 2.0; vec4 a = ns(uv, 2.0);
  vec3 col = mix(uC[0], uC[1], sat(q.z * 0.55 + 0.25 + a.r * 0.9)); col *= 0.34 + 0.95 * smoothstep(0.1, 0.95, q.y);
  col = mix(col, uC[2], smoothstep(0.55, 0.95, q.y) * (0.25 + 0.5 * sat(a.g * 2.0 + 0.3)));
  float keel = smoothstep(0.09, 0.02, abs(q.x)) * smoothstep(0.3, 0.8, q.y); col *= 1.0 + keel * 0.6;
  float rim = smoothstep(0.9 - px, 0.9 + px, q.y) * uP.y; col = mix(col, uC[3], rim); col *= 1.0 - 0.75 * smoothstep(1.0 - px * 1.5, 1.0, q.y);
  return vec4(col, max(rim, keel * 0.4));`,
  /** Czarny marmur sklejony złotem. */
  vein: `
  vec2 w = uv + n(uv).rg * 0.06; vec4 a = n(w), b = n(w.yx * 2.0 + 0.37); vec3 col = uC[0] * (1.0 + a.b * 0.6); col = mix(col, uC[1], smoothstep(0.1, 0.85, 1.0 - abs(b.r) * 5.0 + a.g) * 0.35);
  float px = max(fwidth(a.r), 1e-4), wd = 0.012 + 0.03 * sat(a.g * 1.8 + 0.25), g1 = smoothstep(px, -px, abs(a.r) - wd), pb = max(fwidth(b.g), 1e-4), g2 = smoothstep(pb, -pb, abs(b.g) - 0.014) * smoothstep(0.0, 0.25, a.g + 0.1);
  float g = max(g1, g2), sp = smoothstep(0.62, 0.7, n(uv * 2.0).a + a.b * 0.3) * smoothstep(0.16, 0.0, abs(a.r)); g = max(g, sp);
  vec3 gold = mix(uC[2], uC[3], sat(0.5 + a.a * 0.7 + b.b * 0.6));
  return vec4(mix(col, gold, g), g);`,
  /** Wyładowania na burzowym tle. */
  voltage: `
  vec4 c = n(uv); vec3 col = mix(uC[0], uC[1], smoothstep(-0.2, 0.8, c.r + c.b * 0.4) * 0.55); float g = 0.0;
  for (int l = 0; l < 3; l++) {
    float k = float(l + 1); vec2 q = uv * k + 0.31 * k; vec4 a = n(q), w = n(q * 2.0 + 0.13); float d = abs(a.g + w.b * 0.09) / k, on = smoothstep(-0.05, 0.25, ns(q.yx + 0.4 * k, 3.0).r + (l == 0 ? 0.25 : 0.0));
    float core = smoothstep(0.02, 0.006, d), halo = 0.014 / (d + 0.018); float p = on / k; col += uC[2] * halo * halo * 1.6 * p; col = mix(col, uC[3], core * on * (1.0 - 0.2 * float(l))); g = max(g, max(core, halo * halo * 1.3) * p);
  }
  return vec4(col, sat(g));`,
  /** Tonalne przejście wzdłuż broni. */
  sundown: `
  float t = uv.x * 1.04 - 0.02 + (uv.y - 0.5) * 0.55 + ns(uv, 3.0).r * 0.05;
  return vec4(ramp(t) * (1.0 + n(uv * vec2(1, 4)).a * 0.05), 0.0);`,
  /** Masa perłowa: warstwy przyrostu i płatki. */
  nacre: `
  vec2 w = uv + ns(uv, 2.0).rg * 0.09; ivec2 id; vec3 c = cell(w, 5, 130, 0.9, id); vec4 h = rnd(id, 131), a = n(w);
  float gl = 0.5 + 0.5 * sin((length(c.xy) * 7.0 + a.r * 2.2) * TAU), ph = h.x * 0.6 + a.r * 0.6 + length(c.xy) * 0.5 + gl * 0.07;
  vec3 col = mix(uC[0], uC[1], sat(0.5 + a.g * 1.1)); col = mix(col, uC[2], gl * 0.16) * (0.9 + 0.14 * h.y); col *= 1.0 - 0.25 * smoothstep(0.05, 0.0, c.z);
  return vec4(col, fract(ph));`,
  /** Mgławica i gwiazdy. */
  nebula: `
  vec2 w = uv + n(uv).rg * 0.1; vec4 a = n(w), b = n(w.yx + 0.41); vec3 col = uC[0]; col = mix(col, uC[1], smoothstep(-0.25, 0.55, a.r + a.b * 0.25)); col = mix(col, uC[2], smoothstep(0.02, 0.6, b.g + a.b * 0.3)); col = mix(col, uC[3], smoothstep(0.18, 0.62, a.g * 0.8 + b.b * 0.45)); col += uC[4] * pow(sat(0.55 + b.r + a.b * 0.4 - abs(a.g) * 1.8), 5.0) * 0.9;
  col *= 1.0 - 0.6 * smoothstep(0.1, 0.5, b.b - a.r * 0.4); float s = 0.0;
  for (int l = 0; l < 2; l++) { int per = l == 0 ? 34 : 15; ivec2 id; vec3 c = cell(uv, per, 140 + l, 0.9, id); vec4 h = rnd(id, 142 + l); float R = length(c.xy), sz = l == 0 ? 0.11 : 0.09; float st_ = step(l == 0 ? 0.62 : 0.8, h.x) * (smoothstep(sz, 0.0, R) + (l == 1 ? 0.8 * smoothstep(0.016, 0.0, min(abs(c.x), abs(c.y))) * smoothstep(0.34, 0.0, R) : 0.0)); s = max(s, st_ * (0.4 + 0.6 * h.y)); }
  return vec4(mix(col, vec3(1.0), sat(s)), sat(s));`,
  /** Grawerunek roślinny: spirale i liście. */
  scroll: `
  float per = uP.x; vec2 p = uv * per, i = floor(p), q = fract(p) - 0.5; float m = mod(i.x + i.y, 2.0) * 2.0 - 1.0; q.x *= m; float R = length(q), an = atan(q.y, q.x) / TAU, k = per * 1.2;
  /* Spirala wchodzi przez środek boku oczka, więc sąsiednie łączą się w wić. */
  float sp = abs(fract(an + log(max(R, 0.02)) * 0.72 + 0.499) - 0.5) * R * 1.05, eng = st(0.012 + 0.02 * R - sp, k) * step(R, 0.5) * step(0.045, R); eng = max(eng, st(0.055 - R, k));
  float la = fract((an + log(max(R, 0.02)) * 0.2) * 7.0) - 0.5, lr = (R - 0.4) / 0.1, leaf = st(0.24 * sqrt(max(0.0, 1.0 - lr * lr)) - abs(la) * 1.35, k * 3.0) * step(abs(lr), 1.0); eng = max(eng, leaf * step(0.09, sp + 0.05));
  vec2 c = abs(abs(q) - 0.5); float dots = st(0.045 - length(c), k); eng = max(eng, dots); eng = max(eng, st(0.012 - abs(length(c) - 0.085), k));
  vec4 a = n(uv); vec3 col = mix(uC[0], uC[1], sat(0.5 + a.r * 0.8 + n(vec2(uv.x * 2.0, uv.y * 10.0)).a * 0.3)); float lip = smoothstep(0.0, 0.03, sp - 0.02);
  return vec4(mix(col * (0.9 + 0.15 * lip), uC[2], eng * uP.y), eng);`,
  /** Ceramiczna powłoka natryskowa: drobne ziarno i lekki pył drugiej barwy; p.x = nierówność, p.y = ilość ziaren, p.z = pył. */
  cerakote: `
  vec4 a = n(uv), f = n(uv * 3.0 + 0.2); float sp = rnd(ivec2(floor(uv * 512.0)), 160).x;
  vec3 col = uC[0] * (1.0 + (a.r + a.b * 0.6) * uP.x + f.a * 0.08);
  col = mix(col, uC[1], step(1.0 - uP.y * 0.5, sp) * 0.7); col = mix(col, uC[2], step(sp, uP.y * 0.4) * 0.6);
  col = mix(col, uC[2], smoothstep(0.05, 0.6, a.g + f.b * 0.4) * uP.z * (0.7 + f.a * 0.6));
  return vec4(col, 0.0);`,
  /** Szczotkowany metal barwiony w kąpieli; p.x = siła szczotkowania, p.y = plamy trzeciej barwy. */
  anodize: `
  float br = n(vec2(uv.x * 2.0, uv.y * 20.0)).a + 0.6 * n(vec2(uv.x * 3.0 + 0.3, uv.y * 36.0)).a; vec4 a = n(uv);
  vec3 col = mix(uC[0], uC[1], sat(0.4 + br * uP.x + a.r * 0.4 + a.b * 0.2));
  col = mix(col, uC[2], smoothstep(0.0, 0.5, a.g + a.b * 0.35) * uP.y); col = mix(col, uC[3], smoothstep(0.45, 0.95, br) * 0.3);
  return vec4(col, sat(0.5 + br));`,
  /** Kora brzozy: białe łuski, ciemne przetchlinki i sęki. */
  birch: `
  vec4 a = n(uv); float f = n(vec2(uv.x * 9.0, uv.y * 2.0)).a, dark = 0.0, halo = 0.0;
  vec3 col = mix(uC[0], uC[1], sat(0.35 + a.r * 0.8 + a.b * 0.5 + f * 0.7));
  for (int l = 0; l < 3; l++) {
    ivec2 id; vec3 c = cell(vec2(uv.x * 3.0, uv.y) + 0.13 * float(l), 4 + l * 3, 162 + l, 0.9, id); vec4 h = rnd(id, 166 + l); if (h.x > 0.34) continue;
    vec2 q = c.xy / vec2(0.06 + 0.07 * h.y, 0.2 + 0.24 * h.z); q.x += (q.y * q.y - 0.4) * 0.3 * (h.w - 0.5); float d = length(q) + f * 0.45 + a.a * 0.3;
    dark = max(dark, smoothstep(1.0, 0.72, d)); halo = max(halo, smoothstep(2.1, 0.9, d) * 0.4);
  }
  ivec2 id; vec3 c = cell(uv, 3, 170, 0.7, id); vec4 h = rnd(id, 171);
  if (h.x > 0.45) { vec2 q = c.xy / vec2(0.13, 0.21); float R = length(q) + a.b * 0.7; dark = max(dark, smoothstep(1.05, 0.85, R)); halo = max(halo, smoothstep(2.0, 0.9, R) * 0.6); float eye = smoothstep(0.55, 0.35, R); col = mix(col, uC[3], eye); dark *= 1.0 - eye * 0.7;
    float br = abs(q.x + abs(q.y) * 0.75 - 0.3) + a.a * 0.25; dark = max(dark, smoothstep(0.26, 0.12, br) * smoothstep(2.0, 1.2, abs(q.y)) * step(0.8, abs(q.y))); }
  return vec4(mix(mix(col, uC[3], halo), uC[2] * (1.0 + f), dark), dark);`,
  /** Leśne poszycie: kora, gałązki i warstwy liści z nerwami. */
  leaves: `
  vec4 a = n(uv); vec3 col = uC[0] * (0.9 + a.r * 0.7 + n(vec2(uv.x * 2.0, uv.y * 7.0)).a * 0.9); float mk = 0.0;
  float tw = abs(ns(uv + 0.3, 2.5).g + n(uv * 2.0).b * 0.02); col = mix(col, uC[2] * (0.5 + a.a * 0.4), aa(0.02 - tw)); col *= 1.0 - 0.4 * smoothstep(0.05, 0.02, tw) * step(0.02, tw);
  for (int l = 0; l < 5; l++) {
    int per = 9 - l; ivec2 id; vec3 c = cell(uv + 0.17 * float(l), per, 172 + l, 0.7, id); vec4 h = rnd(id, 180 + l); if (h.x > 0.62) continue;
    vec2 q = turn(c.xy, h.y * TAU) / 0.5; float t = q.x, y = q.y - 0.12 * t * t * (h.z - 0.5), k = float(per) / 0.5; if (abs(t) > 1.0) continue;
    float w = 0.46 * pow(1.0 - t * t, 0.8) * (1.0 - 0.35 * t) * (0.94 + 0.12 * abs(fract(t * 7.0) - 0.5)), d = w - abs(y), f = st(d, k);
    col *= 1.0 - 0.5 * smoothstep(0.2, 0.0, -d) * (1.0 - f);
    vec3 lc = h.w > 0.64 ? uC[2] : mix(uC[1], uC[3], h.z); lc *= (y > 0.0 ? 1.12 : 0.84) * (0.9 + a.b * 0.35 + a.a * 0.2) * (0.8 + 0.35 * smoothstep(0.0, 0.2, d));
    float vein = max(st(0.022 * (1.2 - t) - abs(y), k), st(0.05 - abs(fract((t - abs(y) * 0.9) * 5.0) - 0.5) , k * 5.0) * 0.55 * step(0.02, d)); lc = mix(lc, uC[4], vein * 0.5);
    col = mix(col, lc, f); mk = mix(mk, 1.0, f);
  }
  return vec4(col, mk);`,
  /** Kamuflaż cyfrowy w dwóch wielkościach piksela. */
  digi: `
  vec2 p = uv * 72.0, f = (floor(p) + 0.5) / 72.0, g = (floor(p / 3.0) + 0.5) / 24.0; vec4 h = rnd(ivec2(floor(p)), 190) - 0.5;
  vec4 A = ns(g * vec2(1, 2), 2.0), B = ns(f * vec2(2, 3) + 0.3, 1.5); float c = ns(g.yx * vec2(2, 1) + 0.6, 2.0).r;
  vec3 col = uC[0]; if (A.r + B.g * 0.4 + h.x * 0.24 > 0.0) col = uC[1]; if (A.g + B.r * 0.4 + h.y * 0.24 > 0.16) col = uC[2]; if (c + B.b * 0.5 + h.z * 0.24 > 0.24) col = uC[3];
  return vec4(col * (1.0 + n(uv * 2.0).a * 0.14 + h.w * 0.05), 0.0);`,
  /** Kanciaste odłamki z kreskami deszczu. */
  splinter: `
  vec2 u = vec2(uv.x + uv.y, uv.y * 2.0 - uv.x), q; ivec2 a, b; float px = uPx * 8.0, d = cell2(u, 4, 200, 1.0, a, b, q);
  #define PICK(id, s) uC[int(rnd(id, s).x * 3.999)]
  vec3 col = mix((PICK(a, 201) + PICK(b, 201)) * 0.5, PICK(a, 201), smoothstep(0.0, px, d));
  d = cell2(vec2(uv.x - uv.y, uv.x + uv.y * 2.0) + 0.37, 3, 202, 1.0, a, b, q); float ka = step(0.62, rnd(a, 203).x), kb = step(0.62, rnd(b, 203).x), k = mix((ka + kb) * 0.5, ka, smoothstep(0.0, px, d));
  col = mix(col, uC[int(rnd(ka > kb ? a : ka < kb ? b : a, 204).y * 3.999)], k);
  vec2 r = vec2(uv.x * 44.0 + uv.y * 9.0, uv.y * 9.0); vec4 h = rnd(ivec2(int(mod(floor(r.x), 44.0)), int(floor(r.y + 0.0))), 205); float ln = st(0.09 - abs(fract(r.x) - 0.5), 45.0) * step(0.66, h.x) * step(h.y * 0.5, fract(r.y)) * step(fract(r.y), 0.5 + h.z * 0.5);
  return vec4(mix(col, uC[4], ln * 0.8) * (1.0 + n(uv * 2.0).a * 0.16), ln);`,
  /** Spękana powłoka; p.x = odpadnięte płatki, p.y = 1: w szczelinach żar. */
  crackle: `
  vec2 w = uv + n(uv * 2.0).rg * 0.012, q; ivec2 i1, i2, j; vec4 a = n(uv);
  float d1 = cell2(w, 5, 210, 0.95, i1, j, q) / 5.0, d2 = cell2(w, 15, 211, 0.95, i2, j, q) / 15.0; vec4 h = rnd(i2, 212), H = rnd(i1, 213);
  float w1 = (0.0032 + 0.0035 * sat(0.5 + a.r)) * (1.0 + uP.y * 0.5), e = min(d1 - w1, d2 - (0.0014 + uP.y * 0.0002) * step(0.4, H.y + a.g * 0.6) * (1.0 + a.b)), cr = 1.0 - smoothstep(-uPx, uPx, e);
  vec3 col = mix(uC[0], uC[1], sat(0.5 + a.r * 0.8 + (h.y - 0.5) * 0.6)) * (1.0 + a.a * 0.14);
  if (uP.y > 0.5) { float t = sat(-e / w1 * 1.3), g = exp(-max(e, 0.0) * 150.0) * 0.4; vec3 hot = mix(uC[3], uC[2], smoothstep(0.0, 0.5, t)); hot = mix(hot, uC[4], smoothstep(0.5, 1.0, t)); col = mix(col * (0.8 + a.b) + uC[3] * g, hot, cr); return vec4(col, max(cr, g * 0.35)); }
  col = mix(col, uC[4], smoothstep(0.005, 0.0, e) * 0.55); float chip = step(1.0 - uP.x * 0.4, h.x + a.g * 0.35);
  col = mix(col, uC[2] * (1.0 + a.b * 0.35 + a.a * 0.3) * (0.75 + 0.25 * smoothstep(0.0, 0.01, d2)), chip); col = mix(col, uC[3], cr * (1.0 - chip * 0.5));
  return vec4(col, max(cr, chip));`,
  /** Kuty karbon: płatki włókien ułożone w różne strony. */
  forged: `
  vec2 w = uv + n(uv * 2.0).rg * 0.012; float lv = 0.0;
  for (int l = 0; l < 2; l++) {
    ivec2 a, b; vec2 q; float d = cell2(w + 0.21 * float(l), 9 + l * 5, 220 + l, 1.0, a, b, q); vec4 h = rnd(a, 222 + l); if (l == 1 && h.w > 0.55) continue;
    vec2 r = turn(q, h.x * TAU); float fib = n(vec2(r.x * 0.25, r.y * 1.6) + h.yz).a, lit = pow(0.5 + 0.5 * cos(h.x * TAU * 2.0 + 0.7), 1.6);
    lv = (lit * 0.85 + 0.06) * (0.85 + fib * 0.9 + r.x * 0.35) * (0.55 + 0.45 * smoothstep(0.0, 0.06, d));
  }
  lv = sat(lv); vec3 col = mix(uC[0], uC[1], lv); return vec4(mix(col, uC[2], smoothstep(0.75, 1.0, lv) * 0.6), lv);`,
  /** Malowanie wyścigowe: falująca flaga w szachownicę i pasy; p.x = 1: sama szachownica. */
  racing: `
  float y = fract((uv.y + sin(uv.x * TAU) * 0.014 + sin(uv.x * TAU * 2.0 + 1.0) * 0.006) * 2.0) * 0.5, k, mk = 0.0; vec3 col = uC[0] * (1.0 + n(uv).r * 0.1);
  #define LN(a, b, c) { k = st(y - a, 1.0) * st(b - y, 1.0); col = mix(col, c, k); mk = max(mk, k); }
  vec2 c = sin(vec2(uv.x, y - 0.03) * 16.0 * 3.14159265); float ch = smoothstep(-1.0, 1.0, c.x * c.y / (uPx * 50.0));
  if (uP.x > 0.5) return vec4(mix(uC[2], uC[1], ch), 1.0);
  LN(0.03, 0.2175, mix(uC[2], uC[1], ch) * (1.0 + 0.1 * sin(uv.x * TAU * 2.0))) LN(0.012, 0.022, uC[3]) LN(0.2255, 0.2355, uC[3]) LN(0.29, 0.325, uC[1]) LN(0.335, 0.341, uC[1]) LN(0.44, 0.475, uC[2])
  return vec4(col, mk);`,
  /** Skóra węża: romby łusek, barwa plam liczona dla całej łuski. */
  python: `
  const float K = 26.0; vec2 p = vec2(uv.x + uv.y, uv.x - uv.y) * K, c = (floor(p) + 0.5) / K, f = fract(p) - 0.5, m = vec2(c.x + c.y, c.x - c.y) * 0.5; vec4 h = rnd(wrap(ivec2(floor(p)), 26 * 4), 226);
  vec2 b = abs(fract(m * 2.0 + vec2(0.5, 0.25)) - 0.5) * 2.0; float v = 1.0 - b.x * 1.15 - b.y * 0.75 + ns(m, 2.0).r * 0.6;
  vec3 col = uC[0]; col = mix(col, uC[1], step(0.02, v)); col = mix(col, uC[2], step(abs(v - 0.05), 0.1)); col = mix(col, uC[3], step(0.62, v));
  float side = 1.0 - length(vec2(fract(m.x * 4.0) - 0.5, (fract(m.y * 2.0 + 0.75) - 0.5) * 2.0)) * 2.6; col = mix(col, uC[2], step(0.1, side) * step(v, -0.1));
  float d = pow(pow(abs(f.x), 3.0) + pow(abs(f.y), 3.0), 0.3333), up = smoothstep(0.5, 0.3, d);
  col *= (0.35 + 0.65 * up) * (0.9 + 0.2 * h.x) * (1.0 + (f.x + f.y) * 0.35); return vec4(col * (1.0 + n(uv * 4.0).a * 0.1), up);`,
  /** Damast z kroplami: warstwice stali wokół wgnieceń. */
  damask: `
  vec4 a = ns(uv, 1.5); float h = uv.y * 4.0 + a.r * 2.2 + a.b * 0.5;
  for (int l = 0; l < 2; l++) { ivec2 id; vec3 c = cell(uv + 0.23 * float(l), 4 + l * 3, 228 + l, 0.7, id); vec4 r = rnd(id, 230 + l); h += (r.x > 0.35 ? 1.9 : -1.4) * exp(-dot(c.xy, c.xy) * (12.0 + 8.0 * r.y)) / (1.0 + float(l) * 0.6); }
  float k = smoothstep(0.3, 0.7, (0.5 + 0.5 * sin(h * TAU * 3.0)) * 0.76 + (0.5 + 0.5 * sin(h * TAU * 9.0 + 1.0)) * 0.24 + n(uv * 2.0).a * 0.12);
  return vec4(mix(uC[0], uC[1], k) * (1.0 + a.g * 0.25 + n(vec2(uv.x * 2.0, uv.y * 12.0)).a * 0.08), k);`,
  /** Polerowany marmur z szarymi i złotymi żyłami. */
  marble: `
  vec2 w = uv + n(uv).rg * 0.09 + n(uv * 2.0 + 0.4).rg * 0.03; vec4 a = n(w), b = n(w.yx + 0.27), e = n(w * 2.0 + 0.6);
  vec3 col = mix(uC[0], uC[1], sat(0.3 + a.b * 0.9 + b.r * 0.7));
  float v = pow(sat(1.0 - abs(a.r) * 5.0), 3.0) * sat(0.45 + b.g * 1.6) + pow(sat(1.0 - abs(b.r) * 10.0), 4.0) * sat(0.4 + a.g * 1.8) + pow(sat(1.0 - abs(e.r) * 14.0), 4.0) * sat(0.3 + b.b * 1.8) * 0.6;
  col = mix(col, uC[2], sat(v * 0.72)); float px = max(fwidth(a.r), 1e-4), g = smoothstep(px, -px, abs(a.r + 0.035) - 0.009) * smoothstep(0.02, 0.2, b.g);
  return vec4(mix(col, uC[3], g), g);`,
  /** Olejowany orzech z mosiężną intarsją. */
  walnut: `
  vec4 a = ns(uv, 2.0); float y = uv.y * 5.0 + a.r * 1.6 + a.g * 0.5, ring = 0.5 + 0.5 * sin(y * TAU * 2.0 + n(vec2(uv.x, uv.y * 4.0)).b * 2.0), pore = n(vec2(uv.x * 2.0, uv.y * 22.0)).a;
  vec3 col = mix(uC[0], uC[1], sat(ring * 0.65 + 0.12 + pore * 0.8 + a.b * 0.5)); col *= 1.0 - 0.55 * smoothstep(0.3, 0.65, n(vec2(uv.x * 4.0, uv.y * 30.0) + 0.4).a);
  vec2 p = vec2((fract(uv.x * 4.0) - 0.5) / 4.0, (fract(uv.y * 2.0) - 0.5) / 2.0); float dm = abs(p.x) * 0.8 + abs(p.y) * 1.5, br = st(0.0022 - abs(abs(p.y) - 0.115), 1.0);
  br = max(br, max(st(0.002 - abs(dm - 0.066), 1.0), st(0.014 - dm, 1.0))); br = max(br, st(0.007 - length(vec2(abs(p.x) - 0.125, p.y)), 1.0)); br = max(br, st(0.0016 - abs(dm - 0.03), 1.0));
  return vec4(mix(col, mix(uC[2], uC[3], sat(0.5 + pore)), br), br);`,
  /** Giloszowe linie jak na banknocie. */
  guilloche: `
  vec3 col = uC[0] * (1.0 + n(uv * 2.0).a * 0.08); float ink = 0.0;
  for (int l = 0; l < 2; l++) { vec2 u = l == 0 ? uv : uv.yx; float s = l == 0 ? 1.0 : -1.0, f = abs(fract((u.y + sin(u.x * TAU * 3.0) * 0.02 * s + sin(u.x * TAU * 5.0 + 1.0) * 0.011) * 32.0) - 0.5); ink = max(ink, st(0.13 - f, 32.0) * 0.55); }
  col = mix(col, uC[1], ink);
  for (int l = 0; l < 2; l++) {
    vec2 q = fract(uv * 2.0 + (l == 0 ? 0.0 : 0.5)) - 0.5; float S = l == 0 ? 0.36 : 0.2, R = length(q) / S, an = atan(q.y, q.x), env = 0.88 + 0.12 * cos(an * (l == 0 ? 12.0 : 8.0)), k = 2.0 / S, in_ = st(env - R, k); if (in_ <= 0.0) continue;
    col = mix(col, uC[0] * 1.03, in_); float ln = 0.0; for (int j = 0; j < 2; j++) { float f = abs(fract(R * 9.0 + (j == 0 ? 0.9 : -0.9) * sin(an * (l == 0 ? 12.0 : 8.0))) - 0.5); ln = max(ln, st(0.13 - f, k * 9.0)); }
    ln = max(ln * smoothstep(0.22, 0.26, R), st(0.03 - abs(env - R - 0.03), k)); col = mix(col, l == 0 ? uC[2] : uC[1], ln * in_); ink = max(ink, ln * in_);
    float star = st(0.1 + 0.07 * cos(an * 5.0) - R, k); col = mix(col, uC[3], star); ink = max(ink, star);
  }
  return vec4(col, ink);`,
  /** Zazębione kły na złocie. */
  fang: `
  vec4 a = ns(uv, 2.0); vec2 p = vec2(uv.x * 6.0 + a.r * 0.35, uv.y * 2.0); float br = n(vec2(uv.x * 14.0, uv.y * 2.0)).a, row = mod(floor(p.y), 2.0), mk = 0.0, rim = 0.0;
  for (int s = 0; s < 2; s++) {
    float x = p.x + (s == 0 ? 0.0 : 0.5), i = floor(x), y = s == 0 ? fract(p.y) : 1.0 - fract(p.y); vec4 h = rnd(ivec2(int(mod(i, 6.0)), int(row) * 2 + s), 232);
    float len = 0.6 + 0.32 * h.x, t = y / len; if (t > 1.0) continue;
    float w = 0.33 * pow(1.0 - t, 0.7) * (0.8 + 0.35 * h.w) * (1.0 - 0.22 * abs(fract(y * 6.0 + h.x) - 0.5) * smoothstep(0.0, 0.2, t)), d = w - abs(fract(x) - 0.5 - (h.y - 0.5) * 0.45 * t * t - sin(y * 8.0 + h.z * 6.0) * 0.02);
    mk = max(mk, st(d, 5.0)); rim = max(rim, st(d + 0.03, 5.0));
  }
  vec3 col = mix(uC[0], uC[1], sat(0.5 + 0.35 * cos(uv.y * TAU * 2.0) + a.g * 0.5 + br * 0.3)); col = mix(col, uC[3], (rim - mk) * 0.7);
  return vec4(mix(col, uC[2] * (1.0 + br * 0.5), mk), mk);`,
  /** Suminagashi: tusz rozciągnięty na wodzie w słoje. */
  ink: `
  vec2 w = uv + ns(uv, 1.5).rg * 0.16; w += ns(w * 2.0, 1.5).gr * 0.04; float h = ns(w, 1.5).r * 9.0 + ns(w.yx + 0.3, 2.0).g * 5.0 + 40.0, i = floor(h), f = fract(h) - 0.5, fw = max(fwidth(h), 1e-4); vec4 r = rnd(ivec2(int(i), 3), 240), g = n(uv * 2.0);
  float wd = (0.14 + 0.34 * r.y) * (1.0 + g.b * 0.3), band = smoothstep(-fw, fw, wd - abs(f)) * step(0.3, r.x); vec3 c = r.z < 0.5 ? uC[1] : r.z < 0.76 ? uC[2] : r.z < 0.92 ? uC[3] : uC[4];
  return vec4(mix(uC[0] * (1.0 + g.a * 0.06), c * (1.0 + g.b * 0.25), band * (0.9 + g.a * 0.12)), band);`,
  /** Dymne smugi na głębokiej, metalicznej barwie. */
  eclipse: `
  vec2 w = uv + ns(uv, 2.0).rg * 0.22; w += ns(w + 0.3, 2.0).gr * 0.08; vec4 a = ns(w, 2.0), b = ns(w.yx + 0.41, 2.0); float r1 = sat(1.0 - abs(a.r) * 2.4), r2 = sat(1.0 - abs(b.g) * 2.6), t = sat(0.52 + a.g * 1.3 + b.r * 0.6);
  vec3 col = mix(uC[0], uC[1], smoothstep(0.2, 0.65, t)); col = mix(col, uC[2], pow(r1, 3.0) * smoothstep(0.25, 0.8, t)); col = mix(col, uC[0], pow(r2, 4.0) * 0.8); col = mix(col, uC[3], pow(r1, 18.0) * smoothstep(0.5, 0.9, t) * 0.6);
  return vec4(col * (1.0 + n(vec2(uv.x * 2.0, uv.y * 14.0)).a * 0.08), t);`,
  /** Witraż w ołowianych szprosach. */
  glass: `
  ivec2 a, b; vec2 q; float d = cell2(uv + n(uv).rg * 0.015, 6, 250, 0.9, a, b, q) / 6.0; vec4 h = rnd(a, 251), g = n(uv * 2.0); vec3 c = uC[int(h.x * 4.999)];
  if (h.w > 0.4) { float s = dot(q, vec2(cos(h.y * TAU), sin(h.y * TAU))) - (h.z - 0.5) * 0.2; d = min(d, abs(s) / 6.0); if (s > 0.0) c = mix(c * 1.6, uC[int(h.z * 4.999)], 0.45); }
  c *= 0.55 + 0.6 * smoothstep(0.004, 0.05, d) + g.r * 0.35 + g.a * 0.12; c += c * smoothstep(0.5, 0.75, g.b + g.a * 0.3) * 0.6;
  float lead = 1.0 - smoothstep(-uPx, uPx, d - 0.0052); return vec4(mix(c, vec3(0.055, 0.057, 0.06) * (1.0 + g.a * 0.6 + smoothstep(0.004, 0.0, d)), lead), lead);`,
  /** Ręczny grawerunek: rozety z kreskowanymi płatkami na tle z puncy. */
  engrave: `
  vec4 a = n(uv); vec2 pd = vec2(uv.x + uv.y, uv.x - uv.y) * 40.0; float cut = st(0.27 - length(fract(pd) - 0.5), 57.0) * 0.85, lift = 0.0;
  for (int l = 0; l < 2; l++) {
    vec2 q = fract(uv * 3.0 + (l == 0 ? 0.0 : 0.5)) - 0.5; float S = l == 0 ? 0.46 : 0.27, R = length(q), r = R / S, an = atan(q.y, q.x) / TAU, N = l == 0 ? 8.0 : 6.0, k = 3.0 / S;
    float fa = fract(an * N) - 0.5, e = 0.6 + 0.4 * sqrt(max(0.0, 1.0 - 4.0 * fa * fa)), in_ = st(e - r, k); if (r > 1.1) continue;
    float c = st(0.032 - abs(e - r), k); c = max(c, st(0.018 - abs(fa) * r * 0.8, k) * step(0.5, r)); c = max(c, st(0.12 - abs(fract((r * 1.15 - abs(fa) * 0.9) * 10.0) - 0.5), k * 10.0) * step(0.52, r) * step(r, e - 0.05) * step(0.06, abs(fa)) * 0.8);
    float fb = fract(an * N + 0.5) - 0.5, e2 = 0.34 + 0.13 * sqrt(max(0.0, 1.0 - 4.0 * fb * fb)); c = mix(c, 0.0, st(e2 - r, k)); c = max(c, st(0.026 - abs(e2 - r), k)); c = max(c, st(0.1 - abs(fract(r * 12.0) - 0.5), k * 12.0) * step(r, e2 - 0.06) * step(0.18, r) * step(0.12, abs(fb)) * 0.7);
    c = max(c, st(0.025 - abs(r - 0.16), k)); cut = mix(cut, c, in_); lift = max(lift, in_); cut = max(cut, st(0.03 - abs(e + 0.07 - r), k) * 0.0 + c * (1.0 - in_));
  }
  vec3 col = mix(uC[0], uC[1], sat(0.35 + lift * 0.35 + a.r * 0.5 + n(vec2(uv.x * 2.0, uv.y * 16.0)).a * 0.3)); return vec4(mix(col, uC[2], cut * 0.85), cut);`,
  /** Fale z grzywami piany w stylu drzeworytu. */
  wave: `
  vec4 a = n(uv); float J = floor(uv.y * 4.0), mk = 0.0; vec3 col = uC[1];
  for (int r = 1; r >= -2; r--) {
    float j = J + float(r), pj = mod(j, 4.0), hx = rnd(ivec2(int(pj), 0), 260).x; vec2 p = vec2(fract(uv.x * 2.0 + mod(pj, 2.0) * 0.5 + hx * 0.22) * 2.0 - 1.0, uv.y * 4.0 - j);
    const vec2 A = vec2(-0.12, -0.42), B = vec2(0.4, 0.16); const float RB = 0.52; float dA = 1.0 - length(p - A), dB = length(p - B) - RB, sw = 0.0 + 0.07 * cos(p.x * 3.14159265 + 2.6) - p.y, ins = max(min(dA, dB), sw);
    /* Niebo między grzbietami dwóch rzędów. */
    float sky = smoothstep(0.0, 0.03, -ins) * step(float(r), 0.5); if (r == 1) { ins = 1.0 - p.y; }
    float an = atan(p.y - B.y, p.x - B.x), foam = 0.0, claw = 0.0; vec2 tip = vec2(0.11, 0.55);
    float st0 = min(dB, 1.4 - length(p - A) * 0.2), bnd = abs(fract((sw > min(dA, dB) ? sw * 0.8 + 0.1 * sin(p.x * 6.0) : dB) * 5.5 + a.r * 0.18) - 0.5);
    vec3 body = mix(uC[1], uC[2], st(bnd - 0.27, 24.0)); body = mix(body, uC[4], st(0.06 - bnd, 24.0));
    float th = (0.07 + 0.035 * abs(sin(an * 11.0)) + 0.03 * abs(sin(an * 23.0 + 1.0))) * smoothstep(-0.1, 0.4, p.y), ft = min(dB - th, dA - th * 0.75 + smoothstep(0.1, -0.7, p.x) * 0.1);
    foam = st(-ft, 4.0) * smoothstep(-0.05, 0.12, p.y); body = mix(body, uC[1] * 0.6, st(0.018 - abs(ft), 4.0) * smoothstep(0.0, 0.15, p.y)); body = mix(body, uC[3], foam);
    float in_ = st(ins, 4.0); for (int c = 0; c < 6; c++) { float ph = 2.2 + float(c) * 0.17, rad = 0.062 - 0.006 * float(c); vec2 q = p - B - vec2(cos(ph), sin(ph)) * (RB - rad * 0.55); float cd = rad - length(q), hole = length(q - vec2(0.022, -0.014)) - rad * 0.5; claw = max(claw, st(cd, 4.0)); body = mix(body, mix(uC[1], uC[3], st(min(cd - 0.013, hole), 4.0)), st(cd, 4.0)); }
    in_ = max(in_, claw * step(float(r), 0.5)); if (r == 1) in_ = 1.0;
    float line = st(0.016 - abs(ins), 4.0) * step(float(r), 0.5) * (1.0 - claw); vec2 sp = fract(uv * 36.0) - 0.5; vec4 hs = rnd(ivec2(floor(uv * 36.0)), 262); float dot_ = st(0.12 + 0.2 * hs.y - length(sp - (hs.zw - 0.5) * 0.4), 36.0) * step(0.62, hs.x) * smoothstep(0.55, 0.15, length(p - tip - vec2(0.1, 0.12))) * step(float(r), 0.5);
    if (r == 0) { float up = step(0.0, p.y); col = mix(col, mix(uC[0], uC[4], sat(0.1 + a.g * 0.5 + (0.5 - p.y) * 0.5)) * (1.0 + a.a * 0.08), up * 0.0); }
    col = mix(col, body * (1.0 + a.a * 0.1), in_); col = mix(col, uC[1] * 0.5, line); col = mix(col, uC[3], dot_ * (1.0 - in_)); mk = mix(mk, foam, in_);
  }
  return vec4(col, mk);`,
  /** Maska zdartej farby dla broni w świecie. */
  scuff: `
  vec4 a = n(uv * 2.0), b = n(uv); float s = 0.5 + a.r * 0.5 + b.b * 0.35 + a.a * 0.3 + n(vec2(uv.x + uv.y, uv.y * 7.0)).b * 0.2;
  return vec4(vec3(0.3), sat(s));`,
  /** Bandaż: zachodzące pasy tkaniny (układ dłoni). */
  wrap: `
  float t = uv.x * 15.0 + (uv.y - 0.5) * 5.0 + sin(uv.y * 21.0) * 0.12 + ns(uv * 2.0, 2.0).r * 0.35, i = floor(t), f = fract(t); vec4 h = rnd(ivec2(int(i), 0), 150);
  float th = n(uv * vec2(9.0, 3.0)).a; vec2 p = uv * 230.0; float wv = 0.5 + 0.25 * (sin(p.x * 1.6) * sin(p.y * 1.6) + sin(p.y * 3.2) * 0.4);
  vec3 col = mix(uC[0], uC[1], sat(0.5 + n(uv).r * 0.9 + (h.x - 0.5) * 0.7 + th * 0.4)); col *= 0.72 + 0.36 * wv;
  /* Cień pod krawędzią następnego pasa i jaśniejszy brzeg. */
  col *= mix(1.0, 0.34, smoothstep(0.8, 1.0, f)) * (1.0 + 0.16 * smoothstep(0.12, 0.0, f));
  float stain = smoothstep(0.12, 0.5, n(uv * 1.0 + 0.6).g + th * 0.2) * uP.x; col = mix(col, uC[2], stain * 0.75);
  return vec4(col, smoothstep(0.6, 1.0, f));`,
  /** Rękawica sportowa: szewrony na grzbiecie, perforacja i pasy przez palce. */
  sport: `
  float y = uv.y - 0.5, d = uv.x + abs(y) * 0.7, m = n(uv * 4.0).a; vec3 col = uC[0] * (1.0 + m * 0.12); float mk = 0.0;
  #define CH(a, b, c) { float k = st(d - a, 1.3) * st(b - d, 1.3); col = mix(col, c, k); mk = max(mk, k); }
  CH(0.2, 0.375, uC[1]) CH(0.385, 0.4, uC[2]) CH(0.42, 0.51, uC[1]) CH(0.52, 0.528, uC[2])
  /* Pas biegnący przez środek palców. */
  float fp = abs(fract(uv.y * 12.0) - 0.5); float fk = st(uv.x - 0.66, 1.0) * st(0.13 - fp, 12.0); col = mix(col, uC[1], fk);
  vec2 p = vec2(uv.x + uv.y, uv.x - uv.y) * 46.0; float ho = st(0.24 - length(fract(p) - 0.5), 65.0) * step(uv.x, 0.66) * (1.0 - mk); col *= 1.0 - 0.7 * ho;
  return vec4(col, mk);`,
} as const;

export type PaintKind = keyof typeof P;
export const PAINT_KINDS = Object.keys(P) as PaintKind[];
export const painter = (k: PaintKind): string => `${COMMON}\nvec4 paint(vec2 uv) {${P[k]}\n}\nvoid main() { vec4 r = paint(vUv); o = vec4(clamp(r.rgb, 0.0, 1.0), clamp(r.a, 0.0, 1.0)); }`;
