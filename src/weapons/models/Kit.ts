/**
 * Warsztat modeli broni. Układ autorski: f = do przodu (−Z), y = góra, x = prawo; jednostki to metry.
 * Fazowane krawędzie mają normalne płynnie przechodzące między ścianami, więc nawet mała liczba trójkątów wygląda na zaokrągloną.
 */
import { BufferAttribute, BufferGeometry, Color, Matrix4, ShapeUtils, Vector2, Vector3 } from 'three';
import { TEX, labelCell, paintBits, type Label, type Surf } from './Materials';
import { ZONE } from './Paints';

/** Punkt profilu [f, y] z opcjonalnym promieniem naroża; promień −1 = gładki punkt krzywej. */
export type P = readonly [number, number] | readonly [number, number, number];

interface RP {
  a: number;
  b: number;
  na: number;
  nb: number;
  /** Krawędziowość odcinka zaczynającego się w tym punkcie: 0 wklęsły, 0,5 płaski, 1 wypukły. */
  e: number;
}

/** Zaokrągla naroża łamanej. `s` = 1: normalna po prawej stronie kierunku ruchu, −1: po lewej. */
function corners(pts: readonly P[], closed: boolean, bevel: number, s: 1 | -1, lod: boolean): RP[] {
  const out: RP[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p1 = pts[i];
    const p0 = closed || i > 0 ? pts[(i + n - 1) % n] : null;
    const p2 = closed || i < n - 1 ? pts[(i + 1) % n] : null;
    let ax = 0, ay = 0, la = 0, bx = 0, by = 0, lb = 0;
    if (p0) {
      ax = p1[0] - p0[0];
      ay = p1[1] - p0[1];
      la = Math.hypot(ax, ay) || 1e-9;
      ax /= la;
      ay /= la;
    }
    if (p2) {
      bx = p2[0] - p1[0];
      by = p2[1] - p1[1];
      lb = Math.hypot(bx, by) || 1e-9;
      bx /= lb;
      by /= lb;
    }
    if (!p0 || !p2) {
      const dx = p0 ? ax : bx, dy = p0 ? ay : by;
      out.push({ a: p1[0], b: p1[1], na: dy * s, nb: -dx * s, e: 0.5 });
      continue;
    }
    const th = Math.atan2(ax * by - ay * bx, ax * bx + ay * by);
    const r0 = p1[2] ?? 0;
    const n1a = ay * s, n1b = -ax * s;
    if (r0 < 0 || Math.abs(th) < 0.03) {
      const h = th / 2;
      const c = Math.cos(h), sn = Math.sin(h);
      out.push({ a: p1[0], b: p1[1], na: n1a * c - n1b * sn, nb: n1a * sn + n1b * c, e: 0.5 });
      continue;
    }
    const convex = th * s > 0;
    let rr = convex ? Math.max(r0, bevel) : Math.max(r0, bevel * 0.5);
    const tan = Math.tan(Math.abs(th) / 2);
    const c = Math.min(rr * tan, 0.48 * Math.min(la, lb));
    rr = c / tan;
    const steps = rr < 1e-6 ? 0 : lod ? (r0 > 0.012 ? 2 : r0 > 0.004 ? 1 : 0) : r0 > Math.max(0.002, bevel * 1.5) ? Math.min(9, Math.max(2, Math.ceil((Math.abs(th) * Math.sqrt(rr)) / 0.042))) : 1;
    const k = 1 - Math.min(1, Math.max(0, (rr - 0.0014) / 0.0042));
    const e = convex ? 0.5 + 0.5 * k : 0.5 - 0.5 * k;
    if (steps === 0) {
      const c2 = Math.cos(th), s2 = Math.sin(th);
      out.push({ a: p1[0], b: p1[1], na: n1a, nb: n1b, e }, { a: p1[0], b: p1[1], na: n1a * c2 - n1b * s2, nb: n1a * s2 + n1b * c2, e: 0.5 });
      continue;
    }
    const sg = convex ? 1 : -1;
    const ca = p1[0] - ax * c - n1a * rr * sg, cb = p1[1] - ay * c - n1b * rr * sg;
    for (let q = 0; q <= steps; q++) {
      const t = (th * q) / steps;
      const ct = Math.cos(t), st = Math.sin(t);
      const na = n1a * ct - n1b * st, nb = n1a * st + n1b * ct;
      out.push({ a: ca + na * rr * sg, b: cb + nb * rr * sg, na, nb, e: q === steps ? 0.5 : e });
    }
  }
  return out;
}

