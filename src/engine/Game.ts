/** Spina symulację z obrazem, dźwiękiem, interfejsem i wejściem. Jedna pętla, stały krok fizyki, interpolacja obrazu. */
import { Matrix4, Quaternion, Vector3 } from 'three';
import { AudioEngine } from '../audio/AudioEngine';
import { synthesizeBank } from '../audio/bank';
import { cueOf, type Cue } from '../audio/Score';
import { LightVolume } from '../map/LightVolume';
import { MapBuilder } from '../map/MapBuilder';
import { MAPS, MAP_IDS, buildMap, type Lineup, type MapDef, type MapId, type Team } from '../map/MapData';
import { mapFor, seatsOf } from '../state/Modes';
import { NavGrid } from '../map/NavGrid';
import { CollisionWorld, SOLID_PLAYER, SOLID_SIGHT, createTrace } from '../physics/CollisionWorld';
import { EYE_BELOW_TOP } from '../physics/PlayerMovement';
import { activeGun, blindness, createCmd, eyePos, shownName, type Combatant, type UserCmd } from '../state/Combatant';
import { altMode, rayCombatant } from '../weapons/Ballistics';
import { INTRO_TIME, Match, type Drop } from '../state/Match';
import { NetClient, lastRoom } from '../net/NetClient';
import { NetMatch } from '../net/NetMatch';
import { Highlights, medalOf, type Clip } from '../replay/Highlights';
import { Replay } from '../replay/Replay';
import { accolades } from '../ui/Accolades';
import { Ceremony } from '../ui/Ceremony';
import { ReplayView } from '../ui/ReplayView';
import type { NetMatchInit, RosterEntry } from '../net/messages';
import { Chat } from '../ui/Chat';
import { BuyMenu } from '../ui/BuyMenu';
import { el } from '../ui/dom';
import { Hud, type HudView } from '../ui/Hud';
import { RadioMenu } from '../ui/RadioMenu';
import { RADIO_TEXT } from '../state/Radio';
import { Trainer } from './Trainer';
import { mapThumb } from '../ui/Radar';
import { rehearse } from '../ui/Rehearsal';
import { Inventory } from '../ui/Inventory';
import { EndScreen, Menu } from '../ui/Menu';
import { Scoreboard, adr, hsRate, rankOf, roundsPlayed } from '../ui/Scoreboard';
import { SettingsStore, UPSCALE } from '../ui/Settings';
import { ICON } from '../ui/dom';
import { MEDALS } from '../state/Medals';
import { TRAITS } from '../state/Rival';
import { rivalTitle } from '../ui/RivalCard';
import { SPANS } from '../state/Challenges';
import { FEATS, Profile } from '../state/Profile';
import { createWeaponIcons, pngUrl } from '../ui/WeaponIcons';
import { setPortraits } from '../ui/Avatar';
import { Vista } from './Vista';
import { Parade } from './Parade';
import { Mannequin } from './Mannequin';
import { Viewmodel } from '../weapons/Viewmodel';
import { GLOVE_LOOKS } from '../weapons/models/Gloves';
import { loadDetail } from '../weapons/models/Materials';
import { paintLayer, paints } from '../weapons/models/Paints';
import { TABLE, VIEW_JOLT, VIEW_JOLT_DECAY, VIEW_SHARE } from '../weapons/Recoil';
import { GUNS, type NadeId } from '../weapons/WeaponDefs';
import type { Loadout } from '../weapons/Skins';
import { currentInaccuracy } from '../weapons/WeaponSystem';
import { measureRefresh } from './AdaptiveScale';
import { CharacterRenderer } from './CharacterRenderer';
import { ContactShadows } from './ContactShadows';
import { Effects } from './Effects';
import { Input } from './Input';
import { keys, type Action, type KeyMap } from './Keys';
import { SUN_DIR, GameRenderer } from './Renderer';
import { DEG, clamp, damp, dirFromAngles, lerp, smoothstep, wrapAngle } from './math';

/** Cisza z serwera, po której mówimy graczowi o problemie z łączem (s). */
const LINK_QUIET = 1.2;
/** Okrzyk kolegi, który rzuca granat: po „Flash!” można zdążyć się odwrócić. */
const NADE_CALL: Record<NadeId, string> = { he: 'Rzucam granat!', flash: 'Flash!', smoke: 'Rzucam dym!', molotov: 'Rzucam ogień!', decoy: 'Rzucam pozorujący!' };
/** Kamera zza pleców obserwowanego: odległość (m) i pochylenie na start (rad). */
const CHASE_DIST = 2.6;
const CHASE_PITCH = -0.16;
/** Czynności, które wybierają broń. */
const SELECTS: Partial<Record<Action, NonNullable<UserCmd['select']>>> = {
  primary: 'primary', secondary: 'secondary', knife: 'knife', nades: 'nade', c4: 'c4',
  he: 'he', flash: 'flash', smoke: 'smoke', molotov: 'molotov', decoy: 'decoy', last: 'last', next: 'next', prev: 'prev',
};
const MAX_FRAME = 0.1;
/** Stopnie obrotu na jednostkę ruchu myszy przy czułości 1 — wartość z CS. */
const M_YAW = 0.022;
const PITCH_MAX = 89 * DEG;
/** Najmocniejsze szarpnięcie kamery po strzałach (stopnie). */
const MAX_JOLT = 3;
/** Dym rysuje sama scena; płaska zasłona interfejsu tylko lekko ją domyka. */
const SMOKE_VEIL = 0.3;
const DEATH_CAM = 2.6;
/** Rywal odzywa się po takiej chwili (ms), jak człowiek, który musi to napisać. */
const RIVAL_DELAY = 1100;

/** Tyle sekund powtórki trzeba obejrzeć, zanim da się ją pominąć: na koniec meczu gracz często jeszcze skacze. */
const SKIP_AFTER = 0.7;

type State = 'menu' | 'playing' | 'paused' | 'podium' | 'replay' | 'ended';

const SHOT_TIME = 9;
/** Rozgrzewka w grze z botami i podium po meczu (s). */
const WARMUP = 30;
const PODIUM_TIME = 8;
/** Najkrótszy odstęp klatek menu w tle, w ms. */
const IDLE_FRAME = 45;
const MENU_CUE: Cue = { id: 'menu', key: 'menu', at: -1 };

/** Mapa dla symulacji. Obraz ma zawsze tylko jedną, ale opis i siatka nawigacji zostają na później. */
interface Ground {
  map: MapDef;
  nav: NavGrid;
}

export class Game {
  readonly store = new SettingsStore();
  readonly profile = new Profile(localStorage, [this.store.data.loadout, ...this.store.data.sets]);
  readonly gr: GameRenderer;
  readonly input: Input;
  private keyMap: KeyMap | null = null;
  /** Opis mapy, którą widać. Obiekt jest stały, a jego zawartość podmienia `stage()`. */
  readonly map = {} as MapDef;
  match!: Match;
  state: State = 'menu';
  private readonly grounds = new Map<MapId, Ground>();
  private readonly solid = new CollisionWorld();
  private readonly volume = new LightVolume();
  /** Trwa wymiana mapy: nie rysujemy i nie liczymy klatek. */
  private staging = false;
  private stageQueue: Promise<void> = Promise.resolve();
  /** Mecz sieciowy czekający na wczytanie swojej mapy. */
  private joining: NetMatch | null = null;
  private world!: MapBuilder;
  private chars!: CharacterRenderer;
  private fx!: Effects;
  private contact!: ContactShadows;
  private vm!: Viewmodel;
  private audio!: AudioEngine;
  private hud!: Hud;
  private trainer!: Trainer;
  private radio!: RadioMenu;
  /** Znaczniki pokazane drużynie. */
  private readonly points: { pos: Vector3; until: number; enemy: boolean }[] = [];
  private buy!: BuyMenu;
  /** Własna postać obok sklepu. */
  private model!: Mannequin;
  private board!: Scoreboard;
  private menu!: Menu;
  private end!: EndScreen;
  private readonly film = new ReplayView();
  /** Drużyna w rzędzie: prezentacja przed połową i podium po meczu. */
  private readonly parade = new Parade();
  /** Agent na scenie menu; póki stoi, mecz botów w tle czeka. */
  private readonly vista = new Vista();
  private readonly ceremony = new Ceremony();
  /** Nagrywa mecz i pilnuje jego najlepszej akcji. */
  private reel: Highlights | null = null;
  /** Skończony mecz, gdy na ekranie jest jego powtórka. */
  private real: Match | null = null;
  private filmTime = 0;
  readonly net = new NetClient();
  private chat!: Chat;
  private heardAt = 0;

