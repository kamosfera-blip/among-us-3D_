// ============================================================
// Among Us 3D na webu — ROLE: HRÁČ (soubor: js/player.js)
// API: createPlayer(color, opts?), updatePlayer(dt), toggleView(), setPlayerSkin(color, hat),
//      preloadModel(url?) -> Promise<geometrie|null>, animateWalk(p, moving, sprint, dt)
// SKINY jako ve hře: Game.playerColor (hex) + Game.playerHat
// ('none'|'hat'|'horns'|'antenna') vybírá ui.js v menu před startem.
// createPlayer(color, { hat }) staví čepici kódem (Cylinder/Cone/Sphere)
// na hlavu, ukládá barvu+čepici do g.userData; FPP ruce drží barvu hráče.
// MODEL: tělo panáka z assets/Among_Us.glb (GLTFLoader),
// záložně assets/Among_Us.stl (STLLoader); geometrie sdílená,
// materiál klonovaný. Bez souborů jede Capsule fallback.
// Nohy/batoh se přidávají jen když je STL nemá (detekce z geometrie).
// Hledí + čepice + FPP ruce: kapsle jako dřív; STL má šedé železné
// hledí přímo v modelu (group 1, nikdy se nepřebarvuje), bez skla
// a rámečku. Nohy STL se kývají střídavě (L/R grupy v kyčli).
// Komunikuje JEN přes window.Game + deklarované exporty.
// Soubory ostatních rolí NEMĚNÍM. Geometrie jen kódem
// (Capsule/Box/Sphere/Cylinder) + JEDEN externí model:
// assets/Among_Us.stl jako tělo panáka (s Capsule fallbackem).
// Three.js přes importmap (three@0.160.0).
//
// ADAPTACE (ověřeno proti main.js rev.2 + map.js):
//  - main.js delegated(): když existuje Game._updatePlayer, main
//    volá JEN ho a na kameru/baterku nesahá (vlastní SpotLight
//    zhasne). Proto updatePlayer dělá POHYB + KAMERU + BATERKU.
//  - main čte hráče přes meshOf() (Group i {mesh}) a syncuje
//    Game.localPlayer <-> Game.player. Vracím THREE.Group
//    s aliasem g.mesh = g, takže sedí obojí.
//  - Vstup čtu jen z Game.keys / Game.yaw / Game.pitch (vlastní
//    key/mouse handlery NEGENERUJI — V řeší main capture-phase
//    interceptor, F baterku, E/R/C main+game, C ui).
//  - Baterka = SpotLight jako child Game.camera (main F-ko ji
//    hledá traversem kamery a přepíná visible).
//  - Kolize: primárně Game.collide(pos.clone(), 0.45) -> Vector3
//    (map.js push-out), fallback Game.isBlocked slide + mapDims.
//  - TPP kolize kamery: raycast Game.colliders (mapa dává MESHE).
//  - Spawny: Game.getSpawnPoints (mapuje main) -> Game.map.* ->
//    GameModules.map -> window.getSpawnPoints -> Game.spawnPoints.
//  - Do Game.players NEpushuji (pushují main/bots/net sami,
//    jinak by net.js duplikoval remote hráče). Mesh scene.add sám.
//  - FPP ruce ("vidíš ruce") jako child Game.camera, visible=isFPP.
// ============================================================
import * as THREE from 'three';

// Sdílený stav — jen doplnit chybějící, NIKDY nemazat cizí klíče!
window.Game = window.Game || {};
const Game = window.Game;
if (!Array.isArray(Game.players)) Game.players = [];
if (Game.isFPP === undefined) Game.isFPP = true;
if (Game.mode === undefined) Game.mode = null;

