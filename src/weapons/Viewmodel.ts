/** Broń i ręce w pierwszej osobie: proceduralne animacje na sprężynach i osiach czasu, dłonie trzymane przez szkielet. */
import { AdditiveBlending, BufferAttribute, BufferGeometry, Color, Euler, Group, Mesh, MeshBasicMaterial, Quaternion, Vector3, type Object3D, type Scene } from 'three';
import { DEG, clamp, damp, lerp, smoothstep } from '../engine/math';
import type { Team } from '../map/MapData';
import { createPuffTexture } from '../map/Textures';
import { heldGun, type Combatant } from '../state/Combatant';
import { ALL_MODELS, hasCounter, isKnifeModel, modelOf, type ModelId } from './Skins';
import { DRAW_OTHER, GUNS, isGun, isNade, type GunDef } from './WeaponDefs';
import { createWeaponModel, placeGroup, weaponHands, type WeaponModel } from './WeaponModels';
import { inspectPose, type Pose6 } from './InspectMoves';
import { KnifeMoves } from './KnifeMoves';
import { feedBelt, rackBelt, reloadBelt, setBelt } from './BeltReload';
import type { HandSet, Placed } from './models/Grips';
import type { ReloadStyle } from './models/Spec';
import { Revolver, Twin, mirrorHand, pairSide, poseGun, reloadPair, reloadSlap, reloadSpare, seatRounds, showPair, taserLights, toggleMove, type Stage } from './SidearmMoves';
import { HandRig, OPEN, RELAXED, clonePose, mixPose, useGloves, type HandPose } from './models/Hands';
import { CodeScreen } from './models/CodeScreen';
import { Counter } from './models/Counter';
import { CODE, KEY_AT, KEY_GAP, keyCell } from './PlantCode';
import { gunPaint } from './models/Materials';
import { paintLayer } from './models/Paints';

/** Barwy rękawów i rękawic — dla modeli postaci. */
export const SLEEVES: Record<Team, { sleeve: number; glove: number }> = {
  CT: { sleeve: 0x2a2f3a, glove: 0x33373e },
  T: { sleeve: 0x565340, glove: 0x75664c },
};

export interface Loaded {
  id: ModelId;
  model: WeaponModel;
  hands: HandSet;
  root: Group;
  /** Części ruchome oraz wszystko poza szkłem — gotowe listy, żeby nie tworzyć ich co klatkę. */
  moving: Group[];
  solid: Group[];
  /** Druga sztuka w lewej dłoni i odbicie chwytu dla niej. */
  twin: Twin | null;
  twinHand: Placed | null;
}

