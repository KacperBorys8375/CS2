/**
 * Mapa „de_medyna”: stare miasto na układzie trzech linii. T wchodzą od wschodu, CT bronią od zachodu.
 * Na A prowadzą rampa, pałac z balkonem i łącznik z mida, na B ciasne apartamenty i kładka nad midem.
 */
import type { Area, MapDef, Strategy, Tactics } from '../MapData';
import { SITE_PAINT, TEAM_PAINT, createKit } from '../MapKit';

const STRATEGIES: Strategy[] = [
  { name: 'Rush B', site: 'B', routes: ['apps'], executeAt: [0, 0], weight: 1.1, full: 0.45 },
  { name: 'Rampa i pałac', site: 'A', routes: ['ramp', 'palace', 'ramp', 'palace', 'ramp'], executeAt: [16, 32], weight: 1.1 },
  { name: 'Split A', site: 'A', routes: ['ramp', 'conn', 'palace', 'conn', 'ramp'], executeAt: [22, 38], weight: 1.2 },
  { name: 'Pałac A', site: 'A', routes: ['palace', 'palace', 'ramp', 'palace', 'palace'], executeAt: [14, 30], weight: 0.8 },
  { name: 'Apartamenty B', site: 'B', routes: ['apps', 'apps', 'short', 'apps', 'apps'], executeAt: [16, 34], weight: 1.0 },
  { name: 'Split B', site: 'B', routes: ['apps', 'short', 'apps', 'short', 'apps'], executeAt: [22, 38], weight: 1.3 },
  { name: 'Default', site: 'A', routes: ['conn', 'ramp', 'apps', 'short', 'palace'], executeAt: [36, 50], weight: 0.7 },
];
const DEFENCE: Area[][] = [
  ['A', 'B', 'MID', 'B', 'A'],
  ['B', 'A', 'A', 'B', 'MID'],
  ['A', 'B', 'B', 'A', 'A'],
  ['MID', 'A', 'B', 'A', 'A'],
];
const TACTICS: Tactics = {
  strategies: STRATEGIES,
  staging: { ramp: 4, palace: 4, conn: 3, short: 3, apps: 5 },
  defence: DEFENCE,
  areas: { A: { x0: -21, z0: 9, x1: 42, z1: 43 }, B: { x0: -40, z0: -43, x1: 42, z1: -11 }, MID: { x0: -26, z0: -10, x1: 27, z1: 9 } },
};

/**
 * Jedna miara osłon na całej mapie. Za niską kucający jest schowany, a stojący strzela nad nią; wskoczysz na nią zwykłym skokiem.
 * Wysoka zasłania stojącego, a wejdziesz na nią z niskiej, skacząc w kucki. Połówka to podsadzka.
 */
export const COVER = { half: 0.7, low: 1.4, high: 2.8 };