// ------------------------------------------------------------
// SKINY jako ve hře: 12 barev + 4 čepice (vše kódem, bez modelů).
// ui.js z nich staví picker v menu a ukládá volbu do
// Game.playerColor (hex number) / Game.playerHat (id čepice).
// Single source of truth i pro ui.js: Game.SKIN_COLORS / Game.SKIN_HATS.
// Lokální hráč (= první vytvořený, viz createPlayer) bere barvu
// a čepici z menu; boti/remoti berou předanou barvu + opts.hat
// (bot bez opts.hat dostane náhodnou čepici – jen vizuál).
// ------------------------------------------------------------
const SKIN_COLORS = [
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
const SKIN_HATS = [
  { id: 'none',    name: 'Žádná' },
  { id: 'hat',     name: 'Klobouk' },
  { id: 'horns',   name: 'Rohy' },
  { id: 'antenna', name: 'Anténa' },
];
if (Game.playerColor === undefined) Game.playerColor = 0xff2222;
if (Game.playerHat === undefined) Game.playerHat = 'none';
if (!Array.isArray(Game.SKIN_COLORS)) Game.SKIN_COLORS = SKIN_COLORS;
if (!Array.isArray(Game.SKIN_HATS)) Game.SKIN_HATS = SKIN_HATS;

// ------------------------------------------------------------
// MODEL PANÁKA – primárně STL (assets/Among_Us.stl, jeden mesh
// bez barev), záložně GLB, jinak Capsule.
// Přesné cesty (URL relativně ke stránce Among_us.html):
//   C:\dev\amongas\assets\Among_Us.stl  (primární – jeden mesh)
//   C:\dev\amongas\assets\Among_Us.glb  (záloha)
// Načítá se JEDNOU přes Game.preloadModel() (volá main.js při
// bootu + před vytvořením lokála) s timeoutem; geometrie se
// vycentruje, OŘÍZNE PODSTAVEC (tmavá deska dole), srovná čelem
// na -Z (auto-detekce plochého hledí, viz detectFacing),
// škáluje na 1.5 m a SDÍLÍ, materiál se klonuje na hráče.
// Nohy: 2 výstupky dole (split podle x pod y=0.4 m) → boundingBoxy
// v userData.legs; STL figurka nohy typicky MÁ (válce se pak
// nepřidávají). Hledí: modré sklo ZVLÁŠŤ na -Z před detekované
// brýle (anchor z geometrie), ČERNÝ RÁMEČEK U STL SMAZÁN.
// Geometrie se po detekci OTÁČÍ O 180° (model koukal pozpátku –
// menším placatějším dopředu). Batoh jen když v modelu chybí.
// Ladění orientace: opts.flip (180°) nebo Game.stlYaw (radiány).
// Bez souborů (404 / file:// CORS / offline) jede stará Capsule –
// hra nikdy nespadne (log [player] MODEL ok / fallback + toast).
// ------------------------------------------------------------
const STL_URL = 'assets/Among_Us.stl';
const GLB_URL = 'assets/Among_Us.glb';
const STL_HEIGHT = 1.5;   // cílová výška postavy (m) – drží se přesně
const STL_TIMEOUT = 4000; // ms – pak fallback, hra nečeká
const STL_LEG_Y = -0.40;  // pod touto výškou (po škálování) hledám nohy
const STL_LEG_BARE = 0.03;// prokazatelně holý spodek = nohy chybí → přidej
const STL_LEG_MIN = 0.28; // jen pro INFO log hasLegs (rozhoduje legBare výš)
const STL_PACK_Z = 0.50;  // STRIKTNÍ: batoh jen při jasném vyboulení +Z
const STL_PACK_MIN = 0.15;
if (Game.forceSTL === undefined) Game.forceSTL = true; // fallback JEN když geometrie NENÍ
let stlGeo = null;        // připravená sdílená geometrie TRUPU (center + scale)
let stlInfo = null;       // { hasLegs, hasPack, legFrac, packOver, rotated, scale, legs, visor, ... }
let stlParts = null;      // { legL, legR, hipLX, hipRX } – oddělené nohy, nebo null
let stlIronMat = null;    // sdílený ŠEDÝ KOV hledí (userData.iron – nikdy nepřebarvovat)
let stlPromise = null;
let stlFailed = false;
const STL_LEG_PIVOT_Y = 0.35;       // svět – kyčel, kolem ní se nohy kývou dopředu/dozadu
const STL_LEG_SPLIT_Y = 0.4 - 1.5 / 2; // local práh nohou (-0.35; geometrie centrovaná)

function stlReady() { return !!stlGeo; }

function fmtBox(bb) {
  const f = (n) => (Math.round(n * 100) / 100).toFixed(2);
  return '[' + f(bb.min.x) + ',' + f(bb.min.y) + ',' + f(bb.min.z) + ']–[' +
    f(bb.max.x) + ',' + f(bb.max.y) + ',' + f(bb.max.z) + ']';
}

// Hlasitá chyba do hry (ne jen konzole): UI.toast → Game.showToast → #msg-toast.
function stlToast(msg) {
  try {
    if (window.UI && typeof window.UI.toast === 'function') { window.UI.toast(msg, 8000); return; }
  } catch (e) { /* dál */ }
  try {
    if (typeof Game.showToast === 'function') { Game.showToast(msg, 8000); return; }
  } catch (e) { /* dál */ }
  try {
    const el = document.getElementById('msg-toast');
    if (el) {
      el.textContent = msg;
      el.classList.remove('hidden');
      clearTimeout(el._t);
      el._t = setTimeout(() => el.classList.add('hidden'), 8000);
      return;
    }
  } catch (e) { /* dál */ }
  console.warn('[player]', msg);
}

export function preloadModel(url) {
  if (stlGeo) return Promise.resolve(stlGeo);
  if (stlPromise) return stlPromise;
  stlPromise = (async () => {
    // 1) STL – primární (jeden mesh bez barev, URL 'assets/Among_Us.stl').
    const su = url || STL_URL;
    console.log('[player] MODEL load start, STL =', su);
    try {
      // Dynamický import – když addons selžou (offline), padne jen
      // sem do catch a jede dál (statický import by shodil celý modul).
      const { STLLoader } = await import('three/addons/loaders/STLLoader.js');
      console.log('[player] STL loader ready, fetch:', su);
      // Vlastní fetch kvůli HTTP statusu (loadAsync ho nehlásí).
      // POZOR file://: fetch selže na CORS → catch → Capsule fallback.
      const res = await Promise.race([
        fetch(su),
        new Promise((_, rej) => setTimeout(() => rej(new Error('STL fetch timeout ' + STL_TIMEOUT + 'ms')), STL_TIMEOUT)),
      ]);
      console.log('[player] STL fetch status:', res.status, res.statusText || '', 'url:', res.url || su);
      if (!res.ok) throw new Error('STL HTTP ' + res.status + ' (' + su + ') – soubor chybí? Zkopíruj ho do C:\\dev\\amongas\\assets\\');
      const buf = await res.arrayBuffer();
      console.log('[player] STL staženo bajtů:', buf.byteLength);
      const loader = new STLLoader();
      const geo = loader.parse(buf);
      stlGeo = prepareSTL(geo);
      stlInfo.src = 'stl';
      console.log('[player] MODEL ok (STL):', su, stlInfo);
      return stlGeo;
    } catch (e) {
      console.warn('[player] STL selhalo, zkouším GLB:', (e && e.message) || e);
    }
    // 2) GLB záloha (první mesh ze scény).
    const gu = GLB_URL;
    console.log('[player] GLB load start, GLB =', gu);
    try {
      const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
      console.log('[player] GLTF loader ready, fetch:', gu);
      const loader = new GLTFLoader();
      const gltf = await Promise.race([
        loader.loadAsync(gu),
        new Promise((_, rej) => setTimeout(() => rej(new Error('GLB timeout ' + STL_TIMEOUT + 'ms')), STL_TIMEOUT)),
      ]);
      const geo = extractGLBGeometry(gltf);
      if (!geo) throw new Error('GLB bez geometrie (' + gu + ')');
      stlGeo = prepareSTL(geo);
      stlInfo.src = 'glb';
      console.log('[player] MODEL ok (GLB):', gu, stlInfo);
      return stlGeo;
    } catch (e) {
      stlFailed = true;
      console.warn('[player] MODEL fallback (capsule):', (e && e.message) || e);
      stlToast('⚠ Model nenačten (' + ((e && e.message) || e) + ') – hraju s Capsule. Zkontroluj assets/Among_Us.stl');
      return null;
    }
  })();
  return stlPromise;
}

// První mesh s geometrií z GLB scény.
function extractGLBGeometry(gltf) {
  try {
    const root = (gltf && (gltf.scene || (gltf.scenes && gltf.scenes[0]))) || null;
    if (!root || typeof root.traverse !== 'function') return null;
    let found = null;
    root.traverse((o) => {
      if (!found && o && o.isMesh && o.geometry) found = o.geometry;
    });
    return found;
  } catch (e) {
    return null;
  }
}

// Vycentruj (střed bbox na 0) + Z-up→Y-up + uniformní scale na 1.5 m,
// OŘÍZNI PODSTAVEC (tmavá deska dole), srovnej čelem na -Z (detekce
// plochého hledí, viz detectFacing), najdi nohy + anchor hledí.
// Vrací geometrii; detekci ukládá do stlInfo. Vše hlasitě loguje.
// Konvence: geometrie centrovaná (chodidla ≈ -0.75, hlava ≈ +0.75);
// mesh se staví na y = STL_HEIGHT/2, takže svět == local + 0.75.
function prepareSTL(geo) {
  if (!geo || typeof geo.computeBoundingBox !== 'function') throw new Error('STL bez geometrie');
  // Sjednocení na neindexovanou (GLB bývá indexovaná, STL ne) –
  // mazání trojúhelníků (podstavec) je pak triviální.
  if (geo.index && typeof geo.toNonIndexed === 'function') geo = geo.toNonIndexed();
  geo.computeBoundingBox();
  let bb = geo.boundingBox;
  console.log('[player] STL bbox PRED:', fmtBox(bb));
  let sx = bb.max.x - bb.min.x, sy = bb.max.y - bb.min.y, sz = bb.max.z - bb.min.z;
  console.log('[player] STL rozmery PRED: x=' + sx.toFixed(2) + ' y=' + sy.toFixed(2) + ' z=' + sz.toFixed(2));
  let rotated = false;
  // Některé exporty (typicky Blender) mají Z-up: nejdelší osa je Z.
  // Blender: up=+Z, front=+Y → po rotateX(-90°) je up=+Y, front=-Z (jako u nás).
  if (sz > sy * 1.2 && typeof geo.rotateX === 'function') {
    geo.rotateX(-Math.PI / 2);
    geo.computeBoundingBox();
    bb = geo.boundingBox;
    sx = bb.max.x - bb.min.x; sy = bb.max.y - bb.min.y; sz = bb.max.z - bb.min.z;
    rotated = true;
    console.log('[player] STL Z-up detekovan, rotateX(-90). Rozmery po otoceni: x=' + sx.toFixed(2) + ' y=' + sy.toFixed(2) + ' z=' + sz.toFixed(2));
  }
  const cx = (bb.min.x + bb.max.x) / 2;
  const cy = (bb.min.y + bb.max.y) / 2;
  const cz = (bb.min.z + bb.max.z) / 2;
  if (typeof geo.translate === 'function') geo.translate(-cx, -cy, -cz);
  // Uniformní scale (nedeformovat): výška přesně 1.5 m.
  // (Šířku nekrátím – finální normalizace dole drží výšku exaktně
  //  a ořez podstavce by ji stejně změnil; blob nad 1 m jen nahlásím.)
  let s = STL_HEIGHT / (sy || STL_HEIGHT);
  if (typeof geo.scale === 'function') geo.scale(s, s, s);
  console.log('[player] STL scale =', +s.toFixed(3), '(cil vyska ' + STL_HEIGHT + ' m)');
  // Podstavec pryč + znovu na zem (změní výšku → dorovnej scale na přesných 1.5 m).
  const plate = removeBasePlate(geo);
  if (plate) console.log('[player] STL podstavec oriznut:', plate);
  if (typeof geo.computeBoundingBox === 'function') geo.computeBoundingBox();
  if (geo.boundingBox) console.log('[player] STL bbox PO:', fmtBox(geo.boundingBox));
  // Srovnej čelem na -Z (detekce dle SKLÍČKA, viz detectFacing)
  // + POVINNÝCH 180°: model koukal pozpátku (ploché hledí dozadu),
  // uživatel potvrdil otočku (Game.stlYaw ji může vrátit zpět).
  // POZOR: yaw se ZAPÉKÁ do geometrie – createPlayer už ho NESMÍ
  // přičítat znovu (jinak dvojitá rotace); platí jen flip/Game.stlYaw.
  bb = geo.boundingBox;
  const hx = (bb.max.x - bb.min.x) / 2, hy = (bb.max.y - bb.min.y) / 2, hz = (bb.max.z - bb.min.z) / 2;
  const facing = detectFacing(geo, hx, hy, hz);
  const FACE_FLIP = Math.PI; // 180°: menším placatějším (hledí) dopředu
  if (typeof geo.rotateY === 'function') {
    geo.rotateY(facing.yaw + FACE_FLIP);
    console.log('[player] STL facing: yaw=' + facing.yaw.toFixed(2) + ' (' + facing.reason + ') +180° flip dopředu');
  } else {
    console.log('[player] STL facing: držím -Z (' + facing.reason + ')');
  }
  if (typeof geo.computeBoundingBox === 'function') geo.computeBoundingBox();
  // Finální normalizace – GARANTOVANÁ konvence pro vše dole:
  // chodidla přesně na -0.75, výška přesně 1.5 m, XZ střed.
  // (Smaže vliv ořezu podstavce i předchozích škálování; uniformní,
  //  nic se nedeformuje. Nohy/sklo/čepice/FPP s tím počítají.)
  try {
    const fb = geo.boundingBox;
    const fh = fb.max.y - fb.min.y;
    if (fh > 0.05) {
      const fsN = STL_HEIGHT / fh;
      const fxN = (fb.min.x + fb.max.x) / 2;
      const fzN = (fb.min.z + fb.max.z) / 2;
      geo.translate(-fxN, -fb.min.y, -fzN); // chodidla na y=0, XZ střed
      geo.scale(fsN, fsN, fsN);             // uniformně: chodidla drží 0
      geo.translate(0, -STL_HEIGHT / 2, 0); // zpět na konvenci: chodidla -0.75
      geo.computeBoundingBox();
      const fn2 = geo.boundingBox;
      const wF = fn2.max.x - fn2.min.x, dF = fn2.max.z - fn2.min.z;
      console.log('[player] STL final: výška 1.5 m, chodidla -0.75, šířka ' +
        wF.toFixed(2) + ' m' + (Math.max(wF, dF) > 1.0 ? ' POZOR: široký blob?' : ''));
    } else {
      console.warn('[player] STL final: degenerovaná výška, nechávám');
    }
  } catch (e) {
    console.warn('[player] STL final normalizace selhala:', (e && e.message) || e);
  }
  // Rozřez na trup + 2 nohy (střídavá chůze) a šedý kov hledí (groups).
  const split = splitSTLParts(geo);
  stlParts = (split && (split.legL || split.legR)) ? split : null;
  stlGeo = (split && split.body) || geo;
  if (stlParts) console.log('[player] STL nohy odděleny pro chůzi (L/R meshe)');
  else console.log('[player] STL nohy vcelku – kýve se celý panák, válce dle pravidel');
  const legs = detectLegs(geo);
  const visor = detectVisorAnchor(geo);
  stlInfo = Object.assign(
    { rotated, yawDetected: facing.yaw, facingReason: facing.reason, scale: +s.toFixed(3), plate, visor },
    analyzeSTL(geo)
  );
  if (legs) {
    stlInfo.legs = {
      left: { min: legs.left.min.toArray(), max: legs.left.max.toArray() },
      right: { min: legs.right.min.toArray(), max: legs.right.max.toArray() },
    };
    console.log('[player] STL nohy L/R:', fmtBox(legs.left), fmtBox(legs.right));
  } else {
    console.log('[player] STL nohy: nerozpoznány (procedurální válce dle pravidel)');
  }
  if (visor) console.log('[player] STL hledí anchor:', visor);
  console.log('[player] STL stlInfo =', stlInfo);
  return geo;
}

// Pomoc: iterace trojúhelníků neindexované geometrie.
function eachTri(geo, cb) {
  const pos = geo.attributes && geo.attributes.position;
  if (!pos || !pos.count || !pos.array) return 0;
  const a = pos.array;
  const nTri = Math.floor(pos.count / 3);
  for (let t = 0; t < nTri; t++) {
    const o = t * 9;
    if (cb(t, a[o], a[o + 1], a[o + 2], a[o + 3], a[o + 4], a[o + 5], a[o + 6], a[o + 7], a[o + 8]) === false) return t;
  }
  return nTri;
}

// Ořez podstavce: černá deska = plochá vrstva trojúhelníků u země.
// Kritérium: trojúhelníky celé pod +8 cm od spodku, jejichž půdorys
// kryje > 40 % půdorysu modelu → deska; smaž vše pod její horní hranou.
// Vrací popisek, nebo null (žádná deska – nohy stojí na zemi).
function removeBasePlate(geo) {
  try {
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    const floorY = bb.min.y + 0.10;
    let fullMinX = Infinity, fullMaxX = -Infinity, fullMinZ = Infinity, fullMaxZ = -Infinity;
    let lowMinX = Infinity, lowMaxX = -Infinity, lowMinZ = Infinity, lowMaxZ = -Infinity;
    let plateTop = -Infinity, lowTris = 0;
    eachTri(geo, (t, ax, ay, az, bx, by, bz, cx, cy, cz) => {
      for (const [x, z] of [[ax, az], [bx, bz], [cx, cz]]) {
        if (x < fullMinX) fullMinX = x; if (x > fullMaxX) fullMaxX = x;
        if (z < fullMinZ) fullMinZ = z; if (z > fullMaxZ) fullMaxZ = z;
      }
      const maxY = Math.max(ay, by, cy);
      if (maxY < floorY) {
        lowTris++;
        if (maxY > plateTop) plateTop = maxY;
        for (const [x, z] of [[ax, az], [bx, bz], [cx, cz]]) {
          if (x < lowMinX) lowMinX = x; if (x > lowMaxX) lowMaxX = x;
          if (z < lowMinZ) lowMinZ = z; if (z > lowMaxZ) lowMaxZ = z;
        }
      }
    });
    if (!lowTris || !isFinite(fullMinX)) return null;
    const fullArea = (fullMaxX - fullMinX) * (fullMaxZ - fullMinZ);
    const lowArea = (lowMaxX - lowMinX) * (lowMaxZ - lowMinZ);
    if (!(fullArea > 0 && lowArea / fullArea > 0.3)) return null; // jen špičky nohou, ne deska
    const cutY = plateTop + 0.005;
    const pos = geo.attributes.position;
    const nor = geo.attributes.normal;
    const hasNor = nor && nor.count === pos.count;
    const keep = [];
    const nTri = Math.floor(pos.count / 3);
    for (let t = 0; t < nTri; t++) {
      const ys = [pos.array[t * 9 + 1], pos.array[t * 9 + 4], pos.array[t * 9 + 7]];
      if (Math.max(ys[0], ys[1], ys[2]) <= cutY) continue; // trojúhelník desky pryč
      for (let v = 0; v < 3; v++) {
        keep.push(pos.array[t * 9 + v * 3], pos.array[t * 9 + v * 3 + 1], pos.array[t * 9 + v * 3 + 2]);
      }
    }
    if (keep.length < 9) return null; // pojistka proti vykuchání modelu
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(keep), 3));
    if (hasNor) {
      const na = nor.array, keepN = [];
      for (let t = 0; t < nTri; t++) {
        const ys = [pos.array[t * 9 + 1], pos.array[t * 9 + 4], pos.array[t * 9 + 7]];
        if (Math.max(ys[0], ys[1], ys[2]) <= cutY) continue;
        for (let v = 0; v < 3; v++) {
          keepN.push(na[t * 9 + v * 3], na[t * 9 + v * 3 + 1], na[t * 9 + v * 3 + 2]);
        }
      }
      if (keepN.length === keep.length) geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(keepN), 3));
      else if (typeof geo.computeVertexNormals === 'function') geo.computeVertexNormals();
    } else if (typeof geo.computeVertexNormals === 'function') {
      geo.computeVertexNormals();
    }
    // Znovu na zem + vystředit XZ (ořez posunul těžiště).
    geo.computeBoundingBox();
    const b2 = geo.boundingBox;
    geo.translate(-(b2.min.x + b2.max.x) / 2, 0, -(b2.min.z + b2.max.z) / 2);
    geo.computeBoundingBox();
    const b3 = geo.boundingBox;
    // Dorovnej výšku na přesných 1.5 m (deska ji zkrátila).
    const hNow = b3.max.y - b3.min.y;
    if (hNow > 0.5 && Math.abs(hNow - STL_HEIGHT) / STL_HEIGHT > 0.02) {
      const s2 = STL_HEIGHT / hNow;
      const cy2 = (b3.min.y + b3.max.y) / 2;
      geo.translate(0, -cy2, 0);
      geo.scale(s2, s2, s2);
      geo.translate(0, cy2, 0);
      geo.computeBoundingBox();
    }
    // Chodidla přesně na -0.75 (mesh +0.75 je dá na zem y=0).
    geo.computeBoundingBox();
    const b4 = geo.boundingBox;
    geo.translate(-(b4.min.x + b4.max.x) / 2, -0.75 - b4.min.y, -(b4.min.z + b4.max.z) / 2);
    geo.computeBoundingBox();
    return 'deska do y=' + cutY.toFixed(3);
  } catch (e) {
    console.warn('[player] STL podstavec: detekce selhala, nechávám:', (e && e.message) || e);
    return null;
  }
}

