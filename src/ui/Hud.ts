/** HUD w stylu CS: wynik, czas, radar, zdrowie, amunicja, killfeed, komunikaty i nakładki (flash, luneta, trafienia). */
import { calloutAt, type MapDef, type Team } from '../map/MapData';
import { activeGun, blindness, ownedWeapons, type Combatant } from '../state/Combatant';
import type { GameEvents, RoundEndReason } from '../state/Events';
import { BOMB_TIME, HALF, PLANT_TIME, type Match } from '../state/Match';
import { GUNS, NADES, isGun, isNade, slotOf, weaponName, type WeaponId } from '../weapons/WeaponDefs';
import { Crosshair } from './Crosshair';
import { ICON, el, setClass, setStyle, setText, svg } from './dom';
import { Radar } from './Radar';
import type { Settings } from './Settings';
import type { WeaponIcons } from './WeaponIcons';

export const TEAM_NAME: Record<Team, string> = { T: 'Terroryści', CT: 'Antyterroryści' };
export const REASON: Record<RoundEndReason, string> = {
  elimination: 'Przeciwnicy wyeliminowani', bomb: 'Bomba wybuchła', defuse: 'Bomba rozbrojona', time: 'Czas minął',
};

export interface HudView {
  /** Kogo oglądamy (gracz albo obserwowany bot). */
  target: Combatant | null;
  camYaw: number;
  camX: number;
  camZ: number;
  /** Promień rozrzutu w pikselach CSS. */
  spreadPx: number;
  mode: 'play' | 'death' | 'spectate';
  scoped: boolean;
  smokeInside: number;
  fps: number;
  buyOpen: boolean;
  /** Na wierzchu jest sklep, tabela albo pauza — komunikaty na środku by się z nimi nakładały. */
  covered: boolean;
}

interface Pip {
  root: HTMLElement;
  bar: HTMLElement;
  name: HTMLElement;
  bomb: HTMLElement;
}

interface HitDir {
  el: HTMLElement;
  yaw: number;
  until: number;
}

export class Hud {
  readonly root = el('div', 'hud');
  readonly radar: Radar;
  private readonly crosshair = new Crosshair();
  private readonly settings: () => Settings;

  private readonly scoreT = el('b');
  private readonly scoreCT = el('b');
  private readonly timer = el('div', 'timer');
  private readonly timerSub = el('div', 'timer-sub');
  private readonly pipsBox = { T: el('div', 'pips t'), CT: el('div', 'pips ct') };
  private pips: Pip[] = [];
  private readonly place = el('div', 'place');
  private readonly money = el('div', 'money');
  private readonly moneyDelta = el('div', 'money-delta');
  private readonly buyHint = el('div', 'buy-hint');
  private readonly hp = el('b');
  private readonly hpBar = el('i');
  private readonly hpBox = el('div', 'stat hp', svg(ICON.health), this.hp, el('div', 'bar', this.hpBar));
  private readonly armor = el('b');
  private readonly armorIco = el('span', 'swap', svg(ICON.armor, 'ico a'), svg(ICON.helmet, 'ico h'));
  private readonly armorBox = el('div', 'stat armor', this.armorIco, this.armor);
  private readonly kitIco = svg(ICON.kit, 'ico kit');
  private readonly ammoMag = el('b');
  private readonly ammoRes = el('span');
  private readonly ammoBox = el('div', 'ammo', this.ammoMag, this.ammoRes);
  private readonly weaponLabel = el('div', 'weapon-name');
  private readonly inv = el('div', 'inv');
  private invKey = '';
  private readonly feed = el('div', 'feed');
  private readonly notice = el('div', 'notice');
  private noticeUntil = 0;
  private readonly banner = el('div', 'banner');
  private readonly hint = el('div', 'hint');
  private readonly progress = el('i');
  private readonly progressLabel = el('span');
  private readonly progressBox = el('div', 'progress', this.progressLabel, el('div', 'bar', this.progress));
  private readonly flash = el('div', 'flash');
  private readonly scope = el('div', 'scope', el('div', 'lens'), el('div', 'line h'), el('div', 'line v'));
  private readonly smokeVeil = el('div', 'smoke-veil');
  private readonly hurtVeil = el('div', 'hurt-veil');
  private hurtLevel = 0;
  private readonly hitmark = el('div', 'hitmark', el('i'), el('i'), el('i'), el('i'));
  private readonly dirs: HitDir[] = [];
  private readonly spec = el('div', 'spec');
  private readonly fps = el('div', 'fps');
  private readonly deathCard = el('div', 'death-card');
  private lastMoney = -1;
  private match: Match | null = null;
  private local: Combatant | null = null;
  private view: HudView | null = null;

