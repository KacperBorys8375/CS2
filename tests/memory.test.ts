import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { DIFFICULTIES } from '../src/ai/Difficulty';
import { cleanHabits, fade, famous, habitKey, note, sure, type Habits } from '../src/state/Habits';
import { Match, type MatchConfig } from '../src/state/Match';
import type { Combatant } from '../src/state/Combatant';
import { Profile, type FeatId } from '../src/state/Profile';
import { SERIES, cleanMemory, freshMemory, settle, type Memory, type Rival } from '../src/state/Rival';
import type { WeaponId } from '../src/weapons/WeaponDefs';
import { map, nav, place, run, runUntil } from './helpers';

const at = (x: number, z: number, y = 0): Vector3 => new Vector3(x, y, z);
const rival = (r: Partial<Rival> = {}): Rival => ({ name: 'Bolo', trait: 'hunter', me: 0, him: 0, kills: 0, deaths: 0, form: 0.2, ...r });
const memoryOf = (m: Partial<Memory> = {}): Memory => ({ ...freshMemory(), ...m });
const match = (cfg: Partial<MatchConfig> = {}): Match =>
  new Match(map, nav, { playerTeam: 'CT', playerName: 'Ja', difficulty: 'normal', seed: 5, freezeTime: 0.2, ...cfg });
const live = (m: Match): Match => {
  if (m.phase !== 'live') runUntil(m, 20, () => m.phase === 'live');
  return m;
};
const slay = (m: Match, victim: Combatant, attacker: Combatant, weapon: WeaponId = 'ak47'): void =>
  m.damage(victim, attacker, { amount: 900, group: 'chest', armorPen: 1, weapon, dir: at(1, 0) });
const started = (cfg: Partial<MatchConfig> = {}): Match => {
  const m = match(cfg);
  m.start();
  return live(m);
};

describe('nawyki gracza', () => {
  const key = habitKey('piaskowiec', 'CT', 'live');

  it('łączą bliskie miejsca, a osobne trzymają osobno', () => {
    const h: Habits = {};
    note(h, key, at(10, 10), 'BS A');
    note(h, key, at(12, 10), 'BS A');
    note(h, key, at(20, 10), 'Long');
    // To samo miejsce, ale piętro wyżej.
    note(h, key, at(20, 10, 3), 'Balkon');
    expect(h[key]).toHaveLength(3);
    expect(h[key][0]).toMatchObject({ x: 11, w: 2 });
    for (let i = 0; i < 60; i++) note(h, key, at(i * 5, 40), 'x');
    expect(h[key].length).toBeLessThanOrEqual(20);
    // Nowe miejsca nie wypierają najmocniejszego.
    expect(h[key].some((p) => p.w === 2)).toBe(true);
  });

  it('blakną, gdy gracz przestaje z nich korzystać', () => {
    const h: Habits = {};
    note(h, key, at(0, 0), 'BS A');
    note(h, key, at(0, 0), 'BS A');
    const before = sure(h[key][0]);
    for (let i = 0; i < 20; i++) fade(h, key);
    expect(sure(h[key][0])).toBeLessThan(before / 2);
    for (let i = 0; i < 60; i++) fade(h, key);
    expect(h[key]).toEqual([]);
    fade(h, 'nie ma takiego');
  });

  it('w profilu miejsca o tej samej nazwie są razem, od najpewniejszego', () => {
    const h: Habits = {};
    note(h, key, at(0, 0), 'Long');
    note(h, key, at(9, 0), 'BS A', 3);
    note(h, habitKey('piaskowiec', 'CT', 'post'), at(30, 0), 'BS A');
    expect(famous(h, 'piaskowiec', 'CT').map((f) => f.name)).toEqual(['BS A', 'Long']);
    expect(famous(h, 'piaskowiec', 'T')).toEqual([]);
  });

  it('uszkodzony zapis nie psuje gry', () => {
    expect(cleanHabits(null)).toEqual({});
    expect(cleanHabits({ [key]: [{ x: 1, y: 0, z: 2, w: 99, name: 7 }, null, { x: 'a' }], zły: [], 'piaskowiec:X:live': [] })).toEqual({ [key]: [{ x: 1, y: 0, z: 2, w: 8, name: '' }] });
    expect(cleanMemory('śmieci')).toEqual(freshMemory());
    expect(cleanMemory({ rival: { name: 'Bolo', trait: 'nieznany' }, beaten: [{}, null] })).toEqual(freshMemory());
    expect(cleanMemory({ rival: { ...rival(), me: 50, form: 9 } }).rival).toMatchObject({ me: SERIES - 1, form: 0.6 });
  });
});

