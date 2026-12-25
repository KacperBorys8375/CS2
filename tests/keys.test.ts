import { describe, expect, it } from 'vitest';
import { ACTIONS, ACTION_IDS, Keys, canBind, cleanKeys, keyLabel } from '../src/engine/Keys';

describe('układ klawiszy', () => {
  it('domyślne klawisze się nie powtarzają i każdy da się przypisać', () => {
    const all = ACTION_IDS.flatMap((a) => [...ACTIONS[a].keys]).filter(Boolean) as string[];
    expect(new Set(all).size).toBe(all.length);
    for (const c of all) expect(canBind(c), c).toBe(true);
  });
  it('przypisany klawisz przechodzi do nowej czynności, a stara go traci', () => {
    const k = new Keys();
    const { map, from } = k.assign('jump', 1, 'WheelDown');
    expect(from).toBe('next');
    k.load(map);
    expect(k.slots('jump')).toEqual(['Space', 'WheelDown']);
    expect(k.of('WheelDown')).toEqual(['jump']);
    expect(k.slots('next')).toEqual(['', '']);
    expect(k.label('next')).toBe('–');
  });
  it('ten sam klawisz nie zajmuje obu miejsc jednej czynności, a powrót do domyślnych nic nie zapisuje', () => {
    const k = new Keys();
    k.load(k.assign('forward', 1, 'KeyW').map);
    expect(k.slots('forward')).toEqual(['', 'KeyW']);
    k.load(k.assign('forward', 0, 'KeyW').map);
    k.load(k.assign('forward', 1, 'ArrowUp').map);
    expect(k.assign('forward', 1, 'ArrowUp').map).toEqual({});
  });
  it('odrzuca klawisze zajęte przez grę i przeglądarkę oraz zepsuty zapis', () => {
    for (const c of ['Escape', 'Enter', 'F5', 'F11', 'MetaLeft', '', '<b>']) expect(canBind(c), c).toBe(false);
    expect(cleanKeys(null)).toEqual({});
    expect(cleanKeys('x')).toEqual({});
    expect(cleanKeys({ jump: ['Escape', 7], nic: ['KeyA', ''], use: 'KeyE', drop: ['Mouse3', ''] })).toEqual({ jump: ['', ''], drop: ['Mouse3', ''] });
  });
  it('podpowiedzi dostają polskie nazwy i dowiadują się o zmianie', () => {
    expect(['Space', 'Mouse0', 'Mouse3', 'WheelUp', 'KeyG', 'Digit7', 'Numpad3', 'ControlLeft'].map(keyLabel)).toEqual(['Spacja', 'LPM', 'Mysz 4', 'Kółko ↑', 'G', '7', 'Num 3', 'Ctrl']);
    const k = new Keys();
    let seen = '';
    k.onChange(() => (seen = k.label('buy')));
    k.load({ buy: ['KeyT', ''] });
    expect(seen).toBe('T');
    expect(k.codes).not.toContain('Mouse0');
  });
});