  constructor(
    private readonly map: MapDef,
    private readonly icons: WeaponIcons,
    settings: () => Settings,
  ) {
    this.settings = settings;
    this.radar = new Radar(map);
    for (let i = 0; i < 5; i++) {
      const e = el('div', 'hitdir');
      this.dirs.push({ el: e, yaw: 0, until: 0 });
    }
    this.root.append(
      this.smokeVeil, this.flash, this.scope, this.hurtVeil, this.crosshair.canvas, this.hitmark,
      ...this.dirs.map((d) => d.el),
      el('div', 'top', this.pipsBox.T, el('div', 'score t', this.scoreT), el('div', 'clock', this.timer, this.timerSub), el('div', 'score ct', this.scoreCT), this.pipsBox.CT),
      el('div', 'left-top', this.radar.canvas, this.place, el('div', 'money-row', this.money, this.moneyDelta), this.buyHint),
      this.feed,
      this.banner, this.notice, this.hint, this.progressBox, this.deathCard, this.spec,
      el('div', 'left-bottom', this.hpBox, this.armorBox, this.kitIco),
      el('div', 'right-bottom', this.inv, this.weaponLabel, this.ammoBox),
      this.fps,
    );
  }

  // --- zdarzenia ------------------------------------------------------------

  bind(match: Match): void {
    this.match = match;
    this.local = match.human;
    this.feed.replaceChildren();
    this.banner.className = 'banner';
    this.notice.className = 'notice';
    this.deathCard.className = 'death-card';
    this.invKey = '';
    this.lastMoney = -1;
    this.hurtLevel = 0;
    this.buildPips(match);
    const bus = match.bus;
    bus.on('kill', (e) => this.onKill(e));
    bus.on('hurt', (e) => this.onHurt(e));
    bus.on('halfTime', () => this.buildPips(match));
    bus.on('roundStart', (e) => {
      this.buildPips(match);
      this.banner.className = 'banner';
      this.deathCard.className = 'death-card';
      this.hurtLevel = 0;
      const max = Math.max(match.score.T, match.score.CT);
      const last = e.round === HALF ? 'Ostatnia runda połowy' : max === match.roundsToWin - 1 ? 'Punkt meczowy' : `Runda ${e.round}`;
      const role = match.human?.arms.c4 ? 'Masz bombę — podłóż ją na A lub B' : match.human ? (match.human.team === 'T' ? 'Eskortuj bombę na bombsite' : 'Broń bombsite\'ów A i B') : 'Tryb obserwatora';
      this.say(last, role, 4.5, '');
    });
    bus.on('bombPlanted', (e) => this.say('Bomba podłożona', `Bombsite ${e.site} · ${BOMB_TIME} s do wybuchu`, 3.6, 'alert'));
    bus.on('bombPicked', (e) => e.who === this.local && this.say('Masz bombę', 'Podłóż ją na bombsite A lub B', 2.6, ''));
    bus.on('bombDropped', () => this.local?.team === 'T' && this.local.alive && this.say('Bomba upuszczona', 'Podnieś ją, wchodząc na nią', 2.4, ''));
    bus.on('roundEnd', (e) => this.onRoundEnd(e));
    bus.on('kill', (e) => {
      const me = this.local;
      if (!me?.alive || e.victim.team !== me.team || match.phase !== 'live') return;
      const foes = match.aliveCount(me.team === 'T' ? 'CT' : 'T');
      if (match.aliveCount(me.team) === 1 && foes > 0) this.say(`1 na ${foes}`, 'Zostałeś sam', 2.6, 'alert');
    });
  }

  unbind(): void {
    this.match = null;
    this.local = null;
  }

  private buildPips(match: Match): void {
    this.pips = [];
    for (const t of ['T', 'CT'] as Team[]) {
      const box = this.pipsBox[t];
      box.replaceChildren();
      const list = match.team(t);
      if (t === 'T') list.reverse();
      for (const c of list) {
        const name = el('span', '', c.name.slice(0, 2).toUpperCase());
        const bar = el('i');
        const bomb = svg(ICON.bomb, 'ico c4');
        const root = el('div', c.human ? 'pip me' : 'pip', name, el('div', 'bar', bar), bomb);
        root.title = c.name;
        box.append(root);
        this.pips[c.id] = { root, bar, name, bomb };
      }
    }
  }

  private weaponIcon(id: WeaponId, cls: string): HTMLElement {
    const i = this.icons[id];
    const e = el('span', cls);
    e.style.setProperty('--m', `url(${i.mask})`);
    e.style.aspectRatio = String(i.ratio);
    return e;
  }

