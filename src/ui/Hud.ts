/** HUD w stylu CS2: składa pasek górny, radar, zdrowie, broń, listę zabójstw, komunikaty i nakładki ekranu. */
import { Vector3 } from 'three';
import { calloutAt, type MapDef, type Team } from '../map/MapData';
import { activeGun, blindness, shownName, type Combatant } from '../state/Combatant';
import { LADDER, raceWeapon } from '../state/Race';
import type { GameEvents } from '../state/Events';
import { BOMB_TIME, type Match } from '../state/Match';
import { GUNS, itemName, weaponName } from '../weapons/WeaponDefs';
import { avatar } from './Avatar';
import { Crosshair } from './Crosshair';
import { DamageLog } from './DamageLog';
import { ICON, el, plural, replay, setClass, setStyle, setText, svg } from './dom';
import { medalIcon } from './Medal';
import { MEDALS, type MedalId } from '../state/Medals';
import { keycap } from './Keycap';
import { KillCards } from './KillCards';
import { KillFeed } from './KillFeed';
import { BOSS_HP, FOES, waveOf } from '../state/Waves';
import { OfferPanel, perkIcons } from './OfferPanel';
import { PERKS, has } from '../state/Perks';
import { RoundEnd } from './RoundEnd';
import { RoundStory } from './RoundStory';
import { Radar } from './Radar';
import { ScopeOverlay } from './ScopeOverlay';
import type { HudColor, Settings } from './Settings';
import { TopBar } from './TopBar';
import { KNIVES, modelOf } from '../weapons/Skins';
import { causeIcon, weaponIcon } from './WeaponArt';
import type { WeaponIcons } from './WeaponIcons';
import { WeaponPanel } from './WeaponPanel';

/** Szerokość powidoku w pikselach: ma być lekko rozmyty, a kopiowanie tanie. */
const GHOST_W = 480;


/** Ile sekund po śmierci zostaje karta z podsumowaniem obrażeń. */
const DEATH_CARD_TIME = 6;
const HIT_DIR_MS = 1300;
/** Co ile ms przeliczyć, ile zdrowia zabrałby wybuch w miejscu gracza. */
const BLAST_MS = 200;

/** Barwy interfejsu; `team` bierze barwę strony: bursztyn u T, zieleń u CT. */
export const HUD_COLORS: Record<HudColor, string> = { team: '', white: '#f1f2f3', green: '#57e04c', amber: '#ecbd45', blue: '#8dc4ff', pink: '#ff9ad2' };

export interface HudView {
  /** Kogo oglądamy (gracz albo obserwowany bot). */
  target: Combatant | null;
  camYaw: number;
  camX: number;
  camZ: number;
  /** Promień rozrzutu w pikselach CSS. */
  spreadPx: number;
  /** Różnica między torem kul a środkiem ekranu w pikselach CSS. */
  recoilX: number;
  recoilY: number;
  /** Zawodnik pod celownikiem, jeśli naprawdę go widać. */
  aimed: Combatant | null;
  mode: 'play' | 'death' | 'spectate';
  /** Obserwowanie zza pleców: bez celownika. */
  chase: boolean;
  scoped: boolean;
  smokeInside: number;
  fps: number;
  /** Otwarty sklep: zostaje górny pasek i lista posiadanej broni. */
  buyOpen: boolean;
  /** Otwarta tabela wyników: radar pokazuje całą mapę. */
  board: boolean;
  /** Na wierzchu jest sklep, tabela albo pauza — komunikaty na środku by się z nimi nakładały. */
  covered: boolean;
}

interface HitDir {
  yaw: number;
  until: number;
}

/** Po ilu sekundach trzymania granatu pojawiają się linie do rzutu, jak w CS2. */
const LINEUP_DELAY = 1.5;

export class Hud {
  readonly root = el('div', 'hud');
  readonly radar: Radar;
  private readonly crosshair = new Crosshair();
  /** Długie linie do ustawiania rzutu, gdy gracz trzyma odbezpieczony granat. */
  private readonly lineup = el('div', 'lineup');
  private readonly topBar: TopBar;
  private readonly feed: KillFeed;
  private readonly arms: WeaponPanel;
  private readonly log = new DamageLog();

  private readonly place = el('span');
  private readonly money = el('b');
  private readonly moneyDelta = el('span', 'delta');
  private readonly buyTime = el('span');
  private readonly buyZone = el('span', 'zone', svg(ICON.cart), this.buyTime);
  private color = '';
  private lastMoney = -1;
  private moneyOf = -1;

  private readonly hp = el('b');
  private readonly hpBar = el('i');
  /** Część paska, którą zabrałby wybuch bomby w tym miejscu. */
  private readonly risk = el('i', 'risk');
  private riskAt = 0;
  private readonly hpBox = el('div', 'stat hp', svg(ICON.health), el('div', 'left', this.hp, el('div', 'bar', this.hpBar, this.risk)));
  private readonly armor = el('b');
  private readonly armorIco = el('span', 'swap', svg(ICON.armor, 'ico a'), svg(ICON.helmet, 'ico h'));
  private readonly armorBox = el('div', 'stat armor', this.armorIco, this.armor);

