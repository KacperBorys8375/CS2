/** Animacje broni krótkiej o nietypowej mechanice: para pistoletów, rewolwer, paralizator, CZ z zapasowym magazynkiem i MP5. */
import { Group, Mesh, Quaternion, Vector3, type Euler } from 'three';
import { clamp, damp, lerp, smoothstep } from '../engine/math';
import type { Arms } from '../state/Combatant';
import type { Grip, Loaded, Spring } from './Viewmodel';
import { placeGroup, type WeaponModel } from './WeaponModels';
import type { Placed } from './models/Grips';
import { OPEN } from './models/Hands';
import { CZ_SPARE, R8 } from './models/Sidearms';

/** To, czego animacje potrzebują z viewmodelu. */
export interface Stage {
  lh: Grip;
  rh: Grip;
  jolt: Spring;
  /** Czy magazynek był pusty na początku przeładowania. */
  empty: boolean;
  /** Prawda w klatce, w której `t` mija `at`. */
  passed(at: number, t: number): boolean;
}

const bump = (t: number, a: number, b: number, c: number, d: number): number => smoothstep(a, b, t) * (1 - smoothstep(c, d, t));
const arc = (w: number): number => Math.sin(w * Math.PI);
const p1 = new Vector3();
const q1 = new Quaternion();
const q2 = new Quaternion();

/** Obrót części wokół osi równoległej do lufy, przechodzącej przez (x, y). */
function rollAbout(g: Group, a: number, x: number, y: number): void {
  const c = Math.cos(a), s = Math.sin(a);
  g.rotation.set(0, 0, a);
  g.position.set(x - c * x + s * y, y - s * x - c * y, 0);
}

// --- para pistoletów ---------------------------------------------------------------

/** Druga sztuka: te same geometrie, własne położenie i sprężyny odrzutu. */
export class Twin {
  readonly root = new Group();
  readonly mag: Group;
  readonly slide: Group;

  constructor(m: WeaponModel, readonly z: Spring, readonly r: Spring, readonly roll: Spring) {
    const copy = (g: Group): Group => {
      const out = new Group();
      for (const o of g.children) {
        const c = new Mesh((o as Mesh).geometry, (o as Mesh).material);
        c.castShadow = c.receiveShadow = true;
        out.add(c);
      }
      this.root.add(out);
      return out;
    };
    copy(m.body);
    this.mag = copy(m.mag);
    this.slide = copy(m.slide);
    this.root.rotation.order = 'YXZ';
  }

  kick(back: number, up: number, roll: number): void {
    this.z.kick(back);
    this.r.kick(up);
    this.roll.kick(roll);
  }
  step(dt: number): void {
    this.z.step(dt);
    this.r.step(dt);
    this.roll.step(dt);
  }
}

/** Lustrzane odbicie prawej dłoni dla pistoletu w lewej. */
export function mirrorHand(p: Placed): Placed {
  return { pos: p.pos.clone().setX(-p.pos.x), quat: new Quaternion(p.quat.x, -p.quat.y, -p.quat.z, p.quat.w), pose: p.pose };
}

/** Która sztuka strzela przy danym stanie licznika strzałów: 1 = prawa, −1 = lewa. */
export const pairSide = (shots: number): 1 | -1 => (shots % 2 === 0 ? 1 : -1);

/** Ustawienie jednej sztuki z pary po odrzucie: cofnięcie, podbicie, przechył. */
export function poseGun(g: Group, s: 1 | -1, base: Vector3, rot: Euler, back: number, up: number, roll: number): void {
  g.position.set(base.x + s * 0.122, base.y - back * 0.12, base.z + back);
  g.rotation.set(rot.x + up, rot.y + s * 0.045, rot.z - s * 0.05 + roll, 'YXZ');
}

