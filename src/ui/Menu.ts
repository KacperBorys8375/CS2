/** Menu główne, pauza, ustawienia, sterowanie i ekran końca meczu. */
import { DIFFICULTIES, type Difficulty } from '../ai/Difficulty';
import type { Quality } from '../engine/Renderer';
import type { Match } from '../state/Match';
import type { WeaponId } from '../weapons/WeaponDefs';
import { drawCrosshair } from './Crosshair';
import { ICON, el, svg } from './dom';
import { TEAM_NAME } from './Hud';
import { historyStrip, rankOf, teamTable } from './Scoreboard';
import type { CrosshairStyle, Settings, SettingsStore } from './Settings';
import type { WeaponIcons } from './WeaponIcons';

export interface MenuActions {
  play(): void;
  resume(): void;
  quit(): void;
  click(): void;
  hover(): void;
}

type Tab = 'main' | 'settings' | 'controls';

const KEYS: [string, string][] = [
  ['W A S D', 'Ruch'],
  ['Mysz', 'Rozglądanie'],
  ['LPM / PPM', 'Strzał / luneta AWP, pchnięcie nożem, podrzut granatu'],
  ['Shift', 'Cichy chód'],
  ['C lub Ctrl', 'Kucanie'],
  ['Spacja', 'Skok'],
  ['1 2 3 4 5', 'Główna, pistolet, nóż, granaty, bomba'],
  ['Q / kółko', 'Poprzednia broń / przewijanie'],
  ['R', 'Przeładowanie'],
  ['E', 'Podłóż lub rozbrój bombę, podnieś broń'],
  ['G', 'Wyrzuć broń'],
  ['B', 'Sklep'],
  ['F', 'Obejrzyj broń (w sklepie: kup zestaw)'],
  ['Tab', 'Tabela wyników'],
  ['Esc', 'Pauza'],
];

const COLORS = ['#35ff6b', '#39f0ff', '#fff04a', '#ff4ad8', '#ffffff', '#ff4b3a'];
const STYLES: [CrosshairStyle, string][] = [['cross', 'Krzyż'], ['crossdot', 'Krzyż + kropka'], ['tee', 'T'], ['dot', 'Kropka'], ['circle', 'Okrąg']];

export class Menu {
  readonly root = el('div', 'menu');
  private readonly body = el('div', 'menu-body');
  private mode: 'main' | 'pause' = 'main';
  private tab: Tab = 'main';
  private resumeBtn: HTMLButtonElement | null = null;

  constructor(
    private readonly store: SettingsStore,
    private readonly icons: WeaponIcons,
    private readonly act: MenuActions,
  ) {
    this.root.append(this.body);
  }

  get visible(): boolean {
    return this.root.classList.contains('on');
  }

  showMain(): void {
    this.mode = 'main';
    this.open('main');
  }
  showPause(): void {
    this.mode = 'pause';
    this.open('main');
  }
  hide(): void {
    this.root.classList.remove('on');
  }

  /** Przeglądarka blokuje ponowne przejęcie myszy tuż po ESC — pokazujemy to na przycisku. */
  setBusy(on: boolean): void {
    if (!this.resumeBtn) return;
    this.resumeBtn.disabled = on;
    this.resumeBtn.textContent = on ? 'Przejmuję mysz…' : 'Wznów';
  }

  private open(tab: Tab): void {
    this.tab = tab;
    this.root.className = `menu on ${this.mode}`;
    this.render();
  }

  private btn(text: string, cls: string, fn: () => void): HTMLButtonElement {
    const b = el('button', `btn ${cls}`, text);
    b.type = 'button';
    b.addEventListener('click', () => {
      this.act.click();
      fn();
    });
    b.addEventListener('pointerenter', () => this.act.hover());
    return b;
  }

  private render(): void {
    const nav = el('nav', '');
    const items: [Tab, string][] = [['main', this.mode === 'main' ? 'Mecz' : 'Pauza'], ['settings', 'Ustawienia'], ['controls', 'Sterowanie']];
    for (const [id, label] of items) nav.append(this.btn(label, `tab${this.tab === id ? ' on' : ''}`, () => this.open(id)));
    const page = this.tab === 'settings' ? this.settingsPage() : this.tab === 'controls' ? this.controlsPage() : this.mode === 'main' ? this.mainPage() : this.pausePage();
    this.body.replaceChildren(
      el('header', 'brand', el('h1', '', 'PIASKOWIEC'), el('p', '', 'Taktyczny FPS 5 na 5. Podłóż bombę albo jej broń — pierwsi do 13 rund.')),
      nav, page,
    );
  }

