import { describe, expect, it } from 'vitest';
import { VARIANTS } from '../src/engine/character/outfit';
import { ARSENAL_COLS, ARSENAL_ROWS, DEFAULT_ARSENAL, arsenalPool, cleanArsenal, equip, fitsSlot } from '../src/state/Arsenal';
import { createArms } from '../src/state/Combatant';
import { SHOP, shopItem } from '../src/state/Economy';
import { GUNS, type GunId } from '../src/weapons/WeaponDefs';
import { AGENTS, DEFAULT_LOADOUT, cleanLoadout } from '../src/weapons/Skins';

const TEAMS = ['T', 'CT'] as const;

describe('zestaw broni do sklepu', () => {
  it('domyślny ma w każdej kolumnie pięć różnych sztuk dozwolonych dla strony', () => {
    for (const t of TEAMS)
      for (const col of ARSENAL_COLS) {
        const list = DEFAULT_ARSENAL[t][col];
        expect(new Set(list).size).toBe(ARSENAL_ROWS);
        list.forEach((id, row) => expect(fitsSlot(t, col, row, id), `${t} ${col} ${row} ${id}`).toBe(true));
      }
  });

  it('do każdej broni ze sklepu prowadzi jakieś miejsce', () => {
    for (const t of TEAMS) {
      const all = ARSENAL_COLS.flatMap((c) => arsenalPool(t, c));
      const guns = SHOP.filter((s) => ['pistols', 'smg', 'heavy', 'rifles'].includes(s.category) && (s.team === 'both' || s.team === t)).map((s) => s.id);
      expect([...all].sort()).toEqual([...guns].sort());
      for (const col of ARSENAL_COLS) for (const id of arsenalPool(t, col)) expect([0, 1, 2, 3, 4].some((row) => fitsSlot(t, col, row, id)), id).toBe(true);
    }
  });

  it('wstawiona broń zastępuje poprzednią, a powtórzona zamienia się miejscami', () => {
    const a = equip(DEFAULT_ARSENAL, 'T', 'pistols', 3, 'cz75');
    expect(a.T.pistols).toEqual(['glock', 'dualies', 'p250', 'cz75', 'deagle']);
    expect(DEFAULT_ARSENAL.T.pistols[3]).toBe('tec9');
    expect(a.CT).toBe(DEFAULT_ARSENAL.CT);
    const b = equip(a, 'T', 'rifles', 0, 'awp');
    expect(b.T.rifles).toEqual(['awp', 'ak47', 'ssg08', 'sg553', 'galil']);
  });

  it('pistolet startowy zostaje na pierwszym miejscu, a obcej broni nie da się wstawić', () => {
    for (const [col, row, id] of [['pistols', 0, 'deagle'], ['pistols', 2, 'p2000'], ['rifles', 0, 'ak47'], ['mid', 1, 'm4a4']] as const) expect(equip(DEFAULT_ARSENAL, 'CT', col, row, id)).toBe(DEFAULT_ARSENAL);
    expect(equip(DEFAULT_ARSENAL, 'CT', 'pistols', 0, 'p2000').CT.pistols[0]).toBe('p2000');
  });

  it('uszkodzony zapis wraca do poprawnego zestawu', () => {
    for (const junk of [null, 7, 'x', [], {}, { T: 3 }, { T: { rifles: 'ak47' }, CT: { mid: [] } }]) expect(cleanArsenal(junk)).toEqual(DEFAULT_ARSENAL);
    const c = cleanArsenal({ T: { pistols: ['deagle', 'cz75', 'cz75', 'usp', 'r8'], rifles: ['m4a4', 'ak47', 'ak47', 'awp', 'constructor'] } });
    expect(c.T.pistols[0]).toBe('glock');
    expect(c.T.pistols[1]).toBe('cz75');
    expect(c.T.pistols[4]).toBe('r8');
    for (const col of ARSENAL_COLS) {
      expect(new Set(c.T[col]).size).toBe(ARSENAL_ROWS);
      c.T[col].forEach((id, row) => expect(fitsSlot('T', col, row, id)).toBe(true));
    }
    expect(cleanArsenal(JSON.parse(JSON.stringify(c)))).toEqual(c);
  });

  it('P2000 z zestawu trafia do ręki CT i przechodzi przez sieć', () => {
    const l = cleanLoadout({ ...DEFAULT_LOADOUT, p2000: true, agents: { T: 2, CT: 99 } });
    expect(l.p2000).toBe(true);
    expect(l.agents).toEqual({ T: 2, CT: 0 });
    expect(createArms('CT', l).secondary!.id).toBe('p2000');
    expect(createArms('T', l).secondary!.id).toBe('glock');
    expect(cleanLoadout({ p2000: 'tak' }).p2000).toBeUndefined();
  });

  it('sklep zna opis każdej broni, także podniesionej po przeciwniku', () => {
    for (const t of TEAMS) for (const id of Object.keys(GUNS) as GunId[]) expect(shopItem(id, t), `${t} ${id}`).toMatchObject({ id });
    expect(shopItem('molotov', 'T').name).not.toBe(shopItem('molotov', 'CT').name);
  });

  it('każdy strój ma swojego agenta', () => {
    for (const t of TEAMS) expect(AGENTS[t]).toHaveLength(VARIANTS);
  });
});