/** Sprężyna z tłumieniem krytycznym albo lżejszym; podkroki dają stabilność przy niskim FPS. */
export class Spring {
  v = 0;
  x = 0;
  constructor(private readonly k: number, private readonly c: number) {}
  kick(a: number): void {
    this.v += a;
  }
  step(dt: number, target = 0): number {
    const n = Math.max(1, Math.ceil(dt / 0.006));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += (this.k * (target - this.x) - this.c * this.v) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

/** Bieżące ułożenie dłoni; mieszane w miejscu, bez przydziałów pamięci. */
export class Grip {
  readonly pos = new Vector3();
  readonly quat = new Quaternion();
  readonly pose: HandPose = clonePose(RELAXED);

  set(p: Placed): void {
    this.toward(p, 1);
  }
  /** Miesza w stronę `p`; `part` to ruchoma część broni, za którą dłoń ma podążać. */
  toward(p: Placed, w: number, part?: Object3D): void {
    if (w <= 0) return;
    p1.copy(p.pos);
    q1.copy(p.quat);
    if (part) {
      p1.applyQuaternion(part.quaternion).add(part.position);
      q1.premultiply(part.quaternion);
    }
    this.pos.lerp(p1, w);
    this.quat.slerp(q1, w);
    mixPose(this.pose, p.pose, w, this.pose);
  }
  curl(p: HandPose, w: number): void {
    if (w > 0) mixPose(this.pose, p, w, this.pose);
  }
  apply(rig: HandRig, gun: Object3D, elbow: Vector3): void {
    rig.group.position.copy(this.pos).applyQuaternion(gun.quaternion).add(gun.position);
    rig.group.quaternion.copy(gun.quaternion).multiply(this.quat);
    rig.setPose(this.pose);
    rig.aimArm(elbow);
  }
}
const p1 = new Vector3();
const q1 = new Quaternion();
const e1 = new Euler();

type Rest = { pos: [number, number, number]; rot: [number, number, number] };
const REST: Record<string, Rest> = {
  rifle: { pos: [0.104, -0.114, -0.305], rot: [0.014, 0.022, 0] },
  sniper: { pos: [0.106, -0.128, -0.305], rot: [0.014, 0.022, 0] },
  shotgun: { pos: [0.106, -0.114, -0.3], rot: [0.014, 0.022, 0] },
  smg: { pos: [0.102, -0.114, -0.335], rot: [0.014, 0.03, 0] },
  pistol: { pos: [0.08, -0.098, -0.42], rot: [0.02, 0.035, 0] },
  mg: { pos: [0.108, -0.122, -0.31], rot: [0.014, 0.022, 0] },
  taser: { pos: [0.08, -0.098, -0.42], rot: [0.02, 0.035, 0] },
  pair: { pos: [0, -0.104, -0.4], rot: [0.02, 0, 0] },
  // Ustawienie każdego noża podaje `KnifeMoves`.
  knife: { pos: [0, 0, 0], rot: [0, 0, 0] },
  nade: { pos: [0.115, -0.118, -0.42], rot: [0.05, 0.12, -0.1] },
  c4: { pos: [0.03, -0.15, -0.46], rot: [0.66, 0, 0] },
};
/** Ciężar broni względem karabinu: cięższa mocniej zostaje za ruchem ręki i wolniej się uspokaja. */
const HEFT: Record<string, number> = { rifle: 1, sniper: 1.3, shotgun: 1.1, smg: 0.85, pistol: 0.7, mg: 1.45, taser: 0.65, knife: 0.6, nade: 0.6, c4: 1 };
/** Położenie broni na ekranie do wyboru w ustawieniach (przesunięcie w metrach). */
export type ViewmodelPos = 'desktop' | 'couch' | 'classic';
const PLACES: Record<ViewmodelPos, [number, number, number]> = { desktop: [0, 0, 0], couch: [-0.03, -0.012, 0.01], classic: [-0.012, -0.022, -0.035] };
/** Odchyłki pojedynczych broni od ustawienia dla rodzaju. */
const TWEAK: Partial<Record<ModelId, [number, number, number]>> = {
  famas: [0.006, -0.02, -0.09],
  aug: [0.004, -0.012, -0.08],
  mag7: [0, 0, -0.05],
  sawedoff: [0, 0, -0.05],
  m4a1s: [0, -0.01, -0.015],
  awp: [0, -0.005, 0],
  p90: [0.004, -0.016, -0.05],
  ump45: [0, -0.008, -0.03],
  mac10: [0, 0.004, -0.02],
  mp9: [0, 0, -0.02],
  usp: [0, 0, 0.02],
  tec9: [0, 0.004, 0],
  p2000: [0, 0, 0.01],
  r8: [0.002, -0.004, -0.01],
  zeus: [0, 0.002, 0.03],
  mp5sd: [0, 0, 0.02],
  bizon: [0, 0, 0.02],
  molotov: [0, -0.02, 0],
};

/** Odrzut modelu: cofnięcie [m], podbicie [rad], przechył [rad]. */
const KICK: Partial<Record<ModelId, [number, number, number]>> = {
  ak47: [0.026, 0.03, 0.022], m4a4: [0.02, 0.021, 0.014], m4a1s: [0.017, 0.016, 0.01], galil: [0.022, 0.024, 0.016], famas: [0.019, 0.02, 0.014],
  mac10: [0.015, 0.024, 0.024], mp9: [0.011, 0.015, 0.012], ump45: [0.017, 0.02, 0.014], p90: [0.011, 0.012, 0.01],
  glock: [0.02, 0.07, 0.014], usp: [0.018, 0.055, 0.012], p250: [0.024, 0.085, 0.016], tec9: [0.022, 0.06, 0.02], fiveseven: [0.02, 0.06, 0.014], deagle: [0.042, 0.19, 0.04],
  m249: [0.022, 0.017, 0.022], negev: [0.018, 0.013, 0.02], sg553: [0.022, 0.022, 0.016], aug: [0.019, 0.018, 0.012],
  g3sg1: [0.034, 0.055, 0.024], scar20: [0.036, 0.05, 0.022], xm1014: [0.045, 0.085, 0.034], mag7: [0.055, 0.125, 0.045], sawedoff: [0.062, 0.16, 0.055],
  p2000: [0.019, 0.06, 0.012], dualies: [0.024, 0.085, 0.018], cz75: [0.018, 0.05, 0.022], r8: [0.046, 0.23, 0.05], zeus: [0.008, 0.028, 0.01],
  mp7: [0.011, 0.014, 0.012], mp5sd: [0.0095, 0.011, 0.008], bizon: [0.012, 0.015, 0.012],
  nova: [0.055, 0.12, 0.04], ssg08: [0.04, 0.085, 0.03], awp: [0.05, 0.11, 0.04],
};

/** Magazynek za chwytem albo w nim: o ile dodatkowo unieść, odsunąć, zadrzeć i przechylić broń, żeby wymiana była w kadrze. */
const SHOW: Partial<Record<ModelId, [up: number, away: number, pitch: number, roll: number]>> = {
  aug: [0.075, 0.13, 0.3, 0.3],
  mag7: [0.035, 0.05, 0.14, 0.12],
};

/** 0→1 między a i b, potem 1→0 między c i d. */
const bump = (t: number, a: number, b: number, c: number, d: number): number => smoothstep(a, b, t) * (1 - smoothstep(c, d, t));
/** Łokcie w układzie kamery: przedramiona wchodzą w kadr z dołu i z boków. */
const ELBOW_R = new Vector3(0.2, -0.36, -0.06);
const ELBOW_L = new Vector3(-0.055, -0.42, -0.2);
const ELBOW_L_PISTOL = new Vector3(-0.09, -0.5, -0.27);
const ELBOW_R_PISTOL = new Vector3(0.2, -0.46, -0.16);
const ELBOW_PAIR_R = new Vector3(0.26, -0.44, -0.1);
const ELBOW_PAIR_L = new Vector3(-0.26, -0.44, -0.1);

/** Czas przełożenia broni do drugiej ręki (s). */
const HAND_SWAP = 0.34;

const POINT: HandPose = { f: [[24, 26, 14, 2], [66, 82, 44, 0], [72, 84, 44, -2], [76, 84, 44, -4]], t: [10, 20, 30, 30] };

export class Viewmodel {
  /** Pozycje spoczynkowe — wystawione, żeby dało się je stroić z konsoli. */
  readonly rest = REST;
  readonly root = new Group();
  readonly knives = new KnifeMoves();
  private readonly counter = new Counter();
  private readonly code = new CodeScreen();
  private readonly cache = new Map<ModelId, Loaded>();
  private current: Loaded | null = null;
  private team: Team | null = null;
  private gloves = 0;
  private right: HandRig | null = null;
  private left: HandRig | null = null;
  private readonly rh = new Grip();
  private readonly lh = new Grip();
  private readonly flash: Mesh<BufferGeometry, MeshBasicMaterial>;
  private flashUntil = 0;

  private readonly kickZ = new Spring(850, 52);
  private readonly kickR = new Spring(620, 42);
  private readonly kickRoll = new Spring(520, 30);
  private readonly dip = new Spring(190, 17);
  private readonly jolt = new Spring(700, 34);
  private readonly swayX = new Spring(120, 14);
  private readonly swayY = new Spring(120, 14);
  /** Bezwładność przy ruszaniu i hamowaniu: w bok i w głąb. */
  private readonly lagX = new Spring(130, 14);
  private readonly lagZ = new Spring(130, 14);
  private readonly lastVel = { x: 0, z: 0 };
  /** Luz magazynka i rączki po strzale. */
  private readonly rattle = new Spring(7200, 44);
  private breath = 0;
  /** Zadyszka po biegu: rośnie i opada przez kilka sekund. */
  private effort = 0;
  private readonly tilt = new Spring(70, 14);
  private readonly elbow = new Vector3();
  private bobPhase = 0;
  private bobAmp = 0;
  private lastShots = -1;
  private shotAt = -10;
  /** Przeładowanie łożem po ostatnim naboju wciśniętym do strzelby. */
  private rackAt = -10;
  private wasLoading = false;
  private side = 1;

  private inspectAt = -10;
  private crouch = 0;
  private air = 0;
  private lower = 0;
  private loading = 0;
  private lastReload = 0;
  private lastT = 0;
  private wasEmpty = false;
  private fullDraw = false;
  private lastDraw = -1;
  /** Egzemplarze broni, które już raz przeładowano przy dobyciu. */
  private readonly deployed = new WeakSet<object>();
  private time = 0;
  private readonly stage: Stage = { lh: this.lh, rh: this.rh, jolt: this.jolt, empty: false, passed: (at, t) => this.passed(at, t) };
  private readonly revolver = new Revolver();
  private arms: Combatant['arms'] | null = null;
  private modeAt = -10;
  private reloadT = 0;
  /** W której ręce jest broń: 1 = prawa, −1 = lewa. Lewa to lustro całego układu. */
  hand: 1 | -1 = 1;
  private nextHand: 1 | -1 = 1;
  private handAt = -10;
  private readonly spot = new Vector3();

  constructor(scene: Scene) {
    scene.add(this.root);
    this.flash = new Mesh(flashGeometry(), new MeshBasicMaterial({ map: createPuffTexture('flash'), transparent: true, blending: AdditiveBlending, depthWrite: false, side: 2 }));
    this.flash.visible = false;
    this.flash.frustumCulled = false;
    this.flash.renderOrder = 5;
    this.root.add(this.flash);
  }

  /** Przesuwa ręce razem z bronią zgodnie z ustawieniem gracza. */
  place(pos: ViewmodelPos): void {
    this.spot.fromArray(PLACES[pos]);
  }

  /** Przekłada broń do drugiej ręki: schodzi z kadru i wraca z drugiej strony. */
  switchHand(hand: 1 | -1): void {
    if (hand === this.nextHand) return;
    this.nextHand = hand;
    this.handAt = this.time;
  }

  private mirror(now: number): void {
    const t = (now - this.handAt) / HAND_SWAP;
    if (this.hand !== this.nextHand && (t > 0.5 || t < 0)) {
      this.hand = this.nextHand;
      this.counter.mirror(this.hand);
      this.code.mirror(this.hand);
    }
    const { root, spot, hand } = this;
    root.scale.x = hand;
    root.position.set(spot.x * hand, spot.y - (t > 0 && t < 1 ? Math.sin(Math.PI * t) * 0.3 : 0), spot.z);
  }

  private setTeam(team: Team, gloves = 0): void {
    if (this.team === team && this.gloves === gloves) return;
    this.team = team;
    this.gloves = gloves;
    if (this.right && this.left) {
      this.right.setTeam(team, gloves);
      this.left.setTeam(team, gloves);
      return;
    }
    this.right = new HandRig(1, team, gloves);
    this.left = new HandRig(-1, team, gloves);
    this.root.add(this.right.group, this.left.group);
  }

  private load(id: ModelId): Loaded {
    let l = this.cache.get(id);
    if (!l) {
      const model = createWeaponModel(id);
      const root = new Group();
      root.rotation.order = 'YXZ';
      for (const g of [model.body, model.mag, model.slide, model.extra, model.glass]) if (g.children.length) root.add(g);
      root.traverse((o) => {
        o.castShadow = o.receiveShadow = !model.glass.children.includes(o);
      });
      for (const g of model.aux) root.add(g);
      if (model.reload === 'revolver') seatRounds(model);
      const hands = weaponHands(id);
      const twin = model.twin ? new Twin(model, new Spring(850, 52), new Spring(620, 42), new Spring(520, 30)) : null;
      // Ekranik paralizatora ma stałe miejsce; pozostałe części wracają do zera co klatkę.
      const moving = model.screen ? [model.mag] : [model.mag, model.slide, model.extra];
      l = { id, model, hands, root, moving, solid: [model.body, model.mag, model.slide, model.extra], twin, twinHand: twin && mirrorHand(hands.right) };
      this.cache.set(id, l);
    }
    return l;
  }

  /** Buduje wszystkie modele z góry, żeby pierwsza zmiana broni nie przycięła gry. */
  preload(): void {
    this.setTeam('T');
    this.setTeam('CT');
    // Licznik czeka przy rękach, żeby jego shader powstał razem z pozostałymi.
    this.root.add(this.counter.group);
    for (const id of ALL_MODELS) {
      const l = this.load(id);
      l.root.visible = false;
      this.root.add(l.root);
      if (l.twin) {
        l.twin.root.visible = false;
        this.root.add(l.twin.root);
      }
    }
  }

  /**
   * Po rozgrzewce shaderów w scenie zostaje tylko broń w rękach: three co klatkę przelicza położenia także niewidocznych części,
   * a wszystkich modeli jest ponad pięćdziesiąt.
   */
  settle(): void {
    for (const l of this.cache.values()) {
      if (l === this.current) continue;
      l.root.removeFromParent();
      l.twin?.root.removeFromParent();
    }
  }

  inspect(): void {
    const len = this.current && isKnifeModel(this.current.id) ? this.knives.inspectLength(this.current.id) : INSPECT;
    if (this.time - this.inspectAt > len * 0.85) this.inspectAt = this.time;
  }
  land(speed: number): void {
    this.dip.kick(-Math.min(0.75, speed * 0.085));
  }
  jump(): void {
    this.dip.kick(-0.24);
  }

  /** Przełączenie trybu ognia. */
  toggle(): void {
    this.modeAt = this.time;
    this.inspectAt = -10;
  }

  /** Układ broni, która właśnie strzela: zdarzenie strzału przychodzi, zanim licznik strzałów wzrośnie. */
  private firing(): Group {
    const c = this.current!;
    // Przy podglądzie gracza z sieci licznik bywa już zwiększony, zanim zagra zdarzenie.
    const n = this.arms?.shots ?? 0;
    return c.twin && pairSide(n > this.lastShots ? n - 1 : n) < 0 ? c.twin.root : c.root;
  }

  /** Pozycja wylotu lufy w układzie kamery (punkt startu smugaczy). */
  muzzle(out: Vector3): Vector3 {
    if (!this.current) return out.set(0.1, -0.1, -0.6);
    return out.copy(this.current.model.muzzle).applyMatrix4(this.firing().matrix).applyMatrix4(this.root.matrix);
  }
  ejectPort(out: Vector3): Vector3 {
    if (!this.current) return out.set(0.1, -0.1, -0.3);
    return out.copy(this.current.model.eject).applyMatrix4(this.firing().matrix).applyMatrix4(this.root.matrix);
  }

  /** `kills` to liczba na liczniku broni albo null, gdy to nie jest sztuka gracza. */
  update(c: Combatant, now: number, dt: number, mouse: { x: number; y: number }, viewPunch: { yaw: number; pitch: number }, kills: number | null = null): void {
    this.time = now;
    this.mirror(now);
    this.setTeam(c.team, c.loadout.gloves);
    const a = (this.arms = c.arms);
    const id = a.active;
    const look = modelOf(id, c.loadout);
    if (this.current?.id !== look) this.equip(look, a.shots);
    const cur = this.current!;
    const { model, hands, root } = cur;
    const gun = isGun(id) ? GUNS[id] : null;
    const kind = gun ? gun.kind : isNade(id) ? 'nade' : id;
    const pistol = kind === 'pistol' || kind === 'taser';
    const { twin } = cur;
    const rest = REST[twin ? 'pair' : kind];
    const held = heldGun(a, id);
    if (id === 'knife') gunPaint.set(paintLayer(c.loadout.knifeSkin), model.extent, true, c.loadout.tune.knife);
    else gunPaint.set(paintLayer(held?.skin ?? 0), model.extent, false, held?.tune);
    useGloves(this.gloves);
    if (held && hasCounter(held.tune)) this.counter.mount(held.id, model, kills);
    else this.counter.group.visible = false;
    if (id === 'c4') this.code.mount(model.body, c.planting);
    if (a.drawStart !== this.lastDraw) {
      this.lastDraw = a.drawStart;
      this.inspectAt = -10;
      this.fullDraw = held !== null && !this.deployed.has(held);
      if (held) this.deployed.add(held);
    }
    const pos = root.position;
    pos.set(rest.pos[0], rest.pos[1], rest.pos[2]);
    const tweak = TWEAK[id];
    if (tweak) pos.set(pos.x + tweak[0], pos.y + tweak[1], pos.z + tweak[2]);
    const rot = e1.set(rest.rot[0], rest.rot[1], rest.rot[2], 'YXZ');
    this.root.visible = a.zoom === 0;

    this.carry(c, HEFT[kind], now, dt, mouse, pos, rot);
    this.shoot(cur, gun, a.shots, now, a.zoom);
    this.kickZ.step(dt);
    this.kickR.step(dt);
    this.kickRoll.step(dt);
    if (!twin) {
      pos.z += this.kickZ.x;
      pos.y -= this.kickZ.x * 0.12;
      rot.x += this.kickR.x;
      rot.z += this.kickRoll.x;
    }
    // Lufa idzie za torem kul tylko częściowo, żeby broń nie weszła na celownik.
    rot.x += clamp((a.punch.pitch - viewPunch.pitch) * DEG * 0.4, -0.03, 0.03);
    rot.y -= clamp((a.punch.yaw - viewPunch.yaw) * DEG * 0.4, -0.03, 0.03) * this.hand;
    const j = this.jolt.step(dt);
    pos.y += j * 0.35;
    rot.x += j;

    // --- ułożenie wyjściowe części i dłoni ---
    for (const g of cur.moving) {
      g.position.set(0, 0, 0);
      g.rotation.set(0, 0, 0);
    }
    model.mag.visible = model.reload !== 'shell';
    model.body.visible = model.slide.visible = model.extra.visible = true;
    for (const g of model.aux) g.visible = false;
    if (model.auxAt) {
      // Zapasowy magazynek wisi pod lufą, dopóki jest w nim amunicja.
      placeGroup(model.aux[0], model.auxAt);
      model.aux[0].visible = held !== null && held.reserve > 0;
    }
    const loose = this.rattle.step(dt);
    if (LOOSE_MAG.has(model.reload) && a.reloadEnd === 0) {
      model.mag.position.y = loose;
      model.mag.rotation.x = loose * 4;
      model.extra.position.z = Math.abs(loose) * 0.8;
    }
    const { rh, lh } = this;
    rh.set(hands.right);
    const since = now - this.shotAt;
    if (gun) rh.curl(hands.fire, bump(since, 0, 0.02, 0.05, 0.13));
    let showLeft = hands.left !== null;
    lh.set(hands.left ?? hands.mag ?? hands.handle ?? hands.right);
    this.elbow.copy(pistol ? ELBOW_L_PISTOL : ELBOW_L);

    // --- zamek po strzale ---
    const { action } = model;
    const locked = held !== null && held.ammo === 0 && (model.reload === 'pistol' || model.reload === 'ar' || model.reload === 'shell');
    if (gun && model.belt) {
      setBelt(model, held?.ammo ?? 0);
      feedBelt(model, since, 50 / gun.rpm);
    } else if (gun && model.reload === 'revolver') this.revolver.update(this.stage, cur, a, gun.windup ?? 0.2, now, since, dt, pos, rot);
    else if (gun && action === 'auto' && !OWN_SLIDE.has(model.reload)) {
      const cycle = Math.min(0.085, 50 / gun.rpm);
      const k = since < cycle ? (since < cycle * 0.35 ? since / (cycle * 0.35) : 1 - (since - cycle * 0.35) / (cycle * 0.65)) : 0;
      model.slide.position.z = model.travel * (locked ? 0.92 : k);
    } else if (gun && a.reloadEnd === 0) {
      if (action === 'bolt') this.boltCycle(cur, (since - 0.24) / (id === 'awp' ? 1.08 : 0.92), pos, rot);
      else if (action === 'pump') this.pump(cur, (Math.min(since - 0.13, now - this.rackAt)) / 0.5, pos, rot);
    }
    toggleMove(this.stage, now - this.modeAt, pos, rot);

    if (id !== 'knife') this.draw(cur, gun, (now - a.drawStart) / ((gun ? gun.draw : DRAW_OTHER) * 0.92), pos, rot);

    // --- przeładowanie ---
    const reloading = gun !== null && a.reloadEnd > 0;
    if (gun && this.wasLoading && !reloading && model.reload === 'shell' && (held?.ammo === gun.mag || held?.reserve === 0)) this.rackAt = now + 0.09;
    this.wasLoading = reloading;
    this.loading = damp(this.loading, reloading ? 1 : 0, reloading ? 11 : 9, dt);
    if (gun && (reloading || (model.reload === 'shell' && this.loading > 0.004))) {
      // Zmiana tempa przesuwa początek i koniec razem, a nowe przeładowanie zaczyna od zera.
      const begun = reloading && a.reloadStart !== this.lastReload;
      if (begun) this.lastReload = a.reloadStart;
      if (begun && (now - a.reloadStart) / (a.reloadEnd - a.reloadStart) < Math.max(0.05, this.lastT - 0.1)) {
        this.lastT = 0;
        this.wasEmpty = this.stage.empty = held?.ammo === 0;
        this.inspectAt = -10;
      }
      const t = reloading ? clamp((now - a.reloadStart) / (a.reloadEnd - a.reloadStart), 0, 1) : 1;
      if (model.reload === 'shell') this.loadShell(cur, t, reloading, pos, rot);
      else if (model.reload === 'revolver') this.revolver.reload(this.stage, cur, t, a.reloadEnd - a.reloadStart, pos, rot);
      else if (model.reload === 'mp5') reloadSlap(this.stage, cur, t, pos, rot);
      else if (model.auxAt) reloadSpare(this.stage, cur, t, pos, rot);
      else if (model.reload === 'pistol') this.reloadPistol(cur, t, pos, rot);
      else if (model.belt) reloadBelt({ model, hands, lh, rh, pos, rot }, t, (at) => this.passed(at, t), (k) => this.jolt.kick(k));
      else if (twin) this.reloadT = t;
      else this.reloadLong(cur, t, pos, rot);
      if (!twin) this.lastT = t;
    }

    if (isNade(id)) showLeft = this.nade(cur, a, now, pos, rot);
    else if (id === 'c4' && c.planting > 0) this.plant(c.planting, pos, rot);

    this.lower = damp(this.lower, c.defusing > 0 ? 1 : 0, 12, dt);
    pos.y -= this.lower * 0.26;
    rot.x -= this.lower * 0.5;

    const seen = (now - this.inspectAt) / INSPECT;
    if (id === 'knife') {
      if (a.knifeSwing > this.inspectAt) this.inspectAt = -10;
      this.knives.apply(look, model, root, p1.copy(pos), rot, rh.pose, now, a.drawStart, a.knifeSwing, a.knifeStab, this.inspectAt);
    } else if (a.reloadEnd === 0 && !twin) this.show(cur, seen, pos, rot);
    if (model.screen && held && gun) {
      const spark = this.shotAt > 0 && since < 0.2 ? 1 : held.ammo > 0 && seen > 0.3 && seen < 0.4 ? 1 : 0;
      taserLights(model, held.ammo > 0, 1 - (a.taserAt - now) / (gun.recharge ?? 30), spark, now);
    }

    if (id !== 'knife') root.rotation.copy(rot);
    if (twin) this.pair(cur, twin, held?.ammo ?? 1, a.reloadEnd > 0, seen, since, dt);
    root.updateMatrix();
    this.root.updateMatrix();
    rh.apply(this.right!, root, id === 'knife' ? this.knives.elbow : twin ? ELBOW_PAIR_R : pistol ? ELBOW_R_PISTOL : ELBOW_R);
    this.left!.group.visible = showLeft || twin !== null;
    if (twin) lh.apply(this.left!, twin.root, ELBOW_PAIR_L);
    else if (showLeft) lh.apply(this.left!, root, this.elbow);

    this.flash.visible = now < this.flashUntil && a.zoom === 0;
    if (this.flash.visible) {
      const from = twin && pairSide(a.shots) > 0 ? twin.root : root;
      this.flash.position.copy(model.muzzle).applyMatrix4(from.matrix);
      this.flash.quaternion.copy(from.quaternion).multiply(q1.setFromAxisAngle(AZ, this.flash.userData.roll as number));
    }
  }

  /** Para pistoletów: wspólny ruch z `root` rozkłada się na dwie sztuki, każda z własnym odrzutem i zamkiem. */
  private pair(cur: Loaded, twin: Twin, ammo: number, reloading: boolean, seen: number, since: number, dt: number): void {
    const { model, root } = cur;
    twin.step(dt);
    p2.copy(root.position);
    e2.copy(root.rotation);
    const last = pairSide(this.lastShots - 1);
    for (const s of SIDES) {
      const g = s > 0 ? root : twin.root, mag = s > 0 ? model.mag : twin.mag, slide = s > 0 ? model.slide : twin.slide;
      if (s > 0) poseGun(g, s, p2, e2, this.kickZ.x, this.kickR.x, this.kickRoll.x);
      else poseGun(g, s, p2, e2, twin.z.x, twin.r.x, twin.roll.x);
      mag.position.set(0, 0, 0);
      mag.visible = true;
      const k = s === last && since < 0.085 ? (since < 0.03 ? since / 0.03 : 1 - (since - 0.03) / 0.055) : 0;
      // Każdy pistolet ma połowę amunicji, więc ten, który strzelał ostatni, kończy pierwszy.
      const locked = ammo === 0 || (ammo === 1 && s === last && this.lastShots > 0);
      slide.position.set(0, 0, model.travel * (locked ? 0.92 : k));
      if (reloading) reloadPair(this.stage, g, mag, slide, s, this.reloadT, model);
      else if (seen >= 0 && seen < 1) showPair(g, slide, s, seen, model.travel);
      g.updateMatrix();
    }
    if (reloading) this.lastT = this.reloadT;
    this.lh.set(cur.twinHand!);
    this.lh.curl(cur.hands.fire, last < 0 ? bump(since, 0, 0.02, 0.05, 0.13) : 0);
    if (last < 0) this.rh.set(cur.hands.right);
  }

  private equip(id: ModelId, shots: number): void {
    this.current?.root.removeFromParent();
    this.current?.twin?.root.removeFromParent();
    this.current = this.load(id);
    this.current.root.visible = true;
    if (!this.current.root.parent) this.root.add(this.current.root);
    if (this.current.twin) {
      this.current.twin.root.visible = true;
      this.root.add(this.current.twin.root);
    }
    this.revolver.reset(shots);
    this.lastShots = shots;
    this.inspectAt = -10;
    this.shotAt = this.rackAt = -10;
    this.knives.reset();
    this.loading = 0;
    this.wasLoading = false;
  }

  /** Oddech, krok, bezwładność za myszą, przechył w biegu bokiem, kucanie i lądowanie. */
  private carry(c: Combatant, heft: number, now: number, dt: number, mouse: { x: number; y: number }, pos: Vector3, rot: Euler): void {
    const vx = c.body.vel.x, vz = c.body.vel.z;
    const speed = Math.hypot(vx, vz);
    this.bobAmp = damp(this.bobAmp, c.body.onGround ? clamp(speed / 6, 0, 1) : 0, 8, dt);
    this.bobPhase += dt * (3.4 + speed * 0.92);
    const s = Math.sin(this.bobPhase);
    // Ósemka: pion ma dwa razy większą częstotliwość niż poziom.
    const u = Math.sin(this.bobPhase * 2 + 0.5);
    const b = this.bobAmp;
    pos.x += s * 0.0052 * b;
    pos.y += (u * 0.0036 - 0.0045) * b;
    pos.z += (0.011 + Math.cos(this.bobPhase * 2) * 0.002) * b;
    rot.z += s * 0.011 * b;
    rot.y += s * 0.006 * b;
    rot.x += u * 0.005 * b;
    const calm = 1 - b * 0.7;
    this.effort = damp(this.effort, c.body.onGround ? clamp(speed / 5.5, 0, 1) : this.effort, 0.45, dt);
    this.breath += dt * (1.45 + this.effort * 1.5);
    // Wdech jest krótszy niż wydech, a ręce dodatkowo lekko drżą.
    const lungs = (Math.sin(this.breath) + 0.28 * Math.sin(this.breath * 2 + 0.7)) * (1 + this.effort * 0.9) * calm;
    pos.y += lungs * 0.0014 + Math.sin(now * 7.3) * Math.sin(now * 1.9) * 0.00022 * calm;
    pos.x += Math.sin(this.breath * 0.5 + 0.4) * 0.001 * calm + Math.sin(now * 6.1 + 1) * Math.sin(now * 2.3) * 0.0002 * calm;
    rot.x += Math.sin(this.breath - 0.7) * 0.0022 * (1 + this.effort * 0.6) * calm;

    const h = Math.max(dt, 1e-3);
    const slow = dt / Math.sqrt(heft), pull = 0.0000165 * (0.35 + 0.65 * heft);
    // Układ jest liczony jak dla prawej ręki, więc to, co dzieje się w bok, w lewej trzeba odwrócić.
    const { hand } = this;
    const sx = this.swayX.step(slow, clamp((mouse.x / h) * pull, -0.07, 0.07) * hand);
    const sy = this.swayY.step(slow, clamp((mouse.y / h) * pull, -0.055, 0.055));
    pos.x -= sx * 0.22;
    pos.y += sy * 0.2;
    rot.y += sx * 0.85;
    rot.x -= sy * 0.8;
    rot.z += sx * 0.5;

    // Broń zostaje w tyle, gdy gracz rusza, i leci dalej, gdy staje.
    const { lastVel: was, lagX, lagZ } = this;
    const ax = clamp(vx - was.x, -1.5, 1.5) * heft * 0.026, az = clamp(vz - was.z, -1.5, 1.5) * heft * 0.026;
    was.x = vx;
    was.z = vz;
    const cy = Math.cos(c.yaw), sy0 = Math.sin(c.yaw);
    lagX.kick(-(ax * cy - az * sy0) * hand);
    lagZ.kick(-(ax * sy0 + az * cy));
    const lx = lagX.step(slow), lz = lagZ.step(slow);
    pos.x += lx;
    pos.z += lz;
    pos.y -= Math.abs(lz) * 0.35;
    rot.z -= lx * 1.6;
    rot.x += lz * 0.7;

    const lateral = (vx * Math.cos(c.yaw) - vz * Math.sin(c.yaw)) / 6;
    const lean = this.tilt.step(dt, clamp(lateral, -1, 1) * hand);
    rot.z -= lean * 0.03;
    pos.x -= lean * 0.0045;

    this.crouch = damp(this.crouch, c.body.duck, 10, dt);
    pos.x -= this.crouch * 0.006;
    pos.y -= this.crouch * 0.004;
    pos.z += this.crouch * 0.012;
    rot.z += this.crouch * 0.03;

    const dip = this.dip.step(dt);
    pos.y += dip;
    rot.x += dip * 1.1;
    rot.z -= dip * 0.4;
    this.air = damp(this.air, c.body.onGround ? 0 : clamp(c.body.vel.y * 0.0022, -0.014, 0.014), 9, dt);
    pos.y -= this.air;
    rot.x -= this.air * 1.6;
  }

  private shoot(cur: Loaded, gun: GunDef | null, shots: number, now: number, zoom: number): void {
    if (!gun || shots === this.lastShots) return;
    if (this.lastShots >= 0 && shots > this.lastShots) {
      const [back, up, roll] = KICK[cur.id] ?? [0.02, 0.02, 0.01];
      // Prędkość początkowa dająca zadane wychylenie: szczyt sprężyny krytycznej to v / (ω·e).
      this.side = Math.random() < 0.5 ? -1 : 1;
      const turn = this.side * roll * (0.5 + Math.random() * 0.5) * 55;
      if (cur.twin && pairSide(shots - 1) < 0) cur.twin.kick(back * 80, up * 68, turn);
      else {
        this.kickZ.kick(back * 80);
        this.kickR.kick(up * 68);
        this.kickRoll.kick(turn);
      }
      this.rattle.kick(-back * 3.3);
      if (cur.model.reload === 'revolver') this.revolver.fired(now);
      this.shotAt = now;
      if (!gun.silenced && zoom === 0) {
        const size = gun.kind === 'sniper' || gun.kind === 'shotgun' ? 1.7 : gun.id === 'deagle' || gun.id === 'r8' ? 1.35 : gun.kind === 'taser' ? 0.7 : gun.kind === 'pistol' ? 0.85 : gun.kind === 'smg' ? 0.9 : 1.15;
        this.flash.scale.setScalar(size * (0.75 + Math.random() * 0.5));
        this.flash.userData.roll = Math.random() * 7;
        this.flash.material.color.copy(gun.kind === 'taser' ? SPARK : FIRE);
        this.flashUntil = now + 0.038;
      }
    }
    this.lastShots = shots;
    this.inspectAt = -10;
  }

  /** Cykl zamka karabinu powtarzalnego; `u` od 0 do 1. */
  private boltCycle(cur: Loaded, u: number, pos: Vector3, rot: Euler): void {
    if (u <= 0 || u >= 1) return;
    const { model, hands } = cur;
    const lift = bump(u, 0.16, 0.28, 0.68, 0.8) * 1.12;
    const pull = bump(u, 0.29, 0.44, 0.5, 0.66);
    // Obrót wokół osi lufy, a nie początku układu.
    const y = model.muzzle.y;
    model.slide.rotation.z = lift;
    model.slide.position.set(Math.sin(lift) * y, y - Math.cos(lift) * y, pull * model.travel);
    const w = bump(u, 0, 0.16, 0.8, 1);
    if (hands.bolt) this.rh.toward(hands.bolt, w, model.slide);
    this.rh.pos.x += Math.sin(smoothstep(0, 0.16, u) * Math.PI) * 0.02;
    rot.z += w * 0.1 + lift * 0.03;
    rot.x += w * 0.035 + pull * 0.025;
    rot.y += w * 0.03;
    pos.y += w * 0.02;
    pos.z += pull * 0.012 - w * 0.03;
    pos.x -= w * 0.022;
  }

  /** Przeładowanie strzelby łożem. */
  private pump(cur: Loaded, u: number, pos: Vector3, rot: Euler): void {
    if (u <= 0 || u >= 1) return;
    const k = bump(u, 0.05, 0.38, 0.48, 0.86);
    cur.model.slide.position.z = k * cur.model.travel;
    this.lh.pos.z += k * cur.model.travel;
    const w = bump(u, 0, 0.3, 0.6, 1);
    rot.x += w * 0.05 - k * 0.02;
    rot.z += w * 0.06;
    pos.y += w * 0.008;
    pos.z += k * 0.016;
  }

  /** Lewa dłoń odciąga zamek: `u` 0–1 obejmuje dojście, ruch i powrót do `from`. */
  private charge(cur: Loaded, u: number, back: Placed | null, pos: Vector3, rot: Euler): void {
    const { model, hands } = cur;
    if (u <= 0 || u >= 1 || !hands.handle) return;
    const pull = bump(u, 0.36, 0.56, 0.62, 0.67);
    const part = model.extra.children.length && ['ar', 'hk', 'top', 'mp5'].includes(model.reload) ? model.extra : model.slide;
    part.position.z = Math.max(part.position.z, pull * model.travel * (part === model.extra ? 1.7 : 1));
    if (part === model.extra) model.slide.position.z = Math.max(model.slide.position.z, pull * model.travel);
    const w = smoothstep(0, 0.32, u);
    this.lh.toward(hands.handle, w, part);
    this.lh.pos.y += Math.sin(w * Math.PI) * 0.035;
    this.lh.pos.x -= Math.sin(w * Math.PI) * 0.03;
    if (back) {
      const r = smoothstep(0.68, 1, u);
      this.lh.toward(back, r);
      this.lh.pos.x -= Math.sin(r * Math.PI) * 0.045;
    }
    const k = bump(u, 0.05, 0.35, 0.7, 1);
    rot.z += k * (model.reload === 'ak' || model.reload === 'bizon' ? 0.3 : 0.1);
    rot.y += k * 0.05;
    rot.x += k * 0.04 + pull * 0.03;
    pos.z += pull * 0.02;
    pos.y -= k * 0.016;
    // Rączka z tyłu komory (AR, MP9) leży tuż przed okiem: broń schodzi niżej i dalej, żeby dłoń nie zasłoniła ekranu.
    if (model.handle[0] < -0.04) {
      pos.y -= k * 0.052;
      pos.z -= k * 0.075;
      rot.x += k * 0.1;
    }
  }

  private draw(cur: Loaded, gun: GunDef | null, t: number, pos: Vector3, rot: Euler): void {
    if (t >= 1) return;
    const { model, hands } = cur;
    const long = gun !== null && gun.slot === 'primary';
    const u = clamp(t / (this.fullDraw ? 0.5 : 0.8), 0, 1);
    const k = Math.pow(1 - u, 2.6);
    // Lekkie przestrzelenie, gdy broń dochodzi na miejsce.
    const settle = Math.sin(clamp(u * 1.15 - 0.15, 0, 1) * Math.PI) * 0.012;
    pos.y -= k * 0.23 - settle;
    pos.x += k * 0.035;
    pos.z += k * 0.09;
    rot.x -= k * (long ? 0.75 : 0.55) - settle * 1.4;
    rot.y += k * (long ? 0.55 : 0.3);
    rot.z += k * 0.5 - settle;
    if (hands.left && gun) {
      // Lewa dłoń dołącza do broni chwilę później.
      const join = 1 - smoothstep(0.3, 0.85, u);
      this.lh.pos.y -= join * 0.12;
      this.lh.pos.x -= join * 0.08;
      this.lh.pos.z += join * 0.05;
      this.lh.curl(OPEN, join * 0.7);
    }
    if (!this.fullDraw || !gun) return;
    const s = (t - 0.42) / 0.56;
    if (model.reload === 'revolver') this.revolver.deploy(cur, clamp(s, 0, 1), rot);
    else if (model.belt || (hands.bolt && model.action === 'auto')) rackBelt({ model, hands, lh: this.lh, rh: this.rh, pos, rot }, s);
    else if (model.action === 'bolt') this.boltCycle(cur, s, pos, rot);
    else if (model.action === 'pump') this.pump(cur, s, pos, rot);
    else this.charge(cur, s, hands.left, pos, rot);
  }

  /** Zdarzenie na osi czasu: prawda w klatce, w której `t` mija `at`. */
  private passed(at: number, t: number): boolean {
    return this.lastT < at && t >= at;
  }

  /** Karabiny i pistolety maszynowe: magazynek w dół (P90: w górę), nowy z ładownicy, zamek. */
  private reloadLong(cur: Loaded, t: number, pos: Vector3, rot: Euler): void {
    const { model, hands, id } = cur;
    const { mag } = model;
    const top = id === 'p90';
    const bolt = model.reload === 'bolt';
    const ar = model.reload === 'ar';
    const out = smoothstep(0.17, 0.35, t) * (1 - smoothstep(0.4, 0.58, t));
    const first = smoothstep(0, 0.42, out);
    const away = smoothstep(0.2, 1, out);

    const k = bump(t, 0.02, 0.15, bolt ? 0.6 : 0.8, bolt ? 0.72 : 0.97);
    const sway = Math.sin(t * Math.PI * 3) * 0.02 * k;
    // Broń unosi się, żeby gniazdo magazynka było w kadrze; przed zamkiem wraca niżej.
    const show = bump(t, 0.02, 0.16, 0.56, 0.7);
    rot.z -= k * (top ? 0.16 : 0.24) + show * 0.08 + sway;
    rot.x += top ? -show * 0.02 : show * 0.075 + k * 0.02 - out * 0.03;
    rot.y += k * 0.05 + sway;
    // Im niżej i dalej z tyłu siedzi magazynek, tym wyżej i dalej trzeba podnieść broń.
    const high = clamp(-model.magGrab[1] - 0.1, 0, 0.06) * 0.7, far = clamp(0.1 - model.magGrab[0], 0, 0.25) * 0.35;
    pos.y += top ? -show * 0.006 : show * (0.045 + high) - k * 0.012;
    pos.x -= show * 0.012;
    pos.z -= top ? 0 : show * (0.02 + far);
    const more = SHOW[id];
    if (more) {
      pos.y += show * more[0];
      pos.z -= show * more[1];
      rot.x += show * more[2];
      rot.z -= show * more[3];
    }

    // Wyjęcie wzdłuż osi gniazda, potem ręka schodzi z kadru w stronę ładownicy.
    const s = Math.sin(model.magTilt), co = Math.cos(model.magTilt);
    if (top) mag.position.set(-away * 0.2, first * 0.05 - away * 0.3, first * 0.03 + away * 0.05);
    else mag.position.set(-away * 0.13, -first * 0.06 * co - away * 0.3, first * 0.06 * s * (model.reload === 'ak' ? -1 : 1) + away * 0.08);
    mag.rotation.set(model.reload === 'bizon' ? away * 0.35 - first * 0.24 : top ? first * 0.25 : (model.reload === 'ak' ? 0.32 : 0.05) * first + away * 0.35, 0, away * 0.35);

    const reach = smoothstep(0.03, 0.15, t);
    if (hands.mag) this.lh.toward(hands.mag, reach, mag);
    this.lh.pos.y -= Math.sin(reach * Math.PI) * 0.03;
    this.lh.pos.x -= Math.sin(reach * Math.PI) * 0.03;
    if (this.passed(0.17, t)) this.jolt.kick(-0.35);
    if (this.passed(0.575, t)) this.jolt.kick(0.9);
    // Dobicie dłonią.
    if (!top) this.lh.pos.y -= bump(t, 0.58, 0.62, 0.62, 0.66) * 0.012;

    if (ar && this.wasEmpty) model.slide.position.z = t < 0.74 ? model.travel * 0.92 : 0;
    if (ar && hands.slap) {
      const w = smoothstep(0.62, 0.72, t);
      this.lh.toward(hands.slap, w);
      this.lh.pos.x -= Math.sin(w * Math.PI) * 0.05 + bump(t, 0.7, 0.72, 0.72, 0.745) * 0.025;
      if (this.passed(0.745, t)) {
        this.jolt.kick(0.7);
        this.kickRoll.kick(-0.7);
      }
      const r = smoothstep(0.79, 0.96, t);
      if (hands.left) this.lh.toward(hands.left, r);
      this.lh.pos.x -= Math.sin(r * Math.PI) * 0.03;
    } else if (bolt) {
      const r = smoothstep(0.62, 0.76, t);
      if (hands.left) this.lh.toward(hands.left, r);
      this.boltCycle(cur, (t - 0.62) / 0.36, pos, rot);
    } else if (model.action === 'pump') {
      if (hands.left) this.lh.toward(hands.left, smoothstep(0.62, 0.75, t));
      this.pump(cur, (t - 0.74) / 0.24, pos, rot);
    } else {
      this.charge(cur, (t - 0.63) / 0.35, hands.left, pos, rot);
      if (this.passed(0.862, t)) this.jolt.kick(0.6);
      if (t >= 0.98 && hands.left) this.lh.toward(hands.left, 1);
    }
  }

  /** Pistolety: magazynek wypada sam, lewa dłoń wciska nowy; po pustym jeszcze zamek. */
  private reloadPistol(cur: Loaded, t: number, pos: Vector3, rot: Euler): void {
    const { model, hands } = cur;
    const { mag } = model;
    const k = bump(t, 0.02, 0.13, 0.66, 0.9);
    rot.z -= k * 0.22;
    const rack = this.wasEmpty ? bump(t, 0.58, 0.7, 0.8, 0.95) : 0;
    rot.x += k * 0.24;
    rot.y += k * 0.16;
    pos.y += k * 0.042 - rack * 0.05;
    pos.x -= k * 0.016;
    pos.z += k * 0.03;
    const s = Math.sin(model.magTilt), co = Math.cos(model.magTilt);
    const fall = smoothstep(0.08, 0.26, t);
    const back = smoothstep(0.32, 0.54, t);
    const seat = smoothstep(0.52, 0.57, t);
    // Droga w osi gniazda (d) i odejście w stronę ładownicy (o).
    const d = t < 0.3 ? fall * fall * 0.42 : (1 - seat) * 0.055;
    const o = t < 0.3 ? 0 : 1 - back;
    mag.position.set(-o * 0.16, -d * co - o * 0.3, -d * s + o * 0.1);
    mag.rotation.set(o * 0.5, 0, o * 0.4);
    mag.visible = t < 0.27 || t > 0.31;
    if (this.passed(0.565, t)) this.jolt.kick(1.1);

    const down = smoothstep(0.04, 0.26, t);
    if (t < 0.3) {
      // Zwolnienie chwytu i zejście pod kadr.
      this.lh.pos.x -= down * 0.17;
      this.lh.pos.y -= down * 0.3;
      this.lh.pos.z += down * 0.06;
      this.lh.curl(OPEN, smoothstep(0.03, 0.12, t) * 0.8);
      return;
    }
    if (hands.mag) this.lh.toward(hands.mag, 1, mag);
    if (this.wasEmpty) {
      model.slide.position.z = t < 0.79 ? model.travel * 0.92 : 0;
      const w = smoothstep(0.6, 0.72, t);
      if (hands.handle) this.lh.toward(hands.handle, w, model.slide);
      this.lh.pos.x -= Math.sin(w * Math.PI) * 0.06;
      this.lh.pos.z += bump(t, 0.74, 0.78, 0.8, 0.84) * 0.02;
      if (this.passed(0.79, t)) this.jolt.kick(-0.6);
    }
    const r = this.wasEmpty ? smoothstep(0.82, 0.97, t) : smoothstep(0.62, 0.84, t);
    if (hands.left) this.lh.toward(hands.left, r);
    this.lh.pos.x -= Math.sin(r * Math.PI) * 0.035;
    this.lh.pos.y -= Math.sin(r * Math.PI) * 0.015;
  }

  /** Strzelba: po jednym naboju, broń zostaje przechylona przez całe ładowanie. */
  private loadShell(cur: Loaded, t: number, active: boolean, pos: Vector3, rot: Euler): void {
    const { model, hands } = cur;
    const k = this.loading;
    rot.z -= k * 0.34;
    rot.x += k * 0.16;
    rot.y += k * 0.07;
    pos.y += k * 0.03;
    pos.x -= k * 0.012;
    const come = smoothstep(0, 0.42, t);
    const push = smoothstep(0.44, 0.66, t);
    const leave = smoothstep(0.7, 1, t);
    const shell = model.mag;
    shell.visible = active && push < 0.98;
    const off = active ? 1 - come + leave : 1;
    shell.position.set(-off * 0.07, -0.012 * (1 - push) - off * 0.14, 0.03 * (1 - push) + off * 0.09 - push * 0.02);
    shell.rotation.set(-0.5 * (1 - push) - off * 0.3, 0, off * 0.3);
    if (hands.mag) this.lh.toward(hands.mag, smoothstep(0, 1, k), shell);
    if (this.passed(0.6, t)) this.jolt.kick(0.4);
  }


  /** Granat: zawleczka lewą ręką, zamach i rzut. Zwraca, czy lewa dłoń jest w kadrze. */
  private nade(cur: Loaded, a: Combatant['arms'], now: number, pos: Vector3, rot: Euler): boolean {
    const { model, hands } = cur;
    let left = false;
    if (a.nadeState === 1) {
      const t = (now - a.nadePullAt) / 0.42;
      const pull = smoothstep(0.38, 0.95, t);
      const come = smoothstep(0, 0.34, t);
      model.extra.position.set(-pull * 0.2, -pull * 0.16, pull * 0.06);
      model.extra.rotation.z = pull * 0.8;
      model.extra.visible = pull < 1;
      left = hands.handle !== null && t < 1;
      if (hands.handle) {
        this.lh.set(hands.handle);
        this.lh.pos.add(model.extra.position);
        this.lh.pos.x -= (1 - come) * 0.2;
        this.lh.pos.y -= (1 - come) * 0.2;
      }
      const near = bump(t, 0, 0.3, 0.5, 1);
      pos.x -= near * 0.03;
      pos.z += near * 0.02;
      rot.z += near * 0.15;
      const w = smoothstep(0.6, 1.25, t);
      const low = a.nadePower < 0.5;
      pos.y += w * (low ? -0.045 : 0.05);
      pos.z += w * 0.08;
      pos.x += w * 0.025 + Math.sin(now * 38) * 0.0004 * w;
      rot.x += w * (low ? -0.4 : 0.5);
    }
    const th = (now - a.nadeThrownAt) / 0.45;
    if (th >= 0 && th < 1) {
      const s = smoothstep(0, 0.3, th);
      // Po wypuszczeniu ramię idzie w dół i schodzi z kadru.
      const drop = smoothstep(0.3, 0.95, th);
      pos.z += lerp(0.08, -0.17, s) + drop * 0.06;
      pos.y += Math.sin(s * Math.PI) * 0.05 + 0.03 * (1 - s) - drop * 0.36;
      pos.x -= s * 0.07;
      rot.x += lerp(0.5, -0.3, s) - drop * 0.15;
      this.rh.curl(OPEN, s);
      for (const g of cur.solid) g.visible = false;
    }
    return left;
  }

  /** Podkładanie C4: prawa dłoń wystukuje kod na klawiaturze. */
  private plant(progress: number, pos: Vector3, rot: Euler): void {
    const k = smoothstep(0, 0.35, progress);
    pos.y += k * 0.035;
    pos.z += k * 0.06;
    rot.x += k * 0.12;
    // Środek naciśnięcia wypada w połowie taktu, razem z cyfrą na ekranie i stuknięciem klawisza.
    const beat = Math.max(0, (progress - KEY_AT) / KEY_GAP + 0.5);
    const n = Math.floor(beat);
    const press = bump(beat - n, 0.25, 0.5, 0.55, 0.8);
    const e = smoothstep(0, 0.35, beat - n);
    const [x0, z0] = keyCell(CODE[clamp(n - 1, 0, CODE.length - 1)]);
    const [x1, z1] = keyCell(CODE[clamp(n, 0, CODE.length - 1)]);
    const x = (lerp(x0, x1, e) - 1) * 0.0165;
    const z = (lerp(z0, z1, e) - 1.5) * 0.0135;
    TYPING.pos.set(0.024 + x, 0.098 - press * 0.014, 0.034 + z);
    this.rh.toward(TYPING, k);
  }

  /** Oglądanie broni (F). */
  private show(cur: Loaded, t: number, pos: Vector3, rot: Euler): void {
    if (t < 0 || t >= 1) return;
    const { model, hands, id } = cur;
    const k = bump(t, 0, 0.16, 0.84, 1);
    const flip = smoothstep(0.42, 0.56, t);
    const drift = Math.sin(t * Math.PI * 4) * 0.03;

    const gun = isGun(id);
    const pistol = gun && (GUNS[id].kind === 'pistol' || GUNS[id].kind === 'taser');
    if (gun && !pistol && inspectPose(GUNS[id].kind, t, seenPose)) {
      rot.x += seenPose[0];
      rot.y += seenPose[1];
      rot.z += seenPose[2];
      pos.x += seenPose[3];
      pos.y += seenPose[4];
      pos.z += seenPose[5];
      return;
    }
    // Najpierw prawy bok broni, potem lewy.
    rot.y += k * lerp(pistol ? 0.95 : 0.62, pistol ? -0.5 : -0.12, flip) + drift * k;
    rot.x += k * lerp(0.2, 0.42, flip);
    rot.z += k * lerp(0.42, -0.62, flip) + drift * k;
    pos.x += k * lerp(-0.03, -0.055, flip);
    pos.y += k * lerp(0.018, 0.03, flip);
    pos.z += k * (pistol ? 0.02 : -0.03);
    if (pistol && hands.left) {
      const w = bump(t, 0.02, 0.14, 0.82, 0.97);
      this.lh.pos.y -= w * 0.32;
      this.lh.pos.x -= w * 0.15;
      this.lh.curl(OPEN, w * 0.7);
      if (model.reload === 'revolver') this.revolver.inspect(cur, t);
      else if (!model.screen) model.slide.position.z = Math.max(model.slide.position.z, bump(t, 0.62, 0.68, 0.72, 0.75) * model.travel * 0.4);
    }
  }
}

const INSPECT = 4.2;
const seenPose: Pose6 = [0, 0, 0, 0, 0, 0];
/** Bronie, których części ruchome mają własną animację zamiast cyklu zamka. */
/** Broń z magazynkiem w gnieździe pod komorą, który po strzale ma prawo drgnąć. */
const LOOSE_MAG = new Set<ReloadStyle>(['ak', 'ar', 'side', 'top', 'hk', 'bolt', 'mp5']);
const OWN_SLIDE = new Set<ReloadStyle>(['bolt', 'shell', 'dual', 'revolver', 'taser']);
const SIDES = [1, -1] as const;
const FIRE = new Color(1, 1, 1);
const SPARK = new Color(0.45, 0.8, 2.2);
const p2 = new Vector3();
const e2 = new Euler();
const AZ = new Vector3(0, 0, 1);
const TYPING: Placed = { pos: new Vector3(), quat: new Quaternion().setFromEuler(new Euler(-0.75, 0.42, 0.95, 'YXZ')), pose: POINT };

/** Błysk: gwiazda na wprost i dwa skrzyżowane płomienie wzdłuż lufy w jednej siatce. */
function flashGeometry(): BufferGeometry {
  const p: number[] = [], uv: number[] = [], ix: number[] = [];
  const quad = (c: [number, number, number][]): void => {
    const n = p.length / 3;
    for (const v of c) p.push(...v);
    uv.push(0, 0, 1, 0, 1, 1, 0, 1);
    ix.push(n, n + 1, n + 2, n, n + 2, n + 3);
  };
  const s = 0.08;
  quad([[-s, -s, -0.012], [s, -s, -0.012], [s, s, -0.012], [-s, s, -0.012]]);
  for (const a of [0.5, 0.5 + Math.PI / 2]) {
    const x = Math.cos(a) * 0.034, y = Math.sin(a) * 0.034;
    quad([[-x, -y, 0.05], [x, y, 0.05], [x, y, -0.17], [-x, -y, -0.17]]);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  g.setIndex(ix);
  return g;
}