export interface ProfOpts {
  /** Faza krawędzi bocznych. */
  b?: number;
  /** Liczba odcinków fazy — przy dużych promieniach (kolby, chwyty). */
  seg?: number;
  x?: number;
  holes?: readonly (readonly P[])[];
}
export interface LatheOpts {
  sides?: number;
  y?: number;
  x?: number;
  b?: number;
  /** Ścianki zamiast walca (śruby, lufy ośmiokątne). */
  flat?: boolean;
  /** Obrót wokół osi — ustawia ścianki. */
  roll?: number;
}
export interface Section {
  f: number;
  y: number;
  /** Szerokość (x) i wysokość (prostopadle do ścieżki). */
  w: number;
  h: number;
  /** Promień naroży. */
  r: number;
  x?: number;
  /** Mnożnik szerokości u góry i u dołu przekroju. */
  top?: number;
  bot?: number;
}
export interface Place {
  f?: number;
  y?: number;
  x?: number;
  /** Obrót: pitch podnosi przód, yaw skręca przód w prawo, roll przechyla w prawo. */
  pitch?: number;
  yaw?: number;
  roll?: number;
  scale?: number;
  mirror?: boolean;
}

const BLACK: Surf = { c: 0x050505, r: 0.95, m: 0, t: 3, w: 0 };
const tmpC = new Color();
const tmpV = new Vector3();
const m1 = new Matrix4();
const m2 = new Matrix4();

export class Kit {
  private pos: number[] = [];
  private nor: number[] = [];
  private uvs: number[] = [];
  private col: number[] = [];
  private srf: number[] = [];
  private edg: number[] = [];
  /** Napisy: numer pierwszego wierzchołka prostokąta i jego cztery współrzędne w atlasie. */
  private readonly labels: { at: number; uv: number[] }[] = [];
  private idx: number[] = [];
  private mat: Matrix4 | null = null;
  private flip = false;
  private cr = 0;
  private cg = 0;
  private cb = 0;
  private s: Surf = BLACK;
  /** Strefy malowania bieżącej powierzchni. */
  private bits = 0;

  /** `lod` = wersja uproszczona do świata: bez faz, z mniejszą liczbą boków i bez drobnicy; `mag` = cała bryła to magazynek, osobna strefa malowania. */
  constructor(readonly lod = false, private readonly mag = false) {}

  get triangles(): number {
    return this.idx.length / 3;
  }

  private surf(s: Surf): void {
    this.s = s;
    this.bits = paintBits(s);
    if (this.mag && this.bits) this.bits = ZONE.mag;
    tmpC.setHex(s.c);
    this.cr = tmpC.r;
    this.cg = tmpC.g;
    this.cb = tmpC.b;
  }

  /** Dodaje wierzchołek w układzie autorskim i zwraca jego indeks. */
  private vert(f: number, y: number, x: number, nf: number, ny: number, nx: number, u: number, v: number, e: number): number {
    let px = x, py = y, pz = -f, qx = nx, qy = ny, qz = -nf;
    if (this.mat) {
      tmpV.set(px, py, pz).applyMatrix4(this.mat);
      px = tmpV.x;
      py = tmpV.y;
      pz = tmpV.z;
      tmpV.set(qx, qy, qz).transformDirection(this.mat);
      qx = tmpV.x;
      qy = tmpV.y;
      qz = tmpV.z;
    }
    this.pos.push(px, py, pz);
    this.nor.push(qx, qy, qz);
    this.uvs.push(u, v);
    this.col.push(this.cr, this.cg, this.cb);
    // Wersja do świata niesie bity malowania w czwartej składowej barwy.
    if (this.lod) this.col.push(this.bits / 15);
    this.srf.push(this.s.r, this.s.m, this.s.w, (this.s.t | (this.bits << 3)) / 255);
    this.edg.push(e);
    return this.pos.length / 3 - 1;
  }
  private tri(a: number, b: number, c: number): void {
    if (this.flip) this.idx.push(a, c, b);
    else this.idx.push(a, b, c);
  }

  /** Elementy wyłącznie dla widoku z bliska. */
  hi(fn: () => void): this {
    if (!this.lod) fn();
    return this;
  }
  /** Wykonuje `fn` po obu stronach broni (s = 1 prawa, −1 lewa). */
  both(fn: (s: 1 | -1) => void): this {
    fn(1);
    fn(-1);
    return this;
  }
  /** Lokalny układ współrzędnych dla kolejnych brył. */
  at(p: Place, fn: () => void): this {
    const prev = this.mat, prevFlip = this.flip;
    m1.makeTranslation(p.x ?? 0, p.y ?? 0, -(p.f ?? 0));
    if (p.yaw) m1.multiply(m2.makeRotationY(-p.yaw));
    if (p.pitch) m1.multiply(m2.makeRotationX(p.pitch));
    if (p.roll) m1.multiply(m2.makeRotationZ(-p.roll));
    if (p.scale) m1.multiply(m2.makeScale(p.scale, p.scale, p.scale));
    if (p.mirror) {
      m1.multiply(m2.makeScale(-1, 1, 1));
      this.flip = !this.flip;
    }
    this.mat = prev ? prev.clone().multiply(m1) : m1.clone();
    fn();
    this.mat = prev;
    this.flip = prevFlip;
    return this;
  }

