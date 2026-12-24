/** Wspólny scenariusz: kilka rund bot-kontra-bot i kontrola niezmienników symulacji. */
import { describe, expect, it } from 'vitest';
import type { Difficulty } from '../src/ai/Difficulty';
import { Match } from '../src/state/Match';
import { MAX_MONEY } from '../src/state/Economy';
import { MAP_SIZE } from '../src/map/MapData';
import { DT, map, nav } from './helpers';

export function botMatch(difficulty: Difficulty, seed: number, rounds: number): void {
  describe(`boty: ${difficulty}`, () => {
    it(`${rounds} rund bez zacięć, wypadania z mapy i błędów ekonomii`, () => {
      const m = new Match(map, nav, { playerTeam: null, playerName: '', difficulty, seed, freezeTime: 4 });
      const seen = { kills: 0, shots: 0, nades: 0, plants: 0, ends: 0 };
      m.bus.on('kill', () => seen.kills++);
      m.bus.on('shot', () => seen.shots++);
      m.bus.on('nadeThrow', () => seen.nades++);
      m.bus.on('bombPlanted', () => seen.plants++);
      m.bus.on('roundEnd', () => seen.ends++);
      m.start();
      const half = MAP_SIZE / 2;
      let ticks = 0;
      const limit = rounds * 2 * 190 * 64;
      // Bomba leży w co trzeciej rundzie, więc kilka rund bez niej to jeszcze nie błąd: wtedy gramy dalej.
      while ((m.round <= rounds || (!seen.plants && m.round <= rounds * 2)) && m.phase !== 'matchEnd' && ticks < limit) {
        m.tick(DT);
        if (ticks++ % 16) continue;
        for (const c of m.combatants) {
          const p = c.body.pos;
          if (!Number.isFinite(p.x + p.y + p.z + c.yaw + c.pitch)) throw new Error(`NaN u ${c.name}`);
          if (p.y < -0.2 || Math.abs(p.x) > half || Math.abs(p.z) > half) throw new Error(`${c.name} wypadł z mapy: ${p.toArray()}`);
          if (c.money < 0 || c.money > MAX_MONEY) throw new Error(`kasa ${c.money}`);
        }
      }
      expect(seen.ends).toBeGreaterThanOrEqual(rounds);
      expect(m.score.T + m.score.CT).toBe(seen.ends);
      expect(seen.kills).toBeGreaterThan(rounds * 3);
      expect(seen.shots).toBeGreaterThan(seen.kills * 2);
      expect(seen.plants).toBeGreaterThan(0);
      if (difficulty !== 'easy') expect(seen.nades).toBeGreaterThan(0);
      expect(m.director.stuckEvents).toBeLessThan(rounds * 3);
    });
  });
}
