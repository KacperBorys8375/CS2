/** Ekran MULTIPLAYER: lista pokoi, zakładanie, dołączanie kodem i lobby z drużynami. */
import { DIFFICULTIES, type Difficulty } from '../ai/Difficulty';
import type { NetClient } from '../net/NetClient';
import type { RoomPlayer, Side } from '../net/messages';
import { MAPS, type MapId } from '../map/MapData';
import { MODES, NET_MODES, mapFor, seatsOf, type ModeId } from '../state/Modes';
import { TEAM_NAME, emblem } from './Avatar';
import { Chat } from './Chat';
import { ICON, copyText, el, plural, setClass, setText, svg } from './dom';
import type { SettingsStore } from './Settings';

type Btn = (text: string, cls: string, fn: () => void) => HTMLButtonElement;

/** Link do pokoju: adres strony albo — na komputerze z serwerem — jego adres w sieci lokalnej. */
export function inviteUrl(net: NetClient): string {
  const u = new URL(net.links?.[0] ?? document.baseURI, document.baseURI);
  u.hash = '';
  u.search = `?pokoj=${net.room?.code ?? ''}`;
  return u.href;
}

export class Lobby {
  readonly root = el('main', 'm-multi');
  private readonly status = el('div', 'mp-status');
  private readonly browse = el('div', 'mp-browse');
  private readonly rooms = el('div', 'mp-rooms');
  private readonly modes = el('div', 'mode-pick');
  private readonly maps = el('div', 'seg');
  private readonly levels = el('div', 'seg');
  private readonly access = el('div', 'seg');
  private readonly room = el('div', 'mp-room');
  private readonly head = el('div', 'mp-head');
  private readonly teams = el('div', 'mp-teams');
  private readonly foot = el('footer', 'm-bottom');
  private readonly notes = [el('p', 'mp-error'), el('p', 'mp-error')];
  private readonly pings = new Map<number, HTMLElement>();
  readonly chat: Chat;
  private open = true;
  private readonly keys = new Map<HTMLElement, string>();

  constructor(
    private readonly net: NetClient,
    private readonly store: SettingsStore,
    private readonly btn: Btn,
    private readonly rejoin: () => void,
  ) {
    this.chat = new Chat(net, 'room');
    const code = el('input', 'text code');
    code.maxLength = 4;
    code.placeholder = 'KOD';
    code.spellcheck = false;
    code.autocomplete = 'off';
    code.setAttribute('aria-label', 'Kod pokoju');
    const enter = (): void => {
      if (code.value.trim().length === 4) this.net.join(code.value.trim().toUpperCase());
      else code.focus();
    };
    code.addEventListener('input', () => (code.value = code.value.toUpperCase().replace(/[^A-Z0-9]/g, '')));
    code.addEventListener('keydown', (e) => e.key === 'Enter' && enter());
    this.browse.append(
      el('section', 'mp-list', el('h3', '', 'Otwarte pokoje'), this.rooms),
      el('div', 'mp-side',
        el('section', 'mp-card', el('h3', '', 'Nowy pokój'),
          el('span', 'lbl', 'Tryb gry'), this.modes, this.maps,
          el('span', 'lbl', 'Poziom botów na wolnych miejscach'), this.levels,
          el('span', 'lbl', 'Kto może wejść'), this.access,
          btn('Załóż pokój', 'go', () => this.net.create({ difficulty: this.store.data.difficulty, open: this.open, mode: this.mode, map: this.map }))),
        el('section', 'mp-card', el('h3', '', 'Dołącz kodem'), el('div', 'mp-join', code, btn('Dołącz', '', enter)), this.notes[0])));
    this.room.append(this.head, this.teams, this.chat.root, this.notes[1]);
    this.root.append(this.status, this.browse, this.room, this.foot);
  }

  /** Strzelnica istnieje tylko w grze lokalnej, więc w sieci zastępuje ją tryb klasyczny. */
  private get mode(): ModeId {
    const { mode } = this.store.data;
    return NET_MODES.includes(mode) ? mode : 'classic';
  }
  private get map(): MapId {
    return mapFor(this.mode, this.store.data.map);
  }