  private mainPage(): HTMLElement {
    const s = this.store.data;
    const team = (id: Settings['team'], name: string, desc: string, gun: WeaponId | null): HTMLElement => {
      const b = el('button', `team ${id.toLowerCase()}${s.team === id ? ' on' : ''}`);
      if (gun) {
        const art = el('span', 'wico');
        art.style.setProperty('--m', `url(${this.icons[gun].mask})`);
        art.style.aspectRatio = String(this.icons[gun].ratio);
        b.append(art);
      }
      b.append(el('strong', '', name), el('span', '', desc));
      b.type = 'button';
      b.addEventListener('click', () => {
        this.act.click();
        this.store.set('team', id);
        this.render();
      });
      b.addEventListener('pointerenter', () => this.act.hover());
      return b;
    };
    const diffs = el('div', 'seg');
    for (const [id, d] of Object.entries(DIFFICULTIES) as [Difficulty, (typeof DIFFICULTIES)['easy']][]) {
      const b = this.btn(d.label, s.difficulty === id ? 'on' : '', () => {
        this.store.set('difficulty', id);
        this.render();
      });
      diffs.append(b);
    }
    const name = el('input', 'text');
    name.value = s.name;
    name.maxLength = 14;
    name.spellcheck = false;
    name.setAttribute('aria-label', 'Twój nick');
    name.addEventListener('input', () => this.store.set('name', name.value.trim() || 'Gracz'));
    return el('div', 'page',
      el('div', 'teams', team('T', TEAM_NAME.T, 'Podłóż bombę na A lub B', 'ak47'), team('CT', TEAM_NAME.CT, 'Broń bombsite\'ów, rozbrajaj', 'm4a4')),
      this.field('Boty', diffs, DIFFICULTIES[s.difficulty].desc),
      this.slider('Czułość myszy', 'sensitivity', 0.2, 8, 0.05, (v) => v.toFixed(2)),
      this.field('Nick', name),
      el('div', 'row', this.btn('Graj', 'primary', () => this.act.play()), this.btn(s.team === 'spec' ? 'Wybrano: tylko obserwuj' : 'Tylko obserwuj boty', `ghost${s.team === 'spec' ? ' on' : ''}`, () => {
        this.store.set('team', s.team === 'spec' ? 'CT' : 'spec');
        this.render();
      })),
    );
  }

  private pausePage(): HTMLElement {
    this.resumeBtn = this.btn('Wznów', 'primary', () => this.act.resume());
    return el('div', 'page', el('div', 'col', this.resumeBtn, this.btn('Zakończ mecz i wróć do menu', 'ghost', () => this.act.quit())));
  }

  private controlsPage(): HTMLElement {
    const t = el('dl', 'keys');
    for (const [k, d] of KEYS) t.append(el('dt', '', el('kbd', '', k)), el('dd', '', d));
    return el('div', 'page', t, el('p', 'note', 'Ctrl + W zamyka kartę przeglądarki. W trybie pełnoekranowym gra blokuje ten skrót, a poza nim kucaj klawiszem C.'));
  }

  private field(label: string, control: HTMLElement, note = ''): HTMLElement {
    return el('div', 'field', el('span', 'lbl', label), el('div', 'ctl', control, note ? el('small', '', note) : ''));
  }

  private slider(label: string, key: 'sensitivity' | 'zoomSensitivity' | 'fov' | 'volume' | 'chSize' | 'chGap' | 'chThickness', min: number, max: number, step: number, fmt: (v: number) => string, after?: () => void): HTMLElement {
    const i = el('input', 'range');
    i.type = 'range';
    i.min = String(min);
    i.max = String(max);
    i.step = String(step);
    i.value = String(this.store.data[key]);
    i.setAttribute('aria-label', label);
    const out = el('output', '', fmt(this.store.data[key]));
    const paint = (): void => i.style.setProperty('--p', `${((Number(i.value) - min) / (max - min)) * 100}%`);
    paint();
    i.addEventListener('input', () => {
      this.store.set(key, Number(i.value));
      out.textContent = fmt(Number(i.value));
      paint();
      after?.();
    });
    return this.field(label, el('div', 'slide', i, out));
  }

  private toggle(label: string, key: 'fullscreen' | 'dynRes' | 'showFps' | 'chDynamic' | 'chOutline', after?: () => void): HTMLElement {
    const b = el('button', `switch${this.store.data[key] ? ' on' : ''}`, el('i'));
    b.type = 'button';
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-checked', String(this.store.data[key]));
    b.addEventListener('click', () => {
      this.act.click();
      this.store.set(key, !this.store.data[key]);
      b.classList.toggle('on', this.store.data[key]);
      b.setAttribute('aria-checked', String(this.store.data[key]));
      after?.();
    });
    return this.field(label, b);
  }

