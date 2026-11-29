// ============================================================
// 3D Among Us – LOGIKA (role: LOGIKA, soubor: js/game.js)
// Role, kill E (2.5 m), report R, voting, win check, blackout (Q).
// Questy: 6 typů (wires/download/scan/fuel/reactor/oxygen), dosah E 2.6 m,
// scan = stůj 10 s v kruhu + fuel donáška se řídí zde v updateGame,
// mrtvoly + scan-kruh z Box/Sphere/Cylinder (žádné modely).
// Komunikuje JEN přes window.Game + výše uvedené funkce jiných rolí.
// Neměním soubory ostatních rolí. Geometrie jen Box/Sphere/Cylinder (mrtvoly, kruh).
// Funguje jako ES modul (importmap three@0.160.0), ale THREE nepotřebuje.
// main.js mapuje exporty: assignRoles, tryKill, tryReport, updateGame.
// Zbytek nabízím přes window.Game (killPlayer, startMeeting, ...)
// pro bots.js / net.js / ui.js.
// ============================================================

window.Game = window.Game || { mode: null, players: [], isFPP: true };
const Game = window.Game;

// ---------- Konstanty ----------
const KILL_RANGE = 2.5;        // dosah killu (zadání)
const TASK_RANGE = 2.6;
const TASKS_PER_PLAYER = 5;
const EMERGENCY_RANGE = 1.9;   // dosah na tlačítko nouzové schůzky (m)
const EMERGENCY_COOLDOWN = 15; // s po startu kola / po hlasování
const EMERGENCY_USES = 1;      // kolikrát smí jeden hráč tlačítko zmáčknout   // kolik úkolů dostane každý člen posádky (lidé i boti)        // dosah questů na E (zadání – stejně jako ui.js)
const REPORT_RANGE = 3.2;      // dosah reportu mrtvoly
const KILL_COOLDOWN = 12;      // s mezi killy jednoho impostora
const WITNESS_RANGE = 12;      // svědek killu (normálně)
const WITNESS_BLACKOUT = 5;    // svědek killu při blackoutu
const MEETING_TIME = 30;       // délka hlasování (s)
const BLACKOUT_DURATION = 25;  // jak dlouho tma trvá
const BLACKOUT_COOLDOWN = 40;  // jak často může impostor zhasnout
const WIN_CHECK_EVERY = 0.5;
const SCAN_TIME = 10;          // stůj v kruhu (s) – MedBay scan
const FUEL_FILL = 3;           // držení kanystru (s) – řeší ui.js openFuel

// ---------- Výchozí stav (nepřepisuji co už nastavil main.js) ----------
function ensureDefaults() {
  if (!Array.isArray(Game.players)) Game.players = [];
  if (Game.state === undefined) Game.state = 'lobby'; // lobby|playing|meeting|ended
  if (!Array.isArray(Game.corpses)) Game.corpses = [];
  if (Game.meeting === undefined) Game.meeting = null;
  if (Game.winner === undefined) Game.winner = null;
  if (Game.blackout === undefined) Game.blackout = false;
  if (Game.killRange === undefined) Game.killRange = KILL_RANGE;
  if (Game.taskRange === undefined) Game.taskRange = TASK_RANGE;
  if (Game.reportRange === undefined) Game.reportRange = REPORT_RANGE;
  if (Game.blackoutReadyAt === undefined) Game.blackoutReadyAt = 0;
  if (Game.blackoutUntil === undefined) Game.blackoutUntil = 0;
  if (Game.time === undefined) Game.time = 0;
  if (Game.lastKill === undefined) Game.lastKill = null;
  Game._winT = Game._winT || 0;
  Game._botVoteTimers = Game._botVoteTimers || [];
}
ensureDefaults();

// ---------- Pomocné: normalizace různých tvarů hráče ----------
// main.js fallback: { mesh, dead, ... }
// player.js: THREE.Group přímo (pozice v .position, mrtvý flag kdekoliv)
// net.js: { id, x,y,z, rot, mesh, isDead, ... }
// Proto čtu/zapisuji všechny konvence současně.
function meshOf(p) {
  if (!p) return null;
  if (p.mesh && p.mesh.position) return p.mesh;
  if (p.position && typeof p.position.x === 'number' && p.rotation) return p; // Group
  return null;
}

function posOf(p) {
  if (!p) return null;
  const m = meshOf(p);
  if (m) return m.position;
  if (typeof p.x === 'number') return { x: p.x, y: p.y || 0, z: p.z || 0 };
  return null;
}

function idOf(p) {
  if (!p) return '?';
  if (typeof p.id === 'string' && p.id) return p.id;
  if (typeof p.name === 'string' && p.name) return p.name;
  const i = Game.players.indexOf(p);
  return 'p' + (i >= 0 ? i : Math.random().toString(36).slice(2, 6));
}

function nameOf(p) {
  if (p && typeof p.name === 'string' && p.name) return p.name;
  if (p && p.userData && typeof p.userData.name === 'string') return p.userData.name;
  const i = Game.players.indexOf(p);
  return 'Hráč ' + (i >= 0 ? i + 1 : '?');
}

function colorOf(p) {
  if (!p) return '#888';
  const c = p.color ?? p.userData?.color;
  if (typeof c === 'number') return '#' + c.toString(16).padStart(6, '0');
  if (typeof c === 'string') return c;
  return '#888';
}

export function isAlive(p) {
  if (!p) return false;
  if (p.alive === false) return false;
  if (p.isDead === true) return false;
  if (p.dead === true) return false;
  if (p.userData && p.userData.dead === true) return false;
  return true;
}

export function isImpostor(p) {
  if (!p) return false;
  return p.isImpostor === true || p.role === 'impostor';
}

function setAlive(p, alive) {
  p.alive = alive;
  p.isDead = !alive;
  p.dead = !alive;
  if (p.userData) p.userData.dead = !alive;
}

function setImpostor(p, b) {
  p.isImpostor = !!b;
  p.role = b ? 'impostor' : 'crewmate';
  if (p.userData) {
    p.userData.isImpostor = !!b;
    p.userData.role = b ? 'impostor' : 'crewmate';
  }
}

function distXZ(a, b) {
  const pa = posOf(a);
  const pb = b && typeof b.x === 'number' ? b : posOf(b);
  if (!pa || !pb) return Infinity;
  const dx = pa.x - pb.x;
  const dz = pa.z - pb.z;
  return Math.hypot(dx, dz);
}

function alivePlayers() {
  return Game.players.filter(isAlive);
}

function aliveImpostors() {
  return Game.players.filter((p) => isAlive(p) && isImpostor(p));
}

function aliveCrewmates() {
  return Game.players.filter((p) => isAlive(p) && !isImpostor(p));
}

export function getLocalPlayer() {
  if (Game.localPlayer && Game.players.includes(Game.localPlayer)) return Game.localPlayer;
  if (Game.player && Game.players.includes(Game.player)) return Game.player; // player.js
  const lp = Game.players.find((p) => p && (p.isLocal || p.userData?.isLocal));
  if (lp) return lp;
  return Game.players[0] || null;
}

function toast(msg, ms = 2500) {
  try {
    if (typeof Game.showToast === 'function') { Game.showToast(msg, ms); return; }
  } catch { /* fallback */ }
  const el = document.getElementById('msg-toast');
  if (!el) { console.log('[game]', msg); return; }
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.add('hidden'), ms);
}

