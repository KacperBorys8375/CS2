/**
 * Ruch postaci w stylu Source/GoldSrc: tarcie, akceleracja, air-strafing, step-slide.
 * Jednostki: metry i sekundy (1 unit CS = 0.0254 m). Ten sam kod napędza gracza i boty.
 */
import { Vector3 } from 'three';
import { CollisionWorld, SOLID_PLAYER, createTrace, type SurfaceMat } from './CollisionWorld';

export const U = 0.0254;
export const HULL_RADIUS = 0.38;
export const STAND_HEIGHT = 1.83;
export const CROUCH_HEIGHT = 1.37;
const EYE_BELOW_TOP = 0.2;
export const STEP_HEIGHT = 0.46;

const GRAVITY = 800 * U;
export const JUMP_SPEED = 302 * U;
const FRICTION = 5.2;
const STOP_SPEED = 80 * U;
const ACCEL = 5.5;
const AIR_ACCEL = 12;
const AIR_CAP = 30 * U;
const GROUND_NORMAL = 0.7;
export const WALK_FACTOR = 0.52;
export const CROUCH_FACTOR = 0.34;
/** Tempo kucania (1/s): każde wciśnięcie je obniża, więc „pompowanie” kucaniem szybko zwalnia. */
const DUCK_SPEED = 8;
const DUCK_SPEED_MIN = 1.5;
const DUCK_PENALTY = 2;
const DUCK_REGEN = 3;
/** Kuca się nieco wolniej, niż wstaje. */
const DUCK_DOWN = 0.8;
/** Zmęczenie: koszt skoku, koszt lądowania na każdy m/s upadku, regeneracja na sekundę. */
const STAMINA_JUMP = 0.24;
const STAMINA_LAND = 0.0197;
const STAMINA_MAX = 0.8;
const STAMINA_REGEN = 0.6;
/** Powrót do pełnej prędkości po trafieniu (1/s). */
const TAG_REGEN = 0.4;

export interface MoveCmd {
  forward: number;
  side: number;
  yaw: number;
  jump: boolean;
  crouch: boolean;
  walk: boolean;
}

export interface MoveBody {
  pos: Vector3;
  vel: Vector3;
  onGround: boolean;
  /** 0 = stoi, 1 = pełne kucnięcie. */
  duck: number;
  height: number;
  /** Zmęczenie skokami 0..1: obniża kolejny skok i na chwilę zwalnia po lądowaniu. */
  stamina: number;
  /** Mnożnik prędkości po trafieniu (tagging), wraca do 1. */
  velModifier: number;
  groundMat: SurfaceMat;
  jumpHeld: boolean;
  duckSpeed: number;
  duckHeld: boolean;
  /** Cichy chód (Shift) — kara celności rośnie wtedy łagodniej niż w biegu. */
  walking: boolean;
}

export interface MoveEvents {
  jumped: boolean;
  landed: number;
}

export function createBody(): MoveBody {
  return {
    pos: new Vector3(),
    vel: new Vector3(),
    onGround: false,
    duck: 0,
    height: STAND_HEIGHT,
    stamina: 0,
    velModifier: 1,
    groundMat: 'sand',
    jumpHeld: false,
    duckSpeed: DUCK_SPEED,
    duckHeld: false,
    walking: false,
  };
}

export function eyeHeight(body: MoveBody): number {
  return body.height - EYE_BELOW_TOP;
}

const tr = createTrace();
const tr2 = createTrace();
const ext = new Vector3();
const a = new Vector3();
const b = new Vector3();
const wish = new Vector3();
const planes = [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3()];
const startPos = new Vector3();
const startVel = new Vector3();
const downPos = new Vector3();
const downVel = new Vector3();
const original = new Vector3();
const primal = new Vector3();
const clipped = new Vector3();
const crease = new Vector3();

export class PlayerMovement {
  constructor(private readonly world: CollisionWorld) {}

