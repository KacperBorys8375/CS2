/** Radar: gotowy plan mapy obracany pod graczem, koledzy w swoich barwach, bomba i ostatnio widziani wrogowie. */
import { MAP_SIZE, type MapDef } from '../map/MapData';
import { SOLID_PLAYER, type Brush } from '../physics/CollisionWorld';
import type { Combatant } from '../state/Combatant';
import type { Match } from '../state/Match';
import { TEAM_COLOR, playerColor } from './Avatar';

/** Piksele planu na metr. */
const PX = 10;
const N = MAP_SIZE * PX;
const HALF = MAP_SIZE / 2;
/** Ile metrów mieści się w średnicy radaru przy przybliżeniu 1. */
const SPAN = 50;
const ENEMY_TTL = 3;
const INTERVAL = 1 / 30;
const FIRE_RADIUS = 2.6;
const SMOKE_RADIUS = 3.4;
/** Zasięg słyszalności biegu, lądowania i przeładowania w metrach (1100 jednostek) oraz czas znikania pierścienia. */
const HEARD = 28;
const HEARD_FADE = 0.55;
const RED = '#ff4a3d';
const FONT = 'Bahnschrift, "Arial Narrow", sans-serif';

const SIDES = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
/** Szerokość obrysu ścian w pikselach planu. */
const EDGE = 4;

/** Plan na kartę w menu, przycięty do grywalnego terenu. */
export function mapThumb(map: MapDef): HTMLCanvasElement {
  const { x0, x1, z0, z1 } = map.view;
  const size = Math.max(x1 - x0, z1 - z0) * 1.14;
  const cv = document.createElement('canvas');
  cv.width = cv.height = 640;
  cv.getContext('2d')!.drawImage(drawMapPlan(map), ((x0 + x1 - size) / 2 + HALF) * PX, ((z0 + z1 - size) / 2 + HALF) * PX, size * PX, size * PX, 0, 0, 640, 640);
  return cv;
}

/** Plan mapy z góry: jasne podłogi, wyższe poziomy jaśniejsze, skrzynie, uskoki i obrys ścian. */
export function drawMapPlan(map: MapDef, sites = true): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const g = cv.getContext('2d')!;
  const img = g.createImageData(N, N);
  const px = img.data;
  const open = new Uint8Array(N * N);
  const height = new Float32Array(N * N);
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const x = (i + 0.5) / PX - HALF;
      const z = (j + 0.5) / PX - HALF;
      if (!map.isOpen(x, z)) continue;
      const k = j * N + i;
      open[k] = 1;
      height[k] = map.groundAt(x, z);
    }
  const block = new Uint8Array(N * N);
  for (const b of map.collision.brushes) if (b.mask & SOLID_PLAYER) stampBrush(b, open, height, block);

  const put = (k: number, v: number, a: number): void => {
    px[k * 4] = v;
    px[k * 4 + 1] = v;
    px[k * 4 + 2] = v + 3;
    px[k * 4 + 3] = a;
  };
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const k = j * N + i;
      if (!open[k]) continue;
      const base = 122 + height[k] * 26;
      put(k, block[k] ? base * 0.66 : base, 235);
      // Uskok między poziomami i krawędź skrzyni: cienka linia po wyższej stronie.
      for (const [di, dj] of SIDES) {
        const ni = i + di;
        const nj = j + dj;
        if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
        const q = nj * N + ni;
        if (!open[q]) continue;
        if (height[k] - height[q] > 0.45) put(k, 226, 245);
        else if (block[k] && !block[q]) put(k, 58, 240);
      }
    }
  // Obrys: jasna linia tuż za ścianą, z miękkim ciemnym otokiem dla kontrastu na jasnym niebie.
  for (let j = 0; j < N; j++)
    for (let i = 0; i < N; i++) {
      const k = j * N + i;
      if (open[k]) continue;
      // Korytarze mają co najmniej metr, więc osiem punktów na skraju wystarczy, żeby odrzucić wnętrza ścian.
      let near = false;
      for (let q = 0; q < 9 && !near; q++) {
        const ni = i + ((q % 3) - 1) * EDGE;
        const nj = j + (Math.floor(q / 3) - 1) * EDGE;
        near = ni >= 0 && nj >= 0 && ni < N && nj < N && open[nj * N + ni] === 1;
      }
      if (!near) continue;
      let best = 99;
      for (let dj = -EDGE; dj <= EDGE; dj++)
        for (let di = -EDGE; di <= EDGE; di++) {
          const ni = i + di;
          const nj = j + dj;
          if (ni < 0 || nj < 0 || ni >= N || nj >= N || !open[nj * N + ni]) continue;
          best = Math.min(best, Math.hypot(di, dj));
        }
      if (best <= 2.3) put(k, 236, 235);
      else if (best <= EDGE) put(k, 8, 120);
    }
  g.putImageData(img, 0, 0);
  // Bazy w barwach drużyn, tylko na podłodze.
  g.globalCompositeOperation = 'source-atop';
  for (const [team, color] of [['T', 'rgba(226,150,46,0.34)'], ['CT', 'rgba(70,140,220,0.34)']] as const) {
    const r = map.buyZones[team];
    g.fillStyle = color;
    g.fillRect((r.x0 + HALF) * PX, (r.z0 + HALF) * PX, (r.x1 - r.x0) * PX, (r.z1 - r.z0) * PX);
  }
  g.globalCompositeOperation = 'source-over';

  for (const site of sites ? map.siteIds : []) {
    const r = map.sites[site];
    g.fillStyle = 'rgba(226,120,46,0.30)';
    g.strokeStyle = 'rgba(255,176,96,0.75)';
    g.lineWidth = 2;
    const w = (r.x1 - r.x0) * PX;
    const h = (r.z1 - r.z0) * PX;
    g.fillRect((r.x0 + HALF) * PX, (r.z0 + HALF) * PX, w, h);
    g.strokeRect((r.x0 + HALF) * PX, (r.z0 + HALF) * PX, w, h);
  }
  return cv;
}