// Nohy: 2 výstupky dole – split podle x pod y=0.4 m (svět; geometrie
// centrovaná → local práh 0.4-0.75). Vrací {left:Box3, right:Box3},
// nebo null (nelze rozlišit). Ukládá se do userData.legs.
function detectLegs(geo) {
  try {
    const SPLIT_Y = 0.4 - STL_HEIGHT / 2; // -0.35
    const pos = geo.attributes && geo.attributes.position;
    if (!pos || !pos.count) return null;
    const left = new THREE.Box3(), right = new THREE.Box3();
    left.makeEmpty(); right.makeEmpty();
    let nl = 0, nr = 0;
    eachTri(geo, (t, ax, ay, az, bx, by, bz, cx, cy, cz) => {
      const cyv = (ay + by + cy) / 3;
      if (cyv >= SPLIT_Y) return;
      const cxv = (ax + bx + cx) / 3;
      const pts = [[ax, ay, az], [bx, by, bz], [cx, cy, cz]];
      if (cxv < 0) { nl++; for (const p of pts) left.expandByPoint(new THREE.Vector3(p[0], p[1], p[2])); }
      else { nr++; for (const p of pts) right.expandByPoint(new THREE.Vector3(p[0], p[1], p[2])); }
    });
    if (nl < 3 || nr < 3 || left.isEmpty() || right.isEmpty()) return null;
    return { left, right };
  } catch (e) {
    return null;
  }
}

// Sdílený šedý kov hledí (železné, NIKDY barva hráče).
function ironMat() {
  if (!stlIronMat) {
    stlIronMat = new THREE.MeshStandardMaterial({ color: 0x8a93a0, roughness: 0.35, metalness: 0.85 });
    stlIronMat.userData.iron = true;
  }
  return stlIronMat;
}