  private onKill(e: GameEvents['kill']): void {
    const row = el('div', 'kill');
    const nm = (c: Combatant): HTMLElement => el('span', `n ${c.team.toLowerCase()}`, c.name);
    if (e.blind) row.append(svg(ICON.blind));
    if (e.attacker && e.attacker !== e.victim) {
      row.append(nm(e.attacker));
      if (e.assist) row.append(el('span', 'plus', '+'), nm(e.assist));
    }
    const w = e.weapon;
    if (w === 'bomb') row.append(svg(ICON.bomb));
    else if (w === 'fall') row.append(svg(ICON.fall));
    else row.append(this.weaponIcon(w, 'wico'));
    if (e.throughSmoke) row.append(svg(ICON.smoke));
    if (e.wallbang) row.append(svg(ICON.wall));
    if (e.headshot) row.append(svg(ICON.head, 'ico hs'));
    row.append(nm(e.victim));
    const me = this.local;
    if (me && (e.attacker === me || e.assist === me)) row.classList.add('mine');
    if (me && e.victim === me) row.classList.add('lost');
    this.feed.append(row);
    while (this.feed.children.length > 6) this.feed.firstChild!.remove();
    window.setTimeout(() => row.classList.add('out'), 5600);
    window.setTimeout(() => row.remove(), 6100);

    if (me && e.victim === me) this.showDeath(e);
    if (me && e.attacker === me && e.victim !== me) {
      this.hitmark.classList.remove('hit', 'kill', 'head');
      void this.hitmark.offsetWidth;
      this.hitmark.classList.add('hit', 'kill');
      if (e.headshot) this.hitmark.classList.add('head');
    }
  }

  private showDeath(e: GameEvents['kill']): void {
    const m = this.match!;
    const card = this.deathCard;
    card.replaceChildren();
    const a = e.attacker;
    if (a && a !== e.victim) {
      card.append(
        el('div', 'dc-head', 'Zabił cię ', el('b', a.team.toLowerCase(), a.name)),
        el('div', 'dc-row', e.weapon === 'bomb' || e.weapon === 'fall' ? '' : this.weaponIcon(e.weapon, 'wico'), el('span', '', `${e.weapon === 'bomb' || e.weapon === 'fall' ? '' : weaponName(e.weapon)}${e.headshot ? ' · headshot' : ''}`), el('span', 'dc-hp', `${a.hp} HP`)),
      );
    } else card.append(el('div', 'dc-head', e.weapon === 'bomb' ? 'Zginąłeś w wybuchu bomby' : 'Zginąłeś'));
    const me = e.victim;
    const given: string[] = [];
    for (const c of m.combatants) {
      const d = c.damageFrom.get(me.id);
      if (d && c.team !== me.team) given.push(`${c.name}: ${d}`);
    }
    card.append(el('div', 'dc-sub', given.length ? `Zadałeś — ${given.join(', ')}` : 'Nie zadałeś obrażeń w tej rundzie'));
    card.className = 'death-card on';
  }

  private onHurt(e: GameEvents['hurt']): void {
    const me = this.view?.target;
    if (!me) return;
    if (e.attacker === me && e.victim !== me) {
      this.hitmark.classList.remove('hit', 'kill', 'head');
      void this.hitmark.offsetWidth;
      this.hitmark.classList.add('hit');
      if (e.group === 'head') this.hitmark.classList.add('head');
    }
    if (e.victim !== me) return;
    this.hurtLevel = Math.min(1, this.hurtLevel + 0.25 + e.damage / 90);
    if (e.attacker && e.attacker !== me) {
      const dx = e.attacker.body.pos.x - me.body.pos.x;
      const dz = e.attacker.body.pos.z - me.body.pos.z;
      const d = this.dirs.reduce((a, b) => (b.until < a.until ? b : a));
      d.yaw = Math.atan2(-dx, -dz);
      d.until = performance.now() + 1300;
    }
  }

  private onRoundEnd(e: GameEvents['roundEnd']): void {
    const t = e.winner;
    const m = this.match!;
    const mine = m.human ? (m.human.team === t ? 'Runda wygrana' : 'Runda przegrana') : `${TEAM_NAME[t]} wygrywają`;
    this.banner.replaceChildren(
      el('div', 'b-title', mine),
      el('div', 'b-sub', `${REASON[e.reason]} · ${m.score.T} : ${m.score.CT}`),
      e.mvp ? el('div', 'b-mvp', svg(ICON.star), ` MVP: ${e.mvp.name}${e.reason === 'bomb' ? ' — podłożona bomba' : e.reason === 'defuse' ? ' — rozbrojenie' : ` — ${e.mvp.roundKills} ${plural(e.mvp.roundKills, 'zabójstwo', 'zabójstwa', 'zabójstw')}`}`) : '',
    );
    this.banner.className = `banner on ${t.toLowerCase()}`;
    this.notice.className = 'notice';
  }

