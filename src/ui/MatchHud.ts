import { SPECIAL_ZONE_SPECS, getTile } from '../board';
import { getClassDefinition, getUnitActiveAbility, getUnitPassive } from '../entities';
import {
  calculateDodgeChance,
  evaluateFlagPass,
  getDecoyAt,
  getEffectiveArm,
  getEffectiveFor,
  getUnitAt,
  getUnitById,
  isUnitActive,
  isUnitOnField,
  previewBlock,
} from '../rules';
import type { MatchManager, PlayerCommandMode } from '../state';
import type { FlagState, GridCoord, TeamId, UnitInstance } from '../types/game';
import { AthleteTurntablePreview } from './AthleteTurntablePreview';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function phaseLabel(phase: string): string {
  switch (phase) {
    case 'DEPLOYMENT':
      return 'SCHIERAMENTO';
    case 'PLAYER_TURN':
      return 'TURNO PLAYER';
    case 'AI_TURN':
      return 'TURNO IA';
    case 'ROUND_END':
      return 'FINE ROUND';
    case 'MATCH_OVER':
      return 'PARTITA CONCLUSA';
    default:
      return phase;
  }
}

function classifyLogEntry(entry: string): string {
  const lower = entry.toLowerCase();
  if (lower.includes('punto') || lower.includes('vittoria') || lower.includes('bandiera')) {
    return 'log-entry--flag';
  }
  if (lower.includes('placc') || lower.includes('spint') || lower.includes('ko') || lower.includes('knockdown')) {
    return 'log-entry--combat';
  }
  if (lower.includes('schivata') || lower.includes('dodge')) {
    return 'log-entry--dodge';
  }
  if (lower.includes('pass') || lower.includes('handoff') || lower.includes('lancio')) {
    return 'log-entry--pass';
  }
  return '';
}

/**
 * HUD Tattico Cyber-Arcano stile Duelyst / Blood Bowl:
 * - Top Bar: Best of 3, Turno attivo e stato in tempo reale delle due Bandiere
 * - Basso-Sinistra: Scheda Atleta stile Blood Bowl (ritratto, HP, MOV/FOR/AGI/ARM, stato, tooltip Passiva)
 * - Basso-Centro: Barra Azioni stile Duelyst con scorciatoie 1-5 e tooltip abilità
 * - Destra: Controlli rapidi (G, C, Spazio), selettore squadra, Ispettore Tattico e Log Eventi scorrevole
 */
export class MatchHud {
  private readonly root: HTMLElement;
  private readonly manager: MatchManager;
  private readonly onToggleGrid: () => void;
  private readonly onResetCamera: () => void;
  private gridVisible = true;
  private hoveredCoord: GridCoord | null = null;
  private readonly portraitHost: HTMLElement;
  private portraitPreview: AthleteTurntablePreview | null = null;

  constructor(
    container: HTMLElement,
    manager: MatchManager,
    callbacks: { onToggleGrid: () => void; onResetCamera: () => void },
  ) {
    this.manager = manager;
    this.onToggleGrid = callbacks.onToggleGrid;
    this.onResetCamera = callbacks.onResetCamera;

    this.root = document.createElement('div');
    this.root.className = 'match-hud-layer';
    container.appendChild(this.root);

    this.portraitHost = document.createElement('div');
    this.portraitHost.className = 'bb-card__portrait-host';

    this.root.addEventListener('click', this.handleClick);
    this.render();
  }

  public setGridVisible(visible: boolean): void {
    this.gridVisible = visible;
    this.render();
  }

  public setHoveredCoord(coord: GridCoord | null): void {
    this.hoveredCoord = coord ? { ...coord } : null;
    this.renderHoverInspectorOnly();
  }

  public render(): void {
    const state = this.manager.getState();
    const visible = state.phase !== 'DRAFT';
    this.root.style.display = visible ? 'block' : 'none';
    if (!visible) {
      this.disposePortraitPreview();
      return;
    }

    this.portraitHost.remove();

    const displayedUnit =
      state.phase === 'DEPLOYMENT' ? null : this.getDisplayedAthleteUnit();

    const topBarHtml = this.renderTopBar();
    const leftHtml =
      state.phase === 'DEPLOYMENT'
        ? this.renderDeploymentPanel()
        : this.renderAthleteCardBottomLeft(displayedUnit);
    const centerBarHtml =
      state.phase === 'DEPLOYMENT' ? '' : this.renderDuelystActionBar();
    const rightHtml = this.renderRightColumn();
    const modalHtml = this.renderPhaseModal();

    this.root.innerHTML = `
      ${topBarHtml}
      <div class="hud-bottom-left">${leftHtml}</div>
      <div class="hud-bottom-center">${centerBarHtml}</div>
      <div class="hud-right-col">${rightHtml}</div>
      ${modalHtml}
    `;

    this.syncPortraitPreview(displayedUnit);
    this.renderHoverInspectorOnly();
  }