/** Przeładowanie pary: magazynki wypadają, pistolety schodzą po nowe do pasa jeden po drugim, dobicie i zwolnienie zamków. */
export function reloadPair(st: Stage, g: Group, mag: Group, slide: Group, s: 1 | -1, t: number, model: WeaponModel): void {
  // Lewa sztuka schodzi dopiero, gdy prawa wraca, więc kadr nigdy nie jest pusty.
  const late = s > 0 ? 0 : 1;
  const o = late * 0.18;
  const show = bump(t, 0.01, 0.1, 0.17 + o, 0.3 + o);
  const down = bump(t, 0.18 + o, 0.3 + o, 0.33 + o, 0.46 + o);
  const seat = 0.52 + o;
  const present = bump(t, 0.37 + o, 0.5 + o, 0.8, 0.96);
  g.rotation.x += show * 0.42 - down * 0.35 + present * 0.2;
  g.rotation.z -= s * (show * 0.3 + present * 0.24);
  g.rotation.y += s * (show * 0.22 + present * 0.12);
  g.position.x -= s * (show * 0.028 + present * 0.018);
  g.position.y += show * 0.045 - down * 0.32 + present * 0.02;
  g.position.z += down * 0.05;
  // Dobicie: krótkie szarpnięcie w dół i w górę.
  const hit = bump(t, seat - 0.035, seat - 0.01, seat, seat + 0.05);
  g.position.y -= hit * 0.022;
  const drop = 0.09 + late * 0.07;
  const fall = clamp((t - drop) / 0.12, 0, 1);
  const d = t < 0.32 + o ? fall * fall * 0.5 : 0.034 * (1 - smoothstep(seat - 0.02, seat, t));
  mag.position.set(0, -d * Math.cos(model.magTilt), -d * Math.sin(model.magTilt));
  mag.rotation.set(0, 0, 0);
  mag.visible = fall < 1 || t > 0.32 + o;
  if (st.passed(drop, t)) st.jolt.kick(-0.25);
  if (st.passed(seat, t)) st.jolt.kick(0.55);
  if (st.empty) {
    const go = 0.83 + late * 0.045;
    slide.position.z = t < go ? model.travel * 0.92 : 0;
    g.rotation.x -= bump(t, go - 0.02, go, go, go + 0.06) * 0.07;
  }
}

/** Oglądanie pary: najpierw prawa sztuka, potem lewa, na koniec obie razem. */
export function showPair(g: Group, slide: Group, s: 1 | -1, t: number, travel: number): void {
  const k = bump(t, 0, 0.1, 0.88, 1);
  const f = s > 0 ? bump(t, 0.02, 0.14, 0.38, 0.52) : bump(t, 0.42, 0.55, 0.78, 0.9);
  const drift = Math.sin(t * Math.PI * 5 + s) * 0.025 * k;
  g.position.x -= s * f * 0.06;
  g.position.y += f * 0.045 - (k - f) * 0.035;
  g.position.z -= f * 0.02;
  g.rotation.y += s * f * 1.05 + drift;
  g.rotation.x += f * 0.16 + (k - f) * 0.1;
  g.rotation.z += s * (f * 0.34 - (k - f) * 0.1) + drift;
  const pull = s > 0 ? bump(t, 0.24, 0.28, 0.32, 0.345) : bump(t, 0.64, 0.68, 0.72, 0.745);
  slide.position.z = Math.max(slide.position.z, pull * travel * 0.45);
}

// --- rewolwer ----------------------------------------------------------------------

const [HF, HY] = R8.hammer;
const [OY, OX] = R8.crane;
const STEP = (Math.PI * 2) / R8.n;

/** Rozstawia łuski i naboje po komorach bębenka. */
export function seatRounds(m: WeaponModel): void {
  for (let k = 1; k < 3; k++) m.aux[k].children.forEach((o, i) => {
    o.position.set(Math.sin(i * STEP) * R8.chamber, R8.cy + Math.cos(i * STEP) * R8.chamber, 0);
    o.rotation.set(0, 0, 0);
  });
}

export class Revolver {
  /** Obrót bębenka, wychylenie jarzma i dodatkowe zakręcenie przy oglądaniu. */
  private spin = 0;
  private swing = 0;
  whirl = 0;
  private hammer = 0;
  private fanUntil = -10;
  private cocked = -10;
  private hand = 0;
  private rounds = 0;

  reset(shots: number): void {
    this.spin = shots * STEP;
    this.hammer = this.hand = 0;
    this.fanUntil = this.cocked = -10;
  }

  /** Strzał bez wcześniejszego ściągania spustu to szybki strzał: kurek odbija lewa dłoń. */
  fired(now: number): void {
    const fan = now - this.cocked > 0.12;
    this.fanUntil = fan ? now + 0.09 : -10;
    if (fan) this.hand = Math.max(this.hand, 0.75);
    this.hammer = 0.35;
  }

