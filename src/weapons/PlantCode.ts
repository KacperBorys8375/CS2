/** Kod uzbrajania bomby: jeden rytm dla dłoni na klawiaturze, cyfr na wyświetlaczu i dźwięku klawiszy. */
export const CODE = '7355608';
/** Pierwsze naciśnięcie i odstęp między kolejnymi, w sekundach od początku podkładania. */
export const KEY_AT = 0.35;
export const KEY_GAP = 0.37;

/** Ile cyfr widać na ekranie po tylu sekundach podkładania. */
export function typedKeys(progress: number): number {
  return Math.max(0, Math.min(CODE.length, Math.floor((progress - KEY_AT) / KEY_GAP) + 1));
}

/** Klawisz cyfry na klawiaturze telefonicznej: kolumna 0–2 od lewej, wiersz 0–3 od góry. */
export function keyCell(digit: string): [col: number, row: number] {
  const d = Number(digit);
  return d === 0 ? [1, 3] : [(d - 1) % 3, Math.floor((d - 1) / 3)];
}
