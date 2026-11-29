// ============================================================
// Among Us 3D - MAPA (role: MAPA, soubor: js/map.js) – rev.6 OBJ NATVRDO
// Primární je HOTOVÝ model 'assets/mapa/model.obj' + 'model.mtl' +
// 'textures/' (42 textur, konverze z DAE přes skp_dae_to_obj.py:
// metry, Y_UP – konvertor rotuje sám (z_up_to_y_up), 77580 v / 91635 f).
// Očekávaná cesta na disku: C:\dev\amongas\assets\mapa\model.obj
// (+ model.mtl + textures/).
// buildShip NESTAVÍ nic procedurálního dopředu: zkontroluje HEAD,
// při 404/CORS/offline vypíše [map] CHYBÍ + HLASITÝ toast ve hře
// a teprve pak postaví fallback (stará loď 60x40). Při úspěchu
// (MTL → OBJ) smaže scénu úplně, model vycentruje + škáluje
// (Y-up natvrdo; pojistná rotace jen pro starý Z-up soubor),
// přegeneruje kolize,
// Game.mapDims + Game.camSpots a NOVÉ body spawn(10+)/vent(8+)/task(8+),
// vše vypíše do konzole. Fallback jen při chybě (s důvodem v logu).
// SPOUŠTĚT JEN PŘES http://localhost (Live Server) – přes file://
// se OBJ kvůli CORS nenačte.
// Velká loď 60 x 40 (Skeld měřítko pro first-person), výška 3.5.
// 10 místností: Cafeteria, Admin, Storage, Electrical, MedBay,
// Reactor, Navigation, Shields, Engine, Security + chodby.
// Emergency tlačítko v Cafeterii. ŽÁDNÁ monstra – jen loď,
// nábytek a světla (Box/Cylinder/Sphere/Capsule + CanvasTexture).
// Detail: kovové panely, vodící pásy, stropní potrubí, konzole
// s Canvas obrazovkami, postele, jádro reaktoru, bedny, stoly,
// 10 propojených ventů, 10 task terminálů s ikonami a pulzem.
// Animace vlastním setInterval (nic po ostatních nechci).
// Komunikace jen přes window.Game a exportované funkce.
//
// KOMPATIBILITA (ověřeno proti ostatním souborům, NEMĚNÍ SE):
// - ES modul, exporty buildShip(scene)/getSpawnPoints()/
//   getVentPositions()/getTaskPositions()/setBlackout(on).
// - main.js:  mapuje exporty; MASTER_FLOOR/Grid maže sám;
//             podlaha o LIFT výš (bez z-fightingu).
//             Game.setBlackout (master) volá můj setBlackout jako
//             Game._mapSetBlackout.
// - player.js: Game.collide(pos,r)->Vector3; pullCameraIn raycastuje
//             Game.colliders jako MESHE. Stropní dekorace (y>=3.15)
//             do colliderů NEDÁVÁM, aby TPP kameru netahaly ke zdi.
// - bots.js:  Game.getTaskPositions / Game.map.* / Game.getSpawnPoints,
//             pohyb přes Game.isBlocked(x,z,r); mapDims čte automaticky.
// - KOLIZE:   isBlocked = mřížka stěn 0.125 m z OBJ (rev.7 – KAŽDÁ zeď
//             modelu oříznutá na pás těla [0.2..1.6] m, ne jen top-30
//             Box3) + Box3 + okraj mapy. Schodiště/risery (< 0.4 m)
//             a šikmé rampy zůstávají průchozí; podlaha/strop se
//             neznačí. Body (spawn/vent/task/cam) se po buildu
//             přesouvají do NEJVĚTŠÍ průchozí složky (relocateToMainComp).
// - game.js:  E u terminálu do 2.5 m (tryUseTask), vent do 2.5 m
//             (tryVent); corpse mesh + fallbacky čtou window.THREE.
// - ui.js:    camSpots() přes Game.getTaskPositions/Game.map.*,
//             Game.camSpots; task/vent body.
// - SPAWN (10+ v Cafeterii) / VENT (10) / TASK (10) body na VOLNÉ
//   podlaze, dosažitelné do 2.5 m (kolize terminálů/ventů malé).
// - Výkon: sdílené geometrie/materiály (cache), cca ~500 meshů.
// - OBJ (rev.6): buildShip scénu hned NESTAVÍ procedurálně; gettery
//   vracejí stará data jen DO swapu. Při úspěchu: shipGroup.clear +
//   dispose, model dovnitř, kolize/dims/camSpots/body NOVÉ z modelu
//   (spawn 10+, vent 8+, task 8+, vše v konzoli). Při chybě: fallback
//   60x40 + důvod (404/CORS/offline) do konzole + HLASITÝ toast ve hře.
//   Gettery buildShip/getSpawnPoints/getVentPositions/getTaskPositions/
//   setBlackout + Game.map.* podpis NEMĚNNÝ; navíc jen Game.mapBounds,
//   Game.mapLoaded ('loading'|'loaded'|'fallback:<duvod>'), Game.mapReady
//   (promise 'obj'|'procedural'), Game.mapSuggested (nové klíče).
// ============================================================
import * as THREE from 'three';
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js';
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js';

if (!window.THREE) window.THREE = THREE;

window.Game = window.Game || { mode: 'single', players: [], isFPP: true };

// --- Rozměry lodi (X: -30..30, Z: -20..20, výška stěn 3.5) ---
const SHIP = { minX: -30, maxX: 30, minZ: -20, maxZ: 20, wallH: 3.5 };
const LIFT = 0.02;

// --- OBJ model (rev.6): URL relativně k Among_us.html; textury vedle něj ---
// Konverze z DAE přes skp_dae_to_obj.py: metry, Y_UP (rotuje konvertor), 77580 v / 91635 f.
const OBJ_URL = 'assets/mapa/model.obj';

// ---------------------------------------------------------------
// DATA MAPY – úkoly a venty z data/mapa.json (upravuje se ručně nebo
// v editoru Among_us.html?editor). Koncept z editoru (localStorage
// 'mapaDraft') má přednost, aby šel hned vyzkoušet. Když soubor chybí,
// použijí se vestavěné tabulky USER_TASKS / USER_VENTS níže.
// ---------------------------------------------------------------
let MAP_DATA = null;
const mapDataPromise = (async () => {
  try {
    const draft = (() => { try { return localStorage.getItem('mapaDraft'); } catch (e) { return null; } })();
    if (draft) { MAP_DATA = JSON.parse(draft); console.log('[map] data: KONCEPT z editoru (localStorage)'); return; }
  } catch (e) { console.warn('[map] koncept z editoru je poškozený – ignoruji', e); }
  try {
    const r = await fetch('data/mapa.json', { cache: 'no-cache' });
    if (r.ok) { MAP_DATA = await r.json(); console.log('[map] data: data/mapa.json'); }
  } catch (e) { console.warn('[map] data/mapa.json nenačteno – vestavěná data', e); }
})();
window.Game = window.Game || {};
window.Game.getMapData = () => MAP_DATA;
const OBJ_MTL_URL = 'model.mtl';
const OBJ_BASE = 'assets/mapa/';   // setPath pro MTLLoader i OBJLoader
const OBJ_FIT_W = 90;              // uniformní škála na šířku 90 m (původní 60 × 1.5 = +50 %)
const OBJ_TIMEOUT = 45000;         // ms na MTL+OBJ+textury (8.8 MB + 42 tex)
const OBJ_MAX_COLLIDERS = 30;      // kolizí z největších částí modelu
let BOUNDS = { ...SHIP };    // živé hranice pro isBlocked (po DAE = mapBounds)
let objState = 'idle';       // idle|loading|loaded|failed
let objToken = 0;
let objModel = null;
let objLights = [];          // světla z modelu (blackout je zhasne)
let lightK = 1;              // škála světel podle OBJ_FIT_W/60 (výška + intenzita)
// ŽIVÁ data getterů: start = procedurální konstanty (pro start hry),
// po DAE swapu = body z modelu. Tvary polí NEMĚNNÉ.
// (Líně přes resetLiveToProcedural – const data jsou níž v souboru.)
let liveSpawns = [];
let liveVents = [];
let liveTasks = [];
let liveCams = [];
let mapReadyResolve = null;

// --- Místnosti (10 + chodby mezi nimi) ---
const ROOMS = [
  { name: 'Cafeteria',  minX: -14, maxX: 10,  minZ: -19, maxZ: -9,  color: 0x4a5a6e },
  { name: 'Admin',      minX: -14, maxX: -2,  minZ: -7,  maxZ: -1,  color: 0x5a4a6e },
  { name: 'Storage',    minX: 0,   maxX: 12,  minZ: -7,  maxZ: -1,  color: 0x6e5a2b },
  { name: 'Electrical', minX: -28, maxX: -18, minZ: -7,  maxZ: 3,   color: 0x6e5a2b },
  { name: 'MedBay',     minX: -28, maxX: -18, minZ: 5,   maxZ: 15,  color: 0x2b6e4e },
  { name: 'Reactor',    minX: -28, maxX: -16, minZ: -19, maxZ: -9,  color: 0x6e2b3a },
  { name: 'Navigation', minX: 12,  maxX: 24,  minZ: -19, maxZ: -11, color: 0x2b4d6e },
  { name: 'Shields',    minX: 14,  maxX: 24,  minZ: -9,  maxZ: 1,   color: 0x2b6e6e },
  { name: 'Engine',     minX: 2,   maxX: 16,  minZ: 11,  maxZ: 19,  color: 0x6e4a2b },
  { name: 'Security',   minX: -12, maxX: -2,  minZ: 11,  maxZ: 19,  color: 0x5a2b3a },
];

// Dveře: {side:'N'|'S'|'E'|'W', a:od, b:do} v souřadnicích podél zdi.
const DOORS = {
  Cafeteria:  [{ side: 'S', a: 0, b: 3 }, { side: 'W', a: -16, b: -14 }, { side: 'E', a: -16, b: -14 }],
  Admin:      [{ side: 'N', a: -8, b: -6 }, { side: 'S', a: -8, b: -6 }, { side: 'E', a: -5, b: -3 }],
  Storage:    [{ side: 'N', a: 5, b: 7 }, { side: 'S', a: 5, b: 7 }, { side: 'W', a: -5, b: -3 }],
  Electrical: [{ side: 'N', a: -24, b: -22 }, { side: 'E', a: -2, b: 0 }, { side: 'S', a: -24, b: -22 }],
  MedBay:     [{ side: 'N', a: -24, b: -22 }, { side: 'E', a: 8, b: 10 }],
  Reactor:    [{ side: 'E', a: -15, b: -13 }, { side: 'S', a: -24, b: -22 }],
  Navigation: [{ side: 'W', a: -16, b: -14 }, { side: 'S', a: 16, b: 19 }],
  Shields:    [{ side: 'N', a: 17, b: 19 }, { side: 'W', a: -4, b: -2 }, { side: 'S', a: 17, b: 19 }],
  Engine:     [{ side: 'N', a: 8, b: 10 }, { side: 'W', a: 14, b: 16 }],
  Security:   [{ side: 'N', a: -8, b: -6 }],
};

// Venty (10, volná podlaha) – game.js tryVent mezi nimi teleportuje.
const VENT_DATA = [
  { x: -26, z: -4 },   // Electrical
  { x: -24, z: 7 },    // MedBay
  { x: -19, z: -11 },  // Reactor
  { x: -10, z: -12 },  // Cafeteria
  { x: 20, z: -15 },   // Navigation
  { x: 21, z: -3 },    // Shields
  { x: 9, z: 17.5 },   // Engine
  { x: -9, z: 15 },    // Security
  { x: 10, z: -4 },    // Storage
  { x: -12, z: -4 },   // Admin
];

// Spawny (10, všechny v Cafeterii, volná podlaha).
const SPAWN_DATA = [
  { x: -6, z: -17 }, { x: -4, z: -17 }, { x: -2, z: -17 }, { x: 0, z: -17 },
  { x: 2, z: -17 }, { x: 4, z: -17 }, { x: 6, z: -17 },
  { x: -4, z: -12 }, { x: 0, z: -12 }, { x: 4, z: -12 },
];

// Tasky (10, terminál na volné podlaze, dosah E 2.5 m).
const TASK_DATA = [
  { id: 'cable',   name: 'Oprav kabeláž',      room: 'Electrical', x: -26.5, z: -6.5 },
  { id: 'scan',    name: 'Sken v MedBay',      room: 'MedBay',     x: -20,   z: 12 },
  { id: 'reactor', name: 'Stabilizuj reaktor', room: 'Reactor',    x: -22,   z: -17 },
  { id: 'fuel',    name: 'Doplň palivo',       room: 'Storage',    x: 4.5,   z: -4.3 },
  { id: 'nav',     name: 'Navigace můstek',    room: 'Navigation', x: 22,    z: -17 },
  { id: 'shields', name: 'Kalibruj štíty',     room: 'Shields',    x: 15,    z: -5 },
  { id: 'wires',   name: 'Oprav dráty',        room: 'Admin',      x: -4,    z: -4 },
  { id: 'oxygen',  name: 'Kalibruj kyslík',    room: 'Cafeteria',  x: 7,     z: -12 },
  { id: 'engine',  name: 'Seřiď motor',        room: 'Engine',     x: 5,     z: 12.5 },
  { id: 'cams',    name: 'Zkontroluj kamery',  room: 'Security',   x: -4,    z: 15 },
];

const CAM_DATA = [
  { x: -7, z: 15, name: 'Security' },
  { x: 1, z: -14, name: 'Cafeteria' },
  { x: -22, z: -14, name: 'Reactor' },
  { x: 9, z: 15, name: 'Engine' },
];

// --- Interní stav modulu ---
let shipGroup = null;
let sceneRef = null;
let ownedLights = [];
let mainLights = [];
let emergencyLights = [];
let emergencyFixtures = [];
let hemi = null;
let sun = null;
let blackoutOn = false;
let colliderBoxes = [];
let colliderMeshes = [];
// Kolizní mřížka stěn z OBJ (rev.7): všechny svislé plochy modelu
// oříznuté na pás těla [0.2..1.6] m a rasterizované do XZ buněk –
// pokryje KAŽDOU zeď, ne jen top-30 Box3.
const WALL_CELL = 0.125;            // m/buňku (hráč r = 0.45) – jemné dveře
let wallGrid = null;                // { ox, oz, w, h, cell, data:Uint8Array }

let animTimer = null;
let animTickN = 0;
const anim = { core: [], screens: [], taskScreens: [], scanner: null, spark: null, sparkLight: null, admin: null };

let MATS = null;
const geoCache = new Map();
let texList = [];

//============================================================
// Canvas textury (procedurální, žádné soubory)
//============================================================
function canvasTex(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  try { t.colorSpace = THREE.SRGBColorSpace; } catch (e) {}
  t.anisotropy = 4;
  texList.push(t);
  return t;
}

function floorTexture() {
  return canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#272c35'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 900; i++) {
      g.fillStyle = 'rgba(255,255,255,' + (Math.random() * 0.05) + ')';
      g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }
    g.strokeStyle = '#12151b'; g.lineWidth = 5;
    for (let i = 0; i <= 4; i++) {
      g.beginPath(); g.moveTo((i * w) / 4, 0); g.lineTo((i * w) / 4, h); g.stroke();
      g.beginPath(); g.moveTo(0, (i * h) / 4); g.lineTo(w, (i * h) / 4); g.stroke();
    }
    g.strokeStyle = '#3d4451'; g.lineWidth = 2;
    for (let i = 0; i <= 4; i++) {
      g.beginPath(); g.moveTo((i * w) / 4 + 4, 0); g.lineTo((i * w) / 4 + 4, h); g.stroke();
      g.beginPath(); g.moveTo(0, (i * h) / 4 + 4); g.lineTo(w, (i * h) / 4 + 4); g.stroke();
    }
    g.fillStyle = '#4a5260';
    for (let ix = 0; ix < 4; ix++) for (let iz = 0; iz < 4; iz++) {
      const x = (ix * w) / 4, y = (iz * h) / 4;
      for (const [ox, oy] of [[14, 14], [w / 4 - 14, 14], [14, h / 4 - 14], [w / 4 - 14, h / 4 - 14]]) {
        g.beginPath(); g.arc(x + ox, y + oy, 5, 0, 7); g.fill();
      }
    }
  });
}

