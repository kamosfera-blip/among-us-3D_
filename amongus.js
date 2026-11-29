// ============================================================
// AMONG US: Stín na Skeldu – celý seriál v kódu
// Engine: canvas animace + titulky + zvuk (WebAudio, žádné soubory)
// Každá epizoda = jedna async funkce = scénář
// ============================================================
const canvas = document.getElementById('scena');
const ctx = canvas.getContext('2d');
const W = 960, H = 540;
const titEl = document.getElementById('titulky');
const lokEl = document.getElementById('lokace');
const hlasEl = document.getElementById('hlasovani');
const alarmEl = document.getElementById('alarm');

let pozadi = 'cafeteria';
let postavy = {};
let krev = [];
let bublina = null; // {jmeno, text}
let STOP = false;
let PAUZA = false;
let behId = 0;
let alertDo = 0;
let ejectPostava = null;
let ejectT = 0;

// ---------- zvuk (bez souborů) ----------
let AC = null;
function audio(){ if(!AC){ try{ AC = new (window.AudioContext||window.webkitAudioContext)(); }catch(e){} } return AC; }
function pip(freq=600, delka=0.08, typ='square', vol=0.05){
  const ac = audio(); if(!ac) return;
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = typ; o.frequency.value = freq;
  g.gain.value = vol;
  o.connect(g); g.connect(ac.destination);
  o.start(); o.stop(ac.currentTime + delka);
}
function mluvZvuk(){ pip(300+Math.random()*400, 0.06, 'square', 0.03); }
function alarmZvuk(){ for(let i=0;i<4;i++) setTimeout(()=>pip(880,0.18,'sawtooth',0.08), i*220); }
function killZvuk(){ pip(160,0.4,'sawtooth',0.12); setTimeout(()=>pip(90,0.5,'sawtooth',0.12),120); }
function ejectZvuk(){ pip(400,0.6,'sine',0.08); setTimeout(()=>pip(200,0.8,'sine',0.08),300); }