  step(body: MoveBody, cmd: MoveCmd, maxSpeed: number, dt: number): MoveEvents {
    const events: MoveEvents = { jumped: false, landed: 0 };
    if (cmd.crouch && !body.duckHeld) body.duckSpeed = Math.max(DUCK_SPEED_MIN, body.duckSpeed - DUCK_PENALTY);
    else body.duckSpeed = Math.min(DUCK_SPEED, body.duckSpeed + DUCK_REGEN * dt);
    body.duckHeld = cmd.crouch;
    this.updateDuck(body, cmd.crouch, dt);
    body.stamina = Math.max(0, body.stamina - dt * STAMINA_REGEN);
    body.velModifier = Math.min(1, body.velModifier + dt * TAG_REGEN);
    body.walking = cmd.walk || cmd.crouch;

    this.categorize(body);

    // Skok wymaga ponownego wciśnięcia spacji — bez automatycznego bhopa.
    if (cmd.jump && !body.jumpHeld && body.onGround) {
      body.vel.y = JUMP_SPEED * (1 - body.stamina);
      body.onGround = false;
      body.stamina = Math.min(STAMINA_MAX, body.stamina + STAMINA_JUMP);
      const cap = maxSpeed * 1.1;
      const sp = Math.hypot(body.vel.x, body.vel.z);
      if (sp > cap) {
        body.vel.x *= cap / sp;
        body.vel.z *= cap / sp;
      }
      events.jumped = true;
    }
    body.jumpHeld = cmd.jump;

    if (body.onGround) this.friction(body, dt);

    let speed = maxSpeed * body.velModifier;
    if (body.onGround) {
      speed *= Math.min(cmd.walk ? WALK_FACTOR : 1, 1 + (CROUCH_FACTOR - 1) * body.duck);
      speed *= (1 - body.stamina) ** 2;
    }

    const sin = Math.sin(cmd.yaw);
    const cos = Math.cos(cmd.yaw);
    wish.set(-sin * cmd.forward + cos * cmd.side, 0, -cos * cmd.forward - sin * cmd.side);
    const len = wish.length();
    if (len > 1e-6) wish.multiplyScalar(1 / len);
    const wishSpeed = Math.min(1, len) * speed;

    if (body.onGround) {
      body.vel.y = 0;
      this.accelerate(body, wish, wishSpeed, ACCEL, dt);
      this.stepSlide(body, dt);
      this.stayOnGround(body);
    } else {
      this.airAccelerate(body, wish, wishSpeed, dt);
      body.vel.y -= GRAVITY * dt * 0.5;
      const fall = -body.vel.y;
      this.stepSlide(body, dt);
      body.vel.y -= GRAVITY * dt * 0.5;
      this.categorize(body);
      if (body.onGround) {
        events.landed = Math.max(0.001, fall);
        body.stamina = Math.min(STAMINA_MAX, body.stamina + Math.max(0, fall) * STAMINA_LAND);
        body.vel.y = 0;
      }
    }
    return events;
  }

  /** Bezpieczne przesunięcie (np. rozpychanie postaci) z kolizją. */
  nudge(body: MoveBody, dx: number, dz: number): void {
    const from = this.center(body, a);
    b.set(from.x + dx, from.y, from.z + dz);
    this.world.traceBox(from, b, this.extents(body), SOLID_PLAYER, tr);
    if (tr.startSolid) return;
    body.pos.x += (b.x - from.x) * tr.fraction;
    body.pos.z += (b.z - from.z) * tr.fraction;
  }

  private extents(body: MoveBody): Vector3 {
    return ext.set(HULL_RADIUS, body.height / 2, HULL_RADIUS);
  }

  private center(body: MoveBody, out: Vector3): Vector3 {
    return out.set(body.pos.x, body.pos.y + body.height / 2, body.pos.z);
  }

