/**
 * Studio ekwipunku: duży obracany podgląd broni, noża albo rękawic oraz miniatury malowań.
 * Podgląd rysuje się w głównym buforze zamiast świata, więc otwarte menu kosztuje mniej niż mecz w tle, a po zamknięciu nie zostaje nic.
 */
import {
  Box3, Color, DirectionalLight, Group, HemisphereLight, Mesh, PerspectiveCamera, PlaneGeometry, PointLight, SRGBColorSpace, Scene, ShaderMaterial, Vector2, Vector3, WebGLRenderTarget,
  type Object3D, type WebGLRenderer,
} from 'three';
import type { Team } from '../map/MapData';
import type { CrateKind } from '../state/Crates';
import { hasCounter, isKnifeModel, type ModelId } from '../weapons/Skins';
import { isGun } from '../weapons/WeaponDefs';
import { createWeaponModel, type WeaponModel } from '../weapons/WeaponModels';
import { Counter } from '../weapons/models/Counter';
import { Crate } from '../weapons/models/Crate';
import { HandRig, OPEN, RELAXED, clonePose, mixPose, useGloves } from '../weapons/models/Hands';
import { gunPaint } from '../weapons/models/Materials';
import { paintLayer, paints, type Extent } from '../weapons/models/Paints';
import type { GameRenderer, Stage } from './Renderer';

/** Co stoi na podeście; `kills` to liczba na liczniku, jeśli broń go ma. */
export type Exhibit = { model: ModelId; skin: number; tune?: number; kills?: number } | { gloves: number; team: Team } | { crate: CrateKind; open: boolean };

interface Prop {
  group: Group;
  model: WeaponModel;
  size: Vector3;
  extent: Extent;
  /** Obrót w kadrze: nóż leży ukośnie, żeby wypełnić miniaturę. */
  roll: number;
}

const PHOTO_W = 272;
const PHOTO_H = 156;
/** Ile miniatur może naraz czekać na kartę. Bez tego cała siatka trafiała do kolejki w kilka klatek i obraz stawał na pół sekundy. */
const PHOTOS = 2;
const TAN = Math.tan((11 * Math.PI) / 180);

export class Studio implements Stage {
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(22, 1, 0.02, 40);
  private readonly stand = new Group();
  // Ten sam zestaw świateł i te same odbicia nieba co przy broni w rękach: dzięki temu shadery są wspólne z grą i nic się nie kompiluje.
  private readonly key = new DirectionalLight(0xfff3e2, 2.6);
  private readonly rims = [new PointLight(0x9cc4ff, 1), new PointLight(0xffc48a, 1)];
  private readonly back: ShaderMaterial;
  private readonly props = new Map<ModelId, Prop>();
  private readonly counter = new Counter();
  private readonly crates: Partial<Record<CrateKind, Crate>> = {};
  /** Uchylenie wieka 0..1 i jego prędkość. */
  private lid = 0;
  private lidV = 0;
  private hands: { group: Group; rigs: HandRig[] } | null = null;
  private shot: WebGLRenderTarget | null = null;
  private session = 0;
  /** Wolne bufory odczytu; ich liczba ogranicza, ile zdjęć naraz czeka na kartę. Nowe przy każdym zdjęciu budziły odśmiecanie pamięci. */
  private readonly free = Array.from({ length: PHOTOS }, () => new Uint8Array(PHOTO_W * PHOTO_H * 4));
  private image: ImageData | null = null;
  private compiled = false;
  private current: Exhibit | null = null;
  private readonly queue: { what: Exhibit; color: string; canvas: HTMLCanvasElement }[] = [];
  private yaw = 0;
  private pitch = 0;
  private readonly spin = new Vector2();
  private zoom = 1;
  private zoomTo = 1;
  private touched = false;
  private shown = 0;
  private last = 0;
  private readonly tint = new Color();
  private readonly tintTo = new Color();
  /** Prostokąt podglądu na ekranie: środek i rozmiar w ułamkach okna. */
  readonly rect = { x: 0.5, y: 0.5, w: 0.5, h: 0.7 };

