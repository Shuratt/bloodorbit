import {
  CLASS_DEFINITIONS,
  DRAFT_BUDGET_CREDITS,
  MAX_ROSTER_SIZE,
  MIN_ROSTER_SIZE,
  ROSTER_POOL,
  type RosterAthleteTemplate,
} from '../entities';
import type { MatchManager } from '../state';
import type { SportRole } from '../types/game';
import { AthleteTurntablePreview } from './AthleteTurntablePreview';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function hexToCss(hex: number): string {
  return `#${hex.toString(16).padStart(6, '0')}`;
}

const ROLE_FILTERS: Array<{ id: 'ALL' | SportRole; label: string }> = [
  { id: 'ALL', label: 'Tutti (10)' },
  { id: 'STRIKER', label: 'Striker' },
  { id: 'ENFORCER', label: 'Enforcer' },
  { id: 'WARDEN', label: 'Warden' },
  { id: 'BLITZER', label: 'Blitzer' },
  { id: 'QUARTERBACK', label: 'Quarterback' },
  { id: 'SUPPORT', label: 'Support' },
];

/**
 * Interfaccia sovrapposta HTML/CSS per la Fase A (`DRAFT`):
 * permette al giocatore di esplorare il pool di atleti e reclutare 4..6 unità entro 1000 Crediti.
 */
export class DraftOverlay {
  private readonly root: HTMLElement;
  private readonly manager: MatchManager;
  private activeRoleFilter: 'ALL' | SportRole = 'ALL';
  private readonly cardPreviews = new Map<
    string,
    { host: HTMLElement; preview: AthleteTurntablePreview }
  >();

  constructor(container: HTMLElement, manager: MatchManager) {
    this.manager = manager;
    this.root = document.createElement('div');
    this.root.className = 'draft-overlay';
    container.appendChild(this.root);

    this.root.addEventListener('click', this.handleClick);
    this.render();
  }

