import { describe, expect, it } from 'vitest';
import { advance, freshProgress, leftOf, setFor, syncProgress, type Step } from '../src/state/Challenges';

const at = (y: number, m: number, d: number, h = 12, min = 0): number => new Date(y, m - 1, d, h, min).getTime();
const kill = (weapon: 'ak47' | 'deagle', head = false): Step => ({ on: 'kill', weapon, head, wall: false });

describe('wyzwania', () => {
  it('zestaw zależy tylko od daty: dzienny zmienia się o północy, tygodniowy w poniedziałek', () => {
    const texts = (span: 'daily' | 'weekly', t: number): string[] => setFor(span, t).map((c) => c.text);
    expect(texts('daily', at(2026, 12, 24, 0, 1))).toEqual(texts('daily', at(2026, 12, 24, 23, 59)));
    expect(texts('daily', at(2026, 12, 25))).not.toEqual(texts('daily', at(2026, 12, 24)));
    // 21–27 grudnia 2026 to jeden tydzień od poniedziałku do niedzieli.
    expect(texts('weekly', at(2026, 12, 21))).toEqual(texts('weekly', at(2026, 12, 27, 23)));
    expect(texts('weekly', at(2026, 12, 28))).not.toEqual(texts('weekly', at(2026, 12, 27)));
    expect(leftOf('daily', at(2026, 12, 24, 23))).toBe(3_600_000);
    expect(leftOf('weekly', at(2026, 12, 27, 23))).toBe(3_600_000);
  });

  it('przez rok żaden zestaw dzienny się nie powtarza', () => {
    const seen = new Set(Array.from({ length: 366 }, (_, i) => setFor('daily', at(2026, 1, 1 + i)).map((c) => c.text).join('|')));
    expect(seen.size).toBe(366);
  });

  it('dolicza pasujące kroki, kończy każde wyzwanie raz i ogłasza komplet przy ostatnim', () => {
    const t = at(2026, 12, 24);
    const p = freshProgress();
    const set = setFor('daily', t);
    // Każde wyzwanie ma krok, który je popycha: bez tego nie dałoby się go skończyć.
    const steps: Step[] = [
      ...(['ak47', 'awp', 'mp9', 'knife', 'glock', 'nova', 'he', 'deagle'] as const).map((weapon): Step => ({ on: 'kill', weapon, head: true, wall: true })),
      ...(['double', 'triple', 'ace'] as const).map((id): Step => ({ on: 'medal', id })), { on: 'damage', n: 500 },
      ...(['assist', 'round', 'mvp', 'bomb', 'wave'] as const).map((on): Step => ({ on })),
      ...(['retake', 'deathmatch', 'perks', 'duel'] as const).map((mode): Step => ({ on: 'match', mode, won: true, difficulty: 'hard' })),
    ];
    const done = [];
    for (let i = 0; i < 40; i++) for (const s of steps) done.push(...advance(p, s, t));
    const daily = done.filter((d) => d.span === 'daily');
    expect(daily.map((d) => d.challenge.text).sort()).toEqual(set.map((c) => c.text).sort());
    expect(daily.map((d) => d.all)).toEqual([false, false, true]);
    expect(p.daily.have).toEqual(set.map((c) => c.n));
    // Wszystkie wyzwania z obu pul da się skończyć.
    for (let day = 0; day < 7 * 7 * 9; day++) {
      const when = at(2026, 1, 1 + day);
      for (const span of ['daily', 'weekly'] as const) for (const c of setFor(span, when)) expect(steps.some((s) => c.of(s) > 0), c.text).toBe(true);
    }
  });

  it('nowy dzień zeruje dzienne, a tygodniowe zostają; uszkodzony zapis nie psuje gry', () => {
    const p = freshProgress();
    for (let i = 0; i < 3; i++) advance(p, kill('ak47', true), at(2026, 12, 24));
    const week = [...p.weekly.have];
    syncProgress(p, at(2026, 12, 25));
    expect(p.daily.have).toEqual([0, 0, 0]);
    expect(p.weekly.have).toEqual(week);
    const bad = { daily: { at: 1, have: ['x'] }, weekly: null } as unknown as Parameters<typeof syncProgress>[0];
    syncProgress(bad, at(2026, 12, 24));
    expect(bad).toMatchObject({ daily: { have: [0, 0, 0] }, weekly: { have: [0, 0, 0] } });
  });
});