  private tiny(a: number, b: number, c: number): boolean {
    if (!this.lod) return false;
    const max = Math.max(a, b, c);
    const mid = a + b + c - max - Math.min(a, b, c);
    return max < 0.016 || mid < 0.0055;
  }

  /** Profil boczny [f, y] wytłoczony na szerokość `w`. */
  prof(pts: readonly P[], w: number, s: Surf, o: ProfOpts = {}): this {
    let f0 = 9, f1 = -9, y0 = 9, y1 = -9;
    for (const p of pts) {
      f0 = Math.min(f0, p[0]);
      f1 = Math.max(f1, p[0]);
      y0 = Math.min(y0, p[1]);
      y1 = Math.max(y1, p[1]);
    }
    if (this.tiny(f1 - f0, y1 - y0, w)) return this;
    this.surf(s);
    const x = o.x ?? 0;
    const b = this.lod ? 0 : Math.min(o.b ?? 0.0011, w * 0.45);
    const seg = this.lod ? 0 : (o.seg ?? 1);
    const ccw = (q: readonly P[]): readonly P[] => {
      let a = 0;
      for (let i = 0; i < q.length; i++) {
        const n = q[(i + 1) % q.length];
        a += q[i][0] * n[1] - n[0] * q[i][1];
      }
      return a < 0 ? [...q].reverse() : q;
    };
    const rings: { r: RP[]; s: 1 | -1 }[] = [{ r: corners(ccw(pts), true, b, 1, this.lod), s: 1 }];
    for (const h of this.lod ? [] : (o.holes ?? [])) rings.push({ r: corners(ccw(h), true, Math.min(b, 0.0008), 1, false), s: -1 });
    const bEdge = b < 0.003 ? 1 : Math.max(0.5, 1 - (b - 0.003) / 0.008);

    for (const { r, s: sg } of rings) {
      const hb = sg < 0 ? Math.min(b, 0.0008) : b;
      const quad = (i: number, xa: number, ia: number, ca: number, sa: number, xb: number, ib: number, cb: number, sb: number, ea: number, eb: number, arc: number): void => {
        const p = r[i], q = r[(i + 1) % r.length];
        const len = Math.hypot(q.a - p.a, q.b - p.b);
        if (len < 1e-7 && ia === ib) return;
        const v = (c: RP, xx: number, ins: number, cs: number, sn: number, e: number, u: number): number =>
          this.vert(c.a - c.na * ins, c.b - c.nb * ins, x + xx, c.na * cs * sg, c.nb * cs * sg, sn, u, xx, e);
        const a0 = v(p, xa, ia * sg * sg, ca, sa, ea, arc), a1 = v(q, xa, ia * sg * sg, ca, sa, ea, arc + len);
        const b0 = v(p, xb, ib * sg * sg, cb, sb, eb, arc), b1 = v(q, xb, ib * sg * sg, cb, sb, eb, arc + len);
        if (sg > 0) {
          this.tri(a0, a1, b1);
          this.tri(a0, b1, b0);
        } else {
          this.tri(a0, b1, a1);
          this.tri(a0, b0, b1);
        }
      };
      let arc = 0;
      for (let i = 0; i < r.length; i++) {
        const q = r[(i + 1) % r.length];
        const hw = w / 2 - hb;
        quad(i, -hw, 0, 1, 0, hw, 0, 1, 0, sg > 0 ? r[i].e : 1 - r[i].e, sg > 0 ? r[i].e : 1 - r[i].e, arc);
        for (let k = 0; k < seg && hb > 0; k++) {
          const p0 = (k / seg) * (Math.PI / 2), p1 = ((k + 1) / seg) * (Math.PI / 2);
          const c0 = Math.cos(p0), s0 = Math.sin(p0), c1 = Math.cos(p1), s1 = Math.sin(p1);
          const i0 = hb * (1 - c0) * sg, i1 = hb * (1 - c1) * sg;
          quad(i, hw + hb * s0, i0, c0, s0, hw + hb * s1, i1, c1, s1, bEdge, bEdge, arc);
          quad(i, -hw - hb * s1, i1, c1, -s1, -hw - hb * s0, i0, c0, -s0, bEdge, bEdge, arc);
        }
        arc += Math.hypot(q.a - r[i].a, q.b - r[i].b);
      }
    }
    // Denka z otworami.
    const loops = rings.map(({ r, s: sg }) => {
      const ins = (sg < 0 ? -Math.min(b, 0.0008) : b);
      const l: Vector2[] = [];
      for (const p of r) {
        const v = new Vector2(p.a - p.na * ins, p.b - p.nb * ins);
        const last = l[l.length - 1];
        if (!last || Math.hypot(last.x - v.x, last.y - v.y) > 1e-6) l.push(v);
      }
      if (l.length > 1 && Math.hypot(l[0].x - l[l.length - 1].x, l[0].y - l[l.length - 1].y) <= 1e-6) l.pop();
      return l;
    });
    const faces = ShapeUtils.triangulateShape(loops[0], loops.slice(1));
    const all = loops.flat();
    for (const side of [1, -1]) {
      const base = this.pos.length / 3;
      for (const v of all) this.vert(v.x, v.y, x + (side * w) / 2, 0, 0, side, v.x, v.y, 0.5);
      for (const [a, c, d] of faces) {
        const p = all[a], q = all[c], t = all[d];
        const up = (q.x - p.x) * (t.y - p.y) - (q.y - p.y) * (t.x - p.x) > 0;
        if (up === side > 0) this.tri(base + a, base + c, base + d);
        else this.tri(base + a, base + d, base + c);
      }
    }
    return this;
  }