  private readonly phaseTitle = el('b');
  private readonly phaseText = el('span');
  private readonly phaseBuyTime = el('span');
  private readonly phaseBuy = el('span', 'phase-buy', keycap('buy'), 'Sklep', this.phaseBuyTime);
  private readonly phase = el('div', 'phase', this.phaseTitle, this.phaseText, this.phaseBuy);
  private readonly noticeIco = svg('', 'ico');
  private readonly noticeTitle = el('b');
  private readonly noticeSub = el('span');
  private readonly notice = el('div', 'notice', this.noticeIco, el('div', '', this.noticeTitle, this.noticeSub));
  private noticeUntil = 0;
  private readonly win = new RoundEnd();
  private readonly story = new RoundStory();

  private readonly hintKey = keycap('use');
  private readonly hintText = el('span');
  private readonly hint = el('div', 'hint', this.hintKey, this.hintText);
  private readonly progress = el('i');
  private readonly progressIco = el('span', 'swap', svg(ICON.bomb, 'ico a'), svg(ICON.kit, 'ico h'));
  private readonly progressLabel = el('span');
  private readonly progressTime = el('b');
  private readonly progressBox = el('div', 'progress', el('div', 'p-top', this.progressIco, this.progressLabel, this.progressTime), el('div', 'bar', this.progress));
  private readonly medalBox = el('div', 'medal');
  private readonly kills = new KillCards();

  /** Powidok po flashu: ostatni obraz sprzed błysku, który wyłania się z bieli i gaśnie razem z nią. */
  private readonly ghost = document.createElement('canvas');
  private readonly flash = el('div', 'flash', this.ghost);
  private readonly scope = new ScopeOverlay();
  private readonly smokeVeil = el('div', 'smoke-veil');
  private readonly hurtVeil = el('div', 'hurt-veil');
  private hurtLevel = 0;
  private readonly feats = el('div', 'feat-toast');
  private readonly aimName = el('div', 'aim-name');
  private aimKey = '';
  private readonly hitmark = el('div', 'hitmark', el('i'), el('i'), el('i'), el('i'));
  private readonly dirs: HitDir[] = [];
  /** Cztery łuki wokół celownika: góra, prawo, dół, lewo. */
  private readonly arcs = Array.from({ length: 4 }, () => el('div', 'hitdir'));

  private readonly specWho = el('div', 'spec-who');
  private readonly specHp = el('b');
  private readonly specBar = el('i');
  private readonly specHpBox = el('div', 'spec-hp', this.specHp, el('div', 'bar', this.specBar));
  private readonly specGun = el('div', 'spec-gun');
  private readonly specTake = el('span', 'take', keycap('use'), 'przejmij bota');
  private readonly specFast = el('span', '', keycap('jump'), 'przyspiesz ×3');
  /** Brak wieści z serwera w meczu sieciowym. */
  private readonly link = el('div', 'net-lost');
  readonly offer: OfferPanel;
  /** Atuty oglądanego zawodnika nad paskiem zdrowia. */
  private readonly perks = el('div', 'perks');
  private perkKey = '';
  /** Własne atuty z poprzedniej klatki: nowy bit oznacza świeży wybór. */
  private known = 0;
  /** Pasek zdrowia szefa fali. */
  private readonly bossBar = el('i');
  private readonly bossName = el('b');
  private readonly boss = el('div', 'boss', this.bossName, el('div', 'bar', this.bossBar));
  private readonly spec = el('div', 'spec', el('div', 'spec-card', this.specWho, this.specGun, this.specHpBox),
    el('div', 'spec-keys', el('kbd', '', 'LPM'), 'następny', el('kbd', '', 'PPM'), 'poprzedni', el('span', '', keycap('crouch'), 'zza pleców'), this.specTake, this.specFast));
  /** Odliczanie do powrotu w trybach z odradzaniem. */
  private readonly reborn = el('div', 'reborn');
  /** Wyścig zbrojeń: poziom i następna broń. */
  private readonly race = el('div', 'race');
  private raceKey = '';
  private specKey = '';
  private readonly deathCard = el('div', 'death-card');
  private diedAt = -100;
  private readonly fps = el('div', 'fps');

  private match: Match | null = null;
  /** Zawodnik, którym teraz steruje gracz (własny albo przejęty bot). */
  private get local(): Combatant | null {
    return this.match?.human ?? null;
  }
  private view: HudView | null = null;
  /** Czy gracz może sam zakończyć rozgrzewkę. */
  private starter = true;
  /** Bohater powtórki: jego trafienia i zabójstwa mają znaczniki jak własne. */
  private star: Combatant | null = null;

