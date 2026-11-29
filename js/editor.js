/* ============================================================
   EDITOR MAPY – spustí se jen s adresou Among_us.html?editor
   Klikáním do 3D modelu přidáš / smažeš úkoly a venty.
   - M        = volný kurzor (klikání do mapy) / zpět ovládání myší
   - klik     = podle režimu: přidat úkol, přidat vent, smazat
   - Uložit   = koncept do prohlížeče (localStorage 'mapaDraft')
                + znovu načíst hru, ať to hned vyzkoušíš
   - Stáhnout = soubor mapa.json → nahraj ho do repozitáře do data/
   Hra čte data/mapa.json (js/map.js, MAP_DATA). Koncept má přednost,
   dokud ho tlačítkem „Zahodit koncept“ nesmažeš.
   ============================================================ */
import * as THREE from 'three';

const Game = window.Game = window.Game || {};

// Typy miniher (stejné jako taskTypeFor v js/ui.js)
const TYPES = [
  ['wires', 'Dráty'], ['download', 'Stahování dat'], ['comm', 'Komunikace'],
  ['scan', 'Sken (stůj v kruhu)'], ['fuel', 'Palivo (naplň + odnes)'],
  ['reactor', 'Reaktor (pořadí)'], ['oxygen', 'Kyslík (kód)'],
  ['garbage', 'Odpad (páčka)'], ['nav', 'Navigace (kurz)'],
  ['shields', 'Štíty'], ['cams', 'Kamery'], ['code', 'Oprav kód'],
  ['sort', 'Roztřiď vzorky'], ['rotate', 'Otoč kabel'],
  ['batteries', 'Baterky / pojistky'], ['divert', 'Napětí'],
  ['asteroids', 'Meteory'], ['deathboard', 'Tabule mrtvých'], ['swipe', 'Karta'],
];

let draft = null;          // { tasks:[], vents:[], ventLinks }
let mode = 'task';         // task | vent | delete
let cursor = false;        // volný kurzor
const markers = new THREE.Group();
markers.name = 'EDITOR_MARKERS';
const ray = new THREE.Raycaster();

const taskMat = new THREE.MeshBasicMaterial({ color: 0xfacc15 });
const ventMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
const taskGeo = new THREE.ConeGeometry(0.18, 0.45, 12);
const ventGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.06, 20);

function clone(o) { return JSON.parse(JSON.stringify(o)); }

function initDraft() {
  const src = (typeof Game.getMapData === 'function' && Game.getMapData()) || { tasks: [], vents: [] };
  draft = clone(src);
  draft.tasks = draft.tasks || [];
  draft.vents = draft.vents || [];
  if (draft.ventLinks === undefined) draft.ventLinks = 'auto';
}

function rebuildMarkers() {
  if (!Game.scene) return;
  if (!markers.parent) Game.scene.add(markers);
  markers.clear();
  for (const t of draft.tasks) {
    const m = new THREE.Mesh(taskGeo, taskMat);
    m.position.set(t.x, (t.y ?? 1) + 0.45, t.z);
    m.rotation.x = Math.PI; // špička dolů na objekt
    markers.add(m);
  }
  for (const v of draft.vents) {
    const m = new THREE.Mesh(ventGeo, ventMat);
    m.position.set(v.x, 0.08, v.z);
    markers.add(m);
  }
  renderList();
}

// Objekty, na které se dá kliknout: loď, ne hráči ani značky editoru.
function pickables() {
  const skip = new Set();
  for (const p of Game.players || []) { const m = p && (p.mesh || p); if (m) m.traverse((o) => skip.add(o)); }
  markers.traverse((o) => skip.add(o));
  const out = [];
  Game.scene.traverse((o) => { if (o.isMesh && o.visible && !skip.has(o)) out.push(o); });
  return out;
}

