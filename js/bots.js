// ============================================================
// 3D Among Us – BOTI (role: BOTI, soubor: js/bots.js)
// API: spawnBots(scene, count), updateBots(dt) – volá main.js.
// Chytřejší AI: routování přes waypointy (nezasekává se),
// crewmate plní frontu tasků + reportuje + utíká od vraha,
// impostor loví jen osamělé beze svědků + utíká ventem,
// blackout jen do shluku, chytré hlasy při meetingu.
// Komunikace JEN přes window.Game a deklarované funkce
// (killPlayer, reportAs, triggerBlackout, castVote...).
// Zabíjím jen přes Game.killPlayer, reportuji přes Game.reportAs,
// nic přímo nemazat. Tvar hráče čtu přes meshOf (Group i {mesh}).
// ES modul, dt clamp 0.05, minimum alokací ve frame smyčce.
// ============================================================

window.Game = window.Game || { mode: null, players: [], isFPP: true };
const Game = window.Game;

const BOT_SPEED = 2.6;          // chůze crewmate-bota (m/s)
const HUNT_SPEED = 3.1;         // impostor při lovu (pomalejší než sprint 7)
const ARRIVE_R = 0.8;           // jak blízko cíle stačí
const WORK_MIN = 2;             // práce na tasku (s)
const WORK_MAX = 4;
const HUNT_RADIUS = 14;         // lovecký rádius
const SIGHT = 12;               // zrak svědka normálně
const SIGHT_BLACKOUT = 5;       // zrak svědka při výpadku
const CORPSE_SIGHT = 5;         // na jak daleko si bot všimne mrtvoly
const SEPARATION_R = 0.9;       // rozestupy botů
const CLUSTER_R = 6;            // shluk pro blackout (2+ hráčů u sebe)
const STUCK_TIME = 1.0;         // anti-stuck okno (s)
const STUCK_DIST = 0.25;        // pokrok pod touto mezí = zaseklý

const BOT_COLORS = [0x00e5ff, 0x22c55e, 0xeab308, 0xec4899, 0xf97316, 0xa855f7, 0xe5e7eb, 0x84cc16];
const BOT_NAMES = ['Cyan', 'Zelda', 'Míra', 'Růža', 'Oran', 'Fialka', 'Bílý', 'Limet'];

// ---------- Normalizace tvarů hráče (stejná pravidla jako game.js) ----------
function meshOf(p) {
  if (!p) return null;
  if (p.mesh && p.mesh.position) return p.mesh;
  if (p.position && typeof p.position.x === 'number' && p.rotation) return p; // Group z player.js
  return null;
}

function botAlive(p) {
  if (!p) return false;
  if (p.alive === false || p.isDead === true || p.dead === true) return false;
  if (p.userData && p.userData.dead === true) return false;
  return true;
}

function botIsImpostor(p) {
  if (!p) return false;
  if (p.isImpostor === true || p.role === 'impostor') return true;
  if (p.userData && (p.userData.isImpostor === true || p.userData.role === 'impostor')) return true;
  return false;
}

// Stejné pravidlo jako game.js idOf (p.id string > p.name > index).
function botIdOf(p) {
  if (!p) return '?';
  if (typeof p.id === 'string' && p.id) return p.id;
  if (typeof p.name === 'string' && p.name) return p.name;
  const i = Game.players.indexOf(p);
  return 'bot' + (i >= 0 ? i : '?');
}

function distXZ(ax, az, bx, bz) {
  return Math.hypot(ax - bx, az - bz);
}

function distTo(bot, x, z) {
  const m = meshOf(bot);
  if (!m) return Infinity;
  return distXZ(m.position.x, m.position.z, x, z);
}

function isLocal(p) {
  return !!p && (p === Game.localPlayer || p === Game.player || p.isLocal === true || p.userData?.isLocal === true);
}

// ---------- Zdroje pozic z map.js (defenzivně, více cest, cache) ----------
let _tasks = [];
let _vents = [];
let _hubs = [];
let _cacheAt = -10;

function readList(fns) {
  for (const fn of fns) {
    if (typeof fn !== 'function') continue;
    try {
      const arr = fn();
      if (Array.isArray(arr) && arr.length) return arr;
    } catch { /* další cesta */ }
  }
  return null;
}

function refreshWorldCache(force) {
  const now = Game.time || 0;
  if (!force && _tasks.length && (now - _cacheAt) < 2) return;
  _cacheAt = now;
  // Tasky: { x, z } (cíl chůze; terminál stojí na stejném místě)
  const raw = readList([Game.getTaskPositions, Game.map?.getTaskPositions]) || [];
  _tasks = [];
  for (let i = 0; i < raw.length; i++) {
    const pos = raw[i].position || raw[i];
    if (pos && typeof pos.x === 'number') _tasks.push({ x: pos.x, z: pos.z || 0 });
  }
  if (!_tasks.length) {
    _tasks = [
      { x: -18, z: -8 }, { x: -14, z: 8 }, { x: -3, z: -8 },
      { x: 7.5, z: -8 }, { x: 17.5, z: 0 }, { x: 7, z: 6 }, { x: 0, z: 0 },
    ];
  }
  // Venty: { x, z }
  const rv = readList([Game.getVentPositions, Game.map?.getVentPositions]) || [];
  _vents = [];
  for (let i = 0; i < rv.length; i++) {
    const pos = rv[i].position || rv[i];
    if (pos && typeof pos.x === 'number') _vents.push({ x: pos.x, z: pos.z || 0 });
  }
  // Huby pro obcházení zdí: středy místností + střed lodi.
  _hubs = [{ x: 0, z: 0 }];
  try {
    const rooms = Array.isArray(Game.rooms) ? Game.rooms : [];
    for (let i = 0; i < rooms.length; i++) {
      const r = rooms[i];
      if (r && typeof r.minX === 'number') {
        _hubs.push({ x: (r.minX + r.maxX) / 2, z: (r.minZ + r.maxZ) / 2 });
      }
    }
  } catch { /* jen střed */ }
}