  private modeButtons(now: ModeId, set: (id: ModeId) => void, locked: boolean): HTMLButtonElement[] {
    return NET_MODES.map((id) => {
      const b = this.btn(MODES[id].name, `small${id === now ? ' on' : ''}`, () => set(id));
      b.title = MODES[id].desc;
      b.disabled = locked;
      return b;
    });
  }
  private mapButtons(mode: ModeId, now: MapId, set: (id: MapId) => void, locked: boolean): HTMLButtonElement[] {
    const { maps } = MODES[mode];
    return maps.length < 2 ? [] : maps.map((id) => {
      const b = this.btn(MAPS[id].name, `small${id === now ? ' on' : ''}`, () => set(id));
      b.disabled = locked;
      return b;
    });
  }

  /** Przebudowuje fragment tylko wtedy, gdy zmieniły się jego dane — inaczej pole czatu gubiłoby kursor. */
  private section(box: HTMLElement, data: unknown, build: () => (Node | string)[]): void {
    const key = JSON.stringify(data);
    if (this.keys.get(box) === key) return;
    this.keys.set(box, key);
    box.replaceChildren(...build());
  }

  update(): void {
    const { net } = this;
    const { room } = net;
    const view = room ? 'room' : net.status === 'on' ? 'browse' : 'status';
    for (const [v, e] of [['status', this.status], ['browse', this.browse], ['room', this.room]] as const) setClass(e, 'on', v === view);
    setClass(this.foot, 'on', view === 'room');
    for (const n of this.notes) setText(n, net.error);
    if (view === 'status') this.drawStatus();
    else if (view === 'browse') this.drawBrowse();
    else this.drawRoom();
    this.chat.update();
  }

  private drawStatus(): void {
    const { status, error, retrying } = this.net;
    this.section(this.status, [status, error, retrying], () =>
      status === 'failed'
        ? [el('strong', '', error || 'Serwer gry nie odpowiada'),
          el('p', '', 'Mecze sieciowe potrzebują serwera. Uruchamia go razem z grą polecenie ', el('code', '', 'npm run dev'), ' albo ', el('code', '', 'npm start'), '.'),
          this.btn('Spróbuj ponownie', '', () => this.net.connect(this.store.data.name))]
        : [el('strong', '', retrying ? 'Wracam do pokoju…' : 'Łączę z serwerem…')]);
  }

  private drawBrowse(): void {
    const d = this.store.data.difficulty;
    this.section(this.modes, this.mode, () => this.modeButtons(this.mode, (id) => {
      this.store.set('mode', id);
      this.update();
    }, false));
    this.section(this.maps, [this.mode, this.map], () => this.mapButtons(this.mode, this.map, (id) => {
      this.store.set('map', id);
      this.update();
    }, false));
    this.section(this.levels, d, () => (Object.keys(DIFFICULTIES) as Difficulty[]).map((id) => this.btn(DIFFICULTIES[id].label, id === d ? 'on' : '', () => {
      this.store.set('difficulty', id);
      this.update();
    })));
    this.section(this.access, this.open, () => ([[true, 'Każdy'], [false, 'Tylko z kodem']] as const).map(([v, t]) => this.btn(t, v === this.open ? 'on' : '', () => {
      this.open = v;
      this.update();
    })));
    this.section(this.rooms, this.net.rooms, () => this.net.rooms.length
      ? this.net.rooms.map((r) => {
        const b = this.btn('', 'mp-row', () => this.net.join(r.code));
        b.append(
          el('b', '', `Pokój ${r.host}`),
          el('span', 'dim', `${MODES[r.mode].name}, boty: ${DIFFICULTIES[r.difficulty].label.toLowerCase()}`),
          el('span', '', r.playing ? el('span', '', el('b', 'ct', String(r.score.CT)), ' : ', el('b', 't', String(r.score.T))) : 'W lobby'),
          el('span', 'mp-count', svg(ICON.person), `${r.players}/${r.max}`));
        return b;
      })
      : [el('p', 'dim', 'Nikt jeszcze nie gra. Załóż pokój i wyślij znajomym link.')]);
  }

