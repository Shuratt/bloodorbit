import { ARENA_PRESETS, ARENA_PRESET_ORDER, SPECIAL_ZONE_SPECS } from '../board';
import { CLASS_DEFINITIONS, ROSTER_POOL } from '../entities';
import { OVERDRIVE_TURN_THRESHOLD } from '../rules';
import type { MatchManager } from '../state';
import { type CodexTabId, isCodexTab, splitAthleteName } from './formatters';
import {
  escapeHtml,
  getAbilityIconSvg,
  getActionIconSvg,
  getCornerBracketsSvg,
  getOrbitalCrosshairSvg,
  getRoleEmblemSvg,
  hexToCss,
} from './icons';

type ActiveModal = 'NONE' | 'CODEX' | 'CONTROLS';

/**
 * Menu Principale scenografico (`MAIN_MENU`) sovrapposto all'arena 3D viva:
 * - Vignettatura cinematografica morbida e corner reticle telemetrici
 * - Wordmark BLOODORBIT metallico/olografico con Mirino Orbitale SVG integrato
 * - Voci di menu come "lame" tattiche angolate con indicatore luminoso e shortcut
 * - Modali Codex e Controlli in stile HUD cyber-arcano sfaccettato
 */
export class MainMenuOverlay {
  private readonly root: HTMLElement;
  private readonly manager: MatchManager;
  private readonly onToggleMute: (() => void) | null;
  private muted = false;
  private activeModal: ActiveModal = 'NONE';
  private activeCodexTab: CodexTabId = 'RULES';

  constructor(
    container: HTMLElement,
    manager: MatchManager,
    options?: { onToggleMute?: () => void; initialMuted?: boolean },
  ) {
    this.manager = manager;
    this.onToggleMute = options?.onToggleMute ?? null;
    this.muted = options?.initialMuted ?? false;
    this.root = document.createElement('div');
    this.root.className = 'main-menu-overlay';
    container.appendChild(this.root);

    this.root.addEventListener('click', this.handleClick);
    window.addEventListener('keydown', this.handleKeyDown);
    this.render();
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    const btn = this.root.querySelector<HTMLElement>('[data-menu-action="toggle-mute"]');
    if (!btn) return;
    btn.classList.toggle('is-muted', muted);
    btn.setAttribute('aria-pressed', String(muted));
    btn.title = muted ? 'Riattiva Audio (M)' : 'Silenzia Audio (M)';
    btn.innerHTML = `${getActionIconSvg(muted ? 'AUDIO_OFF' : 'AUDIO_ON', 15)}<span>${muted ? 'MUTO' : 'AUDIO'}</span><kbd>M</kbd>`;
  }

