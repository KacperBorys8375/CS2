/**
 * Materiały broni i rękawic. Jeden shader na całą broń: rodzaj powierzchni (stal, polimer, drewno…), chropowatość
 * i metaliczność siedzą w atrybutach wierzchołków, a detale w jednej tablicy tekstur — dzięki temu broń to 1–3 wywołania rysowania.
 */
import {
  Color, DataArrayTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, MeshBasicMaterial, MeshStandardMaterial, RGBAFormat, RepeatWrapping, ShaderChunk, Vector2, Vector4,
  type Texture,
} from 'three';
import { CREASE, GRUNGE, LABELS, LABEL_H, LABEL_W, LAYERS, MARKS, SIZE, TEX, detailPixels, type TexLayer } from './Detail';
import { PAINT_GLSL, PAINT_TONE, PaintSlot, ZONE } from './Paints';

export { TEX, labelCell, type Label, type TexLayer } from './Detail';

/** Opis powierzchni: kolor sRGB, chropowatość, metaliczność, warstwa detali, siła przetarć krawędzi 0..1. */
export interface Surf {
  c: number;
  r: number;
  m: number;
  t: TexLayer;
  w: number;
  /** Czy malowanie obejmuje tę powierzchnię; bez tego pola rozstrzyga `paintBits`. */
  paint?: 0 | 1;
}

/** Do których stref malowania należy powierzchnia (bity `ZONE`). Wynika z samego opisu, więc działa dla każdego modelu. */
export function paintBits(s: Surf): number {
  if (s.paint !== undefined) return s.paint * (ZONE.body | ZONE.blade);
  // Guma, tkanina, skóra, otwory, szkło i farby na przyrządach zostają fabryczne.
  if (s.t > TEX.wood) return 0;
  if (s.t !== TEX.steel) return ZONE.grip;
  if (s.m < 0.95) return s.m < 0.4 ? 0 : ZONE.body; // czarne lunety i przyrządy bez malowania
  // Goła stal: sprężyny, śruby i zamki mają wyraźne przetarcia, stal nierdzewna korpusów prawie żadnych. Mosiądz to amunicja.
  const brass = (s.c >> 16) - (s.c & 255) > 0x30;
  return brass ? 0 : s.w < 0.2 ? ZONE.body | ZONE.blade : ZONE.blade;
}

/** Atlas napisów narysowany na płótnie. */
function labelPixels(): Uint8ClampedArray {
  const cv = document.createElement('canvas');
  cv.width = cv.height = SIZE;
  const c = cv.getContext('2d', { willReadFrequently: true })!;
  c.fillStyle = '#fff';
  c.textBaseline = 'middle';
  c.font = `600 ${LABEL_H * 0.72}px "Arial Narrow", Arial, sans-serif`;
  LABELS.forEach((l, i) => c.fillText(l, (i % 2) * LABEL_W + 6, (Math.floor(i / 2) + 0.54) * LABEL_H, LABEL_W - 12));
  return c.getImageData(0, 0, SIZE, SIZE).data;
}