/** Zaznacza rzut skrzyni lub pojazdu stojącego na podłodze; ściany, stropy i rampy pomija. */
function stampBrush(b: Brush, open: Uint8Array, height: Float32Array, block: Uint8Array): void {
  const w = b.max.x - b.min.x;
  const d = b.max.z - b.min.z;
  if (w > 9 || d > 9 || w * d < 0.4 || b.max.y - b.min.y < 0.5) return;
  const y = Math.min(b.max.y - 0.05, b.min.y + 0.4);
  const i0 = Math.max(0, Math.floor((b.min.x + HALF) * PX));
  const i1 = Math.min(N - 1, Math.ceil((b.max.x + HALF) * PX));
  const j0 = Math.max(0, Math.floor((b.min.z + HALF) * PX));
  const j1 = Math.min(N - 1, Math.ceil((b.max.z + HALF) * PX));
  const mid = Math.floor((j0 + j1) / 2) * N + Math.floor((i0 + i1) / 2);
  // Coś, co wisi nad głową albo tworzy podłogę, nie jest przeszkodą.
  if (!open[mid] || b.min.y > height[mid] + 1 || b.max.y < height[mid] + 0.45) return;
  for (let j = j0; j <= j1; j++)
    for (let i = i0; i <= i1; i++) {
      const x = (i + 0.5) / PX - HALF;
      const z = (j + 0.5) / PX - HALF;
      let inside = true;
      for (let p = 0; p < b.planeCount && inside; p++) {
        const o = p * 4;
        inside = b.planes[o] * x + b.planes[o + 1] * y + b.planes[o + 2] * z <= b.planes[o + 3];
      }
      if (inside) block[j * N + i] = 1;
    }
}

export interface RadarView {
  x: number;
  z: number;
  yaw: number;
  zoom: number;
  rotate: boolean;
  /** Obserwator bez drużyny widzi wszystkich. */
  allSeeing: boolean;
  /** Pod tabelą wyników radar pokazuje całą mapę jako kwadrat. */
  full: boolean;
}

export class Radar {
  readonly canvas = document.createElement('canvas');
  readonly plan: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly fires = new Map<number, { x: number; z: number }>();
  private cone: CanvasGradient | null = null;
  private next = 0;
  /** Rozmiar bufora na następne rysowanie; zmiana czyści obraz, więc robi ją dopiero `draw`. */
  private size = 320;
  private wasFull = false;
  /** Kiedy gracz ostatnio narobił hałasu. */
  private loudAt = -10;
  private match: Match | null = null;
  // Przekształcenie świat → radar z bieżącego rysowania; pola zamiast tablic, żeby nie śmiecić co klatkę.
  private cs = 1;
  private sn = 0;
  private k = 1;
  private ox = 0;
  private oz = 0;
  /** Czy pokazywać bombsite'y; w trybach bez bomby tylko by myliły. */
  private sites = true;
  private px = 0;
  private py = 0;

