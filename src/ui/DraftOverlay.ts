import {
  CLASS_DEFINITIONS,
  DRAFT_BUDGET_CREDITS,
  MAX_ROSTER_SIZE,
  MIN_ROSTER_SIZE,
  ROSTER_POOL,
  type RosterAthleteTemplate,
  getRosterTemplateById,
} from '../entities';
import type { MatchManager } from '../state';
import type { SportRole } from '../types/game';
import { AthleteTurntablePreview } from './AthleteTurntablePreview';
import { escapeHtml, getActionIconSvg, getRoleIconSvg, hexToCss } from './uiIcons';

const ROLE_FILTERS: Array<{ id: 'ALL' | SportRole; label: string }> = [
  { id: 'ALL', label: 'Tutti' },
  { id: 'STRIKER', label: 'Striker' },
  { id: 'ENFORCER', label: 'Enforcer' },
  { id: 'WARDEN', label: 'Warden' },
  { id: 'BLITZER', label: 'Blitzer' },
  { id: 'QUARTERBACK', label: 'QB' },
  { id: 'SUPPORT', label: 'Support' },
];

const STAT_MAX = {
  hp: 18,
  mov: 7,
  for: 5,
  agi: 6,
  arm: 5,
} as const;

interface TeamSynergyMetrics {
  mobility: number;
  impact: number;
  control: number;
  support: number;
}

function computeTeamSynergy(roster: ReadonlyArray<RosterAthleteTemplate>): TeamSynergyMetrics {
  if (roster.length === 0) {
    return { mobility: 0, impact: 0, control: 0, support: 0 };
  }

  let mobSum = 0;
  let impSum = 0;
  let ctrlSum = 0;
  let supSum = 0;

  for (const a of roster) {
    const s = a.baseStats;
    mobSum += (s.mov / STAT_MAX.mov) * 0.65 + (s.agi / STAT_MAX.agi) * 0.35;
    impSum += (s.for / STAT_MAX.for) * 0.55 + (s.maxHp / STAT_MAX.hp) * 0.25 + (s.arm / STAT_MAX.arm) * 0.2;
    ctrlSum +=
      a.role === 'WARDEN' || a.role === 'SUPPORT'
        ? 0.95
        : a.role === 'ENFORCER'
          ? 0.72
          : a.role === 'BLITZER'
            ? 0.58
            : 0.38;
    supSum +=
      a.role === 'QUARTERBACK' || a.role === 'SUPPORT'
        ? 0.96
        : a.role === 'STRIKER'
          ? 0.58
          : 0.35;
  }

  // Normalizza su scala 0..100 considerando una squadra ideale di 5 atleti
  const scale = Math.min(1, roster.length / 4.5);
  const toPct = (sum: number) => Math.round(Math.min(100, (sum / roster.length) * 100 * scale));

  return {
    mobility: toPct(mobSum),
    impact: toPct(impSum),
    control: toPct(ctrlSum),
    support: toPct(supSum),
  };
}

/**
 * Schermata Draft Master-Detail moderna con:
 * - Sinistra: lista compatta dei 10 atleti con badge ruolo, micro-barre stat e filtri rapidi
 * - Centro: Showcase 3D interattivo (grande `AthleteTurntablePreview`), barre comparative e kit unico
 * - Destra: Dock Squadra a 6 slot (4 obbligatori + 2 opzionali), crediti e indicatore di sinergia
 */
export class DraftOverlay {
  private readonly root: HTMLElement;
  private readonly manager: MatchManager;
  private activeRoleFilter: 'ALL' | SportRole = 'ALL';
  private inspectedAthleteId: string = ROSTER_POOL[0]?.id ?? '';
  private readonly previewHost: HTMLElement;
  private inspectorPreview: AthleteTurntablePreview | null = null;

  constructor(container: HTMLElement, manager: MatchManager) {
    this.manager = manager;
    this.root = document.createElement('div');
    this.root.className = 'draft-overlay';
    container.appendChild(this.root);

    this.previewHost = document.createElement('div');
    this.previewHost.className = 'draft-showcase__turntable-host';

    this.root.addEventListener('click', this.handleClick);
    this.root.addEventListener('mouseover', this.handleMouseOver);
    this.render();
  }