  /** Kurek, bębenek i lewa dłoń nad kurkiem. Wywoływane co klatkę przed przeładowaniem. */
  update(st: Stage, cur: Loaded, a: Arms, windup: number, now: number, since: number, dt: number, pos: Vector3, rot: Euler): void {
    this.swing = this.whirl = 0;
    this.rounds = a.secondary?.ammo ?? 0;
    const pull = a.cockAt > 0 ? smoothstep(0, 1, (now - a.cockAt) / windup) : 0;
    if (a.cockAt > 0) this.cocked = now;
    this.spin = damp(this.spin, (a.shots + pull) * STEP, 55, dt);
    if (Math.abs(this.spin - a.shots * STEP) > STEP * 2) this.spin = a.shots * STEP;
    this.hammer = pull > 0 ? pull * 0.66 : damp(this.hammer, 0, 70, dt);
    st.rh.curl(cur.hands.fire, pull * 0.85);
    rot.x += pull * 0.016;
    pos.z += pull * 0.003;

    const fan = now < this.fanUntil && a.reloadEnd === 0;
    this.hand = damp(this.hand, fan ? 1 : 0, fan ? 40 : 12, dt);
    if (this.hand > 0.01 && cur.hands.bolt) {
      const w = this.hand;
      st.lh.toward(cur.hands.bolt, w);
      // Dłoń zgarnia kurek do siebie i schodzi pod broń, żeby nie zasłaniać celu przed następnym strzałem.
      const sweep = smoothstep(0, 0.13, since);
      st.lh.pos.z += (sweep * 0.085 - 0.02) * w;
      st.lh.pos.y += (0.012 - sweep * 0.075) * w;
      st.lh.pos.x -= sweep * 0.02 * w;
      this.hammer = Math.max(this.hammer, bump(since, 0.01, 0.05, 0.08, 0.12) * 0.6);
      rot.z += w * 0.07;
      rot.x += w * 0.03;
    }
    const m = cur.model;
    m.slide.rotation.set(this.hammer, 0, 0);
    const c = Math.cos(this.hammer), s = Math.sin(this.hammer);
    m.slide.position.set(0, HY - c * HY - s * HF, -HF - s * HY + c * HF);
    this.place(cur);
  }

  /** Wychylony bębenek pokazuje, ile nabojów zostało; w wystrzelonych komorach siedzą łuski. */
  private fill(m: WeaponModel): void {
    const [, spent, live] = m.aux;
    spent.visible = live.visible = this.swing > 0.02;
    seatRounds(m);
    for (let i = 0; i < R8.n; i++) {
      live.children[i].visible = i < this.rounds;
      spent.children[i].visible = i >= this.rounds;
    }
  }

  /** Ustawia bębenek, jarzmo i zawartość komór. */
  place(cur: Loaded): void {
    const m = cur.model;
    const w = this.swing, a = this.spin + this.whirl + w;
    const cx = -OX, cy = R8.cy - OY;
    const x = Math.cos(w) * cx - Math.sin(w) * cy + OX, y = Math.sin(w) * cx + Math.cos(w) * cy + OY;
    m.mag.rotation.set(0, 0, a);
    m.mag.position.set(x + Math.sin(a) * R8.cy, y - Math.cos(a) * R8.cy, 0);
    rollAbout(m.extra, w, OX, OY);
    for (const g of [m.aux[1], m.aux[2]]) {
      g.position.copy(m.mag.position);
      g.rotation.copy(m.mag.rotation);
    }
    // Szybkoładowacz jest okrągły, więc idzie za bębenkiem bez obrotu.
    m.aux[0].rotation.set(0, 0, 0);
    m.aux[0].position.set(x, y - R8.cy, 0);
  }

