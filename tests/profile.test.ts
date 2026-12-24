import { describe, expect, it } from 'vitest';
import { Match, type MatchConfig } from '../src/state/Match';
import type { Combatant } from '../src/state/Combatant';
import { Profile, rankFor, type FeatId } from '../src/state/Profile';
import { MEDALS } from '../src/state/Medals';
import { SPANS, setFor, type Step } from '../src/state/Challenges';
import type { WeaponId } from '../src/weapons/WeaponDefs';
import { map, nav, run, runUntil } from './helpers';

function store(): { getItem(k: string): string | null; setItem(k: string, v: string): void } {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
}
function played(p: Profile, cfg: Partial<MatchConfig> = {}): Match {
  const m = new Match(map, nav, { playerTeam: 'CT', playerName: 'Ja', difficulty: 'normal', seed: 5, freezeTime: 0.2, ...cfg });
  p.bind(m);
  m.start();
  runUntil(m, 20, () => m.phase === 'live');
  return m;
}
const slay = (m: Match, victim: Combatant, attacker: Combatant, weapon: WeaponId = 'ak47', group: 'head' | 'chest' = 'chest'): void =>
  m.damage(victim, attacker, { amount: 900, group, armorPen: 1, weapon, dir: victim.body.pos.clone().normalize() });