function spawnPoints() {
  const raw = readList([Game.getSpawnPoints, Game.map?.getSpawnPoints]) || [];
  if (raw.length) {
    const out = [];
    for (let i = 0; i < raw.length; i++) {
      const p = raw[i].position || raw[i];
      out.push({ x: (p && p.x) || 0, z: (p && p.z) || 0 });
    }
    return out;
  }
  return [{ x: -4, z: -1 }, { x: -2, z: 1 }, { x: 0, z: -1 }, { x: 2, z: 1 }, { x: 4, z: -1 }, { x: 6, z: 1 }];
}

function blockedAt(x, z) {
  try {
    if (typeof Game.isBlocked === 'function') return !!Game.isBlocked(x, z, 0.45);
  } catch { /* ignoruj */ }
  const d = Game.mapDims || { minX: -20, maxX: 20, minZ: -10, maxZ: 10 };
  return x < (d.minX + 0.6) || x > (d.maxX - 0.6) || z < (d.minZ + 0.6) || z > (d.maxZ - 0.6);
}

// ---------- Routování: přímá čára, jinak přes 1–2 huby ----------
// Vzorkuje úsečku po 0.4 m přes Game.isBlocked. Počítá se jen při
// změně cíle / zaseknutí, ne každý frame.
function segFree(ax, az, bx, bz) {
  const d = distXZ(ax, az, bx, bz);
  const steps = Math.max(1, Math.ceil(d / 0.4));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (blockedAt(ax + (bx - ax) * t, az + (bz - az) * t)) return false;
  }
  return !blockedAt(bx, bz);
}

function buildRoute(ax, az, tx, tz) {
  if (segFree(ax, az, tx, tz)) return [{ x: tx, z: tz }];
  let best = null;
  let bestLen = Infinity;
  for (let i = 0; i < _hubs.length; i++) {
    const h = _hubs[i];
    if (!segFree(ax, az, h.x, h.z) || !segFree(h.x, h.z, tx, tz)) continue;
    const len = distXZ(ax, az, h.x, h.z) + distXZ(h.x, h.z, tx, tz);
    if (len < bestLen) { bestLen = len; best = [h]; }
  }
  if (best) return [{ x: best[0].x, z: best[0].z }, { x: tx, z: tz }];
  for (let i = 0; i < _hubs.length; i++) {
    for (let j = 0; j < _hubs.length; j++) {
      if (i === j) continue;
      const a = _hubs[i], b = _hubs[j];
      if (!segFree(ax, az, a.x, a.z) || !segFree(a.x, a.z, b.x, b.z) || !segFree(b.x, b.z, tx, tz)) continue;
      const len = distXZ(ax, az, a.x, a.z) + distXZ(a.x, a.z, b.x, b.z) + distXZ(b.x, b.z, tx, tz);
      if (len < bestLen) { bestLen = len; best = [a, b]; }
    }
  }
  if (best) return [{ x: best[0].x, z: best[0].z }, { x: best[1].x, z: best[1].z }, { x: tx, z: tz }];
  return [{ x: tx, z: tz }]; // nouzově přímo (slide + anti-stuck to dorazí)
}

