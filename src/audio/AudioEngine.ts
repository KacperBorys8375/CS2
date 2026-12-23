/** Odtwarzanie: pozycjonowanie HRTF, tłumienie przez ściany, pogłos plener/tunel, limiter i ogłuszenie po flashu. */
import { Vector3 } from 'three';
import type { LightVolume } from '../map/LightVolume';
import { SOLID_SIGHT, type CollisionWorld, type SurfaceMat } from '../physics/CollisionWorld';
import type { Combatant } from '../state/Combatant';
import { eyePos } from '../state/Combatant';
import type { Match } from '../state/Match';
import { GUNS, isGun } from '../weapons/WeaponDefs';
import { SR, impulse, recipes, type SoundId } from './Synth';

interface PlayOpts {
  pos?: Vector3;
  gain?: number;
  rate?: number;
  /** Odległość, przy której głośność spada o połowę. */
  ref?: number;
  delay?: number;
  /** Ile sygnału trafia do pogłosu. */
  wet?: number;
}

const STEP: Record<SurfaceMat, string> = { sand: 'sand', concrete: 'stone', brick: 'stone', plaster: 'stone', wood: 'wood', metal: 'metal', tile: 'stone', cloth: 'sand' };
const MAX_VOICES = 44;
const SPEED_OF_SOUND = 340;

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private readonly data = new Map<SoundId, Float32Array<ArrayBuffer>>();
  private readonly buffers = new Map<SoundId, AudioBuffer>();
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
  private reloadTimers: number[] = [];

  constructor(
    private readonly collision: CollisionWorld,
    private readonly vol: LightVolume,
  ) {}

  /** Generuje próbki po trochu; `onProgress` 0..1. */
  async prepare(onProgress: (k: number) => void): Promise<void> {
    const list = recipes();
    let t = performance.now();
    for (let i = 0; i < list.length; i++) {
      this.data.set(list[i][0], list[i][1]() as Float32Array<ArrayBuffer>);
      if (performance.now() - t > 24) {
        onProgress(i / list.length);
        await new Promise((r) => setTimeout(r));
        t = performance.now();
      }
    }
    onProgress(1);
  }

  /** Wołane z gestu użytkownika — przeglądarki blokują dźwięk przed pierwszym kliknięciem. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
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
    const reverb = (ir: [Float32Array, Float32Array], gain: number): GainNode => {
      const b = ctx.createBuffer(2, ir[0].length, SR);
      b.copyToChannel(ir[0] as Float32Array<ArrayBuffer>, 0);
      b.copyToChannel(ir[1] as Float32Array<ArrayBuffer>, 1);
      const c = ctx.createConvolver();
      c.normalize = false;
      c.buffer = b;
      const g = ctx.createGain();
      const o = ctx.createGain();
      o.gain.value = gain;
      g.connect(c).connect(o).connect(this.world!);
      return g;
    };
    this.outdoor = reverb(impulse(1.3, 0.26, 3600, 700, 0.03), 0.32);
    this.tunnel = reverb(impulse(1.9, 0.42, 5200, 900, 0.006), 0.6);
    for (const [id, d] of this.data) {
      const b = ctx.createBuffer(1, d.length, SR);
      b.copyToChannel(d, 0);
      this.buffers.set(id, b);
    }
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
  setWorldGain(v: number): void {
    this.worldGain = v;
    if (this.ctx && this.world) this.world.gain.setTargetAtTime(v, this.ctx.currentTime, 0.08);
  }

  setListener(pos: Vector3, yaw: number, local: Combatant | null): void {
    this.ear.copy(pos);
    this.local = local;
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
      const ref = o.ref ?? 6;
      const att = ref / (ref + d);
      if (gain * att < 0.012 || (this.voices >= MAX_VOICES && gain * att < 0.25)) return;
      delay += d / SPEED_OF_SOUND;
      const blocked = d > 1.5 && !this.collision.clear(this.ear, tmp.copy(o.pos).setY(o.pos.y + 0.25), SOLID_SIGHT);
      if (blocked) gain *= 0.62;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = Math.max(500, (blocked ? 2600 : 19000) * Math.exp(-d / (blocked ? 70 : 42)));
      f.Q.value = 0.3;
      const p = ctx.createPanner();
      p.panningModel = d < 40 ? 'HRTF' : 'equalpower';
      p.distanceModel = 'inverse';
      p.refDistance = ref;
      p.rolloffFactor = 1;
      p.positionX.value = o.pos.x;
      p.positionY.value = o.pos.y;
      p.positionZ.value = o.pos.z;
      out = src.connect(f).connect(p);
      wetPos = o.pos;
    }
    src.buffer = b;
    src.playbackRate.value = (o.rate ?? 1) * (0.97 + Math.random() * 0.06);
    const g = ctx.createGain();
    g.gain.value = gain;
    out.connect(g).connect(this.world!);
    const wet = o.wet ?? 0;
    if (wet > 0) {
      const sky = Math.min(this.vol.sample(wetPos.x, wetPos.z).sky, this.vol.sample(this.ear.x, this.ear.z).sky);
      const s = ctx.createGain();
      s.gain.value = wet;
      g.connect(s).connect(sky < 0.55 ? this.tunnel : this.outdoor);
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

  // --- zdarzenia meczu --------------------------------------------------------

  /** Podpina dźwięki pod mecz. Subskrypcje giną razem z `match.dispose()`. */
  bind(match: Match): void {
    const bus = match.bus;
    const at = (c: Combatant): Vector3 | undefined => (c === this.local ? undefined : eyePos(c, new Vector3()));
    const near = (c: Combatant): boolean => c === this.local || c.body.pos.distanceTo(this.ear) < 26;
    const pick = (n: number): number => Math.floor(Math.random() * n);

    bus.on('shot', (e) => {
      const def = GUNS[e.weapon];
      const own = e.who === this.local;
      this.play(`shot_${e.weapon}`, { pos: at(e.who), gain: own ? 0.82 : def.silenced ? 0.7 : 1.15, ref: def.silenced ? 3.2 : def.kind === 'sniper' ? 26 : 15, wet: def.silenced ? 0.2 : 0.55 });
      if (def.kind === 'sniper' && near(e.who)) this.play('boltup', { pos: at(e.who), gain: 0.55, delay: 0.42, ref: 2.5 });
      if (!own && this.local && this.local.team !== e.who.team) this.crackle(e.from, e.to);
    });
    bus.on('impact', (e) => {
      const m = STEP[e.mat] === 'stone' ? 'stone' : STEP[e.mat];
      this.play(`hit_${m}_${pick(3)}`, { pos: e.pos, gain: 0.55, ref: 3 });
      if ((m === 'metal' || m === 'stone') && Math.random() < (m === 'metal' ? 0.3 : 0.12)) this.play(`rico_${pick(3)}`, { pos: e.pos, gain: 0.35, ref: 4, wet: 0.3 });
    });
    bus.on('hurt', (e) => {
      if (e.weapon === 'fall') return this.play('land', { pos: at(e.victim), gain: 1 });
      const mine = e.attacker === this.local && this.local !== null;
      const me = e.victim === this.local;
      const pos = me ? undefined : eyePos(e.victim, new Vector3());
      if (e.group === 'head' && e.weapon !== 'he' && e.weapon !== 'bomb') {
        const id = e.armorHit ? 'dink' : 'headshot';
        // Własny headshot musi być słychać wyraźnie z każdej odległości.
        if (mine) this.play(id, { gain: 0.95, wet: 0.12 });
        else this.play(id, { pos, gain: 0.9, ref: 7 });
      } else {
        this.play(e.armorHit ? 'kevlar' : 'flesh', mine ? { gain: 0.42 } : { pos, gain: me ? 0.85 : 0.6, ref: 4 });
      }
    });
    bus.on('kill', (e) => {
      this.play('death', { pos: e.victim === this.local ? undefined : e.victim.body.pos.clone(), gain: 0.7, ref: 4 });
      if (e.attacker && e.attacker === this.local && e.victim !== this.local) this.play('kill', { gain: 0.4, delay: 0.05 });
    });
    bus.on('knife', (e) => {
      if (!near(e.who)) return;
      this.play('swing', { pos: at(e.who), gain: 0.6, ref: 2 });
      if (e.hit === 'flesh') this.play('stab', { pos: at(e.who), gain: 0.9, delay: 0.04, ref: 4 });
      else if (e.hit === 'wall') this.play('hit_stone_0', { pos: at(e.who), gain: 0.6, delay: 0.04, ref: 3 });
    });
    bus.on('dryFire', (e) => near(e.who) && this.play('dry', { pos: at(e.who), gain: 0.7, ref: 1.5 }));
    bus.on('zoom', (e) => near(e.who) && this.play('zoom', { pos: at(e.who), gain: 0.5, ref: 1.5 }));
    bus.on('draw', (e) => {
      if (!near(e.who) || match.phase === 'matchEnd') return;
      const id = e.weapon === 'knife' ? 'knifedraw' : 'draw';
      this.play(id, { pos: at(e.who), gain: e.who === this.local ? 0.6 : 0.4, ref: 1.8 });
    });
    bus.on('reload', (e) => {
      if (!near(e.who)) return;
      const c = e.who;
      const start = c.arms.reloadStart;
      const len = c.arms.reloadEnd - start;
      for (const [k, id] of [[0.2, 'magout'], [0.58, 'magin'], [0.8, 'bolt']] as [number, string][]) {
        const h = window.setTimeout(() => {
          this.reloadTimers.splice(this.reloadTimers.indexOf(h), 1);
          // Przerwane przeładowanie (zmiana broni, śmierć) nie może grać dalej.
          if (c.alive && c.arms.reloadStart === start && c.arms.reloadEnd > 0) this.play(id, { pos: at(c), gain: c === this.local ? 0.75 : 0.6, ref: 2.6 });
        }, k * len * 1000);
        this.reloadTimers.push(h);
      }
    });
    bus.on('footstep', (e) => {
      const own = e.who === this.local;
      // Kroki kolegów ciszej: ważna informacja to kroki wroga.
      const mate = this.local?.team === e.who.team;
      const g = (own ? 0.3 : mate ? 0.42 : 0.95) * (e.loud === 1 ? 1 : 0.13);
      if (e.loud < 1 && !own && e.who.body.pos.distanceTo(this.ear) > 5) return;
      this.play(`step_${STEP[e.mat]}_${pick(5)}`, { pos: own ? undefined : e.who.body.pos.clone(), gain: g, ref: 4.2, wet: own ? 0.06 : 0.2 });
    });
    bus.on('jump', (e) => this.play('jump', { pos: at(e.who), gain: 0.5, ref: 2.5 }));
    bus.on('land', (e) => this.play('land', { pos: at(e.who), gain: Math.min(1, 0.3 + e.speed * 0.07), ref: 4 }));

    bus.on('nadePin', (e) => near(e.who) && this.play('pin', { pos: at(e.who), gain: 0.7, ref: 2.4 }));
    bus.on('nadeThrow', (e) => this.play('throw', { pos: at(e.who), gain: 0.7, ref: 3 }));
    bus.on('nadeBounce', (e) => this.play('bounce', { pos: e.pos, gain: 0.8, ref: 3.5, wet: 0.15 }));
    bus.on('explosion', (e) => this.play(e.big ? 'bomb' : 'explosion', { pos: e.pos, gain: e.big ? 2.2 : 1.6, ref: e.big ? 60 : 20, wet: 0.6 }));
    bus.on('flashbang', (e) => this.play('flashbang', { pos: e.pos, gain: 1.35, ref: 16, wet: 0.5 }));
    bus.on('flashed', (e) => {
      if (e.who === this.local) this.deafen(e.amount);
    });
    bus.on('smoke', (e) => this.play('smoke', { pos: e.pos, gain: 0.95, ref: 5, wet: 0.2 }));

    bus.on('plantStart', (e) => {
      for (let i = 0; i < 7; i++) {
        const h = window.setTimeout(() => {
          this.reloadTimers.splice(this.reloadTimers.indexOf(h), 1);
          if (e.who.planting > 0) this.play('key', { pos: at(e.who), gain: 0.6, ref: 3, rate: 0.9 + (i % 3) * 0.12 });
        }, 350 + i * 370);
        this.reloadTimers.push(h);
      }
    });
    bus.on('bombPlanted', (e) => {
      this.play('planted', { pos: e.pos, gain: 0.9, ref: 9 });
      this.play('go', { gain: 0.35, delay: 0.3 });
    });
    bus.on('bombBeep', (e) => this.play('beep', { pos: e.pos, gain: 0.75 + e.urgency * 0.35, ref: 9, rate: 1 + e.urgency * 0.1, wet: 0.15 }));
    bus.on('bombArmed', (e) => this.play('armed', { pos: e.pos, gain: 0.9, ref: 14 }));
    bus.on('defuseStart', (e) => this.play('defuse', { pos: at(e.who), gain: 0.9, ref: 7 }));
    bus.on('bombDefused', () => this.play('planted', { gain: 0.5, rate: 1.3 }));
    bus.on('bombDropped', (e) => this.play('bounce', { pos: e.pos, gain: 0.6, rate: 0.7, ref: 4 }));
    bus.on('bombPicked', (e) => near(e.who) && this.play('cloth', { pos: at(e.who), gain: 0.9 }));
    bus.on('pickup', (e) => near(e.who) && this.play('draw', { pos: at(e.who), gain: 0.6, ref: 2 }));

    bus.on('roundLive', () => this.play('go', { gain: 0.5 }));
    bus.on('roundEnd', (e) => {
      const team = match.human?.team ?? e.winner;
      this.play(team === e.winner ? 'win' : 'lose', { gain: 0.5, delay: e.reason === 'bomb' ? 1.4 : 0.35 });
    });
    bus.on('matchEnd', (e) => this.play(match.human && e.winner !== match.human.team ? 'lose' : 'matchwin', { gain: 0.65 }));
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
    if (d < 2.6) this.play(`whizz_${Math.floor(Math.random() * 3)}`, { pos: p, gain: 0.9 - d * 0.22, ref: 3 });
  }

  /** Kasuje zaplanowane odgłosy przy zmianie meczu. */
  stopTimers(): void {
    for (const h of this.reloadTimers) clearTimeout(h);
    this.reloadTimers.length = 0;
  }

  weaponReady(id: string): boolean {
    return isGun(id) && this.buffers.has(`shot_${id}`);
  }
}

const tmp = new Vector3();
const tmp2 = new Vector3();
