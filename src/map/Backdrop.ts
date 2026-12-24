/** Otoczenie poza grywalnym terenem: miasto na pustyni, medyna u stóp gór albo port, oraz detale na dachach. */
import { BoxGeometry, Color, CylinderGeometry, Matrix4, PlaneGeometry, Quaternion, SphereGeometry, Vector3, type BufferGeometry } from 'three';
import type { Rng } from '../engine/math';
import { MAP_SIZE } from './MapKit';
import type { MapDef, TexName, VisBox } from './MapData';
import type { SurfaceName } from './SurfaceBaker';
import type { WorldMesh } from './WorldMesh';

const O = MAP_SIZE / 2;
type AddBox = (b: VisBox) => void;

export function drawBackdrop(map: MapDef, world: WorldMesh, rng: Rng, box: AddBox): void {
  if (map.theme === 'port') port(world, rng, box);
  else town(world, rng, box, map.theme === 'medina');
  roofs(map, world, rng, box);
}

const cube = (x: number, y: number, z: number, w: number, h: number, d: number, tex: TexName, tint: number, fit = false, yaw = 0): VisBox =>
  ({ center: new Vector3(x, y, z), half: new Vector3(w / 2, h / 2, d / 2), yaw, tex, tint, fit });

/** Budynek tła z attyką i ciemnymi oknami. */
function block(rng: Rng, box: AddBox, x: number, z: number, w: number, h: number, d: number, tint: number, tex: TexName): void {
  box(cube(x, h / 2 - 0.6, z, w, h, d, tex, tint));
  box(cube(x, h - 0.45, z, w + 0.3, 0.4, d + 0.3, 'sandstone', tint));
  for (let k = 0; k < w * h * 0.03; k++) {
    const side = rng.pick([-1, 1]);
    const along = rng.range(-w / 2 + 1, w / 2 - 1);
    const y = rng.range(3, h - 2);
    box(cube(x + along, y, z + (d / 2 + 0.02) * side, 1, 1.4, 0.06, 'glass', 0x2c3a42, true));
    box(cube(x + (w / 2 + 0.02) * side, y, z + rng.range(-d / 2 + 1, d / 2 - 1), 0.06, 1.4, 1, 'glass', 0x2c3a42, true));
  }
}

