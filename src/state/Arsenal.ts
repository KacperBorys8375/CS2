/** Zestaw broni do sklepu, jak w CS2: po pięć pistoletów, broni średniej i karabinów na stronę. Wybiera się go w menu, a sklep pokazuje tylko jego. */
import type { Team } from '../map/MapData';
import type { GunId } from '../weapons/WeaponDefs';
import { SHOP } from './Economy';

export const ARSENAL_COLS = ['pistols', 'mid', 'rifles'] as const;
export type ArsenalCol = (typeof ARSENAL_COLS)[number];
export type Arsenal = Record<Team, Record<ArsenalCol, GunId[]>>;
/** Miejsc w kolumnie, czyli też najwyższa cyfra w sklepie. */
export const ARSENAL_ROWS = 5;

export const DEFAULT_ARSENAL: Arsenal = {
  T: { pistols: ['glock', 'dualies', 'p250', 'tec9', 'deagle'], mid: ['mac10', 'mp7', 'nova', 'p90', 'negev'], rifles: ['galil', 'ak47', 'ssg08', 'sg553', 'awp'] },
  CT: { pistols: ['usp', 'dualies', 'p250', 'fiveseven', 'deagle'], mid: ['mp9', 'xm1014', 'nova', 'mag7', 'bizon'], rifles: ['m4a4', 'm4a1s', 'ssg08', 'famas', 'awp'] },
};

/** Pistolety, z którymi zaczyna się rundę. Stoją zawsze na pierwszym miejscu i tylko tam. */
export const STARTERS: Record<Team, readonly GunId[]> = { T: ['glock'], CT: ['usp', 'p2000'] };

/** Wszystko, co dana strona może wstawić do kolumny, w kolejności ze sklepu. */
export function arsenalPool(team: Team, col: ArsenalCol): GunId[] {
  return SHOP.filter((s) => (s.team === 'both' || s.team === team) && (col === 'mid' ? s.category === 'smg' || s.category === 'heavy' : s.category === col)).map((s) => s.id as GunId);
}

/** Czy broń może stać na tym miejscu. */
export function fitsSlot(team: Team, col: ArsenalCol, row: number, id: GunId): boolean {
  if (!arsenalPool(team, col).includes(id)) return false;
  return col !== 'pistols' || STARTERS[team].includes(id) === (row === 0);
}

/** Wstawia broń na miejsce. Jeśli stała gdzie indziej, zamienia się z tą, którą zastępuje. */
export function equip(a: Arsenal, team: Team, col: ArsenalCol, row: number, id: GunId): Arsenal {
  if (!fitsSlot(team, col, row, id)) return a;
  const list = [...a[team][col]];
  const from = list.indexOf(id);
  if (from >= 0) list[from] = list[row];
  list[row] = id;
  return { ...a, [team]: { ...a[team], [col]: list } };
}

/** Sprawdza zestaw z zapisu: złe, powtórzone i brakujące pozycje uzupełnia domyślnymi. */
export function cleanArsenal(raw: unknown): Arsenal {
  const part = (v: unknown, key: string): unknown => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[key] : undefined);
  const column = (team: Team, col: ArsenalCol): GunId[] => {
    const saved = part(part(raw, team), col);
    const list: GunId[] = [];
    for (let row = 0; row < ARSENAL_ROWS; row++) {
      const free = (id: GunId): boolean => !list.includes(id) && fitsSlot(team, col, row, id);
      const want = Array.isArray(saved) ? (saved[row] as GunId) : undefined;
      list.push(want && free(want) ? want : [...DEFAULT_ARSENAL[team][col], ...arsenalPool(team, col)].find(free)!);
    }
    return list;
  };
  const side = (team: Team): Record<ArsenalCol, GunId[]> => ({ pistols: column(team, 'pistols'), mid: column(team, 'mid'), rifles: column(team, 'rifles') });
  return { T: side('T'), CT: side('CT') };
}
