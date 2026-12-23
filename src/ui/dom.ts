/** Mały zestaw pomocników DOM: tworzenie elementów i zapis tylko przy zmianie. */
type Child = Node | string | null | undefined | false;

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...children: Child[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  for (const c of children) if (c) e.append(c);
  return e;
}

export function svg(markup: string, cls = 'ico'): HTMLElement {
  const s = el('span', cls);
  s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${markup}</svg>`;
  return s;
}

const texts = new WeakMap<Element, string>();
export function setText(e: Element, v: string): void {
  if (texts.get(e) === v) return;
  texts.set(e, v);
  e.textContent = v;
}

const flags = new WeakMap<Element, Map<string, boolean>>();
export function setClass(e: Element, cls: string, on: boolean): void {
  let m = flags.get(e);
  if (!m) flags.set(e, (m = new Map()));
  if (m.get(cls) === on) return;
  m.set(cls, on);
  e.classList.toggle(cls, on);
}

const styles = new WeakMap<HTMLElement, Map<string, string>>();
export function setStyle(e: HTMLElement, prop: string, v: string): void {
  let m = styles.get(e);
  if (!m) styles.set(e, (m = new Map()));
  if (m.get(prop) === v) return;
  m.set(prop, v);
  e.style.setProperty(prop, v);
}

export const ICON = {
  head: '<path d="M12 2a8 8 0 0 0-8 8c0 3 1.500 4.600 3 6v3h3v-2h1v2h2v-2h1v2h3v-3c1.500-1.400 3-3 3-6a8 8 0 0 0-8-8zM8.700 13a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm6.600 0a2 2 0 1 1 0-4 2 2 0 0 1 0 4z"/>',
  wall: '<path d="M3 4h8v4H3zm10 0h8v4h-8zM3 10h4v4H3zm6 0h6v4H9zm8 0h4v4h-4zM3 16h8v4H3zm10 0h8v4h-8z"/>',
  smoke: '<path d="M7 19a5 5 0 0 1-.600-9.960A6 6 0 0 1 17.900 8.100 5.500 5.500 0 0 1 17 19z"/>',
  blind: '<path d="M3.300 2 2 3.300l3.600 3.600A12 12 0 0 0 1 12c1.800 4 6 7 11 7 1.700 0 3.300-.350 4.700-1l4 4 1.300-1.300zM12 16.500A4.500 4.500 0 0 1 7.500 12c0-.800.200-1.500.560-2.100l6 6c-.620.380-1.320.600-2.060.600zM12 5c-1.300 0-2.500.200-3.650.560l2.200 2.200A4.500 4.500 0 0 1 16.240 13.400l3 3A12 12 0 0 0 23 12c-1.800-4-6-7-11-7z"/>',
  armor: '<path d="M12 2 4 5v6c0 5 3.400 9.300 8 11 4.600-1.700 8-6 8-11V5z"/>',
  helmet: '<path d="M12 2 4 5v6c0 5 3.400 9.300 8 11 4.600-1.700 8-6 8-11V5zm0 4a5 5 0 0 1 5 5v2h-3l-1 2h-6v-4a5 5 0 0 1 5-5z"/>',
  health: '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>',
  bomb: '<path d="M5 8h14v11H5zm3-4h2v3H8zm3 0h2v3h-2zm3 0h2v3h-2zM8 11v2h5v-2zm8 0a1 1 0 1 0 0 2 1 1 0 0 0 0-2zm-8 4v1.500h8V15z"/>',
  kit: '<path d="M14.800 3.200a5 5 0 0 0-3.300 6.600L3 18.300 5.700 21l8.500-8.500a5 5 0 0 0 6.600-3.300l-3.500 1.300-2.500-2.500z"/>',
  skull: '<path d="M12 2a8.500 8.500 0 0 0-8.500 8.500c0 2.700 1.200 5 3.200 6.500V21h10.600v-4c2-1.500 3.200-3.800 3.200-6.500A8.500 8.500 0 0 0 12 2zM8.500 13.500a2 2 0 1 1 0-4 2 2 0 0 1 0 4zm3.500 3-1-2h2zm3.500-3a2 2 0 1 1 0-4 2 2 0 0 1 0 4z"/>',
  clock: '<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 5v4.600l3.300 3.300-1.400 1.400L11 12.400V7z"/>',
  star: '<path d="m12 2 3 6.500 7 .800-5.200 4.800 1.400 7L12 17.600 5.800 21.100l1.400-7L2 9.300l7-.800z"/>',
  cart: '<path d="M2 3h3l1 3h16l-2.500 9H8L5 5H2zm6.500 14a2 2 0 1 1 0 4 2 2 0 0 1 0-4zm9 0a2 2 0 1 1 0 4 2 2 0 0 1 0-4z"/>',
  fall: '<path d="M11 2h2v12l4-4 1.500 1.500L12 18l-6.500-6.500L7 10l4 4zM4 20h16v2H4z"/>',
};
