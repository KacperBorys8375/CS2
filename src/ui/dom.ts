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

/** Uruchamia animację od nowa bez wymuszania przeliczenia układu. */
export function replay(e: Element, frames: Keyframe[], ms: number, easing = 'ease-out'): void {
  for (const a of e.getAnimations()) a.cancel();
  e.animate(frames, { duration: ms, easing, fill: 'both' });
}

export { plural } from '../state/text';

export function clock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const line = (d: string, w = 2): string => `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;

/** Własne piktogramy 24×24; wycięcia działają dzięki `fill-rule: evenodd` w arkuszu. */
export const ICON = {
  film: `${line('M4 5.500h16v13H4z', 2)}<path d="M10 9v6l5-3z"/>`,
  fast: '<path d="M3 5.500 11.500 12 3 18.500zM12 5.500 20.500 12 12 18.500z"/>',
  duel: `${line('M4 3.5 18.500 18M20 3.500 5.500 18', 2.6)}${line('M13.800 20.500 20.500 13.800M3.500 13.800 10.200 20.500', 2.2)}`,
  head: '<path d="M12 1a9.500 9.500 0 0 0-9.500 9.500c0 3.600 1.800 6.300 4.700 7.900V23h9.600v-4.600c2.900-1.600 4.700-4.300 4.700-7.900A9.500 9.500 0 0 0 12 1zm0 3.700a5.800 5.800 0 1 1 0 11.600 5.800 5.800 0 0 1 0-11.600zM11 6.500h2v2.700h-2zm0 5.300h2v2.700h-2zM8 9.500h2.700v2H8zm5.300 0H16v2h-2.700z"/>',
  wall: '<path d="M10 2h5v7.500h-5zM10 14.500h5V22h-5zM1 11h7v2H1zM17 7l6 5-6 5z"/>',
  smoke: '<path d="M7 19.500a5 5 0 0 1-.600-9.960A6 6 0 0 1 17.900 8.600a5.500 5.500 0 0 1-.900 10.900z"/>',
  blind: `<path d="M12 5C6.800 5 2.700 8.200 1 12c.700 1.600 1.800 3.100 3.300 4.300L16.500 5.900A12.500 12.500 0 0 0 12 5zm7.800 2.800-4.100 3.500a3.800 3.800 0 0 1-5 4.300l-3.300 2.800c1.400.400 3 .600 4.600.600 5.200 0 9.300-3.200 11-7a11.500 11.500 0 0 0-3.200-4.200z"/>${line('M3 21.500 21.500 3', 2.2)}`,
  noscope: `<path d="M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zm0 2.200a6.300 6.300 0 1 1 0 12.600 6.300 6.300 0 0 1 0-12.600z"/><path d="M11 1h2v7h-2zM11 16h2v7h-2zM1 11h7v2H1zM16 11h7v2h-7z"/>${line('M4 20 20 4', 2.2)}`,
  air: '<path d="M12 2 4 10.500l2 2 4.500-4.600V15h3V7.900l4.500 4.600 2-2zM4 19h16v2.500H4z"/>',
  armor: '<path d="M12 1.500 3.500 4.800V11c0 5.500 3.500 9.700 8.500 11.500 5-1.800 8.500-6 8.500-11.500V4.800z"/>',
  vest: '<path d="M6.600 1.800h2.700c.200 2.300 1.200 3.500 2.700 3.500s2.500-1.200 2.700-3.500h2.700l1 5.700 2.100 2.200v10.800c0 1-.700 1.700-1.700 1.700H5.200c-1 0-1.700-.700-1.700-1.700V9.700l2.100-2.200zM6.300 10.500v4h4.900v-4zm6.500 0v4h4.900v-4zM6.300 16.200v3.200h11.400v-3.200z"/>',
  helmet: '<path d="M12 1.500 3.500 4.800V11c0 5.500 3.500 9.700 8.500 11.500 5-1.800 8.500-6 8.500-11.500V4.800zM12 6c3.400 0 5.600 2.300 5.600 5.600v2.900h-3.200l-1.300-2.200H8.600L7.900 15H6.400v-3.400C6.400 8.300 8.600 6 12 6z"/>',
  helmetOnly: '<path d="M12 3.500c-5.600 0-9.500 3.900-9.500 9.200v4.800h3.600l1.600-4h6.600l2.200 4.500h5v-5.300c0-5.300-3.900-9.200-9.500-9.200zM8.300 19.500l-.900 1.700c1.200.800 2.800 1.300 4.600 1.300 1.700 0 3.200-.400 4.400-1.100l-.900-1.700a8 8 0 0 1-7.200-.200z"/>',
  health: '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>',
  bomb: `<path d="M3 6.500h5.400V10H3zm6.300 0h5.400V10H9.300zm6.300 0H21V10h-5.400zM3 19h5.400v3.500H3zm6.300 0h5.400v3.500H9.300zm6.300 0H21v3.500h-5.400zM2 11h20v7H2zm2.500 1.800v3.400h8v-3.400zm10.500 0v3.400h4.500v-3.400z"/>${line('M5.700 6V4.500C5.700 1 12 1 12 4.500', 1.700)}`,
  mag: `<path d="M8 2h8.500l-.600 9.500c-.100 3.500-1.200 6.500-3 10L5.500 19c1.700-3 2.300-5.300 2.400-8.500z"/>`,
  kit: `<path d="M12 11.300C8.700 9.800 7.500 6 9.300 2l2.700 4 2.700-4c1.800 4 .600 7.800-2.700 9.300z"/>${line('M10.700 11C7.600 13.900 6.600 17.400 7 21.500M13.300 11c3.100 2.900 4.100 6.400 3.700 10.500', 2.800)}`,
  target: '<path d="M12 2a10 10 0 1 0 10 10h-2.600A7.400 7.400 0 1 1 12 4.600zm0 5a5 5 0 1 0 5 5h-2.500A2.500 2.500 0 1 1 12 9.500zM15.200 7.200V4.300L18.300 1.200l.900 3.600 3.600.900-3.100 3.100h-2.900l-4.100 4.100-1.500-1.500z"/>',
  check: '<path d="m9.300 19.200-6.900-6.900 2.200-2.200 4.700 4.700L19.400 4.700l2.200 2.200z"/>',
  skull: '<path d="M12 2a8.700 8.700 0 0 0-8.700 8.700c0 2.700 1.200 4.900 3.200 6.400v4.400h2.600v-2.700h1.700v2.700h2.400v-2.700h1.700v2.700h2.600v-4.400c2-1.500 3.200-3.700 3.200-6.400A8.700 8.700 0 0 0 12 2zM8.400 13.600a2.300 2.300 0 1 1 0-4.600 2.300 2.300 0 0 1 0 4.600zm2.500 2.600L12 13.700l1.100 2.500zm4.700-2.600a2.300 2.300 0 1 1 0-4.600 2.300 2.300 0 0 1 0 4.600z"/>',
  clock: '<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm-1.200 4.500h2.400v5l3.600 3.500-1.700 1.700-4.300-4.200z"/>',
  star: '<path d="m12 1.800 3.100 6.700 7.200.900-5.300 5 1.400 7.200-6.400-3.600-6.400 3.600L7 14.400l-5.300-5 7.200-.900z"/>',
  dice: '<path d="M5 2h14a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3zm2.500 3.500a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm9 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm-4.500 4.500a2 2 0 1 0 0 4 2 2 0 0 0 0-4zm9 0a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/>',
  cart: '<path d="M1.500 3h3.700l1 3H22.500l-2.700 9.500H8L4.200 5.200H1.500zM9 17.200a2.100 2.100 0 1 1 0 4.200 2.100 2.100 0 0 1 0-4.200zm9 0a2.100 2.100 0 1 1 0 4.200 2.100 2.100 0 0 1 0-4.200z"/>',
  fall: '<path d="M10.800 2h2.400v11l4.300-4.300 1.700 1.700L12 17.600l-7.200-7.200 1.700-1.700 4.300 4.300zM4 19.500h16V22H4z"/>',
  blast: '<path d="m12 1 2.300 5.700L19.800 4l-2.300 5.700L23 12l-5.500 2.300 2.300 5.700-5.500-2.700L12 23l-2.300-5.700L4.200 20l2.300-5.700L1 12l5.500-2.300L4.200 4l5.500 2.700z"/>',
  flame: '<path d="M12.600 1c.700 4-1.300 5.700-3 7.900C8 11 6.300 12.900 6.300 16a6.200 6.200 0 0 0 12.400 0c0-3-1.500-5-2.300-6.200-.300 1.700-1 2.700-2 3.200C15.400 8.500 15 4 12.600 1zM12.300 21.500a3 3 0 0 1-3-3c0-2 1.500-3 2.400-4.800.400 1.800 3.500 2.500 3.500 5a3 3 0 0 1-2.900 2.800z"/>',
  bolt: '<path d="M14.500 1 4.500 13.500H11L8.500 23 19.500 9.500H13z"/>',
  blade: '<path d="M21.500 2.500C15 3.500 9.500 7.500 6.300 13l4.700 4.700C16.500 14.500 20.500 9 21.500 2.500zM5.300 14.500 9.500 18.700 8 20.200l-1.400-1.400-2.900 2.900-1.400-1.400 2.900-2.900L3.800 16z"/>',
  person: '<path d="M12 2.500a4.700 4.700 0 1 1 0 9.400 4.700 4.700 0 0 1 0-9.400zM3 21.500c0-5.300 3.600-8.200 9-8.200s9 2.900 9 8.200z"/>',
  play: '<path d="M6 3.500 20 12 6 20.500z"/>',
  pin: '<path d="M12 1.500a7.500 7.500 0 0 0-7.500 7.500c0 5.500 7.500 13.500 7.500 13.500S19.500 14.500 19.500 9A7.500 7.500 0 0 0 12 1.500zm0 4.700a2.800 2.800 0 1 1 0 5.600 2.800 2.800 0 0 1 0-5.600z"/>',
  home: '<path d="M12 2.500 1.500 11.700l1.700 1.900L5 12v9.500h5.500V15h3v6.500H19V12l1.800 1.600 1.700-1.900z"/>',
  gear: '<path fill-rule="evenodd" d="M10 1.500h4l.6 3 1.700.7 2.600-1.700 2.800 2.800-1.700 2.600.7 1.700 3 .6v4l-3 .6-.7 1.700 1.700 2.600-2.800 2.800-2.600-1.700-1.700.7-.6 3h-4l-.6-3-1.700-.7-2.600 1.700-2.800-2.800 1.700-2.600-.7-1.700-3-.6v-4l3-.6.7-1.700-1.700-2.600 2.800-2.800 2.600 1.700 1.700-.7zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z"/>',
  keys: '<path fill-rule="evenodd" d="M1 5h22v14H1zm3 3v2h2V8zm4 0v2h2V8zm4 0v2h2V8zm4 0v2h4V8zM4 12v2h3v-2zm5 0v2h2v-2zm4 0v2h2v-2zm4 0v2h3v-2zM7 16v1.500h10V16z"/>',
  crate: '<path d="M2 3.500h20V9H2zM3 10.500h6.500V14h5v-3.500H21V21H3z"/>',
  lock: '<path d="M12 1.500A5.500 5.500 0 0 0 6.500 7v3h-2v12h15V10h-2V7A5.500 5.500 0 0 0 12 1.500zM9 10V7a3 3 0 0 1 6 0v3zm3 3.500a1.800 1.800 0 0 1 1 3.300V19h-2v-2.200a1.800 1.800 0 0 1 1-3.300z"/>',
  eye: '<path d="M12 5C6.800 5 2.700 8.200 1 12c1.700 3.800 5.800 7 11 7s9.300-3.200 11-7c-1.700-3.800-5.800-7-11-7zm0 2.700a4.300 4.300 0 1 1 0 8.600 4.300 4.300 0 0 1 0-8.600zm0 2.300a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/>',
};

/** Kopiowanie działa też na stronie bez HTTPS (gra po adresie w sieci lokalnej). */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const t = el('textarea', 'offscreen');
    t.value = text;
    document.body.append(t);
    t.select();
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  }
}
