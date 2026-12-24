/** Mapa „de_piaskowiec”: pustynne miasteczko, trzy linie i dwa bombsite’y. Współrzędne autorskie 0..96 (patrz MapKit). */
import type { Area, MapDef, Strategy, Tactics } from '../MapData';
import { SITE_PAINT, TEAM_PAINT, createKit } from '../MapKit';

const STRATEGIES: Strategy[] = [
  { name: 'Rush B', site: 'B', routes: ['tunnels'], executeAt: [0, 0], weight: 1.1, full: 0.45 },
  { name: 'Split A', site: 'A', routes: ['long', 'short', 'long', 'short', 'long'], executeAt: [22, 38], weight: 1.4 },
  { name: 'Long A', site: 'A', routes: ['long', 'long', 'long', 'long', 'short'], executeAt: [18, 34], weight: 1.0 },
  { name: 'Short A', site: 'A', routes: ['short', 'short', 'short', 'long', 'short'], executeAt: [12, 28], weight: 1.0 },
  { name: 'Split B', site: 'B', routes: ['tunnels', 'midB', 'tunnels', 'midB', 'tunnels'], executeAt: [24, 40], weight: 1.1 },
  { name: 'Tunele B', site: 'B', routes: ['tunnels', 'tunnels', 'lower', 'tunnels', 'tunnels'], executeAt: [16, 36], weight: 1.0 },
  { name: 'Default', site: 'A', routes: ['short', 'long', 'tunnels', 'short', 'long'], executeAt: [38, 52], weight: 0.9 },
];
const DEFENCE: Area[][] = [
  ['A', 'B', 'MID', 'B', 'A'],
  ['B', 'A', 'A', 'B', 'MID'],
  ['A', 'B', 'B', 'A', 'A'],
  ['MID', 'A', 'B', 'A', 'B'],
];
const TACTICS: Tactics = {
  strategies: STRATEGIES,
  staging: { long: 3, short: 3, tunnels: 3, midB: 3, lower: 4 },
  defence: DEFENCE,
  areas: { A: { x0: 14, z0: -42, x1: 44, z1: 14 }, B: { x0: -42, z0: -40, x1: -12, z1: 24 }, MID: { x0: -12, z0: -32, x1: 14, z1: 16 } },
};

