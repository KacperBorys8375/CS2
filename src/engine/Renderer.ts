/** Renderer: świat i viewmodel w buforze HDR, cień budynków liczony raz, cienie postaci w osobnej małej mapie, jakość i skala. */
import {
  DepthTexture, DirectionalLight, DoubleSide, HemisphereLight, InstancedBufferGeometry, InstancedMesh, LessEqualCompare, LinearFilter, Matrix4, Mesh, Object3D,
  OrthographicCamera, PCFShadowMap, PMREMGenerator, PerspectiveCamera, PointLight, Scene, UnsignedIntType, Vector3, WebGLRenderTarget, WebGLRenderer, type BufferGeometry,
} from 'three';
import type { LightVolume } from '../map/LightVolume';
import { FLASHES, createWorldUniforms } from '../map/WorldMaterial';
import { AdaptiveScale } from './AdaptiveScale';
import { Ambience } from './Ambience';
import { EXPOSURE, SUN_COLOR, SUN_DIR, createFog, createSky, installToneMapping } from './Atmosphere';
import { DepthOnly } from './DepthOnly';
import { FrameQueue } from './FrameQueue';
import { PostFx } from './PostFx';
import { ViewmodelAo } from './ViewmodelAo';
import { contact } from '../weapons/models/Materials';

export { SUN_DIR } from './Atmosphere';
export type Quality = 'low' | 'medium' | 'high';

interface Preset {
  pixel: number;
  /** Mapa cienia budynków (liczona raz) i postaci (co klatkę). */
  sun: number;
  dyn: number;
  samples: number;
  bloom: boolean;
  /** Okluzja styku dłoni z bronią. */
  contact: boolean;
  /** Bok tekstur materiałów, anizotropia i bogactwo materiału mapy (patrz `useSurfaces`). */
  detail: number;
  aniso: number;
  tier: number;
}
export const PRESETS: Record<Quality, Preset> = {
  low: { pixel: 0.8, sun: 2048, dyn: 768, samples: 2, bloom: false, contact: false, detail: 512, aniso: 2, tier: 0 },
  medium: { pixel: 1, sun: 4096, dyn: 1024, samples: 4, bloom: true, contact: true, detail: 1024, aniso: 4, tier: 1 },
  high: { pixel: 1, sun: 4096, dyn: 2048, samples: 4, bloom: true, contact: true, detail: 1024, aniso: 8, tier: 2 },
};

/** Scena rysowana zamiast świata, np. podgląd w ekwipunku. */
export interface Stage {
  render(r: WebGLRenderer, target: WebGLRenderTarget): void;
}

/** Coś rysowane tuż przed graczem zamiast broni w rękach, na tle świata: postać obok sklepu. */
export interface Front {
  draw(r: WebGLRenderer, scene: Scene): void;
}

/** Warstwa obiektów, które widzi tylko kamera `Front`. */
export const FRONT_LAYER = 2;
/** Warstwa obiektów rzucających ruchome cienie. */
export const CASTER_LAYER = 1;
const DYN_HALF = 34;

export class GameRenderer {
  readonly renderer: WebGLRenderer;
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(74, 1, 0.05, 420);
  readonly vmScene = new Scene();
  readonly vmCamera = new PerspectiveCamera(50, 1, 0.01, 10);
  /** Pula świateł błysków — stała liczba, więc shadery nigdy się nie przekompilowują w trakcie gry. */
  readonly flashes: PointLight[] = [];
  /** Wspólne światło materiałów mapy. */
  readonly world = createWorldUniforms();
  private readonly ambience = new Ambience(this.scene, this.world);
  /** Ekspozycja oka: rośnie w ciemnych wnętrzach, maleje na słońcu. */
  private eye = 1;
  private readonly eyeAt = new Vector3();
  private readonly post: PostFx;
  private readonly ao = new ViewmodelAo();
  readonly queue: FrameQueue;
  private readonly sun: DirectionalLight;
  private readonly vmSun = new DirectionalLight(SUN_COLOR, 1);
  private readonly vmHemi = new HemisphereLight(0xb9d2ff, 0xcaa877, 1.4);
  private readonly vmLamp = new PointLight(0xffb868, 0, 4);
  readonly vmFlash = new PointLight(0xffc060, 0, 3);
  private flashI = 0;
  private quality: Quality = 'high';
  private readonly dyn = new AdaptiveScale();
  private dynOn = true;
  private shrink = 1;
  private readonly dynCam = new OrthographicCamera(-DYN_HALF, DYN_HALF, DYN_HALF, -DYN_HALF, 1, 130);
  private dynMap!: WebGLRenderTarget;
  private readonly caster = new DepthOnly(DoubleSide);
  private time = 0;
  drawViewmodel = true;
  stage: Stage | null = null;
  /** Ukrywa kawałki mapy niewidoczne z podanego punktu; `null` pokazuje całą. */
  cull: ((eye: Vector3 | null) => void) | null = null;
  private warming = false;
  front: Front | null = null;

