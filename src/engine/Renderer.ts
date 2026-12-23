/** Renderer: scena świata, osobna scena viewmodelu, słońce z cieniami, niebo i ustawienia jakości. */
import {
  ACESFilmicToneMapping, BackSide, Color, DirectionalLight, Fog, HemisphereLight, Mesh, PCFShadowMap, PerspectiveCamera,
  PMREMGenerator, PointLight, Scene, ShaderMaterial, SphereGeometry, Vector3, WebGLRenderer,
} from 'three';
import type { LightVolume } from '../map/LightVolume';
import { AdaptiveScale } from './AdaptiveScale';

export type Quality = 'low' | 'medium' | 'high';

export const SUN_DIR = new Vector3(0.52, 0.92, 0.38).normalize();
const HORIZON = 0xe9d6b4;

/** `every` — co ile klatek odświeżana jest mapa cieni (budynki stoją, a cienie postaci przy 30 Hz wyglądają tak samo). */
const PRESETS: Record<Quality, { pixel: number; shadow: number; radius: number; every: number }> = {
  low: { pixel: 0.75, shadow: 1536, radius: 1, every: 3 },
  medium: { pixel: 1, shadow: 2048, radius: 1.2, every: 2 },
  high: { pixel: 1, shadow: 4096, radius: 1.8, every: 2 },
};


export class GameRenderer {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(74, 1, 0.05, 420);
  readonly vmScene = new Scene();
  readonly vmCamera = new PerspectiveCamera(58, 1, 0.01, 10);
  /** Pula świateł błysków — stała liczba, więc shadery nigdy się nie przekompilowują w trakcie gry. */
  readonly flashes: PointLight[] = [];
  private readonly sun: DirectionalLight;
  private readonly vmSun = new DirectionalLight(0xfff0d2, 3);
  private readonly vmHemi = new HemisphereLight(0xcfe2ff, 0xcaa877, 1.4);
  private readonly vmLamp = new PointLight(0xffb868, 0, 4);
  readonly vmFlash = new PointLight(0xffc060, 0, 3);
  private flashI = 0;
  private quality: Quality = 'high';
  private frameNo = 0;
  private readonly dyn = new AdaptiveScale();
  private dynOn = true;
  drawViewmodel = true;

