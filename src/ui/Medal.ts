/** Medale za serie: tarcza, której przybywa skrzydeł i barwy razem z siłą medalu. */
import { MEDALS, MEDAL_IDS, type MedalCount, type MedalId } from '../state/Medals';
import { ICON, el } from './dom';

/** Liczba kresek pod czaszką albo liczba zabójstw bez śmierci. */
const MARK: Record<MedalId, number> = { double: 2, triple: 3, quad: 4, ace: 5, spree: 5, rampage: 10, legend: 20 };
const CREST = 'M32 7 51 14v19c0 12-8 20-19 26-11-6-19-14-19-26V14z';

export function medalIcon(id: MedalId): HTMLElement {
  const { tier } = MEDALS[id];
  const chain = id === 'double' || id === 'triple' || id === 'quad' || id === 'ace';
  const feather = (k: number): string => `<path d="M12 ${19 + k * 9} ${1 + k * 3} ${11 + k * 9}l${1 + k} 11L12 ${28 + k * 9}z"/>`;
  const wing = Array.from({ length: tier - 2 }, (_, k) => feather(k)).join('');
  const pips = Array.from({ length: MARK[id] }, (_, k) => `<path d="m${32 + (k - (MARK[id] - 1) / 2) * 5.6} 43 2.200 3.200-2.200 3.200-2.200-3.200z"/>`).join('');
  const face = chain
    ? `<g transform="translate(21.200 16.500) scale(0.9)">${ICON.skull}</g>${pips}`
    : `<text x="32" y="41" text-anchor="middle" font-size="23" font-weight="700">${MARK[id]}</text>`;
  const box = el('span', `medal-ico t${tier}`);
  box.innerHTML = `<svg viewBox="0 0 64 64" aria-hidden="true">${wing}<g transform="translate(64 0) scale(-1 1)">${wing}</g><path d="${CREST}"/><path class="in" d="${CREST}" transform="translate(3.200 3.200) scale(0.9)"/>${face}${
    tier === 5 ? `<g transform="translate(24.800 -1.500) scale(0.6)">${ICON.star}</g>` : ''}</svg>`;
  return box;
}

/** Medale z liczbą sztuk, od najcenniejszego. */
export function medalRow(count: MedalCount): HTMLElement[] {
  return MEDAL_IDS.filter((id) => count[id]).sort((a, b) => MEDALS[b].tier - MEDALS[a].tier).map((id) => {
    const e = el('span', 'medal-n', medalIcon(id), el('b', '', `×${count[id]}`));
    e.title = MEDALS[id].name;
    return e;
  });
}