  /** Przekrój [x, y] wytłoczony wzdłuż lufy od f0 do f1. */
  bar(pts: readonly P[], f0: number, f1: number, s: Surf, o: ProfOpts = {}): this {
    // Obrót o 90°: lokalne „do przodu" staje się osią x.
    return this.at({ f: (f0 + f1) / 2, yaw: Math.PI / 2 }, () => this.prof(pts, f1 - f0, s, o));
  }

  box(f: number, y: number, x: number, l: number, h: number, w: number, s: Surf, o: { b?: number; pitch?: number; yaw?: number; roll?: number; r?: number } = {}): this {
    if (this.tiny(l, h, w)) return this;
    const r = o.r ?? 0;
    const q: P[] = [[-l / 2, -h / 2, r], [l / 2, -h / 2, r], [l / 2, h / 2, r], [-l / 2, h / 2, r]];
    return this.at({ f, y, x, pitch: o.pitch, yaw: o.yaw, roll: o.roll }, () => this.prof(q, w, s, { b: o.b }));
  }

  /** Bryła obrotowa wokół osi lufy; profil [f, promień] od tyłu do przodu. */
  lathe(pts: readonly P[], s: Surf, o: LatheOpts = {}): this {
    let f0 = 9, f1 = -9, rm = 0;
    for (const p of pts) {
      f0 = Math.min(f0, p[0]);
      f1 = Math.max(f1, p[0]);
      rm = Math.max(rm, p[1]);
    }
    if (this.tiny(f1 - f0, rm * 2, rm * 2)) return this;
    this.surf(s);
    // Lufy, rury gazowe i sworznie zostają fabryczne — maluje się dopiero grubsze walce, np. tłumiki.
    if (rm < 0.0125) this.bits &= ZONE.blade | ZONE.mag;
    const ring = corners(pts, false, this.lod ? 0 : (o.b ?? Math.min(0.0009, rm * 0.2)), -1, this.lod);
    const sides = o.flat ? (o.sides ?? 6) : this.lod ? (rm > 0.012 ? 8 : 6) : (o.sides ?? Math.min(28, Math.max(8, Math.round(9 + rm * 700))));
    const y = o.y ?? 0, x = o.x ?? 0, roll = o.roll ?? 0;
    // Toczona stal ma ślady noża dookoła osi, a nie wzdłuż niej.
    const turned = s.t === TEX.steel;
    let len = 0;
    for (let i = 0; i < ring.length - 1; i++) {
      const p = ring[i], q = ring[i + 1];
      const l = Math.hypot(q.a - p.a, q.b - p.b);
      if (l < 1e-7) continue;
      if (o.flat) {
        for (let k = 0; k < sides; k++) {
          const a0 = roll + (k / sides) * Math.PI * 2, a1 = roll + ((k + 1) / sides) * Math.PI * 2, am = (a0 + a1) / 2;
          const c = Math.cos(am), sn = Math.sin(am);
          const v = (t: RP, a: number, u: number): number => this.vert(t.a, y + Math.cos(a) * t.b, x + Math.sin(a) * t.b, t.na, t.nb * c, t.nb * sn, turned ? a * rm : u, turned ? u : a * rm, p.e);
          const a = v(p, a0, len), b = v(q, a0, len + l), d = v(q, a1, len + l), e = v(p, a1, len);
          this.tri(a, d, b);
          this.tri(a, e, d);
        }
      } else {
        const base = this.pos.length / 3;
        for (const t of [p, q])
          for (let k = 0; k <= sides; k++) {
            const a = roll + (k / sides) * Math.PI * 2;
            const c = Math.cos(a), sn = Math.sin(a);
            const u = t === p ? len : len + l;
            this.vert(t.a, y + c * t.b, x + sn * t.b, t.na, t.nb * c, t.nb * sn, turned ? a * rm : u, turned ? u : a * rm, p.e);
          }
        for (let k = 0; k < sides; k++) {
          const a = base + k, b = a + sides + 1;
          this.tri(a, b + 1, b);
          this.tri(a, a + 1, b + 1);
        }
      }
      len += l;
    }
    return this;
  }