function hint(msg) {
  const el = document.getElementById('hint');
  if (el) el.textContent = msg;
}

function uiHook(name, ...args) {
  try {
    if (window.UI && typeof window.UI[name] === 'function') window.UI[name](...args);
  } catch { /* ui.js nemusí existovat – ignoruj */ }
}

function netSend(fnName, ...args) {
  try {
    if (typeof Game[fnName] === 'function') { Game[fnName](...args); return; }
  } catch (e) { console.warn('[game] netSend', fnName, e); }
  try {
    if (window.Net && typeof window.Net.sendAll === 'function') {
      // nouzový překlad na protokol net.js
      if (fnName === 'netSendKill') window.Net.sendKill?.(args[0]);
      if (fnName === 'netSendReport') window.Net.sendReport?.(args[0]);
      if (fnName === 'netSendVote') window.Net.sendVote?.(args[0]);
    }
  } catch { /* ignoruj */ }
}

// ============================================================
// assignRoles(total=6, impostors=1) – 6 hráčů, 1 impostor.
// Pracuje s existujícím Game.players (boti/síť), nic nemaže.
// Volá main.js po startu bez argumentů.
// ============================================================
export function assignRoles(total = 6, impostors = 1) {
  ensureDefaults();
  const n = Game.players.length;
  if (n === 0) {
    console.warn('[game] assignRoles: žádní hráči (boti/síť ještě neběží).');
    return [];
  }
  // Zajisti id/name/živost na všech tvarech hráče
  Game.players.forEach((p, i) => {
    if (!p) return;
    if (p.id === undefined) p.id = 'p' + i;
    if (p.name === undefined) p.name = 'Hráč ' + (i + 1);
    if (p.userData && p.userData.bot === undefined && p.isBot) p.userData.bot = true;
    setAlive(p, true);
    setImpostor(p, false);
    p.killCooldown = 0;
    const m = meshOf(p);
    if (m) { m.visible = true; m.rotation.x = 0; m.rotation.z = 0; }
  });

  // Zamíchej a vyber impostory (lokální hráč může být impostor – férová náhoda)
  const idx = Game.players.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  const count = Math.max(1, Math.min(impostors, Game.players.length - 1));
  const chosen = idx.slice(0, count);
  chosen.forEach((i) => setImpostor(Game.players[i], true));

  // Reset stavu kola
  Game.corpses = [];
  clearCorpseMeshes();
  Game.meeting = null;
  Game.winner = null;
  Game.state = 'playing';
  Game.time = 0;
  Game.blackoutReadyAt = 0;
  Game.blackoutUntil = 0;
  Game.lastKill = null;
  hideVoting();
  hideEnd();

  const local = getLocalPlayer();
  const role = local && isImpostor(local) ? 'IMPOSTOR' : 'CREWMATE';
  const localImp = role === 'IMPOSTOR';
  // ui.js setRole(isImpostor:boolean) – nastaví Game.isImpostor, label i KILL/VENT tlačítka
  uiHook('setRole', localImp);
  Game.isImpostor = localImp;
  try { Game.setRole?.(localImp); } catch { /* když ho dodá jiná role */ }
  const rl = document.getElementById('role-label');
  if (rl) {
    rl.textContent = role;
    rl.classList.toggle('impostor', localImp);
  }
  // Reset UI mrtvosti z minulého kola (ui.js si drží vlastní flag)
  Game.isDead = false;
  uiHook('setDead', false);
  // Společný postup posádky: každý crewmate má TASKS_PER_PLAYER úkolů,
  // posádka vyhraje, když je splní všichni dohromady (lidé i boti).
  // ui.js si podle Game.roundId vylosuje VLASTNÍ seznam úkolů lokálního hráče.
  Game.roundId = (Game.roundId || 0) + 1;
  Game.tasksPerPlayer = Game.tasksPerPlayer || TASKS_PER_PLAYER;
  let crewN = 0;
  Game.players.forEach((p) => { if (!p) return; p._tasksDone = 0; if (!isImpostor(p)) crewN++; });
  Game.teamTasks = { total: crewN * Game.tasksPerPlayer, done: 0 };
  Game.players.forEach((p) => { if (p) p._emergencyLeft = EMERGENCY_USES; });
  Game.emergencyReadyAt = EMERGENCY_COOLDOWN;
  uiHook('setTeamProgress', 0);
  Game._tasksSeeded = false;
  Game.tasksDone = 0;
  Game.tasksTotal = 0;
  // Scan/donáška z minulého kola nesmí přežít (ani zelený kruh)
  Game._scan = null;
  Game._carry = null;
  try { hideScanRing(); } catch { /* nic */ }
  ensureTaskBridge();
  toast(role === 'IMPOSTOR' ?
    'Jsi IMPOSTOR – E kill, Q výpadek proudu!' :
    'Jsi CREWMATE – plň tasky, R = report mrtvoly.', 3500);
  console.log('[game] role rozdány:', Game.players.map((p) => nameOf(p) + ':' + (isImpostor(p) ? 'I' : 'C')).join(' '));
  return Game.players;
}

// ============================================================
// KILL – dosah 2.5 m, klávesa E (drátuje main.js: KeyE -> tryKill).
// E je sdílená s tasky (ui.js): task-UI otevřené / crewmate = no-op.
// ============================================================
function taskUiOpen() {
  const el = document.getElementById('task-ui');
  return el && !el.classList.contains('hidden');
}

function votingOpen() {
  const el = document.getElementById('voting');
  return el && !el.classList.contains('hidden');
}

export function canKill(killer, victim) {
  if (!killer || !victim || killer === victim) return false;
  if (Game.state !== 'playing') return false;
  if (!isAlive(killer) || !isAlive(victim)) return false;
  if (!isImpostor(killer)) return false;
  if (isImpostor(victim)) return false; // bez teamkillu
  if ((killer.killCooldown || 0) > 0) return false;
  if (distXZ(killer, victim) > (Game.killRange || KILL_RANGE)) return false;
  return true;
}

export function findKillTarget(killer) {
  let best = null;
  let bestD = Infinity;
  for (const p of Game.players) {
    if (p === killer || !isAlive(p) || isImpostor(p)) continue;
    const d = distXZ(killer, p);
    if (d < bestD && d <= (Game.killRange || KILL_RANGE)) { bestD = d; best = p; }
  }
  return best;
}

// Lokální pokus o kill (klávesa E). Vrací true když se zabilo.
export function tryKill() {
  ensureDefaults();
  if (!Game.started && Game.state !== 'playing') return false;
  if (Game.state !== 'playing') return false;
  if (taskUiOpen() || votingOpen()) return false; // E patří taskům / hlasování
  const me = getLocalPlayer();
  if (!me || !isAlive(me)) return false;
  // U tlačítka v jídelně má E přednost (crewmate i zrádce).
  if (nearEmergency(me)) return pressEmergency(me);
  // Crewmate: E patří taskům (ui.js E neposlouchá – most je zde).
  if (!isImpostor(me)) return tryUseTask();
  if ((me.killCooldown || 0) > 0) {
    toast('Kill cooldown: ' + Math.ceil(me.killCooldown) + ' s');
    return false;
  }
  const target = findKillTarget(me);
  if (!target) {
    // Zrádce úkoly dělat NEMŮŽE (jen kolem nich chodit jako alibi).
    toast('Nikdo v dosahu (2.5 m).');
    return false;
  }
  killPlayer(target, me, false);
  return true;
}