  /** Bębenek w bok, łuski na ziemię, szybkoładowacz, zamknięcie. */
  reload(st: Stage, cur: Loaded, t: number, dur: number, pos: Vector3, rot: Euler): void {
    const { model, hands } = cur;
    const [loader, spent, live] = model.aux;
    for (let i = 0; i < R8.n; i++) spent.children[i].visible = live.children[i].visible = true;
    this.swing = bump(t, 0.09, 0.17, 0.745, 0.8) * 1.55;
    this.place(cur);

    const k = bump(t, 0.01, 0.1, 0.78, 0.97);
    const up = bump(t, 0.14, 0.23, 0.31, 0.41);
    const load = bump(t, 0.36, 0.46, 0.66, 0.78);
    // Przy ładowaniu komory zostają zwrócone do oka, a kciuk prawej dłoni ich nie zasłania.
    rot.x += k * 0.12 + up * 0.8 + load * 0.34;
    rot.z += k * 0.16 + load * 0.04;
    rot.y -= k * 0.1 + up * 0.1 + load * 0.04;
    pos.x -= k * 0.035;
    pos.y += k * 0.03 + up * 0.012 + load * 0.03;
    pos.z += k * 0.012 + up * 0.03 - load * 0.03;

    // Łuski: wypchnięcie z komór, potem swobodny spadek w kierunku ziemi widzianym z układu broni.
    const at = 0.265;
    spent.visible = t > 0.09 && t < 0.42;
    const tau = Math.max(0, (t - at) * dur);
    const push = smoothstep(0, 0.045, tau) * 0.026;
    if (spent.visible) {
      q1.setFromEuler(rot).invert();
      q2.copy(spent.quaternion).invert();
      const free = Math.max(0, tau - 0.05);
      spent.children.forEach((o, i) => {
        const side = Math.sin(i * 2.4) * 0.16, g = 4.9 * free * free * (0.8 + (i % 3) * 0.16);
        p1.set(side * free, -g, 0).applyQuaternion(q1).applyQuaternion(q2);
        o.position.set(Math.sin(i * STEP) * R8.chamber + p1.x, R8.cy + Math.cos(i * STEP) * R8.chamber + p1.y, push + free * 0.22 + p1.z);
        o.rotation.set(free * (3 + (i % 4)), free * (i - 4) * 1.4, 0);
      });
    }

    // Droga szybkoładowacza: spod kadru za bębenek, wsunięcie, obrót gałki i odejście.
    const come = smoothstep(0.36, 0.5, t), push2 = smoothstep(0.51, 0.575, t), leave = smoothstep(0.62, 0.74, t);
    const off = 1 - come + leave;
    loader.visible = t > 0.35 && t < 0.74;
    p1.set(-off * 0.12, -off * 0.24, 0.045 * (1 - push2) + off * 0.09);
    loader.position.add(p1);
    loader.rotation.z = -smoothstep(0.575, 0.61, t) * 0.5;
    live.visible = t > 0.35;
    if (leave === 0) live.position.add(p1);

    // Lewa dłoń: otwiera bębenek, uderza w wyrzutnik, sięga po naboje, zamyka.
    if (hands.handle) {
      const open = smoothstep(0.02, 0.09, t);
      st.lh.toward(hands.handle, open, model.extra);
      st.lh.pos.z -= bump(t, 0.215, 0.245, 0.25, 0.262) * 0.035;
      st.lh.pos.y += bump(t, 0.2, 0.24, 0.27, 0.3) * 0.006;
      const gone = smoothstep(0.29, 0.37, t);
      st.lh.pos.x -= gone * 0.1;
      st.lh.pos.y -= gone * 0.24;
      if (hands.mag) st.lh.toward(hands.mag, smoothstep(0.35, 0.37, t), loader);
      st.lh.curl(OPEN, bump(t, 0.6, 0.64, 0.7, 0.74) * 0.55);
      const shut = smoothstep(0.68, 0.745, t);
      st.lh.toward(hands.handle, shut, model.extra);
      st.lh.pos.x -= arc(shut) * 0.03;
    }
    if (hands.left) {
      const back = smoothstep(0.82, 0.96, t);
      st.lh.toward(hands.left, back);
      st.lh.pos.x -= arc(back) * 0.03;
    }
    if (st.passed(0.1, t)) st.jolt.kick(-0.35);
    if (st.passed(at, t)) st.jolt.kick(0.7);
    if (st.passed(0.57, t)) st.jolt.kick(-0.7);
    if (st.passed(0.795, t)) st.jolt.kick(0.8);
  }

  /** Dobycie: bębenek zatrzaskuje się ruchem nadgarstka. */
  deploy(cur: Loaded, s: number, rot: Euler): void {
    this.swing = (1 - smoothstep(0.38, 0.62, s)) * 1.3;
    this.whirl = -(1 - smoothstep(0, 0.9, s)) * 9;
    rot.z += bump(s, 0.05, 0.4, 0.5, 0.75) * 0.32;
    this.fill(cur.model);
    this.place(cur);
  }

