/** Krótkofalówka: rozkazy gracza dla botów i meldunki, które słyszy tylko drużyna. */
export const RADIO_ORDERS = ['follow', 'goA', 'goB', 'hold', 'spread', 'drop'] as const;
export type RadioOrder = (typeof RADIO_ORDERS)[number];

export const RADIO_LINES = [...RADIO_ORDERS, 'roger', 'negative', 'enemy', 'enemies', 'bombSeen', 'bombDown', 'cover', 'clear', 'lastOne', 'save', 'thanks', 'mateFire'] as const;
export type RadioLine = (typeof RADIO_LINES)[number];

/** Treść meldunku; `place` to nazwa miejsca na mapie, którego dotyczy. */
export const RADIO_TEXT: Record<RadioLine, (place: string) => string> = {
  follow: () => 'Za mną!',
  goA: () => 'Idziemy na A!',
  goB: () => 'Idziemy na B!',
  hold: () => 'Trzymajcie pozycje!',
  spread: () => 'Rozproszyć się, gramy swoje.',
  drop: () => 'Rzućcie mi broń!',
  roger: () => 'Przyjąłem.',
  negative: () => 'Nie dam rady.',
  enemy: (p) => (p ? `Wróg: ${p}!` : 'Widzę wroga!'),
  enemies: (p) => (p ? `Jest ich kilku: ${p}!` : 'Jest ich kilku!'),
  bombSeen: (p) => (p ? `Widzę bombę: ${p}!` : 'Widzę bombę!'),
  bombDown: (p) => (p ? `Bomba leży: ${p}.` : 'Bomba leży.'),
  cover: () => 'Osłaniajcie mnie!',
  clear: (p) => (p ? `${p}: czysto.` : 'Czysto.'),
  lastOne: () => 'Został ostatni.',
  save: () => 'Oszczędzamy broń.',
  thanks: () => 'Dzięki!',
  mateFire: () => 'Nie strzelaj do swoich!',
};