  public render(): void {
    const state = this.manager.getState();
    const isVisible = state.phase === 'MAIN_MENU';
    this.root.style.display = isVisible ? 'flex' : 'none';
    if (!isVisible) {
      this.activeModal = 'NONE';
      return;
    }

    const modalHtml =
      this.activeModal === 'CODEX'
        ? this.renderCodexModal()
        : this.activeModal === 'CONTROLS'
          ? this.renderControlsModal()
          : '';

    this.root.innerHTML = `
      <div class="menu-vignette" aria-hidden="true"></div>
      <div class="menu-scanlines" aria-hidden="true"></div>

      <div class="menu-telemetry-frame" aria-hidden="true">
        <div class="menu-telemetry menu-telemetry--tr">
          <span class="menu-telemetry__dot"></span>
          <span>ARENA LINK // LIVE FEED 16×10</span>
        </div>
        <div class="menu-telemetry menu-telemetry--br">
          <span>ORBITAL SECTOR 09 · BEST-OF-3</span>
        </div>
      </div>

      ${
        this.onToggleMute
          ? `<button type="button" class="menu-mute-btn ${this.muted ? 'is-muted' : ''}" data-menu-action="toggle-mute" aria-pressed="${this.muted}" title="${this.muted ? 'Riattiva Audio (M)' : 'Silenzia Audio (M)'}">${getActionIconSvg(this.muted ? 'AUDIO_OFF' : 'AUDIO_ON', 15)}<span>${this.muted ? 'MUTO' : 'AUDIO'}</span><kbd>M</kbd></button>`
          : ''
      }

      <div class="menu-stage">
        <div class="menu-hero">
          <div class="menu-eyebrow">
            <span class="menu-eyebrow__glyph">${getActionIconSvg('ORBIT', 14)}</span>
            <span class="menu-eyebrow__text">SEASON 09</span>
            <span class="menu-eyebrow__sep"></span>
            <span class="menu-eyebrow__league">CYBER-ARENA LEAGUE</span>
          </div>

          <div class="menu-logo-lockup">
            <div class="menu-logo-row">
              <h1 class="menu-logo" aria-label="BloodOrbit">
                <span class="menu-logo__blood">BLOOD</span><span class="menu-logo__orbit">ORBIT</span>
              </h1>
              <div class="menu-logo-reticle-wrap" aria-hidden="true">
                ${getOrbitalCrosshairSvg(58)}
              </div>
            </div>
            <div class="menu-logo-divider" aria-hidden="true">
              <span class="menu-logo-divider__line"></span>
              <span class="menu-logo-divider__gem"></span>
              <span class="menu-logo-divider__line menu-logo-divider__line--dim"></span>
            </div>
            <p class="menu-subtitle">Tactical Cyber-Fantasy Arena</p>
          </div>

          <nav class="menu-actions" aria-label="Menu Principale">
            <button type="button" class="menu-btn menu-btn--primary" data-menu-action="play">
              <span class="menu-btn__bar" aria-hidden="true"></span>
              <span class="menu-btn__icon">${getActionIconSvg('SPRINT', 19)}</span>
              <span class="menu-btn__text">
                <strong>Gioca Partita</strong>
                <small>Avvia il Draft · 1000 CR</small>
              </span>
              <span class="menu-btn__key">ENTER</span>
              <span class="menu-btn__arrow">${getActionIconSvg('ARROW_RIGHT', 16)}</span>
            </button>

            <button type="button" class="menu-btn" data-menu-action="codex">
              <span class="menu-btn__bar" aria-hidden="true"></span>
              <span class="menu-btn__icon">${getActionIconSvg('BOOK', 18)}</span>
              <span class="menu-btn__text">
                <strong>Codex Atleti &amp; Regole</strong>
                <small>6 Classi · 10 Kit Unici · 5 Zone</small>
              </span>
              <span class="menu-btn__key">C</span>
              <span class="menu-btn__arrow">${getActionIconSvg('ARROW_RIGHT', 15)}</span>
            </button>

            <button type="button" class="menu-btn" data-menu-action="controls">
              <span class="menu-btn__bar" aria-hidden="true"></span>
              <span class="menu-btn__icon">${getActionIconSvg('CONTROLS', 18)}</span>
              <span class="menu-btn__text">
                <strong>Controlli</strong>
                <small>Camera 3D · Scorciatoie Tattiche</small>
              </span>
              <span class="menu-btn__key">K</span>
              <span class="menu-btn__arrow">${getActionIconSvg('ARROW_RIGHT', 15)}</span>
            </button>
          </nav>

          <div class="menu-badges">
            <span>${getActionIconSvg('FLAG_BASE', 12)} CTF · Best of 3</span>
            <span>${getActionIconSvg('ELEVATION', 12)} Arena 16×10 · Quota 0–3</span>
            <span>${getActionIconSvg('ABILITY', 12)} 10 Atleti Unici</span>
          </div>
        </div>
      </div>

      ${modalHtml}
    `;
  }

