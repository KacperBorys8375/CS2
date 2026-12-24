/**
 * Układanie dłoni na broni: dłoń dosuwa się do powierzchni, a palce domykają się, aż jej dotkną.
 * Dzięki temu chwyt pasuje do każdego modelu bez ręcznego strojenia kątów.
 */
import { Matrix4, Quaternion, Vector3, type BufferGeometry } from 'three';
import { FINGERS, PALM, THUMB, clonePose, fingerJoints, jointQuat, type HandPose } from './Hands';
import type { Spec } from './Spec';

/** Ułożenie dłoni w układzie broni. */
export interface Placed {
  pos: Vector3;
  quat: Quaternion;
  pose: HandPose;
}
export interface HandSet {
  right: Placed;
  /** Poza prawej dłoni z wciśniętym spustem. */
  fire: HandPose;
  left: Placed | null;
  /** Lewa dłoń na magazynku (albo z nabojem), na zamku/suwadle i prawa na rączce zamka. */
  mag: Placed | null;
  handle: Placed | null;
  bolt: Placed | null;
  /** Lewa dłoń uderzająca w zwalniacz zamka (AR) albo leżąca na pokrywie donośnika (karabiny maszynowe). */
  slap: Placed | null;
}
/** Zapis zestawu dłoni: po jednej liście liczb na dłoń w kolejności `SLOTS`; pozycja w 0,01 mm, obrót ×10⁴, kąty ×10. */
export type PackedHands = readonly (readonly number[] | null)[];
const SLOTS = ['right', 'left', 'mag', 'handle', 'bolt', 'slap'] as const;
const packPose = (p: HandPose): number[] => [...p.f.flat(), ...p.t].map((x) => Math.round(x * 10));
const unpackPose = (n: readonly number[], o: number): HandPose => {
  const a = (i: number): number => n[o + i] / 10;
  const four = (i: number): [number, number, number, number] => [a(i), a(i + 1), a(i + 2), a(i + 3)];
  return { f: [four(0), four(4), four(8), four(12)], t: four(16) };
};
export function packHands(h: HandSet): PackedHands {
  const one = (p: Placed | null): number[] | null => p && [...p.pos.toArray().map((x) => Math.round(x * 1e5)), ...p.quat.toArray().map((x) => Math.round(x * 1e4)), ...packPose(p.pose)];
  return [...SLOTS.map((k) => one(h[k])), packPose(h.fire)];
}
export function unpackHands(list: PackedHands): HandSet {
  const one = (n: readonly number[] | null): Placed | null => n && { pos: new Vector3(n[0], n[1], n[2]).multiplyScalar(1e-5), quat: new Quaternion(n[3], n[4], n[5], n[6]).normalize(), pose: unpackPose(n, 7) };
  const [right, left, mag, handle, bolt, slap] = list.slice(0, SLOTS.length).map(one);
  return { right: right!, left, mag, handle, bolt, slap, fire: unpackPose(list[SLOTS.length]!, 0) };
}
export type PartGeo = Record<'body' | 'mag' | 'slide' | 'extra' | 'glass', BufferGeometry | null>;

/** Punkty powierzchni w gęstej siatce wokół dłoni: szybkie pytanie „czy kula dotyka broni". */
class Contact {
  private static readonly N = 34;
  private static readonly C = 0.0085;
  private readonly head = new Int32Array(Contact.N ** 3).fill(-1);
  private readonly next: number[] = [];
  readonly pts: number[] = [];
  private readonly ox: number;
  private readonly oy: number;
  private readonly oz: number;