let detail: DataArrayTexture | null = null;
function detailTexture(data = detailPixels(labelPixels())): DataArrayTexture {
  detail = new DataArrayTexture(data, SIZE, SIZE, LAYERS);
  detail.format = RGBAFormat;
  detail.wrapS = detail.wrapT = RepeatWrapping;
  detail.minFilter = LinearMipmapLinearFilter;
  detail.magFilter = LinearFilter;
  detail.generateMipmaps = true;
  detail.anisotropy = 8;
  detail.needsUpdate = true;
  return detail;
}
/** Liczy tablicę detali w wątku roboczym, kiedy wczytuje się mapa. Bez wątku policzy się sama przy pierwszym shaderze. */
export function loadDetail(): Promise<void> {
  return new Promise((resolve) => {
    const w = new Worker(new URL('./detail.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<Uint8Array<ArrayBuffer>>) => {
      detailTexture(e.data);
      w.terminate();
      resolve();
    };
    w.onerror = (e) => {
      console.warn('Detale materiałów w tle niedostępne, policzy je główny wątek', e.message);
      w.terminate();
      resolve();
    };
    w.postMessage(labelPixels());
  });
}

/** x, y = powtórzenia na metr (U, V), z = głębokość wypukłości, w = zmienność barwy. */
const LAYER_PARAMS = [
  new Vector4(9, 9, 0.3, 0.09), // stal
  new Vector4(26, 26, 0.42, 0.09), // polimer
  new Vector4(2.6, 7, 0.2, 0.62), // drewno
  new Vector4(22, 22, 0.35, 0.35), // guma
  new Vector4(46, 46, 0.24, 0.34), // skóra
  new Vector4(18, 18, 0.62, 0.5), // tkanina
  new Vector4(7.14, 7.14, 0.5, 0.95), // flanela
];
/** x = wpływ smug na połysk, y = kurz w zagłębieniach, z = puch łapiący światło pod kątem, w = siła zagnieceń. */
const LAYER_EXTRA = [
  new Vector4(0.22, 0.3, 0, 0), new Vector4(0.26, 0.6, 0.05, 0), new Vector4(0.3, 0.25, 0, 0), new Vector4(0.1, 0.8, 0.1, 0),
  new Vector4(0.12, 0.25, 0.12, 0.16), new Vector4(0, 0.4, 0.45, 0.6), new Vector4(0, 0.3, 0.9, 0.6),
];

/** Zaburza normalną gradientem wysokości podanym w układzie ekranu (metoda Mikkelsena). */
const BUMP = /* glsl */ `
  vec3 kitBump(vec3 pos, vec3 n, vec2 dh, float face) {
    vec3 sx = dFdx(pos), sy = dFdy(pos);
    vec3 r1 = cross(sy, n), r2 = cross(n, sx);
    float det = dot(sx, r1) * face;
    vec3 grad = sign(det) * (dh.x * r1 + dh.y * r2);
    return normalize(abs(det) * n - grad);
  }`;

/**
 * Cień z filtrem namiotowym 5×5 (9 odczytów z filtrowaniem sprzętowym). Domyślne pięć próbek obracanych szumem zostawiało na rękawie
 * schodki wielkości teksela; tu brzeg jest gładki i nie ziarni.
 */
const SOFT_SHADOW = ShaderChunk.shadowmap_pars_fragment.replace(/\/\/ Hardware PCF with LinearFilter[\s\S]*?\) \* 0\.2;/, /* glsl */ `
        vec2 suv = shadowCoord.xy * shadowMapSize, sb = floor(suv + 0.5), sf = suv + 0.5 - sb;
        sb = (sb - 0.5) / shadowMapSize;
        vec3 wu = vec3(4.0 - 3.0 * sf.x, 7.0, 1.0 + 3.0 * sf.x), wv = vec3(4.0 - 3.0 * sf.y, 7.0, 1.0 + 3.0 * sf.y);
        vec3 ou = (vec3(3.0 - 2.0 * sf.x, 3.0 + sf.x, sf.x) / wu + vec3(-2.0, 0.0, 2.0)) / shadowMapSize.x;
        vec3 ov = (vec3(3.0 - 2.0 * sf.y, 3.0 + sf.y, sf.y) / wv + vec3(-2.0, 0.0, 2.0)) / shadowMapSize.y;
        shadow = 0.0;
        for (int j = 0; j < 3; j++)
          shadow += wv[j] * (wu.x * texture(shadowMap, vec3(sb + vec2(ou.x, ov[j]), shadowCoord.z))
            + wu.y * texture(shadowMap, vec3(sb + vec2(ou.y, ov[j]), shadowCoord.z)) + wu.z * texture(shadowMap, vec3(sb + vec2(ou.z, ov[j]), shadowCoord.z)));
        shadow /= 144.0;`);

const white = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
white.needsUpdate = true;
/** Okluzja styku policzona z głębi widoku broni (`ViewmodelAo`); poza pierwszą osobą biały piksel, czyli brak. */
export const contact = {
  uAo: { value: white as Texture },
  uAoTexel: { value: new Vector2() },
  /** `null` wyłącza okluzję. */
  use(t: Texture | null, w = 1, h = 1): void {
    this.uAo.value = t ?? white;
    this.uAoTexel.value.set(1 / w, 1 / h);
  },
};

/** Wzory na broni i na rękawicach w pierwszej osobie. */
export const gunPaint = new PaintSlot();
export const handPaint = new PaintSlot();

