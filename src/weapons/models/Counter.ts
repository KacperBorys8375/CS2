/** Licznik zabójstw: mały wyświetlacz przykręcony do lewego boku broni gracza. Tylko obraz, liczbę podaje profil. */
import { Color, Group, Mesh, MeshBasicMaterial, PlaneGeometry } from 'three';
import type { GunId } from '../WeaponDefs';
import type { WeaponModel } from '../WeaponModels';
import { Kit } from './Kit';
import { gunMaterial } from './Materials';
import { M } from './Parts';
import { SegmentScreen } from './Segments';

/**
 * Gdzie na broni siedzi licznik: płaski kawałek lewego boku [f, y, x], który widać z oczu strzelca, i część, z którą się rusza.
 * Po zmianie kształtu broni zgodność miejsc sprawdza `tests/skins.test.ts`.
 */
export const COUNTER_AT: Record<GunId, readonly [f: number, y: number, x: number, part?: 'slide']> = {
  glock: [-0.02, 0.042, -0.0132, 'slide'], usp: [-0.02, 0.043, -0.0141, 'slide'], p250: [-0.023, 0.045, -0.0139, 'slide'], p2000: [-0.02, 0.0445, -0.0142, 'slide'],
  cz75: [-0.02, 0.044, -0.012, 'slide'], fiveseven: [0.018, 0.037, -0.0132, 'slide'], deagle: [-0.03, 0.044, -0.0178, 'slide'], dualies: [-0.04, 0.034, -0.014, 'slide'],
  tec9: [0.065, 0.035, -0.0165], r8: [0.005, 0.05, -0.0089], zeus: [0.039, 0.042, -0.0181],
  mac10: [-0.07, 0.04, -0.0205], mp9: [-0.065, 0.042, -0.0205], mp7: [-0.07, 0.046, -0.0191], mp5sd: [-0.052, 0.015, -0.0159], ump45: [-0.077, 0.055, -0.0207], p90: [-0.076, 0.038, -0.0233], bizon: [-0.046, 0.031, -0.0172],
  nova: [-0.065, 0.045, -0.0207], xm1014: [-0.035, 0.03, -0.0181], mag7: [-0.065, 0.048, -0.0215], sawedoff: [-0.036, 0.03, -0.0172], m249: [-0.052, 0.051, -0.023], negev: [-0.028, 0.04, -0.0248],
  galil: [-0.04, 0.039, -0.0183], famas: [-0.077, 0.054, -0.0235], ak47: [-0.042, 0.039, -0.0172], m4a4: [-0.028, 0.062, -0.0155], m4a1s: [-0.027, 0.062, -0.0155], sg553: [-0.032, 0.054, -0.018], aug: [-0.066, 0.034, -0.0241],
  ssg08: [-0.026, 0.05, -0.015], awp: [-0.044, 0.021, -0.0235], g3sg1: [-0.053, 0.056, -0.017], scar20: [-0.04, 0.044, -0.0247],
};

const DIGITS = 5;
const UNKNOWN = '-'.repeat(DIGITS);

export class Counter {
  readonly group = new Group();
  private readonly digits = new SegmentScreen(DIGITS, { back: '#06100c', on: '#7dffb2', off: '#0c2018' });
  private readonly screen: Mesh;

  constructor() {
    // Obudowa w osiach broni: długość wzdłuż lufy, ekran na lewym boku.
    const k = new Kit();
    k.box(0, 0, 0.0045, 0.031, 0.0135, 0.011, M.black, { b: 0.0011, r: 0.0022 });
    for (const f of [-0.0136, 0.0136]) k.box(f, 0, -0.0012, 0.0016, 0.0086, 0.0012, M.steel, { b: 0.0003 });
    const screen = (this.screen = new Mesh(new PlaneGeometry(0.0245, 0.0086), new MeshBasicMaterial({ map: this.digits.texture, color: new Color(1.7, 1.7, 1.7) })));
    screen.rotation.y = -Math.PI / 2;
    screen.position.x = -0.00115;
    const shell = new Mesh(k.build()!, gunMaterial());
    shell.castShadow = shell.receiveShadow = true;
    this.group.add(shell, screen);
    // Lekko odwrócony do tyłu i w górę, czyli do strzelca.
    this.group.rotation.set(0, 0.2, -0.16);
    this.group.visible = false;
    this.digits.show(UNKNOWN);
  }

  /** W lewej ręce cała broń jest lustrem, więc ekran odwraca się z powrotem, żeby cyfry dało się czytać. */
  mirror(hand: 1 | -1): void {
    this.screen.scale.x = hand;
  }

  /** Przykręca licznik do broni i pokazuje liczbę; `null` to kreski, bo nie wiadomo, ile trafień ma cudza sztuka. */
  mount(id: GunId, model: WeaponModel, kills: number | null): void {
    const [f, y, x, part] = COUNTER_AT[id];
    const host = part ? model.slide : model.body;
    if (this.group.parent !== host) host.add(this.group);
    this.group.position.set(x - 0.0035, y, -f);
    this.group.scale.setScalar(part || id === 'r8' || id === 'tec9' || id === 'zeus' ? 0.74 : 1);
    this.group.visible = true;
    this.digits.show(kills === null ? UNKNOWN : String(Math.min(10 ** DIGITS - 1, Math.floor(kills))).padStart(DIGITS, ' '));
  }
}
