/** Szukanie kąta rzutu granatem: próbne loty liczone po kilka na tick, żeby jeden rzut nie zatrzymywał gry. */
import { Vector3 } from 'three';
import { yawTo } from '../engine/math';
import { SOLID_SIGHT, type CollisionWorld } from '../physics/CollisionWorld';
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
/** Gdy na wprost się nie da, próbuje w bok: odbicie od ściany albo lot tuż obok przeszkody. */
const SIDES = [0.1, -0.1, 0.22, -0.22];
/** Próbnych lotów na tick. */
const PER_TICK = 3;
const at = new Vector3();
const head = new Vector3();

/** O ile rzut, który kończy się w `end`, mija się z celem; mniej znaczy lepiej, a powyżej ok. 2,5 nie warto. */
export function nadeMiss(world: CollisionWorld, kind: NadeId, end: Vector3, to: Vector3, eye: Vector3): number {
  const side = Math.hypot(end.x - to.x, end.z - to.z);
  if (kind !== 'flash') return side + Math.abs(end.y - to.y) * 0.6;
  // Flash ma błysnąć na oczach tego, kto stoi u celu, a najlepiej poza widokiem rzucającego.
  head.set(to.x, to.y + 1.5, to.z);
  if (!world.clear(end, head, SOLID_SIGHT)) return side + 1.2;
  return Math.max(0, end.distanceTo(head) - 6) * 0.5 + (world.clear(end, eye, SOLID_SIGHT) ? 0.6 : 0);
}

/** Jak długo leci granat, zanim zadziała. */
export const nadeTime = (kind: NadeId): number => (kind === 'smoke' || kind === 'decoy' ? 4 : NADES[kind].fuse);

export class NadeAim {
  private readonly tries: { pitch: number; power: number; side: number; miss: number }[] = [];
  private readonly from = new Vector3();
  private readonly to = new Vector3();
  private i = 0;
  private best = 0;
  private pick = -1;
  /** Ile prób leci prosto na cel. */
  private straight = 0;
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
        this.tries.push({ pitch, power, side: 0, miss: Math.abs(reach - dist) });
      }
    }
    this.tries.sort((a, b) => a.miss - b.miss);
    // Dalsze lądują daleko od celu; sprawdzamy tylko najbliższe trafienia.
    this.tries.length = Math.min(this.tries.length, 28);
    this.straight = this.tries.length;
    for (const side of SIDES) for (let i = 0; i < Math.min(this.straight, 14); i++) this.tries.push({ ...this.tries[i], side });
  }

  /** `null` = jeszcze szuka, `false` = nie da się dorzucić. */
  step(world: CollisionWorld): NadeThrow | false | null {
    const { kind, to } = this;
    const time = nadeTime(kind);
    for (let n = 0; n < PER_TICK && this.i < this.tries.length; n++, this.i++) {
      const s = this.tries[this.i];
      predictThrow(world, this.from, this.yaw + s.side, s.pitch, s.power, time, at, kind === 'molotov');
      const miss = nadeMiss(world, kind, at, to, this.from);
      if (miss < this.best) {
        this.best = miss;
        this.pick = this.i;
      }
    }
    if (this.best > 0.9 && this.i < (this.pick < 0 ? this.tries.length : this.straight)) return null;
    if (this.pick < 0) return false;
    const { pitch, power, side } = this.tries[this.pick];
    return { kind, yaw: this.yaw + side, pitch, power };
  }
}