  constructor(readonly c: Vector3) {
    const h = (Contact.N * Contact.C) / 2;
    this.ox = c.x - h;
    this.oy = c.y - h;
    this.oz = c.z - h;
  }
  private point(x: number, y: number, z: number): void {
    const { N, C } = Contact;
    const i = Math.floor((x - this.ox) / C), j = Math.floor((y - this.oy) / C), k = Math.floor((z - this.oz) / C);
    if (i < 0 || j < 0 || k < 0 || i >= N || j >= N || k >= N) return;
    const cell = i + N * (j + N * k);
    let n = 0;
    // Punkt bliżej niż 1,8 mm od znanego niczego nie wnosi.
    for (let o = this.head[cell]; o >= 0; o = this.next[o], n++) {
      const q = o * 3;
      const dx = this.pts[q] - x, dy = this.pts[q + 1] - y, dz = this.pts[q + 2] - z;
      if (dx * dx + dy * dy + dz * dz < 3.2e-6) return;
    }
    if (n > 40) return;
    this.next.push(this.head[cell]);
    this.head[cell] = this.next.length - 1;
    this.pts.push(x, y, z);
  }
  add(g: BufferGeometry | null, dx = 0, dy = 0, dz = 0): this {
    if (!g?.index) return this;
    const p = g.getAttribute('position').array, ix = g.index.array;
    const step = 0.004;
    const { x: cx, y: cy, z: cz } = this.c;
    const h = (Contact.N * Contact.C) / 2;
    for (let i = 0; i < ix.length; i += 3) {
      const a = ix[i] * 3, b = ix[i + 1] * 3, c = ix[i + 2] * 3;
      const ax = p[a] + dx, ay = p[a + 1] + dy, az = p[a + 2] + dz;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      if (Math.min(ax, ax + ux, ax + vx) > cx + h || Math.max(ax, ax + ux, ax + vx) < cx - h || Math.min(ay, ay + uy, ay + vy) > cy + h || Math.max(ay, ay + uy, ay + vy) < cy - h || Math.min(az, az + uz, az + vz) > cz + h || Math.max(az, az + uz, az + vz) < cz - h) continue;
      const n = Math.max(1, Math.ceil(Math.sqrt(ux * ux + uy * uy + uz * uz) / step));
      const m = Math.max(1, Math.ceil(Math.sqrt(vx * vx + vy * vy + vz * vz) / step));
      for (let s = 0; s <= n; s++)
        for (let t = 0; s / n + t / m <= 1.0001 && t <= m; t++) this.point(ax + (ux * s) / n + (vx * t) / m, ay + (uy * s) / n + (vy * t) / m, az + (uz * s) / n + (vz * t) / m);
    }
    return this;
  }
  /** Palce drugiej dłoni jako przeszkoda. */
  addHand(h: Placed, side: 1 | -1): this {
    const w = new Vector3(), d = new Vector3(), u = new Vector3(), v = new Vector3();
    for (let i = 0; i < 5; i++) {
      const j = fingerJoints(h.pose, i);
      const r = (i < 4 ? FINGERS[i] : THUMB).r;
      for (let s = 0; s < 3; s++) {
        d.subVectors(j[s + 1], j[s]).normalize();
        u.set(-d.z, 0, d.x).normalize();
        v.crossVectors(d, u);
        for (let t = 0; t <= 6; t++)
          for (let q = 0; q < 12; q++) {
            const a = (q / 12) * Math.PI * 2;
            const rr = r[s] + (r[s + 1] - r[s]) * (t / 6);
            w.lerpVectors(j[s], j[s + 1], t / 6).addScaledVector(u, Math.cos(a) * rr).addScaledVector(v, Math.sin(a) * rr);
            w.x *= side;
            w.applyQuaternion(h.quat).add(h.pos);
            this.point(w.x, w.y, w.z);
          }
      }
    }
    return this;
  }
  touches(x: number, y: number, z: number, r: number): boolean {
    const { N, C } = Contact;
    const px = x - this.ox, py = y - this.oy, pz = z - this.oz;
    const i0 = Math.max(0, Math.floor((px - r) / C)), i1 = Math.min(N - 1, Math.floor((px + r) / C));
    const j0 = Math.max(0, Math.floor((py - r) / C)), j1 = Math.min(N - 1, Math.floor((py + r) / C));
    const k0 = Math.max(0, Math.floor((pz - r) / C)), k1 = Math.min(N - 1, Math.floor((pz + r) / C));
    const r2 = r * r;
    const pts = this.pts;
    for (let k = k0; k <= k1; k++)
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++)
          for (let o = this.head[i + N * (j + N * k)]; o >= 0; o = this.next[o]) {
            const dx = pts[o * 3] - x, dy = pts[o * 3 + 1] - y, dz = pts[o * 3 + 2] - z;
            if (dx * dx + dy * dy + dz * dz < r2) return true;
          }
    return false;
  }
}

