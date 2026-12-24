/**
 * Automatyczna skala rozdzielczości: pilnuje płynności, gdy wąskim gardłem jest karta graficzna.
 * Cel to odświeżanie ekranu (60–120 Hz). Dla celu powyżej 60 FPS oddajemy najwyżej piątą część rozdzielczości; głębiej schodzimy dopiero poniżej 60.
 */
import { clamp } from './math';

const MIN = 0.6;
const MIN_FAST = 0.8;
const SLOW_60 = 1 / 58.5;
/** Tuż po wczytaniu przeglądarka jeszcze sprząta i klatki przez chwilę są dłuższe — to nie świadczy o karcie. */
const SETTLE = 8;

/** Odświeżanie ekranu zmierzone na bezczynnych klatkach (przed wczytaniem gry). W tle przeglądarka nie daje klatek, więc wracamy do 60. */
export function measureRefresh(): Promise<number> {
  return new Promise((resolve) => {
    const dts: number[] = [];
    let last = 0;
    const end = (): void => {
      window.clearTimeout(timer);
      dts.sort((a, b) => a - b);
      resolve(dts.length < 8 ? 60 : 1000 / dts[dts.length >> 1]);
    };
    const timer = window.setTimeout(end, 600);
    const tick = (t: number): void => {
      if (last) dts.push(t - last);
      last = t;
      if (dts.length < 20) requestAnimationFrame(tick);
      else end();
    };
    requestAnimationFrame(tick);
  });
}

export class AdaptiveScale {
  scale = 1;
  private goal = 60;
  private avg = 1 / 60;
  private wait = SETTLE;
  /** Czas klatki przy poprzednim obniżeniu i liczba obniżeń z rzędu, które nic nie dały. */
  private prevAvg = Infinity;
  private useless = 0;
  private sinceLower = 0;
  private sinceRaise = Infinity;
  private probeGap = 12;
  /** Próba pełnej ostrości z samego dołu: klatka i skala, do których wracamy, jeśli pełny obraz naprawdę jest wolniejszy. */
  private trial: { avg: number; scale: number } | null = null;
  private trialGap = 6;

  /** Ustawia cel według odświeżania ekranu. */
  setRefresh(hz: number): void {
    // Zaokrąglenie do typowych ekranów, żeby drobny szum pomiaru nie przesuwał celu.
    const known = [60, 75, 90, 100, 120, 144, 165, 240].reduce((a, b) => (Math.abs(b - hz) < Math.abs(a - hz) ? b : a));
    this.goal = clamp(known, 60, 120);
    this.reset();
    this.wait = SETTLE;
  }

  reset(): void {
    this.scale = 1;
    this.avg = 1 / this.goal;
    this.wait = Math.max(this.wait, 2);
    this.prevAvg = Infinity;
    this.useless = 0;
    this.sinceLower = 0;
    this.sinceRaise = Infinity;
    this.probeGap = 12;
    this.trial = null;
    this.trialGap = 6;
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
    if (this.trial) {
      const { avg, scale } = this.trial;
      this.trial = null;
      if (this.avg < avg * 1.06) {
        this.reset();
        this.wait = 60;
      } else {
        this.scale = scale;
        this.sinceLower = 0;
        this.wait = 1.2;
        this.trialGap = 180;
      }
      return true;
    }
    const slow = 0.975 * this.goal;
    const min = this.goal > 60 && this.avg < SLOW_60 ? MIN_FAST : MIN;
    if (this.avg > 1 / slow && old > min) {
      this.useless = old < 1 && this.avg > this.prevAvg * 0.985 ? this.useless + 1 : 0;
      this.prevAvg = this.avg;
      if (this.useless >= 2) {
        // Mniej pikseli nic nie daje (procesor, nietypowe odświeżanie ekranu) — oddajemy ostrość i dajemy spokój.
        this.reset();
        this.wait = 60;
        return true;
      }
      if (this.sinceRaise < 5) this.probeGap = Math.min(180, this.probeGap * 2);
      this.scale = Math.max(min, old * clamp(Math.sqrt(1 / (this.goal * 1.033) / this.avg), 0.8, 0.97));
      this.sinceLower = 0;
      this.wait = 1.2;
    } else if (this.avg > 1 / slow && old < 1 && this.sinceLower > this.trialGap) {
      // Najniższa skala i dalej wolno. Po drodze każdy stopień mógł wyglądać na poprawę przez sam szum albo stygnący laptop.
      this.trial = { avg: this.avg, scale: old };
      this.scale = 1;
      this.wait = 2;
    } else if (old < 1 && (this.avg < 1 / (this.goal * 1.25) || (old < min && this.avg < 1 / 75) || (this.avg <= 1 / slow && this.sinceLower > this.probeGap))) {
      // Na ekranie 60 Hz zapasu nie widać w czasie klatki, więc co jakiś czas ostrożnie próbujemy.
      this.scale = Math.min(1, old * 1.06);
      this.sinceRaise = 0;
      this.sinceLower = 0;
      this.wait = 1.6;
    }
    return this.scale !== old;
  }
}
