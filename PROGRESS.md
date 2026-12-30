# BloodOrbit — Roadmap & Stato Avanzamento (`PROGRESS.md`)

## Fase 1 — Core & Fondamenta 3D
- [x] Setup directory `~/Projects/bloodorbit`, verifica/sincronizzazione Git su `main`
- [x] Inizializzazione progetto Vite + TypeScript + Three.js (`three`, `@types/three`) e `.gitignore`
- [x] Creazione documentazione ancora (`SPEC.md` e `PROGRESS.md`)
- [x] Definizione contratti TypeScript condivisi in `src/types/game.ts`
- [x] Implementazione `SceneManager` (luci da stadio, accenti neon Ciano/Cremisi, ombre `PCFSoftShadowMap`, fog, `OrbitControls` fluidi + tasto `C`)
- [x] Implementazione `RaycasterManager` con test interattivo su piano 3D e verifica `npm run build`

## Fase 2 — Board 16×10, Verticalità & Pathfinding
- [x] Generazione mappa 16×10 con livelli di elevazione `0..3` e blocchi pilastro
- [x] Rendering 3D modulare di tile, bordi neon, endzone e 5 Zone Speciali (`Roller-Boost Pad`, `Warp Conduit`, `Jump Pad`, `Plasma Hazard`, `Arcane Nano-Node`)
- [x] Pathfinding tattico (BFS/A*) con vincoli di salto/dislivello, pilastri e costi Tackle Zone
- [x] Evidenziazione interattiva su griglia (hover, range movimento, anteprima percorso e bersagli)

## Fase 3 — Classi, Regole Sportive & Combattimento
- [x] Catalogo completo delle 6 Classi (`Cyber-Orc Enforcer`, `Neon-Elf Striker`, `Technomancer Weaver`, `Chrome-Dwarf Warden`, `Valkyrie Jet-Blitzer`, `Synth-Goblin Quarterback`) e pool di 10 atleti reclutabili (`src/entities/rosterPool.ts`)
- [x] Modelli 3D procedurali con silhouette dedicate per le 6 classi, 2 Bandiere Energetiche e animazioni tweening (`src/entities/UnitMeshFactory.ts`)
- [x] Meccaniche Blood Bowl: Tackle Zones, calcolo Dodge %, Knockdown, armatura, spinte/cadute e KO timer di 2 turni (`src/rules/tackleZones.ts`, `src/rules/combat.ts`)
- [x] Sistema abilità attive/passive con cooldown e risoluzione effetti su verticalità/spostamento (`src/rules/abilities.ts`)
- [x] Regole Cattura la Bandiera: raccolta automatica, drop su Knockdown, ritorno in base, passaggio/Handoff con scatter e segnatura (`src/rules/flagRules.ts`)

## Fase 4 — Loop Partita, Draft & Deployment
- [x] State machine completa (`DRAFT` -> `DEPLOYMENT` -> `PLAYER_TURN`/`AI_TURN` -> `ROUND_END` -> `MATCH_OVER`) in `src/state/MatchManager.ts`
- [x] Sistema Draft: budget 1000 Crediti, vincolo 4–6 atleti, validazione roster (`src/ui/DraftOverlay.ts`) e selettore IA preliminare (`src/ai/AIController.ts`)
- [x] Fase Deployment nella metà campo proprietaria con panchina interattiva e transizione a IGOUGO (`PLAYER_TURN` <-> `AI_TURN`, `src/ui/MatchHud.ts`)
- [x] Reset round al punto segnato (punteggio < 2) e proclamazione vincitore al meglio dei 3 punti (`MATCH_OVER` con riavvio al Draft)