// ============================================================
// spawnBots(scene, count=5) – volá main.js při SINGLE startu.
// Továrna: player.js createPlayer (přes Game/_createPlayer/window),
// jinak nouzový Capsule+Box panáček (jen povolené geometrie).
// Idempotentní: existující boty jen resetuje (bez duplikátů).
// ============================================================
export function spawnBots(scene = null, count = 5) {
  if (!Array.isArray(Game.players)) Game.players = [];
  const target = scene || Game.scene || null;
  const spawns = spawnPoints();
  refreshWorldCache(true);

  const existing = Game.players.filter((p) => p && p.isBot && !isLocal(p));
  if (existing.length > 0) {
    existing.forEach((b, i) => {
      const s = spawns[(i + 1) % spawns.length];
      setBotPos(b, s.x, s.z);
      const m = meshOf(b);
      if (m) { try { m.visible = true; m.rotation.x = 0; m.rotation.z = 0; } catch { /* nic */ } }
      b.alive = true; b.isDead = false; b.dead = false;
      if (b.userData) b.userData.dead = false;
      b.killCooldown = 0;
      initBrain(b, true);
    });
    console.log('[bots] boti už existují, reset:', existing.length);
    return existing;
  }

  const factory = Game._createPlayer || window.createPlayer || null;
  const made = [];
  const n = Math.max(0, Math.min(count, BOT_NAMES.length));
  for (let i = 0; i < n; i++) {
    const color = BOT_COLORS[i % BOT_COLORS.length];
    const name = 'Bot ' + BOT_NAMES[i % BOT_NAMES.length];
    let bot = null;
    try {
      if (typeof factory === 'function') bot = factory(color, { name });
      else bot = fallbackBot(target, color, name);
    } catch (e) {
      console.warn('[bots] createPlayer selhal, fallback:', e);
      bot = fallbackBot(target, color, name);
    }
    if (!bot || isLocal(bot) || bot === Game.localPlayer) continue; // lokál nikdy botem
    bot.isBot = true;
    bot.isLocal = false;
    bot.isRemote = false;
    if (bot.userData) { bot.userData.isLocal = false; bot.userData.bot = true; bot.userData.name = name; }
    bot.name = name;
    bot.alive = true; bot.isDead = false; bot.dead = false;
    if (!botIsImpostor(bot)) { bot.role = 'crewmate'; bot.isImpostor = false; }
    bot.killCooldown = 0;

    const s = spawns[(i + 1) % spawns.length];
    setBotPos(bot, s.x, s.z);

    if (!Game.players.includes(bot)) Game.players.push(bot);
    initBrain(bot, false);
    made.push(bot);
  }
  console.log('[bots] spawn:', made.length, 'botů');
  return made;
}

// Nouzový panáček bez player.js (Capsule tělo + Box hledí + Cylinder nohy)
function fallbackBot(scene, color, name) {
  const THREE = window.THREE;
  const bot = { name, color, isBot: true, isLocal: false, alive: true, isDead: false, dead: false, role: 'crewmate', isImpostor: false, killCooldown: 0, mesh: null, userData: null };
  if (!scene || !THREE) return bot; // datový záznam bez meshe
  try {
    const g = new THREE.Group();
    g.name = name || 'Bot';
    const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 0.7, 6, 14), mat);
    body.position.y = 0.95;
    body.castShadow = true;
    g.add(body);
    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.22, 0.18),
      new THREE.MeshStandardMaterial({ color: 0x9fd8ff, roughness: 0.2 })
    );
    visor.position.set(0, 1.25, -0.28);
    g.add(visor);
    bot.mesh = g;
    bot.userData = g.userData;
    g.userData.bot = true;
    scene.add(g);
  } catch (e) { console.warn('[bots] fallback mesh:', e); }
  return bot;
}

function setBotPos(bot, x, z) {
  const m = meshOf(bot);
  if (!m) return;
  try {
    if (typeof m.position.set === 'function') m.position.set(x, 0, z);
    else { m.position.x = x; m.position.y = 0; m.position.z = z; }
  } catch { try { m.position.x = x; m.position.z = z; } catch { /* nic */ } }
}

function faceTowards(bot, tx, tz) {
  const m = meshOf(bot);
  if (!m) return;
  try { m.rotation.y = Math.atan2(-(tx - m.position.x), -(tz - m.position.z)); } catch { /* nic */ }
}

// ---------- Brain: každý bot vlastní bot._bot ----------
// { queue, qi, target, route, ri, routeKey, wait, walkT, vx, vz,
//   sabotageT, reportCd, huntCd, ventCd, suspectId, fleeX, fleeZ,
//   fleeT, backT, stuckT, stuckX, stuckZ, stuckN, lastKillSeen,
//   votedMeeting, roamT }
function brainOf(bot) {
  if (!bot._bot) bot._bot = {};
  return bot._bot;
}

function initBrain(bot, keepQueue) {
  const b = brainOf(bot);
  const oldQueue = (keepQueue && Array.isArray(b.queue) && b.queue.length) ? b.queue : null;
  bot._bot = {
    queue: oldQueue || [],
    qi: 0,
    target: null,
    route: [],
    ri: 0,
    routeKey: '',
    wait: 0,
    walkT: 0,
    vx: 0, vz: 0,
    sabotageT: 20 + Math.random() * 25,
    reportCd: 0,
    huntCd: 0,
    ventCd: 0,
    suspectId: null,
    fleeX: 0, fleeZ: 0, fleeT: 0,
    backT: 0,
    stuckT: 0, stuckX: 0, stuckZ: 0, stuckN: 0,
    lastKillSeen: -1,
    votedMeeting: null,
    roamT: 8 + Math.random() * 20, // občasná sociální procházka
  };
  if (!oldQueue) buildQueue(bot);
  else {
    const bb = brainOf(bot);
    bb.target = bb.queue[0] || null;
  }
}

