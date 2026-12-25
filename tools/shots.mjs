/**
 * Seryjne zrzuty z ustalonych miejsc i sytuacji plus koszt klatki GPU — do porównywania wyglądu przed i po zmianie.
 * Użycie: node tools/shots.mjs <katalog> [widoki po przecinku | all] [low|medium|high] [szer] [wys] [adres]
 * Widoki są w VIEWS; `SHOT_JS="kod"` wykonuje dodatkowy kod przed każdym zrzutem. `MEAS=1` tylko mierzy.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './cdp.mjs';

const [dir = '.', want = 'all', quality = 'high', W = '1600', H = '900', url = 'http://localhost:5173'] = process.argv.slice(2);
mkdirSync(dir, { recursive: true });

/** Broń krótka: spoczynek, strzał, połowa przeładowania i oglądanie pod F. */
const HAND = `tp(H(),49,72,0); step(1.6)`;
const arsenal = (id, reload, at = 0.5) => ({
  [id]: `give(H(),'${id}'); ${HAND}`,
  [`${id}_fire`]: `give(H(),'${id}'); ${HAND}; fire(1/60)`,
  ...(reload ? { [`${id}_reload`]: `give(H(),'${id}'); ${HAND}; { const a=H().arms; [a.primary,a.secondary].find((g)=>g?.id==='${id}').ammo=0; step(.05); game.input.keys.add('KeyR'); step(${(reload * at).toFixed(2)}); game.input.keys.delete('KeyR') }` } : {}),
  [`${id}_look`]: `give(H(),'${id}'); ${HAND}; game.vm.inspect(); step(1.6)`,
});
/** Zawodnicy z bronią krótką w szeregu przed graczem. */
const lineup = (guns, after = '') => `give(H(),'usp'); tp(H(),49,57,0); const l_=M().combatants.filter((c)=>c!==H()); ${JSON.stringify(guns)}.forEach((g,i)=>{give(l_[i],g);tp(l_[i],46.6+i*1.55,53,2.5)}); step(1); ${after}`;