export function buildMedyna(): MapDef {
  const {
    paint, carve, box, boxMM, ramp, stairs, roof, lintel, crate, metalCrate, container, barrel, sandbags, truck, palm, awning, lamp, wire, sign,
    mark, stripe, rug, board, clip, prop, well, pot, pallet, stall, cart, bench, tires, cone, rubble, banner, laundry, cable,
    rect, at, spot, respawn, nade, lineup, finish,
  } = createKit();
  const { T, CT } = TEAM_PAINT;
  const PALE = 0xf4ead2, TEAL = 0x4f8f97, RUST = 0xa85f41, NAVY = 0x3f6f96;

  const low = (x: number, z: number, y: number, yaw = 0, tint = 0xffffff): void => crate(x, z, COVER.low, y, yaw, tint);
  const high = (x: number, z: number, y: number, yaw = 0): void => {
    crate(x, z, COVER.low, y);
    crate(x, z, COVER.low, y + COVER.low, yaw);
  };
  const half = (x: number, z: number, y: number): void => box(x, y, z, COVER.low, COVER.half, COVER.low, 'wood', { fit: true, pen: 0.55, tint: 0xe6cfa8 });
  /** Blaszana skrzynia: kule jej nie przebiją. */
  const steel = (x: number, z: number, y: number, sx = 1.4, sz = 1.4, tint = 0x7f8c74): void => metalCrate(x, z, sx, COVER.low, sz, y, tint);
  /** Niski murek z jasną nakrywą. */
  const parapet = (x0: number, z0: number, x1: number, z1: number, y: number, h = 1): void => {
    boxMM(x0, y, z0, x1, y + h - 0.08, z1, 'sandstone', { tint: 0xf0dcb4 });
    boxMM(x0 - 0.04, y + h - 0.12, z0 - 0.04, x1 + 0.04, y + h, z1 + 0.04, 'trim', { tint: PALE });
  };
  const pillar = (x: number, z: number, y: number, h: number, w = 0.9): void => {
    box(x, y, z, w, h, w, 'sandstone', { tint: 0xf0dcb4 });
    for (const [q, t] of [[0, 0.32], [h - 0.3, 0.3]]) box(x, y + q, z, w + 0.18, t, w + 0.18, 'trim', { tint: PALE, collide: q === 0 });
  };

  // --- budynki: barwa mówi, gdzie jesteś ---------------------------------

  // Tynki są jasne i przygaszone, żeby sylwetki odcinały się od nich z daleka.
  paint(0, 0, 96, 96, 8, 'plaster', 0xeadcc0);
  paint(26, 60, 58, 96, 8.5, 'plaster', 0xe3b08c); // A: terakota
  paint(54, 74, 96, 96, 9.5, 'sandstone', 0xf0dfba); // pałac
  paint(20, 0, 49, 33, 8, 'plaster', 0x9cc2c4); // B: turkus
  paint(49, 4, 79, 32, 9, 'plaster', 0xd6dfd0); // apartamenty
  paint(31, 33, 66, 58, 9, 'sandstone', 0xeadfc6); // mid: kamień
  paint(66, 33, 79, 58, 8.5, 'plaster', 0xe8cda0);
  paint(74, 30, 96, 64, 8, 'brick', 0xe0b684); // baza T: ochra
  paint(0, 36, 31, 92, 8, 'plaster', 0xd6dfe4); // baza CT: chłodna biel
  paint(0, 10, 22, 36, 7.5, 'plaster', 0xc4d6c8); // targ

  // --- plan: strona T ----------------------------------------------------

  carve(78, 40, 92, 60, 2, 'sand'); // T spawn
  carve(81, 36, 87, 40, 2, 'concrete');
  carve(79, 18, 90, 36, 2, 'sand'); // ulica przy apartamentach
  carve(81, 60, 87, 63, 2, 'concrete');
  carve(79, 63, 90, 75, 2, 'sand'); // ulica przy pałacu
  carve(75, 41, 78, 44, 2, 'concrete'); // dwie bramy na top mid
  carve(75, 48, 78, 52, 2, 'concrete');
  carve(64, 39, 75, 53, 2, 'sand'); // top mid

  // --- plan: mid ---------------------------------------------------------

  carve(33, 43, 56, 53, 0, 'sand');
  ramp([56, 43, 64, 53], 0, 2, '+x', 'sand');
  carve(33, 39, 38, 43, 0, 'concrete');
  stairs([38, 39, 44, 43], 0, 2, '+x', 'concrete'); // z mida na kładkę
  carve(44, 39, 64, 43, 2, 'concrete'); // kładka
  carve(42, 36, 48, 39, 2, 'concrete'); // short
  ramp([42, 30, 48, 36], 1, 2, '+z', 'concrete');
  carve(42, 28, 48, 30, 1, 'concrete');
  carve(23, 43, 31, 49, 1, 'tile'); // okno
  carve(22, 45, 23, 48, 1, 'tile');
  carve(31, 44, 33, 47, 2, 'concrete'); // parapet okna
  carve(28, 40, 31, 43, 1, 'tile'); // kuchnia: skrót CT z okna na B
  carve(23, 33, 31, 40, 1, 'tile');
  carve(23, 28, 27, 33, 1, 'tile');
  stairs([36, 53, 41, 58], 0, 1, '+z', 'concrete'); // łącznik
  carve(36, 58, 41, 64, 1, 'concrete');
  carve(22, 58, 36, 63, 1, 'concrete'); // przejście CT

  // --- plan: A -----------------------------------------------------------

  carve(28, 64, 54, 90, 1, 'tile'); // BS A
  carve(29, 63, 32, 64, 2, 'concrete'); // okienko z przejścia
  carve(54, 67, 56, 71, 1, 'concrete'); // brama rampy: wąska, więc T muszą wyjść na strefę, żeby ją zobaczyć
  // Rampa: z ulicy w dół, a potem pod górę na strefę. Kto broni A, patrzy na atakujących z góry.
  ramp([56, 66, 60, 73], 0, 1, '-x', 'concrete');
  carve(60, 66, 64, 73, 0, 'sand');
  ramp([64, 66, 72, 73], 0, 2, '+x', 'sand');
  carve(72, 66, 79, 73, 2, 'sand');
  carve(82, 75, 86, 77, 2, 'concrete');
  carve(78, 77, 90, 90, 2, 'tile'); // pałac: sień
  stairs([70, 82, 78, 87], 2, 3.4, '-x', 'concrete');
  carve(56, 78, 70, 90, 3.4, 'tile'); // pałac: sala
  carve(54, 82, 56, 87, 3.4, 'tile');
  carve(49, 81, 54, 88, 3.4, 'tile'); // balkon
  stairs([51, 75, 54, 81], 1, 3.4, '+z', 'concrete');

  // --- plan: B -----------------------------------------------------------

  carve(22, 6, 47, 28, 1, 'tile'); // BS B
  carve(76, 23, 79, 26, 2, 'concrete');
  carve(62, 18, 76, 28, 2, 'tile'); // apartamenty: pierwszy pokój
  carve(60, 19, 62, 22, 2, 'concrete');
  carve(50, 9, 60, 24, 2, 'tile'); // drugi pokój
  ramp([47, 11, 50, 14], 1, 2, '+x', 'concrete'); // drzwi na B
  carve(47, 18, 50, 21, 2, 'concrete'); // okno na B

  // --- plan: strona CT ---------------------------------------------------

  carve(8, 44, 22, 64, 1, 'concrete'); // CT spawn
  carve(11, 42, 16, 44, 1, 'concrete');
  carve(9, 36, 19, 42, 1, 'concrete'); // ulica na targ
  carve(11, 34, 15, 36, 1, 'concrete');
  carve(8, 17, 20, 34, 1, 'tile'); // targ
  carve(20, 24, 22, 27, 1, 'concrete'); // drzwi targu
  carve(20, 18, 22, 21, 2, 'concrete'); // okno targu
  carve(10, 64, 16, 66, 1, 'concrete');
  carve(8, 66, 20, 86, 1, 'concrete'); // zaplecze
  carve(20, 76, 28, 83, 1, 'concrete'); // bilety

  // --- dachy i nadproża --------------------------------------------------

  const STONE = 0xeadfc6, A_WALL = 0xe3b08c, B_WALL = 0x9cc2c4, APPS = 0xd6dfd0, CT_WALL = 0xd6dfe4, T_WALL = 0xe0b684, PALACE = 0xf0dfba;
  lintel(81, 36, 87, 40, 5.4, 8, 'brick', T_WALL);
  lintel(81, 60, 87, 63, 5.4, 8, 'brick', T_WALL);
  lintel(75, 41, 78, 44, 5, 8.5, 'plaster', 0xe8cda0);
  lintel(75, 48, 78, 52, 5.2, 8.5, 'plaster', 0xe8cda0);
  lintel(62, 43, 63, 53, 6.4, 9, 'sandstone', STONE);
  lintel(42, 36, 48, 37, 5.4, 9, 'sandstone', STONE);
  // Okno na mid: wąskie, z ramą i półokrągłym górnym światłem.
  roof(23, 43, 31, 49, 4.6, 5.1);
  roof(23, 33, 31, 40, 4.4, 4.9);
  lintel(28, 40, 31, 43, 3.8, 8, 'plaster', CT_WALL);
  lintel(23, 28, 27, 33, 3.9, 8, 'plaster', B_WALL);
  lintel(22, 45, 23, 48, 3.7, 8, 'plaster', CT_WALL);
  lintel(31, 44, 33, 47, 3.95, 9, 'sandstone', STONE);
  // Łącznik i przejście.
  lintel(36, 53, 41, 54, 3.9, 9, 'sandstone', STONE);
  roof(36, 54, 41, 63, 4.3, 4.8);
  lintel(36, 63, 41, 64, 4, 8.5, 'plaster', A_WALL);
  lintel(22, 58, 23, 63, 4.6, 8, 'plaster', CT_WALL);
  lintel(29, 63, 32, 64, 3.9, 8.5, 'plaster', A_WALL, false);
  // A.
  lintel(54, 67, 55, 71, 4.8, 8.5, 'plaster', A_WALL);
  lintel(78, 66, 79, 73, 6, 8.5, 'plaster', 0xe8cda0);
  lintel(82, 75, 86, 77, 5, 9.5, 'sandstone', PALACE);
  roof(70, 82, 78, 87, 6.3, 6.8);
  lintel(54, 82, 56, 87, 6.4, 9.5, 'sandstone', PALACE);
  roof(49, 81, 54, 88, 7, 7.4);
  // B.
  lintel(76, 23, 79, 26, 4.6, 9, 'plaster', APPS);
  lintel(60, 19, 62, 22, 4.6, 9, 'plaster', APPS);
  lintel(47, 11, 50, 14, 4.5, 9, 'plaster', APPS);
  lintel(47, 18, 50, 21, 4.3, 9, 'plaster', APPS, false);
  lintel(20, 24, 22, 27, 3.7, 8, 'plaster', B_WALL);
  lintel(20, 18, 22, 21, 3.95, 8, 'plaster', B_WALL, false);
  // CT.
  lintel(11, 42, 16, 44, 4.4, 8, 'plaster', CT_WALL);
  lintel(11, 34, 15, 36, 3.9, 8, 'plaster', CT_WALL);
  lintel(10, 64, 16, 66, 4.5, 8, 'plaster', CT_WALL);
  lintel(20, 76, 21, 83, 5, 8, 'plaster', CT_WALL);
  lintel(27, 76, 28, 83, 5, 8.5, 'plaster', A_WALL);

  /** Dach pokoju ze świetlikiem; świetlik zatrzymuje granaty i graczy. */
  const skylit = (x0: number, z0: number, x1: number, z1: number, y: number, hx0: number, hz0: number, hx1: number, hz1: number): void => {
    roof(x0, z0, x1, hz0, y, y + 0.5);
    roof(x0, hz1, x1, z1, y, y + 0.5);
    roof(x0, hz0, hx0, hz1, y, y + 0.5);
    roof(hx1, hz0, x1, hz1, y, y + 0.5);
    clip(hx0, y, hz0, hx1, y + 0.5, hz1);
    for (let x = hx0 + 0.8; x < hx1 - 0.3; x += 0.8) box(x, y + 0.2, (hz0 + hz1) / 2, 0.09, 0.12, hz1 - hz0, 'bark', { tint: 0x8a6a48, collide: false });
  };
  skylit(56, 78, 70, 90, 7.1, 61, 82, 66, 86);
  skylit(78, 77, 90, 90, 6.3, 82, 81, 87, 86.4);
  skylit(62, 18, 76, 28, 5.4, 71.5, 21, 74.5, 25);
  skylit(50, 9, 60, 24, 5.4, 55.6, 12, 58.6, 15);
  skylit(8, 17, 20, 34, 4.8, 12, 23, 16, 28);

  // --- osłony: mid -------------------------------------------------------

  high(54.6, 52.2, 0, 0.1);
  low(53.1, 52.2, 0);
  low(50.2, 43.8, 0); // podsadzka na kładkę
  high(42, 52.2, 0, 0.12); // zasłona wejścia do łącznika
  low(42.1, 50.8, 0, 0.06);
  low(33.8, 48.2, 0); // podsadzka do okna
  well(47.2, 48.4, 0);
  steel(39.2, 44.2, 0, 1.4, 1.2, 0x6d7a86);
  sandbags(56.8, 44.1, 2.2, false, 0.05);
  parapet(45.4, 42.7, 49, 43, 2);
  parapet(51.6, 42.7, 56, 43, 2);
  parapet(58.4, 42.7, 62, 43, 2);
  parapet(31.05, 44, 31.35, 47, 2, 0.12);
  low(62.6, 40, 2, 0.05);
  // Nisza przy schodach.
  barrel(33.7, 39.7, 0, 0x4a6d7c);
  pot(37.3, 39.7, 0, 0.8, 0x5f7f86);

  // Top mid.
  truck(70.2, 51.5, true, 2, 0x8d9a7b);
  high(65, 52.2, 2, 0.08);
  steel(74.1, 45.9, 2, 1.4, 1.8, 0x8a7f5c);
  low(74.2, 40, 2);
  stall(68.6, 39.8, 2, 0, 0xb8392c, 2.8);
  palm(65.2, 45.6, 2, 6);

  // --- osłony: A ---------------------------------------------------------

  // Skrzynie na środku strefy: pełna osłona z trzech stron i miejsce na bombę między nimi.
  high(37.4, 76.8, 1, 0.08);
  high(38.8, 76.8, 1);
  low(37.4, 78.2, 1);
  low(41.6, 80.6, 1, 0.1);
  steel(45.8, 78.6, 1, 1.4, 1.8, 0x8a7f5c); // za rampą
  steel(52.7, 74, 1, 1.4, 1.4, 0x6d7a86); // pod schodami balkonu
  high(31, 73.4, 1, 0.1); // potrójna
  low(32.4, 73.4, 1);
  half(31, 74.8, 1);
  low(34.2, 71.6, 1, 0.06);
  pillar(44.6, 70.4, 1, 5.2, 1.2);
  pillar(35.2, 68.6, 1, 5.2, 1.2);
  parapet(33.4, 85.4, 38.6, 85.8, 1);
  container(32.4, 88.6, true, 1, TEAL, 5.6);
  sandbags(44.4, 85.6, 3, true, 1);
  stall(45.2, 65, 1, 0, 0x35607a, 3);
  barrel(41.7, 64.7, 1, 0x9c4a32);
  barrel(48.6, 89.3, 1, 0x4a6d7c);
  pot(28.7, 84.4, 1, 0.8);
  palm(29.3, 65.6, 1, 6.4);
  palm(46.6, 88.4, 1, 5.8);
  // Balkon pałacu: balustrada z przerwą na zeskok.
  for (const z of [81.35, 87.65]) pillar(49.35, z, 3.4, 3.6, 0.5);
  parapet(49, 81.6, 49.3, 83.6, 3.4);
  parapet(49, 85.6, 49.3, 87.4, 3.4);
  parapet(49.6, 87.7, 54, 88, 3.4);
  parapet(49.6, 81, 50.95, 81.3, 3.4);
  // Rampa.
  high(61, 72.2, 0, 0.1);
  low(62.5, 72.2, 0);
  low(73.4, 66.8, 2);
  cart(75.4, 72.2, 2, true);
  barrel(60.6, 66.6, 0, 0x4a6d7c);
  // Ulica i pałac.
  high(89.2, 63.9, 2, 0.12);
  low(87.7, 63.8, 2);
  truck(88.6, 69.4, false, 2, 0xa8553c);
  palm(80, 74, 2, 6);
  for (const x of [81, 87]) for (const z of [80, 87]) pillar(x, z, 2, 4.3, 0.8);
  low(89, 89, 2);
  low(78.9, 89, 2, 0.08);
  steel(84, 89.2, 2, 2, 1.2, 0x8a7f5c);
  for (const x of [59.4, 67]) for (const z of [80.6, 87.6]) pillar(x, z, 3.4, 3.7, 0.7);
  low(57, 88.9, 3.4);
  low(63.2, 78.9, 3.4, 0.05);
  bench(63.2, 89.4, 3.4, true);
  pot(69.3, 78.7, 3.4, 0.8);
  pot(69.3, 89.3, 3.4, 0.8, 0x5f7f86);

  // --- osłony: B ---------------------------------------------------------

  high(33.8, 14.6, 1, 0.08);
  high(35.2, 14.6, 1);
  low(33.8, 16, 1);
  low(30, 18.6, 1, 0.1);
  truck(42.4, 21.6, false, 1, 0x9a8a62); // furgonetka: osłona między oknem a bombsite’em
  steel(44.2, 9.2, 1, 1.4, 1.6, 0x6d7a86);
  container(38.6, 7.3, true, 1, RUST, 5.6);
  high(26.8, 7, 1, 0.1);
  low(28.3, 7, 1);
  steel(23, 15.4, 1, 1.4, 1.6, 0x8a7f5c);
  high(23, 22.3, 1, 0.08);
  parapet(30, 24.2, 35.2, 24.6, 1);
  pillar(38.4, 25, 1, 5, 1.1);
  sandbags(27.6, 11.6, 2.8, false, 1);
  barrel(46.4, 16, 1, 0x9c4a32);
  barrel(46.3, 6.7, 1, 0x4a6d7c);
  palm(24, 9.6, 1, 6.2);
  palm(40.2, 27.3, 1, 5.8);
  parapet(47, 18, 47.3, 21, 2, 0.9);
  // Short.
  low(47.2, 32.8, 1.2, 0, 0xe6cfa8);
  // Apartamenty: ścianki działowe łamią linię strzału z ulicy na bombsite.
  boxMM(69.6, 2, 18, 70, 5.4, 23, 'plaster', { tint: APPS });
  boxMM(54.6, 2, 16.4, 55, 5.4, 24, 'plaster', { tint: APPS });
  low(75.2, 18.9, 2);
  low(63, 27.2, 2, 0.08);
  steel(59.2, 9.9, 2, 1.2, 1.2, 0x8a7f5c);
  low(59.2, 23.1, 2);
  half(52.4, 23.2, 2);
  bench(66.4, 18.5, 2, true);
  tires(75.4, 27.4, 2, 3);
  pallet(66, 27.4, 2, 0.05, 4);
  bench(50.5, 9.6, 2, true);
  // Ulica przy apartamentach.
  truck(88.6, 28.4, false, 2, 0x7c6a52, true);
  high(80, 34.9, 2, 0.1);
  low(81.5, 35, 2);
  low(89.2, 19, 2);
  low(87.7, 18.9, 2, 0.1);
  barrel(79.6, 22, 2, 0x9c4a32);
  palm(82.4, 19.6, 2, 6);

  // --- osłony: baza T ----------------------------------------------------

  truck(90.4, 45, false, 2, 0x9a8a62);
  high(78.9, 46, 2, 0.1);
  low(78.9, 53.4, 2);
  steel(78.9, 58.8, 2, 1.4, 1.8, 0x8a7f5c);
  stall(90.6, 52.6, 2, -Math.PI / 2, 0xd0932f, 3);
  stall(90.6, 56.2, 2, -Math.PI / 2, 0xb8392c, 2.8);
  cart(79.4, 41.2, 2, false);
  palm(91, 41.2, 2, 6.4);
  palm(91, 59.2, 2, 5.6);
  barrel(88.4, 59.4, 2, 0x9c4a32);

  // --- osłony: baza CT i targ --------------------------------------------

  truck(20.4, 52.6, false, 1, 0x5f7486);
  low(9, 45, 1);
  low(10.5, 44.9, 1, 0.1);
  steel(21, 57, 1, 1.4, 1.2, 0x6d7a86);
  sandbags(18.4, 62.6, 3, true, 1);
  barrel(8.6, 63.2, 1, 0x4a6d7c);
  palm(8.9, 54, 1, 6.2);
  low(30.2, 58.8, 1);
  half(24, 62.2, 1);
  high(9, 84.8, 1, 0.1);
  low(10.5, 84.9, 1);
  truck(18.6, 69.2, false, 1, 0x5f7486, true);
  low(21, 82, 1);
  barrel(8.6, 67, 1, 0x4a6d7c);
  low(18, 37, 1);
  barrel(9.7, 41.2, 1, 0x4a6d7c);
  // Okno na mid: stół i skrzynia pod ścianą.
  low(24, 44, 1, 0, 0xe6cfa8);
  // Kuchnia.
  low(30, 34, 1, 0, 0xe6cfa8);
  bench(23.6, 37, 1, false);
  pot(30.5, 39.4, 1, 0.8);
  barrel(23.6, 39.4, 1, 0x4a6d7c);
  half(30.1, 48.1, 1);
  // Targ.
  stall(9.2, 21, 1, Math.PI / 2, 0xb8392c, 2.8);
  stall(9.2, 25.4, 1, Math.PI / 2, 0xd0932f, 2.8);
  stall(9.2, 29.8, 1, Math.PI / 2, 0x35607a, 2.8);
  low(19.1, 32.9, 1);
  low(19.1, 22.6, 1, 0.05);
  high(12.4, 18, 1, 0.1);
  low(13.9, 18, 1);
  pot(16.4, 33.3, 1, 0.8);
  pot(8.8, 33.2, 1, 0.8, 0x5f7f86);

  // --- wygląd ------------------------------------------------------------

  for (const [x, y, z] of [
    [38.5, 4.25, 56], [38.5, 4.25, 61], [27, 4.55, 46], [27, 4.35, 36.4], [29.5, 3.75, 41.4], [25, 3.85, 30.4], [80, 6.2, 82], [88.4, 6.2, 82], [84, 6.2, 88.6], [74, 6.2, 84.5], [58.6, 7, 84.4], [68.4, 7, 80], [64.8, 5.3, 20.6], [73, 5.3, 26.6], [66, 5.3, 25.6],
    [57.6, 5.3, 20.6], [52.4, 5.3, 19.4], [52.4, 5.3, 12.4], [14, 4.7, 20.4], [14, 4.7, 31], [61, 4.55, 20.5],
  ]) lamp(x, y, z);
  awning(41, 6, 4.2, 5, 2.1, 0, 0x35607a);
  awning(70, 53, 5.2, 5, 2, Math.PI, 0xa8452f);
  awning(92, 49, 5.2, 4.6, 2, -Math.PI / 2, 0xb98a3a);
  awning(8, 58, 4.2, 4.6, 2, Math.PI / 2, 0x35607a);
  awning(22, 11, 4.2, 4.4, 1.9, Math.PI / 2, 0x4f8f97);
  awning(79, 29, 5.2, 4.4, 1.9, Math.PI / 2, 0xa8452f);
  wire(36, 43 - 4, 36, 53, 7.4);
  wire(50, 39, 52, 53, 7.2);
  wire(28, 82, 54, 78, 7.6);
  wire(22, 18, 47, 16, 7.2);
  wire(79, 24, 90, 27, 7);
  laundry(60, 39, 61, 53, 7.8);
  laundry(42, 33, 48, 33.4, 6.6);
  laundry(8, 73, 20, 74, 6.4);
  laundry(66, 66, 67.4, 73, 7);
  cable(78, 54, 92, 50, 7, 0.8);
  cable(8, 50, 22, 53, 7, 0.8);
  cable(28, 69, 54, 65.4, 7.4, 1);
  cable(29, 28, 34, 6, 7, 1);
  cable(79, 66, 90, 71, 7.4, 0.7);
  prop('pipe', 36.25, 4.05, 54, 0, 0, 9, 0x9a6a4c);
  prop('pipe', 62.2, 5.15, 18.25, 13.6, 0, 0, 0x7d8f98);
  prop('pipe', 8.2, 4.55, 17.2, 0, 0, 16.6, 0x7d8f98);
  rug(64, 84, 4.6, 2.6, 0x9a2f26, 0xe0c48a, Math.PI / 2);
  rug(84, 83.6, 3.6, 2.2, 0x2f5f7a, 0xe3cfa0);
  rug(66, 24.6, 3, 2, 0x9a2f26, 0xd9b36a, 0.1);
  rug(52.4, 20.4, 2, 2.8, 0x2f5f5a, 0xe0c48a);
  rug(57, 17, 2.6, 1.7, 0x7a3b2a, 0xd9b36a, 0.08);
  rug(26.6, 46.6, 3, 2, 0x2f5f7a, 0xe3cfa0);
  rug(26.6, 36.6, 2.6, 1.8, 0x9a2f26, 0xe0c48a);
  rug(13.6, 25.6, 3.2, 2, 0x9a2f26, 0xe0c48a);
  for (const [z, c, b] of [[21.4, 0x9a2f26, 0xe0c48a], [23.2, 0x2f5f7a, 0xe3cfa0]]) sign(String(z), 69.52, 3.7, z - 1.6, -Math.PI / 2, 1.3, 2, { style: 'rug', color: c, back: b });
  for (const [x, z, h, m] of [[34.6, 42.4, 0, 0], [55.4, 43.6, 0, 0], [74.4, 52.4, 2, 0], [28.6, 79.6, 1, 1], [53.4, 65, 1, 1], [22.6, 26, 1, 0], [79.6, 73.8, 2, 0], [8.7, 75.6, 1, 0], [90, 35.4, 2, 0]]) rubble(x, z, h, 0.8, m ? 'brick' : 'sandstone');
  for (const [x, z, h] of [[19.4, 46.4, 1], [18.6, 47.8, 1], [47.2, 29.2, 1]]) cone(x, z, h);

  // --- oznaczenia --------------------------------------------------------

  // Ściana, na której wisi szyld: północna, wschodnia, zachodnia, południowa. Napis na podłodze czyta się, patrząc w tę samą stronę.
  const N = 0, E = -Math.PI / 2, W = Math.PI / 2, S = Math.PI;
  mark('A', 41, 76.6, 3, 3, SITE_PAINT, W);
  mark('B', 36.8, 18.6, 3, 3, SITE_PAINT, W);
  // Wielkie litery na murach: każde wejście na bombsite ma jedną na wprost.
  sign('A', 28.02, 5.8, 69.4, W, 3.2, 3.2, { style: 'floor', color: SITE_PAINT });
  sign('A', 28.02, 5.8, 86.4, W, 2.9, 2.9, { style: 'floor', color: SITE_PAINT });
  sign('A', 40.4, 5.8, 89.98, S, 3.2, 3.2, { style: 'floor', color: SITE_PAINT });
  sign('B', 22.02, 5.8, 13.2, W, 3.2, 3.2, { style: 'floor', color: SITE_PAINT });
  sign('B', 44.4, 5.9, 6.02, N, 2.6, 2.6, { style: 'floor', color: SITE_PAINT });
  sign('B', 46.98, 6, 16, E, 2.6, 2.6, { style: 'floor', color: SITE_PAINT });
  // Bazy.
  stripe(77.8, 41, 78.2, 44, T, 'stripes');
  stripe(77.8, 48, 78.2, 52, T, 'stripes');
  stripe(81, 39.8, 87, 40.2, T, 'stripes');
  stripe(81, 59.8, 87, 60.2, T, 'stripes');
  mark('BAZA T', 84, 50, 6, 1.6, T, W);
  board('BAZA T', 92, 5.8, 49, E, 4.4, 1.2, 0xfff3dc, 0xb8641c);
  for (const z of [45.4, 52.6]) banner(92, 7, z, E, 1.1, 2.6, T, 'T');
  stripe(11, 43.8, 16, 44.2, CT, 'stripes');
  stripe(10, 63.8, 16, 64.2, CT, 'stripes');
  stripe(21.8, 58, 22.2, 63, CT, 'stripes');
  mark('BAZA CT', 14.4, 54, 5.6, 1.5, CT, E);
  board('BAZA CT', 8, 5.6, 54, W, 4.4, 1.2, 0xeef4fa, 0x2c5f94);
  for (const z of [50.2, 57.8]) banner(8, 6.8, z, W, 1.1, 2.6, CT, 'CT');
  // Drogowskazy.
  mark('← A', 80.6, 56.4, 2.6, 1.1, SITE_PAINT, W);
  mark('B →', 80.8, 43.6, 2.6, 1.1, SITE_PAINT, W);
  mark('↑ A', 75.4, 69.6, 2.6, 1.1, SITE_PAINT, W);
  mark('↑ B', 82.6, 24.4, 2.6, 1.1, SITE_PAINT, W);
  mark('↑ B', 53, 41, 2.4, 1, SITE_PAINT, W);
  mark('↑ A', 38.5, 51.6, 2.2, 1, SITE_PAINT, S);
  mark('↑ B', 13, 39.4, 2.4, 1, SITE_PAINT);
  mark('↑ A', 13, 68.8, 2.4, 1, SITE_PAINT, S);
  board('↑ A', 78, 6.8, 69.5, E, 1.9, 0.9, 0xf6ead0, 0x7a3324);
  board('PAŁAC', 84, 5.7, 75, S, 2.6, 0.75, 0xf6ead0, 0x7a3324);
  board('↑ B', 79, 5.25, 24.5, W, 1.4, 0.75, 0xf6ead0, 0x35604f);
  board('A →', 84, 6.1, 60, S, 2, 0.8, 0xf6ead0, 0x7a3324);
  board('← B', 84, 6.1, 40, N, 2, 0.8, 0xf6ead0, 0x35604f);
  board('↑ A', 38.5, 4.6, 53, S, 1.5, 0.75, 0xf6ead0, 0x7a3324);
  board('↑ B', 45, 6.1, 37, N, 1.5, 0.75, 0xf6ead0, 0x35604f);
  board('B →', 13.5, 5.1, 44, N, 1.7, 0.75, 0xf6ead0, 0x35604f);
  board('← A', 13, 5.2, 64, S, 1.7, 0.75, 0xf6ead0, 0x7a3324);
  board('A →', 22, 5.3, 60.5, E, 1.7, 0.75, 0xf6ead0, 0x7a3324);
  board('BILETY', 20, 5.75, 79.5, E, 2.4, 0.7, 0xf6ead0, 0x2f5f7a);
  board('B →', 29.5, 4.15, 43, S, 1.4, 0.6, 0xf6ead0, 0x35604f);
  board('TARG', 13, 4.6, 36, S, 2, 0.7, 0xf6ead0, 0x9a5a24);
  board('↑ A', 28, 5.75, 79.5, W, 1.5, 0.75, 0xf6ead0, 0x7a3324);
  // Szyldy sklepów i plakaty.
  board('HERBATA', 70.2, 6, 53, S, 2.6, 0.7, 0xf6ead0, 0x2f5f4a);
  board('DYWANY', 92, 5.6, 56.4, E, 2.6, 0.7, 0xf4e2b8, 0x6f2f3f);
  board('KAWA', 45.2, 4.9, 64, N, 2, 0.65, 0xf4e2b8, 0x4a3226);
  board('LAMPY', 31.4, 4.6, 6, N, 2.2, 0.65, 0xf6ead0, 0x9a5a24);
  board('HOTEL MEDYNA', 90, 5.8, 31.6, E, 3.4, 0.8, 0xf4e2b8, 0x2f5f6a);
  board('PIEKARNIA', 90, 5.6, 66, E, 2.8, 0.7, 0xf4e2b8, 0x8a4a24);
  board('CERAMIKA', 8, 5.3, 72, W, 2.6, 0.7, 0xf4e2b8, NAVY);
  const poster = (x: number, y: number, z: number, yaw: number, text: string, color: number): void =>
    sign(text, x + Math.sin(yaw) * 0.09, y, z + Math.cos(yaw) * 0.09, yaw, 0.8, 1.15, { style: 'poster', color });
  poster(46.4, 1.8, 53, S, 'OAZA', 0xb5452c);
  poster(47.6, 1.8, 53, S, 'WYDMY', 0x2f6f7a);
  poster(79, 3.7, 32, W, 'BAZAR', 0xc07a24);
  poster(54, 2.8, 64.9, E, 'OAZA', 0xb5452c);
  poster(41, 2.7, 60.4, E, 'BAZAR', 0xc07a24);
  poster(36, 2.7, 63.2, W, 'WYDMY', 0x2f6f7a);
  poster(62, 3.7, 24.6, W, 'OAZA', 0xb5452c);
  poster(60, 3.7, 16.4, E, 'WYDMY', 0x2f6f7a);
  poster(8, 2.7, 60.6, W, 'BAZAR', 0xc07a24);
  poster(22, 2.7, 49.6, E, 'OAZA', 0xb5452c);
  poster(48, 3.7, 37.6, E, 'BAZAR', 0xc07a24);

  // --- strefy i spoty ----------------------------------------------------

  type P = [number, number, number];
  const RAMP_EXIT: P = [55, 69, 1], BALCONY: P = [51.5, 84.4, 3.4], STAIRS: P = [52.5, 77, 1.6];
  const CONN_EXIT: P = [38.5, 64.6, 1], BILETY: P = [27, 79.5, 1];
  const APPS_DOOR: P = [47.6, 12.5, 1.2], APPS_WINDOW: P = [48.6, 19.6, 2], SHORT_EXIT: P = [44.6, 29, 1];
  const MARKET_DOOR: P = [21.4, 25.5, 1];
  const MID_TOP: P = [66, 48, 2];

  // A — obrona i pilnowanie bomby.
  spot('a_stack', 'A', ['hold', 'post'], [36.2, 78.6, 1], [BALCONY, STAIRS]);
  // Pod balkonem i za blaszaną skrzynią: pół ciała za osłoną, a pałac nie widzi pleców.
  spot('a_under', 'A', ['hold'], [48.2, 82, 1], [RAMP_EXIT, CONN_EXIT]);
  spot('a_steel', 'A', ['hold', 'post'], [44.2, 79.6, 1], [RAMP_EXIT, STAIRS]);
  spot('a_triple', 'A', ['post'], [32.8, 75, 1], [RAMP_EXIT, CONN_EXIT]);
  spot('a_tickets', 'A', ['hold'], [26, 78.2, 1], [BALCONY, RAMP_EXIT], { sniper: true });
  spot('a_jungle', 'A', ['hold'], [29.8, 60.4, 1], [[36, 74, 1]]);
  spot('a_pillar', 'A', ['hold', 'post'], [32.2, 70.6, 1], [RAMP_EXIT, STAIRS]);
  spot('a_wall', 'A', ['post'], [35.6, 86.8, 1], [STAIRS, RAMP_EXIT]);
  spot('a_bags', 'A', ['post'], [44.6, 86.8, 1], [RAMP_EXIT, CONN_EXIT]);
  spot('a_ramppost', 'A', ['post'], [54.9, 69.8, 1], [CONN_EXIT, [34, 73, 1]]);
  spot('a_palpost', 'A', ['post'], [50.3, 84, 3.4], [BILETY, [38.6, 70, 1]]);

  // B — obrona i pilnowanie bomby.
  spot('b_stack', 'B', ['hold', 'post'], [32.2, 15.6, 1], [SHORT_EXIT, APPS_WINDOW]);
  spot('b_back', 'B', ['hold', 'post'], [25.2, 13.3, 1], [APPS_DOOR, SHORT_EXIT], { sniper: true });
  spot('b_market', 'B', ['hold'], [18.6, 19.6, 1], [APPS_DOOR]);
  spot('b_bench', 'B', ['hold', 'post'], [31, 25.3, 1], [APPS_DOOR, APPS_WINDOW]);
  spot('b_kitchen', 'B', ['hold'], [24.2, 30.4, 1], [[40, 13, 1]]);
  spot('b_van', 'B', ['hold', 'post'], [40.6, 20.4, 1], [APPS_DOOR]);
  spot('b_left', 'B', ['hold'], [24.4, 17.4, 1], [[53, 12.6, 2], APPS_WINDOW]);
  spot('b_corner', 'B', ['post'], [32.7, 8.2, 1], [APPS_DOOR, SHORT_EXIT]);
  spot('b_appspost', 'B', ['post'], [51, 12.6, 2], [[36, 11.4, 1], [28, 14, 1]]);
  spot('b_shortpost', 'B', ['post'], [44.4, 27.9, 1], [MARKET_DOOR, [36, 20, 1]]);

  // Mid.
  spot('m_window', 'MID', ['hold'], [29.6, 45.6, 1], [MID_TOP, [56, 48, 0]], { sniper: true });
  spot('m_conn', 'MID', ['hold'], [39.6, 59.4, 1], [[39, 48, 0]]);
  spot('m_short', 'MID', ['hold'], [43.6, 28.9, 1], [[45, 37, 2]]);

  return finish({
    id: 'medyna',
    name: 'de_medyna',
    theme: 'medina',
    siteIds: ['A', 'B'],
    tactics: TACTICS,
    spawns: {
      T: ([[88, 48.6], [86, 50.8], [88, 53], [86, 55.2], [84, 53]] as const).map(([x, z]) => respawn(x, z, 2, 78, 50)),
      CT: ([[11, 49], [13, 51.4], [11, 56.4], [13, 58.4], [15.4, 55]] as const).map(([x, z]) => respawn(x, z, 1, 22, 57)),
    },
    vista: respawn(46.4, 45.8, 0, 58, 46.8),
    parade: { T: respawn(82.6, 50, 2, 90, 50), CT: respawn(17, 54, 1, 9, 54) },
    respawns: [
      respawn(84, 44, 2, 78, 50), respawn(82, 57, 2, 84, 50), respawn(85, 31, 2, 84, 24), respawn(85, 67, 2, 80, 70), respawn(84, 81.6, 2, 84, 77),
      respawn(62, 88, 3.4, 60, 84), respawn(74.4, 70, 2, 66, 69), respawn(69.4, 45.4, 2, 62, 47), respawn(73, 26.4, 2, 66, 26), respawn(57, 11.6, 2, 52, 13),
      respawn(52, 48.6, 0, 46, 46), respawn(36.4, 41.4, 0, 44, 47), respawn(45.6, 38, 2, 45, 32), respawn(27, 47, 1, 23, 46.6), respawn(33.4, 60.4, 1, 26, 60),
      respawn(12, 47.4, 1, 14, 54), respawn(14, 78, 1, 22, 79), respawn(30.4, 81, 1, 38, 80), respawn(47.6, 67.4, 1, 40, 70), respawn(13.4, 29, 1, 18, 26),
      respawn(26, 24.6, 1, 32, 20), respawn(41, 11, 1, 34, 12),
    ],
    retakes: {
      A: [
        [respawn(11.6, 74, 1, 20, 79), respawn(13.6, 76, 1, 20, 79), respawn(11.6, 78, 1, 20, 79), respawn(13.6, 80, 1, 20, 79)],
        [respawn(24, 59.4, 1, 34, 60), respawn(26, 60.6, 1, 34, 60), respawn(27.6, 59.2, 1, 34, 60), respawn(29.6, 61.6, 1, 36, 61)],
        [respawn(73, 68.4, 2, 60, 69), respawn(74, 69.6, 2, 60, 69), respawn(76, 68, 2, 60, 69), respawn(77.4, 70, 2, 60, 69)],
      ],
      B: [
        [respawn(12, 37.6, 1, 13, 34), respawn(14, 38.6, 1, 13, 34), respawn(12, 40.2, 1, 13, 34), respawn(14.6, 41, 1, 13, 34)],
        [respawn(49, 40.6, 2, 45, 40), respawn(51, 41.4, 2, 45, 40), respawn(53, 40.6, 2, 45, 40), respawn(55, 41.4, 2, 45, 40)],
        [respawn(72, 26, 2, 66, 25), respawn(73.6, 24.4, 2, 66, 25), respawn(71.6, 24, 2, 66, 25), respawn(74.4, 26.4, 2, 66, 25)],
      ],
    },
    lineups: [
      lineup('Dym w okno', 'smoke', 'A', [67, 46.8, 2], [34.8, 45.6, 0], [1.534, -0.02, 1], 'Z top mid: zasłania snajpera w oknie i otwiera cały mid.'),
      lineup('Dym na łącznik', 'smoke', 'A', [66.6, 44.4, 2], [38.6, 53.6, 0.1], [1.768, 0.25, 1], 'Zamyka wyjście z łącznika, gdy idziecie kładką na B.'),
      lineup('Dym na bilety', 'smoke', 'A', [71.6, 72, 1.9], [27.6, 79.5, 1], [1.74, 0.73, 1], 'Z rampy, nad murem: odcina CT dobiegających z zaplecza.'),
      lineup('Dym na okienko', 'smoke', 'A', [70.4, 70.8, 1.6], [31, 65.6, 1], [1.47, 0.52, 1], 'Zasłania okienko i przejście, z którego CT widzą całą strefę.'),
      lineup('Flash nad bombsite A', 'flash', 'A', [62.6, 66.8, 0], [42, 76, 1], [1.991, 0.01, 1], 'Wybucha nad skrzyniami, gdy wybiegacie z rampy.'),
      lineup('Mołotow za skrzynie A', 'molotov', 'A', [55.4, 68.8, 1], [38.4, 79.8, 1], [2.145, 0.04, 1], 'Pali domyślną kryjówkę za skrzyniami.'),
      lineup('Dym na drzwi targu', 'smoke', 'B', [50.8, 11.4, 2], [23.6, 25.4, 1], [2.046, -0.05, 1], 'Z drzwi apartamentów: odcina drogę CT z targu.'),
      lineup('Dym na okno targu', 'smoke', 'B', [46.4, 30.4, 1.1], [23.4, 19.4, 1], [1.125, 1.03, 1], 'Z shorta: zasłania okno targu i pół bombsite’u.'),
      lineup('Mołotow na tył B', 'molotov', 'B', [50.2, 12, 2], [25.2, 14.4, 1], [1.667, 0.1, 1], 'Wypala snajpera pilnującego drzwi apartamentów.'),
      lineup('Dym na rampę', 'smoke', 'A', [30.6, 70.4, 1], [57.4, 69.4, 0.65], [-1.534, 1, 1], 'Obrona: zatrzymuje wejście rampą na kilkanaście sekund.'),
      lineup('Mołotow w apartamenty', 'molotov', 'B', [34.8, 12, 1], [52, 12.6, 2], [-1.606, 0.04, 1], 'Obrona: rzuć, gdy usłyszysz kroki za drzwiami.'),
    ],
    shots: [
      [[73, 6.6, 47], [60, 5, 47.6], [44, 1.5, 47], [34, 2.6, 45.6]],
      [[53, 6.6, 70], [47, 5, 68.4], [38, 2, 77], [36, 2, 80]],
      [[51.6, 5.6, 86], [46, 6, 80.6], [38, 1.5, 76], [30, 2, 74]],
      [[45.6, 6.4, 25], [30, 5.6, 24.6], [33, 2, 14], [30, 2, 12]],
      [[25, 6.4, 25.6], [27, 5.6, 12], [38, 2, 14], [46, 2, 12.6]],
      [[88, 7, 57], [88, 6, 46], [78, 3, 50], [70, 3, 48]],
      [[100, 58, 80], [104, 54, 30], [48, 0, 48], [44, 0, 46]],
    ],
    buyZones: { T: rect(77, 38, 92, 62), CT: rect(8, 42, 23, 65) },
    sites: { A: rect(33.5, 72.5, 45, 83.5), B: rect(28, 10, 39.5, 21.5) },
    plantSpots: {
      A: [at(39.6, 78.6, 1), at(43.2, 77.6, 1), at(35.4, 75, 1), at(39.4, 81.8, 1)],
      B: [at(35.4, 16.6, 1), at(31.6, 15.4, 1), at(37.4, 13.2, 1), at(32.6, 19.8, 1)],
    },
    callouts: [
      { name: 'T Spawn', ...rect(78, 40, 92, 60) },
      { name: 'Ulica B', ...rect(79, 18, 92, 40) },
      { name: 'Ulica A', ...rect(79, 60, 92, 77) },
      { name: 'Top Mid', ...rect(64, 39, 78, 53) },
      { name: 'Kładka', ...rect(44, 39, 64, 43) },
      { name: 'Short', ...rect(38, 28, 48, 43) },
      { name: 'Mid', ...rect(33, 39, 64, 53) },
      { name: 'Okno', ...rect(22, 43, 33, 49) },
      { name: 'Kuchnia', ...rect(23, 28, 31, 43) },
      { name: 'Łącznik', ...rect(36, 53, 41, 64) },
      { name: 'Przejście', ...rect(22, 58, 36, 64) },
      { name: 'Rampa', ...rect(54, 66, 79, 73) },
      { name: 'Balkon', ...rect(49, 81, 56, 88) },
      { name: 'Pałac', ...rect(56, 77, 90, 90) },
      { name: 'BS A', ...rect(28, 64, 56, 90) },
      { name: 'Apartamenty', ...rect(47, 9, 79, 28) },
      { name: 'BS B', ...rect(22, 6, 47, 28) },
      { name: 'Targ', ...rect(8, 17, 22, 36) },
      { name: 'Ulica CT', ...rect(8, 36, 20, 44) },
      { name: 'CT Spawn', ...rect(8, 44, 22, 64) },
      { name: 'Bilety', ...rect(20, 76, 28, 83) },
      { name: 'Zaplecze', ...rect(8, 64, 20, 86) },
    ],
    routes: {
      ramp: [at(84, 61.4, 2), at(83, 69.4, 2), at(74, 69.4, 2), at(66.4, 69.4, 0.6), at(60, 69.2, 0), at(52, 69.4, 1), at(46, 74, 1)],
      palace: [at(84, 61.4, 2), at(84, 73, 2), at(84, 79.4, 2), at(76, 84.6, 2.4), at(62, 84.4, 3.4), at(55, 84.4, 3.4), at(52.4, 82.6, 3.4), at(52.4, 77.6, 2), at(48, 75.4, 1)],
      conn: [at(76.4, 50, 2), at(68, 48.6, 2), at(60, 47.4, 1), at(51, 47, 0), at(40, 48.6, 0), at(38.6, 55.6, 0.5), at(38.6, 62, 1), at(38.6, 67.4, 1)],
      short: [at(76.4, 42.6, 2), at(68, 43.4, 2), at(58, 41, 2), at(49, 41, 2), at(45, 37.6, 2), at(45, 32, 1.4), at(43.6, 26, 1), at(38, 22.6, 1)],
      apps: [at(84, 38, 2), at(84, 27, 2), at(77.4, 24.6, 2), at(68, 25.4, 2), at(61, 20.6, 2), at(57, 14, 2), at(51.4, 12.6, 2), at(45.6, 12.6, 1), at(39, 12, 1)],
    },
    nades: [
      // Wejście na A.
      nade('rampSmoke', [62, 69.4, 0], [30, 70.4, 1], { kind: 'smoke', site: 'A' }),
      nade('rampFlash', [60.6, 69.4, 0], [42, 72, 1], { kind: 'flash', site: 'A' }),
      nade('rampFire', [55.4, 69, 1], [38.8, 79.8, 1], { kind: 'molotov', site: 'A' }),
      nade('palaceSmoke', [57, 84.4, 3.4], [27.6, 79.6, 1], { kind: 'smoke', site: 'A' }),
      nade('palaceFlash', [58, 84.4, 3.4], [42, 80, 1], { kind: 'flash', site: 'A' }),
      nade('palaceFire', [55, 84.4, 3.4], [35.6, 87, 1], { kind: 'molotov', site: 'A' }),
      nade('connFlash', [38.6, 58.6, 1], [39, 70, 1], { kind: 'flash', site: 'A' }),
      nade('connSmoke', [38.6, 61.4, 1], [30.6, 71, 1], { kind: 'smoke', site: 'A' }),
      // Wejście na B.
      nade('appsSmoke', [48, 12.6, 1.3], [24.4, 24.6, 1], { kind: 'smoke', site: 'B' }),
      nade('appsFlash', [52, 12.6, 2], [38, 14, 1], { kind: 'flash', site: 'B' }),
      nade('appsFire', [51, 12.4, 2], [25.4, 14.4, 1], { kind: 'molotov', site: 'B' }),
      nade('shortSmoke', [45, 33, 1.5], [24, 19.4, 1], { kind: 'smoke', site: 'B' }),
      nade('shortFlash', [45, 34, 1.7], [38, 20, 1], { kind: 'flash', site: 'B' }),
      nade('shortFire', [45.4, 30.6, 1.1], [38, 21, 1], { kind: 'molotov', site: 'B' }),
      nade('window', [65.6, 47, 2], [34.8, 45.6, 0], { kind: 'smoke' }),
      nade('midFlash', [58, 47.4, 0.6], [40, 47, 0], { kind: 'flash' }),
      // Obrona: zatrzymanie wejścia.
      nade('ctRamp', [32.3, 69.7, 1], [53.4, 69.4, 1], { kind: 'molotov', team: 'CT', site: 'A' }),
      nade('ctRampSmoke', [32.3, 69.7, 1], [58, 69.4, 0.5], { kind: 'smoke', team: 'CT', site: 'A' }),
      nade('ctPalace', [36.2, 78.6, 1], [52, 76, 1.3], { kind: 'molotov', team: 'CT', site: 'A' }),
      nade('ctPalaceFlash', [35.6, 86.8, 1], [51, 82, 3.4], { kind: 'flash', team: 'CT', site: 'A' }),
      nade('ctApps', [25.2, 13.3, 1], [47, 12.6, 1], { kind: 'molotov', team: 'CT', site: 'B' }),
      nade('ctAppsSmoke', [31, 8.2, 1], [46.4, 12.6, 1], { kind: 'smoke', team: 'CT', site: 'B' }),
      nade('ctShort', [35.4, 25.4, 1], [44.4, 27.4, 1], { kind: 'molotov', team: 'CT', site: 'B' }),
      nade('ctShortFlash', [25.2, 13.3, 1], [44, 27, 1], { kind: 'flash', team: 'CT', site: 'B' }),
    ],
  });
}
