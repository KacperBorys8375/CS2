/** Ikony broni renderowane raz z modeli 3D: sylwetki do HUD-u i kolorowe miniatury do sklepu. */
import {
  AmbientLight, DirectionalLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, OrthographicCamera, Scene, WebGLRenderTarget, type WebGLRenderer,
} from 'three';
import { GUNS, type WeaponId } from '../weapons/WeaponDefs';
import { worldWeaponGeometry } from '../weapons/WeaponModels';

export interface WeaponIcon {
  mask: string;
  photo: string;
  ratio: number;
}

export type WeaponIcons = Record<WeaponId, WeaponIcon>;

const srgb = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  const x = i / 255;
  srgb[i] = Math.round(255 * (x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055));
}

export function createWeaponIcons(r: WebGLRenderer): WeaponIcons {
  const out = {} as WeaponIcons;
  const scene = new Scene();
  const key = new DirectionalLight(0xffffff, 5);
  key.position.set(3, 4, -2);
  const rim = new DirectionalLight(0x9fc4ff, 2.4);
  rim.position.set(1, -2, 3);
  scene.add(key, rim, new AmbientLight(0xffffff, 2));
  const white = new MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const real = new MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.25 });
  const prev = r.getRenderTarget();
  const prevShadow = r.shadowMap.autoUpdate;
  r.shadowMap.autoUpdate = false;
  for (const id of [...Object.keys(GUNS), 'knife', 'he', 'flash', 'smoke', 'c4'] as WeaponId[]) {
    const geo = worldWeaponGeometry(id);
    geo.computeBoundingBox();
    const b = geo.boundingBox!;
    const pad = 0.006;
    const w = b.max.z - b.min.z + pad * 2;
    const h = b.max.y - b.min.y + pad * 2;
    const long = 288;
    const pw = Math.round(w >= h ? long : (long * w) / h);
    const ph = Math.round(w >= h ? (long * h) / w : long);
    const cam = new OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, 0.01, 4);
    // Kamera z prawej strony: lufa skierowana w prawo, w stronę ofiary na killfeedzie.
    cam.position.set(2, (b.max.y + b.min.y) / 2, (b.max.z + b.min.z) / 2);
    cam.lookAt(0, cam.position.y, cam.position.z);
    const rt = new WebGLRenderTarget(pw, ph, { samples: 4 });
    const mesh = new Mesh<typeof geo, MeshBasicMaterial | MeshStandardMaterial>(geo, white);
    scene.add(mesh);
    const shoot = (mask: boolean): string => {
      mesh.material = mask ? white : real;
      r.setRenderTarget(rt);
      r.setClearColor(0x000000, 0);
      r.clear();
      r.render(scene, cam);
      const px = new Uint8Array(pw * ph * 4);
      r.readRenderTargetPixels(rt, 0, 0, pw, ph, px);
      const c = document.createElement('canvas');
      c.width = pw;
      c.height = ph;
      const g = c.getContext('2d')!;
      const img = g.createImageData(pw, ph);
      for (let y = 0; y < ph; y++)
        for (let x = 0; x < pw; x++) {
          const i = ((ph - 1 - y) * pw + x) * 4;
          const o = (y * pw + x) * 4;
          for (let k = 0; k < 3; k++) img.data[o + k] = mask ? 255 : srgb[px[i + k]];
          img.data[o + 3] = px[i + 3];
        }
      g.putImageData(img, 0, 0);
      return c.toDataURL();
    };
    out[id] = { mask: shoot(true), photo: shoot(false), ratio: w / h };
    scene.remove(mesh);
    rt.dispose();
    geo.dispose();
  }
  white.dispose();
  real.dispose();
  r.setRenderTarget(prev);
  r.shadowMap.autoUpdate = prevShadow;
  return out;
}
