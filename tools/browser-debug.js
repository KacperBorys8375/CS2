/* Pomocnik do ręcznych testów w konsoli przeglądarki (npm run dev). Wklej lub wczytaj przez import('/tools/browser-debug.js'). */
/** `opening` włącza rozgrzewkę i prezentację drużyn, które zwykle tylko przeszkadzają w zrzutach. */
export async function boot(team = 'CT', opening = false) {
  const g = window.game;
  const { GUNS } = await import('/src/weapons/WeaponDefs.ts');
  g.noLock = true;
  g.store.set('fullscreen', false);
  g.store.set('team', team);
  g.store.set('opening', opening);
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
  /** `skin` = numer malowania z tablicy SKINS, `tune` = `packTune` (stan | licznik·8 | ziarno·16); na nożu oba trafiają do wyposażenia. */
  w.give = (c, id, skin = 0, tune = 0) => {
    const a = c.arms;
    const def = GUNS[id];
    if (def) a[def.slot] = { id, ammo: def.mag, reserve: def.reserve, skin, tune, burst: false };
    else if (id === 'knife') w.gear(c, { knifeSkin: skin, tune: { ...c.loadout.tune, knife: tune } });
    else if (id === 'c4') a.c4 = true;
    else a.nades[id] = 1;
    a.active = id;
    a.drawStart = g.match.now;
    a.readyAt = g.match.now + 0.4;
  };
  /** Zmienia część wyposażenia zawodnika, np. gear(H(), { knife: 'karambit', gloves: 3 }). */
  w.gear = (c, part) => (c.loadout = { ...c.loadout, ...part });
  w.live = () => { g.match.phase = 'live'; g.match.phaseEnd = g.match.now + 115; g.match.liveStart = g.match.now; };
  w.aim = (t, dy = -0.16) => {
    const h = w.H();
    const dx = t.body.pos.x - Math.sin(t.yaw) * 0.08 - h.body.pos.x;
    const dz = t.body.pos.z - Math.cos(t.yaw) * 0.08 - h.body.pos.z;
    g.yaw = Math.atan2(-dx, -dz);
    g.pitch = Math.atan2(t.body.pos.y + t.body.height + dy - (h.body.pos.y + h.body.height - 0.16), Math.hypot(dx, dz));
  };
  /** Swobodna kamera bez broni i interfejsu: skąd i na co patrzy (współrzędne planu), pole widzenia w pionie. */
  w.cam = (x, y, z, tx, ty, tz, fov = 62) => {
    const { gr } = g;
    const c = gr.camera;
    const { fov: old } = c;
    g.ui.style.visibility = 'hidden';
    c.fov = fov;
    c.position.set(x - 48, y, z - 48);
    c.lookAt(tx - 48, ty, tz - 48);
    c.updateProjectionMatrix();
    gr.drawViewmodel = false;
    gr.render();
    gr.drawViewmodel = true;
    c.fov = old;
    c.updateProjectionMatrix();
  };
  /** Plan radaru na cały ekran. */
  w.plan = () => {
    const cv = g.hud.radar.plan;
    cv.style.cssText = 'position:fixed;inset:0;margin:auto;height:100vh;z-index:9999;background:#456';
    document.body.append(cv);
  };
  /** Granat wybuchający od razu w podanym miejscu planu; `y` od podłogi. */
  w.pop = (kind, x, z, y = 0.1) => {
    const n = g.match.grenades.throw(g.match, w.H(), kind, 0.3);
    n.pos.set(x - 48, g.map.groundAt(x - 48, z - 48) + y, z - 48);
    n.prev.copy(n.pos);
    n.vel.set(0, 0, 0);
    n.born = g.match.now - 10;
  };
  w.fire = (sec) => { g.input.keys.add('Mouse0'); w.step(sec); g.input.keys.delete('Mouse0'); };
  const gl = g.gr.renderer.getContext();
  const px = new Uint8Array(4);
  // Odczyt piksela po każdej klatce zawyżał wynik 2–3 razy (karta schodziła z taktowania), dlatego czekamy co 10 klatek.
  w.meas = (n = 60) => {
    const read = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const times = [];
    for (let k = 0; k < Math.ceil(n / 10); k++) {
      read();
      const t = performance.now();
      for (let i = 0; i < 10; i++) g.frame(1 / 60);
      read();
      times.push((performance.now() - t) / 10);
    }
    return +times.sort((a, b) => a - b)[times.length >> 1].toFixed(2);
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
