import { describe, expect, it } from 'vitest';
import { buildMap } from '../src/map/MapData';
import { NavGrid } from '../src/map/NavGrid';
import { Match } from '../src/state/Match';
import { DT } from './helpers';

const map = buildMap('arena');
const nav = new NavGrid(map);

describe('boty na arenie', () => {
  it.each([[5, 4], [2, 5], [1, 6]])('%i na %i rund: walka, bomba i brak zacięć', (teamSize, rounds) => {
    const m = new Match(map, nav, { playerTeam: null, playerName: '', difficulty: 'normal', seed: 11, teamSize, freezeTime: 2 });
    const seen = { kills: 0, plants: 0, ends: 0 };
    m.bus.on('kill', () => seen.kills++);
    m.bus.on('bombPlanted', (e) => {
      seen.plants++;
      expect(e.site).toBe('A');
    });
    m.bus.on('roundEnd', () => seen.ends++);
    m.start();
    for (let ticks = 0; m.round <= rounds && m.phase !== 'matchEnd' && ticks < rounds * 180 * 64; ticks++) {
      m.tick(DT);
      if (ticks % 16) continue;
      for (const c of m.combatants) {
        const { x, y, z } = c.body.pos;
        if (y < -0.2 || y > 6 || !map.isOpen(x, z)) throw new Error(`${c.name} poza mapą: ${x + 48}, ${y}, ${z + 48}`);
      }
    }
    expect(seen.ends).toBeGreaterThanOrEqual(rounds);
    expect(seen.kills).toBeGreaterThanOrEqual(rounds);
    expect(m.director.stuckEvents).toBeLessThanOrEqual(rounds);
  });
});