// ============================================================
// NOUZOVÁ SCHŮZKA – tlačítko uprostřed jídelny (map.js: Game.emergencySpot)
// ============================================================
export function nearEmergency(p) {
  const sp = Game.emergencySpot;
  if (!sp || !p) return false;
  return distXZ(p, sp) <= EMERGENCY_RANGE;
}

export function pressEmergency(p) {
  ensureDefaults();
  if (Game.state !== 'playing' || !p || !isAlive(p)) return false;
  const local = p === getLocalPlayer();
  const wait = Math.ceil((Game.emergencyReadyAt || 0) - Game.time);
  if (wait > 0) { if (local) toast('Tlačítko půjde zmáčknout za ' + wait + ' s.'); return false; }
  if ((p._emergencyLeft ?? EMERGENCY_USES) <= 0) {
    if (local) toast('Nouzovou schůzku už jsi v tomhle kole svolal(a).');
    return false;
  }
  if (Game.blackout) { if (local) toast('Při výpadku proudu tlačítko nefunguje!'); return false; }
  p._emergencyLeft = (p._emergencyLeft ?? EMERGENCY_USES) - 1;
  uiHook('sound', 'emergency');
  return startMeeting(p, null);
}
Game.pressEmergency = pressEmergency;

// Skutečné zabití – volá i impostor-bot a síť (silent = ze sítě, neposílat zpět).
export function killPlayer(victim, killer = null, silent = false) {
  ensureDefaults();
  const v = typeof victim === 'string' ?
    Game.players.find((p) => idOf(p) === victim) :
    victim;
  if (!v || !isAlive(v)) return false;
  const k = typeof killer === 'string' ?
    Game.players.find((p) => idOf(p) === killer) :
    killer;

  setAlive(v, false);
  if (k) k.killCooldown = KILL_COOLDOWN;
  dropTasksOf(v);

  // Tělo polož (mesh zůstane vidět jako důkaz) + přidej značku mrtvoly
  const m = meshOf(v);
  if (m) {
    try {
      m.rotation.z = Math.PI / 2; // leží na boku
      if (m.position) m.position.y = Math.max(0.25, m.position.y || 0);
    } catch { /* ignoruj */ }
  }
  const pos = posOf(v);
  const corpse = {
    id: 'corpse_' + idOf(v),
    victimId: idOf(v),
    victimName: nameOf(v),
    color: colorOf(v),
    x: pos ? pos.x : 0, y: 0, z: pos ? pos.z : 0,
    time: Game.time,
    mesh: null,
  };
  Game.corpses.push(corpse);
  spawnCorpseMesh(corpse);

  // Svědci pro hlasování botů (kdo byl blízko a žije)
  const range = Game.blackout ? WITNESS_BLACKOUT : WITNESS_RANGE;
  const witnesses = Game.players
    .filter((p) => p !== v && p !== k && isAlive(p) && !isImpostor(p) && distXZ(p, v) <= range)
    .map((p) => idOf(p));
  Game.lastKill = { victimId: idOf(v), killerId: k ? idOf(k) : null, time: Game.time, witnesses };

  toast(k && k === getLocalPlayer() ?
    'Zabil jsi: ' + corpse.victimName :
    (v === getLocalPlayer() ? 'ZABIL TĚ IMPOSTOR!' : 'Na lodi je mrtvola: ' + corpse.victimName));
  uiHook('sound', 'kill');
  if (v === getLocalPlayer()) uiHook('setDead', true);

  if (!silent) netSend('netSendKill', corpse.victimId);
  checkWin();
  return true;
}

// ---------- Mrtvola: rudá koule + krabice (jen Box/Sphere) ----------
function spawnCorpseMesh(corpse) {
  try {
    const scene = Game.scene;
    const THREE = window.THREE;
    if (!scene || !THREE) return; // bez scény jen datový záznam
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0xaa1111, roughness: 0.7 });
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.28, 14, 10), mat);
    ball.position.y = 0.28;
    const base = new THREE.Mesh(
      new THREE.BoxGeometry(0.7, 0.12, 0.7),
      new THREE.MeshStandardMaterial({ color: 0x330000, roughness: 0.9 })
    );
    base.position.y = 0.06;
    g.add(base, ball);
    g.position.set(corpse.x, 0, corpse.z);
    g.name = corpse.id;
    scene.add(g);
    corpse.mesh = g;
  } catch (e) { console.warn('[game] corpse mesh:', e); }
}

function clearCorpseMeshes() {
  try {
    const scene = Game.scene;
    if (!scene) return;
    for (const c of Game.corpses || []) {
      if (c.mesh) scene.remove(c.mesh);
      const old = scene.getObjectByName?.(c.id);
      if (old) scene.remove(old);
    }
  } catch { /* ignoruj */ }
}

function removeCorpseMesh(victimId) {
  const c = Game.corpses.find((x) => x.victimId === victimId);
  if (c?.mesh) { try { Game.scene?.remove(c.mesh); } catch { /* nic */ } }
}

// ============================================================
// REPORT – klávesa R (drátuje main.js: KeyR -> tryReport).
// Nutná mrtvola v REPORT_RANGE, jinak jen hláška.
// ============================================================
export function findReportableCorpse(reporter) {
  let best = null;
  let bestD = Infinity;
  for (const c of Game.corpses) {
    // mrtvola vyhozeného při votingu se nehlásí (mesh smazán + flag)
    if (c.reported) continue;
    const d = distXZ(reporter, c);
    if (d < bestD && d <= (Game.reportRange || REPORT_RANGE)) { bestD = d; best = c; }
  }
  return best;
}

export function tryReport() {
  ensureDefaults();
  if (Game.state !== 'playing') return false;
  if (votingOpen()) return false;
  const me = getLocalPlayer();
  if (!me || !isAlive(me)) return false;
  const corpse = findReportableCorpse(me);
  if (!corpse) {
    toast('V dosahu není žádná mrtvola.');
    return false;
  }
  startMeeting(me, corpse, false);
  return true;
}

// Report jménem bota (bots.js) – stejná cesta jako lokální.
export function reportAs(bot, corpse = null) {
  ensureDefaults();
  if (Game.state !== 'playing') return false;
  if (!bot || !isAlive(bot)) return false;
  const c = corpse || findReportableCorpse(bot);
  if (!c) return false;
  startMeeting(bot, c, false);
  return true;
}

// ============================================================
// TASKY – most mezi map.js (pozice) a ui.js (minihry + seznam).
// ui.js drží seznam v closure a nikdo ho neseeduje, E na tasky
// nikdo neposlouchá (main.js posílá E jen do tryKill) – proto:
// 1) seedujeme seznam z getTaskPositions (jména z mapy),
// 2) E (crewmate / impostor bez oběti) otevírá nejbližší task,
// 3) počítáme hotové tasky obalením UI.completeTask + onAllTasksDone.
// Vše defenzivně – bez ui.js/map.js se jen nic nestane.
// ============================================================
function mapTaskPoints() {
  try {
    const fn = Game.getTaskPositions || Game.map?.getTaskPositions;
    if (typeof fn === 'function') {
      const arr = fn();
      if (Array.isArray(arr) && arr.length) return arr;
    }
  } catch { /* fallback */ }
  return [];
}

