/** Menu główne i pauza w układzie CS2: ekran startowy z agentem, pasek zakładek u góry, wybór trybu, ustawienia z podzakładkami, sterowanie. */
import { DIFFICULTIES, type Difficulty } from '../ai/Difficulty';
import type { Quality } from '../engine/Renderer';
import { MAPS, type MapId, type Team } from '../map/MapData';
import type { Match } from '../state/Match';
import { MODES, MODE_IDS, mapFor, seatsOf, type ModeId } from '../state/Modes';
import type { Profile } from '../state/Profile';
import type { GunId, WeaponId } from '../weapons/WeaponDefs';
import { TEAM_NAME, emblem } from './Avatar';
import { levelBadge, profilePage } from './ProfilePage';
import { crosshairUnit, drawCrosshair } from './Crosshair';
import { PRESETS, decodeCrosshair, encodeCrosshair, type CrosshairSettings } from './CrosshairCode';
import { ICON, copyText, el, svg } from './dom';
import { ArsenalPage } from './ArsenalPage';
import { homePage, sideOf } from './Home';
import { ratedMode } from '../state/Rating';
import { boardBody } from './Scoreboard';
import type { NetClient } from '../net/NetClient';
import type { Side } from '../net/messages';
import type { Inventory } from './Inventory';
import { Lobby } from './Lobby';
import { DEFAULTS, type CrosshairStyle, type Settings, type SettingsStore, type Upscale } from './Settings';
import { weaponIcon } from './WeaponArt';
import type { WeaponIcons } from './WeaponIcons';

export { EndScreen } from './EndScreen';

export interface MenuActions {
  play(): void;
  resume(): void;
  quit(): void;
  click(): void;
  hover(): void;
  /** Bieżący mecz do podglądu wyniku w pauzie. */
  match(): Match;
  /** Czy bieżący mecz toczy się na serwerze — wtedy pauza niczego nie zatrzymuje. */
  online(): boolean;
  /** Czy system ma polski głos dla lektora. */
  voice(): boolean;
  /** Plan mapy z góry na kartę trybu. */
  plan(id: MapId): HTMLCanvasElement;
  /** Agent na scenie menu z tą bronią albo `null`, gdy w tle ma lecieć mecz botów. */
  scene(view: { team: Team; gun: GunId; x: number; close: boolean } | null): void;
}

type Tab = 'home' | 'main' | 'arsenal' | 'multi' | 'gear' | 'profile' | 'settings' | 'controls';
type Section = 'game' | 'crosshair' | 'video' | 'audio' | 'mouse';
type NumberKey = { [K in keyof Settings]: Settings[K] extends number ? K : never }[keyof Settings];

const MODE_ICON: Record<ModeId, string> = {
  classic: ICON.bomb, retake: ICON.kit, survival: ICON.armor, perks: ICON.star, wingman: ICON.person, duel: ICON.head, deathmatch: ICON.skull, armsrace: ICON.dice, training: ICON.clock,
};
/** Krótkie zasady na karcie mapy. */
const MODE_TAGS: Record<ModeId, string[]> = {
  classic: ['5 na 5', 'Do 13 rund', 'Dogrywka'],
  retake: ['4 na 4', 'Do 7 rund', '40 s na rundę'],
  survival: ['Do 4 osób', 'Fale bez końca', 'Szef co 5 fal'],
  perks: ['5 na 5', 'Do 7 rund', '15 ulepszeń'],
  wingman: ['2 na 2', 'Do 9 rund', 'Bombsite A'],
  duel: ['1 na 1', 'Do 9 rund', 'Bombsite A'],
  deathmatch: ['5 na 5', '10 minut', 'Odradzanie'],
  armsrace: ['4 na 4', '17 broni', 'Odradzanie'],
  training: ['Sam', 'Bez limitu', 'Ruchome cele'],
};
type FlagKey = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];