function town(world: WorldMesh, rng: Rng, box: AddBox, medina: boolean): void {
  const ground = new PlaneGeometry(700, 700, 1, 1);
  ground.rotateX(-Math.PI / 2);
  world.add(ground, new Matrix4().makeTranslation(0, -0.6, 0), new Color(0xe9d8b2), 'sand', [0, 0, 140, 140]);
  const tints = medina ? [0xf2e8d2, 0xe9dcc0, 0xdcb896, 0xd2dcd6, 0xeee0c4] : [0xe3cb9c, 0xd9b78a, 0xead9b8, 0xcfae84, 0xdcc6a0];
  for (let i = 0; i < 64; i++) {
    const a = (i / 64) * Math.PI * 2 + rng.range(-0.04, 0.04);
    const r = O * 1.28 + rng.range(6, 70);
    const x = Math.cos(a) * r * 1.15;
    const z = Math.sin(a) * r * 1.15;
    const w = rng.range(7, 16);
    const d = rng.range(7, 16);
    if (Math.abs(x) - w / 2 < O + 1 && Math.abs(z) - d / 2 < O + 1) continue;
    block(rng, box, x, z, w, rng.range(6, medina ? 12 : 17), d, rng.pick(tints), rng.pick((medina ? ['plaster', 'plaster', 'sandstone'] : ['sandstone', 'plaster', 'brick']) as TexName[]));
  }
  // Każda strona świata ma inną wieżę, więc z każdego miejsca widać, gdzie jest północ.
  const stone = (g: BufferGeometry, m: Matrix4, c: number, uv: [number, number, number, number]): void => world.add(g, m, new Color(c), 'sandstone', uv);
  const drum = (x: number, y: number, z: number, r0: number, r1: number, h: number, c: number): void =>
    stone(new CylinderGeometry(r1, r0, h, 16, 1), new Matrix4().makeTranslation(x, y + h / 2, z), c, [0, 0, 4, h / 3.2]);
  const minaret = (x: number, z: number, h: number, r: number, c: number, dome: number): void => {
    drum(x, 0, z, r, r * 0.86, h, c);
    for (const k of [0.35, 0.62, 0.9]) drum(x, h * k, z, r * 1.06, r * 1.04, 0.5, 0xf0e2c0);
    drum(x, h, z, r * 0.9, r * 1.35, 1, c);
    drum(x, h + 1, z, r * 1.35, r * 1.35, 0.5, 0xf0e2c0);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      drum(x + Math.cos(a) * r * 0.62, h + 1.5, z + Math.sin(a) * r * 0.62, 0.16, 0.16, 2.6, c);
    }
    drum(x, h + 4.1, z, r * 0.95, r * 0.95, 0.4, 0xf0e2c0);
    world.add(new SphereGeometry(r * 0.88, 18, 12, 0, 7, 0, Math.PI / 2), new Matrix4().makeTranslation(x, h + 4.5, z), new Color(dome).multiplyScalar(1.4), 'paint');
    world.add(new CylinderGeometry(0.05, 0.05, 2.2, 6), new Matrix4().makeTranslation(x, h + 5.8 + r * 0.6, z), new Color(0xb98a3a), 'paint');
  };
  // Kwadratowa wieża zegarowa za bombsite’em A.
  const clock = (x: number, z: number, h: number, w: number): void => {
    box(cube(x, h / 2, z, w, h, w, 'sandstone', 0xead6ac));
    for (const k of [0.4, 0.72]) box(cube(x, h * k, z, w + 0.35, 0.4, w + 0.35, 'trim', 0xf0e2c0));
    box(cube(x, h + 0.3, z, w + 0.9, 0.6, w + 0.9, 'trim', 0xf0e2c0));
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), new Vector3(dx, 0, dz));
      const face = (r: number, t: number, c: number): void =>
        world.add(new CylinderGeometry(r, r, t, 24), new Matrix4().compose(new Vector3(x + dx * (w / 2), h * 0.86, z + dz * (w / 2)), q, new Vector3(1, 1, 1)), new Color(c).multiplyScalar(1.5), 'paint');
      face(w * 0.36, 0.3, 0x5a4632);
      face(w * 0.31, 0.4, 0xf2ead6);
      for (const [l, a] of [[w * 0.2, 0.9], [w * 0.27, -0.5]]) {
        const m = new Matrix4().makeRotationAxis(new Vector3(dx, 0, dz), a);
        m.setPosition(x + dx * (w / 2 + 0.22), h * 0.86, z + dz * (w / 2 + 0.22));
        world.add(new BoxGeometry(dz ? 0.14 : 0.06, l, dz ? 0.06 : 0.14).translate(0, l / 2, 0), m, new Color(0x2b2622), 'paint');
      }
      box(cube(x + dx * (w / 2 + 0.02), h * 0.56, z + dz * (w / 2 + 0.02), dz ? 1.1 : 0.06, 2.6, dz ? 0.06 : 1.1, 'glass', 0x2c3a42, true));
    }
    world.add(new CylinderGeometry(0.05, w * 0.78, w * 0.95, 4, 1).rotateY(Math.PI / 4), new Matrix4().makeTranslation(x, h + 0.6 + w * 0.47, z), new Color(0xa8503a), 'cloth', [0, 0, 6, 4]);
  };
  if (medina) {
    // Północ: meczet z wielką kopułą. Południe: kwadratowy minaret z zielonym pasem. Dookoła góry.
    const dome = (x: number, z: number, r: number, h: number, c: number): void => {
      box(cube(x, h / 2 - 0.6, z, r * 2.5, h, r * 2.5, 'plaster', 0xf2e8d2));
      box(cube(x, h - 0.5, z, r * 2.6, 0.5, r * 2.6, 'trim', 0xfff4de));
      drum(x, h, z, r * 0.94, r * 0.94, r * 0.4, 0xf2e8d2);
      world.add(new SphereGeometry(r, 24, 14, 0, 7, 0, Math.PI / 2), new Matrix4().makeTranslation(x, h + r * 0.4, z), new Color(c).multiplyScalar(1.4), 'paint');
      world.add(new CylinderGeometry(0.06, 0.06, 2.6, 6), new Matrix4().makeTranslation(x, h + r * 1.4 + 1, z), new Color(0xb98a3a), 'paint');
    };
    dome(-14, -66, 7, 11, 0x4f8f8a);
    minaret(2, -68, 22, 1.9, 0xf2e8d2, 0x4f8f8a);
    minaret(-31, -68, 22, 1.9, 0xf2e8d2, 0x4f8f8a);
    dome(66, 22, 4, 9, 0xd8c9a4);
    const [tx, tz] = [6, 62];
    box(cube(tx, 11, tz, 5, 24, 5, 'sandstone', 0xe6cd9e));
    for (const [y, h, c] of [[9, 0.5, 0xfff4de], [17, 2.4, 0x4a7f62], [22.4, 1, 0xfff4de]]) box(cube(tx, y, tz, 5.3, h, 5.3, c === 0x4a7f62 ? 'tile' : 'trim', c));
    box(cube(tx, 24.6, tz, 2.4, 3.6, 2.4, 'sandstone', 0xe6cd9e));
    world.add(new SphereGeometry(1.4, 16, 10, 0, 7, 0, Math.PI / 2), new Matrix4().makeTranslation(tx, 26.4, tz), new Color(0x4a7f62).multiplyScalar(1.4), 'paint');
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + rng.range(-0.1, 0.1);
      world.add(new SphereGeometry(1, 14, 7, 0, 7, 0, Math.PI / 2), new Matrix4().compose(new Vector3(Math.cos(a) * 280, -4, Math.sin(a) * 280), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -a), new Vector3(46, rng.range(22, 48), rng.range(56, 84))), new Color(0xb89a7c), 'sand', [0, 0, 10, 4]);
    }
    return;
  }
  clock(62, -21, 21, 4.6);
  minaret(-60, 22, 20, 2, 0xe0c494, 0x4f8f8a);
  minaret(-26, -62, 23, 2.1, 0xead6ac, 0x4f8f8a);
  minaret(20, 64, 21, 2, 0xe6cd9e, 0xb8793a);
}

