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
0. **Menu Principale (`MAIN_MENU`)**:
   - Stato iniziale all'avvio dell'applicazione: arena 3D viva con atleti in posa, bandiere energetiche attive, particelle fluttuanti e telecamera cinematografica in orbita automatica (`SceneManager.setMenuOrbitMode`).
   - Overlay cyber-glass con **Gioca Partita**, **Codex Atleti & Regole** (verticalità, 5 Zone Speciali, galleria dei 10 atleti), **Controlli** (`WASD`, mouse, `1-6`, `G`, `T`, `C`, `M`, `ESC`, `Spazio`) e pulsante **Audio On/Off** (`M`).
1. **Fase A — Draft (`DRAFT`)**:
   - Budget iniziale: **1000 Crediti** per squadra.
   - Roster consentito: da **4 a 6 atleti** scelti da un pool condiviso di 10 atleti unici su 6 classi con layout **Master-Detail** (lista compatta + filtri ruolo, Ispettore 3D live con `AthleteTurntablePreview`, Dock Squadra a 6 slot e barre sinergia).
2. **Fase B — Deployment (`DEPLOYMENT`)**:
   - Ciascuna squadra posiziona i propri atleti disponibili nella propria metà campo (esclusa l'area immediata del piedistallo bandiera).
3. **Fase C — Match (`PLAYER_TURN` / `AI_TURN`)**:
   - Sistema a turni alternati completi **IGOUGO** (*I Go, You Go*):
     - Durante il proprio turno, il giocatore attivo può attivare **tutte le proprie unità** attive (non KO), ciascuna con **1 Movimento + 1 Azione** (Abilità, Placcaggio/Blocco, Passaggio Bandiera o Recupero).
     - Al termine delle attivazioni (o alla pressione di "Fine Turno"), la priorità passa all'avversario.
   - **Round End (`ROUND_END`)**:
     - Quando viene segnato un punto, se il punteggio massimo è `< 2`, gli atleti KO recuperano/rientrano, l'arena ruota al preset successivo del Best of 3 (`CORE_SPIRE` -> `PLASMA_TRENCH` -> `TWIN_CONDUIT`), lo stato **Arena Overdrive** viene azzerato e il match torna alla **Fase B (Deployment)** per il round successivo.
     - Se un giocatore raggiunge **2 punti**, il match entra in **`MATCH_OVER`**.
   - **Evento Anti-Stallo — Arena Overdrive**:
     - Quando `turnNumber >= 10` nello stesso round, si attiva automaticamente **`isOverdriveActive`**:
       - **`+1` danno `PLASMA_HAZARD`** (`4` danni diretti invece di `3`);
       - **`+1 MOV`** a qualsiasi atleta che trasporta una bandiera;
       - **`-1 ARM` effettiva** (minimo `0`) per tutte le unità fino alla fine del round.
     - L'attivazione viene segnalata tramite banner dinamico, pill pulsante nell'HUD top bar e voce dedicata nel log tattico.

---

## 4. Arena 3D, 3 Preset Best of 3 & Mappa (16 × 10)
- **Dimensioni griglia**: `16` colonne (`x: 0..15`, asse orizzontale da sinistra `PLAYER` a destra `AI`) × `10` righe (`z: 0..9`).
- **3 Preset Simmetrici a 180° (`createArenaBoard(presetId?: ArenaPresetId)`)** — ruotati automaticamente a ogni round del Best of 3 (default `'CORE_SPIRE'`):
  1. **Core Spire (`CORE_SPIRE`, Round 1)**: arena bilanciata con guglia centrale `h=3`, corsie laterali `ROLLER_BOOST`, una coppia `WARP_CONDUIT` (`conduit-alpha`), `ARCANE_NODE`, `JUMP_PAD` e due griglie `PLASMA_HAZARD` per metà campo.
  2. **Plasma Trench (`PLASMA_TRENCH`, Round 2)**: corridoi mediani saturi di `PLASMA_HAZARD` ai lati di una spina rialzata `h=2`, aggirabili tramite passerelle esterne alte `h=2` con `ARCANE_NODE`, `ROLLER_BOOST` e `JUMP_PAD`.
  3. **Twin Conduit (`TWIN_CONDUIT`, Round 3)**: doppia coppia di portali `WARP_CONDUIT` (`conduit-alpha` e `conduit-beta`) per attacchi trasversali, due torri laterali `h=3`, `ARCANE_NODE` conteso e fossa centrale al plasma scavalcabile con `JUMP_PAD`.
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

## 5. Le 6 Classi & Il Pool Unico da 10 Atleti
Le 6 classi definiscono ruolo tattico e silhouette 3D, mentre **ciascuno dei 10 atleti reclutabili nel pool (`src/entities/rosterPool.ts`) possiede un'Abilità Attiva e un Tratto Passivo 100% unici** (nessuna duplicazione tra atleti):

1. **Cyber-Orc Enforcer** (`CYBER_ORC_ENFORCER`) — prima linea d'urto e controllo fisico:
   - **Krag "Piston" Ironjaw** (`190 CR`, `HP 15 · MOV 4 · FOR 5 · AGI 2 · ARM 3`, *Blocker / Tank*):
     - *Attiva — Hydraulic Slam* (`CD 2`, Raggio `1`): Impatto ad alto danno su nemico adiacente, spinta di `2` caselle e Knockdown.
     - *Passiva — Heavy Chassis*: Immune alle spinte provenienti da unità con `FOR` inferiore.
   - **Vexx "Bulldozer" Gore** (`240 CR`, `HP 18 · MOV 5 · FOR 5 · AGI 2 · ARM 4`, *Juggernaut / Bruiser*):
     - *Attiva — Seismic Stomp* (`CD 2`, Raggio `1`): Onda d'urto su tutte le caselle adiacenti alla stessa quota con danni leggeri e spinta di `1` casella a tutti i nemici circostanti.
     - *Passiva — Reactive Plating*: Riflette `1` danno agli attaccanti in mischia e ottiene `+1 FOR` entro `3` caselle da una bandiera.
2. **Neon-Elf Striker** (`NEON_ELF_STRIKER`) — corridori e infiltratori ad alta mobilità:
   - **Kaelen "Volt" Syr** (`165 CR`, `HP 10 · MOV 7 · FOR 3 · AGI 5 · ARM 1`, *Runner / Carrier*):
     - *Attiva — Blink-Skate* (`CD 2`, Raggio `3`): Scatto olografico su cella libera ignorando le Tackle Zones e scalando fino a `+2` livelli di elevazione.
     - *Passiva — Slipstream*: `+12%` alla Schivata e nessuna penalità di trasporto bandiera.
   - **Lyra "Glitch" Vane** (`210 CR`, `HP 11 · MOV 7 · FOR 3 · AGI 6 · ARM 2`, *Holo-Infiltrator*):
     - *Attiva — Mirage Decoy* (`CD 3`, Raggio `0`): Ottiene invisibilità alle Tackle Zones per il turno corrente e lascia sulla casella di partenza un ologramma esca per `1` turno che blocca la casella e proietta Tackle Zone sui nemici.
     - *Passiva — Feather-Step*: Ignora il costo extra di `+1 MOV` quando sale di `+1` livello di elevazione.
3. **Technomancer Weaver** (`TECHNOMANCER_WEAVER`) — controllo verticale e supporto:
   - **Nyx-09 "Loom" Vance** (`175 CR`, `HP 11 · MOV 5 · FOR 2 · AGI 4 · ARM 2`, *Controller / Support*):
     - *Attiva — Tectonic Holo-Block* (`CD 2`, Raggio `3`): Alza o abbassa la quota di `1` livello oppure erige una barriera olografica temporanea per `2` turni.
     - *Passiva — Data-Link*: Conferisce `+15%` di precisione nei passaggi agli alleati entro `2` caselle.
4. **Chrome-Dwarf Warden** (`CHROME_DWARF_WARDEN`) — ancora difensiva:
   - **Bram "Anvil" Thorek** (`185 CR`, `HP 15 · MOV 4 · FOR 4 · AGI 2 · ARM 5`, *Defender / Anchor*):
     - *Attiva — Gravity Grapple* (`CD 2`, Raggio `4`): Arpione in linea retta che trascina un nemico sulla casella adiacente al Warden.
     - *Passiva — Lockdown Zone*: Infligge `-25%` alla probabilità di Schivata ai nemici adiacenti allo stesso livello.
5. **Valkyrie Jet-Blitzer** (`VALKYRIE_JET_BLITZER`) — interdizione aerea e supporto offensivo:
   - **Freya "Apex" Wing** (`225 CR`, `HP 12 · MOV 6 · FOR 4 · AGI 4 · ARM 2`, *Blitzer / Interceptor*):
     - *Attiva — Sky-Dive Tackle* (`CD 3`, Raggio `3`): Balzo jet da qualsiasi quota su un nemico con danno, Knockdown e caduta forzata della bandiera.
     - *Passiva — Aerial Superiority*: `+2` danni extra quando attacca da posizione High Ground.
   - **Astrid "Nova" Kestrel** (`255 CR`, `HP 13 · MOV 6 · FOR 4 · AGI 5 · ARM 3`, *Solar Lancer*):
     - *Attiva — Photon Lance* (`CD 2`, Raggio `4`): Lancia energetica in linea retta con Linea di Vista che infligge danni a distanza, respinge di `1` casella e riduce di `2` il `MOV` del bersaglio per `1` turno.
     - *Passiva — Tailwind Aura*: Gli alleati che iniziano la propria attivazione entro `2` caselle guadagnano `+1 MOV` in quel turno.
6. **Synth-Goblin Quarterback** (`SYNTH_GOBLIN_QB`) — playmaker balistico e sabotatore quantico:
   - **Zik "Spark" Ratchet** (`130 CR`, `HP 8 · MOV 6 · FOR 2 · AGI 5 · ARM 1`, *Thrower / Playmaker*):
     - *Attiva — Mag-Cannon Pass* (`CD 2`, Raggio `7`): Lancio balistico della bandiera in Linea di Vista senza penalità distanza.
     - *Passiva — Scavenger*: Raccogliere una bandiera caduta a terra non consuma `MOV` extra.
   - **Mox "Trickster" Sprocket** (`155 CR`, `HP 9 · MOV 6 · FOR 3 · AGI 5 · ARM 2`, *Saboteur / Trickster*):
     - *Attiva — Phase Swap* (`CD 2`, Raggio `4`): Scambia istantaneamente posizione con un alleato (conferendogli `+1 ARM` per `1` turno) o con un nemico non-Portatore in Linea di Vista.
     - *Passiva — Mag-Catcher*: Intercetta o raccoglie automaticamente una bandiera che cade o rimbalza su una casella adiacente.

---

## 6. Controlli Tattici, Camera & Audio Procedurale
- **Camera 3D (`OrbitControls`)**: rotazione orbitale (tasto sinistro drag), zoom (rotella), panning fluido continuo sul piano `XZ` con `W/A/S/D` relativo all'orientamento camera (clamping morbido attorno all'arena, disattivato fuori dalla vista 3D o su elementi input) e `C` per ripristinare sia `camera.position` sia `controls.target` al centro dell'arena.
- **Regia Dinamica Opzionale (`autoCameraEnabled`)**: attivabile/disattivabile dalla griglia controlli dell'HUD e persistita in `localStorage`. Inquadra dolcemente tramite `SceneManager.focusWorldPoint()` l'unità attiva in `AI_TURN`, le azioni firma ad alto impatto (`sky_dive_tackle`, `hydraulic_slam`, `mag_cannon_pass`, `phase_swap`, `seismic_stomp`) e la celebrazione sul piedistallo al `ROUND_SCORED`/`MATCH_OVER`. Qualsiasi input utente (drag, rotella, `WASD`) interrompe immediatamente la transizione.
- **Audio Procedurale Web Audio API (`SoundEngine`)**: 100% sintetico (zero file esterni `.mp3`/`.wav`/`.ogg`), sbloccato al primo gesto utente (`pointerdown`/`keydown`), con throttle anti-clipping, limitazione polifonia e stato `muted`/`volume` persistito in `localStorage`. Include feedback UI, movimento/zone speciali, combattimento, bandiere/match e **10 micro-firme audio uniche** mappate agli ID delle 10 abilità. Pulsante Mute disponibile in `MainMenuOverlay` e in `MatchHud` (scorciatoia globale `M`).
- **Gestione Comandi Azioni**: barra inferiore stile Duelyst (`1` Muovi, `2` Placca, `3` Passa, `4` Abilità Attiva, `5` Rialzati/Fine Attiv., `6`/`+` Scatto, `Spazio` Fine Turno, `G` Griglia, `T` Tackle Zones, `M` Audio). Ogni modalità selezionata ma non confermata è annullabile tramite riclick sul pulsante (toggle), tasto `ESC`, tasto destro sul canvas 3D (senza menu contestuale) o cambio diretto di azione/unità, riportando l'atleta allo stato neutro `DEFAULT` senza consumare Movimento né Azione.