  /** Walec wzdłuż lufy; `bore` = ciemny otwór w przednim denku. */
  tube(f0: number, f1: number, y: number, r: number, s: Surf, o: LatheOpts & { r1?: number; bore?: number; rear?: number } = {}): this {
    const r1 = o.r1 ?? r;
    const pts: P[] = [[f0, o.rear ?? 0], [f0, r], [f1, r1]];
    pts.push([f1, o.bore ?? 0]);
    this.lathe(pts, s, { ...o, y });
    if (o.bore && !this.lod) this.lathe([[f1 - 0.0004, o.bore], [f1 - 0.018, o.bore], [f1 - 0.018, 0]], BLACK, { ...o, y, b: 0 });
    if (o.rear && !this.lod) this.lathe([[f0 + 0.018, 0], [f0 + 0.018, o.rear], [f0 + 0.0004, o.rear]], BLACK, { ...o, y, b: 0 });
    return this;
  }

  /** Walec w poprzek broni od x0 do x1. */
  pin(f: number, y: number, x0: number, x1: number, r: number, s: Surf, o: LatheOpts = {}): this {
    const a = Math.min(x0, x1), b = Math.max(x0, x1);
    return this.at({ f, y, yaw: Math.PI / 2 }, () => this.lathe([[a, 0], [a, r], [b, r], [b, 0]], s, o));
  }
  /** Walec pionowy. */
  post(f: number, x: number, y0: number, y1: number, r: number, s: Surf, o: LatheOpts & { r1?: number } = {}): this {
    return this.at({ f, x, pitch: Math.PI / 2 }, () => this.lathe([[y0, 0], [y0, r], [y1, o.r1 ?? r], [y1, 0]], s, o));
  }
  /**
   * Napis wybity na płaskim boku broni. `f`, `y` to początek i środek wiersza, `x` bok (ujemny = lewy), `h` wysokość pola (litery mają ok. połowy).
   * Prostokąt powtarza współrzędne detalu ścianki z `prof`, więc widać z niego tylko litery.
   */
  mark(l: Label, f: number, y: number, x: number, h: number, s: Surf): this {
    if (this.lod) return this;
    this.surf(s);
    const d = Math.sign(x), xx = x + d * 0.00012;
    const part = Math.min(1, (14 + l.length * 13) / 256), len = h * 8 * part;
    const [u, v] = labelCell(l);
    const f1 = f + d * len;
    const a = this.vert(f, y - h / 2, xx, 0, 0, d, f, y - h / 2, 0.5), b = this.vert(f1, y - h / 2, xx, 0, 0, d, f1, y - h / 2, 0.5);
    const c = this.vert(f1, y + h / 2, xx, 0, 0, d, f1, y + h / 2, 0.5), e = this.vert(f, y + h / 2, xx, 0, 0, d, f, y + h / 2, 0.5);
    this.tri(a, b, c);
    this.tri(a, c, e);
    this.labels.push({ at: a, uv: [u, v + 1 / 16, u + part / 2, v + 1 / 16, u + part / 2, v, u, v] });
    return this;
  }
  /** Śruba z nacięciem na boku broni. */
  screw(f: number, y: number, x: number, r: number, s: Surf, hex = false): this {
    if (this.lod) return this;
    const d = Math.sign(x) || 1;
    this.pin(f, y, x - d * 0.001, x + d * 0.0009, r, s, { sides: 12, b: 0.0004 });
    if (hex) return this.at({ f, y, yaw: Math.PI / 2 }, () => this.lathe(d > 0 ? [[x, r * 0.55], [x + 0.00095, r * 0.55], [x + 0.00095, 0]] : [[x - 0.00095, 0], [x - 0.00095, r * 0.55], [x, r * 0.55]], BLACK, { sides: 6, flat: true, b: 0 }));
    return this.box(f, y, x + d * 0.0005, r * 1.7, r * 0.34, 0.0012, BLACK, { b: 0, pitch: f * 97 });
  }

