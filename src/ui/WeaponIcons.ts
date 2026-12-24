/** Ikony broni renderowane raz z modeli 3D: sylwetki do HUD-u i kolorowe miniatury do sklepu. */
import {
  BackSide, Box3, BoxGeometry, DirectionalLight, FrontSide, Group, Mesh, MeshBasicMaterial, OrthographicCamera, PMREMGenerator, Scene, WebGLRenderTarget, type WebGLRenderer,
} from 'three';
import { ALL_MODELS, type ModelId } from '../weapons/Skins';
import { smoothstep } from '../engine/math';
import { isNade } from '../weapons/WeaponDefs';
import { createWeaponModel } from '../weapons/WeaponModels';

export interface WeaponIcon {
  mask: string;
  photo: string;
  ratio: number;
}

export type WeaponIcons = Record<ModelId, WeaponIcon>;

/** Liniowe → sRGB z lekko podbitym kontrastem: szare tworzywo nie zlewa się wtedy ze stalą. */
const srgb = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  const x = i / 255;
  const s = x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
  srgb[i] = Math.round(255 * (s * 0.4 + s * s * (3 - 2 * s) * 0.6));
}

/** Obrót przedmiotów, które z boku wyglądają nieczytelnie: nóż ostrzem w górę, C4 ekranem do widza. */
const POSE: Partial<Record<ModelId, [number, number, number]>> = {
  knife: [0.42, 0, 0], m9: [0.42, 0, 0], bayonet: [0.42, 0, 0], huntsman: [0.42, 0, 0], bowie: [0.42, 0, 0], gut: [0.42, 0, 0], flip: [0.42, 0, 0], falchion: [0.42, 0, 0],
  stiletto: [0.42, 0, 0], butterfly: [0.42, 0, 0], karambit: [0.62, 0, 0], talon: [0.62, 0, 0], kukri: [0.6, 0, 0],
  tanto: [0.42, 0, 0], kris: [0.42, 0, 0], kindjal: [0.42, 0, 0], navaja: [0.42, 0, 0], cleaver: [0.5, 0, 0],
  c4: [Math.PI / 2, 0, -Math.PI / 2],
};
const LONG = 320;

/** Małe studio z jasnymi panelami: bez odbić metal wychodzi na miniaturach płasko i ciemno. */
function studio(r: WebGLRenderer): WebGLRenderTarget {
  const s = new Scene();
  const box = new BoxGeometry(1, 1, 1);
  const mats: MeshBasicMaterial[] = [];
  const add = (level: number, size: [number, number, number], pos: [number, number, number], back = false): void => {
    const m = new MeshBasicMaterial({ side: back ? BackSide : FrontSide });
    m.color.setRGB(level, level, level * 1.04);
    const o = new Mesh(box, m);
    o.scale.set(...size);
    o.position.set(...pos);
    mats.push(m);
    s.add(o);
  };
  add(0.55, [12, 12, 12], [0, 0, 0], true);
  add(14, [5, 0.2, 9], [2, 5.4, 0]);
  add(5, [0.2, 2.2, 10], [5.6, 2.6, 0]);
  add(3, [8, 4, 0.2], [0, 1, 5.6]);
  const gen = new PMREMGenerator(r);
  const out = gen.fromScene(s, 0.03, 0.1, 20, { size: 64 });
  gen.dispose();
  box.dispose();
  for (const m of mats) m.dispose();
  return out;
}

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});

/**
 * PNG bez kompresji jako adres `blob:`. Zwykłe `toDataURL` pakuje każdy obraz kilkanaście milisekund,
 * a ikon jest prawie pół setki i powstają przy starcie gry.
 */
export function pngUrl(w: number, h: number, rgba: Uint8Array): string {
  const row = w * 4 + 1;
  const size = row * h;
  const blocks = Math.ceil(size / 65535);
  const out = new Uint8Array(8 + 25 + 12 + 2 + blocks * 5 + size + 4 + 12);
  const dv = new DataView(out.buffer);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let o = 8;
  const chunk = (name: string, length: number, body: () => void): void => {
    dv.setUint32(o, length);
    for (let i = 0; i < 4; i++) out[o + 4 + i] = name.charCodeAt(i);
    const from = o + 4;
    o += 8;
    body();
    let c = 0xffffffff;
    for (let i = from; i < o; i++) c = crcTable[(c ^ out[i]) & 255] ^ (c >>> 8);
    dv.setUint32(o, ~c >>> 0);
    o += 4;
  };
  chunk('IHDR', 13, () => {
    dv.setUint32(o, w);
    dv.setUint32(o + 4, h);
    out.set([8, 6, 0, 0, 0], o + 8);
    o += 13;
  });
  chunk('IDAT', 2 + blocks * 5 + size + 4, () => {
    const raw = new Uint8Array(size);
    for (let y = 0; y < h; y++) raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * row + 1);
    out.set([0x78, 0x01], o);
    o += 2;
    for (let at = 0; at < size; at += 65535) {
      const n = Math.min(65535, size - at);
      out[o] = at + n >= size ? 1 : 0;
      dv.setUint16(o + 1, n, true);
      dv.setUint16(o + 3, ~n & 0xffff, true);
      out.set(raw.subarray(at, at + n), o + 5);
      o += 5 + n;
    }
    let a = 1, b = 0;
    for (let i = 0; i < size; i++) {
      a += raw[i];
      if (a >= 65521) a -= 65521;
      b = (b + a) % 65521;
    }
    dv.setUint32(o, ((b << 16) | a) >>> 0);
    o += 4;
  });
  chunk('IEND', 0, () => {});
  return URL.createObjectURL(new Blob([out], { type: 'image/png' }));
}