function wallTexture() {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#4b5462'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 300; i++) {
      g.fillStyle = 'rgba(0,0,0,' + (Math.random() * 0.08) + ')';
      g.fillRect(Math.random() * w, Math.random() * h, 3, 2);
    }
    g.strokeStyle = '#23272f'; g.lineWidth = 4;
    for (const y of [h * 0.33, h * 0.66]) {
      g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
    }
    g.beginPath(); g.moveTo(w / 2, 0); g.lineTo(w / 2, h); g.stroke();
    g.strokeStyle = '#6b7484'; g.lineWidth = 1;
    for (const y of [h * 0.33 + 3, h * 0.66 + 3]) {
      g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
    }
    g.fillStyle = '#2c313a';
    for (const y of [h * 0.16, h * 0.5, h * 0.83]) {
      for (const x of [12, w - 12]) { g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill(); }
    }
  });
}

function starTexture() {
  return canvasTex(512, 256, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#02030a'); grad.addColorStop(1, '#0a1030');
    g.fillStyle = grad; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 220; i++) {
      g.fillStyle = 'rgba(255,255,255,' + (0.3 + Math.random() * 0.7) + ')';
      const s = Math.random() < 0.1 ? 2.5 : 1.2;
      g.fillRect(Math.random() * w, Math.random() * h, s, s);
    }
    const px = w * 0.7, py = h * 0.45, pr = 52;
    const pg = g.createRadialGradient(px - 15, py - 15, 5, px, py, pr);
    pg.addColorStop(0, '#7fd4ff'); pg.addColorStop(0.6, '#2a6bd4'); pg.addColorStop(1, '#0a1a4a');
    g.fillStyle = pg; g.beginPath(); g.arc(px, py, pr, 0, 7); g.fill();
    g.strokeStyle = 'rgba(160,220,255,0.7)'; g.lineWidth = 4;
    g.beginPath(); g.ellipse(px, py, pr + 22, pr * 0.35, -0.3, 0, 7); g.stroke();
  });
}

function radarTexture() {
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#031207'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#22ff66'; g.lineWidth = 2;
    for (const r of [20, 36, 52]) { g.beginPath(); g.arc(w / 2, h / 2, r, 0, 7); g.stroke(); }
    g.beginPath(); g.moveTo(w / 2, h / 2); g.lineTo(w, 20); g.stroke();
    g.fillStyle = '#7dff9e';
    g.fillRect(80, 60, 5, 5); g.fillRect(40, 84, 4, 4); g.fillRect(60, 34, 4, 4);
  });
}

function elecTexture() {
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#100f04'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#eab308';
    for (let x = -h; x < w; x += 24) {
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 12, 0); g.lineTo(x + 12 - h * 0.3, 18); g.lineTo(x - h * 0.3, 18); g.fill();
    }
    g.strokeStyle = '#ffb02e'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(10, 50); g.lineTo(50, 50); g.lineTo(50, 90); g.lineTo(110, 90); g.stroke();
    g.fillStyle = '#ff5a2e'; g.fillRect(44, 44, 12, 12);
    g.fillStyle = '#39ff6a'; g.fillRect(90, 100, 10, 10); g.fillRect(104, 100, 10, 10);
  });
}

function medTexture() {
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#04121a'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#37f5ff'; g.lineWidth = 4; g.beginPath();
    g.moveTo(6, 80); g.lineTo(40, 80); g.lineTo(52, 40); g.lineTo(64, 100); g.lineTo(76, 60); g.lineTo(90, 80); g.lineTo(122, 80);
    g.stroke();
    g.fillStyle = '#37f5ff'; g.font = 'bold 20px sans-serif'; g.fillText('+', 8, 24);
  });
}

function reactorTexture() {
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#160903'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 4; i++) {
      g.fillStyle = i % 2 ? '#ff7a1a' : '#ffd23e';
      g.fillRect(14 + i * 28, 90 - (i * 17 + 20), 18, i * 17 + 20);
    }
    g.fillStyle = '#ff3b1a'; g.font = 'bold 18px sans-serif'; g.fillText('HOT', 14, 20);
  });
}

function shieldTexture() {
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#031a1a'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#37f5d4'; g.lineWidth = 2;
    for (let ix = 0; ix < 4; ix++) for (let iz = 0; iz < 4; iz++) {
      const x = 16 + ix * 32, y = 16 + iz * 32;
      g.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2 + Math.PI / 6;
        const px = x + Math.cos(a) * 12, py = y + Math.sin(a) * 12;
        if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
      }
      g.closePath(); g.stroke();
    }
    g.fillStyle = '#7dffd4'; g.fillRect(56, 56, 16, 16);
  });
}

function stencilTexture(text) {
  return canvasTex(256, 64, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = 'rgba(10,12,16,0.85)'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#c8cfda'; g.lineWidth = 3; g.strokeRect(3, 3, w - 6, h - 6);
    g.fillStyle = '#f2f5f9'; g.font = 'bold 30px sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, w / 2, h / 2 + 1);
  });
}

function makeLabel(text, x, y, z) {
  const tex = canvasTex(256, 64, (g, w, h) => {
    g.fillStyle = 'rgba(10,14,20,0.85)'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#c23b2e'; g.lineWidth = 4; g.strokeRect(3, 3, w - 6, h - 6);
    g.fillStyle = '#ffffff'; g.font = 'bold 30px sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, w / 2, h / 2 + 1);
  });
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true }));
  spr.scale.set(4, 1, 1);
  spr.position.set(x, y, z);
  shipGroup.add(spr);
}

//============================================================
// Sdílené materiály + geometrie (výkon)
//============================================================
function buildMats() {
  if (MATS) return MATS;
  const floorTex = floorTexture();
  floorTex.wrapS = floorTex.wrapT = THREE.RepeatWrapping;
  floorTex.repeat.set(12, 8);
  const wallTex = wallTexture();
  wallTex.wrapS = wallTex.wrapT = THREE.RepeatWrapping;
  wallTex.repeat.set(3, 1);
  const shieldTex = shieldTexture();
  MATS = {
    floor:    new THREE.MeshStandardMaterial({ map: floorTex, color: 0xbfc6d1, roughness: 0.4, metalness: 0.6 }),
    wallLow:  new THREE.MeshStandardMaterial({ color: 0x39424e, roughness: 0.5, metalness: 0.5 }),
    wallUp:   new THREE.MeshStandardMaterial({ map: wallTex, color: 0xd6dbe3, roughness: 0.6, metalness: 0.3 }),
    stripe:   new THREE.MeshStandardMaterial({ color: 0xc23b2e, roughness: 0.45, metalness: 0.2, emissive: 0x400000, emissiveIntensity: 0.5 }),
    base:     new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.8, metalness: 0.3 }),
    frame:    new THREE.MeshStandardMaterial({ color: 0x232a34, roughness: 0.5, metalness: 0.6 }),
    dark:     new THREE.MeshStandardMaterial({ color: 0x1c2128, roughness: 0.9, metalness: 0.3 }),
    vent:     new THREE.MeshStandardMaterial({ color: 0x14181d, roughness: 0.45, metalness: 0.8 }),
    grate:    new THREE.MeshStandardMaterial({ color: 0x9aa4b0, roughness: 0.35, metalness: 0.85 }),
    screw:    new THREE.MeshStandardMaterial({ color: 0x707a88, roughness: 0.3, metalness: 0.9 }),
    console_: new THREE.MeshStandardMaterial({ color: 0x222b36, roughness: 0.5, metalness: 0.6 }),
    // Nažloutlý okraj páčky u task terminálů (jako Empty Garbage v Among Us).
    leverEdge: new THREE.MeshStandardMaterial({ color: 0xdcc86e, roughness: 0.45, metalness: 0.4, emissive: 0x6b5a1e, emissiveIntensity: 0.5 }),
    bedWhite: new THREE.MeshStandardMaterial({ color: 0xdfe7ee, roughness: 0.8 }),
    bedRed:   new THREE.MeshStandardMaterial({ color: 0xc23b2e, roughness: 0.8 }),
    crate:    new THREE.MeshStandardMaterial({ color: 0x8a6b3d, roughness: 0.9 }),
    crate2:   new THREE.MeshStandardMaterial({ color: 0x5d6e7e, roughness: 0.9 }),
    reactor:  new THREE.MeshStandardMaterial({ color: 0x39424e, roughness: 0.35, metalness: 0.85 }),
    pipe:     new THREE.MeshStandardMaterial({ color: 0x6b7482, roughness: 0.4, metalness: 0.8 }),
    pipeHot:  new THREE.MeshStandardMaterial({ color: 0x7a4a2a, roughness: 0.5, metalness: 0.7 }),
    cableR:   new THREE.MeshStandardMaterial({ color: 0xa02318, roughness: 0.7 }),
    cableB:   new THREE.MeshStandardMaterial({ color: 0x1a4a8a, roughness: 0.7 }),
    cableY:   new THREE.MeshStandardMaterial({ color: 0xa08a1a, roughness: 0.7 }),
    guide:    new THREE.MeshStandardMaterial({ color: 0x062a33, emissive: 0x27e0ff, emissiveIntensity: 1.6 }),
    lampWhite:new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 1.0 }),
    lampRed:  new THREE.MeshStandardMaterial({ color: 0x330000, emissive: 0xff1a1a, emissiveIntensity: 1.5 }),
    panelA:   new THREE.MeshStandardMaterial({ color: 0x2e3a2f, emissive: 0x39ff6a, emissiveIntensity: 0.7 }),
    panelB:   new THREE.MeshStandardMaterial({ color: 0x3a2f2f, emissive: 0xffb02e, emissiveIntensity: 0.7 }),
    buttonRed:new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff2222, emissiveIntensity: 1.8 }),
    radar:    new THREE.MeshStandardMaterial({ map: radarTexture(), emissive: 0xffffff, emissiveMap: radarTexture(), emissiveIntensity: 1.0 }),
    elecScr:  new THREE.MeshStandardMaterial({ map: elecTexture(), emissive: 0xffffff, emissiveMap: elecTexture(), emissiveIntensity: 1.0 }),
    medScr:   new THREE.MeshStandardMaterial({ map: medTexture(), emissive: 0xffffff, emissiveMap: medTexture(), emissiveIntensity: 1.0 }),
    reactScr: new THREE.MeshStandardMaterial({ map: reactorTexture(), emissive: 0xffffff, emissiveMap: reactorTexture(), emissiveIntensity: 1.0 }),
    shieldScr:new THREE.MeshStandardMaterial({ map: shieldTex, emissive: 0xffffff, emissiveMap: shieldTex, emissiveIntensity: 1.0 }),
    coreOn:   new THREE.MeshStandardMaterial({ color: 0x0b2a3a, emissive: 0x37f5ff, emissiveIntensity: 2.0 }),
    spark:    new THREE.MeshStandardMaterial({ color: 0x332200, emissive: 0xffd23e, emissiveIntensity: 3.0 }),
    scanBar:  new THREE.MeshStandardMaterial({ color: 0x062a33, emissive: 0x37f5ff, emissiveIntensity: 2.2 }),
    cup:      new THREE.MeshStandardMaterial({ color: 0xe8e4da, roughness: 0.6 }),
    tray:     new THREE.MeshStandardMaterial({ color: 0x8a93a1, roughness: 0.4, metalness: 0.7 }),
  };
  // hvězdný výhled (map + emissiveMap = 2 plátna, sdílené v jednom matu)
  const sky = starTexture();
  MATS.view = new THREE.MeshStandardMaterial({ map: sky, emissive: 0xffffff, emissiveMap: sky, emissiveIntensity: 0.9, roughness: 0.4 });
  return MATS;
}

function disposeCaches() {
  for (const g of geoCache.values()) { try { g.dispose(); } catch (e) {} }
  geoCache.clear();
  if (MATS) { for (const k of Object.keys(MATS)) { const m = MATS[k]; try { if (m.map) m.map.dispose(); } catch (e) {} try { m.dispose(); } catch (e) {} } MATS = null; }
}

function GBox(w, h, d) {
  const k = 'b' + w + ',' + h + ',' + d;
  let g = geoCache.get(k);
  if (!g) { g = new THREE.BoxGeometry(w, h, d); geoCache.set(k, g); }
  return g;
}
function GCyl(rt, rb, h, s) {
  const k = 'c' + rt + ',' + rb + ',' + h + ',' + s;
  let g = geoCache.get(k);
  if (!g) { g = new THREE.CylinderGeometry(rt, rb, h, s || 16); geoCache.set(k, g); }
  return g;
}
function GSph(r, a, b) {
  const k = 's' + r + ',' + a + ',' + b;
  let g = geoCache.get(k);
  if (!g) { g = new THREE.SphereGeometry(r, a || 18, b || 14); geoCache.set(k, g); }
  return g;
}
function GCap(r, l) {
  const k = 'k' + r + ',' + l;
  let g = geoCache.get(k);
  if (!g) { g = new THREE.CapsuleGeometry(r, l, 4, 12); geoCache.set(k, g); }
  return g;
}

//============================================================
// Stavební pomocníci (interní)
//============================================================
function box(w, h, d, material, x, y, z, collide = true) {
  const m = new THREE.Mesh(GBox(w, h, d), material);
  m.position.set(x, y, z);
  if (collide) { m.castShadow = true; m.receiveShadow = true; }
  shipGroup.add(m);
  if (collide) {
    m.updateWorldMatrix(true, false);
    colliderBoxes.push(new THREE.Box3().setFromObject(m));
    colliderMeshes.push(m);
  }
  return m;
}

function deco(geo, material, x, y, z, ry = 0) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  if (ry) m.rotation.y = ry;
  shipGroup.add(m);
  return m;
}

// Dvoubarevná zeď (spodek kov + vršek panel + červený pruh).
// Kolize: jeden Box3 na celou výšku + oba díly jako raycast meshe.
function wall(x1, z1, x2, z2, M) {
  const t = 0.4, h = SHIP.wallH;
  const cx = (x1 + x2) / 2, cz = (z1 + z2) / 2;
  const len = Math.max(Math.abs(x2 - x1), Math.abs(z2 - z1));
  if (len < 0.05) return null;
  const alongX = Math.abs(x2 - x1) >= Math.abs(z2 - z1);
  const w = alongX ? len : t;
  const d = alongX ? t : len;
  const lowH = 1.2, upY0 = 1.2, upH = h - upY0 - 0.1;
  const low = new THREE.Mesh(GBox(w, lowH, d), M.wallLow);
  low.position.set(cx, lowH / 2, cz);
  low.castShadow = true; low.receiveShadow = true;
  shipGroup.add(low);
  const up = new THREE.Mesh(GBox(w, upH, d), M.wallUp);
  up.position.set(cx, upY0 + upH / 2, cz);
  up.castShadow = true;
  shipGroup.add(up);
  const stripe = new THREE.Mesh(GBox(alongX ? len : t + 0.06, 0.14, alongX ? t + 0.06 : len), M.stripe);
  stripe.position.set(cx, upY0 + 0.02, cz);
  shipGroup.add(stripe);
  colliderMeshes.push(low, up);
  colliderBoxes.push(new THREE.Box3(
    new THREE.Vector3(Math.min(x1, x2) - (alongX ? 0 : t / 2), 0, Math.min(z1, z2) - (alongX ? t / 2 : 0)),
    new THREE.Vector3(Math.max(x1, x2) + (alongX ? 0 : t / 2), h, Math.max(z1, z2) + (alongX ? t / 2 : 0))
  ));
  return up;
}