  constructor(
    private readonly map: MapDef,
    private readonly icons: WeaponIcons,
    private readonly settings: () => Settings,
  ) {
    this.topBar = new TopBar(icons);
    this.radar = new Radar(map);
    this.feed = new KillFeed(icons);
    this.arms = new WeaponPanel(icons);
    this.offer = new OfferPanel(icons);
    for (let i = 0; i < 4; i++) this.dirs.push({ yaw: 0, until: 0 });
    this.root.append(
      this.smokeVeil, this.flash, ...this.scope.nodes, this.hurtVeil, this.lineup, this.crosshair.canvas, this.feats, this.aimName, this.hitmark,
      ...this.arcs,
      this.topBar.root,
      el('div', 'left-top', el('div', 'place', this.place), this.radar.canvas),
      el('div', 'money', this.money, this.buyZone, this.moneyDelta),
      this.feed.root,
      this.phase, this.notice, this.win.root,
      this.hint, this.progressBox, this.kills.root, this.medalBox, this.deathCard, this.spec, this.reborn, this.race, this.offer.root, this.perks, this.boss, this.link,
      el('div', 'vitals', this.armorBox, this.hpBox),
      this.arms.ammo, this.arms.root,
      this.fps,
    );
    this.applySettings();
  }

  applySettings(): void {
    const s = this.settings();
    // Na korzeniu dokumentu, bo sklep leży poza HUD-em, a odsuwa się od górnego paska.
    document.documentElement.style.setProperty('--hud', String(s.hudScale));
    this.crosshair.invalidate();
  }

  /** Barwa liczb i sklepu. Stoi na korzeniu dokumentu, bo sklep leży poza HUD-em. */
  private tint(team: Team): void {
    const pick = this.settings().hudColor;
    const color = pick === 'team' ? (team === 'T' ? HUD_COLORS.amber : HUD_COLORS.green) : HUD_COLORS[pick];
    if (color === this.color) return;
    this.color = color;
    document.documentElement.style.setProperty('--hc', color);
  }

  // --- zdarzenia ------------------------------------------------------------

  /** Komunikat o łączu; pusty go chowa. */
  setLink(text: string): void {
    setText(this.link, text);
    setClass(this.link, 'on', text !== '');
  }

  bind(match: Match, online = false, star: Combatant | null = null, starter = true): void {
    this.star = star;
    this.starter = starter;
    setClass(this.root, 'replaying', star !== null);
    setClass(this.specFast, 'none', online);
    this.setLink('');
    this.match = match;
    this.feed.clear();
    this.arms.reset();
    this.radar.bind(match);
    this.lastMoney = -1;
    this.specKey = '';
    this.newRound(match);
    const bus = match.bus;
    bus.on('kill', (e) => this.onKill(e));
    bus.on('hurt', (e) => this.onHurt(e));
    if (match.rules.perks) {
      bus.on('hurt', ({ victim, attacker }) => {
        if (victim === this.local && attacker && victim.hp === 1 && has(victim, 'stand')) this.say('Ostatnia szansa', 'Przeżywasz z 1 punktem zdrowia', 2, 'alert', ICON.skull);
      });
    }
    bus.on('roundStart', () => this.newRound(match));
    bus.on('bombBeep', () => this.topBar.beep());
    bus.on('bombPlanted', (e) => this.say('Bomba podłożona', `Bombsite ${e.site} · ${BOMB_TIME} s do wybuchu`, 3.6, 'alert', ICON.bomb));
    bus.on('bombPicked', (e) => e.who === this.local && this.say('Masz bombę', this.map.siteIds.length > 1 ? 'Podłóż ją na bombsite A lub B' : 'Podłóż ją na bombsite A', 2.6, '', ICON.bomb));
    bus.on('bombDropped', (e) => {
      const me = this.local;
      if (me?.team === 'T' && me.alive) this.say('Bomba upuszczona', calloutAt(this.map, e.pos.x, e.pos.z), 2.4, '', ICON.bomb);
    });
    bus.on('roundEnd', (e) => this.onRoundEnd(e));
    if (match.rules.waves) {
      bus.on('roundLive', ({ round }) => {
        const { boss, count } = waveOf(round, match.config.difficulty);
        this.say(boss ? `Fala ${round}: nadchodzi Szef` : `Fala ${round}`, `${count} ${plural(count, 'wróg', 'wrogów', 'wrogów')}`, 2.6, boss ? 'alert' : '', ICON.skull);
      });
    }
    bus.on('takeOver', ({ who, bot }) => {
      if (bot === this.local || who === this.match?.me) this.say(`Grasz jako ${bot.name}`, 'Do końca rundy prowadzisz tego bota', 3, '', ICON.person);
    });
    bus.on('level', ({ who, level, up }) => {
      if (who !== this.local) return;
      const next = raceWeapon(level);
      this.say(up ? `Poziom ${level + 1}` : 'Spadasz o poziom', next === 'knife' ? 'Ostatni poziom: dobij kogoś nożem' : GUNS[next].name, 1.8, up ? '' : 'alert', up ? ICON.star : ICON.skull);
    });
  }

  /** Stan meczu przyszedł z serwera już po podpięciu: przelicz napisy i karty zawodników. */
  refresh(): void {
    if (this.match) this.newRound(this.match);
  }

  unbind(): void {
    this.match = null;
  }