  private settingsPage(): HTMLElement {
    const s = this.store.data;
    const pv = el('canvas', 'ch-preview');
    pv.width = 320;
    pv.height = 200;
    const paint = (): void => {
      const c = pv.getContext('2d')!;
      drawCrosshair(c, 320, 200, this.store.data, 0, 1);
    };
    paint();
    const styles = el('div', 'seg');
    const colors = el('div', 'swatches');
    for (const [id, label] of STYLES)
      styles.append(this.btn(label, s.chStyle === id ? 'on' : '', () => {
        this.store.set('chStyle', id);
        this.render();
      }));
    for (const c of COLORS) {
      const b = this.btn('', `sw${s.chColor === c ? ' on' : ''}`, () => {
        this.store.set('chColor', c);
        this.render();
      });
      b.style.setProperty('--c', c);
      b.setAttribute('aria-label', `Kolor ${c}`);
      colors.append(b);
    }
    const quality = el('div', 'seg');
    for (const [id, label] of [['low', 'Niska'], ['medium', 'Średnia'], ['high', 'Wysoka']] as [Quality, string][])
      quality.append(this.btn(label, s.quality === id ? 'on' : '', () => {
        this.store.set('quality', id);
        this.render();
      }));
    return el('div', 'page two',
      el('section', '',
        el('h3', '', 'Mysz i obraz'),
        this.slider('Czułość', 'sensitivity', 0.2, 8, 0.05, (v) => v.toFixed(2)),
        this.slider('Czułość w lunecie', 'zoomSensitivity', 0.3, 2, 0.05, (v) => v.toFixed(2)),
        this.slider('Pole widzenia', 'fov', 75, 105, 1, (v) => `${v}°`),
        this.field('Jakość grafiki', quality),
        this.slider('Głośność', 'volume', 0, 1, 0.01, (v) => `${Math.round(v * 100)}%`),
        this.toggle('Pilnuj 60 FPS', 'dynRes'),
        this.toggle('Pełny ekran w grze', 'fullscreen'),
        this.toggle('Licznik FPS', 'showFps')),
      el('section', '',
        el('h3', '', 'Celownik'),
        pv,
        this.field('Styl', styles),
        this.field('Kolor', colors),
        this.slider('Długość', 'chSize', 2, 16, 1, (v) => String(v), paint),
        this.slider('Odstęp', 'chGap', -1, 12, 1, (v) => String(v), paint),
        this.slider('Grubość', 'chThickness', 1, 5, 1, (v) => String(v), paint),
        this.toggle('Dynamiczny', 'chDynamic'),
        this.toggle('Obrys', 'chOutline', paint)),
    );
  }
}

export class EndScreen {
  readonly root = el('div', 'end');

  show(match: Match, again: () => void, menu: () => void, click: () => void): void {
    const w = match.winner;
    const my = match.human?.team;
    const best = rankOf(match.combatants)[0];
    const rounds = match.history.length;
    const btn = (t: string, cls: string, fn: () => void): HTMLElement => {
      const b = el('button', `btn ${cls}`, t);
      b.type = 'button';
      b.addEventListener('click', () => {
        click();
        fn();
      });
      return b;
    };
    const order = my ? ([my, my === 'T' ? 'CT' : 'T'] as const) : (['T', 'CT'] as const);
    this.root.replaceChildren(
      el('div', 'end-panel',
        el('h1', my && w !== my ? 'lost' : 'won', my ? (w === my ? 'Zwycięstwo' : 'Porażka') : `${TEAM_NAME[w ?? 'T']} wygrywają`),
        el('div', 'end-score', el('b', order[0].toLowerCase(), String(match.score[order[0]])), el('i', '', ':'), el('b', order[1].toLowerCase(), String(match.score[order[1]]))),
        el('div', 'end-mvp', svg(ICON.star), `Gracz meczu: ${best.name} — ${best.stats.kills} zabójstw, ADR ${Math.round(best.stats.damage / Math.max(1, rounds))}`),
        teamTable(match, order[0], rounds, false), historyStrip(match), teamTable(match, order[1], rounds, false),
        el('div', 'row', btn('Zagraj ponownie', 'primary', again), btn('Menu główne', 'ghost', menu))),
    );
    this.root.classList.add('on');
  }

  hide(): void {
    this.root.classList.remove('on');
  }
}
