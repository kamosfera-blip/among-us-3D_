// ============================================================================
// 3D Among Us – js/ui.js  (ROLE: UI – vlastník: UI role)
// Menu, HUD, tasky, minihry, kamery, zvuk. Komunikace JEN přes window.Game
// a deklarované funkce jiných rolí. Do cizích souborů NESAHÁ, HTML ID nemění
// – chybějící prvky si vytváří dynamicky (předpona ui-) a styluje v
// Among_us.css (vlastní soubor role).
// ----------------------------------------------------------------------------
// Napojení na skutečné soubory ostatních (ověřeno čtením):
//   main.js: importuje { showToast, setRole, setTasks, toggleCams, initMenu }
//     a mapuje je na Game.* ; menu delegujeme na Game.start(mode, joinCode),
//     která staví loď, spawny, boty, role i síť. Klávesy V/F/E/R/C řeší main,
//     V navíc player.js – proto je ui.js NEPŘEPÍNÁ, jen synchronizuje label.
//   game.js: volá Game.showToast (= náš toast), Game.setRole('IMPOSTOR' /
//     'CREWMATE' stringem!), uiHook('sound'|'setDead'|'showEnd'), drátuje
//     Game.onKill/onReport (= tryKill/tryReport), voting + konec hry
//     (vlastní #end-overlay) si renderuje sám, čte Game.tasksDone/tasksTotal.
//   player.js: lokální hráč je THREE.Group v Game.player (pozice v .position),
//     továrna createPlayer (i window.createPlayer). Zvuk kroků tu není.
//   map.js:  tasky {id,name,room,position} přes Game.getTaskPositions (nebo
//     Game.map.getTaskPositions), venty přes Game.getVentPositions.
//   net.js (náš): window.initNet + window.Net.posílá 10x/s.
// SKINY: color picker (12 barev) + hat picker (žádná/klobouk/rohy/anténa)
//   v menu před startem (stavíme dynamicky – HTML je cizí, styly inline,
//   Among_us.css je cizí). Volba → Game.playerColor (hex number) /
//   Game.playerHat (id); čte je player.js createPlayer/setPlayerSkin.
//   Tabulky primárně z Game.SKIN_COLORS / Game.SKIN_HATS (player.js),
//   jinak vlastní fallback kopie. Veřejně i window.UI.setSkin.
// Spouští se otevřením Among_us.html z disku (file://) – ŽÁDNÉ importy.
// ============================================================================

// --- sdílený stav (nevytvářet nový, jen doplnit) ------------------------------
window.Game = window.Game || {};
const Game = window.Game;
if (Game.mode === undefined) Game.mode = null;
if (!Array.isArray(Game.players)) Game.players = [];
if (Game.isFPP === undefined) Game.isFPP = true;

const byId = (id) => document.getElementById(id);

// ============================================================================
// ZVUK – WebAudio, žádné soubory. Vše oscilátor + šum.
// ============================================================================
let actx = null;
let stepAlt = false;
function ctx() {
  if (!actx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    actx = new AC();
  }
  if (actx.state === 'suspended') actx.resume().catch(() => {});
  return actx;
}
function tone(freq, dur, type, vol, slideTo, delay) {
  try {
    const ac = ctx(); if (!ac) return;
    const t0 = ac.currentTime + (delay || 0);
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(1, slideTo), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol || 0.2, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(ac.destination);
    o.start(t0); o.stop(t0 + dur + 0.05);
  } catch (e) { /* ticho */ }
}
function noiseBurst(dur, vol, filterFreq, delay) {
  try {
    const ac = ctx(); if (!ac) return;
    const t0 = ac.currentTime + (delay || 0);
    const len = Math.max(1, (dur * ac.sampleRate) | 0);
    const buf = ac.createBuffer(1, len, ac.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ac.createBufferSource();
    src.buffer = buf;
    const f = ac.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = filterFreq || 1200;
    const g = ac.createGain();
    g.gain.setValueAtTime(vol || 0.15, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(ac.destination);
    src.start(t0);
  } catch (e) { /* ticho */ }
}

const Sound = {
  unlock() { ctx(); },
  click()  { tone(700, 0.07, 'square', 0.08); },
  step()   { stepAlt = !stepAlt; noiseBurst(0.09, 0.10, stepAlt ? 900 : 700); },
  kill()   { tone(420, 0.5, 'sawtooth', 0.28, 55); noiseBurst(0.35, 0.22, 2500); tone(90, 0.6, 'sine', 0.25, 38, 0.05); },
  alarm()  { for (let i = 0; i < 3; i++) { tone(520, 0.28, 'square', 0.12, 880, i * 0.32); tone(880, 0.28, 'square', 0.10, 520, i * 0.32 + 0.02); } },
  report() { tone(880, 0.12, 'square', 0.16); tone(880, 0.12, 'square', 0.16, 0, 0.18); tone(1320, 0.25, 'square', 0.16, 0, 0.36); },
  taskDone() { tone(660, 0.1, 'sine', 0.18); tone(880, 0.1, 'sine', 0.18, 0, 0.1); tone(1320, 0.2, 'sine', 0.18, 0, 0.2); },
  taskOpen() { tone(440, 0.09, 'triangle', 0.14); tone(660, 0.12, 'triangle', 0.14, 0, 0.09); },
  vent()   { noiseBurst(0.45, 0.2, 500); tone(160, 0.4, 'sine', 0.12, 70); },
  cams()   { tone(300, 0.08, 'square', 0.1); tone(500, 0.1, 'square', 0.1, 0, 0.08); },
  win()    { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.22, 'triangle', 0.2, 0, i * 0.16)); },
  lose()   { [400, 340, 280, 180].forEach((f, i) => tone(f, 0.28, 'sawtooth', 0.14, 0, i * 0.2)); },
  emergency() { for (let i = 0; i < 4; i++) tone(1000, 0.15, 'square', 0.14, 0, i * 0.22); },
};

// ============================================================================
// UNIVERZÁLNÍ ČTENÍ HRÁČŮ – tvary se liší podle role:
//   main fallback { mesh, dead }, player.js THREE.Group (.position),
//   bots { mesh } / plain, net.js { id, mesh, x,y,z }.
// ============================================================================
function localPlayerObj() {
  if (Game.localPlayer) return Game.localPlayer;
  if (Game.player) return Game.player;
  const ps = Game.players || [];
  return ps.find((p) => p && (p.isLocal || (p.userData && p.userData.isLocal))) || null;
}
function meshOfLocal(p) {
  if (!p) return null;
  if (p.mesh && p.mesh.position) return p.mesh;
  if (p.position && typeof p.position.x === 'number' && p.rotation) return p; // Group
  return null;
}
function posXZ(p) {
  if (!p) return null;
  const m = meshOfLocal(p);
  if (m) return { x: m.position.x, z: m.position.z };
  if (typeof p.x === 'number') return { x: p.x, z: p.z || 0 };
  return null;
}
function localAlive() {
  const p = localPlayerObj();
  if (!p) return false;
  if (p.isDead === true || p.dead === true || p.alive === false) return false;
  if (p.userData && p.userData.dead === true) return false;
  return true;
}
function localIsImpostor() {
  const p = localPlayerObj();
  if (!p) return !!Game.isImpostor;
  if (p.isImpostor === true || p.role === 'impostor') return true;
  if (p.userData && (p.userData.isImpostor === true || p.userData.role === 'impostor')) return true;
  return false;
}
function playerId(p) {
  if (!p) return '?';
  if (typeof p.id === 'string' && p.id) return p.id;
  if (typeof p.name === 'string' && p.name) return p.name;
  const i = (Game.players || []).indexOf(p);
  return 'p' + (i >= 0 ? i : '?');
}

// --- zdroje z map.js (přes Game, NIKDY window.getTaskPositions – tam nejsou) --
function taskSpots() {
  try {
    const fn = Game.getTaskPositions || (Game.map && Game.map.getTaskPositions);
    if (typeof fn === 'function') {
      const a = fn();
      if (Array.isArray(a) && a.length) return a;
    }
  } catch (e) { /* fallback */ }
  return [];
}
function ventSpots() {
  try {
    const fn = Game.getVentPositions || (Game.map && Game.map.getVentPositions);
    if (typeof fn === 'function') {
      const a = fn();
      if (Array.isArray(a) && a.length) return a;
    }
  } catch (e) { /* nic */ }
  return [];
}

// ============================================================================
// DYNAMICKÉ PRVKY – HTML je cizí soubor, co v něm není, dovytvoříme.
// ============================================================================
function el(tag, id, cls, parent, html) {
  let n = id ? byId(id) : null;
  if (!n) {
    n = document.createElement(tag);
    if (id) n.id = id;
    if (cls) n.className = cls;
    if (html !== undefined) n.innerHTML = html;
    (parent || document.body).appendChild(n);
  }
  return n;
}

function buildDynamic() {
  const hud = byId('hud');
  el('div', 'ui-task-list', null, hud || document.body);
  el('div', 'ui-fpp-label', null, hud || document.body, 'FPP');
  const bar = el('div', 'ui-action-bar', null, document.body);
  bar.innerHTML = '';
  // Among-Us styl: ikona + název + kbd štítek klávesy + cooldown překryv.
  // ID NEMĚNIT (cizí kód na ně sahá); nové styly jen s předponou ui-.
  // VENT nemá klávesu (F patří baterce – main.js KeyF) → badge TAP, jen prst.
  const defs = [
    ['ui-btn-kill', 'ui-kill', '🔪', 'KILL', 'E – zabij (impostor)', 'E'],
    ['ui-btn-report', 'ui-report', '❗', 'REPORT', 'R – nahlásit mrtvolu', 'R'],
    ['ui-btn-use', 'ui-use', '✋', 'POUŽÍT', 'E – úkol u terminálu', 'E'],
    ['ui-btn-vent', 'ui-vent', '▦', 'VENT', 'ventilace (impostor), jen tlačítko', 'TAP'],
    ['ui-btn-cams', 'ui-cams', '👁️', 'KAMERY', 'C – kamery', 'C'],
    ['ui-btn-light', 'ui-light', '🔦', 'BATERKA', 'F – baterka', 'F'],
  ];
  defs.forEach(([id, cls, ico, label, title, key]) => {
    const b = document.createElement('button');
    b.id = id; b.className = 'ui-act ' + cls; b.title = title;
    b.setAttribute('aria-label', label + ' [' + key + ']');
    b.innerHTML = '<span class="ui-ico" aria-hidden="true">' + ico + '</span>' +
      '<span class="ui-name" aria-hidden="true">' + label + '</span>' +
      '<span class="ui-key" aria-hidden="true">' + key + '</span>' +
      '<span class="ui-cd hidden" aria-hidden="true"></span>';
    bar.appendChild(b);
  });
  el('div', 'ui-kill-flash', 'hidden', document.body);
  const end = el('div', 'ui-end', 'overlay hidden', document.body);
  if (!end.dataset.built) {
    end.dataset.built = '1';
    end.innerHTML =
      '<div class="menu-box"><h2 id="ui-end-title">KONEC</h2>' +
      '<p id="ui-end-text" class="subtitle"></p>' +
      '<button id="ui-end-restart" class="btn red">HRÁT ZNOVU</button></div>';
  }
}