  private updateDuck(body: MoveBody, want: boolean, dt: number): void {
    const target = want ? 1 : 0;
    if (body.duck === target) return;
    const step = body.duckSpeed * dt;
    const next = want ? Math.min(1, body.duck + step * DUCK_DOWN) : Math.max(0, body.duck - step);
    const smooth = next * next * (3 - 2 * next);
    const newHeight = STAND_HEIGHT + (CROUCH_HEIGHT - STAND_HEIGHT) * smooth;
    const dh = newHeight - body.height;
    if (dh < 0) {
      // W locie sylwetka kurczy się do środka: nogi idą w górę o połowę różnicy, więc kucany skok sięga 66 jednostek zamiast 57.
      if (!body.onGround) body.pos.y -= dh / 2;
      body.height = newHeight;
      body.duck = next;
      return;
    }
    if (dh === 0) {
      body.duck = next;
      return;
    }
    if (!body.onGround) {
      // Prostowanie w locie: w obie strony po równo, jeśli jest miejsce.
      this.center(body, a);
      ext.set(HULL_RADIUS, newHeight / 2, HULL_RADIUS);
      this.world.traceBox(a, a, ext, SOLID_PLAYER, tr);
      if (tr.startSolid) return;
      body.pos.y -= dh / 2;
      body.height = newHeight;
      body.duck = next;
      return;
    }
    this.center(body, a);
    b.copy(a);
    b.y += dh + 0.01;
    this.world.traceBox(a, b, this.extents(body), SOLID_PLAYER, tr);
    if (tr.fraction < 1 || tr.startSolid) return; // sufit nad głową — zostajemy w kucki
    body.height = newHeight;
    body.duck = next;
  }

  private categorize(body: MoveBody): void {
    if (body.vel.y > 3.5) {
      body.onGround = false;
      return;
    }
    this.center(body, a);
    b.copy(a);
    b.y -= 0.05;
    this.world.traceBox(a, b, this.extents(body), SOLID_PLAYER, tr);
    if (tr.fraction < 1 && tr.normal.y >= GROUND_NORMAL) {
      body.onGround = true;
      if (!tr.startSolid) body.pos.y += tr.end.y - a.y;
      if (tr.brush) body.groundMat = tr.brush.mat;
    } else if (tr.startSolid) {
      this.unstick(body);
    } else {
      body.onGround = false;
    }
  }

  /** Awaryjne wypchnięcie z geometrii — szuka najbliższego wolnego miejsca. */
  private unstick(body: MoveBody): void {
    this.extents(body);
    for (let r = 0.02; r <= 0.8; r += 0.06) {
      for (let i = 0; i < 10; i++) {
        const ang = (i / 8) * Math.PI * 2;
        a.set(body.pos.x, body.pos.y + body.height / 2, body.pos.z);
        if (i === 8) a.y += r;
        else if (i === 9) a.y -= r;
        else {
          a.x += Math.cos(ang) * r;
          a.z += Math.sin(ang) * r;
        }
        this.world.traceBox(a, a, ext, SOLID_PLAYER, tr2);
        if (!tr2.startSolid) {
          body.pos.set(a.x, a.y - body.height / 2, a.z);
          return;
        }
      }
    }
  }

  private friction(body: MoveBody, dt: number): void {
    const sp = Math.hypot(body.vel.x, body.vel.z);
    if (sp < 0.01) {
      body.vel.x = 0;
      body.vel.z = 0;
      return;
    }
    const drop = Math.max(sp, STOP_SPEED) * FRICTION * dt;
    const k = Math.max(0, sp - drop) / sp;
    body.vel.x *= k;
    body.vel.z *= k;
  }

  private accelerate(body: MoveBody, dir: Vector3, wishSpeed: number, accel: number, dt: number): void {
    const add = wishSpeed - (body.vel.x * dir.x + body.vel.z * dir.z);
    if (add <= 0) return;
    const acc = Math.min(add, accel * Math.max(wishSpeed, 250 * U * 0.5) * dt);
    body.vel.x += dir.x * acc;
    body.vel.z += dir.z * acc;
  }

  private airAccelerate(body: MoveBody, dir: Vector3, wishSpeed: number, dt: number): void {
    const add = Math.min(wishSpeed, AIR_CAP) - (body.vel.x * dir.x + body.vel.z * dir.z);
    if (add <= 0) return;
    const acc = Math.min(add, AIR_ACCEL * wishSpeed * dt);
    body.vel.x += dir.x * acc;
    body.vel.z += dir.z * acc;
  }

