/** Ogień po granacie zapalającym: rozlewa się po podłodze, parzy, gaśnie sam albo zduszony dymem. */
import { Vector3 } from 'three';
import { SOLID_PLAYER, createTrace, type CollisionWorld } from '../physics/CollisionWorld';
import type { Team } from '../map/MapData';
import { U } from '../physics/PlayerMovement';
import type { Combatant } from '../state/Combatant';
import type { SimContext } from '../state/Sim';

/** Oba palą 7 s. Koktajl T sięga dalej, ale rozlewa się powoli; granat CT od razu zajmuje cały swój, mniejszy obszar. */
export const FIRE: Record<Team, { time: number; radius: number; spread: number }> = {
  T: { time: 7, radius: 150 * U, spread: 1.8 },
  CT: { time: 7, radius: 110 * U, spread: 0.18 },
};
export const FIRE_CELL = 0.5;
/** Pełna moc w HP/s; ogień dochodzi do niej po `RAMP` s stania w płomieniach. */
export const FIRE_DPS = 40;
const RAMP = 1;
/** Ogień gaśnie, gdy dym zasłoni więcej niż jedną trzecią plamy. */
const SMOTHER = 2 / 3;
const BURN_STEP = 0.2;

export interface FireCell {
  x: number;
  y: number;
  z: number;
  born: number;
}

export interface Fire {
  id: number;
  owner: Combatant;
  /** Strona rzucającego w chwili zapłonu: od niej zależą zasięg i tempo. */
  team: Team;
  pos: Vector3;
  start: number;
  end: number;
  cells: FireCell[];
  /** Kandydaci do zajęcia: komórka i droga od środka. */
  edge: { x: number; y: number; z: number; d: number }[];
  seen: Set<number>;
  /** Największa dotychczasowa liczba komórek. */
  peak: number;
}

const tr = createTrace();
const a = new Vector3();
const b = new Vector3();
const p = new Vector3();
const key = (x: number, z: number): number => Math.floor(x / FIRE_CELL) * 4096 + Math.floor(z / FIRE_CELL);
const center = (v: number): number => (Math.floor(v / FIRE_CELL) + 0.5) * FIRE_CELL;

export class FireSystem {
  readonly fires: Fire[] = [];
  /** Ile sekund zawodnik już płonie. */
  private readonly burning = new Map<number, number>();
  private nextBurn = 0;

  ignite(ctx: SimContext, owner: Combatant, id: number, at: Vector3, start = ctx.now): void {
    const pos = at.clone();
    const y = floorUnder(ctx.world, pos.x, pos.y + 0.3, pos.z, 0, 2);
    if (y !== null) pos.y = y;
    const f: Fire = { id, owner, team: owner.team, pos, start, end: start + FIRE[owner.team].time, cells: [], edge: [], seen: new Set(), peak: 0 };
    // Butelka mogła pęknąć przy samej ścianie: zaczynamy od najbliższej komórki w wolnej przestrzeni.
    let best = Infinity;
    const seed = { x: pos.x, y: pos.y, z: pos.z, d: 0 };
    for (let n = 0; n < 9; n++) {
      const x = center(pos.x + ((n % 3) - 1) * FIRE_CELL);
      const z = center(pos.z + (Math.floor(n / 3) - 1) * FIRE_CELL);
      const d = Math.hypot(x - pos.x, z - pos.z);
      if (d >= best) continue;
      const h = floorUnder(ctx.world, x, pos.y, z, 0.5, 1.2);
      if (h === null) continue;
      const top = Math.max(h, pos.y) + 0.12;
      if (!ctx.world.clear(a.set(pos.x, top, pos.z), b.set(x, top, z), SOLID_PLAYER)) continue;
      best = d;
      Object.assign(seed, { x, y: h, z });
    }
    f.edge.push(seed);
    f.seen.add(key(seed.x, seed.z));
    this.fires.push(f);
    ctx.bus.emit('fire', { pos: pos.clone(), id, who: owner });
  }

  /** Czy punkt przy podłodze leży w ogniu (z zapasem `pad`). */
  at(pos: Vector3, pad = 0): Fire | null {
    const r = FIRE_CELL * 0.75 + pad;
    for (const f of this.fires) {
      const reach = FIRE[f.team].radius + 0.6 + pad;
      if (Math.abs(pos.x - f.pos.x) > reach || Math.abs(pos.z - f.pos.z) > reach) continue;
      for (const c of f.cells) {
        if (Math.abs(pos.x - c.x) < r && Math.abs(pos.z - c.z) < r && pos.y > c.y - 0.6 && pos.y < c.y + 1.1) return f;
      }
    }
    return null;
  }

