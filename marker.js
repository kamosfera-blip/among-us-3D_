// ============================================================================
// marker.js  !!!  TEMPORÁRNÍ NÁSTROJ – jen na tvorbu mapy, PAK SE SMAZAT:
//   1) v Among_us.html odstraň řádek <script type="module" src="js/marker.js">
//   2) smaž tento soubor
// ----------------------------------------------------------------------------
// Mód tvorby – DVĚ polohy (hra běží):
//   KURZOR (pointer odemčený): klik = OBJEKT (terminál na zdi, bedna…),
//                              klik+tažení = OBLAST na podlaze,
//                              pravé tažení = rozhled.
//   KŘÍŽ   (pointer zamčený, klávesa L): myš není vidět, jen plusko uprostřed –
//                              klik = OBJEKT tam, kam míří kříž.
// Skupiny: N ŤUK = zap/vyp mód. N DRŽET + klikat = více objektů do JEDNOHO
// questu (uloží se puštěním N). Záznam obsahuje i VÝŠKU (y) a normálu,
// takže tasky na zdi fungují.
// Ovládání:
//   N            ťuk = zap/vyp mód tvorby; držet + klikat = skupina do 1 questu
//   L            zamknout pointer = přepnout na KŘÍŽ (ESC = zpět)
//   klik         = označit OBJEKT (bod zásahu + normála + bbox meshe)
//   klik + tažení= značka OBLAST (výřez na podlaze, osy X/Z, jen s kurzorem)
//   K            = panel s JS kódem VŠECH questů (schránka + konzole), znovu K = zavřít
//   X            = smazat poslední quest   (Shift+X = smazat vše)
//   Esc          = zavřít panel s kódem
//
// Výstup K je pole MARKS se středy a rozměry – zkopíruj ho AI, ta podle
// něj umístí tasky/venty. NIC v jiných souborech se nemění (kromě jednoho
// <script> řádku v HTML viz nahoře).
// ============================================================================
import * as THREE from 'three';