  /** Quake-style slide: do 4 odbić, z obsługą krawędzi dwóch płaszczyzn. */
  private slide(body: MoveBody, dt: number): boolean {
    let left = dt;
    let numPlanes = 0;
    let blocked = false;
    original.copy(body.vel);
    primal.copy(body.vel);
    this.extents(body);
    for (let bump = 0; bump < 4; bump++) {
      if (body.vel.lengthSq() < 1e-10) break;
      this.center(body, a);
      b.copy(a).addScaledVector(body.vel, left);
      this.world.traceBox(a, b, ext, SOLID_PLAYER, tr);
      if (tr.allSolid) {
        body.vel.set(0, 0, 0);
        return true;
      }
      if (tr.fraction > 0) {
        body.pos.set(tr.end.x, tr.end.y - body.height / 2, tr.end.z);
        original.copy(body.vel);
        numPlanes = 0;
      }
      if (tr.fraction >= 1) break;
      blocked = true;
      left -= left * tr.fraction;
      if (numPlanes >= 5) {
        body.vel.set(0, 0, 0);
        break;
      }
      planes[numPlanes++].copy(tr.normal);
      let i = 0;
      for (; i < numPlanes; i++) {
        clipVelocity(original, planes[i], clipped);
        let j = 0;
        for (; j < numPlanes; j++) {
          if (j !== i && clipped.dot(planes[j]) < 0) break;
        }
        if (j === numPlanes) break;
      }
      if (i !== numPlanes) {
        body.vel.copy(clipped);
      } else {
        if (numPlanes !== 2) {
          body.vel.set(0, 0, 0);
          break;
        }
        crease.crossVectors(planes[0], planes[1]).normalize();
        body.vel.copy(crease.multiplyScalar(crease.dot(original)));
      }
      // Nie pozwalamy się odbić wstecz — zapobiega drganiom w narożnikach.
      if (body.vel.dot(primal) <= 0) {
        body.vel.set(0, 0, 0);
        break;
      }
    }
    return blocked;
  }

  private stepSlide(body: MoveBody, dt: number): void {
    startPos.copy(body.pos);
    startVel.copy(body.vel);
    if (!this.slide(body, dt)) return;
    downPos.copy(body.pos);
    downVel.copy(body.vel);
    const wasGround = body.onGround;

    // Druga próba: wejście na stopień.
    body.pos.copy(startPos);
    body.vel.copy(startVel);
    this.center(body, a);
    b.copy(a);
    b.y += wasGround ? STEP_HEIGHT : 0.08;
    this.world.traceBox(a, b, this.extents(body), SOLID_PLAYER, tr);
    if (tr.allSolid) {
      body.pos.copy(downPos);
      body.vel.copy(downVel);
      return;
    }
    const up = tr.end.y - a.y;
    body.pos.y += up;
    this.slide(body, dt);
    this.center(body, a);
    b.copy(a);
    b.y -= up;
    this.world.traceBox(a, b, this.extents(body), SOLID_PLAYER, tr);
    if (!tr.allSolid) body.pos.y += tr.end.y - a.y;
    const onSlope = tr.fraction >= 1 || tr.normal.y >= GROUND_NORMAL;
    const dDown = (downPos.x - startPos.x) ** 2 + (downPos.z - startPos.z) ** 2;
    const dUp = (body.pos.x - startPos.x) ** 2 + (body.pos.z - startPos.z) ** 2;
    if (!onSlope || dDown >= dUp - 1e-9) {
      body.pos.copy(downPos);
      body.vel.copy(downVel);
    } else {
      body.vel.y = downVel.y;
    }
  }

  /** Dokleja do podłoża przy schodzeniu z rampy/schodów, żeby nie „podskakiwać”. */
  private stayOnGround(body: MoveBody): void {
    this.center(body, a);
    b.copy(a);
    b.y -= STEP_HEIGHT;
    this.world.traceBox(a, b, this.extents(body), SOLID_PLAYER, tr);
    if (tr.fraction < 1 && !tr.startSolid && tr.normal.y >= GROUND_NORMAL) {
      body.pos.y += tr.end.y - a.y;
      if (tr.brush) body.groundMat = tr.brush.mat;
    } else if (tr.fraction >= 1) {
      body.onGround = false;
    }
  }
}

function clipVelocity(v: Vector3, n: Vector3, out: Vector3): void {
  const back = v.dot(n);
  out.copy(v).addScaledVector(n, -back);
  const adj = out.dot(n);
  if (adj < 0) out.addScaledVector(n, -adj);
}
