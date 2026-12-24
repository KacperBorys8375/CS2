import { describe, expect, it } from 'vitest';
import { buildMap } from '../src/map/MapData';
import { NavGrid } from '../src/map/NavGrid';
import { DIFFICULTIES, mixDifficulty } from '../src/ai/Difficulty';
import { Match } from '../src/state/Match';
import { Profile } from '../src/state/Profile';
import { BOSS_EVERY, BOSS_HP, FOES, WAVE_SLOTS, waveOf, waveReward } from '../src/state/Waves';
import { START_MONEY } from '../src/state/Economy';
import { place, puppetMatch, run, runUntil } from './helpers';

const arena = buildMap('arena');
const arenaNav = new NavGrid(arena);

/** Mecz, w którym wrogowie stoją, a my zabijamy ich ręcznie. */
function still(freezeTime = 1) {
  const { m, script } = puppetMatch({ mode: 'survival', teamSize: undefined, freezeTime, playerTeam: 'CT', playerName: 'Ja' });
  const slay = (): void => {
    for (const c of m.team('T')) if (c.alive) m.damage(c, m.human, { amount: 5000, group: 'chest', armorPen: 1, weapon: 'ak47', dir: c.body.pos.clone().normalize() });
  };
  return { m, script, slay };
}
const clearWave = (m: Match, slay: () => void): boolean => runUntil(m, 60, () => (slay(), m.phase === 'over'));

