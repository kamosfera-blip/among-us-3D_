/* ============================================================
   MASTER – js/main.js (rev.3 – sladěno se současnými rolemi)
   - Vytváří window.Game (sdílený kontrakt), start + game loop
     s THREE.Clock, prázdná scéna připravená pro ostatní.
   - Sladěno se SKUTEČNÝM stavem souborů (čteno 20. 9. 2026):
     map.js:    exporty buildShip/getSpawnPoints/getVentPositions/
                getTaskPositions/setBlackout + zrcadla Game.*,
                Game.map.*, window.get* + Game.collide/isBlocked/
                colliders(MESHE)/camSpots/spawnPoints; LIFT podlaha
                (se z-fightingem si poradí, placeholder stejně mažu).
      player.js: createPlayer(color,opts) vrací Group s aliasem g.mesh=g
                 (funguje p.mesh.position i p.position), sám NEPUSHUJE
                 do players, NEPOSLOUCHÁ klávesy. Tělo = STL model
                 z assets/Among_Us.stl (Game.preloadModel, sdílená
                 geometrie) s Capsule fallbackem. Jeho updatePlayer dělá
                POHYB+KAMERU+BATERKU (FPP rotation.set(pitch,yaw,0) bez
                +PI, TPP 4 m + pullCameraIn) – main v delegaci na kameru
                a světlo NESAHÁ (vlastní SpotLight zhasne).
     game.js:   exporty assignRoles/tryKill/tryReport/updateGame +
                zrcadla na Game (onKill/onReport/onUseTask/onVent…).
                tryKill ROUTUJE: crewmate→tryUseTask, impostor bez oběti
                →fake task. Task-bridge + syncTasksFromUI + win check
                vlastní. setRole volá BOOLEM (i uiHook). POZOR Game.canKill
                patří ui.js (boolean) – funkci sem nedávám. Q/B si řeší
                sám. End-overlay jen když UI.showEnd chybí.
     bots.js:   spawnBots(scene,5)/updateBots(dt); továrna přes
                Game._createPlayer/window.createPlayer; čeká lokála
                vytvořeného PŘED boty; běží jen při state==='playing'.
     net.js:    ES modul, export initNet(mode, joinCodeOrOpts) –
                bere STRING i {roomCode}; window.initNet; pos 10x/s;
                příjem deleguje na Game.onRemoteKill/onRemoteReport.
     ui.js:     ES modul, exporty showToast/setRole/setTasks/toggleCams/
                initMenu (main je mapuje na Game.*). Menu deleguje na
                Game.start(mode, joinCode). V jen sync labelu (setTimeout),
                E: zavřít task / otevřít task u terminálu (crewmate).
                C má jen tlačítko. Task-seznam seeduje samo (poll state).
                showEnd mlčí při state==='ended' (hraje game overlay).
   - Z toho plynoucí pravidla mainu (tato revize):
     1) Pohyb: volat Game._updatePlayer; ten vlastní i KAMERU+BATERKU,
        takže main v delegaci updateCameraAndLight NEVOLÁ a vlastní
        SpotLight zhasne. Fallback (bez player.js) jede vlastní pohyb
        + kameru se STEJNOU matematikou (FPP bez +PI, pitch se znaménkem
        jako lookDir – viz komentář u rotation.set).
     2) Klávesa V: jediný toggler je main (player/ui netogglují),
        po přepnutí sync viditelnosti + UI.setFPP label.
     3) Klávesa E: ZÁVOD s ui.js (document handler běží před window).
        Capture flag eWasOpen: byl-li task otevřen → ui ho zavřelo,
        main mlčí. Je-li otevřen teď → otevřelo ho ui, main mlčí.
        Jinak Game.tryKill (game routuje kill/task). Hint jen když
        crewmate nic neotevřel.
     4) R/C/F: jen main (ui je nemá na klávese). Cams otevřené blokují
        E/R. Q/B: jen game.js – main neposlouchá.
     5) Menu: volá ui.initMenu (export), fallback jen bez ui.js.
        coreStart idempotentní; Game.start(mode,joinCodeString) +
        alias Game.beginPlay.
     6) Tasky/VENT/end-screen: vlastní game+ui – main NENASTAVUJE
        Game.onUseTask/onVent, NEseeduje tasky, NEobaluje showEnd.
     7) window.THREE vystaven (map ho dává taky – nevadí).
   - Komunikace jen přes window.Game, window.GameModules, window.UI,
     window.Net. Jen Box/Capsule/Sphere/CylinderGeometry, bez modelů.
   ============================================================ */
