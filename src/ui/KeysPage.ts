/** Strona „Sterowanie”: każdej czynności można przypisać dwa klawisze, przyciski myszy albo kółko. */
import { ACTIONS, ACTION_IDS, canBind, keyLabel, keys, type Action, type KeyGroup } from '../engine/Keys';
import type { SettingsStore } from './Settings';
import { el } from './dom';

const GROUPS: KeyGroup[][] = [['Ruch', 'Mecz'], ['Walka'], ['Broń i granaty']];
/** Klawisze, których nie da się zmienić. */
const FIXED: [string[], string][] = [
  [['Esc'], 'Pauza'],
  [['Enter'], 'Zakończ rozgrzewkę'],
  [['1–5'], 'W sklepie: kolumna, potem przedmiot'],
  [['F', 'R'], 'W sklepie: kup zestaw, powtórz zakup'],
  [['PPM', '⌫'], 'W sklepie: zwróć zakup, oddaj wszystko'],
  [['F3', 'F4'], 'Kup zestaw i powtórz zakup bez sklepu'],
];

interface PageDeps {
  wire(b: HTMLButtonElement, fn: () => void): HTMLButtonElement;
  toggle(label: string, key: 'crouchToggle' | 'walkToggle'): HTMLElement;
}

export class KeysPage {
  private waiting: { action: Action; slot: 0 | 1; cap: HTMLElement } | null = null;
  private note = '';
  private root: HTMLElement = el('main');

  constructor(private readonly store: SettingsStore, private readonly deps: PageDeps) {
    // Nasłuch przed resztą strony: klawisz wciśnięty przy przypisywaniu nie może nic innego uruchomić.
    window.addEventListener('keydown', (e) => {
      if (!this.waiting) return;
      stop(e);
      if (e.code === 'Escape') this.cancel();
      else if (e.code === 'Delete' || e.code === 'Backspace') this.assign('');
      else this.assign(e.code);
    }, true);
    window.addEventListener('mousedown', (e) => {
      if (!this.waiting) return;
      stop(e);
      this.assign(`Mouse${e.button}`);
      // Klik i puszczenie bocznego przycisku należą jeszcze do przypisania, a nie do strony.
      const eat = (up: Event): void => stop(up);
      for (const t of ['mouseup', 'click', 'auxclick', 'contextmenu'] as const) window.addEventListener(t, eat, true);
      window.setTimeout(() => {
        for (const t of ['mouseup', 'click', 'auxclick', 'contextmenu'] as const) window.removeEventListener(t, eat, true);
      }, 400);
    }, true);
    window.addEventListener('wheel', (e) => {
      if (!this.waiting || e.deltaY === 0) return;
      stop(e);
      this.assign(e.deltaY > 0 ? 'WheelDown' : 'WheelUp');
    }, { capture: true, passive: false });
  }

  build(): HTMLElement {
    this.cancel();
    const row = (a: Action): HTMLElement => {
      const caps = keys.slots(a).map((code, i) => {
        const cap = this.deps.wire(el('button', `cap${code ? '' : ' none'}`, code ? keyLabel(code) : '+'), () => this.wait(a, i as 0 | 1, cap));
        cap.setAttribute('aria-label', `${ACTIONS[a].name}, ${i ? 'klawisz zapasowy' : 'klawisz główny'}: ${code ? keyLabel(code) : 'brak'}`);
        return cap;
      });
      return el('div', 'key-row', el('span', '', ACTIONS[a].name), ...caps);
    };
    const group = (g: KeyGroup): HTMLElement => el('section', '', el('h3', '', g), ...ACTION_IDS.filter((a) => ACTIONS[a].group === g).map(row));
    const fixed = el('section', '', el('h3', '', 'Stałe'), ...FIXED.map(([k, d]) => el('div', 'key-row fixed', el('span', '', d), el('span', 'combo', ...k.map((x) => el('kbd', '', x))))));
    const hold = el('div', 'key-hold', this.deps.toggle('Kucanie na przełącznik', 'crouchToggle'), this.deps.toggle('Cichy chód na przełącznik', 'walkToggle'));
    const page = el('main', 'm-panel',
      el('div', 'keys', ...GROUPS.map((list, i) => el('div', '', ...list.map(group), i === 1 && fixed, i === 2 && hold))),
      el('div', 'key-foot',
        el('p', '', this.note || 'Kliknij klawisz i wciśnij nowy, także na myszy. Delete usuwa przypisanie, Esc przerywa. Ctrl + W zamyka kartę, więc poza pełnym ekranem kucaj innym klawiszem niż Ctrl.'),
        this.deps.wire(el('button', 'btn small', 'Przywróć domyślne'), () => {
          this.note = 'Przywrócono domyślne klawisze.';
          this.store.set('keys', {});
          this.redraw();
        })));
    this.root = page;
    return page;
  }

  /** Wyjście ze strony przerywa czekanie na klawisz. */
  cancel(): void {
    const w = this.waiting;
    this.waiting = null;
    if (!w) return;
    const code = keys.slots(w.action)[w.slot];
    w.cap.textContent = code ? keyLabel(code) : '+';
    w.cap.classList.remove('wait');
  }

  private wait(action: Action, slot: 0 | 1, cap: HTMLElement): void {
    this.cancel();
    this.waiting = { action, slot, cap };
    cap.textContent = '…';
    cap.classList.add('wait');
  }

  private assign(code: string): void {
    const w = this.waiting!;
    if (code && !canBind(code)) {
      this.note = `Klawisza ${keyLabel(code)} nie da się przypisać.`;
      return this.redraw();
    }
    this.waiting = null;
    const { map, from } = keys.assign(w.action, w.slot, code);
    this.note = from ? `${keyLabel(code)} robi teraz: ${ACTIONS[w.action].name}. Czynność „${ACTIONS[from].name}” straciła ten klawisz.` : '';
    this.store.set('keys', map);
    this.redraw();
  }

  private redraw(): void {
    const old = this.root;
    const top = old.scrollTop;
    old.replaceWith(this.build());
    this.root.scrollTop = top;
  }
}

function stop(e: Event): void {
  e.preventDefault();
  e.stopImmediatePropagation();
}