  /** Oglądanie: bębenek wychyla się na lewy bok i kręci. */
  inspect(cur: Loaded, t: number): void {
    this.swing = bump(t, 0.55, 0.61, 0.79, 0.835) * 1.5;
    this.whirl = -(1 - Math.pow(1 - clamp((t - 0.58) / 0.24, 0, 1), 2.2)) * 21;
    this.fill(cur.model);
    this.place(cur);
  }
}

// --- paralizator -------------------------------------------------------------------

/** Pasek naładowania, lampki i łuk między elektrodami; `spark` 0–1 = siła łuku. */
export function taserLights(m: WeaponModel, charged: boolean, progress: number, spark: number, now: number): void {
  m.slide.scale.x = charged ? 1 : clamp(progress, 0.02, 1);
  m.aux[0].visible = charged;
  m.aux[1].visible = !charged && (now * 1.7) % 1 < 0.62;
  m.extra.visible = spark > 0;
  if (spark > 0) {
    // Łuk przeskakuje kilkadziesiąt razy na sekundę: kąt i zasięg zmieniają się skokami.
    const n = Math.floor(now * 55);
    const a = Math.sin(n * 12.9898) * 43758.5453;
    rollAbout(m.extra, (a - Math.floor(a)) * Math.PI * 2, 0, m.muzzle.y);
    m.extra.scale.set(1, 1, 1);
  }
}

// --- CZ75-Auto ---------------------------------------------------------------------

/** Pusty magazynek wypada, a dłoń zdejmuje zapasowy spod lufy i wciska go w chwyt. */
export function reloadSpare(st: Stage, cur: Loaded, t: number, pos: Vector3, rot: Euler): void {
  const { model, hands } = cur;
  const { mag } = model;
  const spare = model.aux[0];
  const k = bump(t, 0.02, 0.13, 0.7, 0.92);
  rot.z -= k * 0.26;
  rot.x += k * 0.26;
  rot.y += k * 0.12;
  pos.x -= k * 0.02;
  pos.y += k * 0.05;
  pos.z += k * 0.01;
  const fall = clamp((t - 0.09) / 0.15, 0, 1);
  const s = Math.sin(model.magTilt), co = Math.cos(model.magTilt);
  mag.position.set(0, -fall * fall * 0.45 * co, -fall * fall * 0.45 * s);
  const seat = smoothstep(0.53, 0.575, t);
  const seated = t >= 0.575;
  mag.visible = fall < 1 || seated;
  if (seated) mag.position.set(0, 0, 0);
  spare.visible = !seated;

  // Zdjęcie w dół, łuk do gniazda, wsunięcie w osi chwytu.
  const off = smoothstep(0.24, 0.32, t), go = smoothstep(0.32, 0.51, t);
  placeGroup(spare, CZ_SPARE);
  spare.rotation.x *= 1 - go;
  spare.position.multiplyScalar(1 - go);
  const d = go * (1 - seat) * 0.062;
  spare.position.y -= off * (1 - go) * 0.055 + arc(go) * 0.05 + d * co;
  spare.position.z -= d * s;
  spare.position.x -= arc(go) * 0.02;

  if (hands.mag) {
    const reach = smoothstep(0.05, 0.21, t);
    st.lh.toward(hands.mag, reach, spare);
    st.lh.pos.y -= arc(reach) * 0.05;
    st.lh.pos.x -= arc(reach) * 0.03;
  }
  if (st.passed(0.1, t)) st.jolt.kick(-0.2);
  if (st.passed(0.25, t)) st.jolt.kick(-0.45);
  if (st.passed(0.57, t)) st.jolt.kick(1.1);
  if (st.empty) {
    model.slide.position.z = t < 0.81 ? model.travel * 0.92 : 0;
    const w = smoothstep(0.62, 0.74, t);
    if (hands.handle) st.lh.toward(hands.handle, w, model.slide);
    st.lh.pos.x -= arc(w) * 0.06;
    st.lh.pos.z += bump(t, 0.76, 0.8, 0.82, 0.86) * 0.02;
    if (st.passed(0.81, t)) st.jolt.kick(-0.6);
  }
  const r = st.empty ? smoothstep(0.84, 0.98, t) : smoothstep(0.64, 0.86, t);
  if (hands.left) st.lh.toward(hands.left, r);
  st.lh.pos.x -= arc(r) * 0.035;
  st.lh.pos.y -= arc(r) * 0.015;
}