// Obálka místnosti se zárubněmi (sloupky kolizní, překlad vysoko bez kolize).
function roomShell(r, M) {
  const gaps = DOORS[r.name] || [];
  const segs = [];
  const mkX = (a, b, z) => ({ x1: a, z1: z, x2: b, z2: z });
  const mkZ = (a, b, x) => ({ x1: x, z1: a, x2: x, z2: b });
  function run(a, b, side, mk) {
    const gs = gaps.filter((g) => g.side === side).sort((p, q) => p.a - q.a);
    let cur = a;
    for (const g of gs) {
      if (g.a > cur + 0.05) segs.push(mk(cur, g.a));
      cur = Math.max(cur, g.b);
    }
    if (cur < b - 0.05) segs.push(mk(cur, b));
  }
  run(r.minX, r.maxX, 'N', (a, b) => mkX(a, b, r.minZ));
  run(r.minX, r.maxX, 'S', (a, b) => mkX(a, b, r.maxZ));
  run(r.minZ, r.maxZ, 'W', (a, b) => mkZ(a, b, r.minX));
  run(r.minZ, r.maxZ, 'E', (a, b) => mkZ(a, b, r.maxX));
  for (const s of segs) wall(s.x1, s.z1, s.x2, s.z2, M);
  for (const g of gaps) {
    const mid = (g.a + g.b) / 2;
    const alongX = (g.side === 'N' || g.side === 'S');
    const dx = alongX ? 0.85 : 0.16, dz = alongX ? 0.16 : 0.85;
    const fx = g.side === 'N' ? mid : g.side === 'S' ? mid : g.side === 'W' ? r.minX : r.maxX;
    const fz = g.side === 'N' ? r.minZ : g.side === 'S' ? r.maxZ : mid;
    box(0.28, 2.5, 0.28, M.frame, fx - dx, 1.25, fz - dz, true);
    box(0.28, 2.5, 0.28, M.frame, fx + dx, 1.25, fz + dz, true);
    deco(GBox(alongX ? 2.1 : 0.5, 0.5, alongX ? 0.5 : 2.1), M.frame, fx, 2.85, fz);
    deco(GBox(alongX ? 2.1 : 0.54, 0.1, alongX ? 0.54 : 2.1), M.stripe, fx, 2.56, fz);
  }
}

function guideStrip(x1, z1, x2, z2, M) {
  const len = Math.hypot(x2 - x1, z2 - z1);
  const m = deco(GBox(len, 0.03, 0.16), M.guide, (x1 + x2) / 2, LIFT + 0.035, (z1 + z2) / 2);
  m.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
  return m;
}

// Stropní rig (trámy + potrubí + kabely, y>=3.15, BEZ kolizí).
function ceilingRig(M) {
  for (const x of [-24, -16, -8, 0, 8, 16, 24]) {
    deco(GBox(0.32, 0.2, 40), M.frame, x, 3.32, 0);
  }
  for (const z of [-8, 8]) {
    const pipe = deco(GCyl(0.1, 0.1, 56, 12), M.pipe, 0, 3.26, z);
    pipe.rotation.z = Math.PI / 2;
  }
  const cable1 = deco(GCyl(0.05, 0.05, 56, 8), M.cableR, 0, 3.16, -0.7);
  cable1.rotation.z = Math.PI / 2;
  const cable2 = deco(GCyl(0.05, 0.05, 56, 8), M.cableB, 0, 3.16, 0.7);
  cable2.rotation.z = Math.PI / 2;
  for (const x of [-20, -4, 12]) {
    deco(GBox(0.26, 0.26, 17.5), M.dark, x, 3.27, 0);
  }
}

function addLight(scene, light) {
  scene.add(light);
  ownedLights.push(light);
  return light;
}

//============================================================
// Animace – vlastní interval (nepotřebuji cizí update smyčku)
//============================================================
function ensureAnimLoop() {
  if (animTimer) return;
  animTimer = setInterval(() => {
    animTickN++;
    const t = performance.now() / 1000;
    try {
      for (const m of anim.core) if (m) m.emissiveIntensity = 1.7 + Math.sin(t * 3.1) * 0.9;
      anim.screens.forEach((m, i) => { if (m) m.emissiveIntensity = (((animTickN >> 2) + i) % 2) ? 1.5 : 0.45; });
      anim.taskScreens.forEach((m, i) => { if (m) m.emissiveIntensity = 1.15 + Math.sin(t * 2.4 + i * 1.1) * 0.55; });
      if (anim.scanner) anim.scanner.position.y = 0.5 + (Math.sin(t * 1.7) * 0.5 + 0.5) * 1.3;
      const sparkOn = (animTickN % 6 === 0);
      if (anim.sparkLight) anim.sparkLight.intensity = sparkOn ? 14 : 2;
      if (anim.spark) anim.spark.visible = sparkOn;
      if (animTickN % 6 === 0) { try { drawAdmin(); } catch (e) {} } // admin displej ~1×/s
    } catch (e) {}
  }, 180);
}

//============================================================
// buildShip(scene) – idempotentní stavba (kontrakt NEMĚNNÝ)
//============================================================
export function buildShip(scene) {
  if (shipGroup) {
    scene.remove(shipGroup);
    shipGroup.traverse((o) => {
      if (o.geometry && !geoCached(o.geometry)) { try { o.geometry.dispose(); } catch (e) {} }
    });
    shipGroup = null;
  }
  for (const l of ownedLights) scene.remove(l);
  ownedLights = [];
  disposeCaches();
  for (const t of texList) { try { t.dispose(); } catch (e) {} }
  texList = [];
  colliderBoxes = [];
  colliderMeshes = [];
  wallGrid = null;
  mainLights = [];
  emergencyLights = [];
  emergencyFixtures = [];
  objLights = [];
  hemi = null;
  sun = null;
  anim.core = []; anim.screens = []; anim.taskScreens = [];
  anim.scanner = null; anim.spark = null; anim.sparkLight = null; anim.admin = null;
  objToken++;            // staré OBJ načítání zneplatni
  objState = 'idle';
  objModel = null;
  BOUNDS = { ...SHIP };  // hranice zpět na fallback, DAE je přepíše
  resetLiveToProcedural();

  sceneRef = scene;
  shipGroup = new THREE.Group();
  shipGroup.name = 'Ship';
  scene.add(shipGroup);

  // Nový mapReady slib pro tento start (ostatní role můžou awaitovat).
  window.Game.mapReady = new Promise((res) => { mapReadyResolve = res; });

  registerGame();
  ensureAnimLoop();
  applyBlackout();
  // OBJ asynchronně (bez await – main.js volá synchronně):
  // při úspěchu swap na model, při chybě HLÁSÍM + fallback s důvodem.
  loadObjModel(scene);
  return shipGroup;
}

// Vrátí gettery na procedurální data (pro start hry před DAE swapem).
function resetLiveToProcedural() {
  liveSpawns = SPAWN_DATA.map((s) => ({ x: s.x, z: s.z }));
  liveVents = VENT_DATA.map((v) => ({ x: v.x, z: v.z }));
  // USER_TASKS: [x, z, y, nx, ny, nz, id, name] – 29 questů od uživatele
  liveTasks = USER_TASKS.map((t) => ({
    id: t[6], name: t[7], room: 'OBJ', x: t[0], z: t[1],
  }));
  liveCams = CAM_DATA.map((c) => ({ ...c }));
}

//============================================================
// Procedurální loď 60x40 – POUZE fallback když OBJ selže.
// Volá jen failObj (viz níže), nikdy přímo ze startu.
//============================================================
function buildProcedural(scene) {
  const M = buildMats();
  const { minX, maxX, minZ, maxZ } = SHIP;
  const W = 60, D = 40;

  // --- Podlaha: tmavý kov s panely ---
  const floor = new THREE.Mesh(GBox(W, 0.2, D), M.floor);
  floor.position.set(0, -0.1 + LIFT, 0);
  floor.receiveShadow = true;
  shipGroup.add(floor);

  // --- Barevné podlahy + cedule ---
  for (const r of ROOMS) {
    const w = r.maxX - r.minX, d = r.maxZ - r.minZ;
    const overlay = new THREE.Mesh(
      GBox(w, 0.04, d),
      new THREE.MeshStandardMaterial({ color: r.color, roughness: 0.85, metalness: 0.25 })
    );
    overlay.position.set((r.minX + r.maxX) / 2, LIFT + 0.02, (r.minZ + r.maxZ) / 2);
    overlay.receiveShadow = true;
    shipGroup.add(overlay);
    makeLabel(r.name, (r.minX + r.maxX) / 2, 2.9, (r.minZ + r.maxZ) / 2);
  }

  // --- Vodící pásy (chodby) ---
  guideStrip(-26, -8, 26, -8, M);
  guideStrip(-20, 3, 20, 3, M);
  guideStrip(-15, -16, -15, 16, M);
  guideStrip(13, -16, 13, 8, M);
  guideStrip(-10, 8, 14, 8, M);

  // --- Vnější stěny ---
  wall(minX, minZ, maxX, minZ, M);
  wall(minX, maxZ, maxX, maxZ, M);
  wall(minX, minZ, minX, maxZ, M);
  wall(maxX, minZ, maxX, maxZ, M);

  // --- Místnosti se zárubněmi ---
  for (const r of ROOMS) roomShell(r, M);

  // --- Stropní rig ---
  ceilingRig(M);

  buildCafeteria(M);
  buildAdmin(M);
  buildStorage(M);
  buildElectrical(M);
  buildMedBay(M);
  buildReactor(M);
  buildNavigation(M);
  buildShields(M);
  buildEngine(M);
  buildSecurity(M);
  buildVents(M);
  buildTerminals(M);
  buildLights(scene, M);
  registerGame();
  applyBlackout();
}

// Registrace do window.Game (smlouva – NEMĚNNÁ).
// Volá buildShip (prázdné kolize OK) i fallback/DAE swap po naplnění.
function registerGame() {
  window.Game.colliders = colliderMeshes;
  window.Game.colliderBoxes = colliderBoxes;
  window.Game.rooms = ROOMS.map((r) => ({ ...r }));
  window.Game.mapDims = { ...SHIP };
  window.Game.camSpots = liveCams.map((c) => ({ ...c }));
  window.Game.spawnPoints = getSpawnPoints();
  window.Game.mapBounds = { ...BOUNDS }; // po DAE = skutečný bbox modelu
  window.Game.mapLoaded = false;
  window.Game.mapSuggested = null;
  window.Game.blackout = blackoutOn;

  window.Game.isBlocked = function (x, z, r = 0.4) {
    // 1) Mřížka stěn z OBJ (rev.7) – KAŽDÁ zeď + nábytek/bedny modelu,
    //    lookup buněk v disku r kolem bodu (žádné probíhání zdí).
    const g = wallGrid;
    if (g) {
      const i0 = Math.floor((x - r - g.ox) / g.cell);
      const i1 = Math.floor((x + r - g.ox) / g.cell);
      const j0 = Math.floor((z - r - g.oz) / g.cell);
      const j1 = Math.floor((z + r - g.oz) / g.cell);
      const im = Math.min(i1, g.w - 1), jm = Math.min(j1, g.h - 1);
      for (let j = Math.max(j0, 0); j <= jm; j++) {
        const row = j * g.w;
        for (let i = Math.max(i0, 0); i <= im; i++) {
          if (g.data[row + i]) return true;
        }
      }
    }
    // 2) Box3 – fallback loď, nábytek a top-30 meshů modelu.
    for (const b of colliderBoxes) {
      if (b.max.y < 0.25 || b.min.y > 1.6) continue;
      const cx = Math.max(b.min.x, Math.min(x, b.max.x));
      const cz = Math.max(b.min.z, Math.min(z, b.max.z));
      const dx = x - cx, dz = z - cz;
      if (dx * dx + dz * dz < r * r) return true;
    }
    if (x < BOUNDS.minX + 0.5 || x > BOUNDS.maxX - 0.5 || z < BOUNDS.minZ + 0.5 || z > BOUNDS.maxZ - 0.5) return true;
    return false;
  };

  window.Game.collide = function (pos, radius = 0.45) {
    const r = radius || 0.45;
    const y = (pos && typeof pos.y === 'number') ? pos.y : 0;
    const mk = (x, z) => new THREE.Vector3(x, y, z);
    if (!window.Game.isBlocked(pos.x, pos.z, r)) return mk(pos.x, pos.z);
    for (let ring = 0.1; ring <= 1.2; ring += 0.1) {
      for (let a = 0; a < 8; a++) {
        const ang = (a / 8) * Math.PI * 2;
        const x = pos.x + Math.cos(ang) * ring;
        const z = pos.z + Math.sin(ang) * ring;
        if (!window.Game.isBlocked(x, z, r)) return mk(x, z);
      }
    }
    return mk(pos.x, pos.z);
  };

  window.Game.roomAt = function (x, z) {
    if (objState === 'loaded') return roomAt(x, z); // OBJ mapa má vlastní místnosti
    for (const r of ROOMS) {
      if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) return r.name;
    }
    return 'Corridor';
  };
}

function geoCached(geo) {
  for (const g of geoCache.values()) if (g === geo) return true;
  return false;
}

//============================================================
// MÍSTNOSTI – kotvící TASK/VENT/SPAWN body zůstávají volné
//============================================================
function buildCafeteria(M) {
  // Emergency tlačítko uprostřed
  const ped = new THREE.Mesh(GCyl(0.45, 0.55, 1.0, 16), M.console_);
  ped.position.set(1, 0.5, -14.5);
  ped.castShadow = true;
  shipGroup.add(ped);
  ped.updateWorldMatrix(true, false);
  colliderBoxes.push(new THREE.Box3().setFromObject(ped));
  colliderMeshes.push(ped);
  deco(GSph(0.22, 14, 10), M.buttonRed, 1, 1.1, -14.5);
  const emTex = stencilTexture('EMERGENCY');
  deco(GBox(1.6, 0.4, 0.06), new THREE.MeshStandardMaterial({ map: emTex, emissive: 0xffffff, emissiveMap: emTex, emissiveIntensity: 0.4 }), 1, 2.2, -16.5);
  // stoly + lavice + drobnosti
  for (const [x, z] of [[-6, -15], [5, -16]]) {
    const table = new THREE.Mesh(GCyl(0.9, 0.9, 0.15, 20), M.console_);
    table.position.set(x, 0.85, z);
    table.castShadow = true;
    shipGroup.add(table);
    const leg = new THREE.Mesh(GCyl(0.12, 0.12, 0.85, 10), M.dark);
    leg.position.set(x, 0.42, z);
    shipGroup.add(leg);
    table.updateWorldMatrix(true, false);
    colliderBoxes.push(new THREE.Box3().setFromObject(table).expandByPoint(new THREE.Vector3(x, 0.1, z)));
    colliderMeshes.push(table);
    box(2.0, 0.45, 0.5, M.crate2, x, 0.22, z + 1.4);
    const cup = new THREE.Mesh(GCyl(0.07, 0.05, 0.16, 10), M.cup);
    cup.position.set(x + 0.3, 1.0, z - 0.2);
    shipGroup.add(cup);
    deco(GBox(0.4, 0.03, 0.3), M.tray, x - 0.2, 0.94, z + 0.3);
  }
  // O2 tanky u oxygen terminálu (7,-12)
  for (const [x, z] of [[8.6, -12.6], [8.6, -11.4]]) {
    const tank = new THREE.Mesh(GCap(0.32, 0.9), M.pipe);
    tank.position.set(x, 0.85, z);
    tank.castShadow = true;
    shipGroup.add(tank);
    tank.updateWorldMatrix(true, false);
    colliderBoxes.push(new THREE.Box3().setFromObject(tank));
    colliderMeshes.push(tank);
  }
}