  private getDisplayedAthleteUnit(): UnitInstance | null {
    const state = this.manager.getState();
    return (
      state.units.find((u) => u.id === state.selectedUnitId) ??
      state.units.find((u) => u.team === 'PLAYER' && isUnitOnField(u)) ??
      null
    );
  }

  private syncPortraitPreview(unit: UnitInstance | null): void {
    if (!unit) {
      this.disposePortraitPreview();
      return;
    }
    const slot = this.root.querySelector<HTMLElement>('#bb-card-portrait-slot');
    if (!slot) {
      this.disposePortraitPreview();
      return;
    }

    if (!this.portraitPreview) {
      this.portraitPreview = new AthleteTurntablePreview({
        container: this.portraitHost,
        athleteId: unit.templateId,
        team: unit.team,
        width: 78,
        height: 78,
        autoRotateSpeed: 0.78,
        interactive: true,
      });
    } else {
      this.portraitPreview.setAthlete(unit.templateId, unit.team);
    }

    slot.appendChild(this.portraitHost);
  }

  private disposePortraitPreview(): void {
    if (this.portraitPreview) {
      this.portraitPreview.dispose();
      this.portraitPreview = null;
    }
    this.portraitHost.remove();
  }

  private formatFlagStatus(flag: FlagState): { text: string; badgeClass: string } {
    const state = this.manager.getState();
    if (flag.status === 'AT_BASE') {
      return { text: 'In Base', badgeClass: 'flag-pill--base' };
    }
    if (flag.status === 'CARRIED' && flag.carrierUnitId) {
      const carrier = getUnitById(state.units, flag.carrierUnitId);
      const shortName = carrier ? carrier.name.split(' ')[0] : 'Atleta';
      return {
        text: `Trasportata da ${shortName}`,
        badgeClass: 'flag-pill--carried',
      };
    }
    return {
      text: `A Terra (${flag.position.x},${flag.position.z})`,
      badgeClass: 'flag-pill--dropped',
    };
  }

  private renderTopBar(): string {
    const state = this.manager.getState();
    const pScore = state.scores.PLAYER;
    const aScore = state.scores.AI;
    const turnBadgeClass =
      state.phase === 'PLAYER_TURN'
        ? 'badge--ok'
        : state.phase === 'AI_TURN'
          ? 'badge--danger'
          : 'badge--special';

    const pFlag = this.formatFlagStatus(state.flags.PLAYER);
    const aFlag = this.formatFlagStatus(state.flags.AI);

    const renderPips = (score: number, cls: string) =>
      [0, 1]
        .map((idx) => `<span class="score-pip ${idx < score ? cls : ''}"></span>`)
        .join('');

    return `
      <header class="scoreboard-bar">
        <div class="scoreboard-team scoreboard-team--player">
          <div class="team-flag-status">
            <span class="team-tag">PLAYER</span>
            <span class="flag-pill ${pFlag.badgeClass}">⚑ ${escapeHtml(pFlag.text)}</span>
          </div>
          <div class="score-pips">${renderPips(pScore, 'pip-player')}</div>
          <strong class="team-score">${pScore}</strong>
        </div>

        <div class="scoreboard-center">
          <div class="scoreboard-round">ROUND ${state.roundNumber} · TURNO ${state.turnNumber} · BEST OF 3</div>
          <div class="core-hud__badge ${turnBadgeClass}">${phaseLabel(state.phase)}</div>
        </div>

        <div class="scoreboard-team scoreboard-team--ai">
          <strong class="team-score">${aScore}</strong>
          <div class="score-pips">${renderPips(aScore, 'pip-ai')}</div>
          <div class="team-flag-status team-flag-status--right">
            <span class="team-tag">IA</span>
            <span class="flag-pill ${aFlag.badgeClass}">⚑ ${escapeHtml(aFlag.text)}</span>
          </div>
        </div>
      </header>
    `;
  }