/**
 * Wspólny wynik obu opisów powierzchni: `dt` (detal), `tone`, `kitDh` (przyrost wysokości na piksel), `convex`, `dirt`, `worn`, `bare` i `smudge`
 * (poprawka chropowatości). Korzysta z nich dalej malowanie.
 */
const GUN_SURFACE = /* glsl */ `
        vec2 kx = dFdx(vKuv), ky = dFdy(vKuv);
        vec4 dt = texture(uDetail, vec3(vKuv * lp.xy, float(vLayer)));
        vec2 kitDh = vec2(dot(dt.rg - 0.5, kx), dot(dt.rg - 0.5, ky)) * lp.z;
        float tone = dt.b - 0.5;
        // Zużycie w dużej skali: przesunięcie zależne od x odróżnia oba boki broni.
        vec4 grunge = texture(uDetail, vec3(vKuv * 3.7 + vRest.x * 9.0, float(${GRUNGE})));
        diffuseColor.rgb *= max(0.0, 1.0 + tone * lp.w * 2.0);
        // Ciemne słoje są też bardziej czerwone.
        if (vLayer == ${TEX.wood}) diffuseColor.rgb *= mix(vec3(0.98, 0.74, 0.5), vec3(1.0), clamp(dt.b * 1.25, 0.0, 1.0));
        float convex = max(0.0, vEdge * 2.0 - 1.0);
        float dirt = max(0.0, 1.0 - vEdge * 2.0);
        // Napisy wybite w powierzchni; na broni bez napisów współrzędna wskazuje puste pole.
        float cutIn = texture(uDetail, vec3(vMark, float(${MARKS}))).b;
        kitDh -= vec2(dFdx(cutIn), dFdy(cutIn)) * 0.00022;
        // Powłoka schodzi z krawędzi tam, gdzie broń ociera się o dłonie, ładownice i szelki: przy komorze i chwycie, słabiej ku lufie.
        float rubs = mix(0.45, 1.0, exp(-pow((vRest.z + 0.05) / 0.17, 2.0))) * (0.45 + 0.8 * grunge.a);
        // uPaintZ.z = stan broni 0..1: im gorszy, tym więcej zdartych krawędzi.
        float worn = smoothstep(0.4, 0.86, convex * vSurf.z * rubs * (0.3 + dt.a * 1.5) * (1.0 + uPaintZ.z * 1.1));
        float bare = smoothstep(0.3, 0.6, vSurf.y);
        vec3 bareCol = mix(diffuseColor.rgb * 1.7 + 0.01, max(diffuseColor.rgb * 1.6, vec3(0.3, 0.29, 0.28)), bare);
        // Kurz osiada w zagłębieniach i na matowych powierzchniach, smar przyciemnia i nabłyszcza metal.
        float dust = lx.y * grunge.g * (0.1 + 0.9 * dirt) * (1.0 - worn);
        float oil = bare * grunge.b * (0.35 + 0.65 * dirt);
        diffuseColor.rgb *= (1.0 - dirt * 0.6) * (1.0 - oil * 0.25);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.235, 0.15), dust * 0.3);
        diffuseColor.rgb = mix(diffuseColor.rgb, bareCol, worn * mix(0.45, 0.85, bare));
        dirt = max(dirt, cutIn * 0.9);
        diffuseColor.rgb *= 1.0 - cutIn * 0.45;
        float smudge = (grunge.r - 0.5) * lx.x + dust * 0.25 - oil * 0.12 - convex * (1.0 - bare) * 0.1;`;
