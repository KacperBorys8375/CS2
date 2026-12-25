/** Klawisz na podpowiedzi w grze: zawsze ten, który gracz ma teraz przypisany. */
import { keys, type Action } from '../engine/Keys';
import { el, setText } from './dom';

export function keycap(a: Action): HTMLElement {
  const k = el('kbd', '', keys.label(a));
  keys.onChange(() => setText(k, keys.label(a)));
  return k;
}