const v = new Vector3();
const inv = new Quaternion();

/** Obrót dłoni: `fingers` = kierunek wyprostowanych palców, `palm` = normalna wnętrza dłoni. */
export function orient(side: 1 | -1, fingers: Vector3, palm: Vector3): Quaternion {
  const z = fingers.clone().normalize().negate();
  const x = palm.clone().multiplyScalar(-side);
  x.addScaledVector(z, -x.dot(z)).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, new Vector3().crossVectors(z, x), z));
}

/** Punkt `anchor` dłoni (układ prawej ręki) staje w `at`; dłoń cofa się wzdłuż `push`, aż przestanie wnikać w broń. */
function press(cloud: Contact, quat: Quaternion, side: 1 | -1, anchor: [number, number, number], at: Vector3, push: Vector3, squeeze = 0.0022): Vector3 {
  const base = v.set(anchor[0] * side, anchor[1], anchor[2]).applyQuaternion(quat).negate().add(at).clone();
  inv.copy(quat).invert();
  const dir = push.clone().normalize();
  const pts = cloud.pts;
  const hit = (d: number): boolean => {
    for (let i = 0; i < pts.length; i += 6) {
      v.set(pts[i] - base.x + dir.x * d, pts[i + 1] - base.y + dir.y * d, pts[i + 2] - base.z + dir.z * d).applyQuaternion(inv);
      if (PALM.at(v.x * side, v.y, v.z) < -squeeze) return true;
    }
    return false;
  };
  let lo = -0.02, hi = 0.05;
  for (let i = 0; i < 7; i++) {
    const m = (lo + hi) / 2;
    if (hit(m)) lo = m;
    else hi = m;
  }
  return base.addScaledVector(dir, -hi);
}

const jq = [new Quaternion(), new Quaternion(), new Quaternion()];
const jp = [new Vector3(), new Vector3(), new Vector3(), new Vector3()];
const lq = new Quaternion();
const probe = new Vector3();
function solveJoints(p: HandPose, i: number): void {
  const fg = i < 4 ? FINGERS[i] : THUMB;
  jp[0].set(...fg.at);
  for (let j = 0; j < 3; j++) {
    if (j === 0) jq[0].copy(jointQuat(p, i, 0, lq));
    else jq[j].copy(jq[j - 1]).multiply(jointQuat(p, i, j, lq));
    jp[j + 1].set(0, 0, -fg.len[j]).applyQuaternion(jq[j]).add(jp[j]);
  }
}