  private renderDeploymentPanel(): string {
    const state = this.manager.getState();
    const playerUnits = this.manager.getPlayerUnits();
    const allPlaced = this.manager.areAllPlayerUnitsDeployed();
    const placedCount = playerUnits.filter((u) => this.manager.isUnitDeployed(u.id)).length;

    const unitRows = playerUnits
      .map((unit) => {
        const deployed = this.manager.isUnitDeployed(unit.id);
        const selected = state.selectedUnitId === unit.id;
        const def = getClassDefinition(unit.classId);
        return `
          <div class="bench-unit ${selected ? 'bench-unit--selected' : ''}" data-select-unit="${unit.id}">
            <div class="bench-unit__main">
              <div class="bench-unit__name">${escapeHtml(unit.name)}</div>
              <div class="bench-unit__sub">${escapeHtml(def.displayName)} · MOV ${unit.stats.mov} · FOR ${unit.stats.for} · AGI ${unit.stats.agi}</div>
            </div>
            <div class="bench-unit__right">
              ${
                deployed
                  ? `<span class="core-hud__badge badge--ok">(${unit.position.x}, ${unit.position.z})</span>
                     <button type="button" class="hud-btn" data-undeploy-unit="${unit.id}" title="Riporta in panchina">×</button>`
                  : `<span class="core-hud__badge badge--warn">Panchina</span>`
              }
            </div>
          </div>
        `;
      })
      .join('');

    return `
      <section class="hud-panel deploy-panel">
        <div class="hud-panel__header">
          <h2>Schieramento (${placedCount}/${playerUnits.length})</h2>
        </div>
        <p class="hud-help">
          Seleziona un atleta e clicca una casella blu nella tua metà campo per posizionarlo.
        </p>
        <div class="bench-list">${unitRows}</div>
        <div class="hud-panel__actions">
          <button type="button" class="hud-btn" data-deploy-action="auto">Auto-Schiera</button>
          <button type="button" class="hud-btn hud-btn--primary" data-deploy-action="start" ${
            allPlaced ? '' : 'disabled'
          }>Inizia Round →</button>
        </div>
      </section>
    `;
  }