import * as THREE from 'three';

window.THREE = window.THREE || THREE;

/* ---------- 1. window.Game – SDÍLENÝ KONTRAKT (jen doplnit) ---------- */
window.Game = window.Game || {};
const Game = window.Game;
if (Game.mode === undefined) Game.mode = null;
if (!Array.isArray(Game.players)) Game.players = [];
if (typeof Game.isFPP !== 'boolean') Game.isFPP = true;
if (Game.started === undefined) Game.started = false;
if (Game.blackout === undefined) Game.blackout = false;
if (Game.flashlightOn === undefined) Game.flashlightOn = true;
if (!Game.scene) Game.scene = null;
if (!Game.camera) Game.camera = null;
if (!Game.renderer) Game.renderer = null;
if (!Game.clock) Game.clock = null;
if (!Game.localPlayer) Game.localPlayer = null;
if (!Game.flashlight) Game.flashlight = null;
if (!Game.ambient) Game.ambient = null;
if (!Game.hemi) Game.hemi = null;
if (!Game.keys) Game.keys = {};
if (Game.yaw === undefined) Game.yaw = 0;
if (Game.pitch === undefined) Game.pitch = 0;

window.GameModules = window.GameModules || {};

/* ---------- 2. Bezpečný import modulů ostatních rolí ---------- */
async function tryLoad(path, name) {
  try {
    const mod = await import(path);
    window.GameModules[name] = mod;
    if (name === 'map') {
      if (mod.buildShip) Game.buildShip = mod.buildShip;
      if (mod.getSpawnPoints) Game.getSpawnPoints = mod.getSpawnPoints;
      if (mod.getVentPositions) Game.getVentPositions = mod.getVentPositions;
      if (mod.getTaskPositions) Game.getTaskPositions = mod.getTaskPositions;
      if (mod.setBlackout) Game._mapSetBlackout = mod.setBlackout;
    } else if (name === 'player') {
      if (mod.createPlayer) Game._createPlayer = mod.createPlayer;
      if (mod.updatePlayer) Game._updatePlayer = mod.updatePlayer;
      if (mod.preloadModel) Game.preloadModel = mod.preloadModel; // STL panák (player.js)
    } else if (name === 'game') {
      for (const k of ['assignRoles', 'tryKill', 'tryReport', 'updateGame']) {
        if (mod[k]) Game[k] = mod[k];
      }
    } else if (name === 'bots') {
      if (mod.updateBots) Game._updateBots = mod.updateBots;
    } else if (name === 'net') {
      if (mod.initNet) Game._initNet = mod.initNet; // bere string i {roomCode}
    } else if (name === 'ui') {
      // ui.js to takhle čeká: showToast/setRole/setTasks/toggleCams/initMenu
      for (const k of ['showToast', 'setRole', 'setTasks', 'toggleCams', 'initMenu']) {
        if (mod[k]) Game[k] = mod[k];
      }
    }
    console.log('[MASTER] modul načten:', path);
    return mod;
  } catch (e) {
    console.warn('[MASTER] modul zatím chybí (OK, jedu fallback):', path);
    return null;
  }
}