const KEYS: [string, [string[], string][]][] = [
  ['Ruch', [
    [['W', 'A', 'S', 'D'], 'Ruch'],
    [['Shift'], 'Cichy chód'],
    [['C', 'Ctrl'], 'Kucanie'],
    [['Spacja'], 'Skok'],
  ]],
  ['Walka', [
    [['LPM'], 'Strzał, cięcie nożem, rzut granatem'],
    [['PPM'], 'Luneta, tryb serii, pchnięcie, podrzut granatu'],
    [['R'], 'Przeładowanie (przytrzymaj: ciche, ale dwa razy wolniejsze)'],
    [['1', '2', '3'], 'Broń główna, pistolet, nóż i Zeus'],
    [['4', '5'], 'Granaty, bomba'],
    [['6', '7', '8'], 'Granat HE, flash, dymny'],
    [['9', '0'], 'Granat zapalający, pozorujący'],
    [['Q', 'Kółko'], 'Poprzednia broń, przewijanie'],
    [['F'], 'Obejrzyj broń'],
    [['G'], 'Wyrzuć broń albo granat'],
  ]],
  ['Mecz', [
    [['E'], 'Podłóż lub rozbrój bombę, podnieś broń'],
    [['E'], 'Po śmierci: przejmij oglądanego bota'],
    [['Enter'], 'Zakończ rozgrzewkę'],
    [['Z'], 'Rozkazy dla botów'],
    [['ŚPM'], 'Pokaż miejsce drużynie'],
    [['B'], 'Sklep: cyfra kategorii, potem przedmiotu'],
    [['F', 'R'], 'W sklepie: kup zestaw, powtórz zakup'],
    [['PPM'], 'W sklepie: zwróć zakup z tej rundy'],
    [['Tab'], 'Tabela wyników i cała mapa'],
    [['Y', 'U'], 'Czat: do wszystkich, do drużyny'],
    [['Esc'], 'Pauza'],
  ]],
];

const SECTIONS: [Section, string][] = [['game', 'Gra'], ['crosshair', 'Celownik'], ['video', 'Obraz'], ['audio', 'Dźwięk'], ['mouse', 'Mysz']];
const COLORS: [string, string][] = [['#32fa6e', 'Zielony'], ['#32fafa', 'Cyjan'], ['#fafa32', 'Żółty'], ['#fa3232', 'Czerwony'], ['#fa5af0', 'Różowy'], ['#ffffff', 'Biały']];
const STYLES: [CrosshairStyle, string][] = [['dynamic', 'Dynamiczny'], ['static', 'Statyczny'], ['split', 'Dzielony']];

const percent = (v: number): string => `${Math.round(v * 100)}%`;
const fixed = (d: number) => (v: number): string => v.toFixed(d);

export class Menu {
  readonly root = el('div', 'menu');
  private mode: 'main' | 'pause' = 'main';
  private tab: Tab = 'home';
  private readonly arsenal: ArsenalPage;
  private section: Section = 'game';
  private resumeBtn: HTMLButtonElement | null = null;
  private playBtn: HTMLButtonElement | null = null;
  private readonly lobby: Lobby;
  /** Ekran ekwipunku; tylko w menu głównym. */
  gear: Inventory | null = null;
  /** Liczba nieotwartych skrzynek przy zakładce ekwipunku. */
  private readonly unopened = el('i', 'm-count');

  constructor(
    private readonly store: SettingsStore,
    private readonly icons: WeaponIcons,
    private readonly act: MenuActions,
    private readonly net: NetClient,
    private readonly profile: Profile,
  ) {
    this.lobby = new Lobby(net, store, (t, c, fn) => this.btn(t, c, fn), () => this.act.resume());
    this.arsenal = new ArsenalPage(store, icons, {
      wire: (b, fn) => this.wire(b, fn),
      hold: (team, gun) => this.act.scene({ team, gun, x: 0.47, close: true }),
      paint: (gun) => {
        this.open('gear');
        this.gear?.showGun(gun);
      },
    });
  }

  get visible(): boolean {
    return this.root.classList.contains('on');
  }