interface Close {
  /** Palce pozostawione bez zmian (np. na spuście). */
  skip?: readonly number[];
  limit?: [number, number, number];
  thumb?: [number, number, number];
  squeeze?: number;
}
/** Domyka palce od pozy `start`: wszystkie stawy zginają się razem, a dotknięcie blokuje stawy przed miejscem styku. */
function closeHand(cloud: Contact, pos: Vector3, quat: Quaternion, side: 1 | -1, start: HandPose, o: Close = {}): HandPose {
  const { skip = [], limit = [92, 104, 70], thumb = [58, 52, 62], squeeze = 0.0016 } = o;
  const p = clonePose(start);
  const hit = (i: number, from: number): boolean => {
    solveJoints(p, i);
    const r = (i < 4 ? FINGERS[i] : THUMB).r;
    for (let j = from; j < 3; j++)
      for (let s = 1; s <= 4; s++) {
        const t = s / 4;
        if (j === 0 && t < 0.4) continue;
        probe.lerpVectors(jp[j], jp[j + 1], t);
        probe.x *= side;
        probe.applyQuaternion(quat).add(pos);
        if (cloud.touches(probe.x, probe.y, probe.z, r[j] + (r[j + 1] - r[j]) * t - squeeze)) return true;
      }
    return false;
  };
  for (let i = 0; i < 5; i++) {
    if (skip.includes(i)) continue;
    const a = i < 4 ? p.f[i] : p.t;
    const slot = (j: number): number => (i < 4 || j === 0 ? j : j + 1);
    const lim = i < 4 ? limit : thumb;
    // Gdy palec startuje w kolizji, najpierw się prostuje.
    for (let n = 0; n < 12 && hit(i, 0); n++) a[0] -= 5;
    const step = [7, 7.6, 5];
    const locked = [false, false, false];
    for (let n = 0; n < 60 && !(locked[0] && locked[1] && locked[2]); n++)
      for (let j = 0; j < 3; j++) {
        if (locked[j]) continue;
        const old = a[slot(j)];
        if (old >= lim[j]) {
          locked[j] = true;
          continue;
        }
        a[slot(j)] = Math.min(lim[j], old + step[j]);
        if (hit(i, j)) {
          a[slot(j)] = old;
          // Zagęszczanie kroku przy powierzchni.
          if (step[j] > 1.5) step[j] /= 2.4;
          else locked[j] = true;
        }
      }
  }
  return p;
}

/** Ustawia palec `i`, żeby jego opuszka trafiła w punkt `target` (układ broni). */
function reachFinger(h: Placed, side: 1 | -1, i: number, target: Vector3): void {
  const goal = target.clone().sub(h.pos).applyQuaternion(inv.copy(h.quat).invert());
  goal.x *= side;
  const a = h.pose.f[i];
  const cost = (): number => {
    solveJoints(h.pose, i);
    probe.lerpVectors(jp[2], jp[3], 0.7).addScaledVector(v.set(-1, 0, 0).applyQuaternion(jq[2]), FINGERS[i].r[3] * 0.8);
    return probe.distanceToSquared(goal) + 1e-7 * (((a[2] - a[1] * 0.55) / 10) ** 2 + (a[3] / 14) ** 2);
  };
  settleFinger(a, cost);
}

/** Przewleka palec `i` przez pierścień o osi X i środku `center` (układ broni): przechodzi przez niego środkowy paliczek. */
function threadFinger(h: Placed, side: 1 | -1, i: number, center: Vector3): void {
  inv.copy(h.quat).invert();
  const goal = center.clone().sub(h.pos).applyQuaternion(inv);
  const axis = new Vector3(1, 0, 0).applyQuaternion(inv);
  goal.x *= side;
  axis.x *= side;
  const a = h.pose.f[i];
  const d = new Vector3();
  settleFinger(a, () => {
    solveJoints(h.pose, i);
    d.subVectors(jp[2], jp[1]);
    const l = d.length();
    const t = Math.min(0.85, Math.max(0.15, probe.subVectors(goal, jp[1]).dot(d) / (l * l)));
    probe.lerpVectors(jp[1], jp[2], t);
    return probe.distanceToSquared(goal) + 4e-5 * (1 - Math.abs(d.dot(axis)) / l) + 1e-7 * (((a[2] - a[1] * 0.55) / 10) ** 2 + (a[3] / 14) ** 2);
  });
}

/** Szuka kątów palca o najmniejszym koszcie, z krokiem malejącym od kilkunastu stopni do ułamka. */
function settleFinger(a: HandPose['f'][number], cost: () => number): void {
  let best = cost();
  for (let step = 14; step > 0.4; step *= 0.55)
    for (let it = 0; it < 5; it++)
      for (const [j, lo, hi] of REACH)
        for (const s of [step, -step]) {
          const old = a[j];
          a[j] = Math.min(hi, Math.max(lo, old + s));
          const c = cost();
          if (c < best) best = c;
          else a[j] = old;
        }
}
const REACH = [[0, -18, 80], [1, 0, 100], [2, 0, 60], [3, -10, 24]] as const;

