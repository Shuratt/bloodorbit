# BloodOrbit — Specifiche di Design & Architettura (SPEC.md)

## 1. Visione del Progetto
**BloodOrbit** è un gioco tattico sportivo a turni 3D (WebGL / Three.js + TypeScript) single-player (Player vs IA) ambientato in una **cyber-arena ibrida Fantasy/Cyberpunk**.

### Ispirazioni Principali
- **Santorini**: controllo della verticalità a blocchi impilabili (`h = 0..3`), vantaggio posizionale in altezza, linee di vista e blocco dei percorsi tramite pilastri.
- **Duelyst**: griglia tattica ad alta leggibilità, posizionamento chirurgico, barra delle abilità chiara e leggibile a colpo d'occhio.
- **Blood Bowl**: gestione del budget in crediti durante il Draft, schieramento a inizio round, **Tackle Zones** adiacenti, **Dodge %** per sganciarsi dalla marcatura, **Knockdown** / KO temporanei e **scheda atleta** completa.
- **Rollerball**: estetica cyber-arena violenta ad alta tensione, luci al neon da stadio e pad di accelerazione/pericoli sul terreno di gioco.

---

## 2. Modalità di Gioco & Condizioni di Vittoria
- **Modalità**: Cattura la Bandiera (CTF) — Single-Player (`PLAYER` vs `AI`).
- **Formato**: Al meglio dei 3 punti — **vince chi raggiunge per primo 2 punti**.
- **Regole Bandiera**:
  - Ogni squadra ha la propria bandiera ancorata al piedistallo nella propria Endzone/retrovie.
  - Un atleta raccoglie la bandiera avversaria entrando sulla casella della bandiera (a terra o su piedistallo).
  - Se il portatore subisce **Knockdown** o **KO**, la bandiera cade sulla sua casella (`DROPPED`) e può essere raccolta da alleati o recuperata/riportata alla base dai difensori.
  - Il punto viene segnato quando il portatore entra nella propria **Goal Zone** mentre la propria bandiera è sicura alla base (o portando la bandiera avversaria nella propria area di meta).

---

## 3. Flusso di Partita (Game Loop)
1. **Fase A — Draft (`DRAFT`)**:
   - Budget iniziale: **1000 Crediti** per squadra.
   - Roster consentito: da **4 a 6 atleti** scelti da un pool condiviso di 6 classi con costi bilanciati.
2. **Fase B — Deployment (`DEPLOYMENT`)**:
   - Ciascuna squadra posiziona i propri atleti disponibili nella propria metà campo (esclusa l'area immediata del piedistallo bandiera).
3. **Fase C — Match (`PLAYER_TURN` / `AI_TURN`)**:
   - Sistema a turni alternati completi **IGOUGO** (*I Go, You Go*):
     - Durante il proprio turno, il giocatore attivo può attivare **tutte le proprie unità** attive (non KO), ciascuna con **1 Movimento + 1 Azione** (Abilità, Placcaggio/Blocco, Passaggio Bandiera o Recupero).
     - Al termine delle attivazioni (o alla pressione di "Fine Turno"), la priorità passa all'avversario.
   - **Round End (`ROUND_END`)**:
     - Quando viene segnato un punto, se il punteggio massimo è `< 2`, gli atleti KO recuperano/rientrano e il match torna alla **Fase B (Deployment)** per il round successivo.
     - Se un giocatore raggiunge **2 punti**, il match entra in **`MATCH_OVER`**.

---

## 4. Arena 3D & Mappa (16 × 10)
- **Dimensioni griglia**: `16` colonne (`x: 0..15`, asse orizzontale da sinistra `PLAYER` a destra `AI`) × `10` righe (`z: 0..9`).
- **Verticalità (`ElevationLevel`)**: `0 | 1 | 2 | 3` livelli di elevazione.
  - Differenza di elevazione massima scalabile normalmente: `+1` (salita) o qualsiasi discesa controllata; salti superiori richiedono abilità o Jump Pad.
  - I blocchi **Pilastro** occupano la casella in modo permanente (non calpestabili, bloccano movimento e linee di tiro/passaggio).
- **5 Zone Speciali**:
  1. **Roller-Boost Pad (`ROLLER_BOOST`)**: garantisce movimento extra o slancio direzionale lungo la corsia al passaggio.
  2. **Warp Conduit (`WARP_CONDUIT`)**: portale di teletrasporto accoppiato tra due caselle speculari dell'arena.
  3. **Jump Pad (`JUMP_PAD`)**: catapulta l'atleta superando dislivelli fino a `h = 3` o scavalcando ostacoli.
  4. **Plasma Hazard (`PLASMA_HAZARD`)**: zona ad alto rischio che infligge danno termico / rischio Knockdown a chi ci entra o vi termina il turno.
  5. **Arcane Nano-Node (`ARCANE_NODE`)**: nodo tecnologico che riduce i cooldown delle abilità o rigenera HP/energia tattica.

---

## 5. Le 6 Classi Giocabili
1. **Cyber-Orc Enforcer** (`CYBER_ORC_ENFORCER`) — *Enforcer / Bruiser*: alta `FOR` e `HP`, specializzato in placcaggi violenti, spinte giù dai dislivelli e controllo delle Tackle Zones.
2. **Neon-Elf Striker** (`NEON_ELF_STRIKER`) — *Striker / Runner*: massima `AGI` e `MOV`, eccelle nello schivare le Tackle Zones (alta Dodge %) e nelle incursioni rapide verso la bandiera.
3. **Technomancer Weaver** (`TECHNOMANCER_WEAVER`) — *Support / Control*: manipola elevazioni/pilastri e manipola la griglia con impulsi gravitazionali, scudi e teletrasporti tattici.
4. **Chrome-Dwarf Warden** (`CHROME_DWARF_WARDEN`) — *Warden / Anchor*: altissima `ARM` e stabilità anti-Knockdown, muro difensivo ideale davanti alla propria bandiera.
5. **Valkyrie Jet-Blitzer** (`VALKYRIE_JET_BLITZER`) — *Blitzer / Skirmisher*: dotata di jet-pack per ignorare dislivelli e colpire in picchiata il portatore di bandiera avversario.
6. **Synth-Goblin Quarterback** (`SYNTH_GOBLIN_QB`) — *Quarterback / Playmaker*: basso costo in crediti, alta mobilità e abilità dedicate al lancio/passaggio della bandiera e al supporto rapido.

---

## 6. Architettura Modulare del Codice (`src/`)
- `src/types/game.ts`: contratti TypeScript canonici condivisi tra simulazione, IA, UI e renderer.
- `src/core/`: motore 3D (`SceneManager`, `RaycasterManager`, gestione camera, luci, loop).
- `src/board/` *(Fase 2)*: generazione arena 16×10, mesh elevazioni/pilastri, zone speciali, pathfinding.
- `src/rules/` *(Fase 3)*: catalogo classi, calcolo Tackle Zones / Dodge %, risoluzione abilità e combattimento.
- `src/state/` *(Fase 4)*: state machine del match (Draft -> Deployment -> IGOUGO -> Round Reset -> Match Over).
- `src/ai/` *(Fase 5)*: valutatore euristico e planner dell'IA per Draft, Deployment e turni CTF.
- `src/ui/` *(Fase 6)*: HUD reattivo, Draft screen, barra abilità stile Duelyst, scheda atleta stile Blood Bowl.