// Započti splněný úkol do společného postupu posádky.
// p = hráč (lokál, bot nebo vzdálený hráč). Impostor se nepočítá.
export function addTeamTask(p) {
  const tt = Game.teamTasks;
  if (!tt || !p || isImpostor(p) || Game.state === 'ended') return false;
  const per = Game.tasksPerPlayer || TASKS_PER_PLAYER;
  if ((p._tasksDone || 0) >= per) return false;
  p._tasksDone = (p._tasksDone || 0) + 1;
  tt.done = Math.min(tt.total, tt.done + 1);
  uiHook('setTeamProgress', tt.total ? tt.done / tt.total : 0);
  try { checkWin(); } catch { /* nic */ }
  return true;
}

// Mrtvý hráč už úkoly nedodělá – jeho zbytek odečti, ať je výhra posádky
// pořád dosažitelná (jinak by stačilo zabít jednoho a tasky by nešly dokončit).
function dropTasksOf(p) {
  const tt = Game.teamTasks;
  if (!tt || !p || isImpostor(p)) return;
  const per = Game.tasksPerPlayer || TASKS_PER_PLAYER;
  const left = Math.max(0, per - (p._tasksDone || 0));
  p._tasksDone = per;
  tt.total = Math.max(tt.done, tt.total - left);
  uiHook('setTeamProgress', tt.total ? tt.done / tt.total : 0);
}

Game.onBotTaskDone = (bot) => addTeamTask(bot);
Game.onRemoteTask = (msg) => {
  const p = Game.players.find((x) => idOf(x) === msg?.playerId);
  if (p) addTeamTask(p);
};

function ensureTaskBridge() {
  try {
    const UI = window.UI;
    if (!UI) return;
    // Výhra za všechny tasky – ui.js ji volá z completeTask
    if (typeof Game.onAllTasksDone !== 'function') {
      Game.onAllTasksDone = function () {
        // výhru za úkoly řeší checkWin přes Game.teamTasks (všichni crewmates)
      };
    }
    // Počítadlo hotových: obalíme UI.completeTask (jednou)
    if (!Game._completeWrapped && typeof UI.completeTask === 'function') {
      const orig = UI.completeTask.bind(UI);
      Game._completeWrapped = true;
      UI.completeTask = function (idx) {
        const r = orig(idx);
        if (r === true) {
          Game.tasksDone = (Game.tasksDone || 0) + 1;
          addTeamTask(getLocalPlayer());
        }
        return r;
      };
    }
    // Seznam úkolů lokálního hráče losuje ui.js (podle Game.roundId).
    if (Game._completeWrapped) Game._tasksSeeded = true;
  } catch (e) { console.warn('[game] task bridge:', e); }
}

// Typ questu – STEJNÁ logika jako ui.js taskTypeFor (18 typů).
// cable/wires → dráty, scan → stůj 10 s, fuel/boxes → podrž+odnes,
// reactor → 3× klik pořadí, oxygen → kód, garbage → podrž páčku
// (Empty Garbage), nav → kurz loď, shields → červené šestiúhelníky,
// cams → kamery, code → smazat červený text, sort → roztřídit vzorky,
// rotate → otoč kabel, batteries → vyměň baterky, divert → zvyš napětí,
// asteroids → sestřel meteory, deathboard → tabule mrtvých,
// swipe → karta přes čtečku, comm → komunikace/data, jinak download.
export function taskTypeFor(entry) {
  // id i name zároveň (ui.js seeduje {id,name}, game bridge jen names)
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
  if (id.includes('oxygen') || id.includes('kyslik') || id.includes('kyslík') || id === 'o2') return 'oxygen';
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

// Použití tasku (E u terminálu / tlačítko POUŽÍT v ui.js), dosah 2.6 m.
// Vrací true když se otevřel task. Scan/fuel řídím stavově (viz níže),
// ostatní přehraje ui.js minihra; impostor jen předstírá (nic nezapočítá).
export function tryUseTask() {
  ensureDefaults();
  if (Game.state !== 'playing') return false;
  if (taskUiOpen() || votingOpen()) return false;
  const me = getLocalPlayer();
  if (!me || !isAlive(me)) return false;
  const UI = window.UI;
  if (!UI || typeof UI.openTask !== 'function') return false;
  // Tlačítko POUŽÍT (mobil) u nouzového tlačítka = svolat schůzku.
  if (nearEmergency(me)) return pressEmergency(me);
  // Zrádce úkoly nedělá. Crewmate: jediná pravda je ui.js (zná MŮJ seznam).
  if (isImpostor(me)) return false;
  if (typeof UI.useNearestTask === 'function') return UI.useNearestTask() === true;

  let best = null;
  let bestD = Game.taskRange || TASK_RANGE;
  for (const t of mapTaskPoints()) {
    const pos = t.position || t;
    if (!pos || typeof pos.x !== 'number') continue;
    const d = distXZ(me, pos);
    if (d < bestD) { bestD = d; best = t; }
  }
  if (!best) return false;
  const type = taskTypeFor(best);
  try {
    if (isImpostor(me)) { UI.openTask(type, () => {}); return true; } // fake
    if (type === 'scan') { UI.openTask('scan', () => {}); armScan(); return true; }
    if (type === 'fuel') { UI.openTask('fuel', () => {}); return true; } // donášku armí UI přes onFuelFilled
    UI.openTask(type);
    return true;
  } catch (e) { console.warn('[game] openTask:', e); return false; }
}

// ============================================================
// SCAN (MedBay – stůj 10 s v kruhu) + FUEL (podrž + odnes).
// Stav drží game.js (Game._scan / Game._carry), tiká updateGame.
// Zápočet VŽDY přes UI.completeTaskByType (game.js wrapper na
// UI.completeTask pak přičte Game.tasksDone – bez dvojího zápočtu).
// ============================================================
let scanRingMesh = null;

// Zelený kruh na zemi u skeneru (sdílený mesh, jen Cylinder).
function ensureScanRing(x, z) {
  try {
    const scene = Game.scene;
    const THREE = window.THREE;
    if (!scene || !THREE) return;
    if (!scanRingMesh) {
      scanRingMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(1.3, 1.3, 0.04, 24),
        new THREE.MeshStandardMaterial({
          color: 0x062a12, emissive: 0x39ff6a, emissiveIntensity: 1.2,
          transparent: true, opacity: 0.55,
        })
      );
      scanRingMesh.name = 'scan-ring';
    }
    scanRingMesh.position.set(x, 0.06, z);
    scanRingMesh.visible = true;
    if (!scanRingMesh.parent) scene.add(scanRingMesh);
  } catch (e) { /* ignoruj */ }
}

function hideScanRing() {
  try { if (scanRingMesh) scanRingMesh.visible = false; } catch { /* nic */ }
}

function uiTaskNowOpen() {
  try {
    const el = document.getElementById('task-ui');
    return el && !el.classList.contains('hidden');
  } catch { return false; }
}

function uiProgress(frac) {
  try {
    if (window.UI && typeof window.UI.setTaskProgress === 'function') {
      window.UI.setTaskProgress(frac);
    }
  } catch { /* ignoruj */ }
}

// Armuj scan u nejbližšího scan-terminálu do 4 m (hráč zmáčkl E).
// Volá tryUseTask i ui.js E-cesta (Game.armScanTask).
export function armScan() {
  ensureDefaults();
  if (Game.state !== 'playing') return false;
  const me = getLocalPlayer();
  if (!me || !isAlive(me) || isImpostor(me)) return false;
  let bx = null, bd = 4.0;
  for (const t of mapTaskPoints()) {
    if (taskTypeFor(t) !== 'scan') continue;
    const pos = t.position || t;
    if (!pos || typeof pos.x !== 'number') continue;
    const d = distXZ(me, pos);
    if (d < bd) { bd = d; bx = pos; }
  }
  if (!bx) return false;
  Game._scan = { x: bx.x, z: bx.z, t: 0, warned: 0 };
  ensureScanRing(bx.x, bx.z);
  uiProgress(0);
  toast('Stůj v zeleném kruhu 10 s!', 2500);
  return true;
}