  constructor(readonly canvas: HTMLCanvasElement) {
    // Wygładzanie i głębia są w buforze HDR, więc samo płótno ich nie potrzebuje.
    this.renderer = new WebGLRenderer({ canvas, antialias: false, depth: false, stencil: false, alpha: false, powerPreference: 'high-performance' });
    const r = this.renderer;
    this.queue = new FrameQueue(r.getContext() as WebGL2RenderingContext);
    installToneMapping(r);
    r.shadowMap.enabled = true;
    // Od three r18x PCFShadowMap jest już miękki; dawny PCFSoftShadowMap usunięto z biblioteki.
    r.shadowMap.type = PCFShadowMap;
    r.shadowMap.autoUpdate = false;
    r.autoClear = false;
    r.info.autoReset = false;
    this.post = new PostFx(r);

    this.scene.fog = createFog();
    const sky = createSky(r, 1024);
    this.scene.add(sky.mesh);
    this.world.uSky.value = sky.cube;

    this.sun = new DirectionalLight(SUN_COLOR, 1);
    this.sun.position.copy(SUN_DIR).multiplyScalar(90);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = -58;
    sc.right = 58;
    sc.top = 56;
    sc.bottom = -56;
    sc.near = 20;
    sc.far = 170;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 1.4;
    const hemi = new HemisphereLight(0xb9d2ff, 0xd2ac78, 1.5);
    this.scene.add(this.sun, this.sun.target, hemi);

    for (let i = 0; i < FLASHES; i++) {
      const l = new PointLight(0xffb050, 0, 9, 1.8);
      this.flashes.push(l);
      this.scene.add(l);
    }

    // Światła muszą być widoczne także dla kamery cieni: zmiana ich liczby między przebiegami przestawia wszystkie materiały.
    for (const l of [this.sun, hemi, ...this.flashes]) {
      l.layers.enable(CASTER_LAYER);
      l.layers.enable(FRONT_LAYER);
    }

    // Odbicia dla metalu: niebo przefiltrowane PMREM.
    const pm = new PMREMGenerator(r);
    const env = pm.fromCubemap(sky.cube).texture;
    this.scene.environment = env;
    this.scene.environmentIntensity = 0.3;
    this.vmScene.environment = env;
    this.vmScene.environmentIntensity = 0.55;
    pm.dispose();

    this.vmScene.add(this.vmSun, this.vmSun.target, this.vmHemi, this.vmLamp, this.vmFlash);
    for (const l of [this.vmSun, this.vmHemi, this.vmLamp, this.vmFlash]) l.layers.enable(CASTER_LAYER);
    // Broń i ręce rzucają cień na siebie nawzajem.
    this.vmSun.castShadow = true;
    this.vmSun.target.position.set(0.05, -0.12, -0.5);
    const vs = this.vmSun.shadow;
    vs.mapSize.set(1024, 1024);
    vs.bias = -0.0005;
    vs.normalBias = 0.0012;
    vs.camera.left = vs.camera.bottom = -0.55;
    vs.camera.right = vs.camera.top = 0.55;
    vs.camera.near = 3;
    vs.camera.far = 7;
    this.vmLamp.position.set(0.1, 0.5, -0.4);
    this.scene.matrixWorldAutoUpdate = false;

    this.setQuality('high');
    window.addEventListener('resize', () => this.resize());
  }

