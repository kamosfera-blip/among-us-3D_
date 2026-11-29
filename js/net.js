// ============================================================================
// 3D Among Us – js/net.js  (ROLE: UI – vlastník: UI role)
// Multiplayer přes PeerJS. Komunikace JEN přes window.Game + window.UI,
// do souborů ostatních rolí NESAHÁ.
// ----------------------------------------------------------------------------
// Napojení na skutečné soubory ostatních (ověřeno čtením):
//   main.js: importuje { initNet } a mapuje na Game._initNet; volá
//     Game._initNet(mode, joinCode) – joinCode je STRING (ne opts objekt!).
//   game.js: posílá ven přes Game.netSendKill(netSendReport/netSendVote)
//     s victimId ve tvaru idOf(); příjem řeší Game.onRemoteKill/onRemoteReport
//     ({ victimId, killerId } / { reporterId, bodyId }) – těm DELEGUJEME,
//     žádné vlastní zabíjení/toasty, když hooky existují.
//   player.js: továrna createPlayer (Game._createPlayer / window.createPlayer)
//     vrací THREE.Group (pozice v .position); PRVNÍ vytvořený = lokální,
//     proto remote Group po výrobě vyřadíme z Game.players a balíme do
//     wrapperu { id, name, mesh, ... } (tvar jako bots fallback).
//   ui.js: menu píše kód do #host-code-value, status do #menu-status.
// PeerJS z CDN (<script> => window.Peer). file:// provoz, ŽÁDNÉ importy.
// Protokol: hello / pos {id,x,y,z,rot} 10x/s / kill / report / task / vote /
//   state / chat (viz níže).
// ============================================================================

window.Game = window.Game || { mode: null, players: [], isFPP: true };
const Game = window.Game;

const Net = {
  mode: null,          // 'single' | 'host' | 'join'
  peer: null,
  hostConn: null,      // JOIN: spojení na hosta
  conns: new Map(),    // HOST: peerId -> DataConnection (klienti)
  localId: null,
  sendTimer: null,
  started: false,
};
window.Net = Net;

// --- drobné util --------------------------------------------------------------
function $(id) { return document.getElementById(id); }
function toast(msg, ms) {
  try {
    if (typeof Game.showToast === 'function') { Game.showToast(msg, ms); return; }
  } catch (e) { /* fallthrough */ }
  try {
    if (window.UI && typeof window.UI.toast === 'function') { window.UI.toast(msg, ms); return; }
  } catch (e) { /* fallthrough */ }
  const st = $('menu-status');
  if (st) st.textContent = String(msg);
  console.log('[net]', msg);
}
function status(msg) {
  const st = $('menu-status');
  if (st) st.textContent = String(msg || '');
  console.log('[net]', msg);
}
function makeLocalId() {
  return 'p_' + Math.random().toString(36).slice(2, 9);
}
function makeRoomCode() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += abc[(Math.random() * abc.length) | 0];
  return s;
}
function peerIdForRoom(code) { return 'amongas-' + String(code).toUpperCase().trim(); }
function normRoomCode(joinCodeOrOpts) {
  if (typeof joinCodeOrOpts === 'string' && joinCodeOrOpts.trim()) return joinCodeOrOpts.trim().toUpperCase();
  if (joinCodeOrOpts && typeof joinCodeOrOpts.roomCode === 'string' && joinCodeOrOpts.roomCode.trim()) {
    return joinCodeOrOpts.roomCode.trim().toUpperCase();
  }
  const inp = $('join-code');
  if (inp && inp.value.trim()) return inp.value.trim().toUpperCase();
  return '';
}

// --- lokální hráč ve všech tvarech (main {mesh} / player.js Group) ------------
function localObj() {
  if (Game.localPlayer) return Game.localPlayer;
  if (Game.player) return Game.player;
  const ps = Game.players || [];
  return ps.find((p) => p && (p.isLocal || (p.userData && p.userData.isLocal))) || null;
}
function localColor() {
  const lp = localObj();
  const c = lp && (lp.color !== undefined ? lp.color : (lp.userData && lp.userData.color));
  if (typeof c === 'number') return '#' + c.toString(16).padStart(6, '0');
  if (typeof c === 'string' && c) return c;
  return 'red';
}
function readLocalTransform() {
  const lp = localObj();
  if (!lp) return null;
  let m = null;
  if (lp.mesh && lp.mesh.position) m = lp.mesh;
  else if (lp.position && typeof lp.position.x === 'number' && lp.rotation) m = lp; // Group z player.js
  if (m) {
    return {
      x: m.position.x, y: m.position.y || 0, z: m.position.z,
      rot: (m.rotation && m.rotation.y) || 0,
    };
  }
  if (typeof lp.x === 'number') return { x: lp.x, y: lp.y || 0, z: lp.z || 0, rot: lp.rot || 0 };
  if (Game.camera) {
    const p = Game.camera.position;
    return { x: p.x, y: 0, z: p.z, rot: 0 };
  }
  return null;
}

