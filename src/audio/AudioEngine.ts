/** Odtwarzanie: pozycjonowanie HRTF, tłumienie przez ściany, pogłos plener/tunel, limiter i ogłuszenie po flashu. */
import { Vector3 } from 'three';
import type { LightVolume } from '../map/LightVolume';
import { SOLID_SIGHT, type CollisionWorld, type SurfaceMat } from '../physics/CollisionWorld';
import type { Combatant } from '../state/Combatant';
import { activeGun, eyePos } from '../state/Combatant';
import { U } from '../physics/PlayerMovement';
import { magOf } from '../state/Perks';
import { BOMB_TIME, type DropItem, type Match } from '../state/Match';
import { GUNS, isGun, isNade, type GunDef, type GunId, type NadeId, type WeaponId } from '../weapons/WeaponDefs';
import { CODE, KEY_AT, KEY_GAP } from '../weapons/PlantCode';
import type { LitterKind } from '../engine/Litter';
import { smoothstep } from '../engine/math';
import { HIT_TAKES, SHOT_TAKES, SR, impulse, take, type SoundId } from './Synth';
import type { SoundBank } from './bank';
import { KNIFE_DRAW } from './knives';
import { RELOAD_FOLEY, type FoleyStep } from './foley';
import { Announcer } from './Announcer';
import { COUNTDOWN, Score, type Cue } from './Score';
import { cueSound } from './jobs';
import { RANGES, loudness, type RangeId } from './range';

interface PlayOpts {
  pos?: Vector3;
  gain?: number;
  rate?: number;
  /** Jak daleko niesie się dźwięk (tylko z `pos`). */
  range?: RangeId;
  delay?: number;
  /** Ile sygnału trafia do pogłosu. */
  wet?: number;
}

const STEP: Record<SurfaceMat, string> = { sand: 'sand', concrete: 'stone', brick: 'stone', plaster: 'stone', wood: 'wood', metal: 'metal', tile: 'tile', cloth: 'sand' };
/** W tym zakresie odległości bliski trzask przechodzi w daleki huk. */
const FAR_FROM = 18;
const FAR_TO = 52;
/** Dalej niż tyle nie słychać obsługi broni ani noża (1100 jednostek). */
const MECH_REACH = 28;
/** Od takiej części magazynka strzały dostają metaliczny stuk podajnika. */
const LOW_AMMO = 0.25;

interface Loop {
  src: AudioBufferSourceNode;
  gain: GainNode;
  filter: BiquadFilterNode;
  pos: Vector3;
  level: number;
  range: RangeId;
}
/** Daleki huk jest wspólny dla klasy broni — te różnią się wysokością. */
const PITCH: Partial<Record<GunId, number>> = { ak47: 0.94, galil: 1, m4a4: 1.08, famas: 1.13, ssg08: 1.14, awp: 0.95, deagle: 0.82, ump45: 0.85, p90: 1.12,
  p2000: 1.05, dualies: 1.12, cz75: 0.96, r8: 0.76, mp7: 1.16, bizon: 0.92,
  negev: 0.93, m249: 1.05, sg553: 1.03, aug: 1.1, g3sg1: 1.08, scar20: 1.2, xm1014: 1.1, mag7: 1.04, sawedoff: 0.88 };
/** Granaty różnią się masą: ten sam gest brzmi przy każdym inaczej. */
const NADE_RATE: Record<NadeId, number> = { he: 0.9, flash: 1.14, smoke: 0.98, decoy: 1.06, molotov: 0.86 };
/** Kroki przeładowania karabinu maszynowego, zgrane z animacją w `BeltReload.ts`. */
const BELT_STEPS: readonly FoleyStep[] = [[0.075, 'coverup'], [0.25, 'boxout'], [0.532, 'boxin'], [0.62, 'belt'], [0.775, 'covershut'], [0.882, 'mgrack']];
const MAX_VOICES = 44;
/** Wysokość, z której niosą się udawane strzały granatu pozorującego — jak broń stojącego człowieka. */
const DECOY_UP = 1.3;
const SPEED_OF_SOUND = 340;
/** Jak daleko na boki od źródła (m) szukamy drogi, którą dźwięk omija przeszkodę. */
const SIDE = 1.5;

