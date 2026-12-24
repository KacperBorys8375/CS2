/** Tryby gry: długość meczu, liczebność, mapa i zasady. Sama rozgrywka jest w `Match`. */
import type { MapId, Team } from '../map/MapData';

export type ModeId = 'classic' | 'retake' | 'survival' | 'perks' | 'wingman' | 'duel' | 'deathmatch' | 'armsrace' | 'training';

export interface ModeDef {
  id: ModeId;
  name: string;
  desc: string;
  /** Mapy do wyboru; pierwsza jest domyślna. */
  maps: readonly MapId[];
  /** Zawodnicy w jednej drużynie. */
  teamSize: number;
  /** Rundy w połowie; wygrywa ten, kto pierwszy ma o jedną więcej. */
  half: number;
  /** Długość dogrywki w rundach na połowę; 0 = remis kończy mecz. */
  otHalf: number;
  freeze: number;
  roundTime: number;
  bomb: boolean;
  /** Odradzanie po tylu sekundach; 0 = śmierć do końca rundy. */
  respawn: number;
  /** Broń za darmo i w dowolnym miejscu. */
  freeBuy: boolean;
  /** Broń daje tryb, sklepu nie ma. */
  noShop?: boolean;
  /** Fale botów przeciw graczom, bez końca; jedna runda to jedna fala. */
  waves?: boolean;
  /** Co drugą rundę każdy wybiera atut na resztę meczu. */
  perks?: boolean;
  /** Kule, ogień i HE ranią też swoich, jak w turniejowych trybach CS2. */
  friendly?: boolean;
  /** Punkty drużyny kończące mecz bez rund (deathmatch). */
  target?: number;
}

export const MODES: Record<ModeId, ModeDef> = {
  classic: {
    id: 'classic', name: 'Klasyczny 5 na 5', desc: 'Bomba, ekonomia, do 13 wygranych rund', maps: ['piaskowiec', 'medyna'],
    teamSize: 5, half: 12, otHalf: 3, freeze: 15, roundTime: 115, bomb: true, respawn: 0, freeBuy: false, friendly: true,
  },
  retake: {
    id: 'retake', name: 'Odbijanie', desc: 'Bomba już tyka: odbij bombsite albo go utrzymaj', maps: ['piaskowiec', 'medyna', 'arena'],
    teamSize: 4, half: 6, otHalf: 2, freeze: 7, roundTime: 40, bomb: true, respawn: 0, freeBuy: false, noShop: true,
  },
  survival: {
    id: 'survival', name: 'Przetrwanie', desc: 'Fale coraz trudniejszych botów, solo albo ze znajomymi', maps: ['arena', 'piaskowiec', 'medyna'],
    teamSize: 4, half: 250, otHalf: 0, freeze: 15, roundTime: Infinity, bomb: false, respawn: 0, freeBuy: false, waves: true,
  },
  perks: {
    id: 'perks', name: 'Atuty', desc: 'Klasyczne rundy, a co drugą wybierasz ulepszenie na resztę meczu', maps: ['piaskowiec', 'medyna'],
    teamSize: 5, half: 6, otHalf: 2, freeze: 14, roundTime: 115, bomb: true, respawn: 0, freeBuy: false, perks: true,
  },
  wingman: {
    id: 'wingman', name: 'Skrzydłowi 2 na 2', desc: 'Mała mapa, jeden bombsite, do 9 rund', maps: ['arena'],
    teamSize: 2, half: 8, otHalf: 2, freeze: 10, roundTime: 90, bomb: true, respawn: 0, freeBuy: false, friendly: true,
  },
  duel: {
    id: 'duel', name: 'Pojedynek 1 na 1', desc: 'Ty przeciw jednemu botowi, do 9 rund', maps: ['arena'],
    teamSize: 1, half: 8, otHalf: 2, freeze: 6, roundTime: 75, bomb: true, respawn: 0, freeBuy: false,
  },
  deathmatch: {
    id: 'deathmatch', name: 'Deathmatch', desc: 'Drużynowa strzelanina z odradzaniem i darmową bronią', maps: ['piaskowiec', 'medyna', 'arena'],
    teamSize: 5, half: 1, otHalf: 0, freeze: 3, roundTime: 600, bomb: false, respawn: 2.5, freeBuy: true, target: 75,
  },
  armsrace: {
    id: 'armsrace', name: 'Wyścig zbrojeń', desc: 'Każdy frag to nowa broń, ostatni zadaje nóż', maps: ['arena', 'piaskowiec', 'medyna'],
    teamSize: 4, half: 1, otHalf: 0, freeze: 3, roundTime: 900, bomb: false, respawn: 2, freeBuy: false, noShop: true,
  },
  training: {
    id: 'training', name: 'Strzelnica', desc: 'Nieskończona amunicja, tor kul i lot granatów, boty bez broni', maps: ['arena', 'piaskowiec', 'medyna'],
    teamSize: 5, half: 1, otHalf: 0, freeze: 0, roundTime: 3600, bomb: false, respawn: 1.5, freeBuy: true,
  },
};
export const MODE_IDS = Object.keys(MODES) as ModeId[];
/** Tryby dostępne w grze przez sieć. */
export const NET_MODES: readonly ModeId[] = MODE_IDS.filter((id) => id !== 'training');

/** Miejsca dla ludzi w drużynie; w Przetrwaniu atakują same boty. */
export function seatsOf(mode: ModeId, team: Team): number {
  return MODES[mode].waves && team === 'T' ? 0 : MODES[mode].teamSize;
}

/** Mapa dozwolona w trybie: wybrana albo domyślna. */
export function mapFor(mode: ModeId, want?: MapId): MapId {
  const { maps } = MODES[mode];
  return want && maps.includes(want) ? want : maps[0];
}