describe('profil gracza', () => {
  it('liczy zabójstwa, broń i osiągnięcia, a zapis przeżywa odświeżenie', () => {
    const s = store();
    const p = new Profile(s);
    const feats: FeatId[] = [];
    p.onFeat = (id) => feats.push(id);
    const m = played(p);
    const [a, b, c, d, e] = m.team('T');
    slay(m, a, m.human!, 'ak47', 'head');
    slay(m, b, m.human!, 'knife');
    slay(m, c, m.human!, 'zeus');
    slay(m, d, m.team('CT').find((x) => x !== m.human)!);
    expect(p.data).toMatchObject({ kills: 3, headshots: 1, guns: { ak47: 1, knife: 1, zeus: 1 } });
    expect(feats).toEqual(['first', 'knife', 'zeus']);
    slay(m, e, m.human!);
    run(m, 0.05);
    expect(p.data.rounds).toBe(1);
    p.close();
    expect(p.data.recent[0]).toMatchObject({ mine: 1, theirs: 0, won: null, kills: 4 });
    expect(new Profile(s).data).toEqual(p.data);
    // Drugie zamknięcie niczego nie dolicza.
    p.close();
    expect(p.data.matches).toBe(1);
  });

  it('w serii zostaje najlepszy medal, a doświadczenie dopłaca różnicę', () => {
    const p = new Profile(store());
    const seen: string[] = [];
    p.onMedal = (id) => seen.push(id);
    const m = played(p);
    const [a, b, c] = m.team('T');
    slay(m, a, m.human!);
    const one = p.gained;
    slay(m, b, m.human!);
    expect(p.gained - one).toBe(10 + MEDALS.double.xp);
    slay(m, c, m.human!);
    expect(p.gained - one).toBe(20 + MEDALS.triple.xp);
    expect(seen).toEqual(['double', 'triple']);
    expect(p.medals).toEqual({ double: 0, triple: 1 });
    expect(p.data.medals.triple).toBe(1);
  });

  it('komplet wyzwań dnia daje skrzynkę od razu, a ekran końca ją pokazuje', () => {
    const s = store();
    let now = new Date(2026, 11, 24, 23, 0).getTime();
    const p = new Profile(s, [], () => now);
    const set = setFor('daily', now);
    const done: string[] = [];
    p.onChallenge = (d) => done.push(d.challenge.text);
    const m = played(p);
    // Do końca kompletu brakuje po jednym kroku w każdym wyzwaniu.
    p.challenges.daily.have = set.map((c) => c.n - 1);
    const { plain } = p.data.loot, { xp } = p.data;
    const steps: Step[] = [
      ...(['ak47', 'awp', 'mp9', 'knife', 'glock', 'nova', 'he', 'deagle'] as const).map((weapon): Step => ({ on: 'kill', weapon, head: true, wall: true })),
      { on: 'medal', id: 'double' }, { on: 'medal', id: 'triple' }, { on: 'damage', n: 1 }, { on: 'assist' }, { on: 'round' }, { on: 'mvp' }, { on: 'bomb' }, { on: 'wave' },
      ...(['retake', 'deathmatch', 'perks'] as const).map((mode): Step => ({ on: 'match', mode, won: true, difficulty: 'normal' })),
    ];
    const tell = (p as unknown as { step(s: Step): void }).step.bind(p);
    for (const step of steps) tell(step);
    expect(done.filter((t) => set.some((c) => c.text === t))).toHaveLength(3);
    expect(p.data.loot.plain).toBe(plain + 1);
    expect(p.data.xp - xp).toBeGreaterThanOrEqual(3 * SPANS.daily.xp);
    m.bus.emit('matchEnd', { winner: 'T' });
    expect(p.earned.filter((r) => r.why === 'challenge')).toHaveLength(1);
    // Po północy postęp jest nowy, także po odświeżeniu strony.
    expect(new Profile(s, [], () => now).challenges.daily.have).toEqual(set.map((c) => c.n));
    now += 2 * 3_600_000;
    expect(new Profile(s, [], () => now).challenges.daily.have).toEqual([0, 0, 0]);
  });

  it('mecz z dobranymi botami zmienia rangę, a zwykły i Przetrwanie nie', () => {
    const p = new Profile(store());
    expect(p.fairBots('hard')).toEqual({ skill: 2, difficulty: 'hard' });
    const won = (cfg: Partial<MatchConfig>): number | null => {
      const m = played(p, cfg);
      m.score.CT = 13;
      m.bus.emit('matchEnd', { winner: 'CT' });
      return p.change;
    };
    expect(won({ skill: 2 })).toBeGreaterThan(0);
    expect(p.data.recent[0].rating).toBe(p.change);
    // Po pierwszym meczu poziom z ustawień już nie ma znaczenia.
    expect(p.fairBots('easy').skill).toBeGreaterThan(2);
    const { points } = p.data.rating;
    expect(won({})).toBeNull();
    expect(won({ skill: 2, mode: 'survival' })).toBeNull();
    expect(p.data.rating.points).toBe(points);
    expect(p.data.recent[0].rating).toBeUndefined();
  });

  it('wyjście z meczu do rangi kosztuje dopiero po minucie i pierwszym punkcie', () => {
    const p = new Profile(store());
    const early = played(p, { skill: 1 });
    early.score.T = 1;
    expect(p.leaveCosts(early)).toBe(false);
    p.close();
    expect(p.change).toBeNull();
    const late = played(p, { skill: 1 });
    late.now = 90;
    expect(p.leaveCosts(late)).toBe(false);
    late.score.CT = 3;
    expect(p.leaveCosts(late)).toBe(true);
    p.close();
    expect(p.change).toBeLessThan(0);
  });

  it('boty dobrane do rangi są sprawniejsze od niższego poziomu i słabsze od wyższego', () => {
    const reaction = (cfg: Partial<MatchConfig>): number => {
      const m = new Match(map, nav, { playerTeam: 'CT', playerName: 'Ja', difficulty: 'normal', seed: 5, ...cfg });
      const { bots } = m.director as unknown as { bots: { diff: { reaction: number } }[] };
      return [...bots.values()][0].diff.reaction;
    };
    expect(reaction({ skill: 1 })).toBe(reaction({}));
    expect(reaction({ skill: 1.5 })).toBeLessThan(reaction({}));
    expect(reaction({ skill: 1.5 })).toBeGreaterThan(reaction({ difficulty: 'hard' }));
  });

  it('as i wygrana w pojedynkę przeciw trzem', () => {
    const p = new Profile(store());
    const m = played(p);
    const foes = m.team('T');
    const mates = m.team('CT').filter((c) => c !== m.human);
    slay(m, foes[0], m.human!);
    for (const c of mates) slay(m, c, foes[1]);
    for (const c of foes.slice(1)) slay(m, c, m.human!);
    run(m, 0.05);
    expect(m.phase).toBe('over');
    expect(p.data.feats.ace).toBeTruthy();
    expect(p.data.feats.clutch).toBeTruthy();
  });

  it('strzelnica i mecz samych botów niczego nie zmieniają', () => {
    const p = new Profile(store());
    played(p, { mode: 'training' });
    p.close();
    const m = played(p, { playerTeam: null });
    slay(m, m.team('T')[0], m.team('CT')[0]);
    p.close();
    expect(p.data.matches + p.data.kills + p.data.xp).toBe(0);
  });

  it('uszkodzony zapis nie psuje gry, a poziomy rosną', () => {
    const s = store();
    s.setItem('strefa13.profile', '{"xp":"dużo","kills":-4,"guns":[],"recent":[null,{"at":1}],"wins":3}');
    expect(new Profile(s).data).toMatchObject({ xp: 0, kills: 0, wins: 3, recent: [] });
    s.setItem('strefa13.profile', '{');
    expect(new Profile(s).data.xp).toBe(0);
    let last = 0;
    for (const xp of [0, 600, 3000, 20000, 200000]) {
      const r = rankFor(xp);
      expect(r.level).toBeGreaterThan(last);
      expect(r.have).toBeLessThan(r.need);
      last = r.level;
    }
  });
});
