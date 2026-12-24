/** Zegarek na mankiecie lewej ręki, tarczą do wewnątrz, tak jak nosi się go przy pracy z bronią. */
import { Mesh } from 'three';
import { Kit, type P } from './Kit';
import { TEX, gunMaterial, type Surf } from './Materials';

const plain = (c: number, r: number, t: Surf['t'], m = 0): Surf => ({ c, r, m, t, w: 0.35, paint: 0 });
const CASE = plain(0x1c1d1f, 0.55, TEX.poly), STRAP = plain(0x18191b, 0.8, TEX.rubber), RING = plain(0x2f3135, 0.4, TEX.steel, 0.7), LCD = plain(0x565f4c, 0.32, TEX.rubber);

/**
 * Pasek opina elipsę o półosiach `rx`, `ry`, a koperta leży pod kątem `at`. Układ jak w przekroju przedramienia: f = x dłoni, x = −z dłoni.
 * Dłoń lewa jest lustrem prawej, więc odbicie w skali przywraca czytelny napis.
 */
export function watchMesh(rx: number, ry: number, at: number): Mesh {
  const k = new Kit(false);
  const band: P[] = [];
  for (let i = 0; i <= 18; i++) {
    const a = at + 0.42 + (i / 18) * (Math.PI * 2 - 0.84);
    band.push([Math.cos(a) * (rx + 0.0012), Math.sin(a) * (ry + 0.0012), 0.03]);
  }
  k.strap(band, 0.0026, 0.022, STRAP, { b: 0.0007 });
  k.at({ f: Math.cos(at) * (rx + 0.004), y: Math.sin(at) * (ry + 0.004), pitch: at - Math.PI / 2 }, () => {
    k.prof([[-0.0245, -0.004], [0.0245, -0.004], [0.022, 0.0005, 0.004], [-0.022, 0.0005, 0.004]], 0.0215, STRAP, { b: 0.0012 });
    k.prof([[-0.0175, -0.004, 0.002], [0.0175, -0.004, 0.002], [0.0155, 0.005, 0.004], [-0.0155, 0.005, 0.004]], 0.036, CASE, { b: 0.003, seg: 2 });
    k.post(0, 0, 0.004, 0.0068, 0.0162, RING, { sides: 28, b: 0.0009 });
    k.post(0, 0, 0.006, 0.0071, 0.0137, CASE, { sides: 28, b: 0.0004 });
    k.box(0, 0.0071, 0, 0.0105, 0.0006, 0.0185, LCD, { b: 0.0002 });
    k.both((s) => {
      for (const f of [-0.0095, 0.0095]) k.box(f, 0.0008, s * 0.0182, 0.0058, 0.0038, 0.0026, RING, { b: 0.0008 });
    });
    k.at({ y: 0.0074, roll: -Math.PI / 2 }, () => k.at({ pitch: Math.PI / 2 }, () => k.mark('10:47', -0.0092, 0, 1e-9, 0.0088, LCD)));
  });
  const m = new Mesh(k.build()!, gunMaterial());
  m.rotation.y = -Math.PI / 2;
  m.scale.x = -1;
  m.frustumCulled = false;
  m.castShadow = m.receiveShadow = true;
  return m;
}