function cancelScan() {
  Game._scan = null;
  hideScanRing();
}

function tickScan(step) {
  const s = Game._scan;
  if (!s) return;
  if (Game.state !== 'playing' || !uiTaskNowOpen()) { cancelScan(); return; }
  const me = getLocalPlayer();
  if (!me || !isAlive(me)) { cancelScan(); return; }
  const d = distXZ(me, { x: s.x, z: s.z });
  if (d <= (Game.taskRange || TASK_RANGE)) {
    s.t += step;
    uiProgress(Math.min(1, s.t / SCAN_TIME));
    if (s.t >= SCAN_TIME) {
      cancelScan();
      try {
        if (window.UI && typeof window.UI.completeTaskByType === 'function') {
          window.UI.completeTaskByType('scan');
        }
      } catch (e) { /* nic */ }
      try {
        if (window.UI && typeof window.UI.closeTask === 'function') window.UI.closeTask(true);
      } catch (e) { /* nic */ }
      toast('Sken hotový! ✔');
    }
  } else {
    uiProgress(Math.min(1, s.t / SCAN_TIME));
    if (!s.warned || Game.time - s.warned > 4) {
      s.warned = Game.time;
      toast('Vrať se do zeleného kruhu (zbývá ' + Math.max(1, Math.ceil(SCAN_TIME - s.t)) + ' s)!', 2000);
    }
  }
}

// Palivo naplněno v UI (openFuel → Game.onFuelFilled): nes kanystr
// k reaktoru. Donášku hlídá tickCarry, zápočet přes completeTaskByType.
export function onFuelFilled() {
  ensureDefaults();
  if (Game.state !== 'playing') return false;
  const me = getLocalPlayer();
  if (!me || !isAlive(me) || isImpostor(me)) return false;
  if (Game._carry) return true;
  let bx = null, bd = 4.0;
  for (const t of mapTaskPoints()) {
    if (taskTypeFor(t) !== 'fuel') continue;
    const pos = t.position || t;
    if (!pos || typeof pos.x !== 'number') continue;
    const d = distXZ(me, pos);
    if (d < bd) { bd = d; bx = pos; }
  }
  if (!bx) {
    for (const t of mapTaskPoints()) {
      if (taskTypeFor(t) !== 'fuel') continue;
      const pos = t.position || t;
      if (pos && typeof pos.x === 'number') { bx = pos; break; }
    }
  }
  if (!bx) return false;
  Game._carry = { x: bx.x, z: bx.z };
  toast('Kanystr plný – odnes palivo do REAKTORU!', 3500);
  uiHook('sound', 'taskDone');
  return true;
}

function tickCarry() {
  const c = Game._carry;
  if (!c) return;
  if (Game.state !== 'playing') { Game._carry = null; return; }
  const me = getLocalPlayer();
  if (!me || !isAlive(me)) { Game._carry = null; return; }
  let tx = null;
  for (const t of mapTaskPoints()) {
    if (taskTypeFor(t) !== 'reactor') continue;
    const pos = t.position || t;
    if (pos && typeof pos.x === 'number') { tx = pos; break; }
  }
  if (!tx) { Game._carry = null; return; }
  if (distXZ(me, tx) <= (Game.taskRange || TASK_RANGE)) {
    Game._carry = null;
    let done = false;
    try {
      if (window.UI && typeof window.UI.completeTaskByType === 'function') {
        done = window.UI.completeTaskByType('fuel') === true;
      }
    } catch (e) { /* nic */ }
    if (!done) {
      // nouzově: map-index ≈ ui-index (oba seznamy 1:1 z mapy)
      try {
        const pts = mapTaskPoints();
        const mi = pts.findIndex((t) => taskTypeFor(t) === 'fuel');
        if (mi >= 0 && window.UI && typeof window.UI.completeTask === 'function') {
          window.UI.completeTask(mi);
        }
      } catch (e) { /* nic */ }
    }
    toast('Palivo dodáno do reaktoru! ✔');
  }
}

// ============================================================
// BOT-NOHY: bots.js animuje jen kapsle (parts.legL/R) a na STL
// model nesahá. Tady v updateGame dojíždím zbytek: živí boti
// bez kapslích nohou dostanou player.js animateWalk (STL submeshe
// nebo sway celku). Pohyb poznám z delty pozice. Lokála si řídí
// player.js sám; kapsle s legL řeší bots.js (nesahat – jinak boj
// o rotace). Vše defenzivně – bez player.js se nic nestane.
// ============================================================
function animateBotLegs(step) {
  try {
    if (Game.state !== 'playing') return;
    const fn = Game.animateWalk || window.animateWalk || null;
    if (typeof fn !== 'function') return;
    const local = getLocalPlayer();
    for (const p of Game.players) {
      if (!p || !isAlive(p) || p === local) continue;
      const u = p.userData || {};
      const parts = u.parts || {};
      if (parts.legL || parts.legR) continue; // kapsle → bots.js
      let m = null;
      try { m = meshOf(p); } catch (e) { m = null; }
      if (!m || !m.position || typeof m.position.x !== 'number') continue;
      const px = m.position.x, pz = m.position.z;
      let moving = false;
      if (u._blx === undefined) {
        u._blx = px; u._blz = pz;
      } else {
        const dx = px - u._blx, dz = pz - u._blz;
        moving = (dx * dx + dz * dz) > 0.000025; // ~5 mm/frame práh
        u._blx = px; u._blz = pz;
      }
      try { fn(p, moving, false, step); } catch (e) { /* nic */ }
    }
  } catch (e) { /* ignoruj */ }
}

// ============================================================
// VENT – tlačítko VENT v ui.js volá Game.onVent. Minimalistická
// verze pro impostora: vstup do nejbližší ventilace = teleport
// do jiné náhodné (8 s cooldown). Crewmate / bez ventu = hláška.
// Pozice bere z map.js getVentPositions.
// ============================================================
function ventPoints() {
  try {
    const fn = Game.getVentPositions || Game.map?.getVentPositions;
    if (typeof fn === 'function') {
      const arr = fn();
      if (Array.isArray(arr) && arr.length) return arr;
    }
  } catch { /* nic */ }
  return [];
}

