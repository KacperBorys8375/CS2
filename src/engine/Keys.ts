/** Sterowanie: co robi który klawisz, przycisk myszy i kółko. Gracz może każdą czynność przypisać inaczej, najwyżej do dwóch klawiszy. */

export type KeyGroup = 'Ruch' | 'Walka' | 'Broń i granaty' | 'Mecz';

interface ActionDef {
  group: KeyGroup;
  name: string;
  /** Domyślne klawisze: główny i zapasowy. */
  keys: readonly [string, string?];
}

const def = (group: KeyGroup, name: string, ...keys: [string, string?]): ActionDef => ({ group, name, keys });

export const ACTIONS = {
  forward: def('Ruch', 'Do przodu', 'KeyW', 'ArrowUp'),
  back: def('Ruch', 'Do tyłu', 'KeyS', 'ArrowDown'),
  left: def('Ruch', 'W lewo', 'KeyA', 'ArrowLeft'),
  right: def('Ruch', 'W prawo', 'KeyD', 'ArrowRight'),
  jump: def('Ruch', 'Skok', 'Space'),
  crouch: def('Ruch', 'Kucanie', 'KeyC', 'ControlLeft'),
  walk: def('Ruch', 'Cichy chód', 'ShiftLeft'),
  attack: def('Walka', 'Strzał, rzut granatem', 'Mouse0'),
  attack2: def('Walka', 'Luneta, lekki rzut', 'Mouse2'),
  reload: def('Walka', 'Przeładowanie', 'KeyR'),
  use: def('Walka', 'Użyj: bomba, broń, bot', 'KeyE'),
  inspect: def('Walka', 'Obejrzyj broń', 'KeyF'),
  drop: def('Walka', 'Wyrzuć broń albo granat', 'KeyG'),
  hand: def('Walka', 'Zmień rękę z bronią', 'KeyH'),
  primary: def('Broń i granaty', 'Broń główna', 'Digit1'),
  secondary: def('Broń i granaty', 'Pistolet', 'Digit2'),
  knife: def('Broń i granaty', 'Nóż i Zeus', 'Digit3'),
  nades: def('Broń i granaty', 'Granaty po kolei', 'Digit4'),
  c4: def('Broń i granaty', 'Bomba', 'Digit5'),
  he: def('Broń i granaty', 'Granat HE', 'Digit6'),
  flash: def('Broń i granaty', 'Flash', 'Digit7'),
  smoke: def('Broń i granaty', 'Granat dymny', 'Digit8'),
  molotov: def('Broń i granaty', 'Granat zapalający', 'Digit9'),
  decoy: def('Broń i granaty', 'Granat pozorujący', 'Digit0'),
  last: def('Broń i granaty', 'Poprzednia broń', 'KeyQ'),
  next: def('Broń i granaty', 'Następna broń', 'WheelDown'),
  prev: def('Broń i granaty', 'Wcześniejsza broń', 'WheelUp'),
  buy: def('Mecz', 'Sklep', 'KeyB'),
  score: def('Mecz', 'Tabela wyników i cała mapa', 'Tab'),
  radio: def('Mecz', 'Rozkazy dla botów', 'KeyZ'),
  ping: def('Mecz', 'Pokaż miejsce drużynie', 'Mouse1'),
  chat: def('Mecz', 'Czat do wszystkich', 'KeyY'),
  teamchat: def('Mecz', 'Czat do drużyny', 'KeyU'),
} as const satisfies Record<string, ActionDef>;

export type Action = keyof typeof ACTIONS;
export const ACTION_IDS = Object.keys(ACTIONS) as Action[];
/** Główny i zapasowy klawisz; pusty napis = brak. */
export type Slots = [string, string];
/** Zapisujemy tylko to, co gracz zmienił. */
export type KeyMap = Partial<Record<Action, Slots>>;

/** Tych klawiszy nie da się przypisać: pauza, koniec rozgrzewki i skróty przeglądarki. */
const TAKEN = new Set(['Escape', 'Enter', 'NumpadEnter', 'MetaLeft', 'MetaRight', 'ContextMenu', 'F5', 'F11', 'F12']);
const CODE = /^[A-Za-z][A-Za-z0-9]{0,19}$/;
export const canBind = (code: string): boolean => CODE.test(code) && !TAKEN.has(code);