const D = Math.PI / 180;
const at = (f: number, y: number, x = 0): Vector3 => new Vector3(x, y, -f);
const START: HandPose = { f: [[10, 12, 6, 3], [10, 12, 6, 0], [10, 12, 6, -2], [10, 12, 6, -5]], t: [-14, 0, 0, 0] };
const start = (t: HandPose['t'], curl = 10): HandPose => ({ f: START.f.map((f) => [curl, 12, 6, f[3]] as [number, number, number, number]), t });

/** Dłoń obejmująca pionowy uchwyt: chwyt pistoletowy, przedni chwyt albo magazynek. */
function onPost(cloud: Contact, side: 1 | -1, f: number, y: number, tilt: number, yaw: number, o: { raise?: number; thumb?: HandPose['t']; close?: Close; squeeze?: number } = {}): Placed {
  const c = Math.cos(tilt), s = Math.sin(tilt);
  // Oś uchwytu (w górę) pochylona do tyłu u dołu; palce idą w przód i na zewnątrz.
  const palm = new Vector3(-side * Math.cos(yaw), 0, -Math.sin(yaw));
  const fingers = new Vector3(side * Math.sin(yaw), 0, -Math.cos(yaw));
  const q = orient(side, fingers, palm).premultiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -tilt));
  palm.applyAxisAngle(new Vector3(1, 0, 0), -tilt);
  const mid = at(f, y).add(new Vector3(0, c, -s).multiplyScalar(o.raise ?? 0));
  const pos = press(cloud, q, side, [-0.0135, FINGERS[1].at[1], 0.034], mid, palm, o.squeeze);
  const pose = closeHand(cloud, pos, q, side, start(o.thumb ?? [6, 30, 0, 0]), o.close);
  if (!o.thumb) {
    // Kciuk ma kilka możliwych dróg wokół uchwytu; wygrywa ta, po której opuszka jest najbliżej jego osi.
    let best = Infinity;
    const t = pose.t;
    for (const a of [14, 24, 34, 44, 54]) {
      const p = closeHand(cloud, pos, q, side, { f: pose.f, t: [6, a, 0, 0] }, { skip: [0, 1, 2, 3], thumb: [58, 72, 78] });
      const tip = fingerJoints(p, 4)[3];
      tip.x *= side;
      const d = tip.applyQuaternion(q).add(pos).distanceTo(mid);
      if (d < best) {
        best = d;
        pose.t = p.t;
      }
    }
    if (best === Infinity) pose.t = t;
  }
  return { pos, quat: q, pose };
}

/** Lewa dłoń pod łożem: wnętrze do góry, palce na prawą stronę, kciuk po lewej wzdłuż lufy. */
function under(cloud: Contact, f: number, y: number, spread: number, roll: number): Placed {
  const palm = new Vector3(Math.sin(roll), Math.cos(roll), 0);
  const fingers = new Vector3(Math.cos(spread) * Math.cos(roll), -Math.cos(spread) * Math.sin(roll), -Math.sin(spread));
  const q = orient(-1, fingers, palm);
  const pos = press(cloud, q, -1, [-0.0145, 0.002, 0.02], at(f, y), palm);
  return { pos, quat: q, pose: closeHand(cloud, pos, q, -1, start([-20, -8, 0, 0]), { limit: [80, 78, 46], thumb: [40, 30, 30] }) };
}

/** Dłoń na przedmiocie bez chwytu pistoletowego: nóż, zawleczka, brzeg ładunku. */
function onItem(cloud: Contact, side: 1 | -1, fingers: Vector3, palm: Vector3, anchor: [number, number, number], where: Vector3, thumb: HandPose['t'], close?: Close): Placed {
  const q = orient(side, fingers, palm);
  const pos = press(cloud, q, side, anchor, where, palm);
  return { pos, quat: q, pose: closeHand(cloud, pos, q, side, start(thumb), close) };
}