  /** Wypełnia panele, które normalnie powstają dopiero w trakcie meczu, i zwraca funkcję, która je czyści. */
  rehearse(match: Match): () => void {
    const [attacker] = match.team('CT');
    const [victim] = match.team('T');
    const was = this.match;
    this.match = match;
    const kill = { victim, attacker, assist: match.team('CT')[1] ?? null, flashAssist: true, weapon: 'ak47', headshot: true, wallbang: true, throughSmoke: true, blind: true, dir: new Vector3(1, 0, 0) } as const;
    this.topBar.build(match);
    this.feed.add(kill, victim);
    this.showDeath(kill);
    for (let i = 0; i < 6; i++) this.kills.add(kill);
    this.log.add({ victim: attacker, attacker: victim, damage: 1, group: 'chest', armorHit: false, weapon: 'ak47' }, attacker);
    this.topBar.report(this.log);
    this.onRoundEnd({ winner: 'CT', reason: 'elimination', mvp: attacker });
    this.feat('', '');
    this.medal('ace');
    const clearOffer = this.offer.rehearse(attacker);
    return () => {
      clearOffer();
      this.win.hide();
      this.feats.replaceChildren();
      this.medalBox.replaceChildren();
      this.feed.clear();
      this.kills.clear();
      this.log.clear();
      this.deathCard.replaceChildren();
      this.diedAt = -100;
      this.match = was;
    };
  }

  private newRound(match: Match): void {
    this.topBar.build(match);
    // Zabójstwa z rozgrzewki nie należą do meczu.
    if (match.round <= 1) this.feed.clear();
    this.log.clear();
    this.kills.clear();
    this.riskAt = 0;
    this.diedAt = -100;
    this.hurtLevel = 0;
    this.noticeUntil = 0;
    this.win.hide();
    this.story.reset();
    setClass(this.race, 'on', match.mode.id === 'armsrace');
    setClass(this.boss, 'on', false);
    setClass(this.perks, 'on', match.mode.perks === true);
    if (match.round === 1) this.known = 0;
    setClass(this.root, 'no-money', match.mode.freeBuy || match.mode.noShop === true);
    if (match.phase === 'warmup') {
      setText(this.phaseTitle, 'Rozgrzewka');
      setText(this.phaseText, `Nic się nie liczy, broń jest za darmo${this.starter ? '. Enter zaczyna mecz' : ''}`);
      return;
    }
    if (match.mode.respawn > 0) {
      setText(this.phaseTitle, match.mode.name);
      setText(this.phaseText, match.mode.id === 'deathmatch' ? `Pierwsza drużyna z ${match.mode.target} zabójstwami wygrywa. Broń zmienisz w sklepie`
        : match.mode.id === 'armsrace' ? `Każde zabójstwo daje następną broń. Wygrywa ten, kto pierwszy zabije nożem na poziomie ${LADDER.length}` : 'Ćwicz odrzut i rzuty. Amunicja się nie kończy');
      return;
    }
    if (match.mode.waves) {
      const { boss, count } = waveOf(match.round, match.config.difficulty);
      setText(this.phaseTitle, `Fala ${match.round}`);
      setText(this.phaseText, boss ? `Szef z karabinem maszynowym i ${count - 1} jego ludzi. Zajmij dobrą pozycję`
        : match.round === 1 ? 'Kup broń w dowolnym miejscu i broń się razem z drużyną' : `Nadchodzi ${count} wrogów. Zdrowie i amunicja uzupełnione`);
      return;
    }
    const left = match.roundsToWin - Math.max(match.score.T, match.score.CT);
    const title = left === 1 ? 'Punkt meczowy' : match.round === match.mode.half ? 'Ostatnia runda połowy' : match.round === match.mode.half + 1 ? 'Zmiana stron' : `Runda ${match.round}`;
    const me = match.human;
    setText(this.phaseTitle, title);
    if (match.mode.id === 'retake') {
      const at = `Bomba tyka na ${match.bomb.site ?? 'A'}.`;
      setText(this.phaseText, !me ? `${at} CT ją odbijają` : me.team === 'T' ? `${at} Nie daj jej rozbroić` : `${at} Odbij bombsite i rozbrój ją`);
      return;
    }
    if (me?.offer.length && match.mode.perks) {
      setText(this.phaseText, 'Wybierz atut klawiszem 1, 2 lub 3. Zostaje z Tobą do końca meczu');
      return;
    }
    const two = match.map.siteIds.length > 1;
    const alone = match.mode.teamSize === 1;
    setText(this.phaseText, !me ? 'Tryb obserwatora'
      : me.arms.c4 ? `Masz bombę — podłóż ją na ${two ? 'A lub B' : 'A'}${alone ? ' albo zabij rywala' : ''}`
      : me.team === 'T' ? `Eskortuj bombę na bombsite ${two ? 'A lub B' : 'A'}` : two ? 'Broń bombsite\'ów A i B' : 'Broń bombsite\'u A');
  }