// ---------- pomocné ----------
function ceke(ms){
  return new Promise((res, rej)=>{
    let u = 0;
    const krok = 50;
    function tik(){
      if(STOP){ rej({stop:true}); return; }
      if(!PAUZA){ u += krok; }
      if(u >= ms){ res(); return; }
      setTimeout(tik, krok);
    }
    tik();
  });
}
function tit(html){ titEl.innerHTML = html; }
async function rikej(jmeno, text, bonus=600){
  const p = postavy[jmeno];
  bublina = { jmeno, text: text.length > 90 ? text.slice(0,90)+'…' : text };
  tit(`<b style="color:${p?p.barva:'#fff'}">${jmeno}:</b> ${text}`);
  mluvZvuk();
  await ceke(1100 + text.length*38 + bonus);
  bublina = null;
}
async function jdi(jmeno, x, y, doba=1400){
  const p = postavy[jmeno];
  if(!p || !p.alive) return;
  const sx = p.x, sy = p.y;
  p.facing = x >= p.x ? 1 : -1;
  p.moving = true;
  const start = performance.now();
  return new Promise((res, rej)=>{
    function krok(t){
      if(STOP){ p.moving=false; rej({stop:true}); return; }
      if(!PAUZA){
        const k = Math.min(1, (performance.now()-start)/doba);
        p.x = sx + (x-sx)*k;
        p.y = sy + (y-sy)*k;
        p.walk = t;
        if(k>=1){ p.moving=false; res(); return; }
      }
      requestAnimationFrame(krok);
    }
    requestAnimationFrame(krok);
  });
}
function teleport(jmeno,x,y){ const p=postavy[jmeno]; if(p){p.x=x;p.y=y;} }
function zmenPozadi(nazev, cesky){
  pozadi = nazev;
  lokEl.style.display='block';
  lokEl.textContent = '📍 ' + cesky;
  setTimeout(()=>{ lokEl.style.display='none'; }, 2600);
}
async function sabotaz(nazev){
  tit(`⚠ SABOTÁŽ: ${nazev} ⚠`);
  alertDo = performance.now()+3000;
  alarmZvuk();
  await ceke(2500);
}
async function zabij(vrahJ, obetJ){
  const v = postavy[vrahJ], o = postavy[obetJ];
  if(v && v.alive){ await jdi(vrahJ, o.x-55, o.y, 700); }
  killZvuk();
  o.alive = false; o.moving=false;
  krev.push({x:o.x, y:o.y+32, r:8+Math.random()*14});
  bublina = null;
  tit(`😱 ${obetJ} byl zabit!`);
  alertDo = performance.now()+1200;
  await ceke(2200);
}
async function meeting(svolavatel){
  alarmEl.classList.remove('hidden');
  alarmZvuk();
  tit(`🚨 ${svolavatel} svolal EMERGENCY MEETING!`);
  pozadi='cafeteria';
  // všichni živí ke stolu
  const poz = {
    'Renda':[380,380],'Mia':[460,400],'Zelenáč':[540,400],
    'Žluťák':[620,380],'Fialka':[420,320],'Ory':[560,320]
  };
  for(const j in postavy){ if(postavy[j].alive){ postavy[j].x=poz[j]?poz[j][0]:480; postavy[j].y=poz[j]?poz[j][1]:350; postavy[j].moving=false; } }
  await ceke(2600);
  alarmEl.classList.add('hidden');
}
async function hlasuj(vyhozeny, bylImpostor, hlasy){
  hlasEl.classList.remove('hidden');
  hlasEl.innerHTML = `<b>🗳 HLASOVÁNÍ</b><br><br>${hlasy.join('<br>')}`;
  tit(`🗳 Hlasování...`);
  await ceke(3500);
  hlasEl.classList.add('hidden');
  // eject animace
  const p = postavy[vyhozeny];
  ejectZvuk();
  pozadi='vesmir';
  ejectPostava = vyhozeny; ejectT = 0;
  // schovej ostatní
  for(const j in postavy){ if(j!==vyhozeny) postavy[j].skryt=true; }
  p.skryt=false; p.x=480; p.y=270; p.alive=true; p.ejectuje=true;
  tit(`${vyhozeny} byl vyhozen do vesmíru...`);
  await ceke(3000);
  p.ejectuje=false; ejectPostava=null;
  for(const j in postavy){ postavy[j].skryt=false; }
  if(vyhozeny){
    p.alive=false;
    if(bylImpostor) tit(`✅ ${vyhozeny} BYL Impostor! Posádka slaví... zatím.`);
    else tit(`❌ ${vyhozeny} NEBYL Impostor. Impostor se usmívá ve tmě...`);
    await ceke(3200);
  }
  pozadi='cafeteria';
}

// ---------- postavy ----------
const DEFINICE = [
  ['Renda','#ff2b2b','#8f1010'],
  ['Mia','#2e9bff','#0f4d8f'],
  ['Zelenáč','#2ecc71','#0f6e38'],
  ['Žluťák','#ffe93b','#9a8a00'],
  ['Fialka','#a259ff','#4d1996'],
  ['Ory','#ff8c1a','#8f4300'],
];
function resetPostavy(){
  postavy={}; krev=[]; bublina=null; ejectPostava=null;
  const startPoz = { 'Renda':[300,400],'Mia':[400,420],'Zelenáč':[600,420],'Žluťák':[700,400],'Fialka':[500,380],'Ory':[200,420] };
  for(const [jm,barva,tmava] of DEFINICE){
    postavy[jm]={jmeno:jm,barva,tmava,x:startPoz[jm][0],y:startPoz[jm][1],facing:1,moving:false,alive:true,walk:0,skryt:false,ejectuje:false};
  }
  pozadi='cafeteria';
}