/** Nóż, granaty i C4. Lewa dłoń przy granacie (`handle`) łapie zawleczkę. */
export function solveItem(id: 'knife' | 'c4' | 'nade', s: Spec, geo: PartGeo): HandSet {
  const g = s.grip;
  const cloud = new Contact(at(g.f, g.y)).add(geo.body).add(geo.mag).add(geo.slide);
  const out: HandSet = { right: null as unknown as Placed, fire: START, left: null, mag: null, handle: null, bolt: null, slap: null };
  if (id === 'knife' && g.ring) {
    // Chwyt odwrotny: ostrze wychodzi od strony małego palca, a wskazujący siedzi w pierścieniu.
    const q = orient(1, new Vector3(0, -0.94, 0.34), new Vector3(1, 0, 0));
    const pos = press(cloud, q, 1, [-0.0145, 0, 0.02], at(g.f, g.y), new Vector3(1, 0, 0));
    out.right = { pos, quat: q, pose: closeHand(cloud, pos, q, 1, start([2, 26, 0, 0]), { skip: [0] }) };
    threadFinger(out.right, 1, 0, at(...g.ring));
  } else if (id === 'knife') out.right = onItem(cloud, 1, new Vector3(0, -0.88, -0.48), new Vector3(-1, 0, 0), [-0.0145, 0, 0.02], at(g.f - 0.004, g.y), [-20, 16, 0, 0]);
  else if (id === 'nade') {
    out.right = onPost(cloud, 1, g.f, g.y, 0.12, 30 * D, { thumb: [-26, 10, 0, 0] });
    const pin = geo.extra;
    if (pin) {
      pin.computeBoundingBox();
      const c = pin.boundingBox!.getCenter(new Vector3());
      const cl = new Contact(c).add(pin);
      const q = orient(-1, new Vector3(0.75, 0.1, -0.65), new Vector3(0.55, -0.55, 0.62));
      const pos = v.set(0.034, 0.022, -0.036).applyQuaternion(q).negate().add(c).clone();
      out.handle = { pos, quat: q, pose: closeHand(cl, pos, q, -1, start([-4, 0, 8, 8], 40), { limit: [62, 70, 45], thumb: [26, 26, 26] }) };
    }
  } else {
    const hold = (side: 1 | -1): Placed => {
      const c = new Contact(at(g.f - 0.01, 0, side * 0.078)).add(geo.body).add(geo.slide);
      return onItem(c, side, new Vector3(-0.5 * side, -0.12, -0.85), new Vector3(-0.62 * side, 0.76, 0.1), [-0.0145, 0.006, 0.024], at(g.f - 0.01, -0.004, side * 0.07), [-24, -10, 0, 0]);
    };
    out.right = hold(1);
    out.left = hold(-1);
  }
  out.fire = out.right.pose;
  return out;
}