  private onKill(e: GameEvents['kill']): void {
    const rival = this.match?.rival ?? null;
    this.feed.add(e, this.local, rival);
    if (this.match) this.story.kill(this.match, e);
    const me = this.star ?? this.local;
    if (!me) return;
    if (e.victim === me) {
      if (!this.star) this.showDeath(e);
      // Bez rund wachlarz pokazuje serię od ostatniej śmierci.
      if (this.match!.mode.respawn > 0) {
        this.kills.clear();
        this.log.clear();
      }
    }
    else if (e.attacker === me && e.victim.team !== me.team) {
      this.mark('kill', e.headshot);
      this.kills.add(e, e.victim === rival);
    }
  }

  /** Imię pod celownikiem: swój z liczbą punktów życia, wróg samym imieniem. */
  private updateAim(c: Combatant | null): void {
    const mate = c !== null && this.local !== null && c.team === this.local.team;
    const key = c ? `${c.id}${mate ? c.hp : ''}` : '';
    if (key === this.aimKey) return;
    this.aimKey = key;
    setClass(this.aimName, 'on', c !== null);
    if (c) this.aimName.replaceChildren(el('b', c.team.toLowerCase(), shownName(c)), mate ? ` ${c.hp} HP` : '');
  }

  /** Znacznik trafienia; CS2 go nie ma, więc można go wyłączyć. */
  private mark(kind: 'hit' | 'kill', head: boolean): void {
    if (!this.settings().hitmarker) return;
    setClass(this.hitmark, 'kill', kind === 'kill');
    setClass(this.hitmark, 'head', head);
    replay(this.hitmark, [{ opacity: 0.9, transform: 'scale(1.3)' }, { opacity: 0.9, transform: 'scale(1)', offset: 0.5 }, { opacity: 0, transform: 'scale(1)' }], kind === 'kill' ? 380 : 180);
  }

  private showDeath(e: GameEvents['kill']): void {
    const a = e.attacker && e.attacker !== e.victim ? e.attacker : null;
    const w = e.weapon;
    const { me, him } = this.clash();
    const nemesis = a !== null && a === this.match?.rival;
    const head = a
      ? el('div', 'dc-head', avatar(a), el('div', 'dc-who', el('small', '', nemesis ? `Zabił cię rywal, w tym meczu ${me}:${him + 1}` : 'Zabił cię'), el('b', a.team.toLowerCase(), shownName(a))),
        el('div', 'dc-gun', causeIcon(this.icons, w, a), el('small', '', `${w === 'bomb' || w === 'fall' ? '' : w === 'knife' ? KNIVES[a.loadout.knife].name : weaponName(w)}${e.headshot ? ' · headshot' : ''}${e.wallbang ? ' · przez ścianę' : ''}`)),
        el('div', 'dc-hp', el('b', '', a.alive ? String(a.hp) : '0'), el('small', '', 'HP')))
      : el('div', 'dc-head', causeIcon(this.icons, w), el('div', 'dc-who', el('b', '', w === 'bomb' ? 'Zginąłeś w wybuchu bomby' : 'Zginąłeś')));
    this.deathCard.replaceChildren(head, a ? this.log.render(a) : '');
    this.diedAt = this.match!.now;
  }

  private onHurt(e: GameEvents['hurt']): void {
    if (this.local) this.log.add(e, this.local);
    const me = this.view?.target;
    if (!me) return;
    if (e.attacker === me && e.victim.team !== me.team && (me === this.local || me === this.star) && e.victim.hp > 0) this.mark('hit', e.group === 'head');
    if (e.victim !== me) return;
    this.hurtLevel = Math.min(1, this.hurtLevel + 0.2 + e.damage / 100);
    if (e.attacker && e.attacker !== me) {
      const dx = e.attacker.body.pos.x - me.body.pos.x;
      const dz = e.attacker.body.pos.z - me.body.pos.z;
      const d = this.dirs.reduce((a, b) => (b.until < a.until ? b : a));
      d.yaw = Math.atan2(-dx, -dz);
      d.until = performance.now() + HIT_DIR_MS;
    }
  }

  private onRoundEnd(e: GameEvents['roundEnd']): void {
    this.win.show(this.match!, e, this.story.tell(this.match!, e));
    this.topBar.report(this.log);
    this.noticeUntil = 0;
  }

  /** Bilans z rywalem sprzed bieżącego zdarzenia: profil liczy zabójstwo dopiero po HUD-zie. */
  clash: () => { me: number; him: number } = () => ({ me: 0, him: 0 });

  /** Zdobyte osiągnięcie: wjeżdża z prawej i samo znika. */
  feat(name: string, desc: string, label = 'Osiągnięcie', icon: string = ICON.star): void {
    const box = el('div', '', svg(icon), el('div', '', el('small', '', label), el('b', '', name), el('span', '', desc)));
    this.feats.append(box);
    const a = box.animate([
      { opacity: 0, transform: 'translateX(4em)' }, { opacity: 1, transform: 'none', offset: 0.05 }, { opacity: 1, transform: 'none', offset: 0.93 }, { opacity: 0, transform: 'none' },
    ], { duration: 5500, easing: 'ease-out' });
    a.onfinish = () => box.remove();
  }