## Fase 5 — Intelligenza Artificiale (IA)
- [x] Draft automatico bilanciato entro 1000 Crediti (`src/ai/AIDrafter.ts`) e Deployment tattico difensivo/offensivo (`src/ai/AIDeployer.ts`)
- [x] Valutazione priorità CTF (intercettazione portatore, conquista bandiera, copertura, passaggi) in `src/ai/AITurnController.ts`
- [x] Selezione ottimale con Utility Scoring di movimenti 3D, zone speciali, Knockdown, spinte da dislivelli/Plasma e abilità di classe con animazioni leggibili (~500ms)

## Fase 6 — HUD, Feedback Visivo & Polish
- [x] Interfaccia Draft, indicatore turno IGOUGO, punteggio Best of 3, stato Bandiere in tempo reale e log tattico categorizzato
- [x] Barra abilità stile Duelyst (scorciatoie `1-5`, tooltip e cooldown) e Scheda Atleta dettagliata stile Blood Bowl (ritratto SVG, HP, `MOV/FOR/AGI/ARM`, tooltip Passiva)
- [x] Feedback visivi 3D: indicatori HP/attivazione proiettati, freccia/tracciato 3D con badge `Dodge %`/dislivello/caduta e VFX particellari (`VfxManager`)
- [x] Rifinitura UX, audit anti-leak Three.js, `README.md` completo e verifica `npm run build`

## Fase 7 — Annullamento Azioni, Camera WASD & Roster 100% Unico
- [x] Annullamento completo delle modalità d'azione (`Muovi`, `Placca`, `Passa`, `Abilità`, `Scatto`) tramite toggle pulsante, `ESC`, tasto destro sul canvas 3D (senza menu contestuale) e switch diretto su altra azione o atleta pronto (`DEFAULT` neutro senza consumo risorse)
- [x] Panning fluido continuo camera con `W, A, S, D` proiettato sul piano `XZ` (traslazione sincronizzata di `camera.position` e `controls.target`, clamping morbido, disattivazione fuori vista 3D/input e `Reset Vista (C)` completo)
- [x] Differenziazione totale dei 10 atleti in `ROSTER_POOL`: 10 Abilità Attive uniche e 10 Tratti Passivi unici (`Phase Swap` + `Mag-Catcher`, `Mirage Decoy` + `Feather-Step`, `Photon Lance` + `Tailwind Aura`, `Seismic Stomp` + `Reactive Plating` oltre ai 6 kit originali)
- [x] Supporto completo in regole (`src/rules/`), IA (`src/ai/`), rendering 3D ologrammi esca (`src/entities/UnitMeshFactory.ts`), UI (`DraftOverlay`, `MatchHud`, `WorldOverlays`) e documentazione (`SPEC.md`, `PROGRESS.md`) + verifica `npm run build`

## Fase 8 — Illuminazione PBR, Sculture 3D Uniche & Anteprima Turntable
- [x] Fix illuminazione PBR in `src/core/SceneManager.ts` (`PMREMGenerator` + `RoomEnvironment`, `HemisphereLight` calibrata, Rim Lights direzionali fredda/calda) e correzione z-fighting tra blocchi elevati, Zone Speciali e overlay in `src/board/ArenaView.ts` e `src/board/specialZones.ts`
- [x] Sistema anatomico procedurale gerarchico (`pelvis -> torso -> head / leftArm / rightArm / dorsalRig + leftLeg / rightLeg`) con geometrie composte (`CapsuleGeometry`, `LatheGeometry`, `ExtrudeGeometry` smussate, `TubeGeometry`, `OctahedronGeometry`/`IcosahedronGeometry`) e 10 modelli 3D unici mappati per `athleteId` (`src/entities/sculptures/`)
- [x] Animazioni procedurali articolate in `src/entities/UnitMeshFactory.ts` (idle respirazione + oscillazione rig, corsa inclinata con braccia/gambe alternate, impatto/placcaggio, knockdown articolato e posa attivazione abilità)
- [x] Renderer riutilizzabile `AthleteTurntablePreview` (`src/ui/AthleteTurntablePreview.ts`) integrato nelle card Draft (`DraftOverlay`) e nella Scheda Atleta (`MatchHud`) con pool WebGL condiviso anti-leak e `dispose()` pulito + verifica `npm run build`