// ---------- kreslení ----------
function rr(x,y,w,h,r){
  ctx.beginPath();
  ctx.moveTo(x+r,y);
  ctx.arcTo(x+w,y,x+w,y+h,r);
  ctx.arcTo(x+w,y+h,x,y+h,r);
  ctx.arcTo(x,y+h,x,y,r);
  ctx.arcTo(x,y,x+w,y,r);
  ctx.closePath();
}
function hvezdy(n=60){
  ctx.fillStyle='#fff';
  for(let i=0;i<n;i++){
    const x=(i*173)%W, y=(i*97)%H;
    ctx.globalAlpha=0.3+((i*13)%10)/15;
    ctx.fillRect(x,y,2,2);
  }
  ctx.globalAlpha=1;
}
function kresliPozadi(t){
  // shake při alertu
  let dx=0, dy=0;
  if(performance.now()<alertDo){ dx=(Math.random()-0.5)*8; dy=(Math.random()-0.5)*8; }
  ctx.save(); ctx.translate(dx,dy);
  if(pozadi==='cafeteria'){
    ctx.fillStyle='#1b2140'; ctx.fillRect(-10,-10,W+20,H+20);
    ctx.fillStyle='#0d1230'; ctx.fillRect(0,0,W,160);
    hvezdy(40);
    // okna
    ctx.fillStyle='#0a1a3a'; ctx.fillRect(80,30,200,100); ctx.fillRect(680,30,200,100);
    ctx.strokeStyle='#3a4a8a'; ctx.lineWidth=6; ctx.strokeRect(80,30,200,100); ctx.strokeRect(680,30,200,100);
    // podlaha
    ctx.fillStyle='#2a2f55'; ctx.fillRect(0,360,W,180);
    ctx.strokeStyle='#1a1e3a'; for(let i=0;i<12;i++){ctx.beginPath();ctx.moveTo(i*90,360);ctx.lineTo(i*90-30,540);ctx.stroke();}
    // stůl
    ctx.fillStyle='#5a3a1a'; ctx.beginPath(); ctx.ellipse(480,330,150,55,0,0,Math.PI*2); ctx.fill();
    ctx.fillStyle='#7a5225'; ctx.beginPath(); ctx.ellipse(480,320,150,55,0,0,Math.PI*2); ctx.fill();
    // emergency tlačítko
    ctx.fillStyle='#ff0000'; ctx.beginPath(); ctx.arc(480,318,14,0,Math.PI*2); ctx.fill();
    ctx.fillStyle='#fff'; ctx.font='10px Arial'; ctx.textAlign='center'; ctx.fillText('SOS',480,322);
  } else if(pozadi==='electrical'){
    ctx.fillStyle='#0f0f1a'; ctx.fillRect(-10,-10,W+20,H+20);
    ctx.fillStyle='#23232e'; ctx.fillRect(0,360,W,180);
    // dráty
    const barvy=['#ff0','#f0f','#0ff','#0f0','#f00'];
    ctx.lineWidth=4;
    barvy.forEach((b,i)=>{ ctx.strokeStyle=b; ctx.beginPath(); ctx.moveTo(0,60+i*30); ctx.bezierCurveTo(300,20+i*40,600,120-i*10,960,60+i*25); ctx.stroke(); });
    ctx.fillStyle='#333'; ctx.fillRect(120,300,140,120); ctx.fillRect(700,300,140,120);
    ctx.fillStyle='#ffeb3b'; ctx.font='16px Arial'; ctx.textAlign='center'; ctx.fillText('⚡ ELECTRICAL',480,200);
  } else if(pozadi==='medbay'){
    ctx.fillStyle='#dff3f5'; ctx.fillRect(-10,-10,W+20,H+20);
    ctx.fillStyle='#9fd8dd'; ctx.fillRect(0,360,W,180);
    // lůžka
    ctx.fillStyle='#fff'; ctx.strokeStyle='#2a7a8a'; ctx.lineWidth=4;
    ctx.fillRect(120,320,220,60); ctx.strokeRect(120,320,220,60);
    ctx.fillRect(620,320,220,60); ctx.strokeRect(620,320,220,60);
    // scanner
    ctx.fillStyle='#b0f0ff'; ctx.fillRect(430,80,100,220);
    ctx.strokeStyle='#0088aa'; ctx.strokeRect(430,80,100,220);
    ctx.fillStyle='#0088aa'; ctx.font='16px Arial'; ctx.textAlign='center'; ctx.fillText('MEDBAY SCAN',480,50);
  } else if(pozadi==='reactor'){
    ctx.fillStyle='#1a0f2e'; ctx.fillRect(-10,-10,W+20,H+20);
    ctx.fillStyle='#2c1a4d'; ctx.fillRect(0,360,W,180);
    // reaktor
    ctx.fillStyle='#7a2bff'; ctx.fillRect(400,120,160,220);
    ctx.fillStyle='#c49bff'; ctx.fillRect(415,140,130,180);
    ctx.fillStyle='#fff'; ctx.globalAlpha=0.6+Math.sin(t/200)*0.3; ctx.fillRect(430,160,100,140); ctx.globalAlpha=1;
    ctx.fillStyle='#fff'; ctx.font='bold 20px Arial'; ctx.textAlign='center'; ctx.fillText('☢ REAKTOR',480,80);
  } else if(pozadi==='chodba'){
    ctx.fillStyle='#22263a'; ctx.fillRect(-10,-10,W+20,H+20);
    ctx.fillStyle='#3a405e'; ctx.beginPath(); ctx.moveTo(0,0); ctx.lineTo(380,180); ctx.lineTo(380,420); ctx.lineTo(0,540); ctx.fill();
    ctx.fillStyle='#3a405e'; ctx.beginPath(); ctx.moveTo(960,0); ctx.lineTo(580,180); ctx.lineTo(580,420); ctx.lineTo(960,540); ctx.fill();
    ctx.fillStyle='#14172a'; ctx.fillRect(380,180,200,240);
    ctx.fillStyle='#0f0'; ctx.font='14px Arial'; ctx.textAlign='center'; ctx.fillText('◀ CAFETERIA | MEDBAY ▶',480,200);
    ctx.fillStyle='#313753'; ctx.fillRect(0,420,W,120);
  } else if(pozadi==='vesmir'){
    ctx.fillStyle='#000'; ctx.fillRect(-10,-10,W+20,H+20);
    hvezdy(120);
    ctx.fillStyle='#3a4a8a'; ctx.beginPath(); ctx.arc(150,400,90,0,Math.PI*2); ctx.fill(); // planeta
  }
  // krev
  for(const k of krev){
    ctx.fillStyle='rgba(200,0,0,.85)';
    ctx.beginPath(); ctx.ellipse(k.x,k.y,k.r+12,k.r,0,0,Math.PI*2); ctx.fill();
  }
  // vent (electrical/medbay)
  if(pozadi==='electrical'||pozadi==='medbay'||pozadi==='reactor'){
    ctx.fillStyle='#555'; ctx.fillRect(700,430,90,18);
    ctx.strokeStyle='#222'; ctx.lineWidth=3;
    for(let i=0;i<4;i++){ctx.beginPath();ctx.moveTo(708+i*20,430);ctx.lineTo(708+i*20,448);ctx.stroke();}
  }
  ctx.restore();
}
function kresliPostavu(p,t){
  if(p.skryt) return;
  // eject animace – letí pryč
  if(p.ejectuje){
    ejectT+=0.01;
    p.x += 3; p.y -= 0.6;
    ctx.save(); ctx.globalAlpha=Math.max(0,1-ejectT);
    ctx.translate(p.x,p.y); ctx.rotate(ejectT*2);
  } else ctx.save(), ctx.translate(p.x,p.y);

  // stín
  if(!p.ejectuje){
    ctx.fillStyle='rgba(0,0,0,.35)';
    ctx.beginPath(); ctx.ellipse(0,34,26,8,0,0,Math.PI*2); ctx.fill();
  }

  if(!p.alive && !p.ejectuje){
    // mrtvola leží
    ctx.rotate(Math.PI/2);
    ctx.fillStyle=p.barva;
    rr(-30,-22,60,44,18); ctx.fill();
    ctx.strokeStyle=p.tmava; ctx.lineWidth=3; ctx.stroke();
    ctx.fillStyle='#cfe8ff'; rr(5,-14,26,20,8); ctx.fill();
    ctx.restore();
    // jméno
    ctx.fillStyle='#f00'; ctx.font='bold 13px Arial'; ctx.textAlign='center';
    ctx.fillText('☠ '+p.jmeno, p.x, p.y-45);
    return;
  }

  const walkOff = p.moving ? Math.sin(t/90)*5 : 0;
  // nohy
  ctx.fillStyle=p.tmava;
  ctx.fillRect(-20,14+Math.max(0,walkOff),14,20);
  ctx.fillRect(6,14+Math.max(0,-walkOff),14,20);
  // batoh
  ctx.fillStyle=p.tmava;
  rr(-32,-14,14,34,6); ctx.fill();
  // tělo
  ctx.fillStyle=p.barva;
  rr(-24,-24,48,58,20); ctx.fill();
  ctx.strokeStyle=p.tmava; ctx.lineWidth=3; ctx.stroke();
  // hledí
  const fx = p.facing>=0 ? 2 : -24;
  ctx.fillStyle='#bfe9ff';
  rr(fx,-18,26,18,9); ctx.fill();
  ctx.strokeStyle='#0a2a44'; ctx.lineWidth=2; ctx.stroke();
  ctx.fillStyle='#fff';
  ctx.fillRect(fx+4,-15,10,6);
  // impostor oči (tajně – jen když se usmívá)
  if(p.naseptavac){
    ctx.fillStyle='#f00'; ctx.font='12px Arial'; ctx.textAlign='center';
    ctx.fillText('◉‿◉', 0, -28);
  }
  ctx.restore();

  // jméno
  ctx.fillStyle='#fff'; ctx.font='bold 14px Arial'; ctx.textAlign='center';
  ctx.strokeStyle='#000'; ctx.lineWidth=3;
  ctx.strokeText(p.jmeno, p.x, p.y-38);
  ctx.fillText(p.jmeno, p.x, p.y-38);

  // bublina
  if(bublina && bublina.jmeno===p.jmeno){
    ctx.fillStyle='#fff';
    const bx=p.x, by=p.y-120;
    ctx.font='14px Arial';
    const wdt=Math.min(320, ctx.measureText(bublina.text).width+20);
    ctx.fillStyle='rgba(255,255,255,.95)';
    rr(bx-wdt/2,by-20,wdt,36,10); ctx.fill();
    ctx.fillStyle='#000'; ctx.textAlign='center';
    ctx.fillText(bublina.text, bx, by+4);
    // šipka
    ctx.beginPath(); ctx.moveTo(bx-8,by+16); ctx.lineTo(bx+8,by+16); ctx.lineTo(bx,by+28); ctx.fill();
  }
  // alert overlay
  if(performance.now()<alertDo){
    ctx.fillStyle=`rgba(255,0,0,${0.12+Math.random()*0.1})`;
    ctx.fillRect(0,0,W,H);
  }
}
function smycka(t){
  ctx.clearRect(0,0,W,H);
  kresliPozadi(t||0);
  const arr = Object.values(postavy).sort((a,b)=>a.y-b.y);
  for(const p of arr) kresliPostavu(p, t||0);
  if(pozadi==='vesmir' && ejectPostava){
    ctx.fillStyle='#fff'; ctx.font='bold 18px Arial'; ctx.textAlign='center';
    ctx.fillText(ejectPostava+' se vzdaluje do prázdna...', 480, 500);
  }
  requestAnimationFrame(smycka);
}
requestAnimationFrame(smycka);