  constructor(private readonly map: MapDef) {
    this.canvas.className = 'radar';
    this.canvas.width = this.canvas.height = this.size;
    this.ctx = this.canvas.getContext('2d')!;
    this.plan = drawMapPlan(map);
    // Bufor dokładnie w rozmiarze na ekranie: ostre linie bez zbędnych pikseli.
    new ResizeObserver(([e]) => {
      const n = Math.round(e.contentRect.width * (window.devicePixelRatio || 1));
      if (n < 40 || n === this.size) return;
      this.size = n;
      this.next = 0;
    }).observe(this.canvas);
  }

  /** Nowa mapa pod tym samym opisem: rysujemy plan od nowa. */
  redraw(): void {
    this.plan.getContext('2d')!.clearRect(0, 0, this.plan.width, this.plan.height);
    this.plan.getContext('2d')!.drawImage(drawMapPlan(this.map, this.sites), 0, 0);
    this.next = 0;
  }

  bind(match: Match): void {
    if (this.sites !== match.mode.bomb) {
      this.sites = match.mode.bomb;
      this.redraw();
    }
    this.fires.clear();
    this.next = 0;
    this.loudAt = -10;
    this.match = match;
    match.bus.on('footstep', (e) => e.loud >= 1 && this.loud(e.who));
    match.bus.on('land', (e) => this.loud(e.who));
    match.bus.on('reload', (e) => this.loud(e.who));
    match.bus.on('fire', (e) => this.fires.set(e.id, { x: e.pos.x, z: e.pos.z }));
    match.bus.on('fireOut', (e) => this.fires.delete(e.id));
    match.bus.on('roundStart', () => this.fires.clear());
  }

  private loud(who: Combatant): void {
    if (who === this.match?.human) this.loudAt = performance.now() / 1000;
  }

  /** Biały pierścień: dokąd słychać gracza. */
  private drawNoise(me: Combatant, t: number, u: number): void {
    const k = (t - this.loudAt) / HEARD_FADE;
    if (k >= 1) return;
    this.place(me.body.pos.x, me.body.pos.z);
    const c = this.ctx;
    c.globalAlpha = 0.7 * (1 - k);
    c.strokeStyle = '#fff';
    c.lineWidth = 1.5 * u;
    c.beginPath();
    c.arc(this.px, this.py, Math.min(HEARD * this.k, this.canvas.width / 2 - 3 * u) * Math.min(1, 0.6 + k * 1.6), 0, 7);
    c.stroke();
    c.globalAlpha = 1;
  }

  private place(wx: number, wz: number): void {
    const S = this.canvas.width;
    const dx = (wx - this.ox) * this.k;
    const dz = (wz - this.oz) * this.k;
    this.px = S / 2 + dx * this.cs - dz * this.sn;
    this.py = S / 2 + dx * this.sn + dz * this.cs;
  }

  /** Dosuwa punkt do krawędzi; zwraca true, gdy leżał poza radarem. */
  private clamp(margin: number, full: boolean): boolean {
    const S = this.canvas.width;
    const R = S / 2 - margin;
    const dx = this.px - S / 2;
    const dy = this.py - S / 2;
    const d = full ? Math.max(Math.abs(dx), Math.abs(dy)) : Math.hypot(dx, dy);
    if (d <= R) return false;
    this.px = S / 2 + (dx / d) * R;
    this.py = S / 2 + (dy / d) * R;
    return true;
  }