  /** Bryła rozpięta na przekrojach wzdłuż ścieżki w płaszczyźnie broni. `cap` = promień zaokrąglenia końców. */
  loft(sec: readonly Section[], s: Surf, o: { cap?: number; cap0?: number; cap1?: number; q?: number; e?: number } = {}): this {
    this.surf(s);
    const q = this.lod ? 1 : (o.q ?? 4);
    const n = sec.length;
    interface Ring { f: number; y: number; x: number; tf: number; ty: number; w: number; h: number; r: number; top: number; bot: number; bend: number; u: number }
    const rings: Ring[] = [];
    let u = 0;
    for (let i = 0; i < n; i++) {
      const c = sec[i], a = sec[Math.max(0, i - 1)], b = sec[Math.min(n - 1, i + 1)];
      const l = Math.hypot(b.f - a.f, b.y - a.y) || 1;
      if (i > 0) u += Math.hypot(c.f - a.f, c.y - a.y);
      const ring: Ring = { f: c.f, y: c.y, x: c.x ?? 0, tf: (b.f - a.f) / l, ty: (b.y - a.y) / l, w: c.w, h: c.h, r: c.r, top: c.top ?? 1, bot: c.bot ?? 1, bend: 0, u };
      const cap = i === 0 ? (o.cap0 ?? o.cap ?? 0.001) : i === n - 1 ? (o.cap1 ?? o.cap ?? 0.001) : 0;
      if (cap > 0 && !this.lod) {
        const steps = cap > 0.003 ? 3 : 1;
        const extra: Ring[] = [];
        const dir = i === 0 ? -1 : 1;
        for (let k = 1; k <= steps; k++) {
          const t = (k / steps) * (Math.PI / 2);
          const sh = cap * (1 - Math.cos(t)), out = cap * (Math.sin(t) - 1) * dir;
          extra.push({ ...ring, f: ring.f + ring.tf * out, y: ring.y + ring.ty * out, w: ring.w - sh * 2, h: ring.h - sh * 2, r: Math.max(0.0002, ring.r - sh), bend: t * dir });
        }
        ring.f -= ring.tf * cap * dir;
        ring.y -= ring.ty * cap * dir;
        if (i === 0) rings.push(...extra.reverse(), ring);
        else rings.push(ring, ...extra);
      } else rings.push(ring);
    }
    // Punkty przekroju: cztery ćwiartki narożne.
    const m = 4 * (q + 1);
    const base = this.pos.length / 3;
    const P3 = new Float32Array(rings.length * m * 3);
    const N3 = new Float32Array(rings.length * m * 3);
    rings.forEach((g, i) => {
      const uf = -g.ty, uy = g.tf;
      const r = Math.min(g.r, g.w / 2, g.h / 2);
      for (let c = 0; c < 4; c++)
        for (let k = 0; k <= q; k++) {
          const a = (c + k / q) * (Math.PI / 2);
          const ca = Math.cos(a), sa = Math.sin(a);
          const sx = c === 0 || c === 3 ? 1 : -1, sy = c < 2 ? 1 : -1;
          const py = sy * (g.h / 2 - r) + sa * r;
          const taper = g.bot + (g.top - g.bot) * (py / g.h + 0.5);
          const px = (sx * (g.w / 2 - r) + ca * r) * taper;
          const o3 = (i * m + c * (q + 1) + k) * 3;
          P3[o3] = g.f + uf * py;
          P3[o3 + 1] = g.y + uy * py;
          P3[o3 + 2] = g.x + px;
          const slope = ((g.top - g.bot) / g.h) * (g.w / 2);
          const nx = ca, nu = sa - slope * Math.abs(ca);
          N3[o3] = uf * nu;
          N3[o3 + 1] = uy * nu;
          N3[o3 + 2] = nx;
        }
    });
    rings.forEach((g, i) => {
      const i0 = Math.max(0, i - 1), i1 = Math.min(rings.length - 1, i + 1);
      let arc = 0;
      for (let j = 0; j < m; j++) {
        const o3 = (i * m + j) * 3;
        const a = (i0 * m + j) * 3, b = (i1 * m + j) * 3;
        let nf = N3[o3], ny = N3[o3 + 1], nx = N3[o3 + 2];
        if (g.bend !== 0) {
          const c = Math.cos(g.bend), sn = Math.sin(g.bend);
          nf = nf * c + g.tf * sn;
          ny = ny * c + g.ty * sn;
          nx *= c;
        } else {
          const df = P3[b] - P3[a], dy = P3[b + 1] - P3[a + 1], dx = P3[b + 2] - P3[a + 2];
          const l2 = df * df + dy * dy + dx * dx;
          if (l2 > 1e-12) {
            const d = (nf * df + ny * dy + nx * dx) / l2;
            nf -= df * d;
            ny -= dy * d;
            nx -= dx * d;
          }
        }
        const l = Math.hypot(nf, ny, nx) || 1;
        if (j > 0) arc += Math.hypot(P3[o3] - P3[o3 - 3], P3[o3 + 1] - P3[o3 - 2], P3[o3 + 2] - P3[o3 - 1]);
        const capped = g.bend !== 0 && (o.cap ?? 0) < 0.003;
        this.vert(P3[o3], P3[o3 + 1], P3[o3 + 2], nf / l, ny / l, nx / l, g.u, arc, capped ? 0.9 : (o.e ?? 0.5));
      }
    });
    for (let i = 0; i < rings.length - 1; i++)
      for (let j = 0; j < m; j++) {
        const a = base + i * m + j, b = base + i * m + ((j + 1) % m), c = a + m, d = b + m;
        this.tri(a, d, b);
        this.tri(a, c, d);
      }
    // Denka.
    for (const end of [0, rings.length - 1]) {
      const g = rings[end];
      const d = end === 0 ? -1 : 1;
      const c = this.vert(g.f, g.y, g.x, g.tf * d, g.ty * d, 0, 0, 0, 0.5);
      const first = c + 1;
      for (let j = 0; j < m; j++) {
        const o3 = (end * m + j) * 3;
        this.vert(P3[o3], P3[o3 + 1], P3[o3 + 2], g.tf * d, g.ty * d, 0, P3[o3 + 2], P3[o3 + 1], 0.5);
      }
      for (let j = 0; j < m; j++) {
        const a = first + j, b = first + ((j + 1) % m);
        if (d > 0) this.tri(c, b, a);
        else this.tri(c, a, b);
      }
    }
    return this;
  }