// ============================================================
// EPIZODY – scénáře
// ============================================================
async function epizoda1(){
  resetPostavy();
  zmenPozadi('cafeteria','CAFETERIA – loď Skeld');
  await rikej('Renda','Posádko! Vítejte na Skeldu. Šest nás přiletělo... doufám, že šest nás i doletí.');
  await jdi('Ory',350,420); await rikej('Ory','J-já jsem tu nový... slibuju, že budu dělat všechny tasky poctivě!');
  await rikej('Žluťák','Hele nováčku, hlavně nechoď sám do Electrical. Tam prý straší... a vraždí. Haha!');
  await rikej('Mia','Rendo, reaktor kolísá a dráty v Electrical jiskří. Rozděl nás na dvojice.');
  await rikej('Renda','Jasně. Mia + Ory: Electrical. Fialka: Medbay. Žluťáku, ty jdeš se mnou. Zelenáči...');
  await rikej('Zelenáč','...já jdu sám.');
  tit('😶 Ticho. Zelenáč odchází sám chodbou...');
  await jdi('Zelenáč',800,400,1800);
  await ceke(1200);
  zmenPozadi('chodba','CHODBA');
  await jdi('Renda',450,400); await jdi('Žluťák',520,410);
  await rikej('Žluťák','Kapitáne... proč se ten Zelenej nikdy nesměje? Viděls ty jeho oči?');
  await rikej('Renda','Klid. Tady jsme všichni kamarádi. ...Nejspíš.');
  tit('🎬 KONEC 1. DÍLU – Všichni mají tasky. Ale jeden z nich má jiný úkol: ZABÍJET.');
  await ceke(3000);
}
async function epizoda2(){
  resetPostavy();
  zmenPozadi('cafeteria','DEN 2 – CAFETERIA');
  await rikej('Renda','Ory s Miou měli opravit světla v Electrical. Už hodinu se neozvali...');
  zmenPozadi('electrical','ELECTRICAL');
  teleport('Mia',400,400); teleport('Ory',550,400);
  teleport('Renda',200,420); teleport('Žluťák',250,430); teleport('Fialka',750,410); teleport('Zelenáč',800,300);
  postavy['Zelenáč'].skryt=true;
  await rikej('Mia','Ory, podej mi kleště... Ory? ORY?!');
  await zabij('Zelenáč','Ory'); // Zelenáč vyskočí (skrytě) – efekt: objeví se
  postavy['Zelenáč'].x=postavy['Ory'].x-55; postavy['Zelenáč'].y=postavy['Ory'].y;
  postavy['Zelenáč'].skryt=false; postavy['Zelenáč'].alive=true;
  await rikej('Mia','NEEE! Viděla jsem zelený stín... VENT! Někdo zalezl do ventu!');
  await jdi('Mia',480,380,800);
  await meeting('Mia');
  await rikej('Mia','Našla jsem Oryho mrtvého v Electrical! A viděla jsem Zelenáče u ventu!');
  await rikej('Zelenáč','...já byl celou dobu v Reactor. Přísahám.');
  await rikej('Fialka','Mio, jsi si jistá? Ve tmě se barvy pletou. Mohla to být i žlutá...');
  await rikej('Žluťák','HEJ! Já byl s Rendou! Dělali jsme dráty, fakt!');
  await rikej('Renda','Klid! Bez důkazu nikoho nevyhodíme. SKIP – ale odteď dvojice a oči na stopkách.');
  tit('🗳 Hlasování: SKIP – nikdo vyhozen nebyl. Impostor přežil první noc...');
  await ceke(3000);
}
async function epizoda3(){
  resetPostavy();
  postavy['Ory'].alive=false; krev.push({x:550,y:432,r:18});
  zmenPozadi('reactor','REAKTOR');
  teleport('Renda',350,400); teleport('Mia',450,420); teleport('Zelenáč',650,380); teleport('Žluťák',750,420); teleport('Fialka',300,380);
  await rikej('Mia','Reaktor přetěžuje! Jestli ho neustabilizujeme, vyletíme všichni!');
  await sabotaz('REAKTOR MELTDOWN – 30s do výbuchu!');
  await jdi('Renda',430,380,900); await jdi('Mia',500,380,900); await jdi('Žluťák',560,400,1000); await jdi('Fialka',380,420,1000);
  postavy['Zelenáč'].skryt=true;
  await ceke(800);
  tit('💨 Zelenáč mizí ve ventu přímo před Žluťákovýma očima...');
  postavy['Zelenáč'].skryt=false; teleport('Zelenáč',620,380);
  await rikej('Žluťák','POČKAT! Já ho viděl! On... on vylezl z VENTY! Zelenáč je...');
  await rikej('Zelenáč','...Žluťáku, ty máš moc velkou fantazii. Dávej pozor, ať tě někdo neumlčí.');
  await rikej('Fialka','Žluťáku, pojď ke mně do Medbay na scan. Zjistíme, že jsi v klidu. Věř mi.');
  await rikej('Renda','Reaktor drží. Ale loď se rozpadá zevnitř. Někdo tu lže...');
  tit('🎬 KONEC 3. DÍLU – Žluťák ví pravdu. Ale uvěří mu někdo?');
  await ceke(3000);
}
async function epizoda4(){
  resetPostavy();
  postavy['Ory'].alive=false;
  zmenPozadi('cafeteria','CAFETERIA – PORADA');
  teleport('Renda',380,380); teleport('Mia',460,400); teleport('Zelenáč',540,400); teleport('Žluťák',620,380); teleport('Fialka',420,320);
  await meeting('Žluťák');
  await rikej('Žluťák','VOLÍM ZELENÁČE! Viděl jsem ho vylízt z ventu v Reaktoru! Na vlastní bulvy!');
  await rikej('Zelenáč','...zajímavé. A kde jsi byl ty, když umřel Ory? S Rendou? To tvrdíš jen ty a Renda.');
  await rikej('Zelenáč','Mio, ty jsi byla v Electrical s Orym sama... a přežilas jen ty. Náhoda?');
  await rikej('Mia','Cože?! Já ho našla! Já svolala meeting!');
  await rikej('Fialka','Holky... teda lidi. Logicky: Mia byla u těla. To je klasický self-report. Volím Miu.');
  await rikej('Renda','Počkejte! To je blbost! Mia by...');
  await rikej('Žluťák','Promiň Mio, ale Fialka zní logicky... já... já volím Miu.');
  await hlasuj('Mia', false, ['🔴 Renda → Zelenáč','🟡 Žluťák → Mia','🟣 Fialka → Mia','🟢 Zelenáč → Mia']);
  postavy['Zelenáč'].naseptavac=true;
  await rikej('Zelenáč','...děkuji za důvěru, posádko.');
  postavy['Zelenáč'].naseptavac=false;
  tit('🎬 KONEC 4. DÍLU – Nevinná Mia letí vesmírem. Zůstali 4. A impostor se usmívá.');
  await ceke(3500);
}
async function epizoda5(){
  resetPostavy();
  postavy['Ory'].alive=false; postavy['Mia'].alive=false;
  zmenPozadi('chodba','CHODBA – NOC');
  teleport('Renda',300,400); teleport('Žluťák',380,420); teleport('Zelenáč',650,400); teleport('Fialka',550,380);
  await rikej('Renda','Zbyli jsme čtyři. Mia nebyla impostor. To znamená... jeden ze tří lže. A já vím, že já ne.');
  await rikej('Žluťák','Takže Zelenáč nebo Fialka. Fialko... ty jsi Miu potopila. Proč?');
  await rikej('Fialka','Žluťáku, drahoušku... pojď se mnou do Medbay. Naposledy.');
  zmenPozadi('medbay','MEDBAY');
  teleport('Fialka',500,380); teleport('Žluťák',560,400); teleport('Renda',300,420); teleport('Zelenáč',700,400);
  await jdi('Fialka',540,390,800); await jdi('Žluťák',580,395,800);
  await zabij('Fialka','Žluťák');
  await rikej('Fialka','Promiň, Žluťáku. Viděls moc.');
  await rikej('Zelenáč','...pěkná práce, parťačko.');
  tit('😱 TWIST: Impostori jsou DVA – Zelenáč a Fialka!');
  await rikej('Renda','VIDĚL JSEM TO NA KAMEŘE! OBA! Tlačítko! TLAČÍTKO!');
  zmenPozadi('cafeteria','CAFETERIA – FINÁLNÍ MEETING');
  await meeting('Renda');
  teleport('Renda',380,380); teleport('Zelenáč',540,400); teleport('Fialka',460,400);
  postavy['Žluťák'].alive=false;
  await rikej('Renda','Fialka zabila Žluťáka v Medbay! A Zelenáč jí kryl záda! Viděl jsem kameru!');
  await rikej('Fialka','Rendo... kamery v Medbay nefungují už dva dny. To bys věděl, kdybys nebyl impostor TY.');
  await rikej('Zelenáč','...volím Rendu.');
  await rikej('Renda','Fialko, jestli nejsi impostor, pojď na scan. Scanner nelže. HNED!');
  zmenPozadi('medbay','MEDBAY – SCANNER ROZHODNE');
  teleport('Fialka',480,350); teleport('Renda',350,400); teleport('Zelenáč',620,400);
  tit('🔍 Fialka stoupá na scanner... scanner pípá ČERVENĚ...');
  pip(200,0.8,'sawtooth',0.1);
  await ceke(2500);
  await rikej('Renda','MÁM TĚ! SCANNER NELŽE!');
  await hlasuj('Zelenáč', true, ['🔴 Renda → Zelenáč','🟣 Fialka → Renda (pozdě)','🟢 Zelenáč → Renda']);
  // Fialka sama
  zmenPozadi('cafeteria','POSLEDNÍ SOUBOJ');
  resetPostavy(); postavy['Ory'].alive=false; postavy['Mia'].alive=false; postavy['Žluťák'].alive=false; postavy['Zelenáč'].alive=false;
  teleport('Renda',350,400); teleport('Fialka',600,400);
  await rikej('Fialka','Zbyli jsme dva, kapitáne. Chytrý tah. Ale stihneš tlačítko dřív, než tě dostanu?');
  await jdi('Fialka',470,400,900); await jdi('Renda',480,330,700);
  await meeting('Renda');
  teleport('Renda',380,380); teleport('Fialka',540,400);
  await hlasuj('Fialka', true, ['🔴 Renda → Fialka']);
  zmenPozadi('cafeteria','EPILOG – SKELD JE ZACHRÁNĚN');
  resetPostavy(); postavy['Ory'].alive=false; postavy['Mia'].alive=false; postavy['Žluťák'].alive=false; postavy['Zelenáč'].alive=false; postavy['Fialka'].alive=false;
  krev=[];
  teleport('Renda',480,400);
  await rikej('Renda','Posádko... dokázali jsme to. Mia, Ory, Žluťáku – tohle je pro vás. Skeld letí dál.');
  tit('🏆 KONEC SERIÁLU? Vent v Electrical se pohnul... a ozval se smích... POKRAČOVÁNÍ? 👀');
  await ceke(4000);
}

