/** Strzelnica: tor lotu granatu przed rzutem, ślady serii na ścianie, statystyki celności i rzuty do nauki. */
import { DynamicDrawUsage, Group, InstancedMesh, Color, Matrix4, Mesh, MeshBasicMaterial, RingGeometry, SphereGeometry, Vector3, Quaternion } from 'three';
import type { Lineup, MapDef } from '../map/MapData';
import type { Combatant } from '../state/Combatant';
import type { Match } from '../state/Match';
import { previewThrow } from '../weapons/Grenades';
import { isNade, type NadeId } from '../weapons/WeaponDefs';
import { ICON, el, setClass, setText, svg } from '../ui/dom';

const DOTS = 180;
const HOLES = 60;
const HOLE_TIME = 9;
/** Przerwa w ogniu, po której zaczyna się nowa seria. */
const BURST_GAP = 0.45;
const TINT: Record<NadeId, number> = { he: 0xff7a4d, flash: 0xfff2b0, smoke: 0xcfe3ff, molotov: 0xffa02e, decoy: 0x9be28a };
const UP = new Vector3(0, 1, 0);
const m = new Matrix4();
const q = new Quaternion();
const v = new Vector3();
const s = new Vector3();
const color = new Color();

interface Hole {
  pos: Vector3;
  at: number;
  n: number;
}

export class Trainer {
  readonly group = new Group();
  readonly panel = el('div', 'trainer');
  private readonly dots: InstancedMesh;
  private readonly holes: InstancedMesh;
  private readonly ring: Mesh;
  private readonly stand: Mesh;
  private readonly path: Vector3[] = Array.from({ length: DOTS }, () => new Vector3());
  private readonly list: Hole[] = [];
  private readonly rows = { acc: el('b'), head: el('b'), kills: el('b'), burst: el('b') };
  private readonly tip = el('div', 'trainer-tip');
  private readonly still = el('span');
  private shots = 0;
  private hits = 0;
  private heads = 0;
  private kills = 0;
  private burst = 0;
  private burstHits = 0;
  private lastShot = -10;
  private lineup = -1;
  private match: Match | null = null;

  constructor(private readonly map: MapDef) {
    const flat = (hex: number, opacity: number): MeshBasicMaterial => new MeshBasicMaterial({ color: hex, transparent: true, opacity, depthWrite: false, fog: false });
    this.dots = new InstancedMesh(new SphereGeometry(1, 8, 6), flat(0xffffff, 0.85), DOTS);
    this.holes = new InstancedMesh(new SphereGeometry(1, 8, 6), new MeshBasicMaterial({ fog: false }), HOLES);
    for (const i of [this.dots, this.holes]) {
      i.instanceMatrix.setUsage(DynamicDrawUsage);
      i.frustumCulled = false;
      i.count = 0;
      i.setColorAt(0, color.set(0xffffff));
    }
    const ring = new RingGeometry(0.78, 1, 40).rotateX(-Math.PI / 2);
    this.ring = new Mesh(ring, flat(0xffffff, 0.8));
    this.stand = new Mesh(ring, flat(0x7dff9a, 0.7));
    this.ring.visible = this.stand.visible = false;
    this.group.add(this.dots, this.holes, this.ring, this.stand);
    const row = (name: string, b: HTMLElement): HTMLElement => el('div', 'tr-row', el('span', '', name), b);
    const key = (k: string, ...t: (string | Node)[]): HTMLElement => el('div', 'tr-key', el('kbd', '', k), ...t);
    this.panel.append(
      el('header', '', svg(ICON.head), el('b', '', 'Strzelnica')),
      row('Celność', this.rows.acc), row('W głowę', this.rows.head), row('Trafione cele', this.rows.kills), row('Ostatnia seria', this.rows.burst),
      key('X', this.still), key('N', 'następny rzut do nauki'), key('J', 'wyzeruj wynik'), this.tip);
  }

  bind(match: Match): void {
    const on = match.mode.id === 'training' && match.human !== null;
    this.match = on ? match : null;
    setClass(this.panel, 'on', on);
    this.reset();
    this.lineup = -1;
    this.stand.visible = false;
    setText(this.tip, '');
    this.dots.count = this.holes.count = 0;
    this.ring.visible = false;
    if (!on) return;
    this.setStill(false);
    match.bus.on('shot', (e) => {
      if (e.who !== match.human) return;
      if (match.now - this.lastShot > BURST_GAP) this.burst = this.burstHits = 0;
      this.lastShot = match.now;
      this.shots++;
      this.burst++;
      for (const p of e.pellets ?? [e.to]) {
        if (this.list.length >= HOLES) this.list.shift();
        this.list.push({ pos: p.clone(), at: match.now, n: this.burst });
      }
      this.counted = false;
      this.print();
    });
    match.bus.on('hurt', (e) => {
      if (e.attacker !== match.human || e.victim === match.human || this.counted) return;
      // Śrut trafia wiele razy naraz, a liczy się jeden celny strzał.
      if (match.now - this.lastShot < 0.02) {
        this.counted = true;
        this.hits++;
        this.burstHits++;
        if (e.group === 'head') this.heads++;
        this.print();
      }
    });
    match.bus.on('kill', (e) => {
      if (e.attacker !== match.human || e.victim === match.human) return;
      this.kills++;
      this.print();
    });
  }
  private counted = false;