  private renderAthleteCardBottomLeft(unit: UnitInstance | null): string {
    const state = this.manager.getState();

    if (!unit) {
      return `
        <section class="hud-panel bb-card bb-card--empty">
          <div class="hud-help">Clicca un atleta sul campo per aprire la Scheda Atleta.</div>
        </section>
      `;
    }

    const def = getClassDefinition(unit.classId);
    const passive = getUnitPassive(unit);
    const accent = `#${def.accentColorHex.toString(16).padStart(6, '0')}`;
    const hpPct = Math.max(0, Math.min(100, (unit.stats.hp / unit.stats.maxHp) * 100));
    const hpCls = hpPct > 55 ? 'hp--ok' : hpPct > 28 ? 'hp--warn' : 'hp--danger';
    const effFor = getEffectiveFor(unit, state.flags);
    const effArm = getEffectiveArm(unit);
    const effMov =
      unit.team === state.activeTeam
        ? this.manager.getUnitAvailableMov(unit.id, false) || unit.stats.mov
        : Math.max(0, unit.stats.mov - (unit.movPenalty ?? 0));

    let statusBadge = '<span class="core-hud__badge badge--ok">Pronto</span>';
    if (unit.koTimer > 0) {
      statusBadge = `<span class="core-hud__badge badge--danger">KO (${unit.koTimer}T)</span>`;
    } else if (unit.isKnockedDown) {
      statusBadge = '<span class="core-hud__badge badge--warn">Atterrato</span>';
    } else if (unit.team === state.activeTeam) {
      if (this.manager.isUnitTurnDone(unit)) {
        statusBadge = '<span class="core-hud__badge">Attivazione Conclusa</span>';
      } else if (unit.hasMoved || unit.hasActed) {
        statusBadge = '<span class="core-hud__badge badge--warn">1 Azione Rimasta</span>';
      }
    } else {
      statusBadge = `<span class="core-hud__badge">${unit.team === 'AI' ? 'Avversario' : 'In Attesa'}</span>`;
    }

    const teamBorderCls = unit.team === 'PLAYER' ? 'bb-card--player' : 'bb-card--ai';

    return `
      <section class="hud-panel bb-card ${teamBorderCls}" style="--class-accent: ${accent}">
        <div class="bb-card__head">
          <div class="bb-card__portrait-3d" id="bb-card-portrait-slot" title="Anteprima 3D — trascina per ruotare"></div>
          <div class="bb-card__identity">
            <div class="bb-card__role-row">
              <span class="bb-card__role">${escapeHtml(unit.roleLabel || def.roleLabel)}</span>
              ${unit.hasFlag ? '<span class="core-hud__badge badge--special">⚑ Bandiera</span>' : ''}
              ${unit.ignoreTackleZones ? '<span class="core-hud__badge badge--ok">Mirage</span>' : ''}
            </div>
            <h3 class="bb-card__name">${escapeHtml(unit.name)}</h3>
            <div class="bb-card__sub">${escapeHtml(def.displayName)} · Quota h=${unit.elevation}</div>
          </div>
          <div class="bb-card__status">${statusBadge}</div>
        </div>

        <div class="bb-card__hp-row">
          <div class="bb-card__hp-label">
            <span>HP</span>
            <strong>${unit.stats.hp} / ${unit.stats.maxHp}</strong>
          </div>
          <div class="bb-hp-bar">
            <div class="bb-hp-bar__fill ${hpCls}" style="width: ${hpPct}%"></div>
          </div>
        </div>

        <div class="bb-stats-grid">
          <div class="bb-stat"><span>MOV</span><strong>${effMov}</strong></div>
          <div class="bb-stat"><span>FOR</span><strong>${effFor}</strong></div>
          <div class="bb-stat"><span>AGI</span><strong>${unit.stats.agi}</strong></div>
          <div class="bb-stat"><span>ARM</span><strong>${effArm}</strong></div>
        </div>

        <div class="bb-passive-box" tabindex="0">
          <div class="bb-passive-box__title">
            <span class="tag-passive">PASSIVA</span>
            <strong>${escapeHtml(passive.name)}</strong>
            <span class="bb-passive-box__hint">ⓘ Dettagli</span>
          </div>
          <div class="bb-passive-tooltip">
            <strong>${escapeHtml(passive.name)}</strong>
            <p>${escapeHtml(passive.description)}</p>
          </div>
        </div>
      </section>
    `;
  }