function buildAdmin(M) {
  // admin stůl + mapa lodi + židle
  box(2.4, 1.0, 1.0, M.console_, -8, 0.5, -4);
  deco(GBox(2.0, 0.06, 0.8), M.radar, -8, 1.03, -4);
  for (const x of [-9, -7]) {
    const seat = new THREE.Mesh(GCap(0.32, 0.5), M.bedRed);
    seat.position.set(x, 0.6, -2.6);
    seat.castShadow = true;
    shipGroup.add(seat);
    seat.updateWorldMatrix(true, false);
    colliderBoxes.push(new THREE.Box3().setFromObject(seat));
    colliderMeshes.push(seat);
  }
  // skříňka se složkami
  box(0.6, 1.8, 1.6, M.frame, -13, 0.9, -2);
  for (let i = 0; i < 3; i++) {
    deco(GBox(0.5, 0.08, 1.4), M.dark, -13, 0.5 + i * 0.5, -2);
  }
}

function buildStorage(M) {
  const cratePos = [[3, -5.5, 1.2], [5.5, -5.8, 0.9], [9, -5.5, 1.4], [7, -3, 0.8], [10.5, -3, 0.7], [2, -2, 0.6]];
  cratePos.forEach(([x, z, s], i) => {
    box(s, s, s, i % 2 ? M.crate2 : M.crate, x, s / 2, z);
  });
  const cargoTex = stencilTexture('CARGO');
  const cargoMat = new THREE.MeshStandardMaterial({ map: cargoTex, emissive: 0xffffff, emissiveMap: cargoTex, emissiveIntensity: 0.25 });
  deco(GBox(0.9, 0.4, 0.04), cargoMat, 3, 0.75, -4.88);
  deco(GBox(1.0, 0.4, 0.04), cargoMat, 9, 0.9, -4.78);
  // palivové kanystry u fuel terminálu (4,-5)
  for (const [x, z] of [[2, -3.5], [2.8, -3.5]]) {
    const can = new THREE.Mesh(GCap(0.3, 0.7), M.pipeHot);
    can.position.set(x, 0.65, z);
    can.castShadow = true;
    shipGroup.add(can);
    can.updateWorldMatrix(true, false);
    colliderBoxes.push(new THREE.Box3().setFromObject(can));
    colliderMeshes.push(can);
  }
}

function buildElectrical(M) {
  // skříně podél západní stěny
  const cols = [M.panelA, M.panelB, M.panelA];
  [-5, -3, -1].forEach((z, i) => {
    box(0.8, 2.1, 1.4, M.console_, -27.3, 1.05, z);
    const strip = box(0.1, 1.7, 1.0, cols[i], -26.85, 1.05, z, false);
    strip.name = 'PanelStrip';
    deco(GBox(0.84, 0.1, 1.44), M.frame, -27.3, 2.15, z);
  });
  const warnTex = stencilTexture('⚡ 400V');
  deco(GBox(0.06, 0.5, 1.1), new THREE.MeshStandardMaterial({ map: warnTex, emissive: 0xffffff, emissiveMap: warnTex, emissiveIntensity: 0.5 }), -26.88, 1.5, 1.5);
  // kabelový buben + kabely na zemi
  const drum = new THREE.Mesh(GCyl(0.7, 0.7, 1.0, 20), M.crate2);
  drum.position.set(-20, 0.5, -5);
  drum.castShadow = true;
  shipGroup.add(drum);
  drum.updateWorldMatrix(true, false);
  colliderBoxes.push(new THREE.Box3().setFromObject(drum));
  colliderMeshes.push(drum);
  const runs = [
    [-25, -6, -21, -4.5, M.cableR],
    [-25, 0, -21, 1.5, M.cableY],
    [-24, -2, -19.5, -2.5, M.cableB],
  ];
  for (const [x1, z1, x2, z2, cm] of runs) {
    const len = Math.hypot(x2 - x1, z2 - z1);
    const c = deco(GCyl(0.05, 0.05, len, 8), cm, (x1 + x2) / 2, LIFT + 0.06, (z1 + z2) / 2);
    c.rotation.z = Math.PI / 2;
    c.rotation.y = -Math.atan2(z2 - z1, x2 - x1);
  }
  // jiskřící panel
  anim.sparkLight = addLight(sceneRef, new THREE.PointLight(0xffd23e, 2, 6, 2));
  anim.sparkLight.position.set(-26.5, 1.6, -2.5);
  anim.spark = deco(GSph(0.09, 10, 8), M.spark, -26.55, 1.6, -2.5);
  // regál s pojistkami
  box(0.5, 1.8, 2.2, M.frame, -19, 0.9, -6);
  for (let i = 0; i < 3; i++) {
    deco(GBox(0.4, 0.08, 2.0), M.dark, -19, 0.5 + i * 0.5, -6);
    deco(GBox(0.3, 0.22, 0.3), i % 2 ? M.panelA : M.panelB, -19, 0.65 + i * 0.5, -6.6);
  }
}

function buildMedBay(M) {
  for (const x of [-26, -23]) {
    box(1.2, 0.6, 2.6, M.console_, x, 0.3, 12);
    box(1.0, 0.25, 2.2, M.bedWhite, x, 0.72, 12, false);
    const pillow = new THREE.Mesh(GCap(0.22, 0.4), M.bedRed);
    pillow.rotation.x = Math.PI / 2;
    pillow.position.set(x, 0.9, 11.1);
    shipGroup.add(pillow);
    box(1.0, 0.08, 1.1, M.panelA, x, 0.88, 12.6, false);
  }
  // skener: stojny + oblouk + jezdící paprsek (scan task (-20,12) volný)
  box(0.3, 2.5, 0.3, M.console_, -21, 1.25, 11.2);
  box(0.3, 2.5, 0.3, M.console_, -21, 1.25, 12.8);
  deco(GBox(0.3, 0.3, 1.9), M.frame, -21, 2.6, 12);
  anim.scanner = deco(GBox(0.34, 0.1, 1.3), M.scanBar, -21, 1.0, 12);
  deco(GBox(0.5, 0.4, 0.06), M.medScr, -20.82, 1.6, 12, -Math.PI / 2);
  box(0.5, 0.9, 0.9, M.bedWhite, -27, 0.45, 6);
  const medTex = stencilTexture('MED+');
  deco(GBox(0.54, 0.3, 0.5), new THREE.MeshStandardMaterial({ map: medTex, emissive: 0xffffff, emissiveMap: medTex, emissiveIntensity: 0.4 }), -27, 0.95, 6);
}

function buildReactor(M) {
  const core = new THREE.Mesh(GCyl(1.5, 1.7, 2.8, 24), M.reactor);
  core.position.set(-23, 1.4, -14);
  core.castShadow = true;
  shipGroup.add(core);
  core.updateWorldMatrix(true, false);
  colliderBoxes.push(new THREE.Box3().setFromObject(core));
  colliderMeshes.push(core);
  for (const y of [0.5, 1.7, 2.6]) {
    const ring = new THREE.Mesh(GCyl(1.72, 1.72, 0.12, 24), M.frame);
    ring.position.set(-23, y, -14);
    shipGroup.add(ring);
  }
  const coreBall = new THREE.Mesh(GSph(0.55, 20, 16), M.coreOn);
  coreBall.position.set(-23, 3.0, -14);
  shipGroup.add(coreBall);
  anim.core.push(M.coreOn);
  for (const z of [-16, -12]) {
    const pipe = new THREE.Mesh(GCyl(0.25, 0.25, 6.0, 12), M.grate);
    pipe.rotation.z = Math.PI / 2;
    pipe.position.set(-23, 0.6, z);
    pipe.castShadow = true;
    shipGroup.add(pipe);
    pipe.updateWorldMatrix(true, false);
    colliderBoxes.push(new THREE.Box3().setFromObject(pipe));
    colliderMeshes.push(pipe);
    const valve = new THREE.Mesh(GCyl(0.12, 0.12, 0.3, 10), M.pipeHot);
    valve.position.set(-19.5, 0.85, z);
    shipGroup.add(valve);
  }
  box(0.6, 1.7, 1.0, M.console_, -18, 0.85, -17.5);
  deco(GBox(0.1, 0.7, 0.8), M.reactScr, -17.68, 1.15, -17.5, Math.PI / 2);
  for (let i = 0; i < 3; i++) {
    deco(GSph(0.07, 10, 8), i === 1 ? M.panelA : M.panelB, -17.65, 0.6, -17.8 + i * 0.3);
  }
}

function buildNavigation(M) {
  // hvězdný výhled na severní stěně + rám
  const view = deco(GBox(8.0, 2.2, 0.12), M.view, 18, 1.8, -18.9);
  view.name = 'BridgeScreen';
  deco(GBox(8.4, 0.18, 0.2), M.frame, 18, 3.0, -18.9);
  deco(GBox(8.4, 0.18, 0.2), M.frame, 18, 0.6, -18.9);
  // konzole s blikajícími obrazovkami
  box(1.6, 1.0, 0.8, M.console_, 15, 0.5, -13);
  box(1.6, 1.0, 0.8, M.console_, 19, 0.5, -13);
  const s1 = deco(GBox(1.2, 0.5, 0.06), M.radar.clone(), 15, 1.25, -13, Math.PI);
  const s2 = deco(GBox(1.2, 0.5, 0.06), M.elecScr.clone(), 19, 1.25, -13, Math.PI);
  anim.screens.push(s1.material, s2.material);
  for (let i = 0; i < 4; i++) {
    deco(GBox(0.16, 0.06, 0.16), i % 2 ? M.panelA : M.panelB, 14.5 + i * 0.4, 1.03, -13);
  }
  // navigační stůl
  box(1.4, 0.9, 1.0, M.console_, 21, 0.45, -16.5);
  deco(GBox(1.2, 0.06, 0.8), M.radar, 21, 0.93, -16.5);
}

function buildShields(M) {
  // generátory štítů + panely
  for (const x of [17, 21]) {
    const gen = new THREE.Mesh(GCyl(0.8, 0.9, 2.4, 18), M.reactor);
    gen.position.set(x, 1.2, -7);
    gen.castShadow = true;
    shipGroup.add(gen);
    gen.updateWorldMatrix(true, false);
    colliderBoxes.push(new THREE.Box3().setFromObject(gen));
    colliderMeshes.push(gen);
    const glow = new THREE.Mesh(GCyl(0.5, 0.5, 0.3, 18), M.scanBar);
    glow.position.set(x, 2.55, -7);
    shipGroup.add(glow);
  }
  box(1.8, 1.4, 0.6, M.console_, 23, 0.7, -1.5);
  const sh = deco(GBox(1.4, 0.7, 0.06), M.shieldScr.clone(), 23, 1.1, -1.75, Math.PI);
  anim.screens.push(sh.material);
}

function buildEngine(M) {
  // 2 mohutné motory + potrubí
  for (const x of [6, 12]) {
    const eng = new THREE.Mesh(GCyl(1.1, 1.3, 2.8, 20), M.pipe);
    eng.position.set(x, 1.4, 15);
    eng.castShadow = true;
    shipGroup.add(eng);
    eng.updateWorldMatrix(true, false);
    colliderBoxes.push(new THREE.Box3().setFromObject(eng));
    colliderMeshes.push(eng);
    const glow = new THREE.Mesh(GCyl(0.7, 0.7, 0.2, 20), M.panelB);
    glow.position.set(x, 2.9, 15);
    shipGroup.add(glow);
    const exhaust = new THREE.Mesh(GCyl(0.5, 0.7, 0.6, 16), M.dark);
    exhaust.position.set(x, 0.3, 15);
    shipGroup.add(exhaust);
  }
  const pipe = deco(GCyl(0.2, 0.2, 10, 12), M.pipeHot, 9, 2.6, 17.5);
  pipe.rotation.z = Math.PI / 2;
  box(0.8, 1.5, 0.8, M.console_, 14.5, 0.75, 12.5);
  deco(GBox(0.6, 0.5, 0.06), M.reactScr, 14.5, 1.1, 12.1, Math.PI);
}

function buildSecurity(M) {
  // stěna monitorů + stůl + židle (cams task (-4,15) volný)
  box(4.5, 1.0, 0.8, M.console_, -7, 0.5, 16.5);
  const monPos = [[-9, M.radar], [-7, M.elecScr], [-5, M.medScr]];
  for (const [x, sm] of monPos) {
    const s = deco(GBox(1.1, 0.6, 0.08), sm.clone(), x, 1.7, 17.9, 0);
    anim.screens.push(s.material);
    deco(GBox(1.2, 0.08, 0.1), M.frame, x, 1.35, 17.9);
  }
  const chair = new THREE.Mesh(GCap(0.32, 0.5), M.bedRed);
  chair.position.set(-7, 0.6, 15.2);
  chair.castShadow = true;
  shipGroup.add(chair);
  chair.updateWorldMatrix(true, false);
  colliderBoxes.push(new THREE.Box3().setFromObject(chair));
  colliderMeshes.push(chair);
  box(0.6, 1.6, 0.6, M.frame, -11, 0.8, 18);
}

// Venty: šedý plát na podlaze + vizuální propojení mezi sousedními venty
// (aby bylo vidět kam venty vedou). Vytváří se i propojovací čáry.
function buildVents(M, list) {
  const vents = list || VENT_DATA;
  // Nejprve všechny venty – aby čáry mohly odkazovat na hotové meshe
  const ventMeshes = [];
  for (const v of vents) {
    const base = new THREE.Mesh(GCyl(0.9, 1.0, 0.25, 20), M.vent);
    base.position.set(v.x, LIFT + 0.125, v.z);
    base.receiveShadow = true;
    shipGroup.add(base);
    ventMeshes.push(base);
    // Šedý plát kolem ventu (viditelný vstup)
    deco(GBox(2.0, 0.06, 2.0), M.frame, v.x, LIFT + 0.03, v.z);
    for (let i = -1; i <= 1; i++) {
      deco(GBox(1.5, 0.06, 0.12), M.grate, v.x, LIFT + 0.27, v.z + i * 0.3);
    }
    for (const [sx, sz] of [[-0.85, -0.85], [0.85, -0.85], [-0.85, 0.85], [0.85, 0.85]]) {
      deco(GCyl(0.05, 0.05, 0.05, 8), M.screw, v.x + sx, LIFT + 0.07, v.z + sz);
    }
  }
  // Spojení ventů se NEKRESLÍ – posádka nemá vidět, kam která díra vede.
}