  /** Medal za serię nad żetonami zabójstw. Nowy zastępuje poprzedni. */
  medal(id: MedalId): void {
    const { name, tier } = MEDALS[id];
    this.medalBox.className = `medal t${tier}`;
    this.medalBox.replaceChildren(el('i', 'ring'), medalIcon(id), el('b', '', name));
    replay(this.medalBox, [
      { opacity: 0, transform: 'translateX(-50%) scale(1.9)' }, { opacity: 1, transform: 'translateX(-50%) scale(1)', offset: 0.07, easing: 'linear' },
      { opacity: 1, transform: 'translateX(-50%) scale(1)', offset: 0.85 }, { opacity: 0, transform: 'translateX(-50%) scale(0.94)' },
    ], 1500 + tier * 250, 'cubic-bezier(0.2, 1.3, 0.4, 1)');
    if (tier >= 4) replay(this.medalBox.firstElementChild as HTMLElement, [{ opacity: 0.9, transform: 'scale(0.4)' }, { opacity: 0, transform: 'scale(2.6)' }], 650);
  }

  /** Krótki komunikat pod górnym paskiem. */
  say(title: string, sub: string, sec: number, cls: string, icon: string = ICON.cart): void {
    this.noticeIco.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>`;
    setText(this.noticeTitle, title);
    setText(this.noticeSub, sub);
    setClass(this.notice, 'alert', cls === 'alert');
    this.noticeUntil = performance.now() + sec * 1000;
  }

  // --- odświeżanie co klatkę --------------------------------------------------

  update(v: HudView, dt: number): void {
    const m = this.match;
    if (!m) return;
    this.view = v;
    const s = this.settings();
    const c = v.target;
    const real = performance.now();
    const live = c !== null && c.alive && v.mode !== 'death';

    this.tint((c ?? this.local)?.team ?? 'CT');
    this.topBar.update(m, c);
    // Gdy cała drużyna padła, kamera stoi przy bombie, a radar nadal pokazuje wiedzę drużyny gracza.
    const eye = c ?? this.local;
    if (eye) {
      this.radar.draw(m, eye, { x: v.camX, z: v.camZ, yaw: v.camYaw, zoom: s.radarZoom, rotate: s.radarRotate, allSeeing: !this.local, full: v.board });
      setText(this.place, calloutAt(this.map, v.camX, v.camZ));
    }
    setClass(this.root, 'full-map', v.board);
    setClass(this.root, 'no-body', !live);
    setClass(this.root, 'covered', v.covered);
    setClass(this.root, 'buying', v.buyOpen);
    if (v.buyOpen) this.topBar.updateBuy();
    if (c && live) {
      this.updateVitals(m, c, real);
      this.arms.update(c, real);
    }
    this.updateMoney(m, this.local ?? c);
    this.updateActions(m, live ? c : null);
    this.updateMessages(m, v, real);
    this.updateOverlays(m, v, live ? c : null, dt, real);

    // Snajperki bez lunety nie mają celownika — jak w CS.
    const gun = c ? activeGun(c) : null;
    const sniper = gun !== null && GUNS[gun.id].kind === 'sniper';
    this.crosshair.update(s, v.spreadPx, live && !v.chase && !v.scoped && !sniper && !v.buyOpen && !v.board, dt);
    const lining = s.nadeLineup && live && c.arms.nadeState === 1 && m.now - c.arms.nadePullAt > LINEUP_DELAY;
    setClass(this.lineup, 'on', lining);
    if (lining) setStyle(this.lineup, 'color', s.xhColor);
    setStyle(this.crosshair.canvas, 'transform', s.xhRecoil && live ? `translate(-50%,-50%) translate(${v.recoilX.toFixed(1)}px,${v.recoilY.toFixed(1)}px)` : 'translate(-50%,-50%)');

    this.updateSpectator(v, c);
    this.updateMode(m, v);
    this.offer.update(m, this.local, v.buyOpen);
    if (m.mode.perks) this.updatePerks(c);
    this.updateAim(v.covered ? null : v.aimed);
    setClass(this.fps, 'on', s.showFps);
    if (s.showFps) setText(this.fps, `${Math.round(v.fps)} FPS`);
  }

  private updatePerks(c: Combatant | null): void {
    const key = c ? `${c.id}:${c.perks}` : '';
    if (key !== this.perkKey) {
      this.perkKey = key;
      this.perks.replaceChildren(...(c ? perkIcons(c) : []));
    }
    const mine = this.local?.perks ?? 0;
    if (mine === this.known) return;
    // Kilka nowych naraz to dołączenie w trakcie meczu albo przejęcie bota, nie wybór karty.
    const fresh = PERKS.filter((_, i) => mine & ~this.known & (1 << i));
    if (fresh.length === 1) this.say(fresh[0].name, fresh[0].desc, 2.6, '', ICON.star);
    this.known = mine;
  }

  private updateVitals(m: Match, c: Combatant, real: number): void {
    if (real >= this.riskAt) {
      this.riskAt = real + BLAST_MS;
      const hurt = m.bomb.state === 'planted' ? Math.min(c.hp, m.blastHurt(c)) : 0;
      setClass(this.hpBox, 'risky', hurt > 0);
      setClass(this.hpBox, 'doom', hurt > 0 && hurt >= c.hp);
      if (hurt > 0) setStyle(this.risk, 'transform', `translateX(${((100 * (c.hp - hurt)) / c.maxHp).toFixed(1)}%) scaleX(${(hurt / c.maxHp).toFixed(3)})`);
    }
    setText(this.hp, String(c.hp));
    setStyle(this.hpBar, 'transform', `scaleX(${c.hp / c.maxHp})`);
    setClass(this.hpBox, 'low', c.hp <= 25);
    setText(this.armor, String(c.armor));
    setClass(this.armorIco, 'alt', c.helmet);
    setClass(this.armorBox, 'off', c.armor === 0);
  }

  private updateMoney(m: Match, c: Combatant | null): void {
    const own = c !== null && c === this.local;
    if (!c) return setText(this.money, '');
    // W ciele bota nagrody i tak trafiają na własne konto gracza.
    const { money } = own ? (c.pilot ?? c) : c;
    if (this.moneyOf !== c.id) this.lastMoney = -1;
    this.moneyOf = c.id;
    if (own && this.lastMoney >= 0 && money !== this.lastMoney) {
      const d = money - this.lastMoney;
      setText(this.moneyDelta, `${d > 0 ? '+' : '−'}$${Math.abs(d)}`);
      setClass(this.moneyDelta, 'down', d < 0);
      replay(this.moneyDelta, [
        { opacity: 0, transform: 'translateY(0.5em)' }, { opacity: 1, transform: 'none', offset: 0.1 }, { opacity: 1, transform: 'none', offset: 0.8 }, { opacity: 0, transform: 'none' },
      ], 2800);
    }
    this.lastMoney = money;
    setText(this.money, `$${money}`);
    const buy = own && m.canBuy(c);
    setClass(this.buyZone, 'on', buy);
    if (buy) {
      setText(this.phaseBuyTime, Number.isFinite(m.buyTimeLeft) ? `${Math.ceil(m.buyTimeLeft)} s` : '');
      const t = Number.isFinite(m.buyTimeLeft) ? `${Math.ceil(m.buyTimeLeft)} s` : 'Sklep';
      setText(this.buyTime, t);
    }
    setClass(this.phaseBuy, 'on', buy);
  }

  /** Podpowiedzi pod klawisz E oraz pasek podkładania i rozbrajania. */
  private updateActions(m: Match, c: Combatant | null): void {
    let hint = '';
    let part = 0;
    let total = 0;
    if (c) {
      if (c.planting > 0) {
        total = m.plantTime(c);
        part = c.planting / total;
        setText(this.progressLabel, 'Podkładanie bomby');
      } else if (c.defusing > 0) {
        total = m.defuseTime(c);
        part = c.defusing / total;
        setText(this.progressLabel, c.kit ? 'Rozbrajanie z zestawem' : 'Rozbrajanie bez zestawu');
      } else if (c === this.local) {
        const drop = m.dropInReach(c);
        if (m.canDefuse(c)) hint = `Rozbrój bombę · ${m.defuseTime(c).toFixed(0)} s`;
        else if (m.canPlant(c)) hint = 'Podłóż bombę';
        else if (drop >= 0) hint = `Podnieś ${itemName(m.drops[drop].item, c.team)}`;
      }
      setClass(this.progressIco, 'alt', c.defusing > 0);
    }
    if (hint) setText(this.hintText, hint);
    setClass(this.hint, 'on', hint !== '');
    setClass(this.hint, 'high', c?.arms.active === 'c4');
    setClass(this.progressBox, 'on', part > 0);
    if (part > 0) {
      setStyle(this.progress, 'transform', `scaleX(${Math.min(1, part).toFixed(3)})`);
      setText(this.progressTime, `${Math.max(0, total * (1 - part)).toFixed(1)} s`);
    }
  }

  private updateMessages(m: Match, v: HudView, real: number): void {
    const notice = real < this.noticeUntil;
    setClass(this.notice, 'on', notice);
    setClass(this.phase, 'on', (m.phase === 'freeze' || m.phase === 'warmup') && !notice);
    const since = m.now - this.diedAt;
    setClass(this.deathCard, 'on', since < DEATH_CARD_TIME && v.mode !== 'play');
  }

  /** Zapamiętuje obraz z chwili błysku. Wołać zaraz po narysowaniu klatki, bo później bufor płótna jest pusty. */
  burnIn(view: HTMLCanvasElement): void {
    const g = this.ghost.getContext('2d');
    if (!g || !view.width) return;
    if (this.ghost.width !== GHOST_W) {
      this.ghost.width = GHOST_W;
      this.ghost.height = Math.round((GHOST_W * 9) / 16);
    }
    g.drawImage(view, 0, 0, this.ghost.width, this.ghost.height);
  }

  private updateOverlays(m: Match, v: HudView, c: Combatant | null, dt: number, real: number): void {
    const blind = c ? blindness(c, m.now) : 0;
    setStyle(this.flash, 'opacity', blind.toFixed(3));
    setStyle(this.ghost, 'opacity', (blind > 0 && blind < 1 ? Math.min(0.34, (1 - blind) * 1.2) : 0).toFixed(2));
    this.scope.update(v.scoped, c, v.recoilX, v.recoilY, v.spreadPx, dt);
    setStyle(this.smokeVeil, 'opacity', (v.smokeInside * 0.96).toFixed(2));
    this.hurtLevel = Math.max(0, this.hurtLevel - dt * 1.8);
    setStyle(this.hurtVeil, 'opacity', Math.max(c && c.hp <= 25 ? 0.16 : 0, this.hurtLevel * 0.75).toFixed(2));
    this.arcs.forEach((arc, i) => {
      let k = 0;
      for (const d of this.dirs) {
        const left = (d.until - real) / HIT_DIR_MS;
        // Kąt od kierunku patrzenia do strzelca, zgodnie z ruchem wskazówek zegara.
        if (left > 0) k = Math.max(k, Math.min(1, left * 1.8) * Math.max(0, Math.cos(v.camYaw - d.yaw - (i * Math.PI) / 2)) ** 1.5);
      }
      setStyle(arc, 'opacity', k.toFixed(2));
    });
  }

  private updateMode(m: Match, v: HudView): void {
    const me = this.local;
    const waits = me !== null && !me.alive && me.respawnAt > 0 && v.mode !== 'play' && (m.phase === 'live' || m.phase === 'warmup');
    setClass(this.reborn, 'on', waits);
    if (waits) setText(this.reborn, `Wracasz za ${Math.max(0, me.respawnAt - m.now).toFixed(1).replace('.', ',')} s`);
    if (m.mode.waves) {
      const boss = m.combatants.find((x) => x.team === 'T' && x.alive && x.maxHp >= BOSS_HP);
      setClass(this.boss, 'on', boss !== undefined && !v.buyOpen);
      if (boss) {
        setText(this.bossName, FOES.boss.name);
        setStyle(this.bossBar, 'transform', `scaleX(${(boss.hp / boss.maxHp).toFixed(3)})`);
      }
    }
    if (m.mode.id !== 'armsrace') return;
    const c = v.target ?? me;
    const lead = Math.max(0, ...m.combatants.map((x) => x.level));
    const key = c ? `${c.id}:${c.level}:${lead}` : '';
    if (key === this.raceKey) return;
    this.raceKey = key;
    if (!c) return this.race.replaceChildren();
    const next = c.level + 1 < LADDER.length ? raceWeapon(c.level + 1) : null;
    this.race.replaceChildren(
      el('div', 'race-top', el('b', '', `Poziom ${Math.min(c.level + 1, LADDER.length)}`), el('span', '', `z ${LADDER.length}`), el('span', 'lead', `Lider: ${Math.min(lead + 1, LADDER.length)}`)),
      el('div', 'race-bar', ...LADDER.map((_, i) => el('i', i < c.level ? 'done' : i === c.level ? 'now' : ''))),
      el('div', 'race-next', next ? 'Następna' : 'Ostatni poziom', ...(next ? [weaponIcon(this.icons, next)] : [])));
  }

  private updateSpectator(v: HudView, c: Combatant | null): void {
    const on = v.mode === 'spectate';
    setClass(this.spec, 'on', on);
    setClass(this.root, 'watching', on);
    if (!on) return;
    const me = this.local;
    setClass(this.specTake, 'none', !(me && c && this.match?.canTakeOver(me, c)));
    const a = c?.arms.active;
    const key = c ? `${c.id}${c.team}|${a}|${c.stats.kills}|${c.stats.deaths}|${c.stats.assists}|${c.roundKills}` : '-';
    if (key !== this.specKey) {
      this.specKey = key;
      for (const t of ['T', 'CT'] as Team[]) setClass(this.spec, t.toLowerCase(), c?.team === t);
      const k = c?.stats;
      this.specWho.replaceChildren(...(c && k
        ? [avatar(c), el('div', '', el('small', '', 'Obserwujesz'), el('b', c.team.toLowerCase(), shownName(c)), el('span', 'kda', `${k.kills} / ${k.deaths} / ${k.assists}`))]
        : [svg(ICON.eye), el('div', '', el('b', '', 'Nikt z drużyny nie żyje'), el('span', 'kda', 'Kamera przy bombie'))]));
      this.specGun.replaceChildren(...(c && a ? [weaponIcon(this.icons, modelOf(a, c.loadout)), el('small', '', a === 'knife' ? KNIVES[c.loadout.knife].name : weaponName(a))] : []));
    }
    setClass(this.specHpBox, 'none', c === null);
    if (!c) return;
    setText(this.specHp, String(c.hp));
    setStyle(this.specBar, 'transform', `scaleX(${c.hp / c.maxHp})`);
    setClass(this.specHpBox, 'low', c.hp <= 25);
  }
}
