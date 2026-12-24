/**
 * Ręka bota. Celownik nie jedzie płynnie na cel: człowiek rzuca go jednym ruchem, trochę chybia,
 * po chwili zauważa błąd i poprawia. Ruchomy cel śledzi z opóźnieniem, więc zmiana kierunku go gubi.
 */
import { DEG, clamp, wrapAngle, type Rng } from '../engine/math';
import type { UserCmd } from '../state/Combatant';
import type { DifficultyDef } from './Difficulty';

/** Szybkość śledzenia, której ręka nie przekroczy (rad/s). */
const MAX_TRACK = 4.5;
/** Opóźnienie kontroli odrzutu (s). */
const RECOIL_LAG = 0.05;

/** Droga ruchu ręki o najmniejszym szarpnięciu: łagodny start i łagodny koniec. */
const ease = (t: number): number => t * t * t * (10 + t * (6 * t - 15));

export class Aim {
  /** Prędkość spokojnego obrotu. */
  private vYaw = 0;
  private vPitch = 0;
  /** Poprawka na odrzut, już wliczona w kąty komendy. */
  private compYaw = 0;
  private compPitch = 0;
  private control = 1;
  /** Trwający rzut celownikiem. */
  private t = 0;
  private dur = 0;
  private dYaw = 0;
  private dPitch = 0;
  private nextAt = 0;
  /** Zapamiętany ruch celu (rad/s). */
  private estYaw = 0;
  private estPitch = 0;
  private lastYaw = 0;
  private lastPitch = 0;
  private fresh = true;
  private rough = 1;

  constructor(
    private readonly diff: DifficultyDef,
    private readonly rng: Rng,
    /** Wprawa konkretnego bota: 1 = typowa dla poziomu, mniej = pewniejsza ręka. */
    private readonly shake: number,
  ) {}

  /** Nowy cel: poprzedni ruch traci znaczenie. `rough` — jak bardzo bot jest niegotowy (1 = zwyczajnie, mniej = czeka z celownikiem na kącie). */
  engage(rough: number): void {
    this.fresh = true;
    this.rough = rough;
    this.dur = 0;
    this.nextAt = 0;
    this.estYaw = this.estPitch = 0;
    this.control = this.diff.recoilControl * clamp(1 + this.rng.gauss() * 0.14, 0.6, 1.3);
  }

  /** Koniec walki: widok zostaje tam, gdzie jest. */
  rest(): void {
    this.compYaw = this.compPitch = 0;
    this.vYaw = this.vPitch = 0;
    this.dur = 0;
  }

  /**
   * Prowadzi celownik na punkt (`yaw`, `pitch`); `size` to kątowy rozmiar celu, `punch` — odrzut w stopniach.
   * Zwraca kąt między celownikiem a celem.
   */
  track(cmd: UserCmd, yaw: number, pitch: number, size: number, punch: { yaw: number; pitch: number }, now: number, dt: number): number {
    const { diff, rng } = this;
    let y = cmd.yaw - this.compYaw;
    let p = cmd.pitch - this.compPitch;
    if (this.fresh) {
      this.fresh = false;
    } else {
      const k = 1 - Math.exp(-dt / diff.trackLag);
      this.estYaw += (clamp(wrapAngle(yaw - this.lastYaw) / dt, -MAX_TRACK, MAX_TRACK) * diff.trackGain - this.estYaw) * k;
      this.estPitch += (clamp((pitch - this.lastPitch) / dt, -MAX_TRACK, MAX_TRACK) * diff.trackGain - this.estPitch) * k;
      y += this.estYaw * dt;
      p += this.estPitch * dt;
    }
    this.lastYaw = yaw;
    this.lastPitch = pitch;

    if (this.dur > 0) {
      const a = ease(this.t / this.dur);
      this.t = Math.min(this.dur, this.t + dt);
      const step = ease(this.t / this.dur) - a;
      y += this.dYaw * step;
      p += this.dPitch * step;
      if (this.t >= this.dur) {
        this.dur = 0;
        this.nextAt = now + diff.gap * rng.range(0.6, 1.5);
      }
    } else if (now >= this.nextAt) {
      const ey = wrapAngle(yaw - y);
      const ep = pitch - p;
      const off = Math.hypot(ey, ep);
      if (off > size * 0.4) {
        // Błąd rośnie z długością ruchu: głównie wzdłuż niego (za krótko albo za daleko), trochę w bok.
        const miss = this.shake * this.rough;
        const along = 1 + diff.flickError * miss * clamp(rng.gauss(), -2, 2.2);
        const side = diff.flickError * miss * 0.45 * clamp(rng.gauss(), -2, 2);
        const base = diff.steady * miss * DEG;
        // Każda kolejna poprawka jest spokojniejsza.
        this.rough = 1 + (this.rough - 1) * 0.55;
        this.dYaw = ey * along - ep * side + rng.gauss() * base * 0.7;
        this.dPitch = ep * along + ey * side + rng.gauss() * base * 0.5;
        this.dur = (diff.moveBase + diff.moveLog * Math.log2(1 + off / Math.max(size, 0.004))) * rng.range(0.85, 1.2);
        this.t = 0;
      }
    }

    const c = 1 - Math.exp(-dt / RECOIL_LAG);
    this.compYaw += (punch.yaw * DEG * this.control - this.compYaw) * c;
    this.compPitch += (-punch.pitch * DEG * this.control - this.compPitch) * c;
    cmd.yaw = wrapAngle(y + this.compYaw);
    cmd.pitch = clamp(p + this.compPitch, -1.4, 1.4);
    return Math.hypot(wrapAngle(yaw - y), pitch - p);
  }

  /** Spokojny obrót z rozpędem i hamowaniem; `scale` 0..1 — pośpiech. Zwraca pozostały kąt. */
  look(cmd: UserCmd, yaw: number, pitch: number, dt: number, scale: number): number {
    const { diff } = this;
    this.compYaw = this.compPitch = 0;
    const k = 0.4 + 0.6 * scale;
    const w = diff.turnRate * k;
    // Ograniczenie prędkości przez skrócenie widocznej odległości (sprężyna krytycznie tłumiona).
    const far = (diff.turnMax * k * Math.E) / w;
    const e = Math.exp(-w * dt);
    const xy = clamp(-wrapAngle(yaw - cmd.yaw), -far, far);
    const xp = clamp(cmd.pitch - pitch, -far, far);
    const jy = (this.vYaw + w * xy) * dt;
    const jp = (this.vPitch + w * xp) * dt;
    this.vYaw = (this.vYaw - w * jy) * e;
    this.vPitch = (this.vPitch - w * jp) * e;
    cmd.yaw = wrapAngle(cmd.yaw - xy + (xy + jy) * e);
    cmd.pitch = clamp(cmd.pitch - xp + (xp + jp) * e, -1.4, 1.4);
    return Math.hypot(wrapAngle(yaw - cmd.yaw), pitch - cmd.pitch);
  }
}
