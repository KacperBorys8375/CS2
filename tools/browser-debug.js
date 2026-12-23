/* Pomocnik do ręcznych testów w konsoli przeglądarki (npm run dev). Wklej lub wczytaj przez import('/tools/browser-debug.js'). */
export async function boot(team = 'CT') {
  const g = window.game;
  g.noLock = true;
  g.store.set('fullscreen', false);
  g.store.set('team', team);
  await g.play();
  g.hold = true;
  const w = window;
  w.M = () => g.match;
  w.H = () => g.match.human;
  w.V = (x, y, z) => new (g.match.combatants[0].body.pos.constructor)(x - 48, y, z - 48);
  w.step = (sec, dt = 1 / 60) => { const n = Math.max(1, Math.round(sec / dt)); for (let i = 0; i < n; i++) g.frame(dt); };
  w.tp = (c, x, z, yaw, y) => {
    c.body.pos.set(x - 48, y ?? g.map.groundAt(x - 48, z - 48) + 0.02, z - 48);
    c.prevPos.copy(c.body.pos);
    c.body.vel.set(0, 0, 0);
    c.yaw = yaw;
    if (c === w.H()) { g.yaw = yaw; g.pitch = 0; }
  };
  const idle = (c) => ({ forward: 0, side: 0, yaw: c.yaw, pitch: c.pitch, jump: false, crouch: false, walk: false, attack: false, attack2: false, reload: false, use: false, select: null, drop: false, ...(c.__cmd ?? {}) });
  w.freeze = (on) => { const d = g.match.director; d.__orig ??= d.command.bind(d); d.command = on ? idle : d.__orig; };
  w.give = (c, id) => {
    const a = c.arms;
    if (['ak47', 'm4a4', 'mac10', 'mp9'].includes(id)) a.primary = { id, ammo: 30, reserve: 90 };
    else if (id === 'awp') a.primary = { id, ammo: 5, reserve: 30 };
    else if (['usp', 'glock', 'deagle'].includes(id)) a.secondary = { id, ammo: 7, reserve: 30 };
    else if (id === 'c4') a.c4 = true;
    else if (id !== 'knife') a.nades[id] = 1;
    a.active = id;
    a.drawStart = g.match.now;
    a.readyAt = g.match.now + 0.4;
  };
  w.live = () => { g.match.phase = 'live'; g.match.phaseEnd = g.match.now + 115; g.match.liveStart = g.match.now; };
  w.aim = (t, dy = -0.16) => {
    const h = w.H();
    const dx = t.body.pos.x - Math.sin(t.yaw) * 0.08 - h.body.pos.x;
    const dz = t.body.pos.z - Math.cos(t.yaw) * 0.08 - h.body.pos.z;
    g.yaw = Math.atan2(-dx, -dz);
    g.pitch = Math.atan2(t.body.pos.y + t.body.height + dy - (h.body.pos.y + h.body.height - 0.16), Math.hypot(dx, dz));
  };
  w.fire = (sec) => { g.input.left = true; w.step(sec); g.input.left = false; };
  const gl = g.gr.renderer.getContext();
  const px = new Uint8Array(4);
  w.meas = (n = 40) => {
    const t = performance.now();
    for (let i = 0; i < n; i++) { g.frame(1 / 60); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); }
    return +((performance.now() - t) / n).toFixed(2);
  };
  return 'gotowe';
}

/** Plansza klatek: zwraca funkcję, która wkleja bieżący obraz gry z podpisem w kolejne pole siatki. */
export function sheet(cols, rows) {
  document.getElementById('sheet')?.remove();
  const cv = document.createElement('canvas');
  cv.id = 'sheet';
  cv.width = 1280;
  cv.height = 720;
  cv.style = 'position:fixed;inset:0;z-index:9999;width:1280px;height:720px';
  document.body.append(cv);
  const x = cv.getContext('2d');
  const w = 1280 / cols;
  const h = 720 / rows;
  let i = 0;
  return (label) => {
    const g = window.game.gr.renderer.domElement;
    const cx = (i % cols) * w;
    const cy = Math.floor(i / cols) * h;
    x.drawImage(g, 0, 0, g.width, g.height, cx, cy, w, h);
    x.fillStyle = '#000';
    x.fillRect(cx, cy, 130, 18);
    x.fillStyle = '#fff';
    x.font = '13px sans-serif';
    x.fillText(label, cx + 4, cy + 13);
    i++;
  };
}