  showMain(): void {
    this.mode = 'main';
    this.open('home');
  }
  showLobby(): void {
    this.mode = 'main';
    this.open('multi');
  }
  showCrates(): void {
    this.mode = 'main';
    this.open('gear');
    this.gear?.showCrates();
  }
  countCrates(): void {
    const n = this.profile.crates;
    this.unopened.textContent = String(n);
    this.unopened.title = 'Skrzynki do otwarcia';
    this.unopened.hidden = !n;
  }
  /** Stan sieci się zmienił: odświeżamy tylko to, co go pokazuje. */
  netChanged(): void {
    if (!this.visible) return;
    if (this.tab === 'multi') this.lobby.update();
    else if (this.tab === 'main' && this.mode === 'pause' && this.act.online() && this.pauseKey !== this.netKey()) this.render();
  }
  private pauseKey = '';
  private netKey(): string {
    return `${this.net.me?.side}|${this.net.retrying}`;
  }
  get chat(): Lobby['chat'] {
    return this.lobby.chat;
  }
  showPause(): void {
    this.mode = 'pause';
    this.open('main');
  }
  hide(): void {
    this.gear?.close();
    this.act.scene(null);
    this.root.classList.remove('on');
  }

  /** Przeglądarka blokuje ponowne przejęcie myszy tuż po ESC — pokazujemy to na przycisku. */
  setBusy(on: boolean): void {
    for (const [b, text] of [[this.resumeBtn, this.act.online() ? 'Graj' : 'Wznów'], [this.playBtn, 'Graj']] as const) {
      if (!b) continue;
      b.disabled = on;
      b.textContent = on ? 'Przejmuję mysz…' : text;
    }
  }

  private open(tab: Tab): void {
    this.tab = tab;
    this.net.watching = tab === 'multi';
    if (tab === 'multi') this.net.connect(this.store.data.name);
    this.root.className = `menu on ${this.mode} tab-${tab}`;
    if (tab !== 'home' && tab !== 'arsenal') this.act.scene(null);
    if (tab === 'arsenal') this.arsenal.open();
    this.render();
    if (tab === 'gear') this.gear?.open();
    else this.gear?.close();
  }

  private btn(text: string, cls: string, fn: () => void): HTMLButtonElement {
    const b = el('button', `btn ${cls}`, text);
    return this.wire(b, fn);
  }

  private wire<T extends HTMLButtonElement>(b: T, fn: () => void): T {
    b.type = 'button';
    b.addEventListener('click', () => {
      this.act.click();
      fn();
    });
    b.addEventListener('pointerenter', () => this.act.hover());
    return b;
  }

  private render(): void {
    this.resumeBtn = this.playBtn = null;
    const nav = el('nav');
    const main = this.mode === 'main';
    const items: [Tab, string][] = main
      ? [['gear', 'EKWIPUNEK'], ['arsenal', 'ZESTAW'], ['main', 'GRAJ'], ['multi', 'MULTIPLAYER'], ['profile', 'PROFIL']]
      : [['main', 'MECZ'], ['settings', 'USTAWIENIA'], ['controls', 'STEROWANIE']];
    for (const [id, label] of items) nav.append(this.btn(label, `tab${main && id === 'main' ? ' play' : ''}${this.tab === id ? ' on' : ''}`, () => this.open(id)));
    if (main) nav.querySelector('button')!.append(this.unopened);
    const icon = (id: Tab, art: string, label: string): HTMLButtonElement => {
      const b = this.wire(el('button', `m-icon${this.tab === id ? ' on' : ''}`, svg(art)), () => this.open(id));
      b.setAttribute('aria-label', label);
      b.title = label;
      return b;
    };
    this.countCrates();
    if (this.tab === 'multi') this.lobby.update();
    const page = this.tab === 'multi' ? this.lobby.root : this.tab === 'gear' && this.gear ? this.gear.root : this.tab === 'settings' ? this.settingsPage() : this.tab === 'controls' ? this.controlsPage() : this.tab === 'home' ? this.homePage() : this.tab === 'arsenal' ? this.arsenal.root : this.tab === 'profile' ? profilePage(this.profile, this.store.data.name, this.icons, this.btn('Wymaż pamięć', 'small', () => {
      this.profile.forget();
      this.render();
    })) : this.mode === 'main' ? this.mainPage() : this.pausePage();
    this.root.replaceChildren(
      el('header', 'm-top', el('div', 'm-left', main && el('div', 'm-icons', icon('home', ICON.home, 'Ekran startowy'), icon('settings', ICON.gear, 'Ustawienia'), icon('controls', ICON.keys, 'Sterowanie')), el('div', 'brand', el('i'), 'PIASKOWIEC')), nav, this.wire(el('button', 'm-user', levelBadge(this.profile.rank.level), el('span', '', this.store.data.name)), () => this.mode === 'main' && this.open('profile'))),
      page,
    );
  }