// Admin stůl – displej s živou obsazeností zón (kompas 3×3) + tečky hráčů.
// Zóny: řádek 0 = sever (minZ). Mrtví se nepočítají.
const ADMIN_ZONES = ['SZ', 'S', 'SV', 'Z', 'STŘED', 'V', 'JZ', 'J', 'JV'];
function zoneOf(x, z, bb) {
  const W = bb.maxX - bb.minX, D = bb.maxZ - bb.minZ;
  let cx = Math.floor(3 * (x - bb.minX) / (W || 1));
  let cz = Math.floor(3 * (z - bb.minZ) / (D || 1));
  if (cx < 0) cx = 0;
  if (cx > 2) cx = 2;
  if (cz < 0) cz = 0;
  if (cz > 2) cz = 2;
  return cz * 3 + cx;
}
function playerXZ(p) {
  try {
    if (p && p.position && typeof p.position.x === 'number') return [p.position.x, p.position.z || 0];
    if (p && p.mesh && p.mesh.position && typeof p.mesh.position.x === 'number') {
      return [p.mesh.position.x, p.mesh.position.z || 0];
    }
    if (p && typeof p.x === 'number') return [p.x, p.z || 0];
  } catch (e) {}
  return null;
}
function playerDead(p) {
  try {
    if (!p) return true;
    if (p.alive === false || p.dead === true || p.isDead === true) return true;
  } catch (e) {}
  return false;
}
function buildAdminScreen(M, x, z, yaw) {
  const dx = Math.sin(yaw), dz = Math.cos(yaw);
  deco(GBox(0.18, 1.0, 0.18), M.frame, x - dx * 0.1, 0.5, z - dz * 0.1, yaw);
  deco(GBox(2.3, 1.4, 0.12), M.console_, x, 1.5, z, yaw);
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 288;
  const ctx = cv.getContext('2d');
  const tex = new THREE.CanvasTexture(cv);
  const scr = new THREE.Mesh(new THREE.PlaneGeometry(2.1, 1.18),
    new THREE.MeshBasicMaterial({ map: tex }));
  scr.position.set(x + dx * 0.07, 1.5, z + dz * 0.07);
  scr.rotation.y = yaw;
  shipGroup.add(scr);
  anim.admin = { cv: cv, ctx: ctx, tex: tex };
  drawAdmin();
}
function drawAdmin() {
  const A = anim.admin;
  if (!A || !A.ctx) return;
  const g = A.ctx, W = 512, H = 288;
  const bb = (window.Game && (window.Game.mapBounds || window.Game.mapDims)) || null;
  const counts = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const dots = [];
  try {
    const ps = (window.Game && window.Game.players) || [];
    for (const p of ps) {
      if (playerDead(p)) continue;
      const xz = playerXZ(p);
      if (!xz) continue;
      if (bb) counts[zoneOf(xz[0], xz[1], bb)]++;
      dots.push(xz);
    }
  } catch (e) {}
  g.fillStyle = '#06121a';
  g.fillRect(0, 0, W, H);
  g.strokeStyle = '#22d3ee';
  g.lineWidth = 4;
  g.strokeRect(4, 4, W - 8, H - 8);
  g.fillStyle = '#7fd4ff';
  g.font = 'bold 26px monospace';
  g.textAlign = 'center';
  g.fillText('ADMIN – OBSAZENOST', W / 2, 36);
  const gx = 30, gy = 56, cw = (W - 60) / 3, ch = 56;
  g.font = 'bold 20px monospace';
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const i = r * 3 + c;
      const x0 = gx + c * cw, y0 = gy + r * ch;
      if (counts[i] > 0) g.fillStyle = '#0e3a2a';
      else g.fillStyle = '#0a1620';
      g.fillRect(x0 + 2, y0 + 2, cw - 4, ch - 4);
      g.strokeStyle = '#1e3a4a';
      g.lineWidth = 2;
      g.strokeRect(x0 + 2, y0 + 2, cw - 4, ch - 4);
      if (counts[i] > 0) g.fillStyle = '#4ade80';
      else g.fillStyle = '#3a4a5a';
      g.fillText(ADMIN_ZONES[i] + ': ' + counts[i], x0 + cw / 2, y0 + 36);
    }
  }
  if (bb) {
    const bw = bb.maxX - bb.minX, bd = bb.maxZ - bb.minZ;
    g.fillStyle = '#22d3ee';
    for (const d of dots) {
      let px = gx + ((d[0] - bb.minX) / (bw || 1)) * (W - 60);
      let py = gy + ((d[1] - bb.minZ) / (bd || 1)) * (ch * 3);
      if (px < gx + 6) px = gx + 6;
      if (px > W - gx - 6) px = W - gx - 6;
      if (py < gy + 6) py = gy + 6;
      if (py > gy + ch * 3 - 6) py = gy + ch * 3 - 6;
      g.beginPath();
      g.arc(px, py, 5, 0, 7);
      g.fill();
    }
  }
  let total = 0;
  for (const n of counts) total += n;
  g.fillStyle = '#8b93a7';
  g.font = 'bold 20px monospace';
  g.fillText('CELKEM: ' + total, W / 2, 262);
  A.tex.needsUpdate = true;
}

// Panel opravy světel na zdi (žlutý) + červená lampička.
function buildLightsPanel(M, x, y, z, yaw) {
  const dx = Math.sin(yaw), dz = Math.cos(yaw);
  deco(GBox(1.2, 1.5, 0.14), M.frame, x + dx * 0.08, y, z + dz * 0.08, yaw);
  const warnMat = new THREE.MeshStandardMaterial({
    color: 0x3a2f2f, emissive: 0xffb02e, emissiveIntensity: 0.9,
  });
  deco(GBox(1.0, 1.1, 0.04), warnMat, x + dx * 0.16, y, z + dz * 0.16, yaw);
  anim.taskScreens.push(warnMat);
  const lamp = deco(GBox(1.1, 0.12, 0.12), M.buttonRed, x + dx * 0.1, y + 0.85, z + dz * 0.1, yaw);
  lamp.name = 'Task_lights';
}

// Task terminály: podlahový sloupek nebo nástěnný panel (td.wall + td.yaw).
// BEZ ikonové cedule – místo ní nažloutlý rám a páčka jako interakční bod
// (styl Empty Garbage z Among Us). Páčka = rameno + nažloutlý konec.
function buildTerminals(M, list) {
  for (const td of list || TASK_DATA) {
    const yaw = (td && typeof td.yaw === 'number') ? td.yaw : 0;
    if (td && td.wall) {
      // Panel na zdi/stroji z markeru – kousek před plochou, čelem ke hráči.
      const w = td.wall;
      const dx = Math.sin(yaw), dz = Math.cos(yaw);
      deco(GBox(1.0, 0.7, 0.12), M.console_, w.x + dx * 0.07, w.y, w.z + dz * 0.07, yaw);
      // Nažloutlý rám + tmavá plocha (místo ikonové obrazovky).
      deco(GBox(0.56, 0.6, 0.04), M.leverEdge, w.x + dx * 0.14, w.y, w.z + dz * 0.14, yaw);
      deco(GBox(0.46, 0.5, 0.06), M.console_, w.x + dx * 0.16, w.y, w.z + dz * 0.16, yaw);
      // Páčka: rameno + nažloutlý konec (interakční bod).
      deco(GBox(0.09, 0.09, 0.24), M.frame, w.x + dx * 0.28, w.y - 0.06, w.z + dz * 0.28, yaw);
      deco(GBox(0.12, 0.12, 0.06), M.leverEdge, w.x + dx * 0.42, w.y - 0.06, w.z + dz * 0.42, yaw);
      const lamp = deco(GBox(0.9, 0.1, 0.1), M.panelB, w.x + dx * 0.09, w.y + 0.44, w.z + dz * 0.09, yaw);
      lamp.name = 'Task_' + td.id;
      lamp.visible = false; // červená lampička skryta – impostor nesmí vidět kde je task
      continue;
    }
    box(0.34, 1.2, 0.34, M.console_, td.x, 0.6, td.z);
    deco(GBox(0.4, 0.08, 0.4), M.frame, td.x, 1.24, td.z, yaw);
    const ox = Math.sin(yaw) * 0.2, oz = Math.cos(yaw) * 0.2;
    // Nažloutlý rám + tmavá plocha (místo ikonové obrazovky).
    deco(GBox(0.5, 0.46, 0.04), M.leverEdge, td.x + ox, 0.95, td.z + oz, yaw);
    deco(GBox(0.42, 0.38, 0.05), M.console_, td.x + ox * 1.1, 0.95, td.z + oz * 1.1, yaw);
    // Páčka: rameno + nažloutlý konec (interakční bod).
    deco(GBox(0.08, 0.08, 0.2), M.frame, td.x + ox * 1.7, 0.9, td.z + oz * 1.7, yaw);
    deco(GBox(0.11, 0.11, 0.05), M.leverEdge, td.x + ox * 2.3, 0.9, td.z + oz * 2.3, yaw);
    const lamp = box(0.3, 0.12, 0.3, M.panelB, td.x, 1.34, td.z, false);
    lamp.name = 'Task_' + td.id;
    lamp.visible = false; // červená lampička skryta – impostor nesmí vidět kde je task
  }
}

// Světla: teplá hlavní do každé místnosti + chodeb, červené nouzové.
// area = { mains: [[x,z]...], emergs: [[x,z]...], k: škála mapy }
// pro OBJ mapu (k = OBJ_FIT_W/60 = 1.5 -> výška světel ×1.5,
// intenzita ×k² aby jas na podlaze zůstal stejný, dosvit ×k),
// jinak pevné body procedurální lodi (k = 1).
function buildLights(scene, M, area) {
  const k = (area && area.k) || 1;
  lightK = k;
  addLight(scene, new THREE.AmbientLight(0xffffff, 0.15));
  hemi = new THREE.HemisphereLight(0xdfeaff, 0x223344, 0.9);
  addLight(scene, hemi);
  sun = new THREE.DirectionalLight(0xffffff, 0.55);
  sun.position.set(10 * k, 18 * k, 8 * k);
  addLight(scene, sun);

  const mainSpots = (area && area.mains) || [
    [-22, -14], [1, -14], [18, -15], [-23, -2], [-8, -4], [6, -4],
    [19, -4], [-23, 10], [-7, 15], [9, 15],
    [0, -8], [0, 5], [-15, 5], [13, -5],
  ];
  for (const [x, z] of mainSpots) {
    const p = new THREE.PointLight(0xfff2d9, 30 * k * k, 24 * k, 1.8);
    p.position.set(x, 3.0 * k, z);
    addLight(scene, p);
    mainLights.push(p);
    deco(GBox(0.7, 0.12, 0.7), M.frame, x, 3.36 * k, z);
    deco(GBox(0.5, 0.06, 0.5), M.lampWhite, x, 3.29 * k, z);
  }

  const emergSpots = (area && area.emergs) || [[1, -14], [-22, -14], [9, 15], [-23, -2], [-7, 15], [0, 5]];
  for (const [x, z] of emergSpots) {
    const p = new THREE.PointLight(0xff1a1a, 3 * k * k, 22 * k, 1.8);
    p.position.set(x, 2.9 * k, z);
    addLight(scene, p);
    emergencyLights.push(p);
    const fix = new THREE.Mesh(GBox(0.6, 0.15, 0.3), M.lampRed.clone());
    fix.position.set(x, 3.3 * k, z);
    shipGroup.add(fix);
    emergencyFixtures.push(fix);
  }
}

//============================================================
// setBlackout(on) – podpis NEMĚNNÝ; navíc mlha/tma scény.
//============================================================
export function setBlackout(on) {
  blackoutOn = !!on;
  window.Game.blackout = blackoutOn;
  applyBlackout();
}

function applyBlackout() {
  if (hemi) hemi.intensity = blackoutOn ? 0.06 : 0.9;
  if (sun) sun.visible = !blackoutOn;
  for (const l of mainLights) l.visible = !blackoutOn;
  for (const l of emergencyLights) l.intensity = blackoutOn ? 14 * lightK * lightK : 3 * lightK * lightK;
  // Světla z OBJ modelu (blackout je zhasne, nouzová zůstanou).
  for (const l of objLights) { try { l.visible = !blackoutOn; } catch (e) {} }
  for (const f of emergencyFixtures) {
    if (f.material && 'emissiveIntensity' in f.material) {
      f.material.emissiveIntensity = blackoutOn ? 3.0 : 1.0;
    }
  }
  try {
    if (sceneRef && sceneRef.fog) {
      const k = lightK || 1; // mlha škáluje s mapou (1.5 při +50 %)
      sceneRef.fog.color.setHex(blackoutOn ? 0x000000 : 0x04050a);
      sceneRef.fog.near = blackoutOn ? 5 * k : 20 * k;
      sceneRef.fog.far = blackoutOn ? 38 * k : 90 * k;
    }
  } catch (e) {}
}

//============================================================
// Gettery – NOVÁ data, STARÝ tvar (po DAE swapu body z modelu).
//============================================================
export function getSpawnPoints() {
  if (!liveSpawns.length) resetLiveToProcedural();
  return liveSpawns.map((s) => new THREE.Vector3(s.x, 0, s.z));
}

export function getVentPositions() {
  if (!liveVents.length) resetLiveToProcedural();
  return liveVents.map((v) => new THREE.Vector3(v.x, 0.3, v.z));
}

export function getTaskPositions() {
  if (!liveTasks.length) resetLiveToProcedural();
  return liveTasks.map((t) => ({
    id: t.id,
    name: t.name,
    room: t.room,
    position: new THREE.Vector3(t.x, 1.2, t.z),
  }));
}

//============================================================
// OBJ MODEL (rev.6) – natvrdo z 'assets/mapa/model.obj' + .mtl.
// Nejdřív MTLLoader (setPath assets/mapa/), pak OBJLoader;
// textury si MTL dotáhne sám z textures/ (cesty neměním).
// Postup: HEAD kontrola (404/CORS → HLÁSÍM + toast, žádný tichý
// fallback) → MTL → OBJ → Y-up natvrdo (pojistná rotace jen když
// by soubor ještě ležel jako starý Z-up) → integrace
// (stará scéna pryč, model+kolize/dims/camSpots/body NOVÉ z modelu).
// Spouštět jen přes http://localhost (Live Server) – přes file://
// se OBJ kvůli CORS nenačte a spadne to do fallbacku s hláškou.
// Hráč/boti čtou jen Game.isBlocked/collide/roomAt/colliders +
// gettry, takže se přizpůsobí sami.
//============================================================
// Hlasitá chyba do hry (ne jen konzole): UI.toast → Game.showToast → #msg-toast.
function mapToast(msg, ms) {
  try {
    if (window.UI && typeof window.UI.toast === 'function') { window.UI.toast(msg, ms || 6000); return; }
  } catch (e) { /* dál */ }
  try {
    if (typeof window.Game.showToast === 'function') { window.Game.showToast(msg, ms || 6000); return; }
  } catch (e) { /* dál */ }
  try {
    const el = document.getElementById('msg-toast');
    if (el) {
      el.textContent = msg;
      el.classList.remove('hidden');
      clearTimeout(el._t);
      el._t = setTimeout(() => el.classList.add('hidden'), ms || 6000);
      return;
    }
  } catch (e) { /* dál */ }
  console.warn('[map]', msg);
}

// HEAD kontrola souboru + klasifikace chyby (404 vs CORS/file:// vs timeout).
// Spouštět jen přes http://localhost (Live Server) – přes file:// fetch selže.
async function checkObjReachable() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(OBJ_BASE + 'model.obj', { method: 'HEAD', signal: ctrl.signal });
    console.log('[map] HEAD ' + OBJ_URL + ' -> HTTP ' + res.status);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return true;
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (/abort/i.test(msg)) throw new Error('timeout (HEAD ' + OBJ_URL + ')');
    if (/HTTP \d+/.test(msg)) throw e;
    throw new Error('CORS/file:// nebo offline (' + OBJ_URL + '): ' + msg);
  } finally {
    clearTimeout(timer);
  }
}

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, rej) => setTimeout(() => rej(new Error('timeout ' + ms + 'ms (' + label + ')')), ms)),
  ]);
}