// Fronta 3–4 tasků, rozhozené po mapě; neber task, na který už jde jiný bot.
function buildQueue(bot) {
  const b = brainOf(bot);
  refreshWorldCache(false);
  const used = new Set();
  for (const o of Game.players) {
    if (o === bot || !o || !o.isBot || !o._bot || !o._bot.target) continue;
    used.add(o._bot.target.x + ',' + o._bot.target.z);
  }
  const free = [];
  for (let i = 0; i < _tasks.length; i++) {
    if (!used.has(_tasks[i].x + ',' + _tasks[i].z)) free.push(_tasks[i]);
  }
  const pool = free.length >= 3 ? free : _tasks.slice();
  // Zamíchej a vezmi 3–4 různé
  for (let i = pool.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    const t = pool[i]; pool[i] = pool[j]; pool[j] = t;
  }
  const count = Math.min(pool.length, 3 + ((Math.random() * 2) | 0));
  b.queue = pool.slice(0, Math.max(1, count));
  b.qi = 0;
  b.target = b.queue[0] || null;
  b.routeKey = '';
}

function nextInQueue(bot) {
  const b = brainOf(bot);
  b.qi++;
  if (b.qi >= b.queue.length) buildQueue(bot);
  else {
    b.target = b.queue[b.qi];
    b.routeKey = '';
  }
  b.wait = 0;
}

// Cíl pohybu: route cache (přepočet jen při změně cíle).
function currentWaypoint(bot) {
  const b = brainOf(bot);
  const t = b.target;
  if (!t) return null;
  const m = meshOf(bot);
  if (!m) return null;
  const key = t.x + ',' + t.z;
  if (key !== b.routeKey || !b.route || !b.route.length) {
    b.route = buildRoute(m.position.x, m.position.z, t.x, t.z);
    b.ri = 0;
    b.routeKey = key;
  }
  while (b.ri < b.route.length) {
    const wp = b.route[b.ri];
    if (distXZ(m.position.x, m.position.z, wp.x, wp.z) <= ARRIVE_R) b.ri++;
    else return wp;
  }
  return t;
}

// ============================================================
// updateBots(dt) – volá main.js každý frame.
// 'playing' = pohyb+AI, 'meeting' = jen chytré hlasování.
// ============================================================
export function updateBots(dt) {
  if (Game.state !== 'meeting') {
    if (Game.state !== 'playing') return;
  }
  const step = Math.min(Math.max(dt || 0.016, 0.0001), 0.05);
  refreshWorldCache(false);

  if (Game.state === 'meeting') {
    meetingVotes();
    return;
  }

  const list = Game.players;
  for (let i = 0; i < list.length; i++) {
    const bot = list[i];
    if (!bot || !bot.isBot || isLocal(bot) || !botAlive(bot)) continue;
    const b = brainOf(bot);
    // Tikání časovačů (game.js tiká killCooldown globálně – tady jen brain)
    if ((b.reportCd || 0) > 0) b.reportCd -= step;
    if ((b.huntCd || 0) > 0) b.huntCd -= step;
    if ((b.ventCd || 0) > 0) b.ventCd -= step;
    if ((b.roamT || 0) > 0) b.roamT -= step;
    try {
      watchForKill(bot, b); // viděl jsem vraždu? -> podezřelý + útěk
      if (botIsImpostor(bot)) updateImpostor(bot, b, step);
      else updateCrewmate(bot, b, step);
    } catch (e) { console.warn('[bots] update selhal:', e); }
  }
}

// ---------- Plynulý krok k cíli (ACCEL lerp, zpomalení u cíle) ----------
// Separace SEPARATION_R, kolize slide, natáčení čelem, animace chůze.
// Vrací zbývající vzdálenost k FINÁLNÍMU cíli (ne waypointu).
function stepTowards(bot, b, tx, tz, step, speed) {
  const m = meshOf(bot);
  if (!m) return Infinity;
  const px = m.position.x;
  const pz = m.position.z;
  const dx = tx - px;
  const dz = tz - pz;
  const dist = Math.hypot(dx, dz);
  if (dist < 1e-4) return distXZ(px, pz, b.target ? b.target.x : tx, b.target ? b.target.z : tz);

  // Zpomal u cíle (lidské dobrzdění), zrychli na trase
  let sp = speed;
  if (dist < 1.2) sp = Math.max(0.5, speed * (dist / 1.2));

  // Separace od živých (nelez do sebe)
  let sx = 0, sz = 0;
  const list = Game.players;
  for (let i = 0; i < list.length; i++) {
    const o = list[i];
    if (o === bot || !o) continue;
    const om = meshOf(o);
    if (!om) continue;
    const ox = om.position.x - px;
    const oz = om.position.z - pz;
    const d = Math.hypot(ox, oz);
    if (d > 1e-4 && d < SEPARATION_R) {
      const push = (SEPARATION_R - d) / SEPARATION_R;
      sx -= (ox / d) * push * sp;
      sz -= (oz / d) * push * sp;
    }
  }

  const inv = 1 / dist;
  const wantX = dx * inv * sp + sx;
  const wantZ = dz * inv * sp + sz;
  // Plynulost: exponenciální náběh rychlosti (žádné trhání)
  const blend = 1 - Math.exp(-10 * step);
  b.vx = (b.vx || 0) + (wantX - (b.vx || 0)) * blend;
  b.vz = (b.vz || 0) + (wantZ - (b.vz || 0)) * blend;

  let vx = b.vx * step;
  let vz = b.vz * step;
  const maxStep = Math.min(dist, sp * step * 1.5);
  const vl = Math.hypot(vx, vz);
  if (vl > maxStep && vl > 1e-6) { vx = vx / vl * maxStep; vz = vz / vl * maxStep; }

  // Kolize: celý krok, pak jen X, pak jen Z (slide podle stěn)
  const nx = px + vx;
  const nz = pz + vz;
  if (!blockedAt(nx, nz)) {
    m.position.x = nx; m.position.z = nz;
  } else if (!blockedAt(nx, pz)) {
    m.position.x = nx; b.vz = 0;
  } else if (!blockedAt(px, nz)) {
    m.position.z = nz; b.vx = 0;
  } else {
    b.vx = 0; b.vz = 0;
  }
  m.position.y = 0;

  if (Math.abs(vx) + Math.abs(vz) > 1e-5) {
    try { m.rotation.y = Math.atan2(-vx, -vz); } catch { /* nic */ }
  }
  animateWalk(bot, b, step);
  const t = b.target;
  return t ? distXZ(m.position.x, m.position.z, t.x, t.z) : dist;
}