  /** Komunikat na środku ekranu. */
  say(title: string, sub: string, sec: number, cls: string): void {
    this.notice.replaceChildren(el('div', 'n-title', title), el('div', 'n-sub', sub));
    this.notice.className = `notice on ${cls}`;
    this.noticeUntil = performance.now() + sec * 1000;
  }

  // --- odświeżanie co klatkę --------------------------------------------------

  update(v: HudView, dt: number): void {
    const m = this.match;
    if (!m) return;
    this.view = v;
    const s = this.settings();
    const c = v.target;
    const now = m.now;
    const real = performance.now();

    // Zegar i wynik
    setText(this.scoreT, String(m.score.T));
    setText(this.scoreCT, String(m.score.CT));
    const planted = m.bomb.state === 'planted';
    const left = m.phase === 'live' && !planted ? m.timeLeft : m.phase === 'freeze' ? m.timeLeft : 0;
    if (planted) setText(this.timer, '');
    else setText(this.timer, m.phase === 'over' ? '0:00' : `${Math.floor(Math.ceil(left) / 60)}:${String(Math.ceil(left) % 60).padStart(2, '0')}`);
    setClass(this.timer, 'low', m.phase === 'live' && !planted && left < 11);
    setClass(this.timer, 'planted', planted);
    setText(this.timerSub, m.phase === 'freeze' ? 'Zakupy' : `Runda ${m.round}`);
    for (const o of m.combatants) {
      const p = this.pips[o.id];
      if (!p) continue;
      setClass(p.root, 'dead', !o.alive);
      setClass(p.root, 'seen', o === c);
      setStyle(p.bar, 'transform', `scaleX(${o.hp / 100})`);
      setClass(p.bomb, 'on', o.arms.c4 && (!this.local || this.local.team === 'T'));
    }

    // Radar i miejsce
    if (c) {
      this.radar.draw(m, c, v.camX, v.camZ, v.camYaw, !this.local);
      setText(this.place, calloutAt(this.map, v.camX, v.camZ));
    }

    const live = c !== null && c.alive && v.mode !== 'death';
    setClass(this.root, 'no-body', !live);
    if (c && live) {
      setText(this.hp, String(c.hp));
      setStyle(this.hpBar, 'transform', `scaleX(${c.hp / 100})`);
      setClass(this.hpBox, 'low', c.hp <= 25);
      setText(this.armor, String(c.armor));
      setClass(this.armorIco, 'helm', c.helmet);
      setClass(this.armorBox, 'off', c.armor === 0);
      setClass(this.kitIco, 'on', c.kit);
      this.updateWeapon(c);
    }
    this.updateMoney(this.local ?? c);
    const canBuy = this.local !== null && m.canBuy(this.local);
    setClass(this.buyHint, 'on', canBuy && !v.buyOpen);
    if (canBuy) setText(this.buyHint, `B — sklep · ${Math.ceil(m.buyTimeLeft)} s`);

    // Podpowiedzi i postęp
    let hint = '';
    if (live && c && c === this.local) {
      const drop = m.dropInReach(c);
      if (c.planting > 0 || c.defusing > 0) hint = '';
      else if (m.canDefuse(c)) hint = `E — rozbrój bombę (${m.defuseTime(c)} s)`;
      else if (m.canPlant(c)) hint = 'E — podłóż bombę';
      else if (drop >= 0) hint = `E — podnieś ${GUNS[m.drops[drop].gun.id].name}`;
      else if (planted && c.team === 'CT' && m.phase === 'live') hint = '';
    }
    setText(this.hint, hint);
    setClass(this.hint, 'on', hint !== '');
    let pr = 0;
    if (c && live) {
      if (c.planting > 0) {
        pr = c.planting / PLANT_TIME;
        setText(this.progressLabel, 'Podkładanie bomby');
      } else if (c.defusing > 0) {
        pr = c.defusing / m.defuseTime(c);
        setText(this.progressLabel, c.kit ? 'Rozbrajanie z zestawem' : 'Rozbrajanie');
      }
    }
    setClass(this.progressBox, 'on', pr > 0);
    setStyle(this.progress, 'transform', `scaleX(${pr.toFixed(3)})`);
    setClass(this.root, 'covered', v.covered);
    if (real > this.noticeUntil) setClass(this.notice, 'on', false);
    else setClass(this.notice, 'on', true);

    // Nakładki
    const blind = c && live ? blindness(c, now) : 0;
    setStyle(this.flash, 'opacity', blind.toFixed(3));
    setClass(this.scope, 'on', v.scoped);
    setStyle(this.smokeVeil, 'opacity', (v.smokeInside * 0.96).toFixed(2));
    this.hurtLevel = Math.max(0, this.hurtLevel - dt * 1.6);
    const low = c && live && c.hp <= 25 ? 0.28 : 0;
    setStyle(this.hurtVeil, 'opacity', Math.max(low, this.hurtLevel * 0.85).toFixed(2));
    for (const d of this.dirs) {
      const k = (d.until - real) / 1300;
      setStyle(d.el, 'opacity', k > 0 ? Math.min(1, k * 1.8).toFixed(2) : '0');
      if (k > 0) setStyle(d.el, 'transform', `rotate(${(v.camYaw - d.yaw).toFixed(3)}rad)`);
    }

    // Celownik: AWP bez lunety go nie ma.
    const gun = c ? activeGun(c) : null;
    const sniper = gun !== null && GUNS[gun.id].kind === 'sniper';
    this.crosshair.update(s, s.chDynamic ? v.spreadPx : Math.min(2, v.spreadPx), live && !v.scoped && !sniper && !v.buyOpen, dt);

    setClass(this.spec, 'on', v.mode === 'spectate');
    if (v.mode === 'spectate') {
      const txt = c ? `Obserwujesz: ${c.name}` : 'Kamera swobodna';
      if (this.spec.dataset.k !== txt) {
        this.spec.dataset.k = txt;
        this.spec.replaceChildren(el('b', c ? c.team.toLowerCase() : '', txt), el('span', '', 'LPM / PPM — zmień zawodnika · przytrzymaj Spację — przyspiesz ×3'));
      }
    }
    if (v.mode !== 'death') setClass(this.deathCard, 'fade', this.deathCard.classList.contains('on') && v.mode === 'spectate');
    else setClass(this.deathCard, 'fade', false);
    setClass(this.fps, 'on', s.showFps);
    if (s.showFps) setText(this.fps, `${Math.round(v.fps)} FPS`);
  }