/** tp(kto, x, z, yaw) we współrzędnych planu 0–96. */
const VIEWS = {
  long: `tp(H(),88,60,0); step(.3)`,
  asite: `tp(H(),70,26,-.9); step(.3)`,
  bsite: `tp(H(),24,30,.9); step(.3)`,
  mid: `tp(H(),49,72,0); step(.3)`,
  tunnel: `tp(H(),12,56,0); step(.3)`,
  tspawn: `tp(H(),49,88,0); step(.3)`,
  ctspawn: `tp(H(),49,10,Math.PI); step(.3)`,
  ak: `give(H(),'ak47'); tp(H(),49,72,0); step(1.2)`,
  m4: `give(H(),'m4a4'); tp(H(),88,60,0); step(1.2)`,
  awp: `give(H(),'awp'); tp(H(),70,26,-.9); step(1.6)`,
  usp: `give(H(),'usp'); tp(H(),70,26,-.9); step(1.2)`,
  deagle: `give(H(),'deagle'); tp(H(),49,72,0); step(1.2)`,
  glock: `give(H(),'glock'); tp(H(),49,72,0); step(1.2)`,
  mac10: `give(H(),'mac10'); tp(H(),49,72,0); step(1.2)`,
  mp9: `give(H(),'mp9'); tp(H(),49,72,0); step(1.2)`,
  p250: `give(H(),'p250'); tp(H(),49,72,0); step(1.2)`,
  tec9: `give(H(),'tec9'); tp(H(),49,72,0); step(1.2)`,
  fiveseven: `give(H(),'fiveseven'); tp(H(),49,72,0); step(1.2)`,
  ump45: `give(H(),'ump45'); tp(H(),49,72,0); step(1.2)`,
  p90: `give(H(),'p90'); tp(H(),49,72,0); step(1.2)`,
  nova: `give(H(),'nova'); tp(H(),49,72,0); step(1.2)`,
  galil: `give(H(),'galil'); tp(H(),49,72,0); step(1.2)`,
  famas: `give(H(),'famas'); tp(H(),49,72,0); step(1.2)`,
  m4a1s: `give(H(),'m4a1s'); tp(H(),49,72,0); step(1.2)`,
  ssg08: `give(H(),'ssg08'); tp(H(),49,72,0); step(1.2)`,
  ...arsenal('p2000', 2.27, 0.55), ...arsenal('dualies', 3.77, 0.16), ...arsenal('cz75', 2.83, 0.36), ...arsenal('r8', 2.27, 0.54), ...arsenal('zeus'),
  ...arsenal('mp7', 3.13, 0.56), ...arsenal('mp5sd', 2.97, 0.14), ...arsenal('bizon', 2.43, 0.25),
  r8_cock: `give(H(),'r8'); ${HAND}; fire(.17)`,
  r8_fan: `give(H(),'r8'); ${HAND}; game.input.keys.add('Mouse2'); step(1/60); game.input.keys.delete('Mouse2')`,
  dualies_left: `give(H(),'dualies'); ${HAND}; fire(1/60); step(.3); fire(1/60)`,
  zeus_empty: `give(H(),'zeus'); ${HAND}; fire(1/60); step(9.1)`,
  zeus_hit: `give(H(),'zeus'); tp(H(),49,72,0); const z_=M().combatants.find((c)=>c.team!==H().team); z_.hp=900; tp(z_,49,68.6,Math.PI); step(1.6); fire(1/60)`,
  decoy: `give(H(),'decoy'); ${HAND}`,
  decoy_pop: `give(H(),'usp'); tp(H(),49,72,0); step(1); M().bus.emit('decoyShot',{pos:V(48.7,H().body.pos.y+.05,68.4),who:H(),weapon:'ak47'}); step(1/60)`,
  tp_pistols: lineup(['p2000', 'dualies', 'cz75', 'r8', 'zeus']),
  tp_smgs: lineup(['mp7', 'mp5sd', 'bizon']),
  tp_dualies: lineup(['dualies', 'dualies', 'dualies'], "l_[1].__cmd={attack:true}; step(.02); l_[2].__cmd={reload:true}; step(.9)"),
  molotov: `give(H(),'molotov'); tp(H(),49,72,0); step(1.2)`,
  knife: `give(H(),'knife'); tp(H(),49,72,0); step(1.2)`,
  he: `give(H(),'he'); tp(H(),49,72,0); step(1.2)`,
  c4: `give(H(),'c4'); tp(H(),49,72,0); step(1.2)`,
  foes: `give(H(),'ak47'); tp(H(),49,72,0); M().team('T').forEach((c,i)=>{give(c,['ak47','awp','mac10','ak47','glock'][i]);tp(c,46.4+i*1.3,66,Math.PI)}); step(1.2)`,
  mates: `give(H(),'m4a4'); tp(H(),49,72,0); M().team('CT').filter(c=>c!==H()).forEach((c,i)=>{give(c,['m4a4','awp','mp9','usp'][i]);tp(c,46.8+i*1.4,67,Math.PI-.5)}); step(1.2)`,
  fire: `give(H(),'ak47'); tp(H(),49,72,0); step(1.2); fire(.32)`,
  smoke: `give(H(),'ak47'); tp(H(),49,56,0); pop('smoke',49.5,40); step(3)`,
  smokefar: `give(H(),'ak47'); tp(H(),49,74,0); pop('smoke',49.5,44); step(3)`,
  smokenear: `give(H(),'ak47'); tp(H(),49,50,0); pop('smoke',49.5,44); step(3)`,
  smokegrow: `give(H(),'ak47'); tp(H(),49,56,0); pop('smoke',49.5,40); step(.35)`,
  smokein: `give(H(),'ak47'); tp(H(),49,42,0); pop('smoke',49.5,40); step(3)`,
  smokedoor: `give(H(),'ak47'); tp(H(),20,27,-1.3); pop('smoke',33,22); step(3)`,
  smoketunnel: `give(H(),'ak47'); tp(H(),11,57,0); pop('smoke',11,48); step(3)`,
  smokeside: `give(H(),'ak47'); tp(H(),86,52,0); pop('smoke',85,42); step(3)`,
  smokehole: `give(H(),'ak47'); tp(H(),49,52,0); pop('smoke',49.5,42); step(3); fire(.32)`,
  smokehe: `give(H(),'ak47'); tp(H(),49,56,0); pop('smoke',49.5,40); step(3); pop('he',49.5,42.5,.6); step(.35)`,
  smokeend: `give(H(),'ak47'); tp(H(),49,56,0); pop('smoke',49.5,40); step(16.7)`,
  burn: `give(H(),'ak47'); tp(H(),49,52,0); pop('molotov',49.5,43); step(2)`,
  burnnear: `give(H(),'ak47'); tp(H(),49,49.5,0); H().yaw=0; game.pitch=-.35; pop('molotov',49.5,43); step(2.5); H().hp=100`,
  burntunnel: `give(H(),'ak47'); tp(H(),11,57,0); pop('molotov',11,49); step(2)`,
  burnend: `give(H(),'ak47'); tp(H(),49,52,0); pop('molotov',49.5,43); step(9)`,
  boom: `give(H(),'ak47'); tp(H(),49,56,0); pop('he',49.5,44,.3); step(.05)`,
  boom2: `give(H(),'ak47'); tp(H(),49,56,0); pop('he',49.5,44,.3); step(.3)`,
  boom3: `give(H(),'ak47'); tp(H(),49,56,0); pop('he',49.5,44,.3); step(1)`,
  bomb: `tp(H(),68,28,-.86); game.fx.explosion(V(82,2,16),true); step(.1)`,
  bomb2: `tp(H(),68,28,-.86); game.fx.explosion(V(82,2,16),true); step(.5)`,
  bomb3: `tp(H(),68,28,-.86); game.fx.explosion(V(82,2,16),true); step(1.8)`,
  flash: `give(H(),'ak47'); tp(H(),49,56,0); game.fx.flashbang(V(49.5,1,46)); step(.05)`,
  // Ślady walki: dziury z bliska, piasek, łuski i magazynek pod nogami, dym z lufy, kurz spod butów.
  holes: `give(H(),'ak47'); tp(H(),46.5,40,Math.PI/2); step(1); fire(.5); step(1.6); const c_=game.gr.camera.position.clone(); cam(44.6,1.75,40.4,43.2,1.75,40.1,50)`,
  metalhit: `give(H(),'ak47'); tp(H(),59,70,-1.57); game.pitch=-.12; step(1); fire(.3); step(.03)`,
  sandhit: `give(H(),'ak47'); tp(H(),49,72,0); game.pitch=-.3; step(1); fire(.3); step(.05)`,
  litter: `give(H(),'ak47'); tp(H(),49,72,0); step(1.2); fire(1.6); game.input.keys.add('KeyR'); step(.05); game.input.keys.delete('KeyR'); step(2.6); game.pitch=-1.1; game.yaw=.35; step(.4)`,
  barrel: `give(H(),'ak47'); tp(H(),49,72,0); step(1.2); fire(1.8); step(.9)`,
  runners: `give(H(),'ak47'); tp(H(),49,72,0); step(.8); M().team('T').forEach((c,i)=>{give(c,'ak47');tp(c,46.4+i*1.3,60-i,Math.PI);c.__run=1}); const d_=M().director, o_=d_.command; d_.command=(c)=>({...o_(c),forward:c.__run?1:0}); step(1.3); d_.command=o_`,
  drops: `tp(H(),49,72,0); give(H(),'ak47'); step(.5); ['ak47','awp','m4a4','nova'].forEach((g,i)=>{H().yaw=.5-i*.33;give(H(),g);M().dropGun(H(),H().arms.primary)}); give(H(),'usp'); H().yaw=0; step(.3)`,
  impacts: `give(H(),'ak47'); tp(H(),46.5,40,Math.PI/2); step(1); fire(.5); step(.05)`,
  muzzle: `give(H(),'usp'); tp(H(),49,56,0); const e_=M().team('T'); [['ak47',46],['awp',48],['nova',50.5],['mac10',52.5]].forEach(([g,x],i)=>{give(e_[i],g);tp(e_[i],x,51,2.2)}); step(1); e_.slice(0,4).forEach((c)=>c.__cmd={attack:true}); step(.017)`,
  // Malowania: numer z tablicy SKINS jako trzeci argument give(); rękawice i nóż przez gear().
  skinak: `give(H(),'ak47',25); gear(H(),{gloves:9}); tp(H(),49,72,0); step(1.2)`,
  skinm4: `give(H(),'m4a4',23); gear(H(),{gloves:5}); tp(H(),49,72,0); step(1.2)`,
  skinawp: `give(H(),'awp',30); gear(H(),{gloves:10}); tp(H(),49,72,0); step(1.6)`,
  skindeagle: `give(H(),'deagle',26); gear(H(),{gloves:4}); tp(H(),49,72,0); step(1.2)`,
  skinknife: `gear(H(),{gloves:7}); give(H(),'knife',28); tp(H(),49,72,0); step(1.2)`,
  skinmates: `give(H(),'m4a4',29); tp(H(),49,72,0); M().team('CT').filter(c=>c!==H()).forEach((c,i)=>{give(c,['ak47','awp','m4a4','deagle'][i],[25,16,28,31][i]);tp(c,46.8+i*1.3,68.6,Math.PI-1.2)}); step(1.2)`,
  skinback: `tp(H(),49,72,0); M().team('CT').filter(c=>c!==H()).forEach((c,i)=>{give(c,['ak47','awp','m4a4','ak47'][i],[6,22,24,21][i]);give(c,'knife',[31,12,13,18][i]);tp(c,46.8+i*1.3,69,i%2?0:Math.PI-.6)}); step(1.2)`,
  skindrop: `tp(H(),49,72,0); [['ak47',22],['awp',28],['m4a4',8],['deagle',9],['ak47',0]].forEach(([g,s],i)=>{give(H(),g,s);H().yaw=.5-i*.25;const k=g==='deagle'?'secondary':'primary';M().dropGun(H(),H().arms[k]);H().arms[k]=null}); give(H(),'knife',14); H().yaw=0; step(1); game.pitch=-.4; step(.1)`,
  // Mapa bez broni i interfejsu: cam(x, y, z, cel x, y, z).
  top: `cam(48,88,49,48,0,48,58)`,
  m_tspawn: `cam(49,3.6,90.5,49,3,70)`,
  m_topmid: `cam(49,3.6,76,49,1,50)`,
  m_mid: `cam(49,1.6,53,49,1.6,30)`,
  m_midback: `cam(49.4,1.6,32,49,3,60)`,
  m_ctmid: `cam(40,1.6,20.5,56,1.6,26)`,
  m_ctspawn: `cam(43,1.6,7,58,1.8,12)`,
  m_ctramp: `cam(58,1.6,12,74,3,12)`,
  m_a: `cam(69.5,3.6,9,84,2.4,20)`,
  m_a2: `cam(90.5,3.6,28.5,78,2.4,13)`,
  m_ashort: `cam(65,3.6,44,66,3,24)`,
  m_ashort2: `cam(65,3.6,28,79,2.6,18)`,
  m_stairs: `cam(51,1.6,46,64,3,46)`,
  m_long: `cam(85,3.4,70,86,1,45)`,
  m_long2: `cam(84,1.6,46,88,3,30)`,
  m_longback: `cam(88.5,1.6,40,84,2.5,68)`,
  m_ldoors: `cam(66,3.6,84.5,80,3,83)`,
  m_ldoors2: `cam(86,3.6,87,79,3,77)`,
  m_b: `cam(28,1.6,22,12,1,16)`,
  m_b2: `cam(11,1.6,31.5,20,1,14)`,
  m_b3: `cam(8,1.6,10,22,1,24)`,
  m_bdoor: `cam(37,1.6,22,24,1.4,21)`,
  m_tun: `cam(14.5,3.6,69,12,3,56)`,
  m_tun2: `cam(11,3.6,54,11,0.8,34)`,
  m_lower: `cam(41,1.6,49,20,2.6,49)`,
  m_yard: `cam(29,3.6,84,10,3,78)`,
  m_yard2: `cam(10,3.6,88.5,16,3.4,70)`,
  // Arena: dopisz do adresu ?mapa=arena.
  n_top: `cam(48,62,49,48,0,48,58)`,
  n_aerial: `cam(76,26,80,48,0,46,60)`,
  n_tspawn: `cam(48,1.6,71,48,2.2,58)`,
  n_gate: `cam(46,1.6,62,48,2,45)`,
  n_plaza: `cam(41,1.6,58,49,2.6,40)`,
  n_plaza2: `cam(55.5,1.6,48.5,42,1.6,56)`,
  n_site: `cam(42.8,2.6,34.8,51,2,43)`,
  n_site2: `cam(53.4,2.6,43,44,2,36)`,
  n_strip: `cam(40.4,1.6,46.5,42,2,34)`,
  n_ctspawn: `cam(55.5,2.6,25.2,42,2.6,32)`,
  n_hall: `cam(35,1.6,67.5,33,1.6,45)`,
  n_hall2: `cam(30.4,1.6,55,34.5,1.6,38)`,
  n_hall3: `cam(31,1.6,31,31,1.6,45)`,
  n_hallin: `cam(34.5,1.6,44.6,40,1.8,40)`,
  n_quay: `cam(61,1.6,67.5,63.5,1.6,45)`,
  n_quay2: `cam(61,1.6,52,65,1.6,30)`,
  n_quay3: `cam(63,1.6,28,63,1.6,50)`,
  n_water: `cam(65,1.7,54,90,1,64)`,
  n_ship: `cam(64.6,1.7,52,84,3,30)`,
  // Medyna: dopisz do adresu ?mapa=medyna.
  d_aerial: `cam(92,46,92,44,0,46,58)`,
  d_aerial2: `cam(4,46,2,50,0,50,58)`,
  d_tspawn: `cam(91,3.6,57.5,79,3.2,46)`,
  d_tgate: `cam(83,3.6,50,70,2.6,49.6)`,
  d_topmid: `cam(74.6,3.6,49.6,50,1.4,47)`,
  d_mid: `cam(62,3.2,48,34,1.6,46)`,
  d_midback: `cam(36,1.6,47,60,2.6,47)`,
  d_window: `cam(26,2.6,46,50,1.6,47)`,
  d_conn: `cam(38.5,1.6,49,38.5,2.2,62)`,
  d_connup: `cam(38.5,2.6,62.6,40,1.8,76)`,
  d_cat: `cam(62.6,3.6,41,45,3.2,41)`,
  d_short: `cam(45,3.6,38,42,1.8,24)`,
  d_a: `cam(55,2.6,69.4,37,1.4,78)`,
  d_a2: `cam(28.8,2.6,79,54,2.6,78)`,
  d_a3: `cam(51.6,5,84.4,34,1.2,74)`,
  d_a4: `cam(44,2.6,66,40,1.2,86)`,
  d_ramp: `cam(78,3.6,69.4,62,1.4,69.4)`,
  d_palin: `cam(84,3.6,78,78,3.2,87)`,
  d_palace: `cam(68.6,5,84.4,50,4.6,84.4)`,
  d_b: `cam(46.4,2.6,12.4,26,1.6,15)`,
  d_b2: `cam(23,2.6,25.4,42,1.8,12)`,
  d_b3: `cam(45,2.6,28.6,30,1.4,12)`,
  d_apps: `cam(75,3.6,24.6,60,3.2,21)`,
  d_apps2: `cam(59,3.6,20.6,50,3.2,12)`,
  d_streetb: `cam(84,3.6,38.6,82,3,20)`,
  d_streeta: `cam(84,3.6,61,83,3,76)`,
  d_ctspawn: `cam(9.2,2.6,46.4,20,2.2,60)`,
  d_ctout: `cam(20,2.6,62.4,11,2.4,48)`,
  d_market: `cam(18,2.6,33,12,2,18)`,
  d_marketdoor: `cam(13,2.6,25,30,1.8,24)`,
  d_tickets: `cam(12,2.6,79.4,30,1.8,79.4)`,
  d_backst: `cam(14,2.6,66.6,13,2,84)`,
  d_kitchen: `cam(29.4,2.6,46,26,2,34)`,
  d_kitchen2: `cam(30.4,2.6,38.6,25,2,28)`,
  d_rampup: `cam(65,1.8,69.4,50,2.4,72)`,
  d_rampct: `cam(33,2.6,71,60,1.4,69.4)`,
  plan: `plan()`,
  shop: `M().phase='freeze';M().phaseEnd=M().now+10;H().money=9000;tp(H(),49,10,Math.PI);step(.2);game.onKey('KeyB');step(.3)`,
};

