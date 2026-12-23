/** Spina symulację z obrazem, dźwiękiem, interfejsem i wejściem. Jedna pętla, stały krok fizyki, interpolacja obrazu. */
import { Matrix4, Quaternion, Vector3 } from 'three';
import { AudioEngine } from '../audio/AudioEngine';
import { LightVolume } from '../map/LightVolume';
import { MapBuilder } from '../map/MapBuilder';
import { buildMap, type MapDef, type Team } from '../map/MapData';
import { NavGrid } from '../map/NavGrid';
import { createTextures } from '../map/Textures';
import { SOLID_PLAYER, SOLID_SIGHT, createTrace } from '../physics/CollisionWorld';
import { activeGun, createCmd, type Combatant } from '../state/Combatant';
import { Match } from '../state/Match';
import { BuyMenu } from '../ui/BuyMenu';
import { el } from '../ui/dom';
import { Hud, type HudView } from '../ui/Hud';
import { EndScreen, Menu } from '../ui/Menu';
import { Scoreboard } from '../ui/Scoreboard';
import { SettingsStore } from '../ui/Settings';
import { createWeaponIcons } from '../ui/WeaponIcons';
import { Viewmodel } from '../weapons/Viewmodel';
import { GUNS, type Slot } from '../weapons/WeaponDefs';
import { currentInaccuracy } from '../weapons/WeaponSystem';
import { CharacterRenderer } from './CharacterRenderer';
import { Effects } from './Effects';
import { Input } from './Input';
import { SUN_DIR, GameRenderer } from './Renderer';
import { DEG, clamp, damp, lerp, smoothstep, wrapAngle } from './math';

export const TICK = 1 / 128;
const MAX_FRAME = 0.1;
/** Stopnie obrotu na jednostkę ruchu myszy przy czułości 1 — wartość z CS. */
const M_YAW = 0.022;
const PITCH_MAX = 89 * DEG;
/** Jaka część odrzutu porusza kamerą; reszta to różnica między celownikiem a torem kul. */
const VIEW_PUNCH = 0.5;
const DEATH_CAM = 2.6;

type State = 'menu' | 'playing' | 'paused' | 'ended';

/** Ujęcia kamery w menu: [skąd, dokąd, na co patrzy na początku, na co na końcu] we współrzędnych planu. */
const SHOTS: [number[], number[], number[], number[]][] = [
  [[49, 9, 90], [49, 6.5, 66], [49, 2, 55], [49, 1.5, 30]],
  [[90, 7.5, 58], [90, 6, 40], [84, 2, 30], [80, 3, 18]],
  [[72, 9, 28], [88, 8, 26], [79, 2, 16], [76, 2, 14]],
  [[8, 7, 32], [26, 6.5, 30], [16, 1, 18], [12, 1, 14]],
  [[56, 7, 7], [42, 6, 22], [46, 1, 22], [30, 1, 21]],
  [[63, 7.5, 27], [63, 6.5, 47], [66, 2, 40], [55, 1, 47]],
  [[20, 60, 100], [78, 56, 96], [48, 0, 50], [48, 0, 40]],
];
const SHOT_TIME = 9;

export class Game {
  readonly store = new SettingsStore();
  readonly gr: GameRenderer;
  readonly input: Input;
  map!: MapDef;
  match!: Match;
  state: State = 'menu';
  private nav!: NavGrid;
  private volume!: LightVolume;
  private chars!: CharacterRenderer;
  private fx!: Effects;
  private vm!: Viewmodel;
  private audio!: AudioEngine;
  private hud!: Hud;
  private buy!: BuyMenu;
  private board!: Scoreboard;
  private menu!: Menu;
  private end!: EndScreen;