export function tryVent() {
  ensureDefaults();
  if (Game.state !== 'playing') return false;
  const me = getLocalPlayer();
  if (!me || !isAlive(me)) return false;
  if (!isImpostor(me)) { toast('Ventilace je jen pro impostora.'); return false; }
  if (Game.time < (Game._ventReadyAt || 0)) {
    toast('Vent za ' + Math.ceil(Game._ventReadyAt - Game.time) + ' s.');
    return false;
  }
  const vents = ventPoints();
  if (vents.length < 2) { toast('Žádné ventilace na mapě.'); return false; }
  let nearest = null;
  let nearestD = 2.5;
  for (const v of vents) {
    const d = distXZ(me, v);
    if (d < nearestD) { nearestD = d; nearest = v; }
  }
  if (!nearest) { toast('Vent: stoupni si k mřížce ventilace.'); return false; }

  // Najdi index nejbližšího ventu v liveVents / USER_VENTS
  const ventIdx = vents.findIndex((v) => v.x === nearest.x && v.z === nearest.z);
  // Získej sousední venty z propojení (VENT_CONNECTIONS je v map.js, dostupné přes Game.map)
  const conn = (Game.map && Game.map.VENT_CONNECTIONS) ? Game.map.VENT_CONNECTIONS[ventIdx] : null;
  let targets = [];
  if (conn && conn.length) {
    targets = conn.map((j) => vents[j]).filter(Boolean);
  } else {
    // Fallback: všechny ostatní venty
    targets = vents.filter((v) => v.x !== nearest.x || v.z !== nearest.z);
  }
  if (targets.length === 0) { toast('Vent nikam nevede.'); return false; }

  // Uložíme aktuální vent pro UI výběr
  Game._currentVent = nearest;
  Game._ventTargets = targets;

  // Otevřeme UI pro výběr cíle
  const UI = window.UI;
  if (UI && typeof UI.openVentSelect === 'function') {
    UI.openVentSelect(targets, (destIdx) => {
      const dest = targets[destIdx];
      if (!dest) return;
      const m = meshOf(me);
      if (m) {
        try { m.position.set(dest.x, 0, dest.z ?? dest.y ?? 0); } catch { /* nic */ }
      } else if (typeof me.x === 'number') { me.x = dest.x; me.z = dest.z ?? 0; }
      Game._ventReadyAt = Game.time + 8;
      uiHook('sound', 'vent');
      toast('Prolezl jsi ventilací…', 1800);
      Game._currentVent = null;
      Game._ventTargets = null;
    });
    return true;
  }

  // Bez UI – náhodný cíl (staré chování)
  const dest = targets[(Math.random() * targets.length) | 0];
  const m = meshOf(me);
  if (m) {
    try { m.position.set(dest.x, 0, dest.z ?? dest.y ?? 0); } catch { /* nic */ }
  } else if (typeof me.x === 'number') { me.x = dest.x; me.z = dest.z ?? 0; }
  Game._ventReadyAt = Game.time + 8;
  uiHook('sound', 'vent');
  toast('Prolezl jsi ventilací…', 1800);
  return true;
}

// ============================================================
// VOTING – používá hotové HTML (#voting, #voting-list, ...).
// Vyhození, remíza = nikdo, pak win check.
// ============================================================
export function startMeeting(reporter, corpse = null, silent = false) {
  ensureDefaults();
  if (Game.state !== 'playing') return false;
  if (Game.state === 'meeting') return false;

  Game.state = 'meeting';
  if (corpse) corpse.reported = true;
  Game.meeting = {
    reporterId: reporter ? idOf(reporter) : null,
    reporterName: reporter ? nameOf(reporter) : '?',
    corpseId: corpse ? corpse.id : null,
    victimName: corpse ? corpse.victimName : null,
    votes: {},           // voterId -> targetId ('__skip' = skip)
    endsAt: Game.time + MEETING_TIME,
    done: false,
  };
  Game._botVoteTimers = [];

  try { document.exitPointerLock?.(); } catch { /* ignoruj */ }

  const dead = corpse ? ' – mrtvola: ' + corpse.victimName : '';
  toast((corpse ? 'REPORT! Schůzku svolal: ' : 'NOUZOVÁ SCHŮZKA! Svolal: ') + Game.meeting.reporterName + dead, 3500);
  if (corpse) uiHook('sound', 'report');
  if (!silent) netSend('netSendReport', corpse ? corpse.id : 'emergency');

  renderVoting();
  scheduleBotVotes();
  return true;
}

function renderVoting() {
  const box = document.getElementById('voting');
  const list = document.getElementById('voting-list');
  if (!box || !list) return;
  box.classList.remove('hidden');
  list.innerHTML = '';

  const m = Game.meeting;
  const info = document.createElement('p');
  info.style.cssText = 'color:#8b93a7;font-size:13px';
  info.textContent = (m.victimName ? 'Nahlášena mrtvola: ' + m.victimName + ' • ' : '') +
    'Svolal: ' + m.reporterName;
  list.appendChild(info);

  // Továrna na handlery mimo smyčku (JSHint W083) – p se předá parametrem.
  const voteHandler = (player) => () => castVote(getLocalPlayer(), player);
  for (const p of alivePlayers()) {
    const b = document.createElement('button');
    const dead = false;
    b.textContent = nameOf(p) + (isImpostor(p) && Game.winner ? ' (IMPOSTOR)' : '') +
      '  [' + (Game.meeting.votes[idOf(p)] !== undefined ? '✓' : '…') + ']';
    b.style.borderLeft = '6px solid ' + colorOf(p);
    b.onclick = voteHandler(p);
    list.appendChild(b);
  }
  const skip = document.getElementById('skip-vote-btn');
  if (skip) skip.onclick = () => castVote(getLocalPlayer(), '__skip');
}

export function castVote(voter, target) {
  ensureDefaults();
  if (!Game.meeting || Game.meeting.done) return false;
  const v = typeof voter === 'string' ?
    Game.players.find((p) => idOf(p) === voter) :
    voter;
  if (!v || !isAlive(v)) return false;
  // dead nemůže hlasovat; dvojhlas nejde
  const voterId = idOf(v);
  if (Game.meeting.votes[voterId] !== undefined) return false;

  const tId = target === '__skip' || target === 'skip' ? '__skip'
    : (typeof target === 'string' ? target : idOf(target));
  if (tId !== '__skip' && !Game.players.some((p) => idOf(p) === tId && isAlive(p))) return false;

  Game.meeting.votes[voterId] = tId;
  const isLocal = v === getLocalPlayer();
  if (isLocal) {
    const tName = tId === '__skip' ? 'SKIP' : nameOf(Game.players.find((p) => idOf(p) === tId));
    toast('Hlasoval jsi: ' + tName);
    netSend('netSendVote', tId);
  }
  renderVoting();

  // Všichni živí odhlasovali = konec hned
  const voted = Object.keys(Game.meeting.votes).length;
  if (voted >= alivePlayers().length) finishMeeting();
  return true;
}

// Boti hlasují automaticky (crewmate náhodně / podezřelý ze svědectví, impostor kryje sebe).
function scheduleBotVotes() {
  const bots = Game.players.filter((p) => p && p.isBot && isAlive(p));
  for (const b of bots) {
    const delay = 2 + Math.random() * 7;
    Game._botVoteTimers.push({ bot: b, at: Game.time + delay });
  }
}

function botCastVote(bot) {
  const alive = alivePlayers().filter((p) => p !== bot);
  if (alive.length === 0) return;
  let pick;
  if (isImpostor(bot)) {
    // impostor-bot: hlas pro náhodného crewmata (nikdy pro sebe / kolegu)
    const crew = alive.filter((p) => !isImpostor(p));
    pick = crew.length ? crew[(Math.random() * crew.length) | 0] : '__skip';
  } else {
    // crewmate-bot: když byl svědkem killu, pomstí se; jinak náhoda/skip
    const lk = Game.lastKill;
    const suspect = lk && lk.killerId && (lk.witnesses || []).includes(idOf(bot)) ?
      Game.players.find((p) => idOf(p) === lk.killerId && isAlive(p)) :
      null;
    if (suspect && Math.random() < 0.85) pick = suspect;
    else if (Math.random() < 0.15) pick = '__skip';
    else pick = alive[(Math.random() * alive.length) | 0];
  }
  castVote(bot, pick);
}