  // --- gra --------------------------------------------------------------------

  private homePage(): HTMLElement {
    const { team, arsenal, mode, map } = this.store.data;
    const side = sideOf(team);
    const guns = arsenal[side].rifles;
    this.act.scene({ team: side, gun: (['ak47', 'm4a4', 'm4a1s', 'awp'] as const).find((id) => guns.includes(id)) ?? guns[0], x: 0.5, close: false });
    this.playBtn = this.btn('Graj', 'go', () => this.act.play());
    return homePage(this.store, this.profile, {
      wire: (b, fn) => this.wire(b, fn), open: (tab) => this.open(tab), crates: () => this.showCrates(), go: this.playBtn, plan: this.act.plan(mapFor(mode, map)), redraw: () => this.render(),
    });
  }

  private mainPage(): HTMLElement {
    const s = this.store.data;
    const pick = <K extends keyof Settings>(key: K, value: Settings[K], b: HTMLButtonElement): HTMLButtonElement =>
      this.wire(b, () => {
        this.store.set(key, value);
        this.render();
      });
    const team = (id: Settings['team'], name: string, desc: string, art: HTMLElement, guns: WeaponId[]): HTMLElement =>
      pick('team', id, el('button', `team ${id === 'spec' ? 'watch' : id.toLowerCase()}${s.team === id ? ' on' : ''}`, art, el('strong', '', name), el('span', 'dim', desc), el('span', 'guns', ...guns.map((g) => weaponIcon(this.icons, g)))));
    const level = (id: Difficulty | null, b: HTMLButtonElement): HTMLButtonElement =>
      this.wire(b, () => {
        this.store.set('ranked', id === null);
        if (id) this.store.set('difficulty', id);
        this.render();
      });
    const fair = level(null, el('button', `level fair${s.ranked ? ' on' : ''}`, svg(ICON.target), el('strong', '', 'Dobrane'), el('span', 'dim', ratedMode(MODES[s.mode]) ? 'Na Twoim poziomie, liczą się do rangi' : 'Na Twoim poziomie')));
    const diffs = (Object.entries(DIFFICULTIES) as [Difficulty, (typeof DIFFICULTIES)['easy']][]).map(([id, d], i) =>
      level(id, el('button', `level${!s.ranked && s.difficulty === id ? ' on' : ''}`, el('span', 'rank', ...[0, 1, 2, 3].map((k) => el('i', k <= i ? 'on' : ''))), el('strong', '', d.label), el('span', 'dim', d.desc))));

    const mode = MODES[s.mode];
    const map = mapFor(s.mode, s.map);
    const shot = el('canvas');
    shot.width = shot.height = 640;
    shot.getContext('2d')!.drawImage(this.act.plan(map), 0, 0, 640, 640);
    const maps = mode.maps.length > 1 && el('div', 'seg map-pick', ...mode.maps.map((id) => pick('map', id, el('button', `btn small${id === map ? ' on' : ''}`, MAPS[id].name))));
    const modes = MODE_IDS.map((id) => pick('mode', id, el('button', `mode${s.mode === id ? ' on' : ''}`, svg(MODE_ICON[id]), el('strong', '', MODES[id].name), el('span', 'dim', MODES[id].desc))));
    this.playBtn = this.btn('Graj', 'go', () => this.act.play());
    return el('main', 'm-play',
      el('div', 'm-cols',
        el('section', 'map-card', el('div', 'map-art', shot), el('div', 'map-info', el('small', '', mode.name), el('strong', '', MAPS[map].name), el('span', 'tags', ...MODE_TAGS[s.mode].map((t) => el('span', '', t))), maps)),
        el('div', 'm-side',
          el('section', '', el('h3', '', 'Tryb gry'), el('div', 'modes', ...modes)),
          el('section', '', el('h3', '', 'Drużyna'), el('div', 'teams',
            team('CT', TEAM_NAME.CT, mode.waves ? 'Odpierasz fale razem z botami' : !mode.bomb ? 'Grasz w niebieskich' : map === 'arena' ? 'Broń bombsite\'u i rozbrajaj' : 'Broń bombsite\'ów i rozbrajaj', emblem('CT'), ['m4a4', 'awp']),
            seatsOf(s.mode, 'T') > 0 && team('T', TEAM_NAME.T, !mode.bomb ? 'Grasz w żółtych' : map === 'arena' ? 'Podłóż bombę na A' : 'Podłóż bombę na A lub B', emblem('T'), ['ak47', 'galil']),
            team('spec', 'Obserwator', 'Oglądaj mecz samych botów', svg(ICON.eye, 'emblem eye'), []))),
          el('section', '', el('h3', '', 'Poziom botów'), el('div', 'levels', fair, ...diffs)),
          el('section', 'quick', this.nickField(), this.slider('Czułość myszy', 'sensitivity', 0.2, 8, 0.05, fixed(2)))),
        ),
      el('footer', 'm-bottom', el('div', '', el('b', '', `${mode.name}, ${MAPS[map].name}`), el('span', '', s.team === 'spec' ? 'Obserwator' : TEAM_NAME[seatsOf(s.mode, s.team) ? s.team : 'CT']), el('span', '', s.ranked && s.team !== 'spec' ? 'Boty dobrane do rangi' : `Boty: ${DIFFICULTIES[s.difficulty].label}`)), this.playBtn));
  }

