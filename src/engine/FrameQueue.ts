/**
 * Ogranicznik kolejki klatek, czyli to, co w CS2 robi Reflex. Gdy karta nie nadąża, przeglądarka pozwala odłożyć do niej kilka klatek na zapas:
 * FPS od tego nie rośnie, a ruch myszy pojawia się na ekranie nawet o 0,1 s później. Nową klatkę zaczynamy więc dopiero, gdy czeka najwyżej jedna.
 */
const WAITING = 2;
/** Zgubiony sygnał z karty nie może zatrzymać gry. */
const PATIENCE = 250;

export class FrameQueue {
  private readonly fences: { sync: WebGLSync; at: number }[] = [];

  constructor(private readonly gl: WebGL2RenderingContext) {}

  /** Wołać po narysowaniu klatki. */
  mark(now: number): void {
    const sync = this.gl.fenceSync(this.gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) return;
    this.gl.flush();
    this.fences.push({ sync, at: now });
  }

  /** Czy karta ma jeszcze zaległości i lepiej poczekać z następną klatką. */
  full(now: number): boolean {
    const { gl, fences } = this;
    while (fences.length && (gl.getSyncParameter(fences[0].sync, gl.SYNC_STATUS) === gl.SIGNALED || now - fences[0].at > PATIENCE)) gl.deleteSync(fences.shift()!.sync);
    return fences.length >= WAITING;
  }
}