// ============================================================================
// SKINY – výběr barvy (12) + čepice (4) v menu před startem.
// HTML je cizí soubor → stavíme dynamicky s předponou ui- a inline styly.
// Volba se ukládá do Game.playerColor (hex number) / Game.playerHat (id),
// které čte player.js (createPlayer pro lokála, setPlayerSkin i živě).
// ============================================================================
const FALLBACK_COLORS = [
  { id: 'red',    name: 'Červená',  hex: 0xff2222 },
  { id: 'blue',   name: 'Modrá',    hex: 0x3b82f6 },
  { id: 'green',  name: 'Zelená',   hex: 0x22c55e },
  { id: 'yellow', name: 'Žlutá',    hex: 0xeab308 },
  { id: 'pink',   name: 'Růžová',   hex: 0xec4899 },
  { id: 'orange', name: 'Oranžová', hex: 0xf97316 },
  { id: 'purple', name: 'Fialová',  hex: 0xa855f7 },
  { id: 'white',  name: 'Bílá',     hex: 0xe5e7eb },
  { id: 'black',  name: 'Černá',    hex: 0x2b2f36 },
  { id: 'cyan',   name: 'Azurová',  hex: 0x22d3ee },
  { id: 'lime',   name: 'Limetková',hex: 0x84cc16 },
  { id: 'brown',  name: 'Hnědá',    hex: 0x8a5a2b },
];
const FALLBACK_HATS = [
  { id: 'none',    name: 'Žádná' },
  { id: 'hat',     name: 'Klobouk' },
  { id: 'horns',   name: 'Rohy' },
  { id: 'antenna', name: 'Anténa' },
];
function skinColors() {
  if (Array.isArray(Game.SKIN_COLORS) && Game.SKIN_COLORS.length >= 8) return Game.SKIN_COLORS;
  return FALLBACK_COLORS;
}
function skinHats() {
  if (Array.isArray(Game.SKIN_HATS) && Game.SKIN_HATS.length) return Game.SKIN_HATS;
  return FALLBACK_HATS;
}
function skinHex(c) { return (c && typeof c.hex === 'number') ? c.hex : 0xff2222; }
function skinCss(c) {
  if (c && typeof c.css === 'string' && c.css) return c.css;
  return '#' + (skinHex(c) >>> 0).toString(16).padStart(6, '0');
}
// Aktuální volba (neznámá hodnota → default; vlastní hex mimo paletu
// se drží – jen se nerozsvítí žádný swatch).
function currentSkin() {
  const cols = skinColors();
  let hex = skinHex(cols[0]);
  if (typeof Game.playerColor === 'number' && Number.isFinite(Game.playerColor)) hex = Game.playerColor;
  const hats = skinHats();
  let hat = Game.playerHat || 'none';
  if (!hats.some((h) => h.id === hat)) hat = 'none';
  return { hex, hat };
}
function applySkin(hex, hat) {
  Game.playerColor = hex;
  Game.playerHat = hat;
  // Živý přepis lokála, když už existuje (player.js setPlayerSkin).
  try { if (typeof Game.setPlayerSkin === 'function') Game.setPlayerSkin(hex, hat); } catch (e) {}
  paintSkinPicker();
}
function paintSkinPicker() {
  try {
    const cur = currentSkin();
    const sw = document.querySelectorAll('#ui-color-row .ui-swatch');
    sw.forEach((b) => {
      const on = Number(b.dataset.hex) === cur.hex;
      b.style.outline = on ? '3px solid #fff' : '2px solid rgba(255,255,255,.25)';
      b.style.transform = on ? 'scale(1.15)' : '';
    });
    const hb = document.querySelectorAll('#ui-hat-row .ui-hatbtn');
    hb.forEach((b) => {
      const on = b.dataset.hat === cur.hat;
      b.style.borderColor = on ? '#ffffff' : '#2b3348';
      b.style.background = on ? '#0e7490' : '#1c2233';
    });
  } catch (e) { /* ignoruj */ }
}
function buildSkinPicker() {
  if (byId('ui-skin')) { paintSkinPicker(); return; }
  const menu = byId('menu');
  const box = (menu && menu.querySelector('.menu-box')) || menu;
  if (!box) return;
  const wrap = document.createElement('div');
  wrap.id = 'ui-skin';
  wrap.style.cssText = 'margin:12px 0 4px;padding:10px 12px;background:#0a0d14;border:1px solid #2b3348;border-radius:10px;';
  const titleCss = 'font-size:12px;letter-spacing:2px;color:#8b93a7;margin:6px 0;text-align:center;';
  const rowCss = 'display:flex;flex-wrap:wrap;gap:8px;justify-content:center;align-items:center;';
  const t1 = document.createElement('div');
  t1.textContent = 'BARVA HRÁČE';
  t1.style.cssText = titleCss;
  const cRow = document.createElement('div');
  cRow.id = 'ui-color-row';
  cRow.style.cssText = rowCss;
  skinColors().forEach((c) => {
    const b = document.createElement('button');
    b.className = 'ui-swatch';
    b.title = c.name || c.id;
    b.dataset.hex = String(skinHex(c));
    b.style.cssText = 'width:34px;height:34px;border-radius:50%;border:2px solid rgba(255,255,255,.25);' +
      'background:' + skinCss(c) + ';cursor:pointer;padding:0;';
    b.addEventListener('click', (e) => {
      e.stopPropagation(); Sound.unlock(); Sound.click();
      applySkin(skinHex(c), currentSkin().hat);
    });
    cRow.appendChild(b);
  });
  const t2 = document.createElement('div');
  t2.textContent = 'ČEPICE';
  t2.style.cssText = titleCss;
  const hRow = document.createElement('div');
  hRow.id = 'ui-hat-row';
  hRow.style.cssText = rowCss;
  skinHats().forEach((h) => {
    const b = document.createElement('button');
    b.className = 'ui-hatbtn';
    b.textContent = h.name || h.id;
    b.dataset.hat = h.id;
    b.style.cssText = 'padding:8px 14px;border-radius:8px;border:1px solid #2b3348;background:#1c2233;' +
      'color:#fff;font-size:13px;cursor:pointer;';
    b.addEventListener('click', (e) => {
      e.stopPropagation(); Sound.unlock(); Sound.click();
      applySkin(currentSkin().hex, h.id);
    });
    hRow.appendChild(b);
  });
  wrap.appendChild(t1);
  wrap.appendChild(cRow);
  wrap.appendChild(t2);
  wrap.appendChild(hRow);
  try {
    const btns = box.querySelector('.menu-buttons');
    if (btns) box.insertBefore(wrap, btns);
    else box.appendChild(wrap);
  } catch (e) { /* ignoruj */ }
  // Seed defaultů do Game (kdyby je player.js ještě nenastavil)
  const cur = currentSkin();
  Game.playerColor = cur.hex;
  Game.playerHat = cur.hat;
  paintSkinPicker();
}
// Veřejné nastavení skinu (barva = hex number nebo id z tabulky).
function setSkin(color, hat) {
  const cols = skinColors();
  let hex = null;
  if (typeof color === 'number') hex = color;
  else if (typeof color === 'string') {
    const f = cols.find((c) => c.id === color);
    if (f) hex = skinHex(f);
  }
  const cur = currentSkin();
  const hats = skinHats();
  const hatOk = (hat && hats.some((h) => h.id === hat)) ? hat : cur.hat;
  applySkin(hex === null ? cur.hex : hex, hatOk);
  return { hex: Game.playerColor, hat: Game.playerHat };
}

// ============================================================================
// TOAST (export showToast – volají main.js i game.js přes Game.showToast)
// ============================================================================
let toastTimer = null;
function toast(msg, ms) {
  const t = byId('msg-toast');
  if (!t) { console.log('[ui]', msg); return; }
  t.textContent = String(msg);
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), ms || 2600);
}
export function showToast(msg, ms) { toast(msg, ms); }
function setStatus(msg) { const s = byId('menu-status'); if (s) s.textContent = String(msg || ''); }

// ============================================================================
// ROLE + TASKY (export setRole/setTasks – mapuje main.js na Game.*)
// game.js i main.js volají setRole STRINGEM 'IMPOSTOR'/'CREWMATE' – podporuj.
// ============================================================================
export function setRole(input) {
  let imp;
  if (typeof input === 'string') imp = /impost/i.test(input);
  else imp = !!input;
  Game.isImpostor = imp;
  const r = byId('role-label');
  if (r) {
    r.textContent = imp ? 'IMPOSTOR' : 'CREWMATE';
    r.classList.toggle('impostor', imp);
  }
  setCanKill(imp);
  const v = byId('ui-btn-vent');
  if (v) v.style.display = imp ? '' : 'none';
  syncHelp(); // klávesová nápověda podle role
}

// --- Nápověda dole: klávesy podle role (čte Game.isImpostor + lokála) ---------
// #hint za běhu přepisuje game.js updateGame – naše verze platí v menu,
// lobby, po konci a vždy v #ui-fpp-label.
function isTouchUI() {
  try { return ('ontouchstart' in window) || (navigator.maxTouchPoints > 0); }
  catch (e) { return false; }
}
function roleKeysText() {
  const imp = localIsImpostor() || !!Game.isImpostor;
  return imp ? 'E kill • R report • C kamery • V kamera • F baterka • Q blackout'
             : 'E úkol • R report • C kamery • V kamera • F baterka';
}
function syncHelp() {
  const keys = roleKeysText();
  const h = byId('hint');
  if (h) h.textContent = keys + (isTouchUI() ? ' • 📱 mobil: akce tlačítky vpravo dole' : '');
  const l = byId('ui-fpp-label');
  if (l) l.textContent = (Game.isFPP ? 'FPP' : 'TPP') + ' • ' + keys;
}

let tasks = []; // [{ id, name, done, spot }]  spot = index do taskSpots()
export function setTasks(list) {
  tasks = (list || []).map((t, i) =>
    typeof t === 'string' ? { id: 'task' + i, name: t, done: false, spot: i }
                          : { id: t.id !== undefined ? t.id : 'task' + i, name: t.name || ('Task ' + (i + 1)), done: !!t.done,
                              spot: typeof t.spot === 'number' ? t.spot : i });
  renderTasks();
}

// Společný ukazatel postupu posádky (volá game.js přes uiHook).
function setTeamProgress(frac) {
  let bar = byId('ui-team-bar');
  if (!bar) {
    const hud = byId('hud');
    bar = el('div', 'ui-team-bar', null, hud || document.body);
    bar.innerHTML = '<span class="ui-team-label">POSÁDKA</span><div class="ui-team-track"><div class="ui-team-fill"></div></div>';
  }
  const f = Math.max(0, Math.min(1, Number(frac) || 0));
  const fill = bar.querySelector('.ui-team-fill');
  if (fill) fill.style.width = (f * 100).toFixed(1) + '%';
}
function renderTasks() {
  const box = byId('ui-task-list');
  const cnt = byId('task-counter');
  const done = tasks.filter((t) => t.done).length;
  if (cnt) cnt.textContent = 'Tasky: ' + done + '/' + tasks.length;
  if (!box) return;
  if (!tasks.length) { box.innerHTML = '<div class="ui-task-head">TASKY</div><div class="ui-task none">— jdi k terminálu, E —</div>'; return; }
  box.innerHTML = '<div class="ui-task-head">TASKY ' + done + '/' + tasks.length + '</div>' +
    tasks.map((t) => '<div class="ui-task' + (t.done ? ' done' : '') + '">' +
      (t.done ? '✔ ' : '○ ') + escapeHtml(t.name) + '</div>').join('');
}
function syncTaskTotals() {
  // POZOR: Game.tasksDone + výhru za tasky vlastní game.js (wrapper
  // UI.completeTask + syncTasksFromUI parsující #task-counter "Tasky: X/Y").
  // Sem NESAHAT – jinak dvojí zápočet. My držíme jen seznam + počítadlo.
  const done = tasks.filter((t) => t.done).length;
  Game.tasksTotal = tasks.length;
  Game.tasks = { done, total: tasks.length };
}
function completeTask(idx) {
  const t = tasks[idx];
  if (!t || t.done) return false;
  t.done = true;
  renderTasks();
  syncTaskTotals();
  Sound.taskDone();
  toast('Task hotový: ' + t.name + ' (' + tasks.filter((x) => x.done).length + '/' + tasks.length + ')');
  try { if (window.Net && window.Net.sendTask) window.Net.sendTask(t.id); } catch (e) {}
  try { if (typeof Game.checkWin === 'function') Game.checkWin(); } catch (e) {}
  return true;
}
// Postav seznam tasků z mapy při vstupu do hry (game.js role nerozdává tasky).
let _lastState = null;
// Každý hráč dostane jen pár NÁHODNÝCH úkolů (Game.tasksPerPlayer),
// pokud možno různých typů. Losuje se jednou za kolo (Game.roundId) –
// dřív se seznam resetoval po každém hlasování a hráč přišel o postup.
let _seededRound = null;
function initTasksFromMap() {
  const spots = taskSpots();
  if (!spots.length) return;
  const per = Game.tasksPerPlayer || 5;
  const order = spots.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    const t = order[i]; order[i] = order[j]; order[j] = t;
  }
  const picked = [], types = new Set();
  for (const i of order) {           // 1. průchod: různé typy miniher
    if (picked.length >= per) break;
    const ty = taskTypeFor(spots[i]);
    if (!types.has(ty)) { types.add(ty); picked.push(i); }
  }
  for (const i of order) {           // 2. průchod: doplň, kdyby typů bylo málo
    if (picked.length >= per) break;
    if (!picked.includes(i)) picked.push(i);
  }
  setTasks(picked.map((i) => ({
    id: spots[i].id !== undefined ? spots[i].id + '_' + i : 'task' + i,
    name: spots[i].name || ('Task ' + (i + 1)),
    done: false,
    spot: i,
  })));
  syncTaskTotals();
}
setInterval(() => {
  try {
    const rid = Game.roundId || 0;
    if (Game.state === 'playing' && _seededRound !== rid) {
      _seededRound = rid;
      initTasksFromMap();
    }
    _lastState = Game.state;
  } catch (e) { /* nic */ }
}, 400);
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// --- FPP/TPP label (jen synchronizace – přepínají main.js + player.js) --------
function setFPP(on) {
  Game.isFPP = !!on;
  syncHelp(); // nastaví i #ui-fpp-label (kamera + klávesy role)
  // #hint NEPŘEPISUJEME jinde – game.js updateGame ho píše každý frame.
}
function setFPS(n) { const f = byId('fps'); if (f) f.textContent = Math.round(n) + ' FPS'; }

function flashKill() {
  const f = byId('ui-kill-flash');
  if (!f) return;
  f.classList.remove('hidden');
  requestAnimationFrame(() => f.classList.add('show'));
  setTimeout(() => { f.classList.remove('show'); f.classList.add('hidden'); }, 450);
}