export function finishMeeting() {
  const m = Game.meeting;
  if (!m || m.done) return;
  m.done = true;
  Game._botVoteTimers = [];

  // Sečti hlasy
  const tally = {};
  for (const t of Object.values(m.votes)) tally[t] = (tally[t] || 0) + 1;
  let best = '__skip';
  let bestN = tally.__skip || 0;
  let tie = false;
  for (const [t, n] of Object.entries(tally)) {
    if (t === '__skip') continue;
    if (n > bestN) { bestN = n; best = t; tie = false; }
    else if (n === bestN && n > 0) tie = true;
  }

  const box = document.getElementById('voting');
  if (tie || best === '__skip') {
    toast('Remíza / skip – nikdo nebyl vyhozen.', 3500);
  } else {
    const out = Game.players.find((p) => idOf(p) === best);
    if (out && isAlive(out)) {
      setAlive(out, false); // vyhození (bez nové mrtvoly)
      removeCorpseMesh(idOf(out));
      const mm = meshOf(out);
      if (mm) { try { mm.visible = false; } catch { /* nic */ } }
      const wasImp = isImpostor(out);
      toast('Vyhozen: ' + nameOf(out) + (wasImp ? ' – byl to IMPOSTOR!' : ' – byl nevinný…'), 4000);
    }
  }
  if (box) box.classList.add('hidden');
  Game.meeting = null;

  // Nahlášená mrtvola je uklizena (mesh pryč ze scény), ostatní zůstávají
  const gone = Game.corpses.find((c) => c.id === m.corpseId);
  if (gone?.mesh) { try { Game.scene?.remove(gone.mesh); } catch { /* nic */ } }
  Game.corpses = Game.corpses.filter((c) => c.id !== m.corpseId);

  if (!checkWin()) {
    Game.state = 'playing';
    Game.emergencyReadyAt = Game.time + EMERGENCY_COOLDOWN;
    toast('Hra pokračuje – klikni do scény pro myš.', 2500);
  }
}

// ============================================================
// WIN CHECK – crewmates: impostor mrtvý/vyhozený nebo tasky hotové.
// Impostor: počet žijících impostorů >= žijících crewmates.
// ============================================================
export function checkWin() {
  ensureDefaults();
  if (Game.state === 'ended' || Game.winner) return Game.winner || false;
  if (Game.state === 'lobby') return false;

  const imps = aliveImpostors().length;
  const crew = aliveCrewmates().length;

  if (imps === 0 && alivePlayers().length > 0) {
    endGame('crewmates', 'Impostor je mrtvý!');
    return Game.winner;
  }
  if (imps > 0 && imps >= crew) {
    endGame('impostor', 'Impostorů je stejně jako posádky.');
    return Game.winner;
  }
  // Společné úkoly posádky (lidé + boti) hotové = výhra crewmates
  const tt = Game.teamTasks;
  if (tt && tt.total > 0 && tt.done >= tt.total) {
    endGame('crewmates', 'Posádka splnila všechny úkoly!');
    return Game.winner;
  }
  return false;
}

export function endGame(winner, reason = '') {
  ensureDefaults();
  if (Game.state === 'ended') return Game.winner;
  Game.winner = winner;
  Game.state = 'ended';
  Game.meeting = null;
  hideVoting();
  try { document.exitPointerLock?.(); } catch { /* nic */ }
  try { Game.setBlackout?.(false); } catch { /* nic */ }

  const title = winner === 'impostor' ? 'VYHRÁL IMPOSTOR' : 'VYHRÁLI CREWMATES';
  toast(title + (reason ? ' – ' + reason : ''), 6000);
  const me = getLocalPlayer();
  const iWon = (winner === 'impostor') === Boolean(me && isImpostor(me));
  uiHook('showEnd', iWon, title + (reason ? ' – ' + reason : ''));
  uiHook('sound', iWon ? 'win' : 'lose');
  // Vlastní overlay jen když ui.js neběží (jinak by byly dva konce)
  if (!window.UI || typeof window.UI.showEnd !== 'function') showEnd(title, reason);
  console.log('[game] konec:', title, reason);
  return winner;
}

function showEnd(title, reason) {
  let el = document.getElementById('end-overlay');
  if (!el) {
    el = document.createElement('div');
    el.id = 'end-overlay';
    el.style.cssText = 'position:fixed;inset:0;z-index:60;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.7)';
    el.innerHTML = '<div style="background:#10131c;border:2px solid #2b3348;border-radius:14px;padding:28px 34px;text-align:center;max-width:90vw">' +
      '<h2 id="end-title" style="font-size:28px;letter-spacing:2px"></h2>' +
      '<p id="end-reason" style="color:#8b93a7;margin:10px 0 18px"></p>' +
      '<button id="end-restart" style="border:none;border-radius:8px;padding:12px 22px;font-weight:bold;cursor:pointer;background:#0e7490;color:#fff">HRÁT ZNOVU (F5)</button></div>';
    document.body.appendChild(el);
    const rst = el.querySelector?.('#end-restart');
    if (rst) rst.onclick = () => window.location.reload();
  }
  el.classList.remove('hidden');
  el.style.display = 'flex';
  const t = el.querySelector?.('#end-title');
  const r = el.querySelector?.('#end-reason');
  if (t) { t.textContent = title; t.style.color = title.includes('IMPOSTOR') ? '#ff2d2d' : '#22d3ee'; }
  if (r) r.textContent = reason || '';
}

function hideEnd() {
  const el = document.getElementById('end-overlay');
  if (el) el.style.display = 'none';
}

function hideVoting() {
  document.getElementById('voting')?.classList.add('hidden');
}

// UI drží hotové tasky v closure – jediný čitelný zdroj je počítadlo
// v HUD (#task-counter "Tasky: X/Y"). Synchronizací odtud výhra za
// tasky funguje i pro minihry dokončené uvnitř ui.js.
function syncTasksFromUI() {
  try {
    const el = document.getElementById('task-counter');
    if (!el || !el.textContent) return;
    const m = String(el.textContent).match(/(\d+)\s*\/\s*(\d+)/);
    if (!m) return;
    const done = parseInt(m[1], 10);
    const total = parseInt(m[2], 10);
    if (Number.isFinite(done)) Game.tasksDone = Math.max(Game.tasksDone || 0, done);
    if (Number.isFinite(total) && total > 0) Game.tasksTotal = total;
  } catch { /* ignoruj */ }
}

// ============================================================
// BLACKOUT – výpadek proudu spouští IMPOSTOR (klávesa Q / B).
// main.js klávesu Q nezná, takže poslouchám sám (E/R/C/V/F má main).
// Světla řeší Game.setBlackout z main.js (overlay + map.js).
// ============================================================
export function triggerBlackout(source = null) {
  ensureDefaults();
  if (Game.state !== 'playing') return false;
  const imp = source || getLocalPlayer();
  if (!imp || !isAlive(imp) || !isImpostor(imp)) {
    if (!source) toast('Výpadek může spustit jen impostor (Q).');
    return false;
  }
  if (Game.blackout) return false;
  if (Game.time < (Game.blackoutReadyAt || 0)) {
    if (!source || source === getLocalPlayer()) {
      toast('Výpadek za ' + Math.ceil(Game.blackoutReadyAt - Game.time) + ' s.');
    }
    return false;
  }
  Game.blackout = true;
  Game.blackoutUntil = Game.time + BLACKOUT_DURATION;
  Game.blackoutReadyAt = Game.time + BLACKOUT_DURATION + BLACKOUT_COOLDOWN;
  try { Game.setBlackout?.(true); } catch (e) { console.warn('[game] setBlackout:', e); }
  toast((imp === getLocalPlayer() ? 'Spustil jsi' : 'Impostor spustil') + ' VÝPADEK PROUDU!', 3000);
  return true;
}