/** Noże: `noz_karambit` to spoczynek, `noz_karambit_draw2`, `_show3`, `_cut1`, `_back1` i `_stab2` — fazy ruchu. `noze` robi wszystkie, `noze:karambit` jeden nóż; `all` je pomija. */
const KNIVES = ['standard', 'karambit', 'butterfly', 'm9', 'bayonet', 'flip', 'gut', 'huntsman', 'falchion', 'bowie', 'talon', 'stiletto', 'kukri', 'tanto', 'kris', 'kindjal', 'navaja', 'cleaver'];
const PHASES = { draw: [0.2, 0.32, 0.46], show: [0.8, 1.35, 2.1, 3.2], cut: [0.07, 0.13, 0.19], back: [0.07, 0.13, 0.19], stab: [0.1, 0.19, 0.3] };
for (const k of KNIVES) {
  const hold = `H().loadout={...H().loadout,knife:'${k}'}; tp(H(),49,72,0); give(H(),'knife')`;
  const press = (key, side) => `; game.vm.knives.side=${side}; game.input.${key}=true; step(.017); game.input.${key}=false; step(`;
  const start = { draw: '; step(', show: '; game.vm.inspect(); step(', cut: press('left', 1), back: press('left', -1), stab: press('right', 1) };
  VIEWS[`noz_${k}`] = `${hold}; step(2.2)`;
  for (const p in PHASES) PHASES[p].forEach((t, i) => (VIEWS[`noz_${k}_${p}${i + 1}`] = `${hold}${p === 'draw' ? '' : '; step(2.2); H().arms.readyAt=0'}${start[p]}${t})`));
}
VIEWS.nozetp = `give(H(),'ak47'); tp(H(),49,72,0); M().team('T').forEach((c,i)=>{c.loadout={...c.loadout,knife:['karambit','butterfly','talon','kukri','m9'][i]};give(c,'knife');tp(c,46.9+i*1.05,68.4,Math.PI-.7)}); step(1.2)`;
// Broń długa: `id` spoczynek, `id_f` strzał, `id_r` połowa przeładowania, `id_i` oglądanie (F), `id_z` przybliżenie, `id_w` w rękach przeciwników.
for (const [id, reload] of Object.entries({ m249: 5.7, negev: 5.7, sg553: 2.77, aug: 3.77, g3sg1: 4.67, scar20: 3.07, xm1014: 0.5, mag7: 2.47, sawedoff: 0.5 })) {
  const hold = `give(H(),'${id}'); H().arms.zoom=0; H().arms.reloadEnd=0; tp(H(),49,72,0); step(1.4)`;
  Object.assign(VIEWS, {
    [id]: hold,
    [`${id}_f`]: `${hold}; fire(.05)`,
    [`${id}_r`]: `${hold}; H().arms.primary.ammo=1; H().arms.reloadStart=M().now; H().arms.reloadEnd=M().now+${reload}; step(${reload * 0.5})`,
    [`${id}_i`]: `${hold}; game.vm.inspect(); step(1.4)`,
    [`${id}_z`]: `${hold}; H().arms.zoom=1; step(.6)`,
    [`${id}_w`]: `give(H(),'ak47'); H().arms.zoom=0; tp(H(),49,72,0); H().arms.active='knife'; M().team('T').slice(0,3).forEach((c,i)=>{give(c,'${id}');tp(c,47.6+i*1.5,68.6,[Math.PI,1.6,-2.2][i])}); step(1.2)`,
  });
}