  yaw = 0;
  pitch = 0;
  private acc = 0;
  private last = 0;
  private fps = 60;
  private target: Combatant | null = null;
  private mode: HudView['mode'] = 'play';
  private deathAt = -100;
  private killer: Combatant | null = null;
  private specYaw = 0;
  private specPitch = 0;
  private targetDiedAt = -1;
  private stepOff = 0;
  private readonly camPunch = { yaw: 0, pitch: 0 };
  private flinch = 0;
  private flinchDir = 1;
  private inSun = 1;
  private sunCheck = 0;
  private menuTime = 0;
  private readonly pools: { at: number; pos: Vector3 }[] = [];
  /** Tryb testowy bez przejmowania myszy (tylko `npm run dev`). */
  noLock = false;
  /** Wstrzymuje pętlę, żeby testy mogły liczyć klatki ręcznie. */
  hold = false;
  /** Średni i najdłuższy czas klatki CPU — do pomiarów. */
  readonly perf = { cpu: 0, sim: 0, worst: 0 };

  constructor(canvas: HTMLCanvasElement, private readonly ui: HTMLElement) {
    this.gr = new GameRenderer(canvas);
    this.input = new Input(canvas);
  }

  /** Buduje świat krok po kroku, oddając sterowanie przeglądarce między etapami. */
  async load(progress: (k: number, label: string) => void): Promise<void> {
    const step = async (k: number, label: string): Promise<void> => {
      progress(k, label);
      await new Promise((r) => setTimeout(r, 0));
    };
    await step(0.05, 'Mapa');
    this.map = buildMap();
    this.nav = new NavGrid(this.map);
    await step(0.12, 'Tekstury');
    const tex = createTextures(Math.min(8, this.gr.renderer.capabilities.getMaxAnisotropy()));
    await step(0.42, 'Światło');
    this.volume = new LightVolume(this.map);
    await step(0.52, 'Budynki');
    this.gr.scene.add(new MapBuilder(this.map, tex, this.volume).group);
    await step(0.6, 'Modele');
    this.chars = new CharacterRenderer(this.gr.scene, this.volume, this.map.collision);
    this.vm = new Viewmodel(this.gr.vmScene);
    this.vm.preload();
    this.fx = new Effects(this.gr, this.map, this.volume);
    const icons = createWeaponIcons(this.gr.renderer);
    this.audio = new AudioEngine(this.map.collision, this.volume);
    await step(0.68, 'Dźwięki');
    await this.audio.prepare((k) => progress(0.68 + k * 0.24, 'Dźwięki'));

    this.hud = new Hud(this.map, icons, () => this.store.data);
    this.buy = new BuyMenu(icons);
    this.board = new Scoreboard();
    this.end = new EndScreen();
    this.menu = new Menu(this.store, icons, {
      play: () => void this.play(),
      resume: () => void this.resume(),
      quit: () => this.toMenu(),
      click: () => {
        this.audio.unlock();
        this.audio.ui('ui_click', 0.7);
      },
      hover: () => this.audio.ui('ui_hover', 0.5),
    });
    this.ui.append(this.hud.root, this.board.root, this.buy.root, this.menu.root, this.end.root, this.buy.cursor);
    this.buy.onBuy = (ok) => this.audio.ui(ok ? 'buy' : 'ui_deny', 0.8);
    this.buy.onHover = () => this.audio.ui('ui_hover', 0.4);
    this.fx.onShellBounce = (p) => {
      if (p.distanceTo(this.gr.camera.position) < 7) this.audio.play('shell', { pos: p, gain: 0.35, ref: 1.6 });
    };

    this.input.onKey = (c) => this.onKey(c);
    this.input.onClick = (b) => this.onClick(b);
    this.input.onLockChange = (l) => {
      if (!l && this.state === 'playing') this.pause();
    };
    window.addEventListener('beforeunload', (e) => {
      if (this.state === 'playing' && !this.noLock) e.preventDefault();
    });
    this.store.onChange(() => this.applySettings());
    this.applySettings();

    await step(0.94, 'Shadery');
    this.toMenu();
    this.gr.drawViewmodel = true;
    this.frame(TICK);
    this.gr.renderer.compile(this.gr.vmScene, this.gr.vmCamera);
    await step(1, 'Gotowe');
  }

