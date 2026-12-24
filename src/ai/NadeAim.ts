/** Szukanie kąta rzutu granatem: próbne loty liczone po kilka na tick, żeby jeden rzut nie zatrzymywał gry. */
import { Vector3 } from 'three';
import { yawTo } from '../engine/math';
import type { CollisionWorld } from '../physics/CollisionWorld';
import { U } from '../physics/PlayerMovement';
import { NADE_GRAVITY, predictThrow } from '../weapons/Grenades';
import { NADES, type NadeId } from '../weapons/WeaponDefs';

export interface NadeThrow {
  kind: NadeId;
  yaw: number;
  pitch: number;
  power: number;
}

const POWERS = [1, 0.5, 0];
/** Próbnych lotów na tick. */
const PER_TICK = 2;
const at = new Vector3();

export class NadeAim {
  private readonly tries: { pitch: number; power: number; miss: number }[] = [];
  private readonly from = new Vector3();
  private readonly to = new Vector3();
  private i = 0;
  private best = 0;
  private pick = -1;
  private yaw = 0;
  kind: NadeId = 'he';

  begin(kind: NadeId, from: Vector3, to: Vector3): void {
    this.kind = kind;
    this.from.copy(from);
    this.to.copy(to);
    this.yaw = yawTo(to.x - from.x, to.z - from.z);
    this.best = kind === 'molotov' ? 2 : 2.6;
    this.pick = -1;
    this.i = 0;
    this.tries.length = 0;
    const dist = Math.hypot(to.x - from.x, to.z - from.z);
    // Zaczynamy od rzutów, które na płaskim terenie doleciałyby mniej więcej tam, gdzie trzeba.
    for (const power of POWERS) {
      const v = 675 * U * (0.3 + 0.7 * power);
      for (let pitch = -0.15; pitch <= 1.05; pitch += 0.05) {
        const up = pitch + 0.17 * (1 - Math.abs(pitch) / 1.57);
        const vy = v * Math.sin(up);
        const drop = Math.max(0.2, from.y - to.y);
        const flight = (vy + Math.sqrt(vy * vy + 2 * NADE_GRAVITY * drop)) / NADE_GRAVITY;
        const reach = v * Math.cos(up) * flight * (kind === 'molotov' ? 1 : 1.2);
        if (reach < dist * 0.6) continue;
        this.tries.push({ pitch, power, miss: Math.abs(reach - dist) });
      }
    }
    this.tries.sort((a, b) => a.miss - b.miss);
    // Reszta to odbicia od ścian; sprawdzamy tylko najbliższe trafienia.
    this.tries.length = Math.min(this.tries.length, 28);
  }

  /** `null` = jeszcze szuka, `false` = nie da się dorzucić. */
  step(world: CollisionWorld): NadeThrow | false | null {
    const { kind, to } = this;
    const time = kind === 'smoke' || kind === 'decoy' ? 4 : NADES[kind].fuse;
    for (let n = 0; n < PER_TICK && this.i < this.tries.length; n++, this.i++) {
      const s = this.tries[this.i];
      predictThrow(world, this.from, this.yaw, s.pitch, s.power, time, at, kind === 'molotov');
      const miss = Math.hypot(at.x - to.x, at.z - to.z) + Math.abs(at.y - to.y) * (kind === 'flash' ? 0.1 : 0.6);
      if (miss < this.best) {
        this.best = miss;
        this.pick = this.i;
      }
    }
    if (this.i < this.tries.length && this.best > 0.9) return null;
    if (this.pick < 0) return false;
    const { pitch, power } = this.tries[this.pick];
    return { kind, yaw: this.yaw, pitch, power };
  }
}