/** Port: woda i statek na wschodzie, żurawie na nabrzeżu, stosy kontenerów i magazyny. */
function port(world: WorldMesh, rng: Rng, box: AddBox): void {
  const SHORE = 20;
  const flat = (x0: number, z0: number, x1: number, z1: number, y: number, c: number, s: SurfaceName, uv: number): void => {
    const g = new PlaneGeometry(x1 - x0, z1 - z0, 1, 1);
    g.rotateX(-Math.PI / 2);
    world.add(g, new Matrix4().makeTranslation((x0 + x1) / 2, y, (z0 + z1) / 2), new Color(c), s, [0, 0, (x1 - x0) / uv, (z1 - z0) / uv]);
  };
  flat(-350, -350, SHORE, 350, -0.6, 0xc9c0ac, 'concrete', 4);
  flat(SHORE, -350, 350, 350, -1.1, 0x2c6672, 'paint', 23);
  box(cube(SHORE + 0.4, -0.7, 0, 0.8, 1.5, 700, 'concrete', 0xb8b0a0));
  const CANS = [0xa85f41, 0x5f8597, 0x5f7d62, 0xb98a3a, 0x8a8f94, 0x9a3f34];
  // Stosy kontenerów za płotem.
  for (let i = 0; i < 46; i++) {
    const a = rng.range(0.6, 5.7);
    const r = rng.range(36, 84);
    const x = Math.cos(a) * r, z = Math.sin(a) * r * 1.1;
    if (x > SHORE - 7 || (Math.abs(x) < 26 && Math.abs(z) < 31)) continue;
    const along = rng.chance(0.5);
    const n = rng.int(1, 4);
    for (let q = 0; q < n; q++) box(cube(x + rng.range(-0.1, 0.1), 0.7 + q * 2.6, z, along ? 12 : 2.5, 2.6, along ? 2.5 : 12, 'container', rng.pick(CANS)));
  }
  // Magazyny z dwuspadowymi dachami.
  const shed = (x: number, z: number, w: number, d: number, h: number, tint: number, tex: TexName): void => {
    box(cube(x, h / 2 - 0.6, z, w, h, d, tex, tint));
    const roof = new CylinderGeometry(1, 1, d + 0.6, 3, 1).rotateX(Math.PI / 2).rotateZ(Math.PI / 6);
    world.add(roof, new Matrix4().compose(new Vector3(x, h + w * 0.08 - 0.6, z), new Quaternion(), new Vector3(w * 0.585, w * 0.17, 1)), new Color(0x8a7466), 'container', [0, 0, 8, d / 3]);
    for (let k = -d / 2 + 2; k < d / 2 - 1; k += 3.2) for (const s of [-1, 1]) box(cube(x + (w / 2 + 0.03) * s, h * 0.6, z + k, 0.06, 1.7, 1.9, 'glass', 0x2c3a42, true));
  };
  shed(-58, -26, 22, 40, 11, 0xb98a72, 'brick');
  shed(-60, 22, 24, 44, 12, 0x9fb0b4, 'container');
  shed(-20, -66, 26, 34, 12, 0xc49a7c, 'brick');
  shed(-14, 68, 28, 30, 10, 0xa8b49a, 'container');
  shed(-94, 0, 30, 70, 15, 0xb98a72, 'brick');
  shed(-66, 78, 30, 40, 13, 0xc49a7c, 'brick');
  shed(-70, -84, 34, 40, 14, 0x9fb0b4, 'container');
  // Komin i zbiorniki.
  const cyl = (x: number, y: number, z: number, r0: number, r1: number, h: number, c: number, s: SurfaceName, uv = 3): void =>
    world.add(new CylinderGeometry(r1, r0, h, 20, 1), new Matrix4().makeTranslation(x, y + h / 2, z), new Color(c), s, [0, 0, uv, h / 4]);
  cyl(-84, 0, -46, 2.6, 1.9, 36, 0xc08a70, 'brick', 5);
  for (const y of [26, 31]) cyl(-84, y, -46, 2.15, 2.05, 2, 0xf0ece0, 'paint');
  for (const [x, z] of [[-40, -98], [-58, -104], [-30, 104]]) {
    cyl(x, -0.6, z, 7.5, 7.5, 11, 0xe6e0d0, 'paint', 6);
    cyl(x, 10.4, z, 7.6, 0.4, 1.6, 0xcfc8b8, 'paint', 6);
  }
  // Żurawie nabrzeżne z wysięgnikiem nad wodą.
  const crane = (z: number, tint: number): void => {
    const x = SHORE - 7;
    for (const dx of [-7, 5]) for (const dz of [-6, 6]) box(cube(x + dx, 12, z + dz, 0.9, 25, 0.9, 'paint', tint));
    for (const dx of [-7, 5]) for (const y of [3.4, 18]) box(cube(x + dx, y, z, 0.7, 1, 12, 'paint', tint));
    for (const dz of [-6, 6]) for (const y of [10, 24]) box(cube(x - 1, y, z + dz, 12, 0.8, 0.6, 'paint', tint));
    for (const dz of [-1.6, 1.6]) box(cube(x + 14, 25.4, z + dz, 58, 1.3, 0.7, 'paint', tint));
    box(cube(x - 10, 27.4, z, 7, 3, 5, 'paint', 0xe6e0d0));
    box(cube(x + 1, 30, z, 0.8, 10, 0.8, 'paint', tint));
    for (const [tx, len] of [[34, 34.5], [-12, 14.5]]) {
      const from = new Vector3(x + 1, 35, z), to = new Vector3(x + tx, 26, z);
      const q = new Quaternion().setFromUnitVectors(new Vector3(1, 0, 0), to.clone().sub(from).normalize());
      world.add(new BoxGeometry(), new Matrix4().compose(from.clone().add(to).multiplyScalar(0.5), q, new Vector3(len, 0.22, 0.22)), new Color(tint), 'paint');
    }
    box(cube(x + 22, 23.4, z, 3, 1.6, 2.6, 'paint', 0xe6e0d0));
    for (const dz of [-1, 1]) box(cube(x + 22, 17, z + dz, 0.06, 12, 0.06, 'paint', 0x2a2826));
    box(cube(x + 22, 10, z, 2.5, 2.6, 6, 'container', rng.pick(CANS)));
  };
  crane(-58, 0xb8452f);
  crane(64, 0xb8452f);
  crane(-96, 0x3f6f96);
  // Falochron z latarnią i zabudowa po drugiej stronie zatoki.
  box(cube(150, -0.4, 40, 110, 2.4, 7, 'sandstone', 0xd8ccb0));
  cyl(104, 0.6, 40, 2.4, 1.6, 17, 0xf0ece0, 'paint');
  for (const y of [5, 11]) cyl(104, y, 40, 2.18, 1.98, 2.6, 0xb8392c, 'paint');
  cyl(104, 17.6, 40, 2.3, 2.3, 0.5, 0x3a3836, 'paint');
  cyl(104, 18.1, 40, 1.1, 1.1, 2, 0xf7e6a8, 'paint');
  cyl(104, 20.1, 40, 1.5, 0.1, 1.4, 0xb8392c, 'paint');
  for (let i = 0; i < 26; i++) block(rng, box, 190 + rng.range(0, 50), -190 + i * 14 + rng.range(-3, 3), rng.range(10, 20), rng.range(7, 24), rng.range(9, 16), rng.pick([0xd9c7a4, 0xc9b094, 0xe0d4bc]), rng.pick(['plaster', 'brick'] as TexName[]));
  for (let i = 0; i < 9; i++)
    world.add(new SphereGeometry(1, 18, 8, 0, 7, 0, Math.PI / 2), new Matrix4().compose(new Vector3(300 + rng.range(-10, 30), -3, -220 + i * 55), new Quaternion(), new Vector3(60, rng.range(18, 40), 54)), new Color(0x9aa08a), 'sand', [0, 0, 8, 4]);
}