describe('przetrwanie: przebieg fal', () => {
  it('trudność rośnie, ale nigdy nie przekracza najlepszych botów', () => {
    for (let n = 2; n < 60; n++) {
      const [a, b] = [waveOf(n - 1, 'normal'), waveOf(n, 'normal')];
      expect(b.count).toBeGreaterThanOrEqual(a.count);
      expect(b.skill).toBeGreaterThanOrEqual(a.skill);
      expect(b.alive).toBeLessThanOrEqual(WAVE_SLOTS);
    }
    expect(mixDifficulty(0)).toEqual(DIFFICULTIES.easy);
    expect(mixDifficulty(9)).toMatchObject({ reaction: DIFFICULTIES.expert.reaction, headshot: DIFFICULTIES.expert.headshot });
    expect(mixDifficulty(1.5).reaction).toBeCloseTo((DIFFICULTIES.normal.reaction + DIFFICULTIES.hard.reaction) / 2);
  });

  it('fala ma tylu wrogów, ilu zapowiada, a premia i zdrowie przychodzą po niej', () => {
    const { m, slay } = still();
    expect([m.team('T').length, m.team('CT').length]).toEqual([WAVE_SLOTS, 4]);
    expect(m.aliveCount('T')).toBe(0);
    const h = m.human!;
    // Zakupy w dowolnym miejscu, ale tylko w przerwie.
    place(h, 48, 48);
    expect(m.canBuy(h)).toBe(true);
    m.humanCmd.forward = 1;
    const from = h.body.pos.clone();
    run(m, 0.5);
    expect(h.body.pos.distanceTo(from)).toBeGreaterThan(0.5);
    m.humanCmd.forward = 0;
    run(m, 0.6);
    expect(m.phase).toBe('live');
    expect(m.canBuy(h)).toBe(false);
    let seen = 0;
    m.bus.on('respawn', ({ who }) => who.team === 'T' && seen++);
    h.hp = 20;
    const { count } = waveOf(1, 'normal');
    expect(clearWave(m, slay)).toBe(true);
    expect(seen).toBe(count);
    expect(h.stats.kills).toBe(count);
    expect(h.money).toBeGreaterThanOrEqual(START_MONEY + waveReward(1));
    const at = h.body.pos.clone();
    expect(runUntil(m, 6, () => m.phase === 'freeze')).toBe(true);
    expect(m.round).toBe(2);
    expect(h.hp).toBe(100);
    expect(h.body.pos.distanceTo(at)).toBeLessThan(0.2);
  });

  it('poległy wraca obok drużyny z pistoletem, a żywy zachowuje broń', () => {
    const { m, slay } = still(0.3);
    const [a, b] = m.team('CT');
    run(m, 0.4);
    m.buy(a, 'ak47');
    m.damage(b, null, { amount: 500, group: 'chest', armorPen: 1, weapon: 'fall', dir: b.body.pos.clone().normalize() });
    expect(b.alive).toBe(false);
    a.arms.primary ??= m.team('CT')[2].arms.primary;
    clearWave(m, slay);
    const back: number[] = [];
    m.bus.on('respawn', ({ who }) => who.team === 'CT' && back.push(who.id));
    runUntil(m, 6, () => m.phase === 'freeze');
    expect(back).toEqual([b.id]);
    expect(b.alive && b.hp === 100).toBe(true);
    expect(b.arms.primary).toBeNull();
    expect(Math.min(...m.team('CT').filter((c) => c !== b).map((c) => c.body.pos.distanceTo(b.body.pos)))).toBeLessThan(30);
  });

  it('co piątą falę przychodzi jeden szef z własnym paskiem zdrowia', () => {
    const { m, slay } = still(0.2);
    m.round = BOSS_EVERY;
    m.foesLeft = waveOf(BOSS_EVERY, 'normal').count;
    let bosses = 0;
    m.bus.on('respawn', ({ who }) => who.maxHp >= BOSS_HP && bosses++);
    run(m, 0.7);
    const boss = m.team('T').find((c) => c.name === FOES.boss.name)!;
    expect(boss.alive && boss.arms.primary !== null).toBe(true);
    // Głowa w hełmie nie zabija szefa jednym strzałem.
    m.damage(boss, m.human, { amount: 144, group: 'head', armorPen: 0.775, weapon: 'ak47', dir: boss.body.pos.clone().normalize() });
    expect(boss.alive).toBe(true);
    clearWave(m, slay);
    expect(bosses).toBe(1);
  });

  it('śmierć wszystkich kończy grę, a profil zapisuje rekord fal', () => {
    const p = new Profile(null);
    const { m, slay } = still(0.2);
    p.bind(m);
    for (let i = 0; i < BOSS_EVERY; i++) {
      expect(clearWave(m, slay)).toBe(true);
      runUntil(m, 6, () => m.phase === 'freeze');
    }
    run(m, 0.5);
    for (const c of m.team('CT')) m.damage(c, null, { amount: 900, group: 'chest', armorPen: 1, weapon: 'fall', dir: c.body.pos.clone().normalize() });
    expect(runUntil(m, 6, () => m.phase === 'matchEnd')).toBe(true);
    expect(m.score.CT).toBe(BOSS_EVERY);
    expect(p.data).toMatchObject({ bestWave: BOSS_EVERY, wins: 1, matches: 1 });
    expect(p.earned.filter((r) => r.why === 'win')).toHaveLength(1);
    expect(p.data.recent[0]).toMatchObject({ mode: 'survival', mine: BOSS_EVERY, won: true });
  });
});

describe('przetrwanie: boty', () => {
  it('fala sama znajduje obrońców, a mecz botów kończy się po kilku falach', () => {
    const m = new Match(arena, arenaNav, { playerTeam: null, playerName: '', difficulty: 'normal', seed: 5, mode: 'survival', freezeTime: 4 });
    const took: number[] = [];
    m.bus.on('roundEnd', () => took.push(Math.round(m.now - m.liveStart)));
    m.start();
    runUntil(m, 500, () => m.phase === 'matchEnd' || m.round > 9);
    expect(m.score.CT).toBeGreaterThan(1);
    expect(Math.max(...took)).toBeLessThan(110);
  }, 60000);

  it('boty trzymają się gracza', () => {
    const m = new Match(arena, arenaNav, { playerTeam: 'CT', playerName: 'Ja', difficulty: 'normal', seed: 5, mode: 'survival', freezeTime: 12 });
    m.start();
    const h = m.human!;
    place(h, 48, 60);
    run(m, 11);
    for (const c of m.team('CT')) if (c !== h) expect(c.body.pos.distanceTo(h.body.pos), c.name).toBeLessThan(9);
  });
});