  private renderDuelystActionBar(): string {
    const state = this.manager.getState();
    const isPlayerTurn = state.phase === 'PLAYER_TURN';
    const unit = state.units.find((u) => u.id === state.selectedUnitId) ?? null;

    if (!isPlayerTurn || !unit || unit.team !== 'PLAYER' || !isUnitOnField(unit)) {
      const waitMsg =
        state.phase === 'AI_TURN'
          ? 'Turno IA in corso — valutazione tattica...'
          : 'Seleziona un atleta Player attivo per i comandi.';
      return `
        <div class="duelyst-bar duelyst-bar--waiting">
          <span>${waitMsg}</span>
        </div>
      `;
    }

    const commandMode = this.manager.getCommandMode();
    const canMove = this.manager.canUnitMove(unit.id);
    const canAct = this.manager.canUnitAct(unit.id);
    const availMov = this.manager.getUnitAvailableMov(unit.id, false);
    const sprintMov = this.manager.getUnitAvailableMov(unit.id, true);

    const ability = getUnitActiveAbility(unit);
    const cd = unit.cooldowns[ability.id] ?? 0;
    const blockTargets = canAct ? this.manager.getValidBlockTargets(unit.id) : [];
    const abilityTargets = canAct && cd === 0 ? this.manager.getValidAbilityTargetsForUnit(unit.id) : [];
    const passTargets = canAct && unit.hasFlag ? this.manager.getValidPassTargets(unit.id) : [];

    let subcontrolsHtml = '';
    if (commandMode === 'ABILITY') {
      if (ability.id === 'tectonic_holo_block') {
        const tMode = this.manager.getTectonicMode();
        subcontrolsHtml = `
          <div class="duelyst-subbar">
            <span>Tectonic:</span>
            <button type="button" class="hud-btn ${tMode === 'RAISE' ? 'hud-btn--active' : ''}" data-tectonic="RAISE">Alza +1</button>
            <button type="button" class="hud-btn ${tMode === 'LOWER' ? 'hud-btn--active' : ''}" data-tectonic="LOWER">Abbassa -1</button>
            <button type="button" class="hud-btn ${tMode === 'BARRIER' ? 'hud-btn--active' : ''}" data-tectonic="BARRIER">Barriera</button>
            <button type="button" class="hud-btn" data-cancel-mode="true">Annulla (ESC)</button>
          </div>
        `;
      } else if (ability.targetType === 'SELF') {
        subcontrolsHtml = `
          <div class="duelyst-subbar">
            <span>Clicca sull’atleta evidenziato per attivare <strong>${escapeHtml(ability.name)}</strong> · ESC / Tasto Destro per annullare</span>
          </div>
        `;
      } else {
        subcontrolsHtml = `
          <div class="duelyst-subbar">
            <span>Modalità <strong>${escapeHtml(ability.name)}</strong> · ESC o Tasto Destro per annullare</span>
          </div>
        `;
      }
    } else if (commandMode === 'SPRINT') {
      subcontrolsHtml = `
        <div class="duelyst-subbar">
          <span>Modalità <strong>Scatto (+2 MOV)</strong> · Seleziona destinazione o premi ESC / Tasto Destro per annullare</span>
        </div>
      `;
    } else if (commandMode !== 'DEFAULT') {
      const modeNames: Record<Exclude<PlayerCommandMode, 'DEFAULT' | 'ABILITY' | 'SPRINT'>, string> = {
        MOVE: 'Movimento',
        BLOCK: 'Placcaggio',
        PASS: 'Passaggio Bandiera',
      };
      subcontrolsHtml = `
        <div class="duelyst-subbar">
          <span>Modalità <strong>${modeNames[commandMode]}</strong> · ESC / Tasto Destro / Riclick per annullare</span>
        </div>
      `;
    }

    const doneDisabled = this.manager.isUnitTurnDone(unit);
    const showStandup = unit.isKnockedDown && !unit.hasMoved;

    return `
      <div class="duelyst-bar-wrap">
        ${subcontrolsHtml}
        <div class="duelyst-bar">
          <button type="button" class="action-slot ${commandMode === 'MOVE' ? 'action-slot--active' : ''}" data-cmd-mode="MOVE" ${canMove ? '' : 'disabled'}>
            <span class="action-slot__key">1</span>
            <span class="action-slot__label">Muovi</span>
            <span class="action-slot__meta">${availMov} MOV</span>
          </button>

          <button type="button" class="action-slot ${commandMode === 'BLOCK' ? 'action-slot--active' : ''}" data-cmd-mode="BLOCK" ${canAct && blockTargets.length > 0 ? '' : 'disabled'}>
            <span class="action-slot__key">2</span>
            <span class="action-slot__label">Placca</span>
            <span class="action-slot__meta">${blockTargets.length} bers.</span>
          </button>

          <button type="button" class="action-slot ${commandMode === 'PASS' ? 'action-slot--active' : ''}" data-cmd-mode="PASS" ${canAct && unit.hasFlag && passTargets.length > 0 ? '' : 'disabled'}>
            <span class="action-slot__key">3</span>
            <span class="action-slot__label">Passa</span>
            <span class="action-slot__meta">${unit.hasFlag ? `${passTargets.length} ric.` : 'No Flag'}</span>
          </button>

          <div class="action-slot-tooltip-wrap">
            <button type="button" class="action-slot ${commandMode === 'ABILITY' ? 'action-slot--active' : ''}" data-cmd-mode="ABILITY" ${canAct && cd === 0 && abilityTargets.length > 0 ? '' : 'disabled'}>
              <span class="action-slot__key">4</span>
              <span class="action-slot__label">${escapeHtml(ability.name)}</span>
              <span class="action-slot__meta">${cd > 0 ? `<span class="cd-badge">CD ${cd}</span>` : `${abilityTargets.length} bers.`}</span>
            </button>
            <div class="ability-hover-tooltip">
              <div class="ability-hover-tooltip__head">
                <strong>${escapeHtml(ability.name)}</strong>
                <span>CD ${ability.cooldown} · Raggio ${ability.range}</span>
              </div>
              <p>${escapeHtml(ability.description)}</p>
            </div>
          </div>

          ${
            showStandup
              ? `<button type="button" class="action-slot action-slot--warn" data-unit-action="standup">
                   <span class="action-slot__key">5</span>
                   <span class="action-slot__label">Rialzati</span>
                   <span class="action-slot__meta">-2 MOV</span>
                 </button>`
              : `<button type="button" class="action-slot" data-unit-action="finish" ${doneDisabled ? 'disabled' : ''}>
                   <span class="action-slot__key">5</span>
                   <span class="action-slot__label">Fine Attiv.</span>
                   <span class="action-slot__meta">Chiudi</span>
                 </button>`
          }

          <button type="button" class="action-slot action-slot--sprint ${commandMode === 'SPRINT' ? 'action-slot--active' : ''}" data-cmd-mode="SPRINT" ${canAct ? '' : 'disabled'} title="Usa l'azione per ottenere +2 MOV extra">
            <span class="action-slot__key">6</span>
            <span class="action-slot__label">Scatto</span>
            <span class="action-slot__meta">${canAct ? `${sprintMov} MOV` : '+2 MOV'}</span>
          </button>
        </div>
      </div>
    `;
  }