  constructor(private readonly gr: GameRenderer) {
    this.back = new ShaderMaterial({
      depthTest: false, depthWrite: false, toneMapped: false,
      uniforms: { uTint: { value: new Color() }, uAt: { value: new Vector2(0.5, 0.5) }, uAspect: { value: 1 } },
      vertexShader: 'varying vec2 vUv;\nvoid main() { vUv = uv; gl_Position = vec4(position.xy, 0.999, 1.0); }',
      fragmentShader: /* glsl */ `
        varying vec2 vUv; uniform vec3 uTint; uniform vec2 uAt; uniform float uAspect;
        void main() {
          vec2 q = (vUv - uAt) * vec2(uAspect, 1.0);
          float glow = exp(-dot(q, q) * 3.2), low = smoothstep(0.1, -0.5, q.y);
          vec3 c = mix(vec3(0.009, 0.011, 0.014), vec3(0.04, 0.046, 0.054) + uTint * 0.05, glow);
          gl_FragColor = vec4(c * (1.0 - low * 0.55), 1.0);
        }`,
    });
    const quad = new Mesh(new PlaneGeometry(2, 2), this.back);
    quad.frustumCulled = false;
    quad.renderOrder = -10;
    this.stand.rotation.order = 'XYZ';
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    this.scene.environment = gr.vmScene.environment;
    this.scene.environmentIntensity = 0.9;
    this.scene.add(quad, this.stand, this.key, this.key.target, new HemisphereLight(0xe8eeff, 0x6a5f54, 0.95), ...this.rims);
  }

  // --- otwieranie i zamykanie -----------------------------------------------------

  /** Shader tła i pierwsze rzeczy na karcie powstają w tle; do tego czasu za panelami widać mecz z menu. */
  async open(): Promise<void> {
    const session = ++this.session;
    const r = this.gr.renderer;
    this.shot = new WebGLRenderTarget(PHOTO_W, PHOTO_H, { samples: 4, colorSpace: SRGBColorSpace });
    if (!this.compiled) {
      // Szkło, metal i dłonie naraz, żeby żaden shader nie powstawał przy kliknięciu.
      const awp = this.prop('awp');
      this.counter.mount('awp', awp.model, 0);
      const crate = this.crate('plain');
      crate.open(1);
      this.stand.add(awp.group, this.handProp().group, crate.group);
      const prev = r.getRenderTarget();
      r.setRenderTarget(this.shot);
      const done = r.compileAsync(this.scene, this.camera);
      r.setRenderTarget(prev);
      this.stand.clear();
      await done;
      this.compiled = true;
    }
    if (session !== this.session) return;
    this.last = performance.now();
    this.shown = 0;
    this.gr.stage = this;
  }

  close(): void {
    this.session++;
    if (this.gr.stage === this) this.gr.stage = null;
    this.queue.length = 0;
    this.stand.clear();
    this.current = null;
    this.shot?.dispose();
    this.shot = null;
    this.key.shadow.map?.dispose();
    this.key.shadow.map = null;
    for (const h of this.hands?.rigs ?? []) h.mesh.skeleton.dispose();
    this.hands = null;
    this.props.clear();
    paints.trim(4);
  }

  // --- podgląd --------------------------------------------------------------------

  /** `keep` zostawia ustawiony obrót, np. przy zmianie malowania tej samej broni. */
  show(what: Exhibit, color: string, keep: boolean): void {
    this.current = what;
    this.tintTo.set(color);
    if (keep) return;
    this.shown = this.lid = this.lidV = 0;
    this.reset();
  }
  /** Pokazuje lewy bok, czyli ten, który gracz widzi w grze i na którym siedzi licznik zabójstw. */
  showLeft(): void {
    this.reset();
    this.shown = 0;
    this.yaw = Math.PI - 0.42;
  }
  reset(): void {
    this.yaw = 0.42;
    // Skrzynię widać z góry, żeby po otwarciu było widać wnętrze.
    this.pitch = this.current && 'crate' in this.current ? 0.42 : 0.16;
    this.spin.set(0, 0);
    this.zoomTo = 1;
    this.touched = false;
  }
  /** Obrót o przesunięcie myszy w pikselach. */
  rotate(dx: number, dy: number): void {
    this.touched = true;
    this.spin.set(dx * 0.0075, dy * 0.0075);
    this.turn();
  }
  zoomBy(k: number): void {
    this.zoomTo = Math.min(3.2, Math.max(0.75, this.zoomTo * k));
  }
  private turn(): void {
    this.yaw += this.spin.x;
    this.pitch = Math.min(1.35, Math.max(-1.35, this.pitch + this.spin.y));
  }