  private pausePage(): HTMLElement {
    const online = this.act.online();
    this.resumeBtn = this.btn(online ? 'Graj' : 'Wznów', 'go', () => this.act.resume());
    const m = this.act.match();
    this.pauseKey = this.netKey();
    const sides = el('div', 'seg pause-sides');
    if (online)
      for (const [id, name] of [['CT', 'CT'], ['T', 'T'], ['spec', 'Obserwator']] as [Side, string][])
        if (id === 'spec' || seatsOf(this.act.match().mode.id, id)) sides.append(this.btn(name, this.net.me?.side === id ? 'on' : '', () => this.net.side(id)));
    return el('main', 'm-pause',
      el('div', 'pause-col', el('h2', '', online ? 'Mecz trwa' : 'Gra wstrzymana'),
        online && el('p', 'dim', this.net.retrying ? 'Zerwane połączenie. Próbuję wrócić…' : `Pokój ${this.net.room?.code ?? ''}`),
        this.resumeBtn, online && sides,
        !online && this.profile.leaveCosts(m) && el('p', 'dim', 'Mecz liczy się do rangi, więc wyjście to przegrana.'),
        this.btn('Ustawienia', 'wide', () => this.open('settings')), this.btn(online ? 'Wyjdź z pokoju' : 'Zakończ mecz i wróć do menu', 'wide quit', () => this.act.quit())),
      el('div', 'board-panel', el('header', '', el('b', '', m.map.name), el('span', '', m.mode.respawn || m.mode.waves ? m.mode.name : `Do ${m.roundsToWin} wygranych`), !m.mode.respawn && el('span', 'right', `Runda ${m.round}`)), boardBody(m)));
  }