## Fase 9 — Sistema VFX 3D, Floating Combat Text & 10 Effetti Firma
- [x] Architettura `src/vfx/` (`VFXManager.ts`, `vfxPrimitives.ts`, `signatureEffects.ts`, `index.ts`) con mesh additive (`AdditiveBlending`), sistemi particellari `THREE.Points` con glow procedurale, onde d'urto con easing, pool fisso di 6 `PointLight` dinamiche (zero shader recompile spikes), `dispose()` automatico e Floating Combat Text proiettati in spazio 3D
- [x] Micro camera-shake smorzato in `src/core/SceneManager.ts` (senza drift di `OrbitControls`) e payload arricchiti degli eventi animazione (`damageDealt`, `knockedDown`, `triggeredKO`, `fallDistance`, `plasmaDamage`, `isSprint`, `succeededDodgeCount`, `failedDodge`, `tectonicMode`, `isMagCannon`, `isIntercept`) in `src/state/MatchManager.ts`
- [x] VFX distinti per azioni principali: increspature esagonali + scia + scintille caduta (`Muovi`), burst propulsori + speed-lines + 2 afterimage fantasma (`Scatto +2 MOV`), anello d'urto direzionale + scintille + nube elettrica (`Placca & Knockback`), scia parabolica con anelli guida + colonna raccolta + onda da stadio (`Bandiere & Punto`)
- [x] 10 VFX firma unici mappati agli ID reali di `rosterPool.ts`: `hydraulic_slam`, `seismic_stomp`, `blink_skate`, `mirage_decoy`, `tectonic_holo_block`, `gravity_grapple`, `sky_dive_tackle`, `photon_lance`, `mag_cannon_pass`, `phase_swap`
- [x] Coordinamento tempistica (`Promise` / callback `onImpact` + `whenIdle()`) tra `VFXManager`, `MatchManager`, `AITurnController` e `main.ts` + stili CSS Floating Combat Text e verifica `npm run build`

## Fase 10 — Menu Iniziale Animato, Redesign Draft Master-Detail & HUD Cyber-Glass
- [x] Nuova fase `MAIN_MENU` come stato iniziale in `src/types/game.ts` e `MatchManager` (`startDraft()`, `returnToMainMenu()`) + orbita camera cinematografica automatica (`SceneManager.setMenuOrbitMode`) e diorama 3D vivo in `src/main.ts` (atleti in posa, bandiere attive, particelle neon fluttuanti)
- [x] `MainMenuOverlay` (`src/ui/MainMenuOverlay.ts`) con logo **BLOODORBIT**, pulsanti **Gioca Partita**, **Codex Atleti & Regole** (tab Regole/Verticalità, Zone Speciali, Galleria 10 Atleti) e **Controlli** (`WASD`, mouse, `1-6`, `G`, `C`, `ESC`, `Spazio`)
- [x] Redesign completo `DraftOverlay` (`src/ui/DraftOverlay.ts`) in layout Master-Detail a 3 colonne: lista compatta con micro-barre e filtri ruolo, Ispettore 3D live (`AthleteTurntablePreview`) con barre comparative e kit unico, Dock Squadra a 6 slot (4 obbligatori + 2 opzionali) e bilanciamento sinergia (*Mobilità, Impatto, Controllo, Supporto*)
- [x] Modernizzazione `MatchHud` (`src/ui/MatchHud.ts`) e design system cyber-glass in `src/style.css` (`backdrop-filter: blur(12px)`, angoli smussati, icone SVG `src/ui/uiIcons.ts`, barra HP segmentata, emblema ruolo, bordo pulsante azione attiva, pill `[ESC / Tasto DX] Annulla Azione`, banner dinamici turno/punto e pulsante **Menu Principale**) + verifica `npm run build`