// Rozřez orientované centrované geometrie na TRUP (se šedým kovem
// hledí jako group 1) + LEVÁ/PRAVÁ NOHA (samostatné geometrie pro
// střídavý kývavý krok). Nutné podmínky, jinak nohy vcelku (null):
// každá noha ≥120 trojúhelníků a šířka ≥0.07 m (ne cáry).
// Vrací { body, legL, legR, hipLX, hipRX } – leg* null když nelze.
function splitSTLParts(geo) {
  try {
    const pos = geo.attributes && geo.attributes.position;
    const nor = geo.attributes && geo.attributes.normal;
    if (!pos || !pos.count) return null;
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    const minZ = bb.min.z;
    const P = pos.array, N = (nor && nor.count === pos.count) ? nor.array : null;
    const bodyP = [], bodyN = [], visorP = [], visorN = [];
    const legLP = [], legLN = [], legRP = [], legRN = [];
    const nTri = Math.floor(pos.count / 3);
    for (let t = 0; t < nTri; t++) {
      const o = t * 9;
      const ax = P[o], ay = P[o + 1], az = P[o + 2];
      const bx = P[o + 3], by = P[o + 4], bz = P[o + 5];
      const cx = P[o + 6], cy = P[o + 7], cz = P[o + 8];
      const cyv = (ay + by + cy) / 3, cxv = (ax + bx + cx) / 3, czv = (az + bz + cz) / 3;
      // hledí: přední ploška v pásu hlavy (normála dopředu -Z)
      let isVisor = false;
      if (N && cyv > 0.25 && cyv < 0.70 && czv < minZ + 0.18) {
        const nz = (N[o + 2] + N[o + 5] + N[o + 8]) / 3;
        if (nz < -0.55) isVisor = true;
      }
      // noha: dole + mimo středový klín (rozkrk patří trupu)
      let side = 0;
      if (!isVisor && cyv < STL_LEG_SPLIT_Y && Math.abs(cxv) > 0.05) side = cxv < 0 ? -1 : 1;
      const vs = [ax, ay, az, bx, by, bz, cx, cy, cz];
      const ns = N ? [N[o], N[o + 1], N[o + 2], N[o + 3], N[o + 4], N[o + 5], N[o + 6], N[o + 7], N[o + 8]] : null;
      if (isVisor) { for (const v of vs) visorP.push(v); if (ns) for (const v of ns) visorN.push(v); }
      else if (side < 0) { for (const v of vs) legLP.push(v); if (ns) for (const v of ns) legLN.push(v); }
      else if (side > 0) { for (const v of vs) legRP.push(v); if (ns) for (const v of ns) legRN.push(v); }
      else { for (const v of vs) bodyP.push(v); if (ns) for (const v of ns) bodyN.push(v); }
    }
    const nL = legLP.length / 9, nR = legRP.length / 9;
    // boundingBoxy nohou + kontrola smysluplnosti
    const boxOf = (arr) => {
      const b = new THREE.Box3(); b.makeEmpty();
      for (let i = 0; i < arr.length; i += 3) b.expandByPoint(new THREE.Vector3(arr[i], arr[i + 1], arr[i + 2]));
      return b;
    };
    let legL = null, legR = null, hipLX = -0.16, hipRX = 0.16;
    let legsOk = false;
    if (nL >= 120 && nR >= 120) {
      const bL = boxOf(legLP), bR = boxOf(legRP);
      const wL = bL.max.x - bL.min.x, wR = bR.max.x - bR.min.x;
      if (!bL.isEmpty() && !bR.isEmpty() && wL >= 0.07 && wR >= 0.07) {
        legL = new THREE.BufferGeometry();
        legL.setAttribute('position', new THREE.BufferAttribute(new Float32Array(legLP), 3));
        if (legLN.length === legLP.length) legL.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(legLN), 3));
        else legL.computeVertexNormals();
        legR = new THREE.BufferGeometry();
        legR.setAttribute('position', new THREE.BufferAttribute(new Float32Array(legRP), 3));
        if (legRN.length === legRP.length) legR.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(legRN), 3));
        else legR.computeVertexNormals();
        hipLX = (bL.min.x + bL.max.x) / 2;
        hipRX = (bR.min.x + bR.max.x) / 2;
        legsOk = true;
      }
    }
    if (!legsOk) {
      // Nohy nerozdělitelné → zůstanou součástí trupu (žádné díry).
      for (const v of legLP) bodyP.push(v);
      for (const v of legLN) bodyN.push(v);
      for (const v of legRP) bodyP.push(v);
      for (const v of legRN) bodyN.push(v);
      legL = null; legR = null;
    }
    // Trup = zbytek + hledí na konci (group 1 = železo), jinak bez groups.
    // Málo plošky na železo → zůstane součástí trupu (žádné díry).
    const hasIron = visorP.length >= 12 * 9;
    if (!hasIron) {
      for (const v of visorP) bodyP.push(v);
      for (const v of visorN) bodyN.push(v);
    }
    const allP = hasIron ? bodyP.concat(visorP) : bodyP.concat([]);
    const allN = hasIron ? bodyN.concat(visorN) : bodyN.concat([]);
    if (allP.length < 9) return null;
    const body = new THREE.BufferGeometry();
    body.setAttribute('position', new THREE.BufferAttribute(new Float32Array(allP), 3));
    if (allN.length === allP.length && allN.length) body.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(allN), 3));
    else body.computeVertexNormals();
    if (hasIron) {
      body.clearGroups();
      body.addGroup(0, bodyP.length / 3, 0);
      body.addGroup(bodyP.length / 3, visorP.length / 3, 1);
    }
    body.computeBoundingBox();
    return { body, legL, legR, hipLX, hipRX, ironTris: visorP.length / 9 };
  } catch (e) {
    console.warn('[player] STL split selhal, tělo vcelku:', (e && e.message) || e);
    return null;
  }
}

// Noha jako kývající se grupa: pivot v kyčli (hipX, 0.35),
// mesh posunutý tak, aby vertexy seděly na těle.
function makeLeg(geo, mat, hipX) {
  const grp = new THREE.Group();
  grp.position.set(hipX, STL_LEG_PIVOT_Y, 0);
  const m = new THREE.Mesh(geo, mat);
  m.position.set(-hipX, STL_HEIGHT / 2 - STL_LEG_PIVOT_Y, 0);
  m.castShadow = true;
  grp.add(m);
  return grp;
}

// Anchor hledí: nejplošší přední bod v pásu hlavy (svět y 1.0–1.45,
// geometrie centrovaná → local [0.25, 0.70]). Vrací {x,y,z} ve SVĚTOVÝCH
// souřadnicích postavy (y +0.75, čelo -Z); sklo se dá před něj.
function detectVisorAnchor(geo) {
  try {
    const pos = geo.attributes && geo.attributes.position;
    if (!pos || !pos.count) return null;
    const a = pos.array;
    let minZ = Infinity;
    for (let i = 0; i < pos.count; i++) {
      const y = a[i * 3 + 1];
      if (y < 0.25 || y > 0.70) continue;
      const z = a[i * 3 + 2];
      if (z < minZ) minZ = z;
    }
    if (!isFinite(minZ)) return null;
    let sx = 0, sy = 0, n = 0;
    for (let i = 0; i < pos.count; i++) {
      const y = a[i * 3 + 1], z = a[i * 3 + 2];
      if (y < 0.25 || y > 0.70 || z > minZ + 0.06) continue;
      sx += a[i * 3]; sy += y; n++;
    }
    if (!n) return null;
    return { x: sx / n, y: sy / n + STL_HEIGHT / 2, z: minZ };
  } catch (e) {
    return null;
  }
}

// Kam míří čelo? Primárně podle SKLÍČKA: modelované hledí je vystouplý
// plochý výčnělek v horním pásu hlavy – KUDY VEDE POHLED, TAM JE ČELO.
// Výčnělek musí být LOKÁLNÍ (malá ploška skla), jinak je to široký
// batoh a padá se na pack fallback. Míra: 98. percentil + plateau test.
// Záloha: hustší bok = batoh (přísně 1.4×). Jinak držím -Z.
// Ruční korekce: Game.stlYaw (radiány) nebo opts.flip (180°).
function detectFacing(geo, hx, hy, hz) {
  const none = { yaw: 0, reason: 'no-data' };
  try {
    const pos = geo.attributes && geo.attributes.position;
    if (!pos || !pos.count || !pos.array || !hx || !hy || !hz) return none;
    const arr = pos.array, n = pos.count;
    const stride = Math.max(1, Math.floor(n / 4000));
    // 1) VISOR cue – vertexy horního pásu hlavy (nohy/spodek mimo).
    const yLo = 0.25 * hy;
    const band = [];
    // 2) PACK cue – hustota boků (celý model, práh 0.45·half).
    let mpx = 0, mnx = 0, mpz = 0, mnz = 0;
    let visorRejected; // důvod zamítnutí sklíčka (JSHint W038: patří do scope funkce)
    const tx = 0.45 * hx, tz = 0.45 * hz;
    for (let i = 0; i < n; i += stride) {
      const x = arr[i * 3], y = arr[i * 3 + 1], z = arr[i * 3 + 2];
      if (y > yLo) band.push([x, y, z]);
      if (x > tx) mpx++; else if (x < -tx) mnx++;
      if (z > tz) mpz++; else if (z < -tz) mnz++;
    }
    const q98 = (a) => {
      if (!a.length) return 0;
      const s = a.slice().sort((p, q) => p - q);
      return s[Math.min(s.length - 1, Math.floor(0.98 * (s.length - 1)))];
    };
    const ex = { px: [], nx: [], pz: [], nz: [] };
    for (const [x, y, z] of band) {
      if (x > 0) ex.px.push(x); else ex.nx.push(-x);
      if (z > 0) ex.pz.push(z); else ex.nz.push(-z);
    }
    const VX = { px: q98(ex.px), nx: q98(ex.nx), pz: q98(ex.pz), nz: q98(ex.nz) };
    const headSize = Math.max(hx, hz) || 1;
    const order = [['px', VX.px], ['nx', VX.nx], ['pz', VX.pz], ['nz', VX.nz]]
      .sort((a, b) => b[1] - a[1]);
    const yawFor = { px: Math.PI / 2, nx: -Math.PI / 2, pz: Math.PI, nz: 0 };
    const vLog = 'sklo ' + order[0][0] + '=' + order[0][1].toFixed(2) +
      ' vs ' + order[1][0] + '=' + order[1][1].toFixed(2);
    // Sklíčko musí jasně vést (rezerva 6 % velikosti hlavy)…
    if (order[0][1] > 0 && order[0][1] - order[1][1] > 0.06 * headSize) {
      // …a být LOKÁLNÍ ploška (ne široký batoh): plateau test.
      const dir = order[0][0], ext = order[0][1];
      const lim = ext * 0.92;
      const main = (dir === 'px' || dir === 'nx') ? 0 : 2;
      const tang = (dir === 'px' || dir === 'nx') ? 2 : 0;
      const sgn = (dir === 'px' || dir === 'pz') ? 1 : -1;
      let cnt = 0, yMin = 1e9, yMax = -1e9, tMin = 1e9, tMax = -1e9;
      for (const p of band) {
        if (p[main] * sgn > lim) {
          cnt++;
          if (p[1] < yMin) yMin = p[1];
          if (p[1] > yMax) yMax = p[1];
          if (p[tang] < tMin) tMin = p[tang];
          if (p[tang] > tMax) tMax = p[tang];
        }
      }
      const perpHalf = (dir === 'px' || dir === 'nx') ? hz : hx;
      const okPlateau = cnt >= 3 && (yMax - yMin) < 0.45 * hy && (tMax - tMin) < 0.7 * perpHalf;
      const pLog = 'ploška n=' + cnt + ' y±' + (yMax - yMin).toFixed(2) + ' t±' + (tMax - tMin).toFixed(2);
      if (okPlateau) {
        return { yaw: yawFor[dir], reason: 'VISOR ' + vLog + ' ' + pLog };
      }
      // Široké = batoh v pásu → ignoruj sklo, rozhodne pack pravidlo.
      visorRejected = vLog + ' ' + pLog + ' (široké → batoh?)';
    }
    // Záloha – batoh (hustší bok), přísně.
    const R = 1.4;
    const pLog = 'boky +x' + mpx + '/-' + mnx + ' +z' + mpz + '/-' + mnz;
    if (hx > hz * 1.12) {
      if (mpx > mnx * R) return { yaw: -Math.PI / 2, reason: 'PACK +X; ' + pLog };
      if (mnx > mpx * R) return { yaw: Math.PI / 2, reason: 'PACK -X; ' + pLog };
    } else if (hz > hx * 1.12) {
      if (mpz > mnz * R) return { yaw: 0, reason: 'PACK +Z; ' + pLog };
      if (mnz > mpz * R) return { yaw: Math.PI, reason: 'PACK -Z; ' + pLog };
    }
    return { yaw: 0, reason: 'nejasné (' + vLog + (typeof visorRejected !== 'undefined' ? '; ' + visorRejected : '') + '; ' + pLog + ') – držím -Z, dotoč Game.stlYaw' };
  } catch (e) {
    return { yaw: 0, reason: 'error' };
  }
}