  /** Rurka po dowolnej krzywej [f, y, x]; punkty są wygładzane krzywą Catmulla-Roma. */
  wire(path: readonly (readonly [number, number, number])[], r: number, s: Surf, o: { sides?: number; steps?: number; sx?: number } = {}): this {
    if (this.lod && r < 0.0025) return this;
    this.surf(s);
    const steps = this.lod ? 1 : (o.steps ?? 5);
    const sides = this.lod ? 4 : (o.sides ?? 8);
    const pts: Vector3[] = [];
    const g = (i: number): readonly [number, number, number] => path[Math.min(path.length - 1, Math.max(0, i))];
    for (let i = 0; i < path.length - 1; i++)
      for (let k = 0; k < steps; k++) {
        const t = k / steps;
        const c = [0, 1, 2].map((j) => {
          const a = g(i - 1)[j], b = g(i)[j], d = g(i + 1)[j], e = g(i + 2)[j];
          return 0.5 * (2 * b + (d - a) * t + (2 * a - 5 * b + 4 * d - e) * t * t + (3 * b - a - 3 * d + e) * t * t * t);
        });
        pts.push(new Vector3(c[0], c[1], c[2]));
      }
    const last = path[path.length - 1];
    pts.push(new Vector3(last[0], last[1], last[2]));
    const base = this.pos.length / 3;
    const t = new Vector3(), a = new Vector3(), b = new Vector3(0.13, 0.21, 0.97);
    let len = 0;
    pts.forEach((p, i) => {
      t.copy(pts[Math.min(pts.length - 1, i + 1)]).sub(pts[Math.max(0, i - 1)]).normalize();
      b.addScaledVector(t, -b.dot(t)).normalize();
      a.crossVectors(t, b);
      if (i > 0) len += p.distanceTo(pts[i - 1]);
      for (let k = 0; k <= sides; k++) {
        const an = (k / sides) * Math.PI * 2;
        const c = Math.cos(an), sn = Math.sin(an);
        const nf = a.x * c + b.x * sn, ny = a.y * c + b.y * sn, nx = a.z * c + b.z * sn;
        this.vert(p.x + nf * r, p.y + ny * r, p.z + nx * r * (o.sx ?? 1), nf, ny, nx, len, an * r, 0.5);
      }
    });
    for (let i = 0; i < pts.length - 1; i++)
      for (let k = 0; k < sides; k++) {
        const p = base + i * (sides + 1) + k, q = p + sides + 1;
        this.tri(p, q, q + 1);
        this.tri(p, q + 1, p + 1);
      }
    return this;
  }

