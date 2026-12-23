/** Ustawienia gracza zapisywane w localStorage. */
import type { Difficulty } from '../ai/Difficulty';
import type { Quality } from '../engine/Renderer';
import type { Team } from '../map/MapData';

export type CrosshairStyle = 'cross' | 'crossdot' | 'tee' | 'dot' | 'circle';

export interface Settings {
  name: string;
  team: Team | 'spec';
  difficulty: Difficulty;
  sensitivity: number;
  zoomSensitivity: number;
  fov: number;
  volume: number;
  quality: Quality;
  dynRes: boolean;
  fullscreen: boolean;
  showFps: boolean;
  chStyle: CrosshairStyle;
  chColor: string;
  chSize: number;
  chGap: number;
  chThickness: number;
  chDynamic: boolean;
  chOutline: boolean;
}

export const DEFAULTS: Settings = {
  name: 'Gracz',
  team: 'CT',
  difficulty: 'normal',
  sensitivity: 2,
  zoomSensitivity: 1,
  fov: 90,
  volume: 0.7,
  quality: 'high',
  dynRes: true,
  fullscreen: true,
  showFps: false,
  chStyle: 'cross',
  chColor: '#35ff6b',
  chSize: 7,
  chGap: 3,
  chThickness: 2,
  chDynamic: true,
  chOutline: true,
};

const KEY = 'strefa13.settings';

/** Dozwolone wartości pól tekstowych — literówka w zapisie nie może trafić do silnika. */
const CHOICES: { [K in keyof Settings]?: readonly Settings[K][] } = {
  team: ['T', 'CT', 'spec'],
  difficulty: ['easy', 'normal', 'hard', 'expert'],
  quality: ['low', 'medium', 'high'],
  chStyle: ['cross', 'crossdot', 'tee', 'dot', 'circle'],
};

/** Zintegrowane karty startują na średniej jakości; zawsze można ją zmienić w ustawieniach. */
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