// --- vzdálený hráč: wrapper { id,name,mesh,... } (tvar jako bots fallback) -----
// Mesh vyrábíme továrnou player.js (Game._createPlayer / window.createPlayer).
// Továrna sama pushuje do Game.players a prvního by pasovala na lokála –
// proto vyrobený Group z pole vyřadíme a lokální flagy srovnáme.
function ensureRemoteMesh(p, color) {
  if (p.mesh) return p.mesh;
  try {
    const factory = Game._createPlayer || window.createPlayer;
    if (typeof factory === 'function') {
      // player.js createPlayer(color, { name, isLocal, isBot, isRemote }):
      // vrací Group s aliasy (g.mesh = g), přidá do scény, do players NEPUSHUJE.
      const prevLocal = Game.localPlayer || Game.player || null;
      const g = factory(color || 'cyan', { name: p.name || 'remote', isLocal: false, isBot: false, isRemote: true });
      if (g) {
        const ix = (Game.players || []).indexOf(g);
        if (ix >= 0) Game.players.splice(ix, 1);
        // pojistka: remote nikdy nesmí sebrat lokála (první-vytvořený edge)
        if (!prevLocal) {
          if (Game.localPlayer === g) Game.localPlayer = null;
          if (Game.player === g) Game.player = null;
        }
        g.isLocal = false;
        if (g.userData) { g.userData.isLocal = false; }
        if (Game.scene && !g.parent) { try { Game.scene.add(g); } catch (e) {} }
        p.mesh = g.mesh || g;
        return p.mesh;
      }
    }
  } catch (e) { console.warn('[net] remote mesh:', e); }
  return null;
}
function applyRemotePos(msg) {
  if (!msg || typeof msg.x !== 'number') return;
  if (msg.id && msg.id === Net.localId) return;
  if (!Array.isArray(Game.players)) Game.players = [];
  let p = Game.players.find((q) => q && q.id === msg.id);
  if (!p) {
    p = {
      id: msg.id || ('remote_' + Game.players.length),
      name: msg.name || String(msg.id || 'host').slice(0, 8),
      color: msg.color || 'cyan',
      x: msg.x, y: msg.y || 0, z: msg.z,
      rot: msg.rot || 0,
      alive: true, isDead: false, dead: false,
      isImpostor: false, role: 'crewmate',
      isLocal: false, isBot: false, isRemote: true,
      killCooldown: 0,
      mesh: null,
    };
    Game.players.push(p);
    Game.pendingRemotes = Game.pendingRemotes || [];
    Game.pendingRemotes.push(p);
    ensureRemoteMesh(p, p.color);
  }
  p.x = msg.x; p.y = msg.y || 0; p.z = msg.z; p.rot = msg.rot || 0;
  if (msg.name && (!p.name || p.name !== msg.name)) p.name = msg.name;
  if (p.mesh && p.mesh.position) {
    try {
      p.mesh.position.set(msg.x, msg.y || 0, msg.z);
      if (p.mesh.rotation) p.mesh.rotation.y = p.rot;
    } catch (e) { /* nic */ }
  }
}
// Nouzové označení mrtvého BEZ game.js (s game.js řeší Game.onRemoteKill).
function markDeadFallback(victimId) {
  const p = (Game.players || []).find((q) => q && q.id === victimId);
  if (!p) return;
  p.alive = false; p.isDead = true; p.dead = true;
  if (p.userData) { try { p.userData.dead = true; } catch (e) {} }
  const m = (p.mesh && p.mesh.position) ? p.mesh : null;
  if (m) { try { m.visible = false; } catch (e) {} }
}

// --- příjem -------------------------------------------------------------------
function onDataHost(conn, msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.t === 'pos') {
    applyRemotePos(msg);
    broadcast(msg, conn.peer); // přeposli ostatním klientům
  } else if (msg.t === 'hello') {
    status('Připojen: ' + (msg.name || conn.peer));
    toast('Připojen hráč ' + (msg.name || conn.peer));
    try {
      conn.send({
        t: 'state',
        players: (Game.players || []).map((p) => ({
          id: typeof p.id === 'string' ? p.id : null,
          name: p.name || null, color: p.color || null,
          isDead: !!(p.isDead || p.dead || p.alive === false),
          isImpostor: !!(p.isImpostor || p.role === 'impostor'),
        })),
      });
    } catch (e) { /* ignore */ }
    broadcast({ t: 'chat', from: 'server', text: (msg.name || 'hráč') + ' se připojil.' }, null);
  } else if (msg.t === 'kill') {
    if (typeof Game.onRemoteKill === 'function') { try { Game.onRemoteKill(msg); } catch (e) {} }
    else { markDeadFallback(msg.victimId); toast('Kill na mapě!'); }
    broadcast(msg, conn.peer);
  } else if (msg.t === 'report' || msg.t === 'task' || msg.t === 'vote' || msg.t === 'chat') {
    if (msg.t === 'report' && typeof Game.onRemoteReport === 'function') {
      try { Game.onRemoteReport(msg); } catch (e) {}
    }
    if (msg.t === 'task' && typeof Game.onRemoteTask === 'function') {
      try { Game.onRemoteTask(msg); } catch (e) {}
    }
    if (msg.t === 'chat') toast((msg.from || '?') + ': ' + msg.text, 2500);
    broadcast(msg, conn.peer);
  }
}