  private renderCodexModal(): string {
    let tabBody = '';

    if (this.activeCodexTab === 'RULES') {
      tabBody = `
        <div class="codex-grid-2">
          <article class="codex-card hud-framed">
            ${getCornerBracketsSvg()}
            <h3>${getActionIconSvg('FLAG_CARRIED', 15)} Obiettivo — Cattura la Bandiera</h3>
            <p>Sfida tattica a turni <strong>IGOUGO</strong> al meglio dei 3 punti (vince chi arriva per primo a <strong>2 punti</strong>). Conquista la bandiera avversaria e portala nella tua Goal Zone mentre la tua è sicura in base.</p>
            <ul class="codex-list">
              <li>Se il portatore subisce <strong>Knockdown</strong> o <strong>KO</strong>, la bandiera cade a terra.</li>
              <li>Un difensore può recuperarla riportandola istantaneamente al piedistallo.</li>
              <li>I passaggi e gli Handoff permettono contropiedi rapidi tra alleati.</li>
            </ul>
          </article>

          <article class="codex-card hud-framed">
            ${getCornerBracketsSvg()}
            <h3>${getActionIconSvg('ELEVATION', 15)} Verticalità &amp; Combattimento</h3>
            <p>L’arena <strong>16×10</strong> si sviluppa su 4 livelli di elevazione (<code>h = 0..3</code>) più pilastri invalicabili.</p>
            <ul class="codex-list">
              <li><strong>Salita +1</strong>: percorribile normalmente (con costo extra <code>+1 MOV</code> salvo <em>Feather-Step</em>).</li>
              <li><strong>High Ground</strong>: bonus offensivo e controllo visuale sulle corsie inferiori.</li>
              <li><strong>Tackle Zones</strong>: sganciarsi da un nemico adiacente richiede un test di <strong>Schivata %</strong> basato su <code>AGI</code>.</li>
              <li><strong>Knockdown &amp; KO</strong>: spinte giù dai dislivelli o su Plasma infliggono danni extra.</li>
            </ul>
          </article>

          <article class="codex-card hud-framed">
            ${getCornerBracketsSvg()}
            <h3>${getActionIconSvg('GRID', 15)} 3 Arene Simmetriche (Best of 3)</h3>
            <p>Ogni round del Best of 3 ruota automaticamente un’arena <strong>16×10</strong> simmetrica a 180°:</p>
            <ul class="codex-list codex-arenas-list">
              ${ARENA_PRESET_ORDER.map((id, idx) => {
                const preset = ARENA_PRESETS[id];
                return `<li><strong>R${idx + 1} · ${escapeHtml(preset.name)}</strong>: ${escapeHtml(preset.description)}</li>`;
              }).join('')}
            </ul>
          </article>

          <article class="codex-card hud-framed">
            ${getCornerBracketsSvg()}
            <h3>${getActionIconSvg('PLASMA', 15)} Arena Overdrive (Anti-Stallo)</h3>
            <p>Se un round si protrae fino al <strong>Turno ${OVERDRIVE_TURN_THRESHOLD}</strong>, l’arena entra automaticamente in modalità <strong>Overdrive</strong> per forzare scontri risolutivi:</p>
            <ul class="codex-list">
              <li><strong>+1 Danno Plasma</strong>: le caselle <em>Plasma Hazard</em> infliggono <code>4</code> danni diretti invece di <code>3</code>.</li>
              <li><strong>+1 MOV Portatore</strong>: qualsiasi atleta che trasporta la bandiera ottiene movimento bonus.</li>
              <li><strong>-1 ARM Effettiva</strong>: tutte le armature calano di 1 punto (minimo <code>0</code>) fino alla fine del round.</li>
            </ul>
          </article>

          <article class="codex-card codex-card--wide hud-framed">
            ${getCornerBracketsSvg()}
            <h3>${getActionIconSvg('ORBIT', 15)} Flusso di Partita</h3>
            <div class="codex-flow">
              <div class="codex-flow__step"><strong>1. Draft</strong><span>Budget 1000 CR · 4–6 atleti</span></div>
              <span class="codex-flow__arrow">${getActionIconSvg('ARROW_RIGHT', 16)}</span>
              <div class="codex-flow__step"><strong>2. Schieramento</strong><span>Posiziona nella metà campo</span></div>
              <span class="codex-flow__arrow">${getActionIconSvg('ARROW_RIGHT', 16)}</span>
              <div class="codex-flow__step"><strong>3. Match IGOUGO</strong><span>1 MOV + 1 Azione per atleta</span></div>
              <span class="codex-flow__arrow">${getActionIconSvg('ARROW_RIGHT', 16)}</span>
              <div class="codex-flow__step"><strong>4. Vittoria (2 PT)</strong><span>Reset round fino al Best of 3</span></div>
            </div>
          </article>
        </div>
      `;
    } else if (this.activeCodexTab === 'ZONES') {
      const zoneEntries = Object.entries(SPECIAL_ZONE_SPECS);
      tabBody = `
        <div class="codex-zones-grid">
          ${zoneEntries
            .map(([zoneKey, spec]) => {
              const zoneIcon =
                zoneKey === 'ROLLER_BOOST'
                  ? 'SPRINT'
                  : zoneKey === 'WARP_CONDUIT'
                    ? 'WARP'
                    : zoneKey === 'JUMP_PAD'
                      ? 'JUMP'
                      : zoneKey === 'PLASMA_HAZARD'
                        ? 'PLASMA'
                        : 'ABILITY';
              return `
                <article class="codex-zone-card" style="--zone-accent: ${hexToCss(spec.colorHex)}">
                  <div class="codex-zone-card__head">
                    <span class="codex-zone-icon">${getActionIconSvg(zoneIcon, 16)}</span>
                    <span class="codex-zone-pill">${escapeHtml(spec.shortTag)}</span>
                    <h4>${escapeHtml(spec.label)}</h4>
                  </div>
                  <p>${escapeHtml(spec.description)}</p>
                </article>
              `;
            })
            .join('')}
        </div>
      `;
    } else {
      tabBody = `
        <div class="codex-athletes-grid">
          ${ROSTER_POOL.map((athlete) => {
            const def = CLASS_DEFINITIONS[athlete.classId];
            const accent = hexToCss(def.accentColorHex);
            const active = athlete.abilities[0] ?? def.activeAbility;
            const s = athlete.baseStats;
            const { realName, callsign } = splitAthleteName(athlete.name, athlete.nickname);
            return `
              <article class="codex-athlete-card" style="--card-accent: ${accent}">
                <span class="codex-athlete-card__wm" aria-hidden="true">${getRoleEmblemSvg(athlete.role, 72)}</span>
                <div class="codex-athlete-card__top">
                  <div class="role-icon-badge" style="color:${accent};border-color:${accent}77">${getRoleEmblemSvg(athlete.role, 18)}</div>
                  <div class="codex-athlete-card__title">
                    <span class="codex-athlete-card__class" style="color:${accent}">${escapeHtml(def.displayName)}</span>
                    <h4>${escapeHtml(realName)} <em class="callsign-inline">"${escapeHtml(callsign)}"</em></h4>
                  </div>
                  <span class="cost-diamond-pill">${athlete.cost}<small>CR</small></span>
                </div>
                <div class="codex-athlete-card__stats">
                  <span>HP <b>${s.maxHp}</b></span>
                  <span>MOV <b>${s.mov}</b></span>
                  <span>FOR <b>${s.for}</b></span>
                  <span>AGI <b>${s.agi}</b></span>
                  <span>ARM <b>${s.arm}</b></span>
                </div>
                <div class="codex-athlete-card__kit">
                  <div class="codex-kit-line">
                    <span class="kit-icon kit-icon--active">${getAbilityIconSvg(active.id, 13)}</span>
                    <span class="tag-active">ATTIVA</span>
                    <strong>${escapeHtml(active.name)}</strong>
                    <small>CD ${active.cooldown} · R${active.range}</small>
                  </div>
                  <div class="codex-kit-line">
                    <span class="kit-icon kit-icon--passive">${getActionIconSvg('PASSIVE', 12)}</span>
                    <span class="tag-passive">PASSIVA</span>
                    <strong>${escapeHtml(athlete.passive.name)}</strong>
                  </div>
                </div>
              </article>
            `;
          }).join('')}
        </div>
      `;
    }

    return `
      <div class="menu-modal-backdrop" data-menu-close="backdrop">
        <section class="menu-modal menu-modal--wide hud-framed" role="dialog" aria-modal="true" aria-label="Codex Atleti e Regole">
          ${getCornerBracketsSvg()}
          <header class="menu-modal__header">
            <div>
              <div class="draft-kicker">ARCHIVIO LEGA // BLOODORBIT</div>
              <h2>Codex Atleti &amp; Regole</h2>
            </div>
            <button type="button" class="hud-btn hud-btn--icon" data-menu-close="button">
              ${getActionIconSvg('CLOSE', 13)}
              <span>Chiudi (ESC)</span>
            </button>
          </header>

          <div class="menu-modal__tabs">
            <button type="button" class="hud-btn ${this.activeCodexTab === 'RULES' ? 'hud-btn--active' : ''}" data-codex-tab="RULES">Regole &amp; Verticalità</button>
            <button type="button" class="hud-btn ${this.activeCodexTab === 'ZONES' ? 'hud-btn--active' : ''}" data-codex-tab="ZONES">Zone Speciali (5)</button>
            <button type="button" class="hud-btn ${this.activeCodexTab === 'ATHLETES' ? 'hud-btn--active' : ''}" data-codex-tab="ATHLETES">Galleria Atleti (10)</button>
          </div>

          <div class="menu-modal__body">${tabBody}</div>
        </section>
      </div>
    `;
  }

