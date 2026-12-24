import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { GUNS } from '../src/weapons/WeaponDefs';
import { maxSpeedOf, startReload } from '../src/weapons/WeaponSystem';
import { inaccuracyOf } from '../src/weapons/Ballistics';
import { arm, puppetMatch, run, runUntil } from './helpers';
import { LEECH_HP, PERKS, PERK_CASH, dealPerks, has, magOf, perkRound, type PerkId } from '../src/state/Perks';
import { MODES } from '../src/state/Modes';
import { START_MONEY } from '../src/state/Economy';
import type { Combatant } from '../src/state/Combatant';
import type { Match } from '../src/state/Match';

const bit = (id: PerkId): number => 1 << PERKS.findIndex((p) => p.id === id);
const hit = (m: Match, v: Combatant, a: Combatant | null, amount: number, weapon: 'ak47' | 'he' | 'bomb' = 'ak47'): void =>
  m.damage(v, a, { amount, group: 'chest', armorPen: 1, weapon, dir: new Vector3(1, 0, 0) });

function match(freezeTime = 2) {
  const { m, script } = puppetMatch({ mode: 'perks', teamSize: 2, freezeTime, playerTeam: 'CT', playerName: 'Ja' });
  return { m, script, h: m.human!, foe: m.team('T')[0] };
}

describe('atuty: wybór', () => {
  it('są trzy różne karty bez powtórek, a lista mieści się w szesnastu bitach', () => {
    const { m, h } = match();
    expect(PERKS.length).toBeLessThanOrEqual(16);
    h.perks = PERKS.slice(0, PERKS.length - 2).reduce((s, p) => s | bit(p.id), 0);
    expect(dealPerks(h, m.rng)).toEqual([PERKS.length - 2, PERKS.length - 1]);
    h.perks = 0;
    for (let i = 0; i < 40; i++) expect(new Set(dealPerks(h, m.rng)).size).toBe(3);
  });

  it('wybór jest jeden, działa od razu i zostaje na kolejne rundy oraz po zmianie stron', () => {
    const { m, h } = match();
    expect(h.offer).toHaveLength(3);
    expect(h.pick).toBe(-1);
    expect(m.combatants.filter((c) => !c.human).every((c) => c.perks !== 0)).toBe(true);
    h.offer = [PERKS.findIndex((p) => p.id === 'tough'), 0, 1];
    expect(m.choose(h, 0)).toBe(true);
    expect([h.hp, h.maxHp]).toEqual([125, 125]);
    expect(m.choose(h, 1)).toBe(false);
    run(m, 2.1);
    const { half } = MODES.perks;
    for (let r = 1; r <= half; r++) {
      for (const c of m.team(m.human!.team === 'T' ? 'CT' : 'T')) hit(m, c, null, 900);
      for (const c of m.team(m.human!.team === 'T' ? 'CT' : 'T')) if (c.alive) hit(m, c, null, 900);
      expect(runUntil(m, 8, () => m.phase === 'freeze')).toBe(true);
      expect(h.offer.length > 0).toBe(perkRound(m.round));
      expect(h.hp).toBe(125);
      runUntil(m, 4, () => m.phase === 'live');
    }
    expect(h.team).toBe('T');
    // Trzy rundy nieparzyste minęły bez kliknięcia, więc karty przyznały się same.
    expect(PERKS.filter((p) => has(h, p.id)).length).toBe(1 + Math.floor(half / 2));
  });
});

describe('atuty: działanie', () => {
  it('ekwipunek i pieniądze przychodzą na początku rundy', () => {
    const { m, h } = match();
    h.offer = [PERKS.findIndex((p) => p.id === 'cash'), PERKS.findIndex((p) => p.id === 'armor'), PERKS.findIndex((p) => p.id === 'nades')];
    m.choose(h, 0);
    expect(h.money).toBe(START_MONEY + PERK_CASH);
    h.perks |= bit('armor') | bit('nades');
    run(m, 2.1);
    for (const c of m.team('T')) hit(m, c, null, 900), c.alive && hit(m, c, null, 900);
    run(m, 0.5);
    const before = h.money;
    runUntil(m, 8, () => m.phase === 'freeze');
    expect(h.money).toBe(before + PERK_CASH);
    expect([h.armor, h.helmet, h.arms.nades.flash, h.arms.nades.he]).toEqual([100, true, 1, 1]);
  });

  it('magazynek, przeładowanie, prędkość i celność w ruchu', () => {
    const { m, h } = match(0.1);
    run(m, 0.2);
    arm(m, h, 'ak47');
    h.perks = 0;
    h.haste = 1;
    const speed = maxSpeedOf(h);
    const ak = GUNS.ak47;
    h.body.vel.set(5, 0, 0);
    const wild = inaccuracyOf(h, ak.acc, 5);
    h.perks = bit('mag') | bit('reload') | bit('sprint') | bit('steady');
    expect(inaccuracyOf(h, ak.acc, 5)).toBeLessThan(wild * 0.8);
    h.body.vel.set(0, 0, 0);
    expect(magOf(h, ak)).toBe(39);
    expect(magOf(h, GUNS.r8)).toBe(GUNS.r8.mag);
    h.arms.primary!.ammo = 5;
    startReload(m, h);
    expect(h.arms.reloadEnd - m.now).toBeCloseTo(ak.reload * 0.65);
    run(m, ak.reload * 0.65 + 0.1);
    expect(h.arms.primary!.ammo).toBe(39);
    expect(maxSpeedOf(h)).toBeCloseTo(speed * 1.07);
  });

  it('leczenie i adrenalina po zabójstwie, namiar i ostatnia szansa po trafieniu', () => {
    const { m, h, foe } = match(0.1);
    run(m, 0.2);
    foe.perks = 0;
    h.perks = bit('leech') | bit('rush') | bit('mark') | bit('stand');
    h.hp = 40;
    hit(m, h, foe, 900);
    expect([h.alive, h.hp]).toEqual([true, 1]);
    expect(foe.spottedUntil).toBeGreaterThan(m.now + 3);
    hit(m, foe, h, 900);
    expect(foe.alive).toBe(false);
    expect(h.hp).toBe(1 + LEECH_HP);
    run(m, 0.05);
    expect(h.haste).toBeCloseTo(1.18);
    hit(m, h, null, 900);
    expect(h.alive).toBe(false);
  });

  it('wybuchu bomby nie da się przeżyć', () => {
    const { m, h } = match(0.1);
    run(m, 0.2);
    h.perks = bit('stand');
    hit(m, h, null, 900, 'bomb');
    expect(h.alive).toBe(false);
  });
});
