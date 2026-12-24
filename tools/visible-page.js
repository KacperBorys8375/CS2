/* Część bake-visible.mjs działająca w przeglądarce: ogląda mapę z tysięcy punktów i zapamiętuje, które kawałki widać. */
import * as THREE from 'three';
import { NavGrid } from '/src/map/NavGrid.ts';
import { ViewSets } from '/src/map/ViewSets.ts';
import { SOLID_ALL, createTrace } from '/src/physics/CollisionWorld.ts';

const CELL = 2, NONE = 0xffff, GROUP = 8;
const FACES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map((d) => new THREE.Vector3(...d));
const UPS = [[0, 1, 0], [0, 1, 0], [0, 0, 1], [0, 0, 1], [0, 1, 0], [0, 1, 0]].map((d) => new THREE.Vector3(...d));
const breathe = () => new Promise((ok) => setTimeout(ok, 0));

export class Baker {
  constructor(game) {
    this.game = game;
    this.r = game.gr.renderer;
    this.map = game.map;
    this.pieces = game.world.pieces;
    this.words = Math.ceil(this.pieces.length / 32);
    // Każdy kawałek dostaje własny kolor: numer zapisany w dwóch kanałach.
    this.scene = new THREE.Scene();
    this.pieces.forEach((list, i) => {
      const src = list.at(-1);
      const mat = new THREE.MeshBasicMaterial({ side: src.material.side, toneMapped: false });
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uId = { value: new THREE.Vector2(((i + 1) & 255) / 255, ((i + 1) >> 8) / 255) };
        sh.fragmentShader = 'uniform vec2 uId;\nvoid main() { gl_FragColor = vec4(uId, 0.0, 1.0); }';
      };
      mat.customProgramCacheKey = () => 'numer';
      const m = new THREE.Mesh(src.geometry, mat);
      m.geometry.boundingSphere ?? m.geometry.computeBoundingSphere();
      m.matrixAutoUpdate = false;
      this.scene.add(m);
    });
    this.scene.matrixWorldAutoUpdate = false;
    this.lattice();
  }

  /** Pola wokół chodzalnych miejsc, od podłogi do skoku ze skrzyni, i punkty na ich rogach i środkach. */
  lattice() {
    const { map } = this, nav = (this.nav = new NavGrid(map)), R = 6, low = new Map();
    for (let i = 0; i < nav.walkable.length; i++) {
      if (!nav.walkable[i]) continue;
      const cx = i % nav.w, cz = Math.floor(i / nav.w), h = nav.height[i];
      for (const dx of [0, R, -R]) for (const dz of [0, R, -R]) {
        const k = `${Math.floor((map.bounds.x0 + (cx + dx + 0.5) * 0.5) / CELL)},${Math.floor((map.bounds.z0 + (cz + dz + 0.5) * 0.5) / CELL)}`;
        const r = low.get(k) ?? low.set(k, [h, h]).get(k);
        r[0] = Math.min(r[0], h);
        r[1] = Math.max(r[1], h);
      }
    }
    const points = new Map(), t = createTrace(), ext = new THREE.Vector3(0.03, 0.03, 0.03), up = new THREE.Vector3(0, 0.001, 0);
    this.cells = [];
    this.byKey = new Map();
    for (const [k, [a, b]] of low) {
      const [kx, kz] = k.split(',').map(Number);
      for (let y = Math.floor(a + 0.2); y < b + 5; y++) {
        const own = [];
        for (let x = 0; x <= CELL; x++) for (let z = 0; z <= CELL; z++) for (const h of [0, 0.5, 1]) {
          const at = [kx * CELL + x, y + h, kz * CELL + z], key = at.join();
          let p = points.get(key);
          if (p === undefined) {
            const v = new THREE.Vector3(...at);
            map.collision.traceBox(v, v.clone().add(up), ext, SOLID_ALL, t);
            points.set(key, (p = t.startSolid ? null : { v }));
          }
          if (p) own.push(p);
        }
        if (!own.length) continue;
        const c = { x: kx, y, z: kz, own, bits: new Uint32Array(this.words) };
        this.cells.push(c);
        this.byKey.set(`${kx},${y},${kz}`, c);
      }
    }
    this.points = [...points.values()].filter(Boolean);
  }

  draw(rt, cam, x, y, w, h) {
    rt.viewport.set(x, y, w, h);
    this.r.setRenderTarget(rt);
    this.r.render(this.scene, cam);
  }

  /** Zbiera numery kawałków z wycinka obrazu; `count` dostaje liczbę pikseli każdego z nich. */
  static gather(u, from, to, bits, count = null) {
    let last = 0, since = from;
    for (let q = from; q <= to; q++) {
      const n = q < to ? u[q] & 0xffff : -1;
      if (n === last) continue;
      if (last > 0) {
        bits[(last - 1) >> 5] |= 1 << ((last - 1) & 31);
        if (count) count[last - 1] += q - since;
      }
      last = n;
      since = q;
    }
  }

  async look(from, to, face = 128) {
    const { r } = this, W = face * 6, rt = new THREE.WebGLRenderTarget(W, face * GROUP), cam = new THREE.PerspectiveCamera(90, 1, 0.05, 420);
    const px = new Uint8Array(W * face * GROUP * 4), u = new Uint32Array(px.buffer), dir = new THREE.Vector3();
    for (let i = from; i < Math.min(to, this.points.length); i += GROUP) {
      const part = this.points.slice(i, i + GROUP);
      rt.viewport.set(0, 0, W, face * GROUP);
      r.setRenderTarget(rt);
      r.setClearColor(0, 0);
      r.clear();
      part.forEach((p, k) => FACES.forEach((d, f) => {
        cam.position.copy(p.v);
        cam.up.copy(UPS[f]);
        cam.lookAt(dir.copy(p.v).add(d));
        cam.updateMatrixWorld();
        this.draw(rt, cam, f * face, k * face, face, face);
      }));
      r.readRenderTargetPixels(rt, 0, 0, W, face * GROUP, px);
      part.forEach((p, k) => Baker.gather(u, k * W * face, (k + 1) * W * face, (p.bits = new Uint32Array(this.words))));
      if ((i / GROUP) % 40 === 0) await breathe();
    }
    r.setRenderTarget(null);
    rt.dispose();
  }

  /** Pole widzi to, co jego punkty, a z zapasem także to, co sąsiednie pola: cienkie szpary między punktami uciekają inaczej w 4% ujęć. */
  join() {
    for (const c of this.cells) for (const p of c.own) p.bits.forEach((w, i) => (c.bits[i] |= w));
    const own = new Map(this.cells.map((c) => [c, c.bits.slice()]));
    for (const c of this.cells)
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        const n = this.byKey.get(`${c.x + dx},${c.y},${c.z + dz}`);
        if (n) own.get(n).forEach((w, i) => (c.bits[i] |= w));
      }
  }

  /** Bierze listę zapisaną w grze zamiast liczyć ją od nowa. */
  recall() {
    const sets = this.game.world.views;
    if (!sets) throw new Error('Gra nie ma aktualnej listy dla tej mapy');
    for (const c of this.cells) {
      const s = sets.at((c.x + 0.5) * CELL, c.y + 0.5, (c.z + 0.5) * CELL);
      if (s >= 0) this.pieces.forEach((_, p) => sets.has(s, p) && (c.bits[p >> 5] |= 1 << (p & 31)));
    }
  }

  /**
   * Losowe spojrzenia oczami gracza, w pełnym kadrze. Kawałek, którego zabrakło na liście, dopisujemy do tego pola i sąsiadów.
   * Zwraca, ile spojrzeń miało braki i ile pikseli zajmował największy.
   */
  async check(n, seed, fix) {
    const { r, nav, map } = this, W = 960, H = 540, rt = new THREE.WebGLRenderTarget(W, H), cam = new THREE.PerspectiveCamera(74, W / H, 0.05, 420);
    const px = new Uint8Array(W * H * 4), u = new Uint32Array(px.buffer), v = new THREE.Vector3(), t = createTrace(), ext = new THREE.Vector3(0.1, 0.05, 0.1);
    let s = seed;
    const rnd = () => ((s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 | 0), ((s ^ (s >>> 14)) >>> 0) / 2 ** 32);
    const walk = [...nav.walkable.keys()].filter((i) => nav.walkable[i]);
    let bad = 0, worst = 0, sum = 0, outside = 0;
    for (let i = 0; i < n; i++) {
      const k = walk[Math.floor(rnd() * walk.length)];
      nav.centerOf(k, v);
      v.x += rnd() - 0.5;
      v.z += rnd() - 0.5;
      v.y = nav.height[k] + [1.1, 1.63, 1.63, 1.63, 2.4, 2.9][Math.floor(rnd() * 6)];
      map.collision.traceBox(v, v.clone().add(new THREE.Vector3(0, 0.001, 0)), ext, SOLID_ALL, t);
      if (t.startSolid) continue;
      cam.position.copy(v);
      cam.rotation.set((rnd() - 0.5) * 0.9, rnd() * Math.PI * 2, 0, 'YXZ');
      cam.updateMatrixWorld();
      rt.viewport.set(0, 0, W, H);
      r.setRenderTarget(rt);
      r.setClearColor(0, 0);
      r.clear();
      this.draw(rt, cam, 0, 0, W, H);
      r.readRenderTargetPixels(rt, 0, 0, W, H, px);
      const x = Math.floor(v.x / CELL), y = Math.floor(v.y), z = Math.floor(v.z / CELL), c = this.byKey.get(`${x},${y},${z}`);
      if (!c) {
        outside++;
        continue;
      }
      const bits = new Uint32Array(this.words), count = new Uint32Array(this.pieces.length);
      Baker.gather(u, 0, W * H, bits, count);
      let miss = 0;
      for (let p = 0; p < count.length; p++) if (count[p] && !((c.bits[p >> 5] >>> (p & 31)) & 1)) miss += count[p];
      if (miss) {
        bad++;
        sum += miss;
        worst = Math.max(worst, miss);
        if (fix) for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) this.byKey.get(`${x + dx},${y},${z + dz}`)?.bits.forEach((_, w, a) => (a[w] |= bits[w]));
      }
      if (i % 60 === 0) await breathe();
    }
    r.setRenderTarget(null);
    rt.dispose();
    return { spojrzen: n, zBrakami: bad, najwiekszyPx: worst, sredniPx: bad ? Math.round(sum / bad) : 0, pozaLista: outside };
  }

  stats() {
    const tri = this.pieces.map((p) => p[0].geometry.getIndex().count / 3), all = tri.reduce((a, b) => a + b, 0);
    let seen = 0;
    for (const c of this.cells) tri.forEach((n, i) => (seen += (c.bits[i >> 5] >>> (i & 31)) & 1 ? n : 0));
    return `kawałków ${tri.length}, trójkątów ${all}, na liście pola średnio ${Math.round((seen / this.cells.length / all) * 100)}%`;
  }

  async pack() {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const c of this.cells) [c.x, c.y, c.z].forEach((v, i) => {
      min[i] = Math.min(min[i], v);
      max[i] = Math.max(max[i], v);
    });
    const size = min.map((v, i) => max[i] - v + 1), table = new Uint16Array(size[0] * size[1] * size[2]).fill(NONE), sets = new Map();
    for (const c of this.cells) {
      const key = c.bits.join();
      if (!sets.has(key)) sets.set(key, [sets.size, c.bits]);
      table[((c.y - min[1]) * size[2] + (c.z - min[2])) * size[0] + (c.x - min[0])] = sets.get(key)[0];
    }
    if (sets.size >= NONE) throw new Error('Za dużo różnych list');
    const bits = new Uint32Array(sets.size * this.words);
    for (const [i, b] of sets.values()) bits.set(b, i * this.words);
    const p = await new ViewSets({ sign: this.game.world.sign, pieces: this.pieces.length, cell: CELL, origin: min, size }, table, bits).pack();
    return JSON.stringify(p);
  }
}
