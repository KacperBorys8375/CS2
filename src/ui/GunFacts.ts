/** Liczby porównawcze broni: te same w sklepie i przy wybieraniu zestawu. */
import { GUNS, type GunDef, type GunId } from '../weapons/WeaponDefs';
import { el } from './dom';

export const KIND: Record<GunDef['kind'], string> = {
  pistol: 'Pistolet', smg: 'Pistolet maszynowy', shotgun: 'Strzelba', mg: 'Karabin maszynowy', rifle: 'Karabin', sniper: 'Karabin snajperski', taser: 'Paralizator',
};

/** Celność 0–1 z rozrzutu na stojąco; snajperki liczone z lunetą. */
const accuracy = (g: GunDef): number => {
  const a = g.kind === 'sniper' ? g.alt : g.acc;
  return Math.max(0.08, 1 - (a.stand + a.spread) / 18);
};

const STATS: { name: string; value: (g: GunDef) => number; text: (g: GunDef) => string }[] = [
  { name: 'Obrażenia', value: (g) => (g.damage * (g.pellets?.length ?? 1)) / 120, text: (g) => (g.pellets ? `${g.pellets.length} × ${g.damage}` : String(g.damage)) },
  { name: 'Szybkostrzelność', value: (g) => g.rpm / 900, text: (g) => String(g.rpm) },
  { name: 'Celność', value: accuracy, text: (g) => String(Math.round(accuracy(g) * 100)) },
  { name: 'Mobilność', value: (g) => (g.speed - 180) / 65, text: (g) => String(g.speed) },
  { name: 'Przebijanie pancerza', value: (g) => g.armorPen, text: (g) => `${Math.round(g.armorPen * 100)}%` },
];

export const fact = (name: string, text: string): HTMLElement => el('div', 'fact', el('span', '', name), el('b', '', text));

export function gunFacts(id: GunId): HTMLElement[] {
  const g = GUNS[id];
  return [
    ...STATS.map((s) => {
      const bar = el('i');
      bar.style.transform = `scaleX(${Math.max(0.08, Math.min(1, s.value(g))).toFixed(2)})`;
      const f = fact(s.name, s.text(g));
      f.append(el('div', 'bar', bar));
      return f;
    }),
    fact('Magazynek', String(g.mag)), fact(g.shellReload ? 'Zapas nabojów' : 'Zapasowe magazynki', String(g.reserve)), fact('Za zabójstwo', `$${g.killReward}`),
  ];
}