const HAND_SURFACE = /* glsl */ `
        // Rękaw ma własne rozwinięcie, więc splot i kratka biegną wzdłuż niego; dłoń bierze detal trójpłaszczyznowo.
        bool own = vFlat > 0;
        vec2 q0 = own ? vKuv : vRest.zy, q1 = own ? vKuv : vRest.xz, q2 = own ? vKuv : vRest.xy;
        vec3 tw = pow(abs(normalize(vRestN)), vec3(4.0));
        tw = own ? vec3(1.0, 0.0, 0.0) : tw / (tw.x + tw.y + tw.z);
        vec4 da = texture(uDetail, vec3(q0 * lp.xy, float(vLayer)));
        vec4 db = texture(uDetail, vec3(q1 * lp.xy, float(vLayer)));
        vec4 dc = texture(uDetail, vec3(q2 * lp.xy, float(vLayer)));
        vec4 dt = da * tw.x + db * tw.y + dc * tw.z;
        vec2 kitDh = (vec2(dot(da.rg - 0.5, dFdx(q0)), dot(da.rg - 0.5, dFdy(q0))) * tw.x + vec2(dot(db.rg - 0.5, dFdx(q1)), dot(db.rg - 0.5, dFdy(q1))) * tw.y
          + vec2(dot(dc.rg - 0.5, dFdx(q2)), dot(dc.rg - 0.5, dFdy(q2))) * tw.z) * lp.z;
        float tone = dt.b - 0.5;
        // Drobne zagniecenia tkaniny i skóry.
        vec4 cr = texture(uDetail, vec3(vKuv * (own ? 4.3 : 9.0), float(${CREASE})));
        kitDh += vec2(dot(cr.rg - 0.5, dFdx(vKuv)), dot(cr.rg - 0.5, dFdy(vKuv))) * lx.w;
        float convex = max(0.0, vEdge * 2.0 - 1.0);
        float dirt = max(0.0, 1.0 - vEdge * 2.0);
        // Szew: rowek i dwie przeszycia; odległość od niego i miejsce wzdłuż niego są w siatce.
        float sw = fwidth(vSeam.x), sg = max(0.0005, sw);
        float groove = exp(-vSeam.x * vSeam.x / (sg * sg)) * 0.0005 / sg;
        float tk = max(0.00034, sw * 0.7);
        float stitch = (1.0 - smoothstep(tk * 0.6, tk * 1.4, abs(abs(vSeam.x) - 0.0016))) * 0.00034 / tk
          * smoothstep(0.14, 0.24, abs(fract(vSeam.y / 0.0027) - 0.5));
        // Marszczenia na stawach palców.
        float jd = vSeam.z + (cr.b - 0.5) * 0.0016;
        // W połowie paliczka odległość przeskakuje na sąsiedni staw: tam rośnie szybciej niż droga po powierzchni i marszczeń nie ma.
        float leap = length(vec2(dFdx(vSeam.z), dFdy(vSeam.z))) / max(1e-7, length(vec2(length(dFdx(vRest)), length(dFdy(vRest)))));
        float fold = pow(0.5 + 0.5 * cos(jd * 2300.0), 3.0) * exp(-jd * jd * 60000.0) * (1.0 - step(1.8, leap));
        float relief = stitch * 0.0002 - groove * 0.0005 - fold * 0.0003;
        kitDh += vec2(dFdx(relief), dFdy(relief));
        diffuseColor.rgb *= max(0.0, 1.0 + tone * lp.w * 2.0) * (1.0 + (cr.b - 0.5) * lx.w * 1.1);
        // Jasne linie kratki.
        if (vLayer == ${TEX.plaid}) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.33, 0.19), dt.a * 0.55);
        diffuseColor.rgb *= (1.0 - dirt * 0.6) * (1.0 - groove * 0.6) * (1.0 - fold * 0.14);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.5 + 0.006, max(stitch, convex * 0.3));
        // Kurz pustyni i puch, który rozjaśnia tkaninę oglądaną pod kątem.
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.235, 0.15), cr.a * lx.y * 0.22);
        float rim = 1.0 - abs(dot(normalize(vNormal), normalize(vViewPosition)));
        diffuseColor.rgb *= 1.0 + lx.z * rim * rim * rim;
        float worn = smoothstep(0.4, 0.8, convex * vSurf.z * (0.2 + dt.a * 1.25) * (1.0 + uPaintZ.z * 1.1)), bare = 0.0;
        float smudge = (cr.b - 0.5) * lx.x - groove * 0.1;`;