/* ---------- 3. Scéna připravená pro ostatní ---------- */
function initScene() {
  const container = document.getElementById('game-container');

  Game.renderer = new THREE.WebGLRenderer({ antialias: true });
  Game.renderer.setSize(window.innerWidth, window.innerHeight);
  Game.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  Game.renderer.shadowMap.enabled = true;
  Game.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(Game.renderer.domElement);
  Game.canvas = Game.renderer.domElement;

  Game.scene = new THREE.Scene();
  Game.scene.background = new THREE.Color(0x04050a);
  Game.scene.fog = new THREE.Fog(0x04050a, 20, 90);

  Game.camera = new THREE.PerspectiveCamera(
    75, window.innerWidth / window.innerHeight, 0.05, 300
  );
  Game.camera.position.set(0, 1.7, 4);

  Game.clock = new THREE.Clock();

  Game.ambient = new THREE.AmbientLight(0xffffff, 0.55);
  Game.scene.add(Game.ambient);
  Game.hemi = new THREE.HemisphereLight(0x8899ff, 0x221133, 0.35);
  Game.scene.add(Game.hemi);
  const dir = new THREE.DirectionalLight(0xffffff, 0.4);
  dir.position.set(10, 20, 10);
  Game.scene.add(dir);

  // Placeholder – po buildShip z map.js se maže.
  const floor = new THREE.Mesh(
    new THREE.BoxGeometry(60, 0.2, 60),
    new THREE.MeshStandardMaterial({ color: 0x1a2030, roughness: 0.9 })
  );
  floor.position.y = -0.1;
  floor.receiveShadow = true;
  floor.name = 'MASTER_FLOOR';
  Game.scene.add(floor);

  const grid = new THREE.GridHelper(60, 30, 0x00e5ff, 0x223344);
  grid.position.y = 0.01;
  grid.material.transparent = true;
  grid.material.opacity = 0.25;
  grid.name = 'MASTER_GRID';
  Game.scene.add(grid);

  // Baterka – JEDINÁ ve hře (player.js ji netvoří, kameru dopočítá main).
  Game.flashlight = new THREE.SpotLight(0xfff2cc, 2.2, 30, 0.5, 0.45, 1.2);
  Game.flashlight.castShadow = true;
  Game.flashlight.shadow.mapSize.set(512, 512);
  Game.scene.add(Game.flashlight);
  Game.scene.add(Game.flashlight.target);
}

function clearPlaceholder() {
  if (!Game.scene) return;
  for (const n of ['MASTER_FLOOR', 'MASTER_GRID']) {
    const o = Game.scene.getObjectByName(n);
    if (o) {
      Game.scene.remove(o);
      try { o.geometry?.dispose?.(); } catch { /* nic */ }
    }
  }
}

/* ---------- 4. Hráč – oba tvary (Group s g.mesh=g / fallback {mesh}) ---------- */
function meshOf(p) {
  if (!p) return null;
  if (p.mesh && p.mesh.position) return p.mesh;
  if (p.position && typeof p.position.x === 'number' && p.rotation) return p;
  return null;
}

function isDeadFlag(p) {
  if (!p) return true;
  if (p.alive === false || p.isDead === true || p.dead === true) return true;
  if (p.userData && p.userData.dead === true) return true;
  return false;
}

function isImpostorFlag(p) {
  if (!p) return false;
  return p.isImpostor === true || p.role === 'impostor' ||
    (p.userData && (p.userData.isImpostor === true || p.userData.role === 'impostor'));
}

function getLocal() {
  if (Game.localPlayer && Game.players.includes(Game.localPlayer)) return Game.localPlayer;
  if (Game.player && Game.players.includes(Game.player)) {
    Game.localPlayer = Game.player;
    return Game.localPlayer;
  }
  const lp = Game.players.find((p) => p && (p.isLocal === true || p.userData?.isLocal === true));
  if (lp) {
    Game.localPlayer = lp;
    if (!Game.player) Game.player = lp.mesh || lp;
    return lp;
  }
  return Game.players[0] || null;
}

function fallbackCreatePlayer(color = 0xff2222) {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.6 });

  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 0.7, 6, 14), mat);
  body.position.y = 0.95;
  body.castShadow = true;
  g.add(body);

  const visor = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 0.22, 0.18),
    new THREE.MeshStandardMaterial({ color: 0x9fd8ff, roughness: 0.15, metalness: 0.4 })
  );
  visor.position.set(0, 1.25, 0.28);
  g.add(visor);

  const legMat = new THREE.MeshStandardMaterial({ color, roughness: 0.7 });
  for (const x of [-0.16, 0.16]) {
    const leg = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.3, 4, 8), legMat);
    leg.position.set(x, 0.3, 0);
    leg.castShadow = true;
    g.add(leg);
  }
  g.position.set(0, 0, 2);
  Game.scene.add(g);

  const p = { mesh: g, color, isLocal: true, dead: false, speed: 4.5 };
  Game.players.push(p);
  return p;
}

function ensureLocalPlayer() {
  const existing = getLocal();
  if (existing) {
    if (!Game.player) Game.player = existing.mesh || existing;
    return existing;
  }
  // player.js továrna: přidá mesh do scény, prvního pasuje na lokála,
  // do Game.players NEPUSHUJE (to je práce volajícího).
  const factory = Game._createPlayer || window.createPlayer || null;
  let made = null;
  if (typeof factory === 'function') {
    try { made = factory(0xff2222); } catch (e) { console.warn('[MASTER] createPlayer selhal:', e); }
  }
  if (!made) made = fallbackCreatePlayer(0xff2222);
  if (!Game.players.includes(made)) Game.players.push(made);
  Game.localPlayer = made;
  if (!Game.player) Game.player = made.mesh || made;
  return made;
}

