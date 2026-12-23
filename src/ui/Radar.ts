/** Radar 2D: obrócony plan mapy, sojusznicy, bomba i ostatnio widziani wrogowie. */
import { MAP_SIZE, type MapDef, type Team } from '../map/MapData';
import type { Combatant } from '../state/Combatant';
import type { Match } from '../state/Match';

const PX = 6;
export const TEAM_COLOR: Record<Team, string> = { T: '#f0b04a', CT: '#7fb9ee' };
const ENEMY_TTL = 3.5;

export class Radar {
  readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  private readonly plan: HTMLCanvasElement;
  private zoom = 2.05;

  constructor(private readonly map: MapDef) {
    this.canvas.className = 'radar';
    this.canvas.width = this.canvas.height = 440;
    this.ctx = this.canvas.getContext('2d')!;
    this.plan = this.drawPlan();
  }

  private drawPlan(): HTMLCanvasElement {
    const n = MAP_SIZE * PX;
    const c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d')!;
    const img = g.createImageData(n, n);
    const half = MAP_SIZE / 2;
    const open = new Uint8Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) open[j * n + i] = this.map.isOpen((i + 0.5) / PX - half, (j + 0.5) / PX - half) ? 1 : 0;
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        const o = k * 4;
        if (open[k]) {
          const h = this.map.groundAt((i + 0.5) / PX - half, (j + 0.5) / PX - half);
          const v = Math.max(58, Math.min(150, 96 + h * 17));
          img.data[o] = v * 1.02;
          img.data[o + 1] = v;
          img.data[o + 2] = v * 0.92;
          img.data[o + 3] = 225;
        } else {
          // Jasny obrys korytarzy ułatwia czytanie planu.
          let edge = false;
          for (let d = 1; d <= 2 && !edge; d++)
            edge = (i + d < n && open[k + d] === 1) || (i >= d && open[k - d] === 1) || (j + d < n && open[k + d * n] === 1) || (j >= d && open[k - d * n] === 1);
          img.data[o] = img.data[o + 1] = img.data[o + 2] = edge ? 214 : 14;
          img.data[o + 3] = edge ? 190 : 70;
        }
      }
    g.putImageData(img, 0, 0);
    for (const site of ['A', 'B'] as const) {
      const r = this.map.sites[site];
      g.fillStyle = 'rgba(214,72,48,0.28)';
      g.strokeStyle = 'rgba(255,120,90,0.7)';
      g.lineWidth = 2;
      const x = (r.x0 + half) * PX;
      const y = (r.z0 + half) * PX;
      const w = (r.x1 - r.x0) * PX;
      const h = (r.z1 - r.z0) * PX;
      g.fillRect(x, y, w, h);
      g.strokeRect(x, y, w, h);
    }
    return c;
  }

  draw(match: Match, me: Combatant, x: number, z: number, yaw: number, allSeeing: boolean): void {
    const c = this.ctx;
    const S = this.canvas.width;
    const k = this.zoom;
    const half = MAP_SIZE / 2;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, S, S);
    c.save();
    c.beginPath();
    c.arc(S / 2, S / 2, S / 2 - 3, 0, Math.PI * 2);
    c.clip();
    c.fillStyle = 'rgba(12,15,18,0.62)';
    c.fillRect(0, 0, S, S);
    const oy = S * 0.56;
    c.translate(S / 2, oy);
    c.rotate(yaw);
    c.scale(k, k);
    c.translate(-(x + half) * PX, -(z + half) * PX);
    c.drawImage(this.plan, 0, 0);
    c.setTransform(1, 0, 0, 1, 0, 0);

    const cs = Math.cos(yaw);
    const sn = Math.sin(yaw);
    const to = (wx: number, wz: number): [number, number] => {
      const dx = (wx - x) * PX * k;
      const dz = (wz - z) * PX * k;
      return [S / 2 + dx * cs - dz * sn, oy + dx * sn + dz * cs];
    };
    const R = S / 2 - 16;
    const clampR = (px: number, py: number): [number, number, boolean] => {
      const dx = px - S / 2;
      const dy = py - S / 2;
      const d = Math.hypot(dx, dy);
      return d > R ? [S / 2 + (dx / d) * R, S / 2 + (dy / d) * R, true] : [px, py, false];
    };

    c.font = '700 34px Bahnschrift, "Segoe UI", sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (const site of ['A', 'B'] as const) {
      const r = this.map.sites[site];
      const [px, py] = clampR(...to((r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2));
      c.fillStyle = 'rgba(255,255,255,0.85)';
      c.fillText(site, px, py);
    }

    const now = match.now;
    for (const sm of match.grenades.smokes) {
      const [px, py] = to(sm.pos.x, sm.pos.z);
      c.fillStyle = 'rgba(210,215,220,0.5)';
      c.beginPath();
      c.arc(px, py, 3.4 * PX * k, 0, 7);
      c.fill();
    }

    const b = match.bomb;
    const seesBomb = allSeeing || me.team === 'T' || b.state === 'planted';
    if (seesBomb && (b.state === 'planted' || b.state === 'dropped')) {
      const [px, py] = clampR(...to(b.pos.x, b.pos.z));
      const pulse = b.state === 'planted' ? 0.5 + 0.5 * Math.sin(now * 9) : 0;
      if (pulse) {
        c.fillStyle = `rgba(255,70,40,${0.35 * pulse})`;
        c.beginPath();
        c.arc(px, py, 22, 0, 7);
        c.fill();
      }
      c.fillStyle = b.state === 'planted' ? '#ff5436' : '#f0b04a';
      c.fillRect(px - 9, py - 7, 18, 14);
      c.fillStyle = '#1a1208';
      c.fillRect(px - 5, py - 3, 10, 3);
    }

    for (const o of match.combatants) {
      const friend = o.team === me.team;
      if (friend || allSeeing) {
        const [px, py, edge] = clampR(...to(o.body.pos.x, o.body.pos.z));
        if (!o.alive) {
          if (match.phase === 'live' || match.phase === 'over') this.cross(px, py, friend ? TEAM_COLOR[o.team] : '#ff5a48');
          continue;
        }
        const col = allSeeing ? TEAM_COLOR[o.team] : o === me ? '#ffffff' : TEAM_COLOR[o.team];
        this.arrow(px, py, yaw - o.yaw, col, edge ? 7 : 10, o === me);
        if (o.arms.c4 && (me.team === 'T' || allSeeing)) {
          c.fillStyle = '#ff5436';
          c.fillRect(px - 4, py - 4, 8, 8);
        }
      } else if (o.alive && now < o.spottedUntil + ENEMY_TTL - 1 && o.spottedUntil > 0) {
        const seen = now < o.spottedUntil;
        const p = seen ? o.body.pos : o.spottedPos;
        const [px, py] = clampR(...to(p.x, p.z));
        c.globalAlpha = seen ? 1 : Math.max(0, 1 - (now - o.spottedUntil) / (ENEMY_TTL - 1)) * 0.8;
        if (seen) this.arrow(px, py, yaw - o.yaw, '#ff4a38', 10, false);
        else {
          c.fillStyle = '#ff4a38';
          c.font = '700 30px Bahnschrift, "Segoe UI", sans-serif';
          c.fillText('?', px, py);
        }
        c.globalAlpha = 1;
      }
    }
    c.restore();
    c.strokeStyle = 'rgba(255,255,255,0.22)';
    c.lineWidth = 3;
    c.beginPath();
    c.arc(S / 2, S / 2, S / 2 - 3, 0, Math.PI * 2);
    c.stroke();
  }

  private arrow(x: number, y: number, a: number, color: string, r: number, self: boolean): void {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.rotate(a);
    c.fillStyle = color;
    c.strokeStyle = 'rgba(0,0,0,0.8)';
    c.lineWidth = 3;
    c.beginPath();
    if (self) {
      c.moveTo(0, -r * 1.5);
      c.lineTo(r, r);
      c.lineTo(0, r * 0.45);
      c.lineTo(-r, r);
    } else {
      c.moveTo(0, -r * 1.75);
      c.lineTo(r * 0.75, -r * 0.55);
      c.arc(0, 0, r * 0.93, -0.63, Math.PI + 0.63);
    }
    c.closePath();
    c.stroke();
    c.fill();
    c.restore();
  }

  private cross(x: number, y: number, color: string): void {
    const c = this.ctx;
    c.strokeStyle = color;
    c.globalAlpha = 0.6;
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(x - 7, y - 7);
    c.lineTo(x + 7, y + 7);
    c.moveTo(x + 7, y - 7);
    c.lineTo(x - 7, y + 7);
    c.stroke();
    c.globalAlpha = 1;
  }
}