function makeMaterial(triplanar: boolean): MeshStandardMaterial {
  const mat = new MeshStandardMaterial({ vertexColors: true, metalness: 1, roughness: 1 });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uDetail = { value: detail ?? detailTexture() };
    sh.uniforms.uLayer = { value: LAYER_PARAMS };
    sh.uniforms.uExtra = { value: LAYER_EXTRA };
    sh.uniforms.uAo = contact.uAo;
    sh.uniforms.uAoTexel = contact.uAoTexel;
    const { uPaint, uPaintFit, uPaintA, uPaintB, uPaintC, uPaintZ } = triplanar ? handPaint : gunPaint;
    Object.assign(sh.uniforms, { uPaint, uPaintFit, uPaintA, uPaintB, uPaintC, uPaintZ });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        attribute vec4 surf;
        attribute float edge;
        varying vec3 vSurf;
        varying float vEdge;
        flat varying int vLayer;
        varying vec3 vRest;
        varying vec3 vRestN;
        attribute vec2 kuv;
        varying vec2 vKuv;
        ${PAINT_TONE}
        ${triplanar ? 'attribute vec3 seam; varying vec3 vSeam; flat varying int vFlat;' : 'attribute vec2 mark; varying vec2 vMark; uniform vec4 uPaintZ; flat varying float vPaint;'}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vSurf = surf.xyz;
        vEdge = edge;
        int code = int(surf.w * 255.0 + 0.5);
        vLayer = code & 7;
        vRest = position;
        vRestN = normal;
        vKuv = kuv;
        ${triplanar ? 'vSeam = seam; vFlat = code >> 3;' : 'vMark = mark; vPaint = paintTone(code >> 3, uPaintZ.xy);'}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform mediump sampler2DArray uDetail;
        uniform vec4 uLayer[${LAYER_PARAMS.length}], uExtra[${LAYER_PARAMS.length}];
        uniform sampler2D uAo;
        uniform vec2 uAoTexel;
        varying vec3 vSurf;
        varying float vEdge;
        flat varying int vLayer;
        varying vec3 vRest;
        varying vec3 vRestN;
        varying vec2 vKuv;
        ${triplanar ? 'varying vec3 vSeam; flat varying int vFlat;' : 'varying vec2 vMark;'}
        ${triplanar ? '' : 'flat varying float vPaint;'}
        uniform sampler2D uPaint;
        uniform vec4 uPaintFit, uPaintA, uPaintB, uPaintC, uPaintZ;
        #define PAINT_TAP(q) texture(uPaint, q)
        ${PAINT_GLSL}
        ${BUMP}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec4 lp = uLayer[vLayer], lx = uExtra[vLayer];
        ${triplanar ? HAND_SURFACE : GUN_SURFACE}
        // Malowanie: kładzie się na fabryczne wykończenie, a na krawędziach i w rysach przeciera się do niego.
        float paintK = 0.0, paintM = 0.0;
        vec4 paintF = uPaintA;
        vec3 paintGlow = vec3(0.0);
        vec2 paintDh = vec2(0.0);
        if (uPaintZ.x > 0.0) {
          vec4 pt = ${triplanar ? 'PAINT_TAP(paintUv(vKuv, uPaintFit))' : 'paintAt(vRest, vRestN, uPaintFit)'};
          // Relief wzoru: grawerunek, spękania i łuski mają prawdziwą głębokość.
          paintDh = vec2(dFdx(pt.a), dFdy(pt.a)) * uPaintB.w;
          float age = uPaintZ.z;
          float rub = smoothstep(0.42, 0.8, convex * uPaintB.x * (0.25 + dt.a * 1.2) * (0.6 + age * 1.7));
          rub = max(rub, smoothstep(0.8, 0.94, dt.a) * uPaintB.x * 0.4 * min(1.0, 0.3 + age * 1.6));${triplanar ? '' : `
          // Drugi ton na pozostałych strefach: gładka powłoka bez wzoru.
          if (vPaint > 1.5) {
            pt = vec4(uPaintC.rgb, 0.0);
            paintF = vec4(uPaintC.a, uPaintZ.w, uPaintC.a, uPaintZ.w);
            paintDh = vec2(0.0);
          }
          // Zużycie: całe łaty zdarte do fabrycznej powierzchni, najpierw przy krawędziach.
          float patchy = texture(uDetail, vec3(vec2(vRest.x - vRest.z, vRest.y + vRest.x * 0.3) * 3.7, 0.0)).a * 0.6 + dt.a * 0.4 + convex * 0.12;
          rub = max(rub, smoothstep(0.0, 0.05, patchy - 0.92 + 0.46 * pow(age, 0.6)) * min(1.0, 0.45 + uPaintB.x));`}
          paintK = ${triplanar ? 'smoothstep(0.35, 0.65, vSurf.y)' : 'min(vPaint, 1.0)'} * (1.0 - rub * 0.92);
          paintM = pt.a;
          vec3 pc = pt.rgb * (1.0 + tone * lp.w) * (1.0 - dirt * (0.5 + age * 0.35));
          if (uPaintB.y > 0.0) pc = paintPearl(pc, pt.a, dot(normalize(vNormal), normalize(vViewPosition)), uPaintB.y);
          // Stara powłoka blaknie i matowieje.
          pc = mix(pc, vec3(dot(pc, vec3(0.3, 0.58, 0.12))) * 0.85, age * 0.3) * (1.0 - age * 0.12);
          diffuseColor.rgb = mix(diffuseColor.rgb, pc, paintK);
          paintGlow = pt.rgb * (pt.a * uPaintB.z * paintK);
        }`)
      .replace('#include <roughnessmap_fragment>', `
        float roughnessFactor = clamp(vSurf.x - tone * 0.35 + dirt * 0.2 + smudge, 0.08, 1.0);
        roughnessFactor = mix(roughnessFactor, mix(vSurf.x * 0.75, 0.3, bare), worn);
        roughnessFactor = mix(roughnessFactor, clamp(mix(paintF.x, paintF.z, paintM) * (1.0 + uPaintZ.z * 0.45) + uPaintZ.z * 0.1 - tone * (0.16 + uPaintZ.z * 0.3) + dirt * 0.2, 0.06, 1.0), paintK);`)
      .replace('#include <metalnessmap_fragment>', `
        float metalnessFactor = mix(${triplanar ? '0.0' : 'mix(vSurf.y, 1.0, worn * bare)'}, mix(paintF.y, paintF.w, paintM), paintK);`)
      .replace('#include <normal_fragment_maps>', `
        normal = kitBump(-vViewPosition, normal, kitDh * (1.0 - paintK * 0.45) + paintDh * paintK, faceDirection);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += paintGlow;`)
      .replace('#include <shadowmap_pars_fragment>', SOFT_SHADOW)
      .replace('#include <aomap_fragment>', `
        float touch = texture(uAo, gl_FragCoord.xy * uAoTexel).r;
        float ambientOcclusion = touch * (1.0 - dirt * 0.45);
        reflectedLight.indirectDiffuse *= ambientOcclusion;
        reflectedLight.indirectSpecular *= computeSpecularOcclusion(saturate(dot(geometryNormal, geometryViewDir)), ambientOcclusion, material.roughness);
        // W samym styku słońce też nie dociera, a mapa cienia jest na to za gruba.
        reflectedLight.directDiffuse *= 0.55 + 0.45 * touch;`);
  };
  mat.customProgramCacheKey = () => (triplanar ? 'kit-tri-paint3' : 'kit-uv-paint3');
  return mat;
}

let gun: MeshStandardMaterial | null = null;
let hand: MeshStandardMaterial | null = null;

/** Materiał broni: detale z rzutu pudełkowego zapisanego w atrybucie `kuv`. */
export function gunMaterial(): MeshStandardMaterial {
  return (gun ??= makeMaterial(false));
}
/** Materiał rękawic i rękawów: detale trójpłaszczyznowo z pozycji spoczynkowej, więc nie pływają przy zginaniu palców. Druga składowa `surf` to tu udział wzoru, bo rękawice nie bywają metalowe, a `kuv` — rozwinięcie dłoni na płasko. */
export function handMaterial(): MeshStandardMaterial {
  return (hand ??= makeMaterial(true));
}

let glow: MeshBasicMaterial | null = null;
/** Lampki i wyświetlacze: świecą niezależnie od oświetlenia, jaśniej od bieli, więc łapią poświatę. */
export function glowMaterial(): MeshBasicMaterial {
  return (glow ??= new MeshBasicMaterial({ vertexColors: true, color: new Color(2.4, 2.4, 2.4) }));
}

let glass: MeshStandardMaterial | null = null;
/** Szkło lunet, celowników i butelki. */
export function glassMaterial(): MeshStandardMaterial {
  return (glass ??= new MeshStandardMaterial({ vertexColors: true, metalness: 0.2, roughness: 0.06, transparent: true, opacity: 0.55, envMapIntensity: 1.6 }));
}