  run(): void {
    this.last = performance.now();
    const loop = (t: number): void => {
      requestAnimationFrame(loop);
      const dt = Math.min(MAX_FRAME, Math.max(0, (t - this.last) / 1000));
      this.last = t;
      if (dt <= 0 || this.hold) return;
      this.fps = lerp(this.fps, 1 / dt, 0.05);
      const s = performance.now();
      // Przed rysowaniem: zmiana rozmiaru bufora czyści obraz.
      if (this.state === 'playing') this.gr.adapt(dt);
      this.frame(dt);
      const ms = performance.now() - s;
      this.perf.cpu = lerp(this.perf.cpu, ms, 0.05);
      this.perf.worst = Math.max(this.perf.worst * 0.995, ms);

    };
    requestAnimationFrame(loop);
  }

  private applySettings(): void {
    const s = this.store.data;
    if (this.gr.getQuality() !== s.quality) this.gr.setQuality(s.quality);
    this.audio.setVolume(s.volume);
    this.gr.dynamicResolution = s.dynRes;
  }

  // --- przejścia między stanami ------------------------------------------------

  private newMatch(team: Team | null, background: boolean): void {
    if (this.match) this.match.dispose();
    this.audio.stopTimers();
    this.fx.clear();
    this.chars.reset();
    this.pools.length = 0;
    const s = this.store.data;
    this.match = new Match(this.map, this.nav, {
      playerTeam: team, playerName: s.name, difficulty: background ? 'hard' : s.difficulty, freezeTime: background ? 1 : 12,
    });
    this.acc = 0;
    this.stepOff = 0;
    this.killer = null;
    this.deathAt = -100;
    this.targetDiedAt = -1;
    this.target = this.match.human;
    this.mode = team ? 'play' : 'spectate';
    // Nasłuchy żyją tak długo jak szyna meczu — dispose() starego meczu usuwa je wszystkie.
    this.bind(this.match);
    this.hud.bind(this.match);
    this.audio.bind(this.match);
    this.match.start();
  }

  toMenu(): void {
    this.state = 'menu';
    this.input.active = false;
    this.input.unlock();
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    this.closeBuy();
    this.end.hide();
    this.board.update(null, false);
    this.audio.setWorldGain(0);
    this.newMatch(null, true);
    this.menu.showMain();
    this.menuTime = 0;
  }

  async play(): Promise<void> {
    const t = this.store.data.team;
    this.audio.unlock();
    this.end.hide();
    this.newMatch(t === 'spec' ? null : t, false);
    await this.enter();
  }

  async resume(): Promise<void> {
    if (this.state === 'paused') await this.enter();
  }