  private reset(): void {
    this.shots = this.hits = this.heads = this.kills = this.burst = this.burstHits = 0;
    this.list.length = 0;
    this.print();
  }

  private print(): void {
    const part = (a: number, b: number): string => (b ? `${Math.round((a / b) * 100)}%` : '–');
    setText(this.rows.acc, `${part(this.hits, this.shots)} (${this.hits} z ${this.shots})`);
    setText(this.rows.head, part(this.heads, this.hits));
    setText(this.rows.kills, String(this.kills));
    setText(this.rows.burst, this.burst ? `${this.burstHits} z ${this.burst}` : '–');
  }

  private setStill(on: boolean): void {
    if (this.match) this.match.stillTargets = on;
    setText(this.still, on ? 'cele stoją, puść je w ruch' : 'cele się ruszają, zatrzymaj je');
  }

  /** Klawisze strzelnicy; zwraca ustawienie gracza, jeśli trzeba go przenieść. */
  key(code: string): Lineup | true | null {
    const { match } = this;
    if (!match) return null;
    if (code === 'KeyX') this.setStill(!match.stillTargets);
    else if (code === 'KeyJ') this.reset();
    else if (code === 'KeyN') {
      const list = this.map.lineups;
      if (!list.length) return true;
      this.lineup = (this.lineup + 1) % list.length;
      const l = list[this.lineup];
      this.stand.position.copy(l.from).setY(l.from.y + 0.03);
      this.stand.scale.setScalar(0.45);
      this.stand.visible = true;
      this.tip.replaceChildren(el('b', '', `${this.lineup + 1}/${list.length} ${l.name}`), el('span', '', l.tip), el('span', 'how', l.power > 0.75 ? 'Pełny rzut: lewy przycisk' : l.power > 0.25 ? 'Pół siły: oba przyciski myszy' : 'Podrzut: prawy przycisk'));
      return l;
    } else return null;
    return true;
  }

  update(eye: Vector3, who: Combatant | null): void {
    const { match } = this;
    if (!match) return;
    while (this.list.length && match.now - this.list[0].at > HOLE_TIME) this.list.shift();
    let n = 0;
    for (const h of this.list) {
      const size = Math.min(0.09, Math.max(0.012, eye.distanceTo(h.pos) * 0.0042));
      this.holes.setMatrixAt(n, m.compose(h.pos, q.identity(), s.setScalar(size * Math.min(1, HOLE_TIME - (match.now - h.at)))));
      // Od zielonego przez żółty do czerwonego: widać, kiedy seria zaczyna uciekać.
      this.holes.setColorAt(n++, color.setHSL(Math.max(0, 0.36 - h.n * 0.024), 1, 0.5));
    }
    this.holes.count = n;
    if (n) {
      this.holes.instanceMatrix.needsUpdate = true;
      this.holes.instanceColor!.needsUpdate = true;
    }

    const arms = who?.arms;
    const kind = arms && who.alive && who === match.human && isNade(arms.active) && arms.nadeThrownAt < arms.drawStart ? arms.active : null;
    this.ring.visible = kind !== null;
    this.dots.count = 0;
    if (!kind) return;
    const power = arms!.nadeState > 0 ? arms!.nadePower : 1;
    const count = previewThrow(match.world, who!, kind, power, this.path);
    const tint = color.set(TINT[kind]);
    for (let i = 0; i < count; i++) {
      const d = eye.distanceTo(this.path[i]);
      this.dots.setMatrixAt(i, m.compose(this.path[i], q.identity(), s.setScalar(d < 1.2 ? 0 : Math.min(0.07, Math.max(0.008, d * 0.0035)))));
      this.dots.setColorAt(i, tint);
    }
    this.dots.count = count;
    this.dots.instanceMatrix.needsUpdate = true;
    this.dots.instanceColor!.needsUpdate = true;
    const end = v.copy(this.path[count - 1]);
    this.ring.position.copy(end).addScaledVector(UP, -0.03);
    this.ring.scale.setScalar(kind === 'smoke' || kind === 'molotov' ? 3 : kind === 'he' ? 2 : 0.6);
    (this.ring.material as MeshBasicMaterial).color.copy(tint);
  }
}
