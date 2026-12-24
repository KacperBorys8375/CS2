/** Granat pozorujący: puszka z głośniczkiem, elektroniką i zapalnikiem. */
import type { Kit } from './Kit';
import { fuze, none, vertical } from './Gear';
import { M, tint } from './Parts';
import { parts, type Spec } from './Spec';

export function decoy(lod: boolean): Spec {
  const p = parts(lod);
  const b = p.body;
  const g = tint(M.alu, 0x5a6058, 0.5), dk = tint(M.black, 0x212325, 0.6), band = tint(M.poly, 0xb0581c, 0.55);
  vertical(b, () => {
    // Zwężona w talii puszka: góra i dół szersze niż komora z otworami.
    b.lathe([[-0.052, 0], [-0.052, 0.0215], [-0.0495, 0.0248, 0.002], [-0.0305, 0.0248, 0.002], [-0.0285, 0.0222], [0.0245, 0.0222], [0.0265, 0.0248, 0.002], [0.0465, 0.0248, 0.002], [0.051, 0.0195, 0.003], [0.0535, 0.0125], [0.0535, 0]], g, { sides: lod ? 10 : 32 });
    b.tube(0.0325, 0.0395, 0, 0.0253, band, { sides: lod ? 10 : 32, b: 0.0003 });
    b.tube(-0.0445, -0.0415, 0, 0.0253, band, { sides: lod ? 10 : 32, b: 0.0003 });
  });
  b.hi(() => {
    // Rzędy otworów głośnika dookoła talii.
    for (let r = 0; r < 10; r++) grille(b, (r / 10) * Math.PI * 2, dk);
    // Moduł elektroniczny z diodą i przewodem.
    b.box(0, -0.0015, -0.0242, 0.0195, 0.0315, 0.0075, dk, { b: 0.0014, r: 0.002 });
    b.box(0, 0.0065, -0.0282, 0.0122, 0.0072, 0.0008, tint(M.void, 0x24452c, 0.35), { b: 0.0002 });
    b.pin(0.0052, -0.0085, -0.0276, -0.0289, 0.0015, tint(M.red, 0xe0341c, 0.35), { sides: 10, b: 0.0003 });
    b.pin(-0.0048, -0.0085, -0.0276, -0.0286, 0.0021, M.steel, { sides: 12, b: 0.0003 });
    b.wire([[-0.0085, 0.0125, -0.0265], [-0.0125, 0.0215, -0.0262], [-0.0095, 0.0335, -0.0248], [-0.003, 0.0445, -0.0208], [0, 0.0535, -0.0112]], 0.0011, band, { sides: 6, steps: 4 });
  });
  fuze(b, p.extra, 0.0565, 0.025, 0.09);
  return { ...p, ...none(), muzzle: [0, 0], eject: [0, 0, 0], grip: { f: 0, y: 0, tilt: 0, w: 0.0495, d: 0.0495 }, hold: null };
}

function grille(k: Kit, a: number, s: typeof M.black): void {
  k.at({ yaw: a }, () => {
    for (let i = 0; i < 4; i++) k.box(0.0221, -0.0205 + i * 0.0125, 0, 0.0012, 0.0078, 0.0062, s, { b: 0, r: 0 });
  });
}