const EPIZODY = {1:epizoda1,2:epizoda2,3:epizoda3,4:epizoda4,5:epizoda5};

// ---------- přehrávač ----------
window.prepnoutPauzu = function(){
  PAUZA=!PAUZA;
  document.getElementById('btnPauza').textContent = PAUZA?'▶ Pokračovat':'⏸ Pauza';
};
window.zastav = function(){ STOP=true; PAUZA=false; tit('⏹ Zastaveno. Vyber epizodu.'); hlasEl.classList.add('hidden'); alarmEl.classList.add('hidden'); };
window.hraj = async function(n){
  STOP=true; await new Promise(r=>setTimeout(r,250));
  STOP=false; PAUZA=false;
  document.getElementById('btnPauza').textContent='⏸ Pauza';
  behId++;
  const mujBeh=behId;
  tit(`▶ Epizoda ${n} začíná...`);
  hlasEl.classList.add('hidden');
  try{ await EPIZODY[n](); }
  catch(e){ if(!e || !e.stop) console.error(e); return; }
  if(mujBeh!==behId) return;
  if(n<5){ tit(`✅ Konec epizody ${n}. Spusť si epizodu ${n+1} tlačítkem nahoře!`); pip(660,0.2); setTimeout(()=>pip(880,0.3),200); }
  else { tit('🏆 Celý seriál dokončen! Díky za sledování!'); }
};
