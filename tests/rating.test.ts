import { describe, expect, it } from 'vitest';
import { LEVEL, PLACEMENT, bandOf, cleanRating, difficultyOf, freshRating, isRated, newBands, rate, skillOf, startPoints, type Rating, type Result } from '../src/state/Rating';
import { Rng } from '../src/engine/math';

const even: Omit<Result, 'won'> = { mine: 10, theirs: 10, damage: 1000, others: 1000 };
const rated = (points: number): Rating => ({ points, games: 20, best: points, top: bandOf(points) });

describe('ranga', () => {
  it('wygrana zawsze dodaje, a przegrana zawsze odejmuje, nawet przy skrajnym występie', () => {
    expect(rate(rated(12_000), { won: true, mine: 13, theirs: 12, damage: 0, others: 2000 })).toBeGreaterThan(0);
    expect(rate(rated(12_000), { won: false, mine: 12, theirs: 13, damage: 5000, others: 10 })).toBeLessThan(0);
    expect(rate(rated(12_000), { won: null, ...even })).toBe(0);
    // Dobry występ zmniejsza stratę.
    const bad = rate(rated(12_000), { won: false, mine: 5, theirs: 13, damage: 300, others: 1500 });
    const good = rate(rated(12_000), { won: false, mine: 11, theirs: 13, damage: 3000, others: 1500 });
    expect(good).toBeGreaterThan(bad);
    expect(rate(rated(50), { won: false, ...even })).toBe(-50);
  });

  it('mecze wstępne ruszają punktami mocniej, a dywizja po nich nie jest awansem', () => {
    const r = freshRating();
    const first = rate(r, { won: true, ...even });
    expect(first).toBeGreaterThan(1000);
    expect(newBands(r)).toBe(0);
    while (!isRated(r)) rate(r, { won: true, ...even });
    expect(r.games).toBe(PLACEMENT);
    expect(newBands(r)).toBe(0);
    const { top } = r;
    expect(top).toBe(bandOf(r.points));
    let gained = 0;
    while (bandOf(r.points) === top) {
      rate(r, { won: true, ...even });
      gained += newBands(r);
    }
    expect(gained).toBe(1);
    // Spadek i powrót nie dają drugiej skrzynki.
    for (let i = 0; i < 5; i++) rate(r, { won: false, ...even });
    for (let i = 0; i < 5; i++) {
      rate(r, { won: true, ...even });
      gained += newBands(r);
    }
    expect(gained).toBe(1);
  });

  it('punkty dochodzą do poziomu gracza i tam zostają', () => {
    for (const real of [0.6, 1.5, 2.4]) {
      const rng = new Rng(7);
      const r = freshRating();
      let sum = 0;
      for (let i = 0; i < 160; i++) {
        // Lepszy od botów częściej wygrywa i zadaje więcej obrażeń.
        const edge = real - skillOf(r.points);
        const won = rng.next() < 1 / (1 + Math.exp(-1.2 * edge));
        rate(r, { won, mine: won ? 13 : 8, theirs: won ? 8 : 13, damage: 1500 * Math.exp(0.7 * edge + rng.gauss() * 0.3), others: 1500 });
        if (i >= 80) sum += r.points / 80;
      }
      expect(Math.abs(sum / LEVEL - real)).toBeLessThan(0.35);
    }
  });

  it('ranga przekłada się na boty, a uszkodzony zapis nie psuje gry', () => {
    expect(skillOf(startPoints('hard'))).toBe(2);
    expect(difficultyOf(skillOf(9_999))).toBe('easy');
    expect(difficultyOf(skillOf(30_000))).toBe('expert');
    expect(skillOf(48_000)).toBe(3);
    expect(cleanRating({ points: 'x', games: -4, best: NaN, top: 99 })).toEqual({ points: LEVEL, games: 0, best: 0, top: 6 });
    expect(cleanRating(undefined)).toEqual(freshRating());
  });
});