// MTLLoader + OBJLoader (three@0.160.0, statický import z importmapu).
// Nejdřív MTL (setPath assets/mapa/ – textury si dotáhne z textures/),
// pak OBJ geometrie. Chyba = HLÁSÍM + toast, pak teprve fallback.
function loadObjModel(scene) {
  const token = ++objToken;
  objState = 'loading';
  window.Game.mapLoaded = 'loading';
  (async () => {
    // 1) Dostupnost – 404/CORS hlásím NAHLAS (žádný tichý fallback).
    try {
      await checkObjReachable();
    } catch (e) {
      return failObj(scene, token, (e && e.message) || e);
    }
    // 2) MTL (materiály + textury), pak OBJ (77k v / 91k f).
    let model = null;
    try {
      const mtlLoader = new MTLLoader();
      mtlLoader.setPath(OBJ_BASE);
      const materials = await withTimeout(mtlLoader.loadAsync(OBJ_MTL_URL), OBJ_TIMEOUT, 'MTL');
      try { materials.preload(); } catch (e) {}
      const objLoader = new OBJLoader();
      objLoader.setPath(OBJ_BASE);
      objLoader.setMaterials(materials);
      model = await withTimeout(objLoader.loadAsync('model.obj'), OBJ_TIMEOUT, 'OBJ');
      console.log('[map] OBJ ok: model.obj + model.mtl (textury z textures/ si dotáhl MTL)');
    } catch (e) {
      return failObj(scene, token, 'MTL/OBJ load: ' + ((e && e.message) || e));
    }
    if (!model) return failObj(scene, token, 'prázdný OBJ model');
    if (token !== objToken) return; // mezitím rebuild – ignoruj
    try {
      await mapDataPromise;
      integrateObjModel(scene, model, token);
    } catch (e) {
      failObj(scene, token, 'integrace: ' + ((e && e.message) || e));
    }
  })().catch((e) => failObj(scene, token, 'neočekávaně: ' + ((e && e.message) || e)));
  return window.Game.mapReady;
}

// Společný pád: důvod do konzole + HLASITÝ toast + procedurální fallback.
// Přes file:// se OBJ kvůli CORS nenačte – toast to řekne narovinu.
function failObj(scene, token, reason) {
  if (token !== objToken) return 'stale';
  objState = 'failed';
  window.Game.mapLoaded = 'fallback:' + reason;
  const is404 = /HTTP 404/.test(reason);
  const isFile = /file:\/\/|CORS/i.test(reason);
  console.error('[map] ' + (is404 ? 'CHYBÍ' : 'OBJ selhalo') + ' ' + OBJ_URL + ' (' + reason + ') – stavím procedurální fallback.');
  mapToast((is404 ? '⚠ CHYBÍ assets/mapa/model.obj (404)' : '⚠ Mapa OBJ selhala (' + reason + ')') +
    ' – hraju procedurální loď.' + (isFile ? ' Spusť přes http://localhost (Live Server), file:// OBJ nenačte.' : ''), 9000);
  try {
    buildProcedural(scene);
  } catch (e) {
    console.warn('[map] fallback selhal:', e);
    if (mapReadyResolve) { mapReadyResolve('failed'); mapReadyResolve = null; }
    return 'failed';
  }
  if (mapReadyResolve) { mapReadyResolve('procedural'); mapReadyResolve = null; }
  return 'procedural';
}

// Úklid jednoho objektu scény (geometrie + materiály) – pojmenovaná funkce,
// aby traverse callback neležel ve smyčce (JSHint W083).
function disposeShipObject(o) {
  if (o.geometry && !geoCached(o.geometry)) { try { o.geometry.dispose(); } catch (e) {} }
  // DAE materiály/textury nejsou v MATS cache – uklidit také.
  const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
  for (const m of mats) {
    try { if (m.map) m.map.dispose(); } catch (e) {}
    try { if (m.emissiveMap && m.emissiveMap !== m.map) m.emissiveMap.dispose(); } catch (e) {}
    try { if (!o.geometry || !geoCached(o.geometry)) m.dispose?.(); } catch (e) {}
  }
}

function clearShipGroup() {
  if (!shipGroup) return;
  const kids = shipGroup.children.slice();
  for (const k of kids) {
    shipGroup.remove(k);
    try {
      k.traverse(disposeShipObject);
    } catch (e) {}
  }
}

function integrateObjModel(scene, model, token) {
  if (!model) throw new Error('prázdný OBJ');
  if (token !== objToken) return; // mezitím rebuild – ignoruj
  // --- Osa nahoru: nový konvertor (skp_dae_to_obj.py) už dává Y-up ---
  // (z_up_to_y_up přímo v konvertoru) → žádná rotace. Pojistka pro starý
  // Z-up soubor: když "výška" (Y) převyšuje hloubku (Z), model leží na
  // boku → rotateX(-PI/2). Náš model: Y=6.3 m < Z=29.7 m → neotočí se.
  if (typeof model.rotateX === 'function') {
    const pre = new THREE.Box3().setFromObject(model);
    const preS = pre.getSize(new THREE.Vector3());
    if (preS.y > preS.z) {
      console.log('[map] detekován Z-up OBJ (Y ' + preS.y.toFixed(1) + ' m > Z ' +
        preS.z.toFixed(1) + ' m) → rotateX(-PI/2) na Y-up');
      model.rotateX(-Math.PI / 2);
    }
  }
  model.updateWorldMatrix(true, true);
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  if (!isFinite(size.x + size.y + size.z) || Math.max(size.x, size.y, size.z) <= 0.001) {
    throw new Error('degenerovaný bbox');
  }
  // --- Uniformní škála na šířku OBJ_FIT_W (90 m = +50 %) + vystředění X/Z ---
  // Model je v metrech. POZOR: NEzarovnávat Y podle box.min.y! Model má
  // kromě interiéru i spodek/trup lodi, který sahá o ~3.7 m NÍŽ než
  // skutečná podlaha -- box.min.y je spodek trupu, ne podlaha.
  // Skutečná podlaha je přesně na lokální Y=0 (tak, jak ji autor
  // postavil v SketchUpu; konvertor to 1:1 zachovává) -> Y se
  // NEPOSOUVÁ, jen X/Z se vycentrují.
  const s = OBJ_FIT_W / Math.max(size.x, size.z, 0.001);
  const c = box.getCenter(new THREE.Vector3());
  model.scale.multiplyScalar(s);
  model.position.set(-c.x * s, 0, -c.z * s);
  model.updateWorldMatrix(true, true);
  const fb = new THREE.Box3().setFromObject(model);
  const fs = fb.getSize(new THREE.Vector3());
  let meshCount = 0;
  model.traverse((o) => { if (o && o.isMesh) meshCount++; });
  if (Math.max(fs.x, fs.z) > 200 || Math.max(fs.x, fs.z) < 5) {
    console.warn('[map] POZOR: půdorys po škálování ' + fs.x.toFixed(1) + 'x' + fs.z.toFixed(1) +
      ' m – model nemá měřítko lodi? Hraju dál.');
  }
  if (fs.y > 8 * (OBJ_FIT_W / 60)) console.warn('[map] POZOR: výška modelu ' + fs.y.toFixed(1) + ' m (vícepatro?) – hraju dál.');

  // --- Staré pryč ÚPLNĚ (procedurální tu nikdy nebyla – jen pro jistotu) ---
  clearShipGroup();
  colliderBoxes = [];
  colliderMeshes = [];
  wallGrid = null;
  mainLights = [];
  emergencyLights = [];
  emergencyFixtures = [];
  objLights = [];
  for (const l of ownedLights) { try { scene.remove(l); } catch (e) {} }
  ownedLights = [];
  hemi = null;
  sun = null;
  anim.core = []; anim.screens = []; anim.taskScreens = [];
  anim.scanner = null; anim.spark = null; anim.sparkLight = null; anim.admin = null;

  model.traverse((o) => {
    if (o && o.isMesh) { o.receiveShadow = true; o.castShadow = true; }
    if (o && (o.isPointLight || o.isSpotLight || o.isDirectionalLight)) objLights.push(o);
  });
  shipGroup.add(model);
  objModel = model;

  // --- Kolize z největších částí modelu (cca 20–30 Box3) + mřížka stěn ---
  buildObjColliders(model);
  buildWallGrid(model);

  // --- Hranice + registrace (stejný tvar jako fallback) ---
  BOUNDS = { minX: fb.min.x, maxX: fb.max.x, minZ: fb.min.z, maxZ: fb.max.z, wallH: SHIP.wallH };
  window.Game.mapBounds = { ...BOUNDS };
  window.Game.mapDims = { ...BOUNDS };
  window.Game.colliders = colliderMeshes;
  window.Game.colliderBoxes = colliderBoxes;
  objState = 'loaded';
  window.Game.mapLoaded = 'loaded';

  // --- Světla (Ambient+Hemisphere+Pointy+červené nouzové pro setBlackout) ---
  const M = buildMats();
  buildLights(scene, M, {
    k: OBJ_FIT_W / 60,               // škála mapy (1.5 při +50 %)
    mains: gridSpots(fb, 3, 3),
    emergs: [
      [fb.min.x + 2, fb.min.z + 2], [fb.max.x - 2, fb.min.z + 2],
      [fb.min.x + 2, fb.max.z - 2], [fb.max.x - 2, fb.max.z - 2],
    ],
  });

  // --- Venty + terminály na NOVÝCH bodech z modelu ---
  resetLiveToModel(fb);
  buildVents(M, liveVents);
  // Úkoly jsou PŘÍMO na objektech modelu (konzole, stroje) – žádné
  // přidané cedule/terminály, aby zrádce neviděl, kde se co plní.
  // --- Jídelna: stoly + tlačítko nouzové schůzky ---
  buildObjCafeteria(M);
  // --- Admin stůl (displej obsazenosti) + panel opravy světel z markeru ---
  const acx = (fb.min.x + fb.max.x) / 2, acz = (fb.min.z + fb.max.z) / 2;
  buildAdminScreen(M, ADMIN_SPOT.x, ADMIN_SPOT.z,
    Math.atan2(acx - ADMIN_SPOT.x, acz - ADMIN_SPOT.z));
  buildLightsPanel(M, LIGHTS_SPOT.x, LIGHTS_SPOT.y, LIGHTS_SPOT.z, 0);
  applyBlackout();

  // --- Report do konzole (body K TÉTO mapě + bbox/scale/meshe) ---
  logObjReport(fb, fs, s, meshCount);
  mapToast('Mapa: vlastní OBJ model (' + Math.round(fs.x) + '×' + Math.round(fs.z) + ' m, ' + meshCount + ' meshů).', 3500);
  if (mapReadyResolve) { mapReadyResolve('obj'); mapReadyResolve = null; }
}

// Propojení ventů se počítá z jejich polohy v modelu: každý vent vede
// k nejbližším sousedům (max 2, do VENT_LINK_MAX m), spojení jsou oboustranná.
// Díky tomu sedí i po přesunu ventu markerem a nikdy nevede přes celou loď.
const VENT_LINK_MAX = 20;
function computeVentLinks() {
  const n = liveVents.length;
  const links = Array.from({ length: n }, () => new Set());
  // Ruční spojení z data/mapa.json: "ventLinks": [[0,1],[1,2],…] (indexy ventů)
  if (MAP_DATA && Array.isArray(MAP_DATA.ventLinks)) {
    for (const [a, b] of MAP_DATA.ventLinks) {
      if (a >= 0 && b >= 0 && a < n && b < n && a !== b) { links[a].add(b); links[b].add(a); }
    }
    VENT_CONNECTIONS.length = 0;
    links.forEach((set) => VENT_CONNECTIONS.push([...set]));
    console.log('[map] VENT spojení (ručně z mapa.json):', JSON.stringify(VENT_CONNECTIONS));
    return;
  }
  const dist = (i, j) => Math.hypot(liveVents[i].x - liveVents[j].x, liveVents[i].z - liveVents[j].z);
  for (let i = 0; i < n; i++) {
    const order = [...Array(n).keys()].filter((j) => j !== i).sort((a, b) => dist(i, a) - dist(i, b));
    for (const j of order.slice(0, 2)) {
      if (dist(i, j) <= VENT_LINK_MAX) { links[i].add(j); links[j].add(i); }
    }
  }
  VENT_CONNECTIONS.length = 0;
  links.forEach((set) => VENT_CONNECTIONS.push([...set]));
  console.log('[map] VENT spojení:', JSON.stringify(VENT_CONNECTIONS));
}

// Místnosti podle podlahy modelu (bbox textury podlahy po normalizaci).
// Pořadí = priorita (menší/konkrétnější místnosti první, chodby nakonec).
const OBJ_ROOMS = [
  { name: 'Bezpečnost', minX: -24.7, maxX: -19.3, minZ: -6.9, maxZ: 3.9 },
  { name: 'Reaktor', minX: -42.7, maxX: -34.2, minZ: -8.9, maxZ: 7.2 },
  { name: 'Ošetřovna', minX: -18.2, maxX: -6.0, minZ: -10.4, maxZ: 1.0 },
  { name: 'Elektrika', minX: -16.2, maxX: -6.1, minZ: 3.0, maxZ: 14.2 },
  { name: 'Štíty', minX: 17.9, maxX: 27.4, minZ: 8.3, maxZ: 18.9 },
  { name: 'Zbraně', minX: 18.0, maxX: 27.3, minZ: -19.5, maxZ: -8.9 },
  { name: 'Sklad', minX: -6.3, maxX: 6.1, minZ: 5.4, maxZ: 24.1 },
  { name: 'Komunikace', minX: 3.4, maxX: 17.9, minZ: 0.9, maxZ: 24.1 },
  { name: 'Jídelna', minX: -8.5, maxX: 14.0, minZ: -24.1, maxZ: -1.9 },
  { name: 'Motory', minX: -34.7, maxX: -25.1, minZ: -17.9, maxZ: 17.1 },
];
export function roomAt(x, z) {
  for (const r of OBJ_ROOMS) if (x >= r.minX && x <= r.maxX && z >= r.minZ && z <= r.maxZ) return r.name;
  return 'Chodba';
}

// Střed jídelny v souřadnicích hry (podlaha s texturou piso-cafeteria,
// bbox x −8.5…14, z −24.1…−1.9 po normalizaci modelu).
const CAFE_CENTER = { x: 2.8, z: -13.0 };

// Jídelna: tlačítko nouzové schůzky uprostřed + kulaté stoly s lavicemi.
// Všechno má kolizi (colliderBoxes čte Game.isBlocked).
function buildObjCafeteria(M) {
  const cx = CAFE_CENTER.x, cz = CAFE_CENTER.z;
  const solid = (mesh) => {
    mesh.castShadow = true; mesh.receiveShadow = true;
    shipGroup.add(mesh);
    mesh.updateWorldMatrix(true, false);
    colliderBoxes.push(new THREE.Box3().setFromObject(mesh));
    colliderMeshes.push(mesh);
    return mesh;
  };
  // --- Tlačítko: podstavec, deska, červené tlačítko pod skleněným poklopem ---
  const ped = new THREE.Mesh(GCyl(0.55, 0.7, 0.95, 20), M.console_);
  ped.position.set(cx, 0.475, cz);
  solid(ped);
  deco(GCyl(0.75, 0.75, 0.08, 24), M.frame, cx, 0.99, cz);
  const btn = deco(GCyl(0.26, 0.28, 0.14, 20), M.buttonRed, cx, 1.1, cz);
  btn.name = 'EmergencyButton';
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.42, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0xbfe9ff, transparent: true, opacity: 0.28, roughness: 0.05, metalness: 0.1 }));
  dome.position.set(cx, 1.03, cz);
  shipGroup.add(dome);
  // --- Stoly: kruh 6 stolů kolem tlačítka, každý s lavicí ---
  const R = 7.0;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const x = cx + Math.cos(a) * R, z = cz + Math.sin(a) * R;
    if (window.Game.isBlocked && window.Game.isBlocked(x, z, 1.4)) continue; // ve zdi – vynech
    const top = new THREE.Mesh(GCyl(1.25, 1.25, 0.12, 28), M.console_);
    top.position.set(x, 0.82, z);
    solid(top);
    deco(GCyl(0.14, 0.2, 0.8, 12), M.dark, x, 0.4, z);
    // lavice do oblouku na vnější straně stolu
    for (const off of [-0.6, 0.6]) {
      const ba = a + off;
      const seat = new THREE.Mesh(GBox(1.3, 0.42, 0.45), M.crate2);
      seat.position.set(cx + Math.cos(ba) * (R + 1.75), 0.21, cz + Math.sin(ba) * (R + 1.75));
      seat.rotation.y = -ba + Math.PI / 2;
      solid(seat);
    }
    const cup = new THREE.Mesh(GCyl(0.07, 0.05, 0.16, 10), M.cup);
    cup.position.set(x + 0.35, 0.96, z - 0.2);
    shipGroup.add(cup);
    deco(GBox(0.45, 0.03, 0.32), M.tray, x - 0.25, 0.89, z + 0.3);
  }
  window.Game.emergencySpot = { x: cx, z: cz };
}

