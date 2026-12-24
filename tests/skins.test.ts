import { afterEach, describe, expect, it, vi } from 'vitest';
import { Rng } from '../src/engine/math';
import { SET_COUNT, SettingsStore } from '../src/ui/Settings';
import {
  DEFAULT_LOADOUT, GLOVES, KNIFE_IDS, RARITIES, SEEDS, SKINS, WEARS, cleanLoadout, packTune, rollLoadout, shuffleLoadout, skinFits, starterLoadout, unpackTune, type ModelId,
} from '../src/weapons/Skins';
import { GUNS, type GunId } from '../src/weapons/WeaponDefs';
import { createWeaponModel, worldWeaponGeometry } from '../src/weapons/WeaponModels';
import { HandRig } from '../src/weapons/models/Hands';
import { TEX, paintBits } from '../src/weapons/models/Materials';
import { WORLD_LAYERS, ZONE, paintFit, paintLayer, paintTones } from '../src/weapons/models/Paints';
import { GLOVE_LOOKS } from '../src/weapons/models/Gloves';
import { COUNTER_AT } from '../src/weapons/models/Counter';
import { Raycaster, Vector2, Vector3, Vector4, type BufferAttribute, type Mesh } from 'three';

const idOf = (id: string): number => SKINS.findIndex((s) => s.id === id);