// Má STL nohy / batoh? (vzorkování vertexů po škálování, výška 1.5)
// hasLegs/hasPack = jen INFORMATIVNÍ pro log. Rozhodnutí v createPlayer:
// nohy má STL vždy (uživatel vidí, že tam jsou) – válce jen při
// prokazatelně holém spodku (legFrac < 0.03) nebo opts.legs=true.
// Batoh: striktní laťka, jinak PŘIDEJ (schová se uvnitř skutečného).
// Vynutit jde přes opts.legs / opts.pack (true/false).
function analyzeSTL(geo) {
  const unsure = { hasLegs: false, hasPack: false, legFrac: -1, packOver: -1 };
  try {
    const pos = geo.attributes && geo.attributes.position;
    if (!pos || !pos.count || !pos.array) return unsure;
    const arr = pos.array;
    const n = pos.count;
    const stride = Math.max(1, Math.floor(n / 4000));
    let low = 0, total = 0, maxZ = -Infinity, minZ = Infinity;
    for (let i = 0; i < n; i += stride) {
      const y = arr[i * 3 + 1], z = arr[i * 3 + 2];
      total++;
      if (y < STL_LEG_Y) low++;
      if (z > maxZ) maxZ = z;
      if (z < minZ) minZ = z;
    }
    const legFrac = total ? low / total : 0;
    const packOver = maxZ - Math.abs(minZ);
    const info = {
      hasLegs: legFrac > STL_LEG_MIN,                    // jasné nohy, jinak PŘIDEJ
      hasPack: maxZ > STL_PACK_Z && packOver > STL_PACK_MIN, // jasný batoh, jinak PŘIDEJ
      legFrac: +legFrac.toFixed(3),
      packOver: +packOver.toFixed(3),
    };
    console.log('[player] STL analyze:', info);
    return info;
  } catch (e) {
    console.warn('[player] STL analyze selhala, PRIDAVAM nohy i batoh:', e);
    return unsure;
  }
}

const _st = {
  vel: new THREE.Vector3(),
  fpsHands: null,
  spot: null,
}; // POZOR: walkTime žije v userData (per-player) – viz animateWalk

const WALK_SPEED = 4.5;
const SPRINT_SPEED = 7.0;
const EYE_LOCAL = new THREE.Vector3(0, 1.52, -0.18); // kamera v hledí (FPP)
const TPP_DIST = 4.0;      // TPP: 4 m za hráčem (dle zadání)
const TPP_HEIGHT = 2.1;
const TPP_SIDE = 0.7;

// ------------------------------------------------------------
// Barva: number (0xff2222) i css string ("cyan", "#ff2222").
// Vrací { hex, css } — hex pro materiál, css pro ui/game labely.
// ------------------------------------------------------------
function normalizeColor(color) {
  if (typeof color === 'number' && Number.isFinite(color)) {
    return { hex: color, css: '#' + color.toString(16).padStart(6, '0') };
  }
  if (typeof color === 'string' && color) {
    try {
      const hex = new THREE.Color(color).getHex();
      return { hex, css: color };
    } catch (e) { /* fallthrough */ }
  }
  return { hex: 0xff2222, css: '#ff2222' };
}

function validHat(h) {
  const ids = SKIN_HATS.map((x) => x.id);
  return ids.includes(h) ? h : 'none';
}
function randomHat() {
  if (Math.random() < 0.55) return 'none';
  const pool = ['hat', 'horns', 'antenna'];
  return pool[(Math.random() * pool.length) | 0];
}
// Čepice na hlavě (kotva y≈1.70, vrch hlavy kapsle ≈1.77).
// yOff posune celou čepici (STL panák je nižší: -0.27).
// Výhradně Cylinder/Cone/Sphere, žádné modely. Vrací Group nebo null.
function buildHat(hatId, hex, yOff = 0) {
  const id = validHat(hatId);
  if (id === 'none') return null;
  const grp = new THREE.Group();
  grp.name = 'hat_' + id;
  const dark = new THREE.MeshStandardMaterial({ color: 0x22262e, roughness: 0.6, metalness: 0.15 });
  const add = (mesh, x, y, z) => { mesh.position.set(x, y + yOff, z); mesh.castShadow = true; grp.add(mesh); return mesh; };
  if (id === 'hat') {
    // Klobouk: krempa + cylindr + stuha v barvě hráče
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.06, 20), dark), 0, 1.72, 0);
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.30, 20), dark), 0, 1.90, 0);
    const band = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.5 });
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.225, 0.225, 0.08, 20), band), 0, 1.79, 0);
  } else if (id === 'horns') {
    // Rohy: 2 kužely mírně od sebe
    const bone = new THREE.MeshStandardMaterial({ color: 0xe8e0d0, roughness: 0.5 });
    const geo = new THREE.ConeGeometry(0.09, 0.35, 12);
    const hl = add(new THREE.Mesh(geo, bone), -0.22, 1.88, 0);
    hl.rotation.z = 0.35;
    const hr = add(new THREE.Mesh(geo.clone(), bone), 0.22, 1.88, 0);
    hr.rotation.z = -0.35;
  } else if (id === 'antenna') {
    // Anténa: tyčka + svítící koule
    const gray = new THREE.MeshStandardMaterial({ color: 0x8a93a0, roughness: 0.4, metalness: 0.6 });
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.42, 10), gray), 0, 1.95, 0);
    const tip = new THREE.MeshStandardMaterial({ color: 0x330000, emissive: 0xff2222, emissiveIntensity: 1.5 });
    add(new THREE.Mesh(new THREE.SphereGeometry(0.075, 14, 10), tip), 0, 2.18, 0);
  }
  return grp;
}
function disposeGroup(grp) {
  try {
    grp.traverse((o) => {
      if (o.geometry && typeof o.geometry.dispose === 'function') o.geometry.dispose();
      if (o.material && typeof o.material.dispose === 'function') o.material.dispose();
    });
  } catch (e) { /* ignoruj */ }
}

// ------------------------------------------------------------
// Spawn z mapy — všechny cesty, jak ho ostatní vystavují.
// ------------------------------------------------------------
function getSpawnList() {
  const fns = [
    Game.getSpawnPoints,
    Game.map && Game.map.getSpawnPoints,
    window.GameModules && window.GameModules.map && window.GameModules.map.getSpawnPoints,
    window.getSpawnPoints,
  ];
  for (const fn of fns) {
    if (typeof fn !== 'function') continue;
    try {
      const arr = fn();
      if (Array.isArray(arr) && arr.length) return arr;
    } catch (e) { /* další cesta */ }
  }
  if (Array.isArray(Game.spawnPoints) && Game.spawnPoints.length) return Game.spawnPoints;
  return null;
}

function resolveSpawn(index = 0) {
  try {
    const arr = getSpawnList();
    if (arr) {
      const p = arr[index % arr.length];
      if (p && p.isVector3) return p.clone().setY(0);
      if (p && typeof p.x === 'number') return new THREE.Vector3(p.x, 0, p.z || 0);
    }
  } catch (e) { /* ignoruj */ }
  return new THREE.Vector3(index * 1.5, 0, 0);
}