/** Dachy budynków na mapie: skrzynki wentylacji, nadbudówki i anteny. */
function roofs(map: MapDef, world: WorldMesh, rng: Rng, box: AddBox): void {
  for (const b of [...map.boxes]) {
    if (b.half.x * b.half.z < 10 || b.center.y + b.half.y < 6.5 || b.yaw) continue;
    const top = b.center.y + b.half.y;
    const n = Math.floor((b.half.x * b.half.z) / 16);
    for (let i = 0; i < Math.min(5, n); i++) {
      const x = b.center.x + rng.range(-0.75, 0.75) * b.half.x;
      const z = b.center.z + rng.range(-0.75, 0.75) * b.half.z;
      const s = rng.range(0.8, 1.7);
      const kind = rng.next();
      if (kind < 0.5) box(cube(x, top + s * 0.4, z, s * 1.2, s * 0.8, s, 'metal', 0xb9b5a6, true, rng.range(0, 3)));
      else if (kind < 0.8) box(cube(x, top + 0.8, z, 2.8, 1.6, 2.2, 'plaster', 0xe3cda2));
      else {
        const pole = new Color(0x77736a);
        world.add(new CylinderGeometry(0.03, 0.03, 3, 5), new Matrix4().makeTranslation(x, top + 1.5, z), pole, 'paint');
        for (const y of [1.9, 2.3, 2.7]) world.add(new BoxGeometry(), new Matrix4().compose(new Vector3(x, top + y, z), new Quaternion(), new Vector3(1.1 - y * 0.2, 0.03, 0.03)), pole, 'paint');
      }
    }
  }
}