## Fase 11 — Post-Processing HDR, Micro-Texture PBR, Anatomia Scolpita & Stadio Orbitale
- [x] Pipeline cinematografica `EffectComposer` (`RenderPass` -> `UnrealBloomPass` selettivo -> MSAA `samples: 4` `HalfFloatType` su WebGL2 con fallback `SMAAPass` -> `OutputPass` con `ACESFilmicToneMapping`) integrata e calibrata sia in `src/core/SceneManager.ts` (threshold `1.12`, strength `0.30`, radius `0.38`) sia in `src/ui/AthleteTurntablePreview.ts` (threshold `1.24`, strength `0.22`/`0.16`)
- [x] Generatore cachato di micro-texture PBR procedurali in `src/entities/ProceduralTextures.ts` (`Armor Plate`, `Carbon / Cyber-Weave`, `Brushed Metal`, `Arcane Circuit`, `Arena Deck Plate`, `contactShadow`, `runeRingAlpha`, `beamGradient`, `studioBackdrop`, `particleGlow`) riutilizzate tra modelli, arena e stadio + `disposeProceduralTextures()` in HMR cleanup
- [x] Rifacimento anatomico multi-snodo hero-scale dei 10 atleti (`src/entities/sculptures/` + `MeshPhysicalMaterial` differenziati): arti rastremati via `SplineCurve` + `LatheGeometry` (`coscia -> ginocchiera -> schiniere -> stivale`, `spallaccio stratificato -> braccio -> gomitiera -> guanto -> impugnatura`), busto a V con falde/tasset laterali, elmi scolpiti con paraguance e visori incassati, corna segmentate e stance asimmetriche uniche
- [x] Ombra di contatto radiale morbida, basetta olografica direzionale con tacche runiche rotanti, auto-grounding preciso degli stivali/pattini (`y = 0.008`) e animazioni multi-snodo dinamiche in `src/entities/UnitMeshFactory.ts` (oltre a fix degli ID diorama `enforcer_vexx_gore` e `qb_mox_sprocket` in `src/main.ts`)
- [x] Studio backdrop ciclorama full-width in `AthleteTurntablePreview` e `DraftOverlay` con piedistallo meccanico-olografico in ossidiana-titanio, anello runico rotante, tacche orbitali e luci fotografiche calibrate (zero glare sui metalli)
- [x] Cornice architettonica "Stadio Orbitale" non cliccabile in `src/board/ArenaView.ts` (tralicci inclinati, anello culla, reattore pulsante, gradinate e archi Endzone, 4 piloni riflettori con fasci volumetrici additivi, barriere olografiche basse, detriti e bokeh orbitali), tessere `h=0..3` smussate con fessure emissive, pilastri ottagonali con rune verticali, Zone Speciali potenziate (`src/board/specialZones.ts`), cache risorse condivise su `refreshBoard()`, verifica visiva browser e `npm run build`

