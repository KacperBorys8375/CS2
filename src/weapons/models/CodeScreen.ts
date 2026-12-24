/** Żywy ekran bomby w rękach gracza: kreski, a przy podkładaniu cyfry wpisywanego kodu. */
import { Color, Mesh, MeshBasicMaterial, PlaneGeometry, type Object3D } from 'three';
import { CODE, typedKeys } from '../PlantCode';
import { SegmentScreen } from './Segments';

const IDLE = '-'.repeat(CODE.length);

export class CodeScreen {
  private readonly screen = new SegmentScreen(CODE.length, { back: '#1a0503', on: '#ff5a30', off: '#360b06' });
  private readonly mesh = new Mesh(new PlaneGeometry(0.066, 0.0178), new MeshBasicMaterial({ map: this.screen.texture, color: new Color(1.6, 1.6, 1.6) }));

  constructor() {
    this.mesh.rotation.x = -Math.PI / 2;
    // Tuż nad szybką wyświetlacza z modelu bomby (`Gear.c4`).
    this.mesh.position.set(-0.016, 0.0449, -0.032);
  }

  mirror(hand: 1 | -1): void {
    this.mesh.scale.x = hand;
  }

  mount(host: Object3D, planting: number): void {
    if (this.mesh.parent !== host) host.add(this.mesh);
    this.screen.show(planting > 0 ? CODE.slice(0, typedKeys(planting)) : IDLE);
  }
}