  /** Zamawia miniaturę; pojawi się na płótnie po kilku klatkach. `now` = przed pozostałymi. */
  photo(what: Exhibit, color: string, canvas: HTMLCanvasElement, now = false): void {
    this.queue[now ? 'unshift' : 'push']({ what, color, canvas });
  }
  /** Rezygnuje z miniatury, która wyjechała z ekranu; bez argumentu czyści całą kolejkę. */
  skip(canvas?: HTMLCanvasElement): void {
    if (!canvas) this.queue.length = 0;
    const i = this.queue.findIndex((q) => q.canvas === canvas);
    if (i >= 0) this.queue.splice(i, 1);
  }

  // --- rekwizyty ------------------------------------------------------------------

  private crate(kind: CrateKind): Crate {
    let c = this.crates[kind];
    if (!c) {
      c = this.crates[kind] = new Crate(kind);
      this.shadows(c.group);
    }
    return c;
  }

  private prop(id: ModelId): Prop {
    let p = this.props.get(id);
    if (p) return p;
    const m = createWeaponModel(id);
    const gun = new Group();
    gun.add(m.body, m.slide, m.extra, m.glass);
    if (m.reload !== 'shell') gun.add(m.mag);
    // Lufa w prawo, prawy bok do widza.
    gun.rotation.y = -Math.PI / 2;
    const box = new Box3().setFromObject(gun, true);
    box.getCenter(gun.position).negate();
    p = { group: new Group(), model: m, size: box.getSize(new Vector3()), extent: m.extent, roll: isKnifeModel(id) ? 0.5 : 0 };
    p.group.add(gun);
    this.shadows(p.group);
    this.props.set(id, p);
    return p;
  }

  private handProp(): { group: Group; rigs: HandRig[] } {
    if (this.hands) return this.hands;
    const group = new Group();
    const pose = mixPose(OPEN, RELAXED, 0.35, clonePose(OPEN));
    const rigs = ([1, -1] as const).map((side) => {
      const h = new HandRig(side, 'CT');
      h.setPose(pose);
      // Palce w górę, grzbiet do widza, kciuki do środka.
      const g = new Group();
      h.group.rotation.x = Math.PI / 2;
      g.add(h.group);
      g.rotation.set(0, (-Math.PI / 2) * side, 0);
      g.position.set(side * 0.078, 0.012, 0);
      const tilt = new Group();
      tilt.add(g);
      tilt.rotation.z = -0.1 * side;
      group.add(tilt);
      return h;
    });
    this.shadows(group);
    return (this.hands = { group, rigs });
  }

  private shadows(o: Object3D): void {
    o.traverse((m) => {
      if (m instanceof Mesh) m.castShadow = m.receiveShadow = true;
    });
  }

  /** Stawia przedmiot na podeście i zwraca jego wymiary w kadrze. */
  private mount(e: Exhibit, small: boolean): Vector3 {
    this.stand.clear();
    if ('gloves' in e) {
      const { group, rigs } = this.handProp();
      for (const h of rigs) h.setTeam(e.team, e.gloves);
      useGloves(e.gloves, small);
      this.stand.add(group);
      return size.set(0.3, 0.25, 0.12);
    }
    if ('crate' in e) {
      const c = this.crate(e.crate);
      c.open(this.lid);
      this.stand.add(c.group);
      return size.set(0.46, 0.37, 0.2);
    }
    const p = this.prop(e.model);
    gunPaint.set(paintLayer(e.skin), p.extent, isKnifeModel(e.model), e.tune, small);
    this.stand.add(p.group);
    if (isGun(e.model) && hasCounter(e.tune ?? 0)) this.counter.mount(e.model, p.model, e.kills ?? 0);
    else this.counter.group.visible = false;
    p.group.rotation.z = p.roll;
    const c = Math.cos(p.roll), s = Math.sin(p.roll);
    return size.set(p.size.x * c + p.size.y * s, p.size.x * s + p.size.y * c, p.size.z);
  }