function onPick(ev) {
  const canvas = Game.renderer && Game.renderer.domElement;
  if (!canvas || ev.target !== canvas || !cursor) return;
  ev.stopPropagation(); // main.js by jinak zamkl myš
  const r = canvas.getBoundingClientRect();
  const ndc = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, Game.camera);
  const hit = ray.intersectObjects(pickables(), false)[0];
  if (!hit) { status('Nic jsi netrefila – klikni na podlahu nebo objekt.'); return; }
  const p = hit.point;
  const n = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : new THREE.Vector3(0, 1, 0);
  const r1 = (v) => Math.round(v * 10) / 10;

  if (mode === 'task') {
    const type = byId('ed-type').value;
    const name = byId('ed-name').value.trim() || TYPES.find((t) => t[0] === type)[1];
    draft.tasks.push({ type, name, x: r1(p.x), z: r1(p.z), y: r1(p.y), normal: [r1(n.x), r1(n.y), r1(n.z)] });
    status('Přidán úkol „' + name + '“ (' + r1(p.x) + ', ' + r1(p.z) + ')');
  } else if (mode === 'vent') {
    draft.vents.push({ x: r1(p.x), z: r1(p.z) });
    if (Array.isArray(draft.ventLinks)) status('Vent přidán. Spojení máš ruční – doplň ho v mapa.json.');
    else status('Vent přidán (spojení se dopočítají automaticky).');
  } else {
    const d = (o) => Math.hypot(o.x - p.x, o.z - p.z);
    let best = null, bd = 2.5, list = null;
    for (const t of draft.tasks) if (d(t) < bd) { bd = d(t); best = t; list = draft.tasks; }
    for (const v of draft.vents) if (d(v) < bd) { bd = d(v); best = v; list = draft.vents; }
    if (!best) { status('V okolí 2,5 m není nic ke smazání.'); return; }
    list.splice(list.indexOf(best), 1);
    if (list === draft.vents && Array.isArray(draft.ventLinks)) draft.ventLinks = 'auto';
    status('Smazáno: ' + (best.name || 'vent'));
  }
  rebuildMarkers();
}

function byId(id) { return document.getElementById(id); }
function status(t) { const el = byId('ed-status'); if (el) el.textContent = t; }

function setCursor(on) {
  cursor = on;
  if (on) { try { document.exitPointerLock(); } catch (e) { /* nic */ } }
  const b = byId('ed-cursor');
  if (b) b.textContent = on ? 'M – kurzor: KLIKÁNÍ DO MAPY' : 'M – kurzor: ovládání myší';
}

function renderList() {
  const box = byId('ed-list');
  if (!box) return;
  box.innerHTML = '';
  const row = (label, onGo, onDel) => {
    const d = document.createElement('div');
    d.className = 'ed-row';
    d.innerHTML = '<span></span><button title="Jdi tam">➜</button><button title="Smazat">✕</button>';
    d.querySelector('span').textContent = label;
    const [go, del] = d.querySelectorAll('button');
    go.onclick = onGo; del.onclick = onDel;
    box.appendChild(d);
  };
  const goTo = (x, z) => () => {
    const me = Game.localPlayer; const m = me && (me.mesh || me);
    if (m) m.position.set(x, 0, z + 1.5);
  };
  const room = (x, z) => (typeof Game.roomAt === 'function' ? Game.roomAt(x, z) : '');
  draft.tasks.forEach((t, i) => row('🟡 ' + t.name + ' · ' + room(t.x, t.z), goTo(t.x, t.z), () => {
    draft.tasks.splice(i, 1); rebuildMarkers();
  }));
  draft.vents.forEach((v, i) => row('🔵 Vent ' + (i + 1) + ' · ' + room(v.x, v.z), goTo(v.x, v.z), () => {
    draft.vents.splice(i, 1); if (Array.isArray(draft.ventLinks)) draft.ventLinks = 'auto'; rebuildMarkers();
  }));
  const c = byId('ed-count');
  if (c) c.textContent = draft.tasks.length + ' úkolů · ' + draft.vents.length + ' ventů';
}

