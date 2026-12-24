import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { CollisionWorld, SOLID_PLAYER, createTrace } from '../src/physics/CollisionWorld';
import { HULL_RADIUS, PlayerMovement, U, createBody, type MoveBody, type MoveCmd } from '../src/physics/PlayerMovement';
import { MAP_IDS, buildMap } from '../src/map/MapData';
import { Rng } from '../src/engine/math';

const DT = 1 / 64;
const RUN = 250 * U;
const cmd = (o: Partial<MoveCmd> = {}): MoveCmd => ({ forward: 0, side: 0, yaw: 0, jump: false, crouch: false, walk: false, ...o });

function arena(): CollisionWorld {
  const w = new CollisionWorld();
  w.addBox(new Vector3(-50, -1, -50), new Vector3(50, 0, 50));
  return w;
}
function run(m: PlayerMovement, b: MoveBody, c: MoveCmd, n: number, speed = RUN): void {
  for (let i = 0; i < n; i++) m.step(b, c, speed, DT);
}

describe('ruch gracza', () => {
  it('rozpędza się do prędkości maksymalnej i hamuje; counter-strafe hamuje szybciej', () => {
    const w = arena();
    w.finalize();
    const m = new PlayerMovement(w);
    const b = createBody();
    run(m, b, cmd({ forward: 1 }), 64);
    expect(Math.hypot(b.vel.x, b.vel.z)).toBeCloseTo(RUN, 1);
    const c = structuredCloneBody(b);
    let coast = 0;
    while (Math.hypot(b.vel.x, b.vel.z) > RUN * 0.34 && coast < 200) {
      m.step(b, cmd(), RUN, DT);
      coast++;
    }
    let counter = 0;
    while (-c.vel.z > RUN * 0.34 && counter < 200) {
      m.step(c, cmd({ forward: -1 }), RUN, DT);
      counter++;
    }
    expect(counter).toBeLessThan(coast * 0.7);
  });

  it('ślizga się wzdłuż ściany bez utraty składowej równoległej', () => {
    const w = arena();
    w.addBox(new Vector3(-20, 0, -6), new Vector3(20, 3, -5));
    w.finalize();
    const m = new PlayerMovement(w);
    const b = createBody();
    b.pos.set(-10, 0, -4);
    run(m, b, cmd({ forward: 1, side: 1 }), 128);
    expect(b.pos.z).toBeGreaterThan(-5 + HULL_RADIUS - 0.01);
    expect(b.vel.x).toBeGreaterThan(RUN * 0.6);
  });

  it('nie klinuje się w narożniku ani na rogu skrzyni', () => {
    const w = arena();
    w.addBox(new Vector3(-1, 0, -6), new Vector3(1, 1.2, -4));
    w.addRotatedBox(new Vector3(4, 0.6, -5), new Vector3(0.7, 0.6, 0.7), 0.4);
    w.finalize();
    const m = new PlayerMovement(w);
    for (let x = -1.45; x <= 1.45; x += 0.05) {
      const b = createBody();
      b.pos.set(x, 0, 0);
      run(m, b, cmd({ forward: 1, side: x > 0 ? 0.25 : -0.25 }), 220);
      expect(b.pos.z, `x=${x.toFixed(2)}`).toBeLessThan(-6);
    }
  });

  it('wchodzi i schodzi po rampie trzymając się ziemi', () => {
    const w = arena();
    w.addRamp(new Vector3(-3, 0, -14), new Vector3(3, 2, -4), '-z');
    w.addBox(new Vector3(-3, 0, -30), new Vector3(3, 2, -14));
    w.finalize();
    const m = new PlayerMovement(w);
    const b = createBody();
    run(m, b, cmd({ forward: 1 }), 170);
    expect(b.pos.y).toBeCloseTo(2, 1);
    let air = 0;
    for (let i = 0; i < 170; i++) {
      m.step(b, cmd({ forward: -1 }), RUN, DT);
      if (!b.onGround) air++;
    }
    expect(b.pos.y).toBeCloseTo(0, 1);
    expect(air).toBe(0);
  });

  it('skok ma ~1.4 m, kucany skok wchodzi na skrzynię 1.6 m, zwykły nie', () => {
    const w = arena();
    w.addBox(new Vector3(-2, 0, -8), new Vector3(2, 1.6, -4));
    w.finalize();
    const m = new PlayerMovement(w);
    const attempt = (duck: boolean): number => {
      const b = createBody();
      b.pos.set(0, 0, -1.2);
      run(m, b, cmd({ forward: 1 }), 18);
      let top = 0;
      for (let i = 0; i < 90; i++) {
        m.step(b, cmd({ forward: 1, jump: i === 0, crouch: duck && i > 2 && i < 60 }), RUN, DT);
        top = Math.max(top, b.pos.y);
      }
      return b.pos.y;
    };
    expect(attempt(false)).toBeLessThan(0.1);
    expect(attempt(true)).toBeCloseTo(1.6, 1);
  });

  it('skok sięga 57 jednostek, a z kucnięciem 66', () => {
    const w = arena();
    w.finalize();
    const m = new PlayerMovement(w);
    const top = (duck: boolean): number => {
      const b = createBody();
      run(m, b, cmd(), 4);
      let y = 0;
      for (let i = 0; i < 60; i++) {
        m.step(b, cmd({ jump: i === 0, crouch: duck && i > 1 }), RUN, DT);
        y = Math.max(y, b.pos.y);
      }
      return y / U;
    };
    expect(top(false)).toBeCloseTo(57, -0.5);
    expect(top(true)).toBeGreaterThan(64);
    expect(top(true)).toBeLessThan(67.5);
  });

  it('trzymanie spacji nie daje bunnyhopa, a seria skoków nie rozpędza ponad limit', () => {
    const w = arena();
    w.finalize();
    const m = new PlayerMovement(w);
    const b = createBody();
    run(m, b, cmd(), 4);
    let jumps = 0;
    for (let i = 0; i < 256; i++) if (m.step(b, cmd({ forward: 1, jump: true }), RUN, DT).jumped) jumps++;
    expect(jumps).toBe(1);
    let max = 0;
    for (let i = 0; i < 800; i++) {
      const yaw = Math.sin(i * 0.08) * 0.6;
      m.step(b, cmd({ side: Math.cos(i * 0.08) > 0 ? -1 : 1, forward: 0, yaw, jump: i % 2 === 0 }), RUN, DT);
      if (b.onGround) b.pos.set(0, b.pos.y, 0);
      max = Math.max(max, Math.hypot(b.vel.x, b.vel.z));
    }
    expect(max).toBeLessThan(RUN * 1.35);
  });

  it('wielokrotne kucanie zwalnia, a po przerwie tempo wraca', () => {
    const w = arena();
    w.finalize();
    const m = new PlayerMovement(w);
    const b = createBody();
    run(m, b, cmd(), 4);
    /** Ile kroków trwa pełne kucnięcie. */
    const duck = (): number => {
      let n = 0;
      while (b.duck < 1 && n < 200) {
        m.step(b, cmd({ crouch: true }), RUN, DT);
        n++;
      }
      while (b.duck > 0) m.step(b, cmd(), RUN, DT);
      return n;
    };
    const first = duck();
    expect(first * DT).toBeCloseTo(0.16, 1);
    for (let i = 0; i < 3; i++) duck();
    expect(duck()).toBeGreaterThan(first * 1.5);
    run(m, b, cmd(), 200);
    expect(duck()).toBe(first);
  });

  it('lądowanie nie zwalnia biegu, tylko na ćwierć sekundy obniża następny skok', () => {
    const w = arena();
    w.finalize();
    const m = new PlayerMovement(w);
    const b = createBody();
    run(m, b, cmd({ forward: 1 }), 64);
    const hop = (): number => {
      let top = 0;
      m.step(b, cmd({ forward: 1, jump: true }), RUN, DT);
      while (!b.onGround) {
        m.step(b, cmd({ forward: 1 }), RUN, DT);
        top = Math.max(top, b.pos.y);
      }
      return top;
    };
    const first = hop();
    expect(first).toBeGreaterThan(1.38);
    expect(first).toBeLessThan(1.5);
    expect(b.stamina).toBeCloseTo(0.145, 1);
    // Prędkość startu mniejsza o 14% daje skok niższy o ok. jedną czwartą.
    const second = hop();
    expect(second).toBeLessThan(first * 0.8);
    expect(second).toBeGreaterThan(first * 0.68);
    m.step(b, cmd({ forward: 1 }), RUN, DT);
    expect(Math.hypot(b.vel.x, b.vel.z)).toBeGreaterThan(RUN * 0.97);
    run(m, b, cmd({ forward: 1 }), Math.ceil(0.25 / DT));
    expect(hop()).toBeCloseTo(first, 1);
  });

  it.each(MAP_IDS)('fuzz: losowe bieganie i skakanie po mapie %s nigdy nie przenika geometrii', (id) => {
    const map = buildMap(id);
    const m = new PlayerMovement(map.collision);
    const rng = new Rng(7);
    const tr = createTrace();
    const ext = new Vector3();
    let stuckFrames = 0;
    for (let k = 0; k < 24; k++) {
      const b = createBody();
      const s = rng.pick([...map.spawns.T, ...map.spawns.CT, ...map.spots.map((p) => ({ pos: p.pos, yaw: 0 }))]);
      b.pos.copy(s.pos);
      let c = cmd();
      for (let i = 0; i < 1600; i++) {
        if (i % 24 === 0)
          c = cmd({
            forward: rng.pick([1, 1, 1, 0, -1]),
            side: rng.pick([-1, 0, 1]),
            yaw: rng.range(-Math.PI, Math.PI),
            crouch: rng.chance(0.25),
          });
        c.jump = rng.chance(0.08);
        m.step(b, c, RUN, DT);
        ext.set(HULL_RADIUS - 0.01, b.height / 2 - 0.01, HULL_RADIUS - 0.01);
        const p = b.pos.clone();
        p.y += b.height / 2;
        map.collision.traceBox(p, p, ext, SOLID_PLAYER, tr);
        if (tr.startSolid) stuckFrames++;
        expect(b.pos.y).toBeGreaterThan(-0.1);
      }
    }
    expect(stuckFrames).toBe(0);
  });
});

function structuredCloneBody(b: MoveBody): MoveBody {
  return { ...b, pos: b.pos.clone(), vel: b.vel.clone() };
}