  setQuality(q: Quality): void {
    this.quality = q;
    const p = PRESETS[q];
    this.ambience.setQuality(q);
    this.dyn.reset();
    this.post.configure(p.samples, p.bloom);
    if (this.sun.shadow.mapSize.x !== p.sun) {
      this.sun.shadow.mapSize.set(p.sun, p.sun);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
      if (this.world.uSunMap.value) this.bakeSun();
    }
    if (this.dynMap?.width !== p.dyn) {
      this.dynMap?.depthTexture?.dispose();
      this.dynMap?.dispose();
      const d = new DepthTexture(p.dyn, p.dyn, UnsignedIntType);
      d.compareFunction = LessEqualCompare;
      d.minFilter = d.magFilter = LinearFilter;
      this.dynMap = new WebGLRenderTarget(p.dyn, p.dyn, { depthTexture: d, generateMipmaps: false });
      this.world.uDynMap.value = d;
    }
    this.resize();
  }

  /** Cień budynków: jeden raz po zbudowaniu mapy i po zmianie jakości. Wszystko poza mapą na ten moment znika. */
  bakeSun(): void {
    const r = this.renderer;
    this.world.uSunMap.value = null;
    this.cull?.(null);
    const hidden: Object3D[] = [];
    for (const o of this.scene.children)
      if (o.visible && !o.userData.world && !(o as DirectionalLight).isLight) {
        o.visible = false;
        hidden.push(o);
      }
    const tiny = new WebGLRenderTarget(1, 1);
    this.scene.updateMatrixWorld();
    r.shadowMap.needsUpdate = true;
    r.setRenderTarget(tiny);
    r.render(this.scene, this.camera);
    r.setRenderTarget(null);
    tiny.dispose();
    for (const o of hidden) o.visible = true;
    this.world.uSunMap.value = this.sun.shadow.map!.depthTexture;
    this.world.uSunMat.value.copy(this.sun.shadow.matrix);
  }

  /** Obiekty z `castShadow` spoza mapy trafiają na warstwę ruchomych cieni, a części broni i dłonie na warstwę okluzji. */
  markCasters(): void {
    for (const root of [...this.scene.children, this.vmScene]) if (!root.userData.world) root.traverse((o) => o.castShadow && o.layers.enable(CASTER_LAYER));
  }

  get detail(): { size: number; aniso: number; tier: number } {
    const p = PRESETS[this.quality];
    return { size: p.detail, tier: p.tier, aniso: Math.min(p.aniso, this.renderer.capabilities.getMaxAnisotropy()) };
  }

  /** Obniża rozdzielczość, gdy klatki trwają za długo, i ostrożnie ją przywraca. */
  get resolutionScale(): number {
    return this.dyn.scale;
  }

  set refreshRate(hz: number) {
    this.dyn.setRefresh(hz);
  }

  set dynamicResolution(on: boolean) {
    if (on === this.dynOn) return;
    this.dynOn = on;
    this.dyn.reset();
    this.scaleBuffer();
  }

  /** Skalowanie wybrane w ustawieniach: rysujemy mniejszy obraz i powiększamy go z wyostrzeniem, jak FSR w CS2. */
  set upscale(k: number) {
    if (k === this.shrink) return;
    this.shrink = k;
    this.dyn.reset();
    this.scaleBuffer();
  }

  adapt(dt: number): void {
    if (this.dynOn && this.dyn.update(dt)) this.scaleBuffer();
  }

  getQuality(): Quality {
    return this.quality;
  }

  private scaleBuffer(): void {
    const k = PRESETS[this.quality].pixel * this.dyn.scale * this.shrink;
    this.post.setSize(this.canvas.width * k, this.canvas.height * k);
    this.post.finish(0.1 + 0.18 * (1 - k), k < 0.99);
  }

  resize(): void {
    const w = window.innerWidth || 1280;
    const h = window.innerHeight || 720;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.scaleBuffer();
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.vmCamera.aspect = w / h;
    this.vmCamera.updateProjectionMatrix();
  }