function onDataJoin(msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.t === 'pos') applyRemotePos(msg);
  else if (msg.t === 'state' && Array.isArray(msg.players)) {
    msg.players.forEach((sp) => {
      if (!sp || !sp.id || sp.id === Net.localId) return;
      applyRemotePos({ t: 'pos', id: sp.id, name: sp.name || sp.id, color: sp.color || 'cyan', x: 0, y: 0, z: 0, rot: 0 });
      if (sp.isDead) markDeadFallback(sp.id);
    });
  } else if (msg.t === 'kill') {
    if (typeof Game.onRemoteKill === 'function') { try { Game.onRemoteKill(msg); } catch (e) {} }
    else { markDeadFallback(msg.victimId); toast('Kill na mapě!'); }
  } else if (msg.t === 'report') {
    if (typeof Game.onRemoteReport === 'function') { try { Game.onRemoteReport(msg); } catch (e) {} }
  } else if (msg.t === 'task') {
    if (typeof Game.onRemoteTask === 'function') { try { Game.onRemoteTask(msg); } catch (e) {} }
  } else if (msg.t === 'chat') {
    toast((msg.from || '?') + ': ' + msg.text, 2500);
  }
}

function broadcast(msg, exceptPeerId) {
  Net.conns.forEach((c, pid) => {
    if (pid === exceptPeerId) return;
    try { if (c && c.open) c.send(msg); } catch (e) { /* ignore */ }
  });
}

function sendAll(msg) {
  if (Net.mode === 'host') broadcast(msg, null);
  else if (Net.mode === 'join' && Net.hostConn && Net.hostConn.open) {
    try { Net.hostConn.send(msg); } catch (e) { /* ignore */ }
  }
}
Net.sendAll = sendAll;

function startSendLoop() {
  stopSendLoop();
  // POVINNÉ: posílá {x,y,z,rot} 10x/s
  Net.sendTimer = setInterval(() => {
    if (Net.mode !== 'host' && Net.mode !== 'join') return;
    const t = readLocalTransform();
    if (!t) return;
    sendAll({
      t: 'pos', id: Net.localId,
      name: Game.playerName || 'hrac',
      color: localColor(),
      x: +t.x.toFixed(3), y: +(t.y || 0).toFixed(3), z: +t.z.toFixed(3),
      rot: +t.rot.toFixed(3),
    });
  }, 100);
}
function stopSendLoop() {
  if (Net.sendTimer) { clearInterval(Net.sendTimer); Net.sendTimer = null; }
}

Net.disconnect = function disconnect() {
  stopSendLoop();
  try { Net.conns.forEach((c) => c.close && c.close()); } catch (e) {}
  Net.conns.clear();
  try { if (Net.hostConn) Net.hostConn.close(); } catch (e) {}
  Net.hostConn = null;
  try { if (Net.peer) Net.peer.destroy(); } catch (e) {}
  Net.peer = null;
  Net.mode = null;
  Net.started = false;
};

// Herní eventy ven (game.js je volá přes Game.netSendKill/...):
// victimId/bodyId/targetId ve tvaru idOf() (string) – protokol je přenáší 1:1.
Net.sendKill = (victimId) => sendAll({ t: 'kill', killerId: Net.localId, victimId });
Net.sendReport = (bodyId) => sendAll({ t: 'report', reporterId: Net.localId, bodyId });
Net.sendTask = (taskIdx) => sendAll({ t: 'task', playerId: Net.localId, taskIdx });
Net.sendVote = (targetId) => sendAll({ t: 'vote', voterId: Net.localId, targetId });
Net.sendChat = (text) => sendAll({ t: 'chat', from: Net.localId, text: String(text) });

