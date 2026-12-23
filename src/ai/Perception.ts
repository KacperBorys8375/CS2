/** Wspólna macierz widoczności: kto kogo widzi (FOV + raycast + dym + oślepienie). */
import { Vector3 } from 'three';
import { SOLID_SIGHT } from '../physics/CollisionWorld';
import { blindness, eyePos, type Combatant } from '../state/Combatant';
import type { SimContext } from '../state/Sim';
import { headPos } from '../weapons/Ballistics';
import { dirFromAngles } from '../engine/math';

export interface Sight {
  visible: boolean;
  head: boolean;
  body: boolean;
  /** Od kiedy nieprzerwanie widoczny. */
  since: number;
  lastSeen: number;
}

const eye = new Vector3();
const p = new Vector3();
const look = new Vector3();
const to = new Vector3();
const COS_FOV = Math.cos((62 * Math.PI) / 180);

export class Perception {
  private readonly table = new Map<number, Sight>();
  private cursor = 0;

  get(viewer: Combatant, target: Combatant): Sight {
    const k = viewer.id * 64 + target.id;
    let s = this.table.get(k);
    if (!s) this.table.set(k, (s = { visible: false, head: false, body: false, since: 0, lastSeen: -100 }));
    return s;
  }

  reset(): void {
    for (const s of this.table.values()) {
      s.visible = s.head = s.body = false;
      s.since = 0;
      s.lastSeen = -100;
    }
  }

  /** Rozkłada pracę na ticki: w każdym wywołaniu aktualizuje kilku obserwatorów. */
  update(ctx: SimContext, viewersPerTick: number): void {
    const n = ctx.combatants.length;
    for (let i = 0; i < viewersPerTick && i < n; i++) {
      this.cursor = (this.cursor + 1) % n;
      this.scan(ctx, ctx.combatants[this.cursor]);
    }
  }

  private scan(ctx: SimContext, v: Combatant): void {
    if (!v.alive) return;
    const blind = blindness(v, ctx.now) > 0.35;
    eyePos(v, eye);
    dirFromAngles(v.yaw, v.pitch, look);
    for (const t of ctx.combatants) {
      if (t.team === v.team) continue;
      const s = this.get(v, t);
      let head = false;
      let body = false;
      if (t.alive && !blind) {
        headPos(t, p);
        to.copy(p).sub(eye);
        const d = to.length();
        const facing = to.dot(look) / Math.max(0.01, d);
        if (facing > COS_FOV || d < 2) {
          head = ctx.world.clear(eye, p, SOLID_SIGHT) && !ctx.grenades.smokeBlocks(eye, p);
          p.set(t.body.pos.x, t.body.pos.y + t.body.height * 0.62, t.body.pos.z);
          body = ctx.world.clear(eye, p, SOLID_SIGHT) && !ctx.grenades.smokeBlocks(eye, p);
        }
      }
      const vis = head || body;
      if (vis && !s.visible) s.since = ctx.now;
      s.visible = vis;
      s.head = head;
      s.body = body;
      if (vis) {
        s.lastSeen = ctx.now;
        t.spottedUntil = ctx.now + 1.5;
        t.spottedPos.copy(t.body.pos);
      }
    }
  }
}