describe('boty z pamięcią', () => {
  it('uczą się, skąd gracz zabija i gdzie ginie, a granat ani bomba niczego nie zdradza', () => {
    const memory = memoryOf();
    const m = started({ memory });
    const me = m.human!;
    const [a, b, , d] = m.team('T');
    place(me, 82, 30);
    slay(m, a, me);
    slay(m, b, me, 'he');
    const list = memory.habits[habitKey('piaskowiec', 'CT', 'live')];
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ w: 1, x: 34, z: -18 });
    expect(list[0].name).not.toBe('');
    slay(m, me, d);
    expect(list[0].w).toBeCloseTo(1.7);
  });

  it('przypominają sobie miejsca na początku rundy, lepsze boty więcej, a koledzy gracza nic', () => {
    const marks = (difficulty: 'easy' | 'expert'): number => {
      let sum = 0;
      for (let seed = 1; seed <= 12; seed++) {
        const memory = memoryOf();
        for (let i = 0; i < 4; i++) for (let k = 0; k < 3; k++) note(memory.habits, habitKey('piaskowiec', 'CT', 'live'), at(-30 + i * 15, 0), 'x');
        const m = match({ memory, difficulty, seed });
        m.start();
        for (const b of m.director.bots.values()) {
          if (b.c.team === 'CT') expect(b.marks).toHaveLength(0);
          else sum += b.marks.length;
        }
      }
      return sum;
    };
    expect(marks('expert')).toBeGreaterThan(marks('easy') * 2);
  });

  it('nie wiedzą, gdzie gracz stoi teraz: ukryty gracz niczego nie zmienia', () => {
    const track = (x: number, z: number): string => {
      const memory = memoryOf({ rival: rival() });
      for (let k = 0; k < 6; k++) note(memory.habits, habitKey('piaskowiec', 'CT', 'live'), at(39, -21, 2), 'BS A');
      const m = started({ memory });
      // Gracz znika pod mapą, więc nikt go nie widzi ani nie słyszy.
      const out: string[] = [];
      for (let i = 0; i < 64 * 8; i++) {
        place(m.human!, x, z, 0, -40);
        m.tick(1 / 64);
      }
      for (const c of m.team('T')) out.push(`${c.name} ${c.body.pos.x.toFixed(2)} ${c.body.pos.z.toFixed(2)} ${c.yaw.toFixed(3)}`);
      return out.join('\n');
    };
    expect(track(10, 10)).toBe(track(80, 80));
  });

  it('bez pamięci mecz przebiega tak samo jak zawsze, a w sieci i u obserwatora pamięci nie ma', () => {
    expect(match().director.study).toBeNull();
    expect(match({ memory: memoryOf(), playerTeam: null }).director.study).toBeNull();
    expect(match({ memory: memoryOf(), mode: 'deathmatch' }).director.study).toBeNull();
    expect(match({ memory: memoryOf() }).director.study).not.toBeNull();
  });
});