  draw(match: Match, me: Combatant, v: RadarView): void {
    const t = performance.now() / 1000;
    if (t < this.next && v.full === this.wasFull) return;
    this.next = t + INTERVAL;
    this.wasFull = v.full;
    if (this.size !== this.canvas.width) {
      this.canvas.width = this.canvas.height = this.size;
      this.cone = null;
    }

    const c = this.ctx;
    const S = this.canvas.width;
    const u = S / 250;
    const yaw = v.full || !v.rotate ? 0 : v.yaw;
    const { view } = this.map;
    this.k = v.full ? S / (Math.max(view.x1 - view.x0, view.z1 - view.z0) + 4) : (S / SPAN) * v.zoom;
    this.cs = Math.cos(yaw);
    this.sn = Math.sin(yaw);
    this.ox = v.full ? (view.x0 + view.x1) / 2 : v.x;
    this.oz = v.full ? (view.z0 + view.z1) / 2 : v.z;

    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, S, S);
    const m = this.k / PX;
    c.setTransform(this.cs * m, this.sn * m, -this.sn * m, this.cs * m, S / 2, S / 2);
    c.drawImage(this.plan, -(this.ox + HALF) * PX, -(this.oz + HALF) * PX);
    c.setTransform(1, 0, 0, 1, 0, 0);

    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `700 ${Math.round(20 * u)}px ${FONT}`;
    c.lineWidth = 4 * u;
    c.strokeStyle = 'rgba(0,0,0,0.6)';
    c.lineJoin = 'round';
    for (const site of this.sites ? this.map.siteIds : []) {
      const r = this.map.sites[site];
      this.place((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2);
      this.clamp(14 * u, v.full);
      c.strokeText(site, this.px, this.py + u);
      c.fillStyle = '#ffc98a';
      c.fillText(site, this.px, this.py + u);
    }

    const now = match.now;
    for (const sm of match.grenades.smokes) {
      this.place(sm.pos.x, sm.pos.z);
      c.globalAlpha = Math.min(1, (sm.end - now) / 2) * 0.75;
      this.disc(SMOKE_RADIUS * this.k, '#dfe3e6');
    }
    c.globalAlpha = 0.7;
    for (const f of this.fires.values()) {
      this.place(f.x, f.z);
      this.disc(FIRE_RADIUS * this.k, '#ff7a2e');
    }
    c.globalAlpha = 1;

    if (me.alive) this.drawCone(me, yaw, v, u);
    this.drawPlayers(match, me, v, yaw, u);
    this.drawBomb(match, me, v, u);
    if (me.alive && !v.allSeeing) {
      this.drawNoise(me, t, u);
      this.place(me.body.pos.x, me.body.pos.z);
      this.self(yaw - me.yaw, u);
    }
  }

  private disc(r: number, color: string): void {
    const c = this.ctx;
    c.fillStyle = color;
    c.beginPath();
    c.arc(this.px, this.py, r, 0, 7);
    c.fill();
  }

  private drawCone(me: Combatant, yaw: number, v: RadarView, u: number): void {
    const c = this.ctx;
    const r = (v.full ? 60 : 95) * u;
    if (!this.cone) {
      this.cone = c.createRadialGradient(0, 0, 0, 0, 0, 95 * u);
      this.cone.addColorStop(0, 'rgba(255,255,255,0.42)');
      this.cone.addColorStop(1, 'rgba(255,255,255,0)');
    }
    this.place(me.body.pos.x, me.body.pos.z);
    c.translate(this.px, this.py);
    c.rotate(yaw - me.yaw);
    c.fillStyle = this.cone;
    c.beginPath();
    c.moveTo(0, 0);
    c.arc(0, 0, r, -Math.PI / 2 - 0.78, -Math.PI / 2 + 0.78);
    c.closePath();
    c.fill();
    c.setTransform(1, 0, 0, 1, 0, 0);
  }

  private drawPlayers(match: Match, me: Combatant, v: RadarView, yaw: number, u: number): void {
    const c = this.ctx;
    const now = match.now;
    for (const o of match.combatants) {
      if (o === me && !v.allSeeing) continue;
      if (o.team === me.team || v.allSeeing) {
        this.place(o.body.pos.x, o.body.pos.z);
        const color = v.allSeeing ? TEAM_COLOR[o.team] : playerColor(o);
        const edge = this.clamp(9 * u, v.full);
        if (!o.alive) this.cross(color, u);
        else this.dot(yaw - o.yaw, color, (edge ? 5 : 6.5) * u, u);
        continue;
      }
      if (!o.alive || o.spottedUntil <= 0) continue;
      const fade = (now - o.spottedUntil) / ENEMY_TTL;
      if (fade >= 1) continue;
      if (fade < 0) {
        this.place(o.body.pos.x, o.body.pos.z);
        this.clamp(9 * u, v.full);
        this.dot(yaw - o.yaw, RED, 6.5 * u, u);
      } else {
        this.place(o.spottedPos.x, o.spottedPos.z);
        this.clamp(9 * u, v.full);
        c.globalAlpha = 1 - fade * fade;
        c.font = `700 ${Math.round(19 * u)}px ${FONT}`;
        c.lineWidth = 3.5 * u;
        c.strokeStyle = 'rgba(0,0,0,0.75)';
        c.strokeText('?', this.px, this.py);
        c.fillStyle = RED;
        c.fillText('?', this.px, this.py);
        c.globalAlpha = 1;
      }
    }
  }