  private controlsPage(): HTMLElement {
    return el('main', 'm-panel', el('div', 'keys', ...KEYS.map(([title, list]) =>
      el('section', '', el('h3', '', title), ...list.map(([k, d]) => el('div', 'key-row', el('span', 'combo', ...k.map((x) => el('kbd', '', x))), el('span', '', d)))))),
      el('p', 'note', 'Ctrl + W zamyka kartę przeglądarki. W trybie pełnoekranowym gra blokuje ten skrót, a poza nim kucaj klawiszem C.'));
  }

  // --- pola -------------------------------------------------------------------

  private field(label: string, control: HTMLElement, note = ''): HTMLElement {
    return el('div', 'field', el('span', 'lbl', label, note && el('small', '', note)), el('div', 'ctl', control));
  }

  private nickField(): HTMLElement {
    const i = el('input', 'text');
    i.value = this.store.data.name;
    i.maxLength = 14;
    i.spellcheck = false;
    i.setAttribute('aria-label', 'Twój nick');
    i.addEventListener('input', () => {
      this.store.set('name', i.value.trim() || 'Gracz');
      this.net.rename(this.store.data.name);
      this.root.querySelector('.m-user span')!.textContent = this.store.data.name;
    });
    return this.field('Nick', i);
  }

  private slider(label: string, key: NumberKey, min: number, max: number, step: number, fmt: (v: number) => string, note = ''): HTMLElement {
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
    });
    return this.field(label, el('div', 'slide', i, out), note);
  }

  private toggle(label: string, key: FlagKey, note = ''): HTMLElement {
    const b = el('button', `switch${this.store.data[key] ? ' on' : ''}`, el('i'));
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-checked', String(this.store.data[key]));
    this.wire(b, () => {
      this.store.set(key, !this.store.data[key]);
      b.classList.toggle('on', this.store.data[key]);
      b.setAttribute('aria-checked', String(this.store.data[key]));
    });
    return this.field(label, b, note);
  }

  private choice<K extends keyof Settings>(label: string, key: K, list: [Settings[K], string][], note = ''): HTMLElement {
    const seg = el('div', 'seg');
    for (const [id, name] of list)
      seg.append(this.btn(name, this.store.data[key] === id ? 'on' : '', () => {
        this.store.set(key, id);
        this.render();
      }));
    return this.field(label, seg, note);
  }

  // --- ustawienia ---------------------------------------------------------------

  private settingsPage(): HTMLElement {
    const nav = el('nav', 'sub');
    for (const [id, label] of SECTIONS)
      nav.append(this.btn(label, `tab${this.section === id ? ' on' : ''}`, () => {
        this.section = id;
        this.render();
      }));
    const body = this.section === 'game' ? [
      this.nickField(),
      this.slider('Skala HUD-u', 'hudScale', 0.8, 1.2, 0.05, percent),
      this.choice<'hudColor'>('Barwa interfejsu', 'hudColor', [['team', 'Drużyny'], ['white', 'Biała'], ['green', 'Zielona'], ['amber', 'Bursztynowa'], ['blue', 'Niebieska'], ['pink', 'Różowa']], 'Zdrowie, amunicja, pieniądze i sklep.'),
      this.slider('Przybliżenie radaru', 'radarZoom', 0.6, 1.6, 0.05, percent),
      this.toggle('Obracaj radar z graczem', 'radarRotate'),
      this.toggle('Rozgrzewka i prezentacja drużyn', 'opening', 'Pół minuty z darmową bronią przed meczem i przerwa w połowie. Enter i Spacja je skracają.'),
      this.toggle('Ogień do swoich', 'friendlyFire', 'Jak w Premier: kula w kolegę zabiera 33% obrażeń, a jego śmierć kosztuje 300 $. Tryby Klasyczny i Skrzydłowi, solo.'),
      this.toggle('Boty z pamięcią', 'botMemory', 'Uczą się, gdzie zwykle stoisz, a jeden z nich zostaje Twoim rywalem.'),
      this.toggle('Powtórka najlepszej akcji', 'bestPlay', 'Po meczu, przed tabelą. Spacja ją pomija.'),
      this.toggle('Znacznik trafienia', 'hitmarker', 'Krzyżyk na celowniku po trafieniu. CS2 go nie pokazuje.'),
    ] : this.section === 'video' ? [
      this.choice<'quality'>('Jakość grafiki', 'quality', [['low', 'Niska'], ['medium', 'Średnia'], ['high', 'Wysoka']] as [Quality, string][]),
      this.slider('Pole widzenia', 'fov', 75, 105, 1, (v) => `${v}°`),
      this.slider('Pole widzenia broni', 'vmFov', 50, 62, 1, (v) => `${v}°`, 'Większa wartość odsuwa i zmniejsza broń.'),
      this.choice<'vmPos'>('Położenie broni', 'vmPos', [['desktop', 'Z boku'], ['couch', 'Bliżej środka'], ['classic', 'Klasyczne']]),
      this.choice<'hand'>('Ręka z bronią', 'hand', [['right', 'Prawa'], ['left', 'Lewa']], 'W grze zmienia ją klawisz H.'),
      this.choice<'upscale'>('Skalowanie obrazu', 'upscale', [['off', 'Wył.'], ['ultra', '77%'], ['quality', '67%'], ['balanced', '59%'], ['fast', '50%']] as [Upscale, string][], 'Jak FSR w CS2: gra rysuje mniejszy obraz i ostro go powiększa. Im mniej, tym więcej FPS.'),
      this.toggle('Pilnuj 60 FPS', 'dynRes', 'Obniża rozdzielczość, gdy karta nie nadąża.'),
      this.toggle('Pełny ekran w grze', 'fullscreen'),
      this.toggle('Licznik FPS', 'showFps'),
    ] : this.section === 'audio' ? [
      this.slider('Głośność', 'volume', 0, 1, 0.01, percent),
      this.slider('Muzyka w meczu', 'music', 0, 1, 0.01, percent, 'Zakupy, start i koniec rundy, bomba, odliczanie.'),
      this.slider('Muzyka w menu', 'menuMusic', 0, 1, 0.01, percent),
      this.toggle('Lektor', 'announcer', this.act.voice() ? 'Czyta wyniki rund i stan bomby.' : 'Potrzebuje polskiego głosu w Windows: Ustawienia, Czas i język, Mowa.'),
    ] : this.section === 'mouse' ? [
      this.slider('Czułość', 'sensitivity', 0.2, 8, 0.05, fixed(2), 'Ta sama skala co w CS2.'),
      this.slider('Czułość w lunecie', 'zoomSensitivity', 0.3, 2, 0.05, fixed(2)),
    ] : this.crosshairFields();
    return el('main', 'm-panel', nav, el('div', `fields${this.section === 'crosshair' ? ' two' : ''}`, ...body));
  }

  private crosshairFields(): HTMLElement[] {
    const s = this.store.data;
    const colors = el('div', 'swatches');
    for (const [c, name] of COLORS) {
      const b = this.btn('', `sw${s.xhColor === c ? ' on' : ''}`, () => {
        this.store.set('xhColor', c);
        this.render();
      });
      b.style.setProperty('--c', c);
      b.setAttribute('aria-label', name);
      b.title = name;
      colors.append(b);
    }
    const custom = el('input', `sw${COLORS.some(([c]) => c === s.xhColor) ? '' : ' on'}`);
    custom.type = 'color';
    custom.value = s.xhColor;
    custom.title = 'Własny kolor';
    custom.setAttribute('aria-label', 'Własny kolor');
    custom.addEventListener('input', () => this.store.set('xhColor', custom.value));
    custom.addEventListener('change', () => this.render());
    colors.append(custom);
    const reset = this.btn('Przywróć domyślny', 'small', () => {
      for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) if (k.startsWith('xh')) this.store.set(k, DEFAULTS[k]);
      this.render();
    });
    const apply = (look: CrosshairSettings): void => {
      for (const k of Object.keys(look) as (keyof CrosshairSettings)[]) this.store.set(k, look[k]);
      this.render();
    };
    const now = encodeCrosshair(s);
    const presets = el('div', 'xh-presets', ...PRESETS.map(({ name, look }) => {
      const cv = el('canvas');
      const dpr = window.devicePixelRatio || 1;
      cv.width = cv.height = Math.round(56 * dpr);
      drawCrosshair(cv.getContext('2d')!, cv.width, cv.height, look, 0, crosshairUnit(window.innerHeight, dpr));
      const b = el('button', `btn${encodeCrosshair(look) === now ? ' on' : ''}`, cv, el('span', '', name));
      return this.wire(b, () => apply(look));
    }));
    const code = el('input', 'text');
    code.value = now;
    code.spellcheck = false;
    code.setAttribute('aria-label', 'Kod celownika');
    code.addEventListener('focus', () => code.select());
    const load = (): void => {
      const look = decodeCrosshair(code.value);
      if (look) return apply(look);
      code.classList.add('bad');
      window.setTimeout(() => code.classList.remove('bad'), 900);
    };
    code.addEventListener('keydown', (e) => e.key === 'Enter' && load());
    const copy = this.btn('Kopiuj', 'small', () => void copyText(now).then((ok) => ok && (copy.textContent = 'Skopiowano')));
    return [
      el('div', 'xh-top', this.preview(), reset),
      presets,
      this.field('Kod celownika', el('div', 'xh-code', code, copy, this.btn('Wczytaj', 'small', load)), 'Wklej kod od kolegi i wczytaj.'),
      this.choice('Styl', 'xhStyle', STYLES),
      this.field('Kolor', colors),
      this.slider('Długość', 'xhLength', 0, 10, 0.5, fixed(1)),
      this.slider('Odstęp', 'xhGap', -5, 5, 0.5, fixed(1)),
      this.slider('Grubość', 'xhThickness', 0.5, 4, 0.5, fixed(1)),
      this.slider('Obrys', 'xhOutline', 0, 2, 0.5, fixed(1)),
      this.slider('Krycie', 'xhAlpha', 0.2, 1, 0.05, percent),
      ...(s.xhStyle === 'split' ? [this.slider('Próg podziału', 'xhSplit', 1, 16, 1, fixed(0))] : []),
      this.toggle('Kropka na środku', 'xhDot'),
      this.toggle('Kształt T', 'xhTee'),
      this.toggle('Podążaj za odrzutem', 'xhRecoil'),
      this.toggle('Linie do rzutu granatem', 'nadeLineup', 'Pojawiają się, gdy dłużej trzymasz odbezpieczony granat.'),
    ];
  }

  /** Podgląd w skali 1:1 z grą; style dynamiczne „oddychają” jak przy strzelaniu. */
  private preview(): HTMLElement {
    const cv = el('canvas', 'xh-preview');
    const dpr = window.devicePixelRatio || 1;
    const c = cv.getContext('2d')!;
    const unit = crosshairUnit(window.innerHeight, dpr);
    let last = '';
    const tick = (): void => {
      if (cv.isConnected && this.visible) requestAnimationFrame(tick);
      else if (last) return;
      if (!cv.clientWidth) return;
      // Bufor dokładnie pod rozmiar na ekranie: rozciągnięty pokazywałby większy celownik niż w grze.
      const w = Math.round(cv.clientWidth * dpr);
      if (cv.width !== w) {
        cv.width = w;
        cv.height = Math.round(cv.clientHeight * dpr);
        last = '';
      }
      const s = this.store.data;
      const wave = s.xhStyle === 'static' ? 0 : Math.round(Math.max(0, Math.sin(performance.now() / 420)) * 14 * dpr);
      const key = `${wave}|${s.xhStyle}${s.xhColor}${s.xhAlpha}|${s.xhLength}|${s.xhGap}|${s.xhThickness}|${s.xhOutline}|${s.xhDot}${s.xhTee}|${s.xhSplit}`;
      if (key === last) return;
      last = key;
      drawCrosshair(c, cv.width, cv.height, s, wave, unit);
    };
    // Pierwsza klatka dopiero po wstawieniu do dokumentu.
    requestAnimationFrame(tick);
    return cv;
  }
}
