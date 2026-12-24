/** Czat: w lobby stałe okno, w grze lewy dolny róg, który znika po chwili. */
import type { ChatLine, NetClient } from '../net/NetClient';
import { ICON, el, setClass, svg } from './dom';

const FADE_MS = 9000;
const MAX_LINES = 60;

export class Chat {
  readonly root: HTMLElement;
  private readonly lines = el('div', 'chat-lines');
  private readonly input = el('input', 'text');
  private readonly label = el('span', 'chat-to');
  private team = false;
  private code = '';
  /** Zamknięcie pola w grze: oddaje klawiaturę sterowaniu. */
  onClose: () => void = () => {};

  constructor(private readonly net: NetClient, private readonly kind: 'room' | 'game') {
    this.input.maxLength = 120;
    this.input.spellcheck = false;
    this.input.autocomplete = 'off';
    this.input.placeholder = kind === 'room' ? 'Napisz do pokoju' : '';
    this.input.setAttribute('aria-label', 'Wiadomość');
    this.root = el('div', `chat chat-${kind}`, this.lines, el('div', 'chat-in', this.label, this.input));
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        this.net.write(this.input.value, this.team);
        this.input.value = '';
        if (kind === 'game') this.close();
      } else if (e.key === 'Escape' && kind === 'game') this.close();
    });
    this.input.addEventListener('blur', () => kind === 'game' && this.close());
  }

  get open(): boolean {
    return this.root.classList.contains('open');
  }

  show(team: boolean): void {
    this.team = team;
    this.label.textContent = team ? 'Do drużyny:' : 'Do wszystkich:';
    this.input.value = '';
    setClass(this.root, 'open', true);
    this.input.focus();
  }

  close(): void {
    if (!this.open) return;
    setClass(this.root, 'open', false);
    this.input.blur();
    this.onClose();
  }

  add(l: ChatLine): void {
    const who = el('b', l.side === 'spec' ? 'dim' : l.side.toLowerCase(), l.from);
    const line = el('p', '', l.team && el('span', 'dim', '[drużyna] '), who, `: ${l.text}`);
    this.lines.append(line);
    while (this.lines.childElementCount > MAX_LINES) this.lines.firstElementChild!.remove();
    this.lines.scrollTop = this.lines.scrollHeight;
    if (this.kind === 'game') window.setTimeout(() => line.classList.add('old'), FADE_MS);
  }

  /** Meldunek przez radio, w tym samym miejscu co czat. */
  radio(name: string, team: string, text: string): void {
    const line = el('p', 'radio', el('b', team, name), `: ${text}`);
    this.lines.append(line);
    while (this.lines.childElementCount > MAX_LINES) this.lines.firstElementChild!.remove();
    window.setTimeout(() => line.classList.add('old'), FADE_MS * 0.6);
  }

  /** Rywal z przeciwnej drużyny zaczepia gracza. */
  rival(name: string, team: string, text: string): void {
    const line = el('p', 'rival', svg(ICON.duel), el('b', team, name), `: ${text}`);
    this.lines.append(line);
    while (this.lines.childElementCount > MAX_LINES) this.lines.firstElementChild!.remove();
    window.setTimeout(() => line.classList.add('old'), FADE_MS * 0.8);
  }

  /** Inny pokój to inna rozmowa. */
  update(): void {
    const code = this.net.room?.code ?? '';
    if (code === this.code) return;
    this.code = code;
    this.lines.replaceChildren();
  }
}