  public render(): void {
    const state = this.manager.getState();
    const isVisible = state.phase === 'DRAFT';
    this.root.style.display = isVisible ? 'flex' : 'none';
    if (!isVisible) {
      this.disposePreview();
      return;
    }

    // Scollega l'host della preview prima della ricostruzione HTML
    this.previewHost.remove();

    const selectedRoster = this.manager.getDraftRoster('PLAYER');
    const selectedIds = new Set(selectedRoster.map((a) => a.id));
    const creditsLeft = state.creditsRemaining.PLAYER;
    const creditsSpent = DRAFT_BUDGET_CREDITS - creditsLeft;
    const creditsSpentPct = Math.max(0, Math.min(100, (creditsSpent / DRAFT_BUDGET_CREDITS) * 100));
    const isValid = this.manager.isDraftValid();

    const filteredPool =
      this.activeRoleFilter === 'ALL'
        ? ROSTER_POOL
        : ROSTER_POOL.filter((a) => a.role === this.activeRoleFilter);

    if (!filteredPool.some((a) => a.id === this.inspectedAthleteId) && filteredPool[0]) {
      this.inspectedAthleteId = filteredPool[0].id;
    }

    const filterTabsHtml = ROLE_FILTERS.map(
      (f) =>
        `<button type="button" class="draft-filter-pill ${
          this.activeRoleFilter === f.id ? 'is-active' : ''
        }" data-draft-filter="${f.id}">${escapeHtml(f.label)}</button>`,
    ).join('');

    const poolRowsHtml = filteredPool
      .map((athlete) => this.renderPoolRow(athlete, selectedIds.has(athlete.id), creditsLeft))
      .join('');

    const synergy = computeTeamSynergy(selectedRoster);
    const missingCount = Math.max(0, MIN_ROSTER_SIZE - selectedRoster.length);

    const slotsHtml = Array.from({ length: MAX_ROSTER_SIZE }, (_, idx) => {
      const athlete = selectedRoster[idx];
      const isMandatory = idx < MIN_ROSTER_SIZE;
      if (!athlete) {
        return `
          <div class="dock-slot dock-slot--empty ${isMandatory ? 'dock-slot--required' : ''}">
            <div class="dock-slot__num">${idx + 1}</div>
            <div class="dock-slot__empty-label">${isMandatory ? 'Slot Obbligatorio' : 'Slot Opzionale'}</div>
          </div>
        `;
      }
      const def = CLASS_DEFINITIONS[athlete.classId];
      const accent = hexToCss(def.accentColorHex);
      return `
        <div class="dock-slot dock-slot--filled" style="--slot-accent:${accent}" data-inspect-athlete="${athlete.id}">
          <div class="dock-slot__icon" style="color:${accent}">${getRoleIconSvg(athlete.role, 15)}</div>
          <div class="dock-slot__info">
            <div class="dock-slot__name">${escapeHtml(athlete.name)}</div>
            <div class="dock-slot__meta">${escapeHtml(athlete.roleLabel)} · <strong>${athlete.cost} CR</strong></div>
          </div>
          <button type="button" class="dock-slot__remove" data-draft-remove="${athlete.id}" title="Rimuovi dal roster">×</button>
        </div>
      `;
    }).join('');

    const statusBadge = isValid
      ? `<span class="core-hud__badge badge--ok">Roster Valido</span>`
      : `<span class="core-hud__badge badge--warn">Mancano ${missingCount}</span>`;

    this.root.innerHTML = `
      <div class="draft-shell">
        <header class="draft-header">
          <div class="draft-header__brand">
            <button type="button" class="hud-btn draft-back-btn" data-draft-action="menu" title="Torna al Menu Principale">
              ${getActionIconSvg('HOME', 14)}
              <span>Menu</span>
            </button>
            <div>
              <div class="draft-kicker">FASE A // RECLUTAMENTO SQUADRA</div>
              <h1 class="draft-title">BloodOrbit Draft</h1>
            </div>
          </div>

          <div class="draft-header__right">
            <div class="draft-budget-pill">
              <div class="draft-budget-pill__top">
                <span>Crediti Residui</span>
                <strong class="${creditsLeft < 130 ? 'text-warn' : 'text-cyan'}">${creditsLeft} CR</strong>
              </div>
              <div class="draft-progress-track">
                <div class="draft-progress-fill" style="width:${creditsSpentPct}%"></div>
              </div>
            </div>

            <div class="draft-squad-counter">
              <span>Squadra</span>
              <strong>${selectedRoster.length} / ${MAX_ROSTER_SIZE}</strong>
            </div>
          </div>
        </header>

        <div class="draft-master-detail">
          <!-- COLONNA SINISTRA: LISTA COMPATTA ATLETI -->
          <section class="draft-list-col">
            <div class="draft-filters">${filterTabsHtml}</div>
            <div class="draft-athlete-list">${poolRowsHtml}</div>
          </section>

          <!-- COLONNA CENTRALE: ISPETTORE 3D INTERATTIVO -->
          <section class="draft-inspector-col" id="draft-inspector-panel"></section>

          <!-- COLONNA DESTRA: DOCK SQUADRA & SINERGIA -->
          <aside class="draft-dock-col">
            <div class="draft-dock-panel">
              <div class="draft-dock-panel__head">
                <div>
                  <h2>Il Tuo Roster</h2>
                  <span class="draft-dock-panel__sub">4 obbligatori · 2 opzionali</span>
                </div>
                ${statusBadge}
              </div>

              <div class="dock-slots-list">${slotsHtml}</div>

              <div class="draft-synergy">
                <div class="draft-synergy__title">Bilanciamento Squadra</div>
                ${this.renderSynergyBar('Mobilità', synergy.mobility, '#00f0ff')}
                ${this.renderSynergyBar('Impatto', synergy.impact, '#ff6b35')}
                ${this.renderSynergyBar('Controllo', synergy.control, '#b84dff')}
                ${this.renderSynergyBar('Supporto', synergy.support, '#00ffa3')}
              </div>

              <div class="draft-dock-actions">
                <div class="draft-dock-actions__row">
                  <button type="button" class="hud-btn" data-draft-action="auto">Auto-Draft</button>
                  <button type="button" class="hud-btn" data-draft-action="clear" ${
                    selectedRoster.length === 0 ? 'disabled' : ''
                  }>Svuota</button>
                </div>
                <button type="button" class="hud-btn hud-btn--primary draft-confirm-btn" data-draft-action="confirm" ${
                  isValid ? '' : 'disabled'
                }>Scendi in Arena →</button>
              </div>
            </div>
          </aside>
        </div>
      </div>
    `;

    this.updateInspectorPanel();
  }

