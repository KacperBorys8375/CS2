/** Ustawienia gracza zapisywane w localStorage. */
import type { Difficulty } from '../ai/Difficulty';
import { cleanKeys, type KeyMap } from '../engine/Keys';
import type { Quality } from '../engine/Renderer';
import { MAP_IDS, type MapId, type Team } from '../map/MapData';
import { DEFAULT_ARSENAL, cleanArsenal, type Arsenal } from '../state/Arsenal';
import { MODE_IDS, type ModeId } from '../state/Modes';
import { cleanAgents, cleanLoadout, starterLoadout, type Loadout } from '../weapons/Skins';
import type { ViewmodelPos } from '../weapons/Viewmodel';

/** `split` = styl CS2: część wewnętrzna stoi w miejscu, zewnętrzna odjeżdża z rozrzutem. */
export type CrosshairStyle = 'static' | 'dynamic' | 'split';

/** Barwa liczb w grze i sklepu. */
export type HudColor = 'team' | 'white' | 'green' | 'amber' | 'blue' | 'pink';

export interface Settings {
  /** Wersja domyślnych ustawień; starszy zapis dostaje nowe wartości pól, których gracz nie ruszał. */
  rev: number;
  name: string;
  team: Team | 'spec';
  difficulty: Difficulty;
  /** Boty dobrane do rangi zamiast stałego poziomu z `difficulty`. */
  ranked: boolean;
  /** Rozgrzewka przed meczem, prezentacja drużyn i przerwa w połowie. */
  opening: boolean;
  /** Kule, ogień i HE ranią też swoich w trybach turniejowych. */
  friendlyFire: boolean;
  /** Boty uczą się nawyków gracza i ma on stałego rywala. */
  botMemory: boolean;
  /** Powtórka najlepszej akcji przed tabelą po meczu. */
  bestPlay: boolean;
  mode: ModeId;
  /** Mapa w trybach, które mają wybór. */
  map: MapId;
  sensitivity: number;
  zoomSensitivity: number;
  fov: number;
  /** Broń na ekranie: pole widzenia (większe = mniejsza broń) i położenie, jak `viewmodel_fov` i `viewmodel_presetpos`. */
  vmFov: number;
  vmPos: ViewmodelPos;
  /** Klawisze zmienione przez gracza; reszta ma domyślne. */
  keys: KeyMap;
  /** Kucanie i chód na przełącznik zamiast trzymania klawisza. */
  crouchToggle: boolean;
  walkToggle: boolean;
  /** W której ręce jest broń; w grze można ją zmienić klawiszem. */
  hand: 'right' | 'left';
  volume: number;
  /** Muzyka rund i menu oraz lektor (głos z systemu). */
  music: number;
  menuMusic: number;
  announcer: boolean;
  quality: Quality;
  dynRes: boolean;
  /** Rozdzielczość rysowania; mniejszy obraz jest powiększany z wyostrzeniem. */
  upscale: Upscale;
  fullscreen: boolean;
  showFps: boolean;
  /** Skala całego HUD-u (1 = domyślna). */
  hudScale: number;
  hudColor: HudColor;
  /** Przybliżenie radaru; mniejsza wartość pokazuje większy obszar. */
  radarZoom: number;
  radarRotate: boolean;
  hitmarker: boolean;
  /** Celownik: długość, odstęp, grubość i obrys w jednostkach CS (1/480 wysokości ekranu). */
  xhStyle: CrosshairStyle;
  xhColor: string;
  xhAlpha: number;
  xhLength: number;
  xhGap: number;
  xhThickness: number;
  xhOutline: number;
  xhDot: boolean;
  xhTee: boolean;
  xhSplit: number;
  xhRecoil: boolean;
  /** Długie linie przy trzymaniu odbezpieczonego granatu. */
  nadeLineup: boolean;
  /** Broń w sklepie: po pięć sztuk w kolumnie dla każdej strony. */
  arsenal: Arsenal;
  /** Wybrany agent każdej strony (numer w `AGENTS`). */
  agents: Record<Team, number>;
  /** Malowania broni, nóż i rękawice z ekwipunku. */
  loadout: Loadout;
  /** Numer używanego zestawu i odłożone zestawy; używany leży w `loadout`. */
  set: number;
  sets: (Loadout | null)[];
  /** Ulubione malowania i rękawice (identyfikatory, rękawice z przedrostkiem `g:`). */
  stars: string[];
}

/** Ile zestawów wyposażenia można zapisać. */
export const SET_COUNT = 3;