const b = await launch({ width: +W, height: +H, uncapped: true });
try {
  await b.send('Page.addScriptToEvaluateOnNewDocument', { source: `localStorage.setItem('strefa13.settings',JSON.stringify({quality:'${quality}',fullscreen:false,team:'CT',dynRes:false,...${JSON.stringify(/mapa=(arena|medyna)/.test(url) ? { mode: 'deathmatch', map: url.match(/mapa=(\w+)/)[1] } : {})}}))` });
  await b.send('Page.navigate', { url });
  if (!(await b.until(`[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Graj')&&!document.querySelector('.loading:not(.out)')`, 40000))) throw new Error(`Gra się nie wczytała: ${b.errors[0] ?? ''}`);
  await b.js(`import('/tools/browser-debug.js').then(m=>m.boot('CT')).then(()=>{freeze(true);live();document.querySelector('.loading')?.remove();return 1})`);
  const set = /^noze(:|$)/.test(want) ? `noz_${want.split(':')[1] ?? ''}` : null;
  const list = set ? Object.keys(VIEWS).filter((n) => n.startsWith(set)) : want === 'all' ? Object.keys(VIEWS).filter((n) => !n.startsWith('noz_')) : want.split(',');
  const names = [];
  for (const n of list) {
    const code = VIEWS[n];
    if (!code) throw new Error(`Nieznany widok ${n}. Dostępne: ${Object.keys(VIEWS).join(', ')}`);
    // Pozostałe postacie znikają z kadru, żeby widok był powtarzalny.
    await b.js(`(()=>{game.ui.style.visibility='';M().combatants.forEach((c,i)=>{if(c!==H()){delete c.__cmd;tp(c,2,2+i,0)}});M().grenades.clear();game.fx.clear();live();${code};${process.env.SHOT_JS ?? ''};return 1})()`);
    if (process.env.MEAS) names.push(`${n} ${await b.js('meas(60)')} ms`);
    else await b.shot(join(dir, `${n}.jpg`));
  }
  if (names.length) console.log(names.join('\n'));
  if (b.errors.length) console.log('Błędy w konsoli:', b.errors.slice(0, 5).join('\n'));
} catch (e) {
  console.error('BŁĄD', e.message);
  process.exitCode = 1;
} finally {
  await b.close();
}
