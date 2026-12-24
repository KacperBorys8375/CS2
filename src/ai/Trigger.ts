/** Palec na spuście: długość serii, przerwy, tryby ognia i zatrzymanie przed strzałem — zależnie od broni i dystansu. */
import { DEG, type Rng } from '../engine/math';
import { activeGun, type Combatant, type UserCmd } from '../state/Combatant';
import { GUNS, type GunDef } from '../weapons/WeaponDefs';
import { currentInaccuracy, maxSpeedOf } from '../weapons/WeaponSystem';
import type { DifficultyDef } from './Difficulty';

/** Do tylu metrów bronią da się sensownie strzelać w biegu; 0 = zawsze trzeba się zatrzymać. */
export function runRange(def: GunDef): number {
  if (def.kind === 'smg') return 11;
  if (def.kind === 'shotgun') return 14;
  if (def.kind === 'taser') return 5;
  // Pistolety różnią się karą za ruch: Tec-9 i Five-SeveN lubią bieg, Deagle nie.
  if (def.kind === 'pistol') return def.acc.move < 12 ? 10 : def.acc.move < 25 ? 7 : 0;
  return 0;
}

/** Dystans, na który warto podejść z tą bronią. */
export function bestRange(def: GunDef): number {
  if (def.kind === 'shotgun') return def.id === 'sawedoff' || def.id === 'mag7' ? 4 : 5.5;
  if (def.kind === 'smg') return 8;
  return Infinity;
}

/** Skuteczny zasięg: dalej nie ma po co naciskać spustu. */
export function maxRange(def: GunDef): number {
  if (def.kind === 'shotgun') return def.id === 'sawedoff' ? 8 : def.id === 'mag7' ? 10 : 15;
  if (def.kind === 'taser') return 3.9;
  return Infinity;
}

export class Trigger {
  private from = 0;
  private limit = 4;
  private pauseUntil = 0;
  /** Czy w tym starciu pamięta o zatrzymaniu się i krótkich seriach. */
  private calm = true;
  private modeAt = 0;
  /** Seria właśnie się skończyła — chwila na krok w bok. */
  ended = false;

  constructor(
    private readonly c: Combatant,
    private readonly diff: DifficultyDef,
    private readonly rng: Rng,
  ) {}

  /** Początek starcia. */
  begin(dist: number): void {
    this.from = this.c.arms.shots;
    this.calm = this.rng.chance(this.diff.discipline);
    this.limit = this.burst(dist);
    this.pauseUntil = 0;
    this.ended = false;
  }

  paused(now: number): boolean {
    return now < this.pauseUntil;
  }

  hold(until: number): void {
    this.pauseUntil = Math.max(this.pauseUntil, until);
  }

  private burst(dist: number): number {
    const r = this.rng;
    const g = activeGun(this.c);
    if (!g) return 1;
    const def = GUNS[g.id];
    // Bez opanowania palec zostaje na spuście za długo.
    const panic = this.calm ? 1 : 1.9;
    let n: number;
    if (g.burst) n = 1;
    else if (def.kind === 'mg') n = dist < 14 ? r.int(35, 70) : r.int(16, 40);
    else if (def.kind === 'smg') n = dist < 10 ? r.int(12, 25) : dist < 18 ? r.int(5, 9) : r.int(3, 5);
    else if (def.kind === 'sniper') n = def.auto ? r.int(1, 3) : 1;
    else if (def.kind === 'shotgun') n = def.auto ? r.int(2, 4) : 1;
    else if (def.kind === 'pistol') n = def.auto && dist < 9 ? 12 : dist < 8 ? r.int(4, 7) : dist < 15 ? r.int(2, 4) : r.int(1, 2);
    else n = dist < 8 ? r.int(9, 18) : dist < 15 ? r.int(4, 8) : dist < 25 ? r.int(2, 4) : r.int(1, 2);
    return Math.max(1, Math.round(n * panic));
  }

  /** Tryb serii i celownik optyczny; `dist` = Infinity poza walką. Zwraca true, gdy właśnie coś przełącza. */
  setup(cmd: UserCmd, dist: number, now: number): boolean {
    const { arms: a } = this.c;
    const g = activeGun(this.c);
    if (!g || now < a.readyAt || a.reloadEnd > 0 || a.trigger2Held) return false;
    const def = GUNS[g.id];
    if (def.burst) {
      // Glock: seria z bliska. FAMAS: seria na średni dystans, gdzie długi ogień i tak ucieka.
      const want = def.kind === 'pistol' ? dist < 7 : dist > 13 && dist < 34;
      if (g.burst === want || a.burstLeft > 0 || now < this.modeAt || dist === Infinity) return false;
      this.modeAt = now + 1.5;
      cmd.attack2 = true;
      return true;
    }
    if (!def.zoom || a.zoomResume > 0) return false;
    const sight = def.zoom.optic === 'sight';
    // Luneta snajperki od kilku metrów, celownik karabinu dopiero na dystans.
    const want = dist !== Infinity && dist > (sight ? 15 : 6.5);
    if (want === a.zoom > 0 || (want === false && dist !== Infinity && dist > 5 && a.zoom > 0)) return false;
    cmd.attack2 = true;
    return true;
  }

  /** Decyzja o strzale. `off` — kąt do celu, `size` — jego kątowy rozmiar, `clear` — czy cel jest odsłonięty. */
  pull(cmd: UserCmd, dist: number, off: number, size: number, clear: boolean, now: number): void {
    const { c, diff, rng } = this;
    const { arms: a } = c;
    const g = activeGun(c);
    this.ended = false;
    if (!g) return;
    const def = GUNS[g.id];
    if (!this.paused(now) && a.shots - this.from >= this.limit && a.burstLeft === 0) {
      this.from = a.shots;
      this.limit = this.burst(dist);
      this.ended = true;
      const rest = def.kind === 'mg' ? rng.range(0.1, 0.25) : def.auto ? (dist > 17 ? rng.range(0.26, 0.5) : rng.range(0.13, 0.32)) : dist > 13 ? rng.range(0.18, 0.4) : rng.range(0.02, 0.08);
      this.pauseUntil = now + rest * (0.75 + diff.reaction * 0.6);
    }
    if (!clear || this.paused(now) || dist > maxRange(def)) return;
    const speed = Math.hypot(c.body.vel.x, c.body.vel.z);
    const running = dist < runRange(def) || dist < 2.2;
    if (!running && speed > maxSpeedOf(c) * (this.calm ? 0.36 : 0.75)) return;
    if (def.zoom?.optic === 'scope' || (def.kind === 'sniper' && def.zoom)) if (a.zoom === 0 && dist > 5) return;
    const spread = def.pellets ? def.acc.spread * 0.0007 : 0;
    if (off > Math.max(size * diff.sloppy, 0.55 * DEG, spread)) {
      // Spust rewolweru ściąga się z wyprzedzeniem, gdy celownik dojeżdża do celu.
      if (def.windup && off < size * diff.sloppy + 2.5 * DEG && dist > 4) cmd.attack = a.cockAt === 0 || now - a.cockAt < def.windup - 0.05;
      return;
    }
    // Pojedyncze strzały i początek serii na dystans czekają, aż lufa się uspokoi.
    const first = a.shots === this.from;
    if (dist > 7 && (!def.auto || first) && !running && currentInaccuracy(c) > size * (1.5 + diff.reaction * 3)) return;
    if (def.windup) {
      if (dist < 4 && def.fan) cmd.attack2 = !a.trigger2Held;
      else cmd.attack = true;
    } else cmd.attack = def.auto && !g.burst ? true : !a.triggerHeld;
  }
}
