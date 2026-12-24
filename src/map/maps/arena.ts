/** Mapa „ar_nabrzeze”: port na skraju pustyni, trzy krótkie linie (hala, plac, nabrzeże) i jeden bombsite na rampie przeładunkowej. */
import type { Area, MapDef, Strategy, Tactics } from '../MapData';
import { SITE_PAINT, TEAM_PAINT, createKit } from '../MapKit';

const STRATEGIES: Strategy[] = [
  { name: 'Rush placem', site: 'A', routes: ['mid', 'mid', 'midEast', 'mid', 'midEast'], executeAt: [0, 0], weight: 0.8, full: 0.4 },
  { name: 'Kleszcze', site: 'A', routes: ['hall', 'quay', 'hall', 'quay', 'mid'], executeAt: [8, 20], weight: 1.4 },
  { name: 'Hala', site: 'A', routes: ['hall', 'hallMid', 'hall', 'mid', 'hall'], executeAt: [6, 18], weight: 1.0 },
  { name: 'Nabrzeże', site: 'A', routes: ['quay', 'quayMid', 'quay', 'midEast', 'quay'], executeAt: [6, 18], weight: 1.0 },
  { name: 'Default', site: 'A', routes: ['mid', 'hall', 'quay', 'hallMid', 'quayMid'], executeAt: [16, 30], weight: 1.0 },
];
const DEFENCE: Area[][] = [
  ['A', 'MID', 'A', 'MID', 'A'],
  ['MID', 'A', 'MID', 'A', 'MID'],
  ['A', 'MID', 'MID', 'A', 'A'],
];
const TACTICS: Tactics = {
  strategies: STRATEGIES,
  staging: { mid: 2, midEast: 2, hall: 4, quay: 4, hallMid: 4, quayMid: 4 },
  defence: DEFENCE,
  areas: { A: { x0: -9, z0: -24, x1: 9, z1: -1 }, MID: { x0: -20, z0: -24, x1: 20, z1: 12 } },
};