// --- MP5-SD ------------------------------------------------------------------------

/** Rączka do tyłu i w zaczep, wymiana magazynka, a na końcu uderzenie dłonią w rączkę. */
export function reloadSlap(st: Stage, cur: Loaded, t: number, pos: Vector3, rot: Euler): void {
  const { model, hands } = cur;
  const { mag, extra } = model;
  const back = smoothstep(0.09, 0.17, t), hit = 0.8;
  const held = t < hit ? back : 1 - smoothstep(hit, hit + 0.02, t);
  extra.position.z = held * model.travel * 1.35;
  // W zaczepie rączka obraca się w górę.
  const hook = smoothstep(0.165, 0.195, t) * (t < hit ? 1 : 0);
  rollAbout2(extra, hook * -0.42, held * model.travel * 1.35);
  model.slide.position.z = held * model.travel * 0.95;

  const out = smoothstep(0.27, 0.4, t) * (1 - smoothstep(0.44, 0.6, t));
  const first = smoothstep(0, 0.42, out), away = smoothstep(0.2, 1, out);
  const show = bump(t, 0.17, 0.28, 0.58, 0.7);
  const k = bump(t, 0.02, 0.12, 0.86, 0.99);
  rot.z -= show * 0.3 - k * 0.1;
  rot.x += show * 0.1 + k * 0.03 - out * 0.03;
  rot.y += k * 0.06;
  pos.y += show * 0.062 - k * 0.012;
  pos.x -= show * 0.012;
  pos.z -= show * 0.02;
  // Magazynek wychodzi po łuku w dół i do przodu.
  mag.position.set(-away * 0.13, -first * 0.06 - away * 0.3, -first * 0.012 + away * 0.08);
  mag.rotation.set(0.1 * first + away * 0.35, 0, away * 0.35);

  const grab = smoothstep(0.02, 0.09, t);
  if (hands.handle) st.lh.toward(hands.handle, grab, extra);
  st.lh.pos.x -= arc(grab) * 0.03;
  const reach = smoothstep(0.18, 0.27, t);
  if (hands.mag) st.lh.toward(hands.mag, reach, mag);
  st.lh.pos.x -= arc(reach) * 0.045;
  // Zamach znad broni i uderzenie krawędzią dłoni w dół.
  const raise = smoothstep(0.62, 0.74, t);
  if (hands.handle) {
    st.lh.toward(hands.handle, raise, extra);
    st.lh.curl(OPEN, bump(t, 0.64, 0.72, 0.84, 0.92) * 0.85);
    const high = bump(t, 0.66, 0.75, 0.775, hit);
    st.lh.pos.y += high * 0.055 - bump(t, hit - 0.01, hit, hit + 0.01, hit + 0.06) * 0.028;
    st.lh.pos.x -= high * 0.018 + arc(raise) * 0.03;
  }
  const r = smoothstep(0.85, 0.98, t);
  if (hands.left) st.lh.toward(hands.left, r);
  st.lh.pos.x -= arc(r) * 0.03;
  rot.z -= bump(t, hit - 0.01, hit + 0.01, hit + 0.02, hit + 0.1) * 0.06;
  if (st.passed(0.13, t)) st.jolt.kick(-0.3);
  if (st.passed(0.28, t)) st.jolt.kick(-0.35);
  if (st.passed(0.595, t)) st.jolt.kick(0.9);
  if (st.passed(hit, t)) st.jolt.kick(-0.9);
}
/** Obrót rączki MP5 wokół osi rury napinacza, z zachowaniem cofnięcia. */
function rollAbout2(g: Group, a: number, z: number): void {
  rollAbout(g, a, 0, 0.0682);
  g.position.z = z;
}

/** Drobny ruch przy przełączaniu trybu ognia: kciuk prawej dłoni i lekki przechył broni. */
export function toggleMove(st: Stage, t: number, pos: Vector3, rot: Euler): void {
  if (t < 0 || t > 0.32) return;
  const w = bump(t, 0, 0.08, 0.13, 0.3);
  st.rh.pose.t[0] += w * 10;
  st.rh.pose.t[1] = lerp(st.rh.pose.t[1], 26, w * 0.6);
  rot.z += w * 0.045;
  rot.y -= w * 0.02;
  pos.y -= w * 0.004;
}