  /** Pełny ekran, przejęcie myszy i start sterowania. */
  private async enter(): Promise<void> {
    this.menu.setBusy(true);
    this.audio.unlock();
    if (!this.noLock) {
      this.state = 'paused';
      if (this.store.data.fullscreen && !document.fullscreenElement) {
        try {
          await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
          // W pełnym ekranie Chromium pozwala przechwycić Ctrl+W i inne skróty kolidujące z kucaniem.
          const kb = (navigator as { keyboard?: { lock?: (k: string[]) => Promise<void> } }).keyboard;
          await kb?.lock?.(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyR', 'KeyQ', 'KeyE', 'KeyF', 'KeyG', 'ControlLeft', 'Tab']);
        } catch {
          // Brak zgody na pełny ekran nie blokuje gry.
        }
      }
      if (!(await this.input.lock())) {
        this.menu.setBusy(false);
        this.menu.showPause();
        return;
      }
    }
    this.state = 'playing';
    this.input.reset();
    this.input.active = true;
    this.menu.hide();
    this.menu.setBusy(false);
    this.audio.setWorldGain(1);
    this.last = performance.now();
  }

  pause(): void {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.input.active = false;
    this.closeBuy();
    this.audio.setWorldGain(0);
    this.menu.showPause();
  }

  private finish(): void {
    this.state = 'ended';
    this.input.active = false;
    this.closeBuy();
    this.input.unlock();
    this.end.show(this.match, () => void this.play(), () => this.toMenu(), () => {
      this.audio.unlock();
      this.audio.ui('ui_click', 0.7);
    });
  }

  private closeBuy(): void {
    if (this.buy.open) this.buy.hide();
  }

  // --- wejście -------------------------------------------------------------------

  private onKey(code: string): void {
    const me = this.match.human;
    if (code === 'KeyB' && me) {
      if (this.buy.open) this.closeBuy();
      else if (this.match.canBuy(me)) this.buy.show(this.match, me);
      else {
        this.audio.ui('ui_deny', 0.6);
        this.hud.say('Sklep zamknięty', this.match.buyTimeLeft > 0 ? 'Wróć do strefy zakupów na spawnie' : 'Czas na zakupy minął', 1.6, '');
      }
      return;
    }
    if (this.buy.open && this.buy.key(code)) return;
    const slots: Record<string, Slot> = { Digit1: 'primary', Digit2: 'secondary', Digit3: 'knife', Digit4: 'nade', Digit5: 'c4' };
    if (slots[code]) this.input.select = slots[code];
    else if (code === 'Digit6') this.input.select = 'he';
    else if (code === 'Digit7') this.input.select = 'flash';
    else if (code === 'Digit8') this.input.select = 'smoke';
    else if (code === 'KeyQ') this.input.select = 'last';
    else if (code === 'KeyG') this.input.drop = true;
    else if (code === 'KeyF' && this.target) this.vm.inspect();
  }

  private onClick(button: number): void {
    if (this.buy.open) {
      if (button === 0) this.buy.click();
      return;
    }
    if (this.mode === 'spectate') this.cycleTarget(button === 2 ? -1 : 1);
    else if (this.mode === 'death' && this.match.now - this.deathAt > 0.6) this.deathAt = -100;
  }

  private watchable(): Combatant[] {
    const m = this.match;
    const list = m.human ? m.team(m.human.team) : m.combatants;
    return list.filter((c) => c.alive && c !== m.human);
  }

  private cycleTarget(dir: number): void {
    const list = this.watchable();
    if (!list.length) {
      this.target = null;
      return;
    }
    const i = this.target ? list.indexOf(this.target) : -1;
    this.setTarget(list[(i + dir + list.length * 2) % list.length]);
  }

  private setTarget(c: Combatant | null): void {
    this.target = c;
    this.targetDiedAt = -1;
    this.stepOff = 0;
    if (c) {
      this.specYaw = c.yaw;
      this.specPitch = c.pitch;
    }
  }

  // --- zdarzenia meczu -------------------------------------------------------------

  private bind(match: Match): void {
    const bus = match.bus;
    bus.on('roundStart', () => {
      this.fx.clear();
      this.chars.reset();
      this.pools.length = 0;
      this.killer = null;
      this.closeBuy();
      const h = match.human;
      if (h) {
        this.mode = 'play';
        this.setTarget(h);
        this.yaw = h.yaw;
        this.pitch = 0;
        match.humanCmd = createCmd();
        match.humanCmd.yaw = this.yaw;
      } else if (!this.target?.alive) this.cycleTarget(1);
    });
    bus.on('shot', (e) => {
      const def = GUNS[e.weapon];
      const own = this.firstPerson(e.who);
      const muzzle = own ? this.viewToWorld(this.vm.muzzle(new Vector3())) : this.chars.muzzle(e.who).clone();
      if (own && e.who.arms.zoom > 0) muzzle.copy(this.gr.camera.position).setY(this.gr.camera.position.y - 0.12);
      this.fx.shot(muzzle, e.to, own, def.silenced ?? false, def.kind === 'sniper');
      if (own && !def.silenced) this.gr.vmFlash.intensity = def.kind === 'sniper' ? 9 : 5;
      const right = new Vector3(Math.cos(e.who.yaw), 0, -Math.sin(e.who.yaw));
      if (def.kind !== 'sniper') {
        const at = own ? this.viewToWorld(this.vm.ejectPort(new Vector3())) : this.chars.eject(e.who).clone();
        if (at.distanceTo(this.gr.camera.position) < 22) this.fx.shell(at, right, e.who.body.vel, def.kind === 'rifle', own);
      }
    });
    bus.on('impact', (e) => this.fx.impact(e.pos, e.normal, e.mat, e.exit));
    bus.on('blood', (e) => this.fx.blood(match, e.pos, e.dir, e.head));
    bus.on('hurt', (e) => {
      this.chars.hurt(e.victim, match.now);
      if (this.firstPerson(e.victim)) {
        this.flinch = Math.min(1, this.flinch + 0.3 + e.damage / 80);
        this.flinchDir = Math.random() < 0.5 ? -1 : 1;
      }
    });
    bus.on('kill', (e) => {
      this.chars.onDeath(e.victim, e.dir);
      this.pools.push({ at: match.now + 0.75, pos: e.victim.body.pos.clone().add(new Vector3(e.dir.x, 0, e.dir.z).multiplyScalar(0.7)) });
      if (e.victim === match.human) {
        this.mode = 'death';
        this.deathAt = match.now;
        this.killer = e.attacker && e.attacker !== e.victim ? e.attacker : null;
        this.closeBuy();
      }
    });
    bus.on('explosion', (e) => this.fx.explosion(e.pos, e.big));
    bus.on('flashbang', (e) => this.fx.flashbang(e.pos));
    bus.on('smoke', (e) => this.fx.smokePop(e.pos));
    bus.on('land', (e) => this.firstPerson(e.who) && this.vm.land(e.speed));
    bus.on('jump', (e) => this.firstPerson(e.who) && this.vm.jump());
    bus.on('matchEnd', () => {
      // Koniec meczu zgłaszany jest w środku ticku; ekran pokazujemy po klatce.
      if (this.state === 'menu') window.setTimeout(() => this.state === 'menu' && this.newMatch(null, true), 0);
      else window.setTimeout(() => this.match === match && this.finish(), 900);
    });
  }

  private firstPerson(c: Combatant): boolean {
    return c === this.target && this.mode !== 'death' && this.state !== 'menu';
  }

  /** Punkt z układu viewmodelu (inny FOV) na odpowiadające mu miejsce w świecie. */
  private viewToWorld(p: Vector3): Vector3 {
    const k = Math.tan((this.gr.camera.fov * DEG) / 2) / Math.tan((this.gr.vmCamera.fov * DEG) / 2);
    p.x *= k;
    p.y *= k;
    return p.applyMatrix4(this.gr.camera.matrixWorld);
  }

  // --- klatka ------------------------------------------------------------------------

  private frame(dt: number): void {
    const m = this.match;
    const mouse = { x: this.input.dx, y: this.input.dy };
    this.input.dx = this.input.dy = 0;
    this.look(mouse);

    const running = this.state === 'playing' || this.state === 'menu' || this.state === 'ended';
    if (running) {
      const fast = this.state === 'playing' && this.mode === 'spectate' && this.input.keys.has('Space') ? 3 : 1;
      this.simulate(dt * fast);
    }
    const alpha = clamp(this.acc / TICK, 0, 1);

    this.updateMode();
    const simDt = running ? dt : 0;
    if (this.state === 'menu') this.menuCamera(dt);
    else this.playerCamera(alpha, dt, simDt);
    this.gr.camera.updateMatrixWorld(true);

    this.drawWorld(alpha, simDt);
    const now = m.now;
    for (let i = this.pools.length - 1; i >= 0; i--)
      if (now >= this.pools[i].at) {
        this.fx.death(m, this.pools[i].pos);
        this.pools.splice(i, 1);
      }

    const t = this.target;
    const fp = t !== null && t.alive && this.mode !== 'death' && this.state !== 'menu';
    this.gr.drawViewmodel = fp && t.arms.zoom === 0;
    if (fp) {
      this.vm.update(t, lerp(now - TICK, now, alpha), simDt, mouse, this.camPunch);
      this.sunCheck -= dt;
      if (this.sunCheck <= 0) {
        this.sunCheck = 0.12;
        const c = this.gr.camera.position;
        this.inSun = this.map.collision.clear(c, v1.copy(c).addScaledVector(SUN_DIR, 40), SOLID_SIGHT) ? 1 : 0;
      }
      this.gr.lightViewmodel(this.volume, this.inSun);
    }
    this.fx.update(simDt, m);
    this.gr.update(simDt);
    const cam = this.gr.camera;
    this.audio.setListener(cam.position, this.camYaw(), this.state === 'menu' || this.mode === 'death' ? null : t);
    this.updateUi(dt, fp);
    this.gr.render();
  }

  private camYaw(): number {
    const e = this.gr.camera.matrixWorld.elements;
    return Math.atan2(e[8], e[10]);
  }

  private look(mouse: { x: number; y: number }): void {
    if (this.state !== 'playing') return;
    if (this.buy.open) {
      this.buy.moveCursor(mouse.x, mouse.y);
      mouse.x = mouse.y = 0;
      return;
    }
    if (this.mode !== 'play' || !this.match.human?.alive) return;
    const s = this.store.data;
    // W lunecie czułość skaluje się z polem widzenia, żeby ruch na ekranie był stały.
    const zoom = this.match.human.arms.zoom;
    const g = activeGun(this.match.human);
    const level = zoom > 0 && g ? (GUNS[g.id].zoom?.levels[zoom - 1] ?? s.fov) : 0;
    const k = s.sensitivity * M_YAW * DEG * (level ? (level / s.fov) * s.zoomSensitivity : 1);
    this.yaw = wrapAngle(this.yaw - mouse.x * k);
    this.pitch = clamp(this.pitch - mouse.y * k, -PITCH_MAX, PITCH_MAX);
  }

  private simulate(dt: number): void {
    const m = this.match;
    const t0 = performance.now();
    this.acc += dt;
    let guard = 0;
    while (this.acc >= TICK) {
      this.acc -= TICK;
      const cmd = m.humanCmd;
      if (m.human && this.state === 'playing') {
        if (this.mode === 'play') this.input.fill(cmd, !this.buy.open);
        cmd.yaw = this.yaw;
        cmd.pitch = this.pitch;
      } else if (m.human) {
        cmd.forward = cmd.side = 0;
        cmd.attack = cmd.attack2 = cmd.jump = cmd.use = false;
      }
      m.tick(TICK);
      const c = this.target;
      if (c && c.body.onGround) {
        const dy = c.body.pos.y - c.prevPos.y;
        if (Math.abs(dy) > 0.05 && Math.abs(dy) < 0.6) this.stepOff += dy;
      }
      // Na wolnym komputerze lepiej zwolnić grę niż wpaść w spiralę nadrabiania.
      if (++guard >= 42) {
        this.acc = 0;
        break;
      }
    }
    this.perf.sim = lerp(this.perf.sim, performance.now() - t0, 0.05);
  }

  private updateMode(): void {
    const m = this.match;
    if (this.mode === 'death' && m.now - this.deathAt > DEATH_CAM) {
      this.mode = 'spectate';
      this.setTarget(null);
      this.cycleTarget(1);
    }
    if (this.mode === 'spectate' && this.state !== 'menu') {
      if (this.target && !this.target.alive) {
        if (this.targetDiedAt < 0) this.targetDiedAt = m.now;
        else if (m.now - this.targetDiedAt > 1.2) this.cycleTarget(1);
      } else if (!this.target && this.watchable().length) this.cycleTarget(1);
    }
  }

  private menuCamera(dt: number): void {
    this.menuTime += dt;
    const i = Math.floor(this.menuTime / SHOT_TIME) % SHOTS.length;
    const k = smoothstep(-0.25, 1.25, (this.menuTime % SHOT_TIME) / SHOT_TIME);
    const [a, b, la, lb] = SHOTS[i];
    const cam = this.gr.camera;
    this.gr.setFov(80);
    cam.position.set(lerp(a[0], b[0], k) - 48, lerp(a[1], b[1], k), lerp(a[2], b[2], k) - 48);
    v1.set(lerp(la[0], lb[0], k) - 48, lerp(la[1], lb[1], k), lerp(la[2], lb[2], k) - 48);
    cam.lookAt(v1);
  }

  private playerCamera(alpha: number, dt: number, simDt: number): void {
    const m = this.match;
    const cam = this.gr.camera;
    const s = this.store.data;
    const c = this.target;
    this.stepOff = damp(clamp(this.stepOff, -0.6, 0.6), 0, 13, simDt);
    this.flinch = Math.max(0, this.flinch - simDt * 4.5);

    if (this.mode === 'death' && m.human) {
      this.deathCamera(m.human, alpha, dt);
      return;
    }
    if (!c) {
      // Nikt z drużyny nie żyje: kamera krąży nad bombą.
      const b = m.bomb.pos;
      const a = m.now * 0.18;
      this.gr.setFov(s.fov);
      cam.position.set(b.x + Math.sin(a) * 4.5, b.y + 4.2, b.z + Math.cos(a) * 4.5);
      cam.lookAt(b.x, b.y + 0.5, b.z);
      return;
    }
    const own = c === m.human;
    if (own) {
      this.specYaw = this.yaw;
      this.specPitch = this.pitch;
    } else {
      this.specYaw += wrapAngle(c.yaw - this.specYaw) * (1 - Math.exp(-22 * dt));
      this.specPitch = damp(this.specPitch, c.pitch, 22, dt);
    }
    const p = c.arms.punch;
    this.camPunch.yaw = damp(this.camPunch.yaw, p.yaw * VIEW_PUNCH, 34, simDt);
    this.camPunch.pitch = damp(this.camPunch.pitch, p.pitch * VIEW_PUNCH, 34, simDt);
    const g = activeGun(c);
    const level = c.arms.zoom > 0 && g ? (GUNS[g.id].zoom?.levels[c.arms.zoom - 1] ?? s.fov) : s.fov;
    this.gr.setFov(level);
    const h = lerp(c.prevHeight, c.body.height, alpha);
    cam.position.lerpVectors(c.prevPos, c.body.pos, alpha);
    cam.position.y += h - 0.16 - this.stepOff;
    const sh = this.fx.shake;
    const zoomK = level / 90;
    const roll = this.flinch * this.flinch * 0.035 * this.flinchDir;
    cam.rotation.set(
      this.specPitch + this.camPunch.pitch * DEG + sh.x * zoomK + this.flinch * 0.01,
      this.specYaw - this.camPunch.yaw * DEG + sh.y * zoomK,
      roll + sh.z * 0.6,
      'YXZ',
    );
  }

  /** Po śmierci: odjazd znad ciała z widokiem na zabójcę. */
  private deathCamera(me: Combatant, alpha: number, dt: number): void {
    const cam = this.gr.camera;
    this.gr.setFov(this.store.data.fov);
    const k = smoothstep(0, 0.7, this.match.now - this.deathAt);
    const body = v1.copy(me.body.pos).setY(me.body.pos.y + 0.75);
    const look = this.killer
      ? v2.lerpVectors(this.killer.prevPos, this.killer.body.pos, alpha).setY(this.killer.body.pos.y + 1.4)
      : v2.set(body.x - Math.sin(this.yaw) * 4, body.y, body.z - Math.cos(this.yaw) * 4);
    const back = v3.copy(body).sub(look).setY(0);
    if (back.lengthSq() < 0.01) back.set(0, 0, 1);
    back.normalize();
    const want = v4.copy(body).addScaledVector(back, 2.1 * k).setY(body.y + 0.75 + 0.7 * k);
    this.map.collision.raycast(body, want, SOLID_PLAYER, trace);
    if (trace.fraction < 1) want.lerpVectors(body, want, Math.max(0, trace.fraction - 0.12));
    cam.position.lerp(want, 1 - Math.exp(-12 * dt));
    m4.lookAt(cam.position, look, UP);
    q1.setFromRotationMatrix(m4);
    cam.quaternion.slerp(q1, 1 - Math.exp(-7 * dt));
  }

  // --- rysowanie świata --------------------------------------------------------------

  private drawWorld(alpha: number, dt: number): void {
    const m = this.match;
    const ch = this.chars;
    ch.begin();
    const hide = this.state !== 'menu' && this.mode !== 'death' ? this.target : null;
    for (const c of m.combatants) {
      if (c === hide && c.alive) continue;
      v1.lerpVectors(c.prevPos, c.body.pos, alpha);
      ch.draw(c, v1, lerp(c.prevHeight, c.body.height, alpha), m.now, dt);
      // Znacznik nad kolegą z drużyny — łatwo odróżnić swoich od wrogów.
      if (m.human && c.team === m.human.team && c.alive && this.state !== 'menu') {
        const d = v1.distanceTo(this.gr.camera.position);
        if (d < 45) ch.putMarker(v2.copy(v1).setY(v1.y + c.body.height + 0.34), c.team === 'T' ? 0xf0b04a : 0x7fb9ee, 0);
      }
    }
    for (const d of m.drops) {
      q1.setFromAxisAngle(UP, d.yaw);
      q1.multiply(q2.setFromAxisAngle(FWD, Math.PI / 2));
      ch.putWeapon(d.gun.id, m4.compose(v1.copy(d.pos).setY(d.pos.y - 0.025), q1, ONE));
    }
    for (const p of m.grenades.projectiles) {
      v1.lerpVectors(p.prev, p.pos, alpha);
      const spin = p.resting > 0 ? 0 : (m.now - p.born) * 11;
      q1.setFromAxisAngle(v2.set(0.8, 0.3, 0.5).normalize(), spin);
      ch.putWeapon(p.kind, m4.compose(v1, q1, ONE));
    }
    const b = m.bomb;
    if (b.state === 'planted' || b.state === 'dropped' || b.state === 'defused') {
      q1.setFromAxisAngle(UP, b.pos.x * 7);
      ch.putWeapon('c4', m4.compose(v1.copy(b.pos).setY(b.pos.y + 0.045), q1, ONE));
    }
    ch.end();
  }

  // --- interfejs ---------------------------------------------------------------------

  private updateUi(dt: number, fp: boolean): void {
    const m = this.match;
    const inGame = this.state === 'playing' || this.state === 'paused';
    this.hud.root.classList.toggle('on', this.state === 'playing');
    const board = this.state === 'playing' && this.input.keys.has('Tab');
    if (inGame) {
      const c = this.target;
      const inacc = c ? currentInaccuracy(c) : 0;
      const px = (Math.tan(inacc) / Math.tan((this.gr.camera.fov * DEG) / 2)) * (window.innerHeight / 2);
      this.hud.update(
        {
          target: c, camYaw: this.camYaw(), camX: this.gr.camera.position.x, camZ: this.gr.camera.position.z,
          spreadPx: px, mode: this.mode, scoped: fp && c !== null && c.arms.zoom > 0, smokeInside: m.grenades.smokeDensityAt(this.gr.camera.position), fps: this.fps, buyOpen: this.buy.open,
          covered: this.buy.open || board || this.state === 'paused',
        },
        dt,
      );
    }
    if (this.buy.open) {
      if (!m.human || !m.canBuy(m.human)) this.closeBuy();
      else this.buy.refresh();
    }
    this.board.update(m, board);
  }
}

const v1 = new Vector3();
const v2 = new Vector3();
const v3 = new Vector3();
const v4 = new Vector3();
const q1 = new Quaternion();
const q2 = new Quaternion();
const m4 = new Matrix4();
const UP = new Vector3(0, 1, 0);
const FWD = new Vector3(0, 0, 1);
const ONE = new Vector3(1, 1, 1);
const trace = createTrace();

export function loadingScreen(ui: HTMLElement): { set: (k: number, label: string) => void; done: () => void; fail: (msg: string) => void } {
  const bar = el('i');
  const label = el('p', '', 'Wczytywanie');
  const root = el('div', 'loading', el('h1', '', 'PIASKOWIEC'), el('div', 'bar', bar), label);
  ui.append(root);
  return {
    set: (k, l) => {
      bar.style.transform = `scaleX(${k})`;
      label.textContent = l;
    },
    done: () => {
      root.classList.add('out');
      window.setTimeout(() => root.remove(), 550);
    },
    fail: (msg) => {
      root.replaceChildren(el('h1', '', 'Nie udało się uruchomić gry'), el('p', 'fatal', msg));
    },
  };
}