(() => {
  let mode = false;
  const marks = [];                 // questy: { quest, kind, x,y,z, ..., parts, objs }
  let questSeq = 0;                 // číslování questů
  let openQuest = null;             // rozepsaný quest { objs, _helpers } – dokud se drží N
  let nDown = false;                // je N právě držené?
  let nGroupedThisHold = false;     // proběhlo v tomto držení skupinové kliknutí?
  let group = null;                 // THREE.Group s vizuálními značkami
  let boxEl = null, hudEl = null, flashEl = null;
  let outEl = null, outHead = null, outText = null;  // panel s kódem (K)
  let dragging = false, sx = 0, sy = 0;
  let lookX = null, lookY = null;   // pravé tažení = rozhled
  const planeY0 = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const ray = new THREE.Raycaster();
  const QUEST_COLORS = [0xfb923c, 0x22d3ee, 0xa3e635, 0xf472b6, 0xfacc15, 0xc084fc];
  const questColor = (q) => QUEST_COLORS[(((q || 1) - 1) % QUEST_COLORS.length + QUEST_COLORS.length) % QUEST_COLORS.length];

  // ---------------------------------------------------------------- DOM/UI
  const css = (el, s) => Object.assign(el.style, s);
  function ensureDom() {
    if (boxEl) return;
    boxEl = document.createElement('div');
    boxEl.id = 'marker-box';
    css(boxEl, { position: 'fixed', border: '1.5px solid #22d3ee',
      background: 'rgba(34,211,238,.14)', pointerEvents: 'none',
      zIndex: 9998, display: 'none' });
    document.body.appendChild(boxEl);

    hudEl = document.createElement('div');
    hudEl.id = 'marker-hud';
    css(hudEl, { position: 'fixed', top: '10px', left: '50%', transform: 'translateX(-50%)',
      font: 'bold 13px/1.5 monospace', color: '#e2e8f0', background: 'rgba(8,15,26,.82)',
      border: '1px solid #22d3ee', borderRadius: '8px', padding: '6px 14px',
      pointerEvents: 'none', zIndex: 9999, display: 'none', textAlign: 'center',
      whiteSpace: 'pre' });
    document.body.appendChild(hudEl);

    flashEl = document.createElement('div');
    css(flashEl, { position: 'fixed', bottom: '48px', left: '50%', transform: 'translateX(-50%)',
      font: 'bold 14px monospace', color: '#052e16', background: '#4ade80',
      borderRadius: '8px', padding: '8px 16px', pointerEvents: 'none',
      zIndex: 9999, display: 'none' });
    document.body.appendChild(flashEl);

    // Panel s vygenerovaným kódem (K) – když selže schránka, jde Ctrl+C ručně.
    outEl = document.createElement('div');
    outEl.id = 'marker-out';
    css(outEl, { position: 'fixed', left: '50%', top: '10%', transform: 'translateX(-50%)',
      width: 'min(680px, 92vw)', background: 'rgba(8,15,26,.96)',
      border: '1px solid #22d3ee', borderRadius: '10px', padding: '12px 14px',
      zIndex: 10000, display: 'none', font: '13px monospace', color: '#e2e8f0' });
    outHead = document.createElement('div');
    css(outHead, { fontWeight: 'bold', color: '#22d3ee', marginBottom: '8px' });
    outEl.appendChild(outHead);
    outText = document.createElement('textarea');
    outText.readOnly = true;
    outText.spellcheck = false;
    css(outText, { width: '100%', height: '230px', resize: 'vertical',
      font: '12px monospace', color: '#a7f3d0', background: '#0b1220',
      border: '1px solid #2b3348', borderRadius: '6px', padding: '8px' });
    outEl.appendChild(outText);
    const outFoot = document.createElement('div');
    outFoot.textContent = 'K / Esc = zavřít • kopie je i v konzoli (F12)';
    css(outFoot, { marginTop: '8px', color: '#8b93a7', fontSize: '12px' });
    outEl.appendChild(outFoot);
    document.body.appendChild(outEl);
  }
  let flashT = 0;
  function flash(msg) {
    ensureDom();
    flashEl.textContent = msg;
    flashEl.style.display = 'block';
    clearTimeout(flashT);
    flashT = setTimeout(() => { flashEl.style.display = 'none'; }, 2200);
  }
  function updateHud() {
    if (!hudEl) return;
    if (!mode) { hudEl.textContent = ''; hudEl.style.display = 'none'; return; }
    const cv = window.Game && Game.renderer?.domElement;
    const locked = !!(cv && document.pointerLockElement === cv);
    let how;
    if (locked) how = 'KŘÍŽ: klik = objekt, kam míří plusko (ESC = kurzor)';
    else how = 'klik objekt • tah oblast • pravé rozhled • L = kříž';
    let txt = 'MÓD TVORBY – questů: ' + marks.length + ' • ' + how +
      ' • N ťuk zap/vyp • N drž+klik skupina • K kód • X smaž';
    if (openQuest && openQuest.objs.length) {
      txt += '\nskupina: ' + openQuest.objs.length + ' objektů (pusť N pro uložení questu)';
    }
    hudEl.textContent = txt;
    hudEl.style.display = 'block';
  }

  // ------------------------------------------------------------ 3D značky
  function ensureGroup() {
    const scene = window.Game && window.Game.scene;
    if (!scene) return false;
    if (!group) { group = new THREE.Group(); group.visible = false; scene.add(group); }
    return true;
  }
  // ------------------------------------------------------ questy a kreslení
  // Sestaví quest z 1+ záznamů (těžiště + sjednocený bbox pro skupinu).
  function makeQuest(id, entries, kind) {
    const q = { quest: id, kind: kind, parts: entries.length, objs: entries };
    if (entries.length === 1) {
      const o = entries[0];
      q.x = o.x; q.y = o.y; q.z = o.z;
      q.nx = o.nx; q.ny = o.ny; q.nz = o.nz;
      q.bw = o.bw; q.bh = o.bh; q.bd = o.bd; q.name = o.name;
    } else {
      let sx = 0, sy = 0, sz = 0;
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (const o of entries) {
        sx += o.x; sy += o.y; sz += o.z;
        if (o.x < minX) minX = o.x;
        if (o.y < minY) minY = o.y;
        if (o.z < minZ) minZ = o.z;
        if (o.x > maxX) maxX = o.x;
        if (o.y > maxY) maxY = o.y;
        if (o.z > maxZ) maxZ = o.z;
      }
      const n = entries.length;
      q.x = r1(sx / n); q.y = r1(sy / n); q.z = r1(sz / n);
      q.nx = 0; q.ny = 1; q.nz = 0;
      q.bw = r1(maxX - minX); q.bh = r1(maxY - minY); q.bd = r1(maxZ - minZ);
      q.name = n + ' objekty';
    }
    return q;
  }
  // Uložení questu (bez kreslení – to si volající řeší sám).
  function storeQuest(q) {
    marks.push(q);
    updateHud();
    if (outEl && outEl.style.display === 'block') renderOut();
    console.log('[marker] quest #' + q.quest + ' (' + q.kind + ', částí: ' + q.parts + ') ' + q.name);
  }
  // Samostatný quest z 1+ záznamů (klik bez drženého N).
  function pushObjQuest(entries) {
    questSeq++;
    let kind = 'obj';
    if (entries.length === 1 && entries[0].floor) kind = 'bod';
    const q = makeQuest(questSeq, entries, kind);
    drawQuest(q);
    storeQuest(q);
    return q;
  }
  // Oblast z tažení (podlaha).
  function pushArea(a) {
    questSeq++;
    const q = { quest: questSeq, kind: 'oblast', parts: 1,
      x: a.x, z: a.z, w: a.w, d: a.d, name: 'oblast' };
    drawQuest(q);
    storeQuest(q);
    return q;
  }
  // Přidání objektu do rozepsané skupiny (držené N) + hned ukázat.
  function addToOpen(entry) {
    if (!openQuest) openQuest = { objs: [], _helpers: [] };
    openQuest.objs.push(entry);
    nGroupedThisHold = true;
    drawOpenEntry(entry);
    updateHud();
    console.log('[marker] skupina: ' + openQuest.objs.length + ' objektů ' + JSON.stringify(entry));
  }
  // Uložení rozepsané skupiny jako 1 quest (při puštění N / K).
  function finalizeQuest() {
    if (!openQuest || !openQuest.objs.length) { openQuest = null; return null; }
    questSeq++;
    const q = makeQuest(questSeq, openQuest.objs, 'obj');
    q._helpers = openQuest._helpers || [];
    openQuest = null;
    storeQuest(q);
    flash('Quest #' + q.quest + ' uložen (' + q.parts + ' objektů)');
    return q;
  }
  // Vykreslení celého questu (koule na bodu zásahu + čára normály;
  // oblast/podlaha postaru plochou).
  function drawQuest(q) {
    if (!ensureGroup()) return;
    const color = questColor(q.quest);
    q._helpers = [];
    if (q.kind === 'oblast') {
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true,
        opacity: 0.28, depthWrite: false, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(q.w, q.d), mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(q.x, 0.03, q.z);
      q._helpers.push(mesh); group.add(mesh);
      const line = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.PlaneGeometry(q.w, q.d)),
        new THREE.LineBasicMaterial({ color, depthTest: false }));
      line.rotation.x = -Math.PI / 2;
      line.position.set(q.x, 0.05, q.z);
      q._helpers.push(line); group.add(line);
      return;
    }
    for (const o of q.objs) drawObjEntry(q, o, color);
  }
  // Jeden záznam questu: koule v bodě + čára ve směru normály
  // (u bodu na podlaze postaru terč + tyč).
  function drawObjEntry(q, o, color) {
    if (!ensureGroup()) return;
    if (!q._helpers) q._helpers = [];
    if (o.floor) {
      const disc = new THREE.Mesh(new THREE.CircleGeometry(0.4, 24),
        new THREE.MeshBasicMaterial({ color, transparent: true,
          opacity: 0.85, depthWrite: false, side: THREE.DoubleSide }));
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(o.x, 0.03, o.z);
      q._helpers.push(disc); group.add(disc);
      const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.2, 8),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.7,
          depthWrite: false }));
      pin.position.set(o.x, 1.1, o.z);
      q._helpers.push(pin); group.add(pin);
      return;
    }
    const dot = new THREE.Mesh(new THREE.SphereGeometry(0.22, 16, 12),
      new THREE.MeshBasicMaterial({ color, depthTest: true }));
    dot.position.set(o.x, o.y, o.z);
    q._helpers.push(dot); group.add(dot);
    const tip = new THREE.Vector3(o.x + o.nx * 0.9, o.y + o.ny * 0.9, o.z + o.nz * 0.9);
    const ray = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(o.x, o.y, o.z), tip]),
      new THREE.LineBasicMaterial({ color }));
    q._helpers.push(ray); group.add(ray);
  }
  // Okamžité ukázání skupinového kliku (barva budoucího questu).
  function drawOpenEntry(entry) {
    if (!ensureGroup() || !openQuest) return;
    const color = questColor(questSeq + 1);
    const holder = { _helpers: openQuest._helpers };
    drawObjEntry(holder, entry, color);
    openQuest._helpers = holder._helpers;
  }
  function removeMark(m) {
    if (!group || !m._helpers) return;
    for (const o of m._helpers) {
      group.remove(o);
      try {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      } catch (e) {}
    }
    m._helpers = null;
  }

  // ----------------------------------------------------- svět / projektuj
  // Paprsek kamerou přes bod obrazovky (clientX/Y).
  function castRay(clientX, clientY) {
    const G = window.Game;
    if (!G || !G.camera || !G.renderer || !G.renderer.domElement) return null;
    const r = G.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - r.left) / r.width) * 2 - 1,
      -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, G.camera);
    return ray;
  }
  // Průsečík s rovinou podlahy y=0 (pro rohy tažené oblasti).
  function floorPoint(clientX, clientY) {
    const r = castRay(clientX, clientY);
    if (!r) return null;
    const p = new THREE.Vector3();
    return r.ray.intersectPlane(planeY0, p) ? p : null;
  }
  // Bod, kam se míří: NEJDŘÍV zásah modelu (terminál/zeď/skříň),
  // jinak průsečík s rovinou podlahy. Používá se pro BOD i pro KŘÍŽ.
  function aimPoint(clientX, clientY) {
    const r = castRay(clientX, clientY);
    if (!r) return null;
    try {
      const cols = window.Game.colliders;
      if (cols && cols.length) {
        const hits = r.intersectObjects(cols, false);
        if (hits && hits.length) return hits[0].point;
      }
    } catch (e) { /* fallback rovina */ }
    const p = new THREE.Vector3();
    return r.ray.intersectPlane(planeY0, p) ? p : null;
  }
  // Zásah OBJEKTU na obrazovce: { object, point, normal } | null.
  // normal je ve WORLD souřadnicích (transformDirection).
  function pickObject(clientX, clientY) {
    const r = castRay(clientX, clientY);
    if (!r) return null;
    let hits = null;
    try {
      const cols = window.Game.colliders;
      if (cols && cols.length) hits = r.intersectObjects(cols, false);
    } catch (e) { hits = null; }
    if (!hits || !hits.length) return null;
    const h = hits[0];
    let n;
    try {
      if (h.face && h.face.normal) n = h.face.normal.clone().transformDirection(h.object.matrixWorld);
      else n = new THREE.Vector3(0, 1, 0);
    } catch (e) { n = new THREE.Vector3(0, 1, 0); }
    return { object: h.object, point: h.point, normal: n };
  }
  // Záznam jednoho označeného objektu: bod zásahu + VÝŠKA + normála + bbox.
  function objectEntry(pick) {
    let bx = 0, by = 0, bz = 0, bw = 0, bh = 0, bd = 0, nm = 'mesh';
    try {
      const bb = new THREE.Box3().setFromObject(pick.object);
      const c = bb.getCenter(new THREE.Vector3());
      const s = bb.getSize(new THREE.Vector3());
      bx = c.x; by = c.y; bz = c.z; bw = s.x; bh = s.y; bd = s.z;
    } catch (e) { /* bez bboxu */ }
    try { if (pick.object && pick.object.name) nm = pick.object.name; } catch (e) {}
    return { x: r1(pick.point.x), y: r1(pick.point.y), z: r1(pick.point.z),
      nx: r1(pick.normal.x), ny: r1(pick.normal.y), nz: r1(pick.normal.z),
      bw: r1(bw), bh: r1(bh), bd: r1(bd), name: String(nm), floor: false };
  }

  // ------------------------------------------------------------ drag box
  function startMarquee() {
    css(boxEl, { display: 'block', left: sx + 'px', top: sy + 'px',
      width: '0px', height: '0px' });
  }
  function moveMarquee(cx, cy) {
    const l = Math.min(sx, cx), t = Math.min(sy, cy);
    css(boxEl, { left: l + 'px', top: t + 'px',
      width: Math.abs(cx - sx) + 'px', height: Math.abs(cy - sy) + 'px' });
  }
  function endMarquee() { boxEl.style.display = 'none'; }

  // Klik = OBJEKT (mesh + výška + normála). Bez zásahu modelu fallback
  // bod na podlaze. S drženým N se objekt přidá do rozepsané skupiny.
  function markClick(cx, cy) {
    const hit = pickObject(cx, cy);
    let entry;
    if (hit) {
      entry = objectEntry(hit);
    } else {
      const p = floorPoint(cx, cy);
      if (!p) { flash('Namiř na mapu!'); return; }
      entry = { x: r1(p.x), y: 0, z: r1(p.z), nx: 0, ny: 1, nz: 0,
        bw: 0, bh: 0, bd: 0, name: 'podlaha', floor: true };
    }
    if (nDown) addToOpen(entry);      // držím N → skupina do 1 questu
    else pushObjQuest([entry]);       // samotný quest
  }

  function finishMark(cx, cy) {
    const dist = Math.hypot(cx - sx, cy - sy);
    if (dist < 6) {                       // klik = objekt
      markClick(cx, cy);
      return;
    }
    // tažení = oblast: 4 rohy boxu → podlaha y=0 → min/max
    const pts = [
      floorPoint(sx, sy), floorPoint(cx, sy),
      floorPoint(cx, cy), floorPoint(sx, cy),
    ].filter(Boolean);
    if (!pts.length) { flash('Namiř při tažení na podlahu!'); return; }
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    pushArea({ x: r1((minX + maxX) / 2), z: r1((minZ + maxZ) / 2),
      w: r1(maxX - minX), d: r1(maxZ - minZ) });
  }
  const r1 = (v) => Math.round(v * 10) / 10;

  // -------------------------------------------------------------- výstup K
  const cleanName = (s) => String(s || 'mesh').replace(/'/g, '').slice(0, 40);
  const f1 = (v) => Number(v).toFixed(1);
  // Jeden záznam objektu/bodu jako JS objekt (bez mezer navíc).
  function objRow(e) {
    return '{ x: ' + f1(e.x) + ', y: ' + f1(e.y) + ', z: ' + f1(e.z) +
      ', nx: ' + f1(e.nx) + ', ny: ' + f1(e.ny) + ', nz: ' + f1(e.nz) +
      ', bw: ' + f1(e.bw) + ', bh: ' + f1(e.bh) + ', bd: ' + f1(e.bd) +
      ", name: '" + cleanName(e.name) + "' }";
  }
  // Jeden quest jako řádky JS (skupina má vnořené objs).
  function questRow(q) {
    if (q.kind === 'oblast') {
      return '  { quest: ' + q.quest + ", kind: 'oblast', x: " + f1(q.x) +
        ', z: ' + f1(q.z) + ', w: ' + f1(q.w) + ', d: ' + f1(q.d) +
        ' }, // #' + q.quest + ' oblast';
    }
    if (q.parts === 1) {
      const e = q.objs[0];
      return '  { quest: ' + q.quest + ", kind: '" + q.kind + "', " +
        objRow(e).slice(2, -2) +
        ' }, // #' + q.quest + ' ' + cleanName(q.name);
    }
    const inner = [];
    for (const e of q.objs) inner.push('    ' + objRow(e));
    return '  { quest: ' + q.quest + ", kind: 'obj', x: " + f1(q.x) +
      ', y: ' + f1(q.y) + ', z: ' + f1(q.z) + ', parts: ' + q.parts + ',' +
      '\n    objs: [\n' + inner.join(',\n') + '\n    ] }, // #' + q.quest +
      ' ' + cleanName(q.name);
  }
  function buildCode() {
    if (!marks.length) return '';
    const rows = [];
    for (const q of marks) rows.push(questRow(q));
    let nObj = 0;
    for (const q of marks) nObj += (q.kind === 'oblast') ? 0 : q.parts;
    return '// marker.js výstup (questů: ' + marks.length + ', objektů: ' + nObj +
      ') – x,y,z = bod na povrchu (y = výška!), nx,ny,nz = normála, bw,bh,bd = bbox meshe\n' +
      'const MARKS = [\n' + rows.join('\n') + '\n];';
  }
  function hideOut() { if (outEl) outEl.style.display = 'none'; }
  function renderOut() {
    const code = buildCode();
    if (!code) { hideOut(); return ''; }
    ensureDom();
    outText.value = code;
    outEl.style.display = 'block';
    return code;
  }
  // Schránka: Clipboard API, jinak execCommand fallback. Vrací promise bool.
  function copyText(t) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(t).then(
          () => true,
          () => copyFallback(t));
      }
    } catch (e) { /* fallback níže */ }
    return Promise.resolve(copyFallback(t));
  }
  function copyFallback(t) {
    try {
      const ta = document.createElement('textarea');
      ta.value = t;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return !!ok;
    } catch (e) { return false; }
  }
  function emitCode() {
    if (!marks.length && !(openQuest && openQuest.objs.length)) {
      flash('Žádné značky – nejdřív něco označ');
      return;
    }
    if (openQuest && openQuest.objs.length) finalizeQuest(); // K nic neztratí
    if (outEl && outEl.style.display === 'block') { hideOut(); return; }
    const code = renderOut();
    if (!code) return;
    console.log(code);
    try { outText.focus(); outText.select(); } catch (e) {}
    copyText(code).then((ok) => {
      outHead.textContent = 'MARKER – kód pro AI (questů: ' + marks.length +
        ') – schránka: ' + (ok ? 'OK' : 'NEJDE, označ text a Ctrl+C');
      if (ok) flash('Zkopírováno do schránky (' + marks.length + ' questů)');
      else flash('Schránka nejde – zkopíruj z panelu ručně (Ctrl+C)');
    });
  }

  // ----------------------------------------------------------------- režim
  function setMode(on) {
    mode = on;
    ensureDom();
    if (mode) {
      ensureGroup();
      if (group) group.visible = true;
      // Pointer NEsaháme: zamčený = značkování KŘÍŽEM hned, ESC = kurzor/drag.
      flash('Mód tvorby ZAPNUT (N ťuk = vypnout, N drž + klik = skupina)');
    } else {
      dragging = false;
      endMarquee();
      openQuest = null;
      nDown = false;
      hideOut();
      if (group) group.visible = false;
      lookX = lookY = null;
    }
    updateHud();
  }

  // --------------------------------------------------------------- eventy
  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;
    // N ťuk = zap/vyp mód; N DRŽET + klikat = skupina objektů do 1 questu.
    // Rozhodne až keyup: proběhlo-li skupinové kliknutí, nepřepíná se.
    if (e.code === 'KeyN' && !e.repeat) {
      if (!window.Game || !Game.started) {
        ensureDom(); updateHud();
        flash('Mód tvorby jde až VE HŘE – nejdřív SINGLE, pak N');
        return;   // jen během hry, ne v menu
      }
      nDown = true;
      e.preventDefault();
      return;
    }
    if (!mode || e.repeat) return;
    if (e.code === 'KeyL') {          // zamknout pointer → značkování KŘÍŽEM (ESC = zpět)
      const cv = window.Game && Game.renderer?.domElement;
      if (cv && document.pointerLockElement !== cv) {
        try {
          const pr = cv.requestPointerLock();
          if (pr && pr.catch) pr.catch(() => flash('Zamčení selhalo'));
        } catch (err) { flash('Zamčení selhalo'); }
      }
      e.preventDefault();
      return;
    }
    if (e.code === 'KeyK') { emitCode(); e.preventDefault(); }
    else if (e.code === 'Escape') {
      if (outEl && outEl.style.display === 'block') { hideOut(); e.preventDefault(); }
    }
    else if (e.code === 'KeyX') {
      if (e.shiftKey) { while (marks.length) removeMark(marks.pop()); }
      else if (marks.length) removeMark(marks.pop());
      hideOut();
      updateHud();
      e.preventDefault();
    }
  }, true);

  // Puštění N: rozepsaná skupina se uloží jako 1 quest; jinak to byl
  // pouhý ťuk → přepnout mód (zapne i z vypnutého stavu). K/X nic nepřepíná.
  window.addEventListener('keyup', (e) => {
    if (e.code !== 'KeyN' || !nDown) return;
    nDown = false;
    if (openQuest && openQuest.objs.length) finalizeQuest();
    else if (!nGroupedThisHold) setMode(!mode);
    nGroupedThisHold = false;
    updateHud();
  });
  // Ztráta focusu s drženým N (alt-tab): skupinu radši uložit, než ztratit.
  window.addEventListener('blur', () => {
    nDown = false;
    if (mode && openQuest && openQuest.objs.length) finalizeQuest();
    nGroupedThisHold = false;
  });

  // Zachytit klik/tažení JEN na canvasu (UI tlačítka nesmíme blokovat).
  function canvasOf(e) {
    const cv = window.Game && Game.renderer?.domElement;
    return (cv && e.target === cv) ? cv : null;
  }
  window.addEventListener('mousedown', (e) => {
    if (!mode) return;
    const cv = canvasOf(e);
    if (!cv) return;
    // KŘÍŽ (pointer zamčený, myš nevidět): klik = OBJEKT, kam míří plusko.
    if (document.pointerLockElement === cv) {
      if (e.button !== 0) return;
      const r = cv.getBoundingClientRect();
      markClick(r.left + r.width / 2, r.top + r.height / 2);
      e.stopPropagation();
      return;
    }
    // KURZOR: levé tažení = guma (oblast) / klik = bod.
    if (e.button !== 0) return;
    dragging = true; sx = e.clientX; sy = e.clientY;
    startMarquee();
    e.stopPropagation();
  }, true);

  window.addEventListener('mousemove', (e) => {
    if (!mode) return;
    if (dragging) { moveMarquee(e.clientX, e.clientY); return; }
    // Zamčený pointer: rozhled řídí main.js sám, sem nic.
    const cv = window.Game && Game.renderer?.domElement;
    if (cv && document.pointerLockElement === cv) { lookX = lookY = null; return; }
    // pravé tažení = rozhled (stejná citlivost jako main.js pointer-lock)
    if (e.buttons & 2) {
      if (window.Game && typeof Game.yaw === 'number') {
        if (lookX !== null) {
          Game.yaw -= (e.clientX - lookX) * 0.0023;
          Game.pitch -= (e.clientY - lookY) * 0.0023;
          Game.pitch = Math.max(-1.45, Math.min(1.45, Game.pitch));
        }
        lookX = e.clientX; lookY = e.clientY;
      }
    } else { lookX = lookY = null; }
  }, true);

  window.addEventListener('mouseup', (e) => {
    if (!mode || e.button !== 0 || !dragging) return;
    dragging = false;
    endMarquee();
    finishMark(e.clientX, e.clientY);
    e.stopPropagation();
  }, true);

  // Hlavní click handler v main.js by zamknul pointer → v módu tvorby přerušit.
  window.addEventListener('click', (e) => {
    if (mode && window.Game && e.target === Game.renderer?.domElement) {
      e.stopPropagation();
    }
  }, true);

  // Pravé tlačítko na canvasu nesmí otevřít kontextové menu (brání tažení).
  document.addEventListener('contextmenu', (e) => {
    if (mode && window.Game && e.target === Game.renderer?.domElement) {
      e.preventDefault();
    }
  });

  // Zamknutí/odemknutí pointeru mění režim (kříž ↔ kurzor) → překreslit HUD.
  document.addEventListener('pointerlockchange', () => {
    if (mode) updateHud();
  });

  console.log('[marker] načten – N = mód tvorby (dočasný soubor, maže se)');
})();
