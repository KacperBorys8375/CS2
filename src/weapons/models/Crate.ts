/** Skrzynia z nagrodą: drewniany kufer z okuciami i odchylanym wiekiem. Powstaje z tych samych klocków i materiałów co broń; osobny shader ma tylko poświata, a buduje go `Studio.open()`. */
import { AdditiveBlending, CanvasTexture, Color, Group, Mesh, MeshBasicMaterial, PlaneGeometry } from 'three';
import type { CrateKind } from '../../state/Crates';
import { Kit } from './Kit';
import { gunMaterial, type Surf } from './Materials';
import { M, bare, tint } from './Parts';

/** Wymiary w metrach: długość, wysokość bez wieka, głębokość, wysokość wieka i grubość deski. */
const L = 0.36, H = 0.135, D = 0.2, LID = 0.045, T = 0.011;
/** Kąt otwartego wieka. */
const WIDE = 1.75;

const LOOK: Record<CrateKind, { wood: Surf; strip: Surf; metal: Surf; light: number }> = {
  plain: { wood: tint(M.wood, 0x5b6040, 0.78), strip: tint(M.wood, 0x444a30, 0.8), metal: tint(M.park, 0x5a5c5c), light: 0xffb457 },
  better: { wood: tint(M.wood, 0x34243a, 0.6), strip: tint(M.wood, 0x231829, 0.62), metal: tint(M.brass, 0xb48a3c), light: 0xe45cff },
};

/** Miękka plama światła: jasny środek, gasnące brzegi. */
function halo(): CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!, r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [at, v] of [[0, 1], [0.35, 0.55], [0.7, 0.14], [1, 0]]) r.addColorStop(at, `rgb(${v * 255},${v * 255},${v * 255})`);
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return new CanvasTexture(c);
}

export class Crate {
  readonly group = new Group();
  private readonly lid = new Group();
  private readonly light: Mesh;

  constructor(kind: CrateKind) {
    const wood = bare(LOOK[kind].wood), strip = bare(LOOK[kind].strip), metal = bare(LOOK[kind].metal);
    const plank = { b: 0.0016 };
    const k = new Kit();
    k.box(0, T / 2, 0, L - T, T, D - T, strip);
    for (let i = 0; i < 3; i++) {
      const y = (H * (i + 0.5)) / 3, h = H / 3 - 0.0014;
      k.both((s) => void k.box(0, y, s * (D / 2 - T / 2), L, h, T, wood, plank));
      k.both((s) => void k.box(s * (L / 2 - T / 2), y, 0, T, h, D - T * 2, wood, plank));
    }
    for (const f of [-1, 1]) {
      // Listwy z przodu, okucia narożników i linowe uchwyty.
      k.box(f * 0.118, H / 2, D / 2 + 0.003, 0.03, H - 0.004, 0.007, strip, plank);
      for (const y of [0.02, H - 0.02]) {
        k.both((s) => void k.box(f * (L / 2 - 0.016), y, s * (D / 2 + 0.0008), 0.036, 0.034, 0.0026, metal, { b: 0.0008, r: 0.003 }));
        k.both((s) => void k.box(f * (L / 2 + 0.0008), y, s * (D / 2 - 0.016), 0.0026, 0.034, 0.036, metal, { b: 0.0008 }));
        k.screw(f * (L / 2 - 0.024), y, D / 2 + 0.0022, 0.0034, M.steel);
      }
      k.wire([[f * (L / 2), 0.078, -0.045], [f * (L / 2 + 0.02), 0.066, -0.034], [f * (L / 2 + 0.026), 0.058, 0], [f * (L / 2 + 0.02), 0.066, 0.034], [f * (L / 2), 0.078, 0.045]], 0.0052, tint(M.rubber, 0x8a7a58, 0.95), { sides: 10, steps: 6 });
      // Zatrzask: dolna część siedzi na skrzyni, górna na wieku.
      k.box(f * 0.07, H - 0.021, D / 2 + 0.0025, 0.026, 0.026, 0.005, metal, { b: 0.0012, r: 0.003 });
    }
    k.mark('PIASKOWIEC ARMS CO.', -0.1, H / 2, D / 2, 0.025, wood);

    // Wieko w układzie zawiasu: krawędź z tyłu, u góry skrzyni.
    const v = new Kit(), x = D / 2;
    for (let i = 0; i < 4; i++) v.box(0, LID - T / 2, (D * (i + 0.5)) / 4, L + 0.004, T, D / 4 - 0.0014, wood, plank);
    v.both((s) => void v.box(0, (LID - T) / 2, x + s * (D / 2 - T / 2), L + 0.004, LID - T, T, wood, plank));
    v.both((s) => void v.box(s * (L / 2 - T / 2 + 0.002), (LID - T) / 2, x, T, LID - T, D - T * 2, wood, plank));
    for (const f of [-1, 1]) {
      v.box(f * 0.118, LID / 2 + 0.002, x + D / 2 + 0.003, 0.03, LID, 0.007, strip, plank);
      v.box(f * 0.118, LID + 0.002, x, 0.03, 0.006, D + 0.012, strip, plank);
      v.box(f * 0.07, 0.013, x + D / 2 + 0.0028, 0.02, 0.034, 0.0062, metal, { b: 0.0014, r: 0.003 });
      v.pin(f * 0.07, 0, -0.012, 0.004, 0.005, metal);
    }
    this.lid.position.set(-D / 2, H + 0.001, 0);
    this.lid.add(new Mesh(v.build()!, gunMaterial()));

    // Poświata z wnętrza widoczna przez uchylone wieko.
    this.light = new Mesh(new PlaneGeometry(D - T * 2, L - T * 2), new MeshBasicMaterial({ map: halo(), color: new Color(LOOK[kind].light).multiplyScalar(1.6), blending: AdditiveBlending, transparent: true, depthWrite: false }));
    this.light.rotation.x = -Math.PI / 2;
    this.light.position.y = H * 0.3;

    const box = new Group();
    box.add(new Mesh(k.build()!, gunMaterial()), this.lid, this.light);
    // Front do widza; środek trochę wyżej niż środek skrzyni, bo wieko otwiera się w górę.
    box.rotation.y = -Math.PI / 2;
    box.position.y = -H;
    this.group.add(box);
    this.open(0);
  }

  /** 0 = zamknięta, 1 = otwarta na oścież. */
  open(k: number): void {
    this.lid.rotation.z = k * WIDE;
    this.light.visible = k > 0.02;
  }
}
