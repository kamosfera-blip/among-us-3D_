# 3D hra – posádka vs. zrádce (Three.js + PeerJS)

3D hra v prohlížeči: posádka plní úkoly na lodi, zrádce (impostor) se je
snaží potichu vyřadit. Hraje se proti botům (SINGLE) nebo s kamarády přes
internet (HOST / JOIN).

## Jak hru spustit

Hra se **nesmí** otevírat dvojklikem na `Among_us.html` (`file://`) – prohlížeč
by nenačetl moduly ani 3D model. Potřebuje malý webový server:

```bash
python -m http.server 8000
```

Pak otevři http://localhost:8000/ (Phoenix Code: Live Preview).

**Online (GitHub Pages):** v repozitáři *Settings → Pages → Branch: main / (root)*.
Hra pak poběží na `https://<uživatel>.github.io/<repozitář>/`.

## Ovládání

| Klávesa | Akce |
|---|---|
| WASD, Shift | pohyb, sprint |
| myš (klik = zamknout kurzor) | rozhled |
| E | úkol u terminálu / kill (zrádce) |
| R | nahlásit mrtvolu |
| C | kamery |
| V | pohled z očí / zezadu |
| F | baterka |
| Q | výpadek proudu (jen zrádce) |
| `?marker` v adrese + N | nástroj na umísťování úkolů |

## Pravidla

- 6 hráčů, 1 zrádce. Každý člen posádky dostane **5 náhodných úkolů**
  (`TASKS_PER_PLAYER` v `js/game.js`).
- Nahoře je ukazatel **POSÁDKA** – společný postup všech (i botů).
  Když dojde na 100 %, vyhrává posádka.
- Zrádce vyhraje, když je zrádců stejně jako posádky.
- Mrtvola → report → hlasování (30 s), kdo dostane nejvíc hlasů, letí ven.
- **Nouzová schůzka:** tlačítko uprostřed jídelny (E). Každý hráč 1× za kolo,
  15 s po startu a po hlasování nejde, při výpadku proudu nefunguje.
  Nastavení: `EMERGENCY_*` v `js/game.js`, poloha `CAFE_CENTER` v `js/map.js`.
- Úkoly nemají cedule – jsou přímo na objektech modelu. Zrádce je dělat nemůže.

## Struktura projektu

```
Among_us.html      vstupní stránka (načítá JEN js/main.js)
Among_us.css       vzhled HUD, menu, miniher
index.html         přesměrování na Among_us.html (kvůli GitHub Pages)
js/
  main.js          scéna, herní smyčka, klávesy, start hry – načte ostatní moduly
  map.js           3D loď z assets/mapa, kolize, VENTY a ÚKOLY (tabulka USER_TASKS)
  player.js        postava hráče, pohyb, kamera, baterka
  game.js          pravidla: role, kill, report, hlasování, výhra, společné úkoly
  bots.js          AI botů (plnění úkolů, lov, vent, hlasování)
  net.js           multiplayer přes PeerJS
  ui.js            HUD, seznam úkolů, minihry, kamery, menu, zvuky
  editor.js        editor úkolů a ventů (jen s ?editor)
  marker.js        starý nástroj na značky (jen s ?marker)
data/
  mapa.json        ÚKOLY a VENTY mapy (upravuje editor)
assets/
  Among_Us.stl/.glb  model postavy
  mapa/model.obj + model.mtl + textures/   3D model lodi
tools/
  _inspect.html          kontaktní list náhledů všech úkolů (otevři přes server)
  among_us_tasky.py      Blender panel na přehazování úkolů
  skp_dae_to_obj.py      převod SketchUp → OBJ
extras/            věci, které do hry nepatří (animovaný seriál amongus.js)
```

## Jak přidat / upravit úkol nebo vent – EDITOR

Úkoly a venty jsou v souboru **`data/mapa.json`** (ne v kódu).

1. Spusť hru s adresou `Among_us.html?editor` a dej SINGLE.
2. Vlevo dole je **EDITOR MAPY**. Stiskni **M** (volný kurzor).
3. Vyber režim **🟡 Úkol** (typ minihry + název), **🔵 Vent** nebo **✕ Smazat**
   a klikni do mapy na objekt / díru v podlaze.
4. **Uložit a vyzkoušet** – hra se znovu načte s tvými změnami
   (koncept je jen v tomhle prohlížeči).
5. **Stáhnout mapa.json** – soubor nahraj na GitHub do složky `data/`
   (přepiš starý). Teprve pak to uvidí všichni.
6. **Zahodit koncept** vrátí verzi z `data/mapa.json`.

V seznamu dole je u každé položky ➜ (teleport k ní) a ✕ (smazat).

Venty se spojují samy s nejbližšími sousedy. Ruční spojení: v `mapa.json`
nahraď `"ventLinks": "auto"` seznamem dvojic indexů ventů, např.
`"ventLinks": [[0,1],[1,2],[3,4]]` (venty se číslují od 0 v pořadí v souboru).

Typy miniher (`type`): `wires`, `download`, `comm`, `scan`, `fuel`, `reactor`,
`oxygen`, `garbage`, `nav`, `shields`, `cams`, `code`, `sort`, `rotate`,
`batteries`, `divert`, `asteroids`, `deathboard`, `swipe`.

Názvy místností (u úkolů a ventů) jsou v `OBJ_ROOMS` v `js/map.js`.

## Jak moduly spolu mluví

Všechno jde přes globální objekt `window.Game` (stav hry) a `window.UI`
(funkce HUD). `main.js` načte ostatní moduly přes `import()` a přemapuje
jejich exporty na `Game.*`. Každý modul tedy může chybět a hra jede dál.

Důležité háčky:
- `Game.teamTasks = { total, done }` – společný postup posádky
- `Game.onBotTaskDone(bot)`, `Game.onRemoteTask(msg)` → `addTeamTask()` v `game.js`
- `UI.useNearestTask()` – otevře nejbližší **vlastní** úkol hráče
- `Game.roundId` – při novém kole se losuje nový seznam úkolů