/* ---------- 5. Ovládání (V/F/E/R/C má JEN main; Q/B JEN game.js) ---------- */
function isOverlayOpen(id) {
  const el = document.getElementById(id);
  return !!el && !el.classList.contains('hidden');
}

function inInput() {
  const tag = document.activeElement?.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA';
}

// E závodí s ui.js (document handler běží před window bubble):
// capture si poznamená, zda byl task otevřen PŘED stiskem.
let eWasOpen = false;

function initControls() {
  window.addEventListener('keydown', (e) => {
    if (e.code === 'KeyE' && !e.repeat && !inInput()) {
      eWasOpen = isOverlayOpen('task-ui');
    }
  }, true);

  window.addEventListener('keydown', (e) => {
    Game.keys[e.code] = true;
    if (inInput()) return;
    if (e.code === 'KeyV' && !e.repeat) Game.toggleCamera();
    else if (e.code === 'KeyF' && !e.repeat) toggleFlashlight();
    else if (e.code === 'KeyC' && !e.repeat) {
      try { Game.toggleCams?.(); } catch (err) { console.warn(err); }
    }
    else if (e.code === 'KeyE' && !e.repeat) onActionKey();
    else if (e.code === 'KeyR' && !e.repeat) {
      if (isOverlayOpen('cams-ui') || isOverlayOpen('voting')) return;
      try { Game.tryReport?.(); } catch (err) { console.warn(err); }
    }
  });
  window.addEventListener('keyup', (e) => { Game.keys[e.code] = false; });
  window.addEventListener('blur', () => { Game.keys = {}; });

  Game.renderer.domElement.addEventListener('click', () => {
    if (Game.started && document.pointerLockElement !== Game.renderer.domElement) {
      try { Game.renderer.domElement.requestPointerLock(); } catch { /* nic */ }
    }
  });
  document.addEventListener('mousemove', (e) => {
    if (document.pointerLockElement !== Game.renderer?.domElement) return;
    Game.yaw -= e.movementX * 0.0023;
    Game.pitch -= e.movementY * 0.0023;
    Game.pitch = Math.max(-1.45, Math.min(1.45, Game.pitch));
  });

  window.addEventListener('resize', () => {
    if (!Game.camera || !Game.renderer) return;
    Game.camera.aspect = window.innerWidth / window.innerHeight;
    Game.camera.updateProjectionMatrix();
    Game.renderer.setSize(window.innerWidth, window.innerHeight);
  });
}

// E: task byl otevřen před stiskem → ui.js ho právě zavřelo, mlč.
// Task otevřen teď → otevřelo ho ui.js (crewmate u terminálu), mlč.
// Jinak Game.tryKill (game.js routuje kill / task / fake task).
function onActionKey() {
  if (eWasOpen) { eWasOpen = false; return; }
  if (isOverlayOpen('task-ui')) return;
  if (isOverlayOpen('cams-ui') || isOverlayOpen('voting')) return;
  let r;
  try { r = Game.tryKill?.(); } catch (err) { console.warn(err); }
  if (r !== true && Game.started && Game.state === 'playing' && !isOverlayOpen('task-ui')) {
    const me = getLocal();
    if (me && !isDeadFlag(me) && !isImpostorFlag(me)) {
      toast('U terminálu stiskni E (nebo POUŽÍT).');
    }
  }
}