  yaw = 0;
  pitch = 0;
  private acc = 0;
  /** Mecz właśnie podłączono i nie narysowano jeszcze ani jednej klatki. */
  private fresh = false;
  private last = 0;
  private fps = 60;
  private target: Combatant | null = null;
  private mode: HudView['mode'] = 'play';
  /** Początek ostatnio narysowanej klatki, w ms. */
  private drawn = 0;
  private deathAt = -100;
  /** Ostatnia śmierć gracza, też wtedy, gdy prowadził przejętego bota. */
  private diedAt = -100;
  private killer: Combatant | null = null;
  private specYaw = 0;
  /** Bieżący kąt widzenia; płynnie zmienia się tylko przy celowniku optycznym. */
  private fov = 90;
  private specPitch = 0;
  private targetDiedAt = -1;
  private stepOff = 0;
  private readonly camPunch = { yaw: 0, pitch: 0 };
  /** Krótkie szarpnięcie kamery po strzale: ile zostało i ile już widać. */
  private jolt = 0;
  private joltSeen = 0;
  private flinch = 0;
  private flinchDir = 1;
  /** Ugięcie kamery po lądowaniu (metry) i jego prędkość. */
  private dip = 0;
  private dipV = 0;
  /** Broń w locie: wysokość i prędkość opadania z poprzedniej klatki, żeby usłyszeć uderzenie o ziemię. */
  private readonly airborne = new Map<number, { y: number; fall: number }>();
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
    this.input = new Input(canvas, keys);
  }

  /** Buduje świat krok po kroku, oddając sterowanie przeglądarce między etapami. */
  async load(progress: (k: number, label: string) => void): Promise<void> {
    const step = async (k: number, label: string): Promise<void> => {
      progress(k, label);
      await new Promise((r) => setTimeout(r, 0));
    };
    if (this.store.data.quality !== this.gr.getQuality()) this.gr.setQuality(this.store.data.quality);
    const { guns, knifeSkin, gloves } = this.store.data.loadout;
    paints.start(this.gr.renderer, this.gr.detail.size, [...[...Object.values(guns), knifeSkin].map(paintLayer), GLOVE_LOOKS[gloves]?.layer ?? -1].filter((l) => l >= 0));
    this.gr.refreshRate = await measureRefresh();
    // Synteza liczy się w tle przez cały czas wczytywania mapy.
    let heard = 0;
    const bank = synthesizeBank((k) => (heard = k));
    const detail = loadDetail();
    await step(0.05, 'Mapa');
    const asked = new URLSearchParams(location.search).get('mapa');
    // Od razu mapa z ustawień, żeby „Graj” nie musiało wczytywać drugiej.
    const { mode, map: chosen } = this.store.data;
    this.show(this.ground(MAP_IDS.find((id) => id === asked) ?? mapFor(mode, chosen)).map);
    await step(0.1, 'Budynki');
    this.volume.load(this.map);
    this.gr.world.uVol.value = this.volume.texture;
    this.world = new MapBuilder(this.map);
    this.gr.scene.add(this.world.group);
    this.gr.cull = (eye) => this.world.cull(eye);
    await this.world.bake(this.gr, (k) => step(0.14 + k * 0.42, 'Światło'));
    this.gr.bakeSun();
    await step(0.6, 'Modele');
    this.chars = new CharacterRenderer(this.gr.scene, this.volume, this.map.collision);
    await detail;
    this.vm = new Viewmodel(this.gr.vmScene);
    this.vm.preload();
    this.fx = new Effects(this.gr, this.map, this.volume);
    this.contact = new ContactShadows(this.gr.scene, (x, z) => this.map.groundAt(x, z));
    this.gr.markCasters();
    this.model = new Mannequin(this.gr, this.chars.parts);
    const icons = createWeaponIcons(this.gr.renderer);
    this.audio = new AudioEngine(this.map.collision, this.volume);
    await step(0.68, 'Dźwięki');
    const tick = window.setInterval(() => progress(0.68 + heard * 0.24, 'Dźwięki'), 60);
    this.audio.load(await bank);
    this.audio.prepare();
    this.vm.knives.cue = (c) => this.audio.play(c.id, { gain: c.gain, rate: c.rate });
    window.clearInterval(tick);

    this.hud = new Hud(this.map, icons, () => this.store.data);
    this.trainer = new Trainer(this.map);
    this.gr.scene.add(this.trainer.group);
    this.radio = new RadioMenu(this.map);
    this.radio.onOrder = (o) => {
      const h = this.match.human;
      if (this.online) this.net.order(o);
      else if (h) this.match.order(h, o);
    };
    this.hud.root.append(this.trainer.panel, this.radio.root);
    this.buy = new BuyMenu(icons, () => this.store.data.arsenal);
    this.board = new Scoreboard();
    this.end = new EndScreen(this.profile);
    this.menu = new Menu(this.store, icons, {
      play: () => void this.play(),
      resume: () => void this.resume(),
      quit: () => this.quit(),
      click: () => {
        this.audio.unlock();
        this.audio.ui('ui_click', 0.7);
      },
      hover: () => this.audio.ui('ui_hover', 0.5),
      match: () => this.match,
      online: () => this.online !== null,
      voice: () => this.audio.announcer.available,
      plan: (id) => this.plan(id),
      scene: (view) => this.vista.show(view, this.map, this.gear()),
    }, this.net, this.profile);
    this.profile.onFeat = (id) => {
      this.hud.feat(FEATS[id].name, FEATS[id].desc);
      this.audio.ui('ui_ping', 0.6);
    };
    this.profile.onChallenge = ({ span, challenge, all }) => {
      const { xp, better } = SPANS[span];
      this.hud.feat(challenge.text, `+${xp} PD${all ? `, a za komplet ${better ? 'lepsza skrzynka' : 'skrzynka'}` : ''}`, span === 'daily' ? 'Wyzwanie dnia' : 'Wyzwanie tygodnia', ICON.target);
      this.audio.ui('ui_challenge', 0.6);
    };
    this.profile.onMedal = (id) => {
      this.hud.medal(id);
      this.audio.ui(`ui_medal_${MEDALS[id].tier}`, 0.55);
    };
    this.profile.onRival = (who, text) => window.setTimeout(() => {
      if (this.state !== 'playing' || !this.match.combatants.includes(who)) return;
      this.chat.rival(who.name, who.team.toLowerCase(), text);
      this.audio.ui('ui_radio', 0.5);
    }, RIVAL_DELAY);
    this.hud.clash = () => this.profile.clash;
    this.menu.gear = new Inventory(this.store, icons, this.gr, { click: () => this.audio.ui('ui_click', 0.7), hover: () => this.audio.ui('ui_hover', 0.5), play: (id, gain) => this.audio.ui(id, gain) }, this.profile);
    this.profile.onCrates = () => this.menu.countCrates();
    this.chat = new Chat(this.net, 'game');
    this.chat.onClose = () => {
      this.input.reset();
      if (this.state === 'playing' || this.state === 'podium' || this.state === 'replay') this.input.active = true;
    };
    this.bindNet();
    this.ui.append(this.hud.root, this.board.root, this.buy.root, this.film.root, this.ceremony.root, this.menu.root, this.end.root, this.buy.cursor);
    this.hud.root.append(this.chat.root);
    this.buy.onBuy = (ok) => this.audio.ui(ok ? 'buy' : 'ui_deny', 0.8);
    this.buy.onHover = () => this.audio.ui('ui_hover', 0.4);
    this.buy.onClose = () => {
      this.closeBuy();
      // Kliknięcie w przycisk „Zamknij” nie może być zarazem strzałem.
      this.input.release('attack');
      this.input.forget();
    };
    this.fx.litter.ejectPort = (c) => {
      const own = this.firstPerson(c);
      if (own && c.arms.zoom > 0) return null;
      const at = own ? this.viewToWorld(this.vm.ejectPort(new Vector3())) : this.chars.eject(c);
      return at.distanceToSquared(this.gr.camera.position) < 26 * 26 ? at : null;
    };
    this.fx.litter.ejectSide = (c) => (this.firstPerson(c) ? this.vm.hand : 1);
    this.fx.onWave = (k) => this.audio.play('blastwave', { gain: 0.5 + k });
    this.fx.litter.onLand = (pos, kind, mat, bounce) => this.audio.landed(kind, pos, mat, bounce);

    this.input.onKey = (c, acts) => this.onKey(c, acts);
    this.input.onClick = (b) => this.onClick(b);
    this.input.onLockChange = (l) => {
      if (!l && this.state === 'playing') this.pause();
      else if (!l && this.state === 'replay') this.stopReplay();
      else if (!l && this.state === 'podium') this.showEnd();
    };
    window.addEventListener('beforeunload', (e) => {
      if (this.state === 'playing' && !this.noLock) e.preventDefault();
    });
    this.store.onChange(() => this.applySettings());
    this.applySettings();

    await step(0.94, 'Shadery');
    await paints.finish();
    this.toMenu();
    this.gr.drawViewmodel = true;
    this.frame(1 / 60);
    await this.gr.warmUp();
    this.vm.settle();
    const [t] = this.match.team('T'), [ct] = this.match.team('CT');
    setPortraits(this.model.portraits({ T: t, CT: ct }, pngUrl));
    this.hud.refresh();
    this.model.open = true;
    this.model.update(ct, 'ak47', 1);
    this.gr.render();
    this.model.open = false;
    await this.rehearse();
    await step(1, 'Gotowe');
    const code = new URLSearchParams(location.search).get('pokoj')?.toUpperCase() ?? lastRoom();
    if (/^[A-Z0-9]{4}$/.test(code)) {
      history.replaceState(null, '', location.pathname);
      this.net.join(code);
      this.menu.showLobby();
    }
  }

  /**
   * Pierwsze pojawienie się czegoś w grze nie może zaciąć obrazu, więc pod ekranem wczytywania gramy krótki mecz na próbę
   * i rysujemy raz każdy panel. Bez tego zaraz po „Graj” obraz stawał na ok. 0,2 s. Próba nie dotyka profilu gracza.
   */
  private async rehearse(): Promise<void> {
    const { map, nav } = this.ground(this.map.id);
    const m = new Match(map, nav, { playerTeam: 'CT', playerName: this.store.data.name, difficulty: 'hard', loadout: this.gear(), seed: 1, freezeTime: 0.05 });
    const none = (): void => {};
    this.match!.dispose();
    this.menuMatch = false;
    this.attach(m);
    m.start();
    this.state = 'playing';
    const mate = m.team('CT').find((c) => c !== m.human)!;
    const [site] = map.siteIds, zone = map.sites[site];
    m.bomb.pos.set((zone.x0 + zone.x1) / 2, 0, (zone.z0 + zone.z1) / 2);
    Object.assign(m.bomb, { state: 'planted', site, carrier: null, explodeAt: 60 });
    const clear = this.hud.rehearse(m);
    this.burnIn = true;
    this.board.update(m, true);
    this.buy.show(m, m.human!);
    this.end.show(m, false, none, none, none, none);
    await rehearse(this.ui, () => {
      mate.alive = false;
      this.frame(1 / 60);
      this.board.update(m, true);
    });
    clear();
    this.buy.hide();
    this.toMenu();
  }

  // --- mapy ----------------------------------------------------------------------

  private ground(id: MapId): Ground {
    let g = this.grounds.get(id);
    if (!g) {
      const map = buildMap(id);
      this.grounds.set(id, (g = { map, nav: new NavGrid(map) }));
    }
    return g;
  }

  private show(map: MapDef): void {
    this.solid.become(map.collision);
    Object.assign(this.map, map, { collision: this.solid });
  }

  /** Podmienia mapę na ekranie; przy tej samej nie robi nic. Wołać przed utworzeniem meczu. */
  private stage(id: MapId): Promise<void> {
    this.stageQueue = this.stageQueue.then(() => this.restage(id));
    return this.stageQueue;
  }

  private async restage(id: MapId): Promise<void> {
    if (this.map.id === id) return;
    this.staging = true;
    const screen = loadingScreen(this.ui);
    const step = async (k: number, label: string): Promise<void> => {
      screen.set(k, label);
      await new Promise((r) => setTimeout(r, 0));
    };
    try {
      await step(0.05, MAPS[id].name);
      this.show(this.ground(id).map);
      this.hud.radar.redraw();
      this.volume.load(this.map);
      await step(0.2, 'Budynki');
      this.gr.scene.remove(this.world.group);
      this.world.dispose();
      this.world = new MapBuilder(this.map);
      this.gr.scene.add(this.world.group);
      await this.world.bake(this.gr, (k) => step(0.3 + k * 0.6, 'Światło'));
      this.gr.bakeSun();
      this.fx.clear();
      this.chars.reset();
      await step(0.95, 'Shadery');
      await this.gr.warmUp();
    } finally {
      this.staging = false;
      this.last = performance.now();
      screen.done();
    }
  }

  /** Plan mapy na kartę w menu; dla niewidocznej mapy liczony przy pierwszym użyciu. */
  private readonly plans = new Map<MapId, HTMLCanvasElement>();
  private plan(id: MapId): HTMLCanvasElement {
    let p = this.plans.get(id);
    if (!p) this.plans.set(id, (p = mapThumb(this.ground(id).map)));
    return p;
  }

  // --- sieć ----------------------------------------------------------------------

  /** Mecz na serwerze albo null w grze lokalnej. */
  private get online(): NetMatch | null {
    const m = this.real ?? this.match;
    return m instanceof NetMatch ? m : null;
  }

  private bindNet(): void {
    const { net } = this;
    net.onChange = () => {
      this.menu.netChanged();
      this.chat.update();
    };
    net.onSnapshot = (r) => {
      this.heardAt = performance.now();
      (this.joining ?? this.online)?.receive(r);
    };
    net.onBody = (id) => (this.joining ?? this.online)?.switchBody(id);
    net.onRoster = (list) => (this.joining ?? this.online)?.setRoster(list);
    net.onChat = (l) => {
      this.menu.chat.add(l);
      this.chat.add(l);
    };
    net.onMatch = (init, roster) => void this.joinMatch(init, roster);
    net.onLost = () => {
      if (!this.online && !this.joining) return;
      this.toMenu();
      this.menu.showLobby();
    };
  }

  /** Serwer wpuścił nas do meczu (albo zmienił nam miejsce): zaczynamy od pustego stanu i pierwszej migawki. */
  private async joinMatch(init: NetMatchInit, roster: RosterEntry[]): Promise<void> {
    const { map, nav } = this.ground(init.map);
    const m = new NetMatch(map, nav, init, this.net.count);
    m.setRoster(roster);
    m.onSend = this.net.command;
    m.onRefund = (id) => this.net.refund(id);
    m.onGift = (id) => this.net.gift(id);
    m.onChoose = (i) => this.net.choose(i);
    m.onReady = () => {
      const h = m.human;
      this.target = null;
      if (h?.alive) {
        this.mode = 'play';
        this.setTarget(h);
        this.yaw = h.yaw;
        this.pitch = h.pitch;
      } else this.mode = 'spectate';
      this.hud.refresh();
      // Kto wszedł już po ostatniej rundzie, nie dostanie zdarzenia o końcu meczu.
      if (m.phase === 'matchEnd') window.setTimeout(() => this.match === m && this.finish(), 900);
    };
    this.joining = m;
    await this.stage(init.map);
    // W trakcie wczytywania gracz mógł wyjść z pokoju albo dostać nowsze miejsce.
    if (this.joining !== m) return;
    this.joining = null;
    this.heardAt = performance.now();
    // Gospodarz zaczął następny mecz, a my jeszcze oglądamy powtórkę: mysz jest już nasza.
    if ((this.state === 'replay' || this.state === 'podium') && this.input.locked) {
      this.state = 'playing';
      this.audio.setWorldGain(1);
    }
    const inGame = this.state === 'playing' || this.state === 'paused';
    this.end.hide();
    this.board.update(null, false);
    this.closeBuy();
    this.menuMatch = false;
    this.adopt(m);
    if (inGame) return;
    // Mysz wolno przejąć tylko tuż po kliknięciu; kto czekał w lobby, dostaje przycisk „Graj”.
    if (this.noLock || navigator.userActivation?.isActive !== false) void this.enter();
    else {
      this.state = 'paused';
      this.audio.setWorldGain(0);
      this.menu.showPause();
    }
  }

  private watchLink(): void {
    if (!this.online) return;
    const quiet = (performance.now() - this.heardAt) / 1000;
    this.hud.setLink(this.net.retrying ? 'Zerwane połączenie. Próbuję wrócić…' : quiet > LINK_QUIET ? 'Problem z połączeniem' : '');
  }

  /** Menu w oknie, z którego gracz właśnie nie korzysta, rysujemy rzadziej: karta i bateria są wtedy potrzebne czemu innemu. */
  private idle(): boolean {
    return (this.state === 'menu' || this.state === 'paused' || this.state === 'ended') && !document.hasFocus();
  }

  run(): void {
    this.last = performance.now();
    const loop = (t: number): void => {
      requestAnimationFrame(loop);
      const now = performance.now();
      if (this.gr.queue.full(now) || (now - this.drawn < IDLE_FRAME && this.idle())) return;
      // Czas spędzony na budowaniu meczu nie należy do niego: nadrabianie go kilkoma krokami naraz tylko wydłużało pierwszą klatkę.
      const dt = this.fresh ? 1 / 60 : Math.min(MAX_FRAME, Math.max(0, (t - this.last) / 1000));
      this.last = t;
      if (dt <= 0 || this.hold || this.staging) return;
      this.fresh = false;
      this.fps = lerp(this.fps, 1 / dt, 0.05);
      const s = (this.drawn = performance.now());
      // Przed rysowaniem: zmiana rozmiaru bufora czyści obraz.
      if (this.state === 'playing') this.gr.adapt(dt);
      this.frame(dt);
      this.gr.queue.mark(performance.now());
      const ms = performance.now() - s;
      this.perf.cpu = lerp(this.perf.cpu, ms, 0.05);
      this.perf.worst = Math.max(this.perf.worst * 0.995, ms);

    };
    requestAnimationFrame(loop);
  }

  /** Wyposażenie do meczu: malowania z ekwipunku, agent i pistolet startowy z zestawu. Ten sam obiekt, dopóki nic się nie zmieni, bo sieć wysyła tylko zmiany. */
  private worn: Loadout | null = null;
  private wornFrom: [Loadout, boolean, Record<Team, number>] | null = null;
  private gear(): Loadout {
    const { loadout, arsenal, agents } = this.store.data;
    const now: [Loadout, boolean, Record<Team, number>] = [loadout, arsenal.CT.pistols[0] === 'p2000', agents];
    if (this.worn && this.wornFrom?.every((v, i) => v === now[i])) return this.worn;
    this.wornFrom = now;
    return (this.worn = { ...loadout, agents, ...(now[1] && { p2000: true as const }) });
  }

  private applySettings(): void {
    const { crouchToggle, walkToggle, keys: map } = this.store.data;
    if (map !== this.keyMap) keys.load((this.keyMap = map));
    for (const [a, on] of [['crouch', crouchToggle], ['walk', walkToggle]] as const) on ? this.input.toggles.add(a) : this.input.toggles.delete(a);
    this.net.equip(this.gear());
    const s = this.store.data;
    if (this.gr.getQuality() !== s.quality) {
      this.gr.setQuality(s.quality);
      void this.world.setDetail(this.gr);
    }
    this.audio.setVolume(s.volume);
    this.audio.announcer.level = s.announcer ? s.volume * 1.2 : 0;
    this.gr.dynamicResolution = s.dynRes;
    this.gr.upscale = UPSCALE[s.upscale];
    this.gr.setWeaponFov(s.vmFov);
    this.vm.place(s.vmPos);
    this.vm.switchHand(s.hand === 'left' ? -1 : 1);
    this.hud.applySettings();
  }

  // --- przejścia między stanami ------------------------------------------------

  /** Mecz botów w tle menu: bez nagrywania. */
  private menuMatch = true;

  private newMatch(team: Team | null, background: boolean): void {
    const s = this.store.data;
    const { map, nav } = this.ground(this.map.id);
    this.menuMatch = background;
    this.adopt(new Match(map, nav, background
      ? { playerTeam: null, playerName: '', difficulty: 'hard', freezeTime: 1 }
      : { playerTeam: team, playerName: s.name, difficulty: s.difficulty, mode: s.mode, loadout: this.gear(), friendlyFire: s.friendlyFire, ...(s.opening && { warmup: WARMUP, ceremony: true }), ...(s.botMemory && team && { memory: this.profile.data.memory }), ...(s.ranked && team && this.profile.fairBots(s.difficulty)) }));
  }

  private adopt(match: Match): void {
    this.profile.close();
    this.real?.dispose();
    this.real = null;
    this.film.hide();
    this.endParade();
    this.audio.tempo = 1;
    if (this.match) this.match.dispose();
    this.attach(match);
    this.trainer.bind(match);
    // Mecz w tle menu nie należy do gracza.
    if (this.joining === match || match.human) this.profile.bind(match);
    this.reel = this.menuMatch || match.mode.id === 'training' ? null : new Highlights(match);
    match.start();
  }

  /** Podłącza obraz, dźwięk i HUD do meczu albo do jego powtórki. */
  private attach(match: Match): void {
    this.audio.stopTimers();
    this.fx.clear();
    this.chars.reset();
    this.pools.length = 0;
    this.points.length = 0;
    this.radio?.toggle(false);
    this.match = match;
    this.acc = 0;
    this.fresh = true;
    this.stepOff = 0;
    this.killer = null;
    this.deathAt = this.diedAt = -100;
    this.targetDiedAt = -1;
    this.target = this.match.human;
    this.mode = match.human ? 'play' : 'spectate';
    // Nasłuchy żyją tak długo jak szyna meczu — dispose() starego meczu usuwa je wszystkie.
    this.bind(this.match);
    this.hud.bind(match, this.online !== null, match instanceof Replay ? match.star : null, !this.online || this.net.me?.host === true);
    this.audio.bind(match);
  }

  toMenu(): void {
    this.joining = null;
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
    if (this.net.room) this.net.leave();
    const { mode, map } = this.store.data;
    await this.enter(async () => {
      await this.stage(mapFor(mode, map));
      this.end.hide();
      // Na strzelnicy nie ma czego oglądać bez strzelca.
      this.newMatch(t === 'spec' ? (mode === 'training' ? 'CT' : null) : seatsOf(mode, t) ? t : 'CT', false);
    });
    const rival = this.match.rival && this.profile.data.memory.rival;
    if (rival) this.hud.feat(rivalTitle(rival), `${TRAITS[rival.trait].desc}. Seria ${rival.me}:${rival.him}`, 'Twój rywal', ICON.duel);
  }

  async resume(): Promise<void> {
    if (this.state === 'paused') await this.enter();
  }

  /** Wyjście z meczu; z sieciowego wracamy do listy pokoi. */
  private quit(): void {
    const online = this.online !== null;
    if (online) this.net.leave();
    this.toMenu();
    if (online) this.menu.showLobby();
  }

  /** Pełny ekran i przejęcie myszy; przeglądarka zgadza się na nie tylko tuż po kliknięciu. */
  private async grab(): Promise<boolean> {
    if (this.noLock) return true;
    if (this.store.data.fullscreen && !document.fullscreenElement) {
      try {
        await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
        // W pełnym ekranie Chromium pozwala przechwycić Ctrl+W i inne skróty kolidujące z kucaniem.
        const kb = (navigator as { keyboard?: { lock?: (k: string[]) => Promise<void> } }).keyboard;
        await kb?.lock?.([...new Set([...keys.codes, 'ControlLeft'])]);
      } catch {
        // Brak zgody na pełny ekran nie blokuje gry.
      }
    }
    return this.input.lock();
  }

  /** Start sterowania. `prepare` przygotowuje mecz, gdy mysz jest już nasza: wczytanie mapy trwa dłużej niż zgoda po kliknięciu. */
  private async enter(prepare?: () => Promise<void>): Promise<void> {
    this.menu.setBusy(true);
    this.audio.unlock();
    const from = this.state;
    const ok = await this.grab();
    await prepare?.();
    // Zanim Chrome oddał mysz, gracz mógł wyjść do menu albo mecz mógł się skończyć.
    if (this.menuMatch || (!prepare && this.state !== from)) {
      this.input.unlock();
      this.menu.setBusy(false);
      return;
    }
    if (!ok || (!this.noLock && !this.input.locked)) {
      this.state = 'paused';
      this.audio.setWorldGain(0);
      this.menu.setBusy(false);
      this.menu.showPause();
      return;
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
    this.chat.close();
    this.input.active = false;
    this.closeBuy();
    this.audio.setWorldGain(0);
    this.menu.showPause();
  }

  /** Mecz skończony: najpierw najlepsza akcja, potem tabela. */
  private finish(): void {
    if (this.state === 'playing' && this.match.rules.id !== 'training') this.startPodium();
    else this.afterPodium();
  }

  private afterPodium(): void {
    const clip = this.reel?.best;
    if (clip && this.store.data.bestPlay && (this.state === 'playing' || this.state === 'podium')) this.startReplay(clip);
    else this.showEnd();
  }

  /** Drużyna gracza (albo zwycięzcy) w rzędzie, najlepsi w środku. */
  private startPodium(): void {
    const m = this.match;
    const side = m.human?.team ?? m.winner ?? 'CT';
    const team = rankOf(m.team(side)).sort((a, b) => Number(b === m.me) - Number(a === m.me));
    this.closeBuy();
    this.board.update(null, false);
    this.state = 'podium';
    // Drużyna staje na czystym placu, bez śladów po ostatniej walce.
    this.chars.reset();
    this.fx.clear();
    this.parade.begin(this.map, team, PODIUM_TIME);
    const rounds = roundsPlayed(m);
    this.ceremony.podium(m, this.parade.team, accolades(m, m.team(side)), (c) => [
      ['Zabójstwa', String(c.stats.kills)], m.rules.respawn ? ['Obrażenia', String(Math.round(c.stats.damage))] : ['ADR', String(adr(c, rounds))], ['Headshoty', hsRate(c)],
    ]);
    this.filmTime = 0;
  }

  /** Prezentacja drużyny przed połową meczu oraz koniec prezentacji i podium. */
  private runParade(dt: number): void {
    const m = this.match;
    const { introLeft } = m;
    if (this.state === 'podium') {
      this.filmTime += dt;
      this.ceremony.dim(smoothstep(PODIUM_TIME - 0.45, PODIUM_TIME, this.filmTime));
      if (this.filmTime > PODIUM_TIME) {
        this.endParade();
        this.afterPodium();
      }
    } else if (introLeft > 0 && (this.state === 'playing' || this.state === 'paused')) {
      if (!this.parade.on) {
        // Zegar widza w sieci na chwilę zostaje w tyle i pokazuje resztkę prezentacji, której nie ma.
        if (introLeft < 0.5) return;
        const team = m.team(m.human?.team ?? 'CT');
        this.chars.reset();
        this.parade.begin(this.map, [...team].sort((a, b) => Number(b === m.me) - Number(a === m.me)), INTRO_TIME);
        this.ceremony.intro(m, this.parade.team, this.online === null);
        this.closeBuy();
      }
      this.ceremony.dim(smoothstep(0.4, 0, introLeft));
    } else this.endParade();
  }

  private endParade(): void {
    if (!this.parade.on) return;
    this.parade.end();
    this.ceremony.hide();
    this.chars.reset();
  }

  private startReplay(clip: Clip): void {
    const { map, nav } = this.ground(this.map.id);
    const film = new Replay(map, nav, clip);
    const last = this.match;
    const mine = (this.real ?? last).human?.id === clip.star;
    if (this.real) last.dispose();
    else this.real = last;
    this.closeBuy();
    this.end.hide();
    this.board.update(null, false);
    this.attach(film);
    this.state = 'replay';
    this.setTarget(film.star);
    this.filmTime = 0;
    this.input.reset();
    this.input.active = true;
    this.film.show(clip, film.star, mine);
    this.audio.setWorldGain(1);
    // Kto zginął wcześniej, ma już leżeć, a nie dopiero upadać.
    this.chars.settle(film.combatants.filter((c) => !c.alive && c.body.pos.y > -20), film.now);
    let kills = 0;
    const foes = film.team(clip.team === 'T' ? 'CT' : 'T').length;
    film.bus.on('kill', ({ attacker, victim }) => {
      if (attacker !== film.star || victim.team === attacker.team) return;
      const id = medalOf(++kills, foes);
      if (!id || (id === 'ace' && kills > 5)) return;
      this.hud.medal(id);
      this.audio.ui(`ui_medal_${MEDALS[id].tier}`, 0.5);
    });
  }

  /** Tempo, dźwięk i koniec powtórki. */
  private runReplay(film: Replay, dt: number): void {
    this.filmTime += dt;
    this.film.update(film.progress, film.pace);
    this.audio.tempo = film.pace < 0.8 ? 0.62 : 1;
    const gain = film.pace > 1.5 ? 0.12 : 1;
    if (gain !== this.filmGain) this.audio.setWorldGain((this.filmGain = gain));
    if (film.done) this.stopReplay();
  }
  private filmGain = 1;

  private stopReplay(): void {
    if (this.state !== 'replay') return;
    this.film.hide();
    this.audio.tempo = this.filmGain = 1;
    this.audio.setWorldGain(0);
    this.showEnd();
  }

  private showEnd(): void {
    this.endParade();
    // Mecz w sieci kończy się także wtedy, gdy gracz siedzi w menu pauzy.
    this.menu.hide();
    this.state = 'ended';
    this.input.active = false;
    this.closeBuy();
    this.input.unlock();
    const online = this.online !== null;
    const again = (): void => {
      if (!online) {
        void this.play();
        return;
      }
      this.toMenu();
      this.menu.showLobby();
    };
    const clip = this.reel?.best;
    this.end.show(this.real ?? this.match, online, again, () => this.quit(), () => {
      this.audio.unlock();
      this.audio.ui('ui_click', 0.7);
    }, () => {
      this.toMenu();
      this.menu.showCrates();
    }, clip ? { clip, watch: () => this.startReplay(clip) } : null);
  }

  private closeBuy(): void {
    if (this.buy.open) this.buy.hide();
    this.model.open = false;
  }

  // --- wejście -------------------------------------------------------------------

  private onKey(code: string, acts: readonly Action[]): void {
    const does = (a: Action): boolean => acts.includes(a);
    if (this.state === 'replay') {
      if ((code === 'Space' || code === 'Enter' || code === 'Escape') && this.filmTime > SKIP_AFTER) this.stopReplay();
      return;
    }
    if (this.parade.on) {
      const skip = code === 'Space' || code === 'Enter';
      if (skip && this.state === 'podium' && this.filmTime > SKIP_AFTER) this.filmTime = Math.max(this.filmTime, PODIUM_TIME - 0.45);
      else if (skip && !this.online) this.match.skipIntro();
      return;
    }
    if (code === 'Enter' && this.match.phase === 'warmup') return this.online ? this.net.ready() : this.match.skipWarmup();
    const me = this.match.human;
    if (this.online && (does('chat') || does('teamchat'))) {
      this.closeBuy();
      this.input.active = false;
      // Otwarcie w trakcie keydown wpisałoby „y” do pola.
      window.setTimeout(() => this.chat.show(does('teamchat')), 0);
      return;
    }
    // Szybki zakup działa także przy zamkniętym sklepie.
    if ((code === 'F3' || code === 'F4') && !acts.length && me && !this.buy.open && me.alive && this.match.canBuy(me)) return this.buy.quick(this.match, me, code);
    if (does('buy') && me) {
      if (this.buy.open) this.closeBuy();
      else if (this.match.canBuy(me)) this.buy.show(this.match, me);
      else {
        this.audio.ui('ui_deny', 0.6);
        this.hud.say(this.match.mode.noShop ? 'Bez sklepu' : 'Sklep zamknięty', this.match.mode.noShop ? 'W tym trybie broń dostajesz od razu' : this.match.buyTimeLeft > 0 ? 'Wróć do strefy zakupów na spawnie' : 'Czas na zakupy minął', 1.6, '');
      }
      return;
    }
    if (this.buy.open && this.buy.key(code)) return;
    if (this.radio.open && this.radio.key(code)) return;
    const card = me && this.hud.offer.pick(code, me);
    if (me && typeof card === 'number') {
      if (this.match.choose(me, card)) this.audio.ui('buy', 0.7);
      return;
    }
    if (does('radio') && me?.alive && this.match.team(me.team).length > 1) {
      this.radio.toggle();
      return;
    }
    if (does('use') && this.mode === 'spectate' && this.takeOver()) return;
    if (does('crouch') && this.mode === 'spectate') {
      this.chase = !this.chase;
      this.orbit.yaw = 0;
      this.orbit.pitch = CHASE_PITCH;
      return;
    }
    const drill = this.trainer.key(code);
    if (drill) {
      if (drill !== true && me?.alive) this.standAt(me, drill);
      return;
    }
    if (does('hand') && this.target) this.store.set('hand', this.store.data.hand === 'left' ? 'right' : 'left');
    for (const a of acts) if (SELECTS[a]) this.input.select = SELECTS[a];
    if (does('drop')) this.input.drop = true;
    if (does('inspect') && this.target) this.vm.inspect();
    if (does('ping') && me) {
      if (this.online) this.net.point();
      else this.match.point(me);
    }
  }

  private onClick(button: number): void {
    if (this.state === 'replay' || this.parade.on) return;
    if (this.buy.open) {
      if (button === 0) this.buy.click(this.input.ctrl);
      else if (button === 2) this.buy.refund();
      return;
    }
    if (button !== 0 && button !== 2) return;
    if (this.mode === 'spectate') this.cycleTarget(button === 2 ? -1 : 1);
    else if (this.mode === 'death' && this.match.now - this.deathAt > 0.6) this.deathAt = -100;
  }

  /** Strzelnica: ustawia gracza do rzutu z granatem w ręku. */
  private standAt(me: Combatant, l: Lineup): void {
    me.body.pos.copy(l.from);
    me.prevPos.copy(l.from);
    me.body.vel.set(0, 0, 0);
    me.arms.nades[l.kind] = Math.max(1, me.arms.nades[l.kind]);
    this.yaw = l.yaw;
    this.pitch = l.pitch;
    this.input.select = l.kind;
  }

  /** Poległy gracz wciela się w obserwowanego bota. */
  private takeOver(): boolean {
    const m = this.match;
    const bot = this.target;
    if (!m.human || !bot || !m.canTakeOver(m.human, bot)) return false;
    if (this.online) this.net.takeOver(bot.id);
    else if (m.takeOver(bot)) this.inhabit(bot);
    return true;
  }

  /** Kamera i sterowanie przechodzą do ciała, które prowadzi teraz gracz. */
  private inhabit(c: Combatant): void {
    this.mode = 'play';
    this.setTarget(c);
    this.yaw = c.yaw;
    this.pitch = c.pitch;
    this.killer = null;
    this.input.select = null;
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
      // Między falami ciała leżą dalej: wrogowie nie wstają od razu, więc nie ma czego sprzątać.
      if (!match.mode.waves || match.round === 1) this.chars.reset();
      this.pools.length = 0;
      this.killer = null;
      this.closeBuy();
      const h = match.human;
      if (h) {
        this.mode = 'play';
        this.setTarget(h);
        this.yaw = h.yaw;
        if (match.mode.waves && match.round > 1 && h.alive) return;
        this.pitch = 0;
        match.humanCmd = createCmd();
        match.humanCmd.yaw = this.yaw;
      } else if (!this.target?.alive) this.cycleTarget(1);
    });
    bus.on('respawn', ({ who }) => {
      if (who !== match.human) return;
      this.inhabit(who);
      this.pitch = 0;
      match.humanCmd = { ...createCmd(), yaw: this.yaw };
    });
    bus.on('radio', ({ who, line, place }) => {
      if (this.state === 'menu' || (match.human && who.team !== match.human.team)) return;
      this.chat.radio(shownName(who), who.team.toLowerCase(), RADIO_TEXT[line](place));
      this.audio.ui('ui_radio', 0.5);
    });
    bus.on('nadeThrow', ({ who, nade }) => {
      if (this.state === 'menu' || !match.human || who === match.human || who.team !== match.human.team) return;
      this.chat.radio(shownName(who), who.team.toLowerCase(), NADE_CALL[nade]);
      this.audio.ui('ui_radio', 0.22);
    });
    bus.on('point', ({ who, pos, enemy }) => {
      if (this.state === 'menu' || (match.human && who.team !== match.human.team)) return;
      if (this.points.length >= 4) this.points.shift();
      this.points.push({ pos: pos.clone(), until: match.now + 5, enemy });
      this.audio.ui('ui_ping', 0.6);
    });
    bus.on('shot', (e) => {
      const def = GUNS[e.weapon];
      const own = this.firstPerson(e.who);
      const muzzle = own ? this.viewToWorld(this.vm.muzzle(new Vector3())) : this.chars.muzzle(e.who).clone();
      if (own && e.who.arms.zoom > 0) muzzle.copy(this.gr.camera.position).setY(this.gr.camera.position.y - 0.12);
      this.fx.shot(muzzle, e.to, own, def, e.who.arms.shots, e.pellets);
      if (own) this.jolt = Math.min(MAX_JOLT, this.jolt + VIEW_JOLT * (altMode(e.who, def) ? def.altKicks : def.kicks)[TABLE - 1].power);
      if (own && !def.silenced) {
        // Przy dwóch pistoletach błyska po stronie tego, który strzela.
        const heavy = def.kind === 'sniper' || def.kind === 'shotgun';
        this.gr.flashViewmodel(this.vm.muzzle(new Vector3()), heavy ? 8 : 4.2, def.kind === 'taser' ? 0x7fb4ff : 0xffc27c);
      }
      this.fx.warmBarrel(e.who, def, match.now);
      this.fx.litter.shot(e.who, e.weapon, match.now);
    });
    bus.on('reload', (e) => this.fx.litter.reload(e.who, e.weapon));
    bus.on('footstep', (e) => {
      if (e.loud === 1 && !this.firstPerson(e.who)) this.fx.step(e.who.body.pos, e.mat, Math.hypot(e.who.body.vel.x, e.who.body.vel.z) / 5);
    });
    bus.on('impact', (e) => this.fx.impact(e.pos, e.normal, e.mat, e.exit));
    bus.on('blood', (e) => this.fx.blood(match, e.pos, e.dir, e.head));
    bus.on('hurt', (e) => {
      this.chars.hurt(e.victim, e.attacker, e.group, match.now);
      if (e.weapon === 'zeus' && !this.firstPerson(e.victim)) this.fx.shock(e.victim.body.pos.clone().setY(e.victim.body.pos.y + 1.2));
      if (e.group === 'head' && e.armorHit && !this.firstPerson(e.victim)) this.fx.helmet(eyePos(e.victim, new Vector3()).add(v1.set(0, 0.09, 0)));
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
        this.deathAt = this.diedAt = match.now;
        this.killer = e.attacker && e.attacker !== e.victim ? e.attacker : null;
        this.closeBuy();
        if (this.radio.open) this.radio.toggle(false);
      }
    });
    bus.on('explosion', (e) => this.fx.explosion(e.pos, e.big, e.big ? match.blastField().wave() : []));
    bus.on('flashbang', (e) => this.fx.flashbang(e.pos));
    bus.on('flashed', (e) => {
      if (e.who === this.target) this.burnIn = true;
    });
    bus.on('smoke', (e) => this.fx.smokePop(e.pos));
    bus.on('fire', (e) => this.fx.ignite(e.pos));
    bus.on('fireFizzle', (e) => this.fx.fizzle(e.pos));
    bus.on('fireOut', (e) => this.fx.douse(match, e.id, e.pos, e.smothered));
    bus.on('decoyShot', (e) => this.fx.decoyPop(e.pos));
    bus.on('decoyEnd', (e) => {
      for (let i = 0; i < 3; i++) this.fx.decoyPop(e.pos);
    });
    bus.on('fireMode', (e) => this.firstPerson(e.who) && this.vm.toggle());
    bus.on('land', (e) => {
      this.fx.thud(e.who.body.pos, e.mat, e.speed);
      if (!this.firstPerson(e.who)) return;
      this.vm.land(e.speed);
      this.dipV -= Math.min(0.9, e.speed * 0.085);
    });
    bus.on('jump', (e) => this.firstPerson(e.who) && this.vm.jump());
    bus.on('knife', (e) => this.firstPerson(e.who) && this.vm.knives.hit(e.hit));
    bus.on('matchEnd', () => {
      // Koniec meczu zgłaszany jest w środku ticku; ekran pokazujemy po klatce.
      if (match instanceof Replay) return;
      if (this.state === 'menu') window.setTimeout(() => this.state === 'menu' && this.newMatch(null, true), 0);
      else window.setTimeout(() => this.match === match && this.finish(), 900);
    });
  }

  private firstPerson(c: Combatant): boolean {
    return c === this.target && this.mode !== 'death' && this.state !== 'menu' && !this.chasing;
  }

  /** Obserwowanie zza pleców zamiast oczami kolegi. */
  private get chasing(): boolean {
    return this.chase && this.mode === 'spectate' && this.target !== null && !(this.match instanceof Replay);
  }

  /** Punkt z układu viewmodelu (inny FOV) na odpowiadające mu miejsce w świecie. */
  /** Koniec lufy w świecie; pod lunetą własnej broni nie widać. */
  private readonly barrel = (c: Combatant): Vector3 | null => {
    if (!this.firstPerson(c)) return this.chars.muzzle(c);
    return c.arms.zoom > 0 ? null : this.viewToWorld(this.vm.muzzle(v3));
  };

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

    const online = this.online;
    const vista = this.state === 'menu' && this.vista.on;
    const running = (this.state !== 'paused' || online !== null) && !vista;
    if (running) {
      const fast = !online && this.state === 'playing' && this.mode === 'spectate' && this.input.held('jump') ? 3 : 1;
      this.simulate(dt * fast * m.pace);
      this.watchLink();
    }
    const alpha = clamp(this.acc / m.step, 0, 1);

    this.updateMode();
    this.runParade(dt);
    const film = this.state === 'replay' && m instanceof Replay ? m : null;
    // W zwolnionej powtórce cząsteczki i ciała też mają zwolnić.
    const simDt = running || vista ? dt * (film ? Math.min(film.pace, 3) : 1) : 0;
    if (vista) {
      this.gr.setFov(this.vista.fov);
      this.vista.film(this.gr.camera, dt);
    } else if (this.state === 'menu') this.menuCamera(dt);
    else if (this.parade.on) {
      this.gr.setFov(this.parade.fov);
      this.parade.film(this.gr.camera, this.state === 'paused' && !online ? 0 : dt);
    } else this.playerCamera(alpha, dt, simDt);
    this.gr.camera.updateMatrixWorld(true);

    this.drawWorld(alpha, simDt);
    const now = m.now;
    for (let i = this.pools.length - 1; i >= 0; i--)
      if (now >= this.pools[i].at) {
        this.fx.death(m, this.pools[i].pos);
        this.pools.splice(i, 1);
      }

    const t = this.target;
    const fp = t !== null && t.alive && this.mode !== 'death' && this.state !== 'menu' && !this.parade.on && !this.chasing;
    this.gr.drawViewmodel = fp && t.arms.zoom === 0;
    if (fp) {
      this.vm.update(t, lerp(now - m.step, now, alpha), simDt, mouse, this.camPunch, this.ownKills(t));
      this.sunCheck -= dt;
      if (this.sunCheck <= 0) {
        this.sunCheck = 0.12;
        const c = this.gr.camera.position;
        this.inSun = this.map.collision.clear(c, v1.copy(c).addScaledVector(SUN_DIR, 40), SOLID_SIGHT) ? 1 : 0;
      }
      this.gr.lightViewmodel(this.volume, this.inSun);
    }
    this.trainer.update(this.gr.camera.position, fp && this.state === 'playing' ? t : null);
    this.fx.smoulder(simDt, m.now, this.barrel);
    this.fx.update(simDt, m);
    this.gr.update(simDt);
    if (vista) this.vista.light(this.gr.flashes);
    this.gr.adaptEyes(this.volume, dt);
    const cam = this.gr.camera;
    this.audio.setListener(cam.position, this.camYaw(), this.state === 'menu' || this.mode === 'death' || this.parade.on ? null : t);
    this.playMusic();
    if (this.parade.on) this.parade.heads(cam, this.ceremony.put);
    this.updateUi(dt, fp);
    this.gr.render();
    if (this.burnIn) this.hud.burnIn(this.gr.renderer.domElement);
    this.burnIn = false;
    if (film) this.runReplay(film, dt);
  }

  /** Oglądany gracz właśnie oberwał flashem: najbliższa klatka zostaje w powidoku. */
  private burnIn = false;

  /** Menu ma swój motyw, mecz utwory zgrane z zegarem, a podium, powtórka i tabela wspólny finał. */
  private playMusic(): void {
    const { music, menuMusic } = this.store.data;
    if (this.state === 'menu') this.audio.music(MENU_CUE, menuMusic);
    else if (this.state === 'paused') this.audio.music(null, music);
    else {
      const m = this.state === 'replay' || this.state === 'ended' ? this.real ?? this.match : this.match;
      this.audio.music(cueOf(m, m.human ?? m.me, m.now - this.diedAt), this.state === 'replay' ? music * 0.45 : music);
    }
  }

  private chase = false;
  private readonly orbit = { yaw: 0, pitch: CHASE_PITCH };

  private camYaw(): number {
    const e = this.gr.camera.matrixWorld.elements;
    return Math.atan2(e[8], e[10]);
  }

  private look(mouse: { x: number; y: number }): void {
    if (this.state !== 'playing' || this.parade.on) return;
    if (this.buy.open) {
      this.buy.moveCursor(mouse.x, mouse.y);
      mouse.x = mouse.y = 0;
      return;
    }
    const s = this.store.data;
    if (this.chasing) {
      const k = s.sensitivity * M_YAW * DEG;
      this.orbit.yaw = wrapAngle(this.orbit.yaw - mouse.x * k);
      this.orbit.pitch = clamp(this.orbit.pitch - mouse.y * k, -1.2, 0.5);
      return;
    }
    if (this.mode !== 'play' || !this.match.human?.alive) return;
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
    while (this.acc >= m.step) {
      this.acc -= m.step;
      const cmd = m.humanCmd;
      if (m.human && this.state === 'playing') {
        if (this.mode === 'play') this.input.fill(cmd, !this.buy.open);
        // G albo zmiana broni wciśnięte po śmierci nie mogą zadziałać w następnym życiu.
        else this.input.forget();
        cmd.yaw = this.yaw;
        cmd.pitch = this.pitch;
      } else if (m.human) {
        cmd.forward = cmd.side = 0;
        cmd.attack = cmd.attack2 = cmd.jump = cmd.use = cmd.reload = cmd.crouch = cmd.walk = false;
      }
      m.tick(m.step);
      if (!this.real) this.reel?.update();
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
    m.viewAlpha = this.acc / m.step;
    this.perf.sim = lerp(this.perf.sim, performance.now() - t0, 0.05);
  }

  private updateMode(): void {
    const m = this.match;
    // Powtórka trzyma się swojego bohatera do końca.
    if (m instanceof Replay) return;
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
    const { shots } = this.map;
    const i = Math.floor(this.menuTime / SHOT_TIME) % shots.length;
    const k = smoothstep(-0.25, 1.25, (this.menuTime % SHOT_TIME) / SHOT_TIME);
    const [a, b, la, lb] = shots[i];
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
    this.dipV += (-190 * this.dip - 21 * this.dipV) * Math.min(simDt, 0.03);
    this.dip = clamp(this.dip + this.dipV * Math.min(simDt, 0.03), -0.09, 0.02);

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
    } else if (m instanceof Replay) {
      const l = m.look(alpha);
      this.specYaw = l.yaw;
      this.specPitch = l.pitch;
    } else {
      this.specYaw += wrapAngle(c.yaw - this.specYaw) * (1 - Math.exp(-22 * dt));
      this.specPitch = damp(this.specPitch, c.pitch, 22, dt);
    }
    if (this.chasing) {
      this.chaseCamera(c, alpha);
      return;
    }
    const p = c.arms.punch;
    this.jolt *= Math.exp(-VIEW_JOLT_DECAY * simDt);
    this.joltSeen = damp(this.joltSeen, this.jolt, 60, simDt);
    this.camPunch.yaw = damp(this.camPunch.yaw, p.yaw * VIEW_SHARE, 60, simDt);
    this.camPunch.pitch = damp(this.camPunch.pitch - this.joltSeen, p.pitch * VIEW_SHARE, 60, simDt) + this.joltSeen;
    const g = activeGun(c);
    const level = c.arms.zoom > 0 && g ? (GUNS[g.id].zoom?.levels[c.arms.zoom - 1] ?? s.fov) : s.fov;
    // Celownik optyczny karabinu przybliża płynnie, luneta snajperska od razu.
    this.fov = g && GUNS[g.id].zoom?.optic === 'sight' ? damp(this.fov, level, 32, dt) : level;
    this.gr.setFov(this.fov);
    const h = lerp(c.prevHeight, c.body.height, alpha);
    cam.position.lerpVectors(c.prevPos, c.body.pos, alpha);
    cam.position.y += h - EYE_BELOW_TOP - this.stepOff + this.dip;
    if (own) cam.position.add(m.viewOffset);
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

  /** Zza pleców obserwowanego: mysz obraca widok wokół niego, a ściana przysuwa kamerę. */
  private chaseCamera(c: Combatant, alpha: number): void {
    const cam = this.gr.camera;
    this.gr.setFov(this.store.data.fov);
    const yaw = this.specYaw + this.orbit.yaw;
    const pitch = clamp(this.specPitch * 0.5 + this.orbit.pitch, -1.3, 0.6);
    const head = v1.lerpVectors(c.prevPos, c.body.pos, alpha);
    head.y += lerp(c.prevHeight, c.body.height, alpha) - 0.05 - this.stepOff;
    const flat = Math.cos(pitch);
    const want = v2.set(head.x + Math.sin(yaw) * flat * CHASE_DIST, head.y - Math.sin(pitch) * CHASE_DIST + 0.25, head.z + Math.cos(yaw) * flat * CHASE_DIST);
    this.map.collision.raycast(head, want, SOLID_PLAYER, trace);
    if (trace.fraction < 1) want.lerpVectors(head, want, Math.max(0.05, trace.fraction - 0.1));
    cam.position.copy(want);
    cam.rotation.set(pitch, yaw, 0, 'YXZ');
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

  /** Ile zabójstw pokazać na liczniku trzymanej broni; null, gdy to cudza sztuka (podniesiona albo podglądana). */
  private ownKills(c: Combatant): number | null {
    const g = activeGun(c), l = c.loadout;
    return g && c === this.match.human && g.skin === (l.guns[g.id] ?? 0) && g.tune === l.tune[g.id] ? this.profile.data.guns[g.id] ?? 0 : null;
  }

  private drawWorld(alpha: number, dt: number): void {
    const m = this.match;
    const ch = this.chars;
    ch.begin();
    this.contact.begin();
    if (this.state === 'menu' && this.vista.on) {
      this.vista.draw(ch, dt, (c, pos) => this.shade(c, pos));
      ch.end();
      this.contact.end();
      return;
    }
    if (this.parade.on) {
      this.parade.draw(ch, m.now, dt, (c, pos) => this.shade(c, pos));
      ch.end();
      this.contact.end();
      return;
    }
    const hide = this.state !== 'menu' && this.mode !== 'death' && !this.chasing ? this.target : null;
    for (const c of m.combatants) {
      if (c === hide && c.alive) continue;
      // Wróg, który jeszcze nie wszedł na mapę.
      if (!c.alive && c.body.pos.y < -20) continue;
      v1.lerpVectors(c.prevPos, c.body.pos, alpha);
      ch.draw(c, v1, lerp(c.prevHeight, c.body.height, alpha), m.now, dt);
      this.shade(c, v1);
      // Znacznik nad kolegą z drużyny — łatwo odróżnić swoich od wrogów.
      if (m.human && c.team === m.human.team && c.alive && this.state !== 'menu') {
        const d = v1.distanceTo(this.gr.camera.position);
        if (d < 90 && !(this.chasing && c === this.target)) ch.putMarker(v2.copy(v1).setY(v1.y + c.body.height + 0.34), c.team === 'T' ? 0xf0b04a : 0x7fb9ee, 0, d);
      }
    }
    for (let i = this.points.length - 1; i >= 0; i--) {
      const p = this.points[i];
      if (m.now > p.until) this.points.splice(i, 1);
      else ch.putMarker(v1.copy(p.pos).setY(p.pos.y + 0.3), p.enemy ? 0xff5a48 : 0xffe27a, Math.abs(Math.sin(m.now * 4)) * 0.12, p.pos.distanceTo(this.gr.camera.position));
    }
    for (const d of m.drops) {
      // W locie broń koziołkuje; obrót zależy od wysokości, więc zawsze kończy na płasko.
      const high = d.resting ? 0 : Math.max(0, d.pos.y - this.map.groundAt(d.pos.x, d.pos.z) - 0.06);
      q1.setFromAxisAngle(UP, d.yaw + high * 1.1);
      q1.multiply(q2.setFromAxisAngle(FWD, Math.PI / 2 + high * 2.6));
      ch.putWeapon(d.item, m4.compose(v1.copy(d.pos).setY(d.pos.y - 0.025), q1, ONE), d.gun ?? undefined);
      this.hearDrop(d, dt);
      if (high < 0.3) this.contact.add(v1.setY(d.pos.y - 0.04), 0.4, 0.4);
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
      this.contact.add(b.pos, 0.26, 0.55);
    }
    ch.end();
    this.contact.end();
  }

  /** Cień pod postacią: szeroki i słaby pod tułowiem, mały i mocny pod każdą stopą. W skoku znika. */
  private shade(c: Combatant, pos: Vector3): void {
    const n = this.chars.touches(c, pos, soles);
    if (!c.alive) {
      const p = soles[0];
      const g = this.map.groundAt(p.x, p.z);
      p.y = p.y - g < 0.6 ? g : p.y - 0.15;
      this.contact.add(p, 0.75, 0.42);
      return;
    }
    const k = c.body.onGround ? 1 : 0;
    this.contact.add(pos, 0.62, 0.4 * k);
    for (let i = 0; i < n; i++) {
      const lift = soles[i].y - pos.y - 0.1;
      this.contact.add(soles[i].setY(pos.y), 0.21, 0.62 * k * Math.max(0, 1 - Math.abs(lift) / 0.2));
    }
  }

  /** Broń uderzająca o ziemię: opadała, a w tej klatce się zatrzymała. */
  private hearDrop(d: Drop, dt: number): void {
    if (d.resting) return void this.airborne.delete(d.id);
    const was = this.airborne.get(d.id);
    if (!was) return void this.airborne.set(d.id, { y: d.pos.y, fall: 0 });
    if (dt <= 0) return;
    const fall = (was.y - d.pos.y) / dt;
    if (was.fall > 1.4 && fall < was.fall * 0.4) this.audio.dropped(d.pos, d.item);
    // Wygładzenie: sieć i stały krok symulacji podają wysokość skokami.
    was.fall += (fall - was.fall) * 0.5;
    was.y = d.pos.y;
  }

  // --- interfejs ---------------------------------------------------------------------

  private aimed: Combatant | null = null;
  private aimAt = 0;
  /** Kto stoi pod celownikiem. Dziesięć sprawdzeń na sekundę wystarczy do pokazania imienia. */
  private lookFor(who: Combatant): Combatant | null {
    const t = performance.now();
    if (t < this.aimAt) return this.aimed;
    this.aimAt = t + 100;
    this.aimed = null;
    const m = this.match;
    if (blindness(who, m.now) > 0.3) return null;
    const from = eyePos(who, v1);
    const d = dirFromAngles(this.specYaw, this.specPitch, v2);
    let best = Infinity;
    for (const c of m.combatants) {
      if (c === who || !c.alive) continue;
      const hit = rayCombatant(from, d, c, 0.05);
      if (hit && hit.t < best) {
        best = hit.t;
        this.aimed = c;
      }
    }
    if (this.aimed) {
      const to = v3.copy(from).addScaledVector(d, best);
      if (best > 60 || !m.map.collision.clear(from, to, SOLID_SIGHT) || m.grenades.smokeBlocks(from, to)) this.aimed = null;
    }
    return this.aimed;
  }

  private updateUi(dt: number, fp: boolean): void {
    const m = this.match;
    const film = this.state === 'replay';
    const inGame = this.state === 'playing' || this.state === 'paused' || film;
    this.hud.root.classList.toggle('on', (this.state === 'playing' && !this.parade.on) || film);
    const board = this.state === 'playing' && !this.parade.on && (this.input.held('score') || m.halfBreak);
    if (inGame) {
      const c = this.target;
      const inacc = c ? currentInaccuracy(c) : 0;
      const focal = window.innerHeight / 2 / Math.tan((this.gr.camera.fov * DEG) / 2);
      const punch = c?.arms.punch ?? this.camPunch;
      this.hud.update(
        {
          aimed: fp && c && !film ? this.lookFor(c) : null,
          target: c, camYaw: this.camYaw(), camX: this.gr.camera.position.x, camZ: this.gr.camera.position.z,
          spreadPx: Math.tan(inacc) * focal, recoilX: (punch.yaw - this.camPunch.yaw) * DEG * focal, recoilY: (this.camPunch.pitch - punch.pitch) * DEG * focal, mode: this.mode, chase: this.chasing, scoped: fp && c !== null && c.arms.zoom > 0, smokeInside: m.grenades.smokeDensityAt(this.gr.camera.position) * SMOKE_VEIL * (1 - 0.8 * m.grenades.smokePocketAt(this.gr.camera.position)), fps: this.fps, buyOpen: this.buy.open, board,
          covered: this.buy.open || board || this.state === 'paused',
        },
        dt,
      );
    }
    if (this.buy.open) {
      if (!m.human || !m.canBuy(m.human)) this.closeBuy();
      else {
        this.buy.refresh();
        this.model.open = true;
        this.model.update(m.human, this.buy.held, dt);
      }
    }
    this.board.update(m, board);
  }
}

const v1 = new Vector3();
const soles = [new Vector3(), new Vector3()];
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
