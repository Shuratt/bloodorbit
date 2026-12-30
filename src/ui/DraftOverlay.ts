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
import { AthleteTurntablePreview } from './AthleteTurntablePreview';
import { type DraftRoleFilter, isDraftRoleFilter, splitAthleteName } from './formatters';
import {
  escapeHtml,
  getAbilityIconSvg,
  getActionIconSvg,
  getCornerBracketsSvg,
  getRoleEmblemSvg,
  hexToCss,
} from './icons';

const ROLE_FILTERS: Array<{ id: DraftRoleFilter; label: string }> = [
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

const SYNERGY_DEFS: Array<{
  key: keyof TeamSynergyMetrics;
  label: string;
  color: string;
}> = [
  { key: 'mobility', label: 'Mobilità', color: '#00f0ff' },
  { key: 'impact', label: 'Impatto', color: '#ff6b35' },
  { key: 'control', label: 'Controllo', color: '#b84dff' },
  { key: 'support', label: 'Supporto', color: '#00ffa3' },
];

function getWeightClass(athlete: RosterAthleteTemplate): string {
  const mass = athlete.baseStats.maxHp + athlete.baseStats.for * 2 + athlete.baseStats.arm * 2.5;
  if (mass >= 36) return 'CLASSE COLOSSALE';
  if (mass >= 28) return 'CLASSE PESANTE';
  if (mass >= 21) return 'CLASSE MEDIA';
  return 'CLASSE LEGGERA';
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
 * Schermata Draft Master-Detail stile videogioco tattico professionale:
 * - Sinistra: card atleta da collezione con filigrana SVG, callsign gerarchico, costo diamante e icone abilità uniche
 * - Centro: viewport 3D con mirino telemetrico discreto e celle statistiche tattiche segmentate angolate
 * - Destra: dock squadra a 6 slot con preview dinamica fantasma/pulsante sulle barre "Bilanciamento Squadra"
 */
export class DraftOverlay {
  private readonly root: HTMLElement;
  private readonly manager: MatchManager;
  private activeRoleFilter: DraftRoleFilter = 'ALL';
  private inspectedAthleteId: string = ROSTER_POOL[0]?.id ?? '';
  private previewCandidateId: string | null = null;
  private readonly previewHost: HTMLElement;
  private inspectorPreview: AthleteTurntablePreview | null = null;
  private slotResizeObserver: ResizeObserver | null = null;
  private shellBuilt = false;
  private inspectorShellBuilt = false;

  constructor(container: HTMLElement, manager: MatchManager) {
    this.manager = manager;
    this.root = document.createElement('div');
    this.root.className = 'draft-overlay';
    container.appendChild(this.root);

    this.previewHost = document.createElement('div');
    this.previewHost.className = 'draft-showcase__turntable-host';

    this.root.addEventListener('click', this.handleClick);
    this.root.addEventListener('mouseover', this.handleMouseOver);
    this.root.addEventListener('mouseleave', this.handleMouseLeave, true);
    window.addEventListener('resize', this.handleWindowResize);
    this.render();
  }

  public render(): void {
    const state = this.manager.getState();
    const isVisible = state.phase === 'DRAFT';
    this.root.style.display = isVisible ? 'flex' : 'none';
    if (!isVisible) {
      this.disposePreview();
      this.shellBuilt = false;
      this.inspectorShellBuilt = false;
      return;
    }

    if (!this.shellBuilt) {
      this.buildShell();
      this.shellBuilt = true;
    }

    const selectedRoster = this.manager.getDraftRoster('PLAYER');
    const selectedIds = new Set(selectedRoster.map((a) => a.id));
    const filteredPool =
      this.activeRoleFilter === 'ALL'
        ? ROSTER_POOL
        : ROSTER_POOL.filter((a) => a.role === this.activeRoleFilter);

    if (!filteredPool.some((a) => a.id === this.inspectedAthleteId) && filteredPool[0]) {
      this.inspectedAthleteId = filteredPool[0].id;
    }

    if (
      this.previewCandidateId &&
      (selectedIds.has(this.previewCandidateId) || selectedRoster.length >= MAX_ROSTER_SIZE)
    ) {
      this.previewCandidateId = null;
    }

    this.updateHeader(state.creditsRemaining.PLAYER, selectedRoster.length);
    this.updateFilterTabs();
    this.updatePoolList(filteredPool, selectedIds, state.creditsRemaining.PLAYER);
    this.updateDockPanel(selectedRoster);
    this.updateInspectorPanel();
    this.updateSynergyBars();
  }

  private buildShell(): void {
    this.previewHost.remove();
    this.disconnectResizeObserver();
    this.inspectorShellBuilt = false;

    const filterTabsHtml = ROLE_FILTERS.map(
      (f) =>
        `<button type="button" class="draft-filter-pill ${
          this.activeRoleFilter === f.id ? 'is-active' : ''
        }" data-draft-filter="${f.id}">${escapeHtml(f.label)}</button>`,
    ).join('');

    this.root.innerHTML = `
      <div class="draft-shell hud-framed">
        ${getCornerBracketsSvg()}
        <header class="draft-header">
          <div class="draft-header__brand">
            <button type="button" class="hud-btn hud-btn--icon draft-back-btn" data-draft-action="menu" title="Torna al Menu Principale">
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
                <strong id="draft-credits-value" class="text-cyan">0 <small>CR</small></strong>
              </div>
              <div class="draft-credit-ticks" id="draft-credit-ticks" aria-hidden="true"></div>
            </div>

            <div class="draft-squad-counter">
              <span>Squadra</span>
              <strong id="draft-squad-count">0<small>/${MAX_ROSTER_SIZE}</small></strong>
            </div>
          </div>
        </header>

        <div class="draft-master-detail">
          <section class="draft-list-col">
            <div class="draft-filters" id="draft-filters">${filterTabsHtml}</div>
            <div class="draft-athlete-list" id="draft-athlete-list"></div>
          </section>

          <section class="draft-inspector-col" id="draft-inspector-panel"></section>

          <aside class="draft-dock-col">
            <div class="draft-dock-panel hud-framed">
              ${getCornerBracketsSvg('hud-corners-sm')}
              <div class="draft-dock-panel__head">
                <div>
                  <h2>Il Tuo Roster</h2>
                  <span class="draft-dock-panel__sub">4 obbligatori · 2 opzionali</span>
                </div>
                <span id="draft-roster-status"></span>
              </div>

              <div class="dock-slots-list" id="draft-dock-slots"></div>

              <div class="draft-synergy" id="draft-synergy-panel">
                <div class="draft-synergy__head">
                  <span class="draft-synergy__title">Bilanciamento Squadra</span>
                  <span class="draft-synergy__hint" id="draft-synergy-hint"></span>
                </div>
                ${SYNERGY_DEFS.map((def) => this.renderSynergyRow(def.key, def.label, def.color)).join('')}
              </div>

              <div class="draft-dock-actions">
                <div class="draft-dock-actions__row">
                  <button type="button" class="hud-btn" data-draft-action="auto">Auto-Draft</button>
                  <button type="button" class="hud-btn" id="draft-clear-btn" data-draft-action="clear">Svuota</button>
                </div>
                <button type="button" class="hud-btn hud-btn--primary hud-btn--icon draft-confirm-btn" id="draft-confirm-btn" data-draft-action="confirm">
                  <span>Scendi in Arena</span>
                  ${getActionIconSvg('ARROW_RIGHT', 15)}
                </button>
              </div>
            </div>
          </aside>
        </div>
      </div>
    `;
  }

  private updateHeader(creditsLeft: number, squadCount: number): void {
    const creditsSpent = DRAFT_BUDGET_CREDITS - creditsLeft;
    const creditsSpentPct = Math.max(0, Math.min(100, (creditsSpent / DRAFT_BUDGET_CREDITS) * 100));
    const creditsEl = this.root.querySelector<HTMLElement>('#draft-credits-value');
    if (creditsEl) {
      creditsEl.className = creditsLeft < 130 ? 'text-warn' : 'text-cyan';
      creditsEl.innerHTML = `${creditsLeft} <small>CR</small>`;
    }
    const ticksEl = this.root.querySelector<HTMLElement>('#draft-credit-ticks');
    if (ticksEl) {
      ticksEl.innerHTML = Array.from({ length: 10 }, (_, idx) => {
        const threshold = (idx + 1) * 10;
        const active = creditsSpentPct >= threshold - 4;
        return `<i class="credit-tick ${active ? 'is-spent' : ''}"></i>`;
      }).join('');
    }
    const countEl = this.root.querySelector<HTMLElement>('#draft-squad-count');
    if (countEl) {
      countEl.innerHTML = `${squadCount}<small>/${MAX_ROSTER_SIZE}</small>`;
    }
  }

  private updateFilterTabs(): void {
    this.root.querySelectorAll<HTMLElement>('[data-draft-filter]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.draftFilter === this.activeRoleFilter);
    });
  }

  private updatePoolList(
    filteredPool: ReadonlyArray<RosterAthleteTemplate>,
    selectedIds: ReadonlySet<string>,
    creditsLeft: number,
  ): void {
    const listEl = this.root.querySelector<HTMLElement>('#draft-athlete-list');
    if (!listEl) return;
    listEl.innerHTML = filteredPool
      .map((athlete) => this.renderPoolRow(athlete, selectedIds.has(athlete.id), creditsLeft))
      .join('');
  }

  private updateDockPanel(selectedRoster: ReadonlyArray<RosterAthleteTemplate>): void {
    const isValid = this.manager.isDraftValid();
    const missingCount = Math.max(0, MIN_ROSTER_SIZE - selectedRoster.length);
    const statusEl = this.root.querySelector<HTMLElement>('#draft-roster-status');
    if (statusEl) {
      statusEl.innerHTML = isValid
        ? `<span class="core-hud__badge badge--ok">${getActionIconSvg('CHECK', 10)} Roster Valido</span>`
        : `<span class="core-hud__badge badge--warn">Mancano ${missingCount}</span>`;
    }

    const slotsEl = this.root.querySelector<HTMLElement>('#draft-dock-slots');
    if (slotsEl) {
      slotsEl.innerHTML = Array.from({ length: MAX_ROSTER_SIZE }, (_, idx) => {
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
        const { realName, callsign } = splitAthleteName(athlete.name, athlete.nickname);
        return `
          <div class="dock-slot dock-slot--filled" style="--slot-accent:${accent}" data-inspect-athlete="${athlete.id}">
            <div class="dock-slot__icon" style="color:${accent}">${getRoleEmblemSvg(athlete.role, 18)}</div>
            <div class="dock-slot__info">
              <div class="dock-slot__name">${escapeHtml(realName)} <em class="callsign-inline" style="color:${accent}">"${escapeHtml(callsign)}"</em></div>
              <div class="dock-slot__meta">${escapeHtml(athlete.roleLabel)} · <strong>${athlete.cost} CR</strong></div>
            </div>
            <button type="button" class="dock-slot__remove" data-draft-remove="${athlete.id}" title="Rimuovi dal roster" aria-label="Rimuovi ${escapeHtml(realName)}">
              ${getActionIconSvg('CLOSE', 11)}
            </button>
          </div>
        `;
      }).join('');
    }

    const clearBtn = this.root.querySelector<HTMLButtonElement>('#draft-clear-btn');
    if (clearBtn) clearBtn.disabled = selectedRoster.length === 0;
    const confirmBtn = this.root.querySelector<HTMLButtonElement>('#draft-confirm-btn');
    if (confirmBtn) confirmBtn.disabled = !isValid;
  }

  private renderSynergyRow(key: keyof TeamSynergyMetrics, label: string, color: string): string {
    return `
      <div class="synergy-row" data-synergy-key="${key}">
        <span class="synergy-row__label">${label}</span>
        <div class="synergy-row__track">
          <div class="synergy-row__ghost" style="width:0%; --syn-color:${color}"></div>
          <div class="synergy-row__fill" style="width:0%; background:${color}; box-shadow:0 0 8px ${color}66"></div>
        </div>
        <div class="synergy-row__nums">
          <span class="synergy-row__val">0</span>
          <span class="synergy-row__delta"></span>
        </div>
      </div>
    `;
  }

  private updateSynergyBars(): void {
    const panel = this.root.querySelector<HTMLElement>('#draft-synergy-panel');
    if (!panel) return;

    const selectedRoster = this.manager.getDraftRoster('PLAYER');
    const current = computeTeamSynergy(selectedRoster);
    const hintEl = panel.querySelector<HTMLElement>('#draft-synergy-hint');

    let projected: TeamSynergyMetrics | null = null;
    if (
      this.previewCandidateId &&
      selectedRoster.length < MAX_ROSTER_SIZE &&
      !selectedRoster.some((a) => a.id === this.previewCandidateId)
    ) {
      const candidate = getRosterTemplateById(this.previewCandidateId);
      if (candidate) {
        projected = computeTeamSynergy([...selectedRoster, candidate]);
        if (hintEl) {
          hintEl.textContent = `+ ${candidate.nickname.toUpperCase()}`;
          hintEl.classList.add('is-active');
        }
      }
    } else if (hintEl) {
      hintEl.textContent = '';
      hintEl.classList.remove('is-active');
    }

    for (const def of SYNERGY_DEFS) {
      const row = panel.querySelector<HTMLElement>(`[data-synergy-key="${def.key}"]`);
      if (!row) continue;

      const fill = row.querySelector<HTMLElement>('.synergy-row__fill');
      const ghost = row.querySelector<HTMLElement>('.synergy-row__ghost');
      const valEl = row.querySelector<HTMLElement>('.synergy-row__val');
      const deltaEl = row.querySelector<HTMLElement>('.synergy-row__delta');

      const curVal = current[def.key];
      const projVal = projected ? projected[def.key] : curVal;
      const delta = projVal - curVal;

      if (fill) fill.style.width = `${curVal}%`;
      if (valEl) valEl.textContent = `${curVal}`;

      if (ghost) {
        if (projected && delta > 0) {
          ghost.style.left = `${curVal}%`;
          ghost.style.width = `${delta}%`;
          ghost.classList.remove('is-neg');
          ghost.classList.add('is-preview');
        } else if (projected && delta < 0) {
          ghost.style.left = `${projVal}%`;
          ghost.style.width = `${Math.abs(delta)}%`;
          ghost.classList.add('is-neg', 'is-preview');
        } else {
          ghost.style.width = '0%';
          ghost.classList.remove('is-preview', 'is-neg');
        }
      }

      if (deltaEl) {
        if (projected && delta !== 0) {
          deltaEl.textContent = delta > 0 ? `+${delta}` : `${delta}`;
          deltaEl.className = `synergy-row__delta is-visible ${delta > 0 ? 'is-pos' : 'is-neg'}`;
        } else {
          deltaEl.textContent = '';
          deltaEl.className = 'synergy-row__delta';
        }
      }
    }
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
    const { realName, callsign } = splitAthleteName(athlete.name, athlete.nickname);

    let statusCls = 'status-avail';
    let statusLabel = 'Libero';
    if (isRecruited) {
      statusCls = 'status-recruited';
      statusLabel = 'In Rosa';
    } else if (!canAfford) {
      statusCls = 'status-locked';
      statusLabel = 'Budget';
    }

    return `
      <article
        class="draft-row-card ${isRecruited ? 'is-recruited' : ''} ${isInspected ? 'is-inspected' : ''}"
        style="--card-accent:${accent}"
        data-inspect-athlete="${athlete.id}"
      >
        <span class="draft-row-card__stripe" aria-hidden="true"></span>
        <span class="draft-row-card__watermark" aria-hidden="true">${getRoleEmblemSvg(athlete.role, 86)}</span>

        <div class="draft-row-card__top">
          <div class="role-icon-badge" style="color:${accent};border-color:${accent}88">
            ${getRoleEmblemSvg(athlete.role, 18)}
          </div>
          <div class="draft-row-card__identity">
            <div class="draft-row-card__callsign-row">
              <span class="draft-row-card__callsign" style="color:${accent}">"${escapeHtml(callsign)}"</span>
              <span class="draft-row-card__role">${escapeHtml(athlete.roleLabel)}</span>
            </div>
            <div class="draft-row-card__name">${escapeHtml(realName)}</div>
          </div>
          <div class="draft-row-card__cost-wrap">
            <div class="cost-diamond-pill">
              <strong>${athlete.cost}</strong><small>CR</small>
            </div>
            <span class="draft-row-status ${statusCls}">${statusLabel}</span>
          </div>
        </div>

        <div class="draft-row-card__stats-strip">
          <span class="mini-stat-chip"><em>HP</em><b>${s.maxHp}</b></span>
          <span class="mini-stat-chip"><em>MOV</em><b>${s.mov}</b></span>
          <span class="mini-stat-chip"><em>FOR</em><b>${s.for}</b></span>
          <span class="mini-stat-chip"><em>AGI</em><b>${s.agi}</b></span>
          <span class="mini-stat-chip"><em>ARM</em><b>${s.arm}</b></span>
        </div>

        <div class="draft-row-card__abilities">
          <span class="draft-row-ability">
            <i class="kit-icon kit-icon--active">${getAbilityIconSvg(active.id, 13)}</i>
            <em>${escapeHtml(active.name)}</em>
          </span>
          <span class="draft-row-ability">
            <i class="kit-icon kit-icon--passive">${getActionIconSvg('PASSIVE', 12)}</i>
            <em>${escapeHtml(athlete.passive.name)}</em>
          </span>
        </div>
      </article>
    `;
  }

  private renderSegmentedStatRow(
    label: string,
    val: number,
    max: number,
    color: string,
    iconSvg?: string,
  ): string {
    const cells = Array.from({ length: max }, (_, idx) => {
      const filled = idx < val;
      return `<i class="seg-cell ${filled ? 'is-filled' : ''}" style="${
        filled ? `background:${color};box-shadow:0 0 6px ${color}66` : ''
      }"></i>`;
    }).join('');

    return `
      <div class="inspector-stat">
        <span class="inspector-stat__label">${iconSvg ?? ''}${label}</span>
        <div class="inspector-stat__cells" style="--cell-count:${max}">${cells}</div>
        <strong class="inspector-stat__val" style="color:${color}">${val}</strong>
      </div>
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
    const { realName, callsign } = splitAthleteName(athlete.name, athlete.nickname);
    const weightClass = getWeightClass(athlete);
    const sectorCode = `SEC-${String(ROSTER_POOL.indexOf(athlete) + 1).padStart(2, '0')}`;

    this.root.querySelectorAll<HTMLElement>('.draft-row-card').forEach((card) => {
      card.classList.toggle('is-inspected', card.dataset.inspectAthlete === athlete.id);
    });

    let ctaHtml: string;
    if (isRecruited) {
      ctaHtml = `<button type="button" class="hud-btn hud-btn--danger hud-btn--icon draft-inspector-cta" data-draft-remove="${athlete.id}">${getActionIconSvg('CLOSE', 14)} <span>Rimuovi dal Roster (+${athlete.cost} CR)</span></button>`;
    } else if (check.ok) {
      ctaHtml = `<button type="button" class="hud-btn hud-btn--primary hud-btn--icon draft-inspector-cta" data-draft-add="${athlete.id}">${getActionIconSvg('CHECK', 14)} <span>Recluta "${escapeHtml(callsign)}" · ${athlete.cost} CR</span></button>`;
    } else {
      const reason = creditsLeft < athlete.cost ? 'Crediti Insufficienti' : check.reason ?? 'Non Disponibile';
      ctaHtml = `<button type="button" class="hud-btn draft-inspector-cta" disabled>${escapeHtml(reason)}</button>`;
    }

    if (!this.inspectorShellBuilt) {
      panel.innerHTML = `
        <div class="draft-inspector-card hud-framed" id="draft-inspector-card" style="--card-accent:${accent}">
          ${getCornerBracketsSvg()}
          <div class="draft-inspector-header">
            <div class="draft-inspector-role">
              <span class="role-icon-badge role-icon-badge--lg" id="insp-role-badge"></span>
              <div>
                <div class="draft-inspector-class" id="insp-class"></div>
                <h2 class="draft-inspector-name" id="insp-name"></h2>
              </div>
            </div>
            <div class="cost-diamond-pill cost-diamond-pill--lg" id="insp-cost"></div>
          </div>

          <div class="draft-showcase">
            <div class="draft-showcase__glow" id="insp-glow"></div>
            <div class="draft-showcase__hud" aria-hidden="true">
              <span class="tele-corner tele-corner--tl"></span>
              <span class="tele-corner tele-corner--tr"></span>
              <span class="tele-corner tele-corner--bl"></span>
              <span class="tele-corner tele-corner--br"></span>
              <span class="tele-tag tele-tag--tl" id="insp-tele-tl"></span>
              <span class="tele-tag tele-tag--tr" id="insp-tele-tr"></span>
              <span class="tele-tag tele-tag--bl" id="insp-tele-bl"></span>
              <span class="tele-axis tele-axis--l"></span>
              <span class="tele-axis tele-axis--r"></span>
            </div>
            <div class="draft-showcase__slot" id="draft-inspector-3d-slot"></div>
            <div class="draft-showcase__hint">
              ${getActionIconSvg('DRAG', 12)}
              <span>Trascina per ruotare</span>
            </div>
          </div>

          <p class="draft-inspector-desc" id="insp-desc"></p>
          <div class="inspector-stats-grid" id="insp-stats"></div>
          <div class="inspector-abilities" id="insp-abilities"></div>
          <div class="draft-inspector-footer" id="insp-footer"></div>
        </div>
      `;

      const slot = panel.querySelector<HTMLElement>('#draft-inspector-3d-slot');
      if (slot) {
        slot.appendChild(this.previewHost);
        const stageW = Math.max(Math.round(slot.clientWidth || 440), 240);
        const stageH = Math.max(Math.round(slot.clientHeight || 210), 140);
        if (!this.inspectorPreview) {
          this.inspectorPreview = new AthleteTurntablePreview({
            container: this.previewHost,
            athleteId: athlete.id,
            team: 'PLAYER',
            width: stageW,
            height: stageH,
            autoRotateSpeed: 0.65,
            interactive: true,
          });
        } else {
          this.inspectorPreview.setSize(stageW, stageH);
          this.inspectorPreview.setAthlete(athlete.id, 'PLAYER');
        }

        if (typeof ResizeObserver !== 'undefined' && !this.slotResizeObserver) {
          this.slotResizeObserver = new ResizeObserver(() => this.syncPreviewSize());
          this.slotResizeObserver.observe(slot);
        }
      }
      this.inspectorShellBuilt = true;
    }

    const card = panel.querySelector<HTMLElement>('#draft-inspector-card');
    if (card) card.style.setProperty('--card-accent', accent);

    const roleBadge = panel.querySelector<HTMLElement>('#insp-role-badge');
    if (roleBadge) {
      roleBadge.style.color = accent;
      roleBadge.style.borderColor = `${accent}99`;
      roleBadge.innerHTML = getRoleEmblemSvg(athlete.role, 24);
    }
    const classEl = panel.querySelector<HTMLElement>('#insp-class');
    if (classEl) {
      classEl.style.color = accent;
      classEl.textContent = `${def.displayName} // ${athlete.roleLabel}`;
    }
    const nameEl = panel.querySelector<HTMLElement>('#insp-name');
    if (nameEl) {
      nameEl.innerHTML = `${escapeHtml(realName)} <span class="draft-inspector-callsign" style="color:${accent}">"${escapeHtml(callsign)}"</span>`;
    }
    const costEl = panel.querySelector<HTMLElement>('#insp-cost');
    if (costEl) costEl.innerHTML = `<strong>${athlete.cost}</strong><small>CR</small>`;

    const glowEl = panel.querySelector<HTMLElement>('#insp-glow');
    if (glowEl) {
      glowEl.style.background = `radial-gradient(circle, ${accent}2e 0%, transparent 72%)`;
    }
    const tl = panel.querySelector<HTMLElement>('#insp-tele-tl');
    if (tl) tl.textContent = `${sectorCode} // HOLO-BAY`;
    const tr = panel.querySelector<HTMLElement>('#insp-tele-tr');
    if (tr) tr.textContent = weightClass;
    const bl = panel.querySelector<HTMLElement>('#insp-tele-bl');
    if (bl) bl.textContent = `ID: ${athlete.id.toUpperCase()}`;

    const descEl = panel.querySelector<HTMLElement>('#insp-desc');
    if (descEl) descEl.textContent = athlete.description;

    const statsEl = panel.querySelector<HTMLElement>('#insp-stats');
    if (statsEl) {
      statsEl.innerHTML = `
        ${this.renderSegmentedStatRow('HP', stats.maxHp, STAT_MAX.hp, '#00ffa3')}
        ${this.renderSegmentedStatRow('MOV', stats.mov, STAT_MAX.mov, '#00f0ff')}
        ${this.renderSegmentedStatRow('FOR', stats.for, STAT_MAX.for, '#ff6b35')}
        ${this.renderSegmentedStatRow('AGI', stats.agi, STAT_MAX.agi, '#ffd54f')}
        ${this.renderSegmentedStatRow('ARM', stats.arm, STAT_MAX.arm, '#b84dff', getActionIconSvg('SHIELD_ARM', 11))}
      `;
    }

    const abilitiesEl = panel.querySelector<HTMLElement>('#insp-abilities');
    if (abilitiesEl) {
      abilitiesEl.innerHTML = `
        <div class="inspector-ability inspector-ability--active">
          <div class="inspector-ability__head">
            <span class="inspector-ability__icon">${getAbilityIconSvg(active.id, 18)}</span>
            <span class="tag-active">ATTIVA</span>
            <strong>${escapeHtml(active.name)}</strong>
            <span class="inspector-ability__meta">CD ${active.cooldown} · R${active.range}</span>
          </div>
          <p>${escapeHtml(active.description)}</p>
        </div>

        <div class="inspector-ability inspector-ability--passive">
          <div class="inspector-ability__head">
            <span class="inspector-ability__icon inspector-ability__icon--passive">${getActionIconSvg('PASSIVE', 15)}</span>
            <span class="tag-passive">PASSIVA</span>
            <strong>${escapeHtml(athlete.passive.name)}</strong>
          </div>
          <p>${escapeHtml(athlete.passive.description)}</p>
        </div>
      `;
    }

    const footerEl = panel.querySelector<HTMLElement>('#insp-footer');
    if (footerEl) footerEl.innerHTML = ctaHtml;

    if (this.inspectorPreview) {
      this.inspectorPreview.setAthlete(athlete.id, 'PLAYER');
    }
  }

  private syncPreviewSize(): void {
    const slot = this.root.querySelector<HTMLElement>('#draft-inspector-3d-slot');
    if (!slot || !this.inspectorPreview) return;
    const w = Math.max(Math.round(slot.clientWidth), 220);
    const h = Math.max(Math.round(slot.clientHeight), 130);
    this.inspectorPreview.setSize(w, h);
  }

  private disconnectResizeObserver(): void {
    if (this.slotResizeObserver) {
      this.slotResizeObserver.disconnect();
      this.slotResizeObserver = null;
    }
  }

  private disposePreview(): void {
    this.disconnectResizeObserver();
    if (this.inspectorPreview) {
      this.inspectorPreview.dispose();
      this.inspectorPreview = null;
    }
    this.previewHost.remove();
  }

  private readonly handleWindowResize = (): void => {
    this.syncPreviewSize();
  };

  private readonly handleMouseOver = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    const card = target?.closest<HTMLElement>('[data-inspect-athlete]');
    if (!card?.dataset.inspectAthlete) return;

    const id = card.dataset.inspectAthlete;
    const changedInspect = id !== this.inspectedAthleteId;
    const isPoolCard = card.classList.contains('draft-row-card');
    const nextCandidate = isPoolCard ? id : null;
    const changedPreview = nextCandidate !== this.previewCandidateId;

    if (changedInspect) {
      this.inspectedAthleteId = id;
      this.updateInspectorPanel();
    }
    if (changedPreview) {
      this.previewCandidateId = nextCandidate;
      this.updateSynergyBars();
    }
  };

  private readonly handleMouseLeave = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (target?.id === 'draft-athlete-list' && this.previewCandidateId !== null) {
      this.previewCandidateId = null;
      this.updateSynergyBars();
    }
  };

  private readonly handleClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    const filterBtn = target.closest<HTMLElement>('[data-draft-filter]');
    if (filterBtn && isDraftRoleFilter(filterBtn.dataset.draftFilter)) {
      this.activeRoleFilter = filterBtn.dataset.draftFilter;
      this.previewCandidateId = null;
      this.render();
      return;
    }

    const addBtn = target.closest<HTMLElement>('[data-draft-add]');
    if (addBtn?.dataset.draftAdd) {
      this.previewCandidateId = null;
      this.manager.addDraftAthlete(addBtn.dataset.draftAdd);
      return;
    }

    const removeBtn = target.closest<HTMLElement>('[data-draft-remove]');
    if (removeBtn?.dataset.draftRemove) {
      this.previewCandidateId = null;
      this.manager.removeDraftAthlete(removeBtn.dataset.draftRemove);
      return;
    }

    const actionBtn = target.closest<HTMLElement>('[data-draft-action]');
    if (actionBtn?.dataset.draftAction) {
      const action = actionBtn.dataset.draftAction;
      this.previewCandidateId = null;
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
    window.removeEventListener('resize', this.handleWindowResize);
    this.disposePreview();
    this.root.removeEventListener('click', this.handleClick);
    this.root.removeEventListener('mouseover', this.handleMouseOver);
    this.root.removeEventListener('mouseleave', this.handleMouseLeave, true);
    this.root.remove();
  }
}