interface Foley {
  weapon: GunId;
  steps: readonly FoleyStep[];
  rate: number;
  next: number;
  /** Początek i długość w czasie meczu. */
  start: number;
  len: number;
  quiet: boolean;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  /** Pogłos otwartej przestrzeni i tunelu. */
  private echo: { outdoor: AudioBuffer; tunnel: AudioBuffer } | null = null;
  private readonly buffers = new Map<SoundId, AudioBuffer>();
  private birdAt = 0;
  /** Chwila ostatniego wystrzału: huk płoszy ptaki. */
  private gunAt = -10;
  private master!: GainNode;
  private muffle!: BiquadFilterNode;
  private outdoor!: GainNode;
  private tunnel!: GainNode;
  private wind: GainNode | null = null;
  private voices = 0;
  private volume = 0.7;
  /** 0 = wycisz efekty meczu (tło menu). */
  private world: GainNode | null = null;
  private worldGain = 1;
  private readonly ear = new Vector3();
  private local: Combatant | null = null;
  private timers: number[] = [];
  private match: Match | null = null;
  /** Trwające przeładowania: kroki odgłosów zgrane z postępem, a nie z zegarem, bo tempo może się zmienić w połowie. */
  private readonly foley = new Map<Combatant, Foley>();
  /** Czy paralizator słuchacza był naładowany przy ostatnim sprawdzeniu. */
  private charged = true;
  /** Pętle ognisk: klucz to id ognia. */
  private readonly loops = new Map<number, Loop>();
  private loopCheck = 0;
  /** Ile razy dana grupa dźwięków zagrała w bieżącej chwili — 9 śrucin nie może zabrzmieć dziewięć razy. */
  private readonly crowd = new Map<string, { at: number; n: number }>();

  readonly announcer = new Announcer();
  private score: Score | null = null;
  private musicOut: GainNode | null = null;

  constructor(
    private readonly collision: CollisionWorld,
    private readonly vol: LightVolume,
  ) {}

  /**
   * Gotowe próbki z `synthesizeBank`. Bufory i pogłosy powstają już tutaj, bo kontekst dźwięku można otworzyć dopiero
   * po kliknięciu, a liczone wtedy zatrzymywały start meczu na ćwierć sekundy.
   */
  load(bank: SoundBank): void {
    if (typeof AudioBuffer === 'undefined') return;
    const make = (sampleRate: number, ...channels: Float32Array[]): AudioBuffer => {
      const b = new AudioBuffer({ length: channels[0].length, numberOfChannels: channels.length, sampleRate });
      channels.forEach((d, i) => b.copyToChannel(d as Float32Array<ArrayBuffer>, i));
      return b;
    };
    for (const [id, s] of bank) this.buffers.set(id, make(s.rate, ...s.data));
    this.echo = { outdoor: make(SR, ...impulse(1.3, 0.26, 3600, 700, 0.03)), tunnel: make(SR, ...impulse(1.9, 0.42, 5200, 900, 0.006)) };
  }

  /** Wołane z gestu użytkownika — przeglądarki blokują dźwięk przed pierwszym kliknięciem. */
  unlock(): void {
    this.prepare();
    if (this.ctx?.state === 'suspended') void this.ctx.resume();
  }

  /** Buduje uśpiony tor dźwięku już przy wczytywaniu: trwa to ok. 250 ms i zacinało kliknięcie „Graj”. */
  prepare(): void {
    if (this.ctx || typeof AudioContext === 'undefined') return;
    try {
      this.build();
    } catch (e) {
      // Brak karty dźwiękowej nie może zatrzymać gry.
      console.warn('Dźwięk niedostępny', e);
      this.ctx = null;
    }
  }

  private build(): void {
    // ConvolverNode wymaga bufora o próbkowaniu kontekstu, dlatego narzucamy własne.
    const ctx = new AudioContext({ latencyHint: 'interactive', sampleRate: SR });
    this.ctx = ctx;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -9;
    limiter.knee.value = 6;
    limiter.ratio.value = 14;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.14;
    this.master = ctx.createGain();
    this.master.gain.value = this.volume;
    this.muffle = ctx.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = 20000;
    this.world = ctx.createGain();
    this.world.gain.value = this.worldGain;
    this.world.connect(this.muffle).connect(this.master);
    this.master.connect(limiter).connect(ctx.destination);
    // Muzyka omija wyciszenie świata i ogłuszenie, ale podlega głośności ogólnej.
    this.musicOut = ctx.createGain();
    this.musicOut.connect(this.master);
    this.score = new Score(ctx, this.musicOut, (id) => this.buffers.get(cueSound(id)));
    const reverb = (b: AudioBuffer | null, gain: number): GainNode => {
      const c = ctx.createConvolver();
      c.normalize = false;
      c.buffer = b;
      const g = ctx.createGain();
      const o = ctx.createGain();
      o.gain.value = gain;
      g.connect(c).connect(o).connect(this.world!);
      return g;
    };
    this.outdoor = reverb(this.echo?.outdoor ?? null, 0.32);
    this.tunnel = reverb(this.echo?.tunnel ?? null, 0.6);
    this.wind = ctx.createGain();
    this.wind.gain.value = 0.1;
    const w = ctx.createBufferSource();
    w.buffer = this.buffers.get('wind') ?? null;
    w.loop = true;
    w.connect(this.wind).connect(this.muffle);
    w.start();
  }