  private renderRightColumn(): string {
    const state = this.manager.getState();
    const isPlayerTurn = state.phase === 'PLAYER_TURN';
    const playerUnits = state.units.filter((u) => u.team === 'PLAYER');

    const quickSquadHtml =
      state.phase === 'DEPLOYMENT'
        ? ''
        : `
      <section class="hud-panel hud-panel--compact">
        <div class="hud-panel__header">
          <h2>Roster Player</h2>
          <span class="hud-help">${playerUnits.filter((u) => isUnitActive(u) && !this.manager.isUnitTurnDone(u)).length} pronti</span>
        </div>
        <div class="quick-roster">
          ${playerUnits
            .map((u) => {
              const selected = state.selectedUnitId === u.id;
              const done = this.manager.isUnitTurnDone(u);
              const badge =
                u.koTimer > 0
                  ? `KO(${u.koTimer})`
                  : u.isKnockedDown
                    ? 'KD'
                    : done
                      ? '✓'
                      : u.hasFlag
                        ? '⚑'
                        : '●';
              return `
                <button type="button" class="quick-roster__pill ${selected ? 'is-selected' : ''} ${done ? 'is-done' : ''}" data-select-unit="${u.id}">
                  <span>${escapeHtml(u.name.split(' ')[0] ?? u.name)}</span>
                  <strong>${badge}</strong>
                </button>
              `;
            })
            .join('')}
        </div>
      </section>
    `;

    const logHtml = state.actionLog
      .slice(0, 14)
      .map((entry) => `<div class="log-entry ${classifyLogEntry(entry)}">${escapeHtml(entry)}</div>`)
      .join('');

    return `
      <section class="hud-panel hud-controls-panel">
        <div class="hud-controls-grid">
          <button type="button" class="hud-btn ${this.gridVisible ? 'hud-btn--active' : ''}" data-hud-util="grid">Griglia (G)</button>
          <button type="button" class="hud-btn" data-hud-util="camera">Reset Vista (C)</button>
          <button type="button" class="hud-btn hud-btn--primary" data-turn-action="end-turn" ${isPlayerTurn ? '' : 'disabled'}>Termina Turno (Spazio)</button>
          <button type="button" class="hud-btn hud-btn--danger" data-hud-util="restart">Nuova Partita</button>
        </div>
      </section>

      ${quickSquadHtml}

      <section class="hud-panel hud-panel--compact">
        <div class="hud-panel__header">
          <h2>Ispettore Tattico</h2>
        </div>
        <div id="hud-hover-inspector" class="hover-inspector">Passa il cursore sull’arena per dettagli.</div>
      </section>

      <section class="hud-panel hud-log-panel">
        <div class="hud-panel__header">
          <h2>Log Tattico</h2>
        </div>
        <div class="tactical-log">${logHtml}</div>
      </section>
    `;
  }