function animateWalk(bot, b, step) {
  try {
    const parts = bot.userData?.parts || bot.parts;
    if (!parts) return;
    b.walkT = (b.walkT || 0) + step * 8;
    const sw = Math.sin(b.walkT) * 0.5;
    if (parts.legL) parts.legL.rotation.x = sw;
    if (parts.legR) parts.legR.rotation.x = -sw;
    if (parts.armL) parts.armL.rotation.x = -sw * 0.8;
    if (parts.armR) parts.armR.rotation.x = sw * 0.8;
  } catch { /* ignoruj */ }
}

// Anti-stuck: 1 s bez pokroku -> couvni + oklika přes hub.
// Vrací true když právě řešíme zaseknutí (volající přeskočí logiku).
function stuckCheck(bot, b, finalDist, step) {
  const m = meshOf(bot);
  if (!m) return false;
  // Couvání po zaseknutí
  if ((b.backT || 0) > 0) {
    b.backT -= step;
    const ry = m.rotation.y;
    const bx = m.position.x + Math.sin(ry) * 2.0 * step;
    const bz = m.position.z + Math.cos(ry) * 2.0 * step;
    if (!blockedAt(bx, bz)) { m.position.x = bx; m.position.z = bz; }
    return true;
  }
  if (b.stuckX === undefined) { b.stuckX = m.position.x; b.stuckZ = m.position.z; b.stuckT = 0; return false; }
  b.stuckT = (b.stuckT || 0) + step;
  if (b.stuckT >= STUCK_TIME) {
    const moved = distXZ(m.position.x, m.position.z, b.stuckX, b.stuckZ);
    b.stuckX = m.position.x; b.stuckZ = m.position.z; b.stuckT = 0;
    if (moved < STUCK_DIST && finalDist > ARRIVE_R * 2) {
      b.stuckN = (b.stuckN || 0) + 1;
      b.backT = 0.4; // couvni
      b.vx = 0; b.vz = 0;
      if (b.stuckN >= 3) {
        // Třetí zásek: vzdej cíl, oklika přes náhodný hub / nový task
        b.stuckN = 0;
        if (_hubs.length) {
          const h = _hubs[(Math.random() * _hubs.length) | 0];
          b.target = { x: h.x, z: h.z, detour: true };
          b.routeKey = '';
        } else nextInQueue(bot);
      } else {
        b.routeKey = ''; // přepočítej routu (najde jiný hub)
      }
      return true;
    }
    b.stuckN = 0;
  }
  return false;
}

// ---------- Viděl jsem vraždu? (nový Game.lastKill + byl jsem blízko) ----------
// Podezřelého si pamatuju (brain.suspectId) -> útěk + hlas při meetingu.
// game.js ho zároveň zapsal do witnesses (stejná vzdálenost) – sedí.
function watchForKill(bot, b) {
  try {
    const lk = Game.lastKill;
    if (!lk || lk.time === b.lastKillSeen) return;
    b.lastKillSeen = lk.time;
    if (botIsImpostor(bot)) return; // kolegu neprozradím
    if (!lk.killerId) return;
    const corpse = (Game.corpses || []).find((c) => c && (c.victimId === lk.victimId || c.id === lk.victimId));
    const cx = corpse ? corpse.x : null;
    if (cx === null || typeof cx !== 'number') return;
    const range = Game.blackout ? SIGHT_BLACKOUT : SIGHT;
    if (distTo(bot, corpse.x, corpse.z) > range) return; // neviděl jsem to
    // VIDĚL: zapamatuj vraha, uteč od něj
    b.suspectId = lk.killerId;
    const killer = Game.players.find((p) => p && botIdOf(p) === lk.killerId);
    const km = killer && meshOf(killer);
    const m = meshOf(bot);
    if (km && m) {
      const dx = m.position.x - km.position.x;
      const dz = m.position.z - km.position.z;
      const d = Math.hypot(dx, dz) || 1;
      b.fleeX = m.position.x + (dx / d) * 6;
      b.fleeZ = m.position.z + (dz / d) * 6;
      b.fleeT = 4; // 4 s útěk pryč od vraha
      b.routeKey = '';
    }
  } catch { /* ignoruj */ }
}

