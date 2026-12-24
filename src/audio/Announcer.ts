/** Lektor rund. Korzysta z polskiego głosu zainstalowanego w systemie; bez niego po prostu milczy. */
export class Announcer {
  private voice: SpeechSynthesisVoice | null = null;
  /** Głośność 0–1; zero wyłącza lektora. */
  level = 0;

  constructor(private readonly speech: SpeechSynthesis | undefined = globalThis.speechSynthesis) {
    if (!speech) return;
    const pick = (): void => {
      // Głosy sieciowe wysyłają tekst do dostawcy przeglądarki i odzywają się z opóźnieniem, więc zostają tylko lokalne.
      this.voice = speech.getVoices().find((v) => v.localService && v.lang.toLowerCase().startsWith('pl')) ?? null;
    };
    pick();
    speech.addEventListener?.('voiceschanged', pick);
  }

  get available(): boolean {
    return this.voice !== null;
  }

  say(text: string): void {
    if (!this.speech || !this.voice || this.level <= 0) return;
    const u = new SpeechSynthesisUtterance(text);
    u.voice = this.voice;
    u.lang = this.voice.lang;
    u.volume = Math.min(1, this.level);
    u.rate = 1.1;
    u.pitch = 0.72;
    this.speech.speak(u);
  }

  hush(): void {
    this.speech?.cancel();
  }
}