  constructor(readonly canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.92;
    this.renderer.shadowMap.enabled = true;
    // Od three r18x PCFShadowMap jest już miękki; dawny PCFSoftShadowMap usunięto z biblioteki.
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;
    this.renderer.autoClear = false;

    this.scene.fog = new Fog(HORIZON, 45, 330);
    const sky = createSky();
    this.scene.add(sky);

    this.sun = new DirectionalLight(0xffebc8, 3.5);
    this.sun.position.copy(SUN_DIR).multiplyScalar(90);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = -58;
    sc.right = 58;
    sc.top = 56;
    sc.bottom = -56;
    sc.near = 20;
    sc.far = 170;
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.035;
    this.scene.add(this.sun, this.sun.target);
    this.scene.add(new HemisphereLight(0xc4dcff, 0xcfae7c, 1.25));

    for (let i = 0; i < 3; i++) {
      const l = new PointLight(0xffb050, 0, 9, 1.8);
      this.flashes.push(l);
      this.scene.add(l);
    }

    // Odbicia dla metalu: niebo przefiltrowane PMREM.
    const pm = new PMREMGenerator(this.renderer);
    const envScene = new Scene();
    envScene.add(createSky());
    const env = pm.fromScene(envScene, 0.04).texture;
    this.scene.environment = env;
    this.scene.environmentIntensity = 0.28;
    this.vmScene.environment = env;
    this.vmScene.environmentIntensity = 0.55;
    pm.dispose();

    this.vmScene.add(this.vmSun, this.vmSun.target, this.vmHemi, this.vmLamp, this.vmFlash);
    this.vmLamp.position.set(0.1, 0.5, -0.4);
    this.vmFlash.position.set(0.12, -0.05, -0.9);

    this.setQuality('high');
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  setQuality(q: Quality): void {
    this.quality = q;
    const p = PRESETS[q];
    this.dyn.reset();
    this.renderer.setPixelRatio(this.pixelRatio());
    this.sun.shadow.radius = p.radius;
    if (this.sun.shadow.mapSize.x !== p.shadow) {
      this.sun.shadow.mapSize.set(p.shadow, p.shadow);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.resize();
  }
  private pixelRatio(): number {
    return Math.min(window.devicePixelRatio || 1, 2) * PRESETS[this.quality].pixel * this.dyn.scale;
  }

  /** Obniża rozdzielczość, gdy klatki trwają za długo, i ostrożnie ją przywraca. */
  get resolutionScale(): number {
    return this.dyn.scale;
  }

  set dynamicResolution(on: boolean) {
    if (on === this.dynOn) return;
    this.dynOn = on;
    this.dyn.reset();
    this.renderer.setPixelRatio(this.pixelRatio());
  }

  adapt(dt: number): void {
    if (this.dynOn && this.dyn.update(dt)) this.renderer.setPixelRatio(this.pixelRatio());
  }

  getQuality(): Quality {
    return this.quality;
  }

  resize(): void {
    const w = window.innerWidth || 1280;
    const h = window.innerHeight || 720;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.vmCamera.aspect = w / h;
    this.vmCamera.updateProjectionMatrix();
  }

  /** Pionowy FOV z poziomego podanego dla 4:3 (konwencja CS). */
  setFov(horizontal43: number): void {
    const v = 2 * Math.atan(Math.tan((horizontal43 * Math.PI) / 360) * 0.75);
    const deg = (v * 180) / Math.PI;
    if (Math.abs(this.camera.fov - deg) > 0.01) {
      this.camera.fov = deg;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Dopasowuje oświetlenie broni w rękach do miejsca, w którym stoi gracz. */
  lightViewmodel(volume: LightVolume, inSun: number): void {
    const p = this.camera.position;
    const s = volume.sample(p.x, p.z);
    this.vmSun.intensity += (3.1 * inSun - this.vmSun.intensity) * 0.15;
    this.vmHemi.intensity += (0.35 + 1.25 * s.sky - this.vmHemi.intensity) * 0.15;
    this.vmLamp.intensity += (s.lamp * 1.6 - this.vmLamp.intensity) * 0.15;
    // Słońce w układzie kamery, żeby odbłysk na broni zmieniał się przy obrocie.
    this.vmSun.position.copy(SUN_DIR).applyQuaternion(this.camera.quaternion.clone().invert()).multiplyScalar(5);
  }

  flash(pos: Vector3, intensity: number, distance: number, color = 0xffb050): void {
    const l = this.flashes[this.flashI];
    this.flashI = (this.flashI + 1) % this.flashes.length;
    l.position.copy(pos);
    l.intensity = intensity;
    l.distance = distance;
    l.color.setHex(color);
  }

  update(dt: number): void {
    for (const l of this.flashes) l.intensity = l.intensity < 0.05 ? 0 : l.intensity * Math.exp(-dt * 26);
    this.vmFlash.intensity *= Math.exp(-dt * 32);
  }

  render(): void {
    const r = this.renderer;
    r.shadowMap.needsUpdate = this.frameNo++ % PRESETS[this.quality].every === 0;
    r.clear();
    r.render(this.scene, this.camera);
    if (this.drawViewmodel) {
      r.clearDepth();
      r.render(this.vmScene, this.vmCamera);
    }
  }
}

function createSky(): Mesh {
  const mat = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uSun: { value: SUN_DIR },
      uHorizon: { value: new Color(HORIZON) },
      uZenith: { value: new Color(0x3f7fc4) },
      uMid: { value: new Color(0x9cc3e2) },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0);
        gl_Position = p.xyww;
      }`,
    fragmentShader: `
      varying vec3 vDir;
      uniform vec3 uSun, uHorizon, uZenith, uMid;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
      }
      float fbm(vec2 p) {
        float v = 0.0, a = 0.5;
        for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.1 + 3.7; a *= 0.5; }
        return v;
      }
      void main() {
        vec3 d = normalize(vDir);
        float h = max(d.y, 0.0);
        vec3 c = mix(uHorizon, uMid, smoothstep(0.0, 0.22, h));
        c = mix(c, uZenith, smoothstep(0.15, 0.85, h));
        vec2 uv = d.xz / (d.y + 0.18) * 1.5;
        float cl = smoothstep(0.52, 0.86, fbm(uv + vec2(4.0, 1.0)) + 0.12 * fbm(uv * 4.0)) * smoothstep(0.04, 0.3, h);
        c = mix(c, vec3(1.0, 0.97, 0.92), cl * 0.75);
        float s = max(dot(d, uSun), 0.0);
        c += vec3(1.0, 0.82, 0.55) * (pow(s, 12.0) * 0.16 + pow(s, 180.0) * 0.5);
        c += vec3(1.0, 0.95, 0.85) * smoothstep(0.9993, 0.9997, s) * 12.0;
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const m = new Mesh(new SphereGeometry(300, 32, 20), mat);
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}