  private drawRoom(): void {
    const { net } = this;
    const r = net.room!;
    const me = net.me;
    const host = me?.host ?? false;
    this.section(this.head, [r.code, r.difficulty, r.mode, r.map, r.open, r.playing, host, net.links], () => {
      const url = inviteUrl(net);
      const copy = this.btn('Kopiuj link', 'small', () => void copyText(url).then((ok) => {
        copy.textContent = ok ? 'Skopiowano' : url;
        window.setTimeout(() => (copy.textContent = 'Kopiuj link'), ok ? 1600 : 8000);
      }));
      const seg = <T,>(list: [T, string][], now: T, set: (v: T) => void, locked: boolean): HTMLElement =>
        el('div', 'seg', ...list.map(([v, t]) => {
          const b = this.btn(t, `small${v === now ? ' on' : ''}`, () => set(v));
          b.disabled = locked;
          return b;
        }));
      return [
        el('div', 'mp-code', el('small', '', 'Kod pokoju'), el('b', '', r.code)),
        el('div', 'mp-invite', copy, el('small', 'dim', net.links?.length === 0
          ? 'Serwer słucha tylko na tym komputerze. Żeby wpuścić innych, uruchom go poleceniem: npm run dev -- --host'
          : url)),
        el('div', 'mp-opts',
          el('div', 'mode-pick', ...this.modeButtons(r.mode, (mode) => net.configure({ mode, map: mapFor(mode, r.map) }), !host || r.playing)),
          MODES[r.mode].maps.length > 1 && el('div', 'seg', ...this.mapButtons(r.mode, r.map, (map) => net.configure({ map }), !host || r.playing)),
          seg((Object.keys(DIFFICULTIES) as Difficulty[]).map((d): [Difficulty, string] => [d, DIFFICULTIES[d].label]), r.difficulty, (difficulty) => net.configure({ difficulty }), !host || r.playing),
          seg([[true, 'Otwarty'], [false, 'Tylko z kodem']], r.open, (open) => net.configure({ open }), !host)),
      ];
    });
    this.section(this.teams, [r.mode, ...r.players.map((p) => [p.id, p.name, p.side, p.host])], () => {
      this.pings.clear();
      return (['CT', 'T', 'spec'] as Side[]).filter((s) => s === 'spec' || seatsOf(r.mode, s) > 0).map((s) => this.column(s, r.players.filter((p) => p.side === s), me));
    });
    for (const p of r.players) {
      const e = this.pings.get(p.id);
      if (e) setText(e, p.ping ? `${p.ping} ms` : '');
    }
    this.section(this.foot, [host, r.playing, r.mode, r.map, r.players.filter((p) => p.side !== 'spec').length], () => {
      const people = r.players.filter((p) => p.side !== 'spec').length;
      const bots = seatsOf(r.mode, 'CT') + seatsOf(r.mode, 'T') - people;
      const go = r.playing ? this.btn('Wróć do gry', 'go', this.rejoin) : this.btn(host ? 'Zacznij mecz' : 'Czekamy na gospodarza', 'go', () => net.start());
      go.disabled = !r.playing && !host;
      return [
        el('div', '', el('b', '', `${MODES[r.mode].name}, ${MAPS[r.map].name}`), el('span', '', `${people} ${plural(people, 'gracz', 'graczy', 'graczy')}, ${bots} ${plural(bots, 'bot', 'boty', 'botów')}`)),
        el('div', 'mp-actions', this.btn('Wyjdź z pokoju', '', () => net.leave()), go),
      ];
    });
  }

  private column(side: Side, list: RoomPlayer[], me: RoomPlayer | undefined): HTMLElement {
    const free = side === 'spec' ? 0 : Math.max(0, seatsOf(this.net.room!.mode, side) - list.length);
    const col = el('section', `mp-team mp-${side.toLowerCase()}`,
      el('header', '', side === 'spec' ? svg(ICON.eye, 'emblem eye') : emblem(side), el('b', '', side === 'spec' ? 'Obserwatorzy' : TEAM_NAME[side])),
      ...list.map((p) => {
        const ping = el('small');
        this.pings.set(p.id, ping);
        return el('div', `mp-player${p === me ? ' me' : ''}`, p.host ? svg(ICON.star) : el('span', 'ico'), el('span', 'nick', p.name), ping);
      }),
      ...Array.from({ length: free }, () => el('div', 'mp-player bot', el('span', 'ico'), 'Bot')));
    if (me && me.side !== side && (side === 'spec' || free > 0)) col.append(this.btn(side === 'spec' ? 'Oglądaj' : 'Dołącz', 'small', () => this.net.side(side)));
    return col;
  }
}