function repairBlackout() {
  Game.blackout = false;
  Game.blackoutUntil = 0;
  try { Game.setBlackout?.(false); } catch { /* nic */ }
}

// Q/B poslouchám zde (zbytek kláves má main.js – neduplikovat E/R!).
let _keysBound = false;
function bindBlackoutKey() {
  if (_keysBound) return;
  _keysBound = true;
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    if (e.code !== 'KeyQ' && e.code !== 'KeyB') return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    try { triggerBlackout(); } catch (err) { console.warn(err); }
  });
}
bindBlackoutKey();

// Síťové události z net.js (volá Game.onRemoteKill / onRemoteReport)
Game.onRemoteKill = function (msg) {
  try {
    if (!msg || Game.state !== 'playing') return;
    if (msg.victimId) killPlayer(msg.victimId, msg.killerId || null, true);
  } catch (e) { console.warn('[game] onRemoteKill:', e); }
};
Game.onRemoteReport = function (msg) {
  try {
    if (!msg || Game.state !== 'playing') return;
    const reporter = Game.players.find((p) => idOf(p) === msg.reporterId) || null;
    const corpse = Game.corpses.find((c) => c.id === msg.bodyId || c.victimId === msg.bodyId) || null;
    startMeeting(reporter || getLocalPlayer(), corpse, true);
  } catch (e) { console.warn('[game] onRemoteReport:', e); }
};

// ============================================================
// updateGame(dt) – volá main.js každý frame (THREE.Clock).
// Cooldowny, blackout timer, bot-hlasy, win check, HUD hint.
// ============================================================
export function updateGame(dt) {
  ensureDefaults();
  const step = Math.min(Math.max(dt || 0.016, 0.0001), 0.05);
  Game.time += step;

  // Líný task-bridge: ui.js může doběhnout až po startu kola
  if (!Game._tasksSeeded) { try { ensureTaskBridge(); } catch { /* nic */ } }

  // Kill cooldowny
  for (const p of Game.players) {
    if (p && (p.killCooldown || 0) > 0) p.killCooldown = Math.max(0, p.killCooldown - step);
  }

  // Blackout auto-oprava
  if (Game.blackout && Game.time >= Game.blackoutUntil) repairBlackout();

  // Questy: scan-kruh + donáška paliva + nohy STL botů
  try { tickScan(step); } catch (e) { console.warn(e); }
  try { tickCarry(); } catch (e) { console.warn(e); }
  try { animateBotLegs(step); } catch (e) { console.warn(e); }

  // Meeting: časovač + bot-hlasy + odpočet do UI
  if (Game.state === 'meeting' && Game.meeting && !Game.meeting.done) {
    const m = Game.meeting;
    for (let i = Game._botVoteTimers.length - 1; i >= 0; i--) {
      if (Game.time >= Game._botVoteTimers[i].at) {
        const { bot } = Game._botVoteTimers[i];
        Game._botVoteTimers.splice(i, 1);
        try { if (isAlive(bot)) botCastVote(bot); } catch (e) { console.warn(e); }
      }
    }
    const left = Math.max(0, Math.ceil(m.endsAt - Game.time));
    const tEl = document.getElementById('voting-timer');
    if (tEl) tEl.textContent = String(left);
    if (Game.time >= m.endsAt) finishMeeting();
  }

  // Win check (throttle)
  Game._winT += step;
  if (Game._winT >= WIN_CHECK_EVERY) {
    Game._winT = 0;
    if (Game.state === 'playing') checkWin();
  }

  // HUD hint podle role (nepřepisuj když píše ui.js task-hint – jen když hrajeme)
  if (Game.state === 'playing' && !taskUiOpen()) {
    const me = getLocalPlayer();
    if (me && isAlive(me) && nearEmergency(me)) {
      const wait = Math.ceil((Game.emergencyReadyAt || 0) - Game.time);
      hint((me._emergencyLeft ?? 1) <= 0 ? 'Nouzovou schůzku už jsi použil(a)'
        : wait > 0 ? 'Nouzové tlačítko za ' + wait + ' s' : 'E – svolat NOUZOVOU SCHŮZKU');
    } else if (me && isAlive(me)) {
      if (isImpostor(me)) {
        const cd = Math.ceil(me.killCooldown || 0);
        hint(cd > 0 ? 'IMPOSTOR • kill za ' + cd + ' s • Q výpadek' : 'IMPOSTOR • E kill (2.5 m) • R report • Q výpadek');
      } else {
        hint('CREWMATE • E task • R report mrtvoly (3 m)');
      }
    } else if (me && !isAlive(me)) {
      hint('Jsi mrtvý – sleduj hru. (Report už volat nemůžeš)');
    }
  }

  // Pulz mrtvol (viditelnost)
  for (const c of Game.corpses) {
    if (c.mesh) {
      const s = 1 + Math.sin(Game.time * 4) * 0.08;
      c.mesh.scale.set(s, 1, s);
    }
  }
}

// ---------- Zrcadlo pro role bez ES importů (jen přes window.Game) ----------
Game.assignRoles = assignRoles;
Game.tryKill = tryKill;
Game.tryReport = tryReport;
Game.taskTypeFor = taskTypeFor;
Game.tryUseTask = tryUseTask;
Game.armScan = armScan;
Game.armScanTask = armScan; // ui.js E-cesta
Game.onFuelFilled = onFuelFilled; // ui.js openFuel po naplnění
// Alias pro mobilní tlačítka ui.js (callGameHook: onKill/onReport/onUseTask/onVent)
Game.onKill = tryKill;
Game.onReport = tryReport;
Game.onUseTask = tryUseTask;
Game.onVent = tryVent;
// POZOR: Game.canKill jako klíč patří ui.js (boolean) – proto sem
// funkci nedávám, ať ji setRole()/setCanKill() nepřepíše a naopak.
Game.updateGame = updateGame;
Game.killPlayer = killPlayer;
Game.reportAs = reportAs;
Game.tryUseTask = tryUseTask;
Game.tryVent = tryVent;
Game.startMeeting = startMeeting;
Game.castVote = castVote;
Game.finishMeeting = finishMeeting;
Game.checkWin = checkWin;
Game.endGame = endGame;
Game.triggerBlackout = triggerBlackout;
Game.findKillTarget = findKillTarget;
Game.isAlive = isAlive;
Game.isImpostor = isImpostor;
Game.getLocalPlayer = getLocalPlayer;
Game.KILL_RANGE = KILL_RANGE;
Game.REPORT_RANGE = REPORT_RANGE;

export default {
  assignRoles, tryKill, tryReport, updateGame, killPlayer, reportAs,
  tryUseTask, tryVent, taskTypeFor, armScan, onFuelFilled,
  startMeeting, castVote, finishMeeting, checkWin, endGame, triggerBlackout,
};
console.log('[game.js] LOGIKA ready – assignRoles/tryKill/tryReport/updateGame + voting/blackout.');