  private renderSynergyBar(label: string, value: number, color: string): string {
    return `
      <div class="synergy-row">
        <span class="synergy-row__label">${label}</span>
        <div class="synergy-row__track">
          <div class="synergy-row__fill" style="width:${value}%; background:${color}; box-shadow:0 0 8px ${color}66"></div>
        </div>
        <span class="synergy-row__val">${value}</span>
      </div>
    `;
  }

  private renderPoolRow(
    athlete: RosterAthleteTemplate,
    isRecruited: boolean,
    creditsLeft: number,
  ): string {
    const def = CLASS_DEFINITIONS[athlete.classId];
    const accent = hexToCss(def.accentColorHex);
    const active = athlete.abilities[0] ?? def.activeAbility;
    const s = athlete.baseStats;
    const canAfford = creditsLeft >= athlete.cost;
    const isInspected = athlete.id === this.inspectedAthleteId;

    let statusCls = 'status-avail';
    let statusLabel = 'Disponibile';
    if (isRecruited) {
      statusCls = 'status-recruited';
      statusLabel = 'Reclutato';
    } else if (!canAfford) {
      statusCls = 'status-locked';
      statusLabel = 'Crediti Insuff.';
    }

    const microBar = (val: number, max: number, color: string) =>
      `<span class="micro-stat-bar"><i style="width:${Math.round((val / max) * 100)}%;background:${color}"></i></span>`;

    return `
      <article
        class="draft-row-card ${isRecruited ? 'is-recruited' : ''} ${isInspected ? 'is-inspected' : ''}"
        style="--card-accent:${accent}"
        data-inspect-athlete="${athlete.id}"
      >
        <div class="draft-row-card__top">
          <div class="role-icon-badge" style="color:${accent};border-color:${accent}66">
            ${getRoleIconSvg(athlete.role, 14)}
          </div>
          <div class="draft-row-card__identity">
            <div class="draft-row-card__name">${escapeHtml(athlete.name)}</div>
            <div class="draft-row-card__role" style="color:${accent}">${escapeHtml(athlete.roleLabel)}</div>
          </div>
          <div class="draft-row-card__cost-wrap">
            <strong class="draft-row-card__cost">${athlete.cost} CR</strong>
            <span class="draft-row-status ${statusCls}">${statusLabel}</span>
          </div>
        </div>

        <div class="draft-row-card__bars">
          <div class="micro-stat"><span>HP</span>${microBar(s.maxHp, STAT_MAX.hp, '#00ffa3')}<b>${s.maxHp}</b></div>
          <div class="micro-stat"><span>MOV</span>${microBar(s.mov, STAT_MAX.mov, '#00f0ff')}<b>${s.mov}</b></div>
          <div class="micro-stat"><span>FOR</span>${microBar(s.for, STAT_MAX.for, '#ff6b35')}<b>${s.for}</b></div>
          <div class="micro-stat"><span>AGI</span>${microBar(s.agi, STAT_MAX.agi, '#ffd54f')}<b>${s.agi}</b></div>
          <div class="micro-stat"><span>ARM</span>${microBar(s.arm, STAT_MAX.arm, '#b84dff')}<b>${s.arm}</b></div>
        </div>

        <div class="draft-row-card__abilities">
          <span><em class="dot-active">●</em> ${escapeHtml(active.name)}</span>
          <span><em class="dot-passive">●</em> ${escapeHtml(athlete.passive.name)}</span>
        </div>
      </article>
    `;
  }