// --- akční tlačítka -----------------------------------------------------------
let killCdTimer = null;
function setCanKill(on) {
  const b = byId('ui-btn-kill');
  if (b) b.classList.toggle('disabled', !on);
  Game.canKill = !!on;
}
function setCanReport(on) {
  const b = byId('ui-btn-report');
  if (b) b.classList.toggle('disabled', !on);
}
function setKillCooldown(sec) {
  const b = byId('ui-btn-kill');
  if (!b) return;
  const cd = b.querySelector('.ui-cd'); // tmavý překryv s odpočtem (12 s)
  const until = performance.now() + sec * 1000;
  b.classList.add('cooldown');
  if (cd) { cd.classList.remove('hidden'); cd.textContent = Math.ceil(sec); }
  clearInterval(killCdTimer);
  killCdTimer = setInterval(() => {
    const left = Math.ceil((until - performance.now()) / 1000);
    if (left <= 0) {
      clearInterval(killCdTimer);
      b.classList.remove('cooldown');
      if (cd) { cd.classList.add('hidden'); cd.textContent = ''; }
    } else if (cd) cd.textContent = left;
  }, 250);
}
// Tlačítka delegují na game.js hooky (KILL/REPORT), jinak nouzová hláška.
function callGameHook(name, fallbackMsg) {
  Sound.unlock();
  const fn = Game[name];
  if (typeof fn === 'function') { try { fn(); return; } catch (e) { console.warn('[ui]', name, e); } }
  document.dispatchEvent(new CustomEvent('amongas:' + name.toLowerCase().replace(/^on/, '')));
  if (fallbackMsg) toast(fallbackMsg, 1800);
}
// VENT: game.js žádný onVent nemá – když chybí, nouzový hop impostora mezi
// ventami z mapy (čistě přes Game.getVentPositions + lokální mesh, nic cizího).
function ventHop() {
  Sound.unlock();
  if (typeof Game.onVent === 'function') { try { Game.onVent(); return; } catch (e) { console.warn('[ui] onVent', e); } }
  if (!localIsImpostor()) { toast('Ventilaci používá jen impostor.'); return; }
  if (!localAlive()) return;
  const spots = ventSpots();
  if (spots.length < 2) { toast('Ventily nejsou k dispozici.'); return; }
  const me = localPlayerObj();
  const lp = posXZ(me);
  if (!me || !lp) return;
  let cur = 0, cd = Infinity;
  spots.forEach((s, i) => {
    const p = s.position || s;
    const d = Math.hypot((p.x || 0) - lp.x, (p.z || 0) - lp.z);
    if (d < cd) { cd = d; cur = i; }
  });
  if (cd > 2.5) { toast('Jdi k mříži ventilace.'); return; }
  const nxt = spots[(cur + 1) % spots.length];
  const np = nxt.position || nxt;
  const mesh = meshOfLocal(me);
  if (mesh) { try { mesh.position.set(np.x || 0, 0, np.z || 0); } catch (e) {} }
  if (me && typeof me.x === 'number') { me.x = np.x || 0; me.z = np.z || 0; }
  Sound.vent();
  toast('Vent → ' + ((nxt && nxt.name) || ('vent ' + (cur + 2))));
}
function bindActions() {
  const wire = (id, hook, fb) => {
    const b = byId(id);
    if (!b || b.dataset.wired) return;
    b.dataset.wired = '1';
    b.addEventListener('click', (e) => { e.stopPropagation(); Sound.click(); callGameHook(hook, fb); });
  };
  wire('ui-btn-kill', 'onKill', 'KILL: jdi k hráči a stiskni E');
  wire('ui-btn-report', 'onReport', 'REPORT: u mrtvoly stiskni R');
  // POUŽÍT má jediný listener níže (Game.onUseTask = game.js tryUseTask).
  const use = byId('ui-btn-use');
  if (use && !use.dataset.taskWired) {
    use.dataset.taskWired = '1';
    use.addEventListener('click', (e) => {
      e.stopPropagation();
      Sound.click();
      if (typeof Game.onUseTask === 'function') { try { Game.onUseTask(); return; } catch (err) {} }
      if (!maybeOpenTaskOnE()) toast('Jdi k terminálu úkolu a stiskni E.', 1800);
    });
  }
  const v = byId('ui-btn-vent');
  if (v && !v.dataset.wired) {
    v.dataset.wired = '1';
    v.addEventListener('click', (e) => { e.stopPropagation(); Sound.click(); ventHop(); });
  }
  const c = byId('ui-btn-cams');
  if (c && !c.dataset.wired) {
    c.dataset.wired = '1';
    c.addEventListener('click', (e) => { e.stopPropagation(); Sound.click(); toggleCams(); });
  }
  const lb = byId('ui-btn-light');
  if (lb && !lb.dataset.wired) {
    lb.dataset.wired = '1';
    lb.addEventListener('click', (e) => { e.stopPropagation(); Sound.click(); toggleLight(); });
  }
}

// BATERKA – přepínač Game.flashlightOn (čte main.js updateCameraAndLight;
// klávesu F řeší main.js, tlačítko jsme my). Stav svítí přes .ui-on.
function toggleLight() {
  Game.flashlightOn = !Game.flashlightOn;
  toast(Game.flashlightOn ? 'Baterka ZAP 🔦' : 'Baterka VYP');
  const lb = byId('ui-btn-light');
  if (lb) lb.classList.toggle('ui-on', !!Game.flashlightOn);
}

// Bliknutí tlačítka při stisku jeho klávesy (čistě vizuální – hru řídí main/game).
function flashButton(id) {
  try {
    const b = byId(id);
    if (!b || b.style.display === 'none' || b.classList.contains('hidden')) return;
    b.classList.remove('ui-flash');
    void b.offsetWidth; // restart animace
    b.classList.add('ui-flash');
    setTimeout(() => b.classList.remove('ui-flash'), 230);
  } catch (e) { /* nic */ }
}

// --- Dosahy pro stav "bez dosahu" (poloprůhledné) -------------------------------
function killInRange() {
  const me = localPlayerObj();
  if (!me) return false;
  try {
    if (typeof Game.findKillTarget === 'function') return !!Game.findKillTarget(me);
  } catch (e) { /* fallback níže */ }
  const lp = posXZ(me);
  if (!lp) return false;
  const range = Game.killRange || 2.5;
  return (Game.players || []).some((p) => {
    if (!p || p === me) return false;
    if (p.isDead === true || p.dead === true || p.alive === false) return false;
    if (p.userData && p.userData.dead === true) return false;
    if (p.isImpostor === true || p.role === 'impostor') return false;
    const pp = posXZ(p);
    if (!pp) return false;
    return Math.hypot(pp.x - lp.x, pp.z - lp.z) <= range;
  });
}
function reportInRange() {
  const lp = posXZ(localPlayerObj());
  if (!lp) return false;
  const range = Game.reportRange || 3.2;
  return (Game.corpses || []).some((c) => {
    if (!c || c.reported) return false;
    if (typeof c.x !== 'number') return false;
    const cz = (typeof c.z === 'number') ? c.z : c.y;
    if (typeof cz !== 'number') return false;
    return Math.hypot(c.x - lp.x, cz - lp.z) <= range;
  });
}
function ventInRange() {
  const lp = posXZ(localPlayerObj());
  if (!lp) return false;
  return ventSpots().some((s) => {
    const p = s.position || s;
    return Math.hypot((p.x || 0) - lp.x, (p.z || 0) - lp.z) <= 2.5;
  });
}
// Živé stavy tlačítek 4×/s: mrtvý = vše schovat; role = KILL+VENT vs
// POUŽÍT+REPORT+KAMERY (BATERKA vždy); dosah = .ui-outrange; světlo = .ui-on.
function updateActionStates() {
  try {
    const bar = byId('ui-action-bar');
    if (!bar || !Game.started) return;
    if (!localAlive()) { bar.classList.add('hidden'); return; }
    bar.classList.remove('hidden');
    const imp = localIsImpostor() || !!Game.isImpostor;
    const show = (id, on) => { const b = byId(id); if (b) b.style.display = on ? '' : 'none'; };
    show('ui-btn-kill', imp);
    show('ui-btn-vent', imp);
    show('ui-btn-use', !imp);
    show('ui-btn-report', !imp);
    show('ui-btn-cams', !imp);
    show('ui-btn-light', true);
    const mark = (id, inRange) => { const b = byId(id); if (b) b.classList.toggle('ui-outrange', !inRange); };
    if (imp) { mark('ui-btn-kill', killInRange()); mark('ui-btn-vent', ventInRange()); }
    else { mark('ui-btn-use', !!nearestTask()); mark('ui-btn-report', reportInRange()); }
    const lb = byId('ui-btn-light');
    if (lb) lb.classList.toggle('ui-on', !!Game.flashlightOn);
  } catch (e) { /* nic */ }
}
setInterval(updateActionStates, 250);

function setDead(dead) {
  Game.isDead = !!dead;
  const bar = byId('ui-action-bar');
  if (bar) bar.classList.toggle('hidden', !!dead); // mrtvý = všechna schovat
  if (dead) toast('Byl jsi zabit! 👻', 3000);
  else if (Game.started) updateActionStates();
}

// Konec hry: když kolo řídí game.js (state 'ended'), ukazuje VŽDY svůj
// vlastní #end-overlay – náš neukazujeme (jinak by byly dva). Jinak fallback.
function showEnd(win, text) {
  try { if (document.exitPointerLock) document.exitPointerLock(); } catch (e) {}
  if (Game.state === 'ended') return; // game.js endGame → vlastní overlay + zvuk
  const box = byId('ui-end'), title = byId('ui-end-title'), tx = byId('ui-end-text');
  if (title) { title.textContent = win ? 'VÝHRA! 🎉' : 'PORÁŽKA'; title.style.color = win ? '#4ade80' : '#ff2d2d'; }
  if (tx) tx.textContent = text || (win ? 'Splnil jsi cíl.' : 'Zkus to znovu.');
  if (box) box.classList.remove('hidden');
  if (win) Sound.win(); else Sound.lose();
}

// ============================================================================
// BLACKOUT – jen overlay + příznak + zvuk; světla řeší main.js Game.setBlackout
// (a ten volá map.js). Neduplikujeme jejich toast.
// ============================================================================
function setBlackout(on) {
  Game.blackout = !!on;
  const o = byId('blackout-overlay');
  if (o) o.classList.toggle('hidden', !on);
  if (on) Sound.alarm();
}

// ============================================================================
// TASKY U TERMINÁLŮ – E otevře task, když stojíš blízko (2.6 m).
// game.js tryKill pro crewmata routuje na tryUseTask; E cestu sem řeší
// maybeOpenTaskOnE (crewmate). 6 typů (taskTypeFor): wires/download hraje
// UI samo, scan/fuel řídí game.js (progress/donáška), impostor E = kill.
// ============================================================================
function nearestTask() {
  const lp = posXZ(localPlayerObj());
  if (!lp) return null;
  const spots = taskSpots();
  if (!spots.length) return null;
  // Impostor může „předstírat“ u jakéhokoli terminálu, crewmate jen u svých.
  const mine = new Map();
  tasks.forEach((t, ti) => { if (!t.done) mine.set(t.spot, ti); });
  const any = false; // zrádce úkoly nedělá (game.js mu je neotevře)
  let best = null, bd = 2.6;
  spots.forEach((s, i) => {
    if (!any && !mine.has(i)) return;
    const p = s.position || s;
    const d = Math.hypot((p.x || 0) - lp.x, (p.z || 0) - lp.z);
    if (d < bd) { bd = d; best = { spot: s, index: i, taskIdx: mine.has(i) ? mine.get(i) : -1 }; }
  });
  return best;
}
function maybeOpenTaskOnE() {
  if (isTaskOpen() || isCamsOpen()) return false;
  const hud = byId('hud');
  if (hud && hud.classList.contains('hidden')) return false; // hra neběží
  if (Game.state && Game.state !== 'playing') return false;  // meeting/konec
  if (!localAlive()) return false;
  if (localIsImpostor()) return false; // impostor E = kill (game.js tryKill)
  const near = nearestTask();
  if (!near) return false;
  const s = near.spot || {};
  const title = s.name || 'Task';
  const type = taskTypeFor(s);
  const idx = near.taskIdx; // index do MÉHO seznamu úkolů
  if (type === 'scan') {
    // Progress + zápočet řídí game.js (stůj 10 s v kruhu).
    openTask('scan', () => {});
    try { if (typeof Game.armScanTask === 'function') Game.armScanTask(); } catch (e) {}
  } else if (type === 'fuel') {
    // Naplnění v UI, donášku armí game.js přes Game.onFuelFilled.
    openTask('fuel', () => {});
  } else {
    // Zápočet VŽDY přes window.UI.completeTask (game.js ho obaluje wrapperem
    // na Game.tasksDone – přímé volání closure by obešlo počítadlo výhry).
    openTask(type, (ok) => { if (ok) { try { window.UI.completeTask(idx); } catch (e) {} } });
  }
  const t = byId('task-title');
  if (t && title) t.textContent = title;
  return true;
}

// ============================================================================
// MINIHYRY – 18 questů jako v Among Us (vykresleno do #task-ui / #task-body):
// dráty (spoj 4), download (drž 5 s), vyhazování listí / Empty Garbage
// (stáhni páčku a drž ~6 s, puštění = restart), scan (panel + progress,
// čas hlídá game.js), palivo (drž 3 s + odnes – donášku armí game.js),
// reaktor (3× klik ve správném pořadí), kyslík (zadej kód),
// navigace (přetáhni loď přes 4 body), štíty (klikni na červené šestiuhelníky),
// kamery (přepínej 4 zóny), kód (smaž červený text), roztřídění vzorků,
// otočení kabelu, výměna bateriek, zvýšení napětí, sestřel meteorů,
// tabule mrtvých, přejetíčka na kartu, komunikace (stáhni+nahraj data).
// ============================================================================
let taskDoneCb = null;
let taskOpen = false;
let taskGen = 0; // generace otevřeného panelu – zastaralé timery nic nezavírají
const WIRES = ['red', 'blue', 'yellow', 'green'];
const WIRE_CZ = { red: 'červený', blue: 'modrý', yellow: 'žlutý', green: 'zelený' };