  /** Taśma o grubości `t` po łamanej z zaokrąglonymi narożami (kabłąk, zaczepy). */
  strap(path: readonly P[], t: number, w: number, s: Surf, o: ProfOpts = {}): this {
    const c = corners(path, false, 0, 1, this.lod);
    const a: P[] = [], b: P[] = [];
    for (const p of c) {
      a.push([p.a + (p.na * t) / 2, p.b + (p.nb * t) / 2, -1]);
      b.push([p.a - (p.na * t) / 2, p.b - (p.nb * t) / 2, -1]);
    }
    const fix = (l: P[]): void => {
      l[0] = [l[0][0], l[0][1]];
      l[l.length - 1] = [l[l.length - 1][0], l[l.length - 1][1]];
    };
    fix(a);
    fix(b);
    return this.prof([...a, ...b.reverse()], w, s, { b: Math.min(0.0008, t * 0.3), ...o });
  }

  /** Szyna Picatinny od f0 do f1 z wierzchem na wysokości y; `side` obraca ją wokół lufy (0 = góra). */
  rail(f0: number, f1: number, y: number, s: Surf, o: { cy?: number; roll?: number; h?: number } = {}): this {
    const cy = o.cy ?? 0;
    return this.at({ y: cy, roll: o.roll }, () => {
      const top = y - cy;
      const h = o.h ?? 0.009;
      this.bar([[-0.0078, top - h], [0.0078, top - h], [0.0078, top - 0.0034], [-0.0078, top - 0.0034]], f0, f1, s, { b: 0.0005 });
      if (this.lod) return void this.bar([[-0.0106, top - 0.0056], [0.0106, top - 0.0056], [0.0085, top], [-0.0085, top]], f0, f1, s);
      const n = Math.floor((f1 - f0 + 0.005) / 0.01);
      const off = (f1 - f0 - (n * 0.01 - 0.0048)) / 2;
      for (let i = 0; i < n; i++) {
        const a = f0 + off + i * 0.01;
        this.bar([[-0.0078, top - 0.0064], [0.0078, top - 0.0064], [0.0106, top - 0.0038], [0.0106, top - 0.0026], [0.0082, top], [-0.0082, top], [-0.0106, top - 0.0026], [-0.0106, top - 0.0038]], a, a + 0.0052, s, { b: 0 });
      }
    });
  }

  /** Dołącza gotową geometrię (kule itp.) w układzie three (−Z = przód). */
  raw(g: BufferGeometry, s: Surf, e = 0.5): this {
    this.surf(s);
    const p = g.getAttribute('position'), n = g.getAttribute('normal');
    const base = this.pos.length / 3;
    for (let i = 0; i < p.count; i++) this.vert(-p.getZ(i), p.getY(i), p.getX(i), -n.getZ(i), n.getY(i), n.getX(i), p.getX(i) - p.getZ(i), p.getY(i), e);
    const ix = g.index;
    const c = ix ? ix.count : p.count;
    for (let i = 0; i < c; i += 3) this.tri(base + (ix ? ix.getX(i) : i), base + (ix ? ix.getX(i + 1) : i + 1), base + (ix ? ix.getX(i + 2) : i + 2));
    g.dispose();
    return this;
  }

  /** Zwraca gotową geometrię albo null, gdy nic nie dodano. */
  build(): BufferGeometry | null {
    if (!this.idx.length) return null;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), this.lod ? 4 : 3));
    if (!this.lod) {
      const u8 = (a: number[]): Uint8Array => {
        const o = new Uint8Array(a.length);
        for (let i = 0; i < a.length; i++) o[i] = Math.round(Math.min(1, Math.max(0, a[i])) * 255);
        return o;
      };
      g.setAttribute('kuv', new BufferAttribute(new Float32Array(this.uvs), 2));
      g.setAttribute('surf', new BufferAttribute(u8(this.srf), 4, true));
      g.setAttribute('edge', new BufferAttribute(new Float32Array(this.edg), 1));
      if (this.labels.length) {
        const mark = new Float32Array((this.pos.length / 3) * 2);
        for (const { at, uv } of this.labels) mark.set(uv, at * 2);
        g.setAttribute('mark', new BufferAttribute(mark, 2));
      }
    }
    const n = this.pos.length / 3;
    g.setIndex(new BufferAttribute(n > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx), 1));
    return g;
  }
}