## Fase 12 — GUI Tattica Professionale Cyber-Arcana, Icone SVG Custom & HUD Pro
- [x] Triade tipografica Google Fonts in `index.html` (`Chakra Petch` Display/Titoli/Callsign, `Plus Jakarta Sans` UI, `JetBrains Mono` `tabular-nums` per statistiche/dadi/crediti) e riscrittura completa del design system in `src/style.css` con contenitori HUD sfaccettati (`clip-path: polygon(...)` asimmetrici 45°), cornici doppie con corner brackets SVG luminosi, sfondo dark-glass stratificato con texture esagonale/scanline a bassa opacità e scrollbar custom
- [x] Nuova libreria vettoriale multi-tracciato `src/ui/icons.ts` (con re-export retro-compatibile in `src/ui/uiIcons.ts` e `src/ui/index.ts`): 6 Emblemi Araldici Cyber-Fantasy, 10 Icone Abilità Uniche (una silhouette per ciascuna abilità attiva di `ROSTER_POOL`), icone core/stato (`MOVE`, `BLOCK`, `PASS`, `SPRINT`, `FINISH`, `CANCEL`, `FLAG_BASE`/`CARRIED`/`DROPPED`, `ELEVATION`, `SHIELD_ARM`, `DODGE_DIE`, `KO`, `KD`, ecc.), Mirino Orbitale del logo e Corner Brackets SVG — eliminati i simboli Unicode generici dall'interfaccia
- [x] Redesign scenografico di `MainMenuOverlay`: vignettatura cinematografica, frame telemetrico live, wordmark **BLOODORBIT** metallico/olografico con Mirino Orbitale SVG rotante e linea divisoria energetica, voci di menu a "lama" tattica angolata con scorrimento/sheen hover e scorciatoie `ENTER` / `C` / `K`
- [x] Upgrade `DraftOverlay`: card roster in stile "carta atleta da collezione" (banda colore ruolo, emblema SVG in filigrana, gerarchia Callsign/Nome, pill costo tagliata a diamante, icone SVG accanto ad Attiva e Passiva), viewport 3D con mirino telemetrico discreto (`SEC-XX // HOLO-BAY`, classe di peso, `ResizeObserver`), celle statistiche tattiche segmentate angolate e preview dinamica fantasma/pulsante (`+N` / `-N`) sulle barre "Bilanciamento Squadra" al passaggio del mouse su atleti non reclutati
- [x] Upgrade `MatchHud` e `WorldOverlays`: top scoreboard broadcast con gemme energetiche Best-of-3 e indicatori bandiera simmetrici, Cockpit Atleta sfaccettato con barra HP a tacche e flash danno, Action Dock console tattica con icone SVG grandi (abilità unica sul tasto `4`), overlay radiale conic-gradient per i turni di Cooldown, stato "Azione Armata" con prompt `[ESC / DX]` e targhette 3D compatte con barra HP a tacche, flash danno, indicatore diamante Pronto/Attivato, badge quota `h1/h2/h3`, Bandiera animata sul Portatore e pass anti-sovrapposizione screen-space
- [x] Verifica reattività desktop (`1280×720`, `1920×1080`, `2560×1440`) nel browser con zero errori console e zero sovrapposizioni HUD/nameplate + verifica `npm run build`