export function buildArena(): MapDef {
  const {
    paint, carve, fill, box, boxMM, ramp, roof, lintel, crate, metalCrate, container, barrel, sandbags, truck, lamp, sign,
    mark, stripe, board, clip, prop, solid, pallet, bench, tires, forklift, cone, rubble, banner, cable,
    rect, at, spot, spawnRow, respawn, nade, lineup, finish,
  } = createKit();
  const { T, CT } = TEAM_PAINT;
  const YELLOW = 0xd9a02b, VOID = -2;
  const RED = 0xa85f41, TEAL = 0x5f8597, GREEN = 0x5f7d62, OCHRE = 0xb98a3a, GREY = 0x8a8f94;

  // --- zabudowa ----------------------------------------------------------

  paint(0, 0, 68, 96, 9, 'brick', 0xc78a6c);
  paint(0, 24, 28, 72, 9, 'brick', 0xd9cfbd); // hala od środka jest bielona
  paint(37, 26, 38, 69, 9, 'brick', 0xd9cfbd);
  paint(28, 57, 37, 59, 9, 'brick', 0xd9cfbd);
  paint(28, 35, 37, 37, 9, 'brick', 0xd9cfbd);
  paint(38, 34, 39, 59, 9, 'brick', 0xc78a6c);
  paint(57, 24, 59, 72, 6.6, 'container', 0x7fa6a8);
  paint(39, 31, 57, 34, 6.2, 'container', 0x7f9fbe); // ściana CT
  paint(39, 59, 57, 63, 6.2, 'container', 0xd6a064); // ściana T
  // Dalej jest pusto: widać port, a na końcach nabrzeża i nad wodą graczy trzyma niewidzialna ściana.
  paint(0, 0, 25, 96, VOID, 'concrete', 0);
  paint(0, 0, 59, 21, VOID, 'concrete', 0);
  paint(0, 75, 59, 96, VOID, 'concrete', 0);
  paint(59, 0, 68, 25, VOID, 'concrete', 0);
  paint(59, 70, 68, 96, VOID, 'concrete', 0);
  paint(68, 0, 96, 96, VOID, 'concrete', 0);
  paint(59, 25, 68, 26, 3.2, 'concrete', 0xd8d2c4);
  paint(59, 69, 68, 70, 3.2, 'concrete', 0xd8d2c4);
  clip(59, 3.2, 25, 68, 14, 26);
  clip(59, 3.2, 69, 68, 14, 70);
  clip(68, -1.5, 25, 69, 14, 70);

  // --- plan --------------------------------------------------------------

  carve(39, 63, 57, 72, 0, 'concrete'); // T spawn
  carve(45, 59, 51, 63, 0, 'concrete'); // brama
  carve(39, 47, 57, 59, 0, 'concrete'); // plac
  carve(39, 36, 57, 47, 0, 'concrete');
  carve(42, 36, 54, 44, 1, 'tile'); // rampa przeładunkowa: BS A
  carve(39, 34, 57, 36, 1, 'tile');
  ramp([42, 44, 45, 47], 0, 1, '-z', 'concrete');
  ramp([51, 44, 54, 47], 0, 1, '-z', 'concrete');
  ramp([39, 36, 42, 40], 0, 1, '-z', 'concrete');
  ramp([54, 36, 57, 40], 0, 1, '-z', 'concrete');
  carve(39, 24, 57, 31, 1, 'concrete'); // CT spawn
  carve(40, 31, 43, 34, 1, 'concrete');
  carve(53, 31, 56, 34, 1, 'concrete');

  carve(28, 26, 37, 69, 0, 'concrete'); // hala
  fill(28, 57, 32, 59);
  fill(33, 35, 37, 37);
  carve(59, 26, 68, 69, 0, 'concrete'); // nabrzeże
  for (const [x0, x1] of [[37, 39], [57, 59]]) {
    carve(x0, 66, x1, 69, 0, 'concrete'); // z bazy T
    carve(x0, 51, x1, 54, 0, 'concrete'); // na plac
    carve(x0, 40, x1, 43, 0, 'concrete'); // na bombsite
  }
  ramp([37, 26, 39, 29], 0, 1, '+x', 'concrete'); // z bazy CT
  ramp([57, 26, 59, 29], 0, 1, '-x', 'concrete');

  // Dach hali ze świetlikami.
  let from = 26;
  for (const z of [30, 43, 52, 62]) {
    roof(28, from, 37, z, 5.4, 5.9);
    roof(28, z, 30, z + 3, 5.4, 5.9);
    roof(35, z, 37, z + 3, 5.4, 5.9);
    clip(30, 5.4, z, 35, 5.9, z + 3);
    for (let x = 30.83; x < 35; x += 0.833) box(x, 5.6, z + 1.5, 0.07, 0.1, 3, 'metal', { tint: 0x5f6f74, collide: false });
    box(32.5, 5.6, z + 1.5, 5, 0.1, 0.07, 'metal', { tint: 0x5f6f74, collide: false });
    from = z + 3;
  }
  roof(28, from, 37, 69, 5.4, 5.9);
  // Przejścia przez ściany.
  for (const z of [66, 51, 40]) {
    lintel(37, z, 39, z + 3, 3, 9, 'brick', 0xc78a6c, false);
    lintel(57, z, 59, z + 3, 3, 6.6, 'container', 0x7fa6a8, false);
  }
  lintel(37, 26, 39, 29, 3.9, 9, 'brick', 0xc78a6c, false);
  lintel(57, 26, 59, 29, 3.9, 6.6, 'container', 0x7fa6a8, false);
  lintel(45, 59, 51, 63, 3.6, 6.2, 'container', 0xd6a064, false);
  lintel(40, 31, 43, 34, 3.9, 6.2, 'container', 0x7f9fbe, false);
  lintel(53, 31, 56, 34, 3.9, 6.2, 'container', 0x7f9fbe, false);

  // --- suwnica z kontenerem: widać ją z całej mapy -------------------------

  for (const x of [39.4, 56.6]) {
    for (const z of [37.4, 42.6]) boxMM(x - 0.22, 0, z - 0.22, x + 0.22, 9, z + 0.22, 'metal', { tint: YELLOW });
    boxMM(x - 0.2, 8.6, 36.4, x + 0.2, 9.1, 43.6, 'metal', { tint: YELLOW });
  }
  for (const z of [38.9, 41.1]) boxMM(39, 9.1, z - 0.2, 57, 9.8, z + 0.2, 'metal', { tint: YELLOW });
  boxMM(46.8, 9.8, 38.6, 49.2, 10.5, 41.4, 'metal', { tint: 0x5a6264 });
  for (const x of [45.8, 50.2]) for (const z of [39.2, 40.8]) box(x, 8.1, z, 0.05, 1.7, 0.05, 'metal', { tint: 0x2a2826, collide: false });
  container(48, 40, true, 5.5, RED, 6);

  // --- bombsite ----------------------------------------------------------

  crate(47.2, 39.4, 1.5, 1);
  crate(48.8, 39.5, 1.5, 1, 0.05);
  crate(48, 39.4, 1.1, 2.5, 0.2);
  crate(48.9, 40.95, 1.2, 1, 0.1);
  metalCrate(43.1, 41.9, 1.5, 1.25, 1.3, 1, 0x8a7f5c);
  metalCrate(53, 37.6, 1.3, 1.9, 1.3, 1);
  container(48, 35.3, true, 1, GREEN, 6);
  sandbags(52.2, 43.3, 2.6, true, 1);
  pallet(44.4, 37.4, 1, 0.1, 5);
  barrel(47.2, 43.3, 1, 0x4a6d7c);
  // Boczne podejścia.
  crate(39.8, 46.2, 1.4);
  crate(56.2, 46.2, 1.4);
  barrel(41.5, 40.9, 0, 0x9c4a32);
  tires(54.5, 41, 0, 3);

  // --- plac --------------------------------------------------------------

  container(48, 54.2, true, 0, TEAL, 6);
  metalCrate(51.8, 53.7, 1.4, 1.25, 1.4, 0, 0x8a7f5c); // podsadzka na kontener
  metalCrate(44.3, 54.9, 1.1, 1.9, 1.1);
  for (const [x, z] of [[42.4, 50], [53.6, 50]]) {
    boxMM(x - 1.3, 0, z - 0.32, x + 1.3, 0.35, z + 0.32, 'concrete', { tint: 0xe6dfd0 });
    boxMM(x - 1.3, 0.35, z - 0.2, x + 1.3, 0.98, z + 0.2, 'concrete', { tint: 0xe6dfd0 });
  }
  crate(39.9, 57.9, 1.5);
  crate(39.8, 56.4, 1.2, 0, 0.1);
  forklift(55.6, 57.2, 0, Math.PI, 0xd39a2a);
  pallet(53.1, 58.2, 0, 0.05, 3);
  barrel(42, 58.4, 0, 0x4a6d7c);

  // --- baza T --------------------------------------------------------------

  truck(42, 64.4, true, 0, 0x8d9a7b, true);
  container(54.2, 64.3, true, 0, OCHRE, 5.2);
  crate(56.1, 71.2, 1.4);
  crate(54.7, 71.3, 1.1, 0, 0.1);
  barrel(39.6, 71.5, 0, 0x9c4a32);
  bench(47, 71.6, 0, true);

  // --- baza CT -------------------------------------------------------------

  metalCrate(48, 30.2, 2.4, 1.3, 1.2, 1, 0x6d7a86);
  crate(39.8, 30.2, 1.2, 1);
  crate(56.2, 24.8, 1.3, 1);
  barrel(54.9, 24.6, 1, 0x4a6d7c);
  bench(44.6, 24.4, 1, true);

  // --- hala ----------------------------------------------------------------

  /** Regał magazynowy wzdłuż z: pełna osłona, przez którą da się przestrzelić. */
  const rack = (x: number, z0: number, z1: number): void => {
    solid(x, 0, (z0 + z1) / 2, 1.1, 3, z1 - z0, 'wood', { pen: 0.25 });
    for (const z of [z0 + 0.05, (z0 + z1) / 2, z1 - 0.05]) for (const s of [-0.5, 0.5]) box(x + s, 0, z, 0.08, 3.05, 0.08, 'paint', { tint: 0x3f6f96, collide: false });
    for (const y of [0.12, 1.12, 2.1]) {
      for (const s of [-0.5, 0.5]) box(x + s, y, (z0 + z1) / 2, 0.06, 0.12, z1 - z0, 'paint', { tint: 0xc9702b, collide: false });
      box(x, y + 0.1, (z0 + z1) / 2, 0.98, 0.04, z1 - z0 - 0.1, 'wood', { collide: false, tint: 0xb59a72 });
      let q = Math.round(x + y * 3);
      for (let z = z0 + 0.6; z < z1 - 0.4; z += 1.05) box(x, y + 0.14, z, 0.9, 0.62 + ((q++ * 7) % 3) * 0.08, 0.92, 'wood', { fit: true, collide: false, tint: [0xffffff, 0xe6cfa8, 0xcdb89a][q % 3] });
    }
  };
  rack(32.6, 44, 50);
  rack(28.7, 38, 42.4);
  rack(35.6, 30.4, 34.8);
  crate(35.9, 45.2, 1.5);
  crate(36, 46.6, 1.2, 0, 0.1);
  metalCrate(29.2, 52.6, 1.6, 1.25, 1.4, 0, 0x8a7f5c);
  crate(32.9, 56, 1.4);
  forklift(30.6, 62.3, 0, -Math.PI / 2);
  pallet(35.9, 60.2, 0, 1.57, 6);
  crate(28.9, 67.8, 1.5);
  crate(28.9, 66.4, 1.1, 0, 0.1);
  barrel(36.5, 59.4, 0, 0x9c4a32);
  metalCrate(31.7, 33.6, 1.2, 1.25, 1.6);
  tires(28.6, 28, 0, 4);
  pallet(33.6, 39, 0, 0.1, 4);
  for (const [x, z] of [[32.5, 28], [31.4, 34.6], [32.5, 38], [32.5, 41], [32.5, 47.8], [32.5, 51], [34.5, 57.6], [32.5, 60.4], [32.5, 67.4]]) lamp(x, 5.3, z);
  prop('pipe', 28.2, 4.6, 26, 0, 0, 31, 0x7d8f98);

  // --- nabrzeże ------------------------------------------------------------

  container(64.2, 58.8, false, 0, RED);
  container(64, 58.4, false, 2.6, GREY);
  container(66.2, 45.2, false, 0, TEAL);
  container(60.9, 33.6, false, 0, OCHRE);
  crate(63.4, 48.2, 1.5);
  crate(63.4, 49.7, 1.2, 0, 0.08);
  metalCrate(66.6, 53, 1.3, 1.25, 1.8, 0, 0x8a7f5c);
  metalCrate(65.4, 37.6, 1.8, 1.25, 1.2);
  crate(59.9, 45.4, 1.3);
  crate(65.6, 29.4, 1.5);
  crate(65.4, 30.9, 1.1, 0, 0.1);
  tires(59.5, 64.8, 0, 3);
  sandbags(65.8, 64.6, 2.4, true, 0);
  barrel(59.6, 38.9, 0, 0x9c4a32);
  pallet(61.6, 38.2, 0, 0.2, 2);
  for (const z of [28, 34.5, 41, 50, 56, 62, 67]) {
    prop('bollard', 67.45, 0, z, 0.44, 0.6, 0.44, 0x3a3f42);
    solid(67.45, 0, z, 0.4, 0.58, 0.4, 'metal');
  }
  boxMM(67.82, 0, 26, 68, 0.22, 69, 'concrete', { tint: 0xe6dfd0 });
  for (const z of [32, 47, 59]) prop('ladder', 68.02, -1.6, z, 0.5, 1.7, 0.1, YELLOW, Math.PI / 2);
  prop('ship', 78.6, -1.1, 19, 62, 5.4, 13, 0x4f8296, Math.PI / 2);

  // --- detal ---------------------------------------------------------------

  cable(39, 48, 57, 49, 6.2, 0.7);
  cable(39, 65.6, 57, 66.4, 6, 0.6);
  cable(39, 28, 57, 27.4, 5.9, 0.6);
  for (const [x, z, h] of [[40, 48.8, 0], [56.3, 55, 0], [36.2, 55.4, 0], [60, 59.6, 0], [44.2, 30.6, 1]]) rubble(x, z, h, 0.7, 'concrete');
  for (const [x, z] of [[44.4, 58.3], [51.6, 58.4], [58, 39.6], [60.2, 42.9], [66.4, 60.4]]) cone(x, z, 0);

  // --- oznaczenia ------------------------------------------------------------

  const N = 0, E = -Math.PI / 2, W = Math.PI / 2, S = Math.PI;
  mark('A', 46.1, 41.6, 2.3, 2.3, SITE_PAINT);
  stripe(45, 43.7, 51, 44, YELLOW, 'stripes');
  stripe(41.7, 40, 42, 44, YELLOW, 'stripes');
  stripe(54, 40, 54.3, 44, YELLOW, 'stripes');
  for (const z of [38.79, 41.21]) sign('A', 48, 6.8, z, z < 40 ? S : N, 2, 2, { style: 'floor', color: 0xf2e8d2 });
  sign('A', 48, 4.75, 34.02, N, 2.2, 2.2, { style: 'floor', color: SITE_PAINT });
  // Bazy.
  stripe(45, 62.7, 51, 63, T, 'stripes');
  stripe(38.7, 66, 39, 69, T, 'stripes');
  stripe(57, 66, 57.3, 69, T, 'stripes');
  mark('BAZA T', 48, 65.6, 5.4, 1.3, T);
  board('BAZA T', 48, 5.4, 72, S, 4.4, 1.2, 0xfff3dc, 0xb8641c);
  for (const x of [44.6, 51.4]) banner(x, 6.4, 72, S, 1.1, 2.6, T, 'T');
  stripe(40, 30.7, 43, 31, CT, 'stripes');
  stripe(53, 30.7, 56, 31, CT, 'stripes');
  mark('BAZA CT', 48, 28.6, 5.4, 1.3, CT, S);
  board('BAZA CT', 48, 5.6, 24, N, 4.4, 1.2, 0xeef4fa, 0x2c5f94);
  for (const x of [44.6, 51.4]) banner(x, 6.6, 24, N, 1.1, 2.6, CT, 'CT');
  // Drogowskazy.
  board('← HALA', 40.9, 3.9, 63, N, 2.4, 0.7, 0xf6ead0, 0x35604f);
  board('NABRZEŻE →', 54.4, 4.3, 63, N, 3, 0.7, 0xf6ead0, 0x2f5f7a);
  board('↑ A', 48, 4.9, 63, N, 1.8, 0.9, 0xf6ead0, 0x7a3324);
  board('A ↑', 39, 3.7, 41.5, W, 1.4, 0.7, 0xf6ead0, 0x7a3324);
  board('↑ A', 57, 3.7, 41.5, E, 1.4, 0.7, 0xf6ead0, 0x7a3324);
  board('A →', 37, 3.7, 41.5, E, 1.4, 0.7, 0xf6ead0, 0x7a3324);
  board('← A', 59, 3.7, 41.5, W, 1.4, 0.7, 0xf6ead0, 0x7a3324);
  board('HALA 1', 39, 5.6, 48.8, W, 3.4, 1, 0xf6ead0, 0x35604f);
  board('NABRZEŻE 2', 57, 5, 48.8, E, 3.4, 0.9, 0xf6ead0, 0x2f5f7a);
  board('UWAGA! SUWNICA', 57, 5, 44.9, E, 2.6, 0.6, 0x2a2622, YELLOW);
  mark('↑ A', 48, 57.4, 2.4, 1.1, SITE_PAINT);
  mark('↑ A', 35, 54.6, 2.2, 1, SITE_PAINT);
  mark('↑ A', 61, 54.6, 2.2, 1, SITE_PAINT);
  stripe(33, 59.9, 33.12, 69, YELLOW);
  stripe(34, 37.4, 34.12, 56.6, YELLOW);
  stripe(66.9, 26, 67, 69, YELLOW);
  for (const [z, n] of [[29.8, '01'], [48.4, '02'], [64, '03']] as [number, string][]) sign(n, 28.02, 3.5, z, W, 1.6, 1.2, { color: 0x5f594e });
  for (const [z, n] of [[36, '1'], [55.6, '2']] as [number, string][]) mark(n, 64.6, z, 2.2, 2.2, 0xe6dfd0, E);

  // --- spoty ---------------------------------------------------------------

  const RAMP_W: [number, number, number] = [43.5, 46.5, 0.2];
  const RAMP_E: [number, number, number] = [52.5, 46.5, 0.2];
  const HALL_IN: [number, number, number] = [38, 41.5, 0];
  const QUAY_IN: [number, number, number] = [58, 41.5, 0];
  const PLAZA_W: [number, number, number] = [42.6, 56, 0];
  const PLAZA_E: [number, number, number] = [53, 56, 0];

  spot('a_west', 'A', ['hold', 'post'], [43.2, 40.2, 1], [HALL_IN, RAMP_E], { crouch: true });
  spot('a_east', 'A', ['hold', 'post'], [53.1, 39.3, 1], [QUAY_IN, RAMP_W]);
  spot('a_stack', 'A', ['hold', 'post'], [48, 37.4, 1], [[42, 41, 0.5], [54, 41, 0.5]]);
  spot('a_doorw', 'A', ['hold'], [41.6, 33, 1], [[40.8, 44.6, 0], PLAZA_W], { sniper: true });
  spot('a_doore', 'A', ['hold'], [54.5, 33, 1], [[55.2, 44.6, 0], PLAZA_E], { sniper: true });
  spot('a_pallet', 'A', ['hold'], [44.1, 36.3, 1], [[40.7, 43, 0], HALL_IN]);
  spot('a_front', 'A', ['post'], [46.4, 45.6, 0], [[41.5, 34.5, 1], [44, 40, 1]], { crouch: true });
  spot('a_hall', 'A', ['post'], [35.8, 41.4, 0], [[40.8, 40.4, 0]]);
  spot('a_quay', 'A', ['post'], [60.2, 41.4, 0], [[55.2, 40.4, 0]]);
  spot('a_crates', 'A', ['post'], [40, 44.9, 0], [[41.4, 34.8, 1], [42.6, 38.4, 1]]);

  spot('h_rack', 'MID', ['hold'], [31.4, 38, 0], [[30.2, 54, 0], [30.4, 50, 0]]);
  spot('h_box', 'MID', ['hold'], [34.2, 44.4, 0], [[34.4, 52.4, 0], [34.4, 56, 0]]);
  spot('h_north', 'MID', ['hold'], [30.2, 33.2, 0], [[30.4, 50, 0]], { sniper: true });
  spot('q_container', 'MID', ['hold'], [62.8, 35.6, 0], [[61, 52.5, 0], [64.2, 50.4, 0]], { sniper: true });
  spot('q_box', 'MID', ['hold'], [65.6, 36.2, 0], [[61, 52.5, 0], [61.6, 47, 0]]);
  spot('q_crate', 'MID', ['hold'], [59.9, 44.2, 0], [[61, 53, 0], [60.2, 56, 0]]);
  spot('m_stairs', 'MID', ['hold'], [44.2, 43.2, 1], [PLAZA_W, [39.6, 52.5, 0]], { crouch: true });

  return finish({
    id: 'arena',
    name: 'ar_nabrzeze',
    theme: 'port',
    siteIds: ['A'],
    tactics: TACTICS,
    spawns: { T: spawnRow(48, 68.7, 0, 0), CT: [[44, 26], [46, 27.4], [48, 26], [50, 27.4], [52, 26]].map(([x, z]) => respawn(x, z, 1, x < 48 ? 41.4 : 54.6, 34)) },
    vista: respawn(48, 48, 0, 48, 60),
    parade: { T: respawn(47.2, 66.5, 0, 48.8, 72.5), CT: respawn(48, 27, 1, 54, 28.6) },
    respawns: [
      respawn(41, 69.6, 0, 48, 64), respawn(55, 68, 0, 48, 64), respawn(30.6, 65, 0, 34, 58), respawn(35.6, 67.6, 0, 34, 58),
      respawn(61, 67.6, 0, 61, 56), respawn(66.4, 66.6, 0, 65.4, 56), respawn(55.8, 27, 1, 50, 28), respawn(40.4, 25.4, 1, 47, 28),
      respawn(29.6, 30.2, 0, 31, 40), respawn(34, 27.4, 0, 31, 34), respawn(61, 28, 0, 65, 27), respawn(66.6, 33.4, 0, 63, 42),
      respawn(29.6, 45.6, 0, 31, 54), respawn(40.4, 53.4, 0, 46, 50), respawn(55.8, 53.2, 0, 50, 49), respawn(66.4, 50.4, 0, 61, 52),
    ],
    retakes: {
      A: [
        [respawn(29.6, 30.2, 0, 31, 40), respawn(31.8, 31.8, 0, 31, 40), respawn(29.4, 33.2, 0, 31, 40), respawn(34, 27.4, 0, 31, 34)],
        [respawn(61.4, 27.6, 0, 63, 34), respawn(60, 29.2, 0, 63, 34), respawn(63.2, 30.8, 0, 63, 42), respawn(63.4, 33.2, 0, 63, 42)],
        [respawn(46.4, 65, 0, 48, 56), respawn(49.6, 65, 0, 48, 56), respawn(45.6, 67.4, 0, 48, 56), respawn(50.4, 67.4, 0, 48, 56)],
      ],
    },
    lineups: [
      lineup('Dym na zachodnie wyjście CT', 'smoke', 'A', [40.2, 54, 0], [41.4, 34.6, 1], [-0.062, 0.16, 0.5], 'Spod ściany hali: odcina połowę obrony od bombsite’u.'),
      lineup('Dym na wschodnie wyjście CT', 'smoke', 'A', [56, 52.4, 0], [54.6, 34.6, 1], [0.078, 0.07, 0.5], 'Lustrzany rzut spod blaszanej ściany.'),
      lineup('Dym z bazy T na rampę', 'smoke', 'A', [50.2, 67, 0], [48, 42.4, 1], [0.089, 1.06, 1], 'Nad bramą, prosto pod wiszący kontener. Dobry na start rundy.'),
      lineup('Flash z nabrzeża', 'flash', 'A', [63.4, 53.4, 0], [51.4, 41, 1], [0.769, 0.76, 1], 'Przelatuje nad blaszaną ścianą i oślepia cały bombsite.'),
      lineup('Mołotow za skrzynie', 'molotov', 'A', [44, 49.2, 0], [48, 37.4, 1], [-0.267, 0.46, 0.5], 'Pali kryjówkę między skrzyniami a zielonym kontenerem.'),
      lineup('Dym na bramę T', 'smoke', 'A', [55.4, 33.8, 1], [48.6, 58, 0], [2.988, 0.37, 1], 'Obrona: zatrzymuje szybkie wejście placem.'),
    ],
    shots: [
      [[48, 8, 71], [48, 6.5, 58], [48, 2, 44], [48, 3.5, 36]],
      [[66.5, 5, 66], [66.5, 4, 38], [60, 1, 44], [60, 2, 26]],
      [[41, 5, 57], [41, 7, 44], [48, 2, 42], [52, 2, 36]],
      [[30, 4.4, 66], [35.4, 3.6, 52], [34, 1, 48], [32, 1, 36]],
      [[56, 7.5, 33], [41, 7.5, 32], [47, 1, 44], [48, 1, 48]],
      [[72, 30, 74], [84, 26, 40], [48, 0, 48], [48, 0, 44]],
    ],
    buyZones: { T: rect(39, 63, 57, 72), CT: rect(39, 24, 57, 31) },
    sites: { A: rect(43.5, 35.5, 52.5, 43.5), B: rect(-200, -200, -199, -199) },
    plantSpots: { A: [at(45.6, 40, 1), at(50.6, 39.2, 1), at(47, 42.3, 1), at(50.7, 41.8, 1)], B: [] },
    callouts: [
      { name: 'T Spawn', ...rect(39, 63, 57, 72) },
      { name: 'Brama', ...rect(45, 59, 51, 63) },
      { name: 'Łącznik hali', ...rect(37, 51, 39, 54) },
      { name: 'Łącznik nabrzeża', ...rect(57, 51, 59, 54) },
      { name: 'Plac', ...rect(39, 47, 57, 59) },
      { name: 'BS A', ...rect(37, 34, 59, 47) },
      { name: 'CT Spawn', ...rect(37, 24, 59, 34) },
      { name: 'Hala', ...rect(28, 26, 39, 69) },
      { name: 'Nabrzeże', ...rect(57, 26, 68, 69) },
    ],
    routes: {
      mid: [at(48, 65, 0), at(47, 60, 0), at(43, 57, 0), at(41, 51.8, 0), at(43.5, 47.6, 0), at(43.6, 44.6, 0.8), at(45.4, 41.6, 1)],
      midEast: [at(48, 65, 0), at(49, 60, 0), at(52.6, 56.6, 0), at(55, 51.8, 0), at(52.5, 47.6, 0), at(52.4, 44.6, 0.8), at(50.4, 42, 1)],
      hall: [at(42, 67.4, 0), at(38, 67.5, 0), at(34, 63.6, 0), at(34.4, 58, 0), at(34.6, 53.4, 0), at(34.4, 47.6, 0), at(35, 41.6, 0), at(38, 41.5, 0), at(40.4, 41.6, 0), at(40.4, 38, 0.5), at(42.8, 35.6, 1)],
      quay: [at(54, 67.4, 0), at(58, 67.5, 0), at(60.9, 63.6, 0), at(60.7, 58, 0), at(60.8, 53, 0), at(61.4, 47, 0), at(61, 41.6, 0), at(58, 41.5, 0), at(55.6, 41.8, 0), at(55.6, 38, 0.5), at(53, 35.4, 1)],
      hallMid: [at(42, 67.4, 0), at(38, 67.5, 0), at(34, 63.6, 0), at(34.4, 58, 0), at(35.6, 52.6, 0), at(38, 52.5, 0), at(41, 51.8, 0), at(43.5, 47.6, 0), at(43.6, 44.6, 0.8), at(45.4, 41.6, 1)],
      quayMid: [at(54, 67.4, 0), at(58, 67.5, 0), at(60.9, 63.6, 0), at(60.7, 58, 0), at(60.6, 52.6, 0), at(58, 52.5, 0), at(55, 51.8, 0), at(52.5, 47.6, 0), at(52.4, 44.6, 0.8), at(50.4, 42, 1)],
    },
    nades: [
      nade('midSmoke', [42, 52, 0], [41.4, 34.6, 1], { kind: 'smoke' }),
      nade('midEastSmoke', [54.6, 52, 0], [54.6, 34.6, 1], { kind: 'smoke' }),
      nade('midFlash', [42.6, 48.2, 0], [47, 37, 1], { kind: 'flash' }),
      nade('midFire', [42.4, 51.2, 0], [48, 37.4, 1], { kind: 'molotov' }),
      nade('eastFire', [53.6, 51.2, 0], [53, 39, 1], { kind: 'molotov' }),
      nade('eastFlash', [53.6, 48.2, 0], [49.6, 37, 1], { kind: 'flash' }),
      nade('hall', [34.6, 51, 0], [32, 38, 0]),
      nade('hallFire', [34.6, 52.6, 0], [31.4, 37.8, 0], { kind: 'molotov' }),
      nade('hallFlash', [35.4, 42.6, 0], [41, 40, 0.4], { kind: 'flash' }),
      nade('quay', [61, 51, 0], [63.6, 36, 0]),
      nade('quayFire', [61, 53, 0], [62.8, 36, 0], { kind: 'molotov' }),
      nade('quayFlash', [60.6, 43, 0], [55, 40, 0.4], { kind: 'flash' }),
      nade('ctMid', [44.4, 42, 1], [42.8, 56, 0], { kind: 'molotov', team: 'CT', site: 'A' }),
      nade('ctGate', [54.5, 33, 1], [51.6, 57, 0], { kind: 'smoke', team: 'CT', site: 'A' }),
      nade('ctWest', [41.6, 33, 1], [42.4, 48.6, 0], { kind: 'flash', team: 'CT', site: 'A' }),
      nade('ctHall', [31.4, 38, 0], [34.6, 52.6, 0], { kind: 'molotov', team: 'CT', site: 'A' }),
      nade('ctQuay', [62.8, 35.6, 0], [61, 53, 0], { kind: 'molotov', team: 'CT', site: 'A' }),
    ],
  });
}