  private updateInspectorPanel(): void {
    const panel = this.root.querySelector<HTMLElement>('#draft-inspector-panel');
    if (!panel) return;

    const athlete = getRosterTemplateById(this.inspectedAthleteId) ?? ROSTER_POOL[0];
    if (!athlete) return;

    const def = CLASS_DEFINITIONS[athlete.classId];
    const accent = hexToCss(def.accentColorHex);
    const active = athlete.abilities[0] ?? def.activeAbility;
    const stats = athlete.baseStats;
    const selectedRoster = this.manager.getDraftRoster('PLAYER');
    const isRecruited = selectedRoster.some((a) => a.id === athlete.id);
    const check = this.manager.canAddDraftAthlete(athlete.id);
    const creditsLeft = this.manager.getState().creditsRemaining.PLAYER;

    // Aggiorna la classe evidenziata sulla lista senza ri-renderizzare il DOM
    this.root.querySelectorAll<HTMLElement>('.draft-row-card').forEach((card) => {
      card.classList.toggle('is-inspected', card.dataset.inspectAthlete === athlete.id);
    });

    let ctaHtml: string;
    if (isRecruited) {
      ctaHtml = `<button type="button" class="hud-btn hud-btn--danger draft-inspector-cta" data-draft-remove="${athlete.id}">Rimuovi dal Roster (+${athlete.cost} CR)</button>`;
    } else if (check.ok) {
      ctaHtml = `<button type="button" class="hud-btn hud-btn--primary draft-inspector-cta" data-draft-add="${athlete.id}">Recluta ${escapeHtml(athlete.nickname)} (${athlete.cost} CR)</button>`;
    } else {
      const reason = creditsLeft < athlete.cost ? 'Crediti Insufficienti' : check.reason ?? 'Non Disponibile';
      ctaHtml = `<button type="button" class="hud-btn draft-inspector-cta" disabled>${escapeHtml(reason)}</button>`;
    }

    const statBar = (label: string, val: number, max: number, color: string) => `
      <div class="inspector-stat">
        <span class="inspector-stat__label">${label}</span>
        <div class="inspector-stat__track">
          <div class="inspector-stat__fill" style="width:${Math.round((val / max) * 100)}%;background:${color};box-shadow:0 0 10px ${color}66"></div>
        </div>
        <strong class="inspector-stat__val">${val}</strong>
      </div>
    `;

    this.previewHost.remove();
    panel.innerHTML = `
      <div class="draft-inspector-card" style="--card-accent:${accent}">
        <div class="draft-inspector-header">
          <div class="draft-inspector-role">
            <span class="role-icon-badge" style="color:${accent};border-color:${accent}88">${getRoleIconSvg(athlete.role, 16)}</span>
            <div>
              <div class="draft-inspector-class" style="color:${accent}">${escapeHtml(def.displayName)} · ${escapeHtml(athlete.roleLabel)}</div>
              <h2 class="draft-inspector-name">${escapeHtml(athlete.name)}</h2>
            </div>
          </div>
          <div class="draft-inspector-cost">${athlete.cost} <span>CR</span></div>
        </div>

        <div class="draft-showcase">
          <div class="draft-showcase__glow" style="background:radial-gradient(circle, ${accent}33 0%, transparent 70%)"></div>
          <div class="draft-showcase__slot" id="draft-inspector-3d-slot"></div>
          <div class="draft-showcase__hint">Trascina per ruotare il modello 3D</div>
        </div>

        <p class="draft-inspector-desc">${escapeHtml(athlete.description)}</p>

        <div class="inspector-stats-grid">
          ${statBar('HP', stats.maxHp, STAT_MAX.hp, '#00ffa3')}
          ${statBar('MOV', stats.mov, STAT_MAX.mov, '#00f0ff')}
          ${statBar('FOR', stats.for, STAT_MAX.for, '#ff6b35')}
          ${statBar('AGI', stats.agi, STAT_MAX.agi, '#ffd54f')}
          ${statBar('ARM', stats.arm, STAT_MAX.arm, '#b84dff')}
        </div>

        <div class="inspector-abilities">
          <div class="inspector-ability inspector-ability--active">
            <div class="inspector-ability__head">
              <span class="inspector-ability__icon">${getActionIconSvg('ABILITY', 14)}</span>
              <span class="tag-active">ATTIVA</span>
              <strong>${escapeHtml(active.name)}</strong>
              <span class="inspector-ability__meta">CD ${active.cooldown} · Gittata ${active.range}</span>
            </div>
            <p>${escapeHtml(active.description)}</p>
          </div>

          <div class="inspector-ability inspector-ability--passive">
            <div class="inspector-ability__head">
              <span class="tag-passive">PASSIVA</span>
              <strong>${escapeHtml(athlete.passive.name)}</strong>
            </div>
            <p>${escapeHtml(athlete.passive.description)}</p>
          </div>
        </div>

        <div class="draft-inspector-footer">${ctaHtml}</div>
      </div>
    `;

    const slot = panel.querySelector<HTMLElement>('#draft-inspector-3d-slot');
    if (slot) {
      slot.appendChild(this.previewHost);
      const stageW = Math.max(Math.round(slot.clientWidth || 440), 260);
      if (!this.inspectorPreview) {
        this.inspectorPreview = new AthleteTurntablePreview({
          container: this.previewHost,
          athleteId: athlete.id,
          team: 'PLAYER',
          width: stageW,
          height: 215,
          autoRotateSpeed: 0.65,
          interactive: true,
        });
      } else {
        this.inspectorPreview.setSize(stageW, 215);
        this.inspectorPreview.setAthlete(athlete.id, 'PLAYER');
      }
    }
  }

