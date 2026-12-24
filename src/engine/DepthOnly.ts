import { InstancedMesh, Mesh, MeshBasicMaterial, SkinnedMesh, type Camera, type Material, type Object3D, type Scene, type Side, type WebGLRenderer } from 'three';

/**
 * Rysuje samą głębię tego, co widzi kamera. Osobny materiał na każdy rodzaj bryły zamiast `scene.overrideMaterial`: wspólny zmieniał wariant shadera
 * przy każdym przejściu między postacią a bronią, a three buduje wtedy od nowa jego opis. To była jedna trzecia pamięci przydzielanej w każdej klatce.
 */
export class DepthOnly {
  private readonly rigid: MeshBasicMaterial;
  private readonly bent: MeshBasicMaterial;
  private readonly many: MeshBasicMaterial;
  private readonly meshes: Mesh[] = [];
  private readonly own: (Material | Material[])[] = [];
  private camera!: Camera;

  constructor(side: Side) {
    const mk = (): MeshBasicMaterial => new MeshBasicMaterial({ colorWrite: false, side });
    this.rigid = mk();
    this.bent = mk();
    this.many = mk();
  }

  private readonly swap = (o: Object3D): void => {
    if (!(o instanceof Mesh) || !o.layers.test(this.camera.layers)) return;
    this.meshes.push(o);
    this.own.push(o.material);
    o.material = o instanceof SkinnedMesh ? this.bent : o instanceof InstancedMesh ? this.many : this.rigid;
  };

  render(r: WebGLRenderer, scene: Scene, camera: Camera): void {
    this.camera = camera;
    scene.traverseVisible(this.swap);
    r.render(scene, camera);
    const { meshes, own } = this;
    for (let i = 0; i < meshes.length; i++) meshes[i].material = own[i];
    meshes.length = own.length = 0;
  }
}