function nearestCorpse(maxD, bot) {
  let best = null;
  let bestD = maxD;
  const list = Game.corpses || [];
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (!c || c.reported) continue;
    const d = distTo(bot, c.x, c.z);
    if (d < bestD) { bestD = d; best = c; }
  }
  return best;
}

// ---------- CREWMATE-BOT: fronta tasků + report + útěk + social ----------
function updateCrewmate(bot, b, step) {
  // 1) Útěk od vraha má přednost
  if ((b.fleeT || 0) > 0) {
    b.fleeT -= step;
    const m = meshOf(bot);
    if (m && !blockedAt(b.fleeX, b.fleeZ)) {
      stepTowards(bot, b, b.fleeX, b.fleeZ, step, BOT_SPEED + 0.6);
    } else {
      b.fleeT = 0; // cíl útěku je ve zdi – dost
    }
    if (b.fleeT <= 0) { b.routeKey = ''; }
    return;
  }

  // 2) Mrtvola do 5 m -> jdi k ní a zavolej meeting
  if ((b.reportCd || 0) <= 0) {
    const corpse = nearestCorpse(CORPSE_SIGHT, bot);
    if (corpse) {
      const d = stepTowards(bot, b, corpse.x, corpse.z, step, BOT_SPEED + 0.4);
      stuckCheck(bot, b, d, step);
      if (d <= (Game.reportRange || 3.2)) {
        try {
          if (typeof Game.reportAs === 'function' && Game.reportAs(bot, corpse)) {
            b.reportCd = 20;
            return;
          }
        } catch { /* ignoruj */ }
        b.reportCd = 5;
      }
      return;
    }
  }

  // 3) Práce na tasku: stůj 2–4 s a koukej do terminálu
  if ((b.wait || 0) > 0) {
    b.wait -= step;
    const t = b.target;
    if (t) faceTowards(bot, t.x, t.z);
    b.vx = 0; b.vz = 0;
    if (b.wait <= 0) {
      // Bot-crewmate dokončil úkol → do společného postupu posádky
      if (t && !t.detour && !botIsImpostor(bot)) {
        try { Game.onBotTaskDone?.(bot); } catch { /* nic */ }
      }
      nextInQueue(bot);
    }
    return;
  }

  // 4) Občasná sociální procházka (kamery / k ostatním, proti shlukování)
  if ((b.roamT || 0) <= 0 && (!b.target || b.target.detour)) {
    b.roamT = 15 + Math.random() * 25;
    const roam = pickRoamTarget(bot);
    if (roam) {
      b.queue = [roam];
      b.qi = 0;
      b.target = roam;
      b.routeKey = '';
    }
  }

  // 5) Chůze k cíli po routě
  if (!b.target) nextInQueue(bot);
  const wp = currentWaypoint(bot);
  if (!wp) { nextInQueue(bot); return; }
  const d = stepTowards(bot, b, wp.x, wp.z, step, BOT_SPEED);
  if (stuckCheck(bot, b, d, step)) return;
  if (d <= ARRIVE_R && wp === b.target && !b.target.detour) {
    b.wait = WORK_MIN + Math.random() * (WORK_MAX - WORK_MIN);
  } else if (d <= ARRIVE_R && b.target && b.target.detour) {
    nextInQueue(bot); // oklika hotová – zpět na tasky
  }
}

// Kamery (Game.camSpots z mapy) nebo náhodný živý hráč – jen se projít.
function pickRoamTarget(bot) {
  try {
    if (Math.random() < 0.5 && Array.isArray(Game.camSpots) && Game.camSpots.length) {
      const c = Game.camSpots[(Math.random() * Game.camSpots.length) | 0];
      if (c && typeof c.x === 'number' && !blockedAt(c.x, c.z || 0)) {
        return { x: c.x, z: c.z || 0, detour: true };
      }
    }
  } catch { /* fallthrough */ }
  const alive = [];
  const list = Game.players;
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (p !== bot && botAlive(p)) alive.push(p);
  }
  if (alive.length && Math.random() < 0.7) {
    const p = alive[(Math.random() * alive.length) | 0];
    const m = meshOf(p);
    if (m) {
      // Kousek vedle hráče (ne na něj – separace), jen když volno
      const a = Math.random() * Math.PI * 2;
      const x = m.position.x + Math.cos(a) * 2.5;
      const z = m.position.z + Math.sin(a) * 2.5;
      if (!blockedAt(x, z)) return { x, z, detour: true };
    }
  }
  if (_hubs.length) {
    const h = _hubs[(Math.random() * _hubs.length) | 0];
    return { x: h.x, z: h.z, detour: true };
  }
  return null;
}