  /** Pionowy FOV z poziomego podanego dla 4:3 (konwencja CS). */
  setWeaponFov(deg: number): void {
    this.vmCamera.fov = deg;
    this.vmCamera.updateProjectionMatrix();
  }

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
    this.vmSun.intensity += (inSun - this.vmSun.intensity) * 0.15;
    this.vmHemi.intensity += (0.35 + 1.25 * s.sky - this.vmHemi.intensity) * 0.15;
    // Pod dachem metal nie ma czego odbijać: niebo widać tylko przez wyjścia.
    this.vmScene.environmentIntensity += (0.09 + 0.5 * s.sky - this.vmScene.environmentIntensity) * 0.15;
    this.vmLamp.intensity += (s.lamp * 1.6 - this.vmLamp.intensity) * 0.15;
    // Słońce w układzie kamery, żeby odbłysk na broni zmieniał się przy obrocie.
    q1.copy(this.camera.quaternion).invert();
    this.vmSun.position.copy(SUN_DIR).applyQuaternion(q1).multiplyScalar(5).add(this.vmSun.target.position);
    this.vmScene.environmentRotation.setFromQuaternion(q1);
  }

  /**
   * Oko przyzwyczaja się do jasności miejsca, na które patrzy: po wyjściu z tunelu obraz jest przez chwilę prześwietlony,
   * po wejściu do środka — ciemny. Jasność bierzemy z wypieczonej mapy światła, bez odczytu z karty.
   */
  adaptEyes(volume: LightVolume, dt: number): void {
    const p = this.camera.position;
    v2.set(0, 0, -1).applyQuaternion(this.camera.quaternion).setY(0).normalize();
    let sky = 0, lamp = 0;
    for (const [d, w] of EYE_STEPS) {
      const s = volume.sample(p.x + v2.x * d, p.z + v2.z * d);
      sky += s.sky * w;
      lamp += s.lamp * w;
    }
    const want = 1.3 - 0.33 * Math.min(1, sky * 1.15 + lamp * 0.25);
    // Cięcie kamery albo odrodzenie: bez oślepiania.
    if (this.eyeAt.distanceToSquared(p) > 9) this.eye = want;
    else this.eye += (want - this.eye) * (1 - Math.exp(-dt * (want < this.eye ? 1.9 : 0.9)));
    this.eyeAt.copy(p);
  }

  flash(pos: Vector3, intensity: number, distance: number, color = 0xffb050): void {
    const l = this.flashes[this.flashI];
    this.flashI = (this.flashI + 1) % this.flashes.length;
    l.position.copy(pos);
    l.intensity = intensity;
    l.distance = distance;
    l.color.setHex(color);
  }

  /** Błysk wylotowy w widoku broni. Światło stoi trochę bliżej gracza i wyżej niż sam płomień, bo inaczej oświetlałoby tylko niewidoczne ścianki. */
  flashViewmodel(muzzle: Vector3, intensity: number, color: number): void {
    const l = this.vmFlash;
    l.position.copy(muzzle).multiplyScalar(0.82);
    l.position.y += 0.085;
    l.position.x -= 0.03;
    l.intensity = intensity;
    l.color.setHex(color);
  }

  update(dt: number): void {
    this.time += dt;
    this.world.uTime.value = this.time;
    for (const l of this.flashes) l.intensity = l.intensity < 0.05 ? 0 : l.intensity * Math.exp(-dt * 26);
    this.vmFlash.intensity *= Math.exp(-dt * 32);
  }

  /** Cienie postaci: mała mapa jadąca za kamerą, przyciągana do siatki tekseli, żeby brzegi nie drżały. */
  private dynamicShadows(): void {
    const { dynCam: c, renderer: r } = this;
    const step = (DYN_HALF * 2) / this.dynMap.width;
    c.position.copy(SUN_DIR);
    c.lookAt(ZERO);
    v1.copy(this.camera.position);
    // Środek przesunięty w kierunku patrzenia: za plecami cienie są niepotrzebne.
    v2.set(0, 0, -1).applyQuaternion(this.camera.quaternion).setY(0).normalize();
    v1.addScaledVector(v2, DYN_HALF * 0.62).setY(0);
    v1.applyQuaternion(q1.copy(c.quaternion).invert());
    v1.set(Math.round(v1.x / step) * step, Math.round(v1.y / step) * step, v1.z).applyQuaternion(c.quaternion);
    c.position.copy(v1).addScaledVector(SUN_DIR, 70);
    c.updateMatrixWorld();
    this.world.uDynMat.value.copy(BIAS).multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);
    c.layers.set(CASTER_LAYER);
    r.setRenderTarget(this.dynMap);
    r.clearDepth();
    this.caster.render(r, this.scene, c);
  }

  /**
   * Przygotowuje wszystkie shadery podczas wczytywania, także obiektów jeszcze niewidocznych. Bufor obrazu musi być ustawiony:
   * bez niego three tworzy wersje programów dla płótna, a te właściwe kompilowały się w grze (pierwszy strzał i pierwsze AWP przycinały o ok. 150 ms).
   */
  async warmUp(): Promise<void> {
    const r = this.renderer;
    const { target } = this.post;
    r.setRenderTarget(target);
    const ready = [r.compileAsync(this.scene, this.camera), r.compileAsync(this.vmScene, this.vmCamera)];
    r.setRenderTarget(null);
    await Promise.all(ready);
    // Sterownik kończy pracę dopiero przy pierwszym rysowaniu, więc jedna klatka naprawdę rysuje wszystko:
    // także obiekty ukryte, poza kadrem i pule z zerem instancji (łuski, dziury po kulach, iskry).
    this.cull?.(null);
    const undo: (() => void)[] = [];
    // W menu broni nie widać, ale jej cień też ma własne shadery.
    const { drawViewmodel } = this;
    this.drawViewmodel = true;
    undo.push(() => (this.drawViewmodel = drawViewmodel));
    for (const root of [this.scene, this.vmScene]) root.traverse((o) => {
      const { visible, frustumCulled } = o;
      undo.push(() => {
        o.visible = visible;
        o.frustumCulled = frustumCulled;
      });
      o.visible = true;
      o.frustumCulled = false;
      if (o instanceof InstancedMesh && o.count === 0) {
        o.count = 1;
        undo.push(() => (o.count = 0));
      }
      const g = o instanceof Mesh ? (o.geometry as BufferGeometry) : null;
      if (g instanceof InstancedBufferGeometry && g.instanceCount === 0) {
        g.instanceCount = 1;
        undo.push(() => (g.instanceCount = 0));
      }
    });
    this.warming = true;
    this.render();
    this.warming = false;
    // Przy niskiej jakości okluzji nie widać, ale jej shadery mają czekać gotowe na zmianę ustawień.
    if (!PRESETS[this.quality].contact) this.occlude();
    for (const f of undo) f();
  }

  private occlude(): void {
    const { width, height } = this.post.target;
    this.ao.render(this.renderer, this.vmScene, this.vmCamera, CASTER_LAYER, width, height);
  }

  render(): void {
    const r = this.renderer;
    r.info.reset();
    if (this.stage) {
      contact.use(null);
      this.stage.render(r, this.post.target);
      this.post.present(this.time, EXPOSURE);
      return;
    }
    this.cull?.(this.warming ? null : this.camera.position);
    this.scene.updateMatrixWorld();
    const w = this.world;
    let n = 0;
    for (const l of this.flashes) {
      if (l.intensity <= 0) continue;
      w.uFlash.value[n].set(l.position.x, l.position.y, l.position.z, l.distance || 30);
      w.uFlashCol.value[n].set(l.color.r, l.color.g, l.color.b).multiplyScalar(l.intensity);
      n++;
    }
    w.uFlashN.value = n;
    this.dynamicShadows();
    const { front } = this;
    const hands = this.drawViewmodel && !front;
    if (hands && PRESETS[this.quality].contact) this.occlude();
    else contact.use(null);
    r.setRenderTarget(this.post.target);
    r.clear();
    const { target } = this.post;
    const { samples } = target;
    // three scala próbki MSAA po każdym `render()`, a tu liczy się dopiero gotowy obraz.
    if (hands || front) target.samples = 0;
    if (hands) {
      // Bryły broni i rąk z głębią „tuż przed okiem”: karta nie cieniuje świata, który i tak zasłonią.
      const gl = r.getContext();
      gl.depthRange(0, 0);
      this.ao.solids(r, this.vmScene, this.vmCamera, CASTER_LAYER);
      gl.depthRange(0, 1);
    }
    r.render(this.scene, this.camera);
    target.samples = samples;
    if (front) {
      r.clearDepth();
      front.draw(r, this.scene);
    } else if (hands) {
      r.clearDepth();
      r.shadowMap.needsUpdate = true;
      r.render(this.vmScene, this.vmCamera);
    }
    this.post.present(this.time, EXPOSURE * this.eye);
  }
}

/** Punkty przed graczem, z których oko zbiera światło: odległość i waga. */
const EYE_STEPS = [[0, 0.3], [3, 0.35], [7, 0.35]] as const;
const ZERO = new Vector3();
const v1 = new Vector3();
const v2 = new Vector3();
const q1 = new Object3D().quaternion;
const BIAS = new Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