  private renderHoverInspectorOnly(): void {
    const el = this.root.querySelector<HTMLElement>('#hud-hover-inspector');
    if (!el) return;

    if (!this.hoveredCoord) {
      el.innerHTML = 'Passa il cursore su caselle, Zone Speciali o atleti.';
      return;
    }

    const state = this.manager.getState();
    const tile = getTile(state.board, this.hoveredCoord);
    if (!tile) return;

    const lines: string[] = [
      `<div>Casella <strong>(${tile.coord.x}, ${tile.coord.z})</strong> · Quota <strong>h=${tile.elevation}</strong>${
        tile.hasPillar ? ' · <span class="core-hud__badge badge--danger">Pilastro</span>' : ''
      }</div>`,
    ];

    if (tile.specialZone) {
      const spec = SPECIAL_ZONE_SPECS[tile.specialZone];
      lines.push(
        `<div><span class="core-hud__badge badge--special">${escapeHtml(spec.label)}</span> ${escapeHtml(spec.description)}</div>`,
      );
    }

    const hoveredUnit = getUnitAt(state.units, this.hoveredCoord);
    if (hoveredUnit) {
      lines.push(
        `<div><strong>${escapeHtml(hoveredUnit.name)}</strong> (${hoveredUnit.team}) · HP ${hoveredUnit.stats.hp}/${hoveredUnit.stats.maxHp} · FOR ${getEffectiveFor(hoveredUnit, state.flags)} · AGI ${hoveredUnit.stats.agi} · ARM ${getEffectiveArm(hoveredUnit)}</div>`,
      );
    }

    const hoveredDecoy = getDecoyAt(state.decoys, this.hoveredCoord);
    if (hoveredDecoy) {
      lines.push(
        `<div><span class="core-hud__badge badge--special">Ologramma Esca</span> Blocca la casella e proietta Tackle Zone (${hoveredDecoy.ownerTeam}).</div>`,
      );
    }

    const selected = state.units.find((u) => u.id === state.selectedUnitId) ?? null;
    if (state.phase === 'PLAYER_TURN' && selected && selected.team === 'PLAYER' && isUnitOnField(selected)) {
      const mode = this.manager.getCommandMode();
      if (mode === 'BLOCK' && hoveredUnit && hoveredUnit.team === 'AI') {
        const prev = previewBlock(state.units, selected, hoveredUnit, state.flags);
        if (prev.valid) {
          lines.push(
            `<div><span class="core-hud__badge badge--danger">Placcaggio</span> FOR ${prev.attackerEffectiveFor} vs ${prev.defenderEffectiveFor} · Danni <strong>${prev.expectedDamage}</strong> · Spinta ${prev.pushChancePercent}% · KD ${prev.knockdownChancePercent}%${
              prev.reactivePlatingReflectDamage > 0
                ? ` · Riflesso -${prev.reactivePlatingReflectDamage} HP`
                : ''
            }</div>`,
          );
        }
      } else if (mode === 'PASS' && hoveredUnit && hoveredUnit.team === 'PLAYER' && hoveredUnit.id !== selected.id) {
        const passEval = evaluateFlagPass(state.board, state.units, selected, hoveredUnit, {
          decoys: state.decoys,
        });
        if (passEval.valid) {
          lines.push(
            `<div><span class="core-hud__badge badge--ok">${passEval.isHandoff ? 'Handoff 100%' : `Passaggio ${passEval.chancePercent}%`}</span> ${passEval.breakdown.map(escapeHtml).join(' · ')}</div>`,
          );
        }
      } else if ((mode === 'MOVE' || mode === 'SPRINT') && !hoveredUnit && !hoveredDecoy && !tile.hasPillar) {
        const dodge = calculateDodgeChance(
          state.board,
          state.units,
          selected,
          selected.position,
          this.hoveredCoord,
          state.decoys,
        );
        if (dodge.required) {
          lines.push(
            `<div><span class="core-hud__badge badge--warn">Schivata ${dodge.chancePercent}%</span> ${dodge.breakdown.map(escapeHtml).join(' · ')}</div>`,
          );
        }
      }
    }

    el.innerHTML = lines.join('');
  }