export function buildPiaskowiec(): MapDef {
  const {
    paint, carve, fill, box, boxMM, ramp, stairs, roof, lintel, crate, metalCrate, container, barrel, sandbags, truck, palm, awning, lamp, wire, sign,
    mark, stripe, rug, board, prop, well, pot, pallet, stall, cart, bench, tires, cone, rubble, banner, laundry, cable,
    rect, at, spot, spawnRow, respawn, nade, lineup, finish,
  } = createKit();

  // --- budynki (kolor, materiał i wysokość ścian) ------------------------

  // Tynk mówi, gdzie jesteś: strona A jest ceglastoróżowa, B zielonkawa, zaplecze T w ochrze, a środek z kamienia.
  paint(0, 0, 34, 34, 8.5, 'plaster', 0x86b8a4);
  paint(34, 0, 62, 18, 8, 'sandstone', 0xe9d9b6);
  paint(62, 0, 96, 32, 7.5, 'plaster', 0xe09a72);
  paint(0, 34, 22, 74, 7.5, 'plaster', 0x9cbfa8);
  paint(22, 28, 44, 46, 9, 'sandstone', 0xe8d3aa);
  paint(14, 52, 44, 80, 8, 'plaster', 0xe6bc6a);
  paint(54, 28, 62, 43, 9.5, 'plaster', 0xe6b89a);
  paint(54, 50, 78, 81, 8.5, 'sandstone', 0xe4cb98);
  paint(68, 32, 78, 50, 8, 'brick', 0xdec09c);
  paint(76, 74, 96, 96, 7.5, 'plaster', 0xe0a47c);
  paint(92, 30, 96, 76, 9, 'plaster', 0xe7ab84);
  paint(20, 88, 76, 96, 9, 'sandstone', 0xe6cf9f);
  paint(0, 72, 8, 96, 8, 'brick', 0xdfc19a);

  // --- strona T ----------------------------------------------------------

  carve(32, 78, 64, 92, 2, 'sand'); // T spawn
  carve(42, 64, 56, 78, 2, 'sand'); // top mid
  carve(64, 81, 73, 88, 2, 'sand'); // wyjście na long
  carve(73, 83, 74, 86, 2, 'concrete');
  carve(74, 76, 88, 90, 2, 'tile'); // long doors (budynek)
  carve(80, 75, 84, 76, 2, 'concrete');
  carve(22, 80, 32, 88, 2, 'sand'); // wyjście na tunele
  carve(8, 72, 22, 90, 2, 'sand'); // dziedziniec przed tunelem

  // --- mid ---------------------------------------------------------------

  ramp([44, 54, 54, 64], 0, 2, '+z', 'sand');
  carve(44, 30, 54, 54, 0, 'sand');
  carve(47, 28, 51, 30, 0, 'concrete'); // mid doors
  carve(38, 18, 60, 28, 0, 'concrete'); // CT mid
  carve(40, 5, 60, 18, 0, 'concrete'); // CT spawn

  // --- A -----------------------------------------------------------------

  ramp([60, 8, 68, 16], 0, 2, '+x', 'concrete'); // CT → A
  carve(68, 6, 92, 30, 2, 'tile'); // BS A
  stairs([54, 43, 60, 49], 0, 2, '+x', 'concrete'); // schody na short
  carve(60, 42, 68, 50, 2, 'concrete');
  carve(62, 24, 68, 42, 2, 'concrete'); // short
  carve(78, 72, 92, 75, 2, 'sand'); // za long doors
  ramp([78, 62, 92, 72], 0, 2, '+z', 'sand');
  carve(78, 38, 92, 62, 0, 'sand'); // long
  carve(72, 46, 78, 56, 0, 'concrete'); // wnęka
  carve(78, 30, 86, 38, 0, 'sand'); // pod siteem
  ramp([86, 30, 92, 38], 0, 2, '-z', 'concrete'); // rampa A

  // --- B -----------------------------------------------------------------

  carve(12, 70, 17, 72, 2, 'concrete');
  carve(8, 58, 20, 70, 2, 'concrete'); // górne tunele
  carve(8, 44, 14, 58, 2, 'concrete');
  stairs([8, 36, 14, 44], 0, 2, '+z', 'concrete'); // zejście na B
  carve(8, 33, 14, 36, 0, 'concrete');
  carve(6, 8, 30, 33, 0, 'tile'); // BS B
  carve(14, 46, 22, 52, 2, 'concrete');
  stairs([22, 46, 30, 52], 0, 2, '-x', 'concrete'); // dolne tunele
  carve(30, 46, 42, 52, 0, 'concrete');
  carve(42, 47, 44, 51, 0, 'concrete');
  carve(30, 20, 32, 24, 0, 'concrete'); // drzwi B
  carve(32, 18, 38, 26, 0, 'concrete');
  carve(30, 8, 40, 11, 0, 'concrete'); // zaułek CT → B

  // Bryła dzieląca CT spawn i CT mid — odcina linię strzału z mid.
  fill(46, 14, 54, 18);
  // Nisza w murze za bombsite’em A: kąt na rampę i short.
  carve(92, 12, 94, 15, 2, 'tile');
  // Long corner: załamuje linię long doors → site, żeby walka zaczynała się na bliższym dystansie.
  fill(78, 58, 85, 60);

  // --- dachy, nadproża ---------------------------------------------------

  roof(8, 58, 20, 70, 5.2, 5.7);
  roof(8, 34, 14, 58, 5.2, 5.7);
  roof(14, 46, 30, 52, 5.2, 5.7);
  roof(30, 46, 42, 52, 3.2, 5.7);
  roof(74, 76, 88, 90, 5.6, 6.1);
  lintel(12, 70, 17, 72, 4.7, 7.5, 'plaster', 0xe0bd85);
  lintel(8, 33, 14, 34, 2.8, 7.5, 'plaster', 0xe0bd85);
  lintel(42, 47, 44, 51, 2.8, 9, 'sandstone', 0xe8d3aa);
  lintel(73, 83, 74, 86, 4.7, 7.5, 'plaster', 0xe5c794);
  lintel(80, 75, 84, 76, 4.7, 7.5, 'plaster', 0xe5c794);
  lintel(47, 28, 51, 30, 3.0, 8, 'sandstone', 0xe9d9b6, false);
  lintel(30, 20, 32, 24, 2.9, 8.5, 'plaster', 0xead4ac, false);
  lintel(30, 8, 34, 11, 2.7, 8.5, 'plaster', 0xead4ac);
  lintel(62, 40, 68, 41, 5.2, 7.5, 'plaster', 0xf0e0bc); // łuk nad shortem
  lintel(68, 24, 69, 30, 5.4, 7.5, 'plaster', 0xf0e0bc);
  lintel(66, 8, 67, 16, 5.4, 7.5, 'plaster', 0xf0e0bc);
  lintel(44, 63, 54, 64, 5.8, 8.5, 'sandstone', 0xe4cb98); // brama nad midem
  lintel(30, 80, 31, 88, 5.6, 8.5, 'plaster', 0xe3caa0);

  // Podcienia przy bombsite A: cztery filary, za którymi można się wychylać. Dach jest za wysoko, żeby na niego wskoczyć.
  const PILLARS = [75.4, 78.6, 81.8, 85];
  for (const x of PILLARS) {
    boxMM(x - 0.36, 2, 8.55, x + 0.36, 6.1, 9.25, 'sandstone', { tint: 0xf0dcb4 });
    boxMM(x - 0.44, 2, 8.47, x + 0.44, 2.3, 9.33, 'trim', { tint: 0xf0e4c8 });
    boxMM(x - 0.44, 4.55, 8.47, x + 0.44, 4.75, 9.33, 'trim', { tint: 0xf0e4c8, collide: false });
  }
  for (let i = 0; i < 3; i++) lintel(PILLARS[i] + 0.36, 8.55, PILLARS[i + 1] - 0.36, 9.25, 5.35, 6.1, 'sandstone', 0xf0dcb4);
  roof(74.8, 6, 85.6, 9.5, 6.1, 6.5);

  // Mid doors: jedno skrzydło przymknięte, drugie odchylone — klasyczna szpara dla AWP.
  box(47.8, 0, 28.3, 1.6, 2.95, 0.12, 'planks', { pen: 0.4, tint: 0x7fa0a8 });
  box(50.7, 0, 30.8, 0.12, 2.95, 1.7, 'planks', { pen: 0.4, tint: 0x7fa0a8, yaw: 0.25 });
  // Drzwi B.
  box(31.8, 0, 20.6, 0.12, 2.85, 1.2, 'planks', { pen: 0.4, tint: 0x8a6a45 });
  // Long doors.
  box(74.6, 2, 82.3, 1.3, 2.65, 0.12, 'planks', { pen: 0.4, tint: 0x6f8f96, yaw: 0.2 });
  box(79.3, 2, 76.5, 0.12, 2.65, 1.3, 'planks', { pen: 0.4, tint: 0x6f8f96 });

  // --- osłony: T spawn / top mid ----------------------------------------

  truck(36.5, 81.2, true, 2, 0x8d9a7b);
  crate(62.8, 79.2, 1.4, 2);
  crate(62.9, 80.7, 1.2, 2, 0.12);
  barrel(33, 90.8, 2, 0x9c4a32);
  barrel(33.8, 91.2, 2, 0x4a6d7c);
  palm(58.5, 90, 2, 6.2);
  palm(40, 90.4, 2, 5.4);
  crate(43, 71, 1.5, 2);
  crate(43, 72.5, 1.2, 2, 0.1);
  crate(43, 71, 1.0, 3.5, 0.3);
  metalCrate(54.8, 67.2, 1.8, 1.3, 1.2, 2);
  barrel(55.4, 69, 2, 0x4a6d7c);
  crate(68.5, 87.2, 1.3, 2);
  barrel(66.5, 81.6, 2, 0x9c4a32);

  // --- osłony: mid -------------------------------------------------------

  crate(53.1, 51.2, 1.5); // xbox
  crate(53.1, 52.7, 1.2, 0, 0.08);
  crate(44.9, 41, 1.5);
  crate(44.9, 39.5, 1.2);
  metalCrate(52.9, 36.6, 1.7, 1.25, 1.1);
  barrel(44.5, 33, 0, 0x4a6d7c);
  sandbags(46.3, 32.4, 2.6, true, 0);
  well(47.1, 45.6, 0);
  pallet(52.9, 49.6, 0, 0.1, 2);

  // --- osłony: long ------------------------------------------------------

  container(75, 54.6, true, 0, 0x5f8597, 5.6);
  crate(73, 47.2, 1.3);
  crate(79, 45.2, 1.5);
  crate(79, 46.7, 1.2, 0, 0.1);
  crate(79, 45.2, 1.0, 1.5, 0.4);
  truck(90.4, 50.2, false, 0, 0xa8553c);
  metalCrate(84.4, 41.6, 2.0, 1.2, 1.2, 0, 0x8a7f5c);
  barrel(91.4, 60.5, 0, 0x9c4a32);
  barrel(91.4, 59.7, 0, 0x4a6d7c);
  crate(78.9, 73.9, 1.2, 2);
  palm(80, 56.4, 0, 6.4);
  crate(79.1, 31, 1.15); // podsadzka na site z longa
  crate(80.3, 30.9, 0.8, 0, 0.2);

  bench(91.5, 42.9, 0, false);
  pot(91.4, 47.2, 0, 0.75);
  tires(73, 48.8, 0, 3);

  // long doors — wnętrze
  crate(86.8, 88.8, 1.4, 2);
  crate(85.3, 88.9, 1.2, 2, 0.1);
  metalCrate(87, 78.5, 1.3, 1.3, 1.8, 2, 0x6d7a86);
  box(79, 2, 84.4, 0.7, 3.6, 0.7, 'concrete', { tint: 0xd9c8a4 });

  // --- osłony: BS A ------------------------------------------------------

  crate(79.2, 15.2, 1.7, 2);
  crate(80.9, 15.2, 1.7, 2);
  crate(80.1, 15.2, 1.2, 3.7, 0.25);
  crate(79.2, 16.75, 1.3, 2, 0.06);
  container(88.9, 8.6, true, 2, 0xa85f41);
  metalCrate(91.2, 17.4, 1.3, 1.3, 1.9, 2);
  crate(73, 8, 1.4, 2);
  crate(74.45, 7.9, 1.2, 2, 0.1);
  crate(70, 19.6, 1.4, 2);
  crate(70, 18.1, 1.2, 2, 0.08);
  crate(70, 19.6, 1.0, 3.4, 0.3);
  sandbags(83.2, 28.8, 3.4, true, 2);
  sandbags(75.2, 25.4, 3.0, true, 2);
  metalCrate(88.3, 21.4, 1.4, 1.35, 1.4, 2, 0x8a7f5c);
  barrel(88.4, 22.6, 2, 0x9c4a32);
  barrel(77.5, 7, 2, 0x4a6d7c);
  palm(91, 25.5, 2, 5.6);
  boxMM(78, 2, 29.7, 80.2, 2.9, 30, 'sandstone', { tint: 0xf0dcae });
  // Murowana donica: do przeskoczenia i do kucnięcia między rampą CT a bombsite’em.
  boxMM(72.9, 2, 11.9, 73.8, 2.86, 14.7, 'sandstone', { tint: 0xf0dcb4 });
  boxMM(72.84, 2.8, 11.84, 73.86, 2.92, 14.76, 'trim', { tint: 0xf0e4c8 });
  for (const z of [12.4, 13.3, 14.2]) prop('bush', 73.35, 2.9, z, 0.6, 0.6, 0.6);
  stall(76.4, 29.4, 2, Math.PI, 0xb8392c, 2.6);
  pot(68.7, 23.3, 2, 0.8);
  pot(91.3, 29.4, 2, 0.8, 0x5f7f86);
  // short
  crate(62.9, 34.2, 1.3, 2);
  metalCrate(67.3, 29.6, 1.1, 1.2, 1.5, 2);
  barrel(67.5, 42.5, 2, 0x9c4a32);
  crate(67.1, 49.1, 1.3, 2);

  // --- osłony: CT --------------------------------------------------------

  truck(42.4, 14.9, false, 0, 0x5f7486);
  crate(58.9, 26.8, 1.5);
  crate(57.4, 26.9, 1.2, 0, 0.1);
  metalCrate(39, 26.9, 1.6, 1.3, 1.2);
  sandbags(55.4, 21.2, 2.8, true, 0);
  barrel(59.4, 6, 0, 0x4a6d7c);
  crate(41, 6.2, 1.3);
  palm(57.6, 16.6, 0, 6);

  // --- osłony: BS B ------------------------------------------------------

  crate(15.4, 16.4, 1.7);
  crate(15.4, 18.1, 1.7);
  crate(15.4, 17.3, 1.2, 1.7, 0.2);
  crate(16.95, 18.3, 1.3, 0, 0.05);
  container(9.5, 9.4, true, 0, 0x5f7d62);
  container(18.6, 30.7, true, 0, 0x5f8597, 5);
  truck(27.6, 28.9, false, 0, 0x9a8a62, true);
  sandbags(25.4, 21.9, 3.0, false, 0);
  crate(7, 22.6, 1.4);
  crate(7, 24.05, 1.2, 0, 0.1);
  metalCrate(22.3, 9, 1.9, 1.3, 1.3);
  cart(28.7, 16.8, 0, false);
  // Rusztowanie: wyższa pozycja, na którą wchodzi się po skrzyni.
  metalCrate(6.75, 15.2, 1.3, 0.8, 1.2, 0, 0x8a7f5c);
  boxMM(6, 1.42, 15.9, 7.9, 1.52, 20.6, 'planks', { pen: 0.6, tint: 0xb59a72 });
  for (const z of [16, 18.25, 20.5]) for (const x of [6.1, 7.8]) box(x, 0, z, 0.09, z === 18.25 && x > 7 ? 1.42 : 3.4, 0.09, 'metal', { tint: 0x8a8c88 });
  for (const z of [16, 20.5]) box(6.95, 2.4, z, 1.7, 0.07, 0.07, 'metal', { tint: 0x8a8c88, collide: false });
  box(6.1, 3.3, 18.25, 0.07, 0.07, 4.6, 'metal', { tint: 0x8a8c88, collide: false });
  pot(29.3, 25, 0, 0.8);
  // Niski, wyszczerbiony murek na otwartym placu: pierwsza osłona po wyjściu z tunelu.
  boxMM(12.4, 0, 25.2, 15.6, 0.9, 25.7, 'sandstone', { tint: 0xf0dcb4 });
  boxMM(12.34, 0.86, 25.14, 14.9, 0.98, 25.76, 'trim', { tint: 0xf0e4c8 });
  rubble(16.1, 25.6, 0, 0.7);
  barrel(24, 8.7, 0, 0x9c4a32);
  barrel(6.6, 13.4, 0, 0x4a6d7c);
  palm(28.8, 13.6, 0, 6.6);
  crate(20.4, 23.6, 1.3, 0, 0.12);
  // zaułek
  crate(36.6, 10.2, 1.2);

  // --- osłony: tunele ----------------------------------------------------

  crate(18.9, 68.9, 1.5, 2);
  crate(18.9, 67.4, 1.2, 2, 0.08);
  // Ścianka łamiąca linię strzału dziedziniec → BS B.
  boxMM(8, 2, 60.6, 15.4, 5.2, 61.2, 'plaster', { tint: 0xe0bd85 });
  metalCrate(9, 68.6, 1.2, 1.3, 1.7, 2);
  crate(13.2, 47, 1.0, 2, 0.1);
  barrel(41.4, 46.6, 0, 0x9c4a32);
  crate(20.6, 73.4, 1.4, 2);
  crate(9.2, 88.6, 1.4, 2);
  barrel(21.2, 89.4, 2, 0x4a6d7c);
  palm(10, 75, 2, 6);
  truck(16, 87.8, true, 2, 0x7c6a52);
  pallet(19.2, 65.9, 2, 1.5, 3);
  tires(8.6, 58.8, 2, 3);
  bench(17.6, 58.4, 2, true);
  tires(31, 51.4, 0, 2);
  pallet(38.9, 46.6, 0, 0, 4);

  // --- dekoracje ---------------------------------------------------------

  lamp(11, 5.1, 66);
  lamp(17.4, 5.1, 61.4);
  lamp(11, 5.1, 55);
  lamp(11, 5.1, 47.6);
  lamp(11, 5.1, 40);
  lamp(18, 5.1, 49);
  lamp(35, 3.1, 49);
  lamp(40.5, 3.1, 49);
  lamp(77.4, 5.5, 80.5);
  lamp(84.5, 5.5, 80.5);
  lamp(81, 5.5, 87);
  lamp(80.2, 6.02, 7.4);
  awning(60, 92, 4.9, 5, 2.2, Math.PI, 0xa8452f);
  awning(56, 5, 3.2, 4.6, 2, 0, 0x35607a);
  awning(72, 6, 5.2, 4.5, 2, 0, 0x35607a);
  awning(30, 27.5, 3.1, 4.4, 1.9, -Math.PI / 2, 0xa8452f);
  awning(92, 45, 3.3, 5, 2, -Math.PI / 2, 0xb98a3a);
  awning(56, 74, 5.2, 4.2, 1.9, -Math.PI / 2, 0x35607a);
  awning(8, 81, 5.1, 4.6, 2, Math.PI / 2, 0xb98a3a);
  wire(44, 36, 54, 39, 7.2);
  wire(44, 47.5, 54, 50, 7);
  wire(78, 57, 92, 54, 7.4);
  wire(78, 43, 92, 46, 7.2);
  wire(42, 76, 56, 73, 7.9);
  wire(62, 31, 68, 33, 7);
  wire(6, 27, 30, 22, 7.8);
  wire(32, 24.8, 60, 21, 7.4);

  laundry(42, 70.5, 56, 69, 7.6);
  laundry(62, 36.8, 68, 36.2, 6.9);
  laundry(78, 45.4, 92, 48.4, 7.4);
  laundry(40, 12.6, 46, 14.2, 6.6);
  cable(44, 57, 54, 55.6, 7.2);
  cable(32.5, 18, 60, 25.5, 7.2, 1.1);
  cable(67, 8.4, 74.8, 7.4, 6.6);
  cable(8, 78, 30, 87.4, 7.2, 1);
  cable(30, 14, 6, 26, 7.9, 1.1);
  prop('pipe', 8.2, 4.95, 34.2, 0, 0, 23.6, 0x9a6a4c);
  prop('pipe', 30.2, 3.0, 46.25, 11.6, 0, 0, 0x7d8f98);
  prop('pipe', 87.75, 5.3, 76.3, 0, 0, 13.4, 0x7d8f98);

  // Targ na placu T i kramy po drodze.
  stall(45.6, 91.1, 2, Math.PI, 0xb8392c, 3.2);
  stall(49.8, 91.1, 2, Math.PI, 0xd0932f, 2.8);
  cart(53.6, 90.9, 2, true);
  crate(37.2, 90.9, 1.1, 2, 0.1);
  pot(56.2, 91.4, 2, 0.8);
  pot(32.7, 79, 2, 0.8, 0x5f7f86);
  rug(47.6, 89.3, 2.4, 1.5, 0x9a2f26, 0xe0c48a);
  rug(80.2, 7.4, 3.4, 1.9, 0x2f5f7a, 0xe3cfa0);
  rug(83, 79.4, 3, 2, 0x9a2f26, 0xd9b36a, 0.12);
  rug(15.6, 65, 2.2, 3.2, 0x7a3b2a, 0xd9b36a, 0.1);
  rug(18.4, 49.2, 2.6, 1.7, 0x2f5f5a, 0xe0c48a);
  rug(90.9, 46, 1.5, 2.6, 0x9a2f26, 0xe0c48a);
  // Dywany wywieszone na ścianie kramu.
  for (const [z, c, b] of [[71.4, 0x9a2f26, 0xe0c48a], [73.1, 0x2f5f7a, 0xe3cfa0], [74.8, 0x6f3b52, 0xd9b36a]])
    sign(String(z), 55.86, 3.55, z, -Math.PI / 2, 1.3, 2, { style: 'rug', color: c, back: b });
  for (const [x, z, h] of [[44.6, 63, 2], [53.4, 31, 0], [60.6, 49.4, 2], [78.7, 62.6, 0.1], [21.4, 80.6, 2], [59.4, 18.8, 0], [29.3, 32.3, 0], [91.2, 63, 0.2]]) rubble(x, z, h, 0.8, 'sandstone');
  for (const [x, z] of [[61.2, 9.1], [61.2, 14.9]]) cone(x, z, 0.24);

  // --- oznaczenia --------------------------------------------------------

  // Ściana, na której wisi szyld: północna, wschodnia, zachodnia, południowa. Napis na podłodze czyta się, patrząc w tę samą stronę.
  const N = 0, E = -Math.PI / 2, W = Math.PI / 2, S = Math.PI;
  mark('A', 80, 19.6, 3, 3, SITE_PAINT);
  mark('B', 17.6, 13.6, 3, 3, SITE_PAINT);
  // Wielkie litery na murach nad bombsite’ami.
  sign('A', 91.98, 5.3, 24, E, 2.7, 2.7, { style: 'floor', color: SITE_PAINT });
  sign('A', 70.6, 5.4, 6.02, N, 2.4, 2.4, { style: 'floor', color: SITE_PAINT });
  sign('B', 6.02, 5.7, 23.6, W, 2.9, 2.9, { style: 'floor', color: SITE_PAINT });
  sign('B', 18.6, 5.9, 8.02, N, 2.7, 2.7, { style: 'floor', color: SITE_PAINT });
  // Bazy: linia w barwie drużyny na każdym wyjściu.
  const { T, CT } = TEAM_PAINT;
  stripe(42, 77.6, 56, 78, T, 'stripes');
  stripe(63.8, 81, 64.2, 88, T, 'stripes');
  stripe(31.8, 80, 32.2, 88, T, 'stripes');
  mark('BAZA T', 49, 82.4, 7, 1.7, T);
  board('BAZA T', 49, 6.1, 92, S, 4.4, 1.2, 0xfff3dc, 0xb8641c);
  for (const x of [45.4, 52.6]) banner(x, 7.3, 92, S, 1.1, 2.6, T, 'T');
  stripe(59.8, 8, 60.2, 16, CT, 'stripes');
  stripe(40, 17.8, 46, 18.2, CT, 'stripes');
  stripe(54, 17.8, 60, 18.2, CT, 'stripes');
  stripe(39.8, 8, 40.2, 11, CT, 'stripes');
  mark('BAZA CT', 50, 12.6, 6.4, 1.5, CT, S);
  board('BAZA CT', 50, 5, 5, N, 4.4, 1.2, 0xeef4fa, 0x2c5f94);
  for (const x of [46.4, 53.6]) banner(x, 6.2, 5, N, 1.1, 2.6, CT, 'CT');
  // Drogowskazy: na podłodze przy rozejściach i tablice nad przejściami.
  mark('A →', 60.4, 84.6, 3, 1.2, SITE_PAINT);
  mark('← B', 36, 84.6, 3, 1.2, SITE_PAINT);
  mark('↑ A', 57.4, 11.9, 2.4, 1.1, SITE_PAINT, E);
  mark('↑ B', 40.4, 22.6, 2.4, 1.1, SITE_PAINT, W);
  mark('↑ B', 13.6, 74.8, 2.4, 1.1, SITE_PAINT);
  board('← B   A →', 49, 6.95, 64, N, 3.6, 0.9, 0xf6ead0, 0x7a3324);
  board('LONG A →', 70.2, 5.1, 81, N, 2.4, 0.7, 0xf6ead0, 0x7a3324);
  board('A', 73, 5.35, 84.5, E, 1, 1, 0xf6ead0, 0x7a3324);
  board('← TUNELE B', 26.6, 5.3, 80, N, 2.6, 0.75, 0xf6ead0, 0x35604f);
  board('B', 14.5, 5.45, 72, N, 1.1, 1.1, 0xf6ead0, 0x35604f);
  board('↑ B', 44, 3.55, 49, W, 1.3, 0.75, 0xf6ead0, 0x35604f);
  board('↑ SHORT A', 54, 4.2, 51.6, E, 2.2, 0.7, 0xf6ead0, 0x7a3324);
  board('↑ B', 32, 3.7, 22, W, 1.4, 0.75, 0xf6ead0, 0x35604f);
  board('↑ B', 34, 3.6, 9.5, W, 1.4, 0.75, 0xf6ead0, 0x35604f);
  board('A →', 57.6, 4.1, 5, N, 1.8, 0.8, 0xf6ead0, 0x7a3324);
  board('↑ A', 66, 6.45, 12, E, 1.6, 0.8, 0xf6ead0, 0x7a3324);
  sign('← B', 11.6, 3.95, 61.22, N, 2.6, 1.3);
  sign('B →', 11.6, 3.95, 60.58, S, 2, 1);
  sign('B ↓', 8.02, 3.9, 45.6, W, 1.6, 0.8);
  sign('A →', 78.02, 2.7, 41, W, 2.2, 1.1);
  sign('A', 66, 4.6, 49.98, S, 1.3, 1.3);
  // Szyldy sklepów i plakaty.
  board('DYWANY', 56, 5.9, 73.1, E, 2.6, 0.7, 0xf4e2b8, 0x6f2f3f);
  board('HERBATA', 92, 4.1, 45, E, 2.4, 0.65, 0xf6ead0, 0x2f5f4a);
  board('TARG', 76.4, 4.8, 30, S, 1.9, 0.7, 0xf6ead0, 0x9a5a24);
  board('KAWA', 24.6, 3.7, 8, N, 1.7, 0.6, 0xf4e2b8, 0x4a3226);
  board('PIEKARNIA', 8, 5.7, 81, W, 2.8, 0.7, 0xf4e2b8, 0x8a4a24);
  board('WARSZTAT', 74, 4.6, 80, W, 2.2, 0.6, 0xf6ead0, 0x3a4a54);
  board('HOTEL OAZA', 60, 5.4, 92, S, 3, 0.8, 0xf4e2b8, 0x2f5f6a);
  const poster = (x: number, y: number, z: number, yaw: number, text: string, color: number): void =>
    sign(text, x + Math.sin(yaw) * 0.09, y, z + Math.cos(yaw) * 0.09, yaw, 0.8, 1.15, { style: 'poster', color });
  poster(44, 1.75, 35.4, W, 'OAZA', 0xb5452c);
  poster(44, 1.75, 36.4, W, 'WYDMY', 0x2f6f7a);
  poster(60, 1.8, 24.4, E, 'OAZA', 0xb5452c);
  poster(42, 3.7, 75, W, 'BAZAR', 0xc07a24);
  poster(30, 1.8, 26.6, E, 'BAZAR', 0xc07a24);
  poster(20, 3.7, 63.4, E, 'WYDMY', 0x2f6f7a);
  poster(78, 1.8, 43.6, W, 'BAZAR', 0xc07a24);
  poster(8, 3.7, 65.2, W, 'BAZAR', 0xc07a24);
  poster(8, 3.7, 52.4, W, 'WYDMY', 0x2f6f7a);
  poster(33.6, 1.7, 52, S, 'OAZA', 0xb5452c);
  poster(88, 3.7, 82, E, 'OAZA', 0xb5452c);
  poster(88, 3.7, 83, E, 'BAZAR', 0xc07a24);
  poster(68, 3.8, 21.6, W, 'WYDMY', 0x2f6f7a);

  // --- strefy i spoty ----------------------------------------------------

  const LONG_TOP: [number, number, number] = [89, 65, 0.6];
  const LONG_MIDDLE: [number, number, number] = [85, 55, 0];
  const RAMP_A: [number, number, number] = [89, 33, 1.2];
  const SHORT_EXIT: [number, number, number] = [67, 27, 2];
  const SHORT_FAR: [number, number, number] = [65, 41, 2];
  const TUN_EXIT: [number, number, number] = [11, 34, 0];
  const B_DOOR: [number, number, number] = [31, 22, 0];
  const B_ALLEY: [number, number, number] = [31, 9.5, 0];
  const CT_RAMP: [number, number, number] = [67, 12, 1.8];
  const MID_TOP: [number, number, number] = [49, 63, 1.8];

  // A — obrona
  spot('a_ramp', 'A', ['hold'], [87.2, 27.2, 2], [LONG_MIDDLE, LONG_TOP, RAMP_A], { sniper: true });
  spot('a_bags', 'A', ['hold', 'post'], [83, 27.6, 2], [LONG_MIDDLE, LONG_TOP]);
  spot('a_stack', 'A', ['hold', 'post'], [80.9, 11.2, 2], [SHORT_EXIT, RAMP_A]);
  spot('a_short', 'A', ['hold'], [70.2, 21.1, 2], [SHORT_EXIT, SHORT_FAR]);
  spot('a_container', 'A', ['hold', 'post'], [90.6, 11.2, 2], [SHORT_EXIT, [86, 30, 2], CT_RAMP]);
  spot('a_shortdeep', 'A', ['hold'], [66.8, 26.2, 2], [SHORT_FAR, [63, 46, 2]]);
  spot('a_long', 'A', ['post'], [81.8, 43.4, 0], [[82, 29, 2], RAMP_A], { crouch: true });
  spot('a_shortpost', 'A', ['post'], [64.6, 30.5, 2], [[72, 27, 2], [69, 26, 2]]);
  spot('a_corner', 'A', ['post', 'hold'], [76.9, 9.9, 2], [CT_RAMP, SHORT_EXIT]);

  // B — obrona
  spot('b_back', 'B', ['hold', 'post'], [20.6, 10.8, 0], [TUN_EXIT, B_DOOR], { sniper: true });
  spot('b_bags', 'B', ['hold'], [26.3, 20.2, 0], [TUN_EXIT, [16, 28, 0]]);
  spot('b_stack', 'B', ['hold', 'post'], [18.4, 16.6, 0], [TUN_EXIT, B_DOOR, B_ALLEY]);
  spot('b_box', 'B', ['hold', 'post'], [7, 25.4, 0], [TUN_EXIT, [14, 30, 0]]);
  spot('b_crate', 'B', ['hold'], [21.85, 24.1, 0], [TUN_EXIT, [14, 30, 0]]);
  spot('b_corner', 'B', ['post'], [23.4, 11.2, 0], [B_ALLEY, B_DOOR], { crouch: true });
  spot('b_tunpost', 'B', ['post'], [9.2, 35.4, 0], [[16, 22, 0], [20, 26, 0]]);

  // Mid
  spot('m_doors', 'MID', ['hold'], [49.4, 21.4, 0], [MID_TOP, [49.5, 40, 0]], { sniper: true, sniperOnly: true });
  spot('m_bags', 'MID', ['hold'], [55.6, 20, 0], [[49.3, 28.8, 0]]);
  spot('m_west', 'MID', ['hold'], [40.6, 25.2, 0], [[49.6, 27.7, 0]]);


  return finish({
    id: 'piaskowiec',
    name: 'de_piaskowiec',
    theme: 'town',
    siteIds: ['A', 'B'],
    tactics: TACTICS,
    spawns: { T: spawnRow(49, 86.4, 2, 0), CT: spawnRow(50, 8.6, 0, Math.PI, 0.62) },
    vista: respawn(49, 66, 2, 50, 80),
    parade: { T: respawn(47.4, 85, 2, 49, 91), CT: respawn(50, 8.8, 0, 51.6, 14.8) },
    respawns: [
      respawn(40, 86, 2, 49, 80), respawn(58, 85, 2, 49, 80), respawn(12, 84, 2, 20, 80), respawn(13, 63.4, 2, 17, 66),
      respawn(12, 49, 2, 11, 40), respawn(9.5, 28.6, 0, 16, 18), respawn(26.4, 9.6, 0, 16, 18), respawn(34, 24.6, 0, 40, 22),
      respawn(42.4, 9.4, 0, 48, 12), respawn(57, 9, 0, 62, 12), respawn(57, 23.6, 0, 48, 24), respawn(70.6, 12.6, 2, 80, 16),
      respawn(89.8, 25.8, 2, 80, 18), respawn(64, 46, 2, 65, 36), respawn(80.8, 36.4, 0, 86, 46), respawn(76, 48, 0, 86, 50),
      respawn(84.4, 86, 2, 78, 84), respawn(45.6, 52.4, 0, 49, 44),
    ],
    retakes: {
      A: [
        [respawn(57, 19, 0, 57, 12), respawn(59, 19, 0, 58, 12), respawn(55, 19.4, 0, 57, 14), respawn(58.4, 21.4, 0, 58, 12)],
        [respawn(76.2, 47.2, 0, 84, 47), respawn(76.1, 48.7, 0, 84, 48), respawn(74.6, 47.2, 0, 84, 47), respawn(74.6, 48.7, 0, 84, 48)],
        [respawn(63, 46, 2, 65, 34), respawn(65, 47.6, 2, 65, 34), respawn(63, 49.4, 2, 65, 34), respawn(65.4, 44.6, 2, 65, 34)],
      ],
      B: [
        [respawn(36, 19.2, 0, 30, 21), respawn(38, 19.2, 0, 30, 21), respawn(40, 19, 0, 30, 21), respawn(42, 18.6, 0, 30, 20)],
        [respawn(16.4, 48, 2, 11, 48), respawn(18, 47.8, 2, 11, 48), respawn(17, 50, 2, 11, 50), respawn(19, 49.6, 2, 11, 50)],
      ],
    },
    lineups: [
      lineup('Dym na mid doors', 'smoke', 'A', [45.4, 66, 2], [49, 27, 0], [-0.092, -0.02, 1], 'Zasłania snajpera CT i otwiera przejście na short oraz dolne tunele.'),
      lineup('Dym na CT mid z bazy T', 'smoke', 'B', [49, 78.6, 2], [47.6, 45, 0], [0.012, -0.11, 1], 'Rzut na początku rundy: osłania wejście na schody i w dolne tunele.'),
      lineup('Dym na rampę CT z shorta', 'smoke', 'A', [62.6, 40.2, 2], [68.6, 11.6, 2], [-0.237, 0.91, 1], 'Odcina CT dochodzących na bombsite A ze swojej bazy.'),
      lineup('Dym na rampę CT z longa', 'smoke', 'A', [91.4, 46.2, 0], [69.4, 13, 2], [0.585, 0.31, 1], 'Spod ściany przy herbaciarni, nad bombsite’em, prosto na wejście CT.'),
      lineup('Flash na bombsite A', 'flash', 'A', [86.8, 44.8, 0], [81, 22, 2], [0.249, 0.31, 1], 'Wybucha nad skrzyniami, gdy wchodzisz rampą. Odwróć wzrok.'),
      lineup('Mołotow za worki na A', 'molotov', 'A', [83.4, 46.8, 0], [81.4, 26.8, 2], [0.13, 0.16, 1], 'Wypala obrońcę leżącego za workami nad longiem.'),
      lineup('Dym na drzwi B', 'smoke', 'B', [12.6, 30.8, 0], [28.6, 22, 0], [-1.038, 0.1, 1], 'Z wylotu tunelu: zasłania drzwi, którymi dobiegają CT.'),
      lineup('Mołotow na tył B', 'molotov', 'B', [12.6, 35.6, 0], [20.4, 11, 0], [-0.307, 0.16, 1], 'Pali kąt za skrzyniami, z którego snajper pilnuje tunelu.'),
      lineup('Dym na long', 'smoke', 'A', [88, 26, 2], [85, 57, 0], [3.045, -0.17, 1], 'Obrona: zatrzymuje wejście T przez long na kilkanaście sekund.'),
      lineup('Dym na wyjście z tunelu', 'smoke', 'B', [22.4, 14.6, 0], [11, 33, 0], [2.587, 0.91, 0.5], 'Obrona: rzuć, gdy usłyszysz kroki w tunelu.'),
    ],
    shots: [
      [[49, 9, 90], [49, 5.4, 72], [49, 2, 55], [49, 1.5, 30]],
      [[90, 7.5, 58], [90, 6, 40], [84, 2, 30], [80, 3, 18]],
      [[72, 9, 28], [88, 8, 26], [79, 2, 16], [76, 2, 14]],
      [[8, 7, 32], [26, 6.5, 30], [16, 1, 18], [12, 1, 14]],
      [[58, 6.5, 7], [54.8, 6, 11.5], [48, 1, 12], [42, 1, 18]],
      [[63, 7.5, 25.6], [64.6, 6.6, 34.4], [66, 2, 38], [63, 2, 47]],
      [[20, 60, 100], [78, 56, 96], [48, 0, 50], [48, 0, 40]],
    ],
    buyZones: { T: rect(32, 77, 66, 92), CT: rect(38, 5, 61, 19) },
    sites: { A: rect(75, 10.5, 86, 21.5), B: rect(11, 11, 22, 22) },
    plantSpots: {
      A: [at(78, 18.2, 2), at(82.4, 17.4, 2), at(77.4, 14, 2), at(82.9, 13.6, 2)],
      B: [at(13.8, 15, 0), at(18, 20.2, 0), at(13.8, 19.4, 0), at(18.4, 14.4, 0)],
    },
    callouts: [
      { name: 'T Spawn', ...rect(32, 78, 64, 92) },
      { name: 'Top Mid', ...rect(42, 60, 56, 78) },
      { name: 'Mid', ...rect(42, 30, 54, 60) },
      { name: 'Mid Doors', ...rect(46, 27, 52, 30) },
      { name: 'CT Mid', ...rect(38, 18, 60, 28) },
      { name: 'CT Spawn', ...rect(40, 5, 60, 18) },
      { name: 'Rampa CT', ...rect(60, 8, 68, 16) },
      { name: 'BS A', ...rect(68, 6, 94, 30) },
      { name: 'Short', ...rect(54, 24, 68, 50) },
      { name: 'Rampa A', ...rect(78, 30, 92, 40) },
      { name: 'Long', ...rect(72, 40, 92, 75) },
      { name: 'Long Doors', ...rect(64, 75, 88, 90) },
      { name: 'BS B', ...rect(6, 8, 30, 33) },
      { name: 'Drzwi B', ...rect(30, 18, 38, 26) },
      { name: 'Zaułek', ...rect(30, 8, 40, 11) },
      { name: 'Tunele', ...rect(8, 33, 20, 72) },
      { name: 'Dolne Tunele', ...rect(14, 46, 44, 52) },
      { name: 'Dziedziniec', ...rect(8, 72, 32, 90) },
    ],
    routes: {
      long: [at(70, 84.5, 2), at(82, 79, 2), at(82, 73.4, 2), at(82, 62.8, 0.2), at(87.4, 57, 0), at(85.5, 44.5, 0), at(89, 37, 0.2), at(88, 28, 2)],
      short: [at(49, 74, 2), at(49, 58, 0.8), at(51, 47, 0), at(61, 44, 2), at(65, 37, 2), at(65, 28, 2), at(71, 26.5, 2)],
      tunnels: [at(27, 84, 2), at(15, 79, 2), at(14.5, 71, 2), at(17, 50, 2), at(11, 45, 2), at(11, 35, 0), at(13, 27, 0)],
      midB: [at(49, 74, 2), at(49, 58, 0.8), at(49.5, 42, 0), at(45.4, 37.4, 0), at(49.4, 29, 0), at(42, 23, 0), at(34, 22, 0), at(28.5, 23.5, 0)],
      lower: [at(49, 74, 2), at(49, 58, 0.8), at(46, 49, 0), at(36, 49, 0), at(18, 49, 2), at(11, 45, 2), at(11, 35, 0)],
    },
    nades: [
      // Wejście na A.
      nade('short', [65, 33, 2], [75, 20, 2], { site: 'A' }),
      nade('shortSmoke', [65, 31, 2], [69, 13, 2], { kind: 'smoke', site: 'A' }),
      nade('shortFire', [66, 28, 2], [77.2, 9.8, 2], { kind: 'molotov', site: 'A' }),
      nade('long', [85.5, 43, 0], [84, 22, 2], { site: 'A' }),
      nade('longSmoke', [86, 44, 0], [77.6, 17.6, 2], { kind: 'smoke', site: 'A' }),
      nade('longFire', [85.5, 45, 0], [84.4, 29.4, 2], { kind: 'molotov', site: 'A' }),
      nade('longFlash', [88.6, 36.4, 0.4], [82, 20, 2], { kind: 'flash', site: 'A' }),
      // Wejście na B.
      nade('tunnels', [11, 38.5, 0.8], [12, 22, 0], { site: 'B' }),
      nade('tunnelsSmoke', [12, 31.4, 0], [28.4, 22, 0], { kind: 'smoke', site: 'B' }),
      nade('tunnelsFire', [11, 36, 0], [20.4, 11, 0], { kind: 'molotov', site: 'B' }),
      nade('tunnelsFlash', [11, 41, 1.2], [15, 26, 0], { kind: 'flash', site: 'B' }),
      nade('midB', [33.6, 22.4, 0], [24, 19.4, 0], { site: 'B' }),
      nade('midBFire', [31, 22, 0], [18.4, 16.6, 0], { kind: 'molotov', site: 'B' }),
      nade('mid', [49.4, 60, 1.2], [49.4, 26, 0], { kind: 'smoke' }),
      // Obrona: zatrzymanie wejścia.
      nade('ctLong', [84, 27, 2], [87, 41, 0], { kind: 'molotov', team: 'CT', site: 'A' }),
      nade('ctLongSmoke', [86.6, 26, 2], [89, 37, 0.2], { kind: 'smoke', team: 'CT', site: 'A' }),
      nade('ctShort', [71, 21, 2], [65, 33, 2], { kind: 'molotov', team: 'CT', site: 'A' }),
      nade('ctShortFlash', [76, 12, 2], [66.6, 28, 2], { kind: 'flash', team: 'CT', site: 'A' }),
      nade('ctTunnels', [20, 14, 0], [11, 34, 0], { kind: 'molotov', team: 'CT', site: 'B' }),
      nade('ctTunnelsSmoke', [24, 20, 0], [11, 33, 0], { kind: 'smoke', team: 'CT', site: 'B' }),
      nade('ctTunnelsFlash', [20.6, 11, 0], [11.4, 31, 0], { kind: 'flash', team: 'CT', site: 'B' }),
    ],
  });
}