  private disposePreview(): void {
    if (this.inspectorPreview) {
      this.inspectorPreview.dispose();
      this.inspectorPreview = null;
    }
    this.previewHost.remove();
  }

  private readonly handleMouseOver = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    const card = target?.closest<HTMLElement>('[data-inspect-athlete]');
    if (!card?.dataset.inspectAthlete) return;
    if (card.dataset.inspectAthlete === this.inspectedAthleteId) return;

    this.inspectedAthleteId = card.dataset.inspectAthlete;
    this.updateInspectorPanel();
  };

  private readonly handleClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    const filterBtn = target.closest<HTMLElement>('[data-draft-filter]');
    if (filterBtn?.dataset.draftFilter) {
      this.activeRoleFilter = filterBtn.dataset.draftFilter as 'ALL' | SportRole;
      this.render();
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
      else if (action === 'menu') this.manager.returnToMainMenu();
      return;
    }

    const inspectCard = target.closest<HTMLElement>('[data-inspect-athlete]');
    if (inspectCard?.dataset.inspectAthlete) {
      this.inspectedAthleteId = inspectCard.dataset.inspectAthlete;
      this.updateInspectorPanel();
    }
  };

  public dispose(): void {
    this.disposePreview();
    this.root.removeEventListener('click', this.handleClick);
    this.root.removeEventListener('mouseover', this.handleMouseOver);
    this.root.remove();
  }
}