// Mřížka bodů [x,z] přes bbox (nx × nz, odsazeno od krajů).
function gridSpots(fb, nx, nz) {
  const out = [];
  const W = fb.max.x - fb.min.x, D = fb.max.z - fb.min.z;
  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      out.push([
        fb.min.x + (W * (ix + 1)) / (nx + 1),
        fb.min.z + (D * (iz + 1)) / (nz + 1),
      ]);
    }
  }
  return out;
}

// Body z markeru (uživatel): tasky jsou NA něčem (terminál/zeď/stroj),
// proto se z normály počítá stanoviště hráče 0.9 m před plochou.
// Formát tasku: [x, z, y(výška bodu), nx, ny, nz(normála), icon-id, jméno].
// Venty: středy oblastí + těžiště skupiny (ventka = díra, které se dotýkají).
const USER_TASKS = [
  [13.3, -18.8, 0.9, -0.7, 0.1, 0.7, 'garbage', 'Vyhazování listí'],                                    // 3
  [42.3, -1.9, 0.8, -0.3, 1.0, 0.0, 'scan', 'Sken v MedBay'],                                             // 9
  [13.9, -5.0, 0.9, 0.6, 0.6, 0.6, 'reactor', 'Stabilizuj reaktor 1'],                                   // 12
  [11.5, 23.5, 0.9, 0.3, 0.0, -1.0, 'nav', 'Pilotování / Kurz loď'],                                     // 2
  [9.6, 17.2, 0.7, 0.0, 0.0, 1.0, 'shields', 'Kalibruj štíty (Prime Shields)'],                           // štíty
  [-2.0, 16.3, 0.6, -0.5, 0.0, 0.9, 'wires', 'Oprav dráty (kabeláž 1)'],                                  // 7
  [5.9, 22.9, 0.8, 0.0, 1.0, 0.1, 'comm', 'Komunikace / Stáhni data'],                                    // 4
  [22.7, -14.1, 0.5, 0.9, 0.0, 0.4, 'oxygen', 'Stabilizuj kyslík 2'],                                     // 16
  [-10.5, -1.4, 0.2, 0.0, 1.0, 0.0, 'wires', 'Oprav dráty (kabeláž 2)'],                                  // 19
  [-8.2, -3.5, 0.8, 0.0, 1.0, 0.0, 'rotate', 'Otoč kabel'],                                               // 21
  [-39.8, -0.6, 0.6, 0.4, 0.9, 0.0, 'fuel', 'Naplň kanistr'],                                             // 6
  [-38.0, 7.3, 0.7, 0.0, 0.0, -1.0, 'nav', 'Uprav rychlost / Aktualizuj mapy'],                           // 26
  [-38.1, -9.0, 0.9, 0.0, 0.0, 1.0, 'shields', 'Seřiď štíty'],                                           // štíty
  [-21.7, -6.5, 1.4, 0.0, -0.2, 1.0, 'code', 'Oprav chybu v kódu'],                                       // 17
  [14.6, 6.4, 0.4, 0.2, 1.0, 0.0, 'sort', 'Roztříď vzorky'],                                             // 10
  [17.2, 0.9, 0.8, 0.0, 0.0, 1.0, 'reactor', 'Restartuj reaktor (kuba říká)'],                            // 11
  [12.9, 1.3, 0.6, 0.0, 0.8, 0.7, 'oxygen', 'Stabilizuj kyslík 1'],                                       // 27
  [-15.6, 9.9, 1.0, 0.0, 0.0, 1.0, 'batteries', 'Vyměň baterky'],                                         // 22
  [-13.8, 9.9, 0.8, 0.0, 0.0, 1.0, 'shields', 'Vyčisti filtr (štíty)'],                                  // štíty
  [-7.2, 3.3, 1.0, 0.0, 0.0, 1.0, 'fuel', 'Naplň kanistr (2)'],                                           // 6
  [-8.3, 3.3, 0.8, 0.0, 0.0, 1.0, 'divert', 'Zvyš napětí'],                                               // 20
  [-10.5, 3.3, 1.1, 0.0, 0.0, 1.0, 'oxygen', 'Otestuj kyslík'],                                           // 16/27
  [-4.7, 8.3, 1.0, 0.1, 0.9, 0.4, 'asteroids', 'Sestřel meteorů'],                                       // 8
  [16.8, 20.3, 1.1, -1.0, 0.0, 0.3, 'deathboard', 'Tabule kdo je mrtvej'],                                // 24
  [18.5, 17.5, 0.8, 0.0, 0.0, 1.0, 'cams', 'Zkontroluj kamery'],                                         // 14
  [40.0, 1.7, 0.6, -0.4, 0.8, -0.5, 'fuel', 'Naplň kanistr (3)'],                                         // 6
  [17.7, -5.9, 0.4, 0.0, 0.0, 1.0, 'reactor', 'Stabilizuj reaktor 2 (2 hráči)'],                          // 13
  [1.2, 14.7, 1.0, 0.0, 0.0, 1.0, 'scan', 'Sken motoru'],                                                // 9 (2)
];
const USER_VENTS = [
  [-36.7, 2.8], [-39.3, -3.7], [-20.5, 1.9], [-14.8, 4.3],
  [9.1, 8.6], [-16.8, -2.5], [12.3, -10.8], [21.5, -18.7],
  [15.6, -5.9],
];
// Propojení ventů – indexy do USER_VENTS. Každý vent vede na uvedené sousedy
// (stejně jako v pravém Among Us: nejde jen náhodně, ale po konkrétních cestách).
const VENT_CONNECTIONS = [
  [1, 2],    // 0 ↔ 1, 2
  [0, 3],    // 1 ↔ 0, 3
  [0, 4, 5], // 2 ↔ 0, 4, 5
  [1, 6],    // 3 ↔ 1, 6
  [2, 7],    // 4 ↔ 2, 7
  [2, 8],    // 5 ↔ 2, 8
  [3, 7],    // 6 ↔ 3, 7
  [4, 6, 8], // 7 ↔ 4, 6, 8
  [5, 7],    // 8 ↔ 5, 7
];
const ADMIN_SPOT = { x: 12.2, z: 5.7 };              // platforma s mapou (displej obsazenosti)
const LIGHTS_SPOT = { x: -15.3, y: 1.1, z: 9.9 };    // panel opravy světel (normála +Z)

// ŽIVÁ data z modelu (10 spawnů / 9 ventů / 29 tasků z markeru) + Game.* update.
// fb je THREE.Box3 po normalizaci (min/max Vector3).
function resetLiveToModel(fb) {
  const minX = fb.min.x, maxX = fb.max.x, minZ = fb.min.z, maxZ = fb.max.z;
  const W = maxX - minX, D = maxZ - minZ;
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  const spawns = [];
  for (const rz of [minZ + D * 0.30, minZ + D * 0.42]) {
    for (const f of [0.30, 0.40, 0.50, 0.60, 0.70]) {
      spawns.push(snapFree(minX + W * f, rz));
    }
  }
  // Venty z markeru (středy oblastí + těžiště skupiny 66).
  const ventSrc = (MAP_DATA && Array.isArray(MAP_DATA.vents)) ? MAP_DATA.vents.map((v) => [v.x, v.z]) : USER_VENTS;
  const vents = ventSrc.map(([vx, vz]) => snapFree(vx, vz));
  // Tasky z markeru: bod je NA něčem (terminál/zeď/stroj) – stanoviště
  // hráče je 0.9 m před plochou ve směru vodorovné normály, pak snapFree
  // a relocateToMainComp níže. yaw otáčí obrazovku ke hráči.
  const tasks = [];
  const taskSrc = (MAP_DATA && Array.isArray(MAP_DATA.tasks))
    ? MAP_DATA.tasks.map((t) => [t.x, t.z, t.y ?? 1, ...(t.normal || [0, 0, 1]), t.type, t.name])
    : USER_TASKS;
  for (const t of taskSrc) {
    const hl = Math.hypot(t[3], t[5]);
    let sx = t[0], sz = t[1], yaw = 0, wall = null;
    if (hl > 0.3) {
      const ux = t[3] / hl, uz = t[5] / hl;
      sx = t[0] + ux * 0.9; sz = t[1] + uz * 0.9;
      yaw = Math.atan2(ux, uz);
      wall = { x: t[0], y: t[2], z: t[1] };
    }
    const p = snapFree(sx, sz);
    const room = roomAt(t[0], t[1]);
    tasks.push({ id: t[6], name: t[7] + ' – ' + room, room, x: p.x, z: p.z, yaw, wall });
  }
  // Oprava světel – panel na zdi (LIGHTS_SPOT, normála +Z).
  {
    const p = snapFree(LIGHTS_SPOT.x, LIGHTS_SPOT.z + 0.9);
    tasks.push({ id: 'lights', name: 'Oprav světla', room: 'OBJ', x: p.x, z: p.z,
      yaw: 0, wall: { x: LIGHTS_SPOT.x, y: LIGHTS_SPOT.y, z: LIGHTS_SPOT.z } });
  }
  // Spawn = kruh kolem tlačítka nouzové schůzky v jídelně (začátek kola
  // i návrat po hlasování), ostatní body z markeru zůstávají jako záloha.
  liveSpawns = [];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    liveSpawns.push({ x: CAFE_CENTER.x + Math.cos(a) * 3.0, z: CAFE_CENTER.z + Math.sin(a) * 3.0 });
  }
  if (!liveSpawns.length) liveSpawns = spawns;
  liveVents = vents;
  liveTasks = tasks;
  liveCams = [
    { x: minX + W * 0.25, z: minZ + D * 0.25, name: 'CAM 1' },
    { x: maxX - W * 0.25, z: minZ + D * 0.25, name: 'CAM 2' },
    { x: minX + W * 0.25, z: maxZ - D * 0.25, name: 'CAM 3' },
    { x: maxX - W * 0.25, z: maxZ - D * 0.25, name: 'CAM 4' },
    { x: cx, z: cz, name: 'CAM 5' },
    { x: cx, z: maxZ - D * 0.25, name: 'CAM 6' },
  ];
  // Body musí být v hlavní průchozí složce (jinak kapsy/rohy mimo loď).
  relocateToMainComp();
  computeVentLinks();
  window.Game.spawnPoints = getSpawnPoints();
  window.Game.camSpots = liveCams.map((c) => ({ ...c }));
  window.Game.mapSuggested = {
    spawns: liveSpawns.map((p) => ({ ...p })),
    vents: liveVents.map((p) => ({ ...p })),
    tasks: liveTasks.map((t) => ({ ...t })),
    bbox: { minX, maxX, minZ, maxZ },
  };
  // HUD seznam tasků mohl seedovat už fallback (hra startuje dřív, než se
  // načte OBJ) – po swapu přeseeduj aktuálními jmény, pokud se ještě nic
  // nesplnilo (jinak by se mazal postup).
  try {
    if (!(window.Game.tasksDone || 0) && window.UI &&
        typeof window.UI.setTasks === 'function') {
      // ui.js losuje z nových bodů vlastní (krátký) seznam lokálního hráče
      if (typeof window.UI.reseedTasks === 'function') window.UI.reseedTasks();
    }
    window.Game.tasksTotal = liveTasks.length;
  } catch (e) {}
}

// Kolize z největších částí OBJ modelu (cca 20–30 Box3 do colliderů).
function buildObjColliders(model) {
  const cands = [];
  let skipped = 0, skippedBig = 0;
  try { model.updateWorldMatrix(true, true); } catch (e) {}
  model.traverse((o) => {
    if (!o || !o.isMesh || !o.geometry) return;
    let b;
    try { b = new THREE.Box3().setFromObject(o); } catch (e) { skipped++; return; }
    const sx = b.max.x - b.min.x, sy = b.max.y - b.min.y, sz = b.max.z - b.min.z;
    if (!isFinite(sx + sy + sz)) { skipped++; return; }
    if (b.max.y < 0.3) { skipped++; return; }                       // podlaha – neblokuje
    if (sx * sz < 0.5 && sx * sy * sz < 1.0) { skipped++; return; }  // drobnosti – neblokují
    // OBR (celá loď / celá místnost): MESH ano (raycast TPP kamery + picking
    // markeru potřebuje povrch), ale Box3 NE – vnitřek je průchozí prostor
    // a stěny už kryje přesná mřížka (box by falešně zazdil celé místnosti).
    // Tenké stěny (min < 1.5 m) jdou i do Box3 jako fallback pro šikmé plochy.
    const big = sx * sz > 30 && Math.min(sx, sz) > 1.5;
    if (big) skippedBig++;
    cands.push({ mesh: o, box: b, big, vol: Math.max(0.001, sx * sy * sz) });
  });
  cands.sort((a, b) => b.vol - a.vol);
  const take = cands.slice(0, OBJ_MAX_COLLIDERS);
  let boxCount = 0;
  for (const c of take) {
    colliderMeshes.push(c.mesh);
    if (!c.big) { colliderBoxes.push(c.box); boxCount++; }
  }
  console.log('[map] kolizí z modelu: ' + boxCount + ' Box3 + ' + take.length + ' meshů (kandidátů: ' + cands.length + ', přeskočeno drobností: ' + skipped + ', obrů-místností: ' + skippedBig + ')');
}