/* ---------- 6. Pohyb + kamera a baterka (delegace/fallback) ---------- */
function updateMovement(dt) {
  // Delegace: player.js updatePlayer vlastní POHYB + KAMERU + BATERKU
  // (viz jeho hlavička) – main pak na kameru/světlo nesahá a vlastní
  // SpotLight zhasne, jinak by každým framem přepsal správnou kameru.
  if (typeof Game._updatePlayer === 'function' && getLocal()) {
    try { Game._updatePlayer(dt); } catch (e) { console.warn('[MASTER] updatePlayer selhal:', e); }
    if (Game.flashlight) Game.flashlight.visible = false;
    return;
  }
  const L = getLocal();
  const M = meshOf(L);
  if (L && M && !isDeadFlag(L)) {
    const sprint = (Game.keys.ShiftLeft || Game.keys.ShiftRight) ? 1.8 : 1.0;
    const speed = (L.speed || 4.5) * sprint;
    const f = new THREE.Vector3(-Math.sin(Game.yaw), 0, -Math.cos(Game.yaw));
    const r = new THREE.Vector3(-f.z, 0, f.x);
    const mv = new THREE.Vector3();
    if (Game.keys.KeyW || Game.keys.ArrowUp) mv.add(f);
    if (Game.keys.KeyS || Game.keys.ArrowDown) mv.sub(f);
    if (Game.keys.KeyD || Game.keys.ArrowRight) mv.add(r);
    if (Game.keys.KeyA || Game.keys.ArrowLeft) mv.sub(r);
    if (mv.lengthSq() > 0) {
      mv.normalize().multiplyScalar(speed * dt);
      M.position.add(mv);
      try { M.rotation.y = Game.yaw; } catch { /* nic */ }
    }
  }
  updateCameraAndLight();
}

function updateCameraAndLight() {
  const L = getLocal();
  const M = meshOf(L);
  if (!L || !M) return;
  const headPos = M.position.clone().add(new THREE.Vector3(0, 1.55, 0));
  const lookDir = new THREE.Vector3(
    -Math.sin(Game.yaw) * Math.cos(Game.pitch),
    Math.sin(Game.pitch),
    -Math.cos(Game.yaw) * Math.cos(Game.pitch)
  );

  if (Game.isFPP) {
    Game.camera.position.copy(headPos).add(new THREE.Vector3(0, 0.05, 0));
    Game.camera.position.addScaledVector(lookDir, 0.15);
    Game.camera.rotation.order = 'YXZ';
    // BEZ +PI (to otáčelo kameru o 180° proti směru pohybu) a se
    // STEJNÝM znaménkem pitch jako lookDir (y=+sin pitch) i player.js
    // (rotation.set(pitch, yaw, 0)): rotation.x=+pitch = pohled nahoru
    // při myši nahoru – stejně jako three.js PointerLockControls.
    // Verze rotation.set(-pitch, yaw, 0) by převracela pohled vzhůru
    // nohama a baterka (mířená přes lookDir) by svítila jinam než oči.
    Game.camera.rotation.set(Game.pitch, Game.yaw, 0);
    try { M.visible = false; } catch { /* nic */ }
  } else {
    try { M.visible = true; } catch { /* nic */ }
    const back = new THREE.Vector3(Math.sin(Game.yaw), 0, Math.cos(Game.yaw));
    const camPos = headPos.clone().addScaledVector(back, 3.4).add(new THREE.Vector3(0, 1.1, 0));
    Game.camera.position.lerp(camPos, 0.5);
    Game.camera.lookAt(headPos.clone().addScaledVector(lookDir, 4));
  }

  if (Game.flashlight) {
    Game.flashlight.visible = !!Game.flashlightOn;
    Game.flashlight.position.copy(Game.camera.position);
    Game.flashlight.target.position.copy(Game.camera.position).addScaledVector(lookDir, 8);
  }
}

// Po přepnutí FPP/TPP srovnat viditelnost obou tvarů hráče.
// (Group z player.js má g.mesh=g, takže L.mesh===M → větev parts.)
function syncPlayerVisibility() {
  const L = getLocal();
  if (!L) return;
  const M = meshOf(L);
  if (!M) return;
  const isFPP = !!Game.isFPP;
  if (L.mesh && L.mesh !== L) {
    try { M.visible = !isFPP; } catch { /* nic */ }
    return;
  }
  const parts = L.userData?.parts || {};
  if (Object.keys(parts).length === 0) {
    try { M.visible = !isFPP; } catch { /* nic */ }
    return;
  }
  for (const k of ['body', 'visorShell', 'visorGlass', 'pack', 'rim', 'armL', 'armR', 'hat']) {
    if (parts[k]) { try { parts[k].visible = !isFPP; } catch { /* nic */ } }
  }
  for (const k of ['legL', 'legR']) {
    if (parts[k]) { try { parts[k].visible = true; } catch { /* nic */ } }
  }
}

// Jediný toggler V ve hře (player/ui netogglují, ui jen syncne label).
Game.toggleCamera = function () {
  Game.isFPP = !Game.isFPP;
  syncPlayerVisibility();
  try { window.UI?.setFPP?.(Game.isFPP); } catch { /* nic */ }
  toast(Game.isFPP ? 'Kamera: FPP (hledí)' : 'Kamera: TPP (za hráčem)');
};

