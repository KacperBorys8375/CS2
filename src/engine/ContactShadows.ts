/** Miękkie przyciemnienie ziemi pod stopami, ciałami i rzeczami leżącymi na ziemi. Bez niego wszystko poza słońcem unosi się w powietrzu. */
import { BufferAttribute, DynamicDrawUsage, GLSL3, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial, Vector3, type Scene } from 'three';
import { FOG_GLSL } from './Atmosphere';

const CAP = 96;

const VERT = /* glsl */ `
in vec4 aSpot;
in vec4 aTilt;
out vec2 vC;
out float vA;
${FOG_GLSL}
void main() {
  vC = position.xz;
  vec2 q = position.xz * aSpot.w;
  vec4 mv = viewMatrix * vec4(aSpot.x + q.x, aSpot.y + dot(q, aTilt.xy), aSpot.z + q.y, 1.0);
  vA = aTilt.z * (1.0 - fogAt(-mv.z));
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */ `
in vec2 vC;
in float vA;
out highp vec4 o;
void main() { float k = max(0.0, 1.0 - dot(vC, vC)); o = vec4(0.018, 0.016, 0.016, vA * k * k); }`;

export class ContactShadows {
  private readonly spot = new InstancedBufferAttribute(new Float32Array(CAP * 4), 4).setUsage(DynamicDrawUsage);
  private readonly tilt = new InstancedBufferAttribute(new Float32Array(CAP * 4), 4).setUsage(DynamicDrawUsage);
  private readonly geo = new InstancedBufferGeometry();
  private n = 0;

  /** `groundAt` daje nachylenie rampy pod plamą. */
  constructor(scene: Scene, private readonly groundAt: (x: number, z: number) => number) {
    this.geo.setAttribute('position', new BufferAttribute(new Float32Array([-1, 0, -1, -1, 0, 1, 1, 0, 1, 1, 0, -1]), 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.geo.setAttribute('aSpot', this.spot);
    this.geo.setAttribute('aTilt', this.tilt);
    this.geo.instanceCount = 0;
    const mesh = new Mesh(this.geo, new ShaderMaterial({
      glslVersion: GLSL3, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    }));
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    scene.add(mesh);
  }

  begin(): void {
    this.n = 0;
  }

  /** Plama o promieniu `r` w punkcie na ziemi. Na rampie układa się wzdłuż stoku. */
  add(p: Vector3, r: number, strength: number): void {
    if (this.n >= CAP || strength < 0.01) return;
    const g = this.groundAt(p.x, p.z);
    let sx = 0, sz = 0;
    if (Math.abs(g - p.y) < 0.25) {
      sx = (this.groundAt(p.x + 0.1, p.z) - this.groundAt(p.x - 0.1, p.z)) * 5;
      sz = (this.groundAt(p.x, p.z + 0.1) - this.groundAt(p.x, p.z - 0.1)) * 5;
      // Skok wysokości to krawędź podestu, nie stok.
      if (Math.abs(sx) > 1 || Math.abs(sz) > 1) sx = sz = 0;
    }
    this.spot.setXYZW(this.n, p.x, p.y + 0.012, p.z, r);
    this.tilt.setXYZW(this.n++, sx, sz, strength, 0);
  }

  end(): void {
    this.geo.instanceCount = this.n;
    if (this.n) this.spot.needsUpdate = this.tilt.needsUpdate = true;
  }
}
