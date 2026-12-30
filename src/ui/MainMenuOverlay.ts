import { SPECIAL_ZONE_SPECS } from '../board';
import { CLASS_DEFINITIONS, ROSTER_POOL } from '../entities';
import type { MatchManager } from '../state';
import { escapeHtml, getActionIconSvg, getRoleIconSvg, hexToCss } from './uiIcons';

type ActiveModal = 'NONE' | 'CODEX' | 'CONTROLS';
type CodexTab = 'RULES' | 'ZONES' | 'ATHLETES';

/**
 * Menu Principale animato (`MAIN_MENU`) sovrapposto allo sfondo 3D vivo:
 * - Logo/Titolo sci-fi BLOODORBIT con sottotitolo
 * - Pulsanti: Gioca Partita, Codex Atleti & Regole, Controlli
 * - Modali ben impaginati per Codex (verticalità, 5 Zone Speciali, 10 atleti) e Controlli
 */
export class MainMenuOverlay {
  private readonly root: HTMLElement;
  private readonly manager: MatchManager;
  private activeModal: ActiveModal = 'NONE';
  private activeCodexTab: CodexTab = 'RULES';

  constructor(container: HTMLElement, manager: MatchManager) {
    this.manager = manager;
    this.root = document.createElement('div');
    this.root.className = 'main-menu-overlay';
    container.appendChild(this.root);

    this.root.addEventListener('click', this.handleClick);
    window.addEventListener('keydown', this.handleKeyDown);
    this.render();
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

      <div class="menu-stage">
        <div class="menu-hero">
          <div class="menu-eyebrow">
            <span class="menu-eyebrow__dot"></span>
            <span>SEASON 09 // CYBER-ARENA LEAGUE</span>
          </div>
          <h1 class="menu-logo">
            <span class="menu-logo__blood">BLOOD</span><span class="menu-logo__orbit">ORBIT</span>
          </h1>
          <p class="menu-subtitle">Tactical Cyber-Fantasy Arena</p>

          <nav class="menu-actions" aria-label="Menu Principale">
            <button type="button" class="menu-btn menu-btn--primary" data-menu-action="play">
              <span class="menu-btn__icon">${getActionIconSvg('SPRINT', 18)}</span>
              <span class="menu-btn__text">Gioca Partita</span>
              <span class="menu-btn__arrow">→</span>
            </button>

            <button type="button" class="menu-btn" data-menu-action="codex">
              <span class="menu-btn__icon">${getActionIconSvg('ABILITY', 18)}</span>
              <span class="menu-btn__text">Codex Atleti &amp; Regole</span>
            </button>

            <button type="button" class="menu-btn" data-menu-action="controls">
              <span class="menu-btn__icon">${getActionIconSvg('MOVE', 18)}</span>
              <span class="menu-btn__text">Controlli</span>
            </button>
          </nav>

          <div class="menu-badges">
            <span>CTF · Best of 3</span>
            <span>Griglia 16×10 · Quota 0–3</span>
            <span>10 Atleti Unici</span>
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
          <article class="codex-card">
            <h3>Obiettivo — Cattura la Bandiera</h3>
            <p>Sfida tattica a turni <strong>IGOUGO</strong> al meglio dei 3 punti (vince chi arriva per primo a <strong>2 punti</strong>). Conquista la bandiera avversaria e portala nella tua Goal Zone mentre la tua è sicura in base.</p>
            <ul class="codex-list">
              <li>Se il portatore subisce <strong>Knockdown</strong> o <strong>KO</strong>, la bandiera cade a terra.</li>
              <li>Un difensore può recuperarla riportandola istantaneamente al piedistallo.</li>
              <li>I passaggi e gli Handoff permettono contropiedi rapidi tra alleati.</li>
            </ul>
          </article>

          <article class="codex-card">
            <h3>Verticalità &amp; Combattimento</h3>
            <p>L’arena <strong>16×10</strong> si sviluppa su 4 livelli di elevazione (<code>h = 0..3</code>) più pilastri invalicabili.</p>
            <ul class="codex-list">
              <li><strong>Salita +1</strong>: percorribile normalmente (con costo extra <code>+1 MOV</code> salvo <em>Feather-Step</em>).</li>
              <li><strong>High Ground</strong>: bonus offensivo e controllo visuale sulle corsie inferiori.</li>
              <li><strong>Tackle Zones</strong>: sganciarsi da un nemico adiacente richiede un test di <strong>Schivata %</strong> basato su <code>AGI</code>.</li>
              <li><strong>Knockdown &amp; KO</strong>: spinte giù dai dislivelli o su Plasma infliggono danni extra.</li>
            </ul>
          </article>

          <article class="codex-card codex-card--wide">
            <h3>Flusso di Partita</h3>
            <div class="codex-flow">
              <div class="codex-flow__step"><strong>1. Draft</strong><span>Budget 1000 CR · 4–6 atleti</span></div>
              <span class="codex-flow__arrow">→</span>
              <div class="codex-flow__step"><strong>2. Schieramento</strong><span>Posiziona nella metà campo</span></div>
              <span class="codex-flow__arrow">→</span>
              <div class="codex-flow__step"><strong>3. Match IGOUGO</strong><span>1 MOV + 1 Azione per atleta</span></div>
              <span class="codex-flow__arrow">→</span>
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
            .map(
              ([, spec]) => `
                <article class="codex-zone-card" style="--zone-accent: ${hexToCss(spec.colorHex)}">
                  <div class="codex-zone-card__head">
                    <span class="codex-zone-pill">${escapeHtml(spec.shortTag)}</span>
                    <h4>${escapeHtml(spec.label)}</h4>
                  </div>
                  <p>${escapeHtml(spec.description)}</p>
                </article>
              `,
            )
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
            return `
              <article class="codex-athlete-card" style="--card-accent: ${accent}">
                <div class="codex-athlete-card__top">
                  <div class="role-icon-badge" style="color:${accent};border-color:${accent}66">${getRoleIconSvg(athlete.role, 15)}</div>
                  <div class="codex-athlete-card__title">
                    <span class="codex-athlete-card__class" style="color:${accent}">${escapeHtml(def.displayName)}</span>
                    <h4>${escapeHtml(athlete.name)}</h4>
                  </div>
                  <span class="codex-athlete-card__cost">${athlete.cost} CR</span>
                </div>
                <div class="codex-athlete-card__stats">
                  <span>HP <b>${s.maxHp}</b></span>
                  <span>MOV <b>${s.mov}</b></span>
                  <span>FOR <b>${s.for}</b></span>
                  <span>AGI <b>${s.agi}</b></span>
                  <span>ARM <b>${s.arm}</b></span>
                </div>
                <div class="codex-athlete-card__kit">
                  <div><span class="tag-active">ATTIVA</span> <strong>${escapeHtml(active.name)}</strong> <small>CD ${active.cooldown} · R${active.range}</small></div>
                  <div><span class="tag-passive">PASSIVA</span> <strong>${escapeHtml(athlete.passive.name)}</strong></div>
                </div>
              </article>
            `;
          }).join('')}
        </div>
      `;
    }

    return `
      <div class="menu-modal-backdrop" data-menu-close="backdrop">
        <section class="menu-modal menu-modal--wide" role="dialog" aria-modal="true" aria-label="Codex Atleti e Regole">
          <header class="menu-modal__header">
            <div>
              <div class="draft-kicker">ARCHIVIO LEGA // BLOODORBIT</div>
              <h2>Codex Atleti &amp; Regole</h2>
            </div>
            <button type="button" class="hud-btn" data-menu-close="button">Chiudi (ESC)</button>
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
        <section class="menu-modal" role="dialog" aria-modal="true" aria-label="Controlli">
          <header class="menu-modal__header">
            <div>
              <div class="draft-kicker">COMANDI TATTICI // INPUT</div>
              <h2>Controlli</h2>
            </div>
            <button type="button" class="hud-btn" data-menu-close="button">Chiudi (ESC)</button>
          </header>

          <div class="menu-modal__body">
            <div class="controls-grid">
              <div class="controls-group">
                <h3>Camera &amp; Mouse</h3>
                <div class="ctrl-row"><kbd>Drag SX</kbd><span>Ruota camera attorno all’arena</span></div>
                <div class="ctrl-row"><kbd>Rotella</kbd><span>Zoom avanti / indietro</span></div>
                <div class="ctrl-row"><kbd>Click SX</kbd><span>Seleziona atleta / conferma azione</span></div>
                <div class="ctrl-row"><kbd>Tasto DX</kbd><span>Annulla modalità d’azione attiva</span></div>
                <div class="ctrl-row"><kbd>W A S D</kbd><span>Pan fluido sul piano orizzontale</span></div>
                <div class="ctrl-row"><kbd>C</kbd><span>Ripristina vista camera al centro</span></div>
              </div>

              <div class="controls-group">
                <h3>Scorciatoie Tattiche</h3>
                <div class="ctrl-row"><kbd>1</kbd><span>Modalità Muovi</span></div>
                <div class="ctrl-row"><kbd>2</kbd><span>Modalità Placca (Block)</span></div>
                <div class="ctrl-row"><kbd>3</kbd><span>Passaggio Bandiera / Handoff</span></div>
                <div class="ctrl-row"><kbd>4</kbd><span>Abilità Attiva Unica</span></div>
                <div class="ctrl-row"><kbd>5</kbd><span>Rialzati / Fine Attivazione</span></div>
                <div class="ctrl-row"><kbd>6 / +</kbd><span>Scatto (+2 MOV usando Azione)</span></div>
                <div class="ctrl-row"><kbd>G</kbd><span>Mostra / nascondi griglia tattica</span></div>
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

    const tab = target.closest<HTMLElement>('[data-codex-tab]')?.dataset.codexTab as CodexTab | undefined;
    if (tab) {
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