function openTaskUI(title) {
  const ui = byId('task-ui'), t = byId('task-title'), body = byId('task-body');
  if (!ui || !body) return null;
  if (t) t.textContent = title || 'Task';
  ui.classList.remove('hidden');
  taskOpen = true;
  taskGen++;
  try { if (document.exitPointerLock) document.exitPointerLock(); } catch (e) {}
  Sound.taskOpen();
  return body;
}
function closeTaskUI(done) {
  const ui = byId('task-ui');
  if (ui) ui.classList.add('hidden');
  taskOpen = false;
  const cb = taskDoneCb; taskDoneCb = null;
  if (cb) { try { cb(!!done); } catch (e) {} }
}
// Zavření s odložením – proběhne jen když mezitím nikdo neotevřel jiný task.
// (Jinak by timer z předchozí minihry zavřel novou + zabil její intervaly.)
function closeTaskUIDelayed(done, ms) {
  const g = taskGen;
  setTimeout(() => { if (g === taskGen) closeTaskUI(done); }, ms);
}
function isTaskOpen() { return taskOpen; }

function openWires(onDone) {
  taskDoneCb = typeof onDone === 'function' ? onDone : null;
  const body = openTaskUI('Oprav dráty');
  if (!body) { closeTaskUI(false); return; }
  const right = WIRES.slice().sort(() => Math.random() - 0.5);
  let selLeft = null;
  const connected = {};
  body.innerHTML =
    '<p class="task-hint">Klikni drát vlevo, pak stejný vpravo. Spoj všechny 4.</p>' +
    '<div class="wires-wrap"><div class="wires-col" id="wires-l"></div>' +
    '<svg class="wires-svg" id="wires-svg" preserveAspectRatio="none"></svg>' +
    '<div class="wires-col" id="wires-r"></div></div>' +
    '<p class="task-progress" id="wires-progress">Hotovo: 0/4</p>';
  const L = body.querySelector('#wires-l');
  const R = body.querySelector('#wires-r');
  const svg = body.querySelector('#wires-svg');
  WIRES.forEach((c) => {
    const b = document.createElement('button');
    b.className = 'wire-node wire-' + c; b.dataset.color = c; b.title = WIRE_CZ[c];
    b.innerHTML = '<span></span>';
    b.addEventListener('click', () => {
      Sound.click();
      L.querySelectorAll('.wire-node').forEach((x) => x.classList.remove('sel'));
      if (connected[c]) return;
      selLeft = c; b.classList.add('sel');
    });
    L.appendChild(b);
  });
  right.forEach((c) => {
    const b = document.createElement('button');
    b.className = 'wire-node wire-' + c; b.dataset.color = c; b.title = WIRE_CZ[c];
    b.innerHTML = '<span></span>';
    b.addEventListener('click', () => {
      if (!selLeft) { toast('Nejdřív klikni drát vlevo.'); return; }
      if (selLeft === c && !connected[c]) {
        connected[c] = true;
        Sound.taskDone();
        b.classList.add('ok');
        const lb = L.querySelector('[data-color="' + c + '"]');
        if (lb) lb.classList.add('ok');
        drawWireLink(svg, L, R, selLeft, c);
        const n = Object.keys(connected).length;
        const pr = body.querySelector('#wires-progress');
        if (pr) pr.textContent = 'Hotovo: ' + n + '/4';
        selLeft = null;
        L.querySelectorAll('.wire-node').forEach((x) => x.classList.remove('sel'));
        if (n === 4) {
          toast('Dráty opraveny! ✔');
          closeTaskUIDelayed(true, 700);
        }
      } else {
        Sound.click();
        toast('Špatně! Vlevo máš ' + WIRE_CZ[selLeft] + ' drát.', 1800);
      }
    });
    R.appendChild(b);
  });
  function drawWireLink(svgEl, lCol, rCol, lc, rc) {
    try {
      const wrap = body.querySelector('.wires-wrap').getBoundingClientRect();
      const a = lCol.querySelector('[data-color="' + lc + '"]').getBoundingClientRect();
      const b2 = rCol.querySelector('[data-color="' + rc + '"]').getBoundingClientRect();
      const y1 = ((a.top + a.height / 2 - wrap.top) / wrap.height) * 1000;
      const y2 = ((b2.top + b2.height / 2 - wrap.top) / wrap.height) * 1000;
      svgEl.setAttribute('viewBox', '0 0 1000 1000');
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', '0'); line.setAttribute('x2', '1000');
      line.setAttribute('y1', y1.toFixed(1)); line.setAttribute('y2', y2.toFixed(1));
      line.setAttribute('stroke', lc); line.setAttribute('stroke-width', '8');
      svgEl.appendChild(line);
    } catch (e) { /* dekorace – nevadí */ }
  }
}

function openDownload(onDone) {
  taskDoneCb = typeof onDone === 'function' ? onDone : null;
  const body = openTaskUI('Stáhni data');
  if (!body) { closeTaskUI(false); return; }
  body.innerHTML =
    '<p class="task-hint">DRŽ tlačítko STÁHNOUT, dokud neproběhne 100 %. Nepouštěj!</p>' +
    '<div class="dl-bar"><div class="dl-fill" id="dl-fill">0%</div></div>' +
    '<button class="btn cyan" id="dl-hold">STÁHNOUT ⬇ (drž)</button>';
  const fill = body.querySelector('#dl-fill');
  const hold = body.querySelector('#dl-hold');
  let pct = 0, timer = null;
  const SPEED = 100 / 50; // ~5 s držení při 100ms ticku
  const stop = () => { if (timer) { clearInterval(timer); timer = null; } };
  const tick = () => {
    pct = Math.min(100, pct + SPEED);
    if (fill) { fill.style.width = pct + '%'; fill.textContent = Math.floor(pct) + '%'; }
    if (pct >= 100) { stop(); toast('Download hotový! ✔'); closeTaskUIDelayed(true, 600); }
  };
  hold.addEventListener('pointerdown', (e) => { e.preventDefault(); Sound.click(); stop(); timer = setInterval(tick, 100); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => hold.addEventListener(ev, stop));
}

// --- GARBAGE / VYHAZOVÁNÍ LISTÍ (Empty Garbage): stáhni páčku dolů a DRŽ,
// dokud nevypadne veškerý odpad (listí). Puštění před 100 % = páčka
// vyskočí a začneš znovu – přesně jako v Among Us ("don't release early").
function openGarbage(onDone) {
  taskDoneCb = typeof onDone === 'function' ? onDone : null;
  const body = openTaskUI('Vyhazování listí');
  if (!body) { closeTaskUI(false); return; }
  body.innerHTML =
    '<p class="task-hint">STÁHNI páčku dolů a DRŽ, dokud nevypadne veškeré listí. Puštěním začneš znovu!</p>' +
    '<div class="dl-bar"><div class="dl-fill" id="dl-fill">0%</div></div>' +
    '<div style="display:flex;align-items:center;gap:14px;margin-top:12px;">' +
      '<div id="gb-lever" style="width:14px;height:64px;background:linear-gradient(#f4e3a1,#dcc86e);' +
        'border:2px solid #6b5a1e;border-radius:7px;transform-origin:50% 90%;' +
        'transform:rotate(-32deg);transition:transform .12s;"></div>' +
      '<button class="btn cyan" id="gb-hold">PÁČKA DOLŮ ⬇ (drž)</button>' +
    '</div>';
  const fill = body.querySelector('#dl-fill');
  const hold = body.querySelector('#gb-hold');
  const lever = body.querySelector('#gb-lever');
  if (!hold) { closeTaskUI(false); return; }
  let pct = 0, timer = null;
  const SPEED = 100 / 60; // ~6 s podržení při 100ms ticku
  const paint = () => { if (fill) { fill.style.width = pct + '%'; fill.textContent = Math.floor(pct) + '%'; } };
  const stop = (failed) => {
    if (timer) { clearInterval(timer); timer = null; }
    if (lever) lever.style.transform = 'rotate(-32deg)';
    if (failed && pct > 0 && pct < 100) {
      pct = 0; paint();
      toast('Páčka vyskočila – začni znovu!');
    }
  };
  const tick = () => {
    pct = Math.min(100, pct + SPEED);
    paint();
    if (pct >= 100) {
      stop(false);
      toast('Odpad je venku! Listí vypadlo ✔');
      closeTaskUIDelayed(true, 700);
    }
  };
  hold.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (timer) return;
    Sound.click();
    // Capture = držení pokračuje i mimo tlačítko; pointerup přijde vždy sem.
    try { hold.setPointerCapture(e.pointerId); } catch (err) { /* starší prohlížeče */ }
    if (lever) lever.style.transform = 'rotate(30deg)';
    timer = setInterval(tick, 100);
  });
  ['pointerup', 'pointercancel'].forEach((ev) =>
    hold.addEventListener(ev, () => stop(true)));
}

// --- SCAN (MedBay): panel + progress; čas 10 s hlídá game.js (stůj v kruhu).
// Minihra sama nic nedokončí – zápočet přes completeTaskByType z game.js.
function openScan(onDone) {
  taskDoneCb = typeof onDone === 'function' ? onDone : null;
  const body = openTaskUI('Sken v MedBay');
  if (!body) { closeTaskUI(false); return; }
  body.innerHTML =
    '<p class="task-hint">STŮJ v zeleném kruhu u skeneru 10 sekund. Neodcházej!</p>' +
    '<div class="dl-bar"><div class="dl-fill" id="task-progress-fill">0%</div></div>' +
    '<p class="task-progress" id="scan-text">Skenuji… 0%</p>';
}

// --- FUEL (Storage): podrž 3 s → kanystr plný → odnes do reaktoru.
// Naplnění hlásí game.js (Game.onFuelFilled → donáška), pak closeTaskUI(true).
function openFuel(onDone) {
  taskDoneCb = typeof onDone === 'function' ? onDone : null;
  const body = openTaskUI('Doplň palivo');
  if (!body) { closeTaskUI(false); return; }
  body.innerHTML =
    '<p class="task-hint">DRŽ tlačítko – plníš kanystr (3 s). Pak ho odnes do REAKTORU.</p>' +
    '<div class="dl-bar"><div class="dl-fill" id="task-progress-fill">0%</div></div>' +
    '<button class="btn cyan" id="fuel-hold">PLNIT ⛽ (drž)</button>';
  const fill = body.querySelector('#task-progress-fill');
  const hold = body.querySelector('#fuel-hold');
  if (!hold) { closeTaskUI(false); return; }
  let pct = 0, timer = null;
  const stop = () => { if (timer) { clearInterval(timer); timer = null; } };
  const tick = () => {
    pct = Math.min(100, pct + 100 / 30); // ~3 s při 100ms ticku
    if (fill) { fill.style.width = pct + '%'; fill.textContent = Math.floor(pct) + '%'; }
    if (pct >= 100) {
      stop();
      toast('Kanystr plný – odnes do REAKTORU!');
      try { if (typeof Game.onFuelFilled === 'function') Game.onFuelFilled(); } catch (e) {}
      closeTaskUIDelayed(true, 600);
    }
  };
  hold.addEventListener('pointerdown', (e) => { e.preventDefault(); Sound.click(); stop(); timer = setInterval(tick, 100); });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => hold.addEventListener(ev, stop));
}

// --- REAKTOR: zopakuj 3 kroky ve správném pořadí (blikání + klikání).
function openReactor(onDone) {
  taskDoneCb = typeof onDone === 'function' ? onDone : null;
  const body = openTaskUI('Stabilizuj reaktor');
  if (!body) { closeTaskUI(false); return; }
  const seq = [0, 1, 2].sort(() => Math.random() - 0.5);
  let phase = 'show', pos = 0, timer = null;
  const labels = ['A', 'B', 'C'];
  const cols = ['#ef4444', '#eab308', '#22c55e'];
  body.innerHTML =
    '<p class="task-hint">Zapamatuj si pořadí a ZOPAKUJ ho klikáním (3 kroky).</p>' +
    '<div id="reactor-pads" style="display:flex;gap:12px;justify-content:center;margin:12px 0;"></div>' +
    '<p class="task-progress" id="reactor-text">Sleduj…</p>';
  const wrap = body.querySelector('#reactor-pads');
  const txt = body.querySelector('#reactor-text');
  if (!wrap) { closeTaskUI(false); return; }
  const pads = labels.map((lb, i) => {
    const b = document.createElement('button');
    b.textContent = lb;
    b.style.cssText = 'width:64px;height:64px;border-radius:12px;font-size:22px;font-weight:bold;' +
      'color:#fff;cursor:pointer;border:3px solid ' + cols[i] + ';background:#1c2233;';
    b.addEventListener('click', () => press(i));
    wrap.appendChild(b);
    return b;
  });
  const paint = (i, on) => {
    try {
      pads[i].style.background = on ? cols[i] : '#1c2233';
      pads[i].style.boxShadow = on ? ('0 0 18px ' + cols[i]) : 'none';
    } catch (e) { /* ignoruj */ }
  };
  const stopShow = () => { if (timer) { clearInterval(timer); timer = null; } };
  const showSeq = () => {
    phase = 'show'; pos = 0;
    if (txt) txt.textContent = 'Sleduj…';
    stopShow();
    timer = setInterval(() => {
      if (!isTaskOpen()) { stopShow(); return; }
      if (pos > 0) paint(seq[pos - 1], false);
      if (pos >= seq.length) {
        stopShow(); phase = 'play'; pos = 0;
        if (txt) txt.textContent = 'Teď ty: 1/3';
        return;
      }
      paint(seq[pos], true);
      Sound.click();
      pos++;
    }, 450);
  };
  const press = (i) => {
    if (phase !== 'play' || !isTaskOpen()) return;
    if (i === seq[pos]) {
      paint(i, true);
      setTimeout(() => paint(i, false), 200);
      Sound.click();
      pos++;
      if (txt) txt.textContent = 'Teď ty: ' + (pos + 1) + '/3';
      if (pos >= seq.length) {
        stopShow();
        toast('Reaktor stabilní! ✔');
        closeTaskUIDelayed(true, 600);
      }
    } else {
      Sound.click();
      toast('Špatně! Znovu sleduj.', 1500);
      showSeq();
    }
  };
  showSeq();
}

