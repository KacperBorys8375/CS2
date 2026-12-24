import { describe, expect, it } from 'vitest';
import { CHAIN_GAP, Streaks } from '../src/state/Medals';
import { MODES } from '../src/state/Modes';

const ids = (s: Streaks, now: number, foes = 5): string[] => s.kill(now, foes).map((a) => a.id);

describe('medale za serie', () => {
  it('w trybie na rundy liczą się zabójstwa rundy, niezależnie od czasu', () => {
    const s = new Streaks(MODES.classic);
    expect(ids(s, 0)).toEqual([]);
    expect(ids(s, 40)).toEqual(['double']);
    expect(s.kill(80, 5)).toEqual([{ id: 'triple', from: 'double' }]);
    expect(ids(s, 81)).toEqual(['quad']);
    expect(ids(s, 82)).toEqual(['ace']);
    s.newRound();
    expect(ids(s, 83)).toEqual([]);
    expect(s.kill(84, 5)).toEqual([{ id: 'double', from: null }]);
  });

  it('cała czteroosobowa drużyna to as, a para w Skrzydłowych nie', () => {
    const s = new Streaks(MODES.retake);
    for (let i = 0; i < 3; i++) s.kill(i, 4);
    expect(ids(s, 4, 4)).toEqual(['ace']);
    const w = new Streaks(MODES.wingman);
    w.kill(0, 2);
    expect(ids(w, 1, 2)).toEqual(['double']);
  });

  it('przy odradzaniu serię przerywa czas, a serię bez śmierci śmierć', () => {
    const s = new Streaks(MODES.deathmatch);
    s.kill(0, 5);
    expect(ids(s, CHAIN_GAP + 0.1)).toEqual([]);
    expect(ids(s, CHAIN_GAP + 1)).toEqual(['double']);
    expect(ids(s, 100)).toEqual([]);
    expect(ids(s, 200)).toEqual(['spree']);
    s.died();
    for (let i = 0; i < 4; i++) expect(ids(s, 300 + i * 50)).toEqual([]);
    expect(ids(s, 600)).toEqual(['spree']);
  });

  it('dwa medale naraz wychodzą od słabszego, a w falach działa ta sama zasada', () => {
    const s = new Streaks(MODES.survival);
    for (let i = 0; i < 4; i++) s.kill(i, 9);
    s.newRound();
    expect(ids(s, 4, 9)).toEqual(['spree', 'ace']);
    // Szóste w tej samej serii nie daje drugiego asa.
    expect(ids(s, 5, 9)).toEqual([]);
  });
});