  public render(): void {
    const state = this.manager.getState();
    const isVisible = state.phase === 'DRAFT';
    this.root.style.display = isVisible ? 'flex' : 'none';
    if (!isVisible) {
      this.disposeAllPreviews();
      return;
    }

    // Scollega i host esistenti prima di ricostruire l'HTML così non vengono distrutti
    for (const entry of this.cardPreviews.values()) {
      entry.host.remove();
    }

    const selectedRoster = this.manager.getDraftRoster('PLAYER');
    const selectedIds = new Set(selectedRoster.map((a) => a.id));
    const creditsLeft = state.creditsRemaining.PLAYER;
    const isValid = this.manager.isDraftValid();

    const filteredPool =
      this.activeRoleFilter === 'ALL'
        ? ROSTER_POOL
        : ROSTER_POOL.filter((a) => a.role === this.activeRoleFilter);

    const filterTabsHtml = ROLE_FILTERS.map(
      (f) =>
        `<button type="button" class="hud-btn ${
          this.activeRoleFilter === f.id ? 'hud-btn--active' : ''
        }" data-draft-filter="${f.id}">${escapeHtml(f.label)}</button>`,
    ).join('');

    const poolCardsHtml = filteredPool
      .map((athlete) => this.renderPoolCard(athlete, selectedIds.has(athlete.id), creditsLeft))
      .join('');

    const rosterItemsHtml =
      selectedRoster.length === 0
        ? `<div class="draft-empty">Nessun atleta reclutato.<br/>Seleziona da ${MIN_ROSTER_SIZE} a ${MAX_ROSTER_SIZE} atleti dal pool a sinistra.</div>`
        : selectedRoster
            .map((athlete) => {
              const def = CLASS_DEFINITIONS[athlete.classId];
              return `
                <div class="draft-roster-item" style="border-left-color: ${hexToCss(def.accentColorHex)}">
                  <div class="draft-roster-item__info">
                    <div class="draft-roster-item__name">${escapeHtml(athlete.name)}</div>
                    <div class="draft-roster-item__meta">${escapeHtml(def.displayName)} · ${athlete.cost} CR</div>
                  </div>
                  <button type="button" class="hud-btn hud-btn--danger" data-draft-remove="${athlete.id}" title="Rimuovi atleta">Rimuovi</button>
                </div>
              `;
            })
            .join('');

    const missingCount = Math.max(0, MIN_ROSTER_SIZE - selectedRoster.length);
    const statusMessage = isValid
      ? `<span class="core-hud__badge badge--ok">Roster Valido</span> Pronto per lo schieramento in arena.`
      : `<span class="core-hud__badge badge--warn">Incompleto</span> Seleziona ancora ${missingCount} ${
          missingCount === 1 ? 'atleta' : 'atleti'
        } (min ${MIN_ROSTER_SIZE}).`;

    this.root.innerHTML = `
      <div class="draft-shell">
        <header class="draft-header">
          <div>
            <div class="draft-kicker">FASE A // RECLUTAMENTO SQUADRA</div>
            <h1 class="draft-title">BloodOrbit Draft</h1>
          </div>
          <div class="draft-metrics">
            <div class="draft-metric">
              <span class="draft-metric__label">Crediti</span>
              <strong class="draft-metric__value ${creditsLeft < 130 ? 'text-warn' : 'text-cyan'}">${creditsLeft} / ${DRAFT_BUDGET_CREDITS}</strong>
            </div>
            <div class="draft-metric">
              <span class="draft-metric__label">Squadra</span>
              <strong class="draft-metric__value">${selectedRoster.length} / ${MAX_ROSTER_SIZE}</strong>
            </div>
            <div class="draft-header__actions">
              <button type="button" class="hud-btn" data-draft-action="auto">Auto-Draft</button>
              <button type="button" class="hud-btn" data-draft-action="clear" ${
                selectedRoster.length === 0 ? 'disabled' : ''
              }>Svuota</button>
              <button type="button" class="hud-btn hud-btn--primary" data-draft-action="confirm" ${
                isValid ? '' : 'disabled'
              }>Conferma Squadra →</button>
            </div>
          </div>
        </header>

        <div class="draft-body">
          <section class="draft-pool-col">
            <div class="draft-filters">${filterTabsHtml}</div>
            <div class="draft-pool-grid">${poolCardsHtml}</div>
          </section>

          <aside class="draft-roster-col">
            <div class="draft-roster-panel">
              <div class="draft-roster-panel__header">
                <h2>Il Tuo Roster</h2>
                <span>Min ${MIN_ROSTER_SIZE} · Max ${MAX_ROSTER_SIZE}</span>
              </div>
              <div class="draft-roster-status">${statusMessage}</div>
              <div class="draft-roster-list">${rosterItemsHtml}</div>
            </div>
          </aside>
        </div>
      </div>
    `;

    this.mountCardPreviews(filteredPool);
  }

  private mountCardPreviews(visibleAthletes: ReadonlyArray<RosterAthleteTemplate>): void {
    const visibleIds = new Set(visibleAthletes.map((a) => a.id));
    for (const [id, entry] of this.cardPreviews.entries()) {
      if (!visibleIds.has(id)) {
        entry.preview.dispose();
        entry.host.remove();
        this.cardPreviews.delete(id);
      }
    }

    for (const athlete of visibleAthletes) {
      const slot = this.root.querySelector<HTMLElement>(
        `[data-preview-slot="${athlete.id}"]`,
      );
      if (!slot) continue;

      let entry = this.cardPreviews.get(athlete.id);
      if (!entry) {
        const host = document.createElement('div');
        host.className = 'draft-card__preview-host';
        const preview = new AthleteTurntablePreview({
          container: host,
          athleteId: athlete.id,
          team: 'PLAYER',
          width: 108,
          height: 112,
          autoRotateSpeed: 0.72,
          interactive: true,
        });
        entry = { host, preview };
        this.cardPreviews.set(athlete.id, entry);
      }
      slot.appendChild(entry.host);
    }
  }

  private disposeAllPreviews(): void {
    for (const entry of this.cardPreviews.values()) {
      entry.preview.dispose();
      entry.host.remove();
    }
    this.cardPreviews.clear();
  }