const LABEL: Record<string, string> = {
  Space: 'Spacja', ShiftLeft: 'Shift', ShiftRight: 'P. Shift', ControlLeft: 'Ctrl', ControlRight: 'P. Ctrl', AltLeft: 'Alt', AltRight: 'P. Alt', CapsLock: 'Caps',
  Mouse0: 'LPM', Mouse1: 'ŚPM', Mouse2: 'PPM', Mouse3: 'Mysz 4', Mouse4: 'Mysz 5', WheelUp: 'Kółko ↑', WheelDown: 'Kółko ↓',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
  Semicolon: ';', Quote: '\'', Comma: ',', Period: '.', Slash: '/', IntlBackslash: '\\', Insert: 'Ins', Delete: 'Del', PageUp: 'PgUp', PageDown: 'PgDn', Backspace: '⌫',
  NumpadAdd: 'Num +', NumpadSubtract: 'Num −', NumpadMultiply: 'Num *', NumpadDivide: 'Num /', NumpadDecimal: 'Num .',
};
export const keyLabel = (code: string): string => LABEL[code] ?? code.replace(/^Key|^Digit/, '').replace(/^Numpad/, 'Num ');

const defaults = (a: Action): Slots => [ACTIONS[a].keys[0], ACTIONS[a].keys[1] ?? ''];

/** Zapis z pamięci przeglądarki może być uszkodzony albo pochodzić ze starszej wersji. */
export function cleanKeys(raw: unknown): KeyMap {
  const out: KeyMap = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const a of ACTION_IDS) {
    const v = (raw as Record<string, unknown>)[a];
    if (!Array.isArray(v)) continue;
    const slot = (x: unknown): string => (typeof x === 'string' && canBind(x) ? x : '');
    out[a] = [slot(v[0]), slot(v[1])];
  }
  return out;
}

export class Keys {
  private map: KeyMap = {};
  private byCode = new Map<string, Action[]>();
  private readonly watchers: (() => void)[] = [];

  constructor(map: KeyMap = {}) {
    this.load(map);
  }

  load(map: KeyMap): void {
    this.map = map;
    this.byCode = new Map();
    for (const a of ACTION_IDS)
      for (const code of this.slots(a)) {
        if (!code) continue;
        const list = this.byCode.get(code);
        if (!list) this.byCode.set(code, [a]);
        else if (!list.includes(a)) list.push(a);
      }
    for (const fn of this.watchers) fn();
  }

  slots(a: Action): Slots {
    return this.map[a] ?? defaults(a);
  }

  /** Co robi dany klawisz. */
  of(code: string): readonly Action[] {
    return this.byCode.get(code) ?? [];
  }

  /** Napis na podpowiedziach w grze: główny klawisz, a gdy go nie ma, zapasowy. */
  label(a: Action): string {
    const [first, second] = this.slots(a);
    return first || second ? keyLabel(first || second) : '–';
  }

  /** Wszystkie używane klawisze, do przechwycenia w pełnym ekranie. */
  get codes(): string[] {
    return [...this.byCode.keys()].filter((c) => !/^(Mouse|Wheel)/.test(c));
  }

  /** Nowy układ po przypisaniu klawisza. Klawisz robi jedną rzecz, więc poprzednia czynność go traci; jej nazwę zwraca `from`. */
  assign(a: Action, slot: 0 | 1, code: string): { map: KeyMap; from: Action | null } {
    const map: KeyMap = { ...this.map };
    let from: Action | null = null;
    for (const other of code ? ACTION_IDS : []) {
      const s: Slots = [...this.slots(other)];
      let hit = false;
      s.forEach((c, i) => {
        if (c !== code || (other === a && i === slot)) return;
        s[i] = '';
        hit = true;
      });
      if (!hit) continue;
      map[other] = s;
      if (other !== a) from = other;
    }
    const mine: Slots = [...(map[a] ?? this.slots(a))];
    mine[slot] = code;
    map[a] = mine;
    for (const k of ACTION_IDS) if (map[k] && String(map[k]) === String(defaults(k))) delete map[k];
    return { map, from };
  }

  onChange(fn: () => void): void {
    this.watchers.push(fn);
  }
}

/** Układ klawiszy tej strony: czyta go wejście gry i wszystkie podpowiedzi na ekranie. */
export const keys = new Keys();
