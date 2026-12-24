/** Klawiatura, mysz i Pointer Lock. Nasłuchy rejestrowane raz na cały czas życia strony. */
import type { UserCmd } from '../state/Combatant';

const BLOCKED = new Set(['Tab', 'Space', 'AltLeft', 'AltRight', 'F1', 'F3', 'F4', 'Slash', 'Quote', 'ArrowUp', 'ArrowDown']);

export class Input {
  readonly keys = new Set<string>();
  dx = 0;
  dy = 0;
  left = false;
  right = false;
  /** Zatrzaski: kliknięcie krótsze niż jeden tick też musi oddać strzał. */
  private leftLatch = false;
  private rightLatch = false;
  private jumpLatch = false;
  select: UserCmd['select'] = null;
  drop = false;
  /** Gra przyjmuje sterowanie tylko, gdy to jest true. */
  active = false;
  onKey: (code: string) => void = () => {};
  onClick: (button: number) => void = () => {};
  onLockChange: (locked: boolean) => void = () => {};

  constructor(private readonly canvas: HTMLCanvasElement) {
    window.addEventListener('keydown', (e) => {
      if (!this.active) return;
      // Otwarte pole czatu ma pierwszeństwo.
      if (e.target instanceof HTMLInputElement) return;
      // Ctrl to kucanie, więc skróty przeglądarki (Ctrl+S, Ctrl+D…) muszą być zablokowane.
      if (BLOCKED.has(e.code) || e.ctrlKey || e.altKey) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'Space') this.jumpLatch = true;
      this.onKey(e.code);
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
      if (e.button === 0) this.left = this.leftLatch = true;
      if (e.button === 2) this.right = this.rightLatch = true;
      this.onClick(e.button);
    });
    document.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.left = false;
      if (e.button === 2) this.right = false;
    });
    document.addEventListener('wheel', (e) => {
      if (this.active && this.locked && e.deltaY !== 0) this.select = e.deltaY > 0 ? 'next' : 'prev';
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

  reset(): void {
    this.keys.clear();
    this.left = this.right = this.leftLatch = this.rightLatch = this.jumpLatch = false;
    this.dx = this.dy = 0;
    this.select = null;
    this.drop = false;
  }

  /** Zapomina kliknięcia i klawisze czekające na wykonanie; to, co nadal wciśnięte, zostaje. */
  forget(): void {
    this.leftLatch = this.rightLatch = this.jumpLatch = this.drop = false;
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
    const k = this.keys;
    cmd.forward = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    cmd.side = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    cmd.jump = k.has('Space') || this.jumpLatch;
    cmd.crouch = k.has('ControlLeft') || k.has('ControlRight') || k.has('KeyC');
    cmd.walk = k.has('ShiftLeft') || k.has('ShiftRight');
    cmd.attack = attacks && (this.left || this.leftLatch);
    cmd.attack2 = attacks && (this.right || this.rightLatch);
    cmd.reload = k.has('KeyR');
    cmd.use = k.has('KeyE');
    if (this.select) cmd.select = this.select;
    if (this.drop) cmd.drop = true;
    this.leftLatch = this.rightLatch = this.jumpLatch = false;
    this.select = null;
    this.drop = false;
  }
}