function buildPanel() {
  const css = document.createElement('style');
  css.textContent = `
    #ed-panel { position: fixed; left: 12px; bottom: 12px; z-index: 80; width: 330px; max-height: 70vh;
      display: flex; flex-direction: column; gap: 8px; padding: 12px; border-radius: 10px;
      background: rgba(10,13,20,.92); border: 1px solid #facc15; font-size: 13px; color: #e5e7eb; }
    #ed-panel h3 { margin: 0; font-size: 14px; color: #facc15; letter-spacing: 1px; }
    #ed-panel .ed-modes { display: flex; gap: 6px; }
    #ed-panel button, #ed-panel select, #ed-panel input { font: inherit; border-radius: 6px; border: 1px solid #374151;
      background: #1c2233; color: #fff; padding: 5px 8px; cursor: pointer; }
    #ed-panel .ed-modes button.on { background: #854d0e; border-color: #facc15; }
    #ed-list { overflow-y: auto; max-height: 26vh; border-top: 1px solid #2b3348; padding-top: 6px; }
    #ed-panel .ed-row { display: flex; gap: 4px; align-items: center; padding: 2px 0; }
    #ed-panel .ed-row span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    #ed-panel .ed-row button { padding: 1px 6px; }
    #ed-status { color: #fde68a; min-height: 18px; }
    @media (max-width: 700px) { #ed-panel { width: calc(100vw - 24px); } }`;
  document.head.appendChild(css);

  const el = document.createElement('div');
  el.id = 'ed-panel';
  el.innerHTML = `
    <h3>EDITOR MAPY <span id="ed-count" style="color:#9ca3af;font-weight:normal"></span></h3>
    <button id="ed-cursor"></button>
    <div class="ed-modes">
      <button data-m="task" class="on">🟡 Úkol</button>
      <button data-m="vent">🔵 Vent</button>
      <button data-m="delete">✕ Smazat</button>
    </div>
    <select id="ed-type">${TYPES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
    <input id="ed-name" placeholder="Název úkolu (nepovinné)" />
    <div id="ed-status">M pro kurzor, pak klikni na objekt v mapě.</div>
    <div class="ed-modes">
      <button id="ed-save" style="background:#15803d">Uložit a vyzkoušet</button>
      <button id="ed-dl" style="background:#0e7490">Stáhnout mapa.json</button>
    </div>
    <button id="ed-reset">Zahodit koncept (zpět na data/mapa.json)</button>
    <div id="ed-list"></div>`;
  document.body.appendChild(el);
  // klávesy v políčku nesmí ovládat hru
  el.addEventListener('keydown', (e) => e.stopPropagation());

  el.querySelectorAll('[data-m]').forEach((b) => b.addEventListener('click', () => {
    mode = b.dataset.m;
    el.querySelectorAll('[data-m]').forEach((x) => x.classList.toggle('on', x === b));
    status(mode === 'task' ? 'Klikni na objekt, u kterého se bude úkol plnit.'
      : mode === 'vent' ? 'Klikni na díru v podlaze.' : 'Klikni vedle úkolu / ventu, který chceš smazat.');
  }));
  byId('ed-cursor').onclick = () => setCursor(!cursor);
  byId('ed-save').onclick = () => {
    try { localStorage.setItem('mapaDraft', JSON.stringify(draft)); } catch (e) { status('Prohlížeč nedovolil uložit.'); return; }
    location.reload();
  };
  byId('ed-dl').onclick = () => {
    const out = { _info: draft._info || 'Úkoly a venty mapy – editor Among_us.html?editor', tasks: draft.tasks, vents: draft.vents, ventLinks: draft.ventLinks };
    const blob = new Blob([JSON.stringify(out, null, 2) + '\n'], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'mapa.json'; a.click();
    status('Staženo. Nahraj mapa.json na GitHub do složky data/ (přepiš starý).');
  };
  byId('ed-reset').onclick = () => {
    if (!confirm('Zahodit koncept z editoru a vrátit data/mapa.json?')) return;
    try { localStorage.removeItem('mapaDraft'); } catch (e) { /* nic */ }
    location.reload();
  };
  setCursor(false);
}

function start() {
  initDraft();
  buildPanel();
  rebuildMarkers();
  window.addEventListener('click', onPick, true);
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyM' && !e.repeat && document.activeElement?.tagName !== 'INPUT') setCursor(!cursor);
  });
  console.log('[editor] spuštěn – M kurzor, klik do mapy');
}

// Počkej, až je hra spuštěná a mapa načtená (data + model).
const wait = setInterval(() => {
  if (Game.started && Game.mapLoaded === 'loaded' && typeof Game.getMapData === 'function') {
    clearInterval(wait);
    start();
  }
}, 300);