// ---------- IMPOSTOR-BOT: fake tasky + lov osamělých + vent + blackout ----------
function updateImpostor(bot, b, step) {
  // Blackout jen do shluku 2+ hráčů (jinak je to plýtvání)
  b.sabotageT -= step;
  if (b.sabotageT <= 0) {
    b.sabotageT = 30 + Math.random() * 30;
    if (countNearbyAlive(bot, CLUSTER_R) >= 2) {
      try { if (typeof Game.triggerBlackout === 'function') Game.triggerBlackout(bot); } catch { /* ignoruj */ }
    }
  }

  // Útěk ventem po killu: doběhni k nejbližšímu ventu, pak teleport jinam
  if (b.escape) {
    updateEscape(bot, b, step);
    return;
  }

  // Kill cooldown -> předstírej tasky jako crewmate (krycí chování)
  if ((bot.killCooldown || 0) > 0 || (b.huntCd || 0) > 0) {
    updateFakeTasks(bot, b, step);
    return;
  }

  // Lov: nejbližší živý crewmate v rádiu
  const victim = nearestVictim(bot);
  if (victim) {
    const vm = meshOf(victim);
    const d = stepTowards(bot, b, vm.position.x, vm.position.z, step, HUNT_SPEED);
    if (stuckCheck(bot, b, d, step)) return;
    if (d <= (Game.killRange || 2.5)) {
      if (unseenKill(bot, victim)) {
        let ok = false;
        try {
          if (typeof Game.killPlayer === 'function') ok = Game.killPlayer(victim, bot, false);
          else ok = localKill(bot, victim); // nouzově bez game.js
        } catch (e) { console.warn('[bots] kill selhal:', e); }
        if (ok && _vents.length >= 2) {
          b.escape = true; // rychle pryč ventem
          b.ventCd = 8;
        } else {
          b.huntCd = 6;
          nextInQueue(bot); // žádný vent – zmiz k taskům
        }
        return;
      }
      // Svědek na blízku – nekilluj, vypadni (alibi u tasků), chvíli klid
      b.huntCd = 8;
      nextInQueue(bot);
      return;
    }
    return;
  }

  // Nikdo vhodný poblíž – fake tasky
  updateFakeTasks(bot, b, step);
}

// Krycí chování: stejná fronta tasků + postůj u terminálu jako crewmate.
function updateFakeTasks(bot, b, step) {
  if ((b.wait || 0) > 0) {
    b.wait -= step;
    const t = b.target;
    if (t) faceTowards(bot, t.x, t.z);
    b.vx = 0; b.vz = 0;
    if (b.wait <= 0) nextInQueue(bot);
    return;
  }
  if (!b.target) nextInQueue(bot);
  const wp = currentWaypoint(bot);
  if (!wp) { nextInQueue(bot); return; }
  const d = stepTowards(bot, b, wp.x, wp.z, step, BOT_SPEED);
  if (stuckCheck(bot, b, d, step)) return;
  if (d <= ARRIVE_R && wp === b.target && !b.target.detour) {
    b.wait = WORK_MIN + Math.random() * (WORK_MAX - WORK_MIN);
  } else if (d <= ARRIVE_R && b.target && b.target.detour) {
    nextInQueue(bot);
  }
}

// Po killu: k nejbližšímu ventu, u něj teleport na jiný (Game.tryVent
// umí jen lokála – bot si pozici nastaví sám, nic nemaže).
function updateEscape(bot, b, step) {
  if (!_vents.length) { b.escape = false; return; }
  const m = meshOf(bot);
  if (!m) { b.escape = false; return; }
  let best = null;
  let bestD = Infinity;
  for (let i = 0; i < _vents.length; i++) {
    const d = distXZ(m.position.x, m.position.z, _vents[i].x, _vents[i].z);
    if (d < bestD) { bestD = d; best = _vents[i]; }
  }
  if (!best) { b.escape = false; return; }
  const d = stepTowards(bot, b, best.x, best.z, step, HUNT_SPEED + 0.4);
  if (stuckCheck(bot, b, d, step)) return;
  if (d <= 1.0) {
    // "Prolez ventem": jen do PROPOJENÉHO ventu (stejná pravidla jako hráč)
    const bi = _vents.indexOf(best);
    const conn = Game.map && Game.map.VENT_CONNECTIONS && Game.map.VENT_CONNECTIONS[bi];
    const others = [];
    if (conn && conn.length) {
      for (const j of conn) if (_vents[j]) others.push(_vents[j]);
    } else {
      for (let i = 0; i < _vents.length; i++) if (_vents[i] !== best) others.push(_vents[i]);
    }
    if (others.length) {
      const dest = others[(Math.random() * others.length) | 0];
      try {
        if (typeof m.position.set === 'function') m.position.set(dest.x, 0, dest.z);
        else { m.position.x = dest.x; m.position.z = dest.z; }
        m.position.y = 0;
      } catch { /* nic */ }
    }
    b.escape = false;
    b.huntCd = 10; // po ventu chvíli klid (alibi)
    b.vx = 0; b.vz = 0;
    nextInQueue(bot);
  }
}

function countNearbyAlive(bot, radius) {
  let n = 0;
  const m = meshOf(bot);
  if (!m) return 0;
  const list = Game.players;
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (p === bot || !botAlive(p)) continue;
    const pm = meshOf(p);
    if (pm && distXZ(m.position.x, m.position.z, pm.position.x, pm.position.z) <= radius) n++;
  }
  return n;
}

// Nejbližší živý crewmate (ne já, ne mrtvý, ne kolega impostor).
function nearestVictim(bot) {
  let best = null;
  let bestD = HUNT_RADIUS;
  const list = Game.players;
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (p === bot || !botAlive(p)) continue;
    if (botIsImpostor(p)) continue;
    const d = distTo(bot, meshOf(p).position.x, meshOf(p).position.z);
    if (d < bestD) { bestD = d; best = p; }
  }
  return best;
}