/** `tool` = pierwsza część dodatkowa, np. szybkoładowacz. */
export function solveHands(s: Spec, geo: PartGeo, tool: BufferGeometry | null = null): HandSet {
  const g = s.grip;
  const all = (c: Vector3): Contact => new Contact(c).add(geo.body).add(geo.mag).add(geo.slide);
  const cloud = all(at(g.f, g.y - 0.01));
  const cup = s.hold?.type === 'cup';
  const right = onPost(cloud, 1, g.f, g.y, g.tilt, 24 * D, { thumb: cup ? [-34, 14, 0, 0] : s.reload === 'shell' ? [16, -34, 0, 0] : undefined, close: { skip: [0] } });
  reachFinger(right, 1, 0, at(s.trigger[0] + 0.004, s.trigger[1], 0.003));
  const fire = clonePose(right.pose);
  const tmp: Placed = { pos: right.pos, quat: right.quat, pose: fire };
  reachFinger(tmp, 1, 0, at(s.trigger[0] - 0.004, s.trigger[1], 0.003));

  // Para pistoletów: druga dłoń to lustrzane odbicie pierwszej, a zeus niczego nie przeładowuje.
  if (s.reload === 'dual') return { right, fire, left: null, mag: null, handle: null, bolt: null, slap: null };

  let left: Placed | null = null;
  const h = s.hold;
  if (h?.type === 'under') left = under(all(at(h.f, h.y)), h.f, h.y, 34 * D, 24 * D);
  else if (h?.type === 'fore') left = onPost(all(at(h.f, h.y)), -1, h.f, h.y, h.tilt ?? 0, 0, { raise: -0.006 });
  else if (h) {
    // Pistolet oburącz: lewa dłoń obejmuje palce prawej, kciuk leży wzdłuż szkieletu.
    const c = all(at(h.f, h.y)).addHand(right, 1);
    left = onPost(c, -1, h.f + 0.012, h.y - 0.006, g.tilt + 0.5, -4 * D, { thumb: [30, -30, 8, 6], squeeze: 0.004, close: { squeeze: 0.0025, skip: [4] } });
  }

  if (s.reload === 'taser') return { right, fire, left, mag: null, handle: null, bolt: null, slap: null };
  if (s.reload === 'revolver') return { right, fire, left, ...revolver(s, geo, tool) };

  const m = s.magGrab;
  const magCloud = new Contact(at(m[0], m[1])).add(geo.mag);
  let mag: Placed | null = null;
  if (geo.mag && s.reload === 'shell') {
    // Nabój trzymany w opuszkach pod komorą.
    const q = orient(-1, new Vector3(0.45, 0.55, -0.7), new Vector3(0.35, 0.8, 0.45));
    mag = { pos: press(magCloud, q, -1, [-0.03, 0.02, -0.03], at(m[0], m[1]), new Vector3(0.2, 1, 0)), quat: q, pose: START };
    mag.pose = closeHand(magCloud, mag.pos, q, -1, start([-10, 0, 0, 0], 18), { limit: [60, 62, 40] });
  } else if (geo.mag && m[1] > 0) {
    // Magazynek na grzbiecie broni (P90): dłoń od góry.
    const q = orient(-1, new Vector3(0.72, -0.12, -0.68), new Vector3(0.2, -1, 0.1));
    const pos = press(magCloud, q, -1, [-0.0145, 0, 0.012], at(m[0] + 0.03, m[1]), new Vector3(0.2, -1, 0.1));
    mag = { pos, quat: q, pose: closeHand(magCloud, pos, q, -1, start([-10, -10, 0, 0])) };
  } else if (geo.mag && (s.reload === 'belt' || s.reload === 'bizon')) {
    // Skrzynka z taśmą i magazynek ślimakowy leżą na otwartej dłoni.
    mag = under(magCloud, m[0], m[1], 30 * D, (s.reload === 'belt' ? 20 : 14) * D);
  } else if (geo.mag) mag = onPost(magCloud, -1, m[0], m[1], s.magTilt, 6 * D, { raise: -0.004 });

  const hc = s.handle;
  const grab = all(at(...hc)).add(geo.extra);
  let handle: Placed | null = null;
  let bolt: Placed | null = null;
  const hook = (side: 1 | -1, fingers: Vector3, palm: Vector3, anchor: [number, number, number], thumb: HandPose['t'] = [-6, 0, 6, 6]): Placed => {
    const q = orient(side, fingers, palm);
    const pos = v.set(anchor[0] * side, anchor[1], anchor[2]).applyQuaternion(q).negate().add(at(...hc)).clone();
    return { pos, quat: q, pose: closeHand(grab, pos, q, side, start(thumb, 34), { limit: [64, 84, 56], squeeze: 0.002 }) };
  };
  if ((s.reload === 'belt' && hc[2] > 0) || (s.reload === 'shell' && s.action === 'auto')) bolt = hook(1, new Vector3(-0.8, 0.12, -0.6), new Vector3(-0.35, 0.45, 0.8), [-0.034, 0.01, -0.03]);
  else if (s.reload === 'bolt') bolt = hook(1, new Vector3(-0.42, 0.5, -0.76), new Vector3(-0.72, 0.1, 0.7), [-0.034, 0.012, -0.022]);
  else if (s.reload === 'pistol') handle = hook(-1, new Vector3(0.93, 0.05, -0.36), new Vector3(0.1, -1, -0.1), [-0.03, 0.004, -0.004]);
  else if (s.reload === 'ak' || s.reload === 'bizon') handle = hook(-1, new Vector3(0.86, 0.12, -0.5), new Vector3(0.1, -0.85, 0.5), [-0.036, 0.02, -0.036]);
  else if (s.reload === 'top' || s.reload === 'ar') handle = hook(-1, new Vector3(0.7, 0.1, -0.7), new Vector3(0.1, -0.9, 0.42), [-0.034, 0.012, -0.03]);
  else if (s.reload !== 'shell' && s.action !== 'pump') handle = hook(-1, new Vector3(0.4, 0.15, -0.9), new Vector3(0.75, -0.62, 0.2), [-0.03, 0.006, -0.02], s.hold?.type === 'under' || s.belt || s.clear ? [30, 24, 30, 30] : undefined);
  let slap: Placed | null = null;
  if (s.reload === 'ar') {
    const q = orient(-1, new Vector3(0.12, 0.62, -0.78), new Vector3(1, -0.05, 0.1));
    slap = { pos: v.set(0.0145, 0.004, 0.03).applyQuaternion(q).negate().add(at(0.066, 0.03, -0.026)).clone(), quat: q, pose: start([-6, 0, 6, 6], 6) };
  }
  if (s.reload === 'belt' && s.hinge) {
    const where = at(0.03, s.hinge[1] + 0.02, -0.004);
    slap = onItem(new Contact(where).add(geo.extra), -1, new Vector3(0.8, -0.1, -0.6), new Vector3(0.12, -1, 0.06), [-0.0145, 0.004, 0.012], where, [-18, 10, 0, 0], { limit: [58, 60, 40] });
  }
  return { right, fire, left, mag, handle, bolt, slap };
}