  update(ctx: SimContext, smoked: (p: Vector3) => boolean): void {
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i];
      this.spread(ctx, f);
      if (ctx.now >= f.end) this.out(ctx, i, false);
    }
    if (ctx.now < this.nextBurn) return;
    this.nextBurn = ctx.now + BURN_STEP;
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i];
      const n = f.cells.length;
      f.peak = Math.max(f.peak, n);
      f.cells = f.cells.filter((c) => !smoked(p.set(c.x, c.y + 0.35, c.z)));
      if (f.cells.length < n) f.edge.length = 0;
      // Dym przykrył dość dużą część plamy — reszta dogasa razem z nią.
      if (f.cells.length < f.peak * SMOTHER) this.out(ctx, i, true);
    }
    this.burn(ctx);
  }

  private out(ctx: SimContext, i: number, smothered: boolean): void {
    const f = this.fires[i];
    this.fires.splice(i, 1);
    ctx.bus.emit('fireOut', { id: f.id, pos: f.pos.clone(), smothered });
  }

  private spread(ctx: SimContext, f: Fire): void {
    if (!f.edge.length) return;
    const { radius, spread } = FIRE[f.team];
    const t = Math.min(1, (ctx.now - f.start) / spread);
    const reach = radius * (1 - (1 - t) * (1 - t));
    for (;;) {
      let k = -1;
      for (let i = 0; i < f.edge.length; i++) if (f.edge[i].d <= reach && (k < 0 || f.edge[i].d < f.edge[k].d)) k = i;
      if (k < 0) break;
      const e = f.edge[k];
      f.edge[k] = f.edge[f.edge.length - 1];
      f.edge.pop();
      f.cells.push({ x: e.x, y: e.y, z: e.z, born: ctx.now });
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dz) continue;
          const x = e.x + dx * FIRE_CELL;
          const z = e.z + dz * FIRE_CELL;
          // Mierzymy od środka w linii prostej, ale droga musi prowadzić przez sąsiadów.
          const d = Math.max(e.d + 0.05, Math.hypot(x - f.pos.x, z - f.pos.z) * (0.88 + 0.24 * jag(x, z, f.id)));
          if (d > radius || f.seen.has(key(x, z))) continue;
          const y = floorUnder(ctx.world, x, e.y, z, 0.5, 1.2);
          if (y === null) continue;
          const h = Math.max(y, e.y) + 0.12;
          if (!ctx.world.clear(a.set(e.x, h, e.z), b.set(x, h, z), SOLID_PLAYER)) continue;
          f.seen.add(key(x, z));
          f.edge.push({ x, y, z, d });
        }
      }
    }
    if (t >= 1) f.edge.length = 0;
  }

  private burn(ctx: SimContext): void {
    for (const c of ctx.combatants) {
      let hot: Fire | null = null;
      if (c.alive) {
        const f = this.fires.length ? this.at(c.body.pos) : null;
        // Jak przy HE: rzucającego rani zawsze, a kolegów tylko w trybach z ogniem do swoich.
        if (f && (f.owner === c || f.owner.team !== c.team || ctx.teamFire)) hot = f;
      }
      if (!hot) {
        const t = this.burning.get(c.id);
        if (t !== undefined) {
          if (t <= BURN_STEP) this.burning.delete(c.id);
          else this.burning.set(c.id, Math.min(t, RAMP) - BURN_STEP);
        }
        continue;
      }
      const t = (this.burning.get(c.id) ?? 0) + BURN_STEP;
      this.burning.set(c.id, t);
      ctx.damage(c, hot.owner, {
        amount: FIRE_DPS * BURN_STEP * Math.min(1, 0.25 + 0.75 * (t / RAMP)) + 0.01,
        group: 'legs',
        armorPen: 1,
        weapon: 'molotov',
        dir: p.copy(c.body.pos).sub(hot.pos).setY(0.3).normalize().clone(),
      });
    }
  }

  clear(): void {
    this.fires.length = 0;
    this.burning.clear();
    this.nextBurn = 0;
  }
}

/** Wysokość podłogi pod punktem albo null, gdy ściana, próg wyższy niż `up` lub przepaść głębsza niż `down`. */
function floorUnder(world: CollisionWorld, x: number, y: number, z: number, up: number, down: number): number | null {
  a.set(x, y + up + 0.05, z);
  b.set(x, y - down, z);
  world.raycast(a, b, SOLID_PLAYER, tr);
  if (tr.startSolid || tr.fraction >= 1 || tr.normal.y < 0.7) return null;
  return tr.end.y;
}

/** Poszarpany brzeg plamy, powtarzalny dla danego ognia. */
function jag(x: number, z: number, id: number): number {
  let h = Math.imul(Math.round(x * 4), 374761393) ^ Math.imul(Math.round(z * 4), 668265263) ^ Math.imul(id, 974711);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