// --- OXYGEN: zadej 4místný kód z displeje.
function openOxygen(onDone) {
  taskDoneCb = typeof onDone === 'function' ? onDone : null;
  const body = openTaskUI('Kalibruj kyslík');
  if (!body) { closeTaskUI(false); return; }
  const code = String(Math.floor(1000 + Math.random() * 9000));
  let entered = '';
  body.innerHTML =
    '<p class="task-hint">Zadej kód z displeje:</p>' +
    '<p id="oxygen-code" style="font-size:34px;letter-spacing:8px;text-align:center;color:#22d3ee;">' + code + '</p>' +
    '<p id="oxygen-entered" style="font-size:26px;letter-spacing:6px;text-align:center;min-height:34px;">____</p>' +
    '<div id="oxygen-keys" style="display:grid;grid-template-columns:repeat(3,64px);gap:8px;justify-content:center;"></div>';
  const keys = body.querySelector('#oxygen-keys');
  const ent = body.querySelector('#oxygen-entered');
  if (!keys) { closeTaskUI(false); return; }
  const draw = () => { if (ent) ent.textContent = (entered + '____').slice(0, 4); };
  const press = (d) => {
    Sound.click();
    entered += d;
    draw();
    if (entered.length >= 4) {
      if (entered === code) {
        toast('Kyslík OK! ✔');
        closeTaskUIDelayed(true, 500);
      } else {
        toast('Špatný kód, znovu.', 1500);
        entered = '';
        setTimeout(draw, 300);
      }
    }
  };
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'].forEach((k) => {
    const b = document.createElement('button');
    b.textContent = k;
    b.style.cssText = 'width:64px;height:52px;border-radius:8px;font-size:20px;' +
      'background:#1c2233;color:#fff;border:1px solid #2b3348;cursor:pointer;';
    b.addEventListener('click', () => {
      if (k === 'C') { entered = ''; draw(); return; }
      if (k === '⌫') { entered = entered.slice(0, -1); draw(); return; }
      press(k);
    });
    keys.appendChild(b);
  });
  draw();
}

// ============================================================================
// NOVÉ MINIHRY (dle uživatelských popisu 29 questů)
// ============================================================================

// --- NAV / PILOTOVÁNÍ (Chart Course): přetáhni loď přes 4 cílové body v pořadí.
function openNav(onDone) {
  taskDoneCb = typeof onDone === 'function' ? onDone : null;
  const body = openTaskUI('Pilotování / Kurz loď');
  if (!body) { closeTaskUI(false); return; }
  const pts = [
    { x: 20, y: 20 }, { x: 80, y: 20 }, { x: 80, y: 80 }, { x: 20, y: 80 }
  ];
  let cur = 0;
  body.innerHTML =
    '<p class="task-hint">PŘETAHNI loď přes všechny 4 body v pořadí (1→2→3→4).</p>' +
    '<canvas id="nav-canvas" width="260" height="200" style="border:1px solid #22d3ee;border-radius:8px;background:#06121a;display:block;margin:10px auto;"></canvas>' +
    '<p class="task-progress" id="nav-progress">Cíl: 1/4</p>';
  const cv = body.querySelector('#nav-canvas');
  const pr = body.querySelector('#nav-progress');
  const ctx = cv.getContext('2d');
  let ship = { x: pts[0].x, y: pts[0].y }, dragging = false;
  const draw = () => {
    ctx.clearRect(0, 0, 260, 200);
    ctx.strokeStyle = '#22d3ee'; ctx.lineWidth = 2;
    for (let i = 0; i < pts.length; i++) {
      ctx.beginPath();
      ctx.arc(pts[i].x, pts[i].y, i === cur ? 12 : 8, 0, Math.PI * 2);
      ctx.stroke();
      if (i === cur) {
        ctx.fillStyle = '#22d3ee'; ctx.fill();
      }
    }
    ctx.fillStyle = '#ffb02e';
    ctx.beginPath(); ctx.arc(ship.x, ship.y, 7, 0, Math.PI * 2); ctx.fill();
  };
  const ev = (e) => {
    const r = cv.getBoundingClientRect();
    const mx = (e.clientX || e.touches?.[0]?.clientX) - r.left;
    const my = (e.clientY || e.touches?.[0]?.clientY) - r.top;
    ship.x = Math.max(0, Math.min(260, mx)); ship.y = Math.max(0, Math.min(200, my));
    draw();
    const d = Math.hypot(ship.x - pts[cur].x, ship.y - pts[cur].y);
    if (d < 16) {
      cur++;
      if (pr) pr.textContent = 'Cíl: ' + Math.min(cur, 4) + '/4';
      if (cur >= pts.length) { cv.removeEventListener('mousemove', ev); cv.removeEventListener('touchmove', ev); toast('Kurz nastaven! ✔'); closeTaskUIDelayed(true, 600); }
    }
  };
  cv.addEventListener('mousemove', ev);
  cv.addEventListener('touchmove', (e) => { e.preventDefault(); ev(e); }, { passive: false });
  draw();
}

// --- SHIELDS (Prime Shields): klikni na všechny červené šestiúhelníky, až zesvítí.
function openShields(onDone) {
  taskDoneCb = typeof onDone === 'function' ? onDone : null;
  const body = openTaskUI('Kalibruj štíty');
  if (!body) { closeTaskUI(false); return; }
  const n = 6, cx = 150, cy = 130, r = 40;
  let lit = 0;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r, lit: false });
  }
  body.innerHTML =
    '<p class="task-hint">KLIKEJ na červené šestiúhelníky, až všechny zesvítí.</p>' +
    '<canvas id="sh-canvas" width="300" height="260" style="border:1px solid #22d3ee;border-radius:8px;background:#06121a;display:block;margin:10px auto;"></canvas>' +
    '<p class="task-progress" id="sh-progress">Hotovo: 0/6</p>';
  const cv = body.querySelector('#sh-canvas');
  const pr = body.querySelector('#sh-progress');
  const ctx = cv.getContext('2d');
  const draw = () => {
    ctx.clearRect(0, 0, 300, 260);
    pts.forEach((p, i) => {
      ctx.beginPath();
      for (let k = 0; k < 6; k++) {
        const aa = (k / 6) * Math.PI * 2 + Math.PI / 6;
        if (k === 0) ctx.moveTo(p.x + Math.cos(aa) * 22, p.y + Math.sin(aa) * 22);
        else ctx.lineTo(p.x + Math.cos(aa) * 22, p.y + Math.sin(aa) * 22);
      }
      ctx.closePath();
      ctx.fillStyle = p.lit ? '#22c55e' : '#ef4444';
      ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
    });
  };
  cv.addEventListener('click', (e) => {
    const r2 = cv.getBoundingClientRect();
    const mx = e.clientX - r2.left, my = e.clientY - r2.top;
    pts.forEach((p) => {
      if (!p.lit && Math.hypot(mx - p.x, my - p.y) < 26) {
        p.lit = true; lit++; Sound.click();
        if (pr) pr.textContent = 'Hotovo: ' + lit + '/6';
        if (lit >= n) { toast('Štíty nabité! ✔'); closeTaskUIDelayed(true, 600); }
      }
    });
    draw();
  });
  draw();
}

// --- CAMS TASK (Kamery na monitorech): klikni na kamery, aby se zobrazily na monitorech.
function openCamsTask(onDone) {
  taskDoneCb = typeof onDone === 'function' ? onDone : null;
  const body = openTaskUI('Zkontroluj kamery');
  if (!body) { closeTaskUI(false); return; }
  const n = 4, seen = new Array(n).fill(false);
  let seenCount = 0;
  body.innerHTML =
    '<p class="task-hint">PŘEPÍNEJ kamery, dokud nevidíš všechny 4 zóny.</p>' +
    '<div id="cams-grid" style="display:grid;grid-template-columns:repeat(2,110px);gap:14px;justify-content:center;margin:10px 0;"></div>' +
    '<p class="task-progress" id="cams-progress">Zóny: 0/4</p>';
  const grid = body.querySelector('#cams-grid');
  const pr = body.querySelector('#cams-progress');
  for (let i = 0; i < n; i++) {
    const b = document.createElement('button');
    b.textContent = 'CAM ' + (i + 1);
    b.style.cssText = 'width:110px;height:70px;border-radius:10px;font-size:16px;font-weight:bold;color:#fff;background:#1c2233;border:2px solid #22d3ee;cursor:pointer;';
    b.addEventListener('click', () => {
      if (!seen[i]) { seen[i] = true; seenCount++; Sound.click(); b.style.background = '#22c55e'; b.style.borderColor = '#22c55e'; }
      if (pr) pr.textContent = 'Zóny: ' + seenCount + '/' + n;
      if (seenCount >= n) { toast('Všechny zóny zkontrolovány! ✔'); closeTaskUIDelayed(true, 600); }
    });
    grid.appendChild(b);
  }
  if (pr) pr.textContent = 'Zóny: 0/' + n;
}

// --- CODE (Oprav error v kódu): smaž červeně označený text z bloku kódu.
function openCode(onDone) {
  taskDoneCb = typeof onDone === 'function' ? onDone : null;
  const body = openTaskUI('Oprav chybu v kódu');
  if (!body) { closeTaskUI(false); return; }
  const lines = [
    'const x = 42;               // OK',
    'const y = <span class="code-red">ERROR_DELETE_ME</span>;  // <-- červený = smaž',
    'const z = x + y;            // OK',
    'console.log(z);             // OK'
  ];
  body.innerHTML =
    '<p class="task-hint">KLIKNI na červený text, aby se smazal. Pak klikni HOTOVO.</p>' +
    '<div id="code-block" style="background:#06121a;border:1px solid #22d3ee;border-radius:8px;padding:14px;font-family:monospace;font-size:16px;line-height:1.6;color:#d4d4d4;max-width:520px;margin:10px auto;"></div>' +
    '<button class="btn cyan" id="code-done" style="display:block;margin:8px auto;">HOTOVÉ ✔</button>';
  const block = body.querySelector('#code-block');
  let redDeleted = false;
  const draw = () => {
    block.innerHTML = lines.map((l, i) => {
      if (i === 1) {
        return l.replace('<span class="code-red">ERROR_DELETE_ME</span>',
          redDeleted ? '' : '<span style="color:#ef4444;font-weight:bold;">ERROR_DELETE_ME</span>');
      }
      return l;
    }).join('<br>');
    if (redDeleted) {
      block.querySelectorAll('span').forEach(s => { if (s.textContent.includes('ERROR')) s.style.color = '#ef4444'; });
    }
  };
  draw();
  block.addEventListener('click', (e) => {
    if (!redDeleted && e.target.textContent.includes('ERROR_DELETE_ME')) {
      redDeleted = true; Sound.click(); draw();
      toast('Chyba odstraněna z kódu.');
    }
  });
  body.querySelector('#code-done').addEventListener('click', () => {
    if (!redDeleted) { toast('Nejdřív smaž červený text!'); return; }
    toast('Kód opraven! ✔'); closeTaskUIDelayed(true, 600);
  });
}

