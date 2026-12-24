/** Wynik fabryki modelu: bryły części ruchomych i punkty zaczepienia dłoni oraz animacji. */
import { Kit, type Place } from './Kit';

/** Chwyt prawej ręki: środek uchwytu na wysokości środkowego palca, pochylenie do tyłu, szerokość i głębokość. */
export interface GripSpec {
  f: number;
  y: number;
  tilt: number;
  w: number;
  d: number;
  /** Środek pierścienia [f, y] na palec wskazujący — nóż trzymany chwytem odwrotnym. */
  ring?: readonly [number, number];
}
/** Oparcie lewej ręki: pod łożem, na przednim chwycie/magazynku albo wokół prawej dłoni (pistolety). */
export interface HoldSpec {
  type: 'under' | 'fore' | 'cup';
  f: number;
  y: number;
  w: number;
  h: number;
  tilt?: number;
}
/** Sposób przeładowania. */
export type ReloadStyle = 'ak' | 'ar' | 'side' | 'top' | 'pistol' | 'bolt' | 'shell' | 'hk' | 'belt' | 'dual' | 'revolver' | 'mp5' | 'bizon' | 'taser';

export interface Spec {
  body: Kit;
  mag: Kit;
  slide: Kit;
  /** Czwarta część: rączka zamka oddzielona od suwadła (M4) albo zawleczka z łyżką. */
  extra: Kit;
  glass: Kit;
  muzzle: [number, number];
  eject: [number, number, number];
  grip: GripSpec;
  hold: HoldSpec | null;
  /** Czubek spustu [f, y]. */
  trigger: [number, number];
  /** Miejsce, za które lewa ręka chwyta magazynek, i kierunek jego wyjmowania (pochylenie osi). */
  magGrab: [number, number];
  magTilt: number;
  /** Uchwyt napinania zamka [f, y, x]. */
  handle: [number, number, number];
  travel: number;
  reload: ReloadStyle;
  /** Co robi zamek po strzale; domyślnie wynika ze sposobu przeładowania. */
  action?: 'auto' | 'bolt' | 'pump';
  /** Taśma jeżdżąca ze skrzynką: liczba nabojów w siatce, wylot skrzynki [x, y] i zawias pokrywy [f, y]. */
  belt?: Kit;
  beltRounds?: number;
  beltExit?: [number, number];
  hinge?: [number, number];
  /** Przejrzysta ścianka magazynka. */
  clear?: Kit;
  /** Części widoczne tylko czasem: zapasowy magazynek, szybkoładowacz, lampki. */
  aux?: Kit[];
  /** Pierwsza część z `aux` należy do sylwetki broni (ikona, ziemia, trzecia osoba). */
  auxShown?: boolean;
  /** Miejsce spoczynkowe `aux[0]` (zapasowy magazynek CZ). */
  auxAt?: Place;
  /** Ile razy powtórzyć kolejne części z `aux` (łuski w bębenku). */
  copies?: readonly number[];
  /** Płaszczyzna ekranika Zeusa; `slide` to jego pasek naładowania. */
  screen?: Place;
  /** `slide`, `extra` i `aux` świecą własnym światłem (wyświetlacz). */
  glow?: boolean;
  /** Druga taka sama sztuka w lewej dłoni. */
  twin?: boolean;
}

export type Parts = Pick<Spec, 'body' | 'mag' | 'slide' | 'extra' | 'glass'>;

export const parts = (lod: boolean): Parts => ({ body: new Kit(lod), mag: new Kit(lod, true), slide: new Kit(lod), extra: new Kit(lod), glass: new Kit(lod) });