  get ready(): boolean {
    return this.ctx !== null;
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.ctx) this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.03);
  }

  /** Muzyka bieżącej chwili; `level` to głośność z ustawień. */
  music(c: Cue | null, level: number): void {
    this.score?.play(level > 0 ? c : null);
    if (this.musicOut && this.ctx && Math.abs(level - this.musicLevel) > 0.001) this.musicOut.gain.setTargetAtTime((this.musicLevel = level), this.ctx.currentTime, 0.12);
  }
  private musicLevel = 1;

  /** Tempo dźwięków świata: w zwolnionej powtórce strzały są niższe i dłuższe. */
  tempo = 1;

  setWorldGain(v: number): void {
    this.worldGain = v;
    if (v === 0) this.announcer.hush();
    if (this.ctx && this.world) this.world.gain.setTargetAtTime(v, this.ctx.currentTime, 0.08);
  }

  /** Odtwarza kroki przeładowań, których czas właśnie nadszedł. */
  private runFoley(): void {
    const { match } = this;
    if (!match) return;
    for (const [c, f] of this.foley) {
      const k = (match.now - f.start) / f.len;
      const step = f.steps[f.next];
      // Przerwane przeładowanie (zmiana broni, śmierć) nie może grać dalej.
      if (!step || !c.alive || activeGun(c)?.id !== f.weapon || (step[0] <= 1 && k < 1 && c.arms.reloadEnd === 0)) {
        this.foley.delete(c);
        continue;
      }
      if (k < step[0]) continue;
      f.next++;
      const [, id, pace = f.rate, level = 1] = step;
      this.play(id, { pos: this.at(c), gain: (c === this.local ? 0.75 : 0.9) * level * (f.quiet ? 0.35 : 1), range: f.quiet ? 'hush' : 'mech', rate: f.quiet ? pace * 0.9 : pace });
    }
  }

  setListener(pos: Vector3, yaw: number, local: Combatant | null): void {
    this.runFoley();
    this.ear.copy(pos);
    this.local = local;
    const taser = local?.arms.taser;
    if (taser && taser.ammo > 0 && !this.charged) this.play('taser_ready', { gain: 0.6 });
    this.charged = !taser || taser.ammo > 0;
    if (!this.ctx) return;
    const l = this.ctx.listener;
    const t = this.ctx.currentTime;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    if (l.positionX) {
      l.positionX.setValueAtTime(pos.x, t);
      l.positionY.setValueAtTime(pos.y, t);
      l.positionZ.setValueAtTime(pos.z, t);
      l.forwardX.setValueAtTime(fx, t);
      l.forwardY.setValueAtTime(0, t);
      l.forwardZ.setValueAtTime(fz, t);
      l.upY.setValueAtTime(1, t);
      l.upX.setValueAtTime(0, t);
      l.upZ.setValueAtTime(0, t);
    } else {
      l.setPosition(pos.x, pos.y, pos.z);
      l.setOrientation(fx, 0, fz, 0, 1, 0);
    }
    this.wind?.gain.setTargetAtTime(0.03 + 0.09 * this.vol.sample(pos.x, pos.z).sky, t, 0.4);
    this.birds(t);
    if (this.loops.size && t > this.loopCheck) {
      this.loopCheck = t + 0.2;
      for (const s of this.loops.values()) this.occlude(s, t);
    }
  }

  /**
   * Ile dźwięku dochodzi z miejsca `p`: 1 = nic nie zasłania, 0 = gruby mur ze wszystkich stron.
   * Źródło tuż za rogiem, nad murkiem albo za skrzynią słychać prawie czysto, bo dźwięk omija krawędź.
   */
  private openness(p: Vector3, lift: number): number {
    const { collision, ear } = this;
    if (collision.clear(ear, tmp.copy(p).setY(p.y + lift), SOLID_SIGHT)) return 1;
    const d = Math.hypot(p.x - ear.x, p.z - ear.z) || 1;
    const sx = (-(p.z - ear.z) / d) * SIDE;
    const sz = ((p.x - ear.x) / d) * SIDE;
    let n = 0;
    if (collision.clear(ear, tmp.set(p.x + sx, p.y + lift, p.z + sz), SOLID_SIGHT)) n++;
    if (collision.clear(ear, tmp.set(p.x - sx, p.y + lift, p.z - sz), SOLID_SIGHT)) n++;
    if (collision.clear(ear, tmp.set(p.x, p.y + lift + 1.6, p.z), SOLID_SIGHT)) n++;
    return n * 0.24;
  }

  private occlude(s: Loop, t: number): void {
    const open = this.openness(s.pos, 0.6);
    s.filter.frequency.setTargetAtTime(1500 * (14000 / 1500) ** open, t, 0.1);
    s.gain.gain.setTargetAtTime(s.level * loudness(RANGES[s.range], s.pos.distanceTo(this.ear)) * (0.7 + 0.3 * open), t, 0.1);
  }

  /** Dźwięk ciągły w miejscu; gra do `stopLoop`. */
  private startLoop(key: number, id: SoundId, pos: Vector3, level: number, range: RangeId): void {
    const ctx = this.ctx;
    const b = this.buffers.get(id);
    if (!ctx || !b || this.loops.has(key)) return;
    const src = ctx.createBufferSource();
    src.buffer = b;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    const p = ctx.createPanner();
    p.panningModel = 'HRTF';
    p.rolloffFactor = 0;
    p.positionX.value = pos.x;
    p.positionY.value = pos.y + 0.5;
    p.positionZ.value = pos.z;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(p).connect(gain).connect(this.world!);
    src.onended = () => gain.disconnect();
    src.start(ctx.currentTime, Math.random() * b.duration);
    const s = { src, gain, filter, pos: pos.clone(), level, range };
    this.loops.set(key, s);
    this.occlude(s, ctx.currentTime);
  }

  private stopLoop(key: number, fade: number): void {
    const s = this.loops.get(key);
    if (!s || !this.ctx) return;
    this.loops.delete(key);
    const t = this.ctx.currentTime;
    s.gain.gain.cancelScheduledValues(t);
    s.gain.gain.setTargetAtTime(0, t, fade / 3);
    s.src.stop(t + fade * 1.5);
  }

  private stopLoops(): void {
    for (const k of [...this.loops.keys()]) this.stopLoop(k, 0.1);
  }

  /** Czy grupa `key` może jeszcze zagrać w tej samej chwili (najwyżej `max` razy). */
  private room(key: string, max: number): boolean {
    const now = performance.now();
    let c = this.crowd.get(key);
    if (!c) this.crowd.set(key, (c = { at: 0, n: 0 }));
    if (now - c.at > 25) {
      c.at = now;
      c.n = 0;
    }
    return ++c.n <= max;
  }

  play(id: SoundId, o: PlayOpts = {}): void {
    const ctx = this.ctx;
    const b = this.buffers.get(id);
    if (!ctx || !b || ctx.state !== 'running') return;
    let gain = o.gain ?? 1;
    let delay = o.delay ?? 0;
    const src = ctx.createBufferSource();
    let out: AudioNode = src;
    let wetPos = this.ear;
    if (o.pos) {
      const d = o.pos.distanceTo(this.ear);
      gain *= loudness(RANGES[o.range ?? 'hit'], d);
      if (gain < 0.006 || (this.voices >= MAX_VOICES && gain < 0.25)) return;
      delay += d / SPEED_OF_SOUND;
      const open = d > 1.5 ? this.openness(o.pos, 0.25) : 1;
      // Ściana tłumi, ale kroki za rogiem mają być dalej czytelne.
      gain *= 0.78 + 0.22 * open;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = Math.max(500, 3600 * (19000 / 3600) ** open * Math.exp(-d / (70 - 28 * open)));
      f.Q.value = 0.3;
      const p = ctx.createPanner();
      p.panningModel = d < 40 ? 'HRTF' : 'equalpower';
      // Głośność liczymy sami z krzywych zasięgu; panner odpowiada tylko za kierunek.
      p.rolloffFactor = 0;
      p.positionX.value = o.pos.x;
      p.positionY.value = o.pos.y;
      p.positionZ.value = o.pos.z;
      out = src.connect(f).connect(p);
      wetPos = o.pos;
    }
    src.buffer = b;
    src.playbackRate.value = this.tempo * (o.rate ?? 1) * (0.97 + Math.random() * 0.06);
    const g = ctx.createGain();
    g.gain.value = gain;
    out.connect(g).connect(this.world!);
    const wet = o.wet ?? 0;
    if (wet > 0) {
      const sky = Math.min(this.vol.sample(wetPos.x, wetPos.z).sky, this.vol.sample(this.ear.x, this.ear.z).sky);
      // W bramie i na progu słychać oba pogłosy naraz, więc przejście między nimi nie przeskakuje.
      const out = Math.min(1, Math.max(0, (sky - 0.38) / 0.34));
      for (const [room, part] of [[this.outdoor, out], [this.tunnel, 1 - out]] as const) {
        if (part <= 0) continue;
        const s = ctx.createGain();
        s.gain.value = wet * Math.sqrt(part);
        g.connect(s).connect(room);
      }
    }
    this.voices++;
    src.onended = () => {
      this.voices--;
      g.disconnect();
    };
    src.start(ctx.currentTime + delay);
  }

  /** Dźwięki interfejsu omijają wyciszenie świata i filtr ogłuszenia. */
  ui(id: SoundId, gain = 1): void {
    const ctx = this.ctx;
    const b = this.buffers.get(id);
    if (!ctx || !b || ctx.state !== 'running') return;
    const src = ctx.createBufferSource();
    src.buffer = b;
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(g).connect(this.master);
    src.onended = () => g.disconnect();
    src.start();
  }

  suspend(): void {
    this.setWorldGain(0);
  }
  resume(): void {
    this.setWorldGain(1);
  }

  private deafen(amount: number): void {
    if (!this.ctx || amount < 0.12) return;
    const t = this.ctx.currentTime;
    const f = this.muffle.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(20000, t);
    f.exponentialRampToValueAtTime(Math.max(300, 2600 * (1 - amount)), t + 0.04);
    f.setValueAtTime(Math.max(300, 2600 * (1 - amount)), t + amount * 1.3);
    f.exponentialRampToValueAtTime(20000, t + 0.5 + amount * 3.4);
    this.ui('ring', 0.42 * amount);
  }

  /** Łuska albo magazynek uderza o podłoże. */
  landed(kind: LitterKind, pos: Vector3, mat: SurfaceMat, bounce: number): void {
    const max = kind === 'mag' ? 9 : 6;
    if (bounce > (kind === 'mag' ? 0 : 1) || pos.distanceTo(this.ear) > max || !this.room(kind, 2)) return;
    const soft = mat === 'sand' || mat === 'cloth';
    const id = kind === 'mag' ? (soft ? 'mag_soft' : 'mag_hard') : kind === 'hull' ? 'hull' : soft ? 'shell_soft' : `shell_${Math.floor(Math.random() * 3)}`;
    this.play(id, { pos: pos.clone(), gain: kind === 'mag' ? 0.36 : bounce ? 0.09 : 0.2, range: 'near', wet: 0.08 });
  }

  /** Upuszczona broń uderza o ziemię. */
  dropped(pos: Vector3, item: DropItem): void {
    const small = !isGun(item) || GUNS[item].slot !== 'primary';
    this.play('gun_drop', { pos: pos.clone(), gain: small ? 0.32 : 0.5, range: 'mech', rate: small ? 1.35 : 1, wet: 0.12 });
  }

  /** Co kilka–kilkanaście sekund gdzieś na dachu odzywa się ptak; pod dachem i w huku walki cisza. */
  private birds(now: number): void {
    if (now < this.birdAt) return;
    this.birdAt = now + 4 + Math.random() * 11;
    if (now - this.gunAt < 6 || this.vol.sample(this.ear.x, this.ear.z).sky < 0.5) return;
    const a = Math.random() * 6.283, d = 14 + Math.random() * 16;
    this.play(`bird_${Math.floor(Math.random() * 4)}`, { pos: new Vector3(this.ear.x + Math.cos(a) * d, this.ear.y + 7, this.ear.z + Math.sin(a) * d), gain: 0.16, range: 'ambient', wet: 0.35 });
  }

  // --- zdarzenia meczu --------------------------------------------------------

  /** Podpina dźwięki pod mecz. Subskrypcje giną razem z `match.dispose()`. */
  /** Miejsce odgłosu postaci; własne grają bez miejsca, prosto w uszy. */
  private at(c: Combatant): Vector3 | undefined {
    return c === this.local ? undefined : eyePos(c, new Vector3());
  }

  bind(match: Match): void {
    this.match = match;
    const bus = match.bus;
    const at = (c: Combatant): Vector3 | undefined => this.at(c);
    const near = (c: Combatant): boolean => c === this.local || c.body.pos.distanceTo(this.ear) < MECH_REACH;
    const pick = (n: number): number => Math.floor(Math.random() * n);

    bus.on('shot', (e) => {
      const def = GUNS[e.weapon];
      const own = e.who === this.local;
      this.gunfire(e.weapon, e.from, at(e.who));
      const gun = activeGun(e.who);
      const mag = gun?.id === e.weapon ? magOf(e.who, def) : 0;
      if (gun && mag >= 7 && gun.ammo < mag * LOW_AMMO && near(e.who)) this.play('low_ammo', { pos: at(e.who), gain: own ? 0.34 : 0.3, range: 'low', rate: 1.35 - 0.4 * (gun.ammo / (mag * LOW_AMMO)), delay: 0.012 });
      if (near(e.who)) {
        if (def.kind === 'sniper' && !def.auto) this.play('boltup', { pos: at(e.who), gain: 0.55, delay: e.weapon === 'ssg08' ? 0.3 : 0.42, range: 'mech', rate: e.weapon === 'ssg08' ? 1.18 : 1 });
        else if (def.kind === 'shotgun' && !def.auto) this.play('pump', { pos: at(e.who), gain: 0.7, delay: 0.34, range: 'mech' });
      }
      if (def.kind === 'taser') {
        if (own) this.play('taser_charge', { gain: 0.6, delay: 0.55 });
      } else if (!own && this.local && this.local.team !== e.who.team) this.crackle(e.from, e.to);
    });
    bus.on('decoyEnd', (e) => this.play('flashbang', { pos: e.pos.clone(), gain: 0.3, rate: 1.5, range: 'bounce' }));
    bus.on('decoyShot', (e) => {
      const pos = e.pos.clone().setY(e.pos.y + DECOY_UP);
      this.gunfire(e.weapon, pos, pos);
    });
    bus.on('cock', (e) => near(e.who) && this.play('cock', { pos: at(e.who), gain: 0.65, range: 'mech' }));
    bus.on('fireMode', (e) => near(e.who) && this.play('mode', { pos: at(e.who), gain: 0.7, range: 'scope', rate: e.burst ? 1.08 : 0.94 }));
    bus.on('impact', (e) => {
      const m = STEP[e.mat] === 'tile' ? 'stone' : STEP[e.mat];
      if (!this.room('hit', 3)) return;
      this.play(`hit_${m}_${pick(3)}`, { pos: e.pos, gain: 0.4, range: 'hit' });
      if ((m === 'metal' || m === 'stone') && Math.random() < (m === 'metal' ? 0.3 : 0.12)) this.play(`rico_${pick(3)}`, { pos: e.pos, gain: 0.24, range: 'ricochet', wet: 0.3 });
    });
    bus.on('hurt', (e) => {
      if (e.weapon === 'fall') return this.play('land', { pos: at(e.victim), gain: 1 });
      const mine = e.attacker === this.local && this.local !== null;
      const me = e.victim === this.local;
      const pos = me ? undefined : eyePos(e.victim, new Vector3());
      if (e.weapon === 'molotov') {
        // Przypalanie: cichy syk zamiast trafienia kulą.
        if (me || mine) this.play('flesh', { pos, gain: me ? 0.45 : 0.25, range: 'hit', rate: 1.5 });
        return;
      }
      if (!this.room(e.group === 'head' ? 'head' : 'body', 2)) return;
      if (e.group === 'head' && e.weapon !== 'he' && e.weapon !== 'bomb') {
        const id = take(e.armorHit ? 'dink' : 'headshot', pick(HIT_TAKES));
        // Własny headshot musi być słychać wyraźnie z każdej odległości.
        if (mine) this.play(id, { gain: 0.95, wet: 0.12 });
        else this.play(id, { pos, gain: 0.8, range: 'hit' });
      } else {
        this.play(take(e.armorHit ? 'kevlar' : 'flesh', pick(HIT_TAKES)), mine ? { gain: 0.46 } : { pos, gain: me ? 0.85 : 0.5, range: 'hit' });
      }
    });
    bus.on('kill', (e) => {
      this.play('death', { pos: e.victim === this.local ? undefined : e.victim.body.pos.clone(), gain: 0.6, range: 'death' });
      if (e.attacker && e.attacker === this.local && e.victim.team !== this.local.team) this.play('kill', { gain: 0.4, delay: 0.05 });
    });
    bus.on('knife', (e) => {
      if (!near(e.who)) return;
      this.play(e.stab ? 'thrust' : 'swing', { pos: at(e.who), gain: 0.6, range: 'mech', delay: e.stab ? 0.08 : 0.03, rate: 0.93 + Math.random() * 0.16 });
      if (e.hit === 'flesh') this.play('stab', { pos: at(e.who), gain: 0.9, delay: 0.1, range: 'mech', rate: e.stab ? 0.88 : 1.08 });
      else if (e.hit === 'wall') {
        this.play('hit_stone_0', { pos: at(e.who), gain: 0.45, delay: 0.1, range: 'mech' });
        this.play('knifewall', { pos: at(e.who), gain: 0.55, delay: 0.1, range: 'mech', rate: 0.92 + Math.random() * 0.16 });
      }
    });
    bus.on('dryFire', (e) => near(e.who) && this.play('dry', { pos: at(e.who), gain: 0.7, range: 'scope' }));
    // Zejście z lunety jest bezgłośne, tak jak w CS2 od września 2026.
    bus.on('zoom', (e) => e.who.arms.zoom > 0 && near(e.who) && this.play('zoom', { pos: at(e.who), gain: 0.5, range: 'scope' }));
    bus.on('draw', (e) => {
      if (!near(e.who) || match.phase === 'matchEnd') return;
      const gain = e.who === this.local ? 0.6 : 0.4;
      if (e.weapon === 'zeus' && e.who.arms.taser?.ammo) this.play('taser_on', { pos: at(e.who), gain: 0.7, delay: 0.16, range: 'mech' });
      if (e.weapon === 'knife') for (const [id, delay, g, rate] of KNIFE_DRAW[e.who.loadout.knife]) this.play(id, { pos: at(e.who), gain: gain * g, delay, rate, range: 'mech' });
      else this.play(drawOf(e.weapon), { pos: at(e.who), gain, range: 'mech', rate: isGun(e.weapon) ? drawRate(GUNS[e.weapon]) : isNade(e.weapon) ? NADE_RATE[e.weapon] : 1 });
    });
    bus.on('reload', (e) => {
      if (!near(e.who)) return;
      const c = e.who;
      const len = c.arms.reloadEnd - c.arms.reloadStart;
      const def = GUNS[e.weapon];
      const g = activeGun(c);
      // Strzelba: jeden nabój na zdarzenie, a po ostatnim przeładowanie zamka.
      const last = def.shellReload && g !== null && (g.ammo + 1 >= magOf(c, def) || g.reserve <= 1);
      const steps: readonly FoleyStep[] = RELOAD_FOLEY[e.weapon] ?? (def.shellReload
        ? def.auto ? g?.ammo === 0 ? [[0.45, 'shellin'], [0.94, 'slide']] : [[0.45, 'shellin']]
        : last ? [[0.45, 'shellin'], [1.15, 'pump']] : [[0.45, 'shellin']]
        : def.kind === 'mg' ? BELT_STEPS
        : def.kind === 'shotgun' ? [[0.2, 'magout'], [0.58, 'magin'], [0.79, 'pump']]
        : [[0.2, 'magout'], [0.58, 'magin'], [0.8, def.kind === 'pistol' ? 'slide' : def.kind === 'sniper' && !def.auto ? 'boltup' : 'bolt']]);
      const rate = def.kind === 'pistol' ? 1.14 : def.kind === 'smg' ? 1.06 : def.kind === 'sniper' ? 0.94 : 1;
      this.foley.set(c, { weapon: e.weapon, steps, rate, next: 0, start: match.now, len, quiet: false });
    });
    bus.on('reloadPace', (e) => {
      const f = this.foley.get(e.who);
      if (!f) return;
      const len = e.who.arms.reloadEnd - e.who.arms.reloadStart;
      f.start = match.now - ((match.now - f.start) / f.len) * len;
      f.len = len;
      f.quiet = e.quiet;
    });
    bus.on('footstep', (e) => {
      const own = e.who === this.local;
      // Kroki kolegów ciszej: ważna informacja to kroki wroga.
      const mate = this.local?.team === e.who.team;
      const g = (own ? 0.3 : mate ? 0.42 : 0.95) * (e.loud === 1 ? 1 : 0.13);
      // Chód z Shiftem i w kucki jest dla innych zupełnie niesłyszalny.
      if (e.loud < 1 && !own) return;
      this.play(`step_${STEP[e.mat]}_${pick(5)}`, { pos: own ? undefined : e.who.body.pos.clone(), gain: g, range: 'step', wet: own ? 0.06 : 0.2 });
      // Oporządzenie szeleści co drugi krok i tylko w biegu; nie niesie się dalej niż sam krok.
      if (e.loud === 1 && Math.random() < 0.5) this.play(`gear_${pick(3)}`, { pos: own ? undefined : e.who.body.pos.clone().setY(e.who.body.pos.y + 1), gain: g * 0.3, range: 'step' });
    });
    bus.on('jump', (e) => this.play('jump', { pos: at(e.who), gain: 0.5, range: Math.hypot(e.who.body.vel.x, e.who.body.vel.z) > RUN_SPEED ? 'step' : 'hop' }));
    bus.on('land', (e) => this.play('land', { pos: at(e.who), gain: Math.min(1, 0.3 + e.speed * 0.07), range: 'land' }));

    bus.on('nadePin', (e) => {
      const w = e.who.arms.active;
      if (near(e.who)) this.play(w === 'molotov' ? 'pin_molotov' : 'pin', { pos: at(e.who), gain: 0.7, range: 'mech', rate: isNade(w) && w !== 'molotov' ? NADE_RATE[w] : 1 });
    });
    bus.on('nadeThrow', (e) => this.play('throw', { pos: at(e.who), gain: 0.7, range: 'mech', rate: NADE_RATE[e.nade] }));
    bus.on('nadeBounce', (e) => this.play(`bounce_${e.nade}`, { pos: e.pos, gain: 0.6, range: 'bounce', wet: 0.15 }));
    bus.on('explosion', (e) => this.play(e.big ? 'bomb' : 'explosion', { pos: e.pos, gain: e.big ? 2 : 1.35, range: e.big ? 'bomb' : 'he', wet: 0.6 }));
    bus.on('flashbang', (e) => this.play('flashbang', { pos: e.pos, gain: 1.15, range: 'flash', wet: 0.5 }));
    bus.on('flashed', (e) => {
      if (e.who === this.local) this.deafen(e.amount);
    });
    bus.on('smoke', (e) => this.play('smoke', { pos: e.pos, gain: 0.8, range: 'smoke', wet: 0.2 }));
    bus.on('fire', (e) => {
      this.play('glass', { pos: e.pos, gain: 0.8, range: 'smoke', wet: 0.25 });
      this.play('ignite', { pos: e.pos, gain: 0.95, range: 'smoke', wet: 0.25, delay: 0.03 });
      this.startLoop(e.id, 'fire', e.pos, 0.85, 'fire');
    });
    bus.on('fireFizzle', (e) => this.play('glass', { pos: e.pos, gain: 0.75, range: 'smoke', wet: 0.2 }));
    bus.on('fireOut', (e) => {
      this.stopLoop(e.id, e.smothered ? 0.35 : 0.8);
      if (e.smothered) this.play('smoke', { pos: e.pos, gain: 0.4, range: 'fire', rate: 1.5 });
    });
    bus.on('roundStart', () => this.stopLoops());

    let plant = 0;
    bus.on('plantStart', (e) => {
      // Przerwane i zaczęte od nowa podkładanie nie może pikać podwójnie.
      const n = ++plant;
      for (let i = 0; i < CODE.length; i++) {
        const h = window.setTimeout(() => {
          this.timers.splice(this.timers.indexOf(h), 1);
          if (n === plant && e.who.planting > 0) this.play('key', { pos: at(e.who), gain: 0.6, range: 'plant', rate: 0.9 + (i % 3) * 0.12 });
        }, (KEY_AT + i * KEY_GAP) * 1000);
        this.timers.push(h);
      }
    });
    bus.on('bombPlanted', (e) => {
      this.play('planted', { pos: e.pos, gain: 0.8, range: 'planted' });
      this.say('Bomba podłożona');
    });
    bus.on('bombBeep', (e) => this.play((1 - e.urgency) * BOMB_TIME <= COUNTDOWN ? 'beep_fast' : 'beep', { pos: e.pos, gain: 0.7 + e.urgency * 0.3, range: 'beep', wet: 0.15 }));
    bus.on('bombArmed', (e) => this.play('armed', { pos: e.pos, gain: 0.8, range: 'armed' }));
    bus.on('defuseStart', (e) => this.play('defuse', { pos: at(e.who), gain: 0.85, range: 'defuse' }));
    bus.on('bombDefused', () => {
      this.play('planted', { gain: 0.5, rate: 1.3 });
      this.say('Bomba rozbrojona');
    });
    bus.on('bombDropped', (e) => this.play('bounce', { pos: e.pos, gain: 0.55, rate: 0.7, range: 'mech' }));
    bus.on('bombPicked', (e) => near(e.who) && this.play('cloth', { pos: at(e.who), gain: 0.9 }));
    bus.on('pickup', (e) => near(e.who) && this.play(drawOf(e.item === 'kit' ? 'c4' : e.item), { pos: at(e.who), gain: 0.55, range: 'mech' }));

    bus.on('roundEnd', (e) => {
      const line = match.rules.waves ? (e.winner === 'CT' ? 'Fala odparta' : 'Drużyna rozbita') : e.winner === 'T' ? 'Terroryści wygrywają' : 'Antyterroryści wygrywają';
      const h = window.setTimeout(() => {
        this.timers.splice(this.timers.indexOf(h), 1);
        this.say(line);
      }, e.reason === 'bomb' ? 1800 : 500);
      this.timers.push(h);
    });
  }

  /** Huk wystrzału: własny (bez miejsca) albo z punktu w świecie. Tą samą drogą gra granat pozorujący, więc nie zdradza go barwa. */
  private gunfire(id: GunId, from: Vector3, pos: Vector3 | undefined): void {
    const def = GUNS[id];
    const own = !pos;
    const quiet = def.silenced || def.kind === 'taser';
    this.gunAt = this.ctx?.currentTime ?? 0;
    // Z daleka znika trzask, a zostaje przytłumiony huk z długim echem.
    const far = own || quiet ? 0 : smoothstep(FAR_FROM, FAR_TO, from.distanceTo(this.ear));
    if (far < 0.95) this.play(take(`shot_${id}`, Math.floor(Math.random() * SHOT_TAKES)), { pos, gain: (own ? 0.82 : def.silenced ? 0.62 : 0.95) * Math.sqrt(1 - far), range: def.kind === 'taser' ? 'zeus' : def.silenced ? 'silenced' : 'shot', wet: quiet ? 0.2 : 0.55 });
    if (far > 0.05) this.play(`far_${def.kind}`, { pos, gain: 0.95 * Math.sqrt(far), range: 'far', wet: 0.35, rate: PITCH[id] ?? 1 });
  }

  /** Lektor odzywa się tylko wtedy, gdy słychać mecz: nie w menu, nie w pauzie i nie w powtórce. */
  private say(line: string): void {
    if (this.worldGain > 0.5) this.announcer.say(line);
  }

  /** Świst wrogiej kuli przelatującej blisko głowy. */
  private crackle(from: Vector3, to: Vector3): void {
    tmp2.copy(to).sub(from);
    const len = tmp2.length();
    if (len < 4) return;
    tmp2.divideScalar(len);
    const t = tmp.copy(this.ear).sub(from).dot(tmp2);
    if (t < 3 || t > len + 0.5) return;
    const p = new Vector3().copy(from).addScaledVector(tmp2, t);
    const d = p.distanceTo(this.ear);
    // Im bliżej głowy, tym wyższy i głośniejszy świst.
    if (d < 4 && this.room('whizz', 2)) this.play(`whizz_${Math.floor(Math.random() * 3)}`, { pos: p, gain: 1.05 * (1 - d / 4) ** 1.3 + 0.08, range: 'near', rate: 1.15 - d * 0.09 });
  }

  /** Kasuje zaplanowane odgłosy przy zmianie meczu. */
  stopTimers(): void {
    for (const h of this.timers) clearTimeout(h);
    this.timers.length = 0;
    this.foley.clear();
    this.stopLoops();
  }

  weaponReady(id: string): boolean {
    return isGun(id) && this.buffers.has(`shot_${id}`);
  }
}

/** Od tej prędkości słychać kroki (145 jednostek na sekundę). */
const RUN_SPEED = 145 * U;

/** Odgłos wyciągnięcia: karabin szczęka zamkiem, granat brzęczy o oporządzenie. */
function drawOf(w: WeaponId): SoundId {
  if (isGun(w)) return `draw_${GUNS[w].kind === 'taser' ? 'pistol' : GUNS[w].kind}`;
  return w === 'c4' ? 'draw_c4' : 'draw_nade';
}
/** Cięższa broń szczęka niżej. */
const drawRate = (d: GunDef): number => 0.86 + (d.speed / 250) * 0.18;

const tmp = new Vector3();
const tmp2 = new Vector3();
