/** Kod celownika do wysłania koledze: 60 bitów w 12 znakach, z sumą kontrolną. */
import type { Settings } from './Settings';

export type CrosshairSettings = Pick<
  Settings,
  'xhStyle' | 'xhColor' | 'xhAlpha' | 'xhLength' | 'xhGap' | 'xhThickness' | 'xhOutline' | 'xhDot' | 'xhTee' | 'xhSplit' | 'xhRecoil'
>;

const STYLES = ['static', 'dynamic', 'split'] as const;
/** Bez liter mylonych z cyframi: I, L, O, U. */
const ABC = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const PREFIX = 'PSK';

/** Kolejne pola: liczba bitów, zapis i odczyt. */
const FIELDS: { bits: number; get: (s: CrosshairSettings) => number; set: (s: CrosshairSettings, v: number) => void }[] = [
  { bits: 2, get: (s) => STYLES.indexOf(s.xhStyle), set: (s, v) => (s.xhStyle = STYLES[v] ?? 'dynamic') },
  { bits: 24, get: (s) => parseInt(s.xhColor.slice(1), 16) || 0, set: (s, v) => (s.xhColor = `#${v.toString(16).padStart(6, '0')}`) },
  { bits: 5, get: (s) => Math.round(s.xhAlpha * 20), set: (s, v) => (s.xhAlpha = Math.min(1, Math.max(0.2, v / 20))) },
  { bits: 5, get: (s) => Math.round(s.xhLength * 2), set: (s, v) => (s.xhLength = Math.min(10, v / 2)) },
  { bits: 5, get: (s) => Math.round(s.xhGap * 2) + 10, set: (s, v) => (s.xhGap = Math.min(5, (v - 10) / 2)) },
  { bits: 4, get: (s) => Math.round(s.xhThickness * 2), set: (s, v) => (s.xhThickness = Math.min(4, Math.max(0.5, v / 2))) },
  { bits: 3, get: (s) => Math.round(s.xhOutline * 2), set: (s, v) => (s.xhOutline = Math.min(2, v / 2)) },
  { bits: 5, get: (s) => s.xhSplit, set: (s, v) => (s.xhSplit = Math.min(16, Math.max(1, v))) },
  { bits: 1, get: (s) => Number(s.xhDot), set: (s, v) => (s.xhDot = v === 1) },
  { bits: 1, get: (s) => Number(s.xhTee), set: (s, v) => (s.xhTee = v === 1) },
  { bits: 1, get: (s) => Number(s.xhRecoil), set: (s, v) => (s.xhRecoil = v === 1) },
];
const CHECK = 4n;

function checksum(n: bigint): bigint {
  let c = 5n;
  for (let x = n; x > 0n; x >>= 4n) c = (c * 7n + (x & 15n)) & 15n;
  return c;
}

export function encodeCrosshair(s: CrosshairSettings): string {
  let n = 0n;
  for (const f of FIELDS) n = (n << BigInt(f.bits)) | BigInt(Math.min((1 << f.bits) - 1, Math.max(0, f.get(s))));
  n = (n << CHECK) | checksum(n);
  let out = '';
  for (let i = 0; i < 12; i++, n >>= 5n) out = ABC[Number(n & 31n)] + out;
  return `${PREFIX}-${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8)}`;
}

/** Zwraca null, gdy kod jest uszkodzony albo pochodzi skądinąd. */
export function decodeCrosshair(code: string): CrosshairSettings | null {
  const t = code.trim().toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (!t.startsWith(PREFIX) || t.length !== PREFIX.length + 12) return null;
  let n = 0n;
  for (const ch of t.slice(PREFIX.length)) {
    const i = ABC.indexOf(ch);
    if (i < 0) return null;
    n = (n << 5n) | BigInt(i);
  }
  const sum = n & 15n;
  n >>= CHECK;
  if (checksum(n) !== sum) return null;
  const s = {} as CrosshairSettings;
  for (const f of [...FIELDS].reverse()) {
    f.set(s, Number(n & BigInt((1 << f.bits) - 1)));
    n >>= BigInt(f.bits);
  }
  return n === 0n ? s : null;
}

const base: CrosshairSettings = {
  xhStyle: 'dynamic', xhColor: '#32fa6e', xhAlpha: 1, xhLength: 4, xhGap: -2, xhThickness: 1, xhOutline: 0.5, xhDot: false, xhTee: false, xhSplit: 5, xhRecoil: false,
};
/** Gotowe wzory do wyboru jednym kliknięciem. */
export const PRESETS: { name: string; look: CrosshairSettings }[] = [
  { name: 'Dynamiczny', look: base },
  { name: 'Mały stały', look: { ...base, xhStyle: 'static', xhLength: 2, xhGap: -3 } },
  { name: 'Kropka', look: { ...base, xhStyle: 'static', xhLength: 0, xhDot: true, xhThickness: 2, xhColor: '#ffffff' } },
  { name: 'Dzielony', look: { ...base, xhStyle: 'split', xhLength: 5, xhGap: -1, xhColor: '#32fafa' } },
  { name: 'Litera T', look: { ...base, xhTee: true, xhLength: 3.5, xhColor: '#fafa32' } },
  { name: 'Retro', look: { ...base, xhLength: 7, xhGap: 0, xhThickness: 1, xhOutline: 0, xhAlpha: 0.85 } },
];