  private renderPoolCard(
    athlete: RosterAthleteTemplate,
    isRecruited: boolean,
    creditsLeft: number,
  ): string {
    const def = CLASS_DEFINITIONS[athlete.classId];
    const accent = hexToCss(def.accentColorHex);
    const check = this.manager.canAddDraftAthlete(athlete.id);
    const stats = athlete.baseStats;
    const activeAbility = athlete.abilities[0] ?? def.activeAbility;
    const passive = athlete.passive;

    let actionBtn: string;
    if (isRecruited) {
      actionBtn = `<button type="button" class="hud-btn hud-btn--danger" data-draft-remove="${athlete.id}">Rimuovi (+${athlete.cost})</button>`;
    } else if (check.ok) {
      actionBtn = `<button type="button" class="hud-btn hud-btn--active" data-draft-add="${athlete.id}">Recluta (${athlete.cost} CR)</button>`;
    } else {
      const reason = creditsLeft < athlete.cost ? 'Crediti insuff.' : check.reason ?? 'Non disp.';
      actionBtn = `<button type="button" class="hud-btn" disabled title="${escapeHtml(reason)}">${escapeHtml(reason)}</button>`;
    }

    return `
      <article class="draft-card ${isRecruited ? 'draft-card--selected' : ''}" style="--card-accent: ${accent}">
        <div class="draft-card__hero">
          <div class="draft-card__preview" data-preview-slot="${athlete.id}" title="Trascina per ruotare il modello 3D"></div>
          <div class="draft-card__hero-info">
            <div class="draft-card__top">
              <div>
                <div class="draft-card__class" style="color: ${accent}">${escapeHtml(def.displayName)} · ${escapeHtml(athlete.roleLabel)}</div>
                <h3 class="draft-card__name">${escapeHtml(athlete.name)}</h3>
              </div>
              <div class="draft-card__cost">${athlete.cost} CR</div>
            </div>
            <p class="draft-card__desc">${escapeHtml(athlete.description)}</p>
          </div>
        </div>

        <div class="draft-stats">
          <div class="draft-stat"><span>HP</span><strong>${stats.maxHp}</strong></div>
          <div class="draft-stat"><span>MOV</span><strong>${stats.mov}</strong></div>
          <div class="draft-stat"><span>FOR</span><strong>${stats.for}</strong></div>
          <div class="draft-stat"><span>AGI</span><strong>${stats.agi}</strong></div>
          <div class="draft-stat"><span>ARM</span><strong>${stats.arm}</strong></div>
        </div>

        <div class="draft-abilities">
          <div class="draft-ability">
            <span class="draft-ability__tag tag-active">ATTIVA</span>
            <strong>${escapeHtml(activeAbility.name)}</strong>
            <span class="draft-ability__meta">CD ${activeAbility.cooldown} · Gittata ${activeAbility.range}</span>
            <p>${escapeHtml(activeAbility.description)}</p>
          </div>
          <div class="draft-ability">
            <span class="draft-ability__tag tag-passive">PASSIVA</span>
            <strong>${escapeHtml(passive.name)}</strong>
            <p>${escapeHtml(passive.description)}</p>
          </div>
        </div>

        <div class="draft-card__footer">${actionBtn}</div>
      </article>
    `;
  }

  private readonly handleClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    const filterBtn = target.closest<HTMLElement>('[data-draft-filter]');
    if (filterBtn) {
      const next = filterBtn.dataset.draftFilter as 'ALL' | SportRole | undefined;
      if (next) {
        this.activeRoleFilter = next;
        this.render();
      }
      return;
    }

    const addBtn = target.closest<HTMLElement>('[data-draft-add]');
    if (addBtn?.dataset.draftAdd) {
      this.manager.addDraftAthlete(addBtn.dataset.draftAdd);
      return;
    }

    const removeBtn = target.closest<HTMLElement>('[data-draft-remove]');
    if (removeBtn?.dataset.draftRemove) {
      this.manager.removeDraftAthlete(removeBtn.dataset.draftRemove);
      return;
    }

    const actionBtn = target.closest<HTMLElement>('[data-draft-action]');
    if (actionBtn?.dataset.draftAction) {
      const action = actionBtn.dataset.draftAction;
      if (action === 'auto') this.manager.autoDraftPlayer();
      else if (action === 'clear') this.manager.clearDraft();
      else if (action === 'confirm') this.manager.confirmDraft();
    }
  };

  public dispose(): void {
    this.disposeAllPreviews();
    this.root.removeEventListener('click', this.handleClick);
    this.root.remove();
  }
}