describe('malowania', () => {
  it('każde ma nazwę, własny identyfikator i poprawną rzadkość', () => {
    for (const list of [SKINS, GLOVES]) {
      expect(new Set(list.map((s) => s.id)).size).toBe(list.length);
      expect(new Set(list.map((s) => s.name)).size).toBe(list.length);
      for (const s of list) {
        expect(s.name.trim().length, s.id).toBeGreaterThan(2);
        expect(RARITIES[s.rarity], s.id).toBeDefined();
      }
    }
    expect(SKINS[0].id).toBe('none');
    expect(GLOVES[0].id).toBe('none');
    // Każda rzadkość coś zawiera, więc siatka ekwipunku pokazuje wszystkie kolory.
    expect(new Set(SKINS.map((s) => s.rarity)).size).toBe(RARITIES.length);
    expect(WORLD_LAYERS).toBe(SKINS.length - 1);
    expect(GLOVE_LOOKS).toHaveLength(GLOVES.length);
  });

  it('wyposażenie z zapisu albo z sieci traci wszystko, czego nie znamy', () => {
    for (const junk of [null, undefined, 7, 'x', [], {}, { guns: null, knife: 3 }, { guns: [1, 2], gloves: '1' }]) expect(cleanLoadout(junk)).toEqual(DEFAULT_LOADOUT);
    const l = cleanLoadout({
      knife: 'karambit', knifeSkin: idOf('sundown'), gloves: 2, extra: 1,
      guns: { ak47: idOf('dragon'), awp: 1.5, m4a4: -1, deagle: SKINS.length, glock: '3', usp: NaN, knife: 4, __proto__: 5, nic: 1, p250: 0 },
    });
    expect(l).toEqual({ knife: 'karambit', knifeSkin: idOf('sundown'), gloves: 2, guns: { ak47: idOf('dragon') }, tune: {} });
    // Malowanie nie pasuje do rodzaju broni.
    expect(cleanLoadout({ knifeSkin: idOf('board'), guns: { ak47: idOf('stonewash') } })).toEqual(DEFAULT_LOADOUT);
    expect(cleanLoadout({ knife: 'constructor', gloves: GLOVES.length })).toEqual(DEFAULT_LOADOUT);
  });

  it('stan, wzór i licznik wchodzą do jednej liczby, a śmieci z sieci odpadają', () => {
    for (const wear of [0, WEARS.length - 1]) for (const seed of [0, 1, SEEDS - 1]) for (const count of [true, false]) expect(unpackTune(packTune({ wear, seed, count }))).toEqual({ wear, seed, count });
    expect(packTune({ wear: WEARS.length - 1, seed: SEEDS - 1, count: true })).toBeLessThan(65536);
    const good = packTune({ wear: 3, seed: 77, count: true });
    // Nóż nie ma licznika, więc traci sam ten bit.
    expect(cleanLoadout({ tune: { ak47: good, knife: good, awp: 0, m4a4: -1, usp: 1.5, deagle: 65536, p250: 7, glock: 'x', nic: good } }).tune).toEqual({ ak47: good, knife: packTune({ wear: 3, seed: 77, count: false }) });
    for (const tune of [null, 5, 'x', [], [good]]) expect(cleanLoadout({ tune })).toEqual(DEFAULT_LOADOUT);
  });

  it('losowanie daje poprawne wyposażenie, a boty rzadkich malowań mają mało', () => {
    const rng = new Rng(5);
    const seen = new Array<number>(RARITIES.length).fill(0);
    let guns = 0, painted = 0;
    for (let i = 0; i < 300; i++) {
      const l = rollLoadout(rng);
      expect(cleanLoadout(l)).toEqual(l);
      guns += Object.keys(GUNS).length;
      for (const k of Object.values(l.guns)) {
        painted++;
        seen[SKINS[k].rarity]++;
      }
    }
    expect(painted / guns).toBeGreaterThan(0.35);
    expect(painted / guns).toBeLessThan(0.45);
    expect(seen[0] + seen[1] + seen[2]).toBeGreaterThan(seen[4] + seen[5] + seen[6]);
    expect(seen[6]).toBeGreaterThan(0);
    const all = shuffleLoadout(rng);
    expect(cleanLoadout(all)).toEqual(all);
    expect(Object.keys(all.guns)).toHaveLength(Object.keys(GUNS).length);
    // Losowanie malowań nie rusza ustawień gracza.
    expect(shuffleLoadout(rng, { ...DEFAULT_LOADOUT, tune: { ak47: 24 } }).tune).toEqual({ ak47: 24 });
  });

  it('maluje korpus, a omija gumę, szkło, lunety i mosiądz', () => {
    const s = { c: 0x222222, r: 0.4, w: 0.5 };
    expect(paintBits({ ...s, m: 0.9, t: TEX.steel })).toBe(ZONE.body);
    expect(paintBits({ ...s, m: 0, t: TEX.poly })).toBe(ZONE.grip);
    expect(paintBits({ ...s, m: 0, t: TEX.wood })).toBe(ZONE.grip);
    for (const t of [TEX.rubber, TEX.cloth, TEX.leather]) expect(paintBits({ ...s, m: 0, t })).toBe(0);
    expect(paintBits({ ...s, m: 1, w: 0.2, c: 0xc79a45, t: TEX.steel })).toBe(0);
    expect(paintBits({ ...s, m: 1, w: 0.15, c: 0xb5b8bb, t: TEX.steel }) & ZONE.blade).toBe(ZONE.blade);
    expect(paintBits({ ...s, m: 0, t: TEX.rubber, paint: 1 })).toBe(ZONE.body | ZONE.blade);
    expect(paintBits({ ...s, m: 0.9, t: TEX.steel, paint: 0 })).toBe(0);
  });

  it('każda broń ma co malować, a przy nożu maluje się tylko ostrze', () => {
    const share = (id: ModelId, kind: number): number => {
      const a = (createWeaponModel(id).body.children[0] as Mesh).geometry.getAttribute('surf') as BufferAttribute;
      let n = 0;
      for (let i = 0; i < a.count; i++) if ((Math.round(a.getW(i) * 255) >> 3) & kind) n++;
      return n / a.count;
    };
    for (const id of Object.keys(GUNS) as GunId[]) {
      // Lufa, przyrządy i dźwignie zostają fabryczne, więc na obrzynie, który jest głównie lufą, maluje się mniej.
      expect(share(id, ZONE.body | ZONE.grip), id).toBeGreaterThan(0.2);
      const c = worldWeaponGeometry(id).getAttribute('color');
      expect(c.itemSize, id).toBe(4);
    }
    const blade = share('knife', ZONE.blade);
    expect(blade).toBeGreaterThan(0.05);
    expect(blade).toBeLessThan(0.95);
  });

  it('wzór mieści się na broni: gradient raz na całej długości, reszta kilka razy', () => {
    const f = new Vector4();
    for (const id of [...Object.keys(GUNS), 'knife'] as ModelId[]) {
      const knife = id === 'knife';
      const { extent: e } = createWeaponModel(id);
      paintFit(paintLayer(idOf('sundown')), e, 0, f);
      expect(e.from * f.x + f.z, id).toBeCloseTo(0.03);
      expect((e.from + e.len) * f.x + f.z, id).toBeCloseTo(0.97);
      // Każde ziarno zostawia przejście w granicach broni: szew nie może wejść na widoczną powierzchnię.
      for (let seed = 1; seed < SEEDS; seed++) {
        paintFit(paintLayer(idOf('sundown')), e, seed, f);
        const ends = [e.from * f.x + f.z, (e.from + e.len) * f.x + f.z].sort((a, b) => a - b);
        expect(ends[0], id).toBeGreaterThan(0.02);
        expect(ends[1], id).toBeLessThan(0.98);
      }
      paintFit(paintLayer(idOf('dragon')), e, 0, f);
      expect(e.len * f.x, id).toBeGreaterThan(0.6);
      const t = new Vector2();
      for (let k = 1; k < SKINS.length; k++) if (skinFits(k, knife)) expect(paintTones(paintLayer(k), e, knife, t).x & (knife ? ZONE.blade : e.zones), `${id} ${SKINS[k].id}`).toBeGreaterThan(0);
    }
  });

  it('ułożenie wzoru jest stałe dla ziarna, a różne ziarna dają różne ułożenia', () => {
    const e = createWeaponModel('ak47').extent;
    const at = (seed: number): string => paintFit(paintLayer(idOf('carrara')), e, seed, new Vector4()).toArray().join();
    expect(at(9)).toBe(at(9));
    expect(new Set(Array.from({ length: SEEDS }, (_, i) => at(i))).size).toBe(SEEDS);
  });

  it('licznik zabójstw leży na boku każdej broni', () => {
    const ray = new Raycaster(), from = new Vector3(), right = new Vector3(1, 0, 0);
    for (const id of Object.keys(GUNS) as GunId[]) {
      const m = createWeaponModel(id), [f, y, x, part] = COUNTER_AT[id];
      const host = part ? m.slide : m.body;
      for (const [df, dy] of [[0, 0], [-0.009, 0], [0.009, 0], [0, 0.0035], [0, -0.0035]]) {
        ray.set(from.set(-0.3, y + dy, -(f + df)), right);
        const hit = ray.intersectObject(host, true)[0];
        expect(hit, id).toBeDefined();
        // Podpowiedź przy błędzie: właściwe x to odległość trafienia minus 0,3.
        expect(Math.abs(hit.distance - 0.3 - x), `${id} x = ${(hit.distance - 0.3).toFixed(4)}`).toBeLessThan(0.0035);
      }
    }
  });

  it('zmiana rękawic nie tworzy nowej siatki dłoni', () => {
    const h = new HandRig(1, 'CT');
    const before = h.mesh.geometry;
    h.setTeam('CT', 5);
    expect(h.mesh.geometry).not.toBe(before);
    expect(h.mesh.geometry.getAttribute('position')).toBe(before.getAttribute('position'));
    h.setTeam('CT', 0);
    expect(h.mesh.geometry).toBe(before);
    expect(KNIFE_IDS).toContain('standard');
    expect(skinFits(0, true) && skinFits(0, false)).toBe(true);
  });
});

