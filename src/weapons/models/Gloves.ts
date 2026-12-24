/** Wygląd rękawic z ekwipunku: materiały stref dłoni i wzór na grzbiecie. Kolejność jak w `GLOVES` ze Skins.ts. */
import { GLOVES } from '../Skins';
import type { GloveStyle } from './Hands';
import type { Surf } from './Materials';
import { glovePaint, type Extent, type PaintDef } from './Paints';

/** Wzory rozpięte leżą na rozwiniętej dłoni od nadgarstka (u = 0,2) przez kostki (0,6) do czubków palców (ok. 1). */
export const HAND_EXTENT: Extent = { from: -0.143, len: 0.235, zones: 0 };

export type GloveLook = Pick<GloveStyle, 'back' | 'palm' | 'pad' | 'cuff'> & { layer: number };

const cloth = (c: number, paint: 0 | 1 = 0): Surf => ({ c, r: 0.9, m: 0, t: 5, w: 0, paint });
const leather = (c: number, r = 0.55, paint: 0 | 1 = 0): Surf => ({ c, r, m: 0, t: 4, w: 0, paint });
const rubber = (c: number, r = 0.5, paint: 0 | 1 = 0): Surf => ({ c, r, m: 0, t: 3, w: 0.2, paint });

const looks: Record<string, Omit<GloveLook, 'layer'> & { paint?: PaintDef }> = {
  dune: { back: cloth(0xa98f63), palm: leather(0x5a4630), pad: rubber(0x6f5c3e, 0.6), cuff: cloth(0x77643f) },
  ranger: {
    back: cloth(0x4d5534, 1), palm: leather(0x24261c), pad: rubber(0x1b1d17, 0.55), cuff: cloth(0x2f3522),
    paint: { kind: 'camo', c: [0x4d5534, 0x6f7446, 0x2d3322, 0x50402a, 0x8a8a5c], p: [2, 2, 0.05], scale: 0.62, a: [0.9, 0], wear: 0 },
  },
  saddle: { back: leather(0x8a4a1e, 0.46), palm: leather(0x6b3714, 0.5), pad: leather(0x4d260d, 0.42), cuff: leather(0x3a1d0b, 0.5) },
  wraps: {
    back: cloth(0xcfc2a4, 1), palm: cloth(0xb8aa8a, 1), pad: cloth(0xc9bc9d, 1), cuff: cloth(0xa99b7c, 1),
    paint: { kind: 'wrap', c: [0xb9a987, 0xe0d5ba, 0x5a2018], p: [0.55], span: true, a: [0.96, 0], wear: 0 },
  },
  rally: {
    back: leather(0xb5161a, 0.44, 1), palm: leather(0x17181a, 0.5), pad: rubber(0x101113, 0.32), cuff: rubber(0x131416, 0.5),
    paint: { kind: 'sport', c: [0xb5161a, 0x141517, 0xf1f0ea], span: true, a: [0.4, 0], b: [0.32, 0], wear: 0 },
  },
  ink: {
    back: cloth(0x23262e, 1), palm: cloth(0x1c1e25, 1), pad: cloth(0x20222a, 1), cuff: cloth(0x15161b, 1),
    paint: { kind: 'wrap', c: [0x23262e, 0x5a6170, 0x2f7fd0], p: [0.9], span: true, a: [0.94, 0], wear: 0 },
  },
  track: {
    back: leather(0x1c1e21, 0.4, 1), palm: leather(0x0f1011, 0.5), pad: rubber(0xd05a12, 0.3), cuff: rubber(0x111214, 0.45),
    paint: { kind: 'twill', c: [0x0c0d0f, 0x5a6068, 0xd05a12], p: [40, 1], scale: 0.7, a: [0.3, 0.3], b: [0.2, 0.4], wear: 0 },
  },
  lime: {
    back: cloth(0x9fd61a, 1), palm: leather(0x202326, 0.55), pad: rubber(0x26292d, 0.4), cuff: cloth(0x1b1e21),
    paint: { kind: 'sport', c: [0x9fd61a, 0x24272b, 0xf4f7ec], span: true, a: [0.7, 0], b: [0.45, 0], wear: 0 },
  },
  hydra: {
    back: leather(0x1d7a68, 0.35, 1), palm: leather(0x14201e, 0.5), pad: leather(0x0e3a34, 0.3, 1), cuff: leather(0x0d1413, 0.5),
    paint: { kind: 'scales', c: [0x0c3f3c, 0x1f9c86, 0xa7e0b0, 0xcfd8c8], p: [9, 0.35], scale: 0.62, a: [0.28, 0.25], b: [0.3, 0.6], wear: 0 },
  },
  royal: {
    back: leather(0x4a1470, 0.5, 1), palm: leather(0x1d0a2b, 0.5), pad: rubber(0xd9a53a, 0.26), cuff: leather(0x260c39, 0.45),
    paint: { kind: 'scroll', c: [0x3d0f60, 0x5f1f8c, 0xe7b64a], p: [6, 1], scale: 0.62, a: [0.55, 0], b: [0.26, 0.9], wear: 0 },
  },
  patrol: { back: cloth(0x3a3d41), palm: leather(0x1a1b1d), pad: rubber(0x141517, 0.5), cuff: cloth(0x26282b) },
  thicket: {
    back: cloth(0x59603a, 1), palm: leather(0x2b2a1e), pad: rubber(0x23241b, 0.55), cuff: cloth(0x343b24, 1),
    paint: { kind: 'digi', c: [0x59603a, 0x343b24, 0x1b1d17, 0x8d8a60], scale: 0.5, a: [0.92, 0], wear: 0 },
  },
  mechanic: { back: cloth(0x17181a), palm: leather(0x7c5f39, 0.6), pad: rubber(0x8d6a0c, 0.5), cuff: rubber(0x101113, 0.6) },
  arctic: {
    back: cloth(0xb4b9ba, 1), palm: leather(0x4d5256, 0.6), pad: leather(0x7f8588, 0.55), cuff: cloth(0x9aa0a2, 1),
    paint: { kind: 'splinter', c: [0xb4b9ba, 0x8b9498, 0x626d74, 0xc6caca, 0x464f55], scale: 0.55, a: [0.9, 0], b: [0.9, 0], wear: 0 },
  },
  corduroy: {
    back: cloth(0x7a1420, 1), palm: cloth(0x5f0f19, 1), pad: cloth(0x6d121c, 1), cuff: cloth(0x3b0a10, 1),
    paint: { kind: 'wrap', c: [0x4a0a12, 0x74141f, 0xa8843c], p: [0.7], span: true, a: [0.94, 0], wear: 0 },
  },
  paddock: {
    back: leather(0x18191b, 0.46), palm: leather(0x8c1216, 0.5), pad: leather(0xd8d6ce, 0.4, 1), cuff: leather(0x8c1216, 0.5),
    // Szachownica tylko na kostkach i palcach: przy kciuku rozwinięcie dłoni jest skręcone.
    paint: { kind: 'racing', c: [0xb01218, 0xcfcdc4, 0x141416, 0xf2b21c], p: [1], scale: 0.75, a: [0.42, 0], b: [0.42, 0], wear: 0 },
  },
  constrictor: {
    back: leather(0xc9b48a, 0.4, 1), palm: leather(0x3b2a1a, 0.5), pad: leather(0x4e3822, 0.42), cuff: leather(0x2a1d12, 0.5),
    paint: { kind: 'python', c: [0xc9b48a, 0x7a5a34, 0x2a1d12, 0xe2d6b4], scale: 0.55, a: [0.42, 0], b: [0.32, 0], wear: 0 },
  },
  breaker: {
    back: leather(0x10294f, 0.42, 1), palm: leather(0x0b1526, 0.5), pad: leather(0x0d2140, 0.4), cuff: leather(0x0d2140, 0.5),
    paint: { kind: 'wave', c: [0xe6d9b8, 0x10294f, 0x2f6a98, 0xf4efe0, 0x9cc0cc], scale: 0.6, a: [0.44, 0], b: [0.4, 0], wear: 0 },
  },
  tigress: {
    back: leather(0xd9860f, 0.36, 1), palm: leather(0x1a120b, 0.5), pad: rubber(0x1d140c, 0.3), cuff: leather(0x1a120b, 0.45),
    paint: { kind: 'fang', c: [0x9c5a08, 0xd89a2a, 0x140d08, 0xf0cf80], scale: 0.55, a: [0.32, 0.6], b: [0.36, 0.1], wear: 0 },
  },
};

export const GLOVE_LOOKS: readonly (GloveLook | null)[] = GLOVES.map(({ id }) => {
  if (id === 'none') return null;
  const { paint, ...look } = looks[id];
  return { ...look, layer: paint ? glovePaint(paint) : -1 };
});