const REV = 2;
export const DEFAULTS: Settings = {
  rev: REV,
  name: 'Gracz',
  team: 'CT',
  difficulty: 'normal',
  ranked: true,
  opening: true,
  friendlyFire: true,
  botMemory: true,
  bestPlay: true,
  mode: 'classic',
  map: 'piaskowiec',
  sensitivity: 2,
  zoomSensitivity: 1,
  fov: 90,
  vmFov: 55,
  vmPos: 'desktop',
  keys: {},
  crouchToggle: false,
  walkToggle: false,
  hand: 'right',
  volume: 0.7,
  music: 0.4,
  menuMusic: 0.4,
  announcer: true,
  quality: 'high',
  dynRes: true,
  upscale: 'off',
  fullscreen: true,
  showFps: false,
  hudScale: 1,
  hudColor: 'team',
  radarZoom: 1,
  radarRotate: true,
  hitmarker: true,
  xhStyle: 'dynamic',
  xhColor: '#32fa6e',
  xhAlpha: 1,
  xhLength: 4,
  xhGap: -2,
  xhThickness: 1,
  xhOutline: 0.5,
  xhDot: false,
  xhTee: false,
  xhSplit: 5,
  xhRecoil: false,
  nadeLineup: true,
  arsenal: DEFAULT_ARSENAL,
  agents: { T: 0, CT: 0 },
  loadout: starterLoadout(),
  set: 0,
  sets: [],
  stars: [],
};

const KEY = 'strefa13.settings';

/** Dozwolone wartości pól tekstowych — literówka w zapisie nie może trafić do silnika. */
const CHOICES: { [K in keyof Settings]?: readonly Settings[K][] } = {
  team: ['T', 'CT', 'spec'],
  difficulty: ['easy', 'normal', 'hard', 'expert'],
  mode: MODE_IDS,
  hudColor: ['team', 'white', 'green', 'amber', 'blue', 'pink'],
  map: MAP_IDS,
  quality: ['low', 'medium', 'high'],
  upscale: ['off', 'ultra', 'quality', 'balanced', 'fast'],
  vmPos: ['desktop', 'couch', 'classic'],
  hand: ['right', 'left'],
  xhStyle: ['static', 'dynamic', 'split'],
};

/** Zintegrowane karty startują na średniej jakości; zawsze można ją zmienić w ustawieniach. */
export type Upscale = keyof typeof UPSCALE;
/** Te same stopnie co FSR w CS2. */
export const UPSCALE = { off: 1, ultra: 0.77, quality: 0.67, balanced: 0.59, fast: 0.5 } as const;

function defaultQuality(): Settings['quality'] {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    const ext = gl?.getExtension('WEBGL_debug_renderer_info');
    const name = gl && ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    if (/SwiftShader|Basic Render|llvmpipe/i.test(name)) return 'low';
    if (/Intel(?!.*Arc)|Radeon\(TM\) Graphics|Vega \d|Mali|Adreno/i.test(name)) return 'medium';
  } catch {
    // Bez informacji o karcie zostaje najwyższa jakość — rozdzielczość i tak się dostosuje.
  }
  return 'high';
}

export class SettingsStore {
  readonly data: Settings;
  private readonly listeners: ((s: Settings) => void)[] = [];

  constructor() {
    this.data = { ...DEFAULTS };
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
      // Tylko znane klucze o zgodnym typie — uszkodzony zapis nie może zepsuć gry.
      for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) {
        const v = raw[k];
        const allowed = CHOICES[k] as readonly unknown[] | undefined;
        if (allowed && !allowed.includes(v)) continue;
        if (typeof v === typeof DEFAULTS[k] && (typeof v !== 'number' || Number.isFinite(v))) (this.data as unknown as Record<string, unknown>)[k] = v;
      }
      // Do wersji 1 celownik był domyślnie nieruchomy, a znacznik trafienia wyłączony.
      if (raw.rev !== REV) {
        this.data.rev = REV;
        if (raw.xhStyle === 'static') this.data.xhStyle = DEFAULTS.xhStyle;
        if (raw.xhLength === 3) this.data.xhLength = DEFAULTS.xhLength;
        this.data.hitmarker = DEFAULTS.hitmarker;
      }
      this.data.arsenal = cleanArsenal(raw.arsenal);
      this.data.agents = cleanAgents(raw.agents);
      this.data.keys = cleanKeys(raw.keys);
      if (raw.loadout) this.data.loadout = cleanLoadout(raw.loadout);
      const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
      this.data.sets = list(raw.sets).slice(0, SET_COUNT).map((v) => (v ? cleanLoadout(v) : null));
      this.data.stars = list(raw.stars).filter((v) => typeof v === 'string');
      if (![...Array(SET_COUNT).keys()].includes(this.data.set)) this.data.set = 0;
      if (raw.quality !== this.data.quality) this.data.quality = defaultQuality();
    } catch {
      // Brak dostępu do localStorage albo zły JSON — zostają domyślne.
    }
  }

  set<K extends keyof Settings>(key: K, value: Settings[K]): void {
    if (this.data[key] === value) return;
    this.data[key] = value;
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch {
      // Tryb prywatny — ustawienia działają do zamknięcia karty.
    }
    for (const fn of this.listeners) fn(this.data);
  }

  onChange(fn: (s: Settings) => void): void {
    this.listeners.push(fn);
  }
}