describe('rywal', () => {
  it('gra zawsze przeciw graczowi, także po zmianie stron, i jest jeden', () => {
    for (const playerTeam of ['CT', 'T'] as const) {
      const m = match({ memory: memoryOf({ rival: rival() }), playerTeam });
      expect(m.rival!.name).toBe('Bolo');
      expect(m.rival!.team).not.toBe(playerTeam);
      expect(m.combatants.filter((c) => c.name === 'Bolo')).toHaveLength(1);
    }
  });

  it('jest lepszy od kolegów, a wspólna tabela poziomów zostaje nietknięta', () => {
    const before = JSON.stringify(DIFFICULTIES);
    const m = match({ memory: memoryOf({ rival: rival({ form: 0.6, trait: 'fox' }) }) });
    const him = m.director.bots.get(m.rival!.id)!;
    const mate = m.director.bots.get(m.team('T').find((c) => c !== m.rival)!.id)!;
    expect(him.diff.memory).toBe(1);
    expect(mate.diff.memory).toBe(DIFFICULTIES.normal.memory);
    expect(him.diff).not.toBe(mate.diff);
    expect(JSON.stringify(DIFFICULTIES)).toBe(before);
  });

  it('seria do trzech kończy się pokonaniem rywala albo nowym początkiem', () => {
    const memory = memoryOf({ rival: rival({ me: 2, him: 2 }) });
    // Jedno starcie to za mało, a remis nie daje punktu.
    expect(settle(memory, { me: 1, him: 0 }, 1)).toMatchObject({ point: null, over: false });
    expect(settle(memory, { me: 2, him: 2 }, 1)).toMatchObject({ point: null, over: false });
    expect(settle(memory, { me: 1, him: 4 }, 1)).toMatchObject({ point: 'him', over: true, rival: { him: 3 } });
    expect(memory.rival).toMatchObject({ me: 0, him: 0, kills: 4, deaths: 6 });
    for (let i = 1; i <= SERIES; i++) expect(settle(memory, { me: 3, him: 1 }, 7)!.over).toBe(i === SERIES);
    expect(memory.rival).toBeNull();
    expect(memory.beaten).toEqual([{ name: 'Bolo', trait: 'hunter', at: 7 }]);
    expect(settle(memory, { me: 3, him: 1 }, 7)).toBeNull();
  });

  it('po porażkach trenuje, ale tylko do granicy', () => {
    const memory = memoryOf({ rival: rival({ form: 0.55 }) });
    settle(memory, { me: 3, him: 0 }, 1);
    expect(memory.rival!.form).toBe(0.6);
    settle(memory, { me: 0, him: 3 }, 1);
    expect(memory.rival!.form).toBeCloseTo(0.54);
  });

  const store = (): { getItem(k: string): string | null; setItem(k: string, v: string): void } => {
    const s = new Map<string, string>();
    return { getItem: (k) => s.get(k) ?? null, setItem: (k, v) => void s.set(k, v) };
  };
  const end = (m: Match): void => {
    // Gracz wygrywa mecz ostatnią rundą.
    m.score[m.human!.team] = m.roundsToWin - 1;
    for (const c of m.combatants) if (c.team !== m.human!.team && c.alive) slay(m, c, m.team(m.human!.team).find((x) => x !== m.human)!);
    expect(runUntil(m, 30, () => m.phase === 'matchEnd')).toBe(true);
    run(m, 0.1);
  };

  it('zostaje nim bot, który najczęściej zabijał, i wraca po odświeżeniu strony', () => {
    const s = store();
    const p = new Profile(s);
    const m = match({ memory: p.data.memory });
    p.bind(m);
    m.start();
    live(m);
    const [a, b] = m.team('T');
    slay(m, m.human!, a, 'awp');
    m.human!.alive = true;
    slay(m, m.human!, a, 'awp');
    m.human!.alive = true;
    slay(m, m.human!, b);
    m.human!.alive = true;
    end(m);
    expect(p.outcome).toMatchObject({ fresh: true, him: 2, rival: { name: a.name, trait: 'sniper' } });
    expect(new Profile(s).data.memory).toEqual(p.data.memory);
    expect(match({ memory: new Profile(s).data.memory }).rival!.name).toBe(a.name);
  });

  it('wygrana seria daje lepszą skrzynkę i osiągnięcie, a „Wymaż pamięć” zostawia rywala', () => {
    const p = new Profile(store());
    const feats: FeatId[] = [];
    const lines: string[] = [];
    p.onFeat = (id) => feats.push(id);
    p.onRival = (_, text) => lines.push(text);
    p.data.memory.rival = rival({ me: SERIES - 1 });
    const m = match({ memory: p.data.memory });
    p.bind(m);
    m.start();
    live(m);
    expect(lines).toHaveLength(1);
    slay(m, m.rival!, m.human!);
    expect(lines).toHaveLength(2);
    m.rival!.alive = true;
    slay(m, m.rival!, m.human!);
    expect(p.clash).toEqual({ me: 2, him: 0 });
    end(m);
    expect(p.outcome).toMatchObject({ point: 'me', over: true });
    expect(feats).toContain('rival');
    expect(p.data.loot.better).toBe(1);
    expect(p.earned).toContainEqual({ why: 'rival', better: true });
    expect(p.data.memory.rival).toBeNull();
    p.data.memory.rival = rival();
    note(p.data.memory.habits, habitKey('piaskowiec', 'CT', 'live'), at(0, 0), 'x');
    p.forget();
    expect(p.data.memory).toMatchObject({ habits: {}, rival: { name: 'Bolo' } });
  });

  it('rusza po odwet tylko za graczem, którego drużyna widzi', () => {
    const m = started({ memory: memoryOf({ rival: rival() }) });
    const study = m.director.study!;
    const me = m.human!;
    for (let i = 0; i < 64 * 3; i++) {
      place(me, 10, 10, 0, -40);
      m.tick(1 / 64);
      expect(study.hunter).toBeNull();
    }
    const r = m.rival!;
    me.spottedUntil = m.now + 5;
    me.spottedPos.copy(r.body.pos).x += 15;
    expect(runUntil(m, 3, () => study.hunter !== null || m.phase !== 'live' || !r.alive)).toBe(true);
    if (r.alive && m.phase === 'live') expect(study.hunter!.c).toBe(r);
  });
});