// ------------------------------------------------------------
// createPlayer(color, opts?)
// Tělo: STL model z cache (preloadModel), jinak Capsule fallback.
// Hledí: STL = šedý kov v modelu (bez skla/rámu), kapsle = půl-koule
// + modré sklo + rám. Nohy STL se kývají střídavě (válce jen
// při holém spodku), batoh Box (jen když v STL chybí), paže JEN kapsle
// (na STL vymazány), čepice; FPP ruce na kameře.
// Vrací THREE.Group s aliasy: g.mesh = g, g.color (css),
// g.userData = { color(hex), parts, name, stl, ... }.
// opts: { name, isBot, isLocal, isRemote, scene, hat,
//         legs (STL: jen true=force; kapsle: false=bez),
//         pack (force true/false, jinak detekce),
//         arms (STL: true=force; kapsle: false=bez),
//         flip (180°) }. Yaw těla: flip + detekce + Game.stlYaw.
// ------------------------------------------------------------
export function createPlayer(color, opts = {}) {
  if (typeof opts === 'string') opts = { name: opts };
  opts = opts || {};
  // Lokální = první vytvořený (main ho tvoří před boty/sítí).
  // Ten bere barvu+čepici z menu; ostatní berou předanou barvu
  // a opts.hat (bot bez opts.hat dostane náhodnou čepici).
  const isFirst = !Game.localPlayer && !Game.player;
  if (isFirst && Game.playerColor !== undefined) color = Game.playerColor;
  let hat = validHat(opts.hat);
  if (isFirst) hat = validHat(Game.playerHat);
  else if (!opts.hat) hat = randomHat();
  const { hex, css } = normalizeColor(color);
  const mat = new THREE.MeshStandardMaterial({ color: hex, roughness: 0.55, metalness: 0.08 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1a2027, roughness: 0.7, metalness: 0.2 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x66ccff, roughness: 0.08, metalness: 0.35,
    emissive: 0x1a5f9e, emissiveIntensity: 0.9,
    transparent: true, opacity: 0.92,
  });

  const g = new THREE.Group();
  g.userData = g.userData || {}; // pojistka (THREE dává {} sám)

  // --- Tělo: STL model (sdílená geometrie, klonovaný materiál),
  //     jinak stará Capsule (fallback). Počátek skupiny na zemi (y=0).
  // VYNUCENÍ: useSTL = !!stlGeo (fallback jen když geometrie NENÍ);
  // Game.forceSTL=false = ladicí vypínač (vždy kapsle).
  const useSTL = !!stlGeo && Game.forceSTL !== false;
  if (isFirst) {
    if (useSTL) console.log('[player] createPlayer: TELO = STL model', stlInfo);
    else console.warn('[player] createPlayer: TELO = CAPSULE fallback (stlGeo:', !!stlGeo,
      ', forceSTL:', Game.forceSTL, ', preload selhal:', stlFailed, ')');
  }
  let body;
  // Trupový materiál (DoubleSide – řezy nohou/hledí nesmí děravět).
  const stlBodyMat = useSTL ? new THREE.MeshStandardMaterial({ color: hex, roughness: 0.5, side: THREE.DoubleSide }) : null;
  if (useSTL) {
    const hasIron = !!(stlGeo.groups && stlGeo.groups.length > 0);
    body = new THREE.Mesh(stlGeo, hasIron ? [stlBodyMat, ironMat()] : stlBodyMat);
    body.position.set(0, STL_HEIGHT / 2, 0); // vycentrovaná geometrie → chodidla na y=0
    // Yaw: facing už je ZAPEČENÝ v geometrii (prepareSTL) – přičítám
    // JEN ruční korekce (flip 180° / Game.stlYaw), jinak dvojitá rotace.
    const yawExtra = (opts.flip ? Math.PI : 0) + (Game.stlYaw || 0);
    if (yawExtra) body.rotation.y = yawExtra;
  } else {
    body = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 0.6, 8, 20), mat);
    body.position.set(0, 1.12, 0);
  }
  body.castShadow = true;
  g.add(body);

  // --- Nohy: když je model rozřezaný, kývají se STŘÍDAVĚ jeho vlastní
  // (levá dopředu / pravá dozadu a naopak – animace níže + bots.js).
  // Jinak válce jen při prokazatelně holém spodku (legFrac < 0.03)
  // nebo opts.legs=true. (Kapsle je potřebuje vždy.)
  const legBare = useSTL && stlInfo && stlInfo.legFrac >= 0 && stlInfo.legFrac < 0.03;
  const sepLegs = useSTL && stlParts && stlParts.legL && stlParts.legR;
  let legL = null, legR = null;
  if (sepLegs && opts.legs !== false) {
    legL = makeLeg(stlParts.legL, stlBodyMat, stlParts.hipLX);
    legR = makeLeg(stlParts.legR, stlBodyMat, stlParts.hipRX);
    g.add(legL, legR);
  } else {
    const wantLegs = opts.legs !== undefined ? !!opts.legs : (!useSTL || legBare);
    if (wantLegs) {
      const legMat = useSTL ? stlBodyMat : mat;
      const legGeo = new THREE.CylinderGeometry(0.13, 0.15, 0.55, 14);
      legL = new THREE.Mesh(legGeo, legMat);
      legL.position.set(-0.16, 0.28, 0);
      legL.castShadow = true;
      legR = new THREE.Mesh(legGeo, legMat);
      legR.position.set(0.16, 0.28, 0);
      legR.castShadow = true;
      g.add(legL, legR);
    }
  }

  // --- Batoh: jen když ho STL nemá (jinak by byl druhý) ---
  // opts.pack=true/false = force; jinak detekce (stlInfo.hasPack).
  const wantPack = opts.pack !== undefined ? !!opts.pack : !(useSTL && stlInfo && stlInfo.hasPack);
  let pack = null;
  if (wantPack) {
    pack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.52, 0.26), mat);
    pack.position.set(0, useSTL ? 0.95 : 1.12, 0.44); // dopředu je -Z, batoh +Z
    pack.castShadow = true;
    g.add(pack);
  }

  // --- Hledí: STL má šedý kov přímo v modelu (group 1) → nic se
  // nepřidává (ŽÁDNÉ modré sklo, ŽÁDNÝ černý rámeček).
  // Kapsle staví skořápku + modré sklo + rámeček jako dřív.
  const stlVisor = (useSTL && stlInfo && stlInfo.visor) || null;
  let visorShell = null, visorGlass = null, rim = null;
  if (!useSTL) {
    const vy = 1.48, vz = -0.22;
    visorShell = new THREE.Mesh(
      new THREE.SphereGeometry(0.27, 24, 16, 0, Math.PI * 2, 0, Math.PI / 2), mat);
    visorShell.rotation.x = Math.PI / 2 - 0.25;
    visorShell.position.set(0, vy, vz);
    visorShell.castShadow = true;
    g.add(visorShell);

    visorGlass = new THREE.Mesh(
      new THREE.SphereGeometry(0.21, 24, 16, 0, Math.PI * 2, 0, Math.PI / 2), glassMat);
    visorGlass.rotation.x = Math.PI / 2 - 0.25;
    visorGlass.position.set(0, vy, vz - 0.05);
    g.add(visorGlass);

    rim = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.1, 0.1), darkMat);
    rim.position.set(0, vy - 0.16, vz - 0.08);
    g.add(rim);
  }

  // --- Paže po stranách (JEN kapsle – na STL figurce ruce vymazány) ---
  // opts.arms=true je přidá i na STL (force).
  const wantArms = opts.arms !== undefined ? !!opts.arms : !useSTL;
  let armL = null, armR = null;
  if (wantArms) {
    const armGeo = new THREE.CapsuleGeometry(0.11, 0.34, 6, 12);
    armL = new THREE.Mesh(armGeo, mat);
    armL.position.set(-0.47, 1.05, 0);
    armL.castShadow = true;
    armR = new THREE.Mesh(armGeo, mat);
    armR.position.set(0.47, 1.05, 0);
    armR.castShadow = true;
    g.add(armL, armR);
  }

  // --- Čepice na hlavě (TPP vidět; ve FPP schovaná s trupem) ---
  const hatMesh = buildHat(hat, hex, useSTL ? -0.27 : 0);
  if (hatMesh) g.add(hatMesh);

  // --- Jméno: unikátní (game.js nameOf bere p.name — nesmí být všude "player") ---
  const tag = opts.name || ('Hráč ' + (Game.players.length + 1));
  g.name = String(tag);

  // --- Aliasy pro ostatní role (main/net chtějí .mesh, game/bots berou Group) ---
  g.mesh = g;                       // main meshOf() i net p.mesh = createPlayer()
  g.color = css;                    // game colorOf (css) i ui colorToCss
  g.hat = hat;                      // id čepice (skin)
  g.isLocal = !!opts.isLocal;
  g.isBot = !!opts.isBot;
  g.isRemote = !!opts.isRemote;
  g.alive = true; g.isDead = false; g.dead = false;
  g.role = 'crewmate'; g.isImpostor = false;
  g.killCooldown = 0;
  g.userData.color = hex;
  g.userData.cssColor = css;
  g.userData.hat = hat;             // skin: čepice
  g.userData.stl = useSTL;          // tělo je STL model (ne kapsle)
  // Nohy STL: boundingBoxy levá/pravá polovina pod y=0.4 m
  // (z detectLegs, JSON-safe {min,max}); null = nerozpoznány.
  g.userData.legs = (useSTL && stlInfo && stlInfo.legs) ? stlInfo.legs : null;
  // Výška očí pro FPP kameru: detekované sklo, jinak odhad dle režimu.
  g.userData.eyeY = stlVisor ? Math.min(1.4, Math.max(1.0, stlVisor.y)) : (useSTL ? 1.12 : 1.52);
  g.userData.name = String(tag);
  g.userData.isLocal = !!opts.isLocal;
  g.userData.bot = !!opts.isBot;
  g.userData.dead = false;
  g.userData.parts = { body, legL, legR, armL, armR, visorShell, visorGlass, pack, rim, hat: hatMesh || null };

  // --- Spawn z mapy, natočení za aktuálním yaw (main je zdroj pravdy) ---
  g.position.copy(resolveSpawn(Game.players.length));
  g.rotation.y = Game.yaw || 0;

  // --- Do scény (main to za cizí _createPlayer nedělá; opakovaný add je no-op) ---
  try {
    const scene = opts.scene || Game.scene;
    if (scene && !g.parent) scene.add(g);
  } catch (e) { /* scéna ještě nemusí být — updatePlayer dováže */ }

  // --- První vytvořený = lokální (main si ho pak sám pushne do players) ---
  if (!Game.localPlayer && !Game.player) {
    g.isLocal = true;
    g.userData.isLocal = true;
    Game.localPlayer = g;
    Game.player = g;
  }

  // SCHVÁLNĚ bez Game.players.push — pushují main.ensureLocalPlayer,
  // bots.spawnBots i net.applyRemotePos sami (jinak duplikáty remote hráčů).
  ensureCameraBits();
  return g;
}