// --- SORT (Roztřiď vzorky): přetáhni barevné vzorky do správných kontejnerů.
function openSort(onDone) {
  taskDoneCb = typeof onDone === 'function' ? onDone : null;
  const body = openTaskUI('Roztřiď vzorky');
  if (!body) { closeTaskUI(false); return; }
  const colors = ['red', 'blue', 'yellow', 'green'];
  const cz = { red: 'Červený', blue: 'Modrý', yellow: 'Žlutý', green: 'Zelený' };
  let done = 0;
  body.innerHTML =
    '<p class="task-hint">PŘETAHNI každý vzorek do kontejneru se stejnou barvou.</p>' +
    '<div id="sort-wrap" style="display:flex;gap:26px;justify-content:center;margin:10px 0;"></div>' +
    '<p class="task-progress" id="sort-progress">Hotovo: 0/4</p>';
  const wrap = body.querySelector('#sort-wrap');
  const pr = body.querySelector('#sort-progress');
  colors.forEach((c) => {
    const bin = document.createElement('div');
    bin.style.cssText = 'width:100px;height:100px;border-radius:12px;border:3px dashed ' + (c === 'yellow' ? '#eab308' : c === 'green' ? '#22c55e' : c === 'blue' ? '#22c55e' : '#ef4444') + ';background:#1c2233;display:flex;align-items:center;justify-content:center;color:' + (c === 'yellow' ? '#000' : '#fff') + ';font-weight:bold;';
    bin.textContent = cz[c] + ' kontejner';
    bin.dataset.color = c;
    bin.addEventListener('dragover', (e) => { e.preventDefault(); bin.style.borderStyle = 'solid'; });
    bin.addEventListener('dragleave', () => { bin.style.borderStyle = 'dashed'; });
    bin.addEventListener('drop', (e) => {
      e.preventDefault();
      const src = e.dataTransfer.getData('color');
      if (src === c) { done++; Sound.click(); bin.style.borderStyle = 'dashed'; bin.style.opacity = '0.6'; if (pr) pr.textContent = 'Hotovo: ' + done + '/4'; if (done >= colors.length) { toast('Vzorky roztříděny! ✔'); closeTaskUIDelayed(true, 600); } }
    });
    wrap.appendChild(bin);
    const item = document.createElement('div');
    item.draggable = true;
    item.dataset.color = c;
    item.style.cssText = 'width:60px;height:60px;border-radius:8px;background:' + (c === 'yellow' ? '#eab308' : c === 'green' ? '#22c55e' : c === 'blue' ? '#22c55e' : '#ef4444') + ';margin:8px auto;cursor:grab;display:flex;align-items:center;justify-content:center;color:' + (c === 'yellow' ? '#000' : '#fff') + ';font-weight:bold;font-size:10px;';
    item.textContent = cz[c].slice(0, 4);
    item.addEventListener('dragstart', (e) => { e.dataTransfer.setData('color', c); item.style.opacity = '0.5'; });
    item.addEventListener('dragend', () => { item.style.opacity = '1'; });
    wrap.appendChild(item);
  });
  if (pr) pr.textContent = 'Hotovo: 0/4';
}

// --- ROTATE (Otoč kabel): otoč kabel, aby seděl na cílový úhel.
function openRotate(onDone) {
  taskDoneCb = typeof onDone === 'function' ? onDone : null;
  const body = openTaskUI('Otoč kabel');
  if (!body) { closeTaskUI(false); return; }
  const target = 45 + Math.floor(Math.random() * 90); // 45..135 stupňů
  let angle = 0;
  body.innerHTML =
    '<p class="task-hint">OTOČ kabel na <span id="rot-target">' + target + '°</span> (cílový úhel).</p>' +
    '<div id="rot-cable" style="width:160px;height:4px;background:#22d3ee;margin:26px auto;transform-origin:left center;transform:rotate(' + angle + 'deg);border-radius:2px;"></div>' +
    '<div style="display:flex;gap:10px;justify-content:center;margin-top:14px;">' +
      '<button class="btn" id="rot-l">↺ Vlevo</button>' +
      '<button class="btn cyan" id="rot-r">Vpravo ↻</button>' +
      '<button class="btn" id="rot-done">HOTOVÉ ✔</button>' +
    '</div>';
  const cable = body.querySelector('#rot-cable');
  const paint = () => { cable.style.transform = 'rotate(' + angle + 'deg)'; };
  body.querySelector('#rot-l').addEventListener('click', () => { angle = (angle - 15 + 360) % 360; paint(); Sound.click(); });
  body.querySelector('#rot-r').addEventListener('click', () => { angle = (angle + 15) % 360; paint(); Sound.click(); });
  body.querySelector('#rot-done').addEventListener('click', () => {
    const diff = Math.abs(((angle - target + 180 + 360) % 360) - 180);
    if (diff <= 12) { toast('Kabel natočen správně! ✔'); closeTaskUIDelayed(true, 600); }
    else { toast('Špatný úhel, zkus znovu.'); }
  });
}

// --- BATTERIES (Vyměň baterky): vyměň staré baterie za nové.
function openBatteries(onDone) {
  taskDoneCb = typeof onDone === 'function' ? onDone : null;
  const body = openTaskUI('Vyměň baterky');
  if (!body) { closeTaskUI(false); return; }
  let replaced = 0;
  body.innerHTML =
    '<p class="task-hint">VYMĚŇ všechny staré baterie za nové (klikej na červené).</p>' +
    '<div id="bat-wrap" style="display:flex;gap:14px;justify-content:center;margin:10px 0;"></div>' +
    '<p class="task-progress" id="bat-progress">Vyměněno: 0/3</p>';
  const wrap = body.querySelector('#bat-wrap');
  const pr = body.querySelector('#bat-progress');
  for (let i = 0; i < 3; i++) {
    const b = document.createElement('button');
    b.textContent = '⚡ STARÁ';
    b.style.cssText = 'width:90px;height:54px;border-radius:8px;font-size:14px;font-weight:bold;color:#fff;background:#ef4444;border:none;cursor:pointer;';
    b.addEventListener('click', () => {
      replaced++; Sound.click();
      b.textContent = '✅ NOVÁ';
      b.style.background = '#22c55e';
      b.disabled = true;
      if (pr) pr.textContent = 'Vyměněno: ' + replaced + '/3';
      if (replaced >= 3) { toast('Všechny baterie vyměněny! ✔'); closeTaskUIDelayed(true, 600); }
    });
    wrap.appendChild(b);
  }
  if (pr) pr.textContent = 'Vyměněno: 0/3';
}

// --- DIVERT (Zvyš napětí): přepni jistič nahoru, pak potvrď v cílové místnosti.
function openDivert(onDone) {
  taskDoneCb = typeof onDone === 'function' ? onDone : null;
  const body = openTaskUI('Zvyš napětí');
  if (!body) { closeTaskUI(false); return; }
  let switched = false;
  body.innerHTML =
    '<p class="task-hint">PŘEPNI JIŠTIČ NAHORU (v Elektřice), pak potvrď v cílové místnosti.</p>' +
    '<div id="divert-switch" style="width:44px;height:84px;background:#222b36;border:2px solid #6b5a1e;border-radius:22px;margin:16px auto;position:relative;"></div>' +
    '<div id="divert-lever" style="width:36px;height:36px;background:#dcc86e;border:2px solid #6b5a1e;border-radius:50%;position:absolute;top:6px;left:4px;transition:left .2s;"></div>' +
    '<button class="btn cyan" id="divert-confirm" style="display:block;margin:14px auto;">POTVRDIT ✔</button>' +
    '<p class="task-progress" id="divert-progress">Stav: jistič dole</p>';
  const lever = body.querySelector('#divert-lever');
  const pr = body.querySelector('#divert-progress');
  body.querySelector('#divert-switch').addEventListener('click', () => {
    switched = !switched;
    lever.style.left = switched ? '24px' : '4px';
    Sound.click();
    if (pr) pr.textContent = 'Stav: jistič ' + (switched ? 'nahoře' : 'dole');
  });
  body.querySelector('#divert-confirm').addEventListener('click', () => {
    if (!switched) { toast('Nejdřív přepni jistič nahoru!'); return; }
    toast('Napětí zvýšeno! ✔'); closeTaskUIDelayed(true, 600);
  });
}

// --- ASTEROIDS (Sestřel meteory): klikni na 20 letících asteroidů.
function openAsteroids(onDone) {
  taskDoneCb = typeof onDone === 'function' ? onDone : null;
  const body = openTaskUI('Sestřel meteory');
  if (!body) { closeTaskUI(false); return; }
  let hit = 0;
  const rafs = [];
  body.innerHTML =
    '<p class="task-hint">KLIKEJ našeď všechny 20 asteroidů, než proletí obrazovkou.</p>' +
    '<canvas id="ast-canvas" width="340" height="260" style="border:1px solid #22d3ee;border-radius:8px;background:#06121a;display:block;margin:10px auto;"></canvas>' +
    '<p class="task-progress" id="ast-progress">Zničeno: 0/20</p>';
  const cv = body.querySelector('#ast-canvas');
  const pr = body.querySelector('#ast-progress');
  const ctx = cv.getContext('2d');
  const rocks = [];
  const spawn = () => {
    rocks.push({
      x: Math.random() * 340, y: -30,
      vx: (Math.random() - 0.5) * 2, vy: 1.5 + Math.random() * 2,
      r: 6 + Math.random() * 8
    });
  };
  const draw = () => {
    ctx.clearRect(0, 0, 340, 260);
    ctx.fillStyle = '#9aa4b0';
    rocks.forEach((r) => {
      ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2); ctx.fill();
      r.x += r.vx; r.y += r.vy;
    });
    rocks.filter((r) => r.y > 260 + r.r).forEach((r, i) => { rocks.splice(rocks.indexOf(r), 1); });
    if (Math.random() < 0.03) spawn();
    const id = requestAnimationFrame(draw);
    rafs.push(id);
  };
  cv.addEventListener('click', (e) => {
    const r2 = cv.getBoundingClientRect();
    const mx = e.clientX - r2.left, my = e.clientY - r2.top;
    for (let i = rocks.length - 1; i >= 0; i--) {
      const r = rocks[i];
      if (Math.hypot(mx - r.x, my - r.y) < r.r + 6) {
        rocks.splice(i, 1); hit++; Sound.click();
        if (pr) pr.textContent = 'Zničeno: ' + hit + '/20';
        if (hit >= 20) { rafs.forEach((id) => cancelAnimationFrame(id)); toast('Všechny meteory zničeny! ✔'); closeTaskUIDelayed(true, 600); }
        break;
      }
    }
  });
  draw();
}

// --- DEATHBOARD (Tabule kdo je mrtvej): zobrazí informace o mrtvých (vizuální).
function openDeathboard(onDone) {
  taskDoneCb = typeof onDone === 'function' ? onDone : null;
  const body = openTaskUI('Tabule mrtvých');
  if (!body) { closeTaskUI(false); return; }
  body.innerHTML =
    '<p class="task-hint">TABULE ZOBRAZUJE, KDO JE MRTVÝ (impostor nemá kost – viz scan).</p>' +
    '<div id="db-list" style="background:#06121a;border:1px solid #ef4444;border-radius:8px;padding:14px;max-width:460px;margin:10px auto;color:#fff;font-family:monospace;"></div>' +
    '<button class="btn cyan" id="db-ok" style="display:block;margin:10px auto;">POZNAL JSEM ✔</button>';
  const list = body.querySelector('#db-list');
  list.innerHTML = '<div style="color:#ef4444;">● Hráč 1 – ŽIVÝ</div>' +
    '<div style="color:#ef4444;">● Bot Cyan – ŽIVÝ</div>' +
    '<div style="color:#888;">● Bot Zelda – MRTVÝ</div>' +
    '<div style="color:#888;">● Bot Míra – MRTVÝ</div>';
  body.querySelector('#db-ok').addEventListener('click', () => { toast('Tabule zaznamenána! ✔'); closeTaskUIDelayed(true, 600); });
}

// --- SWIPE (Karta přes čtečku): přetáhni kartu zleva doprava správnou rychlostí.
function openSwipe(onDone) {
  taskDoneCb = typeof onDone === 'function' ? onDone : null;
  const body = openTaskUI('Přejetíčka na kartu');
  if (!body) { closeTaskUI(false); return; }
  let x = 0, started = 0, ok = false;
  body.innerHTML =
    '<p class="task-hint">PŘETAHNI KARTU zleva doprava – ani moc rychle, ani moc pomalu.</p>' +
    '<div id="swipe-track" style="width:260px;height:44px;background:#1c2233;border:2px solid #22d3ee;border-radius:22px;margin:14px auto;position:relative;overflow:hidden;"></div>' +
    '<div id="swipe-card" style="width:44px;height:44px;background:#fff;border-radius:22px;position:absolute;left:0;top:0;cursor:grab;box-shadow:0 2px 8px rgba(0,0,0,.4);"></div>' +
    '<p class="task-progress" id="swipe-progress">Připraveno</p>';
  const track = body.querySelector('#swipe-track');
  const card = body.querySelector('#swipe-card');
  const pr = body.querySelector('#swipe-progress');
  const tr = track.getBoundingClientRect();
  let active = false;
  const start = (e) => { active = true; started = performance.now(); card.style.cursor = 'grabbing'; };
  const move = (e) => {
    if (!active) return;
    const r2 = track.getBoundingClientRect();
    let mx = (e.clientX || e.touches?.[0]?.clientX) - r2.left;
    mx = Math.max(0, Math.min(260, mx));
    x = mx;
    card.style.left = x + 'px';
  };
  const end = (e) => {
    if (!active) return;
    active = false;
    const dur = (performance.now() - started) / 1000;
    card.style.cursor = 'grab';
    const speed = x / dur; // px/s
    if (x >= 240 && speed > 40 && speed < 220) { ok = true; toast('Karta přečtena! ✔'); closeTaskUIDelayed(true, 600); }
    else {
      x = 0; card.style.left = '0px';
      pr.textContent = speed < 40 ? 'Příliš pomalu, zkus znovu.' : speed > 220 ? 'Příliš rychle, zkus znovu.' : 'Nedošlo ke čtečce, zkus znovu.';
      toast('Špatně – zkus znovu.', 1500);
    }
  };
  card.addEventListener('mousedown', start);
  card.addEventListener('touchstart', (e) => { e.preventDefault(); start(e); }, { passive: false });
  window.addEventListener('mousemove', move);
  window.addEventListener('touchmove', (e) => { e.preventDefault(); move(e); }, { passive: false });
  window.addEventListener('mouseup', end);
  window.addEventListener('touchend', end);
}