  /** Ustawia kamerę i światła tak, żeby przedmiot wypełnił podany ułamek kadru. */
  private frame(s: Vector3, aspect: number, w: number, h: number, zoom: number): void {
    const c = this.camera;
    c.aspect = aspect;
    c.position.set(0, 0, Math.max(s.x / (2 * TAN * aspect * w), s.y / (2 * TAN * h)) / zoom + s.z / 2);
    c.updateProjectionMatrix();
    const k = Math.max(s.x, s.y);
    this.key.position.set(-0.5, 1.5, 1.35).multiplyScalar(k * 1.4);
    const cam = this.key.shadow.camera;
    cam.left = cam.bottom = -k * 0.7;
    cam.right = cam.top = k * 0.7;
    cam.near = k;
    cam.far = k * 4.5;
    cam.updateProjectionMatrix();
    this.key.shadow.bias = -0.0008;
    this.key.shadow.normalBias = k * 0.002;
    this.rims[0].position.set(k * 0.9, k * 0.45, -k * 0.75);
    this.rims[1].position.set(-k * 0.95, k * 0.1, -k * 0.6);
    this.rims[0].intensity = 5 * k * k;
    this.rims[1].intensity = 3.4 * k * k;
    this.back.uniforms.uAspect.value = aspect;
  }

  // --- rysowanie ------------------------------------------------------------------

  render(r: WebGLRenderer, target: WebGLRenderTarget): void {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const u = this.back.uniforms;
    if (this.free.length && this.queue.length) this.takePhoto(r, this.queue.shift()!);
    r.setRenderTarget(target);
    r.clear();
    if (!this.current) return;

    // Po puszczeniu myszy przedmiot jeszcze chwilę się obraca, a nietknięty lekko się kołysze.
    this.spin.multiplyScalar(Math.exp(-dt * 5));
    if (this.touched) this.turn();
    this.shown += dt;
    const sway = this.touched ? 0 : Math.sin(this.shown * 0.55) * 0.3;
    const enter = Math.exp(-this.shown * 7);
    this.zoom += (this.zoomTo - this.zoom) * (1 - Math.exp(-dt * 12));
    this.stand.rotation.set(this.pitch, this.yaw + sway - enter * 0.7, 0);
    this.tint.lerp(this.tintTo, 1 - Math.exp(-dt * 8));

    // Wieko odskakuje jak na sprężynie i lekko odbija od ogranicznika.
    this.lidV += ((('crate' in this.current && this.current.open ? 1 : 0) - this.lid) * 160 - this.lidV * 17) * Math.min(dt, 0.02);
    this.lid += this.lidV * Math.min(dt, 0.02);

    const { x, y, w, h } = this.rect;
    const W = target.width, H = target.height;
    this.frame(this.mount(this.current, false), W / H, w * 0.98, h * 0.62, this.zoom * (1 - enter * 0.08));
    // Środek podglądu nie leży na środku okna, bo po bokach są panele.
    this.camera.setViewOffset(W, H, (0.5 - x) * W, (0.5 - y) * H, W, H);
    (u.uTint.value as Color).copy(this.tint);
    (u.uAt.value as Vector2).set(x, 1 - y);
    r.shadowMap.needsUpdate = true;
    r.render(this.scene, this.camera);
  }

  private takePhoto(r: WebGLRenderer, q: { what: Exhibit; color: string; canvas: HTMLCanvasElement }): void {
    const rt = this.shot!;
    this.camera.clearViewOffset();
    this.stand.rotation.set(0.1, 'gloves' in q.what ? 0 : 0.3, 0);
    this.frame(this.mount(q.what, true), PHOTO_W / PHOTO_H, 0.92, 0.86, 1);
    (this.back.uniforms.uTint.value as Color).set(q.color);
    (this.back.uniforms.uAt.value as Vector2).set(0.5, 0.5);
    r.setRenderTarget(rt);
    r.clear();
    r.shadowMap.needsUpdate = true;
    r.render(this.scene, this.camera);
    const px = this.free.pop()!;
    // Odczyt bez czekania na kartę: obraz trafia na płótno, gdy będzie gotowy.
    void r.readRenderTargetPixelsAsync(rt, 0, 0, PHOTO_W, PHOTO_H, px).then(() => {
      const img = (this.image ??= new ImageData(PHOTO_W, PHOTO_H));
      const row = PHOTO_W * 4;
      for (let y = 0; y < PHOTO_H; y++) img.data.set(px.subarray(y * row, (y + 1) * row), (PHOTO_H - 1 - y) * row);
      q.canvas.width = PHOTO_W;
      q.canvas.height = PHOTO_H;
      q.canvas.getContext('2d', { willReadFrequently: true })!.putImageData(img, 0, 0);
      q.canvas.classList.add('ready');
    }, () => {}).finally(() => this.free.push(px));
  }
}

const size = new Vector3();