// ------------------------------------------------------------
// Baterka + FPP ruce na Game.camera (kameru samotnou tvoří main).
// SpotLight child kamery očekává main F-ko (traverse + visible).
// ------------------------------------------------------------
function ensureCameraBits() {
  try {
    const cam = Game.camera;
    const local = Game.localPlayer || Game.player;
    if (!cam || !local) return;

    // Najdi existující SpotLight (třeba po re-importu), jinak vytvoř
    if (!_st.spot || _st.spot.parent !== cam) {
      _st.spot = null;
      try {
        cam.traverse((o) => { if (o && o.isSpotLight && !_st.spot) _st.spot = o; });
      } catch (e) { /* nic */ }
    }
    if (!_st.spot) {
      const spot = new THREE.SpotLight(0xffffff, 50, 35, 0.55, 0.45, 1.5);
      spot.position.set(0, 0.1, 0.1);
      spot.target.position.set(0, 0, -5);
      cam.add(spot);
      cam.add(spot.target);
      _st.spot = spot;
    }
    _st.spot.visible = Game.flashlightOn !== false;

    // FPP ruce: 2 kapsle v barvě hráče ("vidíš ruce")
    if (_st.fpsHands && _st.fpsHands.parent !== cam) _st.fpsHands = null;
    if (!_st.fpsHands) {
      const hands = new THREE.Group();
      hands.name = 'fpsHands';
      const hex = (local.userData && local.userData.color) ?? 0xff2222;
      // Menší a níž u okrajů obrazu – dřív zakrývaly třetinu výhledu.
      const gloveGeo = new THREE.CapsuleGeometry(0.04, 0.14, 6, 12);
      const hL = new THREE.Mesh(gloveGeo, new THREE.MeshStandardMaterial({ color: hex, roughness: 0.55 }));
      hL.position.set(-0.46, -0.42, -0.62);
      hL.rotation.set(0.9, 0, 0.35);
      const hR = new THREE.Mesh(gloveGeo.clone(), new THREE.MeshStandardMaterial({ color: hex, roughness: 0.55 }));
      hR.position.set(0.46, -0.42, -0.62);
      hR.rotation.set(0.9, 0, -0.35);
      hands.add(hL, hR);
      cam.add(hands);
      _st.fpsHands = hands;
    }
    const hex = (local.userData && local.userData.color) ?? 0xff2222;
    _st.fpsHands.children.forEach((m) => {
      if (m.material && m.material.color) m.material.color.setHex(hex);
    });
    _st.fpsHands.visible = !!Game.isFPP;
  } catch (e) { /* ignoruj */ }
}

// Viditelnost trupu ve FPP (stejné pravidlo jako main syncPlayerVisibility;
// main ho volá jen při přepnutí, tady každý frame — výsledek identický).
function applyVisibility(p) {
  try {
    const parts = (p.userData && p.userData.parts) || {};
    if (Object.keys(parts).length === 0) return;
    const isFPP = !!Game.isFPP;
    // Ve FPP je schovaný trup i čepice (kamera sedí v hledí),
    // nohy zůstávají (pohled dolů), FPP ruce jsou na kameře.
    for (const k of ['body', 'visorShell', 'visorGlass', 'pack', 'rim', 'armL', 'armR', 'hat']) {
      if (parts[k]) parts[k].visible = !isFPP;
    }
    if (parts.legL) parts.legL.visible = true;
    if (parts.legR) parts.legR.visible = true;
    // STL nohy (userData.legs) ve FPP schovat s tělem (jinak by plavaly ve vzduchu)
    try {
      const pair = stlLegPair(p.userData);
      for (const m of pair) { if (m) m.visible = !isFPP; }
    } catch (e) { /* ignoruj */ }
  } catch (e) { /* ignoruj */ }
}

// ------------------------------------------------------------
// animateWalk(p, moving, sprint, dt): kývání nohou pro KAPSLI
// (parts.legL/R + arms, stejná matematika jako dřív) i pro STL MODEL:
//  - userData.legs {left,right} (nebo [l,r]): střídavá rotace ±sin,
//  - jinak celý spodek: kývnutí trupu ±5° + poskok + mírný squash
//    (v TPP vidět, ve FPP je body schované – viz applyVisibility).
// Volá updatePlayer (lokál) i game.js bot-pass (boti – ti nemají
// vlastní updatePlayer). Veřejné přes Game.animateWalk /
// window.animateWalk (bots.js NESAHÁM – kapsle si animuje sám).
// ------------------------------------------------------------
export function animateWalk(p, moving, sprint, dt) {
  try {
    if (!p) return;
    if (!p.userData) { try { p.userData = {}; } catch (e) { return; } }
    const u = p.userData;
    const parts = u.parts || {};
    const seconds = Math.min(Math.max(dt || 0.016, 0.0001), 0.05);
    if (moving) {
      u.walkTime = (u.walkTime || 0) + seconds * (sprint ? 11 : 8);
      const sw = Math.sin(u.walkTime) * 0.55;
      if (parts.legL) parts.legL.rotation.x = sw;
      if (parts.legR) parts.legR.rotation.x = -sw;
      if (parts.armL) parts.armL.rotation.x = -sw * 0.8;
      if (parts.armR) parts.armR.rotation.x = sw * 0.8;
      const pair = stlLegPair(u);
      if (pair[0]) pair[0].rotation.x = sw;
      if (pair[1]) pair[1].rotation.x = -sw;
      if (!parts.legL && !pair[0] && parts.body) swayBody(parts.body, u, sw);
    } else {
      const blend = 1 - Math.exp(-10 * seconds);
      const pair = stlLegPair(u);
      for (const m of [parts.legL, parts.legR, parts.armL, parts.armR, pair[0], pair[1]]) {
        if (m) m.rotation.x *= (1 - blend);
      }
      if (parts.body && u._swayOn) {
        parts.body.rotation.x *= (1 - blend);
        parts.body.rotation.z *= (1 - blend);
        try {
          const baseY = (u._legBaseY !== undefined) ? u._legBaseY : parts.body.position.y;
          parts.body.position.y += (baseY - parts.body.position.y) * blend;
          const sc = parts.body.scale;
          if (sc && typeof sc.set === 'function') {
            sc.set(1 + (1 - sc.x) * blend, 1 + (1 - sc.y) * blend, 1 + (1 - sc.z) * blend);
          } else if (sc) {
            sc.x += (1 - sc.x) * blend; sc.y += (1 - sc.y) * blend; sc.z += (1 - sc.z) * blend;
          }
        } catch (e) { /* ignoruj */ }
        if (Math.abs(parts.body.rotation.x) < 0.005) {
          parts.body.rotation.x = 0;
          parts.body.rotation.z = 0;
          try { if (parts.body.scale && typeof parts.body.scale.set === 'function') parts.body.scale.set(1, 1, 1); } catch (e) {}
          u._swayOn = false;
        }
      }
      u.walkTime = 0;
    }
  } catch (e) { /* ignoruj */ }
}

// userData.legs: {left,right} nebo [l,r] – 2 oddělitelné oblasti STL.
// Beru JEN skutečné 3D objekty (mesh s rotation). Loader totiž může dát
// i bbox popis {min,max} (JSON-safe, neanimovatelný) – ten přeskočím
// (vrátím null) a model pak kýve celkem přes swayBody (viz níže).
function asLegMesh(m) {
  try {
    if (!m) return null;
    if (m.isMesh || m.isObject3D) return m;
    if (m.rotation && m.visible !== undefined) return m;
    return null;
  } catch (e) { return null; }
}
function stlLegPair(u) {
  try {
    const L = u && u.legs;
    if (!L) return [null, null];
    if (Array.isArray(L)) return [asLegMesh(L[0]), asLegMesh(L[1])];
    return [asLegMesh(L.left), asLegMesh(L.right)];
  } catch (e) { return [null, null]; }
}

// Model vcelku (STL bez oddělitelných nohou): kývej spodkem ±5°,
// poskakuj a mírně squashuj. Jen transformace meshe, bezpečné.
function swayBody(body, u, sw) {
  try {
    if (u._legBaseY === undefined) {
      try { u._legBaseY = (body.position && typeof body.position.y === 'number') ? body.position.y : 0; }
      catch (e) { u._legBaseY = 0; }
    }
    body.rotation.x = sw * 0.16; // 0.55*0.16 ≈ 0.088 rad ≈ ±5°
    body.rotation.z = Math.sin(u.walkTime * 0.5) * 0.06;
    try { body.position.y = u._legBaseY + Math.abs(Math.sin(u.walkTime)) * 0.05; } catch (e) {}
    try {
      const s = 1 + Math.sin(u.walkTime * 2) * 0.015;
      if (body.scale && typeof body.scale.set === 'function') body.scale.set(1, s, 1);
    } catch (e) {}
    u._swayOn = true;
  } catch (e) { /* ignoruj */ }
}

function localAlive(p) {
  if (!p) return false;
  if (p.alive === false || p.isDead === true || p.dead === true) return false;
  if (p.userData && p.userData.dead === true) return false;
  return true;
}

// Mrtvý / meeting / otevřené UI = pohyb stojí (kamera běží dál).
function uiBlocksMove() {
  try {
    const open = (id) => {
      const el = document.getElementById(id);
      return el && !el.classList.contains('hidden');
    };
    if (open('task-ui') || open('voting') || open('cams-ui')) return true;
  } catch (e) { /* ignoruj */ }
  return Game.state === 'meeting' || Game.state === 'ended';
}

// Kolize: primárně Game.collide (map.js push-out), fallback slide + mapDims.
function blockedAt(x, z) {
  try {
    if (typeof Game.isBlocked === 'function') return !!Game.isBlocked(x, z, 0.45);
  } catch (e) { /* fallthrough */ }
  const d = Game.mapDims || { minX: -20, maxX: 20, minZ: -10, maxZ: 10 };
  return x < d.minX + 0.6 || x > d.maxX - 0.6 || z < d.minZ + 0.6 || z > d.maxZ - 0.6;
}

