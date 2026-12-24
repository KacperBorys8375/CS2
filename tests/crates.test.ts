import { describe, expect, it } from 'vitest';
import { Rng } from '../src/engine/math';
import {
  GOOD, ITEMS, PARTS, PITY, PRICES, RETRO_MAX, chances, cleanLoot, itemOf, onlyOwned, openCrate, owns, reward, startLoot, unlock, type Loot,
} from '../src/state/Crates';
import { Match, type MatchConfig } from '../src/state/Match';
import { FEAT_IDS, Profile } from '../src/state/Profile';
import { DEFAULT_LOADOUT, GLOVES, KNIVES, RARITIES, SKINS, cleanLoadout, knifeKey, shuffleLoadout, skinKey, starterLoadout, type Loadout } from '../src/weapons/Skins';
import { map, nav, runUntil } from './helpers';

const KEY = 'strefa13.profile';
const no = (id: string): number => SKINS.findIndex((s) => s.id === id);
const glove = (id: string): number => GLOVES.findIndex((g) => g.id === id);
const loot = (part: Partial<Loot> = {}): Loot => ({ ...startLoot([], 1, 0), ...part });

function store(saved?: unknown): { text(): string; getItem(k: string): string | null; setItem(k: string, v: string): void } {
  const m = new Map<string, string>();
  if (saved !== undefined) m.set(KEY, typeof saved === 'string' ? saved : JSON.stringify(saved));
  return { text: () => m.get(KEY) ?? '', getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
}
function played(p: Profile, cfg: Partial<MatchConfig> = {}): Match {
  const m = new Match(map, nav, { playerTeam: 'CT', playerName: 'Ja', difficulty: 'normal', seed: 5, freezeTime: 0.2, ...cfg });
  p.bind(m);
  m.start();
  runUntil(m, 20, () => m.phase === 'live');
  return m;
}
const kill = (m: Match, weapon: 'ak47' | 'knife' = 'ak47'): void => {
  const v = m.team('T').find((c) => c.alive)!;
  m.damage(v, m.human!, { amount: 900, group: 'chest', armorPen: 1, weapon, dir: v.body.pos.clone().normalize() });
};

describe('pula i szanse', () => {
  it('obejmuje wszystko poza wyglądem fabrycznym, a klucze się nie powtarzają', () => {
    expect(ITEMS).toHaveLength(SKINS.length - 1 + GLOVES.length - 1 + Object.keys(KNIVES).length - 1);
    expect(new Set(ITEMS.map((i) => i.id)).size).toBe(ITEMS.length);
    for (const free of ['none', 'g:none', 'k:standard']) expect([itemOf(free), owns(loot({ owned: [] }), free)]).toEqual([undefined, true]);
    for (let r = 0; r < RARITIES.length; r++) expect(ITEMS.some((i) => i.rarity === r), RARITIES[r].name).toBe(true);
  });

  it('szanse sumują się do 100%, a im rzadsza rzecz, tym mniejsza szansa i wyższa cena', () => {
    for (const sure of [false, true]) expect(chances(sure).reduce((a, b) => a + b)).toBeCloseTo(100);
    expect(chances(true).slice(0, GOOD)).toEqual([0, 0, 0, 0]);
    const p = chances(false);
    for (let r = 1; r < RARITIES.length; r++) {
      expect(p[r]).toBeLessThan(p[r - 1]);
      expect(PRICES[r]).toBeGreaterThan(PRICES[r - 1]);
      expect(PARTS[r]).toBeGreaterThan(PARTS[r - 1]);
      expect(PARTS[r]).toBeLessThan(PRICES[r]);
    }
  });

  it('losowanie trzyma się podanych szans', () => {
    const rng = new Rng(3), n = 40000, seen = new Array<number>(RARITIES.length).fill(0);
    // Licznik pecha zerujemy, bo gwarancja podnosi udział rzadkich.
    for (let i = 0; i < n; i++) seen[openCrate(loot({ plain: 1 }), 'plain', rng)!.item.rarity]++;
    chances(false).forEach((p, r) => expect(Math.abs((seen[r] / n) * 100 - p), RARITIES[r].name).toBeLessThan(1));
  });

  it('dziesiąta skrzynka bez szczęścia i każda lepsza dają co najmniej „Cenne”', () => {
    const rng = new Rng(11), l = loot({ plain: 5000 });
    let dry = 0, longest = 0;
    for (let i = 0; i < 5000; i++) {
      const { item } = openCrate(l, 'plain', rng)!;
      dry = item.rarity >= GOOD ? 0 : dry + 1;
      longest = Math.max(longest, dry);
      expect(l.dry).toBe(dry);
    }
    expect(longest).toBe(PITY - 1);
    for (let i = 0; i < 300; i++) {
      expect(openCrate(loot({ plain: 1, dry: PITY - 1 }), 'plain', rng)!.item.rarity).toBeGreaterThanOrEqual(GOOD);
      expect(openCrate(loot({ better: 1 }), 'better', rng)!.item.rarity).toBeGreaterThanOrEqual(GOOD);
    }
  });

  it('nowa rzecz trafia do kolekcji, a duplikat zamienia się w części', () => {
    const l = loot({ owned: [], plain: 1 });
    const first = openCrate(l, 'plain', new Rng(8))!;
    expect(first).toMatchObject({ fresh: true, parts: 0 });
    expect(l).toMatchObject({ owned: [first.item.id], plain: 0, parts: 0 });
    const again = loot({ owned: [first.item.id], plain: 1, parts: 7 });
    // To samo ziarno daje tę samą rzecz.
    expect(openCrate(again, 'plain', new Rng(8))).toEqual({ item: first.item, fresh: false, parts: PARTS[first.item.rarity] });
    expect(again).toMatchObject({ owned: [first.item.id], parts: 7 + PARTS[first.item.rarity] });
    expect(openCrate(again, 'plain', new Rng(8))).toBeNull();
    expect(openCrate(again, 'better', new Rng(8))).toBeNull();
  });

  it('po 30 skrzynkach jest ok. 20 nowych rzeczy, a komplet da się zebrać', () => {
    let fresh = 0, full = 0;
    const runs = 60;
    for (let s = 0; s < runs; s++) {
      const rng = new Rng(s * 977 + 1), l = loot(), start = l.owned.length;
      let n = 0;
      const missing = (): number => ITEMS.filter((i) => !l.owned.includes(i.id)).reduce((a, i) => a + PRICES[i.rarity], 0);
      do {
        l.plain++;
        openCrate(l, 'plain', rng);
        if (++n === 30) fresh += l.owned.length - start;
      } while (missing() > l.parts);
      full += n;
    }
    expect(fresh / runs).toBeGreaterThan(18);
    expect(fresh / runs).toBeLessThan(24);
    expect(full / runs).toBeGreaterThan(150);
    expect(full / runs).toBeLessThan(350);
  });

  it('za części odblokowuje się dokładnie wybrana rzecz', () => {
    const price = PRICES[SKINS[no('nebula')].rarity];
    const l = loot({ owned: [], parts: price });
    expect(unlock(l, 'none') || unlock(l, 'nie ma takiej')).toBe(false);
    expect(unlock(l, 'nebula')).toBe(true);
    expect(l).toMatchObject({ owned: ['nebula'], parts: 0 });
    l.parts = price * 2;
    expect(unlock(l, 'nebula')).toBe(false);
    expect(l.parts).toBe(price * 2);
    l.parts = PRICES[0] - 1;
    expect(unlock(l, 'moss')).toBe(false);
  });
});

describe('zakładanie', () => {
  it('zablokowana rzecz nie wchodzi ani z zestawu, ani z losowania', () => {
    const l = loot({ owned: ['folk', 'stonewash', 'k:m9'] });
    const has = (id: string): boolean => owns(l, id);
    const want: Loadout = { knife: 'talon', knifeSkin: no('stonewash'), gloves: glove('hydra'), guns: { ak47: no('folk'), awp: no('dragon') }, tune: { ak47: 24 } };
    expect(onlyOwned(want, has)).toEqual({ knife: 'standard', knifeSkin: no('stonewash'), gloves: 0, guns: { ak47: no('folk') }, tune: { ak47: 24 } });
    const rng = new Rng(2);
    for (let i = 0; i < 50; i++) {
      const s = cleanLoadout(shuffleLoadout(rng, DEFAULT_LOADOUT, has));
      expect(onlyOwned(s, has)).toEqual(s);
      expect(s.guns.awp).toBe(no('folk'));
    }
    // Pusta kolekcja: zostaje wygląd fabryczny.
    expect(cleanLoadout(shuffleLoadout(rng, DEFAULT_LOADOUT, (id) => owns(loot({ owned: [] }), id)))).toEqual(DEFAULT_LOADOUT);
  });
});

describe('pierwsze uruchomienie ze skrzynkami', () => {
  it('zostaje wszystko, co gracz nosi albo ma w zestawach, i zestaw startowy', () => {
    const worn: Loadout = { ...DEFAULT_LOADOUT, knife: 'butterfly', knifeSkin: no('frost'), gloves: glove('royal'), guns: { ak47: no('hetman') } };
    const spare: Loadout = { ...DEFAULT_LOADOUT, knife: 'kukri', guns: { negev: no('slate') } };
    const p = new Profile(store({ xp: 100 }), [worn, null, spare]);
    for (const l of [worn, spare, starterLoadout()]) expect(onlyOwned(l, p.has)).toEqual(l);
    expect(p.has(knifeKey('talon')) || p.has(skinKey(no('nebula')))).toBe(false);
    expect(p.data.loot).toMatchObject({ plain: 0, better: 0, parts: 0 });
  });

  it('wynik jest zapisany od razu, więc zdjęta później rzecz nie przepada', () => {
    const s = store({ xp: 100 });
    new Profile(s, [{ ...DEFAULT_LOADOUT, guns: { ak47: no('hetman') } }]);
    expect(new Profile(s, [DEFAULT_LOADOUT]).has('hetman')).toBe(true);
  });

  it('skrzynki wstecz: poziomy powyżej pierwszego i osiągnięcia, razem najwyżej 20', () => {
    // 6200 PD to poziom 8: siedem awansów, w tym jeden na piąty poziom.
    expect(new Profile(store({ xp: 6200, feats: { first: 1, ace: 2 } })).data.loot).toMatchObject({ plain: 8, better: 1, level: 8, feats: 2 });
    const { loot: rich } = new Profile(store({ xp: 500000, feats: Object.fromEntries(FEAT_IDS.map((id) => [id, 1])) })).data;
    expect(rich.plain + rich.better).toBe(RETRO_MAX);
    expect(new Profile(store()).crates).toBe(0);
  });

  it('drugie uruchomienie nie daje skrzynek drugi raz', () => {
    const s = store({ xp: 6200 });
    const first = new Profile(s);
    while (first.openCrate('plain', new Rng(1)) || first.openCrate('better', new Rng(1)));
    expect(new Profile(s).data.loot).toEqual(first.data.loot);
    expect(new Profile(s).crates).toBe(0);
  });
});

describe('zapis kolekcji', () => {
  it('wynik losowania jest w pamięci przeglądarki, zanim zacznie się animacja', () => {
    const s = store({ loot: loot({ plain: 2 }) });
    const p = new Profile(s);
    let left = -1;
    p.onCrates = () => (left = (JSON.parse(s.text()) as { loot: Loot }).loot.plain);
    const drop = p.openCrate('plain', new Rng(4))!;
    expect(left).toBe(1);
    const after = new Profile(s);
    expect(after.data.loot).toEqual(p.data.loot);
    expect(after.has(drop.item.id)).toBe(true);
    // Zakup także przeżywa odświeżenie.
    p.data.loot.parts = 5000;
    expect(p.unlock('nebula')).toBe(true);
    expect(new Profile(s).data.loot).toMatchObject({ parts: 5000 - PRICES[6] });
    expect(new Profile(s).has('nebula')).toBe(true);
  });

  it('uszkodzone pola wracają do zera, nieznane i powtórzone klucze odpadają', () => {
    expect(cleanLoot({ owned: ['folk', 'folk', 'none', 7, null, 'constructor', 'g:hydra'], plain: -3, better: 1.5, parts: '9', dry: NaN, level: 0, feats: {} }))
      .toEqual({ owned: ['folk', 'g:hydra'], plain: 0, better: 0, parts: 0, dry: 0, level: 1, feats: 0 });
    for (const junk of [undefined, null, 5, 'x', [], {}, { owned: 'folk' }]) expect(cleanLoot(junk)).toBeNull();
  });

  it('nieczytelny zapis: założone rzeczy zostają, a gra działa', () => {
    const worn: Loadout = { ...DEFAULT_LOADOUT, guns: { awp: no('nacre') } };
    for (const bad of ['{', 'null', '[]', '"x"', { xp: 6200, loot: 'x' }, { xp: 6200, loot: { owned: null, plain: 9 } }]) {
      const p = new Profile(store(bad), [worn]);
      expect(p.has('nacre'), JSON.stringify(bad)).toBe(true);
      expect(p.crates).toBeLessThanOrEqual(RETRO_MAX);
    }
  });

  it('gdy przepadło doświadczenie, a kolekcja nie, za odrabiane poziomy znów są skrzynki', () => {
    const p = new Profile(store({ xp: 'x', loot: loot({ level: 12, feats: 6 }) }));
    expect(p.data.loot).toMatchObject({ level: 1, feats: 0 });
  });
});

describe('skrzynki za mecz', () => {
  it('wygrana, awans i osiągnięcie dają po jednej, a piąty poziom lepszą', () => {
    // Poziom 5 zaczyna się od 2800 PD.
    const s = store({ xp: 2750, loot: loot({ level: 4 }) });
    const p = new Profile(s);
    const m = played(p);
    kill(m);
    kill(m, 'knife');
    expect([p.crates, p.earned]).toEqual([0, []]);
    m.score.T = 3;
    m.bus.emit('matchEnd', { winner: 'CT' });
    expect(p.rank.level).toBe(5);
    expect(p.earned).toEqual([{ why: 'win', better: false }, { why: 'level', better: true }, { why: 'feat', better: false }, { why: 'feat', better: false }]);
    expect(new Profile(s).data.loot).toMatchObject({ plain: 3, better: 1, level: 5, feats: 2 });
    // Koniec meczu liczy się raz.
    m.bus.emit('matchEnd', { winner: 'CT' });
    p.close();
    expect(p.crates).toBe(4);
  });

  it('przegrana i remis nie dają skrzynki za wynik, ale awans się liczy', () => {
    for (const winner of ['T', null] as const) {
      const p = new Profile(store({ xp: 515, feats: { first: 1 }, loot: loot({ feats: 1 }) }));
      const m = played(p);
      kill(m);
      m.score.T = m.score.CT = 1;
      m.bus.emit('matchEnd', { winner });
      expect(p.earned, String(winner)).toEqual([{ why: 'level', better: false }]);
    }
  });

  it('mecz przerwany nic nie daje, a zaległe skrzynki wydaje następny dograny', () => {
    const p = new Profile(store({ xp: 515, loot: loot() }));
    kill(played(p));
    p.close();
    expect(p.rank.level).toBe(2);
    expect([p.crates, p.earned]).toEqual([0, []]);
    const m = played(p);
    m.score.T = m.score.CT = 1;
    m.bus.emit('matchEnd', { winner: 'T' });
    expect(p.earned.map((r) => r.why)).toEqual(['level', 'feat']);
  });

  it('strzelnica i mecz samych botów nic nie dają', () => {
    const p = new Profile(store());
    p.earned = [{ why: 'win', better: false }];
    for (const cfg of [{ mode: 'training' }, { playerTeam: null }] as Partial<MatchConfig>[]) {
      const m = played(p, cfg);
      m.bus.emit('matchEnd', { winner: 'CT' });
      expect([p.crates, p.earned]).toEqual([0, []]);
    }
  });

  it('kilka awansów naraz to kilka skrzynek', () => {
    const l = loot({ level: 3 });
    expect(reward(l, 11, 0, 0).filter((r) => r.better)).toHaveLength(2);
    expect(l).toMatchObject({ plain: 6, better: 2, level: 11 });
  });
});