## Fase 13 — Stabilità, Regole Pure & Anti-Race Condition (Sessione 1)
- [x] Estratti `isStraightLine()` e `hasClearStraightPath()` in `src/rules/helpers.ts` (rimossa copia duplicata in `src/ai/AITurnController.ts`)
- [x] Estratti `previewPush()` puro e `isBlockedByHeavyChassis()` in `src/rules/combat.ts`: riusati in `pushUnit()`, `previewBlock()`, `resolveBlock()`, `gravity_grapple` e al posto di `simulatePushOutcome()` in `src/ai/AITurnController.ts`
- [x] Fix `src/rules/abilities.ts`: rivalidazione dislivello `<= 1` in `hydraulic_slam`, ID deterministico con contatore progressivo per `mirage_decoy`, uso di `getFallImpactDamage()` in `gravity_grapple`, rimozione dead code `MagCannonMode` e arricchimento di `AbilityStruckTarget`, `AbilityExecutionResult` (`reflectedDamage`) e `TurnEndSummary` (`arcaneNodeEvents`)
- [x] Fix `src/rules/flagRules.ts`: `findScatterTile()` esclude caselle con `MirageDecoy` e `triggerMagCatcherOnDroppedFlags()` controlla parità di elevazione con la bandiera caduta
- [x] Fix `src/state/MatchManager.ts`: rimosso diffing snapshot/stima plasma in `useAbility()`, emissione `ABILITY_CAST` prima di `BOARD_CHANGED` (con quota pre-mutazione), nuovo evento `ARCANE_NODE_TRIGGERED` con VFX/FCT `+HP / -CD` in `src/main.ts` e reset `tectonicMode = 'RAISE'` / `temporaryBarriers = []` in `returnToMainMenu()`, `restartMatch()`, `startRound()` e `proceedToNextRound()`
- [x] Disaccoppiamento completo di `src/rules/` da Three.js (`src/board/worldCoords.ts`, `src/board/specialZoneLogic.ts`, import diretti ai moduli puri di `src/board/` e `src/entities/rosterPool.ts`) + rimozione shim inutilizzati `src/ui/uiIcons.ts` e `src/core/VfxManager.ts`
- [x] Anti-race condition: `runToken` e cancellazione `delayTimerId` in `AITurnController` (più guardia `aiRunSeq` in `main.ts`), pulizia timer fallback e `idleWaiters` in `VFXManager.whenIdle()`, tracking/cancellazione timer `Mag-Cannon Pass` e RAF `waitForAnimationsIdle()` in `main.ts`
- [x] Canali tween separati (`'pose' | 'move'`) con cancellazione tween rivali in `src/entities/UnitMeshFactory.ts`, refcount animazioni in `main.ts` (incluso `playAbilityCast()`), e listener `webglcontextlost`/`webglcontextrestored` rimossi in `dispose()` in `src/core/SceneManager.ts` e `src/ui/AthleteTurntablePreview.ts`
- [x] Verifica statica (0 import circolari, 0 dipendenze Three.js in `src/rules/`, 0 `as any`, 0 `Date.now`, timer/listener puliti) e `npm run build` (`tsc && vite build`) con 0 errori

## Fase 14 — Performance Three.js, InstancedMesh & Anti-Thrashing (Sessione 2)
- [x] Deduplica hover end-to-end: `RaycasterManager.evaluateHover()` salta `emitHover()` quando `object` e `instanceId` non cambiano; `src/main.ts` deduplica su `GridCoord` prima di aggiornare `ArenaView.setHoveredCoord()`, `MatchHud.setHoveredCoord()` e `setPathPreview()`
- [x] Hitbox cilindrica invisibile dedicata (`userData.pickProxy = true`, `colorWrite: false`, `depthWrite: false`) su ogni atleta in `src/entities/UnitMeshFactory.ts`, registrata in `refreshRaycastTargets()` al posto dell'intero rig multi-snodo
- [x] Estratti `src/board/StadiumFrame.ts` (cornice Stadio Orbitale) e `src/board/ArenaOverlays.ts` (highlight tattici, `pathPreview`, `losPreview`, `hoverIndicator`), snellendo `src/board/ArenaView.ts` a orchestratore
- [x] Adozione estesa di `THREE.InstancedMesh` con `instanceId -> GridCoord` in `resolveHitCoord()` (`h=0..3` base/body/seam/cap/rune), `StadiumFrame.ts` (12 tralicci, 24 gradinate, 24 strisce luci, 12 collari piloni, 10 montanti barriere, 28 detriti orbitali) e `ArenaOverlays.ts` (fill highlight pre-allocati + bordi `LineSegments` batched, eliminati tutti i `.clone()` in `rebuildHighlightMeshes()`)
- [x] Risorse condivise in `sharedGeometries`/`sharedMaterials` (con `InstancedMesh.dispose()` su `refreshBoard()` senza toccare gli asset condivisi) e `setPathPreview()` completamente riutilizzato (`LineSegments` vertexColors + `InstancedMesh` nodi con `instanceColor` pre-inizializzato + nodo/freccia finale)
- [x] `src/vfx/vfxPrimitives.ts`: riusata `getProceduralTextures().particleGlow` al posto di `createGlowTexture()` (rimossa doppia `CanvasTexture` e relativo dispose), aggiunto pool DOM (`MAX_FCT_POOL_SIZE = 48`) e `ResizeObserver` in `FloatingCombatTextLayer`
- [x] `src/ui/WorldOverlays.ts`: cachate `viewportWidth`/`viewportHeight` con `ResizeObserver` sul container, cachate dimensioni stimate (`cachedWidth`/`cachedHeight`) aggiornate solo al cambio di HP/bandiera/quota e sostituito reflow forzato `void chip.el.offsetWidth` con toggle classe via `requestAnimationFrame`
- [x] Riduzione stimata draw call statiche (tile/blocchi/rune/stadio/highlight) da ~450+ a ~35 draw call in steady-state mantenendo intatti bloom HDR, `polygonOffset`, toggle griglia (`G`) e `dispose()` completo; verifica `npm run build` (`tsc && vite build`) con 0 errori