function collideMove(mesh, nx, nz) {
  try {
    if (typeof Game.collide === 'function') {
      const out = Game.collide(new THREE.Vector3(nx, 0, nz), 0.45);
      if (out && typeof out.x === 'number') {
        mesh.position.set(out.x, 0, out.z);
        return;
      }
    }
  } catch (e) { /* fallback níže */ }
  const px = mesh.position.x, pz = mesh.position.z;
  if (!blockedAt(nx, nz)) {
    mesh.position.x = nx; mesh.position.z = nz;
  } else if (!blockedAt(nx, pz)) {
    mesh.position.x = nx;
  } else if (!blockedAt(px, nz)) {
    mesh.position.z = nz;
  } else {
    _st.vel.set(0, 0, 0);
  }
}

// TPP kolize kamery se zdí — Game.colliders jsou MESHE (map.js).
const _ray = new THREE.Raycaster();
function pullCameraIn(headPos, desired) {
  try {
    const colliders = Game.colliders;
    if (!Array.isArray(colliders) || colliders.length === 0) return;
    const dir = desired.clone().sub(headPos);
    const dist = dir.length();
    if (dist < 0.001) return;
    dir.normalize();
    _ray.set(headPos, dir);
    _ray.far = dist;
    const hits = _ray.intersectObjects(colliders, false);
    if (hits.length > 0) {
      const safe = Math.max(0.3, hits[0].distance - 0.3);
      desired.copy(headPos).addScaledVector(dir, safe);
    }
  } catch (e) { /* ignoruj */ }
}

// ------------------------------------------------------------
// updatePlayer(dt): POHYB + KAMERA + BATERKA lokálního hráče.
// Volá main.js každý frame jako Game._updatePlayer (delegace —
// main pak kameru/baterku už neřeší, jen zhasne vlastní světlo).
// Čte VÝHRADNĚ Game.keys / Game.yaw / Game.pitch.
// ------------------------------------------------------------
export function updatePlayer(dt) {
  const p = Game.localPlayer || Game.player;
  const cam = Game.camera;
  if (!p || !cam) return;
  const mesh = p.mesh || p;

  // Dovázat do scény (kamera musí být ve scéně kvůli child SpotLight)
  try {
    if (!mesh.parent && Game.scene) Game.scene.add(mesh);
    if (!cam.parent && Game.scene) Game.scene.add(cam);
  } catch (e) { /* ignoruj */ }

  ensureCameraBits();

  const seconds = Math.min(Math.max(dt || 0.016, 0.0001), 0.05);
  const yaw = Game.yaw || 0;
  const pitch = Game.pitch || 0;

  // --- Pohyb (WASD/šipky + Shift sprint), stojí při smrti/meetingu/UI ---
  if (localAlive(p) && !uiBlocksMove()) {
    const k = Game.keys || {};
    const fwdIn = (k.KeyW || k.ArrowUp ? 1 : 0) - (k.KeyS || k.ArrowDown ? 1 : 0);
    const strafeIn = (k.KeyD || k.ArrowRight ? 1 : 0) - (k.KeyA || k.ArrowLeft ? 1 : 0);
    const sprint = !!(k.ShiftLeft || k.ShiftRight);
    const speed = sprint ? SPRINT_SPEED : WALK_SPEED;

    // Dopředu = -Z vůči yaw (stejná konvence jako main.js fallback)
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    const wish = new THREE.Vector3(
      (-sin) * fwdIn + cos * strafeIn,
      0,
      (-cos) * fwdIn + (-sin) * strafeIn
    );
    if (wish.lengthSq() > 1) wish.normalize();
    wish.multiplyScalar(speed);

    const blend = 1 - Math.exp(-10 * seconds);
    _st.vel.lerp(wish, blend);

    collideMove(mesh,
      mesh.position.x + _st.vel.x * seconds,
      mesh.position.z + _st.vel.z * seconds);
    mesh.position.y = 0;
    mesh.rotation.y = yaw;

    // Animace chůze pro kapsle i STL (viz animateWalk – sdílí i game.js bot-pass)
    animateWalk(p, _st.vel.length() > 0.3, sprint, seconds);
  } else {
    _st.vel.set(0, 0, 0);
    animateWalk(p, false, false, seconds); // uvolni končetiny / narovnej sway
  }

  // --- Viditelnost trupu + FPP ruce + baterka ---
  applyVisibility(p);
  if (_st.fpsHands) _st.fpsHands.visible = !!Game.isFPP;
  if (_st.spot) _st.spot.visible = Game.flashlightOn !== false;

  // --- Kamera (main v delegaci nešahá) ---
  if (Game.isFPP) {
    // FPP: kamera v hledí, rotace YXZ = přesně směr Game.yaw/pitch.
    // Výška očí z detekovaného skla (STL) / 1.52 kapsle.
    const eyeY = (p.userData && p.userData.eyeY) || ((p.userData && p.userData.stl) ? 1.18 : 1.52);
    const eye = new THREE.Vector3(0, eyeY, -0.18);
    mesh.localToWorld(eye);
    cam.position.copy(eye);
    cam.rotation.order = 'YXZ';
    cam.rotation.set(pitch, yaw, 0);
  } else {
    // TPP: 4 m za hráčem, nad + přes rameno, pohled před hráče
    const back = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
    const desired = mesh.position.clone()
      .addScaledVector(back, TPP_DIST)
      .add(new THREE.Vector3(0, TPP_HEIGHT, 0));
    desired.x += Math.cos(yaw) * TPP_SIDE;
    desired.z += -Math.sin(yaw) * TPP_SIDE;
    pullCameraIn(mesh.position.clone().add(new THREE.Vector3(0, 1.5, 0)), desired);
    const follow = 1 - Math.exp(-14 * seconds);
    cam.position.lerp(desired, follow);
    cam.lookAt(mesh.position.clone().add(new THREE.Vector3(0, 1.4, 0))
      .addScaledVector(back, -2.2));
  }
}

// ------------------------------------------------------------
// toggleView(): klávesu V řeší main capture-interceptor (právě
// jednou) — proto BEZ key handleru. Deleguj na Game.toggleCamera
// (toast + sync dílů + UI label), nouzově vlastní flip.
// ------------------------------------------------------------
export function toggleView() {
  try {
    if (typeof Game.toggleCamera === 'function' && Game.toggleCamera !== toggleView) {
      return Game.toggleCamera();
    }
  } catch (e) { /* fallback níže */ }
  Game.isFPP = !Game.isFPP;
  if (_st.fpsHands) _st.fpsHands.visible = !!Game.isFPP;
  return Game.isFPP;
}

// ------------------------------------------------------------
// setPlayerSkin(color, hat): přebarví lokálního hráče + vymění
// čepici (i živě po startu – volá ui.js picker). Bez lokálního
// hráče jen uloží volbu pro pozdější createPlayer.
// Vrací { hex, css, hat }.
// ------------------------------------------------------------
export function setPlayerSkin(color, hat) {
  const nc = normalizeColor(color === undefined ? Game.playerColor : color);
  const hatId = validHat(hat === undefined ? Game.playerHat : hat);
  Game.playerColor = nc.hex;
  Game.playerHat = hatId;
  try {
    const p = Game.localPlayer || Game.player;
    if (p) {
      const parts = (p.userData && p.userData.parts) || {};
      // Přebarvi tělo i sdílený materiál končetin (STL: tělo má vlastní
      // klon, končetiny sdílený; kapsle: vše sdílený). Sklo/rámeček ne.
      const mats = new Set();
      for (const k of ['body', 'legL', 'legR', 'armL', 'armR', 'pack', 'visorShell']) {
        const mm = parts[k];
        if (!mm) continue;
        // Tělo STL má POLE [barva, železo] – železo (userData.iron) NIKDY.
        // Nohy-grupy materiál nemají (sdílí ho děti) – projde se rekurzí.
        const stack = [mm];
        while (stack.length) {
          const o = stack.pop();
          if (!o) continue;
          if (o.material) {
            const list = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of list) {
              if (m && m.color && !(m.userData && m.userData.iron)) mats.add(m);
            }
          } else if (o.children) {
            for (const c of o.children) stack.push(c);
          }
        }
      }
      mats.forEach((mm) => { try { mm.color.setHex(nc.hex); } catch (e) { /* nic */ } });
      p.color = nc.css;
      p.hat = hatId;
      if (p.userData) { p.userData.color = nc.hex; p.userData.cssColor = nc.css; p.userData.hat = hatId; }
      // Přestavba čepice (starou uklidit vč. materiálu/geometrie)
      if (parts.hat) {
        try { p.remove(parts.hat); } catch (e) { /* nic */ }
        disposeGroup(parts.hat);
        parts.hat = null;
      }
      const h = buildHat(hatId, nc.hex, p.userData && p.userData.stl ? -0.27 : 0);
      if (h) { try { p.add(h); } catch (e) { /* nic */ } parts.hat = h; }
      applyVisibility(p);
      ensureCameraBits(); // FPP ruce do nové barvy
    }
  } catch (e) { /* ignoruj */ }
  return { hex: nc.hex, css: nc.css, hat: hatId };
}

// ------------------------------------------------------------
// Mosty pro ostatní role (jen přes window.Game / window.*):
// main.js tryLoad mapuje ES exporty na Game._createPlayer/_updatePlayer,
// net.js volá window.createPlayer. Nic nepřepisuji násilím.
// ------------------------------------------------------------
window.createPlayer = createPlayer;
window.updatePlayer = updatePlayer;
window.toggleView = window.toggleView || toggleView;
window.setPlayerSkin = window.setPlayerSkin || setPlayerSkin;
window.preloadModel = window.preloadModel || preloadModel;
window.animateWalk = window.animateWalk || animateWalk;
if (!Game._createPlayer) Game._createPlayer = createPlayer;
if (!Game._updatePlayer) Game._updatePlayer = updatePlayer;
if (!Game.setPlayerSkin) Game.setPlayerSkin = setPlayerSkin;
if (!Game.preloadModel) Game.preloadModel = preloadModel;
if (!Game.animateWalk) Game.animateWalk = animateWalk;

export default { createPlayer, updatePlayer, toggleView, setPlayerSkin, preloadModel, animateWalk };
