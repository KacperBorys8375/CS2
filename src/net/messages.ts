/** Wiadomości sterujące (JSON): pokoje, drużyny, czat. Stan gry i komendy lecą binarnie — patrz `wire.ts`. */
import type { Difficulty } from '../ai/Difficulty';
import type { MapId, Team } from '../map/MapData';
import type { ModeId } from '../state/Modes';
import type { RadioOrder } from '../state/Radio';
import type { Loadout } from '../weapons/Skins';

/** Ustawienia pokoju, które wybiera gospodarz. */
export interface RoomSetup {
  difficulty: Difficulty;
  open: boolean;
  mode: ModeId;
  map: MapId;
}

export type Side = Team | 'spec';

export interface RoomInfo {
  code: string;
  host: string;
  players: number;
  max: number;
  difficulty: Difficulty;
  mode: ModeId;
  map: MapId;
  playing: boolean;
  score: { T: number; CT: number };
}

export interface RoomPlayer {
  id: number;
  name: string;
  side: Side;
  host: boolean;
  ping: number;
}

export interface RosterEntry {
  name: string;
  human: boolean;
  ping: number;
  loadout: Loadout;
  /** Czyje to ciało, gdy bota prowadzi poległy gracz. */
  pilot: number | null;
}

export interface RoomState {
  code: string;
  open: boolean;
  difficulty: Difficulty;
  mode: ModeId;
  map: MapId;
  playing: boolean;
  you: number;
  players: RoomPlayer[];
  /** Obsada miejsc w trwającym meczu, razem z botami. */
  roster: RosterEntry[];
}

export interface NetMatchInit {
  /** Który zawodnik jest mój; null = obserwator. */
  you: number | null;
  difficulty: Difficulty;
  mode: ModeId;
  map: MapId;
}

export type ToServer =
  /** `page` rozpoznaje tę samą otwartą stronę po zerwaniu łącza; żeton mogą mieć dwie karty naraz. */
  | { t: 'hello'; v: number; name: string; token: string; page?: string; loadout: Loadout }
  | { t: 'loadout'; loadout: Loadout }
  | { t: 'list' }
  | ({ t: 'create' } & RoomSetup)
  | { t: 'join'; code: string }
  | { t: 'leave' }
  | { t: 'side'; side: Side }
  | ({ t: 'set' } & RoomSetup)
  /** Prośba poległego gracza o ciało żywego bota. */
  | { t: 'takeover'; id: number }
  | { t: 'order'; order: RadioOrder }
  | { t: 'refund'; item: string }
  /** Zakup dla kolegi. */
  | { t: 'gift'; item: string }
  /** Wybrana karta przed rundą. */
  | { t: 'choose'; card: number }
  /** Znacznik dla drużyny w miejscu, na które gracz patrzy. */
  | { t: 'point' }
  /** Gospodarz kończy rozgrzewkę przed czasem. */
  | { t: 'ready' }
  | { t: 'start' }
  | { t: 'chat'; text: string; team: boolean }
  | { t: 'ping'; at: number; rtt: number };

export type ToClient =
  | { t: 'hello'; name: string; links: string[] | null }
  | { t: 'rooms'; list: RoomInfo[] }
  | { t: 'room'; room: RoomState | null }
  | { t: 'match'; init: NetMatchInit; roster: RosterEntry[] }
  /** Od następnej migawki gracz prowadzi to ciało. */
  | { t: 'body'; you: number }
  | { t: 'chat'; from: string; side: Side; team: boolean; text: string }
  | { t: 'pong'; at: number }
  | { t: 'error'; text: string };