// --- HOST -----------------------------------------------------------------------
function initHost() {
  return new Promise((resolve, reject) => {
    if (!window.Peer) {
      status('PeerJS CDN nenačteno (nutný internet). Hraju lokálně.');
      Game.mode = 'host';
      resolve(Net);
      return;
    }
    const code = makeRoomCode();
    const pid = peerIdForRoom(code);
    status('Vytvářím místnost ' + code + '…');
    let peer;
    try { peer = new window.Peer(pid, { debug: 0 }); }
    catch (e) { reject(e); return; }
    Net.peer = peer;

    peer.on('open', () => {
      Net.mode = 'host';
      Game.mode = 'host';
      Net.localId = Net.localId || makeLocalId();
      const box = $('host-code'), val = $('host-code-value');
      if (box) box.classList.remove('hidden');
      if (val) val.textContent = code;
      Game.roomCode = code;
      status('Místnost ' + code + ' – dej kód kamarádům, hra startuje.');
      startSendLoop();
      Net.started = true;
      resolve(Net);
    });
    peer.on('connection', (conn) => {
      Net.conns.set(conn.peer, conn);
      conn.on('data', (msg) => onDataHost(conn, msg));
      conn.on('close', () => { Net.conns.delete(conn.peer); status('Hráč odešel (' + Net.conns.size + ' online).'); });
      conn.on('error', () => { try { Net.conns.delete(conn.peer); } catch (e) {} });
    });
    peer.on('error', (err) => {
      console.error('[net host]', err);
      if (err && err.type === 'unavailable-id') {
        status('Kód obsazen, zkouším jiný…');
        try { peer.destroy(); } catch (e) {}
        Net.peer = null;
        initHost().then(resolve, reject);
      } else {
        status('Chyba sítě: ' + ((err && err.type) || err) + ' – hraju lokálně.');
        Net.mode = 'host'; Game.mode = 'host';
        startSendLoop();
        resolve(Net);
      }
    });
  });
}

// --- JOIN -------------------------------------------------------------------------
function initJoin(joinCodeOrOpts) {
  return new Promise((resolve, reject) => {
    const code = normRoomCode(joinCodeOrOpts);
    if (!code) {
      status('Zadej kód místnosti do pole JOIN.');
      reject(new Error('missing room code'));
      return;
    }
    if (!window.Peer) {
      status('PeerJS CDN nenačteno (nutný internet).');
      reject(new Error('no PeerJS'));
      return;
    }
    status('Připojuji k ' + code + '…');
    let peer;
    try { peer = new window.Peer({ debug: 0 }); }
    catch (e) { reject(e); return; }
    Net.peer = peer;
    peer.on('open', () => {
      Net.localId = Net.localId || makeLocalId();
      const conn = peer.connect(peerIdForRoom(code), { reliable: true });
      Net.hostConn = conn;
      conn.on('open', () => {
        Net.mode = 'join';
        Game.mode = 'join';
        Game.roomCode = code;
        try {
          conn.send({ t: 'hello', id: Net.localId, name: Game.playerName || 'hrac', color: localColor() });
        } catch (e) {}
        status('Připojeno k ' + code + '.');
        startSendLoop();
        Net.started = true;
        resolve(Net);
      });
      conn.on('data', onDataJoin);
      conn.on('close', () => { status('Host odpojil.'); toast('Spojení s hostem ukončeno.'); });
      conn.on('error', (e) => console.warn('[net join conn]', e));
      setTimeout(() => {
        if (!Net.started) status('Host neodpovídá – zkontroluj kód.');
      }, 8000);
    });
    peer.on('error', (err) => {
      console.error('[net join]', err);
      status('Připojení selhalo: ' + ((err && err.type) || err));
      reject(err);
    });
  });
}

// --- HLAVNÍ VSTUP -------------------------------------------------------------------
// main.js mapuje tento export na Game._initNet a volá _initNet(mode, joinCode)
// – joinCode je STRING (zpětně bereme i { roomCode }). ui.js fallback volá
// window.initNet stejně.
export function initNet(mode, joinCodeOrOpts) {
  window.Game = window.Game || { mode: null, players: [], isFPP: true };
  if (!Net.localId) Net.localId = makeLocalId();
  Game.localId = Net.localId;
  Game.playerName = Game.playerName || ('hrac_' + Net.localId.slice(2, 6));

  if (mode === 'single') {
    Net.disconnect();
    Net.mode = 'single';
    Game.mode = 'single';
    status('Singleplayer – boti.');
    return Promise.resolve(Net);
  }
  if (mode === 'host') return initHost();
  if (mode === 'join') return initJoin(joinCodeOrOpts);
  return Promise.reject(new Error('Neznámý mód: ' + mode));
}
window.initNet = initNet;

// Dej game.js šanci posílat eventy i bez přímého importu:
Game.netSendKill = (victimId) => Net.sendKill(victimId);
Game.netSendReport = (bodyId) => Net.sendReport(bodyId);
Game.netSendTask = (taskIdx) => Net.sendTask(taskIdx);
Game.netSendVote = (targetId) => Net.sendVote(targetId);

export default { initNet };
console.log('[net.js] ready – export initNet(mode, joinCode), pos 10x/s, delegace na Game.onRemote*.');
