/** Widok przez optykę: pełna luneta snajperska albo celownik optyczny karabinu (SG 553, AUG), który nie zasłania boków. */
import { activeGun, type Combatant } from '../state/Combatant';
import { GUNS } from '../weapons/WeaponDefs';
import { el, setClass, setStyle } from './dom';

/** Obudowy w jednostkach 0–1000 wokół środka tarczy; promień otworu to 360. */
const HOUSING: Record<'sg553' | 'aug', string> = {
  // Pudełkowy pryzmat z pokrętłem u góry i po prawej, na szybkim montażu.
  sg553: `<path class="far" d="M268 838h464l78 320H190z"/><path class="far" d="M300 872h400v26H300zM286 930h428v20H286zM270 986h460v22H270z"/>
    <path class="side" d="M424 106h152v-60q0-14-14-14H438q-14 0-14 14z"/><path class="edge" d="M446 36v52M470 36v52M494 36v52M518 36v52M542 36v52"/>
    <path class="side" d="M886 424h66q14 0 14 14v124q0 14-14 14h-66z"/>`,
  // Okrągła tuba na dwóch wspornikach ze szczerbinką zapasową.
  aug: `<path class="far" d="M392 846q-14 88-92 154l-90 158h580l-90-158q-78-66-92-154z"/><path class="far" d="M452 912h96v246h-96z"/>
    <path class="side" d="M440 112h120V84H440z"/><path class="side" d="M452 84V52h26v32zM522 84V52h26v32z"/>`,
};
const RETICLE: Record<'sg553' | 'aug', string> = {
  // Szewron z kreskami opadu; jego wierzchołek to punkt celowania.
  sg553: `<path class="dark" d="M160 500h210M630 500h210M500 676v164"/><path class="dark" d="M482 590h36M487 632h26"/>
    <path class="glow fill" d="M500 500l22 37h-11l-11-19-11 19h-11z"/>`,
  // Kropka w cienkim pierścieniu.
  aug: `<circle class="dark" cx="500" cy="500" r="74"/><path class="dark" d="M160 500h232M608 500h232M500 608v232"/>
    <circle class="glow fill" cx="500" cy="500" r="5.5"/>`,
};

function picture(cls: string, body: string): HTMLElement {
  const box = el('div', cls);
  box.innerHTML = `<svg viewBox="0 0 1000 1000" aria-hidden="true">${body}</svg>`;
  return box;
}

function sight(id: 'sg553' | 'aug'): { root: HTMLElement; body: HTMLElement } {
  const body = picture('housing', `<defs>
      <linearGradient id="sm-${id}" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="#4a4f53"/><stop offset="0.28" stop-color="#1d2022"/><stop offset="0.72" stop-color="#121415"/><stop offset="1" stop-color="#2b2f31"/></linearGradient>
      <radialGradient id="sg-${id}"><stop offset="0.82" stop-color="#0a1418" stop-opacity="0"/><stop offset="0.95" stop-color="#0a1418" stop-opacity="0.32"/><stop offset="1" stop-color="#05080a" stop-opacity="0.85"/></radialGradient>
    </defs>${HOUSING[id]}
    <circle cx="500" cy="500" r="384" fill="none" stroke="url(#sm-${id})" stroke-width="42"/>
    <circle cx="500" cy="500" r="404" fill="none" stroke="#000" stroke-opacity="0.55" stroke-width="3"/>
    <circle cx="500" cy="500" r="391" fill="none" stroke="#8d979c" stroke-opacity="0.2" stroke-width="2"/>
    <circle cx="500" cy="500" r="365" fill="url(#sg-${id})"/>
    <path class="coat" d="M212 330A336 336 0 0 1 420 174"/><path class="coat low" d="M800 652A336 336 0 0 1 640 806"/>`);
  return { root: el('div', `sight ${id}`, el('div', 'dim'), body, picture('reticle', RETICLE[id])), body };
}

/** Najszersze rozmycie kresek od środka i najwęższe, które w ogóle widać (px przy 1080p). */
const BLUR_MAX = 72;
const BLUR_MIN = 5;

export class ScopeOverlay {
  private readonly lines = [el('div', 'line h'), el('div', 'line v')];
  private readonly blurs = [el('div', 'blur h'), el('div', 'blur v')];
  private readonly scope = el('div', 'scope', el('div', 'lens'), ...this.blurs, ...this.lines);
  private wide = 0;
  private readonly sights = { sg553: sight('sg553'), aug: sight('aug') };
  readonly nodes = [this.scope, this.sights.sg553.root, this.sights.aug.root];

  /**
   * `recoilX/Y` — o ile pikseli lufa odeszła od środka ekranu; obudowa idzie za nią, a znak zostaje na środku.
   * `spread` to promień rozrzutu w pikselach: kreski lunety rozmywają się na tyle, na ile kula może odejść, więc widać, kiedy strzał będzie celny.
   */
  update(scoped: boolean, c: Combatant | null, recoilX: number, recoilY: number, spread: number, dt: number): void {
    const g = scoped && c ? activeGun(c) : null;
    const small = g !== null && GUNS[g.id].zoom?.optic === 'sight';
    setClass(this.scope, 'on', scoped && !small);
    if (scoped && !small) {
      const unit = innerHeight / 1080;
      const goal = Math.min(spread, BLUR_MAX * unit);
      this.wide += (goal - this.wide) * (1 - Math.exp(-dt * 40));
      const w = Math.max(0, this.wide - BLUR_MIN * unit);
      const k = Math.min(1, w / (10 * unit));
      setStyle(this.blurs[0], 'transform', `scaleY(${(this.wide / 50).toFixed(3)})`);
      setStyle(this.blurs[1], 'transform', `scaleX(${(this.wide / 50).toFixed(3)})`);
      for (const b of this.blurs) setStyle(b, 'opacity', (k * (0.34 + 0.4 * Math.exp((-w / unit) * 0.045))).toFixed(2));
      for (const l of this.lines) setStyle(l, 'opacity', (1 - 0.8 * k).toFixed(2));
    } else this.wide = BLUR_MAX;
    for (const id of ['sg553', 'aug'] as const) {
      const s = this.sights[id];
      const on = small && (g!.id === id || (id === 'aug' && g!.id !== 'sg553'));
      setClass(s.root, 'on', on);
      if (on) setStyle(s.body, 'transform', `translate(${(recoilX * 0.3).toFixed(1)}px,${(recoilY * 0.3).toFixed(1)}px)`);
    }
  }
}
