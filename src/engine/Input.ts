/** Klawiatura, mysz i Pointer Lock. Nasłuchy rejestrowane raz na cały czas życia strony. */
import type { UserCmd } from '../state/Combatant';
import type { Action, Keys } from './Keys';

/** Domyślne działanie tych klawiszy w przeglądarce przeszkadza w grze także wtedy, gdy nic nie robią. */
const BLOCKED = new Set(['Tab', 'Space', 'AltLeft', 'AltRight', 'F1', 'F3', 'F4', 'Slash', 'Quote', 'ArrowUp', 'ArrowDown']);
/** Czynności, które można zamiast trzymania przełączać. */
type Toggle = 'crouch' | 'walk';

export class Input {
  /** Wciśnięte klawisze i przyciski myszy (`Mouse0`…). */
  readonly keys = new Set<string>();
  dx = 0;
  dy = 0;
  /** Zatrzaski: wciśnięcie krótsze niż jeden tick też musi zadziałać, tak samo ruch kółka. */
  private readonly latch = new Set<Action>();
  /** Czynności działające na przełącznik i te, które są teraz włączone. */
  readonly toggles = new Set<Toggle>();
  private readonly toggled = new Set<Toggle>();
  select: UserCmd['select'] = null;
  drop = false;
  /** Gra przyjmuje sterowanie tylko, gdy to jest true. */
  active = false;
  onKey: (code: string, acts: readonly Action[]) => void = () => {};
  onClick: (button: number) => void = () => {};
  onLockChange: (locked: boolean) => void = () => {};

  constructor(private readonly canvas: HTMLCanvasElement, private readonly map: Keys) {
    window.addEventListener('keydown', (e) => {
      if (!this.active) return;
      // Otwarte pole czatu ma pierwszeństwo.
      if (e.target instanceof HTMLInputElement) return;
      // Ctrl to kucanie, więc skróty przeglądarki (Ctrl+S, Ctrl+D…) muszą być zablokowane.
      if (BLOCKED.has(e.code) || this.map.of(e.code).length > 0 || e.ctrlKey || e.altKey) e.preventDefault();
      if (!e.repeat) this.press(e.code);
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (this.active && BLOCKED.has(e.code)) e.preventDefault();
    });
    window.addEventListener('blur', () => this.reset());
    document.addEventListener('mousemove', (e) => {
      if (!this.active || !this.locked) return;
      // Chrome potrafi zgłosić pojedynczy absurdalny skok po przejęciu myszy.
      if (Math.abs(e.movementX) > 900 || Math.abs(e.movementY) > 900) return;
      this.dx += e.movementX;
      this.dy += e.movementY;
    });
    document.addEventListener('mousedown', (e) => {
      if (!this.active || !this.locked) return;
      e.preventDefault();
      this.press(`Mouse${e.button}`);
      this.onClick(e.button);
    });
    document.addEventListener('mouseup', (e) => {
      this.keys.delete(`Mouse${e.button}`);
      // Boczne przyciski myszy cofają stronę w historii, czyli wyrzuciłyby z meczu.
      if (e.button > 2) e.preventDefault();
    });
    document.addEventListener('wheel', (e) => {
      if (!this.active || !this.locked || e.deltaY === 0) return;
      const code = e.deltaY > 0 ? 'WheelDown' : 'WheelUp';
      this.press(code);
      this.keys.delete(code);
    }, { passive: true });
    document.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      if (!this.locked) this.reset();
      this.onLockChange(this.locked);
    });
  }

  get locked(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  private press(code: string): void {
    this.keys.add(code);
    const acts = this.map.of(code);
    for (const a of acts) {
      this.latch.add(a);
      if ((a === 'crouch' || a === 'walk') && this.toggles.has(a) && !this.toggled.delete(a)) this.toggled.add(a);
    }
    this.onKey(code, acts);
  }

  /** Czy czynność jest wykonywana: klawisz wciśnięty albo przełącznik włączony. */
  held(a: Action): boolean {
    if ((a === 'crouch' || a === 'walk') && this.toggles.has(a)) return this.toggled.has(a);
    for (const code of this.map.slots(a)) if (code && this.keys.has(code)) return true;
    return false;
  }

  private on(a: Action): boolean {
    return this.held(a) || this.latch.has(a);
  }

  /** Zapomina, że klawisz czynności jest wciśnięty, dopóki gracz nie wciśnie go ponownie. */
  release(a: Action): void {
    for (const code of this.map.slots(a)) this.keys.delete(code);
    this.latch.delete(a);
  }

  reset(): void {
    this.keys.clear();
    this.latch.clear();
    this.toggled.clear();
    this.dx = this.dy = 0;
    this.select = null;
    this.drop = false;
  }

  /** Zapomina kliknięcia i klawisze czekające na wykonanie; to, co nadal wciśnięte, zostaje. */
  forget(): void {
    this.latch.clear();
    this.drop = false;
    this.select = null;
  }

  /** Jedna próba przejęcia myszy; surowe wejście bez akceleracji systemowej, jeśli przeglądarka je wspiera. */
  private async tryLock(raw: boolean): Promise<boolean> {
    if (this.locked) return true;
    return new Promise((resolve) => {
      const done = (ok: boolean): void => {
        document.removeEventListener('pointerlockchange', yes);
        document.removeEventListener('pointerlockerror', no);
        window.clearTimeout(timer);
        resolve(ok);
      };
      const yes = (): void => done(this.locked);
      const no = (): void => done(false);
      const timer = window.setTimeout(() => done(this.locked), 700);
      document.addEventListener('pointerlockchange', yes);
      document.addEventListener('pointerlockerror', no);
      try {
        const p = this.canvas.requestPointerLock(raw ? { unadjustedMovement: true } : undefined) as Promise<void> | undefined;
        p?.catch(no);
      } catch {
        no();
      }
    });
  }

  /** Po ESC Chrome odmawia przejęcia myszy przez ok. 1,25 s, dlatego próbujemy kilka razy. */
  async lock(): Promise<boolean> {
    for (let i = 0; i < 9; i++) {
      if (await this.tryLock(i % 2 === 0)) return true;
      await new Promise((r) => setTimeout(r, 220));
    }
    return false;
  }

  unlock(): void {
    if (this.locked) document.exitPointerLock();
  }

  get ctrl(): boolean {
    return this.keys.has('ControlLeft') || this.keys.has('ControlRight');
  }

  /** Przepisuje stan klawiszy do komendy na jeden tick. `attacks` = false, gdy otwarty jest sklep. */
  fill(cmd: UserCmd, attacks: boolean): void {
    cmd.forward = (this.held('forward') ? 1 : 0) - (this.held('back') ? 1 : 0);
    cmd.side = (this.held('right') ? 1 : 0) - (this.held('left') ? 1 : 0);
    cmd.jump = this.on('jump');
    cmd.crouch = this.held('crouch');
    cmd.walk = this.held('walk');
    cmd.attack = attacks && this.on('attack');
    cmd.attack2 = attacks && this.on('attack2');
    cmd.reload = this.on('reload');
    cmd.use = this.on('use');
    if (this.select) cmd.select = this.select;
    if (this.drop) cmd.drop = true;
    this.latch.clear();
    this.select = null;
    this.drop = false;
  }
}