  private drawBomb(match: Match, me: Combatant, v: RadarView, u: number): void {
    const b = match.bomb;
    const own = v.allSeeing || me.team === 'T';
    const planted = b.state === 'planted';
    if (!planted && !(own && (b.state === 'dropped' || b.state === 'carried'))) return;
    this.place(b.pos.x, b.pos.z);
    this.clamp(11 * u, v.full);
    // Niesiona bomba to mały znacznik przy kropce, żeby nie zasłaniać zawodnika.
    if (b.state === 'carried') {
      if (b.carrier === me && !v.allSeeing) return;
      this.px += 8 * u;
      this.py -= 8 * u;
    }
    if (planted) {
      const k = (match.now * 1.6) % 1;
      this.ctx.globalAlpha = 0.55 * (1 - k);
      this.disc((8 + 14 * k) * u, RED);
      this.ctx.globalAlpha = 1;
    }
    const c = this.ctx;
    const s = (b.state === 'carried' ? 4 : 7) * u;
    c.fillStyle = 'rgba(0,0,0,0.8)';
    c.fillRect(this.px - s - 1.5 * u, this.py - s * 0.8 - 1.5 * u, s * 2 + 3 * u, s * 1.6 + 3 * u);
    c.fillStyle = planted ? RED : '#ffb03a';
    c.fillRect(this.px - s, this.py - s * 0.8, s * 2, s * 1.6);
    if (b.state === 'carried') return;
    c.fillStyle = 'rgba(0,0,0,0.8)';
    c.fillRect(this.px - s * 0.6, this.py - s * 0.4, s * 1.2, s * 0.45);
  }

  private dot(a: number, color: string, r: number, u: number): void {
    const c = this.ctx;
    c.translate(this.px, this.py);
    c.rotate(a);
    c.beginPath();
    c.moveTo(0, -r * 1.95);
    c.lineTo(r * 0.8, -r * 0.6);
    c.arc(0, 0, r, -0.64, Math.PI + 0.64);
    c.closePath();
    c.strokeStyle = 'rgba(0,0,0,0.85)';
    c.lineWidth = 2.5 * u;
    c.stroke();
    c.fillStyle = color;
    c.fill();
    c.setTransform(1, 0, 0, 1, 0, 0);
  }

  private self(a: number, u: number): void {
    const c = this.ctx;
    const r = 7.5 * u;
    c.translate(this.px, this.py);
    c.rotate(a);
    c.beginPath();
    c.moveTo(0, -r * 1.35);
    c.lineTo(r * 0.95, r * 0.95);
    c.lineTo(0, r * 0.45);
    c.lineTo(-r * 0.95, r * 0.95);
    c.closePath();
    c.strokeStyle = 'rgba(0,0,0,0.85)';
    c.lineWidth = 3 * u;
    c.stroke();
    c.fillStyle = '#fff';
    c.fill();
    c.setTransform(1, 0, 0, 1, 0, 0);
  }

  private cross(color: string, u: number): void {
    const c = this.ctx;
    const r = 4.5 * u;
    c.beginPath();
    c.moveTo(this.px - r, this.py - r);
    c.lineTo(this.px + r, this.py + r);
    c.moveTo(this.px + r, this.py - r);
    c.lineTo(this.px - r, this.py + r);
    c.strokeStyle = 'rgba(0,0,0,0.8)';
    c.lineWidth = 5 * u;
    c.stroke();
    c.strokeStyle = color;
    c.lineWidth = 2.5 * u;
    c.stroke();
  }
}