// --- COMM (Komunikace / Data): stáhni a nahraj data (dva stupně jako download).
function openComm(onDone) {
  taskDoneCb = typeof onDone === 'function' ? onDone : null;
  const body = openTaskUI('Komunikace / Stáhni data');
  if (!body) { closeTaskUI(false); return; }
  let stage = 1, pct = 0, timer = null;
  body.innerHTML =
    '<p id="comm-hint" class="task-hint">STUPEŇ 1/2: Stáhni data – DRŽ tlačítko.</p>' +
    '<div class="dl-bar"><div class="dl-fill" id="comm-fill">0%</div></div>' +
    '<button class="btn cyan" id="comm-hold">STÁHNOUT ⬇ (drž)</button>';
  const fill = body.querySelector('#comm-fill');
  const hold = body.querySelector('#comm-hold');
  const hint = body.querySelector('#comm-hint');
  const stop = () => { if (timer) { clearInterval(timer); timer = null; } };
  const tick = () => {
    pct = Math.min(100, pct + 100 / 40);
    if (fill) { fill.style.width = pct + '%'; fill.textContent = Math.floor(pct) + '%'; }
    if (pct >= 100) { stop(); nextStage(); }
  };
  const nextStage = () => {
    if (stage === 1) {
      stage = 2; pct = 0;
      if (fill) { fill.style.width = '0%'; fill.textContent = '0%'; }
      if (hint) hint.textContent = 'STUPEŇ 2/2: Nahraj data do Adminu – DRŽ tlačítko.';
      hold.addEventListener('pointerdown', onHoldDown);
      ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => hold.addEventListener(ev, stop));
    } else {
      toast('Data odeslána! ✔'); closeTaskUIDelayed(true, 600);
    }
  };
  const onHoldDown = (e) => {
    e.preventDefault();
    if (timer) return;
    Sound.click();
    try { hold.setPointerCapture(e.pointerId); } catch (e) {}
    timer = setInterval(tick, 100);
  };
  hold.addEventListener('pointerdown', onHoldDown);
  ['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => hold.addEventListener(ev, stop));
}

// --- VENT SELECT (Výběr cíle ventilace): impostor si vybere kam se teleportuje.
function openVentSelect(targets, onSelect) {
  taskDoneCb = typeof onSelect === 'function' ? onSelect : null;
  const body = openTaskUI('Ventilace – vyber cíl');
  if (!body) { closeTaskUI(false); return; }
  body.innerHTML =
    '<p class="task-hint">Vyber, kam ventilací prolezeš.</p>' +
    '<div id="vent-grid" style="display:flex;flex-wrap:wrap;gap:10px;justify-content:center;margin:10px 0;"></div>' +
    '<button class="btn red" id="vent-cancel" style="display:block;margin:10px auto;">ZRUŠIT</button>';
  const grid = body.querySelector('#vent-grid');
  targets.forEach((t, i) => {
    const b = document.createElement('button');
    const tz = t.z ?? t.y ?? 0;
    const room = typeof Game.roomAt === 'function' ? Game.roomAt(t.x, tz) : null;
    // stejná místnost 2× → přidej světovou stranu, ať jde poznat, který vent
    const same = room && targets.filter((o) => Game.roomAt(o.x, o.z ?? o.y ?? 0) === room).length > 1;
    const side = same ? (tz < (Game.roomAt && (targets.reduce((a, o) => a + (o.z ?? 0), 0) / targets.length)) ? ' (sever)' : ' (jih)') : '';
    b.textContent = room ? '→ ' + room + side : 'Vent ' + (i + 1) + ' (' + Math.round(t.x) + ',' + Math.round(tz) + ')';
    b.style.cssText = 'width:200px;height:52px;border-radius:8px;font-size:14px;font-weight:bold;color:#fff;background:#1c2233;border:2px solid #666;cursor:pointer;';
    b.addEventListener('click', () => {
      Sound.click();
      closeTaskUIDelayed(true, 400);
      if (typeof taskDoneCb === 'function') taskDoneCb(i);
    });
    grid.appendChild(b);
  });
  body.querySelector('#vent-cancel').addEventListener('click', () => {
    Sound.click();
    closeTaskUI(false);
    Game._currentVent = null;
    Game._ventTargets = null;
  });
}

// ============================================================================
// Progress bar questů řízených z game.js (scan) – cílí na
// #task-progress-fill, nouzově #dl-fill. Hotovo řeší completeTask*.
function setTaskProgress(frac) {
  try {
    const body = byId('task-body');
    if (!body) return;
    const f = Math.max(0, Math.min(1, Number(frac) || 0));
    const bar = body.querySelector('#task-progress-fill') || body.querySelector('#dl-fill');
    if (bar) {
      bar.style.width = (f * 100) + '%';
      bar.textContent = Math.floor(f * 100) + '%';
    }
    const txt = body.querySelector('#scan-text');
    if (txt) txt.textContent = 'Skenuji… ' + Math.floor(f * 100) + '%';
  } catch (e) { /* ignoruj */ }
}

// Dokonči první nedokončený task daného typu (volá game.js scan/fuel).
// Jde VŽDY přes window.UI.completeTask (ne přímo closure), aby game.js
// wrapper přičetl Game.tasksDone – jinak by výhra za tasky nefungovala.
function completeTaskByType(type) {
  const i = tasks.findIndex((t) => t && !t.done && taskTypeFor(t) === type);
  if (i < 0) return false;
  try {
    if (window.UI && typeof window.UI.completeTask === 'function' && window.UI.completeTask !== completeTask) {
      return window.UI.completeTask(i) === true;
    }
  } catch (e) { /* fallback níže */ }
  return completeTask(i);
}

// Typ minihry podle tasku – STEJNÁ logika jako game.js taskTypeFor (18 typů).
// cable/wires → dráty, scan → stůj 10 s, fuel/boxes → podrž+odnes,
// reactor → 3× klik pořadí, oxygen → kód, garbage → podrž páčku
// (Empty Garbage), nav → kurz loď, shields → červené šestiúhelníky,
// cams → kamery, code → smazat červený text, sort → roztřídit vzorky,
// rotate → otoč kabel, batteries → vyměň baterky, divert → zvyš napětí,
// asteroids → sestřel meteory, deathboard → tabule mrtvých,
// swipe → karta přes čtečku, comm → komunikace/data, jinak download.
function taskTypeFor(entry) {
  // id i name zároveň (seznam drží {id,name} i jen names – viz game.js)
  const id = (String(entry?.id || '') + ' ' + String(entry?.name || '')).toLowerCase();
  if (String(entry?.id || '').toLowerCase() === 'o2') return 'oxygen';
  if (id.includes('garbage') || id.includes('odpad') || id.includes('listí') ||
      id.includes('listi') || id.includes('vyhaz') || id.includes('chute')) return 'garbage';
  if (id.includes('rotate') || id.includes('otoc') || id.includes('otoč')) return 'rotate';
  if (id.includes('cable') || id.includes('wire') || id.includes('kabel') ||
      id.includes('drát') || id.includes('drat')) return 'wires';
  if (id.includes('scan') || id.includes('sken')) return 'scan';
  if (id.includes('fuel') || id.includes('palivo') || id.includes('boxes') ||
      id.includes('box') || id.includes('bedn')) return 'fuel';
  if (id.includes('reactor') || id.includes('reaktor')) return 'reactor';
  if (id.includes('oxygen') || id.includes('kyslik') || id.includes('kyslík')) return 'oxygen';
  if (id.includes('nav') || id.includes('pilot') || id.includes('mapy') ||
      id.includes('mapa') || id.includes('kurz') || id.includes('rychlost')) return 'nav';
  if (id.includes('shield') || id.includes('štít') || id.includes('stit')) return 'shields';
  if (id.includes('cam') || id.includes('kamera') || id.includes('monitor')) return 'cams';
  if (id.includes('code') || id.includes('error') || id.includes('chyba')) return 'code';
  if (id.includes('sort') || id.includes('tříd') || id.includes('trid') ||
      id.includes('vzork')) return 'sort';
  if (id.includes('rotate') || id.includes('otoc') || id.includes('otoč')) return 'rotate';
  if (id.includes('bater') || id.includes('battery') || id.includes('pojist')) return 'batteries';
  if (id.includes('divert') || id.includes('napět') || id.includes('napeti') ||
      id.includes('zvýš') || id.includes('zvis')) return 'divert';
  if (id.includes('asteroid') || id.includes('meteor') || id.includes('střel') ||
      id.includes('strel')) return 'asteroids';
  if (id.includes('death') || id.includes('mrtv') || id.includes('tabule')) return 'deathboard';
  if (id.includes('swipe') || id.includes('karta') || id.includes('card') ||
      id.includes('přejeť') || id.includes('prejet')) return 'swipe';
  if (id.includes('comm') || id.includes('komunik') || id.includes('stahni') ||
      id.includes('data')) return 'comm';
  return 'download';
}
// Když game.js volá UI.openTask(type) BEZ callbacku (tryUseTask), dohledáme
// nejbližší nedokončený task daného typu, aby se měl co započítat.
let _openTaskIdx = null;
function nearestUnfinishedIdxOfType(type) {
  if (!tasks.length) return null;
  const lp = posXZ(localPlayerObj());
  const spots = taskSpots();
  let best = null, bd = Infinity, fallback = null;
  tasks.forEach((t, i) => {
    if (!t || t.done) return;
    if (fallback === null && taskTypeFor(t) === type) fallback = i;
    if (taskTypeFor(t) !== type) return;
    if (lp && spots[i]) {
      const p = spots[i].position || spots[i];
      const d = Math.hypot((p.x || 0) - lp.x, (p.z || 0) - lp.z);
      if (d < bd) { bd = d; best = i; }
    }
  });
  return best !== null ? best : fallback;
}
function openTask(type, onDone) {
  // game.js tryUseTask volá openTask(type) bez callbacku → fallback zápočet.
  _openTaskIdx = (typeof onDone === 'function') ? null : nearestUnfinishedIdxOfType(type);
  const wrapped = (ok) => {
    if (typeof onDone === 'function') { try { onDone(ok); } catch (e) {} }
    else if (ok && _openTaskIdx !== null && _openTaskIdx !== undefined) {
      try { window.UI.completeTask(_openTaskIdx); } catch (e) {}
    }
    _openTaskIdx = null;
  };
  if (type === 'wires') return openWires(wrapped);
  if (type === 'download') return openDownload(wrapped);
  if (type === 'garbage') return openGarbage(wrapped);
  if (type === 'scan') return openScan(wrapped);
  if (type === 'fuel') return openFuel(wrapped);
  if (type === 'reactor') return openReactor(wrapped);
  if (type === 'oxygen') return openOxygen(wrapped);
  if (type === 'nav') return openNav(wrapped);
  if (type === 'shields') return openShields(wrapped);
  if (type === 'cams') return openCamsTask(wrapped);
  if (type === 'code') return openCode(wrapped);
  if (type === 'sort') return openSort(wrapped);
  if (type === 'rotate') return openRotate(wrapped);
  if (type === 'batteries') return openBatteries(wrapped);
  if (type === 'divert') return openDivert(wrapped);
  if (type === 'asteroids') return openAsteroids(wrapped);
  if (type === 'deathboard') return openDeathboard(wrapped);
  if (type === 'swipe') return openSwipe(wrapped);
  if (type === 'comm') return openComm(wrapped);
  return openDownload(wrapped); // neznámý typ → download (deterministicky)
}