  private renderPhaseModal(): string {
    const state = this.manager.getState();
    if (state.phase === 'ROUND_END') {
      const winner: TeamId = this.manager.getLastRoundWinner() ?? 'PLAYER';
      return `
        <div class="phase-modal-backdrop">
          <div class="phase-modal">
            <div class="draft-kicker">ROUND ${state.roundNumber} COMPLETATO</div>
            <h2>Punto ${winner === 'PLAYER' ? 'PLAYER' : 'IA'}!</h2>
            <p class="phase-modal__score">Punteggio: <strong>PLAYER ${state.scores.PLAYER} — ${state.scores.AI} IA</strong> (al meglio dei 3 punti)</p>
            <p class="phase-modal__desc">HP, cooldown, unità KO e bandiere saranno ripristinati per il round successivo.</p>
            <button type="button" class="hud-btn hud-btn--primary" data-modal-action="next-round">Prepara Round ${state.roundNumber + 1} →</button>
          </div>
        </div>
      `;
    }

    if (state.phase === 'MATCH_OVER') {
      const playerWon = state.winner === 'PLAYER';
      return `
        <div class="phase-modal-backdrop">
          <div class="phase-modal ${playerWon ? 'phase-modal--victory' : 'phase-modal--defeat'}">
            <div class="draft-kicker">FINE PARTITA // BEST OF 3</div>
            <h2>${playerWon ? 'VITTORIA!' : 'SCONFITTA'}</h2>
            <p class="phase-modal__score">Risultato Finale: <strong>PLAYER ${state.scores.PLAYER} — ${state.scores.AI} IA</strong></p>
            <p class="phase-modal__desc">${
              playerWon
                ? 'La tua squadra ha dominato la cyber-arena conquistando 2 punti!'
                : 'L’IA ha raggiunto per prima 2 punti. Riorganizza il Draft per la rivincita!'
            }</p>
            <button type="button" class="hud-btn hud-btn--primary" data-modal-action="new-match">Nuova Partita (Draft)</button>
          </div>
        </div>
      `;
    }

    return '';
  }

  private readonly handleClick = (event: MouseEvent): void => {
    const target = event.target as HTMLElement | null;
    if (!target) return;

    const util = target.closest<HTMLElement>('[data-hud-util]')?.dataset.hudUtil;
    if (util === 'grid') {
      this.onToggleGrid();
      return;
    }
    if (util === 'camera') {
      this.onResetCamera();
      return;
    }
    if (util === 'restart') {
      this.manager.restartMatch();
      return;
    }

    const undeployId = target.closest<HTMLElement>('[data-undeploy-unit]')?.dataset.undeployUnit;
    if (undeployId) {
      this.manager.removeUnitFromDeployment(undeployId);
      return;
    }

    const selectId = target.closest<HTMLElement>('[data-select-unit]')?.dataset.selectUnit;
    if (selectId) {
      this.manager.selectUnit(selectId);
      return;
    }

    const deployAction = target.closest<HTMLElement>('[data-deploy-action]')?.dataset.deployAction;
    if (deployAction === 'auto') {
      this.manager.autoDeployPlayerRemaining();
      return;
    }
    if (deployAction === 'start') {
      this.manager.startRound();
      return;
    }

    if (target.closest<HTMLElement>('[data-cancel-mode]')) {
      this.manager.cancelCommandMode();
      return;
    }

    const cmdMode = target.closest<HTMLElement>('[data-cmd-mode]')?.dataset.cmdMode as
      | Exclude<PlayerCommandMode, 'DEFAULT'>
      | undefined;
    if (cmdMode) {
      this.manager.toggleCommandMode(cmdMode);
      return;
    }

    const tectonic = target.closest<HTMLElement>('[data-tectonic]')?.dataset.tectonic as
      | 'RAISE'
      | 'LOWER'
      | 'BARRIER'
      | undefined;
    if (tectonic) {
      this.manager.setTectonicMode(tectonic);
      return;
    }

    const unitAction = target.closest<HTMLElement>('[data-unit-action]')?.dataset.unitAction;
    const selectedId = this.manager.getState().selectedUnitId;
    if (unitAction && selectedId) {
      if (unitAction === 'standup') this.manager.standUp(selectedId);
      else if (unitAction === 'finish') this.manager.finishUnitActivation(selectedId);
      return;
    }

    const turnAction = target.closest<HTMLElement>('[data-turn-action]')?.dataset.turnAction;
    if (turnAction === 'end-turn') {
      this.manager.endActiveTurn();
      return;
    }

    const modalAction = target.closest<HTMLElement>('[data-modal-action]')?.dataset.modalAction;
    if (modalAction === 'next-round') {
      this.manager.proceedToNextRound();
    } else if (modalAction === 'new-match') {
      this.manager.restartMatch();
    }
  };

  public dispose(): void {
    this.disposePortraitPreview();
    this.root.removeEventListener('click', this.handleClick);
    this.root.remove();
  }
}