export function createWeaponIcons(r: WebGLRenderer): WeaponIcons {
  const out = {} as WeaponIcons;
  const scene = new Scene();
  // Kamera stoi po prawej stronie broni (+X): światło kluczowe znad lufy, kontra od tyłu.
  const key = new DirectionalLight(0xfff4e4, 4.6);
  key.position.set(3, 4, -2);
  const rim = new DirectionalLight(0x9fc4ff, 3.2);
  rim.position.set(0.6, 1.5, 3);
  scene.add(key, rim);
  const env = studio(r);
  scene.environment = env.texture;

  // Cały arsenał stoi na jednej planszy, jednostka = piksel: jeden przebieg i jeden odczyt z karty zamiast kilkudziesięciu.
  const cols = Math.ceil(Math.sqrt(ALL_MODELS.length));
  const side = cols * LONG;
  const cells = ALL_MODELS.map((id, n) => {
    const m = createWeaponModel(id);
    const gun = new Group();
    gun.add(m.body, m.slide, m.extra, m.glass);
    // Nabój strzelby istnieje tylko w dłoni przy ładowaniu.
    if (m.reload !== 'shell') gun.add(m.mag);
    if (m.auxShown) gun.add(m.aux[0]);
    if (m.twin) {
      // Para: druga sztuka z tyłu, przesunięta tak, żeby było widać oba zarysy.
      const other = gun.clone();
      other.position.set(-0.05, 0.058, 0.115);
      gun.add(other);
    }
    const pose = POSE[id];
    if (pose) gun.rotation.set(...pose);
    const b = new Box3().setFromObject(gun, true);
    const pad = (b.max.z - b.min.z) * 0.012 + 0.0015;
    const w = b.max.z - b.min.z + pad * 2, h = b.max.y - b.min.y + pad * 2;
    const scale = LONG / Math.max(w, h);
    const pw = Math.round(w * scale), ph = Math.round(h * scale);
    const x = (n % cols) * LONG, y = Math.floor(n / cols) * LONG;
    // Lufa skierowana w prawo, w stronę ofiary na killfeedzie; oś Z rośnie na planszy w lewo.
    gun.scale.setScalar(scale);
    gun.position.set(0, y + ph / 2 - ((b.max.y + b.min.y) / 2) * scale, -(x + pw / 2) - ((b.max.z + b.min.z) / 2) * scale);
    scene.add(gun);
    return { id, x, y, pw, ph, ratio: w / h };
  });
  const cam = new OrthographicCamera(-side / 2, side / 2, side / 2, -side / 2, 1, 4000);
  cam.position.set(2000, side / 2, -side / 2);
  cam.lookAt(0, side / 2, -side / 2);

  const prev = r.getRenderTarget();
  const prevShadow = r.shadowMap.autoUpdate;
  r.shadowMap.autoUpdate = false;
  const rt = new WebGLRenderTarget(side, side, { samples: 4 });
  r.setRenderTarget(rt);
  r.setClearColor(0x000000, 0);
  r.clear();
  r.render(scene, cam);
  const px = new Uint8Array(side * side * 4);
  r.readRenderTargetPixels(rt, 0, 0, side, side, px);
  r.setRenderTarget(prev);
  r.shadowMap.autoUpdate = prevShadow;
  rt.dispose();
  env.dispose();

  for (const { id, x: x0, y: y0, pw, ph, ratio } of cells) {
    const photo = new Uint8Array(pw * ph * 4), mask = new Uint8Array(pw * ph * 4).fill(255);
    for (let y = 0; y < ph; y++)
      for (let x = 0; x < pw; x++) {
        const i = ((y0 + ph - 1 - y) * side + x0 + x) * 4;
        const o = (y * pw + x) * 4;
        const a = px[i + 3];
        // Bufor ma barwy przemnożone przez pokrycie; obraz oczekuje nieprzemnożonych.
        if (a > 0) for (let k = 0; k < 3; k++) photo[o + k] = srgb[Math.min(255, Math.round((px[i + k] * 255) / a))];
        photo[o + 3] = a;
        // Ładunek to prosty prostokąt, więc jego sylwetkę rysują jasne laski i cyfry na ciemnym zapalniku.
        // Paralizator odróżnia od pistoletu żółta osłona, w sylwetce wycięta na przestrzał.
        const cut = id === 'c4' ? Math.min(1, Math.max(0, (px[i] - 24) / 60)) : id === 'zeus' && px[i] - px[i + 2] > 70 ? 0.2 : 1;
        // Granaty mają prawie ten sam obrys, więc w sylwetce zostają ich paski, otwory i dźwignie.
        const tone = isNade(id) ? 0.4 + 0.6 * smoothstep(34, 120, a > 0 ? (Math.max(px[i], px[i + 1], px[i + 2]) * 255) / a : 0) : 1;
        // Szkło jest półprzezroczyste; w sylwetce ma być wyraźniejsze niż na miniaturze.
        mask[o + 3] = Math.min(255, a * 1.4) * cut * tone;
      }
    out[id] = { mask: pngUrl(pw, ph, mask), photo: pngUrl(pw, ph, photo), ratio };
  }
  return out;
}