function toggleFlashlight() {
  Game.flashlightOn = !Game.flashlightOn;
  if (Game.flashlight) Game.flashlight.visible = Game.flashlightOn;
  toast(Game.flashlightOn ? 'Baterka ZAP' : 'Baterka VYP');
}

/* ---------- 7. Výpadek proudu (světla main + mapa) ---------- */
Game.setBlackout = function (on) {
  Game.blackout = !!on;
  if (Game.ambient) Game.ambient.intensity = on ? 0.04 : 0.55;
  if (Game.hemi) Game.hemi.intensity = on ? 0.03 : 0.35;
  document.getElementById('blackout-overlay')?.classList.toggle('hidden', !on);
  const mapFn = Game._mapSetBlackout || Game.map?.setBlackout;
  if (typeof mapFn === 'function') { try { mapFn(on); } catch (e) { console.warn(e); } }
  toast(on ? '⚠ VÝPADEK PROUDU!' : 'Proud obnoven');
};

/* ---------- 8. Toast + nouzové bridgy (když ui.js chybí) ---------- */
function toast(msg, ms = 2200) {
  try {
    if (window.UI && typeof window.UI.toast === 'function') { window.UI.toast(msg, ms); return; }
  } catch { /* fallback níže */ }
  const el = document.getElementById('msg-toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add('hidden'), ms);
}

function bridgeFallbacks() {
  // ui.js exporty mapuje tryLoad; tohle je jen pojistka bez ui.js.
  if (typeof Game.setRole !== 'function') {
    Game.setRole = function (role) {
      const imp = typeof role === 'string' ? /impost/i.test(role) : !!role;
      Game.isImpostor = imp;
      const rl = document.getElementById('role-label');
      if (rl) {
        rl.textContent = imp ? 'IMPOSTOR' : 'CREWMATE';
        rl.classList.toggle('impostor', imp);
      }
    };
  }
  if (typeof Game.toggleCams !== 'function') {
    Game.toggleCams = function () {
      try {
        if (window.UI && typeof window.UI.toggleCams === 'function') { window.UI.toggleCams(); return; }
      } catch (e) { console.warn(e); }
      toast('Kamery nejsou dostupné (ui.js).');
    };
  }
}

/* ---------- 9. Start – idempotentní jádro + aliasy ---------- */
let startPromise = null;

function netAlreadyRunning(mode) {
  try {
    if (window.Net && window.Net.started && window.Net.mode === mode) return true;
    if (Game.netReady && Game.mode === mode) return true;
  } catch { /* nic */ }
  return false;
}

async function coreStart(mode, joinCode = '') {
  if (Game.started) return;
  if (startPromise) { try { await startPromise; } catch { /* nic */ } return; }
  startPromise = (async () => {
    Game.mode = mode;

    // 1) Loď (map.js) – pak smazat placeholder
    try {
      const fn = window.GameModules?.map?.buildShip || Game.buildShip;
      if (typeof fn === 'function') {
        fn(Game.scene);
        clearPlaceholder();
      }
    } catch (e) { console.warn('[MASTER] buildShip selhal:', e); }

    // 2) Lokální hráč (player.js továrna) + spawn. Boty až po něm!
    // 1.5) STL model panáka – počkej krátce, ať má lokál hezké tělo;
    //      s timeoutem (404/file:// → Capsule fallback, hra nečeká).
    try {
      if (typeof Game.preloadModel === 'function') {
        await Promise.race([
          Game.preloadModel(),
          new Promise((res) => setTimeout(res, 3500)),
        ]);
      }
    } catch (e) { console.warn('[MASTER] preloadModel:', e); }
    ensureLocalPlayer();
    try {
      const sfn = Game.getSpawnPoints || Game.map?.getSpawnPoints ||
        window.GameModules?.map?.getSpawnPoints;
      const spawns = typeof sfn === 'function' ? sfn() : null;
      if (spawns?.length) {
        const s = spawns[0];
        const M = meshOf(Game.localPlayer);
        if (M) M.position.set(s.x ?? 0, s.y ?? 0, s.z ?? 2);
      }
    } catch { /* ignoruj */ }
    syncPlayerVisibility();

    // 3) Síť / boti (ui deleguje menu na Game.start, initNet přímo nevolá)
    try {
      if ((mode === 'host' || mode === 'join') && !netAlreadyRunning(mode) && Game._initNet) {
        await Game._initNet(mode, joinCode);
      } else if (mode === 'single') {
        const sp = Game.spawnBots || window.GameModules?.bots?.spawnBots;
        if (typeof sp === 'function') sp(Game.scene, 5);
      }
    } catch (e) { console.warn('[MASTER] net/bots selhal:', e); }

    // 4) Role (game.js) – seedne i task-bridge; mesh lokála mohl zviditelnit
    try { Game.assignRoles?.(); } catch (e) { console.warn(e); }
    syncPlayerVisibility();

    Game.started = true;
    document.getElementById('menu')?.classList.add('hidden');
    document.getElementById('hud')?.classList.remove('hidden');
    try { Game.renderer?.domElement?.requestPointerLock?.(); } catch { /* nic */ }
    toast(mode === 'single' ? 'SINGLE – hledej tasky, pozor na impostora'
      : mode === 'host' ? 'HOST – pošli kód kamarádům'
      : 'JOIN – připojeno, hodně štěstí');
  })();
  try { await startPromise; } catch (e) { console.warn(e); }
}

// ui.js menu deleguje sem: Game.start(mode, joinCodeString).
Game.start = (mode, joinCode) => coreStart(mode, joinCode);
Game.beginPlay = (mode) => coreStart(mode || Game.mode || 'single', '');

function initMenuFallback() {
  if (document.getElementById('btn-single')?.dataset.wired) return; // ui drátovalo
  const status = (t) => {
    const el = document.getElementById('menu-status');
    if (el) el.textContent = t;
  };
  document.getElementById('btn-single')?.addEventListener('click', () => Game.start('single'));
  document.getElementById('btn-host')?.addEventListener('click', async () => {
    status('Zakládám místnost…');
    await Game.start('host');
    status('');
  });
  document.getElementById('btn-join')?.addEventListener('click', async () => {
    const code = document.getElementById('join-code')?.value.trim().toUpperCase();
    if (!code) { status('Zadej kód místnosti.'); return; }
    status('Připojuji k ' + code + '…');
    await Game.start('join', code);
    status('');
  });
}

/* ---------- 10. Game loop ---------- */
let fpsFrames = 0, fpsTime = 0;
function loop() {
  const dt = Math.min(Game.clock.getDelta(), 0.05);

  if (Game.started) {
    updateMovement(dt);
    try {
      // bots.js nastavují Game._updateBots i Game.updateBots na totéž –
      // volat právě jednou (první existující).
      const ub = Game._updateBots || Game.updateBots || window.GameModules?.bots?.updateBots;
      if (typeof ub === 'function') ub(dt);
    } catch (e) { console.warn(e); }
    try { Game.updateGame?.(dt); } catch (e) { console.warn(e); }
  } else {
    const t = performance.now() * 0.00012;
    Game.camera.position.set(Math.sin(t) * 16, 10, Math.cos(t) * 16);
    Game.camera.lookAt(0, 1, 0);
  }

  Game.renderer.render(Game.scene, Game.camera);

  fpsFrames++; fpsTime += dt;
  if (fpsTime >= 0.5) {
    const el = document.getElementById('fps');
    if (el) el.textContent = Math.round(fpsFrames / fpsTime) + ' FPS';
    fpsFrames = 0; fpsTime = 0;
  }
}

/* ---------- 11. Boot ---------- */
(async function boot() {
  initScene();
  initControls();

  await Promise.all([
    tryLoad('./map.js', 'map'),
    tryLoad('./player.js', 'player'),
    tryLoad('./game.js', 'game'),
    tryLoad('./bots.js', 'bots'),
    tryLoad('./net.js', 'net'),
    tryLoad('./ui.js', 'ui'),
  ]);

  bridgeFallbacks();

  // STL panáka začni tahat hned (nečekej na start – uživatel je v menu).
  // Nikdy nerejectuje (player.js catchuje dovnitř), není co awaitovat.
  try { Game.preloadModel?.(); } catch (e) { console.warn(e); }

  // Menu vlastní ui.js (export initMenu) – fallback jen bez něj.
  if (typeof Game.initMenu === 'function') {
    try { Game.initMenu(); } catch (e) { console.warn(e); initMenuFallback(); }
  } else {
    initMenuFallback();
  }

  Game.renderer.setAnimationLoop(loop);
  console.log('%c[MASTER] ready (rev.3) – window.Game aktivní', 'color:#22d3ee', Game);
})();