---

## 7. Architettura Modulare del Codice (`src/`)
- `src/types/game.ts`: contratti TypeScript canonici condivisi tra simulazione, IA, UI e renderer.
- `src/core/`: motore 3D (`SceneManager`, `RaycasterManager`, `SoundEngine`, gestione camera, luci, loop).
- `src/board/`: generazione arena 16×10, mesh elevazioni/pilastri, zone speciali, pathfinding 3D (`Feather-Step`, `MirageDecoy`).
- `src/rules/`: catalogo classi/atleti, calcolo Tackle Zones / Dodge %, risoluzione delle 10 abilità attive/passive e combattimento.
- `src/state/`: state machine del match (`MAIN_MENU` -> Draft -> Deployment -> IGOUGO -> Round Reset -> Match Over).
- `src/ai/`: architettura IA modulare (`distanceMap.ts` con cache Dijkstra inversa, `scoring.ts`, `abilityEvaluators.ts` per i 10 kit unici, `AIDrafter.ts`, `AIDeployer.ts`, `AITurnController.ts`).
- `src/ui/`: `MainMenuOverlay` con modali Codex/Controlli, `DraftOverlay` Master-Detail con `AthleteTurntablePreview`, `MatchHud` cyber-glass (banner dinamici, scheda atleta segmentata, barra azioni `1-6` con icone SVG e pill annullamento), `uiIcons.ts` e `WorldOverlays`.
