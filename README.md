# BloodOrbit

**BloodOrbit** è un gioco sportivo tattico a turni 3D (*WebGL / Three.js + TypeScript*) single-player (**Player vs IA**) ambientato in una **cyber-arena ibrida Fantasy/Cyberpunk**. Unisce la verticalità a blocchi di *Santorini*, la leggibilità tattica di *Duelyst*, la gestione roster/Tackle Zones di *Blood Bowl* e l'energia ad alta tensione di *Rollerball*.

---

## Avvio Rapido (Vite)

```bash
# 1. Installa le dipendenze
npm install

# 2. Avvia il server di sviluppo Vite
npm run dev

# 3. Compilazione TypeScript + bundle di produzione
npm run build

# 4. Anteprima della build di produzione
npm run preview
```

---

## Controlli Camera & Tastiera

### Camera 3D (`OrbitControls`)
- **Click Sinistro + Trascina**: Ruota la camera 360° attorno all'arena.
- **Click Destro + Trascina**: Pan orizzontale sul piano di gioco (oppure click destro singolo per annullare l'azione in attesa).
- **Rotellina Mouse**: Zoom in / out.
- **`W / A / S / D`**: Panning fluido sul piano orizzontale relativo alla camera.
- **`C`** *(o pulsante Reset Vista)*: Ripristina la camera tattica predefinita con transizione fluida.
- **`G`** *(o pulsante Griglia)*: Attiva/disattiva la griglia tattica sopra i blocchi 3D.

### Azioni di Gioco (`PLAYER_TURN`)
- **Click su un atleta alleato**: Seleziona l'unità.
- **Click su casella evidenziata**: Esegue l'azione attiva (Movimento, Placcaggio, Passaggio o Abilità).
- **`1`**: Modalità **Muovi** (caselle valide in Ciano/Blu, Balzi in Verde, Warp in Viola, Cadute in Ambra).
- **`2`**: Modalità **Placca** (bersagli adiacenti in Rosso).
- **`3`**: Modalità **Passa Bandiera** (ricevitori alleati in Oro).
- **`4`**: Modalità **Abilità Attiva** (bersagli in Arancione/Ambra).
- **`5`**: **Fine Attivazione** dell'unità corrente (oppure **Rialzati** da Knockdown).
- **`6` / `+`**: Modalità **Scatto (+2 MOV)** consumando l'azione del turno.
- **`ESC` / Tasto Destro**: Annulla l'azione selezionata riportando l'unità in stato neutro.
- **`Spazio`**: **Termina Turno** e passa l'iniziativa all'IA.

---

## Regole di Gioco — Cattura la Bandiera (Best of 3)

La partita si disputa su un'arena **16 × 10** al meglio dei **3 punti** (vince chi raggiunge per primo **2 punti**).

0. **Menu Iniziale (`MAIN_MENU`)**: Sfondo 3D vivo dell'arena con telecamera in orbita automatica, atleti in posa e particelle neon; accesso rapido a **Gioca Partita**, **Codex Atleti & Regole** e **Controlli**.
1. **Draft (`1000 Crediti`)**: Schermata Master-Detail con lista compatta e filtri per ruolo, **Ispettore 3D Turntable** live (`AthleteTurntablePreview`), barre comparative e Dock Squadra a 6 slot con indicatore di sinergia per reclutare da **4 a 6 atleti**.
2. **Schieramento (`Deployment`)**: Posiziona i tuoi atleti nella metà campo sinistra (caselle blu).
3. **Turni Alternati (`IGOUGO`)**: Nel proprio turno ogni squadra attiva tutti i propri atleti non KO; ciascuno dispone di **1 Movimento** + **1 Azione** (*Placcaggio*, *Abilità*, *Passaggio Bandiera* o *Scatto +2 MOV*).
4. **Bandiera**:
   - Entra sulla bandiera avversaria (a base o a terra) per raccoglierla automaticamente.
   - Se il portatore subisce **Knockdown** o **KO**, la bandiera cade sulla sua casella (`A Terra`).
   - Segni **1 punto** portando la bandiera avversaria nella tua **Goal Zone** mentre la tua bandiera è sicura in base.
   - Dopo ogni punto, HP, cooldown, KO e bandiere vengono ripristinati per il round successivo.

### Combattimento, Tackle Zones & Verticalità
- **Tackle Zones & Schivata (`Dodge %`)**: Allontanarsi da un nemico attivo adiacente allo stesso livello di elevazione richiede un tiro **Schivata %** basato su `AGI` (penalità per marcatori multipli o ingresso in altre Tackle Zones). Il fallimento causa **Knockdown** e perdita della bandiera.
- **Altezze (`h = 0..3`) & Pilastri**:
  - Salire di `+1` livello costa `+1 MOV` extra; salite di `+2` o più richiedono abilità o Jump Pad.
  - Scendere di `2+` livelli infligge danno da caduta (**2 DMG** per 2 livelli, **4 DMG** per 3 livelli) con rischio di Knockdown.
  - **High Ground**: Attaccare da una quota superiore conferisce vantaggio nei placcaggi e nei danni.
  - I **Pilastri** sono blocchi invalicabili che bloccano movimento, passaggi e Linea di Vista.

---

## Le 5 Zone Speciali

| Zona | Effetto |
| :--- | :--- |
| **Roller-Boost Pad** | Conferisce **+2 MOV** alla prima attivazione sul pad nel turno. |
| **Warp Conduit** | Portale accoppiato: teletrasporta istantaneamente l'atleta sulla casella gemella. |
| **Jump Pad Gravitazionale** | Catapulta l'atleta fino a **3 caselle** superando dislivelli fino a `+2`. |
| **Plasma Hazard** | Griglia instabile che infligge **3 danni diretti** a chi vi entra o vi viene spinto. |
| **Arcane Nano-Node** | Rigenera **+2 HP** e riduce di **1 turno** i cooldown a fine turno. |

---

## Guida alle 6 Classi

1. **Cyber-Orc Enforcer** *(Blocker / Tank)*
   - **Attiva — Hydraulic Slam** (`CD 2`, Raggio `1`): Colpo potenziato con danno elevato, spinta di 2 caselle e Knockdown.
   - **Passiva — Heavy Chassis**: Immune alle spinte provenienti da unità con `FOR` inferiore.
2. **Neon-Elf Striker** *(Runner / Carrier)*
   - **Attiva — Blink-Skate** (`CD 2`, Raggio `3`): Scatto olografico su cella libera che ignora le Tackle Zones e scala fino a `+2` livelli.
   - **Passiva — Slipstream**: `+12%` alla Schivata e nessuna penalità di trasporto bandiera.
3. **Technomancer Weaver** *(Controller / Support)*
   - **Attiva — Tectonic Holo-Block** (`CD 2`, Raggio `3`): Alza (`+1`), abbassa (`-1`) una casella o erige una barriera olografica per 2 turni.
   - **Passiva — Data-Link**: `+15%` precisione nei passaggi agli alleati entro 2 caselle.
4. **Chrome-Dwarf Warden** *(Defender / Anchor)*
   - **Attiva — Gravity Grapple** (`CD 2`, Raggio `4`): Arpione in linea retta che trascina un nemico adiacente al Warden.
   - **Passiva — Lockdown Zone**: `-25%` alla Schivata dei nemici adiacenti allo stesso livello.
5. **Valkyrie Jet-Blitzer** *(Blitzer / Interceptor)*
   - **Attiva — Sky-Dive Tackle** (`CD 3`, Raggio `3`): Balzo jet da qualsiasi quota con danno, Knockdown e caduta forzata della bandiera.
   - **Passiva — Aerial Superiority**: `+2` danni extra quando attacca da posizione **High Ground**.
6. **Synth-Goblin Quarterback** *(Thrower / Playmaker)*
   - **Attiva — Mag-Cannon Pass** (`CD 2`, Raggio `7`/`3`): Lancio lungo della bandiera senza penalità distanza (7 caselle) o scambio posizione con alleato (3 caselle).
   - **Passiva — Scavenger**: Raccogliere una bandiera a terra non consuma `MOV` extra.