// ============================================================================
// KAMERY – export toggleCams (main.js drátuje KeyC → Game.toggleCams).
// Schematický 2D přehled: šum + půdorys + tečky hráčů (všechny tvary hráčů).
// Skutečné pozice kamer = task/vent body z mapy.
// ============================================================================
let camsOpen = false;
let camsRAF = 0;
function camSpots() {
  const spots = taskSpots();
  if (spots.length) return spots.slice(0, 6);
  const vents = ventSpots();
  if (vents.length) return vents.slice(0, 6);
  if (Array.isArray(Game.camSpots) && Game.camSpots.length) return Game.camSpots;
  return [
    { x: -8, z: -6, name: 'Kajuty' }, { x: 8, z: -6, name: 'Elektrika' },
    { x: -8, z: 8, name: 'Kafetérie' }, { x: 8, z: 8, name: 'Motor' },
  ];
}
export function toggleCams() { if (camsOpen) closeCams(); else openCams(); }
function openCams() {
  const ui = byId('cams-ui'), grid = byId('cams-grid');
  if (!ui || !grid) return;
  ui.classList.remove('hidden');
  camsOpen = true;
  try { if (document.exitPointerLock) document.exitPointerLock(); } catch (e) {}
  Sound.cams();
  const spots = camSpots();
  grid.innerHTML = '';
  spots.forEach((s, i) => {
    const cell = document.createElement('div');
    cell.className = 'cam-cell';
    const label = (s && s.name) || ('CAM ' + (i + 1));
    cell.innerHTML = '<div class="cam-label">● ' + escapeHtml(label) + '</div>';
    const cv = document.createElement('canvas');
    cv.width = 320; cv.height = 180;
    cell.appendChild(cv);
    grid.appendChild(cell);
  });
  cancelAnimationFrame(camsRAF);
  const loop = () => {
    if (!camsOpen) return;
    drawCams(grid, spots);
    camsRAF = requestAnimationFrame(loop);
  };
  loop();
}
function drawCams(grid, spots) {
  const cvs = grid.querySelectorAll('canvas');
  cvs.forEach((cv, i) => {
    const g = cv.getContext('2d');
    const W = cv.width, H = cv.height;
    g.fillStyle = '#02040a';
    g.fillRect(0, 0, W, H);
    if (Game.blackout) {
      g.fillStyle = '#f00';
      g.font = '16px sans-serif';
      g.fillText('SIGNÁL NEDOSTUPNÝ', 60, 95);
      return;
    }
    g.fillStyle = 'rgba(255,255,255,0.12)';
    for (let k = 0; k < 40; k++) g.fillRect(Math.random() * W, Math.random() * H, 2, 2);
    g.strokeStyle = '#1f6f8b';
    g.strokeRect(30, 25, W - 60, H - 50);
    g.fillStyle = '#22d3ee';
    g.beginPath(); g.arc(W / 2, H / 2, 5, 0, 7); g.fill();
    const s = spots[i] || { x: 0, z: 0 };
    const sp = s.position || s;
    (Game.players || []).forEach((p) => {
      if (!p) return;
      if (p.isDead === true || p.dead === true || p.alive === false) return;
      if (p.userData && p.userData.dead === true) return;
      const pp = posXZ(p);
      if (!pp) return;
      const dx = Math.max(-14, Math.min(14, pp.x - (sp.x || 0)));
      const dz = Math.max(-10, Math.min(10, pp.z - (sp.z || 0)));
      const isMe = p === localPlayerObj();
      g.fillStyle = isMe ? '#4ade80' : '#f87171';
      g.beginPath();
      g.arc(W / 2 + dx * 8, H / 2 + dz * 8, 4, 0, 7);
      g.fill();
    });
    g.fillStyle = '#9ca3af';
    g.font = '11px monospace';
    g.fillText('CAM' + (i + 1) + ' ' + new Date().toLocaleTimeString('cs-CZ'), 8, 14);
  });
}
function closeCams() {
  const ui = byId('cams-ui');
  if (ui) ui.classList.add('hidden');
  camsOpen = false;
  cancelAnimationFrame(camsRAF);
}
function isCamsOpen() { return camsOpen; }

// ============================================================================
// VOTING fallback – skutečné hlasování renderuje game.js (startMeeting).
// UI.openVoting je pojistka, když game.js chybí; hlasy směrujeme přes
// Game.castVote, když existuje (jinak vlastní voteCb + Net).
// ============================================================================
let voteCb = null;
let voteTimerInt = null;
function openVoting(players, opts, onVoted) {
  if (typeof opts === 'function') { onVoted = opts; opts = {}; }
  voteCb = typeof onVoted === 'function' ? onVoted : null;
  const box = byId('voting'), list = byId('voting-list'), timerEl = byId('voting-timer');
  if (!box || !list) return;
  const alive = (players || Game.players || []).filter((p) => p && p.isDead !== true && p.dead !== true && p.alive !== false && !(p.userData && p.userData.dead));
  box.classList.remove('hidden');
  try { if (document.exitPointerLock) document.exitPointerLock(); } catch (e) {}
  Sound.emergency();
  list.innerHTML = '';
  alive.forEach((p) => {
    const b = document.createElement('button');
    const nm = (p && p.name) || playerId(p);
    b.innerHTML = '<b>⬤</b> ' + escapeHtml(nm);
    b.addEventListener('click', () => {
      Sound.click();
      if (typeof Game.castVote === 'function') {
        try { Game.castVote(localPlayerObj(), p); return; } catch (e) {}
      }
      list.querySelectorAll('button').forEach((x) => x.classList.remove('picked'));
      b.classList.add('picked');
      toast('Hlasuješ pro ' + nm);
      try { if (window.Net && window.Net.sendVote) window.Net.sendVote(playerId(p)); } catch (e) {}
      if (voteCb) { try { voteCb(playerId(p)); } catch (e) {} }
    });
    list.appendChild(b);
  });
  let left = (opts && opts.time) || 30;
  if (timerEl) timerEl.textContent = String(left);
  clearInterval(voteTimerInt);
  voteTimerInt = setInterval(() => {
    left--;
    if (timerEl) timerEl.textContent = String(Math.max(0, left));
    if (left <= 0) { clearInterval(voteTimerInt); closeVoting(); }
  }, 1000);
}
function closeVoting() {
  const box = byId('voting');
  if (box) box.classList.add('hidden');
  clearInterval(voteTimerInt);
  voteCb = null;
}

// ============================================================================
// MENU – export initMenu (main.js ho volá místo vlastního fallbacku).
// Tlačítka delegují na Game.start(mode, joinCode) – ta staví loď, spawny,
// boty, role i síť (net.js přes Game._initNet). Bez main.js nouzový lokální
// start, aby šlo UI testovat samostatně.
// ============================================================================
let started = false; // náš fallback-start (s main.js řídí Game.started)
export function initMenu() {
  if (Game._uiMenuWired) return;
  Game._uiMenuWired = true;
  const bS = byId('btn-single'), bH = byId('btn-host'), bJ = byId('btn-join'), code = byId('join-code');
  const go = (mode, roomCode) => {
    Sound.unlock(); Sound.click();
    if (typeof Game.start === 'function') {
      setStatus(mode === 'join' ? 'Připojuji k ' + roomCode + '…' : 'Startuji…');
      Game.start(mode, roomCode || '').then(
        () => setStatus(''),
        (e) => { console.warn('[ui] Game.start', e); setStatus('Start selhal: ' + ((e && e.message) || e)); });
    } else {
      startPlayFallback(mode); // bez main.js
    }
  };
  if (bS && !bS.dataset.wired) {
    bS.dataset.wired = '1';
    bS.addEventListener('click', () => go('single', ''));
  }
  if (bH && !bH.dataset.wired) {
    bH.dataset.wired = '1';
    bH.addEventListener('click', () => go('host', ''));
  }
  const doJoin = () => {
    const c = ((code && code.value) || '').trim().toUpperCase();
    if (!c) { setStatus('Zadej kód místnosti.'); return; }
    go('join', c);
  };
  if (bJ && !bJ.dataset.wired) {
    bJ.dataset.wired = '1';
    bJ.addEventListener('click', doJoin);
  }
  if (code && !code.dataset.wired) {
    code.dataset.wired = '1';
    code.addEventListener('keydown', (e) => { if (e.key === 'Enter') doJoin(); e.stopPropagation(); });
  }
}
// Nouzový start bez main.js (testování UI samostatně).
function startPlayFallback(mode) {
  Game.mode = mode;
  started = true;
  const menu = byId('menu'), hud = byId('hud');
  if (menu) menu.classList.add('hidden');
  if (hud) hud.classList.remove('hidden');
  setFPP(Game.isFPP);
  bindActions();
  renderTasks();
  syncHelp();
  toast('Lokální UI start (' + mode + ') – bez main.js.');
}
// Kompatibilní alias: dřívější startPlay → dnes delegace na Game.start.
function startPlay(mode, roomCode) {
  if (typeof Game.start === 'function') return Game.start(mode, roomCode || '');
  startPlayFallback(mode);
  return Promise.resolve();
}
function wireStatic() {
  const tc = byId('task-close');
  if (tc && !tc.dataset.wired) {
    tc.dataset.wired = '1';
    tc.addEventListener('click', () => { Sound.click(); closeTaskUI(false); });
  }
  const cc = byId('cams-close');
  if (cc && !cc.dataset.wired) {
    cc.dataset.wired = '1';
    cc.addEventListener('click', () => { Sound.click(); closeCams(); });
  }
  const sk = byId('skip-vote-btn');
  if (sk && !sk.dataset.wired) {
    sk.dataset.wired = '1';
    // game.js nastavuje skip.onclick (property) – tohle běží VEDLE toho.
    // Obojí volá castVote, druhý hlas stráží game.js (dvojhlas nejde).
    sk.addEventListener('click', () => {
      Sound.click();
      if (typeof Game.castVote === 'function') {
        try { Game.castVote(localPlayerObj(), '__skip'); } catch (e) {}
      } else {
        try { if (window.Net && window.Net.sendVote) window.Net.sendVote('__skip'); } catch (e) {}
        if (voteCb) { try { voteCb('__skip'); } catch (e) {} }
        toast('Přeskočeno.');
      }
    });
  }
  const rst = byId('ui-end-restart');
  if (rst && !rst.dataset.wired) {
    rst.dataset.wired = '1';
    rst.addEventListener('click', () => window.location.reload());
  }
  bindActions();
}

// ============================================================================
// KLÁVESY UI – POZOR: V/F/E/R/C má main.js (+ V i player.js), NEPŘEPÍNÁME je.
//   V = jen synchronizace FPP labelu (main+player togglují isFPP sami).
//   E = zavřít task, jinak otevřít task u terminálu (crewmate; game.js tryKill
//       pro crewmata vrací false, pro impostora killne – proto E pro impostora
//       task nikdy neotvíráme).
//   Esc = zavřít modály. Krok-zvuky: WASD rytmus (zvuk nemá nikdo jiný).
// ============================================================================
let lastStep = 0;
document.addEventListener('keydown', (e) => {
  const tag = document.activeElement && document.activeElement.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  // Bliknutí tlačítka při stisku jeho klávesy (vizuální – hru řídí main/game).
  if (!e.repeat && (Game.started || started)) {
    if (e.code === 'KeyE') { flashButton('ui-btn-kill'); flashButton('ui-btn-use'); }
    else if (e.code === 'KeyR') flashButton('ui-btn-report');
    else if (e.code === 'KeyC') flashButton('ui-btn-cams');
    else if (e.code === 'KeyF') flashButton('ui-btn-light');
  }
  if (e.code === 'Escape') {
    if (isTaskOpen()) closeTaskUI(false);
    if (isCamsOpen()) closeCams();
    return;
  }
  if (e.code === 'KeyV' && !e.repeat) {
    setTimeout(() => { try { setFPP(!!Game.isFPP); } catch (err) {} }, 0);
    return;
  }
  if (e.code === 'KeyE' && !e.repeat) {
    if (!(Game.started || started)) return;
    if (isCamsOpen()) return;
    if (isTaskOpen()) { closeTaskUI(false); return; }
    try { maybeOpenTaskOnE(); } catch (err) { /* nic */ }
  }
});
document.addEventListener('keydown', (e) => {
  if (!(Game.started || started)) return;
  if (Game.isDead) return;
  const k = (e.key || '').toLowerCase();
  if (!['w', 'a', 's', 'd'].includes(k)) return;
  if (isTaskOpen() || isCamsOpen()) return;
  const now = performance.now();
  const sprint = e.shiftKey ? 240 : 340;
  if (now - lastStep > sprint) { lastStep = now; Sound.step(); }
});

// ============================================================================
// BOOT + VEŘEJNÉ API
// ============================================================================
buildDynamic();
buildSkinPicker();
wireStatic();
setFPP(Game.isFPP);
renderTasks();
// Když main.js chybí / ui.js běží samostatně, menu si zadrátujeme sami.
// S main.js volá initMenu on (Game.initMenu) a flag _uiMenuWired nás ochrání.
setTimeout(() => { if (!Game._uiMenuWired) { try { initMenu(); } catch (e) {} } }, 500);

window.UI = {
  startPlay, toast, setStatus, showToast,
  setRole, setTasks, renderTasks, completeTask, setTeamProgress,
  useNearestTask: () => maybeOpenTaskOnE(),
  reseedTasks: () => { if (Game.state === 'playing') initTasksFromMap(); },
  updateTaskCounter: renderTasks,
  setFPP, setFPS, setKillCooldown, setCanKill, setCanReport,
  flashKill, setDead, showEnd, setBlackout,
  openTask, openWires, openDownload, openScan, openFuel, openReactor, openOxygen,
  closeTask: closeTaskUI, isTaskOpen, setTaskProgress, completeTaskByType,
  openCams, closeCams, toggleCams, isCamsOpen,
  openVoting, closeVoting, initMenu, openVentSelect,
  ventHop, toggleLight, setSkin,
  sound(name) {
    const fn = Sound[name];
    if (typeof fn === 'function') fn();
  },
  playStep: () => Sound.step(),
  playKill: () => Sound.kill(),
  playAlarm: () => Sound.alarm(),
  playReport: () => Sound.report(),
  playTaskDone: () => Sound.taskDone(),
  playVent: () => Sound.vent(),
  playClick: () => Sound.click(),
  playWin: () => Sound.win(),
  playLose: () => Sound.lose(),
  get started() { return started; },
};
window.UI.showMenu = () => { const m = byId('menu'); if (m) m.classList.remove('hidden'); };
window.showVoting = openVoting;
window.playStep = () => Sound.step();

export default window.UI;
console.log('[ui.js] ready – exporty showToast/setRole/setTasks/toggleCams/initMenu, menu → Game.start.');