// ============================================================
// Kolizní mřížka stěn (rev.7) – „nedá se chodit přes zdi".
// Top-30 Box3 podle objemu pokryje jen část modelu, proto se
// procházelo zdmi. Tady projedu VŠECHNY mesh-e modelu a do XZ
// mřížky (WALL_CELL = 0.125 m) rasterizuji každý svislý trojúhelník:
//   - podlaha/strop: vodorovná normála (|ny| > 0.35) → skip
//   - nízké prahy/schody/risery: výška < 0.4 m → skip (přes ně jde)
//   - tělo mimo výšku hráče ([0.2..1.6] m) → skip (nic, co by překáželo)
//   - OŘÍZNUTÍ trojúhelníku na pás [0.2..1.6] m ve 3D (Sutherland–
//     Hodgman), TEPRVE pak projekce – jinak šikmé/střešní plochy
//     projektují obří falešné zdi přes celou loď
//   - zbytek (stěny, skla, nábytek, bedny) → hustý vzorek hran
//     (kryje i kolmé stěny s nulovou plochou projekce) + scanline
//     výplň projekce.
// isBlocked pak jen čte buňky v disku kolem bodu → každá zeď
// drží, O(1) na dotaz, žádné tunelování. Schodiště zůstává průchozí.
// Po buildu relocateToMainComp přesune gameplay body do největší
// průchozí složky (kapsy/rohy mimo loď → přesun o ≤ 12 m).
function buildWallGrid(model) {
  wallGrid = null;
  if (!model) return;
  try {
    model.updateWorldMatrix(true, true);
    const bb = new THREE.Box3().setFromObject(model);
    const cell = WALL_CELL;
    const ox = bb.min.x, oz = bb.min.z;
    const w = Math.ceil((bb.max.x - bb.min.x) / cell) + 3;
    const h = Math.ceil((bb.max.z - bb.min.z) / cell) + 3;
    if (!isFinite(w + h) || w < 3 || h < 3 || w > 4000 || h > 4000) {
      throw new Error('blbý rozměr mřížky ' + w + 'x' + h);
    }
    const data = new Uint8Array(w * h);
    let wallTris = 0, meshes = 0, skippedMesh = 0;

    const mark = (wx, wz) => {
      const i = Math.floor((wx - ox) / cell);
      const j = Math.floor((wz - oz) / cell);
      if (i >= 0 && i < w && j >= 0 && j < h) data[j * w + i] = 1;
    };
    // Hustý vzorek úsečky (krok = půl buňky) – kolmé stěny mají
    // v projekci plochu ~0, takže je musím brát přes hrany.
    const markLine = (x0, z0, x1, z1) => {
      const dx = x1 - x0, dz = z1 - z0;
      const steps = Math.max(1, Math.ceil(Math.sqrt(dx * dx + dz * dz) / (cell * 0.5)));
      for (let s = 0; s <= steps; s++) mark(x0 + (dx * s) / steps, z0 + (dz * s) / steps);
    };
    // Scanline výplň projekce polygonu do XZ (šikmé/úhlopříčné stěny).
    // Číselný komparátor je pojmenovaný, aby neležel ve smyčce (JSHint W083).
    const cmpNum = (p, q) => p - q;
    const fillPolyXZ = (px, pz) => {
      const n = px.length;
      if (n < 3) return;
      let minz = Infinity, maxz = -Infinity;
      for (let k = 0; k < n; k++) {
        if (pz[k] < minz) minz = pz[k];
        if (pz[k] > maxz) maxz = pz[k];
      }
      let j0 = Math.floor((minz - oz) / cell), j1 = Math.floor((maxz - oz) / cell);
      if (j0 < 0) j0 = 0;
      if (j1 > h - 1) j1 = h - 1;
      for (let j = j0; j <= j1; j++) {
        const zr = oz + (j + 0.5) * cell;
        const xs = [];
        for (let e = 0; e < n; e++) {
          const e2 = (e + 1) % n;
          const a1 = pz[e], b1 = pz[e2];
          if ((a1 <= zr && b1 > zr) || (b1 <= zr && a1 > zr)) {
            xs.push(px[e] + ((px[e2] - px[e]) * (zr - a1)) / (b1 - a1));
          }
        }
        if (xs.length < 2) continue;
        xs.sort(cmpNum);
        for (let k = 0; k + 1 < xs.length; k += 2) {
          let i0 = Math.floor((xs[k] - ox) / cell);
          let i1 = Math.floor((xs[k + 1] - ox) / cell);
          if (i0 < 0) i0 = 0;
          if (i1 > w - 1) i1 = w - 1;
          for (let i = i0; i <= i1; i++) data[j * w + i] = 1;
        }
      }
    };
    // Sutherland–Hodgman: oříznutí trojúhelníku na výškový pás
    // hráče [0.2..1.6] m ve 3D TEPRVE pak projekce do XZ. Bez toho
    // šikmé/střešní plochy projektují obří falešné „zdi" přes loď.
    const clipY = (poly, keepGE, val) => {
      const out = [];
      const n = poly.length;
      for (let i = 0; i < n; i++) {
        const p = poly[i], q = poly[(i + 1) % n];
        const pin = keepGE ? p.y >= val : p.y <= val;
        const qin = keepGE ? q.y >= val : q.y <= val;
        if (pin) out.push(p);
        if (pin !== qin) {
          const t = (val - p.y) / (q.y - p.y);
          out.push(new THREE.Vector3(
            p.x + (q.x - p.x) * t, val, p.z + (q.z - p.z) * t));
        }
      }
      return out;
    };

    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    const ab = new THREE.Vector3(), ac = new THREE.Vector3(), nrm = new THREE.Vector3();
    const mb = new THREE.Box3();
    model.traverse((o) => {
      if (!o.isMesh || !o.geometry) return;
      const pos = o.geometry.attributes && o.geometry.attributes.position;
      if (!pos || pos.count < 3) return;
      // Celý mesh mimo tělo hráče (podlaha/strop) → hned pryč.
      try { mb.setFromObject(o); } catch (e) { skippedMesh++; return; }
      if (mb.max.y < 0.2 || mb.min.y > 1.6) { skippedMesh++; return; }
      meshes++;
      const idx = o.geometry.index;
      const triCount = idx ? Math.floor(idx.count / 3) : Math.floor(pos.count / 3);
      const mw = o.matrixWorld;
      for (let t = 0; t < triCount; t++) {
        const i0 = idx ? idx.getX(t * 3) : t * 3;
        const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        a.fromBufferAttribute(pos, i0).applyMatrix4(mw);
        b.fromBufferAttribute(pos, i1).applyMatrix4(mw);
        c.fromBufferAttribute(pos, i2).applyMatrix4(mw);
        const minY = Math.min(a.y, b.y, c.y), maxY = Math.max(a.y, b.y, c.y);
        if (maxY < 0.2 || minY > 1.6) continue;    // mimo tělo hráče
        if (maxY - minY < 0.4) continue;           // nízký práh/riser → přes něj
        ab.subVectors(b, a); ac.subVectors(c, a);
        nrm.crossVectors(ab, ac);
        const len = nrm.length();
        if (len < 1e-12) continue;
        if (Math.abs(nrm.y) / len > 0.35) continue; // vodorovná (podlaha/strop)
        // Oříznutí na pás těla, teprve pak projekce → žádné bloby.
        let poly = clipY([a, b, c], true, 0.2);
        if (poly.length >= 3) poly = clipY(poly, false, 1.6);
        if (poly.length < 3) continue;
        wallTris++;
        const px = [], pz = [];
        for (let k = 0; k < poly.length; k++) { px.push(poly[k].x); pz.push(poly[k].z); }
        for (let k = 0; k < px.length; k++) {
          const k2 = (k + 1) % px.length;
          markLine(px[k], pz[k], px[k2], pz[k2]);
        }
        fillPolyXZ(px, pz);
      }
    });
    wallGrid = { ox, oz, w, h, cell, data };
    let filled = 0;
    for (let i = 0; i < data.length; i++) if (data[i]) filled++;
    console.log('[map] kolizní mřížka: ' + w + '×' + h + ' buněk @' + cell + ' m, značeno ' +
      filled + ' buněk, svislých trojúhelníků ' + wallTris + ' (meshů ' + meshes +
      ', pryč mimo tělo ' + skippedMesh + ')');
  } catch (e) {
    wallGrid = null;
    console.warn('[map] mřížka stěn SELHALA (' + ((e && e.message) || e) +
      ') – kolize zůstávají jen na Box3.');
  }
}

// ============================================================
// Dosažitelnost gameplay bodů – po sestavení mřížky označím
// všechny průchozí buňky (BFS) a body, které snapFree posadil
// do kapsy/za zeď/mimo loď, přesunu do NEJVĚTŠÍ průchozí složky
// (spawn/vent/task/cam pak musí být dosažitelné pěšky).
function relocateToMainComp() {
  if (!wallGrid || !window.Game.isBlocked) return 0;
  const g = wallGrid;
  const n = g.w * g.h;
  const XI = (i) => g.ox + (i + 0.5) * g.cell;
  const ZJ = (j) => g.oz + (j + 0.5) * g.cell;
  // 1) standable = přesně tentýž test jako Game.isBlocked (mřížka+Box3+hranice)
  const stand = new Uint8Array(n);
  for (let j = 0; j < g.h; j++) {
    for (let i = 0; i < g.w; i++) {
      if (!window.Game.isBlocked(XI(i), ZJ(j), 0.45)) stand[j * g.w + i] = 1;
    }
  }
  // 2) popis všech složek (BFS 8-okolí)
  const comp = new Int32Array(n).fill(-1);
  const queue = new Int32Array(n);
  const sizes = [];
  let cid = 0;
  for (let s = 0; s < n; s++) {
    if (!stand[s] || comp[s] >= 0) continue;
    let head = 0, tail = 0, size = 0;
    queue[tail++] = s; comp[s] = cid;
    while (head < tail) {
      const cur = queue[head++]; size++;
      const ci = cur % g.w, cj = (cur - ci) / g.w;
      for (let dj = -1; dj <= 1; dj++) {
        for (let di = -1; di <= 1; di++) {
          if (!di && !dj) continue;
          const ni = ci + di, nj = cj + dj;
          if (ni < 0 || nj < 0 || ni >= g.w || nj >= g.h) continue;
          const nn = nj * g.w + ni;
          if (stand[nn] && comp[nn] < 0) { comp[nn] = cid; queue[tail++] = nn; }
        }
      }
    }
    sizes.push(size); cid++;
  }
  if (!cid) return 0;
  let main = 0;
  for (let k = 1; k < cid; k++) if (sizes[k] > sizes[main]) main = k;
  // 3) bod mimo hlavní složku → nejbližší buňka hlavní složky (kruhy 0.5 m)
  const compAt = (x, z) => {
    const i = Math.floor((x - g.ox) / g.cell), j = Math.floor((z - g.oz) / g.cell);
    if (i < 0 || j < 0 || i >= g.w || j >= g.h) return -1;
    return comp[j * g.w + i];
  };
  // Test na ZAOKROUHLENÉM bodě (finální souřadnice musí být v main).
  const inMain = (x, z) => compAt(Math.round(x * 10) / 10, Math.round(z * 10) / 10) === main;
  const snapToMain = (p) => {
    if (!p || typeof p.x !== 'number') return false;
    if (inMain(p.x, p.z)) return false;
    for (let rad = 0.5; rad <= 12; rad += 0.5) {
      const steps = Math.max(8, Math.round(rad * 8));
      for (let s = 0; s < steps; s++) {
        const ang = (s / steps) * Math.PI * 2;
        const x = p.x + Math.cos(ang) * rad, z = p.z + Math.sin(ang) * rad;
        if (inMain(x, z)) {
          p.x = Math.round(x * 10) / 10; p.z = Math.round(z * 10) / 10;
          return true;
        }
      }
    }
    // Globální záloha: NEJBLIŽŠÍ uzel hlavní složky (garantovaný přesun,
    // i když je to dál než 12 m – třeba rohové ventY mimo loď).
    let bd = Infinity, bx = 0, bz = 0;
    for (let j = 0; j < g.h; j++) {
      const z = g.oz + (j + 0.5) * g.cell, dz = z - p.z;
      if (dz * dz >= bd * bd) continue;
      const row = j * g.w;
      for (let i = 0; i < g.w; i++) {
        if (comp[row + i] !== main) continue;
        const x = g.ox + (i + 0.5) * g.cell, dx = x - p.x;
        const d = dx * dx + dz * dz;
        if (d < bd) { bd = d; bx = x; bz = z; }
      }
    }
    if (bd < Infinity) {
      p.x = bx; p.z = bz;   // přesný střed buňky → zaručeně main
      console.log('[map] bod přesunut globálně na (' + bx.toFixed(1) + ',' + bz.toFixed(1) +
        '), vzdálenost ' + Math.sqrt(bd).toFixed(1) + ' m');
      return true;
    }
    console.warn('[map] bod NEPŘESUNUTELNÝ do hlavní složky:', p);
    return false;
  };
  let moved = 0;
  for (const p of liveSpawns) moved += snapToMain(p) ? 1 : 0;
  for (const p of liveVents) moved += snapToMain(p) ? 1 : 0;
  for (const t of liveTasks) moved += snapToMain(t) ? 1 : 0;
  for (const c of liveCams) moved += snapToMain(c) ? 1 : 0;
  console.log('[map] dosažitelnost: hlavní složka ' + sizes[main] + ' buněk ze ' + n +
    ' (složek ' + cid + ', z toho kapsy: ' + sizes.filter((v, k) => k !== main && v >= 300).join(',') + '), ' +
    'přesunuto bodů: ' + moved);
  return moved;
}

// Nejbližší volný bod (přes Game.collide push-out) – pro návrhy.
function snapFree(x, z) {
  const rx = Math.round(x * 10) / 10, rz = Math.round(z * 10) / 10;
  try {
    const p = window.Game.collide(new THREE.Vector3(x, 0, z), 0.45);
    if (p && typeof p.x === 'number') {
      return { x: Math.round(p.x * 10) / 10, z: Math.round(p.z * 10) / 10 };
    }
  } catch (e) {}
  return { x: rx, z: rz };
}

// Body z modelu generuje resetLiveToModel (viz výše) – přímo aktivní,
// ne jen návrh. snapFree zůstává jeho pomocníkem.

function r1(v) { return Math.round(v * 10) / 10; }

function logObjReport(fb, fs, s, meshCount) {
  console.log('%c[map] OBJ ok: ' + OBJ_URL + ' (' + meshCount + ' meshů)', 'color:#4ade80;font-weight:bold');
  console.log('[map] bbox po normalizaci (m): min(' +
    r1(fb.min.x) + ',' + r1(fb.min.y) + ',' + r1(fb.min.z) + ') max(' +
    r1(fb.max.x) + ',' + r1(fb.max.y) + ',' + r1(fb.max.z) + ') size(' +
    r1(fs.x) + ' x ' + r1(fs.y) + ' x ' + r1(fs.z) + ')');
  console.log('[map] jednotky: metry (skp_dae_to_obj.py), Y-up natvrdo z konvertoru' +
    ', měřítko: ' + s.toFixed(4));
  console.log('[map] Game.mapDims = ' + JSON.stringify(window.Game.mapDims));
  console.log('[map] Game.camSpots = ' + JSON.stringify(window.Game.camSpots));
  console.log('[map] SPAWNY (' + liveSpawns.length + '):\n' + JSON.stringify(liveSpawns));
  console.log('[map] VENTY (' + liveVents.length + '):\n' + JSON.stringify(liveVents));
  console.log('[map] TASKY (' + liveTasks.length + '):\n' + JSON.stringify(liveTasks.map((t) => ({ id: t.id, name: t.name, room: t.room, x: t.x, z: t.z }))));
  console.log('[map] Totéž v Game.mapSuggested. Toto JSOU aktivní body hry.');
}

//============================================================
// Zrcadla pro role bez ES importů (kontrakt NEMĚNNÝ)
//============================================================
window.Game.map = window.Game.map || {};
window.Game.map.buildShip = buildShip;
window.Game.map.setBlackout = setBlackout;
window.Game.map.getSpawnPoints = getSpawnPoints;
window.Game.map.getVentPositions = getVentPositions;
window.Game.map.getTaskPositions = getTaskPositions;
window.Game.map.VENT_CONNECTIONS = VENT_CONNECTIONS;
window.Game.roomAt = roomAt;
window.Game.buildShip = window.Game.buildShip || buildShip;
window.Game.getSpawnPoints = window.Game.getSpawnPoints || getSpawnPoints;
window.Game.getVentPositions = window.Game.getVentPositions || getVentPositions;
window.Game.getTaskPositions = window.Game.getTaskPositions || getTaskPositions;
window.Game.mapDims = window.Game.mapDims || { ...SHIP };
window.Game.mapReady = window.Game.mapReady || Promise.resolve('idle');
window.getSpawnPoints = window.getSpawnPoints || getSpawnPoints;
window.getVentPositions = window.getVentPositions || getVentPositions;
window.getTaskPositions = window.getTaskPositions || getTaskPositions;

export default { buildShip, setBlackout, getSpawnPoints, getVentPositions, getTaskPositions };
console.log('[map] MAPA ready (rev.6: OBJ natvrdo z ' + OBJ_URL + ') – buildShip + kolize + animace.');