  private updateMoney(c: Combatant | null): void {
    if (!c) return setText(this.money, '');
    if (this.lastMoney >= 0 && c.money !== this.lastMoney && c === this.local) {
      const d = c.money - this.lastMoney;
      this.moneyDelta.textContent = `${d > 0 ? '+' : '−'}$${Math.abs(d)}`;
      this.moneyDelta.className = 'money-delta';
      void this.moneyDelta.offsetWidth;
      this.moneyDelta.className = `money-delta on ${d > 0 ? 'up' : 'down'}`;
    }
    this.lastMoney = c.money;
    setText(this.money, `$${c.money}`);
  }

  private updateWeapon(c: Combatant): void {
    const a = c.arms;
    const g = activeGun(c);
    setClass(this.ammoBox, 'on', g !== null);
    if (g) {
      const def = GUNS[g.id];
      setText(this.ammoMag, String(g.ammo));
      setText(this.ammoRes, ` / ${g.reserve}`);
      setClass(this.ammoBox, 'low', g.ammo <= Math.ceil(def.mag * 0.2));
      setClass(this.ammoBox, 'reload', a.reloadEnd > 0);
    }
    const label = isNade(a.active) ? `${NADES[a.active].name}` : weaponName(a.active);
    setText(this.weaponLabel, a.reloadEnd > 0 ? 'Przeładowanie…' : label);
    const list = ownedWeapons(a);
    const key = `${c.id}|${a.active}|${list.join()}|${a.nades.flash}`;
    if (key === this.invKey) return;
    this.invKey = key;
    this.inv.replaceChildren();
    const slotKey = { primary: '1', secondary: '2', knife: '3', nade: '4', c4: '5' } as const;
    for (const id of list) {
      const row = el('div', id === a.active ? 'slot on' : 'slot');
      const n = isGun(id) || !isNade(id) ? 1 : a.nades[id];
      row.append(this.weaponIcon(id, 'wico'), n > 1 ? el('em', '', `×${n}`) : '', el('kbd', '', slotKey[slotOf(id)]));
      this.inv.append(row);
    }
  }
}

export function plural(n: number, one: string, few: string, many: string): string {
  if (n === 1) return one;
  const d = n % 10;
  const h = n % 100;
  return d >= 2 && d <= 4 && (h < 12 || h > 14) ? few : many;
}