describe('zapis ekwipunku', () => {
  const load = (saved: unknown): SettingsStore => {
    let text = JSON.stringify(saved);
    vi.stubGlobal('localStorage', { getItem: () => text, setItem: (_: string, v: string) => (text = v) });
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) });
    return new SettingsStore();
  };
  afterEach(() => vi.unstubAllGlobals());

  it('stary zapis bez stanów, zestawów i ulubionych zachowuje cały wybór', () => {
    const old = { knife: 'butterfly', knifeSkin: idOf('frost'), gloves: 3, guns: { ak47: idOf('dragon'), awp: idOf('voltage') } };
    const { data } = load({ rev: 2, loadout: old });
    expect(data.loadout).toEqual({ ...old, tune: {} });
    expect([data.set, data.sets, data.stars]).toEqual([0, [], []]);
  });

  it('zestawy i ulubione wracają po zapisie, a śmieci odpadają', () => {
    const full = { ...starterLoadout(), tune: { ak47: packTune({ wear: 3, seed: 200, count: true }) } };
    const { data } = load({ rev: 2, set: 1, sets: [full, null, { guns: { ak47: 9999 } }, full], stars: ['dragon', 7, null, 'g:hydra'] });
    expect(data.sets).toEqual([full, null, DEFAULT_LOADOUT]);
    expect(data.stars).toEqual(['dragon', 'g:hydra']);
    expect(data.set).toBe(1);
    for (const set of [SET_COUNT, -1, 0.5]) expect(load({ rev: 2, set, sets: 'x', stars: {} }).data).toMatchObject({ set: 0, sets: [], stars: [] });
  });
});

describe('zestaw startowy', () => {
  it('składa się z istniejących malowań, które pasują do swojej broni', () => {
    const s = starterLoadout();
    expect(cleanLoadout(s)).toEqual(s);
    expect(Object.values(s.guns).every((k) => k > 0)).toBe(true);
    expect(s.knifeSkin).toBeGreaterThan(0);
  });
});