## Fase 15 — UX Tattica Pre-Azione, Anteprime & Update DOM Mirati (Sessione 3)
- [x] Contratti puri di anteprima in `src/rules/abilities.ts`: filtro opzionale `tectonicMode` in `getAbilityValidTargets()` (`RAISE` esclude `elevation === 3`, `LOWER` esclude `elevation === 0`, `BARRIER` esclude `specialZone !== null`, allineato anche in `executeAbility()`), passaggio di `this.tectonicMode` da `MatchManager.getValidAbilityTargetsForUnit()` e nuovo helper puro `previewAbility()` con copertura completa di tutte le 10 abilità uniche (`hydraulic_slam`, `seismic_stomp`, `blink_skate`, `mirage_decoy`, `tectonic_holo_block`, `gravity_grapple`, `sky_dive_tackle`, `photon_lance`, `mag_cannon_pass`, `phase_swap`)
- [x] Overlays 3D pre-azione pre-allocati in `src/board/ArenaOverlays.ts` e proxy in `src/board/ArenaView.ts`: categoria `TACKLE_ZONE`, `displacementPreviewGroup` (`InstancedMesh` + `LineSegments` fino a 8 frecce/landing simultanei per spinte, pull, balzi, `Heavy Chassis`, caduta, Plasma e KO) e `tectonicPreviewGroup` (blocco/barriera olografica per `+1`/`-1`/`BARRIER`)
- [x] Leggibilità pre-azione in `src/main.ts`, `src/ui/WorldOverlays.ts` e `src/ui/MatchHud.ts`: `Schivata %` allineata via `evaluatePathDodgeProfile()` sul percorso A* effettivo (rimossa discrepanza single-step), anteprime `BLOCK` complete (danno totale, KO!, caduta, Plasma, impatto, `Heavy Chassis`, `Reactive Plating`), `setLineOfSightPreview()` attivo su `PASS`, `mag_cannon_pass`, `gravity_grapple`, `photon_lance` e `phase_swap`, e toggle overlay `Tackle Zones (T)` senza conflitti con `WASD/C/G/1-6/ESC/Spazio`
- [x] Update DOM mirati e pulizia UI: refactoring di `DraftOverlay.ts` a shell persistente + update mirati (zero smontaggio di `previewHost`, `ResizeObserver` e `AthleteTurntablePreview` su recluta/rimuovi/filtri), conservazione `scrollTop` di `.tactical-log` in `MatchHud.ts`, feedback visivo discreto (`is-cd-denied` + toast `#hud-cd-toast`) quando si preme `4` in cooldown, centralizzazione di `splitAthleteName()` e type guard esplicite (`isActionCommandMode`, `isTectonicMode`, `isDraftRoleFilter`, `isCodexTab`) in `src/ui/formatters.ts`
- [x] Verifica logica su tutti i 4 casi (`MOVE`/Dodge, `BLOCK`/Plasma/KO, `ABILITY` su tutte le 10 abilità uniche incluse `hydraulic_slam`/`tectonic_holo_block`/`photon_lance`/`sky_dive_tackle`, `PASS`/LoS) e `npm run build` (`tsc && vite build`) con 0 errori