  private renderControlsModal(): string {
    return `
      <div class="menu-modal-backdrop" data-menu-close="backdrop">
        <section class="menu-modal hud-framed" role="dialog" aria-modal="true" aria-label="Controlli">
          ${getCornerBracketsSvg()}
          <header class="menu-modal__header">
            <div>
              <div class="draft-kicker">COMANDI TATTICI // INPUT</div>
              <h2>Controlli</h2>
            </div>
            <button type="button" class="hud-btn hud-btn--icon" data-menu-close="button">
              ${getActionIconSvg('CLOSE', 13)}
              <span>Chiudi (ESC)</span>
            </button>
          </header>

          <div class="menu-modal__body">
            <div class="controls-grid">
              <div class="controls-group">
                <h3>${getActionIconSvg('CAMERA', 14)} Camera &amp; Mouse</h3>
                <div class="ctrl-row"><kbd>Drag SX</kbd><span>Ruota camera attorno all’arena</span></div>
                <div class="ctrl-row"><kbd>Rotella</kbd><span>Zoom avanti / indietro</span></div>
                <div class="ctrl-row"><kbd>Click SX</kbd><span>Seleziona atleta / conferma azione</span></div>
                <div class="ctrl-row"><kbd>Tasto DX</kbd><span>Annulla modalità d’azione attiva</span></div>
                <div class="ctrl-row"><kbd>W A S D</kbd><span>Pan fluido sul piano orizzontale</span></div>
                <div class="ctrl-row"><kbd>C</kbd><span>Ripristina vista camera al centro</span></div>
              </div>

              <div class="controls-group">
                <h3>${getActionIconSvg('ABILITY', 14)} Scorciatoie Tattiche</h3>
                <div class="ctrl-row"><kbd>1</kbd><span>Modalità Muovi</span></div>
                <div class="ctrl-row"><kbd>2</kbd><span>Modalità Placca (Block)</span></div>
                <div class="ctrl-row"><kbd>3</kbd><span>Passaggio Bandiera / Handoff</span></div>
                <div class="ctrl-row"><kbd>4</kbd><span>Abilità Attiva Unica</span></div>
                <div class="ctrl-row"><kbd>5</kbd><span>Rialzati / Fine Attivazione</span></div>
                <div class="ctrl-row"><kbd>6 / +</kbd><span>Scatto (+2 MOV usando Azione)</span></div>
                <div class="ctrl-row"><kbd>G</kbd><span>Mostra / nascondi griglia tattica</span></div>
                <div class="ctrl-row"><kbd>T</kbd><span>Mostra / nascondi Tackle Zones (in Muovi/Scatto)</span></div>
                <div class="ctrl-row"><kbd>M</kbd><span>Attiva / silenzia audio procedurale</span></div>
                <div class="ctrl-row"><kbd>ESC</kbd><span>Annulla azione / chiudi finestra</span></div>
                <div class="ctrl-row"><kbd>Spazio</kbd><span>Termina Turno attivo</span></div>
              </div>
            </div>
          </div>
        </section>
      </div>
    `;
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (this.manager.getState().phase !== 'MAIN_MENU') return;
    if (event.key === 'Escape' && this.activeModal !== 'NONE') {
      this.activeModal = 'NONE';
      this.render();
      return;
    }
    if (this.activeModal !== 'NONE') return;

    if (event.key === 'Enter') {
      event.preventDefault();
      this.manager.startDraft();
    } else if (event.key === 'c' || event.key === 'C') {
      this.activeModal = 'CODEX';
      this.render();
    } else if (event.key === 'k' || event.key === 'K') {
      this.activeModal = 'CONTROLS';
      this.render();
    }
  };

  private readonly handleClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    const action = target.closest<HTMLElement>('[data-menu-action]')?.dataset.menuAction;
    if (action === 'play') {
      this.activeModal = 'NONE';
      this.manager.startDraft();
      return;
    }
    if (action === 'codex') {
      this.activeModal = 'CODEX';
      this.render();
      return;
    }
    if (action === 'controls') {
      this.activeModal = 'CONTROLS';
      this.render();
      return;
    }
    if (action === 'toggle-mute') {
      this.onToggleMute?.();
      return;
    }

    const tab = target.closest<HTMLElement>('[data-codex-tab]')?.dataset.codexTab;
    if (isCodexTab(tab)) {
      this.activeCodexTab = tab;
      this.render();
      return;
    }

    const closeBtn = target.closest<HTMLElement>('[data-menu-close="button"]');
    if (closeBtn) {
      this.activeModal = 'NONE';
      this.render();
      return;
    }

    if (target.dataset.menuClose === 'backdrop') {
      this.activeModal = 'NONE';
      this.render();
    }
  };

  public dispose(): void {
    window.removeEventListener('keydown', this.handleKeyDown);
    this.root.removeEventListener('click', this.handleClick);
    this.root.remove();
  }
}
