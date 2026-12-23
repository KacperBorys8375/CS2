/** Automatyczna skala rozdzielczości: pilnuje 60 FPS, gdy wąskim gardłem jest karta graficzna. */
import { clamp } from './math';

const MIN = 0.6;
const SLOW = 1 / 58.5;
const FAST = 1 / 75;
const TARGET = 1 / 62;

export class AdaptiveScale {
  scale = 1;
  private avg = 1 / 60;
  private wait = 2;
  /** Czas klatki przy poprzednim obniżeniu i liczba obniżeń z rzędu, które nic nie dały. */
  private prevAvg = Infinity;
  private useless = 0;
  private sinceLower = 0;
  private sinceRaise = Infinity;
  private probeGap = 12;

  reset(): void {
    this.scale = 1;
    this.avg = 1 / 60;
    this.wait = 2;
    this.prevAvg = Infinity;
    this.useless = 0;
    this.sinceLower = 0;
    this.sinceRaise = Infinity;
    this.probeGap = 12;
  }

  /** Zwraca true, gdy skala się zmieniła. */
  update(dt: number): boolean {
    if (dt > 0.09) return false; // przycięcie karty albo powrót z tła — nie świadczy o wydajności
    this.avg += (dt - this.avg) * 0.04;
    this.wait -= dt;
    this.sinceLower += dt;
    this.sinceRaise += dt;
    if (this.wait > 0) return false;
    const old = this.scale;
    if (this.avg > SLOW) {
      this.useless = old < 1 && this.avg > this.prevAvg * 0.985 ? this.useless + 1 : 0;
      this.prevAvg = this.avg;
      if (this.useless >= 2) {
        // Mniej pikseli nic nie daje (procesor, nietypowe odświeżanie ekranu) — oddajemy ostrość i dajemy spokój.
        this.reset();
        this.wait = 60;
        return true;
      }
      if (this.sinceRaise < 5) this.probeGap = Math.min(180, this.probeGap * 2);
      this.scale = Math.max(MIN, old * clamp(Math.sqrt(TARGET / this.avg), 0.8, 0.97));
      this.sinceLower = 0;
      this.wait = 1.2;
    } else if (old < 1 && (this.avg < FAST || this.sinceLower > this.probeGap)) {
      // Na ekranie 60 Hz zapasu nie widać w czasie klatki, więc co jakiś czas ostrożnie próbujemy.
      this.scale = Math.min(1, old * 1.06);
      this.sinceRaise = 0;
      this.sinceLower = 0;
      this.wait = 1.6;
    }
    return this.scale !== old;
  }
}
