import { describe, expect, it } from 'vitest';
import { PRESETS, decodeCrosshair, encodeCrosshair } from '../src/ui/CrosshairCode';

describe('kod celownika', () => {
  it('odtwarza każdy gotowy wzór i skrajne wartości', () => {
    const extreme = { ...PRESETS[0].look, xhLength: 10, xhGap: -5, xhThickness: 4, xhOutline: 2, xhSplit: 16, xhAlpha: 0.2, xhRecoil: true, xhColor: '#ffffff' };
    for (const look of [...PRESETS.map((p) => p.look), extreme]) {
      const code = encodeCrosshair(look);
      expect(code).toMatch(/^PSK(-[0-9A-Z]{4}){3}$/);
      expect(decodeCrosshair(code)).toEqual(look);
      expect(decodeCrosshair(` ${code.toLowerCase()} `)).toEqual(look);
    }
  });

  it('odrzuca literówki i obce kody', () => {
    const code = encodeCrosshair(PRESETS[0].look);
    expect(decodeCrosshair('')).toBeNull();
    expect(decodeCrosshair('CSGO-abcde-abcde')).toBeNull();
    let caught = 0;
    for (let i = 4; i < code.length; i++) {
      if (code[i] === '-') continue;
      if (decodeCrosshair(code.slice(0, i) + (code[i] === '7' ? '8' : '7') + code.slice(i + 1)) === null) caught++;
    }
    expect(caught).toBeGreaterThanOrEqual(11);
  });
});
