/** Awatary: portret postaci sfotografowany przy wczytywaniu i inicjały. Zanim powstanie zdjęcie, rysowane jest popiersie w barwach drużyny. */
import type { Team } from '../map/MapData';
import type { Combatant } from '../state/Combatant';
import { agentOf } from '../weapons/Skins';
import { el } from './dom';

export const TEAM_NAME: Record<Team, string> = { T: 'Terroryści', CT: 'Antyterroryści' };
export const TEAM_COLOR: Record<Team, string> = { T: '#eabe54', CT: '#8dbdf2' };

/** Barwy zawodników w drużynie — te same na radarze, awatarze i w tabeli. */
const PLAYER_COLORS = ['#f3d63b', '#4aa8ff', '#39c06e', '#f08a2c', '#b77bea'];

export function playerColor(c: Combatant): string {
  return PLAYER_COLORS[c.id % PLAYER_COLORS.length];
}

/** Popiersia w polu 40×40: trzy warianty nakrycia głowy na drużynę. */
const HEADS: Record<Team, string[]> = {
  T: [
    '<path d="M20 6c6 0 9 4.300 9 10.500S25.500 29 20 29s-9-6.300-9-12.500S14 6 20 6z"/><path class="cut" d="M13 14.500h14v4H13z"/>',
    '<path d="M20 5.500c7 0 10 4 10.500 9L33 27l-6 3H13l-6-3 2.500-12.500c.500-5 3.500-9 10.500-9z"/><path class="cut" d="M14 14c4-2 8-2 12 0v5c-4 1.500-8 1.500-12 0z"/>',
    '<path d="M11 13c0-5 3.500-8 9-8s9 3 9 8l5 2v1.500H11z"/><path d="M12.500 17.500h15V21c0 4.500-3.500 8-7.500 8s-7.500-3.500-7.500-8z"/>',
  ],
  CT: [
    '<path d="M20 5c-7.500 0-11 5-11 11v4.500h3.500L14 17h12l1.500 3.500H31V16c0-6-3.500-11-11-11z"/><path d="M14 19h12v3.500c0 4-3 6.500-6 6.500s-6-2.500-6-6.500z"/>',
    '<path d="M20 5c-7.500 0-10.500 4.500-10.500 10v1h21v-1C30.500 9.500 27.500 5 20 5z"/><path d="M10 17.500h20v4.500H10z"/><path d="M14 23.500h12c0 3.500-3 6-6 6s-6-2.500-6-6z"/>',
    '<path d="M9 11c4-6 16-7.500 22-2l-1 4.500c-6-2-14-2-20 1z"/><path d="M12 15.500c5-2 11-2 16 0V20c0 5-4 9-8 9s-8-4-8-9z"/>',
  ],
};
const SHOULDERS = '<path d="M3 42c.500-8 7-11.500 17-11.500S36.500 34 37 42z"/>';

/** Zdjęcia kolejnych strojów każdej drużyny (patrz `Mannequin.portraits`). */
let photos: Record<Team, string[]> = { T: [], CT: [] };
export function setPortraits(p: Record<Team, string[]>): void {
  photos = p;
}
/** Zdjęcie agenta do menu; puste przed końcem wczytywania. */
export const agentPhoto = (team: Team, n: number): string => photos[team][n] ?? '';

function hash(s: string): number {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

export function avatar(c: Combatant, cls = ''): HTMLElement {
  const h = hash(c.name);
  // Odcień w ramach barwy drużyny: ciepły dla T, chłodny dla CT.
  const hue = c.team === 'T' ? 22 + (h % 26) : 198 + (h % 30);
  const light = 30 + ((h >> 5) % 9);
  const e = el('span', `av ${c.team.toLowerCase()} ${cls}`);
  e.style.setProperty('--a', `hsl(${hue} ${c.team === 'T' ? 52 : 46}% ${light}%)`);
  e.style.setProperty('--b', `hsl(${hue} ${c.team === 'T' ? 48 : 48}% ${light - 17}%)`);
  const list = photos[c.team];
  if (list.length) {
    // Ten sam strój, w którym zawodnik biega po mapie.
    const im = el('img');
    im.src = list[agentOf(c)];
    im.alt = '';
    im.draggable = false;
    e.append(im);
    e.classList.add('photo');
  } else e.innerHTML = `<svg viewBox="0 0 40 40" aria-hidden="true">${HEADS[c.team][(h >> 9) % 3]}${SHOULDERS}</svg>`;
  e.append(el('b', '', c.name.slice(0, 2).toUpperCase()));
  return e;
}

/** Godło drużyny na baner rundy i karty w menu. */
export function emblem(team: Team, cls = 'emblem'): HTMLElement {
  const e = el('span', `${cls} ${team.toLowerCase()}`);
  e.innerHTML = `<svg viewBox="0 0 40 40" aria-hidden="true">${HEADS[team][team === 'T' ? 1 : 0]}${SHOULDERS}</svg>`;
  return e;
}