/** Rewolwer: lewa dłoń z szybkoładowaczem, na bębenku (`handle`) i nad kurkiem przy szybkim strzale (`bolt`). */
function revolver(s: Spec, geo: PartGeo, tool: BufferGeometry | null): Pick<HandSet, 'mag' | 'handle' | 'bolt' | 'slap'> {
  const m = s.magGrab;
  const load = new Contact(at(m[0], m[1])).add(tool);
  // Dłoń od spodu, wnętrzem do góry: nie zasłania komór, a przedramię schodzi prosto w dół kadru.
  const q = orient(-1, new Vector3(0.34, 0.3, -0.89), new Vector3(0.6, 0.76, 0.1));
  const pos = v.set(0.036, 0.006, -0.05).applyQuaternion(q).negate().add(at(m[0], m[1])).clone();
  const mag: Placed = { pos, quat: q, pose: closeHand(load, pos, q, -1, start([-4, 6, 4, 4], 22), { limit: [58, 66, 44], thumb: [40, 34, 34] }) };

  const c = at(0.046, m[1]);
  const drum = new Contact(c).add(geo.mag);
  const q2 = orient(-1, new Vector3(0.12, 0.42, -0.9), new Vector3(1, -0.12, 0.1));
  const p2 = press(drum, q2, -1, [-0.0145, 0.004, -0.01], c, new Vector3(1, 0, 0));
  const handle: Placed = { pos: p2, quat: q2, pose: closeHand(drum, p2, q2, -1, start([-14, 4, 0, 0]), { limit: [44, 46, 30], thumb: [30, 24, 24] }) };

  const h = at(...s.handle);
  const q3 = orient(-1, new Vector3(0.93, 0.12, -0.34), new Vector3(0.05, -0.93, 0.36));
  const p3 = v.set(0.016, 0.004, 0.012).applyQuaternion(q3).negate().add(h).clone();
  const bolt: Placed = { pos: p3, quat: q3, pose: start([-10, 0, 6, 6], 16) };
  return { mag, handle, bolt, slap: null };
}