// Kill jen když se NIKDO nedívá: žádný jiný živý crewmate
// v SIGHT (12 m, při blackoutu 5 m) od oběti. Kolega nevadí.
function unseenKill(killer, victim) {
  const range = Game.blackout ? SIGHT_BLACKOUT : SIGHT;
  const vm = meshOf(victim);
  if (!vm) return false;
  const list = Game.players;
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    if (p === killer || p === victim) continue;
    if (!botAlive(p)) continue;
    if (botIsImpostor(p)) continue;
    const pm = meshOf(p);
    if (pm && distXZ(pm.position.x, pm.position.z, vm.position.x, vm.position.z) <= range) return false;
  }
  return true;
}

// Nouzový kill bez game.js (jen flagy + položení postavy, nic nemazat)
function localKill(killer, victim) {
  victim.alive = false; victim.isDead = true; victim.dead = true;
  if (victim.userData) victim.userData.dead = true;
  killer.killCooldown = 12;
  const m = meshOf(victim);
  if (m) { try { m.rotation.z = Math.PI / 2; } catch { /* nic */ } }
  Game.corpses = Game.corpses || [];
  const pos = meshOf(victim)?.position;
  Game.corpses.push({
    id: 'corpse_' + botIdOf(victim), victimId: botIdOf(victim),
    victimName: victim.name || botIdOf(victim),
    x: pos ? pos.x : 0, y: 0, z: pos ? pos.z : 0, time: Game.time || 0, mesh: null,
  });
  try { if (typeof Game.checkWin === 'function') Game.checkWin(); } catch { /* nic */ }
  return true;
}

// ---------- Chytré hlasování botů při meetingu ----------
// game.js by za 2–9 s odhlasovalo za boty náhodně (scheduleBotVotes).
// Kdo má důvod (svědek / obviněný / impostor s plánem), hlasuje HNED
// přes Game.castVote – game.js dvojhlas ignoruje, takže se nic nerozbije.
function meetingVotes() {
  const meeting = Game.meeting;
  if (!meeting || meeting.done) return;
  const cast = typeof Game.castVote === 'function' ? Game.castVote
    : (window.GameModules && window.GameModules.game && window.GameModules.game.castVote) || null;
  if (typeof cast !== 'function') return;
  const votes = meeting.votes || {};
  const list = Game.players;
  for (let i = 0; i < list.length; i++) {
    const bot = list[i];
    if (!bot || !bot.isBot || isLocal(bot) || !botAlive(bot)) continue;
    const b = brainOf(bot);
    if (b.votedMeeting === meeting) continue;
    const me = botIdOf(bot);
    if (votes[me] !== undefined) { b.votedMeeting = meeting; continue; } // už hlasoval (timer)
    const pick = smartVoteFor(bot, b, votes);
    if (pick === null) continue; // zatím se zdržím, timer game.js rozhodne
    try {
      if (cast(bot, pick)) b.votedMeeting = meeting;
    } catch { /* ignoruj */ }
  }
}

function smartVoteFor(bot, b, votes) {
  const me = botIdOf(bot);
  // Kdo hlasoval proti mně? (obrana) – predikát mimo smyčku (JSHint W083).
  const voterById = (voterId) => (q) => q && botIdOf(q) === voterId && botAlive(q);
  let accuser = null;
  for (const voterId of Object.keys(votes)) {
    if (votes[voterId] === me) {
      const p = Game.players.find(voterById(voterId));
      if (p && p !== bot) { accuser = p; break; }
    }
  }
  if (botIsImpostor(bot)) {
    // Impostor: obviněn -> hlas pro žalobce (nikdy kolega); jinak crewmate.
    if (accuser && !botIsImpostor(accuser)) return accuser;
    const crew = [];
    const list = Game.players;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p !== bot && botAlive(p) && !botIsImpostor(p)) crew.push(p);
    }
    if (accuser && botIsImpostor(accuser) && crew.length) {
      return crew[(Math.random() * crew.length) | 0]; // žalobce je kolega – deflectuj jinam
    }
    return crew.length ? crew[(Math.random() * crew.length) | 0] : '__skip';
  }
  // Crewmate: viděl jsem vraha -> proti němu; obviněn -> proti žalobci.
  if (b.suspectId) {
    const s = Game.players.find((p) => p && botIdOf(p) === b.suspectId && botAlive(p));
    if (s && s !== bot) return s;
    b.suspectId = null; // podezřelý je pryč – zapomeň
  }
  if (accuser) return accuser;
  return null; // bez info se zdržím – rozhodne timer game.js
}

// ---------- Zrcadlo na window.Game (pro main.js + ostatní role) ----------
Game.spawnBots = spawnBots;
Game.updateBots = updateBots;
Game._updateBots = Game._updateBots || updateBots;

export default { spawnBots, updateBots };
console.log('[bots.js] BOTI ready – chytrá AI: routy, fronty tasků, lov beze svědků, vent-útěk, hlasy.');
